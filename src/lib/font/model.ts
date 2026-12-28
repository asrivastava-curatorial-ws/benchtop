/** A font as it is worked on: letters with their outlines, parts and anchors, distances between them, and what the font says about itself. */
import { type Box, boundsOf, type Matrix, type PathNode, type Pt, type SubPath, transformPaths } from '../vector';

export type { SubPath } from '../vector';
/** Another letter that is used as a part of this one. */
export interface Part {
  readonly glyph: string;
  readonly m: Matrix;
}
export interface Anchor {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}
export interface Glyph {
  readonly name: string;
  readonly codes: readonly number[];
  readonly width: number;
  readonly paths: readonly SubPath[];
  readonly parts: readonly Part[];
  readonly anchors: readonly Anchor[];
  /** Drawn or spaced here: it is written anew.  Others keep what the opened font has. */
  readonly own: boolean;
  /** Its curves are still those of a TrueType font, with many points. */
  readonly rough?: boolean;
  /** What the opened font calls it, when it has another name here. */
  readonly was?: string;
  /** '' or a colour. */
  readonly mark?: string;
  readonly note?: string;
}
export interface Info {
  readonly family: string;
  readonly style: string;
  readonly version: string;
  readonly copyright: string;
  readonly trademark: string;
  readonly maker: string;
  readonly designer: string;
  readonly about: string;
  readonly makerUrl: string;
  readonly designerUrl: string;
  readonly licence: string;
  readonly licenceUrl: string;
  /** Four letters. */
  readonly vendor: string;
  /** 100 to 900. */
  readonly weight: number;
  /** 1 to 9; 5 is normal. */
  readonly wide: number;
  readonly italic: boolean;
  /** Degrees; below zero leans to the right. */
  readonly angle: number;
  readonly mono: boolean;
  /** OS/2 fsType: 0 lets everybody embed it. */
  readonly embedding: number;
}
export interface Lines {
  readonly ascender: number;
  readonly descender: number;
  readonly gap: number;
  readonly caps: number;
  readonly small: number;
}
/** How much nearer two letters stand (below zero) or farther apart. */
export interface Pair {
  /** A letter, or a group with an at sign. */
  readonly left: string;
  readonly right: string;
  readonly by: number;
}
export interface Group {
  readonly name: string;
  /** Whether its letters stand on the left or on the right of a pair. */
  readonly side: 'left' | 'right';
  readonly glyphs: readonly string[];
}
export interface BaseKerning {
  /** One for every table of the font that tells distances, in order. */
  readonly lookups: readonly { readonly pairs: Readonly<Record<string, Readonly<Record<string, number>>>>; readonly classes: readonly ClassKerning[] }[];
}
export interface ClassKerning {
  readonly left: Readonly<Record<string, number>>;
  readonly right: Readonly<Record<string, number>>;
  readonly covers: readonly string[];
  readonly by: readonly (readonly number[])[];
}
export interface Font {
  readonly v: 1;
  readonly id: string;
  readonly upm: number;
  readonly info: Info;
  readonly lines: Lines;
  /** Names in their order; the first is .notdef. */
  readonly order: readonly string[];
  readonly glyphs: Readonly<Record<string, Glyph>>;
  readonly pairs: readonly Pair[];
  readonly groups: readonly Group[];
  /** Rules in the language of feature files. */
  readonly rules: string;
  /** The font that was opened, kept as a file: '' for a new one. */
  readonly base: string;
  readonly baseKind: '' | 'ttf' | 'otf';
  readonly baseKerning: BaseKerning | null;
  /** What the opened font can do by itself. */
  readonly baseRules: readonly string[];
  readonly baseTables: readonly string[];
  readonly infoChanged: boolean;
}

let count = 0;
export const newId = (): string => `${Date.now().toString(36)}${(count++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const newGlyph = (name: string, more: Partial<Glyph> = {}): Glyph => ({ name, codes: [], width: 600, paths: [], parts: [], anchors: [], own: true, ...more });
export const INFO: Info = {
  family: 'New Font',
  style: 'Regular',
  version: '1.000',
  copyright: '',
  trademark: '',
  maker: '',
  designer: '',
  about: '',
  makerUrl: '',
  designerUrl: '',
  licence: '',
  licenceUrl: '',
  vendor: 'NONE',
  weight: 400,
  wide: 5,
  italic: false,
  angle: 0,
  mono: false,
  embedding: 0,
};
const box = (x: number, y: number, w: number, h: number, cw = false): SubPath => {
  const p: Pt[] = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  if (cw) p.reverse();
  return { closed: true, nodes: p.map(([a, b]): PathNode => ({ x: a, y: b, smooth: false })) };
};
export const notdef = (upm: number): Glyph =>
  newGlyph('.notdef', {
    width: Math.round(upm * 0.6),
    paths: [box(upm * 0.08, 0, upm * 0.44, upm * 0.7), box(upm * 0.13, upm * 0.05, upm * 0.34, upm * 0.6, true)].map((p) => ({
      ...p,
      nodes: p.nodes.map((n) => ({ ...n, x: Math.round(n.x), y: Math.round(n.y) })),
    })),
  });
export function newFont(family: string, codes: Iterable<number>, more: Partial<Font> = {}): Font {
  const upm = more.upm ?? 1000;
  const glyphs: Record<string, Glyph> = { '.notdef': notdef(upm) };
  const order = ['.notdef'];
  for (const c of [0x20, ...codes]) {
    const name = nameOf(c);
    if (glyphs[name]) continue;
    glyphs[name] = newGlyph(name, { codes: [c], width: Math.round(upm * (c === 0x20 ? 0.25 : 0.6)) });
    order.push(name);
  }
  return {
    v: 1,
    id: newId(),
    upm,
    info: { ...INFO, family },
    lines: { ascender: upm * 0.8, descender: -upm * 0.2, gap: 0, caps: upm * 0.7, small: upm * 0.5 },
    order,
    glyphs,
    pairs: [],
    groups: [],
    rules: '',
    base: '',
    baseKind: '',
    baseKerning: null,
    baseRules: [],
    baseTables: [],
    infoChanged: true,
    ...more,
  };
}

/* ----------------------------------------------------------------------------- names -- */

/** Names of the Adobe Glyph List for what is not simply a letter. */
const NAMES =
  'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at';
const LATIN =
  'uni00A0 exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot uni00AD registered macron degree plusminus uni00B2 uni00B3 acute uni00B5 paragraph periodcentered cedilla uni00B9 ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis Amacron amacron Abreve abreve Aogonek aogonek Cacute cacute Ccircumflex ccircumflex Cdotaccent cdotaccent Ccaron ccaron Dcaron dcaron Dcroat dcroat Emacron emacron Ebreve ebreve Edotaccent edotaccent Eogonek eogonek Ecaron ecaron Gcircumflex gcircumflex Gbreve gbreve Gdotaccent gdotaccent uni0122 uni0123 Hcircumflex hcircumflex Hbar hbar Itilde itilde Imacron imacron Ibreve ibreve Iogonek iogonek Idotaccent dotlessi IJ ij Jcircumflex jcircumflex uni0136 uni0137 kgreenlandic Lacute lacute uni013B uni013C Lcaron lcaron Ldot ldot Lslash lslash Nacute nacute uni0145 uni0146 Ncaron ncaron napostrophe Eng eng Omacron omacron Obreve obreve Ohungarumlaut ohungarumlaut OE oe Racute racute uni0156 uni0157 Rcaron rcaron Sacute sacute Scircumflex scircumflex Scedilla scedilla Scaron scaron uni0162 uni0163 Tcaron tcaron Tbar tbar Utilde utilde Umacron umacron Ubreve ubreve Uring uring Uhungarumlaut uhungarumlaut Uogonek uogonek Wcircumflex wcircumflex Ycircumflex ycircumflex Ydieresis Zacute zacute Zdotaccent zdotaccent Zcaron zcaron longs';
const table = new Map<number, string>();
NAMES.split(' ').forEach((n, i) => {
  table.set(0x20 + i, n);
});
'bracketleft backslash bracketright asciicircum underscore grave'.split(' ').forEach((n, i) => {
  table.set(0x5b + i, n);
});
'braceleft bar braceright asciitilde'.split(' ').forEach((n, i) => {
  table.set(0x7b + i, n);
});
LATIN.split(' ').forEach((n, i) => {
  table.set(0xa0 + i, n);
});
for (const [c, n] of [
  [0x2c6, 'circumflex'],
  [0x2c7, 'caron'],
  [0x2d8, 'breve'],
  [0x2d9, 'dotaccent'],
  [0x2da, 'ring'],
  [0x2db, 'ogonek'],
  [0x2dc, 'tilde'],
  [0x2dd, 'hungarumlaut'],
  [0x300, 'gravecomb'],
  [0x301, 'acutecomb'],
  [0x303, 'tildecomb'],
  [0x2013, 'endash'],
  [0x2014, 'emdash'],
  [0x2018, 'quoteleft'],
  [0x2019, 'quoteright'],
  [0x201a, 'quotesinglbase'],
  [0x201c, 'quotedblleft'],
  [0x201d, 'quotedblright'],
  [0x201e, 'quotedblbase'],
  [0x2020, 'dagger'],
  [0x2021, 'daggerdbl'],
  [0x2022, 'bullet'],
  [0x2026, 'ellipsis'],
  [0x2030, 'perthousand'],
  [0x2039, 'guilsinglleft'],
  [0x203a, 'guilsinglright'],
  [0x2044, 'fraction'],
  [0x20ac, 'Euro'],
  [0x2122, 'trademark'],
  [0x2202, 'partialdiff'],
  [0x2206, 'uni2206'],
  [0x220f, 'product'],
  [0x2211, 'summation'],
  [0x2212, 'minus'],
  [0x221a, 'radical'],
  [0x221e, 'infinity'],
  [0x222b, 'integral'],
  [0x2248, 'approxequal'],
  [0x2260, 'notequal'],
  [0x2264, 'lessequal'],
  [0x2265, 'greaterequal'],
  [0x25ca, 'lozenge'],
] as const)
  table.set(c, n);
export function nameOf(code: number): string {
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) return String.fromCharCode(code);
  const known = table.get(code);
  if (known) return known;
  const hex = code.toString(16).toUpperCase();
  return code > 0xffff ? `u${hex}` : `uni${hex.padStart(4, '0')}`;
}
const codes = new Map([...table].map(([c, n]) => [n, c]));
/** The character that a name stands for, or -1: A, uni0915, Aacute; not A.sc or f_i. */
export function codeOf(name: string): number {
  if (/^[A-Za-z]$/.test(name)) return name.charCodeAt(0);
  const known = codes.get(name);
  if (known !== undefined) return known;
  const m = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/.exec(name);
  return m ? Number.parseInt(m[1] ?? m[2], 16) : -1;
}
/** Names that every program takes: letters, digits, dots and lines, not a digit first. */
export const goodName = (t: string): string =>
  t
    .replace(/[^A-Za-z0-9._]/g, '')
    .replace(/^([0-9])/, '_$1')
    .slice(0, 63);

/* ------------------------------------------------------------------------------ sets -- */

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const chars = (t: string): number[] => [...t].filter((c) => c.trim()).map((c) => c.codePointAt(0) as number);
export const SETS: readonly { readonly id: string; readonly name: string; readonly about: string; readonly codes: readonly number[] }[] = [
  { id: 'letters', name: 'Letters', about: 'A to Z and a to z', codes: [...range(65, 90), ...range(97, 122)] },
  { id: 'basic', name: 'Basic Latin', about: 'Letters, digits and signs of the keyboard', codes: range(0x21, 0x7e) },
  {
    id: 'western',
    name: 'Western Europe',
    about: 'Accented letters, quotes, dashes, currencies',
    codes: [...range(0x21, 0x7e), ...range(0xa1, 0xac), ...range(0xae, 0xff), ...chars('ŒœŠšŽžŸıˆ˜–—‘’‚“”„†‡•…‰‹›⁄€₹™−')],
  },
  { id: 'central', name: 'Central and Eastern Europe', about: 'Polish, Czech, Hungarian, Romanian, Turkish, Baltic and others', codes: [...range(0x100, 0x17f), ...chars('ȘșȚț')] },
  { id: 'indic-latin', name: 'Indian languages in Latin letters', about: 'ā ī ū ṛ ṣ ṭ ḍ ṇ ḷ ṃ ḥ ñ ś and their capitals', codes: chars('ĀāĪīŪūṚṛṜṝḶḷḸḹṢṣṬṭḌḍṆṇṂṃṀṁḤḥŚśÑñṄṅḺḻṞṟṈṉĒēŌō') },
  {
    id: 'devanagari',
    name: 'Devanagari',
    about: 'Hindi, Marathi, Sanskrit, Nepali: the letters and signs, without conjuncts',
    codes: [...range(0x900, 0x97f), 0x25cc],
  },
  {
    id: 'bengali',
    name: 'Bengali and Assamese',
    about: 'Letters and signs, without conjuncts',
    codes: [...range(0x980, 0x9fe).filter((c) => /\p{L}|\p{M}|\p{N}|\p{S}|\p{P}/u.test(String.fromCodePoint(c))), 0x25cc],
  },
  { id: 'gurmukhi', name: 'Gurmukhi', about: 'Punjabi', codes: [...range(0xa01, 0xa76).filter((c) => /\p{L}|\p{M}|\p{N}|\p{P}/u.test(String.fromCodePoint(c))), 0x25cc] },
  { id: 'gujarati', name: 'Gujarati', about: 'Letters and signs', codes: [...range(0xa81, 0xaff).filter((c) => /\p{L}|\p{M}|\p{N}|\p{P}|\p{S}/u.test(String.fromCodePoint(c))), 0x25cc] },
  { id: 'tamil', name: 'Tamil', about: 'Letters and signs', codes: [...range(0xb82, 0xbfa).filter((c) => /\p{L}|\p{M}|\p{N}|\p{S}/u.test(String.fromCodePoint(c))), 0x25cc] },
  {
    id: 'telugu',
    name: 'Telugu',
    about: 'Letters and signs, without conjuncts',
    codes: [...range(0xc00, 0xc7f).filter((c) => /\p{L}|\p{M}|\p{N}|\p{S}|\p{P}/u.test(String.fromCodePoint(c))), 0x25cc],
  },
  { id: 'kannada', name: 'Kannada', about: 'Letters and signs, without conjuncts', codes: [...range(0xc80, 0xcf3).filter((c) => /\p{L}|\p{M}|\p{N}|\p{P}/u.test(String.fromCodePoint(c))), 0x25cc] },
  {
    id: 'malayalam',
    name: 'Malayalam',
    about: 'Letters and signs, without conjuncts',
    codes: [...range(0xd00, 0xd7f).filter((c) => /\p{L}|\p{M}|\p{N}|\p{S}/u.test(String.fromCodePoint(c))), 0x25cc],
  },
  { id: 'greek', name: 'Greek', about: 'Modern Greek', codes: [...range(0x384, 0x3ce).filter((c) => /\p{L}|\p{S}|\p{P}/u.test(String.fromCodePoint(c)))] },
  { id: 'cyrillic', name: 'Cyrillic', about: 'Russian, Ukrainian, Bulgarian, Serbian', codes: [...range(0x400, 0x45f), 0x490, 0x491] },
  { id: 'maths', name: 'Maths and arrows', about: '± × ÷ ≈ ≠ ≤ ≥ ∞ √ ∑ ∫ ∆ ∂ ∏ π Ω µ ← ↑ → ↓ ↔', codes: chars('±×÷−≈≠≤≥∞√∑∫∆∂∏πΩµ°²³¹½¼¾←↑→↓↔') },
];

/* -------------------------------------------------------------------------- the shape -- */

/** All outlines of a letter, those of its parts too. */
export function outlineOf(f: Pick<Font, 'glyphs'>, g: Glyph, deep = 0): SubPath[] {
  if (!g.parts.length) return [...g.paths];
  if (deep > 8) return [];
  return [...g.paths, ...g.parts.flatMap((p) => (f.glyphs[p.glyph] ? transformPaths(outlineOf(f, f.glyphs[p.glyph], deep + 1), p.m) : []))];
}
const outlines = new WeakMap<Font['glyphs'], Map<string, { paths: SubPath[]; box: Box | null }>>();
/** The same, remembered while the font stays as it is. */
export function drawn(f: Pick<Font, 'glyphs'>, name: string): { paths: SubPath[]; box: Box | null } {
  let all = outlines.get(f.glyphs);
  if (!all) {
    all = new Map();
    outlines.set(f.glyphs, all);
  }
  let one = all.get(name);
  if (!one) {
    const g = f.glyphs[name];
    const paths = g ? outlineOf(f, g) : [];
    one = { paths, box: boundsOf(paths) };
    all.set(name, one);
  }
  return one;
}
export const isEmpty = (g: Glyph): boolean => !g.paths.length && !g.parts.length;
/** White at the left and the right of a letter. */
export function sidesOf(f: Pick<Font, 'glyphs'>, name: string): { left: number; right: number } {
  const g = f.glyphs[name];
  const b = drawn(f, name).box;
  return b && g ? { left: b.x, right: g.width - b.x - b.w } : { left: 0, right: g?.width ?? 0 };
}
/** Letters that use this one as a part, near or far. */
export function usersOf(f: Pick<Font, 'glyphs'>, name: string): string[] {
  const out = new Set<string>();
  const look = (n: string) => {
    for (const g of Object.values(f.glyphs))
      if (!out.has(g.name) && g.parts.some((p) => p.glyph === n)) {
        out.add(g.name);
        look(g.name);
      }
  };
  look(name);
  return [...out];
}
const maps = new WeakMap<Font['glyphs'], Map<number, string>>();
export function byCode(f: Pick<Font, 'glyphs' | 'order'>): Map<number, string> {
  let m = maps.get(f.glyphs);
  if (!m) {
    m = new Map();
    for (const n of f.order) for (const c of f.glyphs[n]?.codes ?? []) if (!m.has(c)) m.set(c, n);
    maps.set(f.glyphs, m);
  }
  return m;
}

/* ------------------------------------------------------------------------ changing it -- */

export const changeGlyph = (f: Font, name: string, change: Partial<Glyph> | ((g: Glyph) => Glyph)): Font => {
  const g = f.glyphs[name];
  if (!g) return f;
  const next = typeof change === 'function' ? change(g) : { ...g, ...change };
  if (next === g) return f;
  return { ...f, glyphs: { ...f.glyphs, [name]: { ...next, own: true } } };
};
export const changeGlyphs = (f: Font, names: Iterable<string>, change: (g: Glyph) => Glyph): Font => {
  const glyphs = { ...f.glyphs };
  let any = false;
  for (const n of names) {
    const g = glyphs[n];
    if (!g) continue;
    const next = change(g);
    if (next === g) continue;
    glyphs[n] = { ...next, own: true };
    any = true;
  }
  return any ? { ...f, glyphs } : f;
};
/** Moves everything and the parts' places, so that the white at the left becomes this. */
export function withLeft(f: Font, name: string, left: number): Font {
  const by = left - sidesOf(f, name).left;
  if (!by || isEmpty(f.glyphs[name])) return f;
  const moved = changeGlyph(f, name, (g) => ({
    ...g,
    width: g.width + by,
    paths: transformPaths(g.paths, [1, 0, 0, 1, by, 0]),
    parts: g.parts.map((p) => ({ ...p, m: [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4] + by, p.m[5]] as Matrix })),
    anchors: g.anchors.map((a) => ({ ...a, x: a.x + by })),
  }));
  // Where it is a part, it must not move: accented letters stay as they are.
  return changeGlyphs(
    moved,
    Object.values(moved.glyphs)
      .filter((g) => g.parts.some((p) => p.glyph === name))
      .map((g) => g.name),
    (g) => ({
      ...g,
      parts: g.parts.map((p) => (p.glyph === name ? { ...p, m: [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4] - by * p.m[0], p.m[5] - by * p.m[1]] as Matrix } : p)),
    }),
  );
}
export const withRight = (f: Font, name: string, right: number): Font => changeGlyph(f, name, (g) => ({ ...g, width: Math.max(0, Math.round(g.width + right - sidesOf(f, name).right)) }));
export function addGlyphs(f: Font, list: readonly Glyph[]): Font {
  const fresh = list.filter((g) => g.name && !f.glyphs[g.name]);
  if (!fresh.length) return f;
  return { ...f, order: [...f.order, ...fresh.map((g) => g.name)], glyphs: { ...f.glyphs, ...Object.fromEntries(fresh.map((g) => [g.name, g])) } };
}
export function removeGlyphs(f: Font, names: ReadonlySet<string>): Font {
  const gone = new Set([...names].filter((n) => n !== '.notdef' && f.glyphs[n]));
  if (!gone.size) return f;
  const left = f.order.filter((n) => !gone.has(n));
  const glyphs: Record<string, Glyph> = {};
  for (const n of left) {
    const g = f.glyphs[n];
    // What it was a part of keeps the shape.
    glyphs[n] = g.parts.some((p) => gone.has(p.glyph))
      ? { ...g, own: true, paths: [...g.paths, ...outlineOf(f, { ...g, paths: [], parts: g.parts.filter((p) => gone.has(p.glyph)) })], parts: g.parts.filter((p) => !gone.has(p.glyph)) }
      : g;
  }
  return {
    ...f,
    order: left,
    glyphs,
    pairs: f.pairs.filter((p) => !gone.has(p.left) && !gone.has(p.right)),
    groups: f.groups.map((g) => ({ ...g, glyphs: g.glyphs.filter((n) => !gone.has(n)) })).filter((g) => g.glyphs.length),
  };
}
export function renameGlyph(f: Font, from: string, to: string): Font {
  if (!to || from === to || f.glyphs[to] || !f.glyphs[from] || from === '.notdef') return f;
  const at = (n: string) => (n === from ? to : n);
  const glyphs: Record<string, Glyph> = {};
  for (const n of f.order) {
    const g = f.glyphs[n];
    const parts = g.parts.some((p) => p.glyph === from) ? { parts: g.parts.map((p) => ({ ...p, glyph: at(p.glyph) })), own: true } : {};
    glyphs[at(n)] = { ...g, ...parts, name: at(n), ...(n === from && f.base && !g.was ? { was: from } : {}) };
  }
  return {
    ...f,
    order: f.order.map(at),
    glyphs,
    pairs: f.pairs.map((p) => ({ ...p, left: at(p.left), right: at(p.right) })),
    groups: f.groups.map((g) => ({ ...g, glyphs: g.glyphs.map(at) })),
    rules: f.rules.replace(new RegExp(`(?<![\\w.@])${from.replace(/[.]/g, '\\.')}(?![\\w.])`, 'g'), to),
  };
}
/** All lengths of the font for another size of the em square. */
export function resized(f: Font, upm: number): Font {
  const k = upm / f.upm;
  if (k === 1) return f;
  const r = (v: number) => Math.round(v * k);
  const m: Matrix = [k, 0, 0, k, 0, 0];
  return {
    ...f,
    upm,
    lines: { ascender: r(f.lines.ascender), descender: r(f.lines.descender), gap: r(f.lines.gap), caps: r(f.lines.caps), small: r(f.lines.small) },
    glyphs: Object.fromEntries(
      Object.entries(f.glyphs).map(([n, g]) => [
        n,
        {
          ...g,
          own: true,
          width: r(g.width),
          paths: transformPaths(g.paths, m),
          parts: g.parts.map((p) => ({ ...p, m: [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4] * k, p.m[5] * k] as Matrix })),
          anchors: g.anchors.map((a) => ({ ...a, x: a.x * k, y: a.y * k })),
        },
      ]),
    ),
    pairs: f.pairs.map((p) => ({ ...p, by: r(p.by) })),
    baseKerning: null,
    base: '',
    baseKind: '',
  };
}

/* --------------------------------------------------------------------------- distances -- */

/** What the opened font says about two letters: the sum of its tables, and in which the pair stands. */
export function baseKern(f: Pick<Font, 'baseKerning'>, left: string, right: string): number {
  let sum = 0;
  for (const l of f.baseKerning?.lookups ?? []) {
    const own = l.pairs[left]?.[right];
    if (own !== undefined) {
      sum += own;
      continue;
    }
    for (const c of l.classes) {
      if (!c.covers.includes(left)) continue;
      sum += c.by[c.left[left] ?? 0]?.[c.right[right] ?? 0] ?? 0;
      break;
    }
  }
  return sum;
}
/** How two letters stand to each other: a pair of its own first, then groups, then the opened font. */
export function kernOf(f: Pick<Font, 'pairs' | 'groups' | 'baseKerning'>, left: string, right: string): number {
  const L = [left, ...f.groups.filter((g) => g.side === 'left' && g.glyphs.includes(left)).map((g) => `@${g.name}`)];
  const R = [right, ...f.groups.filter((g) => g.side === 'right' && g.glyphs.includes(right)).map((g) => `@${g.name}`)];
  for (const a of [0, 1])
    for (const b of [0, 1]) {
      if (!L[a] || !R[b]) continue;
      const p = f.pairs.find((x) => x.left === L[a] && x.right === R[b]);
      if (p) return p.by;
    }
  return baseKern(f, left, right);
}
export function setPair(f: Font, left: string, right: string, by: number | null): Font {
  const rest = f.pairs.filter((p) => p.left !== left || p.right !== right);
  if (by === null) return rest.length === f.pairs.length ? f : { ...f, pairs: rest };
  return { ...f, pairs: [...rest, { left, right, by }] };
}
/** Letters of a text one after the other, without the rules of the font: for drawing it quickly. */
export function laidOut(f: Font, text: string): { name: string; x: number; kern: number }[] {
  const m = byCode(f);
  const out: { name: string; x: number; kern: number }[] = [];
  let x = 0;
  for (const t of namesIn(f, text)) {
    const name = f.glyphs[t] ? t : (m.get(t.codePointAt(0) ?? 0) ?? '.notdef');
    const before = out[out.length - 1];
    const kern = before ? kernOf(f, before.name, name) : 0;
    x += kern;
    out.push({ name, x, kern });
    x += f.glyphs[name]?.width ?? 0;
  }
  return out;
}
/** A text with names of letters in it: "A/f_i/B" or "/A.sc". */
export function namesIn(f: Pick<Font, 'glyphs'>, text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; ) {
    if (text[i] === '/' && text[i + 1] !== '/') {
      const m = /^\/([A-Za-z0-9._]+) ?/.exec(text.slice(i));
      if (m && f.glyphs[m[1]] && m[1].length > 1) {
        out.push(m[1]);
        i += m[0].length;
        continue;
      }
    }
    const c = String.fromCodePoint(text.codePointAt(i) as number);
    out.push(c);
    i += c.length;
  }
  return out;
}
