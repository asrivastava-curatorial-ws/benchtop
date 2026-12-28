/** A font for a web page: WOFF2 files by script, the style sheet that loads only what a page needs, and a page to try it. */
import { smallerFont, toWoff2 } from './engine';
import { byCode, type Font } from './model';

export interface Part {
  readonly id: string;
  readonly name: string;
  readonly ranges: readonly (readonly [number, number])[];
}
/** Scripts as pages use them: digits and signs go with Latin. */
export const PARTS: readonly Part[] = [
  {
    id: 'latin',
    name: 'Latin, figures, signs',
    ranges: [
      [0x20, 0x7e],
      [0xa0, 0xff],
      [0x131, 0x131],
      [0x152, 0x153],
      [0x2bb, 0x2bc],
      [0x2c6, 0x2c6],
      [0x2da, 0x2da],
      [0x2dc, 0x2dc],
      [0x2000, 0x206f],
      [0x20ac, 0x20ac],
      [0x20b9, 0x20b9],
      [0x2122, 0x2122],
      [0x2190, 0x2193],
      [0x2212, 0x2215],
      [0xfeff, 0xfeff],
      [0xfffd, 0xfffd],
    ],
  },
  {
    id: 'latin-more',
    name: 'More of Latin',
    ranges: [
      [0x100, 0x130],
      [0x132, 0x151],
      [0x154, 0x2ba],
      [0x2bd, 0x2c5],
      [0x2c7, 0x2cc],
      [0x2ce, 0x2d7],
      [0x2dd, 0x2ff],
      [0x300, 0x36f],
      [0x1d00, 0x1dbf],
      [0x1e00, 0x1eff],
      [0x20a0, 0x20ab],
      [0x20ad, 0x20b8],
      [0x20ba, 0x20c0],
      [0x2c60, 0x2c7f],
      [0xa720, 0xa7ff],
      [0xfb00, 0xfb06],
    ],
  },
  {
    id: 'greek',
    name: 'Greek',
    ranges: [
      [0x370, 0x3ff],
      [0x1f00, 0x1fff],
    ],
  },
  {
    id: 'cyrillic',
    name: 'Cyrillic',
    ranges: [
      [0x400, 0x52f],
      [0x1c80, 0x1c88],
      [0x2de0, 0x2dff],
      [0xa640, 0xa69f],
    ],
  },
  {
    id: 'devanagari',
    name: 'Devanagari',
    ranges: [
      [0x900, 0x97f],
      [0x1cd0, 0x1cf9],
      [0x200c, 0x200d],
      [0x20b9, 0x20b9],
      [0x25cc, 0x25cc],
      [0xa830, 0xa839],
      [0xa8e0, 0xa8ff],
    ],
  },
  {
    id: 'bengali',
    name: 'Bengali',
    ranges: [
      [0x980, 0x9fe],
      [0x200c, 0x200d],
      [0x20b9, 0x20b9],
      [0x25cc, 0x25cc],
      [0x951, 0x952],
      [0x964, 0x965],
    ],
  },
  {
    id: 'gurmukhi',
    name: 'Gurmukhi',
    ranges: [
      [0xa01, 0xa76],
      [0x200c, 0x200d],
      [0x25cc, 0x25cc],
      [0x964, 0x965],
    ],
  },
  {
    id: 'gujarati',
    name: 'Gujarati',
    ranges: [
      [0xa81, 0xaff],
      [0x200c, 0x200d],
      [0x25cc, 0x25cc],
      [0x964, 0x965],
    ],
  },
  {
    id: 'tamil',
    name: 'Tamil',
    ranges: [
      [0xb82, 0xbfa],
      [0x200c, 0x200d],
      [0x25cc, 0x25cc],
      [0x964, 0x965],
    ],
  },
  {
    id: 'telugu',
    name: 'Telugu',
    ranges: [
      [0xc00, 0xc7f],
      [0x200c, 0x200d],
      [0x25cc, 0x25cc],
      [0x964, 0x965],
    ],
  },
  {
    id: 'kannada',
    name: 'Kannada',
    ranges: [
      [0xc80, 0xcf3],
      [0x200c, 0x200d],
      [0x25cc, 0x25cc],
      [0x964, 0x965],
    ],
  },
  {
    id: 'malayalam',
    name: 'Malayalam',
    ranges: [
      [0xd00, 0xd7f],
      [0x200c, 0x200d],
      [0x25cc, 0x25cc],
      [0x964, 0x965],
    ],
  },
];
const inRange = (p: Part, c: number) => p.ranges.some(([a, b]) => c >= a && c <= b);
/** Parts that a font has letters for, each with how many; what belongs to none comes last. */
export function partsOf(f: Font): { part: Part; codes: number[] }[] {
  const all = [...byCode(f).keys()].sort((a, b) => a - b);
  const letters = (p: Part, c: number) => inRange(p, c) && !(c >= 0x2000 && c <= 0x25ff) && c !== 0x964 && c !== 0x965;
  const out = PARTS.filter((p) => all.some((c) => letters(p, c))).map((part) => ({ part, codes: all.filter((c) => inRange(part, c)) }));
  const used = new Set(out.flatMap((p) => p.codes));
  const rest = all.filter((c) => !used.has(c) && c >= 0x20);
  if (rest.length) {
    const ranges: [number, number][] = [];
    for (const c of rest) {
      const last = ranges[ranges.length - 1];
      if (last && c === last[1] + 1) last[1] = c;
      else ranges.push([c, c]);
    }
    out.push({ part: { id: 'more', name: 'Everything else', ranges }, codes: rest });
  }
  return out;
}
const hex = (c: number) => c.toString(16).toUpperCase().padStart(4, '0');
const range = (p: Part) => p.ranges.map(([a, b]) => (a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`)).join(', ');
const clean = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export interface WebFile {
  readonly name: string;
  readonly data: Uint8Array | string;
}
/** The files of a kit: fonts, fonts.css, index.html. */
export async function webKit(f: Font, font: Uint8Array, which: ReadonlySet<string>, slug: string, step: (n: number, of: number) => void = () => {}): Promise<WebFile[]> {
  const parts = partsOf(f).filter((p) => which.has(p.part.id));
  const out: WebFile[] = [];
  const css: string[] = [];
  const family = f.info.family.replace(/["\\]/g, '');
  for (const [i, { part, codes }] of parts.entries()) {
    step(i, parts.length);
    const one = await smallerFont(font, codes);
    if (!one.length) continue;
    const name = `${slug}-${part.id}.woff2`;
    out.push({ name, data: await toWoff2(one) });
    css.push(`/* ${part.name} */
@font-face {
  font-family: "${family}";
  font-style: ${f.info.italic ? 'italic' : 'normal'};
  font-weight: ${f.info.weight};
  font-display: swap;
  src: url("${name}") format("woff2");
  unicode-range: ${range(part)};
}`);
  }
  step(parts.length, parts.length);
  const about = [f.info.copyright, f.info.licence, f.info.licenceUrl].filter(Boolean).join('\n   ').replace(/\*\//g, '* /');
  out.push({ name: 'fonts.css', data: `/* ${family} ${f.info.style}, version ${f.info.version}${about ? `\n   ${about}` : ''} */\n\n${css.join('\n\n')}\n` });
  out.push({
    name: 'index.html',
    data: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${clean(family)}</title>
<link rel="stylesheet" href="fonts.css">
<style>
  body { margin: 2rem auto; max-width: 50rem; padding: 0 1rem; font: 1.2rem/1.5 "${clean(family)}", sans-serif; font-weight: ${f.info.weight}; }
  h1 { font-size: clamp(2.5rem, 9vw, 5rem); font-weight: inherit; margin: 0 0 1rem; }
  pre { font: .85rem/1.5 ui-monospace, monospace; background: #f3f4f5; padding: 1rem; overflow: auto; }
</style>
<h1>${clean(family)}</h1>
<p contenteditable>The quick brown fox jumps over the lazy dog. 0123456789</p>
<pre>&lt;link rel="stylesheet" href="fonts.css"&gt;
body { font-family: "${clean(family)}", sans-serif; }</pre>
</html>
`,
  });
  if (f.info.licence) out.push({ name: 'LICENCE.txt', data: `${[f.info.copyright, f.info.licence, f.info.licenceUrl].filter(Boolean).join('\n\n')}\n` });
  return out;
}
