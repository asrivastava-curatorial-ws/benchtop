/** Curves through points: least-squares fitting with corners kept (after P. J. Schneider, "Graphics Gems", 1990), and the outlines of ink in a picture. */
import type { PathNode, Pt, SubPath } from '../vector';

type V = [number, number];
const sub = (a: Pt, b: Pt): V => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
const unit = (a: Pt): V => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
type Cubic = [Pt, Pt, Pt, Pt];
const at = (c: Cubic, t: number): V => {
  const u = 1 - t;
  const [a, b, d, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]];
};

function lengths(p: readonly Pt[]): number[] {
  const u = [0];
  for (let i = 1; i < p.length; i++) u.push(u[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const all = u[u.length - 1] || 1;
  return u.map((x) => x / all);
}
/** One curve through the points, leaving and coming in along the given directions. */
function best(p: readonly Pt[], u: readonly number[], t1: Pt, t2: Pt): Cubic {
  const [first, last] = [p[0], p[p.length - 1]];
  let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    const t = u[i];
    const m = 1 - t;
    const [b0, b1, b2, b3] = [m * m * m, 3 * t * m * m, 3 * t * t * m, t * t * t];
    const a1: V = [t1[0] * b1, t1[1] * b1];
    const a2: V = [t2[0] * b2, t2[1] * b2];
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    const rest: V = [p[i][0] - (first[0] * (b0 + b1) + last[0] * (b2 + b3)), p[i][1] - (first[1] * (b0 + b1) + last[1] * (b2 + b3))];
    x0 += dot(a1, rest);
    x1 += dot(a2, rest);
  }
  const det = c00 * c11 - c01 * c01;
  const long = Math.hypot(last[0] - first[0], last[1] - first[1]);
  let l1 = Math.abs(det) < 1e-12 ? 0 : (x0 * c11 - x1 * c01) / det;
  let l2 = Math.abs(det) < 1e-12 ? 0 : (c00 * x1 - c01 * x0) / det;
  // A handle that would point backwards, or be far too long, says that the points do not tell enough.
  if (l1 < long * 1e-3 || l2 < long * 1e-3 || l1 > long * 3 || l2 > long * 3) [l1, l2] = [long / 3, long / 3];
  return [first, add(first, t1, l1), add(last, t2, l2), last];
}
function worst(p: readonly Pt[], c: Cubic, u: readonly number[]): { off: number; at: number } {
  let [off, k] = [0, p.length >> 1];
  for (let i = 1; i < p.length - 1; i++) {
    const q = at(c, u[i]);
    const d = (q[0] - p[i][0]) ** 2 + (q[1] - p[i][1]) ** 2;
    if (d > off) [off, k] = [d, i];
  }
  return { off: Math.sqrt(off), at: k };
}
/** Moves every parameter to where the curve is nearest to its point (one step of Newton). */
function nearer(p: readonly Pt[], c: Cubic, u: readonly number[]): number[] {
  const d1 = [0, 1, 2].map((i): V => [3 * (c[i + 1][0] - c[i][0]), 3 * (c[i + 1][1] - c[i][1])]);
  const d2 = [0, 1].map((i): V => [2 * (d1[i + 1][0] - d1[i][0]), 2 * (d1[i + 1][1] - d1[i][1])]);
  return u.map((t, i) => {
    const m = 1 - t;
    const q = at(c, t);
    const a: V = [m * m * d1[0][0] + 2 * m * t * d1[1][0] + t * t * d1[2][0], m * m * d1[0][1] + 2 * m * t * d1[1][1] + t * t * d1[2][1]];
    const b: V = [m * d2[0][0] + t * d2[1][0], m * d2[0][1] + t * d2[1][1]];
    const e = sub(q, p[i]);
    const low = dot(a, a) + dot(e, b);
    return Math.abs(low) < 1e-12 ? t : Math.min(1, Math.max(0, t - dot(e, a) / low));
  });
}
function direction(p: readonly Pt[], from: number, step: 1 | -1, reach: number): V {
  // Not the next point alone: that would follow the noise.
  let i = from + step;
  while (i + step >= 0 && i + step < p.length && Math.hypot(p[i][0] - p[from][0], p[i][1] - p[from][1]) < reach) i += step;
  return unit(sub(p[i], p[from]));
}
function pieces(p: readonly Pt[], t1: Pt, t2: Pt, off: number, reach: number, out: Cubic[], deep = 0): void {
  if (p.length < 2) return;
  if (p.length === 2) {
    const long = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) / 3;
    out.push([p[0], add(p[0], t1, long), add(p[1], t2, long), p[1]]);
    return;
  }
  let u = lengths(p);
  let c = best(p, u, t1, t2);
  let w = worst(p, c, u);
  if (w.off > off && w.off < off * 6)
    for (let i = 0; i < 12 && w.off > off; i++) {
      const next = nearer(p, c, u);
      const c2 = best(p, next, t1, t2);
      const w2 = worst(p, c2, next);
      if (w2.off > w.off * 0.995) break;
      [u, c, w] = [next, c2, w2];
    }
  if (w.off <= off || deep > 24) {
    out.push(c);
    return;
  }
  const k = Math.min(p.length - 2, Math.max(1, w.at));
  const [a, b] = [direction(p, k, -1, reach), direction(p, k, 1, reach)];
  let m = unit(sub(a, b));
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) m = [-a[1], a[0]];
  pieces(p.slice(0, k + 1), t1, m, off, reach, out, deep + 1);
  pieces(p.slice(k), [-m[0], -m[1]], t2, off, reach, out, deep + 1);
}

/** Sharp turns of a line of points: their places in the list. */
export function cornersOf(p: readonly Pt[], closed: boolean, reach: number, degrees = 42): number[] {
  const n = p.length;
  const turn = p.map((_, i) => {
    if (!closed && (i === 0 || i === n - 1)) return 0;
    const walk = (step: 1 | -1): V => {
      let k = i;
      let gone = 0;
      for (let j = 0; j < n; j++) {
        const next = k + step;
        if (!closed && (next < 0 || next >= n)) break;
        const q = ((next % n) + n) % n;
        gone += Math.hypot(p[q][0] - p[((k % n) + n) % n][0], p[q][1] - p[((k % n) + n) % n][1]);
        k = next;
        if (gone >= reach) break;
      }
      return unit(sub(p[((k % n) + n) % n], p[i]));
    };
    const [a, b] = [walk(-1), walk(1)];
    return 180 - (Math.acos(Math.min(1, Math.max(-1, dot(a, b)))) * 180) / Math.PI;
  });
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] < degrees) continue;
    // The sharpest place in its neighbourhood stands for all of them.
    let top = true;
    let gone = 0;
    for (const step of [1, -1] as const) {
      gone = 0;
      for (let k = 1; k < n && gone < reach * 1.2; k++) {
        const j = i + step * k;
        if (!closed && (j < 0 || j >= n)) break;
        const q = ((j % n) + n) % n;
        const w = (((j - step) % n) + n) % n;
        gone += Math.hypot(p[q][0] - p[w][0], p[q][1] - p[w][1]);
        if (gone >= reach * 1.2) break;
        if (turn[q] > turn[i] || (turn[q] === turn[i] && q < i)) top = false;
      }
    }
    if (top) out.push(i);
  }
  return out;
}

export interface FitChoice {
  /** How far the curve may be from a point. */
  readonly off: number;
  /** How far one looks along the line for its direction. */
  readonly reach: number;
  /** A sharper turn than this is a corner. */
  readonly corner?: number;
}
/** Curves through a line of points. */
export function fitted(points: readonly Pt[], closed: boolean, c: FitChoice): SubPath {
  const p = points.filter((q, i) => !i || Math.hypot(q[0] - points[i - 1][0], q[1] - points[i - 1][1]) > 1e-6);
  if (closed && p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-6) p.pop();
  if (p.length < 3) return { closed: false, nodes: p.map(([x, y]) => ({ x, y, smooth: false })) };
  const corners = cornersOf(p, closed, c.reach, c.corner ?? 42);
  const list: Cubic[] = [];
  const run = (q: readonly Pt[], from?: V, to?: V) => {
    // A straight stretch stays a line.
    const [a, b] = [q[0], q[q.length - 1]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long > 0 && q.every((x) => Math.abs((b[0] - a[0]) * (x[1] - a[1]) - (b[1] - a[1]) * (x[0] - a[0])) / long <= c.off * 0.75)) {
      list.push([a, a, b, b]);
      return;
    }
    pieces(q, from ?? direction(q, 0, 1, c.reach), to ?? direction(q, q.length - 1, -1, c.reach), c.off, c.reach, list);
  };
  if (!closed) {
    const cuts = [0, ...corners, p.length - 1];
    for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i + 1] > cuts[i]) run(p.slice(cuts[i], cuts[i + 1] + 1));
  } else if (corners.length) {
    for (let i = 0; i < corners.length; i++) {
      const [a, b] = [corners[i], corners[(i + 1) % corners.length]];
      const q = b > a ? p.slice(a, b + 1) : [...p.slice(a), ...p.slice(0, b + 1)];
      if (corners.length === 1) run([...p.slice(a), ...p.slice(0, a + 1)]);
      else run(q);
    }
  } else {
    // A round shape without corners begins at its lowest point, and is smooth there too.
    let k = 0;
    for (let i = 1; i < p.length; i++) if (p[i][1] < p[k][1]) k = i;
    const q = [...p.slice(k), ...p.slice(0, k + 1)];
    const across = unit(sub(direction([...p.slice(k), ...p.slice(0, k)], 0, 1, c.reach), direction([...p.slice(k + 1), ...p.slice(0, k + 1)], p.length - 1, -1, c.reach)));
    run(q, across, [-across[0], -across[1]]);
  }
  const nodes: PathNode[] = [];
  const same = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
  list.forEach((s, i) => {
    const before = i ? list[i - 1] : closed ? list[list.length - 1] : undefined;
    const hin = before && !same(before[2], before[3]) ? before[2] : undefined;
    const hout = !same(s[1], s[0]) ? s[1] : undefined;
    nodes.push(node(s[0], hin, hout));
  });
  if (!closed) {
    const last = list[list.length - 1];
    nodes.push(node(last[3], same(last[2], last[3]) ? undefined : last[2], undefined));
  }
  return { closed, nodes };
}
function node(p: Pt, hin: Pt | undefined, hout: Pt | undefined): PathNode {
  let smooth = false;
  if (hin && hout) {
    const [a, b] = [unit(sub(p, hin)), unit(sub(hout, p))];
    smooth = dot(a, b) > 0.9998;
  }
  return { x: p[0], y: p[1], ...(hin ? { hin } : {}), ...(hout ? { hout } : {}), smooth };
}

/* ----------------------------------------------------------------- ink in a picture -- */

/**
 * The outlines of the dark parts of a picture (marching squares on its greys, so between the pixels too).
 * `ink` holds 0 for paper to 1 for ink.  Outer lines run one way, holes the other.
 */
export function outlines(ink: ArrayLike<number>, w: number, h: number, level = 0.5): Pt[][] {
  // A border of paper closes everything that touches the edge.
  const v = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : ink[y * w + x]);
  // For every crossing of a grid line: where it goes on.
  const next = new Map<number, number>();
  const where = new Map<number, Pt>();
  const W = w + 2;
  const key = (x: number, y: number, up: boolean) => ((y + 1) * W + (x + 1)) * 2 + (up ? 1 : 0);
  const cross = (x: number, y: number, up: boolean): number => {
    const k = key(x, y, up);
    if (!where.has(k)) {
      const [a, b] = [v(x, y), up ? v(x, y + 1) : v(x + 1, y)];
      const t = (level - a) / (b - a || 1e-9);
      where.set(k, up ? [x + 0.5, y + 0.5 + t] : [x + 0.5 + t, y + 0.5]);
    }
    return k;
  };
  for (let y = -1; y < h; y++)
    for (let x = -1; x < w; x++) {
      const [a, b, c, d] = [v(x, y) >= level, v(x + 1, y) >= level, v(x + 1, y + 1) >= level, v(x, y + 1) >= level];
      const kind = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (d ? 1 : 0);
      if (!kind || kind === 15) continue;
      const [top, right, foot, left] = [() => cross(x, y, false), () => cross(x + 1, y, true), () => cross(x, y + 1, false), () => cross(x, y, true)];
      // Ink lies to the left of the way.
      const go = (p: number, q: number) => next.set(p, q);
      switch (kind) {
        case 1:
          go(foot(), left());
          break;
        case 2:
          go(right(), foot());
          break;
        case 3:
          go(right(), left());
          break;
        case 4:
          go(top(), right());
          break;
        case 5: {
          const middle = (v(x, y) + v(x + 1, y) + v(x + 1, y + 1) + v(x, y + 1)) / 4 >= level;
          if (middle) {
            go(top(), left());
            go(foot(), right());
          } else {
            go(top(), right());
            go(foot(), left());
          }
          break;
        }
        case 6:
          go(top(), foot());
          break;
        case 7:
          go(top(), left());
          break;
        case 8:
          go(left(), top());
          break;
        case 9:
          go(foot(), top());
          break;
        case 10: {
          const middle = (v(x, y) + v(x + 1, y) + v(x + 1, y + 1) + v(x, y + 1)) / 4 >= level;
          if (middle) {
            go(right(), top());
            go(left(), foot());
          } else {
            go(left(), top());
            go(right(), foot());
          }
          break;
        }
        case 11:
          go(right(), top());
          break;
        case 12:
          go(left(), right());
          break;
        case 13:
          go(foot(), right());
          break;
        case 14:
          go(left(), foot());
          break;
        default:
      }
    }
  const out: Pt[][] = [];
  for (const start of [...next.keys()]) {
    if (!next.has(start)) continue;
    const line: Pt[] = [];
    let k: number | undefined = start;
    while (k !== undefined && next.has(k)) {
      line.push(where.get(k) as Pt);
      const n: number | undefined = next.get(k);
      next.delete(k);
      k = n;
    }
    if (line.length > 2) out.push(line);
  }
  return out;
}
/** Evens a closed line of points without moving it: noise of single pixels goes. */
export function evened(p: readonly Pt[], times = 2): Pt[] {
  let q = p.map((x): V => [x[0], x[1]]);
  const n = q.length;
  if (n < 8) return q;
  const pass = (k: number) => {
    q = q.map((x, i) => {
      const [a, b] = [q[(i - 1 + n) % n], q[(i + 1) % n]];
      return [x[0] + k * ((a[0] + b[0]) / 2 - x[0]), x[1] + k * ((a[1] + b[1]) / 2 - x[1])];
    });
  };
  // Shrinking and growing in turn keeps the size (Taubin).
  for (let i = 0; i < times; i++) {
    pass(0.5);
    pass(-0.53);
  }
  return q;
}
