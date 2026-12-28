/** Font Studio: what is done to one letter or to many at once. */
import { transformed } from '../../lib/font/edit';
import { evened, fitted, outlines } from '../../lib/font/fit';
import { changeGlyphs, type Font, type Glyph } from '../../lib/font/model';
import { directed, rounded, simpler, thicker, united, withExtremes } from '../../lib/font/shape';
import type { Matrix, Pt, SubPath } from '../../lib/vector';
import type { Behind, Desk } from './_ft-state';

type Paths = readonly SubPath[];
export type Mending = 'direction' | 'extremes' | 'round' | 'simple' | 'close';
export const MENDINGS: Readonly<Record<Mending, { name: string; about: string }>> = {
  direction: { name: 'Set directions', about: 'Outer lines run one way, holes the other' },
  extremes: { name: 'Add extremes', about: 'Points where curves are widest and highest' },
  round: { name: 'Whole numbers', about: 'Points and handles on the grid of units' },
  simple: { name: 'Fewer points', about: 'The same shape with as few points as it needs' },
  close: { name: 'Close lines', about: 'Only closed lines are ink' },
};
export function mended(paths: Paths, how: Mending, unit: number): SubPath[] {
  switch (how) {
    case 'direction':
      return directed(paths);
    case 'extremes':
      return paths.map((p) => rounded(withExtremes(p)));
    case 'round':
      return paths.map((p) => rounded(p));
    case 'simple':
      return paths.map((p) => rounded(simpler(p, 1.6 * unit)));
    case 'close':
      return directed(paths.map((p) => (p.closed ? p : { ...p, closed: true })));
  }
}
const same = (a: Paths, b: Paths) => a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
/** Mends letters; tells how many changed. */
export function mend(desk: Desk, names: readonly string[], how: Mending): number {
  let n = 0;
  desk.edit(MENDINGS[how].name, (f) =>
    changeGlyphs(f, names, (g) => {
      const paths = mended(g.paths, how, f.upm / 1000);
      if (same(paths, g.paths)) return g;
      n++;
      return { ...g, paths, ...(how === 'simple' ? { rough: false } : {}) };
    }),
  );
  return n;
}
export async function unite(desk: Desk, names: readonly string[], step: (n: number, of: number) => void = () => {}): Promise<number> {
  const done = new Map<string, SubPath[]>();
  let i = 0;
  for (const n of names) {
    const g = desk.font.glyphs[n];
    step(i++, names.length);
    if (!g || g.paths.length < 1) continue;
    const paths = (await united(g.paths)).map((p) => rounded(p));
    if (!same(paths, g.paths)) done.set(n, paths);
  }
  if (done.size) desk.edit('Merge lines', (f) => changeGlyphs(f, done.keys(), (g) => ({ ...g, paths: done.get(g.name) as SubPath[] })));
  return done.size;
}

export interface Change {
  /** Units added all round; below zero takes away. */
  readonly weight: number;
  readonly wide: number;
  readonly high: number;
  /** Degrees to the right. */
  readonly lean: number;
  readonly turn: number;
  /** Units added to the width, half on each side. */
  readonly air: number;
}
export const NO_CHANGE: Change = { weight: 0, wide: 100, high: 100, lean: 0, turn: 0, air: 0 };
/** One letter made bolder, wider, higher, slanted or turned. */
export function reshaped(g: Glyph, c: Change, f: Pick<Font, 'lines' | 'glyphs'>, all: ReadonlySet<string>): Glyph {
  if (!g.paths.length && !g.parts.length && !c.air && c.wide === 100) return g;
  let paths: Paths = g.paths;
  if (c.weight) paths = thicker(paths, c.weight, 0.72);
  const [sx, sy] = [c.wide / 100, c.high / 100];
  const lean = Math.tan((c.lean * Math.PI) / 180);
  const a = (-c.turn * Math.PI) / 180;
  const [mx, my] = [g.width / 2, f.lines.caps / 2];
  const turn: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), mx - mx * Math.cos(a) + my * Math.sin(a), my - mx * Math.sin(a) - my * Math.cos(a)];
  const by = (m: Matrix, n: Matrix): Matrix => [
    n[0] * m[0] + n[2] * m[1],
    n[1] * m[0] + n[3] * m[1],
    n[0] * m[2] + n[2] * m[3],
    n[1] * m[2] + n[3] * m[3],
    n[0] * m[4] + n[2] * m[5] + n[4],
    n[1] * m[4] + n[3] * m[5] + n[5],
  ];
  const side = c.air / 2 + c.weight;
  const m = by(by(by([1, 0, 0, 1, 0, 0], turn), [sx, 0, 0, sy, 0, 0]), [1, 0, lean, 1, side, 0]);
  const at = (x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const whole = (v: number) => Math.round(v);
  // A part that is changed as well keeps its own shape here; only its place moves.
  const parts = g.parts.map((p) => {
    const changed = all.has(p.glyph) && !c.turn;
    const [x, y] = [p.m[4] * sx + p.m[5] * sy * lean + (changed ? 0 : side), p.m[5] * sy];
    if (changed) return { ...p, m: [p.m[0], p.m[1], p.m[2], p.m[3], whole(x), whole(y)] as Matrix };
    const q = by(p.m, m);
    return { ...p, m: [q[0], q[1], q[2], q[3], whole(q[4]), whole(q[5])] as Matrix };
  });
  return {
    ...g,
    paths: transformed(paths, new Set(), m).map((p) => rounded(p)),
    parts,
    width: Math.max(0, whole(g.width * sx + c.air + 2 * c.weight)),
    anchors: g.anchors.map((x) => {
      const [px, py] = at(x.x, x.y);
      return { ...x, x: whole(px), y: whole(py) };
    }),
  };
}
export const reshape = (f: Font, names: readonly string[], c: Change): Font => {
  const all = new Set(names);
  return changeGlyphs(f, names, (g) => reshaped(g, c, f, all));
};

/** Outlines of what is dark in the picture behind a letter. */
export function traced(b: Behind, level: number, smooth: number): SubPath[] {
  const c = document.createElement('canvas');
  const k = Math.min(1, 1400 / Math.max(b.image.width, b.image.height));
  c.width = Math.max(1, Math.round(b.image.width * k));
  c.height = Math.max(1, Math.round(b.image.height * k));
  const q = c.getContext('2d', { willReadFrequently: true });
  if (!q) return [];
  q.fillStyle = '#fff';
  q.fillRect(0, 0, c.width, c.height);
  q.drawImage(b.image, 0, 0, c.width, c.height);
  const { data } = q.getImageData(0, 0, c.width, c.height);
  const ink = new Float32Array(c.width * c.height);
  let [low, high] = [255, 0];
  for (let i = 0; i < ink.length; i++) {
    const v = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) / 256;
    ink[i] = v;
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  if (high - low < 20) return [];
  for (let i = 0; i < ink.length; i++) ink[i] = (high - ink[i]) / (high - low);
  const unit = b.k / k;
  const least = 12 / (unit * unit);
  const out: SubPath[] = [];
  for (const line of outlines(ink, c.width, c.height, level)) {
    let a = 0;
    for (let i = 0, j = line.length - 1; i < line.length; j = i++) a += line[j][0] * line[i][1] - line[i][0] * line[j][1];
    if (Math.abs(a / 2) < Math.max(6, least)) continue;
    const at = evened(line, 1 + Math.round(smooth * 3)).map(([x, y]): Pt => [b.x + x * unit, b.y + (c.height - y) * unit]);
    const p = fitted(at, true, { off: (1.2 + smooth * 3.5) * Math.max(0.6, unit), reach: 7 * unit, corner: 45 });
    if (p.nodes.length > 2) out.push(rounded(p));
  }
  return directed(out);
}
