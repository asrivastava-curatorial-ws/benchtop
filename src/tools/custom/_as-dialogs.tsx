/** Dialogs of the Audio Studio. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { Input, listMicrophones } from '../../lib/audio/recorder';
import { fxInfo } from '../../lib/audio-studio/fx';
import { clock, RATE } from '../../lib/audio-studio/model';
import type { Tone } from '../../lib/audio-studio/process';
import { formatBytes } from '../../lib/bytes';
import { isDesktop } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { type ExportChoice, exportFiles, FORMATS, type Format, type Made, partsOf, TARGETS, type What } from './_as-export';
import { Desk, type Listed, listProjects } from './_as-state';
import { Sure, usePersistentState } from './_shared';
import { Check, Dialog, Num, Pick, Slide } from './_studio';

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
      testId="as-projects"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" onClick={onNew}>
          New project
        </button>
      }
    >
      {list?.length === 0 && <p class="tone-muted">There is no other project yet.</p>}
      <ul class="is-list as-projects">
        {list?.map((p) => (
          <li key={p.id}>
            <button type="button" class="as-project" aria-current={p.id === now ? 'true' : undefined} onClick={() => (p.id === now ? onClose() : onOpen(p.id))}>
              <strong>{p.name}</strong>
              <span>
                {clock(p.length, 0)}, changed {new Date(p.changed).toLocaleString()}
              </span>
            </button>
            <Sure
              sure="With its sounds?"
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

const WHATS: readonly (readonly [What, string])[] = [
  ['all', 'Everything'],
  ['range', 'The selection'],
  ['loop', 'The loop'],
  ['tracks', 'Every track as its own file'],
  ['marks', 'From mark to mark, a file each'],
];
export function ExportDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [c, setC] = usePersistentState<Omit<ExportChoice, 'tags'>>(
    'audio-studio:export',
    (v) => ({
      what: WHATS.find(([w]) => w === v?.what)?.[0] ?? 'all',
      format: FORMATS.find((x) => x.id === v?.format)?.id ?? 'mp3',
      bitrate: Number(v?.bitrate) || 192,
      target: Number(v?.target) || 0,
      // Only what echoes needs room after the end.
      tail: [...desk.project.tracks, desk.project.master].some((t) => t.fx.some((e) => e.on && (e.fx === 'reverb' || e.fx === 'delay'))) ? 2 : 0,
    }),
    ({ tail: _, ...v }) => v,
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ place: string; made: Made[] } | null>(null);
  const tags = desk.project.tags;
  const f = FORMATS.find((x) => x.id === c.format && (isDesktop || !x.desktop)) ?? FORMATS[3];
  const parts = partsOf(desk, c);
  const seconds = parts.reduce((n, p) => n + (p.to - p.from) / RATE, 0);
  const per = f.rates ? c.bitrate * 125 : f.id === 'flac' ? RATE * 3.2 : RATE * 2 * (f.id === 'wav16' ? 2 : f.id === 'wav24' ? 3 : 4);
  const tag = (key: keyof typeof tags, name: string) => (
    <label class="as-time">
      <span>{name}</span>
      <input
        class="input"
        value={tags[key]}
        placeholder={key === 'title' ? desk.project.name : ''}
        onChange={(e) => desk.edit('Titles', (p) => ({ ...p, tags: { ...p.tags, [key]: e.currentTarget.value } }), 'tags')}
      />
    </label>
  );
  const run = () =>
    attempt(async () => {
      setBusy(true);
      setDone(null);
      try {
        setDone(await exportFiles(desk, { ...c, format: f.id, bitrate: f.rates?.includes(c.bitrate) ? c.bitrate : (f.rates?.[2] ?? 192), tags: desk.project.tags }));
      } finally {
        setBusy(false);
      }
    });
  const work = busy ? desk.works[desk.works.length - 1] : null;
  return (
    <Dialog
      title="Export"
      testId="as-export"
      onClose={() => !busy && onClose()}
      wide
      actions={
        <>
          {work && (
            <>
              <progress max={1} value={work.part} aria-label={work.text} />
              <span class="tone-muted">{work.text}</span>
              <button type="button" class="button" onClick={work.stop}>
                Stop
              </button>
            </>
          )}
          <button type="button" class="button button-primary" disabled={busy || !parts.length} onClick={run}>
            Export
          </button>
        </>
      }
    >
      <div class="is-row">
        <Pick label="What" value={c.what} options={WHATS} onChange={(what) => setC({ ...c, what })} />
        <Pick
          label="Format"
          value={f.id}
          options={FORMATS.filter((x) => isDesktop || !x.desktop).map((x) => [x.id, x.name] as const)}
          onChange={(format) => setC({ ...c, format: format as Format })}
        />
        {f.rates && (
          <Pick
            label="Size"
            value={String(f.rates.includes(c.bitrate) ? c.bitrate : f.rates[2])}
            options={f.rates.map((r) => [String(r), `${r} kbit/s`] as const)}
            onChange={(b) => setC({ ...c, bitrate: Number(b) })}
          />
        )}
      </div>
      <div class="is-row">
        <Pick label="Loudness" value={String(c.target)} options={TARGETS} onChange={(t) => setC({ ...c, target: Number(t) })} />
        {(c.what === 'all' || c.what === 'tracks') && <Num label="Room after the end" value={c.tail} min={0} max={60} step={0.5} unit="s" onChange={(tail) => setC({ ...c, tail })} width={44} />}
      </div>
      <h3>Titles in the file</h3>
      <div class="is-row">
        {tag('title', 'Title')}
        {tag('artist', 'Artist')}
        {tag('album', 'Album')}
        {tag('year', 'Year')}
        {tag('comment', 'Comment')}
      </div>
      <p class="tone-muted">
        {parts.length === 0 ? 'Nothing to write.' : `${parts.length === 1 ? 'One file' : `${parts.length} files`}, ${clock(Math.round(seconds * RATE), 0)}, about ${formatBytes(seconds * per)}.`}
        {!isDesktop && ' The desktop app also writes FLAC, OGG, Opus and M4A.'}
        {desk.project.marks.length > 0 && c.what === 'all' && ' Marks are kept as chapters.'}
      </p>
      {done && (
        <div class="as-done" data-testid="as-done">
          <p>
            <strong>Written to {done.place}</strong>
          </p>
          <table class="data-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Size</th>
                <th>Loudness</th>
                <th>Peak</th>
              </tr>
            </thead>
            <tbody>
              {done.made.map((m) => (
                <tr key={m.name}>
                  <td>{m.name}</td>
                  <td>{formatBytes(m.size)}</td>
                  <td>{m.mix.loudness <= -70 ? 'silent' : `${m.mix.loudness.toFixed(1)} LUFS`}</td>
                  <td>{m.mix.truePeak <= -100 ? '–' : `${m.mix.truePeak.toFixed(1)} dB`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

const TONES: readonly (readonly [Tone, string])[] = [
  ['sine', 'Sine'],
  ['triangle', 'Triangle'],
  ['square', 'Square'],
  ['saw', 'Saw'],
  ['sweep', 'Sweep between two tones'],
  ['white', 'White noise'],
  ['pink', 'Pink noise'],
  ['brown', 'Brown noise'],
  ['click', 'Click track'],
  ['dtmf', 'Telephone keys'],
  ['silence', 'Silence'],
];
export function GenerateDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [a, setA] = useState({ kind: 'sine' as Tone, seconds: 5, f: 440, to: 8000, level: -12, keys: '0123456789', tempo: desk.project.tempo, beats: desk.project.beats });
  const pitched = ['sine', 'triangle', 'square', 'saw', 'sweep'].includes(a.kind);
  return (
    <Dialog
      title="Generate a sound"
      testId="as-generate"
      onClose={onClose}
      actions={
        <button
          type="button"
          class="button button-primary"
          onClick={() => {
            onClose();
            void attempt(() => desk.generate(a));
          }}
        >
          Generate
        </button>
      }
    >
      <div class="is-stack">
        <Pick label="Sound" value={a.kind} options={TONES} onChange={(kind) => setA({ ...a, kind })} />
        {a.kind !== 'dtmf' && <Num label="Length" value={a.seconds} min={0.01} max={3600} step={0.5} unit="s" onChange={(seconds) => setA({ ...a, seconds })} width={60} />}
        {pitched && <Num label={a.kind === 'sweep' ? 'From' : 'Tone'} value={a.f} min={1} max={20000} unit="Hz" onChange={(f) => setA({ ...a, f })} width={64} />}
        {a.kind === 'sweep' && <Num label="To" value={a.to} min={1} max={20000} unit="Hz" onChange={(to) => setA({ ...a, to })} width={64} />}
        {a.kind === 'click' && (
          <>
            <Num label="Beats a minute" value={a.tempo} min={20} max={400} onChange={(tempo) => setA({ ...a, tempo })} width={56} />
            <Num label="Beats in a bar" value={a.beats} min={1} max={16} onChange={(beats) => setA({ ...a, beats })} width={44} />
          </>
        )}
        {a.kind === 'dtmf' && (
          <label class="as-time">
            <span>Keys</span>
            <input class="input input-mono" value={a.keys} onInput={(e) => setA({ ...a, keys: e.currentTarget.value })} />
          </label>
        )}
        {a.kind !== 'silence' && <Slide label="Level" value={a.level} min={-60} max={0} unit="dB" onChange={(level) => setA({ ...a, level })} />}
      </div>
    </Dialog>
  );
}

export type ChangeKind = 'stretch' | 'pitch' | 'speed';
export function ChangeDialog({ desk, kind, onClose }: { desk: Desk; kind: ChangeKind; onClose: () => void }) {
  const s = desk.scope();
  const seconds = s ? (s.to - s.from) / RATE : 0;
  const [part, setPart] = useState(100);
  const [steps, setSteps] = useState(0);
  const [push, setPush] = useState(true);
  const title = { stretch: 'Change the length, keep the pitch', pitch: 'Change the pitch, keep the length', speed: 'Change speed and pitch together' }[kind];
  const run = () => {
    onClose();
    const by = part / 100;
    const change = kind === 'pitch' ? ({ kind: 'pitch', steps } as const) : kind === 'stretch' ? ({ kind: 'stretch', by } as const) : ({ kind: 'speed', by: 1 / by } as const);
    if ((kind === 'pitch' && !steps) || (kind !== 'pitch' && part === 100)) return;
    void attempt(async () => {
      await desk.process({ stretch: 'Stretch', pitch: 'Pitch', speed: 'Speed' }[kind], change, push && kind !== 'pitch');
    });
  };
  return (
    <Dialog
      title={title}
      testId="as-change"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" disabled={!s} onClick={run}>
          Change
        </button>
      }
    >
      <div class="is-stack">
        {!s && <p>First choose a clip, or drag over a stretch of a track.</p>}
        {kind === 'pitch' ? (
          <Slide label="Half tones" value={steps} min={-24} max={24} step={0.1} onChange={setSteps} />
        ) : (
          <>
            <Slide label="New length" value={part} min={25} max={400} step={0.5} unit="%" onChange={setPart} />
            <Num
              label="That is"
              value={Math.round(seconds * part) / 100}
              min={seconds / 4}
              max={seconds * 4}
              step={0.01}
              unit="s"
              disabled={!s}
              onChange={(v) => setPart(Math.round((v / seconds) * 1000) / 10)}
              width={70}
            />
            {desk.project.tempo > 0 && kind === 'stretch' && (
              <p class="tone-muted">
                What was at {desk.project.tempo} beats a minute is then at {Math.round((desk.project.tempo * 1000) / part) / 10}.
              </p>
            )}
            <Check label="Move what follows along" on={push} onChange={setPush} />
          </>
        )}
      </div>
    </Dialog>
  );
}

export type MendKind = 'declick' | 'declip' | 'spectral' | 'fx';
export function MendDialog({ desk, kind, onClose }: { desk: Desk; kind: MendKind; onClose: () => void }) {
  const [sense, setSense] = useState(50);
  const [low, setLow] = useState(1000);
  const [high, setHigh] = useState(4000);
  const [gain, setGain] = useState(-24);
  const [tail, setTail] = useState(1);
  const s = desk.scope();
  const t = desk.current;
  const slots = (t?.fx ?? []).filter((f) => f.on);
  const TITLES = { declick: 'Take clicks away', declip: 'Mend cut-off peaks', spectral: 'Louder or quieter between two tones', fx: 'Write the track’s effects into the sound' };
  const run = () => {
    onClose();
    void attempt(async () => {
      if (kind === 'declick') {
        const n = await desk.process('Clicks', { kind: 'declick', sensitivity: sense / 100 });
        notify(n ? `${n} click${n === 1 ? '' : 's'} mended.` : 'No clicks were found.');
      } else if (kind === 'declip') {
        const n = await desk.process('Peaks', { kind: 'declip' });
        notify(n ? `${n} cut-off peak${n === 1 ? '' : 's'} mended. It is quieter now, so that they fit.` : 'No cut-off peaks were found.');
      } else if (kind === 'spectral') await desk.process('Tones', { kind: 'spectral', low, high, gain });
      else if (t) {
        await desk.process('Effects', { kind: 'fx', slots, tempo: desk.project.tempo, tail: Math.round(tail * RATE) });
        desk.setRack(t.id, 'Effects written', (l) => l.map((x) => ({ ...x, on: false })));
      }
    });
  };
  return (
    <Dialog
      title={TITLES[kind]}
      testId="as-mend"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" disabled={!s || (kind === 'fx' && !slots.length)} onClick={run}>
          Do it
        </button>
      }
    >
      <div class="is-stack">
        {!s && <p>First choose a clip, or drag over a stretch of a track.</p>}
        {kind === 'declick' && (
          <>
            <p class="tone-muted">For records, bad cables and the clicks of a mouth. What a click covered is worked out from the sound around it.</p>
            <Slide label="How finely it looks" value={sense} min={0} max={100} unit="%" onChange={setSense} />
          </>
        )}
        {kind === 'declip' && <p class="tone-muted">For recordings that were too loud: where the wave was cut off, its top is drawn anew.</p>}
        {kind === 'spectral' && (
          <>
            <p class="tone-muted">For a cough, a chair or a bird: drag over it with the track showing its tones, then choose which tones to change.</p>
            <Slide label="From" value={low} min={0} max={20000} step={10} unit="Hz" curve onChange={(v) => setLow(Math.min(v, high))} />
            <Slide label="To" value={high} min={10} max={22050} step={10} unit="Hz" curve onChange={(v) => setHigh(Math.max(v, low))} />
            <Slide label="By" value={gain} min={-80} max={24} unit="dB" onChange={setGain} />
          </>
        )}
        {kind === 'fx' && (
          <>
            <p>{slots.length ? `${slots.map((x) => fxInfo(x.fx)?.name).join(', ')} of ${t?.name}.` : 'The chosen track has no effects that are on.'}</p>
            <Num label="Room for echoes" value={tail} min={0} max={20} step={0.5} unit="s" onChange={setTail} width={44} />
          </>
        )}
      </div>
    </Dialog>
  );
}

export function MicDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const t = desk.current?.kind === 'sound' ? desk.current : null;
  const [list, setList] = useState<MediaDeviceInfo[] | null>(null);
  const [failed, setFailed] = useState('');
  const [turn, setTurn] = useState(0);
  const meter = useRef<HTMLSpanElement>(null);
  const [device, channel] = [t?.input.device ?? '', t?.input.channel ?? 0];
  useEffect(() => {
    let live = true;
    let input: Input | null = null;
    setFailed('');
    void (async () => {
      try {
        const got = await listMicrophones(true);
        if (!live) return;
        setList(got);
        input = await Input.open({ device, channel, label: got.find((d) => d.deviceId === device)?.label ?? '' });
        if (!live) {
          input.close();
          return;
        }
        const step = () => {
          if (!live || !input) return;
          const db = 20 * Math.log10(Math.max(1e-5, input.level.peak));
          meter.current?.style.setProperty('--level', String(Math.max(0, Math.min(1, (db + 60) / 60))));
          requestAnimationFrame(step);
        };
        step();
      } catch (e) {
        if (live) setFailed((e as Error).message);
      }
    })();
    return () => {
      live = false;
      input?.close();
    };
  }, [device, channel, turn]);
  return (
    <Dialog
      title="Microphone"
      testId="as-mic"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div class="is-stack">
        {t ? (
          <>
            <Pick
              label={`For ${t.name}`}
              value={device}
              options={[['', 'The system’s own choice'], ...(list ?? []).filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => [d.deviceId, d.label || `Microphone ${i + 1}`] as const)]}
              onChange={(d) => desk.setTrack(t.id, 'Microphone', { input: { device: d, channel } })}
            />
            <Pick
              label="Channels"
              value={String(channel)}
              options={[
                ['0', 'The first, as one'],
                ['1', 'The second, as one'],
                ['2', 'Both, as stereo'],
              ]}
              onChange={(v) => desk.setTrack(t.id, 'Microphone', { input: { device, channel: Number(v) as 0 | 1 | 2 } })}
            />
            <span class="as-level" role="img" aria-label="Level of the microphone" ref={meter} />
            {failed ? (
              <p class="tone-bad">
                {failed}{' '}
                <button type="button" class="button button-small" onClick={() => setTurn(turn + 1)}>
                  Try again
                </button>
              </p>
            ) : (
              <p class="tone-muted">Speak or play: the bar should come to about three quarters and never reach the end.</p>
            )}
            <Check
              label="Count one bar in before recording"
              on={desk.countIn}
              onChange={(on) => {
                desk.countIn = on;
                desk.tell();
              }}
            />
          </>
        ) : (
          <p>Choose a sound track first; every track can have its own microphone.</p>
        )}
      </div>
    </Dialog>
  );
}

const KEYS: readonly (readonly [string, string])[] = [
  ['Space', 'Play and stop; the line goes back to where it began'],
  ['Shift+Space', 'Stop and stay here'],
  ['R', 'Record on the tracks that are ready'],
  ['Home, End', 'To the beginning, to the end'],
  ['← →', 'One grid step back or on; with Shift the selection grows'],
  ['↑ ↓', 'The track above or below'],
  ['S', 'Split here, or at both ends of the selection'],
  ['Delete', 'Remove what is chosen'],
  ['Shift+Delete', 'Remove it and close the gap'],
  ['Ctrl+X, C, V', 'Cut, copy, paste; Shift+Ctrl+V moves what follows'],
  ['Ctrl+D', 'Once more, right behind'],
  ['M', 'Mark this place'],
  ['L', 'Loop over the selection'],
  ['N', 'New clip on a track with notes'],
  ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
  ['Ctrl+wheel, + and −', 'Nearer and farther'],
  ['F', 'All of it, or the selection, in view'],
  ['Shift+M, Shift+S', 'Mute or solo the chosen track'],
  ['Alt while dragging a clip', 'Drags a copy'],
  ['Shift while dragging a clip', 'To another track at the same time'],
  ['Alt and a click on a point', 'Removes the point of a line'],
  ['Z to M, Q to P', 'Plays the chosen instrument like a piano, when Keys play notes is on'],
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
