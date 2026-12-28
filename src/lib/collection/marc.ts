/** MARC 21: records as libraries exchange them, in the file form (ISO 2709), as MARCXML and as lines of text. */
import { DOMParser } from '@xmldom/xmldom';
import { escapeXml } from '../text';
import { type Kind, languageCode } from './kinds';
import { bareName, type Collection, type Copy, type Item, isEmptyValue, listOf, newCopy, newItem, placePath, roleOf, textOf, type Value } from './model';

export interface MarcField {
  readonly tag: string;
  /** For the fields 001 to 009. */
  readonly value?: string;
  /** Two characters. */
  readonly ind?: string;
  readonly subs?: readonly (readonly [string, string])[];
}
export interface MarcRecord {
  leader: string;
  fields: MarcField[];
}

/* ----------------------------------------------------------------- MARC-8 letters -- */

const ANSEL: Record<number, string> = Object.fromEntries(
  [...'\u0141\u00d8\u0110\u00de\u00c6\u0152\u02b9\u00b7\u266d\u00ae\u00b1\u01a0\u01af\u02bc']
    .map((c, i) => [0xa1 + i, c] as const)
    .concat(
      [...'\u02bb\u0142\u00f8\u0111\u00fe\u00e6\u0153\u02ba\u0131\u00a3\u00f0'].map((c, i) => [0xb0 + i, c] as const),
      [
        [0xbc, '\u01a1'],
        [0xbd, '\u01b0'],
        [0xc0, '\u00b0'],
        [0xc1, '\u2113'],
        [0xc2, '\u2117'],
        [0xc3, '\u00a9'],
        [0xc4, '\u266f'],
        [0xc5, '\u00bf'],
        [0xc6, '\u00a1'],
        [0xc7, '\u00df'],
        [0xc8, '\u20ac'],
      ],
    ),
);
// The marks stand before their letter.
const MARKS: Record<number, string> = Object.fromEntries(
  [...'\u0309\u0300\u0301\u0302\u0303\u0304\u0306\u0307\u0308\u030c\u030a\ufe20\ufe21\u0315\u030b\u0310\u0327\u0328\u0323\u0324\u0325\u0333\u0332\u0326\u031c\u032e\ufe22\ufe23']
    .map((c, i) => [0xe0 + i, c])
    .concat([[0xfe, '\u0313']]),
);
/** Old records write Latin letters with accents in their own way; other alphabets in them become a question mark. */
export function fromMarc8(bytes: Uint8Array): string {
  let out = '';
  let marks = '';
  let foreign = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x1b) {
      // Escape sequences choose the alphabet: (B and )E are the usual ones.
      let j = i + 1;
      while (j < bytes.length && bytes[j] >= 0x21 && bytes[j] <= 0x2f) j++;
      const final = String.fromCharCode(bytes[j] ?? 0);
      foreign = !(final === 'B' || final === 's' || final === 'E');
      i = j;
      continue;
    }
    if (MARKS[b] && !foreign) {
      marks += MARKS[b];
      continue;
    }
    const c = b < 0x80 ? (foreign && b > 0x20 ? '?' : String.fromCharCode(b)) : foreign ? '?' : (ANSEL[b] ?? '\ufffd');
    out += c + marks;
    marks = '';
  }
  return (out + marks).normalize('NFC');
}

/* ----------------------------------------------------------------------- ISO 2709 -- */

const FT = 0x1e;
const RT = 0x1d;
const SF = 0x1f;
export function readMarc(bytes: Uint8Array): { records: MarcRecord[]; problems: string[] } {
  const records: MarcRecord[] = [];
  const problems: string[] = [];
  let at = 0;
  while (at < bytes.length) {
    // Line ends between records are common, though they do not belong there.
    while (at < bytes.length && (bytes[at] === 0x0a || bytes[at] === 0x0d || bytes[at] === 0x20 || bytes[at] === 0)) at++;
    if (at >= bytes.length) break;
    let end = bytes.indexOf(RT, at);
    if (end < 0) end = bytes.length;
    const rec = bytes.subarray(at, end + 1);
    at = end + 1;
    const leader = String.fromCharCode(...rec.subarray(0, 24));
    const base = Number(leader.slice(12, 17));
    if (rec.length < 25 || !(base >= 25) || base > rec.length) {
      problems.push(`Record ${records.length + problems.length + 1} is damaged and was left out.`);
      continue;
    }
    const utf8 = leader[9] === 'a';
    const strict = new TextDecoder('utf-8', { fatal: true });
    const text = (b: Uint8Array): string => {
      // Many files say MARC-8 and hold UTF-8, and the other way round.
      if (b.every((x) => x < 0x80 && x !== 0x1b)) return String.fromCharCode(...b);
      try {
        const s = strict.decode(b);
        if (utf8 || !b.some((x) => x === 0x1b)) return s;
      } catch {
        /* It is not UTF-8. */
      }
      return fromMarc8(b);
    };
    const [nLen, nStart] = [Number(leader[20]) || 4, Number(leader[21]) || 5];
    const step = 3 + nLen + nStart;
    const fields: MarcField[] = [];
    for (let d = 24; d + step <= base && rec[d] !== FT; d += step) {
      const entry = String.fromCharCode(...rec.subarray(d, d + step));
      const start = base + Number(entry.slice(3 + nLen));
      const body = rec.subarray(start, start + Number(entry.slice(3, 3 + nLen)));
      const data = body[body.length - 1] === FT ? body.subarray(0, -1) : body;
      const tag = entry.slice(0, 3);
      if (tag < '010') fields.push({ tag, value: text(data) });
      else {
        const subs: [string, string][] = [];
        let s = data.indexOf(SF);
        const ind = String.fromCharCode(...data.subarray(0, Math.min(2, s < 0 ? 2 : s))).padEnd(2);
        while (s >= 0) {
          let e = data.indexOf(SF, s + 1);
          if (e < 0) e = data.length;
          if (e > s + 1) subs.push([String.fromCharCode(data[s + 1]), text(data.subarray(s + 2, e))]);
          s = e < data.length ? e : -1;
        }
        fields.push({ tag, ind, subs });
      }
    }
    records.push({ leader, fields });
  }
  return { records, problems };
}
export function writeMarc(records: readonly MarcRecord[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const r of records) {
    const bodies = r.fields.map((f) =>
      enc.encode(
        (f.value !== undefined ? f.value : (f.ind ?? '  ').padEnd(2).slice(0, 2) + (f.subs ?? []).map(([c, t]) => `\x1f${c}${t}`).join('')).replaceAll('\x1d', ' ').replaceAll('\x1e', ' ') + '\x1e',
      ),
    );
    let dir = '';
    let pos = 0;
    const kept: Uint8Array[] = [];
    r.fields.forEach((f, i) => {
      // A field holds at most 9999 bytes: the rest of the file cannot say more.
      if (bodies[i].length > 9999) return;
      dir += f.tag.padStart(3, '0').slice(0, 3) + String(bodies[i].length).padStart(4, '0') + String(pos).padStart(5, '0');
      pos += bodies[i].length;
      kept.push(bodies[i]);
    });
    const base = 24 + dir.length + 1;
    const total = base + pos + 1;
    if (total > 99999) throw new Error('One of the records is too long for this kind of file (100 kB). MARCXML has no such limit.');
    const l = r.leader.padEnd(24).slice(0, 24);
    const leader = `${String(total).padStart(5, '0')}${l.slice(5, 9)}a22${String(base).padStart(5, '0')}${l.slice(17, 20)}4500`;
    parts.push(enc.encode(`${leader}${dir}\x1e`), ...kept, Uint8Array.of(RT));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* ------------------------------------------------------------------------ MARCXML -- */

type El = {
  localName: string | null;
  textContent: string | null;
  childNodes: ArrayLike<unknown>;
  getAttribute(n: string): string | null;
  getElementsByTagNameNS(ns: string, n: string): ArrayLike<unknown>;
};
export const kids = (e: El, name?: string): El[] => (Array.from(e.childNodes) as (El & { nodeType: number })[]).filter((c) => c.nodeType === 1 && (!name || c.localName === name));
export function parseXml(xml: string): El {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (level: string, message: string) => level !== 'warning' && errors.push(message) }).parseFromString(xml.replace(/^\ufeff/, ''), 'text/xml');
  if (errors.length || !doc.documentElement) throw new Error(`This is no complete XML file. ${errors[0] ?? ''}`.trim());
  return doc.documentElement as unknown as El;
}
export function readMarcXml(xml: string): MarcRecord[] {
  const root = parseXml(xml);
  const all = root.localName === 'record' && kids(root, 'leader').length + kids(root, 'datafield').length ? [root] : (Array.from(root.getElementsByTagNameNS('*', 'record')) as El[]);
  // (An answer of a library server has records in records: only those with MARC fields count.)
  return all
    .filter((r) => kids(r, 'datafield').length > 0)
    .map((r) => ({
      leader: (kids(r, 'leader')[0]?.textContent ?? '').padEnd(24),
      fields: kids(r).flatMap((e): MarcField[] =>
        e.localName === 'controlfield'
          ? [{ tag: e.getAttribute('tag') ?? '', value: e.textContent ?? '' }]
          : e.localName === 'datafield'
            ? [
                {
                  tag: e.getAttribute('tag') ?? '',
                  ind: (e.getAttribute('ind1') || ' ').slice(0, 1) + (e.getAttribute('ind2') || ' ').slice(0, 1),
                  subs: kids(e, 'subfield').map((s) => [s.getAttribute('code') ?? '', s.textContent ?? ''] as const),
                },
              ]
            : [],
      ),
    }));
}
export function writeMarcXml(records: readonly MarcRecord[]): string {
  const one = (r: MarcRecord) =>
    [
      '  <record>',
      `    <leader>${escapeXml(r.leader.padEnd(24).slice(0, 24))}</leader>`,
      ...r.fields.map((f) =>
        f.value !== undefined
          ? `    <controlfield tag="${escapeXml(f.tag)}">${escapeXml(f.value)}</controlfield>`
          : [
              `    <datafield tag="${escapeXml(f.tag)}" ind1="${escapeXml((f.ind ?? '  ')[0] ?? ' ')}" ind2="${escapeXml((f.ind ?? '  ')[1] ?? ' ')}">`,
              ...(f.subs ?? []).map(([c, t]) => `      <subfield code="${escapeXml(c)}">${escapeXml(t)}</subfield>`),
              '    </datafield>',
            ].join('\n'),
      ),
      '  </record>',
    ].join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<collection xmlns="http://www.loc.gov/MARC21/slim">\n${records.map(one).join('\n')}\n</collection>\n`;
}

/* ------------------------------------------------------------------- lines of text -- */

/** =245  10$aThe title /$cby someone. — with a backslash for an empty indicator, as MARC editors write it. */
export const marcText = (r: MarcRecord): string =>
  [
    `=LDR  ${r.leader.replace(/ /g, '\\')}`,
    ...r.fields.map((f) =>
      f.value !== undefined
        ? `=${f.tag}  ${f.value.replace(/ /g, '\\')}`
        : `=${f.tag}  ${(f.ind ?? '  ').replace(/ /g, '\\')}${(f.subs ?? []).map(([c, t]) => `$${c}${t.replace(/\$/g, '{dollar}')}`).join('')}`,
    ),
  ].join('\n');
export function readMarcText(text: string): { records: MarcRecord[]; problems: string[] } {
  const problems: string[] = [];
  const records: MarcRecord[] = [];
  let now: MarcRecord | null = null;
  text.split(/\r?\n/).forEach((line, n) => {
    if (!line.trim()) {
      now = null;
      return;
    }
    const m = /^=(\w{3})\s{1,2}(.*)$/.exec(line);
    if (!m) {
      problems.push(`Line ${n + 1}: a line begins with = and three figures: =245  10$aTitle`);
      return;
    }
    if (!now || (m[1] === 'LDR' && now.fields.length)) {
      now = { leader: '     nam a22     uu 4500', fields: [] };
      records.push(now);
    }
    if (m[1] === 'LDR') now.leader = m[2].replace(/\\/g, ' ');
    else if (m[1] < '010') now.fields.push({ tag: m[1], value: m[2].replace(/\\/g, ' ') });
    else {
      const [head, ...subs] = m[2].split('$');
      if (!subs.length) problems.push(`Line ${n + 1}: ${m[1]} has no subfield. One begins with $ and a letter: $aTitle`);
      now.fields.push({ tag: m[1], ind: head.replace(/\\/g, ' ').padEnd(2).slice(0, 2), subs: subs.filter(Boolean).map((s) => [s[0], s.slice(1).replace(/\{dollar\}/g, '$')] as const) });
    }
  });
  return { records, problems };
}

/* ------------------------------------------------------------------ to and from us -- */

const TYPES: Record<string, [string, string]> = { book: ['a', 'm'], serial: ['a', 's'], thesis: ['a', 'm'], map: ['e', 'm'], film: ['g', 'm'], sound: ['j', 'm'] };
export function kindFor(r: MarcRecord): string {
  const [type, level] = [r.leader[6], r.leader[7]];
  if (level === 's' || level === 'i') return 'serial';
  if (type === 'e' || type === 'f') return 'map';
  if (type === 'g') return 'film';
  if (type === 'i' || type === 'j') return 'sound';
  return r.fields.some((f) => f.tag === '502') ? 'thesis' : 'book';
}
/** Without the signs that library rules put between the parts of a description. */
const clean = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\s*[/:;,=]\s*$/, '')
    .replace(/^(.*[^.\s]{3,})\.$/, '$1')
    .replace(/^\[(.*)\]$/, '$1')
    .trim();
const subs = (f: MarcField, codes: string): string[] => (f.subs ?? []).filter(([c]) => codes.includes(c)).map(([, t]) => t.trim());

const shelf = (f: MarcField): string => subs(f, 'a')[0]?.replace(/\//g, '').trim() ?? '';

/** Takes a record apart: what has a field here goes there, the rest is kept as it is. */
export function fromMarc(r: MarcRecord, kinds: readonly Kind[], place: (path: string) => string = () => ''): Item {
  const want = kindFor(r);
  const kind = kinds.find((k) => k.id === want) ?? kinds.find((k) => k.side === 'library') ?? kinds[0];
  const v: Record<string, string[]> = {};
  const add = (id: string, ...t: string[]) => {
    const good = t.map((x) => x.trim()).filter(Boolean);
    if (good.length) v[id] = [...(v[id] ?? []), ...good];
  };
  const copies: Copy[] = [];
  const rest: MarcField[] = [];
  const has = (id: string) => kind.fields.some((x) => x.id === id);
  const name = (f: MarcField) => {
    const base = clean([...subs(f, 'a'), ...subs(f, 'b'), ...subs(f, 'c')].join(' ')).replace(/,$/, '');
    const role = clean(subs(f, 'e').join(', ')).replace(/\.$/, '');
    return role && !/^author$/i.test(role) ? `${base} (${role})` : base;
  };
  for (const f of r.fields) {
    const all = (codes: string) => subs(f, codes);
    switch (f.tag) {
      case '001':
      case '003':
      case '005':
      case '008':
        rest.push(f);
        if (f.tag === '008' && !r.fields.some((x) => x.tag === '041')) {
          const l = (f.value ?? '').slice(35, 38);
          if (/^[a-z]{3}$/.test(l) && l !== 'und') add('language', l);
        }
        break;
      case '020':
        add('isbn', ...all('a').map((x) => x.replace(/[^\dXx].*$/, (t) => (/^[\s(:]/.test(t) ? '' : t)).replace(/[-\s]/g, '')));
        break;
      case '022':
        add('issn', ...all('a').map(clean));
        break;
      case '041':
        add(
          'language',
          ...all('a')
            .flatMap((x) => (/^([a-z]{3})+$/.test(x) ? (x.match(/.{3}/g) ?? []) : [x]))
            .map(languageCode),
        );
        break;
      case '080':
      case '082':
      case '084':
      case '050':
      case '060':
        // The first class number wins; Dewey before the others.
        if (!v.class || f.tag === '082') v.class = [shelf(f)].filter(Boolean);
        if (f.tag !== '082') rest.push(f);
        break;
      case '100':
      case '110':
      case '111':
        add(has('authors') ? 'authors' : 'contributors', name(f));
        break;
      case '700':
      case '710':
      case '711': {
        // Without a role a second name is a second author.
        const n = name(f);
        if (all('t').length) rest.push(f);
        else add(roleOf(n) || !has('authors') ? 'contributors' : 'authors', n);
        break;
      }
      case '245':
        add('title', clean(all('a')[0] ?? ''));
        add('subtitle', clean(all('b').join(' ')));
        add('volume', clean([...all('n'), ...all('p')].join(' ')));
        break;
      case '250':
        add('edition', clean(all('a')[0] ?? ''));
        break;
      case '260':
      case '264':
        if (f.tag === '264' && f.ind?.[1] === '4') {
          if (!v.year) add('year', clean(all('c')[0] ?? ''));
          break;
        }
        if (!v.place) add('place', clean(all('a')[0] ?? ''));
        if (!v.publisher) add('publisher', clean(all('b')[0] ?? ''));
        if (all('c')[0]) v.year = [clean(all('c')[0])];
        break;
      case '300':
        add('extent', clean([...all('a'), ...all('b')].join(' ').replace(/\s*:\s*/g, ' : ')));
        if (has('format')) add('format', clean(all('c')[0] ?? '').replace(/\.$/, ''));
        break;
      case '490':
      case '830':
      case '440':
        if (!v.series) {
          add('series', clean(all('a')[0] ?? ''));
          add('seriesNumber', clean(all('v')[0] ?? ''));
        } else rest.push(f);
        break;
      case '500':
      case '504':
        add('notes', clean(all('a').join(' ')));
        break;
      case '590':
        add('own', all('a').join(' '));
        break;
      case '505':
        add('contents', (f.subs ?? []).map(([, t]) => t).join(' '));
        break;
      case '520':
        add('summary', all('ab').join(' '));
        break;
      case '600':
      case '610':
      case '611':
      case '630':
      case '650':
      case '651':
      case '653':
      case '655':
        if (f.tag === '653') add('subjects', ...all('a').map(clean));
        else add('subjects', clean([...all('abcdt').slice(0, f.tag < '640' ? 9 : 1), ...all('vxyz').map((x) => `-- ${clean(x)}`)].join(' ').replace(/ -- /g, ' – ')));
        break;
      case '856':
        if (!v.link) add('link', all('u')[0] ?? '');
        else rest.push(f);
        break;
      case '952': {
        // Copies as Koha writes them.
        const one = (c: string) => all(c)[0];
        const more: Partial<Copy> = {
          place: place([one('b') ?? one('a'), one('c')].filter(Boolean).join(' › ')),
          ...(one('o') ? { call: one('o') } : {}),
          ...(one('d') ? { got: one('d') } : {}),
          ...(one('e') ? { from: one('e') } : {}),
          ...(one('g') ? { price: one('g') } : {}),
          ...(one('h') ? { part: one('h') } : {}),
          ...(one('z') ? { note: one('z') } : {}),
          ...(Number(one('7')) > 0 ? { stays: true } : {}),
          ...(Number(one('0')) > 0 ? { state: 'withdrawn' as const } : Number(one('1')) > 0 ? { state: 'missing' as const } : {}),
        };
        copies.push(newCopy(one('p') ?? one('i') ?? '', more));
        break;
      }
      default: {
        const known = kind.fields.find((x) => x.marc?.slice(0, 3) === f.tag);
        if (known && !v[known.id]) add(known.id, clean(subs(f, known.marc?.[3] ?? 'a')[0] ?? ''));
        else rest.push(f);
      }
    }
  }
  const values: Record<string, Value> = {};
  for (const [id, t] of Object.entries(v)) {
    const own = kind.fields.find((x) => x.id === id);
    if (!own) continue;
    const list = own.type === 'list' || own.type === 'people' || own.type === 'language';
    values[id] = list ? [...new Set(t)] : t.join(own.type === 'long' ? '\n' : ', ');
  }
  return { ...newItem(kind, values), copies, ...(rest.length ? { marc: rest } : {}) };
}

/** The fields that have a line of their own below. */
const DONE = new Set(
  'title subtitle volume authors contributors place publisher year edition series seriesNumber extent format isbn issn language class subjects summary contents link notes own labelNumber reportNumber degree scale projection bounds frequency cast carrier holdings'.split(
    ' ',
  ),
);
export function toMarc(c: Collection, item: Item): MarcRecord {
  const kind = c.kinds.find((k) => k.id === item.kind);
  const t = (id: string) => textOf(item.values[id], ' ');
  const l = (id: string) => listOf(item.values[id]);
  const fields: MarcField[] = [];
  const add = (tag: string, ind: string, ...parts: [string, string][]) => {
    const good = parts.filter(([, x]) => x.trim());
    if (good.length) fields.push({ tag, ind, subs: good });
  };
  const old = item.marc ?? [];
  const when = item.changed.replace(/\D/g, '').slice(0, 14);
  fields.push(old.find((f) => f.tag === '001') ?? { tag: '001', value: item.id });
  if (c.settings.owner) fields.push({ tag: '003', value: c.settings.owner.replace(/\s+/g, ' ').slice(0, 40) });
  fields.push({ tag: '005', value: `${when}.0` });
  const year = /[12]\d{3}/.exec(t('year'))?.[0] ?? '    ';
  const lang = l('language')[0] ?? 'und';
  const was = old.find((f) => f.tag === '008')?.value;
  const made = `${item.made.slice(2, 4)}${item.made.slice(5, 7)}${item.made.slice(8, 10)}`;
  fields.push({
    tag: '008',
    value:
      was && was.length >= 40
        ? was.slice(0, 7) + year + was.slice(11, 35) + lang.slice(0, 3).padEnd(3) + was.slice(38, 40)
        : `${made}${year.trim() ? 's' : 'n'}${year}    xx            000 0 ${lang.slice(0, 3).padEnd(3)} d`,
  });
  for (const x of l('isbn')) add('020', '  ', ['a', x]);
  add('022', '  ', ['a', t('issn')]);
  add('028', '02', ['a', t('labelNumber')]);
  if (l('language').length) fields.push({ tag: '041', ind: l('language').length > 1 ? '1 ' : '0 ', subs: l('language').map((x) => ['a', x] as const) });
  if (!old.some((f) => /^(05|06|08)0$|^084$/.test(f.tag) && shelf(f) === t('class'))) add('082', '04', ['a', t('class')]);
  add('088', '  ', ['a', t('reportNumber')]);
  const people = [...l('authors'), ...l('contributors')];
  const person = (n: string): [string, string][] => [
    ['a', bareName(n)],
    ['e', roleOf(n)],
  ];
  const first = l('authors')[0];
  // Family name, first name: a person. Without a comma: a body.
  if (first) add(first.includes(',') ? '100' : '110', first.includes(',') ? '1 ' : '2 ', ...person(first));
  const skip = /^(?:The|An|A)\s/.exec(t('title'))?.[0].length ?? 0;
  const names = l('authors')
    .map(bareName)
    .map((n) => n.replace(/^([^,]+),\s*(.+)$/, '$2 $1'));
  add('245', `${first ? 1 : 0}${skip}`, ['a', t('title') || 'Without a title'], ['b', t('subtitle')], ['n', t('volume')], ['c', names.join(', ')]);
  add('250', '  ', ['a', t('edition')]);
  add('255', '  ', ['a', t('scale')], ['b', t('projection')], ['c', t('bounds')]);
  add('264', ' 1', ['a', t('place')], ['b', t('publisher')], ['c', t('year')]);
  add('300', '  ', ['a', t('extent')], ['c', t('format')]);
  add('310', '  ', ['a', t('frequency')]);
  add('490', '0 ', ['a', t('series')], ['v', t('seriesNumber')]);
  for (const x of l('notes')) add('500', '  ', ['a', x]);
  add('502', '  ', ['a', t('degree')]);
  add('505', '0 ', ['a', t('contents')]);
  for (const x of l('cast')) add('511', '0 ', ['a', x]);
  add('520', '  ', ['a', t('summary')]);
  add('538', '  ', ['a', t('carrier')]);
  add('590', '  ', ['a', t('own')]);
  for (const x of l('subjects')) add('650', ' 4', ...x.split(' – ').map((p, i): [string, string] => [i ? 'x' : 'a', p]));
  for (const n of people.filter((x) => x !== first)) add(n.includes(',') ? '700' : '710', n.includes(',') ? '1 ' : '2 ', ...person(n));
  add('856', '40', ['u', t('link')]);
  add('866', '30', ['a', t('holdings')]);
  // Fields the person added themselves, with a place in MARC.
  for (const x of kind?.fields ?? [])
    if (x.marc && !DONE.has(x.id) && !isEmptyValue(item.values[x.id])) for (const v of listOf(item.values[x.id])) add(x.marc.slice(0, 3), '  ', [x.marc[3] ?? 'a', v]);
  for (const x of item.copies) {
    const path = placePath(c, x.place).split(' › ').filter(Boolean);
    add(
      '952',
      '  ',
      ['0', x.state === 'withdrawn' ? '1' : '0'],
      ['1', x.state === 'missing' ? '1' : '0'],
      ['7', x.stays ? '1' : '0'],
      ['a', path[0] ?? ''],
      ['b', path[0] ?? ''],
      ['c', path.slice(1).join(' › ')],
      ['d', x.got ?? ''],
      ['e', x.from ?? ''],
      ['g', (x.price ?? '').replace(/[^\d.]/g, '')],
      ['h', x.part ?? ''],
      ['i', x.number],
      ['o', x.call ?? ''],
      ['p', x.number],
      ['y', kind?.id === 'book' ? 'BK' : (kind?.id ?? '').toUpperCase().slice(0, 10)],
      ['z', x.note ?? ''],
    );
  }
  fields.push(...old.filter((f) => !/^00[1358]$/.test(f.tag)));
  // In the order of their numbers, each number as it came.
  const inOrder = fields.map((f, i) => ({ f, i })).sort((a, b) => (a.f.tag === b.f.tag ? a.i - b.i : a.f.tag < b.f.tag ? -1 : 1));
  const [type, level] = TYPES[item.kind] ?? ['r', 'm'];
  return { leader: `     n${type}${level} a22     uu 4500`, fields: inOrder.map((x) => x.f) };
}
