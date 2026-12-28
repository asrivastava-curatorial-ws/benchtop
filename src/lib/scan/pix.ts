/** Grey pictures and the small steps that everything here is made of. */

export interface Grey {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
}
export interface Colour {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;
}
export type Point = readonly [number, number];
/** Corners in reading order: top left, top right, bottom right, bottom left; parts of the picture's width and height. */
export type Quad = readonly [Point, Point, Point, Point];
export const WHOLE: Quad = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

export const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

export function greyOf(p: Colour): Grey {
  const out = new Uint8Array(p.w * p.h);
  const d = p.data;
  for (let i = 0, k = 0; i < out.length; i++, k += 4) out[i] = (d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29) >> 8;
  return { w: p.w, h: p.h, data: out };
}
/** Smaller by whole means: nothing is left out, so thin lines stay as grey ones. */
export function smaller(p: Colour, most: number): Colour {
  const s = Math.min(1, most / Math.max(p.w, p.h));
  if (s === 1) return p;
  const [w, h] = [Math.max(1, Math.round(p.w * s)), Math.max(1, Math.round(p.h * s))];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.floor((y * p.h) / h), Math.max(Math.floor((y * p.h) / h) + 1, Math.floor(((y + 1) * p.h) / h))];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.floor((x * p.w) / w), Math.max(Math.floor((x * p.w) / w) + 1, Math.floor(((x + 1) * p.w) / w))];
      let [r, g, b] = [0, 0, 0];
      for (let j = y0; j < y1; j++)
        for (let i = x0, k = (j * p.w + x0) * 4; i < x1; i++, k += 4) {
          r += p.data[k];
          g += p.data[k + 1];
          b += p.data[k + 2];
        }
      const n = (x1 - x0) * (y1 - y0);
      const k = (y * w + x) * 4;
      out[k] = r / n;
      out[k + 1] = g / n;
      out[k + 2] = b / n;
      out[k + 3] = 255;
    }
  }
  return { w, h, data: out };
}
/** The mean over a square about every place, by running sums. */
export function blurred(g: Grey, r: number): Grey {
  if (r < 1) return g;
  const { w, h } = g;
  const half = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let i = -r; i <= r; i++) sum += g.data[row + clamp(i, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      half[row + x] = sum / n;
      sum += g.data[row + Math.min(w - 1, x + r + 1)] - g.data[row + Math.max(0, x - r)];
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += half[clamp(i, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / n + 0.5;
      sum += half[Math.min(h - 1, y + r + 1) * w + x] - half[Math.max(0, y - r) * w + x];
    }
  }
  return { w, h, data: out };
}

/** Dark things on light paper: true where it is darker than its surroundings (Sauvola's rule). */
export function inkOf(g: Grey, radius: number, k = 0.2): Uint8Array {
  const { w, h, data } = g;
  // Sums over rectangles, of the values and of their squares.
  const sum = new Float64Array((w + 1) * (h + 1));
  const squares = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let [a, b] = [0, 0];
    for (let x = 0; x < w; x++) {
      const v = data[y * w + x];
      a += v;
      b += v * v;
      const i = (y + 1) * (w + 1) + x + 1;
      sum[i] = sum[i - w - 1] + a;
      squares[i] = squares[i - w - 1] + b;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - radius), Math.min(h, y + radius + 1)];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.max(0, x - radius), Math.min(w, x + radius + 1)];
      const n = (x1 - x0) * (y1 - y0);
      const [a, b, c, d] = [y0 * (w + 1) + x0, y0 * (w + 1) + x1, y1 * (w + 1) + x0, y1 * (w + 1) + x1];
      const mean = (sum[d] - sum[b] - sum[c] + sum[a]) / n;
      const spread = Math.sqrt(Math.max(0, (squares[d] - squares[b] - squares[c] + squares[a]) / n - mean * mean));
      out[y * w + x] = data[y * w + x] <= mean * (1 + k * (spread / 128 - 1)) ? 1 : 0;
    }
  }
  return out;
}

export interface Blob4 {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  n: number;
  label: number;
}
/** Things that hang together, also over corners.  `labels` tells for every place to which it belongs (0 to none). */
export function things(ink: Uint8Array, w: number, h: number): { list: Blob4[]; labels: Int32Array } {
  const labels = new Int32Array(w * h);
  const parent: number[] = [0];
  const root = (a: number): number => {
    let r = a;
    while (parent[r] !== r) r = parent[r];
    let i = a;
    while (parent[i] !== r) {
      const next = parent[i];
      parent[i] = r;
      i = next;
    }
    return r;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!ink[i]) continue;
      let own = 0;
      const near = [x ? labels[i - 1] : 0, y ? labels[i - w] : 0, x && y ? labels[i - w - 1] : 0, y && x < w - 1 ? labels[i - w + 1] : 0];
      for (const l of near) {
        if (!l) continue;
        const r = root(l);
        if (!own) own = r;
        else if (r !== own) {
          const [a, b] = [Math.min(r, own), Math.max(r, own)];
          parent[b] = a;
          own = a;
        }
      }
      if (!own) {
        own = parent.length;
        parent.push(own);
      }
      labels[i] = own;
    }
  const found = new Map<number, Blob4>();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!labels[i]) continue;
      const r = root(labels[i]);
      labels[i] = r;
      const b = found.get(r);
      if (!b) found.set(r, { x0: x, y0: y, x1: x + 1, y1: y + 1, n: 1, label: r });
      else {
        if (x < b.x0) b.x0 = x;
        if (x + 1 > b.x1) b.x1 = x + 1;
        if (y + 1 > b.y1) b.y1 = y + 1;
        b.n++;
      }
    }
  return { list: [...found.values()], labels };
}
