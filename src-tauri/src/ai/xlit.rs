//! IndicXlit (AI4Bharat, MIT): words typed in Latin letters, as they sound, written in one
//! of 21 Indian scripts.  The ONNX models and the beam search are the Universal
//! Transliterator's: the encoder reads `__lang__ letters </s>`, and the decoder, given the
//! encoder output tiled to [time, beams, dim], scores the next letter of every beam.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use ort::value::Tensor;
use serde_json::{json, Map, Value};

use super::protocol::Frame;
use super::worker::Engine;

/// Languages the model writes (ISO 639 codes, as its language tokens spell them).
pub const LANGUAGES: &[&str] = &[
    "as", "bn", "brx", "gom", "gu", "hi", "kn", "ks", "mai", "ml", "mni", "mr", "ne", "or", "pa",
    "sa", "sd", "si", "ta", "te", "ur",
];

const MAX_WORDS: usize = 400;
const MAX_WORD_LENGTH: usize = 48;

pub struct Vocab {
    source: HashMap<String, i64>,
    target: Vec<String>,
    bos: i64,
    pad: i64,
    eos: i64,
    unk: i64,
}

impl Vocab {
    pub fn parse(bytes: &[u8]) -> Result<Vocab, String> {
        let value: Value = serde_json::from_slice(bytes)
            .map_err(|error| format!("The IndicXlit vocabulary is damaged: {error}"))?;
        let list = |key: &str| -> Result<Vec<String>, String> {
            value
                .get(key)
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .map(|item| item.as_str().unwrap_or_default().to_string())
                        .collect()
                })
                .ok_or_else(|| format!("The IndicXlit vocabulary has no \"{key}\" list."))
        };
        let special = |key: &str| -> Result<i64, String> {
            value
                .pointer(&format!("/special_tokens/{key}"))
                .and_then(Value::as_i64)
                .ok_or_else(|| format!("The IndicXlit vocabulary has no \"{key}\" token."))
        };
        let source = list("src")?
            .into_iter()
            .enumerate()
            .map(|(index, token)| (token, index as i64))
            .collect();
        Ok(Vocab {
            source,
            target: list("tgt")?,
            bos: special("bos")?,
            pad: special("pad")?,
            eos: special("eos")?,
            unk: special("unk")?,
        })
    }

    fn tokenize(&self, word: &str, lang: &str) -> Result<Vec<i64>, String> {
        let mut tokens = vec![*self
            .source
            .get(&format!("__{lang}__"))
            .ok_or_else(|| format!("IndicXlit does not write \"{lang}\"."))?];
        tokens.extend(
            word.chars()
                .map(|c| *self.source.get(&c.to_string()).unwrap_or(&self.unk)),
        );
        tokens.push(self.eos);
        Ok(tokens)
    }

    fn detokenize(&self, tokens: &[i64]) -> String {
        let mut text = String::new();
        for &token in tokens.iter().skip(1) {
            if token == self.eos {
                break;
            }
            if token == self.bos || token == self.pad || token == self.unk {
                continue;
            }
            if let Some(piece) = usize::try_from(token)
                .ok()
                .and_then(|index| self.target.get(index))
            {
                text.push_str(piece);
            }
        }
        text.replace(' ', "")
    }
}

/// The `limit` best next tokens of one row of logits, as log-probabilities.
fn top_choices(logits: &[f32], vocab: &Vocab, allow_eos: bool, limit: usize) -> Vec<(i64, f32)> {
    let usable = |index: usize| allow_eos || index as i64 != vocab.eos;
    let max = logits
        .iter()
        .enumerate()
        .filter(|(index, _)| usable(*index))
        .map(|(_, value)| *value)
        .fold(f32::NEG_INFINITY, f32::max);
    let sum: f32 = logits
        .iter()
        .enumerate()
        .filter(|(index, _)| usable(*index))
        .map(|(_, value)| (value - max).exp())
        .sum();
    let normalizer = max + sum.ln();
    let mut scored: Vec<(i64, f32)> = logits
        .iter()
        .enumerate()
        .filter(|(index, _)| {
            usable(*index) && *index as i64 != vocab.pad && *index as i64 != vocab.bos
        })
        .map(|(index, value)| (index as i64, value - normalizer))
        .collect();
    scored.sort_by(|a, b| b.1.total_cmp(&a.1));
    scored.truncate(limit);
    scored
}

struct Beam {
    score: f32,
    tokens: Vec<i64>,
}

fn penalty(length: usize) -> f32 {
    (5.0 + length as f32) / 6.0
}

/// Up to `count` spellings of one lower-case Latin word in `lang`'s script, best first.
pub fn word(
    engine: &mut Engine,
    encoder: &Path,
    decoder: &Path,
    vocab: &Vocab,
    word: &str,
    lang: &str,
    count: usize,
) -> Result<Vec<String>, String> {
    let source = vocab.tokenize(word, lang)?;
    let (time, dim, encoded) = {
        let session = engine.session(encoder)?;
        let input = Tensor::from_array(([1usize, source.len()], source.clone()))
            .map_err(|error| error.to_string())?;
        let outputs = session
            .run(ort::inputs!["src_tokens" => input])
            .map_err(|error| format!("The IndicXlit encoder failed: {error}"))?;
        let (shape, data) = outputs["encoder_out"]
            .try_extract_tensor::<f32>()
            .map_err(|error| error.to_string())?;
        if shape.len() != 3 {
            return Err("The IndicXlit encoder gave an unexpected shape.".into());
        }
        (shape[0] as usize, shape[2] as usize, data.to_vec())
    };
    let beam_width = count.clamp(5, 9);
    let max_steps = (source.len() * 2 + 6).min(40);
    let needed = count + 2;
    let vocab_size = vocab.target.len();
    let mut beams = vec![Beam {
        score: 0.0,
        tokens: vec![vocab.eos],
    }];
    let mut finished: Vec<Beam> = Vec::new();
    let mut tiled: HashMap<usize, Vec<f32>> = HashMap::new();
    let session = engine.session(decoder)?;
    for _ in 0..max_steps {
        if beams.is_empty() {
            break;
        }
        let batch = beams.len();
        let length = beams[0].tokens.len();
        let previous: Vec<i64> = beams
            .iter()
            .flat_map(|beam| beam.tokens.iter().copied())
            .collect();
        let memory = tiled
            .entry(batch)
            .or_insert_with(|| {
                let mut data = vec![0f32; time * batch * dim];
                for step in 0..time {
                    let row = &encoded[step * dim..(step + 1) * dim];
                    for beam in 0..batch {
                        data[(step * batch + beam) * dim..(step * batch + beam + 1) * dim]
                            .copy_from_slice(row);
                    }
                }
                data
            })
            .clone();
        let outputs = session
            .run(ort::inputs![
                "prev_tokens" => Tensor::from_array(([batch, length], previous)).map_err(|error| error.to_string())?,
                "encoder_out" => Tensor::from_array(([time, batch, dim], memory)).map_err(|error| error.to_string())?
            ])
            .map_err(|error| format!("The IndicXlit decoder failed: {error}"))?;
        let (_, logits) = outputs["decoder_out"]
            .try_extract_tensor::<f32>()
            .map_err(|error| error.to_string())?;
        let mut expanded: Vec<Beam> = Vec::new();
        for (row, beam) in beams.iter().enumerate() {
            let offset = (row * length + (length - 1)) * vocab_size;
            let Some(row_logits) = logits.get(offset..offset + vocab_size) else {
                return Err("The IndicXlit decoder gave too few scores.".into());
            };
            for (token, score) in top_choices(row_logits, vocab, length > 1, beam_width * 2) {
                let mut tokens = beam.tokens.clone();
                tokens.push(token);
                let candidate = Beam {
                    score: beam.score + score,
                    tokens,
                };
                if token == vocab.eos {
                    finished.push(candidate);
                } else {
                    expanded.push(candidate);
                }
            }
        }
        expanded.sort_by(|a, b| b.score.total_cmp(&a.score));
        expanded.truncate(beam_width);
        beams = expanded;
        // Scores only fall as a hypothesis grows, so stop once no live beam can beat the
        // needed-th best finished one.
        if finished.len() >= needed && !beams.is_empty() {
            let mut normalized: Vec<f32> = finished
                .iter()
                .map(|candidate| candidate.score / penalty(candidate.tokens.len() - 1))
                .collect();
            normalized.sort_by(|a, b| b.total_cmp(a));
            if beams[0].score / penalty(max_steps) < normalized[needed - 1] {
                break;
            }
        }
    }
    finished.extend(beams);
    let mut ranked: Vec<(f32, &Vec<i64>)> = finished
        .iter()
        .map(|candidate| {
            (
                candidate.score / penalty((candidate.tokens.len() - 1).max(1)),
                &candidate.tokens,
            )
        })
        .collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut seen = HashSet::new();
    let mut words = Vec::new();
    for (_, tokens) in ranked {
        let text = vocab.detokenize(tokens);
        if !text.is_empty() && seen.insert(text.clone()) {
            words.push(text);
            if words.len() >= count {
                break;
            }
        }
    }
    Ok(words)
}

/// The "xlit" operation: options {lang, words: [...], count} → {words: {word: [spellings]}}.
pub fn transliterate(
    engine: &mut Engine,
    encoder: &Path,
    decoder: &Path,
    vocab_path: &Path,
    options: &Value,
) -> Result<Frame, String> {
    let lang = options.get("lang").and_then(Value::as_str).unwrap_or("hi");
    if !LANGUAGES.contains(&lang) {
        return Err(format!("IndicXlit does not write \"{lang}\"."));
    }
    let count = options
        .get("count")
        .and_then(Value::as_u64)
        .unwrap_or(6)
        .clamp(1, 9) as usize;
    let words: Vec<String> = options
        .get("words")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    if words.len() > MAX_WORDS {
        return Err(format!("Send at most {MAX_WORDS} words at a time."));
    }
    let vocab = Vocab::parse(
        &std::fs::read(vocab_path)
            .map_err(|error| format!("The IndicXlit vocabulary could not be read: {error}"))?,
    )?;
    let mut result = Map::new();
    for raw in words {
        let lower = raw.to_lowercase();
        let spellings = if lower.is_empty()
            || lower.len() > MAX_WORD_LENGTH
            || !lower.chars().all(|c| c.is_ascii_lowercase())
        {
            Vec::new()
        } else {
            word(engine, encoder, decoder, &vocab, &lower, lang, count)?
        };
        result.insert(raw, json!(spellings));
    }
    Ok(Frame::new(
        json!({"ok": true, "lang": lang, "words": result}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const VOCAB: &str = r#"{"src":["<s>","<pad>","</s>","<unk>","a","b","__hi__"],"tgt":["<s>","<pad>","</s>","<unk>","अ","ब"],"special_tokens":{"unk":3,"pad":1,"bos":0,"eos":2}}"#;

    #[test]
    fn tokens_round_trip() {
        let vocab = Vocab::parse(VOCAB.as_bytes()).unwrap();
        assert_eq!(vocab.tokenize("ab", "hi").unwrap(), vec![6, 4, 5, 2]);
        assert_eq!(vocab.tokenize("az", "hi").unwrap(), vec![6, 4, 3, 2]);
        assert!(vocab.tokenize("a", "ta").is_err());
        assert_eq!(vocab.detokenize(&[2, 4, 3, 5, 1, 2, 4]), "अब");
    }

    #[test]
    fn choices_are_log_probabilities_without_padding() {
        let vocab = Vocab::parse(VOCAB.as_bytes()).unwrap();
        let logits = [5.0, 5.0, 1.0, 0.0, 2.0, 3.0];
        let top = top_choices(&logits, &vocab, false, 2);
        assert_eq!(top.iter().map(|(t, _)| *t).collect::<Vec<_>>(), vec![5, 4]);
        assert!(top.iter().all(|(_, s)| *s < 0.0));
        let with_eos = top_choices(&logits, &vocab, true, 9);
        assert!(with_eos.iter().any(|(t, _)| *t == 2));
        assert!(!with_eos.iter().any(|(t, _)| *t == 0 || *t == 1));
    }
}
