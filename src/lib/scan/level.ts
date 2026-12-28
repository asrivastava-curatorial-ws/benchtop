/** What the lines of writing tell: whether the page stands straight, and whether it was bent. */
import { type Blob4, clamp, type Grey, inkOf, things } from './pix';
import type { Bend } from './warp';

/** By how many degrees the page has to be turned to the right to stand straight; `sure` is 0 when nothing tells. */
export function leaning(g: Grey): { degrees: number; sure: number } {
  const ink = inkOf(g, Math.max(6, Math.round(g.w / 60)));
  const { list } = things(ink, g.w, g.h);
  // Letters alone: pictures, frames and dust tell nothing.
  const letters = list.filter((b) => b.y1 - b.y0 >= 3 && b.y1 - b.y0 < g.h / 14 && b.x1 - b.x0 < g.w / 6 && b.n >= 6);
  if (letters.length < 20) return { degrees: 0, sure: 0 };
  const points = letters.map((b) => [(b.x0 + b.x1) / 2 - g.w / 2, b.y1 - g.h / 2, Math.min(40, b.x1 - b.x0)] as const);
  const far = Math.ceil(Math.hypot(g.w, g.h) / 2) + 2;
  /** Feet of letters that stand in rows fall into few places. */
  const order = (degrees: number): number => {
    const t = Math.tan((degrees * Math.PI) / 180);
    const c = Math.cos((degrees * Math.PI) / 180);
    const rows = new Float32Array(far * 2 + 2);
    for (const [x, y, n] of points) {
      const r = (y + x * t) * c + far;
      const i = Math.floor(r);
      if (i < 0 || i + 1 >= rows.length) continue;
      rows[i] += n * (1 - (r - i));
      rows[i + 1] += n * (r - i);
    }
    let sum = 0;
    for (const v of rows) sum += v * v;
    return sum;
  };
  let [best, most] = [0, order(0)];
  const plain: number[] = [];
  for (let d = -20; d <= 20; d += 0.5) {
    const v = order(d);
    plain.push(v);
    if (v > most) [best, most] = [d, v];
  }
  for (let step = 0.25; step > 0.02; step /= 2)
    for (const d of [best - step, best + step]) {
      const v = order(d);
      if (v > most) [best, most] = [d, v];
    }
  plain.sort((a, b) => a - b);
  const usual = plain[Math.floor(plain.length / 2)];
  // The order function turns the points by +d to make them level: so has the page to be turned.
  return { degrees: best, sure: clamp((most / Math.max(1, usual) - 1.15) / 1.5, 0, 1) };
}

/** Letters that follow each other, as chains from left to right. */
function rowsOf(list: readonly Blob4[], w: number): { rows: Blob4[][]; tall: number } {
  const all = list.filter((b) => b.y1 - b.y0 >= 4 && b.n >= 8 && b.x1 - b.x0 < w / 4);
  const heights = all.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
  const tall = heights[Math.floor(heights.length * 0.6)] ?? 10;
  const letters = all.filter((b) => b.y1 - b.y0 > tall * 0.35 && b.y1 - b.y0 < tall * 2.6).sort((a, b) => a.x0 - b.x0);
  const rows: Blob4[][] = [];
  for (const b of letters) {
    let [best, least] = [-1, Infinity];
    for (let i = 0; i < rows.length; i++) {
      const last = rows[i][rows[i].length - 1];
      const gap = b.x0 - last.x1;
      if (gap > tall * 2.6 || gap < -tall) continue;
      const over = Math.min(b.y1, last.y1) - Math.max(b.y0, last.y0);
      if (over < 0.4 * Math.min(b.y1 - b.y0, last.y1 - last.y0)) continue;
      const d = Math.max(0, gap) + Math.abs((b.y0 + b.y1) / 2 - (last.y0 + last.y1) / 2) * 2;
      if (d < least) [best, least] = [i, d];
    }
    if (best >= 0) rows[best].push(b);
    else rows.push([b]);
  }
  return { rows: rows.filter((r) => r.length >= 6 && r[r.length - 1].x1 - r[0].x0 > w * 0.16), tall };
}

/** Solves a small set of equations; the matrix is changed. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(a[j][i]) > Math.abs(a[p][i])) p = j;
    [a[i], a[p]] = [a[p], a[i]];
    [b[i], b[p]] = [b[p], b[i]];
    const d = a[i][i] || 1e-12;
    for (let j = i + 1; j < n; j++) {
      const f = a[j][i] / d;
      if (!f) continue;
      for (let k = i; k < n; k++) a[j][k] -= f * a[i][k];
      b[j] -= f * b[i];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= a[i][k] * x[k];
    x[i] = s / (a[i][i] || 1e-12);
  }
  return x;
}

/**
 * How the page is bent, from its lines of writing: each line was straight once.  Every line gets a height
 * of its own, and one smooth sheet has to bring all of its letters there.
 */
export function bending(g: Grey): { bend: Bend; before: number; after: number } | null {
  const ink = inkOf(g, Math.max(8, Math.round(g.w / 50)));
  const { rows, tall } = rowsOf(things(ink, g.w, g.h).list, g.w);
  if (rows.length < 4) return null;
  // The middle of the letters between their usual top and foot: long and short letters are evened out.
  let points = rows.flatMap((r, line) => {
    const out: { x: number; y: number; line: number }[] = [];
    for (let i = 0; i < r.length; i++) {
      const near = r.slice(Math.max(0, i - 3), i + 4);
      const top = near.map((b) => b.y0).sort((a, b) => a - b)[near.length >> 1];
      const foot = near.map((b) => b.y1).sort((a, b) => a - b)[near.length >> 1];
      out.push({ x: ((r[i].x0 + r[i].x1) / g.w - 1) * 1, y: ((top + foot) / 2 / g.h) * 2 - 1, line });
    }
    return out;
  });
  const TERMS = 12;
  const terms = (x: number, y: number): number[] => {
    const out: number[] = [];
    let px = 1;
    for (let j = 0; j < 4; j++) {
      px *= x;
      out.push(px, px * y, px * y * y);
    }
    return out;
  };
  let c: number[] = [];
  let heights: number[] = [];
  const off = (p: { x: number; y: number; line: number }) => p.y + terms(p.x, p.y).reduce((s, t, i) => s + t * c[i], 0) - heights[p.line];
  for (let turn = 0; turn < 3; turn++) {
    const n = TERMS + rows.length;
    const a = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(n).fill(0);
    for (const p of points) {
      const t = terms(p.x, p.y);
      // Σ c·t − height = −y
      for (let i = 0; i < TERMS; i++) {
        for (let j = 0; j < TERMS; j++) a[i][j] += t[i] * t[j];
        a[i][TERMS + p.line] -= t[i];
        a[TERMS + p.line][i] -= t[i];
        b[i] -= t[i] * p.y;
      }
      a[TERMS + p.line][TERMS + p.line] += 1;
      b[TERMS + p.line] += p.y;
    }
    // A sheet of paper is smooth: large numbers have to be worth it.
    for (let i = 0; i < TERMS; i++) a[i][i] += points.length * 1e-4 * (1 + Math.floor(i / 3));
    for (let i = TERMS; i < n; i++) a[i][i] += 1e-6;
    const x = solve(a, b);
    c = x.slice(0, TERMS);
    heights = x.slice(TERMS);
    const spread = Math.sqrt(points.reduce((s, p) => s + off(p) ** 2, 0) / points.length);
    points = points.filter((p) => Math.abs(off(p)) < Math.max(spread * 2.5, 0.002));
  }
  // How far the letters of a line lie from a straight level line, in letters' heights: before and after.
  const spreadOf = (at: (p: { x: number; y: number; line: number }) => number) => {
    const sums = new Map<number, { n: number; s: number; q: number }>();
    for (const p of points) {
      const e = sums.get(p.line) ?? { n: 0, s: 0, q: 0 };
      const v = at(p);
      e.n++;
      e.s += v;
      e.q += v * v;
      sums.set(p.line, e);
    }
    let [q, n] = [0, 0];
    for (const e of sums.values()) {
      q += e.q - (e.s * e.s) / e.n;
      n += e.n;
    }
    return (Math.sqrt(Math.max(0, q) / Math.max(1, n)) * (g.h / 2)) / Math.max(1, tall);
  };
  const before = spreadOf((p) => p.y);
  const after = spreadOf((p) => p.y + terms(p.x, p.y).reduce((s, t, i) => s + t * c[i], 0));
  if (before < 0.12 || after > before * 0.75) return null;
  // Places of the page run from 0 to 1, so half of it.
  return { bend: { c: c.map((v) => v / 2) }, before, after };
}

/** Where a book lies open: the darkest, emptiest stripe near the middle, as a part of the width; null for a single page. */
export function gutter(g: Grey): number | null {
  if (g.w < g.h * 1.1) return null;
  const { w, h, data } = g;
  const ink = inkOf(g, Math.max(6, Math.round(w / 90)));
  const [dark, busy] = [new Float32Array(w), new Float32Array(w)];
  for (let y = Math.floor(h * 0.08); y < h * 0.92; y++)
    for (let x = 0; x < w; x++) {
      dark[x] += 255 - data[y * w + x];
      busy[x] += ink[y * w + x];
    }
  const [from, to] = [Math.floor(w * 0.36), Math.ceil(w * 0.64)];
  const r = Math.max(2, Math.round(w * 0.008));
  let [best, most] = [0, -Infinity];
  const mean = (a: Float32Array, x: number, d: number) => {
    let s = 0;
    for (let i = -d; i <= d; i++) s += a[clamp(x + i, 0, w - 1)];
    return s / (2 * d + 1);
  };
  for (let x = from; x < to; x++) {
    // Little writing for some width, a shadow in the fold, and near to the middle.
    const v = -mean(busy, x, r * 2) * 6 + (mean(dark, x, 1) - mean(dark, x, r * 6)) * 0.02 - Math.abs(x / w - 0.5) * h * 0.25;
    if (v > most) [best, most] = [x, v];
  }
  return best / w;
}
