/** What an adjustment, a filter or a tool can be told, and how the panel asks for it. */

export interface Point {
  x: number;
  y: number;
}
/** Curves: points from 0 to 255 for all channels together and for each. */
export interface Curves {
  all: Point[];
  red: Point[];
  green: Point[];
  blue: Point[];
}
export interface LevelSet {
  black: number;
  gamma: number;
  white: number;
  outBlack: number;
  outWhite: number;
}
export interface Levels {
  all: LevelSet;
  red: LevelSet;
  green: LevelSet;
  blue: LevelSet;
}
/** A colour table from a .cube file. */
export interface Lut {
  name: string;
  size: number;
  /** size³ × 3 numbers from 0 to 1, red changing fastest. */
  data: number[];
}
export interface GradientStop {
  at: number;
  colour: string;
}

export type Value = number | string | boolean | Point | Curves | Levels | Lut | GradientStop[] | number[] | null;
export type Values = Readonly<Record<string, Value>>;

export type Param =
  | { id: string; label: string; kind: 'range'; min: number; max: number; step?: number; value: number; unit?: string /** Small numbers get more of the slider. */; curve?: boolean }
  | { id: string; label: string; kind: 'angle'; value: number }
  | { id: string; label: string; kind: 'select'; value: string; options: readonly (readonly [string, string])[] }
  | { id: string; label: string; kind: 'check'; value: boolean }
  | { id: string; label: string; kind: 'colour'; value: string }
  /** A place on the picture, as parts of its width and height. */
  | { id: string; label: string; kind: 'point'; value: Point }
  | { id: string; label: string; kind: 'curves'; value: Curves }
  | { id: string; label: string; kind: 'levels'; value: Levels }
  | { id: string; label: string; kind: 'gradient'; value: GradientStop[] }
  | { id: string; label: string; kind: 'lut'; value: Lut | null }
  | { id: string; label: string; kind: 'matrix'; value: number[] };

export const defaults = (params: readonly Param[]): Values => Object.fromEntries(params.map((p) => [p.id, p.value]));
export const num = (v: Values, id: string): number => (typeof v[id] === 'number' ? (v[id] as number) : 0);
export const flag = (v: Values, id: string): number => (v[id] ? 1 : 0);
export const text = (v: Values, id: string): string => String(v[id] ?? '');
export const point = (v: Values, id: string): Point => (v[id] as Point | undefined) ?? { x: 0.5, y: 0.5 };

export function rgb(colour: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(colour) ?? /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(colour);
  if (!m) return [0, 0, 0];
  return [m[1], m[2], m[3]].map((h) => Number.parseInt(h.length === 1 ? h + h : h, 16) / 255) as [number, number, number];
}
/** How opaque a colour with eight digits is; all others are fully so. */
export const opacityIn = (colour: string): number => (/^#?[0-9a-f]{8}$/i.test(colour) ? Number.parseInt(colour.slice(-2), 16) / 255 : 1);
export const hex = (r: number, g: number, b: number): string =>
  `#${[r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

export const FLAT: LevelSet = { black: 0, gamma: 1, white: 255, outBlack: 0, outWhite: 255 };
export const LEVELS: Levels = { all: FLAT, red: FLAT, green: FLAT, blue: FLAT };
const LINE: Point[] = [
  { x: 0, y: 0 },
  { x: 255, y: 255 },
];
export const CURVES: Curves = { all: LINE, red: LINE, green: LINE, blue: LINE };

/** A smooth curve through its points that never swings past them (monotone cubic), as 256 values from 0 to 1. */
export function curveTable(points: readonly Point[]): Float32Array {
  const p = [...points].sort((a, b) => a.x - b.x);
  const out = new Float32Array(256);
  if (p.length < 2) return out.fill((p[0]?.y ?? 0) / 255);
  const n = p.length;
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((p[i + 1].y - p[i].y) / Math.max(1e-6, p[i + 1].x - p[i].x));
  const m: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i++) m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  m.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }
  let k = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= p[0].x) out[x] = p[0].y;
    else if (x >= p[n - 1].x) out[x] = p[n - 1].y;
    else {
      while (x > p[k + 1].x) k++;
      const h = p[k + 1].x - p[k].x;
      const t = (x - p[k].x) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      out[x] = (2 * t3 - 3 * t2 + 1) * p[k].y + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * p[k + 1].y + (t3 - t2) * h * m[k + 1];
    }
    out[x] = Math.max(0, Math.min(1, out[x] / 255));
  }
  return out;
}

export const levelTable = (l: LevelSet): Float32Array =>
  Float32Array.from({ length: 256 }, (_, i) => {
    const t = Math.max(0, Math.min(1, (i - l.black) / Math.max(1, l.white - l.black)));
    return (l.outBlack + t ** (1 / Math.max(0.01, l.gamma)) * (l.outWhite - l.outBlack)) / 255;
  });

/** Four tables as one strip of 256 × RGBA: red, green and blue with "all" already in them. */
export function strip(all: Float32Array, red: Float32Array, green: Float32Array, blue: Float32Array): Float32Array {
  const out = new Float32Array(1024);
  const at = (t: Float32Array, v: number) => {
    const x = Math.max(0, Math.min(255, v * 255));
    const i = Math.floor(x);
    return t[i] + (t[Math.min(255, i + 1)] - t[i]) * (x - i);
  };
  for (let i = 0; i < 256; i++) {
    out[i * 4] = at(all, red[i]);
    out[i * 4 + 1] = at(all, green[i]);
    out[i * 4 + 2] = at(all, blue[i]);
    out[i * 4 + 3] = all[i];
  }
  return out;
}

export function gradientTable(stops: readonly GradientStop[]): Float32Array {
  const s = [...stops].sort((a, b) => a.at - b.at);
  const out = new Float32Array(1024);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = s.findIndex((x) => x.at >= t);
    if (k < 0) k = s.length - 1;
    const b = s[k];
    const a = s[Math.max(0, k - 1)];
    const f = b.at === a.at ? 0 : Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at)));
    const [ca, cb] = [rgb(a.colour), rgb(b.colour)];
    for (let c = 0; c < 3; c++) out[i * 4 + c] = ca[c] + (cb[c] - ca[c]) * f;
    const [oa, ob] = [opacityIn(a.colour), opacityIn(b.colour)];
    out[i * 4 + 3] = oa + (ob - oa) * f;
  }
  return out;
}

/** Reads a .cube file (three-dimensional tables). */
export function readCube(name: string, source: string): Lut {
  let size = 0;
  const data: number[] = [];
  let [low, high] = [
    [0, 0, 0],
    [1, 1, 1],
  ];
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || /^TITLE/i.test(line)) continue;
    const words = line.split(/\s+/);
    if (/^LUT_3D_SIZE$/i.test(words[0])) size = Number(words[1]);
    else if (/^LUT_1D_SIZE$/i.test(words[0])) throw new Error('This is a table for single channels (1D). A three-dimensional .cube file is needed.');
    else if (/^DOMAIN_MIN$/i.test(words[0])) low = words.slice(1, 4).map(Number);
    else if (/^DOMAIN_MAX$/i.test(words[0])) high = words.slice(1, 4).map(Number);
    else if (words.length >= 3 && words.slice(0, 3).every((w) => Number.isFinite(Number(w)))) data.push(...words.slice(0, 3).map((w) => Math.max(0, Math.min(1, Number(w)))));
  }
  if (size < 2 || size > 128 || data.length !== size ** 3 * 3) throw new Error('This is not a whole .cube file.');
  if (low.some((v) => Math.abs(v) > 1e-6) || high.some((v) => Math.abs(v - 1) > 1e-6)) throw new Error('This table is for another range of values than 0 to 1.');
  return { name: name.replace(/\.cube$/i, ''), size, data };
}
