import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** ISO metric coarse and fine pitches (mm). */
const METRIC: readonly [string, number, number][] = [
  ['M1.6', 1.6, 0.35],
  ['M2', 2, 0.4],
  ['M2.5', 2.5, 0.45],
  ['M3', 3, 0.5],
  ['M4', 4, 0.7],
  ['M5', 5, 0.8],
  ['M6', 6, 1],
  ['M8', 8, 1.25],
  ['M8×1', 8, 1],
  ['M10', 10, 1.5],
  ['M10×1.25', 10, 1.25],
  ['M12', 12, 1.75],
  ['M12×1.5', 12, 1.5],
  ['M14', 14, 2],
  ['M16', 16, 2],
  ['M16×1.5', 16, 1.5],
  ['M20', 20, 2.5],
  ['M20×1.5', 20, 1.5],
  ['M24', 24, 3],
  ['M24×2', 24, 2],
  ['M30', 30, 3.5],
  ['M36', 36, 4],
  ['M42', 42, 4.5],
  ['M48', 48, 5],
  ['M56', 56, 5.5],
  ['M64', 64, 6],
];

/** Unified threads: designation, major diameter (in), threads per inch. */
const UNIFIED: readonly [string, number, number][] = [
  ['#4-40 UNC', 0.112, 40],
  ['#6-32 UNC', 0.138, 32],
  ['#8-32 UNC', 0.164, 32],
  ['#10-24 UNC', 0.19, 24],
  ['#10-32 UNF', 0.19, 32],
  ['1/4-20 UNC', 0.25, 20],
  ['1/4-28 UNF', 0.25, 28],
  ['5/16-18 UNC', 0.3125, 18],
  ['3/8-16 UNC', 0.375, 16],
  ['3/8-24 UNF', 0.375, 24],
  ['1/2-13 UNC', 0.5, 13],
  ['1/2-20 UNF', 0.5, 20],
  ['5/8-11 UNC', 0.625, 11],
  ['3/4-10 UNC', 0.75, 10],
  ['1-8 UNC', 1, 8],
];

/** Trapezoidal (ISO 2904) metric threads. */
const TRAPEZOIDAL: readonly [string, number, number][] = [
  ['Tr10×2', 10, 2],
  ['Tr12×3', 12, 3],
  ['Tr16×4', 16, 4],
  ['Tr20×4', 20, 4],
  ['Tr24×5', 24, 5],
  ['Tr30×6', 30, 6],
  ['Tr36×6', 36, 6],
  ['Tr40×7', 40, 7],
  ['Tr50×8', 50, 8],
];

export interface ThreadSize {
  family: 'iso' | 'trapezoidal';
  d: number;
  p: number;
  name: string;
}

export function findThread(key: string): ThreadSize {
  for (const [name, d, p] of METRIC) if (name === key) return { family: 'iso', d, p, name };
  for (const [name, inch, tpi] of UNIFIED) if (name === key) return { family: 'iso', d: inch * 25.4, p: 25.4 / tpi, name };
  for (const [name, d, p] of TRAPEZOIDAL) if (name === key) return { family: 'trapezoidal', d, p, name };
  throw new Error(`Unknown thread ${key}`);
}

/** Basic profile dimensions (ISO 68-1 for 60° threads, ISO 2904 for 30° trapezoidal). */
export function basicProfile(t: ThreadSize) {
  const P = t.p;
  if (t.family === 'trapezoidal') {
    const ac = P <= 1.5 ? 0.15 : P <= 5 ? 0.25 : P <= 12 ? 0.5 : 1;
    const h3 = 0.5 * P + ac;
    return { H: 1.866 * P, d2: t.d - 0.5 * P, d3: t.d - 2 * h3, D1: t.d - P, flank: 30, as: (Math.PI / 4) * ((t.d - 0.5 * P + (t.d - 2 * h3)) / 2) ** 2, tap: t.d - P };
  }
  const H = (Math.sqrt(3) / 2) * P;
  return { H, d2: t.d - 0.649519 * P, d3: t.d - 1.226869 * P, D1: t.d - 1.082532 * P, flank: 60, as: (Math.PI / 4) * (t.d - 0.938194 * P) ** 2, tap: t.d - P };
}

export default defineTextTool({
  input: false,
  output: { label: 'Profile (SVG)', language: 'xml' },
  options: [
    {
      key: 'thread',
      label: 'Thread',
      type: 'select',
      choices: [
        ...METRIC.map(([name]) => ({ value: name, label: name, group: 'ISO metric' })),
        ...UNIFIED.map(([name]) => ({ value: name, label: name, group: 'Unified (inch)' })),
        ...TRAPEZOIDAL.map(([name]) => ({ value: name, label: name, group: 'Trapezoidal' })),
      ],
      default: 'M10',
    },
    {
      key: 'strength',
      label: 'Bolt property class (for the proof load)',
      type: 'select',
      choices: [
        { value: '580', label: '8.8 (Sp 580–600 MPa)' },
        { value: '830', label: '10.9 (Sp 830 MPa)' },
        { value: '970', label: '12.9 (Sp 970 MPa)' },
        { value: '225', label: '4.6 (Sp 225 MPa)' },
        { value: '450', label: 'A2-70 stainless (Rp0.2 450 MPa)' },
      ],
      default: '580',
    },
    { key: 'turns', label: 'Pitches to draw', type: 'number', default: 4, min: 1, max: 10, step: 1 },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const t = findThread(o.thread);
    const b = basicProfile(t);
    const fields: Field[] = [
      { label: 'Major diameter d', value: `${fmt(t.d, 5)} mm`, mono: true },
      { label: 'Pitch P', value: `${fmt(t.p, 5)} mm${t.name.includes('UN') ? ` (${fmt(25.4 / t.p, 4)} TPI)` : ''}`, mono: true },
      { label: 'Pitch diameter d2', value: `${fmt(b.d2, 5)} mm`, mono: true },
      { label: 'Minor diameter (bolt) d3', value: `${fmt(b.d3, 5)} mm`, mono: true },
      { label: 'Minor diameter (nut) D1', value: `${fmt(b.D1, 5)} mm`, mono: true },
      { label: 'Fundamental triangle H', value: `${fmt(b.H, 5)} mm, flank angle ${b.flank}°`, mono: true },
      { label: 'Tensile stress area As', value: `${fmt(b.as, 5)} mm²`, mono: true },
      { label: 'Tap drill (about 75 % thread)', value: `${fmt(b.tap, 4)} mm`, mono: true },
      { label: 'Proof load (As × Sp)', value: `${fmt((b.as * Number(o.strength)) / 1000, 4)} kN`, mono: true },
      { label: 'Lead angle at d2', value: `${fmt((Math.atan(t.p / (Math.PI * b.d2)) * 180) / Math.PI, 4)}°`, mono: true },
    ];
    // Basic profile over a few pitches: crest flat, flanks, root flat.
    const P = t.p;
    const depth = (t.d - b.d3) / 2;
    const s = 380 / (o.turns * P);
    const yTop = 60;
    const yRoot = yTop + depth * s;
    const half = (b.flank / 2) * (Math.PI / 180);
    const crest = t.family === 'trapezoidal' ? 0.366 * P : P / 8;
    const flankRun = depth * Math.tan(half);
    const root = Math.max(0, P - crest - 2 * flankRun);
    const pts: string[] = [];
    let x = 20;
    for (let i = 0; i < o.turns; i++) {
      pts.push(`${r2(x)} ${r2(yTop)}`, `${r2(x + crest * s)} ${r2(yTop)}`, `${r2(x + (crest + flankRun) * s)} ${r2(yRoot)}`, `${r2(x + (crest + flankRun + root) * s)} ${r2(yRoot)}`);
      x += P * s;
    }
    pts.push(`${r2(x)} ${r2(yTop)}`);
    const body = `<path d='M${pts.join('L')}L${r2(x)} ${r2(yRoot + 40)}L20 ${r2(yRoot + 40)}Z' fill='#dfe9e4' stroke='#17694e' stroke-width='1.5'/><line x1='20' y1='${r2(yTop - 12)}' x2='${r2(20 + P * s)}' y2='${r2(yTop - 12)}' stroke='#19222a'/>${label(20 + (P * s) / 2, yTop - 16, `P = ${fmt(P, 4)} mm`, { anchor: 'middle', size: 11 })}${label(x + 6, (yTop + yRoot) / 2, `depth ${fmt(depth, 4)} mm`, { size: 11 })}`;
    const svg = figure(Math.max(520, x + 120), yRoot + 60, body, `${t.name} basic profile`);
    return { fields, preview: { kind: 'svg', svg }, output: svg, filename: `${t.name.replace(/[^\w.-]+/g, '-')}-profile.svg` };
  },
});
