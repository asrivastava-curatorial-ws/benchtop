/** Letters made of others: accents set on their letters by anchors, or where they belong by their shapes. */
import type { Matrix } from '../vector';
import { addGlyphs, byCode, changeGlyph, drawn, type Font, isEmpty, nameOf, newGlyph, type Part } from './model';

/** Signs that stand by themselves, for combining ones the font lacks. */
const ALONE: Readonly<Record<number, number>> = {
  768: 0x60,
  769: 0xb4,
  770: 0x2c6,
  771: 0x2dc,
  772: 0xaf,
  774: 0x2d8,
  775: 0x2d9,
  776: 0xa8,
  778: 0x2da,
  779: 0x2dd,
  780: 0x2c7,
  806: 0x2c,
  807: 0xb8,
  808: 0x2db,
};
/** Marks that hang below, and those that touch their letter. */
const BELOW = new Set([0x323, 0x324, 0x325, 0x326, 0x327, 0x328, 0x32d, 0x32e, 0x330, 0x331]);
const TOUCHING = new Set([0x327, 0x328]);

/** The letters a character is made of, or null: á is a and an acute. */
export function madeOf(code: number): number[] | null {
  const t = [...String.fromCodePoint(code).normalize('NFD')].map((c) => c.codePointAt(0) as number);
  return t.length > 1 ? t : null;
}
const at = (x: number, y: number): Matrix => [1, 0, 0, 1, Math.round(x), Math.round(y)];

/** The parts for a character, or why it cannot be made. */
export function partsFor(f: Font, code: number): { parts: Part[]; width: number } | { lacks: number[] } | null {
  const made = madeOf(code);
  if (!made) return null;
  const have = byCode(f);
  const known = (c: number) => {
    const n = have.get(c);
    return n && !isEmpty(f.glyphs[n]) ? n : undefined;
  };
  const above = made.slice(1).some((c) => !BELOW.has(c));
  // i and j lose their dot under a sign.
  const dotless = above ? ({ 105: 0x131, 106: 0x237 } as Record<number, number>)[made[0]] : undefined;
  const base = (dotless && known(dotless)) || known(made[0]);
  const marks = made.slice(1).map((c) => ({ code: c, name: known(c) ?? (ALONE[c] ? known(ALONE[c]) : undefined) }));
  const lacks = [...(base ? [] : [made[0]]), ...marks.filter((m) => !m.name).map((m) => m.code)];
  if (!base || lacks.length) return { lacks };
  const parts: Part[] = [{ glyph: base, m: at(0, 0) }];
  const g = f.glyphs[base];
  const box = drawn(f, base).box as NonNullable<ReturnType<typeof drawn>['box']>;
  const lean = Math.tan((-f.info.angle * Math.PI) / 180);
  let top = box.y + box.h;
  let foot = box.y;
  // Where the last mark stands: the next one goes on it.
  let hold: { name: string; x: number; y: number } | null = null;
  for (const m of marks) {
    const mark = f.glyphs[m.name as string];
    const b = drawn(f, mark.name).box as NonNullable<typeof box>;
    const own = mark.anchors.find((a) => a.name.startsWith('_') && (hold ? f.glyphs[hold.name].anchors : g.anchors).some((x) => x.name === a.name.slice(1)));
    let [x, y] = [0, 0];
    if (own) {
      const to = (hold ? f.glyphs[hold.name].anchors : g.anchors).find((a) => a.name === own.name.slice(1)) as { x: number; y: number };
      [x, y] = [(hold?.x ?? 0) + to.x - own.x, (hold?.y ?? 0) + to.y - own.y];
    } else {
      const below = BELOW.has(m.code);
      const gap = f.upm * 0.045;
      if (TOUCHING.has(m.code)) y = Math.min(0, foot) - Math.max(0, b.y + b.h);
      else if (below) y = Math.min(foot, 0) - gap - (b.y + b.h);
      // A sign drawn over the small letters keeps its place there, and rises over tall ones.
      else y = b.y > f.lines.small * 0.98 && top <= f.lines.small * 1.08 && !hold ? 0 : top + gap - b.y;
      const middle = box.x + box.w / 2 + (y + b.y + b.h / 2 - (box.y + box.h / 2)) * lean;
      x = m.code === 0x328 ? box.x + box.w - b.x - b.w : middle - (b.x + b.w / 2);
    }
    parts.push({ glyph: mark.name, m: at(x, y) });
    hold = { name: mark.name, x: Math.round(x), y: Math.round(y) };
    if (BELOW.has(m.code)) foot = Math.min(foot, b.y + y);
    else top = Math.max(top, b.y + b.h + y);
  }
  return { parts, width: g.width };
}
/** Makes every character that can be made of what the font has.  Letters that are drawn already stay. */
export function withAccents(f: Font, codes: Iterable<number>, again = false): { font: Font; made: string[]; lacks: number[] } {
  let font = f;
  const made: string[] = [];
  const lacks = new Set<number>();
  for (const c of codes) {
    const name = byCode(font).get(c) ?? nameOf(c);
    const old = font.glyphs[name];
    if (old && !isEmpty(old) && !(again && old.parts.length && !old.paths.length)) continue;
    const p = partsFor(font, c);
    if (!p) continue;
    if ('lacks' in p) {
      for (const l of p.lacks) lacks.add(l);
      continue;
    }
    font = old ? changeGlyph(font, name, { parts: p.parts, paths: [], width: p.width }) : addGlyphs(font, [newGlyph(name, { codes: [c], parts: p.parts, width: p.width })]);
    made.push(name);
  }
  return { font, made, lacks: [...lacks] };
}
