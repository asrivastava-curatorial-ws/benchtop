/** A collection: records, the copies or objects they stand for, places, people, loans and what happened to each thing. */
import { type Field, KINDS, type Kind, languageName } from './kinds';
import type { MarcField } from './marc';

export type Value = string | readonly string[];
export type Values = Readonly<Record<string, Value>>;

export type State = 'here' | 'shown' | 'repair' | 'missing' | 'withdrawn';
export const STATES: Readonly<Record<State, string>> = { here: 'In its place', shown: 'On show', repair: 'Being repaired', missing: 'Missing', withdrawn: 'Withdrawn' };

/** One thing on a shelf: a copy of a book, an issue, or the object itself. */
export interface Copy {
  readonly id: string;
  /** Accession number, which is also what its barcode says. */
  readonly number: string;
  readonly place: string;
  readonly state: State;
  /** Volume, issue or part that this copy is. */
  readonly part?: string;
  /** Where it stands on the shelf: 530.1 FEY. */
  readonly call?: string;
  /** Not to be lent. */
  readonly stays?: boolean;
  readonly got?: string;
  readonly from?: string;
  readonly bill?: string;
  readonly price?: string;
  readonly note?: string;
}
export interface Photo {
  readonly id: string;
  readonly name: string;
  readonly note?: string;
  /** Only for the staff. */
  readonly own?: boolean;
}
export interface Item {
  readonly id: string;
  readonly kind: string;
  readonly values: Values;
  readonly copies: readonly Copy[];
  readonly photos: readonly Photo[];
  /** What an imported record said that has no field here: it goes out again as it came. */
  readonly marc?: readonly MarcField[];
  readonly made: string;
  readonly changed: string;
  /** Not in the public catalogue. */
  readonly hidden?: boolean;
}

export interface Place {
  readonly id: string;
  readonly name: string;
  /** The place it is in, or nothing. */
  readonly in: string;
  readonly number?: string;
}
export interface Group {
  readonly id: string;
  readonly name: string;
  readonly days: number;
  readonly most: number;
  readonly renewals: number;
  /** For each day late. */
  readonly fine: number;
  readonly grace: number;
}
export interface Person {
  readonly id: string;
  readonly number: string;
  readonly name: string;
  readonly group: string;
  readonly mail?: string;
  readonly phone?: string;
  readonly address?: string;
  readonly until?: string;
  readonly note?: string;
  readonly blocked?: string;
  readonly joined: string;
}
export interface Loan {
  readonly id: string;
  readonly copy: string;
  readonly person: string;
  readonly out: string;
  readonly due: string;
  readonly back?: string;
  readonly renewed: number;
  /** For an exhibition or a school: what it is for, what was agreed, and the value insured. */
  readonly purpose?: string;
  readonly terms?: string;
  readonly insured?: string;
}
export interface Wish {
  readonly id: string;
  readonly item: string;
  readonly person: string;
  /** When someone asked through the catalogue and is no member. */
  readonly name?: string;
  readonly contact?: string;
  readonly text?: string;
  readonly at: string;
  readonly state: 'waiting' | 'ready' | 'done' | 'gone';
  /** The copy that is kept for them, and until when. */
  readonly copy?: string;
  readonly until?: string;
}
export interface Fee {
  readonly id: string;
  readonly person: string;
  readonly loan?: string;
  readonly amount: number;
  readonly why: string;
  readonly at: string;
  readonly paid?: string;
}
export type EventKind = 'moved' | 'checked' | 'treated' | 'upkeep' | 'state' | 'note';
export const EVENTS: Readonly<Record<EventKind, string>> = { moved: 'Moved', checked: 'Condition check', treated: 'Conservation', upkeep: 'Maintenance', state: 'Changed', note: 'Note' };
export const CONDITIONS = ['Very good', 'Good', 'Fair', 'Poor', 'Unstable'] as const;
export interface Happening {
  readonly id: string;
  readonly copy: string;
  readonly at: string;
  readonly what: EventKind;
  readonly by?: string;
  readonly text?: string;
  readonly from?: string;
  readonly to?: string;
  readonly condition?: string;
  /** When it should be looked at again. */
  readonly next?: string;
}
export interface Count {
  readonly id: string;
  readonly name: string;
  readonly place: string;
  readonly kinds: readonly string[];
  readonly from: string;
  readonly to?: string;
  readonly seen: readonly { readonly number: string; readonly at: string; readonly place?: string }[];
}
export interface Settings {
  readonly name: string;
  readonly owner: string;
  readonly address: string;
  readonly currency: string;
  /** How new numbers look: {0000} counts up, {year} is this year. */
  readonly numbers: { readonly library: string; readonly museum: string; readonly person: string };
  readonly call: string;
  readonly closed: { readonly days: readonly number[]; readonly dates: readonly string[] };
  readonly keepDays: number;
  /** Addresses where records of books are looked up (SRU), besides the ones built in. */
  readonly sources: readonly { readonly name: string; readonly url: string }[];
  readonly by: string;
}
export interface Collection {
  readonly v: 1;
  readonly id: string;
  readonly settings: Settings;
  readonly kinds: readonly Kind[];
  readonly items: readonly Item[];
  readonly places: readonly Place[];
  readonly groups: readonly Group[];
  readonly people: readonly Person[];
  readonly loans: readonly Loan[];
  readonly wishes: readonly Wish[];
  readonly fees: readonly Fee[];
  readonly events: readonly Happening[];
  readonly counts: readonly Count[];
}

let last = 0;
/** Short names that sort by when they were made. */
export function newId(): string {
  last = Math.max(last + 1, Date.now() * 1000);
  return (
    last.toString(36) +
    Math.floor(Math.random() * 1296)
      .toString(36)
      .padStart(2, '0')
  );
}
export const now = (): string => new Date().toISOString();
/** Today, as it is on the wall: 2026-12-28. */
export const today = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  return today(new Date(y, m - 1, d + n));
};
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);

export type Purpose = 'library' | 'museum' | 'both';
export function newCollection(name: string, purpose: Purpose = 'both'): Collection {
  return {
    v: 1,
    id: newId(),
    settings: {
      name,
      owner: '',
      address: '',
      currency: '₹',
      numbers: { library: '{00000}', museum: '{year}.{000}', person: 'M{0000}' },
      call: '{class} {AUT}',
      closed: { days: [0], dates: [] },
      keepDays: 7,
      sources: [],
      by: '',
    },
    kinds: KINDS.filter((k) => purpose === 'both' || k.side === purpose),
    items: [],
    places: [],
    groups: [
      { id: 'reader', name: 'Reader', days: 14, most: 3, renewals: 2, fine: 1, grace: 0 },
      { id: 'staff', name: 'Staff', days: 30, most: 10, renewals: 5, fine: 0, grace: 0 },
      { id: 'institution', name: 'Institution', days: 90, most: 50, renewals: 5, fine: 0, grace: 0 },
    ],
    people: [],
    loans: [],
    wishes: [],
    fees: [],
    events: [],
    counts: [],
  };
}

/* ------------------------------------------------------------------------- values -- */

export const listOf = (v: Value | undefined): readonly string[] => (v === undefined || v === '' ? [] : typeof v === 'string' ? [v] : v);
export const textOf = (v: Value | undefined, between = '; '): string => (v === undefined ? '' : typeof v === 'string' ? v : v.join(between));
export const isList = (f: Field): boolean => f.type === 'list' || f.type === 'people' || f.type === 'language';
/** A value as its field writes it. */
export const shown = (f: Field | undefined, v: Value | undefined): string => (f?.type === 'language' ? listOf(v).map(languageName).join(', ') : textOf(v));
/** Text as it was typed, one thing on each line where the field holds several. */
export function readValue(f: Field, text: string): Value {
  if (!isList(f)) return f.type === 'long' ? text.replace(/\s+$/, '') : text.trim();
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
export const isEmptyValue = (v: Value | undefined): boolean => v === undefined || v.length === 0;
export function withValue(item: Item, id: string, v: Value): Item {
  const values = { ...item.values };
  if (isEmptyValue(v)) delete values[id];
  else values[id] = v;
  return { ...item, values, changed: now() };
}
export const titleOf = (item: Item): string => textOf(item.values.title) || 'Without a title';
export const makersOf = (item: Item): string => textOf(item.values.authors);
/** "Raman, C. V. (editor)" is Raman, C. V. */
export const bareName = (name: string): string => name.replace(/\s*\([^()]*\)\s*$/, '');
export const roleOf = (name: string): string => /\(([^()]*)\)\s*$/.exec(name)?.[1] ?? '';
/** The first four-figure year in a date as it is known. */
export const yearOf = (item: Item): number => Number(/(?:^|[^\d])([12]\d{3})(?!\d)/.exec(textOf(item.values.year))?.[1] ?? Number.NaN);

export const newItem = (kind: Kind, values: Values = {}): Item => ({ id: newId(), kind: kind.id, values, copies: [], photos: [], made: now(), changed: now() });
export const newCopy = (number: string, more: Partial<Copy> = {}): Copy => ({ id: newId(), number, place: '', state: 'here', ...more });

/* ------------------------------------------------------------------------ numbers -- */

/** The next number after those that are taken, in the wanted form. */
export function nextNumber(form: string, taken: Iterable<string>, year?: number): string {
  return numbering(form, taken, year).next();
}
/** One number after the other, for long lists; numbers that come from elsewhere are told to it. */
export function numbering(form: string, taken: Iterable<string>, year = new Date().getFullYear()): { next: () => string; seen: (number: string) => void } {
  const [head, digits, tail] = (() => {
    const m = /\{(0+)\}/.exec(form);
    return m ? [form.slice(0, m.index), m[1].length, form.slice(m.index + m[0].length)] : [form, 0, ''];
  })();
  const fill = (s: string) => s.replace(/\{year\}/g, String(year));
  const [a, b] = [fill(head), fill(tail)];
  if (!digits) return { next: () => a, seen: () => undefined };
  let most = 0;
  const seen = (t: string) => {
    if (!t.startsWith(a) || !t.endsWith(b)) return;
    const n = t.slice(a.length, t.length - b.length);
    if (/^\d+$/.test(n)) most = Math.max(most, Number(n));
  };
  for (const t of taken) seen(t);
  return { next: () => a + String(++most).padStart(digits, '0') + b, seen };
}
export function* copyNumbers(items: readonly Item[]): Generator<string> {
  for (const i of items) for (const c of i.copies) yield c.number;
}

/** The place on the shelf from the class number and the name: {class} {AUT} {t} {year}. */
export function callNumber(form: string, item: Item): string {
  const word = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^\p{L}\p{N}]/gu, '');
  const first = listOf(item.values.authors)[0] ?? '';
  const title = titleOf(item).replace(/^(?:the|a|an)\s+/i, '');
  const parts: Record<string, string> = {
    class: textOf(item.values.class),
    AUT: (word(first.split(',')[0]) || word(title)).slice(0, 3).toUpperCase(),
    aut: (word(first.split(',')[0]) || word(title)).slice(0, 3),
    T: word(title).slice(0, 1).toUpperCase(),
    t: word(title).slice(0, 1).toLowerCase(),
    year: Number.isNaN(yearOf(item)) ? '' : String(yearOf(item)),
    volume: textOf(item.values.volume),
  };
  return form
    .replace(/\{(\w+)\}/g, (_, k: string) => parts[k] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------------- places -- */

export const placeById = (c: Collection): ReadonlyMap<string, Place> => cached(c.places, 'byId', () => new Map(c.places.map((p) => [p.id, p])));
/** From the building down to the shelf. */
export function placePath(c: Collection, id: string): string {
  const all = placeById(c);
  const names: string[] = [];
  for (let p = all.get(id); p && names.length < 20; p = all.get(p.in)) names.unshift(p.name);
  return names.join(' › ');
}
/** The place itself and everything in it. */
export function placesIn(c: Collection, id: string): ReadonlySet<string> {
  const out = new Set([id]);
  let grown = true;
  while (grown) {
    grown = false;
    for (const p of c.places)
      if (out.has(p.in) && !out.has(p.id)) {
        out.add(p.id);
        grown = true;
      }
  }
  return out;
}
/** Every place, each followed by what is in it. */
export function placeTree(c: Collection): { place: Place; depth: number }[] {
  const out: { place: Place; depth: number }[] = [];
  const known = new Set(c.places.map((p) => p.id));
  const walk = (parent: string, depth: number) => {
    const here = c.places.filter((p) => (parent ? p.in === parent : !p.in || !known.has(p.in))).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const place of here) {
      if (out.some((x) => x.place.id === place.id)) continue;
      out.push({ place, depth });
      walk(place.id, depth + 1);
    }
  };
  walk('', 0);
  return out;
}
/** Finds "Gallery 1 › Case 3", making what is missing. */
export function placeFromPath(c: Collection, path: string): { collection: Collection; id: string } {
  const names = path
    .split(/\s*(?:›|>|\/|»)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  let at = '';
  let places = c.places;
  for (const name of names) {
    const found: Place = places.find((p) => p.in === at && p.name.toLowerCase() === name.toLowerCase()) ?? { id: newId(), name, in: at };
    if (!places.includes(found)) places = [...places, found];
    at = found.id;
  }
  return { collection: places === c.places ? c : { ...c, places }, id: at };
}

/* ----------------------------------------------------------------- finding things -- */

const store = new WeakMap<object, Map<string, unknown>>();
/** Worked out once for as long as the thing it comes from is the same. */
export function cached<T>(of: object, name: string, make: () => T): T {
  const own = store.get(of) ?? new Map<string, unknown>();
  if (!own.size) store.set(of, own);
  if (!own.has(name)) own.set(name, make());
  return own.get(name) as T;
}
export const kindOf = (c: Collection, id: string): Kind => c.kinds.find((k) => k.id === id) ?? KINDS.find((k) => k.id === id) ?? c.kinds[0] ?? KINDS[0];
export const fieldOf = (k: Kind, id: string): Field | undefined => k.fields.find((x) => x.id === id);
export const itemById = (c: Collection): ReadonlyMap<string, Item> => cached(c.items, 'byId', () => new Map(c.items.map((i) => [i.id, i])));
export interface Found {
  item: Item;
  copy: Copy;
}
export const copyById = (c: Collection): ReadonlyMap<string, Found> =>
  cached(c.items, 'copies', () => new Map(c.items.flatMap((item) => item.copies.map((copy) => [copy.id, { item, copy }] as const))));
const plainNumber = (s: string) => s.trim().toLowerCase();
export const byNumber = (c: Collection): ReadonlyMap<string, Found> =>
  cached(c.items, 'numbers', () => new Map(c.items.flatMap((item) => item.copies.filter((x) => x.number).map((copy) => [plainNumber(copy.number), { item, copy }] as const))));
export const findNumber = (c: Collection, number: string): Found | undefined => byNumber(c).get(plainNumber(number));
export const personById = (c: Collection): ReadonlyMap<string, Person> => cached(c.people, 'byId', () => new Map(c.people.map((p) => [p.id, p])));
export const findPerson = (c: Collection, number: string): Person | undefined => cached(c.people, 'numbers', () => new Map(c.people.map((p) => [plainNumber(p.number), p]))).get(plainNumber(number));
/** The loans that are out, by copy. */
export const loansOut = (c: Collection): ReadonlyMap<string, Loan> => cached(c.loans, 'out', () => new Map(c.loans.filter((l) => !l.back).map((l) => [l.copy, l])));

/** Without accents and capitals, so that Rāman is found by raman. */
export const plain = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
const whole = (item: Item): string =>
  cached(item, 'text', () =>
    plain(
      [
        ...Object.entries(item.values).map(([k, v]) => (k === 'language' ? listOf(v).map(languageName).join(' ') : textOf(v, ' '))),
        ...item.copies.flatMap((x) => [x.number, x.call ?? '', x.part ?? '']),
        ...item.photos.map((p) => p.note ?? ''),
      ].join('\n'),
    ),
  );

interface Term {
  not: boolean;
  field: string;
  text: string;
}
/** raman "raman effect" author:bose year:1920-1950 -subject:light is:out no:photo */
export function readQuery(q: string): Term[] {
  const out: Term[] = [];
  for (const m of q.matchAll(/(-?)(?:([\p{L}]+):)?(?:"([^"]*)"?|(\S+))/gu)) {
    const text = m[3] ?? m[4] ?? '';
    if (text || m[2]) out.push({ not: m[1] === '-', field: (m[2] ?? '').toLowerCase(), text: plain(text) });
  }
  return out.filter((t) => t.text !== '-' && (t.text || t.field));
}
const NAMES: Record<string, string> = {
  author: 'authors',
  by: 'authors',
  maker: 'authors',
  subject: 'subjects',
  date: 'year',
  lang: 'language',
  material: 'materials',
  number: '#',
  call: '#call',
  kind: '#kind',
  in: '#place',
  at: '#place',
  is: '#is',
  has: '#has',
  no: '#no',
};
export function matcher(c: Collection, q: string, day = today()): (item: Item) => boolean {
  const terms = readQuery(q);
  if (!terms.length) return () => true;
  const out = loansOut(c);
  const tests = terms.map((t): ((i: Item) => boolean) => {
    const id = NAMES[t.field] ?? t.field;
    if (!t.field) return (i) => whole(i).includes(t.text);
    if (id === '#') return (i) => i.copies.some((x) => plain(x.number).includes(t.text));
    if (id === '#call') return (i) => i.copies.some((x) => plain(x.call ?? '').startsWith(t.text));
    if (id === '#kind') return (i) => i.kind === t.text || plain(kindOf(c, i.kind).name).includes(t.text);
    if (id === '#place') {
      const those = new Set(c.places.filter((p) => plain(p.name).includes(t.text)).flatMap((p) => [...placesIn(c, p.id)]));
      return (i) => i.copies.some((x) => those.has(x.place));
    }
    if (id === '#is')
      return (i) =>
        t.text === 'out'
          ? i.copies.some((x) => out.has(x.id))
          : t.text === 'late'
            ? i.copies.some((x) => (out.get(x.id)?.due ?? '9') < day)
            : t.text === 'in'
              ? i.copies.some((x) => !out.has(x.id) && (x.state === 'here' || x.state === 'shown'))
              : t.text === 'hidden'
                ? !!i.hidden
                : i.copies.some((x) => x.state === t.text);
    if (id === '#has' || id === '#no') {
      const has = (i: Item) =>
        t.text === 'photo' || t.text === 'photos'
          ? i.photos.length > 0
          : t.text === 'copies'
            ? i.copies.length > 0
            : t.text === 'place'
              ? i.copies.every((x) => !!x.place)
              : !isEmptyValue(i.values[NAMES[t.text] ?? t.text]);
      return id === '#has' ? has : (i) => !has(i);
    }
    if (id === 'year') {
      const span = /^(\d{0,4})(?:-|\.\.|–)(\d{0,4})$/.exec(t.text);
      if (span) return (i) => yearOf(i) >= Number(span[1] || 0) && yearOf(i) <= Number(span[2] || 9999);
    }
    return (i) => {
      const k = kindOf(c, i.kind);
      const f = fieldOf(k, id) ?? k.fields.find((x) => plain(x.label).startsWith(t.text ? t.field : id));
      return !!f && plain(shown(f, i.values[f.id])).includes(t.text);
    };
  });
  return (i) => terms.every((t, n) => tests[n](i) !== t.not);
}
export function search(c: Collection, q: string, scope: { kinds?: ReadonlySet<string>; place?: string } = {}): readonly Item[] {
  const fits = matcher(c, q);
  const places = scope.place ? placesIn(c, scope.place) : null;
  return c.items.filter((i) => (!scope.kinds || scope.kinds.has(i.kind)) && (!places || i.copies.some((x) => places.has(x.place))) && fits(i));
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const compare = (a: string, b: string): number => (a && b ? order.compare(a, b) : a ? -1 : b ? 1 : 0);
export type Column = string;
/** What stands in a column of the list: a field, or something about the copies. */
export function cell(c: Collection, item: Item, column: Column): string {
  if (column === '#') return item.copies.map((x) => x.number).join(', ');
  if (column === '#kind') return kindOf(c, item.kind).name;
  if (column === '#place') return [...new Set(item.copies.map((x) => placePath(c, x.place)).filter(Boolean))].join('; ');
  if (column === '#call') return [...new Set(item.copies.map((x) => x.call ?? '').filter(Boolean))].join('; ');
  if (column === '#copies') return String(item.copies.length);
  if (column === '#changed') return item.changed.slice(0, 10);
  if (column === '#state') {
    const out = item.copies.filter((x) => loansOut(c).has(x.id)).length;
    const gone = item.copies.filter((x) => x.state !== 'here' && x.state !== 'shown');
    const free = item.copies.length - new Set([...gone.map((x) => x.id), ...item.copies.filter((x) => loansOut(c).has(x.id)).map((x) => x.id)]).size;
    if (!item.copies.length) return '';
    if (item.copies.length === 1) return out ? 'Lent' : STATES[item.copies[0].state];
    return `${free} of ${item.copies.length} in`;
  }
  return shown(fieldOf(kindOf(c, item.kind), column), item.values[column]);
}
export function sorted(c: Collection, items: readonly Item[], column: Column, down = false): readonly Item[] {
  const key = new Map(
    items.map((i) => [
      i,
      column === 'title' ? cell(c, i, column).replace(/^(?:the|a|an)\s+/i, '') : column === 'year' && !Number.isNaN(yearOf(i)) ? `${yearOf(i)} ${cell(c, i, column)}` : cell(c, i, column),
    ]),
  );
  const by = (a: Item, b: Item) => compare(key.get(a) as string, key.get(b) as string) || order.compare(titleOf(a), titleOf(b)) || (a.id < b.id ? -1 : 1);
  return [...items].sort(down ? (a, b) => (key.get(a) && key.get(b) ? -by(a, b) : by(a, b)) : by);
}

/* -------------------------------------------------------------------- the same names -- */

/** Every value of a field and how often it stands there: for the lists that help with typing, and for putting right what was written in two ways. */
export function valuesOf(c: Collection, field: string): readonly { value: string; count: number }[] {
  return cached(c.items, `values:${field}`, () => {
    const n = new Map<string, number>();
    for (const i of c.items) for (const v of listOf(i.values[field])) n.set(v, (n.get(v) ?? 0) + 1);
    return [...n].map(([value, count]) => ({ value, count })).sort((a, b) => order.compare(a.value, b.value));
  });
}
export function renameValue(c: Collection, field: string, from: ReadonlySet<string>, to: string): Collection {
  let changed = false;
  const items = c.items.map((i) => {
    const v = i.values[field];
    if (!listOf(v).some((x) => from.has(x))) return i;
    changed = true;
    const next = typeof v === 'string' ? to : [...new Set(listOf(v).map((x) => (from.has(x) ? to : x)))].filter(Boolean);
    return withValue(i, field, next);
  });
  return changed ? { ...c, items } : c;
}
/** Names that differ only in capitals, points, accents or spaces. */
export function alike(values: readonly { value: string; count: number }[]): { value: string; count: number }[][] {
  const by = new Map<string, { value: string; count: number }[]>();
  for (const v of values) {
    const k = plain(v.value).replace(/[^\p{L}\p{N}]/gu, '');
    by.set(k, [...(by.get(k) ?? []), v]);
  }
  return [...by.values()].filter((g) => g.length > 1);
}

/* ------------------------------------------------------------------------- changes -- */

export const changeItem = (c: Collection, id: string, change: (i: Item) => Item): Collection => {
  let done = false;
  const items = c.items.map((i) => {
    if (i.id !== id) return i;
    const n = change(i);
    if (n !== i) done = true;
    return n === i ? i : { ...n, changed: now() };
  });
  return done ? { ...c, items } : c;
};
export const changeCopy = (c: Collection, id: string, change: (x: Copy) => Copy): Collection => {
  const own = copyById(c).get(id);
  return own ? changeItem(c, own.item.id, (i) => ({ ...i, copies: i.copies.map((x) => (x.id === id ? change(x) : x)) })) : c;
};
/** Puts things into a place and writes it into the history of each. */
export function moveCopies(c: Collection, ids: ReadonlySet<string>, place: string, how: { by?: string; text?: string; at?: string } = {}): Collection {
  const events: Happening[] = [];
  const at = how.at ?? now();
  const items = c.items.map((i) => {
    if (!i.copies.some((x) => ids.has(x.id) && x.place !== place)) return i;
    return {
      ...i,
      changed: now(),
      copies: i.copies.map((x) => {
        if (!ids.has(x.id) || x.place === place) return x;
        events.push({ id: newId(), copy: x.id, at, what: 'moved', from: x.place, to: place, ...(how.by ? { by: how.by } : {}), ...(how.text ? { text: how.text } : {}) });
        return { ...x, place };
      }),
    };
  });
  return events.length ? { ...c, items, events: [...c.events, ...events] } : c;
}
/** Takes records out, with everything that belongs to them. */
export function removeItems(c: Collection, ids: ReadonlySet<string>): Collection {
  const copies = new Set(c.items.filter((i) => ids.has(i.id)).flatMap((i) => i.copies.map((x) => x.id)));
  return {
    ...c,
    items: c.items.filter((i) => !ids.has(i.id)),
    loans: c.loans.filter((l) => !copies.has(l.copy)),
    wishes: c.wishes.filter((w) => !ids.has(w.item)),
    events: c.events.filter((e) => !copies.has(e.copy)),
  };
}
export const eventsOf = (c: Collection, copy: string): readonly Happening[] =>
  cached(c.events, 'byCopy', () => {
    const by = new Map<string, Happening[]>();
    for (const e of c.events) by.set(e.copy, [...(by.get(e.copy) ?? []), e]);
    for (const l of by.values()) l.sort((a, b) => (a.at < b.at ? 1 : -1));
    return by;
  }).get(copy) ?? [];
/** What should be looked at by then: a date that was set, or the days between an exhibit's checks. */
export function dueChecks(c: Collection, until = today()): { item: Item; copy: Copy; due: string; last?: Happening }[] {
  const out: { item: Item; copy: Copy; due: string; last?: Happening }[] = [];
  for (const item of c.items) {
    const every = Number(textOf(item.values.upkeep));
    for (const copy of item.copies) {
      if (copy.state === 'withdrawn' || copy.state === 'missing') continue;
      const last = eventsOf(c, copy.id).find((e) => e.what === 'checked' || e.what === 'upkeep' || e.what === 'treated');
      const due = last?.next ?? (every > 0 ? addDays((last?.at ?? copy.got ?? item.made).slice(0, 10), every) : '');
      if (due && due <= until) out.push({ item, copy, due, ...(last ? { last } : {}) });
    }
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : 1));
}

/* ------------------------------------------------------------------------ counting -- */

export interface CountResult {
  /** Expected and found. */
  found: Found[];
  missing: Found[];
  /** Found, but written down for another place. */
  elsewhere: { found: Found; place: string }[];
  /** Found although it is lent or was written off. */
  odd: Found[];
  /** Numbers nobody knows. */
  unknown: string[];
  /** Lent, so not expected on the shelf. */
  lent: Found[];
}
export function countResult(c: Collection, count: Count): CountResult {
  const scope = count.place ? placesIn(c, count.place) : null;
  const kinds = new Set(count.kinds);
  const seen = new Map<string, string | undefined>();
  const r: CountResult = { found: [], missing: [], elsewhere: [], odd: [], unknown: [], lent: [] };
  for (const s of count.seen) {
    const f = findNumber(c, s.number);
    if (!f) {
      if (!r.unknown.includes(s.number)) r.unknown.push(s.number);
    } else seen.set(f.copy.id, s.place ?? count.place);
  }
  for (const item of c.items) {
    if (kinds.size && !kinds.has(item.kind)) continue;
    for (const copy of item.copies) {
      const f = { item, copy };
      const here = seen.has(copy.id);
      const out = loansOut(c).has(copy.id);
      if (here) {
        if (out || copy.state === 'withdrawn' || copy.state === 'missing') r.odd.push(f);
        const at = seen.get(copy.id);
        if (at && copy.place && !placesIn(c, at).has(copy.place)) r.elsewhere.push({ found: f, place: at });
        else r.found.push(f);
      } else if (copy.state !== 'withdrawn' && (!scope || scope.has(copy.place))) (out ? r.lent : r.missing).push(f);
    }
  }
  return r;
}

/* -------------------------------------------------------------------------- figures -- */

export function tally(of: Iterable<string>): { name: string; count: number }[] {
  const n = new Map<string, number>();
  for (const x of of) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || order.compare(a.name, b.name));
}
export const amount = (s: string | undefined): number => {
  const m = /-?[\d,]*\.?\d+/.exec((s ?? '').replace(/\s/g, ''));
  return m ? Number(m[0].replace(/,/g, '')) : 0;
};
