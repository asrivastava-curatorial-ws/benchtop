/** Breadboard wiring designer: place parts and jumpers on a full-size breadboard, see the nets it makes, and catch shorts, shorted parts and LEDs without a resistor. */
import { useMemo, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';

const COLS = 63;
const P = 14;
/** Board rows top to bottom: two rails, a–e, the channel, f–j, two rails. */
const ROWS = ['T+', 'T-', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'B-', 'B+'] as const;
type Row = (typeof ROWS)[number];
const rowY = (r: Row): number => {
  const i = ROWS.indexOf(r);
  return 24 + i * P + (i >= 2 ? 10 : 0) + (i >= 7 ? 14 : 0) + (i >= 12 ? 10 : 0);
};
const colX = (c: number): number => 30 + c * P;

export interface Hole {
  r: Row;
  c: number;
}
export interface Part {
  id: string;
  kind: string;
  at: Hole;
  vertical: boolean;
  label: string;
}
export interface Wire {
  id: string;
  a: Hole;
  b: Hole;
  colour: string;
}
export interface Board {
  parts: Part[];
  wires: Wire[];
  splitRails: boolean;
}

interface KindSpec {
  title: string;
  /** Pin offsets along the part (columns, or rows when vertical), the side for chips (1 = row f), and names. */
  pins: readonly [number, number, string][];
  value: string;
  /** A DIP chip across the centre channel. */
  dip?: boolean;
}

/** DIP pin 1 is bottom left with the notch facing left: 1…n/2 run along row f, the rest come back along row e. */
const dip = (n: number, names: string[]): KindSpec => ({
  title: '',
  value: '',
  dip: true,
  pins: names.map((name, i) => (i < n / 2 ? ([i, 1, name] as [number, number, string]) : ([n - 1 - i, 0, name] as [number, number, string]))),
});

export const KINDS: Record<string, KindSpec> = {
  resistor: {
    title: 'Resistor',
    value: '330 Ω',
    pins: [
      [0, 0, '1'],
      [4, 0, '2'],
    ],
  },
  led: {
    title: 'LED',
    value: 'red',
    pins: [
      [0, 0, 'A'],
      [1, 0, 'K'],
    ],
  },
  capacitor: {
    title: 'Capacitor',
    value: '100 nF',
    pins: [
      [0, 0, '1'],
      [2, 0, '2'],
    ],
  },
  electrolytic: {
    title: 'Electrolytic capacitor',
    value: '10 µF',
    pins: [
      [0, 0, '+'],
      [2, 0, '-'],
    ],
  },
  diode: {
    title: 'Diode',
    value: '1N4148',
    pins: [
      [0, 0, 'A'],
      [4, 0, 'K'],
    ],
  },
  button: {
    title: 'Push button',
    value: '',
    pins: [
      [0, 0, '1'],
      [2, 0, '2'],
    ],
  },
  pot: {
    title: 'Potentiometer',
    value: '10 kΩ',
    pins: [
      [0, 0, '1'],
      [1, 0, 'W'],
      [2, 0, '3'],
    ],
  },
  transistor: {
    title: 'NPN transistor (E B C)',
    value: 'BC547',
    pins: [
      [0, 0, 'E'],
      [1, 0, 'B'],
      [2, 0, 'C'],
    ],
  },
  ne555: { ...dip(8, ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC']), title: '555 timer (DIP-8)', value: 'NE555' },
  lm741: { ...dip(8, ['NC', 'IN-', 'IN+', 'V-', 'NC', 'OUT', 'V+', 'NC']), title: 'Op-amp (DIP-8)', value: 'LM741' },
  attiny85: { ...dip(8, ['PB5', 'PB3', 'PB4', 'GND', 'PB0', 'PB1', 'PB2', 'VCC']), title: 'ATtiny85 (DIP-8)', value: 'ATtiny85' },
  hc00: { ...dip(14, ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC']), title: '74HC00 (DIP-14)', value: '74HC00' },
};

const holeKey = (h: Hole): string => `${h.r}:${h.c}`;

export function pinHoles(p: Part): { hole: Hole; name: string }[] {
  const spec = KINDS[p.kind];
  if (!spec) return [];
  const isDip = spec.dip;
  return spec.pins.map(([along, side, name]) => {
    if (isDip) return { hole: { r: side === 1 ? 'f' : 'e', c: p.at.c + along }, name };
    if (p.vertical) {
      const i = ROWS.indexOf(p.at.r) + along;
      return { hole: { r: ROWS[Math.min(ROWS.length - 1, i)] as Row, c: p.at.c }, name };
    }
    return { hole: { r: p.at.r, c: p.at.c + along }, name };
  });
}

/** The strip a hole belongs to (holes in one strip are joined by the board itself). */
export function strip(h: Hole, splitRails: boolean): string {
  if (h.r.length === 2) return `${h.r}${splitRails && h.c >= COLS / 2 ? 'R' : ''}`;
  return `${'abcde'.includes(h.r) ? 'top' : 'bottom'}${h.c}`;
}

export interface Analysis {
  nets: Map<string, string[]>;
  pinNet: Map<string, string>;
  problems: string[];
}

export function analyse(board: Board): Analysis {
  const parent = new Map<string, string>();
  const findRoot = (x: string): string => {
    let r = x;
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r) as string;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const w of board.wires) union(strip(w.a, board.splitRails), strip(w.b, board.splitRails));
  const problems: string[] = [];
  const used = new Map<string, string>();
  const pinNet = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const p of board.parts) {
    for (const { hole, name } of pinHoles(p)) {
      const k = holeKey(hole);
      if (hole.c < 0 || hole.c >= COLS) problems.push(`${p.label || KINDS[p.kind]?.title} has a pin off the board.`);
      const other = used.get(k);
      if (other) problems.push(`${p.label} pin ${name} and ${other} are in the same hole ${hole.r}${hole.c + 1}.`);
      used.set(k, `${p.label} pin ${name}`);
      const root = findRoot(strip(hole, board.splitRails));
      pinNet.set(`${p.id}.${name}`, root);
      groups.set(root, [...(groups.get(root) ?? []), `${p.label}.${name}`]);
    }
  }
  // Name the nets: rails first, then N1, N2…
  const names = new Map<string, string>();
  const railRoot = (r: string) => findRoot(r);
  for (const [rail, label] of [
    ['T+', 'VCC'],
    ['B+', 'VCC'],
    ['T-', 'GND'],
    ['B-', 'GND'],
  ] as const) {
    const root = railRoot(rail);
    if (!names.has(root)) names.set(root, label);
  }
  if (railRoot('T+') === railRoot('T-') || railRoot('B+') === railRoot('B-') || railRoot('T+') === railRoot('B-') || railRoot('B+') === railRoot('T-'))
    problems.push('Short circuit: a + rail is wired to a − rail.');
  let n = 1;
  const nets = new Map<string, string[]>();
  for (const [root, members] of groups) {
    if (!names.has(root)) names.set(root, `N${n++}`);
    nets.set(names.get(root) as string, members);
  }
  for (const [pin, root] of pinNet) pinNet.set(pin, names.get(root) ?? root);
  for (const p of board.parts) {
    const pins = pinHoles(p).map((x) => pinNet.get(`${p.id}.${x.name}`));
    const spec = KINDS[p.kind];
    if (!spec?.dip && pins.length > 1 && new Set(pins).size === 1) problems.push(`${p.label} is shorted: all its pins are in one strip (${pins[0]}). Turn it or move it across strips.`);
    if (spec?.dip && p.at.r !== 'e' && p.at.r !== 'f') problems.push(`${p.label} must straddle the centre channel.`);
    if (p.kind === 'led') {
      const a = pinNet.get(`${p.id}.A`);
      const k = pinNet.get(`${p.id}.K`);
      if (a === 'VCC' && k === 'GND') problems.push(`${p.label} goes straight from VCC to GND with no resistor — it will burn out.`);
      if (a === 'GND' && k === 'VCC') problems.push(`${p.label} is backwards (anode on GND, cathode on VCC).`);
    }
    if (p.kind === 'electrolytic' && pinNet.get(`${p.id}.+`) === 'GND' && pinNet.get(`${p.id}.-`) === 'VCC') problems.push(`${p.label} is connected with reverse polarity.`);
  }
  for (const [net, members] of nets) if (members.length === 1 && net.startsWith('N')) problems.push(`${members[0]} is not connected to anything.`);
  return { nets, pinNet, problems };
}

export function netlist(board: Board, a: Analysis): string {
  const lines = ['* Benchtop breadboard netlist'];
  for (const p of board.parts) {
    const spec = KINDS[p.kind];
    const pins = pinHoles(p).map((x) => `${x.name}=${a.pinNet.get(`${p.id}.${x.name}`) ?? '?'}`);
    lines.push(`${p.label} ${spec?.title ?? p.kind} ${p.vertical ? '' : ''}${pins.join(' ')}${spec?.value ? ` ; ${spec.value}` : ''}`.replace(/\s+/g, ' '));
  }
  lines.push('', '* Nets');
  for (const [net, members] of a.nets) lines.push(`${net}: ${members.join(', ')}`);
  return lines.join('\n');
}

const STARTER: Board = {
  splitRails: false,
  parts: [
    { id: 'p1', kind: 'resistor', at: { r: 'c', c: 10 }, vertical: false, label: 'R1' },
    { id: 'p2', kind: 'led', at: { r: 'c', c: 14 }, vertical: false, label: 'D1' },
  ],
  wires: [
    { id: 'w1', a: { r: 'T+', c: 8 }, b: { r: 'a', c: 10 }, colour: '#cf222e' },
    { id: 'w2', a: { r: 'a', c: 15 }, b: { r: 'T-', c: 17 }, colour: '#1f2328' },
  ],
};

const COLOURS = ['#cf222e', '#1f2328', '#0969da', '#1a7f37', '#bf8700', '#8250df'];

function Breadboard() {
  const [board, setBoard, ready] = useDocument<Board>(
    'breadboard',
    () => STARTER,
    (v) => (v && Array.isArray((v as Board).parts) ? (v as Board) : null),
  );
  const [tool, setTool] = useState('wire');
  const [vertical, setVertical] = useState(false);
  const [pending, setPending] = useState<Hole | null>(null);
  const [selected, setSelected] = useState('');
  const [colour, setColour] = useState(COLOURS[0] as string);
  const [hover, setHover] = useState('');
  const svg = useRef<SVGSVGElement>(null);
  const analysis = useMemo(() => analyse(board), [board]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const width = colX(COLS) + 20;
  const height = rowY('B+') + 30;
  const click = (h: Hole) => {
    if (tool === 'wire') {
      if (!pending) return setPending(h);
      if (holeKey(pending) !== holeKey(h)) setBoard({ ...board, wires: [...board.wires, { id: `w${Date.now().toString(36)}`, a: pending, b: h, colour }] });
      return setPending(null);
    }
    const spec = KINDS[tool];
    if (!spec) return;
    const prefix = { resistor: 'R', led: 'D', diode: 'D', capacitor: 'C', electrolytic: 'C', button: 'SW', pot: 'RV', transistor: 'Q' }[tool] ?? 'U';
    const count = 1 + Math.max(0, ...board.parts.map((p) => Number(new RegExp(`^${prefix}(\\d+)$`).exec(p.label)?.[1] ?? 0)));
    const at = spec?.dip ? { r: 'e' as Row, c: h.c } : h;
    setBoard({ ...board, parts: [...board.parts, { id: `p${Date.now().toString(36)}`, kind: tool, at, vertical: !spec?.dip && vertical, label: `${prefix}${count}` }] });
  };
  const sel = board.parts.find((p) => p.id === selected);
  return (
    <section class="ws-main" data-testid="breadboard">
      <div class="ws-toolbar">
        <select value={tool} aria-label="What to place" onChange={(e) => setTool(e.currentTarget.value)} data-testid="bb-tool">
          <option value="wire">Jumper wire</option>
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.title}
            </option>
          ))}
        </select>
        {tool === 'wire' ? (
          COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              class="bb-swatch"
              style={{ background: c, outline: c === colour ? '2px solid var(--accent, #2f81f7)' : 'none' }}
              aria-label={`Wire colour ${c}`}
              onClick={() => setColour(c)}
            />
          ))
        ) : (
          <label class="ws-toolbar">
            <input type="checkbox" checked={vertical} onChange={(e) => setVertical(e.currentTarget.checked)} /> Vertical
          </label>
        )}
        <label class="ws-toolbar">
          <input type="checkbox" checked={board.splitRails} onChange={(e) => setBoard({ ...board, splitRails: e.currentTarget.checked })} /> Rails split in the middle
        </label>
        <span class="grow ws-muted">{pending ? `Wire from ${pending.r}${pending.c + 1}: click the other end` : hover}</span>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('breadboard.net', netlist(board, analysis), 'text/plain')}>
          Netlist
        </button>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() => svg.current && void saveFile('breadboard.svg', new XMLSerializer().serializeToString(svg.current), 'image/svg+xml')}
        >
          SVG
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('breadboard.json', JSON.stringify(board, null, 2), 'application/json')}>
          Save
        </button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <svg
          ref={svg}
          xmlns="http://www.w3.org/2000/svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          data-testid="bb-board"
          role="img"
          aria-label="Breadboard"
          style={{ background: '#f6f1e7', borderRadius: '8px', fontFamily: 'sans-serif' }}
        >
          <rect x={14} y={rowY('a') - 9} width={width - 28} height={rowY('j') - rowY('a') + 18} rx="4" fill="#fbf8f1" stroke="#d8ccb4" />
          <rect x={14} y={rowY('e') + 9} width={width - 28} height={rowY('f') - rowY('e') - 18} fill="#e5dcc8" />
          {(['T+', 'B+'] as const).map((r) => (
            <line key={r} x1={20} x2={width - 20} y1={rowY(r) + (r === 'T+' ? -8 : 8)} y2={rowY(r) + (r === 'T+' ? -8 : 8)} stroke="#cf222e" stroke-width="2" />
          ))}
          {(['T-', 'B-'] as const).map((r) => (
            <line key={r} x1={20} x2={width - 20} y1={rowY(r) + (r === 'T-' ? 8 : -8)} y2={rowY(r) + (r === 'T-' ? 8 : -8)} stroke="#0969da" stroke-width="2" />
          ))}
          {ROWS.map((r) => (
            <text key={r} x={8} y={rowY(r) + 4} font-size="9" fill="#8c7d5e">
              {r.length === 2 ? r[1] : r}
            </text>
          ))}
          {ROWS.flatMap((r) =>
            Array.from({ length: COLS }, (_, c) => {
              if (r.length === 2 && c % 6 === 5) return null;
              const h = { r, c };
              return (
                <rect
                  key={`${r}${c}`}
                  x={colX(c) - 4}
                  y={rowY(r) - 4}
                  width="8"
                  height="8"
                  rx="1.5"
                  fill={pending && holeKey(pending) === holeKey(h) ? '#f0883e' : '#3d3a33'}
                  style={{ cursor: 'pointer' }}
                  onClick={() => click(h)}
                  onMouseEnter={() => setHover(`${r}${c + 1}`)}
                />
              );
            }),
          )}
          {board.parts.map((p) => {
            const pins = pinHoles(p);
            const spec = KINDS[p.kind];
            const xs = pins.map((x) => colX(x.hole.c));
            const ys = pins.map((x) => rowY(x.hole.r));
            const isChip = spec?.dip;
            const x0 = Math.min(...xs);
            const x1 = Math.max(...xs);
            const y0 = Math.min(...ys);
            const y1 = Math.max(...ys);
            return (
              <g key={p.id} onClick={() => setSelected(p.id)} style={{ cursor: 'pointer' }} opacity={selected === p.id ? 0.85 : 1}>
                {isChip ? (
                  <rect x={x0 - 6} y={y0 + 5} width={x1 - x0 + 12} height={y1 - y0 - 10} rx="2" fill="#24292f" />
                ) : (
                  <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={p.kind === 'led' ? '#f85149' : '#6e7781'} stroke-width={p.kind === 'resistor' ? 7 : 5} stroke-linecap="round" />
                )}
                {pins.map((x) => (
                  <circle key={x.name} cx={colX(x.hole.c)} cy={rowY(x.hole.r)} r="3" fill="#c9a227" />
                ))}
                <text x={(x0 + x1) / 2} y={isChip ? (y0 + y1) / 2 + 3 : y0 - 7} font-size="9" text-anchor="middle" fill={isChip ? '#fff' : '#1f2328'}>
                  {p.label} {spec?.value}
                </text>
              </g>
            );
          })}
          {board.wires.map((w) => {
            const ax = colX(w.a.c);
            const ay = rowY(w.a.r);
            const bx = colX(w.b.c);
            const by = rowY(w.b.r);
            const lift = Math.min(40, Math.hypot(bx - ax, by - ay) / 3);
            return (
              <path
                key={w.id}
                d={`M${ax} ${ay} Q${(ax + bx) / 2} ${(ay + by) / 2 - lift} ${bx} ${by}`}
                fill="none"
                stroke={w.colour}
                stroke-width={selected === w.id ? 5 : 3.2}
                stroke-linecap="round"
                style={{ cursor: 'pointer' }}
                onClick={() => setSelected(w.id)}
              />
            );
          })}
        </svg>
      </div>
      <div class="ws-grid2">
        <div class="ws-col" data-testid="bb-checks">
          {analysis.problems.length === 0 ? (
            <p class="tool-note">No problems found.</p>
          ) : (
            analysis.problems.map((p) => (
              <p key={p} class="tool-note is-warning">
                {p}
              </p>
            ))
          )}
          {selected && (
            <div class="ws-toolbar">
              {sel && (
                <input
                  value={sel.label}
                  aria-label="Reference"
                  onInput={(e) => setBoard({ ...board, parts: board.parts.map((p) => (p.id === sel.id ? { ...p, label: e.currentTarget.value } : p)) })}
                />
              )}
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  setBoard({ ...board, parts: board.parts.filter((p) => p.id !== selected), wires: board.wires.filter((w) => w.id !== selected) });
                  setSelected('');
                }}
              >
                Remove {sel ? sel.label : 'wire'}
              </button>
            </div>
          )}
        </div>
        <pre class="mono" style={{ background: 'var(--bg)', padding: '8px', borderRadius: '6px', margin: 0, maxHeight: '260px', overflow: 'auto' }} data-testid="bb-nets">
          {[...analysis.nets].map(([net, members]) => `${net}: ${members.join(', ')}`).join('\n')}
        </pre>
      </div>
      <p class="ws-muted">Choose a part and click the hole for its first pin (chips go across the centre channel). For wires, click both ends. Click a part or wire to rename or remove it.</p>
    </section>
  );
}

export default defineWorkspaceTool(Breadboard);
