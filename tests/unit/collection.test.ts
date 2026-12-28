import { describe, expect, it } from 'vitest';
import { cataloguePage, newLook, publicData } from '../../src/lib/collection/catalogue';
import {
  fromTable,
  guessColumns,
  packCollection,
  readBibtex,
  readDate,
  readMuseumXml,
  readRis,
  takeItems,
  toTable,
  unpackCollection,
  writeBibtex,
  writeDublinCore,
  writeLido,
  writeRis,
} from '../../src/lib/collection/exchange';
import { KINDS } from '../../src/lib/collection/kinds';
import { against, endWish, fineFor, giveBack, lateLoans, lend, openDay, owed, payFees, reminder, renew, waiting, whyNotRenew, wishFor } from '../../src/lib/collection/lending';
import { completed, isbn10, isbn13, lookUp, ownSource, SOURCES } from '../../src/lib/collection/lookup';
import { fromMarc, fromMarc8, marcText, readMarc, readMarcText, readMarcXml, toMarc, writeMarc, writeMarcXml } from '../../src/lib/collection/marc';
import {
  addDays,
  alike,
  type Collection,
  callNumber,
  cell,
  countResult,
  dueChecks,
  findNumber,
  type Item,
  kindOf,
  moveCopies,
  newCollection,
  newCopy,
  newId,
  newItem,
  nextNumber,
  placeFromPath,
  placePath,
  placeTree,
  removeItems,
  renameValue,
  search,
  sorted,
  valuesOf,
} from '../../src/lib/collection/model';
import { labels, letters, money, register, SHEETS } from '../../src/lib/collection/print';

const kind = (id: string) => KINDS.find((k) => k.id === id) as (typeof KINDS)[number];
const book = (title: string, author: string, year: string, number: string, more: Record<string, string | string[]> = {}): Item => ({
  ...newItem(kind('book'), { title, authors: author ? [author] : [], year, ...more }),
  copies: [newCopy(number)],
});
function library(): Collection {
  let c = newCollection('Reading room');
  const { collection, id: shelf } = placeFromPath(c, 'Library › Room 1 › Shelf A');
  c = collection;
  const { collection: d, id: gallery } = placeFromPath(c, 'Museum / Gallery 2');
  c = d;
  const origin = book('The Origin of Species', 'Darwin, Charles', '1859', '00001', { subjects: ['Evolution', 'Natural selection'], class: '576.8' });
  const light = book('Opticks', 'Newton, Isaac', '1704', '00002', { subjects: ['Light'], language: ['eng'] });
  const ganit = book('Gaṇita-sāra-saṅgraha', 'Mahāvīrācārya', '850', '00003', { language: ['san'] });
  const scope: Item = {
    ...newItem(kind('instrument'), { title: 'Brass microscope', authors: ['Dollond (maker)'], year: 'about 1840', materials: ['Brass', 'Glass'], value: '45,000' }),
    copies: [newCopy('2020.001', { place: gallery, state: 'shown' })],
  };
  const wheel: Item = { ...newItem(kind('exhibit'), { title: 'Momentum wheel', upkeep: '30' }), copies: [newCopy('E-7', { place: gallery, got: '2026-01-01' })] };
  c = { ...c, items: [origin, light, ganit, scope, wheel].map((i) => (kindOf(c, i.kind).side === 'library' ? { ...i, copies: i.copies.map((x) => ({ ...x, place: shelf })) } : i)) };
  c = {
    ...c,
    people: [
      { id: 'p1', number: 'M0001', name: 'Asha Rao', group: 'reader', joined: '2026-01-01' },
      { id: 'p2', number: 'M0002', name: 'Bhanu K', group: 'reader', joined: '2026-01-01' },
    ],
  };
  return c;
}
const copyOf = (c: Collection, n: string) => findNumber(c, n)?.copy.id ?? '';

describe('a collection', () => {
  it('counts numbers on, and makes the place on the shelf', () => {
    expect(nextNumber('{00000}', ['00009', 'x', '00012'])).toBe('00013');
    expect(nextNumber('VITM-{year}-{000}', ['VITM-2026-041', 'VITM-2025-200'], 2026)).toBe('VITM-2026-042');
    expect(callNumber('{class} {AUT} {t} {year}', library().items[0])).toBe('576.8 DAR o 1859');
    const ids = new Set(Array.from({ length: 2000 }, newId));
    expect(ids.size).toBe(2000);
  });

  it('finds things by words, fields, places and state', () => {
    const c = library();
    const t = (q: string) => search(c, q).map((i) => i.values.title);
    expect(t('newton')).toEqual(['Opticks']);
    expect(t('ganita')).toEqual(['Gaṇita-sāra-saṅgraha']);
    expect(t('"natural selection"')).toEqual(['The Origin of Species']);
    expect(t('author:darwin year:1800-1900')).toEqual(['The Origin of Species']);
    expect(t('lang:sanskrit')).toEqual(['Gaṇita-sāra-saṅgraha']);
    expect(t('in:museum')).toEqual(['Brass microscope', 'Momentum wheel']);
    expect(t('is:shown -microscope')).toEqual([]);
    expect(t('kind:book -light')).toEqual(['The Origin of Species', 'Gaṇita-sāra-saṅgraha']);
    expect(t('no:class kind:book')).toHaveLength(2);
    expect(t('00002')).toEqual(['Opticks']);
    expect(search(c, '', { place: c.places.find((p) => p.name === 'Shelf A')?.id })).toHaveLength(3);
    expect(sorted(c, c.items, 'title').map((i) => i.values.title)).toEqual(['Brass microscope', 'Gaṇita-sāra-saṅgraha', 'Momentum wheel', 'Opticks', 'The Origin of Species']);
    expect(cell(c, c.items[3], '#state')).toBe('On show');
    expect(cell(c, c.items[1], 'language')).toBe('English');
  });

  it('keeps places within places, and writes down what was moved', () => {
    const c = library();
    expect(placeTree(c).map((x) => `${x.depth}${x.place.name}`)).toEqual(['0Library', '1Room 1', '2Shelf A', '0Museum', '1Gallery 2']);
    const store = placeFromPath(c, 'Museum › Store');
    const moved = moveCopies(store.collection, new Set([copyOf(c, '2020.001'), copyOf(c, 'E-7')]), store.id, { by: 'AS' });
    expect(placePath(moved, findNumber(moved, 'E-7')?.copy.place ?? '')).toBe('Museum › Store');
    expect(moved.events).toHaveLength(2);
    expect(moveCopies(moved, new Set([copyOf(c, 'E-7')]), store.id)).toBe(moved);
    // Nothing else changed.
    expect(moved.items[0]).toBe(c.items[0]);
  });

  it('puts names right that were written in two ways', () => {
    const c = library();
    const d = { ...c, items: [...c.items, book('Eye and Brain', 'Darwin , charles', '1860', '00009')] };
    const twice = alike(valuesOf(d, 'authors'));
    expect(twice).toHaveLength(1);
    const e = renameValue(d, 'authors', new Set(['Darwin , charles']), 'Darwin, Charles');
    expect(valuesOf(e, 'authors').find((v) => v.value === 'Darwin, Charles')?.count).toBe(2);
    expect(removeItems(e, new Set([e.items[0].id])).items).toHaveLength(5);
  });

  it('says what is due for a check, and what a stock-taking found', () => {
    const c = library();
    expect(dueChecks(c, '2026-02-15').map((x) => `${x.copy.number} ${x.due}`)).toEqual(['E-7 2026-01-31']);
    const done = { ...c, events: [{ id: 'e', copy: copyOf(c, 'E-7'), at: '2026-02-10T10:00:00Z', what: 'upkeep' as const }] };
    expect(dueChecks(done, '2026-02-15')).toEqual([]);
    const shelf = c.places.find((p) => p.name === 'Shelf A')?.id ?? '';
    const lent = lend(c, copyOf(c, '00003'), 'p1', { day: '2026-12-01' });
    const r = countResult(lent, { id: 'n', name: 'December', place: shelf, kinds: [], from: '', seen: ['00001', '2020.001', 'ZZZ'].map((number) => ({ number, at: '' })) });
    expect(r.found.map((x) => x.copy.number)).toEqual(['00001']);
    expect(r.missing.map((x) => x.copy.number)).toEqual(['00002']);
    expect(r.lent.map((x) => x.copy.number)).toEqual(['00003']);
    expect(r.elsewhere.map((x) => x.found.copy.number)).toEqual(['2020.001']);
    expect(r.unknown).toEqual(['ZZZ']);
  });
});

describe('lending', () => {
  it('lends, renews, takes back late and asks for the charge', () => {
    let c = library();
    c = { ...c, settings: { ...c.settings, closed: { days: [0], dates: ['2026-12-16'] } } };
    // 14 days after 2 December is the 16th, which is closed.
    c = lend(c, copyOf(c, '00001'), 'p1', { day: '2026-12-02' });
    expect(c.loans[0].due).toBe('2026-12-17');
    expect(openDay(c, '2026-12-20')).toBe('2026-12-21');
    const other = findNumber(c, '00001');
    expect(other && against(c, other, c.people[1], '2026-12-05')).toEqual(['It is written down as lent to Asha Rao.']);
    expect(lateLoans(c, '2026-12-17')).toEqual([]);
    expect(lateLoans(c, '2026-12-20')[0]).toMatchObject({ days: 3, fine: 3 });
    expect(fineFor(c, c.loans[0], '2026-12-20')).toBe(3);
    const longer = renew(c, c.loans[0].id, '2026-12-10');
    expect(longer.loans[0]).toMatchObject({ due: '2026-12-31', renewed: 1 });
    const back = giveBack(c, copyOf(c, '00001'), '2026-12-20');
    expect(back.fee?.amount).toBe(3);
    expect(owed(back.collection, 'p1')).toBe(3);
    expect(owed(payFees(back.collection, 'p1'), 'p1')).toBe(0);
    const late = lateLoans(c, '2026-12-20');
    expect(reminder(c, c.people[0], late, (n) => `₹${n}`).text).toContain('The Origin of Species (00001), due on 2026-12-17, 3 days late');
  });

  it('keeps a book for the one who waited first', () => {
    let c = library();
    const copy = copyOf(c, '00002');
    const item = c.items[1].id;
    c = lend(c, copy, 'p1');
    c = wishFor(c, item, { person: 'p2' });
    c = wishFor(c, item, { name: 'A visitor', contact: '98450' });
    expect(waiting(c, item).map((w) => w.state)).toEqual(['waiting', 'waiting']);
    expect(whyNotRenew(c, c.loans[0])).toBe('Someone is waiting for it.');
    const back = giveBack(c, copy);
    expect(back.next?.person).toBe('p2');
    c = back.collection;
    const f = findNumber(c, '00002');
    expect(f && against(c, f, c.people[0])).toEqual(['It is kept for Bhanu K.']);
    // She does not come: the next one gets it.
    c = endWish(c, back.next?.id ?? '');
    expect(waiting(c, item)[0]).toMatchObject({ name: 'A visitor', state: 'ready', copy });
    // A free book is ready at once.
    expect(wishFor(c, c.items[0].id, { person: 'p1' }).wishes.at(-1)?.state).toBe('ready');
    c = lend(c, copyOf(c, '00001'), 'p1');
    expect(c.loans.filter((l) => !l.back)).toHaveLength(1);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

const TEXT = `=LDR  01142cam a2200301 a 4500
=001  92005291
=008  920219s1993\\\\\\\\caua\\\\\\j\\\\\\\\\\\\000\\0\\eng\\\\
=020  \\\\$a0152038655 :$c$15.95
=050  00$aPS3537.A618$bA88 1993
=082  00$a811/.52$220
=100  1\\$aSandburg, Carl,$d1878-1967.
=245  10$aArithmetic /$cCarl Sandburg ; illustrated as an anamorphic adventure by Ted Rand.
=250  \\\\$a1st ed.
=260  \\\\$aSan Diego :$bHarcourt Brace Jovanovich,$cc1993.
=300  \\\\$a1 v. (unpaged) :$bill. (some col.) ;$c26 cm.
=500  \\\\$aOne Mylar sheet included in pocket.
=650  \\0$aArithmetic$vJuvenile poetry.
=650  \\0$aChildren's poetry, American.
=700  1\\$aRand, Ted,$eill.
=952  \\\\$aMAIN$bMAIN$cChildren$d2020-05-04$oJ 811 SAN$p30001$g350.00$71
`;

describe('MARC 21', () => {
  it('reads the three ways of writing it alike, and writes them again', () => {
    const { records, problems } = readMarcText(TEXT);
    expect(problems).toEqual([]);
    expect(records).toHaveLength(1);
    const bytes = writeMarc(records);
    const again = readMarc(bytes);
    expect(again.problems).toEqual([]);
    expect(again.records[0].fields).toEqual(records[0].fields);
    expect(readMarcXml(writeMarcXml(records))[0].fields).toEqual(records[0].fields);
    expect(readMarcText(marcText(records[0])).records[0].fields).toEqual(records[0].fields);
    expect(readMarc(new Uint8Array([...bytes, 10, ...bytes])).records).toHaveLength(2);
    expect(readMarc(new TextEncoder().encode('this is no MARC file at all, but it is long enough\x1d')).problems).toHaveLength(1);
    expect(readMarcText('nonsense').problems[0]).toMatch(/^Line 1/);
  });

  it('takes a record apart and puts it together without losing anything', () => {
    let c = library();
    const place = (path: string) => {
      const r = placeFromPath(c, path);
      c = r.collection;
      return r.id;
    };
    const item = fromMarc(readMarcText(TEXT).records[0], KINDS, place);
    expect(item.kind).toBe('book');
    expect(item.values).toMatchObject({
      title: 'Arithmetic',
      authors: ['Sandburg, Carl'],
      contributors: ['Rand, Ted (ill)'],
      publisher: 'Harcourt Brace Jovanovich',
      place: 'San Diego',
      year: 'c1993',
      class: '811.52',
      isbn: ['0152038655'],
      language: ['eng'],
      extent: '1 v. (unpaged) : ill. (some col.)',
      format: '26 cm',
      subjects: ['Arithmetic – Juvenile poetry', "Children's poetry, American"],
    });
    expect(item.copies[0]).toMatchObject({ number: '30001', call: 'J 811 SAN', got: '2020-05-04', stays: true });
    expect(placePath(c, item.copies[0].place)).toBe('MAIN › Children');
    const out = toMarc(c, item);
    const get = (tag: string, code = 'a') => out.fields.filter((f) => f.tag === tag).map((f) => f.subs?.find(([x]) => x === code)?.[1]);
    expect(get('245')).toEqual(['Arithmetic']);
    expect(get('082')).toEqual(['811.52']);
    // The Library of Congress number has no field here, and is still there.
    expect(get('050')).toEqual(['PS3537.A618']);
    expect(get('700', 'e')).toEqual(['ill']);
    expect(get('952', 'p')).toEqual(['30001']);
    expect(out.fields.find((f) => f.tag === '008')?.value).toHaveLength(40);
    const twice = fromMarc(readMarc(writeMarc([out])).records[0], KINDS, place);
    expect(twice.values).toEqual(item.values);
  });

  it('knows the letters of old records', () => {
    // "Müller, Łódź, Ørsted, señor" in MARC-8.
    expect(fromMarc8(Uint8Array.of(0x4d, 0xe8, 0x75, 0x6c, 0x6c, 0x65, 0x72, 0x2c, 0x20, 0xa1, 0xe2, 0x6f, 0x64, 0xe2, 0x7a))).toBe('Müller, Łódź');
    expect(fromMarc8(Uint8Array.of(0xa2, 0x72, 0x73, 0x74, 0x65, 0x64, 0x20, 0x73, 0x65, 0xe4, 0x6e, 0x6f, 0x72))).toBe('Ørsted señor');
  });
});

describe('looking up', () => {
  it('checks ISBNs', () => {
    expect(isbn13('0-306-40615-2')).toBe('9780306406157');
    expect(isbn13('978-0-306-40615-7')).toBe('9780306406157');
    expect(isbn13('9780306406158')).toBeNull();
    expect(isbn10('9780306406157')).toBe('0306406152');
    expect(isbn10('9791090636071')).toBeNull();
  });
  it('asks library servers and Open Library', async () => {
    const asked: string[] = [];
    const xml = `<zs:searchRetrieveResponse xmlns:zs="http://www.loc.gov/zing/srw/"><zs:records><zs:record><zs:recordData>${writeMarcXml(readMarcText(TEXT).records)
      .replace(/<\?xml[^>]*>/, '')
      .trim()}</zs:recordData></zs:record></zs:records></zs:searchRetrieveResponse>`;
    const loc = SOURCES[1];
    const [item] = await lookUp(loc, '0-15-203865-5', KINDS, async (u) => {
      asked.push(u);
      return xml;
    });
    expect(asked[0]).toBe('http://lx2.loc.gov:210/LCDB?version=1.1&operation=searchRetrieve&query=bath.isbn%3D9780152038656&maximumRecords=10&recordSchema=marcxml');
    expect(item.values.title).toBe('Arithmetic');
    expect(item.copies).toEqual([]);
    await expect(
      lookUp(ownSource('Ours', 'https://library.example/sru?x'), 'light', KINDS, async () => '<r xmlns:d="x"><d:diagnostic><d:message>Unsupported index</d:message></d:diagnostic></r>'),
    ).rejects.toThrow('Ours answered: Unsupported index');
    const [ol] = await lookUp(SOURCES[0], '9780306406157', KINDS, async () =>
      JSON.stringify({
        'ISBN:9780306406157': {
          title: 'Advances',
          authors: [{ name: 'Jane van Doe' }],
          publishers: [{ name: 'Plenum' }],
          publish_date: 'May 1979',
          number_of_pages: 320,
          classifications: { dewey_decimal_class: ['530/.1'] },
        },
      }),
    );
    expect(ol.values).toMatchObject({ title: 'Advances', authors: ['Doe, Jane van'], year: '1979', extent: '320 p.', class: '530.1' });
    expect(completed(newItem(kind('book'), { title: 'Mine' }), ol).values).toMatchObject({ title: 'Mine', publisher: 'Plenum' });
  });
});

describe('lists and files', () => {
  it('takes a register from a spreadsheet', () => {
    const head = ['Accn. No.', 'Date', 'Author', 'Title of the Book', 'Publisher', 'Class No', 'Price Rs', 'Location', 'Subject'];
    const columns = guessColumns(head, kind('book'));
    expect(columns).toEqual(['#', 'year', 'authors', 'title', 'publisher', 'class', '#price', '#place', 'subjects']);
    columns[1] = '#got';
    const rows = [
      ['101', '05/11/2024', 'Raman, C. V.', 'The Molecular Scattering of Light', 'University', '535.4', '120', 'Library > Shelf 1', 'Light; Physics'],
      ['102', '5 Nov 2024', 'Raman, C. V.', 'The Molecular Scattering of Light', 'University', '535.4', '120', 'Library > Shelf 1', 'Light; Physics'],
      ['102', '', '', 'Twice', '', '', '', '', ''],
      ['', '', 'Nobody', '', '', '', '', '', ''],
      ['', '', '', 'Without a number', '', '', '', '', ''],
    ];
    const r = fromTable(newCollection('x'), rows, { kind: 'book', columns, between: ';', together: true, number: true });
    expect(r).toMatchObject({ added: 2, copies: 3 });
    expect(r.problems).toEqual(['Row 3: the number 102 is already there; the row was left out.', 'Row 4 has no title and was left out.']);
    expect(r.collection.items[0].copies.map((x) => [x.number, x.got])).toEqual([
      ['101', '2024-11-05'],
      ['102', '2024-11-05'],
    ]);
    expect(r.collection.items[0].values.subjects).toEqual(['Light', 'Physics']);
    expect(r.collection.items[1].copies[0].number).toBe('00103');
    expect(r.collection.places).toHaveLength(2);
    const t = toTable(r.collection, r.collection.items);
    expect(t.rows).toHaveLength(3);
    expect(t.rows[0][0]).toBe('101');
    expect(readDate('31.12.99')).toBe('1999-12-31');
    expect(readDate('about 1900')).toBe('about 1900');
  });

  it('reads and writes RIS and BibTeX', () => {
    const items = readBibtex(
      `@string{oup = "Oxford University Press"}
@book{raman1922, author = {C. V. Raman and Krishnan, K. S.}, title = "Molecular {D}iffraction of Light", publisher = oup # " India", year = 1922, note = {Se\\~nor Garc\\'{\\i}a \\& Co}, isbn={0-306-40615-2}}
@comment{ignored}
@phdthesis{x, author={{National Museum}}, title={On \\"Ol}, school={IISc}, year={2001}}`,
      KINDS,
    );
    expect(items).toHaveLength(2);
    expect(items[0].values).toMatchObject({
      title: 'Molecular Diffraction of Light',
      authors: ['Raman, C. V.', 'Krishnan, K. S.'],
      publisher: 'Oxford University Press India',
      year: '1922',
      notes: ['Señor García & Co'],
    });
    expect(items[1].values).toMatchObject({ authors: ['National Museum'], title: 'On Öl', degree: 'IISc' });
    const ris = readRis(writeRis(items), KINDS);
    expect(ris[0].values).toMatchObject({ title: 'Molecular Diffraction of Light', authors: ['Raman, C. V.', 'Krishnan, K. S.'], year: '1922', isbn: ['0306406152'] });
    expect(readBibtex(writeBibtex(items), KINDS)[0].values.authors).toEqual(['Raman, C. V.', 'Krishnan, K. S.']);
    // The same book is not taken twice.
    const once = takeItems(newCollection('x'), items, true);
    expect(once).toMatchObject({ added: 2, copies: 2 });
    expect(takeItems(once.collection, items.slice(0, 1), true)).toMatchObject({ added: 0 });
  });

  it('hands objects on as LIDO and Dublin Core, and reads them back', () => {
    const c = library();
    const scope = c.items[3];
    const [back] = readMuseumXml(writeLido(c, [scope]), KINDS);
    expect(back.values).toMatchObject({ title: 'Brass microscope', authors: ['Dollond (maker)'], year: 'about 1840', materials: ['Brass', 'Glass'] });
    expect(back.copies[0].number).toBe('2020.001');
    const dc = writeDublinCore(c, [scope]);
    expect(dc).not.toContain('45,000');
    expect(readMuseumXml(dc, KINDS)[0].values).toMatchObject({ title: 'Brass microscope', year: 'about 1840' });
    expect(() => readMuseumXml('<x/>', KINDS)).toThrow('no records');
  });

  it('packs everything into one file', async () => {
    const c = { ...library() };
    const item = { ...c.items[0], photos: [{ id: 'ph1', name: 'a.jpg' }] };
    const d: Collection = { ...c, items: [item] };
    const file = await packCollection(d, async () => Uint8Array.of(1, 2, 3));
    const r = await unpackCollection(file);
    expect(r.collection).toEqual(d);
    expect([...(r.photos.get('ph1') ?? [])]).toEqual([1, 2, 3]);
    await expect(unpackCollection(Uint8Array.of(1, 2))).rejects.toThrow('no collection');
  });
});

describe('for visitors', () => {
  it('shows what may be seen, and nothing else', () => {
    let c = library();
    c = lend(c, copyOf(c, '00001'), 'p1', { day: '2026-12-01' });
    c = {
      ...c,
      items: c.items.map((i, n) =>
        n === 1
          ? { ...i, hidden: true }
          : n === 3
            ? {
                ...i,
                photos: [
                  { id: 'a', name: 'x' },
                  { id: 'b', name: 'y', own: true },
                ],
              }
            : i,
      ),
    };
    const d = publicData(c, { ...newLook(c), places: 'room' });
    expect(d.items.map((i) => i.v.title)).toEqual(['The Origin of Species', 'Gaṇita-sāra-saṅgraha', 'Brass microscope', 'Momentum wheel']);
    expect(d.items[0].c[0]).toEqual({ n: '00001', p: 'Library › Room 1', s: 'lent', d: '2026-12-15' });
    expect(d.items[2].f).toEqual([{ i: 'a' }]);
    const text = JSON.stringify(d);
    for (const secret of ['45,000', 'Asha', 'upkeep']) expect(text).not.toContain(secret);
    const page = cataloguePage({ ...d, name: '</title><script>x' }, { server: true });
    expect(page).not.toContain('</title><script>x');
    // One file: the data cannot end the script it stands in.
    expect(cataloguePage({ ...d, owner: '</script><b>' }, { server: false, inside: true }).split('</script>')).toHaveLength(2);
  });
  it('prints labels, registers and letters', () => {
    const c = library();
    const all = c.items.flatMap((item) => item.copies.map((copy) => ({ item, copy })));
    const sheet = SHEETS.find((x) => x.id === 'a4-40') as (typeof SHEETS)[number];
    const p = labels(c, all, { kind: 'number', code: 'code128', sheet, skip: 38, lines: false, owner: true });
    expect(p.html.match(/<section>/g)).toHaveLength(2);
    expect(p.html.match(/class="label"/g)).toHaveLength(5);
    expect(register(c, all.slice(0, 3), 'library', 2).html).toContain('On this page: 2');
    expect(money({ ...c }, 1234567.5)).toBe('₹12,34,567.50');
    const late = { ...c, loans: [{ id: 'l', copy: copyOf(c, '00002'), person: 'p1', out: '2020-01-01', due: '2020-01-15', renewed: 0 }] };
    expect(letters(late, lateLoans(late)).html).toContain('Please bring back: Opticks');
  });
});
