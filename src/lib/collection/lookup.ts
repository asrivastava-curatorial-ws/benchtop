/** Records of books by their ISBN or title from public library servers, when there is a network. */

import { type Kind, languageCode } from './kinds';
import { fromMarc, kids, parseXml, readMarcXml } from './marc';
import { type Item, listOf, newItem, textOf, titleOf } from './model';

/* --------------------------------------------------------------------------- ISBN -- */

export function isbn13(text: string): string | null {
  const t = text.replace(/[^\dXx]/g, '').toUpperCase();
  if (/^97[89]\d{10}$/.test(t)) return check13(t.slice(0, 12)) === t[12] ? t : null;
  if (!/^\d{9}[\dX]$/.test(t)) return null;
  const sum = [...t].reduce((n, c, i) => n + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
  return sum % 11 === 0 ? `978${t.slice(0, 9)}${check13(`978${t.slice(0, 9)}`)}` : null;
}
const check13 = (twelve: string): string => String((10 - ([...twelve].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
export function isbn10(thirteen: string): string | null {
  if (!thirteen.startsWith('978')) return null;
  const nine = thirteen.slice(3, 12);
  const c = (11 - ([...nine].reduce((n, x, i) => n + Number(x) * (10 - i), 0) % 11)) % 11;
  return nine + (c === 10 ? 'X' : String(c));
}

/* ------------------------------------------------------------------------- servers -- */

export interface Source {
  readonly id: string;
  readonly name: string;
  readonly where: string;
  readonly kind: 'openlibrary' | 'sru';
  readonly url: string;
  readonly version?: string;
  readonly schema?: string;
  /** How the server calls its indexes. */
  readonly isbn?: string;
  readonly words?: string;
}
export const SOURCES: readonly Source[] = [
  { id: 'openlibrary', name: 'Open Library', where: 'openlibrary.org', kind: 'openlibrary', url: 'https://openlibrary.org' },
  { id: 'loc', name: 'Library of Congress', where: 'lx2.loc.gov', kind: 'sru', url: 'http://lx2.loc.gov:210/LCDB', version: '1.1', schema: 'marcxml', isbn: 'bath.isbn', words: 'cql.anywhere' },
  { id: 'dnb', name: 'German National Library', where: 'services.dnb.de', kind: 'sru', url: 'https://services.dnb.de/sru/dnb', version: '1.1', schema: 'MARC21-xml', isbn: 'num', words: 'woe' },
  {
    id: 'k10',
    name: 'K10plus, German libraries',
    where: 'sru.k10plus.de',
    kind: 'sru',
    url: 'https://sru.k10plus.de/opac-de-627',
    version: '1.1',
    schema: 'marcxml',
    isbn: 'pica.isb',
    words: 'pica.all',
  },
];
/** A server of one's own: any SRU address that answers in MARCXML, such as that of a Koha. */
export const ownSource = (name: string, url: string): Source => ({
  id: url,
  name,
  where: url.replace(/^\w+:\/\//, '').split('/')[0],
  kind: 'sru',
  url: url.replace(/\?.*$/, ''),
  version: '1.1',
  schema: 'marcxml',
  isbn: 'bath.isbn',
  words: 'cql.anywhere',
});

/** Fetches the text at an address. */
export type Get = (url: string) => Promise<string>;
const sruUrl = (s: Source, query: string, most: number) =>
  `${s.url}?${[
    ['version', s.version ?? '1.1'],
    ['operation', 'searchRetrieve'],
    ['query', query],
    ['maximumRecords', String(most)],
    ['recordSchema', s.schema ?? 'marcxml'],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`;

export async function lookUp(s: Source, wanted: string, kinds: readonly Kind[], get: Get, most = 10): Promise<Item[]> {
  const isbn = isbn13(wanted);
  if (s.kind === 'openlibrary') return openLibrary(s, wanted, isbn, kinds, get, most);
  const word = wanted.replace(/["\\]/g, ' ').trim();
  const query = isbn ? `${s.isbn}=${isbn}` : `${s.words}="${word}"`;
  let found = await sru(s, query, kinds, get, most);
  const old = isbn && isbn10(isbn);
  if (!found.length && old) found = await sru(s, `${s.isbn}=${old}`, kinds, get, most);
  return found;
}
async function sru(s: Source, query: string, kinds: readonly Kind[], get: Get, most: number): Promise<Item[]> {
  const xml = await get(sruUrl(s, query, most));
  const records = readMarcXml(xml);
  if (!records.length) {
    const root = parseXml(xml);
    const said = (Array.from(root.getElementsByTagNameNS('*', 'diagnostic')) as ReturnType<typeof parseXml>[])[0];
    const why = said && [...kids(said, 'message'), ...kids(said, 'details')].map((e) => e.textContent?.trim()).join(': ');
    if (why) throw new Error(`${s.name} answered: ${why}`);
  }
  return records.map((r) => strange(fromMarc(r, kinds)));
}
/** Another library's numbers and copies are not ours. */
const strange = (i: Item): Item => ({ ...i, copies: [], ...(i.marc ? { marc: i.marc.filter((f) => !/^(00[1356]|007|9\d\d)$/.test(f.tag)) } : {}) });

interface OlBook {
  title?: string;
  subtitle?: string;
  authors?: { name?: string }[];
  publishers?: { name?: string }[];
  publish_places?: { name?: string }[];
  publish_date?: string;
  number_of_pages?: number;
  pagination?: string;
  subjects?: { name?: string }[];
  classifications?: Record<string, string[]>;
  identifiers?: Record<string, string[]>;
  url?: string;
  notes?: string | { value?: string };
  by_statement?: string;
}
interface OlDoc {
  title?: string;
  subtitle?: string;
  author_name?: string[];
  first_publish_year?: number;
  publisher?: string[];
  isbn?: string[];
  key?: string;
  language?: string[];
  number_of_pages_median?: number;
  ddc?: string[];
}
const turned = (n: string) => (n.includes(',') || !n.includes(' ') ? n : `${n.slice(n.lastIndexOf(' ') + 1)}, ${n.slice(0, n.lastIndexOf(' '))}`);
async function openLibrary(s: Source, wanted: string, isbn: string | null, kinds: readonly Kind[], get: Get, most: number): Promise<Item[]> {
  const kind = kinds.find((k) => k.id === 'book') ?? kinds[0];
  const make = (v: Record<string, string | string[] | undefined>): Item => newItem(kind, Object.fromEntries(Object.entries(v).filter((x): x is [string, string | string[]] => !!x[1]?.length)));
  if (isbn) {
    const all = JSON.parse(await get(`${s.url}/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`)) as Record<string, OlBook>;
    return Object.values(all).map((b) =>
      make({
        title: b.title,
        subtitle: b.subtitle,
        authors: b.authors?.map((a) => turned(a.name ?? '')),
        publisher: b.publishers?.map((p) => p.name).join('; '),
        place: b.publish_places?.map((p) => p.name).join('; '),
        year: b.publish_date?.match(/[12]\d{3}/)?.[0] ?? b.publish_date,
        extent: b.pagination ?? (b.number_of_pages ? `${b.number_of_pages} p.` : undefined),
        subjects: b.subjects?.slice(0, 12).map((x) => x.name ?? ''),
        class: b.classifications?.dewey_decimal_class?.[0]?.replace(/\//g, ''),
        isbn: [isbn],
        notes: typeof b.notes === 'string' ? [b.notes] : b.notes?.value ? [b.notes.value] : undefined,
      }),
    );
  }
  const r = JSON.parse(
    await get(`${s.url}/search.json?q=${encodeURIComponent(wanted)}&limit=${most}&fields=title,subtitle,author_name,first_publish_year,publisher,isbn,key,language,number_of_pages_median,ddc`),
  ) as { docs?: OlDoc[] };
  return (r.docs ?? []).map((d) =>
    make({
      title: d.title,
      subtitle: d.subtitle,
      authors: d.author_name?.slice(0, 6).map(turned),
      publisher: d.publisher?.[0],
      year: d.first_publish_year ? String(d.first_publish_year) : undefined,
      extent: d.number_of_pages_median ? `${d.number_of_pages_median} p.` : undefined,
      language: d.language?.slice(0, 3).map(languageCode),
      class: d.ddc?.[0],
      isbn: d.isbn?.filter((x) => x.length === 13).slice(0, 1),
    }),
  );
}
/** Adds what is missing in a record from another one of the same thing. */
export function completed(own: Item, other: Item): Item {
  const values = { ...own.values };
  for (const [k, v] of Object.entries(other.values)) if (!textOf(values[k])) values[k] = v;
  return { ...own, values, ...(own.marc || !other.marc ? {} : { marc: other.marc }) };
}
export const isSame = (a: Item, b: Item): boolean => listOf(a.values.isbn).some((x) => listOf(b.values.isbn).includes(x)) || titleOf(a).toLowerCase() === titleOf(b).toLowerCase();
