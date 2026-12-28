/** Small editors of the Image Studio: colours, curves, levels, gradients, and the numbers of an effect. */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  type Curves,
  curveTable,
  FLAT,
  type GradientStop,
  gradientTable,
  hex,
  type LevelSet,
  type Levels,
  type Lut,
  opacityIn,
  type Param,
  type Point,
  readCube,
  rgb,
  type Values,
} from '../../lib/image-studio/params';
import { pickFile, readTextFile } from '../../platform';
import { attempt } from '../../ui/toast';
import { clamp } from './_shared';
import { Check, Num, Pick, Slide, Tabs } from './_studio';

/* ---------------------------------------------------------------------- colours -- */

export function toHsv(colour: string): [number, number, number] {
  const [r, g, b] = rgb(colour);
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const d = most - least;
  const h = d === 0 ? 0 : most === r ? ((g - b) / d + 6) % 6 : most === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, most ? d / most : 0, most];
}
export function fromHsv(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return hex(f(5), f(3), f(1));
}

export function ColourField({ label, value, onChange, hideLabel }: { label: string; value: string; onChange: (v: string, done: boolean) => void; hideLabel?: boolean }) {
  return (
    <label class="is-colour">
      <span class={hideLabel ? 'visually-hidden' : ''}>{label}</span>
      <input type="color" value={value} onInput={(e) => onChange(e.currentTarget.value, false)} onChange={(e) => onChange(e.currentTarget.value, true)} />
    </label>
  );
}

/** Strength and brightness in a square, the hue in a bar below it. */
export function ColourPanel({
  open,
  onOpen,
  fore,
  back,
  swatches,
  onFore,
  onSwap,
  onSwatches,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  fore: string;
  back: string;
  swatches: readonly string[];
  onFore: (c: string) => void;
  onSwap: () => void;
  onSwatches: (list: string[]) => void;
}) {
  const [own, setOwn] = useState<{ of: string; h: number; s: number; v: number } | null>(null);
  const [h0, s0, v0] = toHsv(fore);
  // The hue of a grey is not lost while it is dragged through.
  const { h, s, v } = own?.of === fore ? own : { h: own && s0 === 0 ? own.h : h0, s: s0, v: v0 };
  const put = (nh: number, ns: number, nv: number) => {
    const of = fromHsv(nh, ns, nv);
    setOwn({ of, h: nh, s: ns, v: nv });
    onFore(of);
  };
  const [typed, setTyped] = useState<string | null>(null);
  const drag = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const to = (m: PointerEvent) => {
      const r = el.getBoundingClientRect();
      put(h, clamp((m.clientX - r.left) / r.width, 0, 1), 1 - clamp((m.clientY - r.top) / r.height, 0, 1));
    };
    el.setPointerCapture(e.pointerId);
    to(e);
    const up = () => {
      el.removeEventListener('pointermove', to);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', to);
    el.addEventListener('pointerup', up);
  };
  const [r, g, b] = rgb(fore).map((x) => Math.round(x * 255));
  return (
    <div class="is-colours">
      {open && (
        <div class="is-square" style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h}deg 100% 50%))` }} onPointerDown={drag}>
          <span class="is-square-dot" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: fore }} />
        </div>
      )}
      {open && <input class="is-hue" type="range" aria-label="Hue" min={0} max={360} step={1} value={h} onInput={(e) => put(Number(e.currentTarget.value), s || 0.0001, v)} />}
      <div class="is-colour-pair">
        <button type="button" class="is-fold" aria-expanded={open} aria-label="Colours" title={open ? 'Fold the colours away' : 'Show the colours'} onClick={() => onOpen(!open)}>
          {open ? '▾' : '▸'}
        </button>
        <span class="is-chips">
          <span class="is-chip is-back" style={{ background: back }} />
          <span class="is-chip is-fore" style={{ background: fore }} data-testid="is-fore" title={`First colour ${fore}`} />
        </span>
        <button type="button" class="button button-small button-quiet" title="Swap the two colours (X)" onClick={onSwap}>
          Swap
        </button>
        <label class="is-hex">
          <span class="visually-hidden">Colour code</span>
          <input
            class="input input-mono"
            value={typed ?? fore}
            onInput={(e) => {
              setTyped(e.currentTarget.value);
              const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(e.currentTarget.value.trim());
              if (m) onFore(`#${m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]}`.toLowerCase());
            }}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </label>
      </div>
      {open && (
        <div class="is-numbers">
          <Num label="R" value={r} min={0} max={255} onChange={(x) => onFore(hex(x, g, b))} width={44} />
          <Num label="G" value={g} min={0} max={255} onChange={(x) => onFore(hex(r, x, b))} width={44} />
          <Num label="B" value={b} min={0} max={255} onChange={(x) => onFore(hex(r, g, x))} width={44} />
        </div>
      )}
      {open && (
        <fieldset class="is-swatches">
          <legend class="visually-hidden">Kept colours</legend>
          {swatches.map((c, i) => (
            <button
              key={`${c}-${i}`}
              type="button"
              class="is-swatch"
              style={{ background: c }}
              aria-label={`Use ${c}`}
              title={`${c}; right click removes it`}
              onClick={() => onFore(c)}
              onContextMenu={(e) => {
                e.preventDefault();
                onSwatches(swatches.filter((_, j) => j !== i));
              }}
            />
          ))}
          <button
            type="button"
            class="is-swatch is-add"
            aria-label="Keep this colour"
            title="Keep this colour"
            disabled={swatches.includes(fore)}
            onClick={() => onSwatches([...swatches, fore].slice(-40))}
          >
            +
          </button>
        </fieldset>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------ curves -- */

export interface Counts {
  all: Uint32Array;
  red: Uint32Array;
  green: Uint32Array;
  blue: Uint32Array;
}
type Channel = 'all' | 'red' | 'green' | 'blue';
const CHANNELS = [
  ['all', 'All'],
  ['red', 'Red'],
  ['green', 'Green'],
  ['blue', 'Blue'],
] as const;
const INK: Record<Channel, string> = { all: 'var(--muted)', red: '#e5534b', green: '#46a758', blue: '#4c8df6' };

function bars(counts: Uint32Array, w: number, h: number): string {
  // A few very common values would flatten the rest.
  const sorted = [...counts].sort((a, b) => b - a);
  const top = Math.max(1, sorted[4] || sorted[0]);
  return `M0 ${h}${[...counts].map((n, i) => `L${((i + 0.5) / 256) * w} ${(h - Math.min(1, Math.sqrt(n / top)) * h).toFixed(1)}`).join('')}L${w} ${h}Z`;
}
export function Histogram({ counts, channel = 'all', height = 64 }: { counts: Counts | null; channel?: Channel | 'colours'; height?: number }) {
  const all: Channel[] = channel === 'colours' ? ['red', 'green', 'blue'] : [channel];
  return (
    <svg class="is-histogram" viewBox={`0 0 256 ${height}`} preserveAspectRatio="none" role="img" aria-label="Histogram: how many pixels there are of each brightness">
      {counts && all.map((c) => <path key={c} d={bars(counts[c], 256, height)} fill={INK[c]} opacity={all.length > 1 ? 0.55 : 0.6} />)}
    </svg>
  );
}

export function CurveEditor({ value, counts, onChange }: { value: Curves; counts: Counts | null; onChange: (v: Curves, done: boolean) => void }) {
  const [channel, setChannel] = useState<Channel>('all');
  const [chosen, setChosen] = useState(-1);
  const svg = useRef<SVGSVGElement>(null);
  const points = value[channel];
  const put = (list: Point[], done: boolean) => onChange({ ...value, [channel]: list }, done);
  const place = (e: PointerEvent): Point => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: clamp(Math.round(((e.clientX - r.left) / r.width) * 255), 0, 255), y: clamp(Math.round(255 - ((e.clientY - r.top) / r.height) * 255), 0, 255) };
  };
  const drag = (e: PointerEvent, from: Point[], at: number) => {
    const el = svg.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    let list = from;
    const move = (m: PointerEvent) => {
      const p = place(m);
      const r = el.getBoundingClientRect();
      const out = m.clientY < r.top - 30 || m.clientY > r.bottom + 30;
      // Pulled far out, a point goes away.
      if (out && from.length > 2 && at > 0 && at < from.length - 1) list = from.filter((_, i) => i !== at);
      else list = from.map((q, i) => (i === at ? { x: clamp(p.x, i ? from[i - 1].x + 1 : 0, i < from.length - 1 ? from[i + 1].x - 1 : 255), y: p.y } : q));
      put(list, false);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      put(list, true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const table = curveTable(points);
  const c = points[chosen];
  return (
    <div class="is-curves">
      <Tabs
        label="Channel"
        value={channel}
        items={CHANNELS}
        onChange={(v) => {
          setChannel(v);
          setChosen(-1);
        }}
      />
      <svg
        ref={svg}
        viewBox="0 0 255 255"
        class="is-curve"
        role="application"
        aria-label={`Curve of ${channel === 'all' ? 'all channels' : channel}. Tab goes to a point, the arrow keys move it, Delete removes it.`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const p = place(e);
          const near = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 14);
          if (near >= 0) {
            setChosen(near);
            drag(e, points, near);
            return;
          }
          const at = points.findIndex((q) => q.x > p.x);
          if (at < 0) return;
          const list = [...points.slice(0, at), p, ...points.slice(at)];
          setChosen(at);
          put(list, false);
          drag(e, list, at);
        }}
      >
        <path d="M0 63.75H255M0 127.5H255M0 191.25H255M63.75 0V255M127.5 0V255M191.25 0V255" class="is-curve-grid" />
        {counts && <path d={bars(counts[channel], 255, 255)} fill={INK[channel]} opacity="0.25" />}
        <path d="M0 255L255 0" class="is-curve-grid" />
        <path
          d={`M${Array.from(table, (v, i) => `${(i / (table.length - 1)) * 255} ${(255 - v * 255).toFixed(1)}`).join('L')}`}
          fill="none"
          stroke={channel === 'all' ? 'var(--text)' : INK[channel]}
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={255 - p.y}
            r={chosen === i ? 6 : 4.5}
            class={`is-curve-point${chosen === i ? ' is-on' : ''}`}
            tabIndex={0}
            role="button"
            aria-label={`Point: ${p.x} becomes ${p.y}`}
            onFocus={() => setChosen(i)}
            onKeyDown={(e) => {
              const by = e.shiftKey ? 10 : 1;
              const d: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, by], ArrowDown: [0, -by] };
              if ((e.key === 'Delete' || e.key === 'Backspace') && i > 0 && i < points.length - 1) {
                e.preventDefault();
                e.stopPropagation();
                put(
                  points.filter((_, j) => j !== i),
                  true,
                );
              } else if (d[e.key]) {
                e.preventDefault();
                e.stopPropagation();
                put(
                  points.map((q, j) =>
                    j === i ? { x: clamp(q.x + d[e.key][0], i ? points[i - 1].x + 1 : 0, i < points.length - 1 ? points[i + 1].x - 1 : 255), y: clamp(q.y + d[e.key][1], 0, 255) } : q,
                  ),
                  true,
                );
              }
            }}
          />
        ))}
      </svg>
      <div class="is-row">
        {c ? (
          <>
            <Num
              label="In"
              value={c.x}
              min={0}
              max={255}
              onChange={(x, done) =>
                put(
                  points.map((q, i) => (i === chosen ? { ...q, x: clamp(x, chosen ? points[chosen - 1].x + 1 : 0, chosen < points.length - 1 ? points[chosen + 1].x - 1 : 255) } : q)),
                  done,
                )
              }
              width={48}
            />
            <Num
              label="Out"
              value={c.y}
              min={0}
              max={255}
              onChange={(y, done) =>
                put(
                  points.map((q, i) => (i === chosen ? { ...q, y } : q)),
                  done,
                )
              }
              width={48}
            />
          </>
        ) : (
          <span class="tone-muted">Click on the line to add a point.</span>
        )}
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() => {
            setChosen(-1);
            put(
              [
                { x: 0, y: 0 },
                { x: 255, y: 255 },
              ],
              true,
            );
          }}
        >
          Straight
        </button>
      </div>
    </div>
  );
}

export function LevelsEditor({ value, counts, onChange }: { value: Levels; counts: Counts | null; onChange: (v: Levels, done: boolean) => void }) {
  const [channel, setChannel] = useState<Channel>('all');
  const l = value[channel];
  const put = (change: Partial<LevelSet>, done: boolean) => onChange({ ...value, [channel]: { ...l, ...change } }, done);
  const auto = (each: boolean) => {
    if (!counts) return;
    const ends = (n: Uint32Array): LevelSet => {
      const all = n.reduce((a, b) => a + b, 0);
      const cut = all * 0.001;
      let [black, white] = [0, 255];
      for (let sum = n[0]; black < 254 && sum <= cut; sum += n[black]) black++;
      for (let sum = n[255]; white > black + 1 && sum <= cut; sum += n[white]) white--;
      return { ...FLAT, black, white };
    };
    onChange(each ? { all: FLAT, red: ends(counts.red), green: ends(counts.green), blue: ends(counts.blue) } : { ...value, all: ends(counts.all) }, true);
  };
  // The middle handle sits where grey comes out.
  const middle = l.black + (l.white - l.black) * 0.5 ** l.gamma;
  return (
    <div class="is-levels">
      <Tabs label="Channel" value={channel} items={CHANNELS} onChange={setChannel} />
      <div class="is-levels-in">
        <Histogram counts={counts} channel={channel} height={80} />
        <Handles
          label="Input"
          values={[l.black, middle, l.white]}
          names={['Black point', 'Grey point', 'White point']}
          onChange={(i, v, done) => {
            if (i === 0) put({ black: Math.min(v, l.white - 2) }, done);
            else if (i === 2) put({ white: Math.max(v, l.black + 2) }, done);
            else put({ gamma: Number(clamp(Math.log(clamp((v - l.black) / (l.white - l.black), 0.001, 0.999)) / Math.log(0.5), 0.1, 9.99).toFixed(2)) }, done);
          }}
        />
      </div>
      <div class="is-row">
        <Num label="Black" value={l.black} min={0} max={253} onChange={(v, d) => put({ black: Math.min(v, l.white - 2) }, d)} width={44} />
        <Num label="Middle" value={l.gamma} min={0.1} max={9.99} step={0.01} onChange={(v, d) => put({ gamma: v }, d)} width={48} />
        <Num label="White" value={l.white} min={2} max={255} onChange={(v, d) => put({ white: Math.max(v, l.black + 2) }, d)} width={44} />
      </div>
      <div class="is-row">
        <Num label="Out from" value={l.outBlack} min={0} max={255} onChange={(v, d) => put({ outBlack: v }, d)} width={44} />
        <Num label="to" value={l.outWhite} min={0} max={255} onChange={(v, d) => put({ outWhite: v }, d)} width={44} />
      </div>
      <div class="is-row">
        <button type="button" class="button button-small" disabled={!counts} onClick={() => auto(false)}>
          Auto contrast
        </button>
        <button type="button" class="button button-small" disabled={!counts} onClick={() => auto(true)}>
          Auto colour
        </button>
      </div>
    </div>
  );
}
function Handles({ values, names, onChange }: { label: string; values: readonly number[]; names: readonly string[]; onChange: (i: number, v: number, done: boolean) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  return (
    <div class="is-handles" ref={bar}>
      {values.map((v, i) => (
        <span
          key={names[i]}
          class={`is-handle is-handle-${i}`}
          role="slider"
          tabIndex={0}
          aria-label={names[i]}
          aria-valuenow={Math.round(v)}
          aria-valuemin={0}
          aria-valuemax={255}
          style={{ left: `${(v / 255) * 100}%` }}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            e.stopPropagation();
            onChange(i, clamp(Math.round(v) + by * (e.shiftKey ? 10 : 1), 0, 255), true);
          }}
          onPointerDown={(e) => {
            const r = bar.current?.getBoundingClientRect();
            const el = e.currentTarget;
            if (!r || e.button !== 0) return;
            e.preventDefault();
            el.setPointerCapture(e.pointerId);
            let last = v;
            const move = (m: PointerEvent) => {
              last = clamp(Math.round(((m.clientX - r.left) / r.width) * 255), 0, 255);
              onChange(i, last, false);
            };
            const up = () => {
              el.removeEventListener('pointermove', move);
              el.removeEventListener('pointerup', up);
              onChange(i, last, true);
            };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
          }}
        />
      ))}
    </div>
  );
}

/* --------------------------------------------------------------------- gradients -- */

const withOpacity = (colour: string, part: number): string =>
  colour.slice(0, 7) +
  (part >= 1
    ? ''
    : Math.round(part * 255)
        .toString(16)
        .padStart(2, '0'));

export const GRADIENTS: readonly (readonly [string, readonly string[]])[] = [
  ['Black to white', ['#000000', '#ffffff']],
  ['Sunrise', ['#2b1055', '#d76d77', '#ffaf7b']],
  ['Dusk', ['#0f2027', '#2c5364', '#f6d365']],
  ['Sea', ['#012a4a', '#2a6f97', '#a9d6e5']],
  ['Forest', ['#081c15', '#2d6a4f', '#b7e4c7']],
  ['Fire', ['#1a0000', '#c1121f', '#ffba08', '#fff3b0']],
  ['Violet and gold', ['#3a0ca3', '#b5179e', '#ffb703']],
  ['Steel', ['#232526', '#7f8c8d', '#eef2f3', '#6c7a89']],
  ['Rainbow', ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff']],
];
export const cssGradient = (stops: readonly GradientStop[], angle = 90): string => {
  const t = gradientTable(stops);
  return `linear-gradient(${angle}deg, ${Array.from({ length: 17 }, (_, i) => {
    const k = Math.min(255, i * 16) * 4;
    return `rgba(${Math.round(t[k] * 255)}, ${Math.round(t[k + 1] * 255)}, ${Math.round(t[k + 2] * 255)}, ${t[k + 3].toFixed(3)}) ${((i / 16) * 100).toFixed(1)}%`;
  }).join(', ')})`;
};
export function GradientEditor({ value, onChange }: { value: readonly GradientStop[]; onChange: (v: GradientStop[], done: boolean) => void }) {
  const [at, setAt] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const stops = value.length ? value : [{ at: 0, colour: '#000000' }];
  const chosen = stops[Math.min(at, stops.length - 1)];
  const put = (list: GradientStop[], done: boolean) => onChange(list, done);
  const where = (e: { clientX: number }) => {
    const r = bar.current?.getBoundingClientRect();
    return r ? clamp((e.clientX - r.left) / r.width, 0, 1) : 0;
  };
  return (
    <div class="is-gradient">
      <div
        class="is-gradient-bar"
        ref={bar}
        style={{ backgroundImage: `${cssGradient(stops)}, conic-gradient(#999 25%, #ccc 0 50%, #999 0 75%, #ccc 0)`, backgroundSize: '100% 100%, 10px 10px' }}
        onDblClick={(e) => {
          const p = Number(where(e).toFixed(3));
          const t = gradientTable(stops);
          const k = Math.round(p * 255) * 4;
          const list = [...stops, { at: p, colour: hex(t[k] * 255, t[k + 1] * 255, t[k + 2] * 255) }].sort((a, b) => a.at - b.at);
          setAt(list.findIndex((s) => s.at === p));
          put(list, true);
        }}
      >
        {stops.map((s, i) => (
          <span
            key={i}
            class={`is-stop${i === at ? ' is-on' : ''}`}
            role="slider"
            tabIndex={0}
            aria-label={`Colour ${i + 1}, ${s.colour}`}
            aria-valuenow={Math.round(s.at * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{ left: `${s.at * 100}%`, background: s.colour }}
            onFocus={() => setAt(i)}
            onKeyDown={(e) => {
              const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (by)
                put(
                  stops.map((q, j) => (j === i ? { ...q, at: Number(clamp(q.at + by * 0.01, 0, 1).toFixed(3)) } : q)),
                  true,
                );
              else if ((e.key === 'Delete' || e.key === 'Backspace') && stops.length > 2) {
                put(
                  stops.filter((_, j) => j !== i),
                  true,
                );
                setAt(0);
              } else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              const el = e.currentTarget;
              setAt(i);
              el.focus();
              el.setPointerCapture(e.pointerId);
              let list = [...stops];
              const move = (m: PointerEvent) => {
                list = stops.map((q, j) => (j === i ? { ...q, at: Number(clamp(where(m), i ? stops[i - 1].at : 0, i < stops.length - 1 ? stops[i + 1].at : 1).toFixed(3)) } : q));
                put(list, false);
              };
              const up = () => {
                el.removeEventListener('pointermove', move);
                el.removeEventListener('pointerup', up);
                put(list, true);
              };
              el.addEventListener('pointermove', move);
              el.addEventListener('pointerup', up);
            }}
          />
        ))}
      </div>
      <div class="is-row">
        <ColourField
          label="Colour"
          value={chosen.colour.slice(0, 7)}
          onChange={(c, done) =>
            put(
              stops.map((q, j) => (j === at ? { ...q, colour: c + q.colour.slice(7) } : q)),
              done,
            )
          }
        />
        <Num
          label="Opaque"
          value={Math.round(opacityIn(chosen.colour) * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(v, done) =>
            put(
              stops.map((q, j) => (j === at ? { ...q, colour: withOpacity(q.colour, v / 100) } : q)),
              done,
            )
          }
          width={44}
        />
        <Num
          label="At"
          value={Math.round(chosen.at * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(v, done) =>
            put(
              stops.map((q, j) => (j === at ? { ...q, at: v / 100 } : q)).sort((a, b) => a.at - b.at),
              done,
            )
          }
          width={44}
        />
        <button
          type="button"
          class="button button-small button-quiet"
          disabled={stops.length < 3}
          onClick={() => {
            put(
              stops.filter((_, j) => j !== at),
              true,
            );
            setAt(0);
          }}
        >
          Remove
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => put(stops.map((s) => ({ ...s, at: 1 - s.at })).reverse(), true)}>
          Turn round
        </button>
      </div>
      <fieldset class="is-presets">
        <legend class="visually-hidden">Ready-made gradients</legend>
        {GRADIENTS.map(([name, list]) => (
          <button
            key={name}
            type="button"
            class="is-preset"
            aria-label={name}
            title={name}
            style={{ background: `linear-gradient(90deg, ${list.join(', ')})` }}
            onClick={() => {
              setAt(0);
              put(
                list.map((colour, i) => ({ at: i / (list.length - 1), colour })),
                true,
              );
            }}
          />
        ))}
      </fieldset>
    </div>
  );
}

/* -------------------------------------------------------------- numbers of an effect -- */

function Angle({ label, value, onChange }: { label: string; value: number; onChange: (v: number, done: boolean) => void }) {
  const dial = useRef<HTMLSpanElement>(null);
  return (
    <div class="is-angle">
      <span
        ref={dial}
        class="is-dial"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={-360}
        aria-valuemax={360}
        style={{ '--angle': `${-value}deg` }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          onChange(value + by * (e.shiftKey ? 15 : 1), true);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          let last = value;
          const move = (m: PointerEvent) => {
            const r = el.getBoundingClientRect();
            last = Math.round((Math.atan2(r.top + r.height / 2 - m.clientY, m.clientX - r.left - r.width / 2) * 180) / Math.PI);
            if (m.shiftKey) last = Math.round(last / 15) * 15;
            onChange(last, false);
          };
          const up = () => {
            el.removeEventListener('pointermove', move);
            el.removeEventListener('pointerup', up);
            onChange(last, true);
          };
          move(e);
          el.addEventListener('pointermove', move);
          el.addEventListener('pointerup', up);
        }}
      />
      <Num label={label} value={value} unit="°" onChange={onChange} width={52} />
    </div>
  );
}

function LutField({ value, onChange }: { value: Lut | null; onChange: (v: Lut | null) => void }) {
  return (
    <div class="is-row">
      <span class={value ? '' : 'tone-muted'}>{value ? `${value.name} (${value.size}³)` : 'No colour table yet'}</span>
      <button
        type="button"
        class="button button-small"
        onClick={() =>
          attempt(async () => {
            const f = await pickFile('.cube');
            if (f) onChange(readCube(f.name, await readTextFile(f)));
          })
        }
      >
        Open a .cube file
      </button>
      {value && (
        <button type="button" class="button button-small button-quiet" onClick={() => onChange(null)}>
          Remove
        </button>
      )}
    </div>
  );
}

export function ParamFields({ params, values, counts, onChange }: { params: readonly Param[]; values: Values; counts: Counts | null; onChange: (v: Values, done: boolean) => void }) {
  const put = (id: string, v: Values[string], done: boolean) => onChange({ ...values, [id]: v }, done);
  if (!params.length) return <p class="tone-muted">Nothing to set here.</p>;
  return (
    <div class="is-params">
      {params.map((p) => {
        const v = values[p.id] ?? p.value;
        switch (p.kind) {
          case 'range':
            return <Slide key={p.id} label={p.label} value={Number(v)} min={p.min} max={p.max} step={p.step} unit={p.unit} curve={p.curve} onChange={(n, d) => put(p.id, n, d)} />;
          case 'angle':
            return <Angle key={p.id} label={p.label} value={Number(v)} onChange={(n, d) => put(p.id, n, d)} />;
          case 'select':
            return <Pick key={p.id} label={p.label} value={String(v)} options={p.options} onChange={(s) => put(p.id, s, true)} />;
          case 'check':
            return <Check key={p.id} label={p.label} on={!!v} onChange={(b) => put(p.id, b, true)} />;
          case 'colour':
            return <ColourField key={p.id} label={p.label} value={String(v)} onChange={(c, d) => put(p.id, c, d)} />;
          case 'point': {
            const at = v as Point;
            return (
              <div key={p.id} class="is-row">
                <span class="st-slide-label">{p.label}</span>
                <Num label="across" value={Math.round(at.x * 1000) / 10} min={-50} max={150} step={0.1} unit="%" onChange={(n, d) => put(p.id, { ...at, x: n / 100 }, d)} width={52} />
                <Num label="down" value={Math.round(at.y * 1000) / 10} min={-50} max={150} step={0.1} unit="%" onChange={(n, d) => put(p.id, { ...at, y: n / 100 }, d)} width={52} />
              </div>
            );
          }
          case 'curves':
            return <CurveEditor key={p.id} value={v as Curves} counts={counts} onChange={(c, d) => put(p.id, c, d)} />;
          case 'levels':
            return <LevelsEditor key={p.id} value={v as Levels} counts={counts} onChange={(c, d) => put(p.id, c, d)} />;
          case 'gradient':
            return <GradientEditor key={p.id} value={v as GradientStop[]} onChange={(c, d) => put(p.id, c, d)} />;
          case 'lut':
            return <LutField key={p.id} value={v as Lut | null} onChange={(c) => put(p.id, c, true)} />;
          case 'matrix': {
            const m = v as number[];
            const side = Math.round(Math.sqrt(m.length));
            return (
              <fieldset key={p.id} class="is-matrix" style={{ gridTemplateColumns: `repeat(${side}, 1fr)` }}>
                <legend>{p.label}</legend>
                {m.map((n, i) => (
                  <Num
                    key={i}
                    label={`Row ${Math.floor(i / side) + 1}, column ${(i % side) + 1}`}
                    hideLabel
                    value={n}
                    step={0.1}
                    onChange={(x, d) =>
                      put(
                        p.id,
                        m.map((q, j) => (j === i ? x : q)),
                        d,
                      )
                    }
                    width={44}
                  />
                ))}
              </fieldset>
            );
          }
          default:
            return null;
        }
      })}
    </div>
  );
}

/** A picture's pixels on a small canvas. */
export function Thumb({ width, height, draw, of, label }: { width: number; height: number; draw: (ctx: CanvasRenderingContext2D) => void; of: unknown; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    draw(ctx);
  }, [of, width, height]);
  return <canvas ref={canvas} width={width} height={height} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} />;
}
