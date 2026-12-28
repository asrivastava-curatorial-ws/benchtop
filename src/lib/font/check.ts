/** What could be wrong with a font, told in plain words, with the letters concerned. */

import { segmentsOf } from '../vector';
import { byCode, drawn, type Font, goodName, isEmpty } from './model';
import { areaOf, directed, extremesOf } from './shape';

export type Mend = 'direction' | 'extremes' | 'round' | 'open' | 'space' | 'clip' | 'empty';
export interface Finding {
  /** 'bad' must be put right; 'look' is worth a look. */
  readonly level: 'bad' | 'look';
  readonly text: string;
  readonly glyphs?: readonly string[];
  readonly mend?: Mend;
}

export function checked(f: Font): Finding[] {
  const out: Finding[] = [];
  const say = (level: Finding['level'], text: string, glyphs?: readonly string[], mend?: Mend) => {
    if (!glyphs || glyphs.length) out.push({ level, text, ...(glyphs ? { glyphs } : {}), ...(mend ? { mend } : {}) });
  };
  const have = byCode(f);
  const own = f.order.filter((n) => f.glyphs[n].own);
  const count = (n: number, one: string, many: string) => (n === 1 ? `One letter ${one}` : `${n} letters ${many}`);
  if (!f.info.family.trim()) say('bad', 'The font has no name.');
  if (!f.info.style.trim()) say('bad', 'The font has no style: Regular, Bold and so on.');
  if (!have.has(0x20)) say('bad', 'There is no space.', undefined, 'space');
  else if (f.glyphs[have.get(0x20) as string].width <= 0) say('bad', 'The space has no width.', [have.get(0x20) as string], 'space');
  if (have.has(0x20) && !have.has(0xa0)) say('look', 'The space that does not break lines (U+00A0) is missing; some programs show a box for it.', undefined, 'space');
  const empty = own.filter((n) => isEmpty(f.glyphs[n]) && f.glyphs[n].codes.some((c) => c > 0x20 && c !== 0xa0 && c !== 0xad && !(c >= 0x2000 && c <= 0x200f) && c !== 0xfeff));
  if (empty.length) say('look', `${count(empty.length, 'is', 'are')} not drawn yet. They would show as nothing at all.`, empty, 'empty');
  const open = own.filter((n) => f.glyphs[n].paths.some((p) => !p.closed));
  if (open.length) say('bad', `${count(open.length, 'has', 'have')} open lines, which are not ink.`, open, 'open');
  const turned = own.filter((n) => {
    const p = f.glyphs[n].paths.filter((x) => x.closed);
    return p.length && directed(p).some((d, i) => areaOf(d) > 0 !== areaOf(p[i]) > 0);
  });
  if (turned.length) say('bad', `${count(turned.length, 'has a line that runs', 'have lines that run')} the wrong way round, so that a hole may be filled.`, turned, 'direction');
  const rough = own.filter((n) => f.glyphs[n].paths.some((p) => p.nodes.some((x) => [x.x, x.y, ...(x.hin ?? []), ...(x.hout ?? [])].some((v) => Math.abs(v - Math.round(v)) > 1e-6))));
  if (rough.length) say('look', `${count(rough.length, 'has', 'have')} points between whole numbers; they are rounded when the font is written.`, rough, 'round');
  const bare = own.filter((n) => !f.glyphs[n].rough && f.glyphs[n].paths.some((p) => segmentsOf(p).some((s) => extremesOf(s).length)));
  if (bare.length)
    say('look', `${count(bare.length, 'has', 'have')} curves without a point where they are widest or highest. Programs draw such letters less evenly at small sizes.`, bare, 'extremes');
  const heavy = own.filter((n) => f.glyphs[n].paths.reduce((s, p) => s + p.nodes.length, 0) > 260);
  if (heavy.length) say('look', `${count(heavy.length, 'has', 'have')} very many points. “Fewer points” makes them lighter.`, heavy);
  const high = f.order.filter((n) => {
    const b = drawn(f, n).box;
    return b && (b.y + b.h > f.lines.ascender + f.upm * 0.12 || b.y < f.lines.descender - f.upm * 0.12);
  });
  if (high.length > 0 && high.length < f.order.length * 0.5) say('look', `${count(high.length, 'reaches', 'reach')} far over the font’s lines and may touch the line above or below.`, high, 'clip');
  const names = own.filter((n) => n !== '.notdef' && goodName(n) !== n);
  if (names.length) say('bad', `${count(names.length, 'has a name', 'have names')} that other programs do not take: only A to Z, a to z, digits, dots and underscores, and no digit first.`, names);
  const twice = new Map<number, string[]>();
  for (const n of f.order) for (const c of f.glyphs[n].codes) twice.set(c, [...(twice.get(c) ?? []), n]);
  const double = [...twice.values()].filter((l) => l.length > 1).flat();
  if (double.length) say('bad', 'Some characters belong to more than one letter; only the first is shown.', [...new Set(double)]);
  const lost = own.filter((n) => f.glyphs[n].parts.some((p) => !f.glyphs[p.glyph]));
  if (lost.length) say('bad', `${count(lost.length, 'is', 'are')} made of a letter that is not there.`, lost);
  if (f.info.mono) {
    const widths = new Map<number, string[]>();
    for (const n of f.order) if (f.glyphs[n].width > 0) widths.set(f.glyphs[n].width, [...(widths.get(f.glyphs[n].width) ?? []), n]);
    const most = [...widths.values()].sort((a, b) => b.length - a.length)[0] ?? [];
    const others = [...widths.values()].filter((l) => l !== most).flat();
    if (others.length) say('bad', 'The font says that all letters have one width, and some have another.', others);
  }
  if (f.lines.ascender <= 0 || f.lines.descender > 0) say('bad', 'The ascender has to be above the line the letters stand on, and the descender not above it.');
  const far = f.pairs.filter((p) => Math.abs(p.by) > f.upm * 0.25);
  if (far.length)
    say(
      'look',
      `Distances of more than a quarter of the size: ${far
        .slice(0, 5)
        .map((p) => `${p.left} ${p.right}`)
        .join(', ')}${far.length > 5 ? '…' : ''}.`,
    );
  const nobody = f.pairs.filter((p) => [p.left, p.right].some((n, i) => (n.startsWith('@') ? !f.groups.some((g) => g.name === n.slice(1) && g.side === (i ? 'right' : 'left')) : !f.glyphs[n])));
  if (nobody.length) say('look', `${nobody.length} distances are for letters or groups that are not there; they are left out.`);
  if (!f.info.licence.trim()) say('look', 'No licence is given. People who get the font cannot tell what they may do with it.');
  else if (f.base && /reserved font name/i.test(`${f.info.licence} ${f.info.copyright}`)) say('look', 'The licence reserves the font’s name: a changed font has to be called something else.');
  if (f.info.embedding === 2) say('look', 'The font says that it may not be put into documents.');
  return out;
}
