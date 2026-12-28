/** Changes to the points of a letter.  A point is called by its line and its place in it: "0:3". */
import { apply, boundsOf, deleteNode, importSvg, type Matrix, nearestOn, type PathNode, type Pt, pathData, type SubPath, setNodeKind, splitSegment, transformPaths } from '../vector';
import { directed, reversed } from './shape';

export type Keys = ReadonlySet<string>;
type Paths = readonly SubPath[];
export const keyFor = (path: number, node: number): string => `${path}:${node}`;
export const placeOf = (key: string): [number, number] => key.split(':').map(Number) as [number, number];
const byPath = (keys: Iterable<string>): Map<number, number[]> => {
  const out = new Map<number, number[]>();
  for (const k of keys) {
    const [p, n] = placeOf(k);
    out.set(p, [...(out.get(p) ?? []), n]);
  }
  return out;
};
export const allKeys = (paths: Paths): string[] => paths.flatMap((p, i) => p.nodes.map((_, n) => keyFor(i, n)));
export const keysOfPath = (paths: Paths, i: number): string[] => paths[i]?.nodes.map((_, n) => keyFor(i, n)) ?? [];

const changed = (paths: Paths, keys: Keys, change: (n: PathNode, path: number, node: number) => PathNode): SubPath[] => {
  const of = byPath(keys);
  return paths.map((p, i) => {
    const mine = of.get(i);
    if (!mine) return p;
    const set = new Set(mine);
    return { ...p, nodes: p.nodes.map((n, k) => (set.has(k) ? change(n, i, k) : n)) };
  });
};
/** Moves, turns or stretches the chosen points with their handles; all of them when none is chosen. */
export function transformed(paths: Paths, keys: Keys, m: Matrix): SubPath[] {
  const go = (p: Pt): Pt => apply(m, p[0], p[1]);
  const out = changed(paths, keys.size ? keys : new Set(allKeys(paths)), (n) => {
    const [x, y] = go([n.x, n.y]);
    return { x, y, smooth: n.smooth, ...(n.hin ? { hin: go(n.hin) } : {}), ...(n.hout ? { hout: go(n.hout) } : {}) };
  });
  if (m[0] * m[3] - m[1] * m[2] >= 0) return out;
  // Mirrored lines run the other way; whole ones are turned back.
  return out.map((p, i) => (p.closed && (!keys.size || p.nodes.every((_, n) => keys.has(keyFor(i, n)))) ? reversed(p) : p));
}
export const moved = (paths: Paths, keys: Keys, dx: number, dy: number): SubPath[] => changed(paths, keys, (n) => shift(n, dx, dy));
const shift = (n: PathNode, dx: number, dy: number): PathNode => ({
  x: n.x + dx,
  y: n.y + dy,
  smooth: n.smooth,
  ...(n.hin ? { hin: [n.hin[0] + dx, n.hin[1] + dy] as Pt } : {}),
  ...(n.hout ? { hout: [n.hout[0] + dx, n.hout[1] + dy] as Pt } : {}),
});
/** The points without those chosen; a line that has fewer than two goes altogether. */
export function without(paths: Paths, keys: Keys): SubPath[] {
  const of = byPath(keys);
  return paths.flatMap((p, i): SubPath[] => {
    const mine = of.get(i);
    if (!mine) return [p];
    if (mine.length >= p.nodes.length - (p.closed ? 1 : 0)) return [];
    let q: SubPath | null = p;
    for (const n of [...mine].sort((a, b) => b - a)) q = q && deleteNode(q, n);
    return q ? [q] : [];
  });
}
/** A corner's handles go their own ways; a smooth point's lie on one line; a plain one has none. */
export function kinded(paths: Paths, keys: Keys, kind: 'corner' | 'smooth' | 'plain'): SubPath[] {
  const of = byPath(keys);
  return paths.map((p, i) => {
    const mine = of.get(i) ?? [];
    if (kind === 'corner') return { ...p, nodes: p.nodes.map((x, k) => (mine.includes(k) ? { ...x, smooth: false } : x)) };
    let q: SubPath = p;
    for (const n of mine) q = kind === 'plain' ? setNodeKind(q, n, 'corner') : smoothed(q, n);
    return q;
  });
}
function smoothed(p: SubPath, i: number): SubPath {
  const n = p.nodes[i];
  if (!n.hin && !n.hout) return setNodeKind(p, i, 'smooth');
  const count = p.nodes.length;
  const beside = (k: number): Pt | undefined => {
    const q = p.closed ? p.nodes[(k + count) % count] : p.nodes[k];
    return q && [q.x, q.y];
  };
  const [from, to] = [n.hin ?? beside(i - 1), n.hout ?? beside(i + 1)];
  if (!from || !to) return { ...p, nodes: p.nodes.map((x, k) => (k === i ? { ...x, smooth: true } : x)) };
  const len = (q: Pt) => Math.hypot(q[0] - n.x, q[1] - n.y);
  const [a, b] = [len(from), len(to)];
  if (a < 1e-6 || b < 1e-6) return p;
  let [dx, dy] = [(n.x - from[0]) / a + (to[0] - n.x) / b, (n.y - from[1]) / a + (to[1] - n.y) / b];
  // Beside a straight stretch the curve follows it.
  if (!n.hin) [dx, dy] = [n.x - from[0], n.y - from[1]];
  else if (!n.hout) [dx, dy] = [to[0] - n.x, to[1] - n.y];
  const long = Math.hypot(dx, dy);
  if (long < 1e-6) return p;
  [dx, dy] = [dx / long, dy / long];
  const next: PathNode = { x: n.x, y: n.y, smooth: true, ...(n.hin ? { hin: [n.x - dx * a, n.y - dy * a] as Pt } : {}), ...(n.hout ? { hout: [n.x + dx * b, n.y + dy * b] as Pt } : {}) };
  return { ...p, nodes: p.nodes.map((x, k) => (k === i ? next : x)) };
}
/** Chosen points on one height, or one above the other. */
export function lined(paths: Paths, keys: Keys, axis: 'x' | 'y', where: 'low' | 'middle' | 'high'): SubPath[] {
  const all = [...keys].map(placeOf).flatMap(([p, n]) => paths[p]?.nodes[n]?.[axis] ?? []);
  if (all.length < 2) return [...paths];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const to = where === 'low' ? low : where === 'high' ? high : (low + high) / 2;
  return changed(paths, keys, (n) => shift(n, axis === 'x' ? to - n.x : 0, axis === 'y' ? to - n.y : 0));
}
/** Points in a box. */
export const keysIn = (paths: Paths, x0: number, y0: number, x1: number, y1: number): string[] =>
  paths.flatMap((p, i) => p.nodes.flatMap((n, k) => (n.x >= Math.min(x0, x1) && n.x <= Math.max(x0, x1) && n.y >= Math.min(y0, y1) && n.y <= Math.max(y0, y1) ? [keyFor(i, k)] : [])));

/** The nearest place on a line of the letter. */
export function nearest(paths: Paths, x: number, y: number): { path: number; index: number; t: number; distance: number; point: Pt } | null {
  let best: ReturnType<typeof nearest> = null;
  paths.forEach((p, i) => {
    const n = nearestOn(p, x, y);
    if (n && (!best || n.distance < best.distance)) best = { path: i, ...n };
  });
  return best;
}
/** A new point on a line, without changing its shape. */
export function withNode(paths: Paths, at: { path: number; index: number; t: number }): { paths: SubPath[]; key: string } {
  return { paths: paths.map((p, i) => (i === at.path ? splitSegment(p, at.index, at.t) : p)), key: keyFor(at.path, at.index + 1) };
}
/** Closes open lines with a chosen point; two that end in chosen points become one. */
export function joined(paths: Paths, keys: Keys): SubPath[] {
  const ends = [...keys].map(placeOf).filter(([p, n]) => paths[p] && !paths[p].closed && (n === 0 || n === paths[p].nodes.length - 1));
  const lines = [...new Set(ends.map(([p]) => p))];
  if (!lines.length) return [...paths];
  if (lines.length === 1) {
    const p = paths[lines[0]];
    const [a, b] = [p.nodes[0], p.nodes[p.nodes.length - 1]];
    // Ends on the same place become one point.
    const same = Math.hypot(a.x - b.x, a.y - b.y) < 2 && p.nodes.length > 2;
    const nodes = same ? [{ ...a, ...(b.hin ? { hin: b.hin } : {}) }, ...p.nodes.slice(1, -1)] : p.nodes;
    return paths.map((q, i) => (i === lines[0] ? { closed: true, nodes } : q));
  }
  const [i, k] = lines;
  const end = (p: number) => ends.filter(([q]) => q === p).map(([, n]) => n)[0];
  const a = end(i) === 0 ? reversed(paths[i]) : paths[i];
  const b = end(k) === 0 ? paths[k] : reversed(paths[k]);
  const [last, first] = [a.nodes[a.nodes.length - 1], b.nodes[0]];
  const same = Math.hypot(last.x - first.x, last.y - first.y) < 2;
  const nodes = same ? [...a.nodes.slice(0, -1), { ...last, ...(first.hout ? { hout: first.hout } : {}) }, ...b.nodes.slice(1)] : [...a.nodes, ...b.nodes];
  return paths.flatMap((p, q) => (q === i ? [{ closed: false, nodes }] : q === k ? [] : [p]));
}
/** Opens a closed line at a point: both ends stand there. */
export function openedAt(paths: Paths, key: string): SubPath[] {
  const [p, n] = placeOf(key);
  return paths.map((q, i) => {
    if (i !== p || !q.closed) return q;
    const turned = [...q.nodes.slice(n), ...q.nodes.slice(0, n)];
    const { hin, ...first } = turned[0];
    return { closed: false, nodes: [{ ...first, smooth: false }, ...turned.slice(1), { x: first.x, y: first.y, smooth: false, ...(hin ? { hin } : {}) }] };
  });
}
/** The point where a closed line begins. */
export const startingAt = (paths: Paths, key: string): SubPath[] => {
  const [p, n] = placeOf(key);
  return paths.map((q, i) => (i === p && q.closed ? { ...q, nodes: [...q.nodes.slice(n), ...q.nodes.slice(0, n)] } : q));
};
/** The box around the chosen points, or around everything. */
export function boxOf(paths: Paths, keys: Keys): { x: number; y: number; w: number; h: number } | null {
  if (!keys.size) return boundsOf(paths);
  const p = [...keys].map(placeOf).flatMap(([a, n]): Pt[] => (paths[a]?.nodes[n] ? [[paths[a].nodes[n].x, paths[a].nodes[n].y]] : []));
  if (!p.length) return null;
  const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])];
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Outlines of an SVG drawing, or of the text of one path, as tall as wanted and standing on the line. */
export function fromSvg(text: string, tall: number): SubPath[] {
  const source = /<svg[\s>]/i.test(text) ? text : /^\s*[Mm][\s\d.,+-]/.test(text) ? `<svg xmlns="http://www.w3.org/2000/svg"><path d="${text.replace(/["<>&]/g, '')}"/></svg>` : '';
  if (!source) return [];
  const { drawing } = importSvg(source);
  const paths = drawing.layers.filter((l) => l.visible).flatMap((l) => l.shapes.flatMap((s) => s.paths));
  const b = boundsOf(paths);
  if (!b || !(b.h || b.w)) return [];
  // Drawings measure downwards; letters upwards.  One in letter units already keeps its size.
  // (A reader puts the corner of a drawing at nought: where it was is written beside.)
  const own = /data-font-units="(-?[\d.]+) (-?[\d.]+)"/.exec(source);
  const k = tall / (b.h || b.w);
  const up = transformPaths(paths, own ? [1, 0, 0, -1, Number(own[1]), -Number(own[2])] : [k, 0, 0, -k, -b.x * k + 40, (b.y + b.h) * k]);
  return own ? up.map(reversed) : directed(up.map((p) => (p.closed ? p : { ...p, closed: true })));
}
/** A letter's outlines as a drawing, for the clipboard and other programs. */
export function toSvg(paths: Paths): string {
  const down = transformPaths(paths, [1, 0, 0, -1, 0, 0]).map(reversed);
  const b = boundsOf(down) ?? { x: 0, y: 0, w: 1, h: 1 };
  const [x, y, w, h] = [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 100) / 100);
  return `<svg xmlns="http://www.w3.org/2000/svg" data-font-units="${x} ${y}" viewBox="${x} ${y} ${w} ${h}"><path d="${pathData(down, 2)}"/></svg>`;
}
