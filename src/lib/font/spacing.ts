/** White between letters: sides and distances worked out from the shapes, and groups of letters that end alike. */
import { flatten } from '../vector';
import { drawn, type Font, type Glyph, type Group, isEmpty, kernOf, type Pair, setPair, withLeft, withRight } from './model';

/** The outermost ink at every height, line by line. */
interface Profile {
  readonly from: number;
  readonly left: Float64Array;
  readonly right: Float64Array;
}
const STEPS = 120;
const profiles = new WeakMap<readonly unknown[], Profile>();
const stepOf = (f: Font) => f.upm / STEPS;
function profileOf(f: Font, name: string): Profile | null {
  const d = drawn(f, name);
  if (!d.box) return null;
  const known = profiles.get(d.paths);
  if (known) return known;
  const step = stepOf(f);
  const from = Math.floor(d.box.y / step);
  const n = Math.max(1, Math.ceil((d.box.y + d.box.h) / step) - from);
  const left = new Float64Array(n).fill(Number.NaN);
  const right = new Float64Array(n).fill(Number.NaN);
  const put = (row: number, x: number) => {
    if (row < 0 || row >= n) return;
    if (!(left[row] <= x)) left[row] = x;
    if (!(right[row] >= x)) right[row] = x;
  };
  for (const path of d.paths) {
    const p = flatten(path, f.upm / 500);
    for (let i = 0, k = p.length - 1; i < p.length; k = i++) {
      const [a, b] = p[k][1] <= p[i][1] ? [p[k], p[i]] : [p[i], p[k]];
      put(Math.floor(a[1] / step) - from, a[0]);
      put(Math.floor(b[1] / step) - from, b[0]);
      for (let row = Math.max(0, Math.ceil(a[1] / step - 0.5) - from); row < n; row++) {
        const y = (row + from + 0.5) * step;
        if (y > b[1]) break;
        if (y >= a[1] && b[1] > a[1]) put(row, a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
  }
  const p: Profile = { from, left, right };
  profiles.set(d.paths, p);
  return p;
}

export type Kind = 'small' | 'capital' | 'figure' | 'sign' | 'mark';
export function kindOf(g: Glyph): Kind {
  const c = g.codes[0] ?? -1;
  const t = c >= 0 ? String.fromCodePoint(c) : g.name.split('.')[0].length === 1 ? g.name[0] : '';
  if (/\p{M}/u.test(t)) return 'mark';
  if (/\p{Lu}/u.test(t)) return 'capital';
  if (/\p{L}/u.test(t)) return 'small';
  if (/\p{N}/u.test(t)) return 'figure';
  return 'sign';
}
/** Letters that hang on a line together: white at their sides would tear it. */
export const isJoined = (g: Glyph): boolean => g.codes.some((c) => (c >= 0x900 && c <= 0x97f) || (c >= 0x980 && c <= 0x9ff) || (c >= 0xa00 && c <= 0xa7f) || (c >= 0x600 && c <= 0x6ff));

/** Between which heights the eye compares: the small letters' height, or the capitals'. */
function zoneOf(f: Font, name: string): [number, number] {
  const kind = kindOf(f.glyphs[name]);
  const b = drawn(f, name).box;
  if (kind === 'small') return [0, f.lines.small];
  if (kind === 'capital' || kind === 'figure') return [0, f.lines.caps];
  return b ? [b.y, b.y + b.h] : [0, f.lines.small];
}
/** White between an upright at the letter's edge and its shape, evened out over the height; deep bays count only so far. */
function hollow(f: Font, name: string, side: 'left' | 'right', deep: number): number {
  const p = profileOf(f, name);
  const b = drawn(f, name).box;
  if (!p || !b) return 0;
  const step = stepOf(f);
  const [low, high] = zoneOf(f, name);
  const edge = side === 'left' ? b.x : b.x + b.w;
  let [sum, n] = [0, 0];
  for (let y = low + step / 2; y < high; y += step) {
    const row = Math.floor(y / step) - p.from;
    const x = (side === 'left' ? p.left : p.right)[row];
    const d = row < 0 || row >= p.left.length || Number.isNaN(x) ? deep : Math.min(deep, side === 'left' ? x - edge : edge - x);
    sum += d;
    n++;
  }
  return n ? sum / n : 0;
}
const deepOf = (f: Font, name: string): number => {
  const [low, high] = zoneOf(f, name);
  return Math.max(f.upm * 0.05, (high - low) * 0.16);
};

/** How much of the hollow of a side is made up for: all of it would let open letters run into their neighbours. */
const MADE_UP = 0.75;
export interface Air {
  /** White at the side of small letters, evened out. */
  readonly small: number;
  readonly capital: number;
}
/** The white that letters have already: of n and o, of H and O. */
export function airOf(f: Font): Air {
  const names = (list: string[]) => list.filter((n) => f.glyphs[n] && !isEmpty(f.glyphs[n]));
  const mean = (list: string[], other: number) => {
    const all = names(list).flatMap((n) => {
      const b = drawn(f, n).box;
      return b ? [b.x + MADE_UP * hollow(f, n, 'left', deepOf(f, n)), f.glyphs[n].width - b.x - b.w + MADE_UP * hollow(f, n, 'right', deepOf(f, n))] : [];
    });
    return all.length ? all.reduce((a, b) => a + b, 0) / all.length : other;
  };
  const small = mean(['n', 'o', 'u', 'd', 'p'], f.upm * 0.085);
  return { small, capital: mean(['H', 'O', 'N', 'D'], small * 1.1) };
}
/** Sides for a letter so that it has as much white as the others. */
export function sidesFor(f: Font, name: string, air: Air): { left: number; right: number } | null {
  const g = f.glyphs[name];
  if (!g || isEmpty(g) || kindOf(g) === 'mark') return null;
  const kind = kindOf(g);
  const want = kind === 'capital' || kind === 'figure' ? air.capital : kind === 'sign' ? air.small * 0.9 : air.small;
  const deep = deepOf(f, name);
  const least = -f.upm * 0.03;
  return {
    left: Math.round(Math.max(least, want - MADE_UP * hollow(f, name, 'left', deep))),
    right: Math.round(Math.max(least, want - MADE_UP * hollow(f, name, 'right', deep))),
  };
}
export function spaced(f: Font, names: readonly string[], air: Air, options: { joined?: boolean } = {}): Font {
  let out = f;
  for (const n of names) {
    const g = f.glyphs[n];
    if (!g || g.parts.length || (!options.joined && isJoined(g))) continue;
    const s = sidesFor(out, n, air);
    if (s) out = withRight(withLeft(out, n, s.left), n, s.right);
  }
  // Letters made of others are as wide as what they stand on.
  for (const n of names) {
    const g = out.glyphs[n];
    const base = g?.parts[0] && out.glyphs[g.parts[0].glyph];
    if (base && !g.paths.length && g.width !== base.width && base.width) out = { ...out, glyphs: { ...out.glyphs, [n]: { ...g, own: true, width: base.width } } };
  }
  // Figures of one width, if they had one.
  const figures = [...'0123456789'].map((c) => f.order.find((n) => f.glyphs[n].codes.includes(c.charCodeAt(0)))).filter((n): n is string => !!n && !!f.glyphs[n]);
  const same = figures.length === 10 && new Set(figures.map((n) => f.glyphs[n].width)).size === 1;
  if (same && figures.every((n) => names.includes(n))) {
    const width = Math.max(...figures.map((n) => out.glyphs[n].width));
    for (const n of figures) {
      const by = (width - out.glyphs[n].width) / 2;
      const b = drawn(out, n).box;
      if (b) out = withRight(withLeft(out, n, Math.round(b.x + by)), n, 0);
      out = { ...out, glyphs: { ...out.glyphs, [n]: { ...out.glyphs[n], width } } };
    }
  }
  return out;
}

/* --------------------------------------------------------------------------- distances -- */

/** How far two letters seem to stand from each other: white between them, evened out; wide bays count only so far. */
function between(f: Font, left: string, right: string): { mean: number; least: number } | null {
  const [a, b] = [profileOf(f, left), profileOf(f, right)];
  if (!a || !b) return null;
  const step = stepOf(f);
  const [za, zb] = [zoneOf(f, left), zoneOf(f, right)];
  const [low, high] = [Math.min(za[0], zb[0]), Math.max(za[1], zb[1])];
  // A bay counts only so far; where a letter has nothing at a height, half of that is taken.
  const most = f.upm * 0.28;
  const width = f.glyphs[left].width;
  let [sum, n, least] = [0, 0, Infinity];
  for (let y = low + step / 2; y < high; y += step) {
    const row = Math.floor(y / step);
    const x = a.right[row - a.from];
    const z = b.left[row - b.from];
    const da = x === undefined || Number.isNaN(x) ? most / 2 : width - x;
    const db = z === undefined || Number.isNaN(z) ? most / 2 : z;
    sum += Math.min(most, da + db);
    if (x !== undefined && z !== undefined && !Number.isNaN(x) && !Number.isNaN(z)) least = Math.min(least, da + db);
    n++;
  }
  // Slanted strokes come nearest above or below one another too.
  for (let i = 0; i < a.right.length; i++)
    for (const k of [-2, -1, 1, 2]) {
      const z = b.left[i + a.from + k - b.from];
      if (z !== undefined && !Number.isNaN(z) && !Number.isNaN(a.right[i])) least = Math.min(least, width - a.right[i] + z);
    }
  return n ? { mean: sum / n, least } : null;
}
export interface KernChoice {
  /** 0 to 1: how much of what is missing or too much is put right. */
  readonly strength: number;
  /** Smaller distances than this are left out, in thousandths of the size. */
  readonly least: number;
}
/** The distance two letters need so that they look as far apart as the others. */
export function kernFor(f: Font, left: string, right: string, choice: KernChoice): number {
  const [a, b] = [f.glyphs[left], f.glyphs[right]];
  if (!a || !b || isJoined(a) || isJoined(b)) return 0;
  const d = between(f, left, right);
  if (!d) return 0;
  const like = (g: Glyph) => (kindOf(g) === 'capital' || kindOf(g) === 'figure' ? ['H', 'O'] : ['n', 'o']).filter((n) => f.glyphs[n] && !isEmpty(f.glyphs[n]));
  const plain = like(a).flatMap((x) => like(b).flatMap((y) => between(f, x, y) ?? []));
  if (!plain.length) return 0;
  const want = plain.reduce((s, v) => s + v.mean, 0) / plain.length;
  const near = plain.reduce((s, v) => s + v.least, 0) / plain.length;
  // Plain letters differ among themselves: what lies between the closest and the widest of those pairs is right.
  if (d.mean >= Math.min(...plain.map((p) => p.mean)) - 1 && d.mean <= Math.max(...plain.map((p) => p.mean)) + 1) return 0;
  let by = (want - d.mean) * choice.strength;
  // However deep a bay is: where the letters come nearest they keep their distance.
  if (by < 0 && Number.isFinite(d.least)) by = Math.max(by, Math.min(0, near * 0.6 - d.least));
  by = Math.max(-f.upm * 0.16, Math.min(f.upm * 0.06, by));
  return Math.abs(by) * (1000 / f.upm) < choice.least ? 0 : Math.round(by / 5) * 5;
}

/** Letters whose sides are alike, each group named after its first letter. */
export function groupsFor(f: Font, names: readonly string[]): Group[] {
  const step = stepOf(f);
  const out: Group[] = [];
  for (const side of ['left', 'right'] as const) {
    const groups: { lead: string; edge: Float64Array; glyphs: string[] }[] = [];
    // Seen from the edge of the letter's width: its right side counts where it stands on the left of a pair.
    const edgeOf = (n: string): Float64Array | null => {
      const p = profileOf(f, n);
      if (!p) return null;
      const rows = Math.ceil((f.lines.ascender - f.lines.descender) / step);
      const first = Math.floor(f.lines.descender / step);
      return Float64Array.from({ length: rows }, (_, i) => {
        const x = (side === 'left' ? p.right : p.left)[first + i - p.from];
        return x === undefined || Number.isNaN(x) ? f.upm * 0.2 : Math.min(f.upm * 0.2, side === 'left' ? f.glyphs[n].width - x : x);
      });
    };
    for (const n of names) {
      const g = f.glyphs[n];
      if (!g || isEmpty(g) || kindOf(g) === 'mark' || isJoined(g)) continue;
      const based = g.parts[0] && !g.paths.length ? groups.find((x) => x.glyphs.includes(g.parts[0].glyph)) : undefined;
      if (based) {
        based.glyphs.push(n);
        continue;
      }
      const e = edgeOf(n);
      if (!e) continue;
      const near = groups.find((x) => {
        let [sum, most] = [0, 0];
        for (let i = 0; i < e.length; i++) {
          const d = Math.abs(e[i] - x.edge[i]);
          sum += d;
          most = Math.max(most, d);
        }
        return sum / e.length < f.upm * 0.006 && most < f.upm * 0.09;
      });
      if (near) near.glyphs.push(n);
      else groups.push({ lead: n, edge: e, glyphs: [n] });
    }
    out.push(...groups.filter((g) => g.glyphs.length > 1).map((g) => ({ name: g.lead.replace(/[^A-Za-z0-9._]/g, '_'), side, glyphs: g.glyphs })));
  }
  return out;
}
const WORTH: readonly (readonly [Kind, Kind])[] = [
  ['capital', 'capital'],
  ['capital', 'small'],
  ['capital', 'sign'],
  ['small', 'small'],
  ['small', 'sign'],
  ['sign', 'capital'],
  ['sign', 'small'],
  ['small', 'capital'],
];
const SIGNS = new Set([...'.,:;-–—\'"‘’“”«»()?!/&'].map((c) => c.codePointAt(0)));
/** Distances for all letters given: groups and pairs of groups.  What a person set by hand stays. */
export function kerned(f: Font, names: readonly string[], choice: KernChoice, step: (n: number, of: number) => void = () => {}): { font: Font; made: number } {
  const useful = names.filter((n) => f.glyphs[n] && !isEmpty(f.glyphs[n]) && !isJoined(f.glyphs[n]) && (kindOf(f.glyphs[n]) !== 'sign' || f.glyphs[n].codes.some((c) => SIGNS.has(c))));
  const groups = f.groups.length ? f.groups : groupsFor(f, useful);
  const heads = (side: 'left' | 'right') => {
    const inside = new Set(groups.filter((g) => g.side === side).flatMap((g) => g.glyphs));
    return [
      ...groups
        .filter((g) => g.side === side && useful.some((n) => g.glyphs.includes(n)))
        .map((g) => ({ key: `@${g.name}`, lead: g.glyphs.find((n) => f.glyphs[n] && !isEmpty(f.glyphs[n])) ?? g.glyphs[0] })),
      ...useful.filter((n) => !inside.has(n) && kindOf(f.glyphs[n]) !== 'mark').map((n) => ({ key: n, lead: n })),
    ];
  };
  const [L, R] = [heads('left'), heads('right')];
  const mine = new Set(f.pairs.map((p) => `${p.left} ${p.right}`));
  const pairs: Pair[] = [];
  L.forEach((l, i) => {
    step(i, L.length);
    const kl = f.glyphs[l.lead] && kindOf(f.glyphs[l.lead]);
    for (const r of R) {
      const kr = f.glyphs[r.lead] && kindOf(f.glyphs[r.lead]);
      if (!kl || !kr || !WORTH.some(([a, b]) => a === kl && b === kr) || mine.has(`${l.key} ${r.key}`)) continue;
      const by = kernFor(f, l.lead, r.lead, choice);
      if (by) pairs.push({ left: l.key, right: r.key, by });
    }
  });
  return { font: { ...f, groups, pairs: [...f.pairs, ...pairs] }, made: pairs.length };
}
/** Sets a distance as seen: between two letters alone, or for the groups they stand in. */
export function setKern(f: Font, left: string, right: string, by: number | null, groups: boolean): Font {
  const l = groups ? f.groups.find((g) => g.side === 'left' && g.glyphs.includes(left)) : undefined;
  const r = groups ? f.groups.find((g) => g.side === 'right' && g.glyphs.includes(right)) : undefined;
  const [a, b] = [l ? `@${l.name}` : left, r ? `@${r.name}` : right];
  let out = setPair(f, a, b, by === null ? null : Math.round(by));
  // A nearer rule would hide the one for the groups.
  if (groups && by !== null)
    for (const p of [
      [left, right],
      [left, b],
      [a, right],
    ])
      if (p[0] !== a || p[1] !== b) out = setPair(out, p[0], p[1], null);
  if (by !== null && kernOf(out, left, right) !== Math.round(by)) out = setPair(out, left, right, Math.round(by));
  return out;
}
