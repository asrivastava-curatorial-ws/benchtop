/**
 * Text Translator: translates typed text, OCR results, documents and subtitles
 * with translation models on this computer: IndicTrans2 (English and the 22
 * scheduled languages of India), M2M-100, NLLB-200, MADLAD-400 or any Hugging
 * Face translation model you add (Arabic, Chinese, Japanese, Russian and
 * hundreds more), all set up in a click; or an OpenAI-compatible chat server
 * such as Ollama.  Layout, lists and subtitle timing are kept; nothing leaves
 * the computer unless you point it at a server elsewhere.
 *
 * It also types and transliterates, offline and instantly (also in a browser):
 * Roman letters into the scripts of 35 languages, five more on on-screen keyboards,
 * and any Indian script into another or into IAST, ISO 15919 or ITRANS, with the
 * rules of the author's Universal Transliterator (lib/transliterate.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import indicTransServer from '../../../scripts/indictrans2-server.py?raw';
import { extensionOf, useIncomingFiles } from '../../app/handoff';
import { getSettings } from '../../app/store';
import { fromBase64 } from '../../lib/bytes';
import { parseChatReply } from '../../lib/dubbing';
import { errorMessage } from '../../lib/errors';
import {
  detectLanguage,
  MODEL_CATALOGUE,
  modelKnows,
  modelName,
  plan,
  rebuild,
  subtitleFormat,
  subtitlePlan,
  TRANSLATION_LANGUAGES,
  translatePieces,
  translationLanguage,
  translationRequest,
} from '../../lib/translate';
import {
  type ConvertTarget,
  convertIndic,
  detectIndicScript,
  hasNativeDigits,
  INDIC_SCRIPTS,
  type IndicScript,
  isRomanization,
  keyboardFor,
  ROMANIZATIONS,
  TYPING_LANGUAGES,
  transliterate,
  transliterateParts,
  typingLanguage,
} from '../../lib/transliterate';
import { copyText, isDesktop, pickFile, readTextFile, saveFile } from '../../platform';
import { formatSize, type ModelItem, runJob } from '../../platform/ai';
import { isLoopback, netFor, networkStatus } from '../../platform/net';
import { Icon } from '../../ui/icons';
import { SendTo } from '../../ui/SendTo';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool, type Values } from '../types';
import { itemsOf, startDownload, useModels } from './_ai';
import { IndicPanel } from './_indic';
import { usePersistentState } from './_shared';

type Mode = 'translate' | 'type' | 'convert';

const MODES: readonly (readonly [Mode, string])[] = [
  ['translate', 'Translate'],
  ['type', 'Type in a script'],
  ['convert', 'Convert script'],
];

const CONVERT_TARGETS: readonly { readonly id: ConvertTarget; readonly name: string }[] = [...INDIC_SCRIPTS.map((script) => ({ id: script, name: script })), ...ROMANIZATIONS];

/** How many chosen spellings are remembered (the oldest go first). */
const MAX_CHOICES = 300;

interface Prefs {
  readonly from: string;
  readonly to: string;
  readonly server: string;
  readonly model: string;
  readonly context: string;
  readonly mode: Mode;
  /** The language typed in. */
  readonly typeLang: string;
  readonly digits: boolean;
  readonly keyboard: boolean;
  /** Spell Roman words by sound with the IndicXlit model, once it is downloaded (desktop, Indian languages). */
  readonly sound: boolean;
  /** What Convert script writes. */
  readonly target: ConvertTarget;
  /** Spellings chosen for words with more than one: "language:word" → spelling. */
  readonly choices: Readonly<Record<string, string>>;
}

const OLLAMA = 'http://localhost:11434/v1/chat/completions';

/** Languages the IndicXlit model writes (its language codes match the typing languages'). */
const XLIT_LANGUAGES = new Set(['as', 'bn', 'brx', 'gom', 'gu', 'hi', 'kn', 'ks', 'mai', 'ml', 'mni', 'mr', 'ne', 'or', 'pa', 'sa', 'sd', 'si', 'ta', 'te', 'ur']);

/** The language IndicXlit (and the typing rules) write each script for, in Convert script. */
const SCRIPT_LANGUAGE: Readonly<Record<IndicScript, string>> = {
  Devanagari: 'hi',
  Bengali: 'bn',
  Assamese: 'as',
  Gurmukhi: 'pa',
  Gujarati: 'gu',
  Odia: 'or',
  Tamil: 'ta',
  Telugu: 'te',
  Kannada: 'kn',
  Malayalam: 'ml',
  Sinhala: 'si',
};

/** A Roman word IndicXlit can spell (it reads letters only, up to 48). */
const ROMAN_WORD = /^[A-Za-z]{1,48}$/;

/** Spellings IndicXlit gave, by "language:word", shared by Type in a script and Convert script. */
const xlitSpellings = new Map<string, string[]>();

interface XlitSetup {
  /** IndicXlit's three files and the AI engine are on this computer. */
  readonly ready: boolean;
  /** What is still to download (the AI engine too, when missing). */
  readonly offers: readonly ModelItem[];
  readonly size: number;
  /** Percent downloaded, while downloading. */
  readonly percent: number | null;
  readonly download: () => void;
}

/** Whether IndicXlit can run here, and a way to download it from the tool itself. */
function useXlitSetup(): XlitSetup {
  const { status, progress } = useModels();
  const runtime = itemsOf(status, 'runtime');
  const files = itemsOf(status, 'transliteration');
  const offers = [...(runtime.some((item) => item.installed) ? [] : [runtime.find((item) => item.default) ?? runtime[0]]), ...files.filter((item) => !item.installed)].filter(
    (item): item is ModelItem => item !== undefined,
  );
  const active = offers.map((item) => progress[item.id]).filter((p) => p && (p.stage === 'downloading' || p.stage === 'unpacking'));
  const total = offers.reduce((sum, item) => sum + item.download.size, 0);
  const received = offers.reduce((sum, item) => {
    const p = progress[item.id];
    return sum + (p?.stage === 'done' ? item.download.size : p && (p.stage === 'downloading' || p.stage === 'unpacking') ? p.received : 0);
  }, 0);
  return {
    ready: isDesktop && files.length > 0 && offers.length === 0,
    offers,
    size: total,
    percent: active.length ? Math.min(99, Math.floor((received / Math.max(1, total)) * 100)) : null,
    download: () => {
      for (const item of offers) if (!progress[item.id] || progress[item.id]?.stage === 'error') startDownload(item.id);
    },
  };
}

/**
 * IndicXlit's spellings of `words` in `lang` (desktop, once downloaded), asked for after a
 * short pause in typing, 400 words at a time; spellings already known are not asked again.
 */
function useXlit(words: readonly string[], lang: string, enabled: boolean): { spellings: Record<string, string[]>; error: string } {
  const [spellings, setSpellings] = useState<Record<string, string[]>>({});
  const [error, setError] = useState('');
  const key = words.join(' ');
  useEffect(() => {
    if (!enabled) return;
    const list = key ? key.split(' ') : [];
    const known = () => Object.fromEntries(list.map((w) => [w, xlitSpellings.get(`${lang}:${w}`) ?? []]));
    const missing = list.filter((w) => !xlitSpellings.has(`${lang}:${w}`));
    if (!missing.length) {
      setSpellings(known());
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        for (let start = 0; start < missing.length && live; start += 400) {
          const batch = missing.slice(start, start + 400);
          const { header } = await runJob<{ words?: Record<string, string[]> }>({ op: 'xlit', options: { lang, words: batch, count: 5 } });
          for (const w of batch) xlitSpellings.set(`${lang}:${w}`, header.words?.[w] ?? []);
          if (live) {
            setError('');
            setSpellings(known());
          }
        }
      } catch (e) {
        if (live) setError(errorMessage(e));
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled, key, lang]);
  return { spellings, error };
}

/** The line that says how Roman letters are read, with IndicXlit's download when it is missing. */
function XlitNote({ setup, error, testId }: { setup: XlitSetup; error: string; testId: string }) {
  if (setup.ready) {
    return (
      <p class={`control-help tr-note${error ? ' is-warning' : ''}`} data-testid={testId}>
        {error || 'Roman letters are read as they sound, with IndicXlit (AI4Bharat): Abhisht Srivastava → अभिष्ट श्रीवास्तव. Pick other spellings below.'}
      </p>
    );
  }
  if (!isDesktop) {
    return (
      <p class="control-help tr-note" data-testid={testId}>
        Roman letters follow exact ITRANS spelling here (aa = आ, sh = श, Sh = ष). Writing words as they sound, the usual way (Abhisht Srivastava → अभिष्ट श्रीवास्तव), needs IndicXlit in the desktop app.
      </p>
    );
  }
  return (
    <p class="control-help tr-note is-warning" data-testid={testId}>
      Roman letters follow exact ITRANS spelling (aa = आ, sh = श, Sh = ष) until IndicXlit is downloaded. With it, write words as they sound: Abhisht Srivastava → अभिष्ट श्रीवास्तव.{' '}
      {setup.offers.length > 0 && (
        <button type="button" class="button button-small button-primary" disabled={setup.percent !== null} onClick={setup.download} data-testid={`${testId}-download`}>
          {setup.percent !== null ? `Downloading IndicXlit… ${setup.percent}%` : `Download IndicXlit (${formatSize(setup.size)})`}
        </button>
      )}
    </p>
  );
}

interface Spelling {
  /** The Roman word, with the "ai:" prefix the choices are kept under. */
  readonly source: string;
  readonly output: string;
  readonly options: readonly string[];
}

/** Buttons for picking another spelling of the words that have more than one. */
function SpellingChoices({ items, lang, dir, onChoose }: { items: readonly Spelling[]; lang: string; dir: 'ltr' | 'rtl'; onChoose: (source: string, spelling: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div class="tr-spellings" data-testid="tr-spellings">
      <span class="control-label">Other spellings</span>
      {items.map((part) => (
        <div key={part.source} class="tr-spelling-row">
          <span class="tr-spelling-word">{part.source.replace(/^ai:/, '')}</span>
          {part.options.map((option) => (
            <button
              key={option}
              type="button"
              class="button button-small"
              aria-pressed={option === part.output}
              lang={lang}
              dir={dir}
              onClick={() => onChoose(part.source, option)}
              data-testid="tr-spelling"
            >
              {option}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The latest 12 Roman words in `text` with more than one IndicXlit spelling, each once. */
function spellingsToPick(words: readonly string[], spellings: Record<string, string[]>, choices: Readonly<Record<string, string>>): Spelling[] {
  const recent = [...new Set([...words].reverse())].slice(0, 12).reverse();
  return recent.filter((w) => (spellings[w]?.length ?? 0) > 1).map((w) => ({ source: `ai:${w}`, output: choices[`ai:${w}`] ?? (spellings[w]?.[0] as string), options: spellings[w] as string[] }));
}

function readChoices(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, choice] of Object.entries(value as Record<string, unknown>).slice(-MAX_CHOICES)) {
    if (/^[a-z]{2,3}:./.test(key) && key.length <= 100 && typeof choice === 'string' && choice.length <= 100) out[key] = choice;
  }
  return out;
}

const readPrefs = (stored: Values | undefined): Prefs => {
  // Until the translator has its own, it starts with the server Video Dubbing uses.
  const dub = getSettings().toolOptions['video-dubbing'];
  const known = (code: unknown) => typeof code === 'string' && TRANSLATION_LANGUAGES.some((l) => l.code === code);
  return {
    from: stored?.from === 'auto' || known(stored?.from) ? (stored?.from as string) : 'auto',
    to: known(stored?.to) ? (stored?.to as string) : 'hi',
    server: typeof stored?.server === 'string' ? stored.server : typeof dub?.server === 'string' ? dub.server : OLLAMA,
    model: typeof stored?.model === 'string' ? stored.model : typeof dub?.chatModel === 'string' ? dub.chatModel : 'gemma3:12b',
    context: typeof stored?.context === 'string' ? stored.context : '',
    mode: MODES.some(([mode]) => mode === stored?.mode) ? (stored?.mode as Mode) : 'translate',
    typeLang: TYPING_LANGUAGES.some((l) => l.id === stored?.typeLang) ? (stored?.typeLang as string) : 'hi',
    digits: stored?.digits === true,
    keyboard: stored?.keyboard === true,
    // On unless turned off (the earlier switch, "ai", was off by default and is not carried over).
    sound: stored?.sound !== false,
    target: CONVERT_TARGETS.some((t) => t.id === stored?.target) ? (stored?.target as ConvertTarget) : 'iast',
    choices: readChoices(stored?.choices),
  };
};
const writePrefs = (p: Prefs): Values => ({ ...p });

/** The message in an error answer from Benchtop's translation server. */
function serverError(body: string): string {
  try {
    const reply = JSON.parse(new TextDecoder().decode(fromBase64(body))) as { error?: { message?: string } };
    return reply.error?.message || 'see its log';
  } catch {
    return 'see its log';
  }
}

const TEXT_FILES = ['txt', 'md', 'markdown', 'srt', 'vtt', 'csv', 'tsv', 'log', 'html', 'htm'];
const isText = (file: File) => file.type.startsWith('text/') || TEXT_FILES.includes(extensionOf(file.name));

/** The translation language for a typing language, if the translator knows it. */
const translatable = (id: string): string | null => (TRANSLATION_LANGUAGES.some((l) => l.code === id) ? id : null);

function Translator({ toolId }: { toolId: string }) {
  const [prefs, setPrefs] = usePersistentState(toolId, readPrefs, writePrefs);
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState('');
  const [typed, setTyped] = useState('');
  const [source, setSource] = useState('');
  const stop = useRef(false);
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs({ ...prefs, [key]: value });

  const detected = prefs.from === 'auto' && input.trim() ? detectLanguage(input) : null;
  const subtitles = subtitleFormat(input);
  const local = isLoopback(prefs.server);
  const status = networkStatus();
  const gate =
    !isDesktop && !status.ok
      ? 'Translating needs the Benchtop desktop app, which talks to the translation server on this computer. In a browser you can still type, transliterate and edit text here.'
      : '';
  const indic = prefs.model === 'indictrans2';
  // A model Benchtop's own translation server runs (rather than a chat model).
  const ownModel = indic || prefs.model.startsWith('hf:') || MODEL_CATALOGUE.some((m) => m.key === prefs.model);

  const load = async (file: File) => {
    setInput(await readTextFile(file));
    setFileName(file.name);
    setOutput('');
    setSummary('');
    if (prefs.mode !== 'translate') set('mode', 'translate');
  };
  useIncomingFiles((files) => void attempt(() => load(files[0] as File)), isText);

  const translate = () =>
    attempt(async () => {
      const text = input;
      if (!text.trim()) return;
      const fromCode = prefs.from === 'auto' ? detectLanguage(text) : prefs.from;
      const from = fromCode ? translationLanguage(fromCode) : null;
      const to = translationLanguage(prefs.to);
      if (from?.code === to.code) throw new Error(`The text is already in ${to.name}: choose another language to translate into.`);
      const unknown = [to, from].find((l) => l && !modelKnows(prefs.model, l.code));
      if (unknown)
        throw new Error(
          `${modelName(prefs.model)} does not translate ${unknown.name}. ${indic ? 'Download M2M-100 or NLLB-200 under “Translation models on this computer” for other languages, or use a chat model.' : 'Choose another model below.'}`,
        );
      if (!local && !status.ok) throw new Error(status.reason);
      const subs = subtitlePlan(text);
      const layout = subs ? null : plan(text);
      const pieces = subs ? subs.pieces : (layout?.pieces ?? []);
      if (!pieces.length) throw new Error('There are no words to translate.');
      const started = performance.now();
      stop.current = false;
      setBusy(true);
      setSummary('');
      setProgress({ done: 0, total: pieces.length });
      const write = (done: readonly string[]) => (subs ? subs.write(done) : layout ? rebuild(layout, done) : '');
      const ask = async (batch: string[]): Promise<string[] | null> => {
        const response = await netFor(prefs.server).http({
          url: prefs.server,
          method: 'POST',
          headers: [['content-type', 'application/json']],
          body: JSON.stringify(translationRequest(prefs.model, batch, from, to, prefs.context)),
          timeoutMs: 300_000,
          maxBody: 4_000_000,
        });
        if (response.status >= 400)
          throw new Error(
            `The translation server answered ${response.status} ${response.reason}${ownModel ? `: ${serverError(response.body)}` : `. Check its address and that the model “${prefs.model}” is there (for Ollama: ollama pull ${prefs.model})`}.`,
          );
        return parseChatReply(new TextDecoder().decode(fromBase64(response.body)), batch.length);
      };
      try {
        const done = await translatePieces(
          pieces,
          ask,
          (count, partial) => {
            setProgress({ done: count, total: pieces.length });
            setOutput(write(partial));
          },
          () => stop.current,
          indic ? 16 : 8,
        );
        setOutput(write(done));
        const seconds = (performance.now() - started) / 1000;
        setSummary(
          `${from ? from.name : 'Detected language'} → ${to.name}: ${pieces.length} ${subs ? 'subtitles' : pieces.length === 1 ? 'piece' : 'pieces'} in ${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s.`,
        );
      } finally {
        setBusy(false);
        setProgress(null);
      }
    });

  const outName = () => {
    const stem = (fileName || 'translation.txt').replace(/\.[^.]+$/, '');
    const ext = subtitles ?? (extensionOf(fileName) || 'txt');
    return `${stem}.${prefs.to}.${ext}`;
  };

  const state = prefs.mode === 'translate' ? (busy ? 'busy' : output ? 'done' : 'idle') : (prefs.mode === 'type' ? typed : source) ? 'done' : 'idle';

  return (
    <section class="tool tr" data-testid="tool" data-state={state}>
      {/* A plain wrapper: the clipped segmented control alone could be squeezed to nothing by the grid. */}
      <div class="tr-modes">
        <div class="segmented" role="radiogroup" aria-label="What to do with the text">
          {MODES.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={prefs.mode === mode}
              class={prefs.mode === mode ? 'is-active' : ''}
              disabled={busy && mode !== 'translate'}
              onClick={() => set('mode', mode)}
              data-testid={`tr-mode-${mode}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {prefs.mode === 'type' && (
        <TypingMode
          prefs={prefs}
          setPrefs={setPrefs}
          text={typed}
          setText={setTyped}
          toolId={toolId}
          onTranslate={(text, language) => {
            setInput(text);
            setOutput('');
            setFileName('');
            setSummary('');
            setPrefs({ ...prefs, mode: 'translate', from: translatable(language) ?? 'auto' });
          }}
        />
      )}

      {prefs.mode === 'convert' && <ConvertMode prefs={prefs} setPrefs={setPrefs} text={source} setText={setSource} toolId={toolId} />}

      {prefs.mode === 'translate' && (
        <>
          {gate && (
            <p class="notice" data-testid="tr-gate">
              {gate}
            </p>
          )}
          <div class="tr-bar">
            <label class="af-field">
              <span class="control-label">From</span>
              <select class="input" value={prefs.from} onChange={(e) => set('from', e.currentTarget.value)} data-testid="tr-from">
                <option value="auto">{detected ? `Detect (${translationLanguage(detected).name})` : 'Detect from the script'}</option>
                {TRANSLATION_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              class="button button-quiet tr-swap"
              title="Swap the languages and texts"
              aria-label="Swap the languages and texts"
              disabled={busy}
              onClick={() => {
                const from = prefs.from === 'auto' ? (detected ?? 'en') : prefs.from;
                setPrefs({ ...prefs, from: prefs.to, to: from });
                if (output) {
                  setInput(output);
                  setOutput(input);
                }
              }}
              data-testid="tr-swap"
            >
              <Icon name="swap" size={16} />
            </button>
            <label class="af-field">
              <span class="control-label">To</span>
              <select class="input" value={prefs.to} onChange={(e) => set('to', e.currentTarget.value)} data-testid="tr-to">
                {TRANSLATION_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            {busy ? (
              <button
                type="button"
                class="button"
                onClick={() => {
                  stop.current = true;
                }}
              >
                Stop
              </button>
            ) : (
              <button type="button" class="button button-primary" disabled={!input.trim() || !!gate} onClick={() => void translate()} data-testid="tr-translate">
                Translate
              </button>
            )}
            <span class="tr-status" role="status" data-testid="tr-status">
              {progress ? `Translating… ${progress.done} of ${progress.total}` : summary}
            </span>
          </div>

          <div class="tr-panes">
            <div class="pane">
              <div class="pane-header">
                <h2 class="pane-title">Original</h2>
                <span class="pane-meta">
                  {[fileName, subtitles ? `${subtitles.toUpperCase()} subtitles: times are kept` : '', input ? `${input.length.toLocaleString()} characters` : ''].filter(Boolean).join(' · ')}
                </span>
                <div class="pane-actions">
                  <button
                    type="button"
                    class="button button-small"
                    onClick={() =>
                      void attempt(async () => {
                        const file = await pickFile('.txt,.md,.srt,.vtt,.csv,.tsv,.html,.htm,text/*');
                        if (file) await load(file);
                      })
                    }
                  >
                    <Icon name="file" size={14} /> Open…
                  </button>
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    disabled={!input}
                    onClick={() => {
                      setInput('');
                      setOutput('');
                      setFileName('');
                      setSummary('');
                    }}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <textarea
                class="input tr-text"
                dir="auto"
                value={input}
                placeholder="Type or paste text, open a file or subtitles, or send text here from Text Recognition (OCR) or Transcription."
                onInput={(e) => setInput(e.currentTarget.value)}
                aria-label="Text to translate"
                data-testid="tr-input"
              />
            </div>
            <div class="pane">
              <div class="pane-header">
                <h2 class="pane-title">Translation</h2>
                <span class="pane-meta">{output ? 'You can correct it here' : ''}</span>
                <div class="pane-actions">
                  <button
                    type="button"
                    class="icon-button"
                    aria-label="Copy the translation"
                    title="Copy"
                    disabled={!output}
                    onClick={() =>
                      void attempt(async () => {
                        await copyText(output);
                        notify('Copied.');
                      })
                    }
                  >
                    <Icon name="copy" size={16} />
                  </button>
                  {detectIndicScript(output) && (
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      title="Write the translation in another script or in Roman letters"
                      onClick={() => {
                        setSource(output);
                        set('mode', 'convert');
                      }}
                      data-testid="tr-to-convert"
                    >
                      Convert script
                    </button>
                  )}
                  <button
                    type="button"
                    class="button button-small"
                    disabled={!output}
                    onClick={() =>
                      void attempt(async () => {
                        const saved = await saveFile(outName(), output, subtitles === 'vtt' ? 'text/vtt' : 'text/plain');
                        if (saved.saved) notify(`Saved to ${saved.location}`);
                      })
                    }
                    data-testid="tr-save"
                  >
                    Save
                  </button>
                  <SendTo disabled={!output} from={toolId} make={() => new File([output], outName(), { type: 'text/plain' })} />
                </div>
              </div>
              <textarea class="input tr-text" dir="auto" value={output} onInput={(e) => setOutput(e.currentTarget.value)} aria-label="Translation" data-testid="tr-output" />
            </div>
          </div>

          <details class="tr-server" open={!indic && prefs.server === OLLAMA}>
            <summary>
              Translation model: {modelName(prefs.model)} at {prefs.server}
            </summary>
            <div class="tr-server-body">
              <label class="af-field">
                <span class="control-label">Server (OpenAI-compatible chat address)</span>
                <input class="input" value={prefs.server} onInput={(e) => set('server', e.currentTarget.value)} spellcheck={false} data-testid="tr-server" />
              </label>
              <label class="af-field">
                <span class="control-label">Model</span>
                <input class="input" value={prefs.model} onInput={(e) => set('model', e.currentTarget.value)} spellcheck={false} data-testid="tr-model" />
              </label>
              <label class="af-field tr-context">
                <span class="control-label">What the text is about (optional; helps chat models with names and terms)</span>
                <input class="input" value={prefs.context} onInput={(e) => set('context', e.currentTarget.value)} />
              </label>
              <p class="control-help">
                Translation models on this computer (below) work offline: IndicTrans2 for English and India’s 22 scheduled languages; M2M-100, NLLB-200 or MADLAD-400 for Arabic, Chinese, Japanese,
                Russian and hundreds of other languages; or any Hugging Face translation model you add. A chat model also works: Ollama (ollama serve, then ollama pull gemma3:12b), LM Studio or a
                llama.cpp server. Servers on this computer always work; for one elsewhere on your network, turn on online checks in Settings.
              </p>
              <IndicPanel
                script={indicTransServer}
                useLabel="Use IndicTrans2"
                catalogue={MODEL_CATALOGUE}
                onReady={(address) => {
                  setPrefs({ ...prefs, server: address, model: 'indictrans2' });
                  notify('The translator now uses IndicTrans2 on this computer.');
                }}
                onModel={(address, model) => {
                  setPrefs({ ...prefs, server: address, model });
                  notify(`The translator now uses ${modelName(model)} on this computer.`);
                }}
              />
            </div>
          </details>
        </>
      )}
    </section>
  );
}

type SetPrefs = (next: Prefs | ((previous: Prefs) => Prefs)) => void;

/** Copy, save and send for a result pane. */
function ResultActions({ text, name, what, toolId, testId }: { text: string; name: string; what: string; toolId: string; testId: string }) {
  return (
    <>
      <button
        type="button"
        class="icon-button"
        aria-label={`Copy the ${what}`}
        title="Copy"
        disabled={!text}
        onClick={() =>
          void attempt(async () => {
            await copyText(text);
            notify('Copied.');
          })
        }
        data-testid={`${testId}-copy`}
      >
        <Icon name="copy" size={16} />
      </button>
      <button
        type="button"
        class="button button-small"
        disabled={!text}
        onClick={() =>
          void attempt(async () => {
            const saved = await saveFile(name, text, 'text/plain');
            if (saved.saved) notify(`Saved to ${saved.location}`);
          })
        }
        data-testid={`${testId}-save`}
      >
        Save
      </button>
      <SendTo disabled={!text} from={toolId} make={() => new File([text], name, { type: 'text/plain' })} />
    </>
  );
}

const GROUPS = [...new Set(TYPING_LANGUAGES.map((l) => l.group))];

/** Roman letters in, the language's script out, as you type (Universal Transliterator's rules). */
function TypingMode({
  prefs,
  setPrefs,
  text,
  setText,
  toolId,
  onTranslate,
}: {
  prefs: Prefs;
  setPrefs: SetPrefs;
  text: string;
  setText: (text: string) => void;
  toolId: string;
  onTranslate: (text: string, language: string) => void;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const language = typingLanguage(prefs.typeLang);
  const digits = hasNativeDigits(language.id);
  const prefix = `${language.id}:`;
  const choices = useMemo(() => {
    const own: Record<string, string> = {};
    for (const [key, value] of Object.entries(prefs.choices)) if (key.startsWith(prefix)) own[key.slice(prefix.length)] = value;
    return own;
  }, [prefs.choices, prefix]);
  const parts = useMemo(() => transliterateParts(text, language.id, { nativeDigits: prefs.digits && digits, choices }), [text, language.id, prefs.digits, digits, choices]);
  // IndicXlit: Roman words spelt by sound (desktop, once downloaded); the rules otherwise.
  const soundLanguage = XLIT_LANGUAGES.has(language.id);
  const setup = useXlitSetup();
  const bySound = prefs.sound && soundLanguage && setup.ready;
  const romanWords = useMemo(() => parts.filter((part) => part.kind === 'word' && ROMAN_WORD.test(part.source)).map((part) => part.source), [parts]);
  const { spellings, error: soundError } = useXlit(romanWords, language.id, bySound);
  const output = useMemo(
    () => parts.map((part) => (bySound && part.kind === 'word' && ROMAN_WORD.test(part.source) ? (choices[`ai:${part.source}`] ?? spellings[part.source]?.[0] ?? part.output) : part.output)).join(''),
    [parts, bySound, spellings, choices],
  );
  // Words with more than one spelling, each once (the latest last, at most 12).
  const ambiguous = useMemo((): readonly Spelling[] => {
    if (bySound) return spellingsToPick(romanWords, spellings, choices);
    const seen = new Map<string, (typeof parts)[number]>();
    for (const part of parts) {
      if (part.options.length > 1) {
        seen.delete(part.source);
        seen.set(part.source, part);
      }
    }
    return [...seen.values()].slice(-12);
  }, [parts, bySound, romanWords, spellings, choices]);
  const keys = keyboardFor(language.id);
  const dir = language.rtl ? 'rtl' : 'ltr';

  const choose = (word: string, spelling: string) =>
    setPrefs((previous) => {
      const next = { ...previous.choices };
      delete next[prefix + word];
      next[prefix + word] = spelling;
      const entries = Object.entries(next);
      return { ...previous, choices: Object.fromEntries(entries.slice(-MAX_CHOICES)) };
    });

  const insert = (key: string) => {
    const element = editor.current;
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    setText(text.slice(0, start) + key + text.slice(end));
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + key.length, start + key.length);
    });
  };

  return (
    <>
      <div class="tr-bar">
        <label class="af-field">
          <span class="control-label">Language</span>
          <select class="input" value={language.id} onChange={(e) => setPrefs({ ...prefs, typeLang: e.currentTarget.value })} data-testid="tr-type-language">
            {GROUPS.map((group) => (
              <optgroup key={group} label={group}>
                {TYPING_LANGUAGES.filter((l) => l.group === group).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {l.native}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {digits && (
          <label class="check tr-check">
            <input type="checkbox" checked={prefs.digits} onChange={(e) => setPrefs({ ...prefs, digits: e.currentTarget.checked })} data-testid="tr-type-digits" />
            <span>Native digits</span>
          </label>
        )}
        <button type="button" class="button button-small" aria-pressed={prefs.keyboard} onClick={() => setPrefs({ ...prefs, keyboard: !prefs.keyboard })} data-testid="tr-type-keyboard">
          On-screen keyboard
        </button>
        {XLIT_LANGUAGES.has(language.id) && (
          <button
            type="button"
            class="button button-small"
            aria-pressed={prefs.sound && isDesktop}
            disabled={!isDesktop}
            title={isDesktop ? 'Spell each word as it sounds with the IndicXlit model; off, Roman letters follow exact ITRANS spelling' : 'Needs the desktop app'}
            onClick={() => setPrefs({ ...prefs, sound: !prefs.sound })}
            data-testid="tr-type-ai"
          >
            Type by sound (AI)
          </button>
        )}
        {language.example && (
          <button type="button" class="button button-small button-quiet" onClick={() => setText(language.example)} data-testid="tr-type-example">
            Try “{language.example}”
          </button>
        )}
      </div>
      {soundLanguage && prefs.sound && <XlitNote setup={setup} error={soundError} testId="tr-type-ai-note" />}
      <p class="control-help tr-note" data-testid="tr-type-note">
        {language.engine === 'exact' ? 'Exact spelling' : language.engine === 'rules' ? 'Phonetic rules' : 'Keyboard'}:{' '}
        {/* Each "Roman → letter" pair is kept left to right, so right-to-left letters do not reorder the line. */}
        {language.note.split(' · ').map((item, index) => (
          <span key={item}>
            {index > 0 && ' · '}
            <span dir="ltr">{item}</span>
          </span>
        ))}
      </p>

      <div class="tr-panes">
        <div class="pane">
          <div class="pane-header">
            <h2 class="pane-title">{language.engine === 'keyboard' ? 'Text' : 'Roman letters'}</h2>
            <span class="pane-meta">{text ? `${text.length.toLocaleString()} characters` : ''}</span>
            <div class="pane-actions">
              <button type="button" class="button button-small button-quiet" disabled={!text} onClick={() => setText('')}>
                Clear
              </button>
            </div>
          </div>
          <textarea
            ref={editor}
            class="input tr-text"
            value={text}
            dir={language.engine === 'keyboard' ? dir : 'ltr'}
            spellcheck={false}
            autocomplete="off"
            autocapitalize="off"
            placeholder={language.engine === 'keyboard' ? KEYBOARD_PLACEHOLDER : `Type ${language.name} in Roman letters, for example: ${language.example}`}
            onInput={(e) => setText(e.currentTarget.value)}
            aria-label={`${language.name} in Roman letters`}
            data-testid="tr-type-input"
          />
        </div>
        <div class="pane">
          <div class="pane-header">
            <h2 class="pane-title">
              {language.name} <span lang={language.id}>{language.native}</span>
            </h2>
            <span class="pane-meta">{output ? 'Updates as you type' : ''}</span>
            <div class="pane-actions">
              {translatable(language.id) && (
                <button type="button" class="button button-small button-quiet" disabled={!output.trim()} onClick={() => onTranslate(output, language.id)} data-testid="tr-type-translate">
                  Translate this
                </button>
              )}
              <ResultActions text={output} name={`${language.id}.txt`} what="text" toolId={toolId} testId="tr-type" />
            </div>
          </div>
          <textarea class="input tr-text tr-script" lang={language.id} dir={dir} value={output} readOnly aria-label={`${language.name} text`} data-testid="tr-type-output" />
        </div>
      </div>

      <SpellingChoices items={ambiguous} lang={language.id} dir={dir} onChoose={choose} />

      {prefs.keyboard && (
        <div class="tr-keyboard" dir={keys.layout?.rtl ? 'rtl' : 'ltr'} lang={language.id} role="group" aria-label={`${keys.layout?.name ?? language.name} keyboard`} data-testid="tr-keyboard">
          {[...(keys.layout?.rows ?? []), ...(keys.marks.length ? [keys.marks] : [])].map((row, index) => (
            <div key={index} class="tr-key-row">
              {row.map((key) => (
                <button key={key} type="button" class="tr-key" title={key} aria-label={key} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(key)} data-testid="tr-key">
                  {MARK_ONLY.test(key) ? `◌${key}` : key}
                </button>
              ))}
            </div>
          ))}
          <div class="tr-key-row">
            <button type="button" class="tr-key tr-key-wide" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(' ')}>
              Space
            </button>
          </div>
        </div>
      )}
    </>
  );
}

const KEYBOARD_PLACEHOLDER = 'Type with the on-screen keyboard (turn it on above) or your system’s keyboard layout.';
/** A key that is only a vowel sign or mark, shown on a dotted circle. */
const MARK_ONLY = /^\p{M}+$/u;

/**
 * Text in any Indian script into another, or into Roman letters.  Roman words (names, labels)
 * are written in the chosen script as they sound, with IndicXlit when it is downloaded and
 * the exact ITRANS rules otherwise.
 */
function ConvertMode({ prefs, setPrefs, text, setText, toolId }: { prefs: Prefs; setPrefs: SetPrefs; text: string; setText: (text: string) => void; toolId: string }) {
  const script = text.trim() ? detectIndicScript(text) : null;
  const lang = isRomanization(prefs.target) ? null : SCRIPT_LANGUAGE[prefs.target];
  const romanWords = useMemo(() => (lang ? (text.match(/[A-Za-z]+/g) ?? []).filter((w) => ROMAN_WORD.test(w)) : []), [text, lang]);
  const setup = useXlitSetup();
  const bySound = lang !== null && setup.ready && romanWords.length > 0;
  const { spellings, error } = useXlit(romanWords, lang ?? 'hi', bySound);
  const prefix = `${lang ?? 'hi'}:`;
  const choices = useMemo(() => {
    const own: Record<string, string> = {};
    for (const [key, value] of Object.entries(prefs.choices)) if (key.startsWith(prefix)) own[key.slice(prefix.length)] = value;
    return own;
  }, [prefs.choices, prefix]);
  const output = useMemo(() => {
    if (!lang) return convertIndic(text, prefs.target);
    return text.replace(/[A-Za-z]+|[^A-Za-z]+/g, (run) => {
      if (!/^[A-Za-z]/.test(run)) return convertIndic(run, prefs.target);
      return (bySound && (choices[`ai:${run}`] ?? spellings[run]?.[0])) || transliterate(run, lang);
    });
  }, [text, prefs.target, lang, bySound, spellings, choices]);
  const toPick = bySound ? spellingsToPick(romanWords, spellings, choices) : [];
  const choose = (source: string, spelling: string) =>
    setPrefs((previous) => {
      const next = { ...previous.choices };
      delete next[prefix + source];
      next[prefix + source] = spelling;
      return { ...previous, choices: Object.fromEntries(Object.entries(next).slice(-MAX_CHOICES)) };
    });
  const target = CONVERT_TARGETS.find((t) => t.id === prefs.target);
  const roman = romanWords.length > 0;
  const from = roman
    ? `${script ? `${script} and ` : ''}Roman letters (${bySound ? 'read as they sound, with IndicXlit' : 'read as ITRANS spelling'})`
    : script
      ? `${script} (found in the text)`
      : 'Any Indian script, or names and words in Roman letters';
  return (
    <>
      <div class="tr-bar">
        <span class="af-field">
          <span class="control-label">From</span>
          <span class="tr-detected" data-testid="tr-convert-detected">
            {from}
          </span>
        </span>
        <button
          type="button"
          class="button button-quiet tr-swap"
          title="Convert the result back"
          aria-label="Convert the result back"
          disabled={!script || isRomanization(prefs.target)}
          onClick={() => {
            if (!script || isRomanization(prefs.target)) return;
            setText(output);
            setPrefs({ ...prefs, target: script });
          }}
          data-testid="tr-convert-swap"
        >
          <Icon name="swap" size={16} />
        </button>
        <label class="af-field">
          <span class="control-label">To</span>
          <select class="input" value={prefs.target} onChange={(e) => setPrefs({ ...prefs, target: e.currentTarget.value as ConvertTarget })} data-testid="tr-convert-to">
            <optgroup label="Scripts">
              {INDIC_SCRIPTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </optgroup>
            <optgroup label="Roman letters">
              {ROMANIZATIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>
      <p class="control-help tr-note">
        Devanagari, Bengali, Assamese, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam and Sinhala, in each script’s own spelling (Gurmukhi addak, Malayalam chillu letters, Odia ୱ, Tamil’s
        nearest letters for aspirates). Simple Roman is an English-style spelling for labels and names.
      </p>
      {roman && <XlitNote setup={setup} error={error} testId="tr-convert-sound" />}
      <div class="tr-panes">
        <div class="pane">
          <div class="pane-header">
            <h2 class="pane-title">Text</h2>
            <span class="pane-meta">{text ? `${text.length.toLocaleString()} characters` : ''}</span>
            <div class="pane-actions">
              <button type="button" class="button button-small button-quiet" disabled={!text} onClick={() => setText('')}>
                Clear
              </button>
            </div>
          </div>
          <textarea
            class="input tr-text tr-script"
            value={text}
            placeholder="Paste text in any Indian script, or names and words in Roman letters, for example: नमस्ते भारत, ನಮಸ್ಕಾರ or Abhisht Srivastava"
            onInput={(e) => setText(e.currentTarget.value)}
            aria-label="Text to convert"
            data-testid="tr-convert-input"
          />
        </div>
        <div class="pane">
          <div class="pane-header">
            <h2 class="pane-title">{target?.name ?? 'Result'}</h2>
            <div class="pane-actions">
              <ResultActions text={output} name={`converted.${prefs.target.toLowerCase()}.txt`} what="result" toolId={toolId} testId="tr-convert" />
            </div>
          </div>
          <textarea class="input tr-text tr-script" value={output} readOnly aria-label={`${target?.name ?? 'Converted'} text`} data-testid="tr-convert-output" />
        </div>
      </div>
      {lang && <SpellingChoices items={toPick} lang={lang} dir="ltr" onChoose={choose} />}
    </>
  );
}

export default defineCustomTool(Translator);
