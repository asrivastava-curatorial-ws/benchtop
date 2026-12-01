import YAML from 'yaml';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool } from '../types';

const SAMPLE = `{ signal: [
  { name: "clk",  wave: "p.......|..." },
  { name: "cs_n", wave: "10......|.1." },
  { name: "mosi", wave: "x2345678|9x.", data: ["A7", "A6", "A5", "A4", "A3", "A2", "D0"] },
  { name: "miso", wave: "z.=.=.=.|=z.", data: ["R1", "R2", "R3", "R4"] },
  {},
  { name: "irq",  wave: "0.....1.|.0.", node: "......a" },
  { name: "ack",  wave: "0......1|0..", node: ".......b" }
],
  edge: ["a~>b response"],
  head: { text: "SPI read with interrupt" } }`;

interface Lane {
  name?: string;
  wave?: string;
  data?: string[] | string;
  node?: string;
  period?: number;
  phase?: number;
}

interface WaveJson {
  signal: (Lane | Lane[] | string)[];
  edge?: string[];
  head?: { text?: string };
  config?: { hscale?: number };
}

/** Reads WaveJSON (JSON5-ish: unquoted keys and single quotes are accepted). */
export function parseWaveJson(text: string): WaveJson {
  let value: unknown;
  try {
    value = YAML.parse(text);
  } catch (error) {
    throw new Error(`The WaveJSON could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!value || typeof value !== 'object' || !Array.isArray((value as WaveJson).signal)) throw new Error('Expected an object with a “signal” list, as WaveDrom uses.');
  return value as WaveJson;
}

const FILL: Record<string, string> = { '=': '#ffffff', '2': '#ffffff', '3': '#ffffb4', '4': '#ffe0b9', '5': '#b9e0ff', '6': '#d4ffcc', '7': '#f6d8ff', '8': '#ffd2d2', '9': '#e0e0e0' };

/** Draws the lanes as SVG.  Supports the common wave characters: p n P N h l H L 0 1 x z = 2-9 . | */
export function renderWave(wave: WaveJson, hscale = 1): string {
  const step = 24 * hscale;
  const laneH = 30;
  const nameW = 90;
  const lanes: Lane[] = [];
  const flatten = (items: (Lane | Lane[] | string)[]) => {
    for (const item of items) {
      if (Array.isArray(item)) flatten(item.filter((x) => typeof x !== 'string') as Lane[]);
      else if (typeof item === 'object' && item) lanes.push(item);
    }
  };
  flatten(wave.signal);
  const cycles = Math.max(1, ...lanes.map((l) => (l.wave ?? '').length * (l.period ?? 1)));
  const top = wave.head?.text ? 34 : 14;
  const parts: string[] = [];
  const nodes = new Map<string, [number, number]>();
  for (let c = 0; c <= cycles; c++) parts.push(`<line x1='${r2(nameW + c * step)}' y1='${top - 4}' x2='${r2(nameW + c * step)}' y2='${r2(top + lanes.length * laneH)}' stroke='#eef1f3'/>`);
  lanes.forEach((lane, row) => {
    const y = top + row * laneH;
    const hi = y + 5;
    const lo = y + 22;
    const mid = (hi + lo) / 2;
    if (lane.name) parts.push(label(nameW - 8, mid + 4, lane.name, { anchor: 'end', size: 12 }));
    const chars = [...(lane.wave ?? '')];
    const data = typeof lane.data === 'string' ? lane.data.split(/\s+/) : (lane.data ?? []);
    let dataIndex = 0;
    let prev = 'x';
    let level: 'h' | 'l' | 'z' | 'x' | 'd' = 'x';
    const period = lane.period ?? 1;
    const path: string[] = [];
    chars.forEach((raw, i) => {
      const x0 = nameW + i * step * period;
      const x1 = x0 + step * period;
      const ch = raw === '.' ? prev : raw;
      const isNew = raw !== '.' && raw !== '|';
      if (raw === '|') {
        parts.push(`<path d='M${r2(x0 + step / 2 - 4)} ${r2(lo + 3)}l4 -20M${r2(x0 + step / 2)} ${r2(lo + 3)}l4 -20' stroke='#19222a' fill='none'/>`);
      }
      if (lane.node?.[i] && lane.node[i] !== '.') nodes.set(lane.node[i] as string, [x0, mid]);
      const clock = (rising: boolean, mark: boolean) => {
        const a = rising ? lo : hi;
        const b = rising ? hi : lo;
        path.push(`M${r2(x0)} ${r2(a)}L${r2(x0)} ${r2(b)}L${r2((x0 + x1) / 2)} ${r2(b)}L${r2((x0 + x1) / 2)} ${r2(a)}L${r2(x1)} ${r2(a)}`);
        if (mark) parts.push(`<path d='M${r2(x0 - 4)} ${r2(mid + 3)}l4 -6l4 6' fill='none' stroke='#19222a'/>`);
      };
      switch (ch) {
        case 'p':
          clock(true, false);
          level = 'l';
          break;
        case 'P':
          clock(true, isNew || raw === '.');
          level = 'l';
          break;
        case 'n':
          clock(false, false);
          level = 'h';
          break;
        case 'N':
          clock(false, false);
          level = 'h';
          break;
        case 'h':
        case '1':
        case 'H': {
          const from = level === 'l' ? lo : level === 'h' ? hi : mid;
          path.push(`M${r2(x0)} ${r2(from)}L${r2(x0 + (isNew && level !== 'h' ? 2 : 0))} ${r2(hi)}L${r2(x1)} ${r2(hi)}`);
          if (ch === 'H' && isNew) parts.push(`<path d='M${r2(x0 - 4)} ${r2(mid + 3)}l4 -6l4 6' fill='none' stroke='#19222a'/>`);
          level = 'h';
          break;
        }
        case 'l':
        case '0':
        case 'L': {
          const from = level === 'h' ? hi : level === 'l' ? lo : mid;
          path.push(`M${r2(x0)} ${r2(from)}L${r2(x0 + (isNew && level !== 'l' ? 2 : 0))} ${r2(lo)}L${r2(x1)} ${r2(lo)}`);
          level = 'l';
          break;
        }
        case 'z':
          path.push(`M${r2(x0)} ${r2(mid)}L${r2(x1)} ${r2(mid)}`);
          level = 'z';
          break;
        case 'x':
          parts.push(`<rect x='${r2(x0)}' y='${r2(hi)}' width='${r2(x1 - x0)}' height='${r2(lo - hi)}' fill='url(#hatch)' stroke='none'/>`);
          path.push(`M${r2(x0)} ${r2(hi)}L${r2(x1)} ${r2(hi)}M${r2(x0)} ${r2(lo)}L${r2(x1)} ${r2(lo)}`);
          level = 'x';
          break;
        default:
          if (FILL[ch]) {
            const ramp = isNew ? 3 : 0;
            parts.push(`<path d='M${r2(x0)} ${r2(mid)}L${r2(x0 + ramp)} ${r2(hi)}L${r2(x1)} ${r2(hi)}L${r2(x1)} ${r2(lo)}L${r2(x0 + ramp)} ${r2(lo)}Z' fill='${FILL[ch]}' stroke='none'/>`);
            path.push(`M${r2(x0)} ${r2(mid)}L${r2(x0 + ramp)} ${r2(hi)}L${r2(x1)} ${r2(hi)}M${r2(x0)} ${r2(mid)}L${r2(x0 + ramp)} ${r2(lo)}L${r2(x1)} ${r2(lo)}`);
            if (isNew) {
              // Count how far this value runs, to centre its label.
              let run = 1;
              while (chars[i + run] === '.') run++;
              const text = data[dataIndex++];
              if (text) parts.push(label(x0 + (run * step * period) / 2, mid + 4, String(text), { anchor: 'middle', size: 11 }));
            }
            level = 'd';
          }
      }
      if (raw !== '.' && raw !== '|') prev = raw;
    });
    if (path.length) parts.push(`<path d='${path.join('')}' fill='none' stroke='#19222a' stroke-width='1.5'/>`);
  });
  for (const edge of wave.edge ?? []) {
    const m = /^(\w)\s*([-~<>|]+)\s*(\w)\s*(.*)$/.exec(edge.trim());
    if (!m) continue;
    const a = nodes.get(m[1] as string);
    const b = nodes.get(m[3] as string);
    if (!a || !b) continue;
    const curved = (m[2] as string).includes('~');
    parts.push(
      curved
        ? `<path d='M${r2(a[0])} ${r2(a[1])}C${r2(a[0] + 30)} ${r2(a[1])} ${r2(b[0] - 30)} ${r2(b[1])} ${r2(b[0])} ${r2(b[1])}' fill='none' stroke='#0072B2' stroke-width='1.2' marker-end='url(#tip)'/>`
        : `<line x1='${r2(a[0])}' y1='${r2(a[1])}' x2='${r2(b[0])}' y2='${r2(b[1])}' stroke='#0072B2' marker-end='url(#tip)'/>`,
    );
    if (m[4]) parts.push(label((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 6, m[4] as string, { anchor: 'middle', size: 10, color: '#0072B2' }));
  }
  const defs =
    "<defs><pattern id='hatch' width='6' height='6' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'><line x1='0' y1='0' x2='0' y2='6' stroke='#b4bec6' stroke-width='2'/></pattern><marker id='tip' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='6' markerHeight='6' orient='auto'><path d='M0 0L10 5L0 10z' fill='#0072B2'/></marker></defs>";
  return figure(nameW + cycles * step + 20, top + lanes.length * laneH + 10, defs + parts.join(''), wave.head?.text);
}

export default defineTextTool({
  input: { label: 'WaveJSON', sample: SAMPLE, placeholder: SAMPLE, language: 'json' },
  output: { label: 'SVG', language: 'xml' },
  options: [{ key: 'hscale', label: 'Horizontal scale', type: 'number', default: 1, min: 0.5, max: 4, step: 0.5 }],
  run(input, o) {
    const svg = renderWave(parseWaveJson(input), o.hscale);
    return { output: svg, filename: 'timing.svg', preview: { kind: 'svg', svg } };
  },
});
