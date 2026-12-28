/**
 * Fills a hole from what is around it: small patches of the picture are matched and laid over the
 * hole again and again, from a very small picture up to the full size (PatchMatch).
 */
import { type Rect, rect } from './pixels';

const P = 3;

interface Level {
  w: number;
  h: number;
  /** RGB as numbers from 0 to 255. */
  c: Float32Array;
  /** 1 inside the hole. */
  hole: Uint8Array;
}

function half(l: Level): Level {
  const w = Math.max(1, l.w >> 1);
  const h = Math.max(1, l.h >> 1);
  const c = new Float32Array(w * h * 3);
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0;
      let [r, g, b] = [0, 0, 0];
      for (let v = 0; v < 2; v++)
        for (let u = 0; u < 2; u++) {
          const i = Math.min(l.h - 1, y * 2 + v) * l.w + Math.min(l.w - 1, x * 2 + u);
          if (l.hole[i]) continue;
          r += l.c[i * 3];
          g += l.c[i * 3 + 1];
          b += l.c[i * 3 + 2];
          n++;
        }
      const o = y * w + x;
      if (n) {
        c[o * 3] = r / n;
        c[o * 3 + 1] = g / n;
        c[o * 3 + 2] = b / n;
      }
      hole[o] = n < 2 ? 1 : 0;
    }
  return { w, h, c, hole };
}

/** A repeatable stream of numbers from 0 to 1. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function smoothInside(l: Level): void {
  // Rings from the rim inwards, each the mean of what is known beside it.
  const known = Uint8Array.from(l.hole, (v) => 1 - v);
  let left = l.hole.reduce((n, v) => n + v, 0);
  while (left > 0) {
    const ring: number[] = [];
    for (let y = 0; y < l.h; y++)
      for (let x = 0; x < l.w; x++) {
        const i = y * l.w + x;
        if (known[i]) continue;
        if ((x > 0 && known[i - 1]) || (x < l.w - 1 && known[i + 1]) || (y > 0 && known[i - l.w]) || (y < l.h - 1 && known[i + l.w])) ring.push(i);
      }
    if (!ring.length) break;
    for (const i of ring) {
      const [x, y] = [i % l.w, Math.floor(i / l.w)];
      let n = 0;
      const sum = [0, 0, 0];
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          if (x + u < 0 || y + v < 0 || x + u >= l.w || y + v >= l.h) continue;
          const j = i + v * l.w + u;
          if (!known[j]) continue;
          for (let z = 0; z < 3; z++) sum[z] += l.c[j * 3 + z];
          n++;
        }
      for (let z = 0; z < 3; z++) l.c[i * 3 + z] = sum[z] / n;
    }
    for (const i of ring) known[i] = 1;
    left -= ring.length;
  }
}

/** Fills the hole of one level in place; `from` are places to begin with. */
function complete(l: Level, from: Int32Array | null, rounds: number, dice: () => number, report?: (part: number) => void): Int32Array {
  const { w, h, c, hole } = l;
  const n = w * h;
  // Patches that may be copied from: whole, and free of the hole.
  const sums = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sums[(y + 1) * (w + 1) + x + 1] = hole[y * w + x] + sums[y * (w + 1) + x + 1] + sums[(y + 1) * (w + 1) + x] - sums[y * (w + 1) + x];
  const free = new Uint8Array(n);
  const sources: number[] = [];
  for (let y = P; y < h - P; y++)
    for (let x = P; x < w - P; x++) {
      const [x0, y0, x1, y1] = [x - P, y - P, x + P + 1, y + P + 1];
      if (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0] === 0) {
        free[y * w + x] = 1;
        sources.push(y * w + x);
      }
    }
  const near = new Int32Array(n).fill(-1);
  if (!sources.length) return near;
  // Patches to be matched: those that touch the hole.
  const wanted: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [x0, y0, x1, y1] = [Math.max(0, x - P), Math.max(0, y - P), Math.min(w, x + P + 1), Math.min(h, y + P + 1)];
      if (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0] > 0) wanted.push(y * w + x);
    }
  const cost = new Float32Array(n);
  const measure = (i: number, s: number, least: number): number => {
    const [x, y] = [i % w, (i / w) | 0];
    const [sx, sy] = [s % w, (s / w) | 0];
    let sum = 0;
    let count = 0;
    for (let v = -P; v <= P; v++) {
      const ty = y + v;
      if (ty < 0 || ty >= h) continue;
      for (let u = -P; u <= P; u++) {
        const tx = x + u;
        if (tx < 0 || tx >= w) continue;
        const a = (ty * w + tx) * 3;
        const b = ((sy + v) * w + sx + u) * 3;
        const [r, g, z] = [c[a] - c[b], c[a + 1] - c[b + 1], c[a + 2] - c[b + 2]];
        // What is known counts more than what was guessed.
        sum += (r * r + g * g + z * z) * (hole[a / 3] ? 1 : 2.5);
        count++;
      }
      if (sum > least * 49 * 1.8) return Infinity;
    }
    return sum / Math.max(1, count);
  };
  for (const i of wanted) {
    const s = from?.[i] ?? -1;
    near[i] = s >= 0 && free[s] ? s : sources[(dice() * sources.length) | 0];
    cost[i] = measure(i, near[i], Infinity);
  }
  const next = new Float32Array(n * 3);
  const weight = new Float32Array(n);
  for (let round = 0; round < rounds; round++) {
    for (const i of wanted) cost[i] = measure(i, near[i], Infinity);
    for (let pass = 0; pass < 4; pass++) {
      const back = pass % 2 === 1;
      const step = back ? 1 : -1;
      for (let k = 0; k < wanted.length; k++) {
        const i = wanted[back ? wanted.length - 1 - k : k];
        const [x, y] = [i % w, (i / w) | 0];
        let best = near[i];
        let least = cost[i];
        const attempt = (s: number) => {
          if (s < 0 || s >= n || s === best || !free[s]) return;
          const m = measure(i, s, least);
          if (m < least) {
            least = m;
            best = s;
          }
        };
        // What suits the neighbour, one step on.
        if (x + step >= 0 && x + step < w && near[i + step] >= 0) attempt(near[i + step] - step);
        if (y + step >= 0 && y + step < h && near[i + step * w] >= 0) attempt(near[i + step * w] - step * w);
        for (let r = Math.max(w, h); r >= 1; r /= 2) {
          const [bx, by] = [best % w, (best / w) | 0];
          const sx = Math.round(bx + (dice() * 2 - 1) * r);
          const sy = Math.round(by + (dice() * 2 - 1) * r);
          if (sx >= P && sy >= P && sx < w - P && sy < h - P) attempt(sy * w + sx);
        }
        near[i] = best;
        cost[i] = least;
      }
    }
    // Every patch says what its pixels should be; good matches count more.
    next.fill(0);
    weight.fill(0);
    const sorted = Float32Array.from(wanted, (i) => cost[i]).sort();
    const sigma = Math.max(4, sorted[Math.floor(sorted.length * 0.75)] || 1);
    for (const i of wanted) {
      const [x, y] = [i % w, (i / w) | 0];
      const s = near[i];
      const [sx, sy] = [s % w, (s / w) | 0];
      const f = Math.exp(-cost[i] / (2 * sigma)) + 1e-6;
      for (let v = -P; v <= P; v++) {
        const ty = y + v;
        if (ty < 0 || ty >= h) continue;
        for (let u = -P; u <= P; u++) {
          const tx = x + u;
          if (tx < 0 || tx >= w) continue;
          const o = ty * w + tx;
          if (!hole[o]) continue;
          const b = ((sy + v) * w + sx + u) * 3;
          const q = f * (1 - (Math.abs(u) + Math.abs(v)) / (4 * P));
          next[o * 3] += c[b] * q;
          next[o * 3 + 1] += c[b + 1] * q;
          next[o * 3 + 2] += c[b + 2] * q;
          weight[o] += q;
        }
      }
    }
    let moved = 0;
    let holes = 0;
    for (let i = 0; i < n; i++) {
      if (!hole[i] || !weight[i]) continue;
      for (let z = 0; z < 3; z++) {
        const v = next[i * 3 + z] / weight[i];
        moved += Math.abs(v - c[i * 3 + z]);
        c[i * 3 + z] = v;
      }
      holes += 3;
    }
    report?.((round + 1) / rounds);
    if (moved / Math.max(1, holes) < 0.25) break;
  }
  // At the end each pixel takes one place's own colour, so that nothing is blurred.
  return near;
}

/** The hole's box with enough around it to copy from. */
export function around(mask: { width: number; height: number; data: Uint8ClampedArray }, box: Rect): Rect {
  const by = Math.max(64, Math.round(Math.max(box.w, box.h) * 0.9));
  const x = Math.max(0, box.x - by);
  const y = Math.max(0, box.y - by);
  return rect(x, y, Math.min(mask.width, box.x + box.w + by) - x, Math.min(mask.height, box.y + box.h + by) - y);
}

/** `mask`: 255 where the picture is to be made up. Gives RGBA of the same size. */
export function inpaint(rgba: Uint8ClampedArray, mask: Uint8ClampedArray, w: number, h: number, report?: (part: number) => void, seed = 7): Uint8ClampedArray {
  const dice = random(seed);
  const base: Level = { w, h, c: new Float32Array(w * h * 3), hole: new Uint8Array(w * h) };
  for (let i = 0; i < w * h; i++) {
    base.hole[i] = mask[i] > 0 || rgba[i * 4 + 3] === 0 ? 1 : 0;
    for (let z = 0; z < 3; z++) base.c[i * 3 + z] = rgba[i * 4 + z];
  }
  const levels = [base];
  while (Math.min(levels[levels.length - 1].w, levels[levels.length - 1].h) > 40 && levels.length < 8) {
    const next = half(levels[levels.length - 1]);
    if (next.hole.every((v) => v)) break;
    levels.push(next);
  }
  let near: Int32Array | null = null;
  let below: Level | null = null;
  const all = levels.reduce((n, l) => n + l.w * l.h, 0);
  let done = 0;
  for (let i = levels.length - 1; i >= 0; i--) {
    const l = levels[i];
    let from: Int32Array | null = null;
    if (!below || !near) smoothInside(l);
    else {
      from = new Int32Array(l.w * l.h).fill(-1);
      for (let y = 0; y < l.h; y++)
        for (let x = 0; x < l.w; x++) {
          const [bx, by] = [Math.min(below.w - 1, x >> 1), Math.min(below.h - 1, y >> 1)];
          const s = near[by * below.w + bx];
          if (s >= 0) {
            const [sx, sy] = [(s % below.w) * 2 + (x & 1), ((s / below.w) | 0) * 2 + (y & 1)];
            if (sx < l.w && sy < l.h) from[y * l.w + x] = sy * l.w + sx;
          }
          const o = y * l.w + x;
          if (l.hole[o]) {
            const s2 = from[o];
            const src = s2 >= 0 && !l.hole[s2] ? s2 : -1;
            for (let z = 0; z < 3; z++) l.c[o * 3 + z] = src >= 0 ? l.c[src * 3 + z] : below.c[(by * below.w + bx) * 3 + z];
          }
        }
    }
    const part = (l.w * l.h) / all;
    near = complete(l, from, i === 0 ? 3 : i === levels.length - 1 ? 14 : 6, dice, (p) => report?.(done + part * p));
    done += part;
    below = l;
  }
  const out = rgba.slice();
  for (let i = 0; i < w * h; i++) {
    if (!base.hole[i]) continue;
    for (let z = 0; z < 3; z++) out[i * 4 + z] = base.c[i * 3 + z];
    out[i * 4 + 3] = 255;
  }
  return out;
}
