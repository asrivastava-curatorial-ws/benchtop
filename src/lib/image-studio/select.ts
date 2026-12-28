/** Selections: masks as large as the document, from 0 (outside) to 255 (inside). */
import { type Bitmap, contentBox, newBitmap, putBitmap, type Rect, rect } from './pixels';

export type Combine = 'new' | 'add' | 'subtract' | 'intersect';

export function combine(old: Bitmap | null, next: Uint8ClampedArray, how: Combine, width: number, height: number): Bitmap | null {
  const n = width * height;
  const data = new Uint8ClampedArray(n);
  const a = old?.data;
  for (let i = 0; i < n; i++) {
    const o = a ? a[i] : 0;
    const v = next[i];
    data[i] = how === 'new' ? v : how === 'add' ? Math.max(o, v) : how === 'subtract' ? Math.min(o, 255 - v) : Math.min(a ? o : 255, v);
  }
  const made = putBitmap({ width, height, channels: 1, data });
  return contentBox(made) ? made : null;
}

const canvasOf = (width: number, height: number): [OffscreenCanvas | HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = typeof OffscreenCanvas === 'undefined' ? Object.assign(document.createElement('canvas'), { width, height }) : new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('A drawing surface could not be made.');
  return [c, ctx];
};
/** What lies inside a path as a mask, with soft edges of one pixel or none. */
export function pathMask(width: number, height: number, trace: (c: CanvasRenderingContext2D) => void, soft = true, rule: CanvasFillRule = 'nonzero'): Uint8ClampedArray {
  const [, ctx] = canvasOf(width, height);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  trace(ctx);
  ctx.fill(rule);
  const { data } = ctx.getImageData(0, 0, width, height);
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 3; i < out.length; i++, j += 4) out[i] = soft ? data[j] : data[j] > 127 ? 255 : 0;
  return out;
}

/** What a wand takes: pixels like the one at (x, y), joined to it or anywhere. */
export function wand(p: { width: number; height: number; data: Uint8ClampedArray }, x: number, y: number, tolerance: number, joined: boolean, soft = true): Uint8ClampedArray {
  const { width: w, height: h, data: d } = p;
  const out = new Uint8ClampedArray(w * h);
  if (x < 0 || y < 0 || x >= w || y >= h) return out;
  const at = (y * w + x) * 4;
  const [r, g, b, a] = [d[at], d[at + 1], d[at + 2], d[at + 3]];
  const like = (i: number) => {
    const j = i * 4;
    // Transparent places are alike whatever colour they hide.
    if (a === 0) return d[j + 3] <= tolerance;
    return Math.max(Math.abs(d[j] - r), Math.abs(d[j + 1] - g), Math.abs(d[j + 2] - b)) <= tolerance && Math.abs(d[j + 3] - a) <= Math.max(tolerance, 0);
  };
  if (joined) {
    // Whole runs at a time.
    const stack: number[] = [y * w + x];
    while (stack.length) {
      const i = stack.pop() as number;
      if (out[i] || !like(i)) continue;
      const row = Math.floor(i / w) * w;
      let left = i;
      while (left > row && !out[left - 1] && like(left - 1)) left--;
      let right = i;
      while (right < row + w - 1 && !out[right + 1] && like(right + 1)) right++;
      for (let k = left; k <= right; k++) out[k] = 255;
      for (const next of [-w, w]) {
        if (row + next < 0 || row + next >= w * h) continue;
        let inside = false;
        for (let k = left + next; k <= right + next; k++) {
          const good = !out[k] && like(k);
          if (good && !inside) stack.push(k);
          inside = good;
        }
      }
    }
  } else for (let i = 0; i < out.length; i++) if (like(i)) out[i] = 255;
  return soft ? softEdge(out, w, h) : out;
}
/** A last half step at the border, so filled places do not look sawn. */
function softEdge(m: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = m.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (m[i]) continue;
      const n = (x > 0 && m[i - 1] ? 1 : 0) + (x < w - 1 && m[i + 1] ? 1 : 0) + (y > 0 && m[i - w] ? 1 : 0) + (y < h - 1 && m[i + w] ? 1 : 0);
      if (n) out[i] = n >= 3 ? 170 : n === 2 ? 110 : 50;
    }
  return out;
}

/** Everything of a colour, fading out over the fuzziness. */
export function colourRange(p: { width: number; height: number; data: Uint8ClampedArray }, colour: readonly [number, number, number], fuzz: number): Uint8ClampedArray {
  const { data: d } = p;
  const out = new Uint8ClampedArray(p.width * p.height);
  const f = Math.max(1, fuzz);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    const far = Math.sqrt(((d[j] - colour[0]) ** 2 + (d[j + 1] - colour[1]) ** 2 + (d[j + 2] - colour[2]) ** 2) / 3);
    out[i] = (Math.max(0, Math.min(1, 2 - far / f)) * d[j + 3]) | 0;
  }
  return out;
}

/** Grows from the places brushed over to pixels that are near in colour, and stops at edges. */
export function quickSelect(
  p: { width: number; height: number; data: Uint8ClampedArray },
  seeds: readonly { x: number; y: number }[],
  size: number,
  taken: Uint8ClampedArray | null,
): Uint8ClampedArray {
  const { width: w, height: h, data: d } = p;
  const out = new Uint8ClampedArray(w * h);
  const cost = new Float32Array(w * h).fill(Infinity);
  // The colours under the brush.
  const mean = [0, 0, 0];
  let n = 0;
  const start: number[] = [];
  const r = Math.max(1, Math.round(size / 2));
  for (const s of seeds)
    for (let y = Math.max(0, Math.round(s.y) - r); y <= Math.min(h - 1, Math.round(s.y) + r); y++)
      for (let x = Math.max(0, Math.round(s.x) - r); x <= Math.min(w - 1, Math.round(s.x) + r); x++) {
        if ((x - s.x) ** 2 + (y - s.y) ** 2 > r * r) continue;
        const i = y * w + x;
        if (cost[i] === 0) continue;
        cost[i] = 0;
        start.push(i);
        for (let c = 0; c < 3; c++) mean[c] += d[i * 4 + c];
        n++;
      }
  if (!n) return out;
  for (let c = 0; c < 3; c++) mean[c] /= n;
  let spread = 0;
  for (const i of start) spread += Math.abs(d[i * 4] - mean[0]) + Math.abs(d[i * 4 + 1] - mean[1]) + Math.abs(d[i * 4 + 2] - mean[2]);
  spread = Math.max(6, spread / n / 3);
  // Buckets by cost: a cheap way to go outward from the seeds.
  const most = 60 + r * 2.2;
  const buckets: number[][] = Array.from({ length: Math.ceil(most) + 2 }, () => []);
  buckets[0] = start;
  for (let b = 0; b <= most; b++)
    for (let k = 0; k < buckets[b].length; k++) {
      const i = buckets[b][k];
      if (cost[i] < b - 1 || out[i]) continue;
      out[i] = 255;
      const x = i % w;
      const j = i * 4;
      for (const [o, ok] of [
        [-1, x > 0],
        [1, x < w - 1],
        [-w, i >= w],
        [w, i < w * (h - 1)],
      ] as const) {
        if (!ok) continue;
        const q = i + o;
        if (out[q] || taken?.[q] === 255) {
          if (!out[q] && taken?.[q] === 255) out[q] = 255;
          continue;
        }
        const z = q * 4;
        const edge = Math.abs(d[z] - d[j]) + Math.abs(d[z + 1] - d[j + 1]) + Math.abs(d[z + 2] - d[j + 2]);
        const far = Math.abs(d[z] - mean[0]) + Math.abs(d[z + 1] - mean[1]) + Math.abs(d[z + 2] - mean[2]);
        const c = cost[i] + 0.05 + (edge / 14) ** 2 * 1.2 + Math.max(0, far / 3 / spread - 1.6) * 1.5;
        if (c < cost[q] && c <= most) {
          cost[q] = c;
          buckets[Math.floor(c)].push(q);
        }
      }
    }
  return median(out, w, h);
}
const median = (m: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray => {
  const out = m.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const n = (m[i - 1] + m[i + 1] + m[i - w] + m[i + w] + m[i - w - 1] + m[i - w + 1] + m[i + w - 1] + m[i + w + 1]) / 255;
      if (m[i] ? n <= 2 : n >= 6) out[i] = m[i] ? 0 : 255;
    }
  return out;
};

/** A soft blur of a mask (three box blurs), for feathering. */
export function feather(m: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  if (radius < 0.3) return m.slice();
  const r = Math.max(1, Math.round(radius * 0.94));
  let a = Float32Array.from(m);
  let b = new Float32Array(m.length);
  const pass = (from: Float32Array, to: Float32Array, lines: number, length: number, next: number, step: number) => {
    const size = 2 * r + 1;
    for (let l = 0; l < lines; l++) {
      const o = l * next;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[o + Math.max(0, Math.min(length - 1, i)) * step];
      for (let i = 0; i < length; i++) {
        to[o + i * step] = sum / size;
        sum += from[o + Math.min(length - 1, i + r + 1) * step] - from[o + Math.max(0, i - r) * step];
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(a, b, h, w, w, 1);
    pass(b, a, w, h, 1, w);
  }
  b = a;
  a = b;
  return Uint8ClampedArray.from(a);
}

/** Exact distance to the nearest pixel that is `inside` (or not), by two sweeps (Felzenszwalb). */
export function distances(m: Uint8ClampedArray, w: number, h: number, toInside: boolean): Float32Array {
  const FAR = 1e12;
  const f = new Float32Array(w * h);
  for (let i = 0; i < f.length; i++) f[i] = m[i] > 127 === toInside ? 0 : FAR;
  const n = Math.max(w, h);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const line = new Float64Array(n);
  const sweep = (length: number, get: (i: number) => number, put: (i: number, d: number) => void) => {
    for (let i = 0; i < length; i++) line[i] = get(i);
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < length; q++) {
      let s = 0;
      do {
        const p = v[k];
        s = (line[q] + q * q - (line[p] + p * p)) / (2 * q - 2 * p);
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < length; q++) {
      while (z[k + 1] < q) k++;
      put(q, (q - v[k]) ** 2 + line[v[k]]);
    }
  };
  for (let x = 0; x < w; x++)
    sweep(
      h,
      (y) => f[y * w + x],
      (y, d) => {
        f[y * w + x] = d;
      },
    );
  for (let y = 0; y < h; y++)
    sweep(
      w,
      (x) => f[y * w + x],
      (x, d) => {
        f[y * w + x] = d;
      },
    );
  for (let i = 0; i < f.length; i++) f[i] = Math.sqrt(f[i]);
  return f;
}
/** Larger by so many pixels, or smaller when negative. */
export function resizeMask(m: Uint8ClampedArray, w: number, h: number, by: number): Uint8ClampedArray {
  const d = distances(m, w, h, by > 0);
  const out = new Uint8ClampedArray(m.length);
  const r = Math.abs(by);
  for (let i = 0; i < out.length; i++) {
    // Distances go from middle to middle: the pixel beside the edge is one away.
    const near = Math.max(0, Math.min(1, r + 1 - d[i]));
    out[i] = by > 0 ? Math.max(m[i], near * 255) : Math.min(m[i], (1 - near) * 255);
  }
  return out;
}
/** A band around the border. */
export function borderMask(m: Uint8ClampedArray, w: number, h: number, width: number): Uint8ClampedArray {
  const a = distances(m, w, h, true);
  const b = distances(m, w, h, false);
  return Uint8ClampedArray.from(a, (d, i) => Math.max(0, Math.min(1, width / 2 + 0.5 - Math.max(d, b[i]))) * 255);
}
export const smoothMask = (m: Uint8ClampedArray, w: number, h: number, by: number): Uint8ClampedArray =>
  feather(m, w, h, by).map((v) => Math.max(0, Math.min(255, (v - 127.5) * Math.max(2, by * 1.5) + 127.5)));

export const inverted = (m: Bitmap): Bitmap => putBitmap({ width: m.width, height: m.height, channels: 1, data: m.data.map((v) => 255 - v) });
export const everything = (width: number, height: number): Bitmap => {
  const b = newBitmap(width, height, 1);
  b.data.fill(255);
  return b;
};
export const alphaOf = (data: Uint8ClampedArray): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(data.length / 4);
  for (let i = 0, j = 3; i < out.length; i++, j += 4) out[i] = data[j];
  return out;
};

/** The outline of a mask at half its strength, as closed lines: for the marching ants and for paths. */
export function outline(m: { width: number; height: number; data: Uint8ClampedArray }, box: Rect = rect(0, 0, m.width, m.height)): [number, number][][] {
  const { width: w, height: h, data: d } = m;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[y * w + x] > 127;
  // Borders between pixels, each with the inside on its right.
  const next = new Map<number, number[]>();
  const key = (x: number, y: number) => y * (w + 1) + x;
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const k = key(x1, y1);
    const list = next.get(k);
    if (list) list.push(key(x2, y2));
    else next.set(k, [key(x2, y2)]);
  };
  for (let y = Math.max(0, box.y); y < Math.min(h, box.y + box.h); y++)
    for (let x = Math.max(0, box.x); x < Math.min(w, box.x + box.w); x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) add(x, y, x + 1, y);
      if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!on(x - 1, y)) add(x, y + 1, x, y);
    }
  const lines: [number, number][][] = [];
  for (const [start, first] of next) {
    while (first.length) {
      const line: [number, number][] = [];
      let at = start;
      let from = -1;
      for (;;) {
        const list = next.get(at);
        if (!list?.length) break;
        // Where two corners touch, turn right: the pieces stay apart.
        let pick = 0;
        if (list.length > 1 && from >= 0) {
          const [dx, dy] = [(at % (w + 1)) - (from % (w + 1)), Math.floor(at / (w + 1)) - Math.floor(from / (w + 1))];
          pick = list.findIndex((t) => (t % (w + 1)) - (at % (w + 1)) === -dy && Math.floor(t / (w + 1)) - Math.floor(at / (w + 1)) === dx);
          if (pick < 0) pick = 0;
        }
        const to = list.splice(pick, 1)[0];
        const p: [number, number] = [at % (w + 1), Math.floor(at / (w + 1))];
        const q = line[line.length - 1];
        const o = line[line.length - 2];
        // Straight parts as one line.
        if (o && q && (q[0] - o[0]) * (p[1] - q[1]) === (q[1] - o[1]) * (p[0] - q[0])) line[line.length - 1] = p;
        else line.push(p);
        from = at;
        at = to;
        if (at === start) break;
      }
      if (line.length > 2) lines.push(line);
    }
  }
  return lines;
}
