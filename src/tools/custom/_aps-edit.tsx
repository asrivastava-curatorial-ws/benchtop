/** The Edit view: the timeline with its tracks, the text of what was said to cut by, and each voice's processing. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BINS, FFT_SIZE, matchCurve, PLAIN, response, spectrumOf, VOICE_PRESETS, type VoiceChain } from '../../lib/audio/dsp';
import { bestShift } from '../../lib/audio/fft';
import { readId3 } from '../../lib/audio/id3';
import { stretch } from '../../lib/audio/jobs';
import { byteToDb, type Peaks } from '../../lib/audio/peaks';
import {
  type Clip,
  clipEnd,
  duration,
  findClip,
  frames,
  longPauses,
  moveClips,
  newId,
  newTrack,
  RATE,
  removeRanges,
  type Timeline,
  type Track,
  updateClip,
  updateTrack,
} from '../../lib/audio/timeline';
import { formatBytes } from '../../lib/bytes';
import { isOut, sayDuration } from '../../lib/podcast/model';
import { clock, cutFor, findFillers, findStumbles, paragraphs, timelineWords, untranscribed } from '../../lib/podcast/transcript';
import { parseSubtitles } from '../../lib/subtitles';
import { isDesktop, pickFile, pickFiles, readTextFile } from '../../platform';
import { pickPaths } from '../../platform/ai';
import { mediaReport } from '../../platform/convert';
import { revealSounds } from '../../platform/sounds';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { chosenModel, itemsOf, ModelPicker, ModelRow, useModels } from './_ai';
import { type Studio, useStudio } from './_aps-state';
import { addMarker, copyRange, hueOf, Meter, pasteAt, removeSelected, splitHere, TimelineView } from './_aps-timeline';
import { transcribeItem, wordsFromCues } from './_aps-voice';
import { CommitInput, Segmented } from './_shared';

export const SOUND_FILES = ['wav', 'mp3', 'm4a', 'm4b', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wma', 'aif', 'aiff', 'mp4', 'mov', 'mkv', 'webm', 'avi', 'amr', '3gp'];

const KEYS: readonly (readonly [string, string])[] = [
  ['Space', 'Play and pause'],
  ['← →', 'One second back or on; with Shift a twentieth'],
  ['[ ]', 'To the edge or marker before or after'],
  ['Home End', 'To the start or the end'],
  ['I O', 'Mark from here, mark to here'],
  ['S', 'Split'],
  ['Delete', 'Take out and close up; with Shift the gap stays'],
  ['M', 'Chapter mark'],
  ['Enter', 'Choose the clip under the line'],
  ['+ − 0', 'Zoom in, out, show everything'],
  ['Ctrl Z', 'Undo; with Shift redo'],
  ['Ctrl C', 'Copy; Ctrl X cuts, Ctrl V pastes'],
];

/** Asks for sounds and brings them in. Chapters in a file become markers. */
export async function addSounds(s: Studio, at: number, track?: string): Promise<number> {
  const list: ({ name: string; token: string } | File)[] = isDesktop ? await pickPaths(true, [{ name: 'Sound and video', extensions: SOUND_FILES }]) : await pickFiles('audio/*,video/*');
  return placeSounds(s, list, at, track);
}
export async function placeSounds(s: Studio, list: readonly ({ name: string; token: string } | File)[], at: number, track?: string): Promise<number> {
  let where = at;
  // It belongs to the chapter that was open, also when another one is opened meanwhile.
  const { itemId } = s;
  for (const f of list) {
    const id = await s.bringIn(f);
    s.place(id, where, track, itemId);
    const marks = await chaptersIn(f).catch(() => []);
    if (marks.length > 1) {
      const start = where;
      s.edit(
        (t) => ({
          ...t,
          markers: [...t.markers, ...marks.map((m) => ({ id: newId(), at: start + Math.round(m.start * RATE), title: m.title, kind: 'chapter' as const }))].sort((a, b) => a.at - b.at),
        }),
        undefined,
        itemId,
      );
    }
    if (track) where += s.project.sounds[id].frames;
  }
  return list.length;
}
async function chaptersIn(f: { name: string; token: string } | File): Promise<{ title: string; start: number }[]> {
  if (f instanceof File)
    return /\.mp3$/i.test(f.name) ? (readId3(new Uint8Array(await f.slice(0, 4 << 20).arrayBuffer()))?.chapters.map((c) => ({ title: c.title, start: c.start / 1000 })) ?? []) : [];
  const said = (await mediaReport(f.token)) as { chapters?: { start_time?: string; tags?: { title?: string } }[] };
  return (said.chapters ?? []).map((c, i) => ({ title: c.tags?.title ?? `Part ${i + 1}`, start: Number(c.start_time) || 0 }));
}

export function EditView() {
  const s = useStudio();
  const [side, setSide] = useState<'text' | 'sound' | 'clip'>('text');
  const [track, setTrack] = useState<string | null>(null);
  const t = s.timeline;
  const chosen = [...s.selection.clips][0];
  // A clip that was just chosen shows its own panel, once.
  const lastClip = useRef<string | undefined>(undefined);
  if (chosen !== lastClip.current) {
    lastClip.current = chosen;
    if (chosen && side !== 'clip') setSide('clip');
    else if (!chosen && side === 'clip') setSide('text');
  }
  const voice = t.tracks.find((k) => k.id === track) ?? t.tracks[0];
  const end = duration(t);
  return (
    <div class="aps-edit">
      <Tools />
      <div class="aps-tracks">
        <div class="aps-heads">
          <div class="aps-heads-top">
            <Meter read={() => s.player.level} label="Level of what is playing" />
          </div>
          {t.tracks.map((k, i) => (
            <TrackHead
              key={k.id}
              track={k}
              index={i}
              on={side === 'sound' && voice?.id === k.id}
              onSound={() => {
                setTrack(k.id);
                setSide('sound');
              }}
            />
          ))}
          <div class="aps-row aps-add">
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                s.edit((q) => ({
                  ...q,
                  tracks: [...q.tracks, newTrack('voice', `Voice ${q.tracks.filter((x) => x.kind === 'voice').length + 1}`, { preset: 'podcast', chain: VOICE_PRESETS[2].chain, armed: false })],
                }))
              }
            >
              + Voice
            </button>
            <button type="button" class="button button-small" onClick={() => s.edit((q) => ({ ...q, tracks: [...q.tracks, newTrack('music', 'Music')] }))}>
              + Music
            </button>
          </div>
        </div>
        <TimelineView />
      </div>
      {end === 0 && (
        <p class="aps-start">
          {isOut(s.item) ? `This episode is out already, at ${s.item.remote?.url}. It stays there unless you put another sound here.` : 'Nothing is on the timeline yet.'}{' '}
          <button type="button" class="button button-small button-primary" onClick={() => s.show('record')}>
            Record
          </button>{' '}
          or{' '}
          <button type="button" class="button button-small" onClick={() => attempt(async () => void (await addSounds(s, 0, t.tracks[0]?.id)))} data-testid="aps-add-first">
            bring in a sound…
          </button>
        </p>
      )}
      <div class="aps-panel">
        <Segmented
          label="Panel"
          value={side}
          onChange={setSide}
          choices={[
            { value: 'text', label: 'Text' },
            { value: 'sound', label: 'Voice and track' },
            { value: 'clip', label: 'Clip' },
          ]}
        />
        {side === 'text' && <TextPanel />}
        {side === 'sound' && voice && <SoundPanel track={voice} />}
        {side === 'clip' && <ClipPanel id={chosen} />}
      </div>
      <details class="aps-keys">
        <summary>Keys</summary>
        <dl>
          {KEYS.map(([k, does]) => (
            <div key={k}>
              <dt>
                {k.split(' ').map((x) => (
                  <kbd key={x}>{x}</kbd>
                ))}
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/* --------------------------------------------------------------------- the tools -- */

function Tools() {
  const s = useStudio();
  const now = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let id = 0;
    const tick = () => {
      if (now.current) now.current.textContent = `${clock(s.position)}.${Math.floor(((s.position / RATE) % 1) * 10)}`;
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [s]);
  const { range, clips } = s.selection;
  const some = !!range || clips.size > 0;
  return (
    <div class="aps-tools" role="toolbar" aria-label="Edit">
      <button type="button" class="button button-quiet" onClick={() => s.seek(0)} aria-label="To the start">
        <Icon name="back" size={15} />
      </button>
      <button type="button" class="button button-primary" onClick={() => s.toggle()} aria-label={s.player.playing ? 'Pause' : 'Play'} data-testid="aps-play">
        <Icon name={s.player.playing ? 'pause' : 'play'} size={15} />
      </button>
      <span class="aps-time" data-testid="aps-time">
        <span ref={now}>0:00.0</span> / {sayDuration(duration(s.timeline) / RATE)}
      </span>
      <button
        type="button"
        class={`button button-quiet${s.loop ? ' is-active' : ''}`}
        aria-pressed={s.loop}
        onClick={() => {
          s.loop = !s.loop;
          s.emit();
        }}
        title="Plays the marked stretch over and over"
        aria-label="Loop the marked stretch"
      >
        <Icon name="loop" size={15} />
      </button>
      <span class="aps-gap" />
      <button type="button" class="button button-quiet" onClick={() => s.undo()} disabled={!s.canUndo} aria-label="Undo" data-testid="aps-undo">
        <Icon name="undo" size={15} />
      </button>
      <button type="button" class="button button-quiet" onClick={() => s.undo(false)} disabled={!s.canRedo} aria-label="Redo">
        <Icon name="redo" size={15} />
      </button>
      <button type="button" class="button" onClick={() => splitHere(s)} title="S" data-testid="aps-split">
        <Icon name="scissors" size={14} /> Split
      </button>
      <button type="button" class="button" onClick={() => removeSelected(s)} disabled={!some} title="Delete. With Shift the gap stays." data-testid="aps-delete">
        Take out
      </button>
      <button type="button" class="button button-quiet" onClick={() => copyRange(s)} disabled={!some}>
        Copy
      </button>
      <button type="button" class="button button-quiet" onClick={() => pasteAt(s)}>
        Paste
      </button>
      <button type="button" class="button button-quiet" onClick={() => addMarker(s)} title="M">
        <Icon name="flag" size={14} /> Chapter
      </button>
      <span class="aps-gap" />
      <button type="button" class="button" onClick={() => attempt(async () => void (await addSounds(s, s.position)))} data-testid="aps-add">
        <Icon name="open" size={14} /> Bring in sound…
      </button>
    </div>
  );
}

function TrackHead({ track: k, index, on, onSound }: { track: Track; index: number; on: boolean; onSound: () => void }) {
  const s = useStudio();
  const set = (change: Partial<Track>, key?: string) => s.edit((t) => updateTrack(t, k.id, change), key);
  return (
    <div class={`aps-head${on ? ' is-on' : ''}`} style={{ '--hue': `var(${hueOf(index)})` }}>
      <input class="aps-name" value={k.name} aria-label={`Name of track ${index + 1}`} onInput={(e) => set({ name: e.currentTarget.value }, `name${k.id}`)} />
      <div class="aps-row">
        <button type="button" class={`aps-ms${k.mute ? ' is-on' : ''}`} aria-pressed={k.mute} aria-label={`Mute ${k.name}`} onClick={() => set({ mute: !k.mute })}>
          M
        </button>
        <button type="button" class={`aps-ms${k.solo ? ' is-on' : ''}`} aria-pressed={k.solo} aria-label={`Only ${k.name}`} onClick={() => set({ solo: !k.solo })}>
          S
        </button>
        <button type="button" class="button button-small" onClick={onSound} aria-pressed={on} data-testid={`aps-sound-${index}`}>
          {k.kind === 'voice' ? (VOICE_PRESETS.find((p) => p.id === k.preset)?.name ?? 'Own setting') : 'Track'}
        </button>
      </div>
      <input
        type="range"
        min={-30}
        max={12}
        step={0.5}
        value={k.gain}
        aria-label={`Volume of ${k.name}, ${k.gain} dB`}
        title={`${k.gain} dB`}
        onInput={(e) => set({ gain: Number(e.currentTarget.value) }, `gain${k.id}`)}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------- the text -- */

function TextPanel() {
  const s = useStudio();
  const { item, project } = s;
  const { status, progress } = useModels();
  const [model, setModel] = useState('');
  const [picked, setPicked] = useState<{ a: number; b: number } | null>(null);
  const english = project.language.startsWith('en');
  const speech = chosenModel(status, 'speech', model, english ? undefined : (i) => i.multilingual);
  const modelItem = itemsOf(status, 'speech').find((i) => i.id === speech);
  const list = useMemo(() => timelineWords(item.timeline, project.transcripts), [item.timeline, project.transcripts]);
  const parts = useMemo(() => paragraphs(list), [list]);
  const missing = untranscribed(item.timeline, project.transcripts);
  const index = useMemo(() => new Map(list.map((w, i) => [w, i])), [list]);
  const several = new Set(parts.map((p) => p.track)).size > 1;
  const box = useRef<HTMLDivElement>(null);
  const range = s.selection.range;
  const fillers = useMemo(() => findFillers(list, project.fillers), [list, project.fillers]);
  const stumbles = useMemo(() => findStumbles(list), [list]);
  const pauses = useMemo(() => (duration(item.timeline) ? longPauses(item.timeline, s.peaksOf, -42, frames(1)) : []), [item.timeline, s.peaks.size]);

  // The word being heard is marked, straight in the page.
  useEffect(() => {
    let id = 0;
    let last: Element | null = null;
    const tick = () => {
      if (s.player.playing) {
        const at = s.position;
        let lo = 0;
        let hi = list.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (list[mid].from <= at) lo = mid;
          else hi = mid - 1;
        }
        const el = box.current?.querySelector(`[data-w="${lo}"]`) ?? null;
        if (el !== last) {
          last?.classList.remove('is-heard');
          el?.classList.add('is-heard');
          last = el;
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(id);
      last?.classList.remove('is-heard');
    };
  }, [list, s]);

  // An hour of speech is nine thousand words; they are only made again when they change.
  const body = useMemo(
    () =>
      parts.map((p) => (
        <p key={`${p.track}-${p.from}`}>
          {several && <b>{p.speaker}</b>}
          {p.words.map((w) => {
            const i = index.get(w) as number;
            const inside = range ? w.from < range.to && w.to > range.from : false;
            return (
              <span key={i} data-w={i} class={`${inside ? 'is-in' : ''}${w.sure < 0.45 ? ' is-unsure' : ''}`}>
                {w.text}{' '}
              </span>
            );
          })}
        </p>
      )),
    [parts, index, several, range?.from, range?.to],
  );
  const mark = (a: number, b: number) => {
    setPicked({ a, b });
    const cut = { from: list[a].from, to: list[b].to };
    s.select({ range: cut, clips: new Set() });
    s.playhead = cut.from;
    s.emit();
  };
  const down = (e: PointerEvent) => {
    const w = (e.target as HTMLElement).closest<HTMLElement>('[data-w]');
    if (!w) return;
    const a = Number(w.dataset.w);
    if (e.shiftKey && picked) {
      mark(Math.min(picked.a, a), Math.max(picked.b, a));
      return;
    }
    mark(a, a);
    const move = (ev: PointerEvent) => {
      const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-w]');
      if (!under || !box.current?.contains(under)) return;
      const b = Number(under.dataset.w);
      mark(Math.min(a, b), Math.max(a, b));
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    e.preventDefault();
    box.current?.focus({ preventScroll: true });
  };
  const cut = (runs: readonly [number, number][]) => {
    s.edit((t) =>
      removeRanges(
        t,
        runs.map(([a, b]) => cutFor(list, a, b)),
      ),
    );
    s.select({ range: null, clips: new Set() });
    setPicked(null);
  };
  const keys = (e: KeyboardEvent) => {
    if (!picked) return;
    if (e.key === 'Delete' || e.key === 'Backspace') cut([[picked.a, picked.b + 1]]);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const d = e.key === 'ArrowRight' ? 1 : -1;
      const b = Math.max(0, Math.min(list.length - 1, picked.b + d));
      if (e.shiftKey) mark(Math.min(picked.a, b), Math.max(picked.a, b));
      else mark(b, b);
    } else if (e.key === 'Enter' || e.key === ' ') s.playRange(list[picked.a].from, list[picked.b].to, 0);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div class="aps-text">
      <div class="aps-row">
        {isDesktop ? (
          <>
            <ModelPicker kind="speech" label="Recognition" value={speech} only={english ? undefined : (i) => i.multilingual} onChange={setModel} />
            <button
              type="button"
              class="button button-primary"
              disabled={!missing.length || !modelItem?.installed || s.works.length > 0}
              onClick={() => attempt(async () => void (await transcribeItem(s, s.item, speech, project.language.split('-')[0])))}
              data-testid="aps-transcribe"
            >
              <Icon name="text" size={14} /> {list.length ? 'Write down the rest' : 'Write down what is said'}
            </button>
          </>
        ) : (
          <p class="aps-hint">Writing down speech needs the desktop app. Subtitles made elsewhere work here too.</p>
        )}
        <button
          type="button"
          class="button"
          disabled={!duration(item.timeline)}
          onClick={() =>
            attempt(async () => {
              const f = await pickFile('.srt,.vtt,.sbv');
              if (!f) return;
              const n = await wordsFromCues(s, s.item, parseSubtitles(await readTextFile(f)).cues);
              notify(n ? `${n} words from ${f.name}.` : `The times in ${f.name} do not fall on any voice.`);
            })
          }
          data-testid="aps-subtitles"
        >
          Open subtitles…
        </button>
      </div>
      {modelItem && !modelItem.installed && (
        <ul class="ai-model-list">
          <ModelRow item={modelItem} p={progress[modelItem.id]} />
        </ul>
      )}
      <div class="aps-tidy">
        <button type="button" class="button button-small" disabled={!pauses.length} onClick={() => s.edit((t) => removeRanges(t, pauses))} data-testid="aps-pauses">
          {pauses.length ? `Shorten ${pauses.length} long ${pauses.length === 1 ? 'pause' : 'pauses'} (${(pauses.reduce((n, p) => n + p.to - p.from, 0) / RATE).toFixed(1)} s)` : 'No long pauses'}
        </button>
        {list.length > 0 && (
          <>
            <button type="button" class="button button-small" disabled={!fillers.length} onClick={() => cut(fillers)} data-testid="aps-fillers">
              {fillers.length ? `Take out ${fillers.length} filler ${fillers.length === 1 ? 'word' : 'words'}` : 'No filler words'}
            </button>
            <button type="button" class="button button-small" disabled={!stumbles.length} onClick={() => cut(stumbles)}>
              {stumbles.length ? `Take out ${stumbles.length} repeated ${stumbles.length === 1 ? 'word' : 'words'}` : 'No repeated words'}
            </button>
            <label class="aps-inline">
              Fillers
              <CommitInput class="input" type="text" value={project.fillers} aria-label="Filler words" onCommit={(v) => s.change((p) => ({ ...p, fillers: v }))} />
            </label>
          </>
        )}
      </div>
      {list.length > 0 ? (
        <>
          <p class="aps-hint">Click a word to go there. Drag over words and press Delete to cut them out of the sound.</p>
          <div
            class="aps-words"
            ref={box}
            onPointerDown={down}
            onKeyDown={keys}
            tabIndex={0}
            role="textbox"
            aria-readonly="true"
            aria-multiline="true"
            aria-label="What is said"
            lang={project.language}
            data-testid="aps-words"
          >
            {body}
          </div>
        </>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- voice processing -- */

function SoundPanel({ track: k }: { track: Track }) {
  const s = useStudio();
  const c = k.chain;
  const set = (change: Partial<VoiceChain>, key?: string) => s.edit((t) => updateTrack(t, k.id, { chain: { ...c, ...change }, preset: 'own' }), key ? `${key}${k.id}` : undefined);
  const others = s.timeline.tracks.filter((o) => o.id !== k.id && o.kind === 'voice' && o.clips.length);
  const cleaned = k.clips.some((x) => s.project.sounds[x.sound]?.did?.startsWith('noise'));
  const [amount, setAmount] = useState(0.8);
  const sounds = [...new Set(k.clips.map((x) => x.sound))];
  return (
    <div class="aps-sound">
      <section>
        <h3>{k.name}</h3>
        {k.kind === 'voice' && (
          <div class="aps-presets">
            {VOICE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                class={`button${k.preset === p.id ? ' is-active' : ''}`}
                aria-pressed={k.preset === p.id}
                title={p.hint}
                onClick={() => {
                  s.edit((t) => updateTrack(t, k.id, { chain: p.chain, preset: p.id }));
                  s.learnMissing();
                }}
                data-testid={`aps-preset-${p.id}`}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
        <label class="aps-check">
          <input
            type="checkbox"
            checked={s.bypass}
            onChange={(e) => {
              s.bypass = e.currentTarget.checked;
              if (s.player.playing) s.play(s.player.position);
              s.emit();
            }}
          />{' '}
          Hear it without any processing
        </label>
        <Slide
          label="Left and right"
          value={k.pan}
          min={-1}
          max={1}
          step={0.05}
          say={(v) => (v === 0 ? 'middle' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'left' : 'right'}`)}
          onInput={(pan) => s.edit((t) => updateTrack(t, k.id, { pan }), `pan${k.id}`)}
        />
        {k.kind !== 'voice' && (
          <Slide
            label="Lower under speech"
            value={k.duck}
            min={0}
            max={30}
            step={1}
            say={(v) => (v ? `${v} dB` : 'off')}
            onInput={(duck) => s.edit((t) => updateTrack(t, k.id, { duck }), `duck${k.id}`)}
          />
        )}
        <div class="aps-row">
          {others.length > 0 && k.clips.length > 0 && (
            <button type="button" class="button button-small" title="For the same talk recorded on two devices" onClick={() => attempt(() => lineUp(s, k.id, others[0].id))}>
              Line up with {others[0].name}
            </button>
          )}
          <button
            type="button"
            class="button button-small button-quiet"
            disabled={s.timeline.tracks.length < 2}
            onClick={() => s.edit((t) => ({ ...t, tracks: t.tracks.filter((x) => x.id !== k.id) }))}
          >
            <Icon name="trash" size={13} /> Remove the track
          </button>
        </div>
      </section>
      {k.kind === 'voice' && (
        <>
          <section>
            <h3>Noise</h3>
            <Slide label="Cut rumble below" value={c.lowCut} min={0} max={200} step={5} say={(v) => (v ? `${v} Hz` : 'off')} onInput={(lowCut) => set({ lowCut }, 'low')} />
            <Slide
              label="Take the room down by"
              value={c.noise.on ? c.noise.reduce : 0}
              min={0}
              max={30}
              step={1}
              say={(v) => (v ? `${v} dB` : 'off')}
              onInput={(v) => {
                set({ noise: { ...c.noise, on: v > 0, reduce: Math.max(1, v) } }, 'noise');
                if (v > 0 && !k.profile) s.learnMissing();
              }}
            />
            {c.noise.on && (
              <Slide
                label="How much counts as noise"
                value={c.noise.sensitivity}
                min={0}
                max={1}
                step={0.05}
                say={(v) => `${Math.round(v * 100)}%`}
                onInput={(sensitivity) => set({ noise: { ...c.noise, sensitivity } }, 'sens')}
              />
            )}
            <div class="aps-row">
              <button
                type="button"
                class="button button-small"
                disabled={!k.clips.length}
                onClick={() =>
                  attempt(async () => {
                    const ok = await s.learnRoom(k.id, s.selection.range ?? undefined);
                    notify(ok ? 'Learned what the room sounds like.' : 'No quiet moment was found. Mark a stretch where nobody speaks and try again.', ok ? 'info' : 'error');
                  })
                }
              >
                Learn the room {s.selection.range ? 'from the marked stretch' : 'again'}
              </button>
              <span class="aps-hint">{k.profile ? 'The room is known.' : 'The room is not known yet.'}</span>
            </div>
            <div class="aps-row" role="radiogroup" aria-label="Mains hum">
              Hum
              {([0, 50, 60] as const).map((h) => (
                <label key={h} class="aps-check">
                  <input type="radio" name={`hum-${k.id}`} checked={c.hum === h} onChange={() => set({ hum: h })} /> {h ? `${h} Hz` : 'none'}
                </label>
              ))}
            </div>
            <Slide
              label="Quieter between words"
              value={c.expander.on ? c.expander.range : 0}
              min={0}
              max={24}
              step={1}
              say={(v) => (v ? `${v} dB` : 'off')}
              onInput={(v) => set({ expander: { ...c.expander, on: v > 0, range: Math.max(1, v) } }, 'exp')}
            />
            <h4>Other noise</h4>
            <p class="aps-hint">Traffic, fans and voices next door change all the time. A small neural network, RNNoise, takes them out of a copy of the recording; the original stays.</p>
            <Slide label="How much" value={amount} min={0.2} max={1} step={0.05} say={(v) => `${Math.round(v * 100)}%`} onInput={setAmount} />
            <div class="aps-row">
              <button
                type="button"
                class="button button-small"
                disabled={!k.clips.length || s.works.length > 0}
                onClick={() =>
                  attempt(async () => {
                    for (const id of sounds) await s.clean(id, amount);
                  })
                }
                data-testid="aps-clean"
              >
                Clean {sounds.length > 1 ? `${sounds.length} recordings` : 'the recording'}
              </button>
              {cleaned && (
                <button
                  type="button"
                  class="button button-small button-quiet"
                  onClick={() => {
                    for (const id of sounds) s.original(id);
                  }}
                >
                  Back to the original
                </button>
              )}
            </div>
          </section>
          <section>
            <h3>Tone</h3>
            <Curve chain={c} match={k.match} />
            {c.eq.map((b, i) => (
              <Slide
                key={i}
                label={['Warmth, 120 Hz', 'Boxiness, 350 Hz', 'Clearness, 3 kHz', 'Air, 9 kHz'][i] ?? `${b.f} Hz`}
                value={b.g}
                min={-12}
                max={12}
                step={0.5}
                say={(v) => `${v > 0 ? '+' : ''}${v} dB`}
                onInput={(g) => set({ eq: c.eq.map((x, n) => (n === i ? { ...x, g } : x)) }, `eq${i}`)}
              />
            ))}
            <Slide label="Soften s sounds" value={c.deEss} min={0} max={1} step={0.05} say={(v) => (v ? `${Math.round(v * 100)}%` : 'off')} onInput={(deEss) => set({ deEss }, 'ess')} />
            <MatchVoice track={k} />
          </section>
          <section>
            <h3>Level</h3>
            <Slide
              label="Even out words"
              value={c.comp.on ? c.comp.ratio : 1}
              min={1}
              max={6}
              step={0.1}
              say={(v) => (v > 1 ? `${v.toFixed(1)} to 1` : 'off')}
              onInput={(v) => set({ comp: { ...(c.comp.on ? c.comp : { ...PLAIN.comp, makeup: 2 }), on: v > 1, ratio: Math.max(1.1, v) } }, 'ratio')}
            />
            {c.comp.on && (
              <Slide label="Starts at" value={c.comp.threshold} min={-40} max={-8} step={1} say={(v) => `${v} dB`} onInput={(threshold) => set({ comp: { ...c.comp, threshold } }, 'thr')} />
            )}
            <Slide
              label="Even out whole passages"
              value={c.leveller.on ? c.leveller.range : 0}
              min={0}
              max={15}
              step={1}
              say={(v) => (v ? `up to ${v} dB` : 'off')}
              onInput={(v) => set({ leveller: { on: v > 0, range: Math.max(1, v) } }, 'lev')}
            />
            <button
              type="button"
              class="button button-small"
              disabled={!k.clips.length}
              title="Brings every clip to the same loudness"
              onClick={() => s.edit((t) => updateTrack(t, k.id, (q) => ({ ...q, clips: q.clips.map((x) => ({ ...x, gain: s.levelGain(x.sound, x.from, x.from + x.length) })) })))}
            >
              Set all clips to one level
            </button>
          </section>
        </>
      )}
      <Storage />
    </div>
  );
}

function Slide({ label, value, min, max, step, say, onInput }: { label: string; value: number; min: number; max: number; step: number; say: (v: number) => string; onInput: (v: number) => void }) {
  return (
    <label class="aps-slide">
      <span>
        {label} <output>{say(value)}</output>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={say(value)} onInput={(e) => onInput(Number(e.currentTarget.value))} />
    </label>
  );
}

/** What the tone settings do, from 50 Hz to 16 kHz. */
function Curve({ chain, match }: { chain: VoiceChain; match: readonly number[] | null }) {
  const W = 320;
  const H = 90;
  const points = Array.from({ length: 81 }, (_, i) => {
    const f = 50 * 2 ** ((i / 80) * Math.log2(320));
    let g = response(chain.eq, f, RATE);
    if (match) g += match[Math.max(0, Math.min(match.length - 1, Math.round(3 * Math.log2(f / 40))))] ?? 0;
    if (chain.lowCut) g += -10 * Math.log10(1 + (chain.lowCut / f) ** 8);
    return `${((i / 80) * W).toFixed(1)},${(H / 2 - (Math.max(-18, Math.min(18, g)) / 18) * (H / 2 - 4)).toFixed(1)}`;
  });
  return (
    <svg class="aps-curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Tone curve">
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} />
      {[100, 1000, 10000].map((f) => {
        const x = (Math.log2(f / 50) / Math.log2(320)) * W;
        return (
          <g key={f}>
            <line x1={x} x2={x} y1="0" y2={H} />
            <text x={x + 3} y={H - 4}>
              {f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`}
            </text>
          </g>
        );
      })}
      <polyline points={points.join(' ')} />
    </svg>
  );
}

/** The spectrum of a track's speech, without its pauses. */
async function voicePrint(s: Studio, clips: readonly Clip[]): Promise<number[]> {
  const sums = new Float64Array(BINS);
  let n = 0;
  for (const c of [...clips].sort((a, b) => b.length - a.length).slice(0, 4)) {
    const sound = await s.store.read(c.sound, c.from, Math.min(c.length, RATE * 40));
    if (sound[0].length < FFT_SIZE * 4) continue;
    let mean = 0;
    for (const v of sound[0]) mean += v * v;
    mean /= sound[0].length;
    const p = spectrumOf(sound, (e) => e > mean * 0.5);
    p.forEach((v, i) => {
      sums[i] += 10 ** (v / 10);
    });
    n++;
  }
  if (!n) throw new Error('There is too little speech to compare; a few seconds are needed.');
  return Array.from(sums, (v) => 10 * Math.log10(Math.max(1e-12, v / n)));
}

function MatchVoice({ track: k }: { track: Track }) {
  const s = useStudio();
  const others = s.project.items.flatMap((i) => i.timeline.tracks.filter((t) => t.kind === 'voice' && t.clips.length && t.id !== k.id).map((t) => ({ item: i, track: t })));
  if (k.match)
    return (
      <div class="aps-row">
        <span class="aps-hint">Coloured to match another recording.</span>
        <button type="button" class="button button-small button-quiet" onClick={() => s.edit((t) => updateTrack(t, k.id, { match: null }))}>
          Undo that
        </button>
      </div>
    );
  if (!others.length || !k.clips.length) return null;
  return (
    <label class="aps-inline">
      Sound like
      <select
        class="input"
        value=""
        onChange={(e) => {
          const o = others[Number(e.currentTarget.value)];
          e.currentTarget.value = '';
          if (!o) return;
          void attempt(async () => {
            const match = matchCurve(await voicePrint(s, k.clips), await voicePrint(s, o.track.clips), RATE);
            s.edit((t) => updateTrack(t, k.id, { match }));
            notify(`“${k.name}” now has the colour of ${o.item.title}.`);
          });
        }}
      >
        <option value="">another recording…</option>
        {others.map((o, i) => (
          <option key={o.track.id} value={i}>
            {o.item.title}: {o.track.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Loudness every hundredth of a second, for lining up two recordings of one talk. */
function envelope(k: Track, peaksOf: (id: string) => Peaks | undefined, end: number): Float32Array {
  const step = 441;
  const out = new Float32Array(Math.ceil(end / step));
  for (const c of k.clips) {
    const p = peaksOf(c.sound);
    if (!p) continue;
    const l = p.levels[0];
    for (let i = Math.ceil(c.at / step); i * step < clipEnd(c) && i < out.length; i++)
      out[i] = Math.max(out[i], Math.max(0, byteToDb(l.rms[Math.floor((c.from + i * step - c.at) / l.step)] ?? 0) + 60));
  }
  return out;
}
async function lineUp(s: Studio, id: string, other: string): Promise<void> {
  const t = s.timeline;
  const a = t.tracks.find((k) => k.id === other);
  const b = t.tracks.find((k) => k.id === id);
  if (!a || !b) return;
  const rough = bestShift(envelope(a, s.peaksOf, duration(t)), envelope(b, s.peaksOf, duration(t)));
  if (rough.score < 0.25) throw new Error(`“${b.name}” and “${a.name}” do not seem to be the same talk, so they were not moved.`);
  let by = rough.shift * 441;
  // Sharpened on the sound itself, over ten seconds.
  const clip = [...b.clips].sort((x, y) => y.length - x.length)[0];
  const from = clip.at + Math.min(RATE * 5, clip.length >> 2);
  const ref = a.clips.find((c) => from + by >= c.at && from + by + RATE * 6 < clipEnd(c));
  if (ref) {
    const pad = 4410;
    const [x] = await s.store.read(ref.sound, ref.from + from + by - ref.at - pad, RATE * 6 + pad * 2);
    const [y] = await s.store.read(clip.sound, clip.from + from - clip.at, RATE * 6);
    const near = bestShift(x, y);
    if (near.score > 0.1 && Math.abs(near.shift - pad) < pad) by += near.shift - pad;
  }
  s.edit((q) => {
    const ids = new Set(b.clips.map((c) => c.id));
    const first = Math.min(...b.clips.map((c) => c.at));
    // Moved before the start: everything else moves later instead.
    if (first + by < 0) {
      const rest = new Set(q.tracks.filter((k) => k.id !== id).flatMap((k) => k.clips.map((c) => c.id)));
      return moveClips(moveClips(q, rest, -(first + by)), ids, -first);
    }
    return moveClips(q, ids, by);
  });
  notify(`Moved “${b.name}” by ${(by / RATE).toFixed(2)} s.`);
}

function Storage() {
  const s = useStudio();
  const [rest, setRest] = useState<{ ids: string[]; bytes: number } | null>(null);
  useEffect(() => {
    let on = true;
    void s.unused().then((r) => on && setRest(r));
    return () => {
      on = false;
    };
  }, [s, s.project.updated]);
  return (
    <section>
      <h3>Recordings</h3>
      <p class="aps-hint">{isDesktop ? 'They are WAV files in Benchtop’s own folder.' : 'They are kept in this browser, on this computer only.'}</p>
      <div class="aps-row">
        {isDesktop && (
          <button type="button" class="button button-small" onClick={() => attempt(() => revealSounds(s.project.id))}>
            Show the files
          </button>
        )}
        {rest && rest.ids.length > 0 && (
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                if (!confirm(`Remove ${rest.ids.length} recordings that no chapter uses? This cannot be undone.`)) return;
                await s.removeSounds(rest.ids);
              })
            }
          >
            Remove {rest.ids.length} unused ({formatBytes(rest.bytes)})
          </button>
        )}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------- one clip -- */

function ClipPanel({ id }: { id: string | undefined }) {
  const s = useStudio();
  const found = id ? findClip(s.timeline, id) : null;
  const markers = s.timeline.markers;
  const setMark = (t: Timeline, mid: string, change: Partial<Timeline['markers'][number]>): Timeline => ({
    ...t,
    markers: t.markers.map((m) => (m.id === mid ? { ...m, ...change } : m)).sort((a, b) => a.at - b.at),
  });
  const [speed, setSpeed] = useState(1);
  return (
    <div class="aps-sound">
      {found ? (
        <section>
          <h3>Clip</h3>
          <ClipFields s={s} clip={found.clip} />
          <Slide
            label="Loudness"
            value={found.clip.gain}
            min={-30}
            max={30}
            step={0.5}
            say={(v) => `${v > 0 ? '+' : ''}${v} dB`}
            onInput={(gain) => s.edit((t) => updateClip(t, found.clip.id, { gain }), `cg${found.clip.id}`)}
          />
          <Slide label="Speed" value={speed} min={0.7} max={1.4} step={0.01} say={(v) => `${v.toFixed(2)}×`} onInput={setSpeed} />
          <div class="aps-row">
            <button
              type="button"
              class="button button-small"
              disabled={speed === 1 || found.clip.length > RATE * 900}
              onClick={() =>
                attempt(async () => {
                  const c = found.clip;
                  const info = s.project.sounds[c.sound];
                  const fast = stretch(await s.store.read(c.sound, c.from, c.length), speed);
                  const made = await s.keepSound(fast, { name: `${info.name}, ${speed.toFixed(2)}×`, how: info.how === 'spoken' ? 'spoken' : 'made', of: c.sound, did: `speed ${speed}` });
                  s.edit((t) => updateClip(t, c.id, { sound: made, from: 0, length: fast[0].length }));
                  setSpeed(1);
                })
              }
            >
              Change the speed
            </button>
            <button type="button" class="button button-small" onClick={() => s.playRange(found.clip.at, clipEnd(found.clip), 0)}>
              <Icon name="play" size={12} /> Play it
            </button>
          </div>
        </section>
      ) : (
        <p class="aps-hint">Click a clip on the timeline. Its bar moves it, its ends trim it, and the small squares set its fades.</p>
      )}
      <section>
        <h3>Chapters and notes</h3>
        {markers.length ? (
          <ul class="aps-marks">
            {markers.map((m) => (
              <li key={m.id}>
                <button type="button" class="aps-at" onClick={() => s.seek(m.at)} aria-label={`${clock(m.at)}, go to ${m.title}`}>
                  {clock(m.at)}
                </button>
                <input class="input" value={m.title} aria-label={`Title at ${clock(m.at)}`} onInput={(e) => s.edit((t) => setMark(t, m.id, { title: e.currentTarget.value }), `mt${m.id}`)} />
                <input
                  class="input"
                  value={m.url ?? ''}
                  placeholder="https://"
                  aria-label={`Link at ${clock(m.at)}`}
                  onInput={(e) => s.edit((t) => setMark(t, m.id, { url: e.currentTarget.value || undefined }), `mu${m.id}`)}
                />
                <select class="input" aria-label={`Kind at ${clock(m.at)}`} value={m.kind} onChange={(e) => s.edit((t) => setMark(t, m.id, { kind: e.currentTarget.value as 'chapter' | 'note' }))}>
                  <option value="chapter">Chapter</option>
                  <option value="note">Note to myself</option>
                </select>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  aria-label={`Remove ${m.title}`}
                  onClick={() => s.edit((t) => ({ ...t, markers: t.markers.filter((x) => x.id !== m.id) }))}
                >
                  <Icon name="close" size={13} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p class="aps-hint">Press M, or Chapter above, to mark a place. Podcast apps show chapters, and jump to them.</p>
        )}
      </section>
    </div>
  );
}

function ClipFields({ s, clip }: { s: Studio; clip: Clip }) {
  const size = s.project.sounds[clip.sound]?.frames ?? clip.from + clip.length;
  const secs = (f: number) => (f / RATE).toFixed(2);
  const fields: [string, string, (v: number) => void][] = [
    ['Starts at', secs(clip.at), (v) => s.edit((t) => updateClip(t, clip.id, { at: Math.max(0, frames(v)) }))],
    ['Length', secs(clip.length), (v) => s.edit((t) => updateClip(t, clip.id, { length: Math.max(64, Math.min(size - clip.from, frames(v))) }))],
    ['Fade in', secs(clip.fadeIn), (v) => s.edit((t) => updateClip(t, clip.id, { fadeIn: Math.max(0, Math.min(clip.length, frames(v))) }))],
    ['Fade out', secs(clip.fadeOut), (v) => s.edit((t) => updateClip(t, clip.id, { fadeOut: Math.max(0, Math.min(clip.length, frames(v))) }))],
  ];
  return (
    <div class="aps-fields">
      {fields.map(([name, value, set]) => (
        <label key={name} class="control">
          <span class="control-label">{name}, s</span>
          <CommitInput class="input" type="number" step={0.01} value={value} aria-label={`${name}, seconds`} onCommit={(v) => Number.isFinite(Number(v)) && set(Number(v))} />
        </label>
      ))}
    </div>
  );
}
