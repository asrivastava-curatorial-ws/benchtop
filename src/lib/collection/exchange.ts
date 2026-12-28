/** Records in and out: tables, reference lists, Dublin Core and LIDO, and the whole collection as one file. */
import { unzip, zip } from 'fflate';
import { ToolError } from '../errors';
import { escapeXml } from '../text';
import { type Field, type Kind, languageCode } from './kinds';
import { kids, parseXml } from './marc';
import {
  bareName,
  type Collection,
  type Copy,
  cell,
  copyNumbers,
  fieldOf,
  findNumber,
  type Item,
  isEmptyValue,
  isList,
  kindOf,
  listOf,
  newCopy,
  newItem,
  numbering,
  placeFromPath,
  placePath,
  plain,
  roleOf,
  STATES,
  type State,
  shown,
  textOf,
  titleOf,
  type Value,
  withValue,
  yearOf,
} from './model';

/* ------------------------------------------------------------------------- tables -- */

/** What a column of a table can be, besides a field of the record. */
export const COPY_COLUMNS: readonly { id: string; label: string; also: readonly string[] }[] = [
  {
    id: '#',
    label: 'Accession number',
    also: ['accession no', 'accn no', 'acc no', 'accession', 'barcode', 'inventory number', 'inventory no', 'object number', 'number', 'reg no', 'register number', 'exhibit no', 'sl no'],
  },
  { id: '#place', label: 'Place', also: ['location', 'shelf', 'gallery', 'rack', 'almirah', 'store', 'room', 'stands in'] },
  { id: '#call', label: 'Call number', also: ['call no', 'shelf mark', 'shelfmark'] },
  { id: '#part', label: 'Volume or issue', also: ['issue', 'copy'] },
  { id: '#got', label: 'Acquired on', also: ['date of accession', 'accession date', 'date of purchase', 'acquired', 'date received'] },
  { id: '#from', label: 'Supplier or giver', also: ['source', 'vendor', 'supplier', 'donor'] },
  { id: '#bill', label: 'Bill', also: ['bill no', 'invoice', 'bill no and date', 'invoice no'] },
  { id: '#price', label: 'Price', also: ['cost', 'amount', 'rate', 'price rs'] },
  { id: '#note', label: 'Note on the copy', also: ['remarks', 'remark', 'copy note'] },
  { id: '#state', label: 'State', also: ['status'] },
];
const MORE: Record<string, readonly string[]> = {
  title: ['title', 'name', 'book title', 'name of the book', 'object name', 'name of the exhibit', 'exhibit name', 'title of the book', 'article'],
  authors: ['author', 'authors', 'maker', 'artist', 'creator', 'photographer', 'collector', 'author name', 'manufacturer', 'author s'],
  year: ['year', 'date', 'year of publication', 'published', 'period', 'pub year', 'dated'],
  publisher: ['publisher', 'publishers', 'published by'],
  place: ['place of publication', 'place of origin', 'origin', 'city', 'locality'],
  isbn: ['isbn', 'isbn 13', 'isbn no', 'isbn13', 'isbn 10'],
  class: ['class no', 'class number', 'classification', 'ddc', 'udc', 'dewey', 'class'],
  subjects: ['subject', 'subjects', 'keywords', 'topics', 'tags', 'topic'],
  summary: ['description', 'summary', 'abstract', 'details'],
  extent: ['pages', 'no of pages', 'pagination', 'extent', 'pp'],
  size: ['dimensions', 'size', 'measurements', 'dimension'],
  materials: ['material', 'materials', 'medium', 'metal'],
  language: ['language', 'languages'],
  edition: ['edition', 'edn', 'ed'],
  value: ['value', 'valuation', 'insurance value'],
  notes: ['notes', 'note'],
  type: ['type', 'kind', 'kind of object', 'scientific name', 'denomination'],
  category: ['category', 'group', 'section', 'theme'],
};
const word = (s: string) =>
  plain(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** Guesses from the head of a table which column is what. */
export function guessColumns(head: readonly string[], kind: Kind): string[] {
  const taken = new Set<string>();
  const names = [...COPY_COLUMNS.map((c) => ({ id: c.id, all: [c.label, ...c.also].map(word) })), ...kind.fields.map((f) => ({ id: f.id, all: [f.label, f.id, ...(MORE[f.id] ?? [])].map(word) }))];
  const out = head.map(() => '');
  for (const near of [false, true])
    head.forEach((h, i) => {
      const w = word(h);
      if (out[i] || !w) return;
      const hit = names.find((n) => !taken.has(n.id) && n.all.some((a) => (near ? a.length > 3 && (w.startsWith(a) || a.startsWith(w)) : a === w)));
      if (!hit) return;
      out[i] = hit.id;
      taken.add(hit.id);
    });
  return out;
}
/** Dates as they are written in many lists: 05/11/2024, 5.11.24, 5 Nov 2024 → 2024-11-05. */
export function readDate(text: string): string {
  const t = text.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  const day = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/.exec(t);
  const spoken = /^(\d{1,2})[-/. ]*([a-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})$/i.exec(t);
  const full = (y: string) => (y.length === 2 ? (Number(y) > 50 ? `19${y}` : `20${y}`) : y);
  const make = (y: string, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : t);
  if (iso) return make(iso[1], Number(iso[2]), Number(iso[3]));
  if (day) return make(full(day[3]), Number(day[2]), Number(day[1]));
  if (spoken) {
    const m = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(spoken[2].toLowerCase());
    if (m >= 0 && m % 3 === 0) return make(full(spoken[3]), m / 3 + 1, Number(spoken[1]));
  }
  return t;
}
const stateOf = (text: string): State => {
  const w = word(text);
  if (/withdrawn|written off|weeded|discard/.test(w)) return 'withdrawn';
  if (/missing|lost/.test(w)) return 'missing';
  if (/repair|binding|conservation|not working/.test(w)) return 'repair';
  if (/display|on show|exhibited/.test(w)) return 'shown';
  return (Object.entries(STATES).find(([, n]) => word(n) === w)?.[0] as State | undefined) ?? 'here';
};
const cellText = (v: unknown): string => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());

export interface TableWish {
  kind: string;
  /** For each column a field, one of COPY_COLUMNS, or nothing. */
  columns: readonly string[];
  /** What stands between several things in one cell. */
  between: string;
  /** Rows with the same title, maker and year become copies of one record. */
  together: boolean;
  /** Gives a number to rows without one. */
  number: boolean;
}
export interface Taken {
  collection: Collection;
  added: number;
  copies: number;
  changed: number;
  problems: string[];
}
const sameKey = (i: Item) =>
  plain([titleOf(i), textOf(i.values.subtitle), textOf(i.values.volume), listOf(i.values.authors)[0] ?? '', textOf(i.values.year), textOf(i.values.edition), listOf(i.values.isbn)[0] ?? ''].join('|'));
export function fromTable(c: Collection, rows: readonly (readonly unknown[])[], wish: TableWish): Taken {
  const kind = kindOf(c, wish.kind);
  const form = kind.side === 'library' ? c.settings.numbers.library : c.settings.numbers.museum;
  let next = c;
  const items = new Map(c.items.map((i) => [i.id, i]));
  const numbers = new Set([...copyNumbers(c.items)].map((n) => n.toLowerCase()));
  const byKey = new Map(c.items.filter((i) => i.kind === kind.id).map((i) => [sameKey(i), i.id]));
  const r = { added: 0, copies: 0, changed: 0, problems: [] as string[] };
  const count = numbering(form, copyNumbers(c.items));
  rows.forEach((row, n) => {
    const at = (id: string) => {
      const i = wish.columns.indexOf(id);
      return i < 0 ? '' : cellText(row[i]);
    };
    if (!row.some((x) => cellText(x))) return;
    const values: Record<string, Value> = {};
    for (const f of kind.fields) {
      const t = at(f.id);
      if (!t) continue;
      const many = isList(f)
        ? t
            .split(wish.between === '\n' ? /\r?\n/ : wish.between)
            .map((x) => x.trim())
            .filter(Boolean)
        : null;
      values[f.id] = many ? (f.type === 'language' ? many.map(languageCode) : f.id === 'isbn' ? many.map((x) => x.replace(/[-\s]/g, '')) : many) : f.type === 'date' ? readDate(t) : t;
    }
    if (isEmptyValue(values.title)) {
      r.problems.push(`Row ${n + 1} has no title and was left out.`);
      return;
    }
    let number = at('#');
    if (number && numbers.has(number.toLowerCase())) {
      r.problems.push(`Row ${n + 1}: the number ${number} is already there; the row was left out.`);
      return;
    }
    if (number) count.seen(number);
    else if (wish.number) number = count.next();
    let place = '';
    if (at('#place')) ({ collection: next, id: place } = placeFromPath(next, at('#place')));
    const more: Partial<Copy> = { place, state: stateOf(at('#state')) };
    const extra = { call: at('#call'), part: at('#part'), got: readDate(at('#got')), from: at('#from'), bill: at('#bill'), price: at('#price'), note: at('#note') };
    const copy = newCopy(number, { ...more, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v)) });
    const wanted = !!number || Object.values(extra).some(Boolean) || !!place;
    if (number) numbers.add(number.toLowerCase());
    const item = newItem(kind, values);
    const same = wish.together ? byKey.get(sameKey(item)) : undefined;
    const old = same && items.get(same);
    if (old && wanted) {
      items.set(old.id, { ...old, copies: [...old.copies, copy], changed: item.changed });
      r.copies++;
      return;
    }
    const made = { ...item, copies: wanted ? [copy] : [] };
    items.set(made.id, made);
    byKey.set(sameKey(made), made.id);
    r.added++;
    if (wanted) r.copies++;
  });
  return { collection: r.added + r.copies ? { ...next, items: [...items.values()] } : c, ...r };
}
/** One row for each copy, or one for each record that has none. */
export function toTable(c: Collection, items: readonly Item[]): { head: string[]; rows: string[][] } {
  const kinds = [...new Set(items.map((i) => i.kind))].map((k) => kindOf(c, k));
  const fields: Field[] = [];
  for (const k of kinds) for (const f of k.fields) if (!fields.some((x) => x.id === f.id) && items.some((i) => !isEmptyValue(i.values[f.id]))) fields.push(f);
  const head = ['Accession number', 'Kind', ...fields.map((f) => f.label), ...COPY_COLUMNS.slice(1).map((x) => x.label)];
  const rows = items.flatMap((i) => {
    const k = kindOf(c, i.kind);
    const own = fields.map((f) => (fieldOf(k, f.id) ? shown(f, i.values[f.id]) : ''));
    return (i.copies.length ? i.copies : [null]).map((x) =>
      x
        ? [x.number, k.name, ...own, placePath(c, x.place), x.call ?? '', x.part ?? '', x.got ?? '', x.from ?? '', x.bill ?? '', x.price ?? '', x.note ?? '', STATES[x.state]]
        : ['', k.name, ...own, ...COPY_COLUMNS.slice(1).map(() => '')],
    );
  });
  return { head, rows };
}

/** Adds records that came from elsewhere; what is already there, by number or ISBN, is left as it is. */
export function takeItems(c: Collection, items: readonly Item[], number: boolean): Taken {
  const r = { added: 0, copies: 0, changed: 0, problems: [] as string[] };
  const isbns = new Set(c.items.flatMap((i) => listOf(i.values.isbn).map((x) => String(x))));
  const counts = { library: numbering(c.settings.numbers.library, copyNumbers(c.items)), museum: numbering(c.settings.numbers.museum, copyNumbers(c.items)) };
  const out: Item[] = [];
  for (const i of items) {
    const known = listOf(i.values.isbn).find((x) => isbns.has(x));
    if (known) {
      r.problems.push(`${titleOf(i)} is already there (ISBN ${known}).`);
      continue;
    }
    const doubled = i.copies.find((x) => x.number && findNumber(c, x.number));
    if (doubled) {
      r.problems.push(`${titleOf(i)}: the number ${doubled.number} is already there.`);
      continue;
    }
    const count = counts[kindOf(c, i.kind).side === 'library' ? 'library' : 'museum'];
    const copies = (i.copies.length || !number ? i.copies : [newCopy('')]).map((x) => {
      const n = x.number || (number ? count.next() : '');
      if (n) for (const k of [counts.library, counts.museum]) k.seen(n);
      return { ...x, number: n };
    });
    for (const x of listOf(i.values.isbn)) isbns.add(x);
    out.push({ ...i, copies });
    r.added++;
    r.copies += copies.length;
  }
  return { collection: out.length ? { ...c, items: [...c.items, ...out] } : c, ...r };
}

/* ---------------------------------------------------------------- reference lists -- */

const book = (kinds: readonly Kind[], id: string): Kind => kinds.find((k) => k.id === id) ?? kinds.find((k) => k.side === 'library') ?? kinds[0];
const fitted = (kind: Kind, v: Record<string, string[]>): Item => {
  const values: Record<string, Value> = {};
  for (const f of kind.fields) {
    const t = (v[f.id] ?? []).map((x) => x.trim()).filter(Boolean);
    if (t.length) values[f.id] = isList(f) ? [...new Set(t)] : t.join(f.type === 'long' ? '\n' : ', ');
  }
  return newItem(kind, values);
};
const RIS: Record<string, string> = {
  TI: 'title',
  T1: 'title',
  BT: 'title',
  T2: 'series',
  AU: 'authors',
  A1: 'authors',
  A2: 'contributors',
  ED: 'contributors',
  PY: 'year',
  Y1: 'year',
  PB: 'publisher',
  CY: 'place',
  KW: 'subjects',
  AB: 'summary',
  N2: 'summary',
  N1: 'notes',
  UR: 'link',
  ET: 'edition',
  VL: 'volume',
  SN: 'isbn',
  LA: 'language',
  SP: 'extent',
};
export function readRis(text: string, kinds: readonly Kind[]): Item[] {
  const out: Item[] = [];
  let v: Record<string, string[]> | null = null;
  let kind = 'book';
  for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9]) {2}- ?(.*)$/.exec(line);
    if (!m) continue;
    const [, tag, t] = m;
    if (tag === 'TY') {
      v = {};
      kind = /^(JFULL|MGZN|NEWS|SER)$/.test(t)
        ? 'serial'
        : /^(THES|RPRT)$/.test(t)
          ? 'thesis'
          : t === 'MAP'
            ? 'map'
            : /^(VIDEO|MPCT|ADVS)$/.test(t)
              ? 'film'
              : /^(SOUND|MUSIC)$/.test(t)
                ? 'sound'
                : 'book';
    } else if (tag === 'ER') {
      if (v) out.push(fitted(book(kinds, kind), v));
      v = null;
    } else if (v && RIS[tag] && t) {
      let id = RIS[tag];
      let x = t;
      if (id === 'isbn') {
        x = t.replace(/[^\dXx]/g, '');
        if (x.length === 8) id = kind === 'serial' ? 'issn' : 'isbn';
        if (id === 'issn') x = `${x.slice(0, 4)}-${x.slice(4)}`;
      } else if (id === 'year') x = t.split('/')[0];
      else if (id === 'language') x = languageCode(t);
      if (tag === 'ED') x = `${x} (editor)`;
      if (!(id === 'title' && v.title)) v[id] = [...(v[id] ?? []), x];
    }
  }
  return out;
}
export function writeRis(items: readonly Item[]): string {
  const types: Record<string, string> = { book: 'BOOK', serial: 'JFULL', thesis: 'THES', map: 'MAP', film: 'VIDEO', sound: 'SOUND', artwork: 'ART' };
  return items
    .map((i) => {
      const lines: string[] = [`TY  - ${types[i.kind] ?? 'GEN'}`];
      const add = (tag: string, v: Value | undefined) => {
        for (const t of listOf(v)) lines.push(`${tag}  - ${t.replace(/\s*\n\s*/g, ' ')}`);
      };
      add('TI', [titleOf(i), textOf(i.values.subtitle)].filter(Boolean).join(': '));
      add('AU', listOf(i.values.authors).map(bareName));
      for (const n of listOf(i.values.contributors)) add(/edit/i.test(roleOf(n)) ? 'ED' : 'A2', bareName(n));
      add('PY', Number.isNaN(yearOf(i)) ? textOf(i.values.year) : String(yearOf(i)));
      add('PB', i.values.publisher);
      add('CY', i.values.place);
      add('ET', i.values.edition);
      add('T2', i.values.series);
      add('VL', i.values.volume);
      add('SN', i.values.isbn ?? i.values.issn);
      add('KW', i.values.subjects);
      add('AB', i.values.summary);
      add('LA', i.values.language);
      add('UR', i.values.link);
      return [...lines, 'ER  - '].join('\r\n');
    })
    .join('\r\n\r\n');
}

const ACCENTS: Record<string, string> = {
  "'": '\u0301',
  '`': '\u0300',
  '^': '\u0302',
  '"': '\u0308',
  '~': '\u0303',
  '=': '\u0304',
  '.': '\u0307',
  c: '\u0327',
  d: '\u0323',
  b: '\u0331',
  v: '\u030c',
  u: '\u0306',
  H: '\u030b',
  r: '\u030a',
  k: '\u0328',
};
const LETTERS: Record<string, string> = {
  ss: 'ß',
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  o: 'ø',
  O: 'Ø',
  aa: 'å',
  AA: 'Å',
  l: 'ł',
  L: 'Ł',
  i: 'ı',
  j: 'ȷ',
  '&': '&',
  '%': '%',
  $: '$',
  _: '_',
  '#': '#',
  '{': '{',
  '}': '}',
};
const fromTex = (s: string): string =>
  s
    .replace(
      /\\(['`^"~=.]|[cdbvuHrk](?![a-zA-Z]))\s*(?:\{\s*(?:\\([ij])|(\p{L}))\s*\}|\\([ij])|(\p{L}))/gu,
      (_, a: string, i1: string, l1: string, i2: string, l2: string) => (i1 ?? i2 ?? l1 ?? l2) + ACCENTS[a],
    )
    .replace(/\\(?:([a-zA-Z]+)\s?|([&%$_#{}]))/g, (_, n?: string, sign?: string) => sign ?? LETTERS[n ?? ''] ?? '')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/~/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .normalize('NFC')
    .trim();
export function readBibtex(text: string, kinds: readonly Kind[]): Item[] {
  const out: Item[] = [];
  const strings: Record<string, string> = {
    jan: 'January',
    feb: 'February',
    mar: 'March',
    apr: 'April',
    may: 'May',
    jun: 'June',
    jul: 'July',
    aug: 'August',
    sep: 'September',
    oct: 'October',
    nov: 'November',
    dec: 'December',
  };
  let at = 0;
  const space = () => {
    while (at < text.length && /[\s,]/.test(text[at])) at++;
  };
  const value = (): string => {
    let all = '';
    for (;;) {
      while (/\s/.test(text[at] ?? '')) at++;
      if (text[at] === '{' || text[at] === '"') {
        const open = text[at++];
        let depth = 0;
        const from = at;
        for (; at < text.length; at++) {
          if (text[at] === '\\') at++;
          else if (text[at] === '{') depth++;
          else if (text[at] === '}' && (depth > 0 || open === '{')) {
            if (!depth) break;
            depth--;
          } else if (text[at] === '"' && open === '"' && !depth) break;
        }
        all += text.slice(from, at++);
      } else {
        const m = /^[^\s,}#]+/.exec(text.slice(at, at + 200));
        if (!m) return all;
        all += strings[m[0].toLowerCase()] ?? m[0];
        at += m[0].length;
      }
      while (/\s/.test(text[at] ?? '')) at++;
      if (text[at] !== '#') return all;
      at++;
    }
  };
  for (;;) {
    at = text.indexOf('@', at);
    if (at < 0) break;
    const m = /^@\s*(\w+)\s*[{(]/.exec(text.slice(at, at + 80));
    if (!m) {
      at++;
      continue;
    }
    at += m[0].length;
    const type = m[1].toLowerCase();
    if (type === 'comment' || type === 'preamble') continue;
    const fields: Record<string, string> = {};
    if (type !== 'string') at = Math.max(at, text.indexOf(',', at) + 1);
    for (;;) {
      space();
      const n = /^([\w:+/.-]+)\s*=/.exec(text.slice(at, at + 100));
      if (!n) break;
      at += n[0].length;
      fields[n[1].toLowerCase()] = value();
    }
    if (type === 'string') {
      Object.assign(strings, fields);
      continue;
    }
    const t = (k: string) => (fields[k] ? [fromTex(fields[k])] : []);
    // "C. V. Raman and Rao, S." as the lists here write it: the family name first.
    const people = (k: string, role = '') =>
      (fields[k] ?? '')
        .split(/\s+and\s+/)
        .filter((x) => x.trim() && x.trim() !== 'others')
        .map((x) => {
          const n = fromTex(x);
          const turned = n.includes(',') || x.trim().startsWith('{') || !n.includes(' ') ? n : `${n.slice(n.lastIndexOf(' ') + 1)}, ${n.slice(0, n.lastIndexOf(' '))}`;
          return turned + role;
        });
    const kind = /thesis|report/.test(type) ? 'thesis' : /periodical|journal/.test(type) ? 'serial' : 'book';
    out.push(
      fitted(book(kinds, kind), {
        title: t('title'),
        subtitle: t('subtitle'),
        authors: people('author'),
        contributors: people('editor', ' (editor)'),
        year: t('year').length ? t('year') : t('date'),
        publisher: t('publisher').length ? t('publisher') : t('institution'),
        place: t('address').length ? t('address') : t('location'),
        edition: t('edition'),
        series: t('series').length ? t('series') : t('journal'),
        volume: t('volume'),
        extent: t('pagetotal').length ? t('pagetotal') : t('pages'),
        isbn: t('isbn').map((x) => x.replace(/[-\s]/g, '')),
        issn: t('issn'),
        degree: [...t('type'), ...t('school')],
        subjects: t('keywords').flatMap((x) => x.split(/\s*[,;]\s*/)),
        summary: t('abstract'),
        notes: t('note'),
        link: t('url').length ? t('url') : t('doi').map((x) => `https://doi.org/${x}`),
        language: t('language').map(languageCode),
      }),
    );
  }
  return out;
}
export function writeBibtex(items: readonly Item[]): string {
  const used = new Set<string>();
  const safe = (s: string) => s.replace(/([&%$#_{}])/g, '\\$1');
  return `${items
    .map((i) => {
      const first = bareName(listOf(i.values.authors)[0] ?? titleOf(i)).split(',')[0];
      const base = plain(`${first}${Number.isNaN(yearOf(i)) ? '' : yearOf(i)}`).replace(/[^a-z0-9]/g, '') || 'item';
      let key = base;
      for (let n = 0; used.has(key); n++) key = base + String.fromCharCode(97 + (n % 26)) + (n > 25 ? n : '');
      used.add(key);
      const lines: string[] = [];
      const add = (k: string, v: string) => v && lines.push(`  ${k} = {${safe(v)}}`);
      add('title', titleOf(i));
      add('subtitle', textOf(i.values.subtitle));
      add('author', listOf(i.values.authors).map(bareName).join(' and '));
      add(
        'editor',
        listOf(i.values.contributors)
          .filter((n) => /edit/i.test(roleOf(n)))
          .map(bareName)
          .join(' and '),
      );
      add('year', textOf(i.values.year));
      add('publisher', textOf(i.values.publisher));
      add('address', textOf(i.values.place));
      add('edition', textOf(i.values.edition));
      add('series', textOf(i.values.series));
      add('volume', textOf(i.values.volume));
      add('isbn', listOf(i.values.isbn)[0] ?? '');
      add('issn', textOf(i.values.issn));
      add('keywords', textOf(i.values.subjects, ', '));
      add('url', textOf(i.values.link));
      return `@${i.kind === 'thesis' ? 'phdthesis' : i.kind === 'book' ? 'book' : 'misc'}{${key},\n${lines.join(',\n')}\n}`;
    })
    .join('\n\n')}\n`;
}

/* ------------------------------------------------------------- Dublin Core and LIDO -- */

export function writeDublinCore(c: Collection, items: readonly Item[]): string {
  const one = (i: Item) => {
    const k = kindOf(c, i.kind);
    const lines = [`    <dc:identifier>${escapeXml(i.copies[0]?.number || i.id)}</dc:identifier>`];
    for (const f of k.fields) if (f.dc && !f.own) for (const v of listOf(i.values[f.id])) lines.push(`    <dc:${f.dc}>${escapeXml(f.type === 'people' ? bareName(v) : v)}</dc:${f.dc}>`);
    if (!k.fields.some((f) => f.dc === 'type' && !isEmptyValue(i.values[f.id]))) lines.push(`    <dc:type>${escapeXml(k.name)}</dc:type>`);
    return `  <oai_dc:dc>\n${lines.join('\n')}\n  </oai_dc:dc>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<records xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/">\n${items.map(one).join('\n')}\n</records>\n`;
}
/** LIDO 1.1, the form in which museums hand on descriptions of their objects. */
export function writeLido(c: Collection, items: readonly Item[], lang = 'en'): string {
  const e = escapeXml;
  const owner = e(c.settings.owner || c.settings.name);
  const term = (tag: string, t: string) => `<lido:${tag}><lido:term>${e(t)}</lido:term></lido:${tag}>`;
  const one = (i: Item) => {
    const k = kindOf(c, i.kind);
    const t = (id: string) => textOf(i.values[id]);
    const l = (id: string) => listOf(i.values[id]);
    const year = yearOf(i);
    const last = [...t('year').matchAll(/[12]\d{3}/g)].at(-1)?.[0];
    const event = [
      ...l('authors').map(
        (n) =>
          `<lido:eventActor><lido:actorInRole><lido:actor><lido:nameActorSet><lido:appellationValue>${e(bareName(n))}</lido:appellationValue></lido:nameActorSet></lido:actor>${roleOf(n) ? term('roleActor', roleOf(n)) : ''}</lido:actorInRole></lido:eventActor>`,
      ),
      ...(t('period') ? [term('culture', t('period'))] : []),
      ...(t('year')
        ? [
            `<lido:eventDate><lido:displayDate>${e(t('year'))}</lido:displayDate>${Number.isNaN(year) ? '' : `<lido:date><lido:earliestDate>${year}</lido:earliestDate><lido:latestDate>${last ?? year}</lido:latestDate></lido:date>`}</lido:eventDate>`,
          ]
        : []),
      ...(t('place') ? [`<lido:eventPlace><lido:displayPlace>${e(t('place'))}</lido:displayPlace></lido:eventPlace>`] : []),
      ...[...l('materials'), ...l('techniques'), ...l('medium')].map((m) => `<lido:eventMaterialsTech><lido:displayMaterialsTech>${e(m)}</lido:displayMaterialsTech></lido:eventMaterialsTech>`),
    ];
    return `  <lido:lido>
    <lido:lidoRecID lido:type="http://terminology.lido-schema.org/lido00100">${e(i.id)}</lido:lidoRecID>
    <lido:descriptiveMetadata xml:lang="${e(lang)}">
      <lido:objectClassificationWrap>
        <lido:objectWorkTypeWrap>${term('objectWorkType', t('type') || k.name)}</lido:objectWorkTypeWrap>${t('category') ? `\n        <lido:classificationWrap>${term('classification', t('category'))}</lido:classificationWrap>` : ''}
      </lido:objectClassificationWrap>
      <lido:objectIdentificationWrap>
        <lido:titleWrap><lido:titleSet><lido:appellationValue>${e(titleOf(i))}</lido:appellationValue></lido:titleSet></lido:titleWrap>${t('marks') ? `\n        <lido:inscriptionsWrap><lido:inscriptions><lido:inscriptionTranscription>${e(t('marks'))}</lido:inscriptionTranscription></lido:inscriptions></lido:inscriptionsWrap>` : ''}
        <lido:repositoryWrap><lido:repositorySet><lido:repositoryName><lido:legalBodyName><lido:appellationValue>${owner}</lido:appellationValue></lido:legalBodyName></lido:repositoryName>${i.copies.map((x) => `<lido:workID lido:type="http://terminology.lido-schema.org/lido00113">${e(x.number)}</lido:workID>`).join('')}</lido:repositorySet></lido:repositoryWrap>${t('summary') ? `\n        <lido:objectDescriptionWrap><lido:objectDescriptionSet><lido:descriptiveNoteValue>${e(t('summary'))}</lido:descriptiveNoteValue></lido:objectDescriptionSet></lido:objectDescriptionWrap>` : ''}${l('size').length || t('weight') ? `\n        <lido:objectMeasurementsWrap>${[...l('size'), ...l('weight')].map((m) => `<lido:objectMeasurementsSet><lido:displayObjectMeasurements>${e(m)}</lido:displayObjectMeasurements></lido:objectMeasurementsSet>`).join('')}</lido:objectMeasurementsWrap>` : ''}
      </lido:objectIdentificationWrap>${event.length ? `\n      <lido:eventWrap><lido:eventSet><lido:event><lido:eventType><lido:term>${k.id === 'specimen' ? 'Collecting' : 'Production'}</lido:term></lido:eventType>${event.join('')}</lido:event></lido:eventSet></lido:eventWrap>` : ''}${
        l('subjects').length
          ? `\n      <lido:objectRelationWrap><lido:subjectWrap>${l('subjects')
              .map((s) => `<lido:subjectSet><lido:subject><lido:subjectConcept><lido:term>${e(s)}</lido:term></lido:subjectConcept></lido:subject></lido:subjectSet>`)
              .join('')}</lido:subjectWrap></lido:objectRelationWrap>`
          : ''
      }
    </lido:descriptiveMetadata>
    <lido:administrativeMetadata xml:lang="${e(lang)}">${t('rights') || t('credit') ? `\n      <lido:rightsWorkWrap><lido:rightsWorkSet>${t('rights') ? term('rightsType', t('rights')) : ''}${t('credit') ? `<lido:creditLine>${e(t('credit'))}</lido:creditLine>` : ''}</lido:rightsWorkSet></lido:rightsWorkWrap>` : ''}
      <lido:recordWrap><lido:recordID lido:type="http://terminology.lido-schema.org/lido00100">${e(i.id)}</lido:recordID><lido:recordType><lido:term>Single object</lido:term></lido:recordType><lido:recordSource><lido:legalBodyName><lido:appellationValue>${owner}</lido:appellationValue></lido:legalBodyName></lido:recordSource></lido:recordWrap>
    </lido:administrativeMetadata>
  </lido:lido>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<lido:lidoWrap xmlns:lido="http://www.lido-schema.org">\n${items.map(one).join('\n')}\n</lido:lidoWrap>\n`;
}
/** Dublin Core and LIDO written by others: the parts that have a field here. */
export function readMuseumXml(xml: string, kinds: readonly Kind[]): Item[] {
  const root = parseXml(xml);
  type El = ReturnType<typeof parseXml>;
  const all = (e: El, name: string) => Array.from(e.getElementsByTagNameNS('*', name)) as El[];
  const text = (e: El | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const object = kinds.find((k) => k.id === 'object') ?? kinds.find((k) => k.side === 'museum') ?? kinds[0];
  const lidos = root.localName === 'lido' ? [root] : all(root, 'lido');
  if (lidos.length)
    return lidos.map((r) => {
      const terms = (parent: string) =>
        all(r, parent)
          .flatMap((p) => all(p, 'term').map(text))
          .filter(Boolean);
      const values = (parent: string, name: string) =>
        all(r, parent)
          .flatMap((p) => all(p, name).map(text))
          .filter(Boolean);
      const first = all(r, 'event')[0];
      const item = fitted(object, {
        title: values('titleWrap', 'appellationValue').slice(0, 1),
        type: terms('objectWorkType').slice(0, 1),
        category: terms('classification').slice(0, 1),
        summary: values('objectDescriptionWrap', 'descriptiveNoteValue'),
        marks: values('inscriptionsWrap', 'inscriptionTranscription'),
        size: values('objectMeasurementsWrap', 'displayObjectMeasurements'),
        authors: first ? all(first, 'eventActor').map((a) => text(all(a, 'appellationValue')[0]) + (all(a, 'roleActor')[0] ? ` (${text(all(all(a, 'roleActor')[0], 'term')[0])})` : '')) : [],
        year: first ? all(first, 'displayDate').map(text).slice(0, 1) : [],
        place: first ? all(first, 'displayPlace').map(text).slice(0, 1) : [],
        materials: first ? all(first, 'displayMaterialsTech').map(text) : [],
        subjects: terms('subjectConcept'),
        credit: values('rightsWorkWrap', 'creditLine').slice(0, 1),
      });
      const numbers = all(r, 'workID').map(text).filter(Boolean);
      return { ...item, copies: numbers.length ? [newCopy(numbers[0])] : [] };
    });
  const sets =
    root.localName === 'dc'
      ? [root]
      : all(root, 'dc').length
        ? all(root, 'dc')
        : (Array.from(root.childNodes) as (El & { nodeType: number })[]).filter((e) => e.nodeType === 1 && kids(e).some((x) => x.localName === 'title'));
  if (!sets.length) throw new ToolError('There are no records in this file that can be read: MARCXML, Dublin Core and LIDO can.');
  return sets.map((r) => {
    const v = (n: string) => kids(r, n).map(text).filter(Boolean);
    const isbn = v('identifier')
      .map((x) => x.replace(/^(?:urn:)?isbn[:\s]*/i, '').replace(/[-\s]/g, ''))
      .filter((x) => /^(\d{9}[\dXx]|\d{13})$/.test(x));
    const kind = isbn.length || /book|text/i.test(v('type').join()) ? book(kinds, 'book') : object;
    return fitted(kind, {
      title: v('title'),
      authors: v('creator'),
      contributors: v('contributor'),
      publisher: v('publisher'),
      year: v('date'),
      subjects: v('subject'),
      summary: v('description'),
      language: v('language').map(languageCode),
      rights: v('rights'),
      credit: v('source'),
      place: v('coverage'),
      type: v('type'),
      extent: v('format'),
      materials: v('format'),
      link: v('identifier')
        .filter((x) => /^https?:/.test(x))
        .slice(0, 1),
      isbn,
    });
  });
}

/* -------------------------------------------------------------------- the whole file -- */

export async function packCollection(c: Collection, photo: (id: string) => Promise<Uint8Array | null>): Promise<Uint8Array> {
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = { 'collection.json': [new TextEncoder().encode(JSON.stringify(c)), { level: 6 }] };
  for (const i of c.items)
    for (const p of i.photos) {
      const b = await photo(p.id);
      if (b) files[`photos/${p.id}`] = [b, { level: 0 }];
    }
  return new Promise((ok, no) => zip(files, (e, d) => (e ? no(e) : ok(d))));
}
export async function unpackCollection(bytes: Uint8Array): Promise<{ collection: Collection; photos: Map<string, Uint8Array> }> {
  const files = await new Promise<Record<string, Uint8Array>>((ok, no) => unzip(bytes, (e, d) => (e ? no(new ToolError('This is no collection file: it cannot be unpacked.')) : ok(d))));
  const head = files['collection.json'];
  if (!head) throw new ToolError('This file holds no collection.');
  const c = JSON.parse(new TextDecoder().decode(head)) as Collection;
  if (c?.v !== 1 || !Array.isArray(c.items) || !Array.isArray(c.kinds)) throw new ToolError('This collection was written by a newer Benchtop, or it is damaged.');
  return { collection: c, photos: new Map(Object.entries(files).flatMap(([n, d]) => (n.startsWith('photos/') ? [[n.slice(7), d] as const] : []))) };
}
/** For the list on the screen as a file: the columns that are shown, in their order. */
export const listTable = (c: Collection, items: readonly Item[], columns: readonly string[]): string[][] => items.map((i) => columns.map((k) => cell(c, i, k)));
export { withValue };
