/** Colours: the settings of a clip worked into one table that the engine looks every colour up in. */
import { GRADE, type Grade, STRAIGHT, type Wheel } from './model';

export const SIZE = 33;
export interface Cube {
  size: number;
  /** Red fastest, then green, then blue. */
  data: Float32Array;
}

const clamp = (v: number, a = 0, b = 1): number => Math.max(a, Math.min(b, v));
const lumaOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** A smooth curve through points that never swings back between them. */
export function curve(points: readonly (readonly [number, number])[]): (x: number) => number {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  if (p.length < 2) return (x) => x;
  const n = p.length;
  const d = Array.from({ length: n - 1 }, (_, i) => (p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  const m = Array.from({ length: n }, (_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const [a, b] = [m[i] / d[i], m[i + 1] / d[i]];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (p[i + 1][0] < x) i++;
    const h = p[i + 1][0] - p[i][0];
    const t = (x - p[i][0]) / h;
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
const isStraight = (c: readonly (readonly [number, number])[]) => c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 1 && c[1][1] === 1;
const plain = (w: Wheel) => !w.x && !w.y && !w.level;
/** Nothing would change. */
export const isPlain = (g: Grade): boolean => {
  const { lift, gamma, gain, curves, table, amount: _, ...rest } = g;
  return !table && plain(lift) && plain(gamma) && plain(gain) && curves.every(isStraight) && Object.values(rest).every((v) => v === 0);
};
/** A colour's push on red, green and blue; together they change no brightness. */
function tintOf(w: Wheel): [number, number, number] {
  const angle = Math.atan2(-w.y, w.x);
  const r = Math.min(1, Math.hypot(w.x, w.y));
  const c = [0, -2.0944, 2.0944].map((o) => Math.cos(angle + o) * r) as [number, number, number];
  const l = lumaOf(...c);
  return [c[0] - l, c[1] - l, c[2] - l];
}

export function look(cube: Cube, r: number, g: number, b: number): [number, number, number] {
  const n = cube.size;
  const at = [r, g, b].map((v) => clamp(v) * (n - 1));
  const i = at.map((v) => Math.min(n - 2, Math.floor(v)));
  const f = at.map((v, k) => v - i[k]);
  const out: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const [x, y, z] = [k & 1, (k >> 1) & 1, k >> 2];
    const w = (x ? f[0] : 1 - f[0]) * (y ? f[1] : 1 - f[1]) * (z ? f[2] : 1 - f[2]);
    if (!w) continue;
    const j = ((i[2] + z) * n * n + (i[1] + y) * n + i[0] + x) * 3;
    for (let c = 0; c < 3; c++) out[c] += cube.data[j + c] * w;
  }
  return out;
}

/** The change of one colour, 0 to 1 a channel. */
export function graded(s: Grade, table: Cube | null): (r: number, g: number, b: number) => [number, number, number] {
  const all = curve(s.curves[0] ?? STRAIGHT);
  const own = [1, 2, 3].map((i) => curve(s.curves[i] ?? STRAIGHT));
  const [lift, gamma, gain] = [tintOf(s.lift), tintOf(s.gamma), tintOf(s.gain)];
  const light = 2 ** (s.exposure / 2.2);
  const warm = s.temperature / 100;
  const pink = s.tint / 100;
  const white = [1 + warm * 0.22 + pink * 0.06, 1 - pink * 0.14, 1 - warm * 0.26 + pink * 0.06];
  const keep = lumaOf(white[0], white[1], white[2]);
  const con = s.contrast >= 0 ? 1 + (s.contrast / 100) * 1.2 : 1 + (s.contrast / 100) * 0.8;
  const sat = s.saturation >= 0 ? 1 + (s.saturation / 100) * 1.4 : 1 + s.saturation / 100;
  const angle = (s.hue * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return (r0, g0, b0) => {
    let c = [r0, g0, b0].map((v, i) => (v * light * white[i]) / keep);
    // The dark, the middle and the bright parts by themselves.
    c = c.map((v, i) => {
      let x = v * (1 + (s.gain.level + gain[i]) * 0.6) + (s.lift.level + lift[i]) * 0.3 * (1 - v);
      const g = 2 ** (-(s.gamma.level + gamma[i]) * 1.2);
      x = x > 0 ? x ** g : x;
      return x;
    });
    if (s.highlights || s.shadows || s.whites || s.blacks) {
      const l = clamp(lumaOf(c[0], c[1], c[2]));
      // Where each of the four works, from black to white.
      const hi = clamp((l - 0.35) / 0.5) ** 1.5 * (1 - l * 0.35);
      const lo = clamp((0.65 - l) / 0.5) ** 1.5 * (0.35 + Math.min(1, l * 4) * 0.65);
      const by = (s.highlights / 100) * 0.38 * hi + (s.shadows / 100) * 0.38 * lo + (s.whites / 100) * 0.35 * l ** 4 + (s.blacks / 100) * 0.3 * (1 - l) ** 5;
      const k = l > 0.004 ? Math.max(0, (l + by) / l) : 1;
      c = c.map((v) => (l > 0.02 ? v * k : v + by));
    }
    if (con !== 1) c = c.map((v) => (v - 0.435) * con + 0.435);
    c = c.map((v, i) => own[i](all(clamp(v))));
    if (sat !== 1 || s.vibrance || s.hue) {
      const l = lumaOf(c[0], c[1], c[2]);
      const [most, least] = [Math.max(...c), Math.min(...c)];
      // Pale colours gain more than strong ones.
      const k = Math.max(0, sat * (1 + (s.vibrance / 100) * (1 - (most > 0 ? (most - least) / most : 0))));
      let [cb, cr] = [(c[2] - l) * k, (c[0] - l) * k];
      if (s.hue) [cb, cr] = [cb * cos - cr * sin * 1.18, cr * cos + (cb * sin) / 1.18];
      const [rr, bb] = [l + cr, l + cb];
      c = [rr, (l - 0.2126 * rr - 0.0722 * bb) / 0.7152, bb];
    }
    if (s.fade) {
      const f = s.fade / 100;
      c = c.map((v) => v * (1 - 0.22 * f) + 0.13 * f);
    }
    c = c.map((v) => clamp(v));
    if (table) {
      const t = look(table, c[0], c[1], c[2]);
      const k = s.amount / 100;
      c = c.map((v, i) => clamp(v + (t[i] - v) * k));
    }
    return [c[0], c[1], c[2]];
  };
}
export function tableOf(g: Grade, table: Cube | null = null): Cube {
  const f = graded(g, table);
  const data = new Float32Array(SIZE ** 3 * 3);
  let i = 0;
  for (let b = 0; b < SIZE; b++)
    for (let gg = 0; gg < SIZE; gg++)
      for (let r = 0; r < SIZE; r++) {
        data.set(f(r / (SIZE - 1), gg / (SIZE - 1), b / (SIZE - 1)), i);
        i += 3;
      }
  return { size: SIZE, data };
}

/** Reads a .cube file, with one or three dimensions. */
export function readCube(text: string): Cube {
  let size = 0;
  let line = 0;
  let [low, high] = [
    [0, 0, 0],
    [1, 1, 1],
  ];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith('#')) continue;
    const words = t.split(/\s+/);
    const numbers = words.slice(1).map(Number);
    if (words[0] === 'LUT_3D_SIZE') size = numbers[0];
    else if (words[0] === 'LUT_1D_SIZE') line = numbers[0];
    else if (words[0] === 'DOMAIN_MIN') low = numbers;
    else if (words[0] === 'DOMAIN_MAX') high = numbers;
    else if (/^[-+.\d]/.test(t)) values.push(...words.slice(0, 3).map(Number));
  }
  if (values.some((v) => !Number.isFinite(v))) throw new Error('There are places in this file that are no numbers.');
  if (line) {
    if (values.length < line * 3) throw new Error('This colour table is not complete.');
    // One row for each channel becomes a full table.
    const at = (v: number, c: number) => {
      const x = clamp((v - low[c]) / Math.max(1e-6, high[c] - low[c])) * (line - 1);
      const i = Math.min(line - 2, Math.floor(x));
      return values[i * 3 + c] + (values[(i + 1) * 3 + c] - values[i * 3 + c]) * (x - i);
    };
    const data = new Float32Array(SIZE ** 3 * 3);
    let i = 0;
    for (let b = 0; b < SIZE; b++)
      for (let g = 0; g < SIZE; g++)
        for (let r = 0; r < SIZE; r++) {
          data.set([at(r / (SIZE - 1), 0), at(g / (SIZE - 1), 1), at(b / (SIZE - 1), 2)], i);
          i += 3;
        }
    return { size: SIZE, data };
  }
  if (size < 2 || size > 129) throw new Error('This is no colour table: LUT_3D_SIZE is missing.');
  if (values.length < size ** 3 * 3) throw new Error('This colour table is not complete.');
  return { size, data: Float32Array.from(values.slice(0, size ** 3 * 3)) };
}
export function writeCube(c: Cube, title: string): string {
  const rows = [`TITLE "${title.replace(/["\n]/g, '')}"`, `LUT_3D_SIZE ${c.size}`, ''];
  for (let i = 0; i < c.data.length; i += 3) rows.push([0, 1, 2].map((k) => c.data[i + k].toFixed(6)).join(' '));
  return `${rows.join('\n')}\n`;
}

export const LOOKS: readonly { name: string; grade: Partial<Grade> }[] = [
  { name: 'Warm evening', grade: { temperature: 32, tint: 6, contrast: 8, shadows: 10, saturation: 8, gain: { x: 0.12, y: 0.06, level: 0 } } },
  { name: 'Teal and orange', grade: { contrast: 14, saturation: 6, lift: { x: -0.32, y: -0.1, level: 0 }, gain: { x: 0.28, y: 0.1, level: 0 } } },
  { name: 'Cold morning', grade: { temperature: -30, contrast: 6, saturation: -12, shadows: 8 } },
  { name: 'Faded', grade: { fade: 60, contrast: -10, saturation: -18, temperature: 8 } },
  { name: 'Lively', grade: { vibrance: 45, contrast: 12, highlights: -10, shadows: 12 } },
  { name: 'Black and white', grade: { saturation: -100, contrast: 14 } },
  { name: 'Hard black and white', grade: { saturation: -100, contrast: 55, blacks: -20, whites: 15 } },
  { name: 'Sepia', grade: { saturation: -100, gamma: { x: 0.32, y: 0.16, level: 0 }, fade: 15 } },
  { name: 'Night', grade: { exposure: -1.1, temperature: -42, saturation: -28, contrast: 12 } },
  { name: 'Silver', grade: { saturation: -55, contrast: 38, highlights: 10 } },
  {
    name: 'Old photograph',
    grade: {
      fade: 45,
      temperature: 24,
      saturation: -22,
      curves: [
        [
          [0, 0.06],
          [0.5, 0.52],
          [1, 0.94],
        ],
        STRAIGHT,
        STRAIGHT,
        [
          [0, 0.1],
          [1, 0.82],
        ],
      ],
    },
  },
];
export const withLook = (g: Partial<Grade>): Grade => ({ ...GRADE, ...g });
