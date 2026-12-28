/** Notes on a grid of keys and beats, and steps for drums. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isBlack, type Note, type NoteClip, newId, pitchName, SCALES, type Track, unrolled } from '../../lib/audio-studio/model';
import { padsOf } from '../../lib/audio-studio/synth';
import { InstrumentPanel } from './_as-panels';
import type { Desk } from './_as-state';
import { clamp, Segmented } from './_shared';
import { Num, Pick } from './_studio';

const KEYS = 54;
/** Height of the part that shows how hard notes are played. */
const VEL = 46;
const STEPS = [
  ['1', 'Quarter'],
  ['0.5', 'Eighth'],
  ['0.25', 'Sixteenth'],
  ['0.125', 'Thirty-second'],
  ['0.3333', 'Eighth triplet'],
  ['0.1667', 'Sixteenth triplet'],
  ['0.01', 'Free'],
] as const;
const CHORDS: readonly (readonly [string, readonly number[]])[] = [
  ['One note', [0]],
  ['Major chord', [0, 4, 7]],
  ['Minor chord', [0, 3, 7]],
  ['Seventh', [0, 4, 7, 10]],
  ['Major seventh', [0, 4, 7, 11]],
  ['Minor seventh', [0, 3, 7, 10]],
  ['Diminished', [0, 3, 6]],
  ['Fifth', [0, 7]],
  ['Octave', [0, 12]],
];
/** Letters that play like piano keys: the row of Z is one octave, the row of Q the next. */
export const LETTERS: Record<string, number> = Object.fromEntries([...'ZSXDCVGBHNJM'].map((k, i) => [k, i]).concat([...'Q2W3ER5T6Y7UI9O0P'].map((k, i) => [k, i + 12]) as never));

interface Look {
  scale: string;
  root: number;
  step: string;
  chord: string;
}
let look: Look = { scale: 'All notes', root: 0, step: '0.25', chord: 'One note' };

export function NotesPanel({ desk }: { desk: Desk }) {
  const found = [...desk.chosen].map((id) => desk.project.tracks.flatMap((t) => t.clips.map((c) => ({ t, c }))).find((x) => x.c.id === id)).find((x) => x?.c.kind === 'notes');
  const track = found?.t ?? (desk.current?.kind === 'notes' ? desk.current : null);
  const clip = (found?.c as NoteClip | undefined) ?? (track?.clips.find((c) => c.kind === 'notes') as NoteClip | undefined);
  const [part, setPart] = useState<'notes' | 'instrument'>('notes');
  const [grid, setGrid] = useState<'steps' | 'keys' | ''>('');
  if (!track)
    return (
      <div class="as-clip">
        <p class="tone-muted">Notes live on their own tracks.</p>
        <div class="is-row">
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              desk.addTrack('notes');
              desk.newNotes();
            }}
          >
            Add an instrument
          </button>
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              desk.addTrack('notes', 'drums');
              desk.newNotes();
            }}
          >
            Add drums
          </button>
        </div>
      </div>
    );
  const drums = track.instrument?.kind === 'drums';
  const shown = grid || (drums ? 'steps' : 'keys');
  const bar = (
    <>
      <Segmented
        label="Show"
        value={part}
        choices={[
          { value: 'notes', label: 'Notes' },
          { value: 'instrument', label: 'Instrument' },
        ]}
        onChange={setPart}
      />
      {part === 'notes' && drums && (
        <Segmented
          label="Drums as"
          value={shown}
          choices={[
            { value: 'steps', label: 'Steps' },
            { value: 'keys', label: 'Keys' },
          ]}
          onChange={setGrid}
        />
      )}
      {!clip && (
        <button type="button" class="button button-small button-primary" onClick={() => desk.newNotes(track.id)}>
          New clip here
        </button>
      )}
    </>
  );
  return (
    <div class="as-notes">
      {part === 'notes' && clip ? (
        shown === 'steps' ? (
          <Steps desk={desk} track={track} clip={clip} bar={bar} />
        ) : (
          <Roll key={clip.id} desk={desk} track={track} clip={clip} bar={bar} />
        )
      ) : (
        <>
          <div class="is-row">{bar}</div>
          {part === 'instrument' ? <InstrumentPanel desk={desk} track={track} /> : <p class="tone-muted">This track has no notes yet.</p>}
        </>
      )}
    </div>
  );
}

function Roll({ desk, track, clip, bar: switches }: { desk: Desk; track: Track; clip: NoteClip; bar: ComponentChildren }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [set, setSet] = useState(look);
  look = set;
  const [zoom, setZoom] = useState(56);
  const [left, setLeft] = useState(0);
  const [row, setRow] = useState(13);
  const drums = track.instrument?.kind === 'drums';
  const pads = drums ? padsOf(track.instrument?.values ?? {}) : [];
  const middle = clip.notes.length ? clip.notes.reduce((n, x) => n + x.pitch, 0) / clip.notes.length : drums ? pads[4]?.pitch : 64;
  const [high, setHigh] = useState(() => clamp(Math.round(middle + 10), 20, 127));
  // The notes begin in the middle of the view.
  useLayoutEffect(() => {
    const rows = ((canvas.current?.clientHeight ?? 200) - VEL) / row;
    setHigh(clamp(Math.round(middle + rows / 2), Math.ceil(rows), 127));
  }, []);
  const [chosen, setChosen] = useState<ReadonlySet<Note>>(new Set());
  const [, again] = useState(0);
  const rough = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const step = Number(set.step);
  const scale = SCALES.find(([n]) => n === set.scale)?.[1] ?? SCALES[0][1];
  const beats = Math.max(clip.length, clip.loop || 0);

  const put = (notes: Note[], name = 'Notes', key = '') => desk.setClip(clip.id, name, { notes }, key);
  const xOf = (b: number) => KEYS + (b - left) * zoom;
  const beatAt = (x: number) => (x - KEYS) / zoom + left;
  const yOf = (p: number) => (high - p) * row;
  const height = () => canvas.current?.clientHeight ?? 220;
  const pitchAt = (y: number) => high - Math.floor(y / row);
  const near = (b: number) => (step <= 0.01 ? b : Math.round(b / step) * step);

  const draw = () => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    const [w, h] = [c.clientWidth, c.clientHeight];
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(c);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const roll = h - VEL;
    ctx.fillStyle = v('--panel-2');
    ctx.fillRect(0, 0, w, h);
    for (let p = high; yOf(p) < roll; p--) {
      const y = yOf(p);
      const inside = scale.includes((((p - set.root) % 12) + 12) % 12);
      ctx.fillStyle = !inside ? v('--line') : isBlack(p) ? v('--panel-2') : v('--panel');
      ctx.fillRect(KEYS, y, w, row - 1);
    }
    const bar = desk.project.beats * (4 / desk.project.unit);
    const fine = step * zoom >= 9 ? step : 0.5 * zoom >= 9 ? 0.5 : 1;
    for (let k = Math.max(0, Math.floor(left / fine)); xOf(k * fine) < w; k++) {
      const b = k * fine;
      const x = Math.round(xOf(b)) + 0.5;
      const isBar = Math.abs(b / bar - Math.round(b / bar)) < 1e-6;
      ctx.strokeStyle = isBar || Math.abs(b - Math.round(b)) < 1e-6 ? v('--line-strong') : v('--line');
      ctx.lineWidth = isBar ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, roll);
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    // Beyond the clip's end nothing sounds.
    ctx.fillStyle = 'rgb(0 0 0 / 22%)';
    const end = xOf(clip.loop || clip.length);
    ctx.fillRect(end, 0, Math.max(0, w - end), h);
    for (const n of clip.notes) {
      const x = xOf(n.at);
      const nw = Math.max(4, n.length * zoom - 1);
      const y = yOf(n.pitch);
      if (x > w || x + nw < KEYS || y > roll || y < -row) continue;
      const on = chosen.has(n);
      ctx.globalAlpha = 0.45 + n.force * 0.55;
      ctx.fillStyle = track.colour;
      ctx.fillRect(x, y, nw, Math.min(row - 1, roll - y));
      ctx.globalAlpha = 1;
      ctx.strokeStyle = on ? v('--text') : 'rgb(0 0 0 / 45%)';
      ctx.lineWidth = on ? 2 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, nw - 1, row - 2);
      ctx.lineWidth = 1;
      if (row >= 12 && nw > 28 && !drums) {
        ctx.fillStyle = '#fff';
        ctx.font = '10px "Barlow", sans-serif';
        ctx.fillText(pitchName(n.pitch), x + 4, y + row / 2 + 3);
      }
    }
    // The keys.
    for (let p = high; yOf(p) < roll; p--) {
      const y = yOf(p);
      const pad = pads.find((q) => q.pitch === p);
      ctx.fillStyle = drums ? v('--panel') : isBlack(p) ? '#23262b' : '#f3f3f1';
      ctx.fillRect(0, y, KEYS - 2, row - 1);
      if (pad || p % 12 === 0) {
        ctx.fillStyle = drums ? v('--text') : '#23262b';
        ctx.font = '10px "Barlow", sans-serif';
        ctx.fillText(pad ? pad.name.slice(0, 10) : pitchName(p), 4, y + row / 2 + 3.5);
      }
    }
    ctx.fillStyle = v('--panel');
    ctx.fillRect(0, roll, w, VEL);
    ctx.strokeStyle = v('--line-strong');
    ctx.beginPath();
    ctx.moveTo(0, roll + 0.5);
    ctx.lineTo(w, roll + 0.5);
    ctx.stroke();
    ctx.fillStyle = v('--muted');
    ctx.font = '10px "Barlow", sans-serif';
    ctx.fillText('Force', 4, roll + 14);
    if (chosen.size) ctx.fillText(`${chosen.size} chosen`, 4, roll + 28);
    for (const n of clip.notes) {
      const x = xOf(n.at);
      if (x < KEYS || x > w) continue;
      const vh = n.force * (VEL - 8);
      ctx.fillStyle = chosen.has(n) ? v('--accent') : track.colour;
      ctx.fillRect(x, h - vh, 5, vh);
    }
    const r = rough.current;
    if (r) {
      ctx.strokeStyle = v('--accent');
      ctx.strokeRect(Math.min(r.x0, r.x1), Math.min(r.y0, r.y1), Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0));
    }
    if (desk.player.playing) {
      const b = ((desk.at / 44100) * desk.project.tempo) / 60 - clip.at;
      const x = xOf(clip.loop ? b % clip.loop : b);
      if (b >= 0 && b < clip.length && x > KEYS) {
        ctx.fillStyle = v('--text');
        ctx.fillRect(x, 0, 1.5, roll);
      }
    }
  };
  useEffect(draw);
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    const go = () => {
      if (!live) return;
      draw();
      requestAnimationFrame(go);
    };
    go();
    return () => {
      live = false;
    };
  }, [desk.player.playing, clip, zoom, left, row, high, chosen]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const x = e.clientX - el.getBoundingClientRect().left;
      if (e.ctrlKey || e.metaKey) {
        const at = beatAt(x);
        const z = clamp(zoom * Math.exp(-e.deltaY * 0.003), 6, 600);
        setZoom(z);
        setLeft(Math.max(0, at - (x - KEYS) / z));
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) setLeft((l) => Math.max(0, l + (e.deltaX || e.deltaY) / zoom));
      else setHigh((h) => clamp(h - Math.sign(e.deltaY) * 2, 12, 127));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  useEffect(() => {
    const seen = new ResizeObserver(() => again((n) => n + 1));
    if (box.current) seen.observe(box.current);
    return () => seen.disconnect();
  }, []);

  const sound = (pitch: number, force = 0.8) => {
    void desk.player.key(track.id, pitch, force);
    setTimeout(() => void desk.player.key(track.id, pitch, 0), 220);
  };
  const place = (e: PointerEvent): [number, number] => {
    const r = canvas.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };
  const down = (e: PointerEvent) => {
    const el = canvas.current;
    if (!el) return;
    e.preventDefault();
    el.parentElement?.focus({ preventScroll: true });
    const [x, y] = place(e);
    const roll = height() - VEL;
    el.setPointerCapture(e.pointerId);
    const key = `notes ${Date.now()}`;
    const follow = (move: (x: number, y: number, m: PointerEvent) => void, end: () => void = () => {}) => {
      const go = (m: PointerEvent) => move(...place(m), m);
      const up = () => {
        el.removeEventListener('pointermove', go);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        end();
      };
      el.addEventListener('pointermove', go);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    if (y > roll) {
      const paint = (nx: number, ny: number) => {
        const force = clamp((height() - ny) / (VEL - 8), 0.02, 1);
        const now = (desk.project.tracks.find((t) => t.id === track.id)?.clips.find((c) => c.id === clip.id) as NoteClip | undefined)?.notes ?? [];
        const hit = now.filter((n) => Math.abs(xOf(n.at) + 2 - nx) < 6 && (!chosen.size || chosen.has(n) || ![...chosen].some((c) => now.includes(c))));
        if (!hit.length) return;
        const next = now.map((n) => (hit.includes(n) ? { ...n, force } : n));
        setChosen((old) => new Set(next.filter((_, i) => old.has(now[i]))));
        put(next, 'Force', key);
      };
      paint(x, y);
      follow(paint);
      return;
    }
    if (x < KEYS) {
      let last = pitchAt(y);
      void desk.player.key(track.id, last, 0.8);
      follow(
        (_, ny) => {
          const p = pitchAt(ny);
          if (p === last) return;
          void desk.player.key(track.id, last, 0);
          last = p;
          void desk.player.key(track.id, p, 0.8);
        },
        () => void desk.player.key(track.id, last, 0),
      );
      return;
    }
    const hit = [...clip.notes].reverse().find((n) => n.pitch === pitchAt(y) && x >= xOf(n.at) - 1 && x <= xOf(n.at) + Math.max(6, n.length * zoom) + 2);
    if (e.button === 2 || (hit && e.altKey)) {
      if (hit) {
        const gone = chosen.has(hit) ? chosen : new Set([hit]);
        put(
          clip.notes.filter((n) => !gone.has(n)),
          'Delete notes',
        );
        setChosen(new Set());
      }
      return;
    }
    if (hit) {
      const list = chosen.has(hit) ? chosen : e.shiftKey ? new Set([...chosen, hit]) : new Set([hit]);
      setChosen(list);
      const edge = x > xOf(hit.at) + hit.length * zoom - Math.min(8, (hit.length * zoom) / 3);
      const start = clip.notes;
      let played = hit.pitch;
      sound(hit.pitch, hit.force);
      follow((nx, ny) => {
        const by = near(beatAt(nx)) - near(beatAt(x));
        const up = pitchAt(ny) - pitchAt(y);
        const least = Math.min(...[...list].map((n) => n.at));
        const made = new Map<Note, Note>();
        for (const n of list)
          made.set(n, edge ? { ...n, length: Math.max(Math.min(step, 0.0625), near(n.length + by) || n.length) } : { ...n, at: n.at + Math.max(-least, by), pitch: clamp(n.pitch + up, 0, 127) });
        put(
          start.map((n) => made.get(n) ?? n),
          edge ? 'Length of notes' : 'Move notes',
          key,
        );
        setChosen(new Set(made.values()));
        if (!edge && hit.pitch + up !== played) {
          played = hit.pitch + up;
          sound(played, hit.force);
        }
      });
      return;
    }
    if (e.shiftKey || e.ctrlKey) {
      // A box around several notes.
      rough.current = { x0: x, y0: y, x1: x, y1: y };
      follow(
        (nx, ny) => {
          rough.current = { x0: x, y0: y, x1: nx, y1: ny };
          const [a, b] = [beatAt(Math.min(x, nx)), beatAt(Math.max(x, nx))];
          const [lo, hi] = [pitchAt(Math.max(y, ny)), pitchAt(Math.min(y, ny))];
          setChosen(new Set(clip.notes.filter((n) => n.at + n.length > a && n.at < b && n.pitch >= lo && n.pitch <= hi)));
        },
        () => {
          rough.current = null;
          again((n) => n + 1);
        },
      );
      return;
    }
    // New notes: their length follows the hand.
    const at = Math.max(0, step <= 0.01 ? beatAt(x) : Math.floor(beatAt(x) / step + 1e-6) * step);
    const root = pitchAt(y);
    const made: Note[] = (CHORDS.find(([n]) => n === set.chord)?.[1] ?? [0]).map((k) => ({ at, length: step <= 0.01 ? 0.25 : step, pitch: Math.min(127, root + k), force: 0.8 }));
    put([...clip.notes, ...made], 'New note', key);
    setChosen(new Set(made));
    for (const n of made) sound(n.pitch);
    follow((nx) => {
      const length = Math.max(step <= 0.01 ? 0.05 : step, near(beatAt(nx) - at));
      const longer = made.map((n) => ({ ...n, length }));
      put([...clip.notes, ...longer], 'New note', key);
      setChosen(new Set(longer));
    });
  };
  const change = (name: string, f: (n: Note) => Note) => {
    const list = chosen.size ? chosen : new Set(clip.notes);
    const made = new Map([...list].map((n) => [n, f(n)] as const));
    put(
      clip.notes.map((n) => made.get(n) ?? n),
      name,
    );
    if (chosen.size) setChosen(new Set(made.values()));
  };
  const keys = (e: KeyboardEvent) => {
    const by: Record<string, () => void> = {
      Delete: () => {
        put(
          clip.notes.filter((n) => !chosen.has(n)),
          'Delete notes',
        );
        setChosen(new Set());
      },
      Backspace: () => by.Delete(),
      ArrowUp: () => change('Higher', (n) => ({ ...n, pitch: Math.min(127, n.pitch + (e.shiftKey ? 12 : 1)) })),
      ArrowDown: () => change('Lower', (n) => ({ ...n, pitch: Math.max(0, n.pitch - (e.shiftKey ? 12 : 1)) })),
      ArrowLeft: () => change('Earlier', (n) => ({ ...n, at: Math.max(0, n.at - step) })),
      ArrowRight: () => change('Later', (n) => ({ ...n, at: n.at + step })),
    };
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') setChosen(new Set(clip.notes));
    else if (by[e.key] && !e.ctrlKey && !e.metaKey && chosen.size) by[e.key]();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div class="is-row">
        {switches}
        <Pick label="Grid" value={set.step} options={STEPS} onChange={(s) => setSet({ ...set, step: s })} />
        {!drums && (
          <>
            <Pick label="A click adds" hideLabel value={set.chord} options={CHORDS.map(([n]) => [n, n] as const)} onChange={(chord) => setSet({ ...set, chord })} />
            <Pick
              label="Scale"
              value={String(set.root)}
              options={Array.from({ length: 12 }, (_, i) => [String(i), pitchName(i + 12).replace(/\d/, '')] as const)}
              onChange={(r) => setSet({ ...set, root: Number(r) })}
            />
            <Pick label="Scale’s kind" hideLabel value={set.scale} options={SCALES.map(([n]) => [n, n] as const)} onChange={(s) => setSet({ ...set, scale: s })} />
          </>
        )}
        <button
          type="button"
          class="button button-small"
          disabled={!clip.notes.length || step <= 0.01}
          onClick={() => change('To the grid', (n) => ({ ...n, at: Math.round(n.at / step) * step, length: Math.max(step, Math.round(n.length / step) * step) }))}
        >
          To the grid
        </button>
        <button
          type="button"
          class="button button-small"
          disabled={!clip.notes.length}
          title="Small differences, as from hands"
          onClick={() => change('Human', (n) => ({ ...n, at: Math.max(0, n.at + (Math.random() - 0.5) * 0.03), force: clamp(n.force + (Math.random() - 0.5) * 0.16, 0.05, 1) }))}
        >
          More human
        </button>
        <Num label="Length" value={beats} min={0.25} step={1} unit="beats" onChange={(length) => desk.setClip(clip.id, 'Length', { length })} width={44} />
        <span class="as-pair">
          <button type="button" class="button button-small button-quiet" aria-label="Lower keys" onClick={() => setRow(Math.max(7, row - 2))}>
            −
          </button>
          <button type="button" class="button button-small button-quiet" aria-label="Taller keys" onClick={() => setRow(Math.min(26, row + 2))}>
            +
          </button>
        </span>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the notes take keys (arrows, Delete) like any editor */}
      <div class="as-roll" ref={box} role="application" tabIndex={0} aria-label={`Notes of ${clip.name}: ${clip.notes.length}. ${chosen.size} chosen. Arrow keys move chosen notes.`} onKeyDown={keys}>
        <canvas ref={canvas} data-testid="as-roll" onPointerDown={down} onContextMenu={(e) => e.preventDefault()} />
      </div>
    </>
  );
}

function Steps({ desk, track, clip, bar: switches }: { desk: Desk; track: Track; clip: NoteClip; bar: ComponentChildren }) {
  const pads = padsOf(track.instrument?.values ?? {});
  const [by, setBy] = useState('0.25');
  const [swing, setSwing] = useState(0);
  const step = Number(by);
  const long = clip.loop || clip.length;
  const count = Math.max(1, Math.round(long / step));
  const notes = clip.loop ? clip.notes : unrolled(clip);
  const at = (pitch: number, k: number) => notes.find((n) => n.pitch === pitch && Math.round(n.at / step - (k % 2 ? swing / 200 : 0)) === k);
  const [now, setNow] = useState(-1);
  useEffect(() => {
    if (!desk.player.playing) {
      setNow(-1);
      return;
    }
    const timer = setInterval(() => {
      const b = ((desk.at / 44100) * desk.project.tempo) / 60 - clip.at;
      setNow(b >= 0 && b < clip.length ? Math.floor((b % long) / step) : -1);
    }, 40);
    return () => clearInterval(timer);
  }, [desk.player.playing, clip, step]);
  const put = (list: Note[]) => desk.setClip(clip.id, 'Steps', { notes: list });
  const bar = desk.project.beats * (4 / desk.project.unit);
  const PATTERNS: readonly (readonly [string, Record<number, string>])[] =
    track.instrument?.values.kit === 'tabla'
      ? [
          ['Teentaal', { 66: 'x..x..x..x..x..x', 67: '.xx..xx.........', 60: '........x..xx..x', 61: '.........xx..xx.' }],
          ['Keherwa', { 66: 'x.......', 64: '.x......', 60: '..x..x..', 61: '...x....', 65: '....x...', 67: '......x.' }],
          ['Dadra', { 66: 'x.....', 67: '.x....', 60: '..x...', 61: '....x.', 63: '...x.x' }],
        ]
      : [
          ['Rock', { 36: 'x.....x.x.......', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.x.' }],
          ['Dance', { 36: 'x...x...x...x...', 39: '....x.......x...', 46: '..x...x...x...x.' }],
          ['Hip-hop', { 36: 'x..x......x.....', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.xx' }],
          ['Bossa nova', { 36: 'x..xx..xx..xx..x', 37: 'x..x..x...x..x..', 42: 'x.x.x.x.x.x.x.x.' }],
        ];
  return (
    <>
      <div class="is-row">
        {switches}
        <Pick label="A step is" value={by} options={STEPS.slice(0, 6)} onChange={setBy} />
        <Num label="Length" value={long} min={1} max={64} step={1} unit="beats" onChange={(v) => desk.setClip(clip.id, 'Length', clip.loop ? { loop: v } : { length: v })} width={40} />
        <Num
          label="Swing"
          value={swing}
          min={0}
          max={75}
          unit="%"
          onChange={(v) => {
            put(
              notes.map((n) => {
                const k = Math.round(n.at / step - (Math.round(n.at / step) % 2 ? swing / 200 : 0));
                return { ...n, at: k * step + (k % 2 ? (step * v) / 200 : 0) };
              }),
            );
            setSwing(v);
          }}
          width={40}
        />
        <Pick
          label="Pattern"
          hideLabel
          value=""
          options={[['', 'A pattern…'], ...PATTERNS.map(([n]) => [n, n] as const)]}
          onChange={(name) => {
            const p = PATTERNS.find(([n]) => n === name)?.[1];
            if (!p) return;
            const list: Note[] = [];
            const size = Object.values(p)[0].length;
            for (const [pitch, row] of Object.entries(p))
              for (let k = 0; k < Math.max(size, count); k++)
                if (row[k % size] === 'x' && k * step < long) list.push({ at: k * step + (k % 2 ? (step * swing) / 200 : 0), length: step, pitch: Number(pitch), force: k % 4 === 0 ? 0.95 : 0.75 });
            put(list);
          }}
        />
        <button type="button" class="button button-small button-quiet" disabled={!notes.length} onClick={() => put([])}>
          Clear
        </button>
        {!clip.loop && (
          <button type="button" class="button button-small" title="Goes on to the end of the song" onClick={() => desk.setClip(clip.id, 'Repeat', { loop: long, length: long * 8 })}>
            Repeat 8 times
          </button>
        )}
      </div>
      <div class="as-steps">
        {pads.map((pad) => (
          <fieldset key={pad.pitch} class="as-step-row" aria-label={pad.name}>
            <span class="as-pad-name">
              <button type="button" onPointerDown={() => void desk.player.key(track.id, pad.pitch, 0.9)} onClick={(e) => e.detail === 0 && void desk.player.key(track.id, pad.pitch, 0.9)}>
                {pad.name}
              </button>
            </span>
            {Array.from({ length: count }, (_, k) => {
              const n = at(pad.pitch, k);
              const beat = Math.abs(((k * step) / 1) % 1) < 1e-6;
              return (
                <span key={k} class={`as-step-cell${beat ? ' is-beat' : ''}${Math.abs((k * step) % bar) < 1e-6 && k ? ' is-bar' : ''}`}>
                  <button
                    type="button"
                    class={`as-step${n ? ' is-on' : ''}${now === k ? ' is-now' : ''}`}
                    style={n ? { '--force': n.force, '--track': track.colour } : undefined}
                    aria-pressed={!!n}
                    aria-label={`${pad.name}, step ${k + 1}`}
                    onClick={(e) => {
                      if (n && e.shiftKey) put(notes.map((x) => (x === n ? { ...x, force: x.force > 0.85 ? 0.5 : 1 } : x)));
                      else if (n) put(notes.filter((x) => x !== n));
                      else {
                        put([...notes, { at: k * step + (k % 2 ? (step * swing) / 200 : 0), length: step, pitch: pad.pitch, force: 0.8 }]);
                        void desk.player.key(track.id, pad.pitch, 0.8);
                      }
                    }}
                  />
                </span>
              );
            })}
          </fieldset>
        ))}
      </div>
    </>
  );
}

export { newId };
