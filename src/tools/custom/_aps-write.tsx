/** The Write view: the script of a chapter, computer voices, and how words are said. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { newId } from '../../lib/audio/timeline';
import { pdfText } from '../../lib/documents';
import { LANGUAGES, voiceSpeaks } from '../../lib/dubbing';
import { type Manuscript, readingTime, readManuscript, scriptWords } from '../../lib/podcast/manuscript';
import { creditsFor, newItem, type Project, sayDuration, type VoiceRole, words } from '../../lib/podcast/model';
import { readScript, scriptText } from '../../lib/podcast/script';
import { isDesktop, pickFile, readBinaryFile } from '../../platform';
import { runJob } from '../../platform/ai';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { itemsOf, ModelRow, useModels } from './_ai';
import { useStudio } from './_aps-state';
import { modelFor, readable, speakItem } from './_aps-voice';

export const MANUSCRIPTS = '.epub,.docx,.docm,.odt,.pdf,.html,.htm,.xhtml,.md,.markdown,.txt';

/** Reads a manuscript of any kind; the text of a PDF comes from the PDF reader first. */
export async function openManuscript(file: File): Promise<Manuscript> {
  const { bytes } = await readBinaryFile(file);
  if (!/\.pdf$/i.test(file.name)) return readManuscript(file.name, bytes);
  const text = await pdfText(bytes);
  return readManuscript(file.name.replace(/\.pdf$/i, '.txt'), new TextEncoder().encode(text));
}

/** A manuscript's chapters as items of a project; books keep their credits around them. */
export function withChapters(p: Project, m: Manuscript): Project {
  const role = p.kind === 'audiobook' ? 'chapter' : p.kind === 'guide' ? 'stop' : 'episode';
  const chapters = m.chapters.map((c, i) => newItem(role, c.title, p.kind, { script: c.blocks, number: p.kind === 'audiobook' ? null : i + 1 }));
  const recorded = p.items.filter((i) => i.timeline.tracks.some((t) => t.clips.length) || i.script.length || i.role === 'opening' || i.role === 'closing');
  const opening = recorded.filter((i) => i.role === 'opening');
  const closing = recorded.filter((i) => i.role === 'closing');
  const rest = recorded.filter((i) => i.role !== 'opening' && i.role !== 'closing');
  const named = p.title.startsWith('Untitled') || !p.title.trim();
  const next = {
    ...p,
    title: named && m.title ? m.title : p.title,
    author: p.author || m.author,
    language: m.language ? m.language.toLowerCase() : p.language,
    publisher: p.publisher || m.publisher,
    description: p.description || m.description,
    isbn: p.isbn || m.isbn,
    items: [...opening, ...rest, ...chapters, ...closing],
  };
  return next;
}

export function WriteView() {
  const s = useStudio();
  const { item, project } = s;
  const [text, setText] = useState(() => scriptText(item.script, project.voices));
  const shown = useRef(item.id);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<string | null>(null);

  const keep = () => {
    clearTimeout(timer.current);
    if (pending.current === null) return;
    const value = pending.current;
    pending.current = null;
    s.changeItem((i) => ({ ...i, script: readScript(value, i.script, s.project.voices) }), shown.current);
  };
  const keeper = useRef(keep);
  keeper.current = keep;
  useEffect(() => () => keeper.current(), []);
  // Another chapter, or a script changed elsewhere, is shown afresh.
  if (shown.current !== item.id) {
    keep();
    shown.current = item.id;
    setText(scriptText(item.script, project.voices));
  }
  const version = item.script;
  const typed = useRef(version);
  useEffect(() => {
    if (typed.current === version || pending.current !== null) return;
    typed.current = version;
    if (scriptText(readScript(text, version, project.voices), project.voices) !== scriptText(version, project.voices)) setText(scriptText(version, project.voices));
  });

  const type = (value: string) => {
    setText(value);
    pending.current = value;
    clearTimeout(timer.current);
    timer.current = setTimeout(keep, 500);
  };
  const count = scriptWords(item.script);
  const all = project.items.reduce((n, i) => n + scriptWords(i.script), 0);

  const bring = () =>
    attempt(async () => {
      const file = await pickFile(MANUSCRIPTS);
      if (!file) return;
      const m = await openManuscript(file);
      keep();
      const first = m.chapters.length;
      s.change((p) => withChapters(p, m));
      if (m.cover && !s.project.cover) {
        const name = `cover-${newId()}.${m.cover.type === 'image/png' ? 'png' : 'jpg'}`;
        await s.store.put(name, m.cover.bytes);
        s.change((p) => ({ ...p, cover: name }));
      }
      const open = s.project.items.find((i) => i.script.length && i.script === m.chapters[0].blocks) ?? s.project.items.find((i) => i.script.length);
      if (open) s.open(open.id, 'write');
      notify(`${first} ${first === 1 ? 'chapter' : 'chapters'} from ${file.name}.`);
    });

  return (
    <div class="aps-write">
      <div class="aps-page">
        <div class="aps-row">
          <button type="button" class="button" onClick={bring} data-testid="aps-manuscript">
            <Icon name="open" size={14} /> Bring in a manuscript…
          </button>
          {(item.role === 'opening' || item.role === 'closing') && (
            <button
              type="button"
              class="button"
              onClick={() => {
                pending.current = null;
                const blocks = creditsFor(s.project, item.role as 'opening' | 'closing');
                s.changeItem({ script: blocks });
                setText(scriptText(blocks, project.voices));
              }}
              data-testid="aps-credits"
            >
              Write the credits
            </button>
          )}
          <span class="aps-count" data-testid="aps-count">
            {count.toLocaleString()} words, about {sayDuration(readingTime(count))} to read
            {all > count ? ` (${sayDuration(readingTime(all))} in all)` : ''}
          </span>
        </div>
        <textarea
          class="aps-script"
          value={text}
          onInput={(e) => type(e.currentTarget.value)}
          onBlur={keep}
          aria-label={`Script of ${item.title}`}
          placeholder={`Write or paste what is read in this ${words[project.kind].one}.\n\n# A line like this is a heading, and is read aloud\n\n> A line like this is a note for the reader, and is not read`}
          spellcheck
          lang={project.language}
          data-testid="aps-script"
        />
      </div>
      <VoicePanel onBefore={keep} />
    </div>
  );
}

function VoicePanel({ onBefore }: { onBefore: () => void }) {
  const s = useStudio();
  const { project, item } = s;
  const { status, progress } = useModels();
  const voices = itemsOf(status, 'voice');
  const setRole = (id: string, change: Partial<VoiceRole>) => s.change((p) => ({ ...p, voices: p.voices.map((v) => (v.id === id ? { ...v, ...change } : v)) }));
  const missing = [...new Set(project.voices.map((v) => modelFor(v, project.language, status)))].map((id) => voices.find((v) => v.id === id)).filter((v) => v && !v.installed);
  const code = project.language.split('-')[0];
  const spoken = !voices.length || voices.some((v) => voiceSpeaks(v.id, code));
  const busy = s.works.length > 0;
  const changed = item.timeline.tracks.some((t) => t.clips.some((c) => project.sounds[c.sound]?.how === 'spoken'));

  const read = (again: boolean, everything = false) =>
    attempt(async () => {
      onBefore();
      const items = everything ? s.project.items.filter((i) => readable(i.script).length) : [s.item];
      let n = 0;
      for (const i of items) n += await speakItem(s, s.project.items.find((x) => x.id === i.id) ?? i, status, again);
      notify(n ? `Read ${n} ${n === 1 ? 'paragraph' : 'paragraphs'} aloud.` : 'Nothing had changed, so nothing was read again.');
    });
  const sample = (role: VoiceRole) =>
    attempt(async () => {
      const model = modelFor(role, project.language, status);
      const text =
        readable(item.script)
          .find((b) => b.kind === 'text')
          ?.text.slice(0, 160) ?? 'This is how I sound when I read a book aloud.';
      const out = await s.work(`Trying ${role.name}`, () => runJob({ op: 'speak', model, options: { text, rate: role.rate, speaker: role.speaker } }));
      const url = URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: 'audio/wav' }));
      const a = new Audio(url);
      a.onended = () => URL.revokeObjectURL(url);
      await a.play();
    });

  return (
    <aside class="aps-side" aria-label="Voices">
      <label class="control">
        <span class="control-label">Language</span>
        <select class="input" value={project.language.split('-')[0]} onChange={(e) => s.change((p) => ({ ...p, language: e.currentTarget.value }))}>
          {!LANGUAGES.some((l) => l.code === project.language.split('-')[0]) && <option value={project.language.split('-')[0]}>{project.language}</option>}
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <h3>Read by a computer voice</h3>
      {!isDesktop ? (
        <p class="aps-hint">Computer voices need the desktop app. Here you can write, record and publish.</p>
      ) : !spoken ? (
        <p class="aps-hint">
          No computer voice here speaks {LANGUAGES.find((l) => l.code === code)?.name ?? project.language} yet, so a person has to read this. There are voices for English, Hindi, Malayalam and Nepali.
        </p>
      ) : (
        <>
          <ul class="aps-voices">
            {project.voices.map((v, i) => (
              <li key={v.id}>
                <div class="aps-row">
                  <input class="input" value={v.name} aria-label={`Name of voice ${i + 1}`} onInput={(e) => setRole(v.id, { name: e.currentTarget.value })} />
                  {i > 0 && (
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      aria-label={`Remove ${v.name}`}
                      onClick={() => s.change((p) => ({ ...p, voices: p.voices.filter((x) => x.id !== v.id) }))}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </div>
                <select class="input" aria-label={`Voice of ${v.name}`} value={modelFor(v, project.language, status)} onChange={(e) => setRole(v.id, { model: e.currentTarget.value })}>
                  {voices.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.installed ? '' : ' (download)'}
                    </option>
                  ))}
                </select>
                <div class="aps-row">
                  <label class="aps-slide">
                    Speed {v.rate.toFixed(2)}×
                    <input type="range" min={0.7} max={1.4} step={0.05} value={v.rate} onInput={(e) => setRole(v.id, { rate: Number(e.currentTarget.value) })} />
                  </label>
                  <button type="button" class="button button-small" disabled={busy || !voices.find((m) => m.id === modelFor(v, project.language, status))?.installed} onClick={() => sample(v)}>
                    Try
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            class="button button-small"
            onClick={() => s.change((p) => ({ ...p, voices: [...p.voices, { id: newId(), name: `Voice ${p.voices.length + 1}`, model: '', rate: 1, speaker: 0 }] }))}
          >
            Add a voice
          </button>
          {project.voices.length > 1 && <p class="aps-hint">Start a paragraph with “{project.voices[1].name}:” to give it to that voice.</p>}
          {missing.length > 0 && <ul class="ai-model-list">{missing.map((m) => m && <ModelRow key={m.id} item={m} p={progress[m.id]} />)}</ul>}
          <div class="aps-row">
            <button type="button" class="button button-primary" disabled={busy || missing.length > 0 || !readable(item.script).length} onClick={() => read(false)} data-testid="aps-speak">
              {changed ? 'Read what changed' : 'Read this aloud'}
            </button>
            {project.items.length > 1 && (
              <button type="button" class="button" disabled={busy || missing.length > 0} onClick={() => read(false, true)}>
                Read everything
              </button>
            )}
          </div>
          <p class="aps-hint">Paragraphs you recorded yourself are left alone. Audible takes only human narration unless it has agreed otherwise.</p>
        </>
      )}
      <h3>Say it differently</h3>
      <p class="aps-hint">For names and abbreviations the voice gets wrong.</p>
      <ul class="aps-say">
        {project.sayAs.map((r, i) => (
          <li key={i} class="aps-row">
            <input
              class="input"
              value={r.from}
              placeholder="NCSM"
              aria-label={`Word ${i + 1}`}
              onInput={(e) => s.change((p) => ({ ...p, sayAs: p.sayAs.map((x, k) => (k === i ? { ...x, from: e.currentTarget.value } : x)) }))}
            />
            <input
              class="input"
              value={r.to}
              placeholder="N C S M"
              aria-label={`Say word ${i + 1} as`}
              onInput={(e) => s.change((p) => ({ ...p, sayAs: p.sayAs.map((x, k) => (k === i ? { ...x, to: e.currentTarget.value } : x)) }))}
            />
            <button type="button" class="button button-small button-quiet" aria-label={`Remove rule ${i + 1}`} onClick={() => s.change((p) => ({ ...p, sayAs: p.sayAs.filter((_, k) => k !== i) }))}>
              <Icon name="close" size={13} />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" class="button button-small" onClick={() => s.change((p) => ({ ...p, sayAs: [...p.sayAs, { from: '', to: '' }] }))}>
        Add a word
      </button>
    </aside>
  );
}
