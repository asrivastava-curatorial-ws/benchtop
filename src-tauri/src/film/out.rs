//! The finished film: frames go into FFmpeg through a pipe, together with the finished sound.

use std::collections::HashSet;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::OnceLock;
use std::thread::JoinHandle;

use serde::{Deserialize, Serialize};

use super::paint::Picture;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub width: usize,
    pub height: usize,
    /// Frames a second as a fraction: 30000 and 1001 are 29.97.
    pub rate: [u32; 2],
    pub frames: u64,
    /// h264, h265, av1, vp9, prores, dnxhr, gif, webp, png.
    pub format: String,
    /// 0 (small) to 3 (best).
    #[serde(default)]
    pub quality: usize,
    /// kbit/s; 0 leaves it to the quality.
    #[serde(default)]
    pub bitrate: u32,
    /// Another encoder than the usual one, such as h264_nvenc.
    #[serde(default)]
    pub encoder: String,
    /// What is empty stays empty, where the format can keep it.
    #[serde(default)]
    pub alpha: bool,
    /// kbit/s of the sound.
    #[serde(default)]
    pub sound_rate: u32,
    #[serde(default)]
    pub tags: Vec<(String, String)>,
    #[serde(default)]
    pub chapters: Vec<crate::sounds::Chapter>,
}

/// Encoders of graphics cards, with the format each one makes.
const CARDS: [(&str, &str); 9] = [
    ("h264_nvenc", "h264"),
    ("hevc_nvenc", "h265"),
    ("av1_nvenc", "av1"),
    ("h264_qsv", "h264"),
    ("hevc_qsv", "h265"),
    ("h264_amf", "h264"),
    ("hevc_amf", "h265"),
    ("h264_videotoolbox", "h264"),
    ("hevc_videotoolbox", "h265"),
];

pub fn extension(format: &str) -> &'static str {
    match format {
        "vp9" => "webm",
        "prores" | "dnxhr" => "mov",
        "gif" => "gif",
        "webp" => "webp",
        "png" => "png",
        _ => "mp4",
    }
}

fn encoders(ffmpeg: &Path) -> &'static HashSet<String> {
    static KNOWN: OnceLock<HashSet<String>> = OnceLock::new();
    KNOWN.get_or_init(|| {
        crate::convert::quiet_command(ffmpeg)
            .args(["-hide_banner", "-encoders"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .map(|out| {
                String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .filter_map(|l| {
                        let mut words = l.split_whitespace();
                        let flags = words.next()?;
                        (flags.len() == 6).then(|| words.next().map(str::to_string))?
                    })
                    .collect()
            })
            .unwrap_or_default()
    })
}

#[derive(Serialize)]
pub struct Ways {
    /// Formats this FFmpeg can write.
    formats: Vec<&'static str>,
    /// Encoders of the graphics card that were tried and work, with their format.
    cards: Vec<(&'static str, &'static str)>,
}
/// What can be written here.
pub fn ways(ffmpeg: &Path) -> Ways {
    let have = encoders(ffmpeg);
    let formats = [
        "h264", "h265", "av1", "vp9", "prores", "dnxhr", "gif", "webp", "png",
    ]
    .into_iter()
    .filter(|f| usual(f, have).is_some())
    .collect();
    let cards = CARDS
        .into_iter()
        .filter(|(name, _)| have.contains(*name))
        .filter(|(name, _)| {
            // Being listed says nothing about the card that is in the computer.
            crate::convert::quiet_command(ffmpeg)
                .args([
                    "-v",
                    "error",
                    "-nostdin",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=gray:s=640x360:r=30:d=0.2",
                ])
                .args(["-pix_fmt", "yuv420p", "-c:v", name, "-f", "null", "-"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|s| s.success())
        })
        .collect();
    Ways { formats, cards }
}

fn usual(format: &str, have: &HashSet<String>) -> Option<&'static str> {
    let list: &[&'static str] = match format {
        "h264" => &["libx264", "libopenh264", "h264_videotoolbox", "h264_mf"],
        "h265" => &["libx265", "hevc_videotoolbox"],
        "av1" => &["libsvtav1", "libaom-av1"],
        "vp9" => &["libvpx-vp9"],
        "prores" => &["prores_ks"],
        "dnxhr" => &["dnxhd"],
        "gif" => &["gif"],
        "webp" => &["libwebp_anim", "libwebp"],
        "png" => &["png"],
        _ => &[],
    };
    list.iter().copied().find(|n| have.contains(*n))
}

/// FFmpeg's arguments after the inputs; every word is made here.
pub fn arguments(job: &Job, encoder: &str, sound: bool, seconds: f64) -> Vec<OsString> {
    let q = job.quality.min(3);
    let mut a: Vec<String> = Vec::new();
    let mut push = |list: &[&str]| a.extend(list.iter().map(|s| (*s).to_string()));
    let kbit = format!("{}k", job.bitrate);
    let double = format!("{}k", job.bitrate.saturating_mul(2));
    let crf = |list: [u32; 4]| list[q].to_string();
    let yuv = |format: &str| {
        format!("scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format={format}")
    };
    // Encoders of 4:2:0 want even sizes.
    let even = if job.width % 2 + job.height % 2 > 0 {
        "crop=trunc(iw/2)*2:trunc(ih/2)*2,"
    } else {
        ""
    };
    let bt709 = [
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
    ];
    match job.format.as_str() {
        "gif" => push(&[
            "-vf",
            "split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle",
            "-loop",
            "0",
        ]),
        "webp" => push(&[
            "-c:v", encoder, "-lossless", "0", "-q:v", ["55", "70", "82", "92"][q], "-loop", "0",
        ]),
        "png" => push(&["-c:v", "png", "-pix_fmt", if job.alpha { "rgba" } else { "rgb24" }]),
        "prores" => {
            let (profile, format) = if job.alpha {
                ("4444", "yuva444p10le")
            } else {
                (["proxy", "lt", "standard", "hq"][q], "yuv422p10le")
            };
            push(&["-vf", &yuv(format), "-c:v", encoder, "-profile:v", profile, "-vendor", "apl0"]);
            push(&bt709);
        }
        "dnxhr" => {
            let (profile, format) = [
                ("dnxhr_lb", "yuv422p"),
                ("dnxhr_sq", "yuv422p"),
                ("dnxhr_hq", "yuv422p"),
                ("dnxhr_hqx", "yuv422p10le"),
            ][q];
            push(&["-vf", &format!("{even}{}", yuv(format)), "-c:v", encoder, "-profile:v", profile]);
            push(&bt709);
        }
        _ => {
            let format = if job.alpha && encoder == "libvpx-vp9" {
                "yuva420p"
            } else {
                "yuv420p"
            };
            push(&["-vf", &format!("{even}{}", yuv(format)), "-c:v", encoder]);
            match encoder {
                "libx264" => push(&["-preset", if q == 3 { "slow" } else { "medium" }, "-crf", &crf([28, 23, 19, 15])]),
                "libx265" => push(&[
                    "-preset", "medium", "-crf", &crf([31, 26, 22, 17]), "-tag:v", "hvc1", "-x265-params", "log-level=error",
                ]),
                "libsvtav1" => push(&["-preset", "7", "-crf", &crf([42, 34, 27, 20])]),
                "libaom-av1" => push(&["-cpu-used", "6", "-row-mt", "1", "-crf", &crf([40, 32, 25, 18]), "-b:v", "0"]),
                "libvpx-vp9" => push(&[
                    "-crf", &crf([40, 33, 27, 20]), "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "3",
                ]),
                e if e.ends_with("_nvenc") => push(&["-preset", "p5", "-rc", "vbr", "-cq", &crf([32, 27, 22, 17]), "-b:v", "0"]),
                e if e.ends_with("_qsv") => push(&["-global_quality", &crf([32, 27, 22, 17])]),
                e if e.ends_with("_amf") => push(&["-rc", "cqp", "-qp_i", &crf([30, 25, 20, 16]), "-qp_p", &crf([32, 27, 22, 18])]),
                e if e.ends_with("_videotoolbox") => push(&["-q:v", ["45", "58", "70", "82"][q]]),
                _ => push(&["-b:v", ["3M", "6M", "12M", "24M"][q]]),
            }
            if encoder.starts_with("hevc_") {
                push(&["-tag:v", "hvc1"]);
            }
            if job.bitrate > 0 {
                // A size that was asked for goes before the quality.
                let drop = ["-crf", "-cq", "-global_quality", "-q:v", "-qp_i", "-qp_p", "-rc", "-b:v"];
                let mut kept = Vec::new();
                let mut skip = false;
                for word in std::mem::take(&mut a) {
                    if skip {
                        skip = false;
                    } else if drop.contains(&word.as_str()) {
                        skip = true;
                    } else {
                        kept.push(word);
                    }
                }
                a = kept;
                a.extend(["-b:v", &kbit, "-maxrate", &kbit, "-bufsize", &double].map(String::from));
                a.extend(bt709.map(String::from));
            } else {
                push(&bt709);
            }
        }
    }
    let mut push = |list: &[&str]| a.extend(list.iter().map(|s| (*s).to_string()));
    if sound {
        let rate = format!(
            "{}k",
            if job.sound_rate == 0 {
                192
            } else {
                job.sound_rate.clamp(32, 512)
            }
        );
        push(&["-map", "0:v:0", "-map", "1:a:0"]);
        match job.format.as_str() {
            "vp9" => push(&["-c:a", "libopus", "-b:a", &rate]),
            "prores" | "dnxhr" => push(&["-c:a", "pcm_s16le"]),
            _ => push(&["-c:a", "aac", "-b:a", &rate, "-ar", "48000"]),
        }
    }
    if extension(&job.format) == "mp4" || extension(&job.format) == "mov" {
        push(&["-movflags", "+faststart"]);
    }
    push(&["-t", &format!("{seconds:.6}")]);
    a.into_iter().map(OsString::from).collect()
}

/// A film that is being written.
pub struct Writer {
    child: Child,
    send: Option<SyncSender<Vec<u8>>>,
    pipe: Option<JoinHandle<Result<(), String>>>,
    errors: Option<JoinHandle<String>>,
    temp: PathBuf,
    output: PathBuf,
    note: Option<PathBuf>,
    pub done: u64,
}

fn last_words(text: &str) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(4)..].join("\n")
}

impl Writer {
    /// `output` is a file, or a folder for single pictures.
    pub fn start(
        ffmpeg: &Path,
        job: &Job,
        sound: Option<&Path>,
        output: &Path,
    ) -> Result<Self, String> {
        let have = encoders(ffmpeg);
        let card = CARDS
            .iter()
            .find(|(n, f)| *n == job.encoder && *f == job.format)
            .map(|(n, _)| *n);
        let encoder = card.or_else(|| usual(&job.format, have)).ok_or(
            "The FFmpeg on this computer cannot write this format. Choose another one, or install a full FFmpeg.",
        )?;
        if job.width < 2 || job.height < 2 || job.rate[0] == 0 || job.rate[1] == 0 {
            return Err("This size or rate is not possible.".into());
        }
        let series = job.format == "png";
        let sound = sound.filter(|_| !matches!(job.format.as_str(), "gif" | "webp" | "png"));
        let seconds = job.frames as f64 * f64::from(job.rate[1]) / f64::from(job.rate[0]);
        let mut c = crate::convert::quiet_command(ffmpeg);
        c.args(["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba"])
            .args(["-s", &format!("{}x{}", job.width, job.height)])
            .args(["-framerate", &format!("{}/{}", job.rate[0], job.rate[1])])
            .args(["-i", "pipe:0"]);
        if let Some(s) = sound {
            c.arg("-i").arg(s);
        }
        let temp = if series {
            std::fs::create_dir_all(output)
                .map_err(|e| format!("Cannot make {}: {e}", output.display()))?;
            // Inside the folder the pattern is a plain name; a % in the folder's own name does no harm.
            c.current_dir(output);
            PathBuf::from("%06d.png")
        } else {
            output.with_file_name(format!(
                ".{}.benchtop-part.{}",
                output
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("film")
                    .replace('%', "_"),
                extension(&job.format)
            ))
        };
        let mut note = None;
        if !series && (!job.tags.is_empty() || !job.chapters.is_empty()) {
            let path = temp.with_extension("txt");
            std::fs::write(&path, crate::sounds::metadata(&job.tags, &job.chapters))
                .map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
            c.arg("-i").arg(&path);
            let n = if sound.is_some() { "2" } else { "1" };
            c.args(["-map_metadata", n, "-map_chapters", n]);
            if sound.is_none() {
                c.args(["-map", "0:v:0"]);
            }
            note = Some(path);
        }
        c.args(arguments(job, encoder, sound.is_some(), seconds))
            .arg(&temp);
        let mut child = c
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Could not start FFmpeg: {e}"))?;
        let mut stdin: ChildStdin = child.stdin.take().ok_or("FFmpeg takes no input.")?;
        let mut stderr = child.stderr.take();
        let (send, take) = sync_channel::<Vec<u8>>(2);
        let pipe = std::thread::spawn(move || {
            for frame in take {
                stdin.write_all(&frame).map_err(|e| e.to_string())?;
            }
            Ok(())
        });
        let errors = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(e) = stderr.as_mut() {
                let _ = e.read_to_string(&mut text);
            }
            text
        });
        Ok(Self {
            child,
            send: Some(send),
            pipe: Some(pipe),
            errors: Some(errors),
            temp,
            output: output.into(),
            note,
            done: 0,
        })
    }
    /// One frame more; waits while FFmpeg is busy.
    pub fn push(&mut self, frame: Picture) -> Result<(), String> {
        let ok = self
            .send
            .as_ref()
            .is_some_and(|s| s.send(frame.into_straight()).is_ok());
        if ok {
            self.done += 1;
            return Ok(());
        }
        Err(self.why())
    }
    fn why(&mut self) -> String {
        self.send = None;
        let _ = self.child.wait();
        let text = self
            .errors
            .take()
            .and_then(|e| e.join().ok())
            .unwrap_or_default();
        let said = last_words(&text);
        if said.is_empty() {
            "FFmpeg stopped before the film was finished.".into()
        } else {
            format!("FFmpeg reported:\n{said}")
        }
    }
    /// Closes the film; returns the size of the file, or of all pictures.
    pub fn finish(mut self) -> Result<u64, String> {
        self.send = None;
        if let Some(p) = self.pipe.take() {
            let _ = p.join();
        }
        let status = self.child.wait().map_err(|e| e.to_string())?;
        if !status.success() {
            return Err(self.why());
        }
        if self.temp.file_name().is_some_and(|n| n == "%06d.png") {
            let all = std::fs::read_dir(&self.output).map_err(|e| e.to_string())?;
            return Ok(all
                .flatten()
                .filter(|e| e.path().extension().is_some_and(|x| x == "png"))
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum());
        }
        std::fs::rename(&self.temp, &self.output)
            .map_err(|e| format!("Could not save {}: {e}", self.output.display()))?;
        std::fs::metadata(&self.output)
            .map(|m| m.len())
            .map_err(|e| e.to_string())
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        self.send = None;
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(note) = &self.note {
            let _ = std::fs::remove_file(note);
        }
        // What was not finished is taken away; after finish() this file has its new name.
        if self.temp.is_absolute() {
            let _ = std::fs::remove_file(&self.temp);
        }
    }
}
