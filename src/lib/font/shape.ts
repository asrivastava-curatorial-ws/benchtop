/** What is done to the outlines of a letter: directions, extremes, thickness, mending. */
import { boundsOf, flatten, type Matrix, type PathNode, type Pt, pointOn, type SubPath, segmentsOf, splitSegment, transformPaths } from '../vector';
import { mergedPaths } from '../vector-boolean';
import { fitted } from './fit';

/** Twice the area would do; positive runs against the clock (y goes up), as outer lines do here. */
export function areaOf(path: SubPath): number {
  const p = flatten(path, 1);
  let a = 0;
  for (let i = 0, k = p.length - 1; i < p.length; k = i++) a += p[k][0] * p[i][1] - p[i][0] * p[k][1];
  return a / 2;
}
export function reversed(path: SubPath): SubPath {
  const nodes = path.nodes.map((n): PathNode => ({ x: n.x, y: n.y, smooth: n.smooth, ...(n.hout ? { hin: n.hout } : {}), ...(n.hin ? { hout: n.hin } : {}) }));
  nodes.reverse();
  // The first point stays the first.
  if (path.closed) nodes.unshift(nodes.pop() as PathNode);
  return { ...path, nodes };
}
export function inside(path: SubPath, x: number, y: number): boolean {
  const p = flatten(path, 1);
  let on = false;
  for (let i = 0, k = p.length - 1; i < p.length; k = i++) if (p[i][1] > y !== p[k][1] > y && x < ((p[k][0] - p[i][0]) * (y - p[i][1])) / (p[k][1] - p[i][1]) + p[i][0]) on = !on;
  return on;
}
/** Whether a place is ink: what counts is how often the lines go round it. */
export function filled(paths: readonly SubPath[], x: number, y: number): boolean {
  let n = 0;
  for (const path of paths) {
    const p = flatten(path, 1);
    for (let i = 0, k = p.length - 1; i < p.length; k = i++) {
      const [a, b] = [p[k], p[i]];
      if (a[1] <= y === b[1] <= y) continue;
      const cx = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      if (cx > x) n += b[1] > a[1] ? 1 : -1;
    }
  }
  return n !== 0;
}
/** Outer lines against the clock, holes with it, holes in holes against it again. */
export function directed(paths: readonly SubPath[]): SubPath[] {
  return paths.map((path, i) => {
    if (!path.closed || path.nodes.length < 2) return path;
    // It lies in another line when all of its points do; two that only cross are both ink.
    const deep = paths.filter((o, k) => k !== i && o.closed && path.nodes.every((n) => inside(o, n.x + 0.013, n.y + 0.017)) && Math.abs(areaOf(o)) > Math.abs(areaOf(path))).length;
    return areaOf(path) > 0 === (deep % 2 === 0) ? path : reversed(path);
  });
}
const roots = (a: number, b: number, c: number): number[] => {
  if (Math.abs(a) < 1e-9) return Math.abs(b) < 1e-9 ? [] : [-c / b];
  const d = b * b - 4 * a * c;
  if (d < 0) return [];
  const s = Math.sqrt(d);
  return [(-b + s) / (2 * a), (-b - s) / (2 * a)];
};
/** Where a curve is farthest left, right, up and down between its ends. */
export function extremesOf(s: { p0: Pt; c1: Pt; c2: Pt; p3: Pt; line: boolean }): number[] {
  if (s.line) return [];
  const out = new Set<number>();
  for (const k of [0, 1] as const) {
    const [a, b, c, d] = [s.p0[k], s.c1[k], s.c2[k], s.p3[k]];
    for (const t of roots(-a + 3 * b - 3 * c + d, 2 * (a - 2 * b + c), b - a)) if (t > 0.02 && t < 0.98) out.add(Math.round(t * 1e6) / 1e6);
  }
  return [...out].sort((x, y) => x - y);
}
export function withExtremes(path: SubPath): SubPath {
  let p = path;
  for (let i = 0; i < p.nodes.length + 1; i++) {
    const s = segmentsOf(p).find((x) => x.index === i);
    const t = s && extremesOf(s)[0];
    if (t === undefined) continue;
    p = splitSegment(p, i, t);
    // Its handles lie exactly level or upright.
    p = {
      ...p,
      nodes: p.nodes.map((n, k) => {
        if (k !== i + 1 || !n.hin || !n.hout) return n;
        const level = Math.abs(n.hin[1] - n.hout[1]) < Math.abs(n.hin[0] - n.hout[0]);
        return level ? { ...n, hin: [n.hin[0], n.y], hout: [n.hout[0], n.y] } : { ...n, hin: [n.x, n.hin[1]], hout: [n.x, n.hout[1]] };
      }),
    };
  }
  return p;
}
export const rounded = (path: SubPath, step = 1): SubPath => {
  const r = (v: number) => Math.round(v / step) * step;
  const q = (p: Pt): Pt => [r(p[0]), r(p[1])];
  return { ...path, nodes: path.nodes.map((n) => ({ ...n, x: r(n.x), y: r(n.y), ...(n.hin ? { hin: q(n.hin) } : {}), ...(n.hout ? { hout: q(n.hout) } : {}) })) };
};
/** Fewer points for the same shape: smooth stretches are drawn anew. */
export function simpler(path: SubPath, off: number): SubPath {
  if (path.nodes.length < 3) return path;
  const n = path.nodes.length;
  const corner = (i: number): boolean => {
    const x = path.nodes[i];
    if (!x.hin && !x.hout) return true;
    if (x.smooth) return false;
    const before = x.hin ?? ([path.nodes[(i - 1 + n) % n].x, path.nodes[(i - 1 + n) % n].y] as Pt);
    const after = x.hout ?? ([path.nodes[(i + 1) % n].x, path.nodes[(i + 1) % n].y] as Pt);
    const [a, b] = [Math.atan2(x.y - before[1], x.x - before[0]), Math.atan2(after[1] - x.y, after[0] - x.x)];
    const turn = Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180);
    return turn > 12;
  };
  const cuts = path.nodes.flatMap((_, i) => (corner(i) || (!path.closed && (i === 0 || i === n - 1)) ? [i] : []));
  const segments = segmentsOf(path);
  const along = (from: number, count: number): Pt[] => {
    const out: Pt[] = [];
    for (let k = 0; k < count; k++) {
      const s = segments[(from + k) % segments.length];
      const steps = s.line ? 1 : 14;
      for (let q = out.length ? 1 : 0; q <= steps; q++) out.push(pointOn(s, q / steps));
    }
    return out;
  };
  const box = boundsOf([path]);
  const choice = { off, reach: Math.max(4, Math.min(box?.w ?? 100, box?.h ?? 100) * 0.06), corner: 180 };
  if (!cuts.length) {
    const round = fitted(along(0, segments.length), true, choice);
    return round.nodes.length < n ? round : path;
  }
  const nodes: PathNode[] = [];
  const put = (a: PathNode[]) => {
    // The end of one stretch is the beginning of the next.
    const last = nodes[nodes.length - 1];
    if (last) nodes[nodes.length - 1] = { ...last, ...(a[0].hout ? { hout: a[0].hout } : {}) };
    else nodes.push(a[0]);
    nodes.push(...a.slice(1));
  };
  const total = path.closed ? cuts.length : cuts.length - 1;
  for (let i = 0; i < total; i++) {
    const from = cuts[i];
    const count = (((cuts[(i + 1) % cuts.length] - from) % n) + n) % n || n;
    const old: PathNode[] = Array.from({ length: count + 1 }, (_, k) => path.nodes[(from + k) % n]);
    const ends = old.map((x, k) => ({ x: x.x, y: x.y, smooth: x.smooth && k > 0 && k < count, ...(k > 0 && x.hin ? { hin: x.hin } : {}), ...(k < count && x.hout ? { hout: x.hout } : {}) }));
    if (count < 2) {
      put(ends);
      continue;
    }
    const f = fitted(along(from, count), false, choice);
    put(f.nodes.length < ends.length ? [...f.nodes] : ends);
  }
  if (path.closed) {
    const last = nodes.pop() as PathNode;
    nodes[0] = { ...nodes[0], ...(last.hin ? { hin: last.hin } : {}) };
  }
  return { ...path, nodes };
}
/** One outline around all the ink of a letter, for lines that overlap. */
export async function united(paths: readonly SubPath[]): Promise<SubPath[]> {
  const closed = paths.filter((p) => p.closed && p.nodes.length > 1);
  const open = paths.filter((p) => !p.closed);
  if (!closed.length) return [...paths];
  // A letter that runs the wrong way as a whole is turned first.
  const ink = closed.reduce((s, p) => s + areaOf(p), 0) < 0 ? closed.map(reversed) : closed;
  return [...directed(await mergedPaths(ink)), ...open];
}

/** Thicker (or thinner, below zero) by moving every point along the line's outside. */
export function thicker(paths: readonly SubPath[], by: number, upright = 1): SubPath[] {
  return paths.map((path) => {
    const n = path.nodes.length;
    if (!path.closed || n < 3) return path;
    const dir = (a: Pt, b: Pt): Pt | null => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return l < 1e-6 ? null : [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    };
    const segs = segmentsOf(path);
    const out = segs.map((s) => dir(s.p0, s.c1) ?? dir(s.p0, s.c2) ?? dir(s.p0, s.p3) ?? ([1, 0] as Pt));
    const come = segs.map((s) => dir(s.c2, s.p3) ?? dir(s.c1, s.p3) ?? dir(s.p0, s.p3) ?? ([1, 0] as Pt));
    // Ink lies to the left of the way, so the outside is to the right.
    const side = (d: Pt): Pt => [d[1], -d[0]];
    const shift = path.nodes.map((_, i): Pt => {
      const [a, b] = [side(come[(i - 1 + n) % n]), side(out[i])];
      const c = a[0] * b[0] + a[1] * b[1];
      // At a sharp tip the point would run away: it is held back.
      const k = by / Math.max(0.35, 1 + c);
      return [(a[0] + b[0]) * k, (a[1] + b[1]) * k * upright];
    });
    const long = (i: number) => {
      const s = segs[i];
      const [a, b] = [shift[i], shift[(i + 1) % n]];
      const before = Math.hypot(s.p3[0] - s.p0[0], s.p3[1] - s.p0[1]);
      const after = Math.hypot(s.p3[0] + b[0] - s.p0[0] - a[0], s.p3[1] + b[1] - s.p0[1] - a[1]);
      return before > 1e-6 ? after / before : 1;
    };
    return {
      ...path,
      nodes: path.nodes.map((x, i) => {
        const [dx, dy] = shift[i];
        const [k0, k1] = [long((i - 1 + n) % n), long(i)];
        return {
          x: x.x + dx,
          y: x.y + dy,
          smooth: x.smooth,
          ...(x.hin ? { hin: [x.x + dx + (x.hin[0] - x.x) * k0, x.y + dy + (x.hin[1] - x.y) * k0] as Pt } : {}),
          ...(x.hout ? { hout: [x.x + dx + (x.hout[0] - x.x) * k1, x.y + dy + (x.hout[1] - x.y) * k1] as Pt } : {}),
        };
      }),
    };
  });
}
export const leaning = (degrees: number, about = 0): Matrix => {
  const t = Math.tan((degrees * Math.PI) / 180);
  return [1, 0, t, 1, -t * about, 0];
};
/** After a turn or a mirror the lines may run the wrong way round. */
export const moved = (paths: readonly SubPath[], m: Matrix): SubPath[] => {
  const out = transformPaths(paths, m);
  return m[0] * m[3] - m[1] * m[2] < 0 ? out.map(reversed) : out;
};
/** Pieces of the way across a height that are ink: from and to. */
export function spansAt(paths: readonly SubPath[], y: number): [number, number][] {
  const hits: { x: number; by: number }[] = [];
  for (const path of paths) {
    if (!path.closed) continue;
    const p = flatten(path, 0.5);
    for (let i = 0, k = p.length - 1; i < p.length; k = i++) {
      const [a, b] = [p[k], p[i]];
      if (a[1] <= y === b[1] <= y) continue;
      hits.push({ x: a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), by: b[1] > a[1] ? 1 : -1 });
    }
  }
  hits.sort((a, b) => a.x - b.x);
  const out: [number, number][] = [];
  let n = 0;
  let from = 0;
  for (const h of hits) {
    if (!n) from = h.x;
    n += h.by;
    if (!n && h.x > from) out.push([from, h.x]);
  }
  return out;
}
