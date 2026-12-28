/** The panels at the left: files, titles, transitions, captions and marks. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { linesFrom, readCaptions, toSrt, toVtt } from '../../lib/video-studio/captions';
import { TRANSITIONS } from '../../lib/video-studio/fx';
import { addCut, type Caption, clock, endOf, findClip, type Media, newClip, newId, readClock, TITLE } from '../../lib/video-studio/model';
import { fromTemplate, TEMPLATES } from '../../lib/video-studio/templates';
import { fontOf } from '../../lib/video-studio/titles';
import { isDesktop, pickFile, pickFiles, readTextFile, saveFile } from '../../platform';
import { cancelJob, onJobProgress, pickPaths, runJob } from '../../platform/ai';
import { filmToken, findFilm } from '../../platform/film';
import { attempt, notify } from '../../ui/toast';
import { chosenModel, ModelPicker, useModels } from './_ai';
import { Sure } from './_shared';
import { Check, Num, Pick, Slide } from './_studio';
import { TitleFields } from './_vd-inspector';
import type { Desk } from './_vd-state';

export const FILMS = [
  'mp4',
  'mov',
  'mkv',
  'webm',
  'avi',
  'm4v',
  'mpg',
  'mpeg',
  'mts',
  'm2ts',
  'ts',
  'wmv',
  'flv',
  '3gp',
  'ogv',
  'vob',
  'mxf',
  'gif',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'tif',
  'tiff',
  'avif',
  'heic',
  'wav',
  'mp3',
  'flac',
  'ogg',
  'opus',
  'm4a',
  'aac',
  'wma',
  'aif',
  'aiff',
];
export const chooseFiles = async (): Promise<readonly (Awaited<ReturnType<typeof pickPaths>>[number] | File)[]> =>
  isDesktop ? pickPaths(true, [{ name: 'Films, pictures and sounds', extensions: FILMS }]) : pickFiles('video/*,image/*,audio/*');

/* ---------------------------------------------------------------------- files -- */

function Thumb({ desk, media: m }: { desk: Desk; media: Media }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = () => {
    const g = canvas.current?.getContext('2d');
    const b = m.kind === 'sound' ? null : desk.thumbs.get(m.id, m.kind === 'film' ? Math.min(1, m.seconds / 3) : 0, 1);
    if (!g || !b) return;
    const [W, H] = [g.canvas.width, g.canvas.height];
    const s = Math.min(W / b.width, H / b.height);
    g.clearRect(0, 0, W, H);
    g.drawImage(b, (W - b.width * s) / 2, (H - b.height * s) / 2, b.width * s, b.height * s);
  };
  useEffect(() => {
    draw();
    return desk.paint(draw);
  }, [desk, m.id]);
  return <canvas ref={canvas} width={128} height={72} role="img" aria-label={`Small view of ${m.name}`} />;
}
export function FilesPanel({ desk, onOpen, onWork }: { desk: Desk; onOpen: () => void; onWork: (kind: 'cuts' | 'steady' | 'smooth', media: Media) => void }) {
  const [at, setAt] = useState('');
  const p = desk.project;
  const list = Object.values(p.media);
  const m = p.media[at];
  const file = desk.files[at];
  const used = (id: string) => p.tracks.reduce((n, t) => n + t.clips.filter((c) => c.media === id).length, 0);
  return (
    <div class="vd-panel">
      <button type="button" class="button button-small button-primary" onClick={onOpen}>
        Open films, pictures, sounds…
      </button>
      {!list.length && <p class="tone-muted">Files stay where they are; the project only remembers them. Drag them to the time line, or double click.</p>}
      <ul class="vd-files" aria-label="Files of the project">
        {list.map((x) => (
          <li key={x.id} class={x.id === at ? 'is-on' : ''}>
            <button
              type="button"
              aria-pressed={x.id === at}
              draggable
              title={`${x.name}${desk.files[x.id]?.folder ? `, in ${desk.files[x.id].folder}` : ''}`}
              onDragStart={(e) => e.dataTransfer?.setData('text/benchtop-media', x.id)}
              onClick={() => setAt(x.id)}
              onDblClick={() => desk.lay([x], 'append')}
            >
              {x.kind === 'sound' ? <span class="vd-note">♪</span> : <Thumb desk={desk} media={x} />}
              <strong>{x.name}</strong>
              <span>
                {desk.files[x.id]?.missing ? 'Missing' : x.kind === 'picture' ? `${x.width} × ${x.height}` : `${clock(p, x.seconds * desk.fps)}`}
                {desk.files[x.id]?.light ? ', light' : ''}
                {used(x.id) ? `, used ${used(x.id)} ×` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {m && (
        <div class="vd-file-tools">
          {file?.missing ? (
            <button
              type="button"
              class="button button-small button-primary"
              onClick={() =>
                attempt(async () => {
                  const f = (await pickPaths(false, [{ name: m.name, extensions: FILMS }]))[0];
                  if (!f) return;
                  const got = await findFilm(m.id, f.token);
                  desk.takeFiles([got]);
                  desk.thumbs.forget(m.id);
                  desk.refresh();
                })
              }
            >
              Find {m.name}…
            </button>
          ) : (
            <div class="is-row">
              <button type="button" class="button button-small" onClick={() => desk.lay([m], 'append')}>
                Add at the end
              </button>
              <button type="button" class="button button-small" title="What follows moves on" onClick={() => desk.lay([m], 'insert')}>
                Insert here
              </button>
              {m.kind !== 'sound' && (
                <button type="button" class="button button-small" title="On a track above" onClick={() => desk.add(desk.clipOf(m, desk.frame))}>
                  Lay over
                </button>
              )}
            </div>
          )}
          {m.kind === 'film' && isDesktop && !file?.missing && (
            <div class="is-row">
              <Check label="Light copy for editing" on={!!file?.light} onChange={(on) => void attempt(() => desk.light(m.id, on))} />
              <button type="button" class="button button-small button-quiet" onClick={() => onWork('cuts', m)}>
                Find its cuts…
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => onWork('steady', m)}>
                Steadier…
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => onWork('smooth', m)}>
                Smooth slow motion…
              </button>
            </div>
          )}
          <Sure
            sure={used(m.id) ? `With ${used(m.id)} clips?` : 'Sure?'}
            onConfirm={() => {
              desk.forgetFile(m.id);
              setAt('');
            }}
          >
            Remove from the project
          </Sure>
        </div>
      )}
      <div class="is-row">
        <button type="button" class="button button-small" onClick={() => desk.add(newClip('colour', { at: desk.frame, length: Math.round(desk.fps * 4) }))}>
          Colour
        </button>
        <button type="button" class="button button-small" title="Changes everything below it" onClick={() => desk.add(newClip('adjust', { at: desk.frame, length: Math.round(desk.fps * 5) }))}>
          Adjustment
        </button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- titles, transitions -- */

export function TitlesPanel({ desk }: { desk: Desk }) {
  return (
    <div class="vd-panel">
      <ul class="vd-titles">
        {TEMPLATES.map((t) => {
          const l = { ...TITLE, ...t.title };
          const sample = t.text.split('\n').slice(0, 2).join('\n').replace('{count}', '3').replace('{clock}', '0:07');
          return (
            <li key={t.name}>
              <button type="button" onClick={() => desk.add(fromTemplate(t, desk.frame, desk.fps))}>
                <span class="vd-sample" aria-hidden="true">
                  <span
                    style={{
                      font: fontOf(l, sample.length > 26 ? 10 : 13),
                      lineHeight: 1.25,
                      color: l.colour,
                      background: l.box || undefined,
                      textAlign: l.align,
                      textTransform: l.caps ? 'uppercase' : undefined,
                      borderLeft: l.bar && l.barSide === 'left' ? `3px solid ${l.bar}` : undefined,
                      borderBottom: l.bar && l.barSide === 'below' ? `2px solid ${l.bar}` : undefined,
                      padding: l.box || l.bar ? '1px 6px' : undefined,
                    }}
                  >
                    {sample}
                  </span>
                </span>
                {t.name}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Where a transition would go: the chosen one, an end of the chosen clip, or the cut nearest to the line. */
function nearestCut(desk: Desk): { id: string; side: 'start' | 'end' } | null {
  const p = desk.project;
  const c = desk.current;
  if (c && c.kind !== 'sound') return { id: c.id, side: Math.abs(desk.frame - c.at) < Math.abs(desk.frame - endOf(c)) ? 'start' : 'end' };
  const t = p.tracks.find((x) => x.id === desk.track && x.kind === 'picture') ?? p.tracks.find((x) => x.kind === 'picture' && x.clips.length > 1);
  let best: { id: string; side: 'start' | 'end'; far: number } | null = null;
  for (const x of t?.clips ?? [])
    for (const side of ['start', 'end'] as const) {
      const far = Math.abs(desk.frame - (side === 'start' ? x.at : endOf(x)));
      if (!best || far < best.far) best = { id: x.id, side, far };
    }
  return best;
}
export function TransitionsPanel({ desk }: { desk: Desk }) {
  const [seconds, setSeconds] = useState(0.8);
  const use = (kind: string) => {
    const cut = desk.chosenCut;
    if (cut) {
      desk.edit('Kind of transition', (p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === cut.track.id ? { ...t, cuts: t.cuts.map((c) => (c.id === cut.cut.id ? { ...c, kind } : c)) } : t)) }));
      return;
    }
    const at = nearestCut(desk);
    if (!at) {
      notify('First put clips on the time line.');
      return;
    }
    desk.edit('Add transition', (p) => addCut(p, at.id, at.side, kind, Math.round(seconds * desk.fps)));
    const f = findClip(desk.project, at.id);
    const made = f?.track.cuts.find((c) => (at.side === 'end' ? c.left === at.id : c.right === at.id));
    if (made) {
      desk.cut = made.id;
      desk.chosen = new Set();
      desk.tell();
    }
  };
  const everywhere = () =>
    desk.edit('Transitions everywhere', (p) => {
      const t = p.tracks.find((x) => x.id === desk.track && x.kind === 'picture');
      return (t?.clips ?? []).reduce((q, c) => (t?.clips.some((x) => x.at === endOf(c)) ? addCut(q, c.id, 'end', 'dissolve', Math.round(seconds * desk.fps)) : q), p);
    });
  return (
    <div class="vd-panel">
      <p class="tone-muted">They go to the end of the chosen clip that is nearest to the line, between two clips or where one stands alone.</p>
      <div class="is-row">
        <Num label="Length" value={seconds} min={0.08} max={5} step={0.1} unit="s" onChange={setSeconds} width={44} />
        <button type="button" class="button button-small button-quiet" onClick={everywhere}>
          Dissolve at every cut of the track
        </button>
      </div>
      {TRANSITIONS.map((g) => (
        <section key={g.group}>
          <h2>{g.group}</h2>
          <ul class="vd-cuts">
            {g.items.map(([id, name]) => (
              <li key={id}>
                <button type="button" aria-pressed={desk.chosenCut?.cut.kind === id} onClick={() => use(id)}>
                  <CutSign kind={id} />
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
/** A small picture of a transition half way. */
function CutSign({ kind }: { kind: string }) {
  const B = 'var(--accent)';
  const shapes: Record<string, string> = {
    'wipe-right': 'M0 0H16V18H0z',
    'wipe-left': 'M16 0H32V18H16z',
    'wipe-down': 'M0 0H32V9H0z',
    'wipe-up': 'M0 9H32V18H0z',
    diagonal: 'M0 0H32L0 18z',
    clock: 'M16 9V0H32V18H16z',
    iris: 'M16 2a7 7 0 1 0 .01 0z',
    'iris-in': 'M0 0H32V18H0z M16 2a7 7 0 1 0 .01 0z',
    box: 'M8 4.5H24V13.5H8z',
    diamond: 'M16 1L28 9L16 17L4 9z',
    doors: 'M8 0H24V18H8z',
    blinds: 'M0 0H32V3H0z M0 6H32V9H0z M0 12H32V15H0z',
    'blinds-up': 'M0 0H4V18H0z M8 0H12V18H8z M16 0H20V18H16z M24 0H28V18H24z',
    checker: 'M0 0H8V6H0z M16 0H24V6H16z M8 6H16V12H8z M24 6H32V12H24z M0 12H8V18H0z M16 12H24V18H16z',
    crumbs: 'M1 1h5v4h-5z M10 3h4v3h-4z M20 1h6v4h-6z M4 8h6v3h-6z M15 9h5v5h-5z M25 8h5v3h-5z M2 14h4v3h-4z M10 14h3v3h-3z M23 14h6v3h-6z',
    'push-left': 'M18 0H32V18H18z M4 9l5-4v8z',
    'push-right': 'M0 0H14V18H0z M28 9l-5-4v8z',
    'push-up': 'M0 10H32V18H0z M16 1l5 5h-10z',
    'push-down': 'M0 0H32V8H0z M16 17l5-5h-10z',
    'slide-left': 'M12 2H32V16H12z',
    'slide-right': 'M0 2H20V16H0z',
    'slide-up': 'M4 7H28V18H4z',
    'slide-down': 'M4 0H28V11H4z',
    zoom: 'M10 5H22V13H10z M0 0L7 4 M32 0L25 4 M0 18L7 14 M32 18L25 14',
    spin: 'M16 1L31 9L16 17L1 9z',
    flip: 'M13 0H19V18H13z',
  };
  const plain = !shapes[kind];
  return (
    <svg viewBox="0 0 32 18" aria-hidden="true" class="vd-sign">
      <rect width="32" height="18" fill="var(--line-strong)" />
      {plain ? (
        <rect width="32" height="18" fill={kind === 'black' ? '#000' : kind === 'white' || kind === 'flash' ? '#fff' : B} opacity={kind === 'dissolve' || kind === 'blur' ? 0.5 : 0.85} />
      ) : (
        <path d={shapes[kind]} fill={B} fill-rule="evenodd" stroke={kind === 'zoom' ? B : 'none'} />
      )}
    </svg>
  );
}

/* ------------------------------------------------------------------- captions -- */

const LANGUAGES = ['auto', 'en', 'hi', 'kn', 'ta', 'te', 'ml', 'mr', 'bn', 'gu', 'pa', 'ur', 'sa', 'ne', 'as', 'de', 'fr', 'es', 'it', 'pt', 'ru', 'ar', 'zh', 'ja', 'ko'];
interface Heard {
  spoken: string;
  segments: { start?: number; end?: number; text?: string; words?: [string, number, number, number][] }[];
}
export function CaptionsPanel({ desk, at, onAt }: { desk: Desk; at: string; onAt: (id: string) => void }) {
  const p = desk.project;
  const c = p.captions;
  const { status } = useModels();
  const [model, setModel] = useState('');
  const [language, setLanguage] = useState('auto');
  const [open, setOpen] = useState<'lines' | 'look' | 'speech'>('lines');
  const list = useRef<HTMLUListElement>(null);
  const change = (name: string, f: (l: Caption[]) => Caption[], key = '') =>
    desk.edit(name, (q) => ({ ...q, captions: { ...q.captions, lines: f(q.captions.lines).sort((a, b) => a.at - b.at) } }), key);
  useEffect(() => {
    list.current?.querySelector(`[data-line="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const add = () => {
    const id = newId();
    const from = desk.frame;
    const next = c.lines.find((l) => l.at > from)?.at ?? Infinity;
    change('Add caption', (l) => [...l, { id, at: from, to: Math.max(from + 2, Math.min(next, from + Math.round(desk.fps * 2.5))), text: 'New line' }]);
    onAt(id);
  };
  const listen = () =>
    attempt(async () => {
      // Every film and sound on the time line is heard once; its words are put where its clips lie.
      const clips = p.tracks
        .filter((t) => !(t.kind === 'sound' && t.off))
        .flatMap((t) => t.clips.filter((x) => (x.kind === 'film' || x.kind === 'sound') && !x.mute && !x.still && !x.reverse && p.media[x.media]?.audio && !/music/i.test(t.name)));
      const files = [...new Set(clips.map((x) => x.media))];
      if (!files.length) throw new Error('There is nothing on the time line in which somebody could speak.');
      const chosen = chosenModel(status, 'speech', model);
      const found: { at: number; to: number; text: string }[] = [];
      await desk.work('Listening', async (report, onStop) => {
        let stopped = false;
        onStop(() => {
          stopped = true;
          void cancelJob();
        });
        let n = 0;
        const off = await onJobProgress((q) => report((n + q.value) / files.length));
        try {
          for (const id of files) {
            const f = await filmToken(id);
            const out = await runJob<Heard>({ op: 'transcribe', model: chosen, file: f.token, name: f.name, options: { language, words: true } });
            if (stopped) throw new Error('Stopped.');
            const words = out.header.segments.flatMap((g) => g.words ?? []);
            for (const x of clips.filter((y) => y.media === id)) {
              const end = x.from + (x.length / desk.fps) * x.speed;
              for (const [text, a, b] of words) {
                if (a < x.from - 0.05 || a >= end) continue;
                const place = (s: number) => x.at / desk.fps + (s - x.from) / x.speed;
                found.push({ at: Math.max(0, place(a)), to: place(Math.min(b, end)), text });
              }
            }
            n++;
          }
        } finally {
          off();
        }
      });
      if (!found.length) {
        notify('Nobody was heard to speak.');
        return;
      }
      // A line stays a little longer than its words, but not longer than the film.
      const end = Math.max(...clips.map(endOf));
      desk.edit('Captions from speech', (q) => ({
        ...q,
        captions: {
          ...q.captions,
          on: true,
          lines: linesFrom(
            q,
            found.sort((a, b) => a.at - b.at),
          )
            .filter((l) => l.at < end)
            .map((l) => ({ ...l, to: Math.min(l.to, end) })),
        },
      }));
      setOpen('lines');
    });
  return (
    <div class="vd-panel">
      <div class="is-row">
        <Check label="Shown" on={c.on} onChange={(on) => desk.edit('Captions on or off', (q) => ({ ...q, captions: { ...q.captions, on } }))} />
        <Pick
          label="Part"
          hideLabel
          value={open}
          options={[
            ['lines', 'The lines'],
            ['look', 'How they look'],
            ['speech', 'Written from speech'],
          ]}
          onChange={setOpen}
        />
      </div>
      {open === 'lines' && (
        <>
          <div class="is-row">
            <button type="button" class="button button-small" onClick={add}>
              Add here
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(async () => {
                  const f = await pickFile('.srt,.vtt');
                  if (!f) return;
                  const lines = readCaptions(p, await readTextFile(f));
                  if (!lines.length) throw new Error('There are no captions in this file.');
                  desk.edit('Open captions', (q) => ({ ...q, captions: { ...q.captions, on: true, lines } }));
                })
              }
            >
              Open SRT or VTT…
            </button>
            <button
              type="button"
              class="button button-small"
              disabled={!c.lines.length}
              onClick={() => attempt(async () => void (await saveFile(`${p.name}.srt`, toSrt(p, c.lines), 'application/x-subrip')))}
            >
              Save SRT…
            </button>
            <button type="button" class="button button-small" disabled={!c.lines.length} onClick={() => attempt(async () => void (await saveFile(`${p.name}.vtt`, toVtt(p, c.lines), 'text/vtt')))}>
              Save VTT…
            </button>
          </div>
          <ul class="vd-lines" ref={list}>
            {c.lines.map((l) => (
              <li key={l.id} data-line={l.id} class={l.id === at ? 'is-on' : ''}>
                <span class="vd-times">
                  <input
                    class="input input-mono"
                    aria-label="Begins"
                    value={clock(p, l.at)}
                    onChange={(e) => {
                      const f = readClock(p, e.currentTarget.value);
                      if (f !== null) change('Caption', (x) => x.map((q) => (q.id === l.id ? { ...q, at: Math.min(f, q.to - 1) } : q)));
                    }}
                  />
                  <input
                    class="input input-mono"
                    aria-label="Ends"
                    value={clock(p, l.to)}
                    onChange={(e) => {
                      const f = readClock(p, e.currentTarget.value);
                      if (f !== null) change('Caption', (x) => x.map((q) => (q.id === l.id ? { ...q, to: Math.max(f, q.at + 1) } : q)));
                    }}
                  />
                </span>
                <textarea
                  class="input"
                  rows={2}
                  aria-label="Text"
                  value={l.text}
                  onFocus={() => {
                    onAt(l.id);
                    if (!desk.player.playing) desk.goTo(l.at);
                  }}
                  onInput={(e) => change('Text of a caption', (x) => x.map((q) => (q.id === l.id ? { ...q, text: e.currentTarget.value, words: undefined } : q)), `caption ${l.id}`)}
                />
                <button type="button" class="vd-step" aria-label="Remove this line" onClick={() => change('Remove caption', (x) => x.filter((q) => q.id !== l.id))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open === 'look' && (
        <>
          <Pick
            label="Shown as"
            value={c.mode}
            options={[
              ['lines', 'Lines'],
              ['word', 'Lines, the spoken word in colour'],
              ['single', 'One word at a time'],
            ]}
            onChange={(mode) => desk.edit('Captions', (q) => ({ ...q, captions: { ...q.captions, mode } }))}
          />
          {c.mode === 'word' && (
            <label class="is-colour">
              <span>The spoken word</span>
              <input type="color" value={c.colour} onInput={(e) => desk.edit('Colour of the word', (q) => ({ ...q, captions: { ...q.captions, colour: e.currentTarget.value } }), 'word')} />
            </label>
          )}
          <Slide
            label="Height in the picture"
            value={Math.round(c.y * 100)}
            min={4}
            max={96}
            unit="%"
            onChange={(v) => desk.edit('Place of the captions', (q) => ({ ...q, captions: { ...q.captions, y: v / 100 } }), 'captions-y')}
          />
          <TitleFields
            look={c.look}
            onChange={(change2, key) => desk.edit('Look of the captions', (q) => ({ ...q, captions: { ...q.captions, look: { ...q.captions.look, ...change2 } } }), `captions ${key}`)}
          />
        </>
      )}
      {open === 'speech' &&
        (isDesktop ? (
          <>
            <p class="tone-muted">
              Listens to the films and voices on the time line, on this computer, and writes what is said. The lines that are there now are replaced. Tracks called “Music” are left out.
            </p>
            <ModelPicker kind="speech" value={chosenModel(status, 'speech', model)} onChange={setModel} />
            <Pick
              label="Language"
              value={language}
              options={LANGUAGES.map((l) => [l, l === 'auto' ? 'Find out' : (new Intl.DisplayNames(['en'], { type: 'language' }).of(l) ?? l)] as const)}
              onChange={setLanguage}
            />
            <button type="button" class="button button-primary" onClick={listen}>
              Write captions
            </button>
          </>
        ) : (
          <p>Speech is written down by the desktop app. Captions from an SRT or VTT file work here.</p>
        ))}
    </div>
  );
}

export function MarksPanel({ desk }: { desk: Desk }) {
  const p = desk.project;
  return (
    <div class="vd-panel">
      <button type="button" class="button button-small" onClick={() => desk.mark()}>
        Mark this place (M)
      </button>
      {!p.marks.length && <p class="tone-muted">Marks catch clips when they are moved, and become chapters in the finished film.</p>}
      <ul class="is-list">
        {p.marks.map((m) => (
          <li key={m.id} class="vd-mark">
            <button type="button" class="button button-small button-quiet" onClick={() => desk.goTo(m.at)}>
              {clock(p, m.at)}
            </button>
            <input
              class="input"
              aria-label="Name of the mark"
              value={m.name}
              onChange={(e) => desk.edit('Rename mark', (q) => ({ ...q, marks: q.marks.map((x) => (x.id === m.id ? { ...x, name: e.currentTarget.value } : x)) }))}
            />
            <button type="button" class="vd-step" aria-label={`Remove ${m.name}`} onClick={() => desk.edit('Remove mark', (q) => ({ ...q, marks: q.marks.filter((x) => x.id !== m.id) }))}>
              ×
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
