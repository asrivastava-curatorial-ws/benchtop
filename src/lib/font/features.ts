/** Distances and marks in the language of feature files; ready-made rules; and rules made from the names of letters. */
import { baseKern, byCode, type Font, nameOf } from './model';

const number = (v: number): string => String(Math.round(v));
const list = (names: readonly string[]): string => `[${names.join(' ')}]`;

/** Every pair of letters whose distance is set here, one by one, with what is to be added to the opened font's own. */
function against(f: Font): [string, string, number][] {
  const members = (n: string, side: 'left' | 'right'): readonly string[] => (n.startsWith('@') ? (f.groups.find((g) => g.side === side && g.name === n.slice(1))?.glyphs ?? []) : [n]);
  const wanted = new Map<string, [string, string, number]>();
  // The nearer the rule, the more it counts: letter and letter, letter and group, group and letter, group and group.
  const rank = (p: { left: string; right: string }) => (p.left.startsWith('@') ? 2 : 0) + (p.right.startsWith('@') ? 1 : 0);
  for (const p of [...f.pairs].sort((a, b) => rank(a) - rank(b)))
    for (const l of members(p.left, 'left'))
      for (const r of members(p.right, 'right')) {
        const key = `${l} ${r}`;
        if (!wanted.has(key) && f.glyphs[l] && f.glyphs[r]) wanted.set(key, [l, r, p.by]);
      }
  return [...wanted.values()].map(([l, r, by]): [string, string, number] => [l, r, by - baseKern(f, l, r)]).filter(([, , by]) => Math.round(by));
}

function kerning(f: Font): string {
  const pairs = f.pairs.filter((p) => [p.left, p.right].every((n) => n.startsWith('@') || f.glyphs[n]));
  if (!pairs.length) return '';
  if (f.base && f.baseKerning) {
    const all = against(f);
    if (!all.length) return '';
    return `feature kern {\n${all.map(([l, r, by]) => `  pos ${l} ${r} ${number(by)};`).join('\n')}\n} kern;\n`;
  }
  const used = f.groups.filter((g) => g.glyphs.length && pairs.some((p) => p[g.side] === `@${g.name}`));
  const name = (n: string, side: 'left' | 'right') => (n.startsWith('@') ? `@kern_${side}_${n.slice(1).replace(/\W/g, '_')}` : n);
  const known = pairs.filter((p) => (['left', 'right'] as const).every((s) => !p[s].startsWith('@') || used.some((g) => g.side === s && `@${g.name}` === p[s])));
  const grouped = (p: { left: string; right: string }) => [p.left, p.right].filter((n) => n.startsWith('@')).length;
  const line = (p: (typeof known)[number], enumerate: string) => `  ${enumerate}pos ${name(p.left, 'left')} ${name(p.right, 'right')} ${number(p.by)};`;
  return [
    ...used.map((g) => `${name(`@${g.name}`, g.side)} = ${list(g.glyphs.filter((n) => f.glyphs[n]))};`),
    'feature kern {',
    ...known.filter((p) => grouped(p) === 0).map((p) => line(p, '')),
    ...known.filter((p) => grouped(p) === 1 && !p.left.startsWith('@')).map((p) => line(p, 'enum ')),
    ...known.filter((p) => grouped(p) === 1 && p.left.startsWith('@')).map((p) => line(p, 'enum ')),
    ...known.filter((p) => grouped(p) === 2).map((p) => line(p, '')),
    '} kern;',
    '',
  ].join('\n');
}

/** Marks find their places by anchors: "top" on a letter takes "_top" of a mark. */
function marks(f: Font): string {
  const all = Object.values(f.glyphs).filter((g) => g.anchors.length);
  const marking = all.filter((g) => g.anchors.some((a) => a.name.startsWith('_')));
  const kinds = [...new Set(marking.flatMap((g) => g.anchors.filter((a) => a.name.startsWith('_')).map((a) => a.name.slice(1))))].filter((k) => /^\w+$/.test(k));
  const spot = (a: { x: number; y: number }) => `<anchor ${number(a.x)} ${number(a.y)}>`;
  const isMark = new Set(marking.map((g) => g.name));
  const out: string[] = [];
  const attach: string[] = [];
  const stack: string[] = [];
  for (const k of kinds) {
    const own = marking.filter((g) => g.anchors.some((a) => a.name === `_${k}`));
    const to = (g: (typeof all)[number]) => g.anchors.find((a) => a.name === k);
    const letters = all.filter((g) => !isMark.has(g.name) && to(g));
    const onMarks = marking.filter((g) => to(g));
    if (!letters.length && !onMarks.length) continue;
    for (const g of own) out.push(`markClass ${g.name} ${spot(g.anchors.find((a) => a.name === `_${k}`) as { x: number; y: number })} @mark_${k};`);
    if (letters.length) attach.push(`  lookup to_${k} {`, ...letters.map((g) => `    pos base ${g.name} ${spot(to(g) as { x: number; y: number })} mark @mark_${k};`), `  } to_${k};`);
    if (onMarks.length) stack.push(`  lookup on_${k} {`, ...onMarks.map((g) => `    pos mark ${g.name} ${spot(to(g) as { x: number; y: number })} mark @mark_${k};`), `  } on_${k};`);
  }
  if (attach.length) out.push('feature mark {', ...attach, '} mark;');
  if (stack.length) out.push('feature mkmk {', ...stack, '} mkmk;');
  return out.length ? `${out.join('\n')}\n` : '';
}

/** What the font's distances and anchors say, as rules that stand behind the person's own. */
export const madeRules = (f: Font): string => [kerning(f), marks(f)].filter(Boolean).join('\n');

/* ----------------------------------------------------------------- from the names of letters -- */

const SUFFIXES: readonly (readonly [string, string, string])[] = [
  ['sc', 'smcp', 'Small capitals for small letters'],
  ['smcp', 'smcp', 'Small capitals for small letters'],
  ['c2sc', 'c2sc', 'Small capitals for capitals'],
  ['onum', 'onum', 'Old-style figures'],
  ['osf', 'onum', 'Old-style figures'],
  ['lf', 'lnum', 'Lining figures'],
  ['lnum', 'lnum', 'Lining figures'],
  ['tf', 'tnum', 'Figures of one width'],
  ['tnum', 'tnum', 'Figures of one width'],
  ['pnum', 'pnum', 'Figures of their own widths'],
  ['swsh', 'swsh', 'Swashes'],
  ['alt', 'salt', 'Alternates'],
  ['salt', 'salt', 'Alternates'],
  ['sups', 'sups', 'Superscripts'],
  ['subs', 'subs', 'Subscripts'],
  ['numr', 'numr', 'Numerators'],
  ['dnom', 'dnom', 'Denominators'],
  ['case', 'case', 'Signs that stand with capitals'],
  ['init', 'init', 'At the beginning of a word'],
  ['fina', 'fina', 'At the end of a word'],
  ['medi', 'medi', 'In the middle of a word'],
  ['zero', 'zero', 'A nought with a stroke'],
  ['hist', 'hist', 'Historical forms'],
];

export interface Found {
  readonly tag: string;
  readonly about: string;
  readonly text: string;
}
/** Rules that the names of the letters ask for: a.sc, one.onum, a.ss01, f_i. */
export function rulesFromNames(f: Font): Found[] {
  const out: Found[] = [];
  const by = new Map<string, { about: string; rules: string[] }>();
  const put = (tag: string, about: string, rule: string) => {
    const one = by.get(tag) ?? { about, rules: [] };
    one.rules.push(rule);
    by.set(tag, one);
  };
  for (const n of f.order) {
    const dot = n.lastIndexOf('.');
    if (dot > 0) {
      const [base, end] = [n.slice(0, dot), n.slice(dot + 1)];
      if (!f.glyphs[base]) continue;
      const set = /^ss(\d\d)$/.exec(end);
      if (set && Number(set[1]) >= 1 && Number(set[1]) <= 20) put(end, `Style set ${Number(set[1])}`, `sub ${base} by ${n};`);
      const known = SUFFIXES.find(([s]) => s === end);
      if (known) put(known[1], known[2], `sub ${base} by ${n};`);
    } else if (n.includes('_')) {
      const parts = n.split('_');
      if (parts.length > 1 && parts.every((p) => f.glyphs[p])) put('liga', 'Ligatures', `sub ${parts.join(' ')} by ${n};`);
    }
  }
  // Longer ligatures come first, or they would never be reached.
  const long = (r: string) => r.split(' by ')[0].split(' ').length;
  for (const [tag, one] of by) {
    const rules = tag === 'liga' ? [...one.rules].sort((a, b) => long(b) - long(a)) : one.rules;
    out.push({ tag, about: one.about, text: `feature ${tag} {\n${rules.map((r) => `  ${r}`).join('\n')}\n} ${tag};\n` });
  }
  return out;
}

/* ------------------------------------------------------------------------------ ready-made -- */

/** The feature as it stands in a text of rules, from "feature x {" to "} x;". */
export function featureIn(rules: string, tag: string): { from: number; to: number } | null {
  const a = new RegExp(`(^|\\n)[ \\t]*feature[ \\t]+${tag}[ \\t\\n]*[^{;]*\\{`).exec(rules);
  if (!a) return null;
  const from = a.index + a[1].length;
  const b = new RegExp(`\\}[ \\t\\n]*${tag}[ \\t\\n]*;[ \\t]*\\n?`).exec(rules.slice(from));
  return b ? { from, to: from + b.index + b[0].length } : null;
}
/** Puts rules in, in place of what the same feature had. */
export function withFeature(rules: string, tag: string, text: string): string {
  const at = featureIn(rules, tag);
  if (at) return rules.slice(0, at.from) + text + rules.slice(at.to);
  return `${rules.trimEnd()}${rules.trim() ? '\n\n' : ''}${text}`;
}

const digits = 'zero one two three four five six seven eight nine'.split(' ');
export const READY: readonly { readonly tag: string; readonly name: string; readonly about: string; readonly make: (f: Font) => string }[] = [
  {
    tag: 'frac',
    name: 'Fractions',
    about: 'Turns 1/2 into a fraction. Needs figures named one.numr and one.dnom, and the sign “fraction”.',
    make: (f) => {
      const [top, foot] = ['numr', 'dnom'].map((s) => digits.filter((d) => f.glyphs[d] && f.glyphs[`${d}.${s}`]));
      const slash = f.glyphs.fraction ? 'fraction' : 'slash';
      if (!top.length || !foot.length) return '';
      return [
        'feature frac {',
        `  sub ${list(top)} by ${list(top.map((d) => `${d}.numr`))};`,
        ...(slash === 'fraction' ? ['  sub slash by fraction;'] : []),
        `  sub [${slash} ${foot.map((d) => `${d}.dnom`).join(' ')}] ${list(top.filter((d) => foot.includes(d)).map((d) => `${d}.numr`))}' by ${list(top.filter((d) => foot.includes(d)).map((d) => `${d}.dnom`))};`,
        '} frac;',
        '',
      ].join('\n');
    },
  },
  {
    tag: 'calt',
    name: 'Letters that take turns',
    about: 'Handwriting looks less like type when two alike letters differ. Uses second forms named a.alt.',
    make: (f) => {
      const pairs = f.order.filter((n) => n.endsWith('.alt') && f.glyphs[n.slice(0, -4)]).map((n) => [n.slice(0, -4), n] as const);
      if (!pairs.length) return '';
      const [first, other] = [pairs.map((p) => p[0]), pairs.map((p) => p[1])];
      // One letter may stand between two that are alike.
      return `feature calt {\n  @first = ${list(first)};\n  @other = ${list(other)};\n${pairs.map(([a, b]) => `  sub ${a} ${a}' by ${b};\n  sub ${a} [@first @other] ${a}' by ${b};`).join('\n')}\n} calt;\n`;
    },
  },
  {
    tag: 'locl',
    name: 'Forms for a language',
    about: 'Another form of a letter where a text is marked as being in that language. An example to change.',
    make: () => 'feature locl {\n  script latn;\n  language ROM;\n  sub uni015F by uni0219;\n  sub uni0163 by uni021B;\n} locl;\n',
  },
];

/** Tags of scripts as programs ask for them, for a font of an Indian script. */
const SCRIPTS: readonly (readonly [number, number, string, string])[] = [
  [0x900, 0x97f, 'dev2', 'deva'],
  [0x980, 0x9ff, 'bng2', 'beng'],
  [0xa00, 0xa7f, 'gur2', 'guru'],
  [0xa80, 0xaff, 'gjr2', 'gujr'],
  [0xb80, 0xbff, 'tml2', 'taml'],
  [0xc00, 0xc7f, 'tel2', 'telu'],
  [0xc80, 0xcff, 'knd2', 'knda'],
  [0xd00, 0xd7f, 'mlm2', 'mlym'],
];
/** What the font has to say of the scripts it is for. */
export function languages(f: Font): string {
  const have = byCode(f);
  const mine = SCRIPTS.filter(([a, b]) => [...have.keys()].some((c) => c >= a && c <= b));
  return ['languagesystem DFLT dflt;', 'languagesystem latn dflt;', ...mine.flatMap(([, , two, one]) => [`languagesystem ${two} dflt;`, `languagesystem ${one} dflt;`])].join('\n') + '\n';
}
/** Conjuncts of an Indian script by their names: k_ssa stands for the letters with the virama between them. */
export function conjuncts(f: Font): Found | null {
  const lines: string[] = [];
  for (const n of f.order) {
    const m = /^uni([0-9A-F]{4})(?:([0-9A-F]{4}))+$/.exec(n);
    if (!m) continue;
    const codes = n.slice(3).match(/.{4}/g) ?? [];
    const names = codes.map((c) => byCode(f).get(Number.parseInt(c, 16)) ?? nameOf(Number.parseInt(c, 16)));
    if (names.length > 1 && names.every((x) => f.glyphs[x])) lines.push(`sub ${names.join(' ')} by ${n};`);
  }
  if (!lines.length) return null;
  lines.sort((a, b) => b.split(' ').length - a.split(' ').length);
  return { tag: 'akhn', about: 'Conjuncts, by names such as uni0915094D0937', text: `feature akhn {\n${lines.map((l) => `  ${l}`).join('\n')}\n} akhn;\n` };
}
