/** Pictures at another size or turned: exact where it can be, and smooth where it cannot. */
import { apply } from './matrix';
import type { Matrix } from './model';
import { type Bitmap, putBitmap } from './pixels';

export type Method = 'smooth' | 'sharp' | 'nearest';

/** Weights of the pixels that make up each new one along a line. */
function weights(from: number, to: number, method: Method): { start: Int32Array; count: Int32Array; w: Float32Array; most: number } {
  const ratio = from / to;
  const wide = Math.max(1, ratio);
  const lobes = method === 'sharp' ? 3 : 2;
  const support = lobes * wide;
  const most = Math.ceil(support) * 2 + 2;
  const start = new Int32Array(to);
  const count = new Int32Array(to);
  const w = new Float32Array(to * most);
  const kernel = (x: number): number => {
    const a = Math.abs(x);
    if (a >= lobes) return 0;
    if (method === 'sharp') return a < 1e-6 ? 1 : (3 * Math.sin(Math.PI * a) * Math.sin((Math.PI * a) / 3)) / (Math.PI * Math.PI * a * a);
    // Catmull-Rom.
    return a < 1 ? 1.5 * a ** 3 - 2.5 * a * a + 1 : -0.5 * a ** 3 + 2.5 * a * a - 4 * a + 2;
  };
  for (let i = 0; i < to; i++) {
    const centre = (i + 0.5) * ratio - 0.5;
    const first = Math.ceil(centre - support);
    const last = Math.floor(centre + support);
    let sum = 0;
    let n = 0;
    start[i] = Math.max(0, first);
    // What lies beyond the edge counts for the edge.
    for (let j = first; j <= last; j++) {
      const v = kernel((j - centre) / wide);
      if (v === 0) continue;
      const k = Math.max(0, Math.min(from - 1, j)) - start[i];
      w[i * most + k] += v;
      n = Math.max(n, k + 1);
      sum += v;
    }
    count[i] = n;
    for (let k = 0; k < n; k++) w[i * most + k] /= sum || 1;
  }
  return { start, count, w, most };
}

export function resize(b: Bitmap, width: number, height: number, method: Method = 'smooth'): Bitmap {
  const c = b.channels;
  if (width === b.width && height === b.height) return putBitmap({ width, height, channels: c, data: b.data.slice() });
  const out = new Uint8ClampedArray(width * height * c);
  if (method === 'nearest') {
    for (let y = 0; y < height; y++) {
      const row = Math.min(b.height - 1, Math.floor(((y + 0.5) * b.height) / height)) * b.width;
      for (let x = 0; x < width; x++) {
        const i = (row + Math.min(b.width - 1, Math.floor(((x + 0.5) * b.width) / width))) * c;
        const o = (y * width + x) * c;
        for (let k = 0; k < c; k++) out[o + k] = b.data[i + k];
      }
    }
    return putBitmap({ width, height, channels: c, data: out });
  }
  const across = weights(b.width, width, method);
  const down = weights(b.height, height, method);
  // Lines of the old height at the new width; made when first needed, dropped when passed.
  const lines = new Map<number, Float32Array>();
  const line = (y: number): Float32Array => {
    const known = lines.get(y);
    if (known) return known;
    const t = new Float32Array(width * c);
    const row = y * b.width * c;
    for (let x = 0; x < width; x++) {
      const n = across.count[x];
      const s = row + across.start[x] * c;
      const q = x * across.most;
      if (c === 1) {
        let v = 0;
        for (let k = 0; k < n; k++) v += b.data[s + k] * across.w[q + k];
        t[x] = v;
      } else {
        let [r, g, bl, a] = [0, 0, 0, 0];
        for (let k = 0; k < n; k++) {
          const i = s + k * 4;
          const f = across.w[q + k] * b.data[i + 3];
          r += b.data[i] * f;
          g += b.data[i + 1] * f;
          bl += b.data[i + 2] * f;
          a += f;
        }
        t[x * 4] = r;
        t[x * 4 + 1] = g;
        t[x * 4 + 2] = bl;
        t[x * 4 + 3] = a;
      }
    }
    lines.set(y, t);
    return t;
  };
  const sum = new Float32Array(width * c);
  for (let y = 0; y < height; y++) {
    sum.fill(0);
    const from = down.start[y];
    for (const k of lines.keys()) if (k < from) lines.delete(k);
    for (let k = 0; k < down.count[y]; k++) {
      const f = down.w[y * down.most + k];
      if (f === 0) continue;
      const t = line(from + k);
      for (let i = 0; i < sum.length; i++) sum[i] += t[i] * f;
    }
    const o = y * width * c;
    if (c === 1) for (let i = 0; i < width; i++) out[o + i] = sum[i];
    else
      for (let i = 0; i < width; i++) {
        const a = sum[i * 4 + 3];
        if (a > 0) {
          out[o + i * 4] = sum[i * 4] / a;
          out[o + i * 4 + 1] = sum[i * 4 + 1] / a;
          out[o + i * 4 + 2] = sum[i * 4 + 2] / a;
        }
        out[o + i * 4 + 3] = a;
      }
  }
  return putBitmap({ width, height, channels: c, data: out });
}

export type Turn = 'right' | 'left' | 'half' | 'across' | 'down';
/** Quarter turns and mirrors: no pixel changes. */
export function turn(b: Bitmap, how: Turn): Bitmap {
  const side = how === 'right' || how === 'left';
  const [w, h] = side ? [b.height, b.width] : [b.width, b.height];
  const c = b.channels;
  const out = new Uint8ClampedArray(b.data.length);
  for (let y = 0; y < b.height; y++)
    for (let x = 0; x < b.width; x++) {
      const [nx, ny] = how === 'right' ? [b.height - 1 - y, x] : how === 'left' ? [y, b.width - 1 - x] : how === 'half' ? [w - 1 - x, h - 1 - y] : how === 'across' ? [w - 1 - x, y] : [x, h - 1 - y];
      const i = (y * b.width + x) * c;
      const o = (ny * w + nx) * c;
      for (let k = 0; k < c; k++) out[o + k] = b.data[i + k];
    }
  return putBitmap({ width: w, height: h, channels: c, data: out });
}
/** The same turn as a matrix for a document of this size. */
export const turnMatrix = (how: Turn, w: number, h: number): Matrix =>
  how === 'right'
    ? [0, -1, h, 1, 0, 0, 0, 0, 1]
    : how === 'left'
      ? [0, 1, 0, -1, 0, w, 0, 0, 1]
      : how === 'half'
        ? [-1, 0, w, 0, -1, h, 0, 0, 1]
        : how === 'across'
          ? [-1, 0, w, 0, 1, 0, 0, 0, 1]
          : [1, 0, 0, 0, -1, h, 0, 0, 1];

/** A mask seen through a matrix; `back` takes a new place to an old one. */
export function warpMask(b: Bitmap, back: Matrix, width: number, height: number, outside = 0): Bitmap {
  const out = new Uint8ClampedArray(width * height);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= b.width || y >= b.height ? outside : b.data[y * b.width + x]);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = apply(back, x + 0.5, y + 0.5);
      const [sx, sy] = [p.x - 0.5, p.y - 0.5];
      const [ix, iy] = [Math.floor(sx), Math.floor(sy)];
      const [fx, fy] = [sx - ix, sy - iy];
      out[y * width + x] = at(ix, iy) * (1 - fx) * (1 - fy) + at(ix + 1, iy) * fx * (1 - fy) + at(ix, iy + 1) * (1 - fx) * fy + at(ix + 1, iy + 1) * fx * fy;
    }
  return putBitmap({ width, height, channels: 1, data: out });
}
