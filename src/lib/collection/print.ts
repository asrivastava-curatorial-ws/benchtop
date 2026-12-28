/** What a collection prints: labels, cards, registers, letters and sheets, each as a page of its own in HTML. */
import { toSVG } from 'bwip-js/generic';
import { PRESETS, type Sheet } from '../mail-merge';
import { chartSvg } from '../svg-chart';
import { escapeHtml } from '../text';
import type { Field } from './kinds';
import { fineFor, groupOf, type Late, reminder } from './lending';
import {
  amount,
  bareName,
  type Collection,
  type Copy,
  type CountResult,
  copyById,
  EVENTS,
  eventsOf,
  type Found,
  type Item,
  isEmptyValue,
  kindOf,
  type Loan,
  listOf,
  makersOf,
  type Person,
  personById,
  placePath,
  STATES,
  shown,
  tally,
  textOf,
  titleOf,
  today,
  yearOf,
} from './model';

const e = escapeHtml;
export const money = (c: Collection, n: number): string => `${c.settings.currency}${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/* ------------------------------------------------------------------------- the page -- */

const FONT = `font-family: Barlow, 'Benchtop Sans', 'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Kannada', 'Noto Sans Tamil', 'Noto Sans Telugu', sans-serif;`;
export interface Paper {
  size: 'A4' | 'A3' | 'A5' | 'Letter';
  landscape?: boolean;
}
export interface Printed {
  title: string;
  html: string;
  paper: Paper;
}
const page = (title: string, paper: Paper, css: string, body: string, margin = '14mm 12mm'): Printed => ({
  title,
  paper,
  html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${e(title)}</title>
<style>
@page { size: ${paper.size}${paper.landscape ? ' landscape' : ''}; margin: ${margin}; }
* { box-sizing: border-box; }
html, body { margin: 0; background: #fff; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { ${FONT} font-size: 10pt; line-height: 1.35; }
h1 { margin: 0 0 1mm; font-size: 15pt; }
h2 { margin: 6mm 0 2mm; font-size: 11.5pt; break-after: avoid; }
p { margin: 0 0 2mm; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 1mm 1.4mm; border: 0.2mm solid #888; text-align: left; vertical-align: top; }
th { background: #e9ebee; font-weight: 600; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
.n { text-align: right; font-variant-numeric: tabular-nums; }
.soft { color: #444; }
svg { display: block; }
${css}
</style>
</head>
<body>
${body}
</body>
</html>
`,
});
const heading = (c: Collection, title: string, under = '') =>
  `<header><h1>${e(title)}</h1><p class="soft">${e([c.settings.owner || c.settings.name, under, `printed on ${today()}`].filter(Boolean).join(', '))}</p></header>`;

/* --------------------------------------------------------------------------- labels -- */

export type Code = 'code128' | 'code39' | 'qrcode' | 'datamatrix' | 'none';
export const CODES: Readonly<Record<Code, string>> = { code128: 'Bars (Code 128)', code39: 'Bars (Code 39)', qrcode: 'QR code', datamatrix: 'Data Matrix', none: 'No code' };
export type LabelKind = 'number' | 'spine' | 'object' | 'caption';
export const LABEL_KINDS: Readonly<Record<LabelKind, string>> = { number: 'Number with its code', spine: 'Back of the book', object: 'Tag for an object', caption: 'Caption for the visitors' };
export const SHEETS: readonly { id: string; name: string; w: number; h: number; sheet: Sheet }[] = [
  ...PRESETS.flatMap((p) => (p.group === 'Labels' && p.sheet ? [{ id: p.id, name: p.name, w: p.card.w, h: p.card.h, sheet: p.sheet }] : [])),
  { id: 'l7159', name: 'Labels 63.5 × 33.9 mm, 24 per A4 (L7159)', w: 63.5, h: 33.9, sheet: { paper: [210, 297], cols: 3, rows: 8, left: 7.2, top: 12.9, pitchX: 66.04, pitchY: 33.9 } },
  { id: 'a4-40', name: 'Labels 48.5 × 25.4 mm, 40 per A4', w: 48.5, h: 25.4, sheet: { paper: [210, 297], cols: 4, rows: 10, left: 8, top: 21.5, pitchX: 48.5, pitchY: 25.4 } },
  { id: 'a4-8', name: 'Cards 90 × 62 mm, 8 per A4', w: 90, h: 62, sheet: { paper: [210, 297], cols: 2, rows: 4, left: 15, top: 18, pitchX: 90, pitchY: 65 } },
  { id: 'roll-50', name: 'Label printer, 50 × 25 mm', w: 50, h: 25, sheet: { paper: [50, 25], cols: 1, rows: 1, left: 0, top: 0, pitchX: 50, pitchY: 25 } },
  { id: 'roll-38', name: 'Label printer, 38 × 25 mm', w: 38, h: 25, sheet: { paper: [38, 25], cols: 1, rows: 1, left: 0, top: 0, pitchX: 38, pitchY: 25 } },
];
export interface LabelWish {
  kind: LabelKind;
  code: Code;
  sheet: { w: number; h: number; sheet: Sheet };
  /** Labels already used on the first sheet. */
  skip: number;
  lines: boolean;
  /** The institution's name on every label. */
  owner: boolean;
}
/** A code as a drawing that fills its box. */
export function codeSvg(code: Code, text: string): string {
  if (code === 'none' || !text) return '';
  const flat = code === 'code128' || code === 'code39';
  try {
    const svg = toSVG({ bcid: code, text, ...(flat ? { height: 10, includetext: false } : { eclevel: 'M' }), padding: 0 } as Parameters<typeof toSVG>[0]);
    return svg.replace('<svg ', `<svg preserveAspectRatio="${flat ? 'none' : 'xMidYMid meet'}" width="100%" height="100%" `);
  } catch {
    // Code 39 has no small letters, for instance.
    return code === 'code39' ? codeSvg('code128', text) : '';
  }
}
function labelBody(c: Collection, f: Found, w: LabelWish): string {
  const owner = c.settings.owner || c.settings.name;
  const { h } = w.sheet;
  const flat = w.code === 'code128' || w.code === 'code39';
  const top = w.owner ? `<div class="owner">${e(owner)}</div>` : '';
  if (w.kind === 'spine') {
    const call = f.copy.call || textOf(f.item.values.class) || f.copy.number;
    const parts = call.split(/\s+/).filter(Boolean);
    const longest = Math.max(...parts.map((p) => p.length), 3);
    const size = Math.min((h - 3) / (parts.length * 1.2), (w.sheet.w - 4) / (longest * 0.62), 9);
    return `<div class="spine" style="font-size:${size.toFixed(2)}mm">${parts.map((p) => `<div>${e(p)}</div>`).join('')}</div>`;
  }
  if (w.kind === 'caption') {
    const t = (id: string) => textOf(f.item.values[id], ', ');
    const by = listOf(f.item.values.authors).map(bareName).join(', ');
    const line = [by, t('place'), t('year')].filter(Boolean).join(', ');
    return `<div class="caption"><h3>${e(titleOf(f.item))}</h3>${line ? `<p>${e(line)}</p>` : ''}${t('materials') || t('medium') ? `<p>${e(t('medium') || t('materials'))}</p>` : ''}${t('summary') ? `<p class="text">${e(t('summary'))}</p>` : ''}<p class="small">${e([f.copy.number, t('credit')].filter(Boolean).join('  '))}</p></div>`;
  }
  const number = f.copy.number;
  const name = `<div class="name">${e(titleOf(f.item))}</div>`;
  const place = w.kind === 'object' ? `<div class="where">${e(placePath(c, f.copy.place))}</div>` : '';
  if (w.code !== 'none' && !flat)
    return `<div class="side"><div class="square">${codeSvg(w.code, number)}</div><div class="words">${top}<div class="num">${e(number)}</div>${name}${place}</div></div>`;
  return `<div class="stack">${top}${w.kind === 'object' || h > 24 ? name : ''}${flat ? `<div class="bars">${codeSvg(w.code, number)}</div>` : ''}<div class="num">${e(number)}</div>${place}</div>`;
}
export function labels(c: Collection, copies: readonly Found[], w: LabelWish): Printed {
  const s = w.sheet.sheet;
  const each = s.cols * s.rows;
  const cells: (Found | null)[] = [...Array.from({ length: Math.min(w.skip, each - 1) }, () => null), ...copies];
  const pages: string[] = [];
  for (let p = 0; p * each < cells.length; p++)
    pages.push(
      `<section>${cells
        .slice(p * each, (p + 1) * each)
        .map((f, i) =>
          f
            ? `<div class="label${w.lines ? ' line' : ''}" style="left:${(s.left + (i % s.cols) * s.pitchX).toFixed(2)}mm;top:${(s.top + Math.floor(i / s.cols) * s.pitchY).toFixed(2)}mm">${labelBody(c, f, w)}</div>`
            : '',
        )
        .join('')}</section>`,
    );
  const [pw, ph] = s.paper;
  const roll = pw < 100;
  const css = `
section { position: relative; width: ${pw}mm; height: ${ph - 0.1}mm; overflow: hidden; break-after: page; }
section:last-child { break-after: auto; }
.label { position: absolute; width: ${w.sheet.w}mm; height: ${w.sheet.h}mm; padding: 1.4mm 2mm; overflow: hidden; line-height: 1.15; }
.label.line { outline: 0.1mm solid #aaa; }
.owner { font-size: 2.3mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.name { font-size: 2.7mm; max-height: 6.4mm; overflow: hidden; }
.num { font-size: 3.4mm; font-weight: 600; letter-spacing: 0.02em; }
.where { font-size: 2.3mm; }
.stack { display: flex; flex-direction: column; height: 100%; text-align: center; gap: 0.5mm; }
.bars { flex: 1; min-height: 4mm; }
.side { display: flex; gap: 2mm; height: 100%; align-items: center; }
.square { flex: none; width: ${Math.min(w.sheet.h - 2.8, w.sheet.w * 0.45).toFixed(1)}mm; height: ${Math.min(w.sheet.h - 2.8, w.sheet.w * 0.45).toFixed(1)}mm; }
.words { min-width: 0; display: grid; gap: 0.6mm; }
.spine { display: grid; align-content: center; height: 100%; font-weight: 600; line-height: 1.2; }
.caption h3 { margin: 0 0 1mm; font-size: ${Math.min(6, w.sheet.h * 0.1).toFixed(1)}mm; line-height: 1.15; }
.caption p { margin: 0 0 0.8mm; font-size: ${Math.min(3.8, w.sheet.h * 0.062).toFixed(1)}mm; }
.caption .text { margin-top: 1.4mm; }
.caption .small { font-size: 2.4mm; }`;
  const out = page('Labels', { size: pw > 212 ? 'Letter' : 'A4' }, css, pages.join('\n') || '<p>Nothing was chosen.</p>', '0');
  return roll ? { ...out, html: out.html.replace(/size: A4;/, `size: ${pw}mm ${ph}mm;`) } : out;
}
/** Cards for the readers, the size of a bank card. */
export function memberCards(c: Collection, people: readonly Person[], code: Code): Printed {
  const flat = code === 'code128' || code === 'code39';
  const card = (p: Person) =>
    `<div class="card"><strong>${e(c.settings.owner || c.settings.name)}</strong><span class="who">${e(p.name)}</span><span>${e(groupOf(c, p).name)}${p.until ? `, until ${e(p.until)}` : ''}</span><div class="${flat ? 'bars' : 'square'}">${codeSvg(code, p.number)}</div><span class="num">${e(p.number)}</span></div>`;
  return page(
    'Cards',
    { size: 'A4' },
    `body { display: grid; grid-template-columns: repeat(2, 85.6mm); gap: 4mm 8mm; justify-content: center; }
.card { position: relative; display: grid; align-content: start; width: 85.6mm; height: 54mm; padding: 5mm; border: 0.2mm solid #999; border-radius: 3mm; break-inside: avoid; }
.who { margin-top: 2mm; font-size: 14pt; font-weight: 600; }
.bars { position: absolute; left: 5mm; right: 25mm; bottom: 9mm; height: 11mm; }
.square { position: absolute; right: 5mm; bottom: 5mm; width: 22mm; height: 22mm; }
.num { position: absolute; left: 5mm; bottom: 4mm; font-weight: 600; }`,
    people.map(card).join('\n'),
    '12mm',
  );
}
/** Cards for a drawer, 125 × 75 mm, four on a sheet. */
export function drawerCards(items: readonly Item[]): Printed {
  const card = (i: Item) => {
    const t = (id: string) => textOf(i.values[id], ', ');
    const first = listOf(i.values.authors)[0];
    const call = i.copies.find((x) => x.call)?.call ?? t('class');
    const made = [t('place'), t('publisher')].filter(Boolean).join(' : ');
    const body = [
      `${titleOf(i)}${t('subtitle') ? ` : ${t('subtitle')}` : ''}${first ? ` / ${listOf(i.values.authors).map(bareName).join(' ; ')}` : ''}.`,
      [t('edition'), [made, t('year')].filter(Boolean).join(', ')].filter(Boolean).join(' – '),
      [t('extent'), t('size'), t('format')].filter(Boolean).join(' ; ') + (t('series') ? ` – (${t('series')}${t('seriesNumber') ? ` ; ${t('seriesNumber')}` : ''})` : ''),
      ...(t('isbn') ? [`ISBN ${t('isbn')}`] : []),
    ].filter(Boolean);
    const traced = listOf(i.values.subjects).map((s, n) => `${n + 1}. ${s}.`);
    return `<div class="card"><div class="call">${call.split(/\s+/).map(e).join('<br>')}</div><div><strong>${e(first ? bareName(first) : titleOf(i))}</strong>${body.map((x) => `<p>${e(x)}</p>`).join('')}<p class="soft">${e(traced.join(' '))}</p></div><div class="no">${e(i.copies.map((x) => x.number).join(', '))}</div></div>`;
  };
  return page(
    'Catalogue cards',
    { size: 'A4', landscape: true },
    `body { display: grid; grid-template-columns: repeat(2, 125mm); gap: 6mm 10mm; justify-content: center; }
.card { position: relative; display: grid; grid-template-columns: 24mm 1fr; width: 125mm; height: 75mm; padding: 6mm 5mm; overflow: hidden; border: 0.2mm solid #999; font-size: 9pt; break-inside: avoid; }
.card p { margin: 0.8mm 0 0 4mm; text-indent: 0; }
.no { position: absolute; left: 5mm; bottom: 4mm; font-size: 8pt; }`,
    items.map(card).join('\n'),
    '12mm',
  );
}

/* ------------------------------------------------------------------------- registers -- */

/** The accession register: a line for every copy in the order of the numbers, with the sums. */
export function register(c: Collection, copies: readonly Found[], side: 'library' | 'museum', byPage = 0): Printed {
  const lib = side === 'library';
  const head = lib
    ? ['Date', 'Number', 'Author', 'Title', 'Place and publisher', 'Year', 'Pages', 'Volume', 'Source', 'Bill', 'Price', 'Class number', 'Withdrawn', 'Remarks']
    : ['Date', 'Number', 'Object', 'Description', 'Made by, place and date', 'Material and size', 'How and from whom', 'File or bill', 'Value', 'Place', 'Remarks'];
  const cells = ({ item, copy }: Found): string[] => {
    const t = (id: string) => textOf(item.values[id]);
    if (lib)
      return [
        copy.got ?? '',
        copy.number,
        makersOf(item),
        [titleOf(item), t('subtitle')].filter(Boolean).join(': '),
        [t('place'), t('publisher')].filter(Boolean).join(': '),
        t('year'),
        t('extent'),
        copy.part || t('volume'),
        copy.from ?? '',
        copy.bill ?? '',
        copy.price ?? '',
        copy.call || t('class'),
        copy.state === 'withdrawn'
          ? eventsOf(c, copy.id)
              .find((x) => x.what === 'state')
              ?.at.slice(0, 10) || 'yes'
          : '',
        copy.note ?? '',
      ];
    return [
      t('gotOn') || copy.got || '',
      copy.number,
      titleOf(item),
      t('summary'),
      [makersOf(item), t('place'), t('year')].filter(Boolean).join(', '),
      [t('materials'), t('size')].filter(Boolean).join('; '),
      [t('got'), t('gotFrom') || copy.from || ''].filter(Boolean).join(', '),
      t('gotPaper') || copy.bill || '',
      t('value') || t('cost') || copy.price || '',
      placePath(c, copy.place),
      copy.note ?? '',
    ];
  };
  const price = lib ? 10 : 8;
  const row = (f: Found) =>
    `<tr>${cells(f)
      .map((x, i) => `<td${i === price ? ' class="n"' : ''}>${e(x)}</td>`)
      .join('')}</tr>`;
  const sum = (of: readonly Found[]) => of.reduce((n, f) => n + amount(cells(f)[price]), 0);
  const total = (label: string, of: readonly Found[]) =>
    `<tr><th colspan="${price}">${e(label)}: ${of.length}</th><th class="n">${e(money(c, sum(of)))}</th><th colspan="${head.length - price - 1}"></th></tr>`;
  const parts: string[] = [];
  const step = byPage || copies.length || 1;
  for (let i = 0; i < Math.max(copies.length, 1); i += step) {
    const those = copies.slice(i, i + step);
    parts.push(
      `<table${i ? ' class="next"' : ''}><thead><tr>${head.map((h) => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${those.map(row).join('')}${byPage && copies.length > byPage ? total('On this page', those) : ''}${i + step >= copies.length ? total('All together', copies) : ''}</tbody></table>`,
    );
  }
  return page(
    lib ? 'Accession register' : 'Register of the collection',
    { size: 'A4', landscape: true },
    'body { font-size: 7.6pt; } .next { break-before: page; } td:first-child, td:nth-child(2) { white-space: nowrap; }',
    heading(c, lib ? 'Accession register' : 'Register of the collection') + parts.join(''),
    '10mm',
  );
}
/** Any table: the list as it stands on the screen, late loans, a count. */
export function listing(c: Collection, title: string, head: readonly string[], rows: readonly (readonly string[])[], under = '', numbers: ReadonlySet<number> = new Set()): Printed {
  return page(
    title,
    { size: 'A4', landscape: head.length > 5 },
    `body { font-size: ${head.length > 8 ? 8 : 9}pt; }`,
    `${heading(c, title, under)}<table><thead><tr>${head.map((h) => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x, i) => `<td${numbers.has(i) ? ' class="n"' : ''}>${e(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`,
  );
}

/* --------------------------------------------------------------------------- records -- */

const line = (f: Field, item: Item) => (isEmptyValue(item.values[f.id]) ? '' : `<tr><th>${e(f.label)}</th><td>${e(shown(f, item.values[f.id])).replace(/\n/g, '<br>')}</td></tr>`);
/** Everything about each record, with its pictures and what happened to it. */
export function sheets(c: Collection, items: readonly Item[], pictures: ReadonlyMap<string, string>, all: boolean): Printed {
  const one = (i: Item) => {
    const k = kindOf(c, i.kind);
    const fields = k.fields.filter((f) => all || !f.own);
    const groups = [...new Set(fields.map((f) => f.group))];
    const pics = i.photos.filter((p) => (all || !p.own) && pictures.has(p.id)).slice(0, 6);
    const history = all ? i.copies.flatMap((x) => eventsOf(c, x.id)).slice(0, 40) : [];
    return `<article><h1>${e(titleOf(i))}</h1><p class="soft">${e([k.name, i.copies.map((x) => x.number).join(', ')].filter(Boolean).join(', '))}</p>
${pics.length ? `<div class="pics">${pics.map((p) => `<figure><img src="${pictures.get(p.id)}" alt="">${p.note ? `<figcaption>${e(p.note)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
${groups
  .map((g) => {
    const rows = fields
      .filter((f) => f.group === g)
      .map((f) => line(f, i))
      .join('');
    return rows ? `<h2>${e(g)}</h2><table class="facts">${rows}</table>` : '';
  })
  .join('')}
${i.copies.length ? `<h2>${k.side === 'library' ? 'Copies' : 'Where it is'}</h2><table><thead><tr><th>Number</th><th>Place</th><th>State</th><th>Since</th><th>Note</th></tr></thead>${i.copies.map((x) => `<tr><td>${e(x.number)}</td><td>${e(placePath(c, x.place))}</td><td>${e(STATES[x.state])}</td><td>${e(x.got ?? '')}</td><td>${e([x.call, x.part, x.note].filter(Boolean).join(', '))}</td></tr>`).join('')}</table>` : ''}
${history.length ? `<h2>What happened to it</h2><table>${history.map((h) => `<tr><td>${e(h.at.slice(0, 10))}</td><td>${e(EVENTS[h.what])}</td><td>${e([h.what === 'moved' ? `${placePath(c, h.from ?? '') || 'nowhere'} → ${placePath(c, h.to ?? '') || 'nowhere'}` : '', h.condition ?? '', h.text ?? ''].filter(Boolean).join('. '))}</td><td>${e(h.by ?? '')}</td></tr>`).join('')}</table>` : ''}</article>`;
  };
  return page(
    'Records',
    { size: 'A4' },
    `article + article { break-before: page; }
.facts th { width: 34%; }
.pics { display: flex; flex-wrap: wrap; gap: 3mm; margin: 2mm 0; }
figure { margin: 0; } figure img { display: block; max-height: 60mm; max-width: 86mm; } figcaption { font-size: 8pt; }`,
    items.map(one).join('\n'),
  );
}
/** A printed catalogue: short entries in columns, under headings. */
export function catalogue(c: Collection, items: readonly Item[], by: string, pictures: ReadonlyMap<string, string>, title: string): Printed {
  const groups = new Map<string, Item[]>();
  for (const i of items) {
    const f = kindOf(c, i.kind).fields.find((x) => x.id === by);
    const name =
      by === '#kind' ? kindOf(c, i.kind).many : by === '#place' ? placePath(c, i.copies[0]?.place ?? '') : (f && listOf(i.values[by])[0] ? shown(f, listOf(i.values[by])[0]) : '') || 'Others';
    groups.set(name, [...(groups.get(name) ?? []), i]);
  }
  const entry = (i: Item) => {
    const t = (id: string) => textOf(i.values[id], ', ');
    const pic = i.photos.find((p) => !p.own && pictures.has(p.id));
    return `<div class="entry">${pic ? `<img src="${pictures.get(pic.id)}" alt="">` : ''}<p><strong>${e(titleOf(i))}</strong>${t('subtitle') ? `: ${e(t('subtitle'))}` : ''}</p><p>${e([listOf(i.values.authors).map(bareName).join('; '), t('publisher'), t('year')].filter(Boolean).join(', '))}</p>${t('materials') || t('size') ? `<p>${e([t('materials'), t('size')].filter(Boolean).join('; '))}</p>` : ''}${t('summary') ? `<p class="soft">${e(t('summary'))}</p>` : ''}<p class="no">${e(i.copies.map((x) => [x.number, x.call].filter(Boolean).join(' ')).join(', '))}</p></div>`;
  };
  const names = [...groups.keys()].sort((a, b) => (a === 'Others' ? 1 : b === 'Others' ? -1 : a.localeCompare(b, undefined, { numeric: true })));
  return page(
    title,
    { size: 'A4' },
    `.cover { height: 250mm; display: grid; align-content: center; break-after: page; } .cover h1 { font-size: 30pt; line-height: 1.1; }
.cols { columns: 2; column-gap: 8mm; } .entry { break-inside: avoid; margin-bottom: 4mm; font-size: 9pt; } .entry p { margin: 0; } .entry img { display: block; max-width: 100%; max-height: 55mm; margin-bottom: 1mm; } .no { font-size: 8pt; }`,
    `<div class="cover"><h1>${e(title)}</h1><p>${e(c.settings.owner || c.settings.name)}</p><p>${items.length} entries, ${today().slice(0, 4)}</p></div>${names.map((n) => `<h2>${e(n)}</h2><div class="cols">${(groups.get(n) ?? []).map(entry).join('')}</div>`).join('')}`,
  );
}

/* --------------------------------------------------------------------------- letters -- */

export function letters(c: Collection, late: readonly Late[]): Printed {
  const people = new Map<string, Late[]>();
  for (const l of late) people.set(l.person.id, [...(people.get(l.person.id) ?? []), l]);
  const one = (list: Late[]) => {
    const { person } = list[0];
    const { subject, text } = reminder(c, person, list, (n) => money(c, n));
    return `<article><p>${e(c.settings.owner || c.settings.name)}<br>${e(c.settings.address).replace(/\n/g, '<br>')}</p><p class="to">${e(person.name)}<br>${e(person.address ?? '').replace(/\n/g, '<br>')}</p><p class="n">${today()}</p><p><strong>${e(subject)}</strong></p><p class="text">${e(text).replace(/\n/g, '<br>')}</p></article>`;
  };
  return page('Reminders', { size: 'A4' }, 'body { font-size: 11pt; } article + article { break-before: page; } .to { margin: 14mm 0; }', [...people.values()].map(one).join('\n'), '22mm');
}
/** The paper that both sides sign when objects go to another house. */
export function agreement(c: Collection, loans: readonly Loan[]): Printed {
  const all = loans.flatMap((l) => {
    const f = copyById(c).get(l.copy);
    return f ? [{ l, f }] : [];
  });
  const p = personById(c).get(loans[0]?.person ?? '');
  const l = loans[0];
  const insured = all.reduce((n, x) => n + amount(x.l.insured || textOf(x.f.item.values.value)), 0);
  return page(
    'Loan agreement',
    { size: 'A4' },
    'body { font-size: 10.5pt; } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; } .sign { margin-top: 22mm; } .sign div { border-top: 0.2mm solid #000; padding-top: 1mm; } ol { padding-left: 5mm; }',
    `<h1>Loan agreement</h1>
<div class="two"><p><strong>Lender</strong><br>${e(c.settings.owner || c.settings.name)}<br>${e(c.settings.address).replace(/\n/g, '<br>')}</p><p><strong>Borrower</strong><br>${e(p?.name ?? '')}<br>${e([p?.address, p?.phone, p?.mail].filter(Boolean).join('\n')).replace(/\n/g, '<br>')}</p></div>
<p><strong>From ${e(l?.out ?? '')} to ${e(l?.due ?? '')}</strong>${l?.purpose ? `<br>${e(l.purpose)}` : ''}</p>
<table><thead><tr><th>Number</th><th>Object</th><th>Material and size</th><th>State when it leaves</th><th>Value insured</th></tr></thead>
${all.map(({ l: x, f }) => `<tr><td>${e(f.copy.number)}</td><td>${e([titleOf(f.item), makersOf(f.item), textOf(f.item.values.year)].filter(Boolean).join(', '))}</td><td>${e([textOf(f.item.values.materials), textOf(f.item.values.size)].filter(Boolean).join('; '))}</td><td>${e(eventsOf(c, f.copy.id).find((h) => h.condition)?.condition ?? '')}</td><td class="n">${e(x.insured || textOf(f.item.values.value))}</td></tr>`).join('')}
<tr><th colspan="4">All together: ${all.length}</th><th class="n">${e(money(c, insured))}</th></tr></table>
<h2>Terms</h2>
${l?.terms ? `<p>${e(l.terms).replace(/\n/g, '<br>')}</p>` : '<ol><li>The borrower insures the objects for the values above, from the wall of the lender and back.</li><li>They are shown only for the purpose named here, are not altered, cleaned or repaired, and are not passed on.</li><li>Damage or loss is reported to the lender at once.</li><li>The lender is named beside each object, and in what is published about it.</li></ol>'}
<div class="two sign"><div>For the lender, date</div><div>For the borrower, date</div></div>`,
  );
}

/* --------------------------------------------------------------------------- figures -- */

export interface Figures {
  title: string;
  rows: { name: string; count: number }[];
}
export function figures(c: Collection, from: string, to: string): { facts: [string, string][]; tables: Figures[]; months: { name: string; out: number; new: number }[] } {
  const within = (d: string) => (!from || d >= from) && (!to || d.slice(0, 10) <= to);
  const copies = c.items.flatMap((item) => item.copies.map((copy) => ({ item, copy })));
  const lent = c.loans.filter((l) => within(l.out));
  const byCopy = copyById(c);
  const value = copies.reduce((n, { item, copy }) => n + (copy.state === 'withdrawn' ? 0 : amount(copy.price) || amount(textOf(item.values.value)) || amount(textOf(item.values.cost))), 0);
  const months: { name: string; out: number; new: number }[] = [];
  const end = to || today();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 1 - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    months.push({ name: m, out: c.loans.filter((l) => l.out.startsWith(m)).length, new: c.items.filter((i2) => i2.made.startsWith(m)).length });
  }
  const top = (rows: { name: string; count: number }[], n = 20) => rows.slice(0, n);
  return {
    facts: [
      ['Records', String(c.items.length)],
      ['Copies and objects', String(copies.length)],
      ['Added in this time', String(c.items.filter((i) => within(i.made)).length)],
      ['Value written down', money(c, value)],
      ['Members', String(c.people.length)],
      ['Lent in this time', String(lent.length)],
      ['Out now', String(c.loans.filter((l) => !l.back).length)],
      ['Late now', String(c.loans.filter((l) => !l.back && l.due < today()).length)],
      [
        'Charges paid in this time',
        money(
          c,
          c.fees.filter((f) => f.paid && within(f.paid)).reduce((n, f) => n + f.amount, 0),
        ),
      ],
      ['Charges open', money(c, c.fees.filter((f) => !f.paid).reduce((n, f) => n + f.amount, 0) + c.loans.filter((l) => !l.back).reduce((n, l) => n + fineFor(c, l), 0))],
    ],
    tables: [
      { title: 'By kind', rows: tally(c.items.map((i) => kindOf(c, i.kind).many)) },
      { title: 'By state', rows: tally(copies.map((x) => STATES[x.copy.state])) },
      { title: 'By place', rows: top(tally(copies.map((x) => placePath(c, x.copy.place) || 'No place'))) },
      {
        title: 'By language',
        rows: top(
          tally(
            c.items.flatMap((i) =>
              i.values.language
                ? [
                    shown(
                      kindOf(c, i.kind).fields.find((f) => f.id === 'language'),
                      listOf(i.values.language).slice(0, 1),
                    ),
                  ]
                : [],
            ),
          ),
        ),
      },
      {
        title: 'By main class',
        rows: top(
          tally(
            c.items.flatMap((i) => {
              const m = /^\d/.exec(textOf(i.values.class));
              return m ? [`${m[0]}00`] : [];
            }),
          ),
        ),
      },
      { title: 'By age', rows: tally(c.items.flatMap((i) => (Number.isNaN(yearOf(i)) ? [] : [`${Math.floor(yearOf(i) / 10) * 10}s`]))).sort((a, b) => a.name.localeCompare(b.name)) },
      {
        title: 'Lent most often',
        rows: top(
          tally(
            lent.flatMap((l) => {
              const f = byCopy.get(l.copy);
              return f ? [titleOf(f.item)] : [];
            }),
          ),
        ),
      },
      { title: 'Who borrowed most', rows: top(tally(lent.flatMap((l) => personById(c).get(l.person)?.name ?? []))) },
    ].filter((t) => t.rows.length),
    months,
  };
}
export function report(c: Collection, from: string, to: string): Printed {
  const f = figures(c, from, to);
  const chart = chartSvg(
    f.months.map((m) => m.name.slice(2)),
    [
      { name: 'Lent', values: f.months.map((m) => m.out) },
      { name: 'New records', values: f.months.map((m) => m.new) },
    ],
    { kind: 'bar', width: 640, height: 260, title: 'The last twelve months' } as Parameters<typeof chartSvg>[2],
  );
  return page(
    'Report',
    { size: 'A4' },
    '.facts { columns: 2; column-gap: 8mm; } .facts div { display: flex; justify-content: space-between; border-bottom: 0.2mm solid #bbb; padding: 0.8mm 0; break-inside: avoid; } .grid { columns: 2; column-gap: 8mm; } .grid section { break-inside: avoid; } h2 { margin-top: 4mm; }',
    `${heading(c, 'Report', from || to ? `${from || 'the beginning'} to ${to || today()}` : '')}<div class="facts">${f.facts.map(([k, v]) => `<div><span>${e(k)}</span><strong>${e(v)}</strong></div>`).join('')}</div>${chart}<div class="grid">${f.tables.map((t) => `<section><h2>${e(t.title)}</h2><table>${t.rows.map((r) => `<tr><td>${e(r.name)}</td><td class="n">${r.count}</td></tr>`).join('')}</table></section>`).join('')}</div>`,
  );
}
export function countReport(c: Collection, name: string, r: CountResult): Printed {
  const table = (title: string, list: readonly Found[], more?: (f: Found) => string) =>
    list.length
      ? `<h2>${e(title)}: ${list.length}</h2><table><thead><tr><th>Number</th><th>Title</th><th>Place</th>${more ? '<th>Found at</th>' : ''}</tr></thead>${list.map((f) => `<tr><td>${e(f.copy.number)}</td><td>${e([titleOf(f.item), makersOf(f.item)].filter(Boolean).join(', '))}</td><td>${e(placePath(c, f.copy.place))}</td>${more ? `<td>${e(more(f))}</td>` : ''}</tr>`).join('')}</table>`
      : '';
  const at = new Map(r.elsewhere.map((x) => [x.found.copy.id, x.place]));
  return page(
    'Stock-taking',
    { size: 'A4' },
    '',
    `${heading(c, `Stock-taking: ${name}`)}<p>Found: ${r.found.length + r.elsewhere.length}. Missing: ${r.missing.length}. Lent: ${r.lent.length}. Unknown numbers: ${r.unknown.length}.</p>${table('Missing', r.missing)}${table(
      'In another place than written down',
      r.elsewhere.map((x) => x.found),
      (f) => placePath(c, at.get(f.copy.id) ?? ''),
    )}${table('Found although lent, missing or withdrawn', r.odd)}${r.unknown.length ? `<h2>Numbers that nobody knows: ${r.unknown.length}</h2><p>${r.unknown.map(e).join(', ')}</p>` : ''}`,
  );
}
export type { Copy };
