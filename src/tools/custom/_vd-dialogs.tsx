/** Dialogs of the Video Studio. */
import { useEffect, useState } from 'preact/hooks';
import { formatBytes } from '../../lib/bytes';
import { clock, fpsOf, type Media, RATES, SIZES } from '../../lib/video-studio/model';
import { isDesktop } from '../../platform';
import { filmWays, findCuts, makeFilm, openFilms, stopFilm } from '../../platform/film';
import { attempt, notify } from '../../ui/toast';
import { Sure, usePersistentState } from './_shared';
import { Check, Dialog, Num, Pick, Slide } from './_studio';
import { exportFilm, type FilmChoice, FORMATS, PRESETS, pace, partOfFilm, sizeOf } from './_vd-export';
import { Desk, type Listed, listProjects } from './_vd-state';

export function NewDialog({ onClose, onMake }: { onClose: () => void; onMake: (name: string, width: number, height: number, rate: [number, number]) => void }) {
  const [name, setName] = useState('Untitled');
  const [size, setSize] = useState(SIZES[0].name);
  const [rate, setRate] = useState('25/1');
  const s = SIZES.find((x) => x.name === size) ?? SIZES[0];
  return (
    <Dialog
      title="New film"
      testId="vd-new"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" onClick={() => onMake(name.trim() || 'Untitled', s.width, s.height, rate.split('/').map(Number) as [number, number])}>
          Make it
        </button>
      }
    >
      <div class="is-stack">
        <label class="as-time">
          <span>Name</span>
          <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <Pick label="Size" value={size} options={SIZES.map((x) => [x.name, `${x.name} (${x.width} × ${x.height})`] as const)} onChange={setSize} />
        <Pick label="Frames a second" value={rate} options={RATES} onChange={setRate} />
        <p class="tone-muted">The first film you open gives its own size and speed to an empty project.</p>
      </div>
    </Dialog>
  );
}

export function ProjectsDialog({ desk, onClose, onOpen, onNew, onGone }: { desk: Desk; onClose: () => void; onOpen: (id: string) => void; onNew: () => void; onGone: (id: string) => void }) {
  const [list, setList] = useState<Listed[] | null>(null);
  const now = desk.project.id;
  useEffect(() => {
    // The open one as it is now, then the others.
    void desk.keep().then(listProjects).then(setList);
  }, []);
  return (
    <Dialog
      title="Projects"
      testId="vd-projects"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" onClick={onNew}>
          New film…
        </button>
      }
    >
      <ul class="is-list as-projects">
        {list?.map((p) => (
          <li key={p.id}>
            <button type="button" class="as-project" aria-current={p.id === now ? 'true' : undefined} onClick={() => (p.id === now ? onClose() : onOpen(p.id))}>
              <strong>{p.name}</strong>
              <span>
                {Math.floor(p.seconds / 60)}:{String(Math.floor(p.seconds % 60)).padStart(2, '0')}, changed {new Date(p.changed).toLocaleString()}
              </span>
            </button>
            <Sure
              sure="The files stay. Delete?"
              onConfirm={() =>
                attempt(async () => {
                  if (p.id === now) onGone(p.id);
                  else await Desk.remove(p.id);
                  setList((await listProjects()).filter((x) => x.id !== p.id));
                })
              }
            >
              Delete
            </Sure>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

const QUALITY = [
  ['0', 'Small file'],
  ['1', 'Good'],
  ['2', 'Very good'],
  ['3', 'Best'],
] as const;
const LOUD = [
  ['0', 'As it is'],
  ['-14', 'YouTube and streaming, −14 LUFS'],
  ['-16', 'Phones, −16 LUFS'],
  ['-18', 'A quiet room, −18 LUFS'],
  ['-23', 'Television, −23 LUFS'],
] as const;
export function ExportDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [c, setC] = usePersistentState<FilmChoice>(
    'video-studio:export',
    (v) => ({
      format: FORMATS.find((f) => f.id === v?.format)?.id ?? 'h264',
      height: Number(v?.height) || 0,
      quality: Number(v?.quality ?? 2),
      size: Number(v?.size) || 0,
      encoder: '',
      part: 'all',
      loudness: Number(v?.loudness) || 0,
      soundRate: Number(v?.soundRate) || 192,
      alpha: false,
      sound: true,
    }),
    ({ encoder: _, part: _p, alpha: _a, sound: _s, ...v }) => v,
  );
  const [ways, setWays] = useState<{ formats: string[]; cards: [string, string][] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ place: string; size: number } | null>(null);
  useEffect(() => {
    if (isDesktop) void filmWays().then(setWays, () => setWays({ formats: [], cards: [] }));
  }, []);
  const p = desk.project;
  const formats = FORMATS.filter((f) => f.id === 'mp3' || f.id === 'wav' || (isDesktop && (!ways || ways.formats.includes(f.id))));
  const f = formats.find((x) => x.id === c.format) ?? formats[0];
  const sound = f.id === 'mp3' || f.id === 'wav';
  const { from, to } = partOfFilm(desk, c.part);
  const [w, h] = sizeOf(desk, c.height);
  const cards = ways?.cards.filter(([, format]) => format === f.id) ?? [];
  const short = Math.min(p.width, p.height);
  const work = busy ? desk.works[desk.works.length - 1] : null;
  const tag = (key: 'title' | 'artist' | 'comment', name: string) => (
    <label class="as-time">
      <span>{name}</span>
      <input
        class="input"
        value={p.tags[key]}
        placeholder={key === 'title' ? p.name : ''}
        onChange={(e) => desk.edit('Titles', (q) => ({ ...q, tags: { ...q.tags, [key]: e.currentTarget.value } }), 'tags')}
      />
    </label>
  );
  return (
    <Dialog
      title="Export"
      testId="vd-export"
      wide
      onClose={() => !busy && onClose()}
      actions={
        <>
          {work && (
            <>
              <progress max={1} value={work.part} aria-label={work.text} />
              <span class="tone-muted">
                {work.text}
                {pace > 0 ? `, ${pace.toFixed(1)} frames a second` : ''}
              </span>
              <button type="button" class="button" onClick={work.stop}>
                Stop
              </button>
            </>
          )}
          <button
            type="button"
            class="button button-primary"
            disabled={busy || to <= from}
            onClick={() =>
              attempt(async () => {
                desk.player.stop();
                setBusy(true);
                setDone(null);
                try {
                  setDone(await exportFilm(desk, { ...c, format: f.id }));
                } finally {
                  setBusy(false);
                }
              })
            }
          >
            Export
          </button>
        </>
      }
    >
      {!isDesktop && <p>Films are written by the desktop app. The sound alone can be saved here.</p>}
      {isDesktop && (
        <div class="is-row">
          {PRESETS.map((x) => (
            <button key={x.name} type="button" class="button button-small" onClick={() => setC({ ...c, ...x.choice, encoder: '' })}>
              {x.name}
            </button>
          ))}
        </div>
      )}
      <div class="is-row">
        <Pick label="Format" value={f.id} options={formats.map((x) => [x.id, x.name] as const)} onChange={(format) => setC({ ...c, format, encoder: '' })} />
        <span class="tone-muted">{f.what}</span>
      </div>
      {!sound && (
        <>
          <div class="is-row">
            <Pick
              label="Size"
              value={String(c.height && c.height < short ? c.height : 0)}
              options={[['0', `As the film, ${p.width} × ${p.height}`], ...[2160, 1440, 1080, 720, 540, 480, 360].filter((x) => x < short).map((x) => [String(x), `${x}p`] as const)]}
              onChange={(v) => setC({ ...c, height: Number(v) })}
            />
            <Pick label="Quality" value={String(c.quality)} options={QUALITY} onChange={(v) => setC({ ...c, quality: Number(v), size: 0 })} />
            {!f.still && f.id !== 'prores' && f.id !== 'dnxhr' && (
              <Num label="Or at most" value={c.size} min={0} max={100000} step={1} unit="MB" onChange={(size) => setC({ ...c, size })} width={60} />
            )}
          </div>
          <div class="is-row">
            {cards.length > 0 && (
              <Pick
                label="Written by"
                value={c.encoder}
                options={[['', 'The processor (smaller files)'], ...cards.map(([n]) => [n, `The graphics card (${n})`] as const)]}
                onChange={(encoder) => setC({ ...c, encoder })}
              />
            )}
            {f.alpha && <Check label="Empty places stay empty" on={c.alpha} onChange={(alpha) => setC({ ...c, alpha })} />}
            {!f.still && <Check label="With sound" on={c.sound} onChange={(on) => setC({ ...c, sound: on })} />}
          </div>
        </>
      )}
      <div class="is-row">
        <Pick
          label="Part"
          value={desk.range ? c.part : 'all'}
          options={[['all', 'All of it'], ...(desk.range ? [['range', 'From In to Out'] as const] : [])]}
          onChange={(part) => setC({ ...c, part })}
        />
        {!f.still && c.sound && (
          <>
            <Pick label="Loudness" value={String(c.loudness)} options={LOUD} onChange={(v) => setC({ ...c, loudness: Number(v) })} />
            {f.id !== 'wav' && f.id !== 'prores' && f.id !== 'dnxhr' && (
              <Pick
                label="Sound"
                value={String(c.soundRate)}
                options={[320, 256, 192, 160, 128, 96, 64].map((r) => [String(r), `${r} kbit/s`] as const)}
                onChange={(v) => setC({ ...c, soundRate: Number(v) })}
              />
            )}
          </>
        )}
      </div>
      <div class="is-row">
        {tag('title', 'Title')}
        {tag('artist', 'By')}
        {tag('comment', 'Comment')}
      </div>
      <p class="tone-muted">
        {to <= from ? 'There is nothing on the time line yet.' : `${clock(p, to - from)} (${to - from} frames)${sound ? '' : `, ${w} × ${h}`}.`}
        {p.marks.length > 1 && !f.still && !sound ? ' Marks become chapters.' : ''}
        {c.size > 0 && !sound && to > from ? ` That leaves ${Math.round((c.size * 8000 * 0.96) / ((to - from) / fpsOf(p)) - (c.sound ? c.soundRate : 0))} kbit/s for the picture.` : ''}
      </p>
      {done && (
        <p data-testid="vd-done">
          <strong>Written to {done.place}</strong>, {formatBytes(done.size)}.
        </p>
      )}
    </Dialog>
  );
}

export function WorkDialog({ desk, kind, media, onClose }: { desk: Desk; kind: 'cuts' | 'steady' | 'smooth'; media: Media; onClose: () => void }) {
  const [value, setValue] = useState({ cuts: 35, steady: 40, smooth: 2 }[kind]);
  const run = () => {
    onClose();
    void attempt(async () => {
      if (kind === 'cuts') {
        const times = await desk.work(`Looking for cuts in ${media.name}`, () => findCuts(media.id, 0, media.seconds, value / 100));
        if (!times.length) {
          notify('No cuts were found. Try to look more finely.');
          return;
        }
        // Every part becomes a clip of its own, one after the other.
        const edges = [0, ...times, media.seconds].map((t) => Math.round(t * desk.fps));
        const start = Math.max(0, ...desk.project.tracks.filter((t) => t.kind === 'picture').flatMap((t) => t.clips.map((c) => c.at + c.length)));
        const clips = edges
          .slice(1)
          .flatMap((to, i) =>
            to > edges[i] ? [{ ...desk.clipOf(media, start + edges[i]), length: to - edges[i], from: edges[i] / desk.fps, name: `${media.name.replace(/\.[^.]+$/, '')} ${i + 1}` }] : [],
          );
        desk.edit('Parts of the film', (p) => {
          const t = p.tracks.find((x) => x.name === 'Film' && x.kind === 'picture') ?? p.tracks.filter((x) => x.kind === 'picture').pop();
          return t ? { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, clips: [...x.clips, ...clips] } : x)) } : p;
        });
        notify(`${times.length} cuts were found; the parts are at the end of the time line.`);
        return;
      }
      const made = await desk.work(kind === 'steady' ? `Steadying ${media.name}` : `Making ${media.name} smoother`, (report, onStop) => {
        onStop(() => void stopFilm(media.id));
        return makeFilm(media.id, kind === 'steady' ? { kind: 'steady', smooth: value } : { kind: 'smooth', times: value }, report);
      });
      desk.takeFiles(await openFilms([made.id]));
      const m: Media = {
        id: made.id,
        name: made.name,
        kind: 'film',
        width: made.shape.width,
        height: made.shape.height,
        seconds: made.shape.seconds,
        fps: made.shape.fps,
        audio: made.shape.audio,
        alpha: made.shape.alpha,
        sound: media.sound,
      };
      desk.edit(kind === 'steady' ? 'Steadier film' : 'Smoother film', (p) => ({
        ...p,
        media: { ...p.media, [m.id]: m },
        // Clips go on with the new film: same length, same place.
        tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.media === media.id && c.kind === 'film' ? { ...c, media: m.id } : c)) })),
      }));
      notify(`${made.name} is used instead of ${media.name}. Undo brings the first one back.`);
    });
  };
  return (
    <Dialog
      title={{ cuts: 'Find the cuts', steady: 'Take the shake out', smooth: 'Smooth slow motion' }[kind]}
      testId="vd-work"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" onClick={run}>
          Begin
        </button>
      }
    >
      <div class="is-stack">
        {kind === 'cuts' && (
          <>
            <p>Goes through {media.name} and makes a clip of every shot.</p>
            <Slide label="Only changes stronger than" value={value} min={5} max={90} unit="%" onChange={setValue} />
          </>
        )}
        {kind === 'steady' && (
          <>
            <p>Measures how the camera shook and moves every frame against it. A new film is made; the first one stays as it is.</p>
            <Slide label="How calm" value={value} min={5} max={100} unit="%" onChange={setValue} />
          </>
        )}
        {kind === 'smooth' && (
          <>
            <p>Works out frames in between, so that slow motion does not stutter. This takes long: a minute of Full HD can need an hour.</p>
            <Pick
              label="Frames"
              value={String(value)}
              options={[
                ['2', 'Twice as many'],
                ['3', 'Three times'],
                ['4', 'Four times'],
              ]}
              onChange={(v) => setValue(Number(v))}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}

const KEYS: readonly (readonly [string, string])[] = [
  ['Space', 'Play and stop'],
  ['← →', 'One frame back or on; with Shift a second'],
  ['↑ ↓', 'To the cut before or after'],
  ['Home, End', 'To the beginning, to the end'],
  ['V B Y U', 'Tools: choose, blade, slip (another part of the film), slide (between its neighbours)'],
  ['S', 'Split here'],
  ['Delete', 'Remove what is chosen, or what lies between In and Out'],
  ['Shift+Delete', 'Remove and close the gap'],
  ['Q, W', 'Cut away what is left, or right, of the line, and close up'],
  ['I, O, X', 'In and Out for a part of the film; X takes them away'],
  ['Ctrl+X, C, V', 'Cut, copy, paste; Shift+Ctrl+V moves what follows'],
  ['Ctrl+D', 'The same clip once more, right behind'],
  ['T', 'New title'],
  ['K', 'Dissolve at the cut nearest to the line'],
  ['M', 'Mark this place, or take the mark away'],
  ['R', 'What follows moves along, on or off'],
  ['N', 'Snap, on or off'],
  ['G', 'Hold the chosen clips together, or let them go'],
  ['+ −, Ctrl+wheel', 'Nearer and farther'],
  ['F', 'The whole film in view'],
  ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
  ['Drag an edge', 'Trim; with Shift what follows moves along, with Ctrl the neighbour gives way'],
  ['Alt and drag', 'Drags a copy'],
];
export function KeysDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keys" onClose={onClose} wide>
      <table class="data-table">
        <tbody>
          {KEYS.map(([k, what]) => (
            <tr key={k}>
              <th scope="row">
                <kbd>{k}</kbd>
              </th>
              <td>{what}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
