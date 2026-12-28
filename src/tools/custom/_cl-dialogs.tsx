/** Collection Studio's dialogs: collections, new records, looking up, lists in and out, labels, and settings. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  COPY_COLUMNS,
  fromTable,
  guessColumns,
  packCollection,
  readBibtex,
  readMuseumXml,
  readRis,
  type TableWish,
  takeItems,
  toTable,
  unpackCollection,
  writeBibtex,
  writeDublinCore,
  writeLido,
  writeRis,
} from '../../lib/collection/exchange';
import type { Field, FieldType, Kind } from '../../lib/collection/kinds';
import { completed, isbn13, isSame, lookUp, ownSource, SOURCES } from '../../lib/collection/lookup';
import { fromMarc, readMarc, readMarcText, readMarcXml, toMarc, writeMarc, writeMarcXml } from '../../lib/collection/marc';
import {
  alike,
  type Collection,
  callNumber,
  copyNumbers,
  type Found,
  type Item,
  isList,
  kindOf,
  makersOf,
  moveCopies,
  newCopy,
  newId,
  newItem,
  nextNumber,
  type Place,
  type Purpose,
  placeFromPath,
  readValue,
  renameValue,
  type Settings,
  textOf,
  titleOf,
  today,
  valuesOf,
  withValue,
} from '../../lib/collection/model';
import { CODES, type Code, drawerCards, LABEL_KINDS, type LabelKind, labels, listing, type Printed, SHEETS, sheets } from '../../lib/collection/print';
import { readTableFile } from '../../lib/table-files';
import { htmlToPdf, isDesktop, pickFile, readBinaryFile, saveFile } from '../../platform';
import { hubFetch } from '../../platform/hub';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { PlacePick } from './_cl-record';
import { beep, ScanField } from './_cl-scan';
import { Desk, keepPhoto, type Listed, listCollections, loadPhoto } from './_cl-state';
import { Sure } from './_shared';
import { Check, Dialog, Num, Pick } from './_studio';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ---------------------------------------------------------------------- collections -- */

export function CollectionsDialog({ desk, onClose, onDesk, onFile }: { desk: Desk; onClose: () => void; onDesk: (d: Desk) => void; onFile: () => void }) {
  const [list, setList] = useState<readonly Listed[]>([]);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState<Purpose>('both');
  useEffect(() => void listCollections().then(setList), []);
  return (
    <Dialog title="Collections" onClose={onClose} wide>
      <div class="cl-two">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onDesk(Desk.fresh(name.trim() || 'My collection', purpose));
          }}
        >
          <h3>A new collection</h3>
          <label class="cl-under">
            <span>Name</span>
            <input class="input" value={name} placeholder="Library and museum" onInput={(e) => setName(e.currentTarget.value)} />
          </label>
          <Pick
            label="What it holds"
            value={purpose}
            options={[
              ['both', 'Books and objects'],
              ['library', 'A library'],
              ['museum', 'A museum'],
            ]}
            onChange={setPurpose}
          />
          <div class="cl-buttons">
            <button type="submit" class="button button-primary">
              Begin
            </button>
            <button type="button" class="button" onClick={() => attempt(async () => onDesk(new Desk((await import('../../lib/collection/samples')).sampleCollection())))}>
              Try the example
            </button>
          </div>
          <h3>From a file</h3>
          <button type="button" class="button" onClick={onFile}>
            Open a collection file…
          </button>
        </form>
        <section>
          <h3>Here already</h3>
          <ul class="cl-plain">
            {list.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  class="cl-link"
                  disabled={x.id === desk.c.id}
                  onClick={() =>
                    attempt(async () => {
                      const d = await Desk.open(x.id);
                      if (d) onDesk(d);
                    })
                  }
                >
                  {x.name}
                </button>{' '}
                {plural(x.records, 'record')}
                {x.id !== desk.c.id && (
                  <Sure
                    sure={`Delete “${x.name}” with its ${plural(x.records, 'record')}? It cannot be brought back.`}
                    onConfirm={() =>
                      void attempt(async () => {
                        await Desk.remove(x.id);
                        setList(await listCollections());
                      })
                    }
                  >
                    Delete…
                  </Sure>
                )}
              </li>
            ))}
            {!list.length && <li class="is-muted">None yet.</li>}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
export async function saveCollection(c: Collection): Promise<void> {
  const bytes = await packCollection(c, async (id) => {
    const p = await loadPhoto(id);
    return p && new Uint8Array([p.type === 'image/png' ? 1 : p.type === 'image/webp' ? 2 : 0, ...p.bytes]);
  });
  const r = await saveFile(`${c.settings.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'collection'}.benchtop-collection`, bytes, 'application/zip');
  if (r.saved) notify(`Saved: ${plural(c.items.length, 'record')} with their pictures, members and loans.`);
}
export async function openCollection(bytes: Uint8Array): Promise<Desk> {
  const { collection, photos } = await unpackCollection(bytes);
  for (const [id, b] of photos) await keepPhoto(id, { type: ['image/jpeg', 'image/png', 'image/webp'][b[0]] ?? 'image/jpeg', bytes: b.slice(1) });
  const same = (await listCollections()).some((x) => x.id === collection.id);
  // A file of a collection that is here comes in beside it.
  return new Desk(same ? { ...collection, id: newId(), settings: { ...collection.settings, name: `${collection.settings.name} (from file)` } } : collection);
}

/* ---------------------------------------------------------------------- new records -- */

export function newRecord(desk: Desk, kindId: string, values: Item['values'] = {}): string {
  let id = '';
  desk.edit('New record', (c) => {
    const kind = kindOf(c, kindId);
    const number = nextNumber(kind.side === 'library' ? c.settings.numbers.library : c.settings.numbers.museum, copyNumbers(c.items));
    const item = { ...newItem(kind, values), copies: [newCopy(number, { got: today() })] };
    id = item.id;
    return { ...c, items: [...c.items, item] };
  });
  desk.look({ query: '', kinds: new Set(), place: '' });
  desk.show(id);
  return id;
}
export function NewDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  return (
    <Dialog title="New record" onClose={onClose}>
      {(['library', 'museum'] as const).map((side) => {
        const kinds = desk.c.kinds.filter((k) => k.side === side);
        return (
          kinds.length > 0 && (
            <section key={side}>
              <h3>{side === 'library' ? 'For the library' : 'For the museum'}</h3>
              <div class="cl-choices">
                {kinds.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    class="button"
                    onClick={() => {
                      newRecord(desk, k.id);
                      onClose();
                      setTimeout(() => document.querySelector<HTMLElement>('.cl-open .cl-field input')?.focus(), 60);
                    }}
                  >
                    {k.name}
                  </button>
                ))}
              </div>
            </section>
          )
        );
      })}
    </Dialog>
  );
}

/* ------------------------------------------------------------------------ looking up -- */

const get = async (url: string): Promise<string> => {
  const p = await hubFetch(url);
  if (p.status >= 400) throw new Error(`The server answered with ${p.status}.`);
  return p.text;
};
interface Row {
  id: string;
  asked: string;
  state: 'wait' | 'found' | 'none' | 'here' | 'taken';
  text: string;
  items: readonly Item[];
}
/** ISBNs one after another, typed or scanned; each is looked up and taken in with one click, or at once. */
export function LookUpDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const sources = [...SOURCES, ...desk.c.settings.sources.map((s) => ownSource(s.name, s.url))];
  const [use, setUse] = useState<ReadonlySet<string>>(new Set(sources.slice(0, 2).map((s) => s.id)));
  const [rows, setRows] = useState<readonly Row[]>([]);
  const [once, setOnce] = useState(false);
  const change = (id: string, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const known = (isbn: string) => desk.c.items.find((i) => i.kind === 'book' && (Array.isArray(i.values.isbn) ? i.values.isbn : []).some((x) => isbn13(String(x)) === isbn));
  const take = (row: string, item: Item) => {
    desk.edit('Book looked up', (c) => {
      const r = takeItems(c, [{ ...item, id: newId() }], true);
      const added = r.collection.items.at(-1);
      if (r.added && added) {
        const call = callNumber(c.settings.call, added);
        return {
          ...r.collection,
          items: r.collection.items.map((i) => (i === added ? { ...i, copies: i.copies.map((x) => ({ ...x, got: today(), ...(textOf(i.values.class) ? { call } : {}) })) } : i)),
        };
      }
      return r.collection;
    });
    const added = desk.c.items.at(-1);
    if (added) desk.show(added.id);
    change(row, { state: 'taken', text: `${titleOf(item)}: added as ${added?.copies[0]?.number ?? ''}` });
  };
  const ask = async (text: string) => {
    const isbn = isbn13(text);
    const id = newId();
    const asked = isbn ?? text;
    const old = isbn && known(isbn);
    if (old) {
      beep(true);
      setRows((r) => [{ id, asked, state: 'here', text: `${titleOf(old)} is here already.`, items: [old] }, ...r]);
      return;
    }
    if (!isbn && /^[\d\s-]{9,}[\dXx]$/.test(text)) {
      beep(false);
      setRows((r) => [{ id, asked, state: 'none', text: 'This ISBN cannot be right: its last figure does not fit.', items: [] }, ...r]);
      return;
    }
    setRows((r) => [{ id, asked, state: 'wait', text: 'Looking it up…', items: [] }, ...r]);
    const found: Item[] = [];
    const trouble: string[] = [];
    await Promise.all(
      sources
        .filter((s) => use.has(s.id))
        .map((s) =>
          lookUp(s, text, desk.c.kinds, get, isbn ? 3 : 10).then(
            (items) => found.push(...items),
            (e: unknown) => trouble.push(`${s.name}: ${e instanceof Error ? e.message : String(e)}`),
          ),
        ),
    );
    // The same book from two servers becomes one record: what one lacks the other may have.
    const merged: Item[] = [];
    for (const i of found) {
      const n = isbn ? (merged.length ? 0 : -1) : merged.findIndex((x) => isSame(x, i));
      if (n < 0) merged.push(i);
      else merged[n] = completed(merged[n], i);
    }
    beep(merged.length > 0);
    if (!merged.length) return change(id, { state: 'none', text: trouble.length ? trouble.join(' ') : 'None of these libraries knows it.' });
    if (once && isbn) return take(id, merged[0]);
    change(id, { state: 'found', text: '', items: merged });
  };
  return (
    <Dialog title="Books by ISBN or title" onClose={onClose} wide testId="cl-lookup">
      {!isDesktop && !globalThis.__benchtopHub && <p class="tool-note">This needs the desktop app: a web page may not ask other servers.</p>}
      <ScanField keep label="ISBN, or words of the title and the author" button="Look up" onCode={(t) => void attempt(() => ask(t))} />
      <div class="cl-buttons">
        {sources.map((s) => (
          <Check
            key={s.id}
            label={s.name}
            title={s.where}
            on={use.has(s.id)}
            onChange={(on) => {
              const next = new Set(use);
              if (on) next.add(s.id);
              else next.delete(s.id);
              setUse(next);
            }}
          />
        ))}
      </div>
      <Check label="Take each book in at once" on={once} onChange={setOnce} />
      <ul class="cl-found">
        {rows.map((r) => (
          <li key={r.id}>
            <strong>{r.asked}</strong>
            {r.text && <span role={r.state === 'wait' ? undefined : 'status'}>{r.text}</span>}
            {r.state === 'here' && (
              <button
                type="button"
                class="button button-small"
                onClick={() => {
                  desk.edit('New copy', (c) => ({
                    ...c,
                    items: c.items.map((i) =>
                      i.id === r.items[0].id
                        ? {
                            ...i,
                            copies: [
                              ...i.copies,
                              newCopy(nextNumber(c.settings.numbers.library, copyNumbers(c.items)), {
                                got: today(),
                                place: i.copies[0]?.place ?? '',
                                ...(i.copies[0]?.call ? { call: i.copies[0].call } : {}),
                              }),
                            ],
                          }
                        : i,
                    ),
                  }));
                  change(r.id, { state: 'taken', text: `${titleOf(r.items[0])}: one more copy` });
                }}
              >
                Add a copy
              </button>
            )}
            {r.state === 'found' &&
              r.items.map((i) => (
                <div key={i.id}>
                  <span>
                    {titleOf(i)}
                    {textOf(i.values.subtitle) && `: ${textOf(i.values.subtitle)}`}
                    <small>{[makersOf(i), textOf(i.values.publisher), textOf(i.values.year), textOf(i.values.class)].filter(Boolean).join(', ')}</small>
                  </span>
                  <button type="button" class="button button-small button-primary" onClick={() => take(r.id, i)}>
                    Take
                  </button>
                </div>
              ))}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/* --------------------------------------------------------------------------- lists in -- */

export const IMPORTS = '.csv,.tsv,.xlsx,.xlsm,.json,.mrc,.marc,.mrk,.xml,.ris,.bib,.benchtop-collection,.db,.sqlite';
export type Brought =
  | { kind: 'table'; name: string; head: string[]; rows: unknown[][] }
  | { kind: 'items'; name: string; items: Item[]; collection: Collection; problems: string[] }
  | { kind: 'desk'; desk: Desk };
export async function readIn(desk: Desk, name: string, bytes: Uint8Array): Promise<Brought> {
  const ext = /\.([a-z0-9-]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (ext === 'benchtop-collection') return { kind: 'desk', desk: await openCollection(bytes) };
  let c = desk.c;
  const place = (path: string) => {
    if (!path) return '';
    const r = placeFromPath(c, path);
    c = r.collection;
    return r.id;
  };
  const text = () => new TextDecoder().decode(bytes);
  const items = (list: Item[], problems: string[] = []): Brought => ({ kind: 'items', name, items: list, collection: c, problems });
  if (ext === 'mrc' || ext === 'marc' || ((ext === 'dat' || ext === '') && /^\d{5}/.test(String.fromCharCode(...bytes.subarray(0, 5))))) {
    const { records, problems } = readMarc(bytes);
    const list = records.map((r) => fromMarc(r, c.kinds, place));
    return items(list, problems);
  }
  if (ext === 'mrk') {
    const { records, problems } = readMarcText(text());
    const list = records.map((r) => fromMarc(r, c.kinds, place));
    return items(list, problems);
  }
  if (ext === 'xml') {
    const xml = text();
    const marc = readMarcXml(xml);
    const list = marc.length ? marc.map((r) => fromMarc(r, c.kinds, place)) : readMuseumXml(xml, c.kinds);
    return items(list);
  }
  if (ext === 'ris') return items(readRis(text(), c.kinds));
  if (ext === 'bib') return items(readBibtex(text(), c.kinds));
  const [source] = await readTableFile(name, bytes);
  if (source.kind === 'csv') {
    const { default: Papa } = await import('papaparse');
    const { data } = Papa.parse<string[]>(text().replace(/^\ufeff/, ''), { skipEmptyLines: 'greedy' });
    return { kind: 'table', name, head: (data[0] ?? []).map(String), rows: data.slice(1) };
  }
  if (source.kind !== 'columns') throw new Error('This kind of table cannot be read here. CSV and Excel can.');
  const n = Math.max(0, ...source.columns.map((x) => x.values.length));
  return { kind: 'table', name, head: source.columns.map((x) => x.name), rows: Array.from({ length: n }, (_, i) => source.columns.map((x) => x.values[i])) };
}
export function BringDialog({ desk, brought, onClose }: { desk: Desk; brought: Exclude<Brought, { kind: 'desk' }>; onClose: () => void }) {
  const c = desk.c;
  const [kind, setKind] = useState(() => (c.kinds.find((k) => k.id === 'book') ?? c.kinds[0]).id);
  const [columns, setColumns] = useState<readonly string[]>(() => (brought.kind === 'table' ? guessColumns(brought.head, kindOf(c, kind)) : []));
  const [between, setBetween] = useState(';');
  const [together, setTogether] = useState(true);
  const [number, setNumber] = useState(true);
  const chosen = kindOf(c, kind);
  const wish: TableWish = { kind, columns, between, together, number };
  const trial = useMemo(
    () => (brought.kind === 'table' ? fromTable(c, brought.rows, wish) : takeItems(brought.collection, brought.items, number)),
    [c, brought, kind, columns, between, together, number],
  );
  const problems = [...(brought.kind === 'items' ? brought.problems : []), ...trial.problems];
  const fresh = trial.collection.items.slice(c.items.length);
  return (
    <Dialog
      title={`Bring in ${brought.name}`}
      wide
      onClose={onClose}
      testId="cl-bring"
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={!trial.added && !trial.copies}
          onClick={() => {
            desk.edit('Bring in a list', () => trial.collection);
            notify(`${plural(trial.added, 'record')} and ${plural(trial.copies, 'number')} were added.`);
            onClose();
          }}
        >
          Add {plural(trial.added, 'record')}
        </button>
      }
    >
      {brought.kind === 'table' && (
        <>
          <div class="cl-buttons">
            <Pick
              label="Each row is a"
              value={kind}
              options={c.kinds.map((k) => [k.id, k.name] as const)}
              onChange={(k) => {
                setKind(k);
                setColumns(guessColumns(brought.head, kindOf(c, k)));
              }}
            />
            <Pick
              label="Several names in a cell are parted by"
              value={between}
              options={[
                [';', 'semicolon ;'],
                [',', 'comma ,'],
                ['|', 'bar |'],
                ['/', 'slash /'],
                ['\n', 'new line'],
              ]}
              onChange={setBetween}
            />
          </div>
          <div class="cl-scroll cl-map">
            <table class="cl-table">
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Becomes</th>
                  <th>For instance</th>
                </tr>
              </thead>
              <tbody>
                {brought.head.map((h, i) => (
                  <tr key={`${i}-${h}`}>
                    <td>{h || `Column ${i + 1}`}</td>
                    <td>
                      <select
                        class="select"
                        aria-label={`${h} becomes`}
                        value={columns[i] ?? ''}
                        onChange={(e) => setColumns(brought.head.map((_, n) => (n === i ? e.currentTarget.value : columns[n] === e.currentTarget.value ? '' : (columns[n] ?? ''))))}
                      >
                        <option value="">Leave it out</option>
                        <optgroup label="The copy or object">
                          {COPY_COLUMNS.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.label}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label={chosen.name}>
                          {chosen.fields.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </td>
                    <td class="is-muted">
                      {brought.rows
                        .slice(0, 40)
                        .map((r) => String(r[i] ?? '').trim())
                        .find(Boolean)
                        ?.slice(0, 60) ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Check label="Rows with the same title, author and year are copies of one record" on={together} onChange={setTogether} />
        </>
      )}
      <Check label="Give a number to what has none" on={number} onChange={setNumber} />
      <p role="status">
        {plural(trial.added, 'new record')}, {plural(trial.copies, 'number')}.
      </p>
      {fresh.length > 0 && (
        <ul class="cl-plain">
          {fresh.slice(0, 4).map((i) => (
            <li key={i.id}>
              <strong>{titleOf(i)}</strong> {[makersOf(i), textOf(i.values.year), i.copies.map((x) => x.number).join(', ')].filter(Boolean).join(', ')}
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <details>
          <summary>Left out: {problems.length}</summary>
          <ul>
            {problems.slice(0, 200).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- lists out -- */

type Out = 'xlsx' | 'csv' | 'mrc' | 'marcxml' | 'dc' | 'lido' | 'ris' | 'bib' | 'json';
const OUTS: readonly (readonly [Out, string, string])[] = [
  ['xlsx', 'Excel', 'A row for every copy or object'],
  ['csv', 'CSV', 'The same as plain text'],
  ['mrc', 'MARC 21', 'For Koha and other library systems, with the copies as Koha writes them (952)'],
  ['marcxml', 'MARCXML', 'The same in XML'],
  ['lido', 'LIDO', 'For museum portals'],
  ['dc', 'Dublin Core', 'The simplest description in XML'],
  ['ris', 'RIS', 'For Zotero and other reference lists'],
  ['bib', 'BibTeX', 'For LaTeX'],
  ['json', 'JSON', 'For programs'],
];
export function OutDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [which, setWhich] = useState<'all' | 'list' | 'chosen'>(desk.picked.size ? 'chosen' : 'all');
  const c = desk.c;
  const items = which === 'all' ? c.items : which === 'list' ? desk.list : desk.chosen;
  const side = (s: 'library' | 'museum') => items.filter((i) => kindOf(c, i.kind).side === s);
  const make = async (k: Out): Promise<[string, string | Uint8Array, string]> => {
    if (k === 'xlsx') {
      const { writeXlsx } = await import('../../lib/xlsx-write');
      const { head, rows } = toTable(c, items);
      return [
        'xlsx',
        writeXlsx([
          {
            name: 'Collection',
            freezeHeader: true,
            widths: head.map((h) => Math.max(10, Math.min(40, h.length + 4))),
            rows: [head.map((value) => ({ value, bold: true })), ...rows.map((r) => r.map((value) => ({ value, format: 'text' as const })))],
          },
        ]),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ];
    }
    if (k === 'csv') {
      const { toDelimited } = await import('../../lib/tabular');
      const { head, rows } = toTable(c, items);
      return ['csv', `\ufeff${toDelimited(head, rows)}`, 'text/csv'];
    }
    if (k === 'mrc') return ['mrc', writeMarc(side('library').map((i) => toMarc(c, i))), 'application/marc'];
    if (k === 'marcxml') return ['xml', writeMarcXml(side('library').map((i) => toMarc(c, i))), 'application/xml'];
    if (k === 'lido') return ['lido.xml', writeLido(c, side('museum')), 'application/xml'];
    if (k === 'dc') return ['dc.xml', writeDublinCore(c, items), 'application/xml'];
    if (k === 'ris') return ['ris', writeRis(items), 'application/x-research-info-systems'];
    if (k === 'bib') return ['bib', writeBibtex(items), 'application/x-bibtex'];
    return ['json', JSON.stringify(items, null, 1), 'application/json'];
  };
  return (
    <Dialog title="Save a list" onClose={onClose} wide>
      <Pick
        label="Which records"
        value={which}
        options={[['all', `All ${c.items.length}`], ['list', `Those in the list now: ${desk.list.length}`], desk.picked.size ? ['chosen', `The chosen ${desk.picked.size}`] : null]}
        onChange={setWhich}
      />
      <ul class="cl-outs">
        {OUTS.map(([k, n, what]) => {
          const count = k === 'mrc' || k === 'marcxml' ? side('library').length : k === 'lido' ? side('museum').length : items.length;
          return (
            <li key={k}>
              <button
                type="button"
                class="button"
                disabled={!count}
                onClick={() =>
                  attempt(async () => {
                    const [ext, data, mime] = await make(k);
                    const r = await saveFile(`${c.settings.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'collection'}.${ext}`, data, mime);
                    if (r.saved) notify(`${plural(count, 'record')} saved.`);
                  })
                }
              >
                {n}
              </button>
              <span>
                {what}
                <small>{plural(count, 'record')}</small>
              </span>
            </li>
          );
        })}
      </ul>
      <p class="is-muted">These files hold descriptions and copies. Members, loans, history and pictures go into the collection’s own file: File, Save everything.</p>
    </Dialog>
  );
}

/* --------------------------------------------------------------------------- printing -- */

export async function toPdf(p: Printed): Promise<void> {
  const r = await saveFile(`${p.title}.pdf`, await htmlToPdf(p.html, { paper: p.paper.size, landscape: !!p.paper.landscape }), 'application/pdf');
  if (r.saved) notify('Saved.');
}
export function PrintDialog({ printed, onClose }: { printed: Printed; onClose: () => void }) {
  return (
    <Dialog
      title={printed.title}
      wide
      onClose={onClose}
      testId="cl-print"
      actions={
        <>
          {isDesktop && (
            <button type="button" class="button" onClick={() => attempt(() => toPdf(printed))}>
              Save as PDF…
            </button>
          )}
          <button type="button" class="button button-primary" onClick={() => printDocument(printed.html)}>
            Print…
          </button>
        </>
      }
    >
      <iframe class="cl-paper" title="How it will be printed" sandbox="" srcdoc={printed.html} />
      <p class="is-muted">
        {printed.paper.size}
        {printed.paper.landscape ? ', sideways' : ''}. For labels choose “actual size” or 100 % and no margins in the printer’s window.
      </p>
    </Dialog>
  );
}
export function LabelsDialog({ desk, places, onClose, onPrint }: { desk: Desk; places: readonly Place[] | null; onClose: () => void; onPrint: (p: Printed) => void }) {
  const c = desk.c;
  const first = desk.chosen.length ? desk.chosen : desk.list;
  const museum = first.length > 0 && first.every((i) => kindOf(c, i.kind).side === 'museum');
  const [kind, setKind] = useState<LabelKind>(places || museum ? 'object' : 'number');
  const [code, setCode] = useState<Code>(places || museum ? 'qrcode' : 'code128');
  const [sheet, setSheet] = useState(places || museum ? 'l7160' : 'a4-40');
  const [own, setOwn] = useState({ w: 60, h: 40, cols: 3, rows: 7, left: 7, top: 8, gapX: 5, gapY: 0 });
  const [skip, setSkip] = useState(0);
  const [lines, setLines] = useState(false);
  const [owner, setOwner] = useState(true);
  const [since, setSince] = useState('');
  const size = SHEETS.find((s) => s.id === sheet) ?? {
    w: own.w,
    h: own.h,
    sheet: { paper: [210, 297] as const, cols: own.cols, rows: own.rows, left: own.left, top: own.top, pitchX: own.w + own.gapX, pitchY: own.h + own.gapY },
  };
  const things: Found[] = places
    ? places.map((p) => ({
        item: { id: p.id, kind: '', values: { title: p.name }, copies: [], photos: [], made: '', changed: '' },
        copy: { id: p.id, number: `PL-${p.id.slice(-7).toUpperCase()}`, place: p.in, state: 'here' },
      }))
    : first.flatMap((item) => item.copies.filter((x) => x.state !== 'withdrawn' && (!since || (x.got ?? '') >= since)).map((copy) => ({ item, copy })));
  const printed = useMemo(() => labels(c, things, { kind, code, sheet: size, skip, lines, owner }), [c, kind, code, sheet, own, skip, lines, owner, since]);
  const num = (label: string, key: keyof typeof own, max = 300) => (
    <Num label={label} value={own[key]} min={0} max={max} step={key === 'cols' || key === 'rows' ? 1 : 0.1} onChange={(v) => setOwn({ ...own, [key]: v })} />
  );
  return (
    <Dialog
      title={places ? 'Labels for the places' : 'Labels'}
      wide
      onClose={onClose}
      testId="cl-labels"
      actions={
        <button type="button" class="button button-primary" disabled={!things.length} onClick={() => onPrint(printed)}>
          Go on with {plural(things.length, 'label')}
        </button>
      }
    >
      <div class="cl-two">
        <div>
          {!places && <Pick label="Label" value={kind} options={Object.entries(LABEL_KINDS) as [LabelKind, string][]} onChange={setKind} />}
          {kind !== 'spine' && kind !== 'caption' && <Pick label="Code" value={code} options={Object.entries(CODES) as [Code, string][]} onChange={setCode} />}
          <Pick label="Sheet" value={sheet} options={[...SHEETS.map((s) => [s.id, s.name] as const), ['own', 'My own sheet, on A4']]} onChange={setSheet} />
          {sheet === 'own' && (
            <div class="cl-nums">
              {num('Width', 'w')}
              {num('Height', 'h')}
              {num('Across', 'cols', 20)}
              {num('Down', 'rows', 40)}
              {num('From the left', 'left')}
              {num('From the top', 'top')}
              {num('Gap across', 'gapX')}
              {num('Gap down', 'gapY')}
            </div>
          )}
          <Num label="Labels already used on the first sheet" value={skip} min={0} max={size.sheet.cols * size.sheet.rows - 1} onChange={setSkip} />
          {!places && (
            <label class="cl-under">
              <span>Only what came since</span>
              <input class="input" type="date" value={since} onInput={(e) => setSince(e.currentTarget.value)} />
            </label>
          )}
          <Check label="The institution’s name on each" on={owner} onChange={setOwner} />
          <Check label="Lines to cut along" on={lines} onChange={setLines} />
          <p class="is-muted">{places ? '' : desk.picked.size ? `For the ${desk.picked.size} chosen records.` : 'For all records in the list now. Choose some there to print only those.'}</p>
        </div>
        <iframe class="cl-paper" title="The first sheet" sandbox="" srcdoc={printed.html} />
      </div>
    </Dialog>
  );
}
/** Other things to print about the records that are chosen. */
export function RecordsPrintDialog({
  desk,
  onClose,
  onPrint,
  pictures,
}: {
  desk: Desk;
  onClose: () => void;
  onPrint: (p: Printed) => void;
  pictures: (items: readonly Item[]) => Promise<Map<string, string>>;
}) {
  const items = desk.chosen.length ? desk.chosen : desk.list;
  const c = desk.c;
  const go = (make: () => Promise<Printed> | Printed) =>
    void attempt(async () => {
      onPrint(await make());
    });
  return (
    <Dialog title={`Print ${plural(items.length, 'record')}`} onClose={onClose}>
      <ul class="cl-outs">
        <li>
          <button type="button" class="button" onClick={() => go(async () => sheets(c, items.slice(0, 200), await pictures(items.slice(0, 200)), true))}>
            Whole records
          </button>
          <span>Everything that is written down, for the file{items.length > 200 ? '; the first 200' : ''}</span>
        </li>
        <li>
          <button type="button" class="button" onClick={() => go(async () => sheets(c, items.slice(0, 200), await pictures(items.slice(0, 200)), false))}>
            Records for visitors
          </button>
          <span>Without what only the staff may see</span>
        </li>
        <li>
          <button
            type="button"
            class="button"
            onClick={() =>
              go(async () => {
                const { listTable } = await import('../../lib/collection/exchange');
                const { columnName } = await import('./_cl-list');
                return listing(
                  c,
                  c.settings.name,
                  desk.view.columns.map((x) => columnName(desk, x)),
                  listTable(c, items, desk.view.columns),
                  plural(items.length, 'record'),
                );
              })
            }
          >
            The list
          </button>
          <span>With the columns as they are now</span>
        </li>
        <li>
          <button type="button" class="button" onClick={() => go(() => drawerCards(items))}>
            Catalogue cards
          </button>
          <span>125 × 75 mm, for a drawer</span>
        </li>
      </ul>
    </Dialog>
  );
}

/* ---------------------------------------------------------------------- many at once -- */

export function ManyDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const items = desk.chosen;
  const c = desk.c;
  const kinds = [...new Set(items.map((i) => i.kind))].map((k) => kindOf(c, k));
  const fields = kinds.length ? kinds[0].fields.filter((f) => kinds.every((k) => k.fields.some((x) => x.id === f.id))) : [];
  const [field, setField] = useState(fields.find((f) => f.id === 'subjects')?.id ?? fields[0]?.id ?? '');
  const [text, setText] = useState('');
  const [how, setHow] = useState<'set' | 'add' | 'empty'>('add');
  const [place, setPlace] = useState('');
  const f = fields.find((x) => x.id === field);
  const ids = new Set(items.map((i) => i.id));
  const each = (name: string, change: (i: Item) => Item) => desk.edit(name, (x) => ({ ...x, items: x.items.map((i) => (ids.has(i.id) ? change(i) : i)) }));
  const many = f && isList(f);
  return (
    <Dialog title={`Change ${plural(items.length, 'record')}`} onClose={onClose}>
      <section>
        <h3>A field</h3>
        <div class="cl-grid">
          <Pick label="Field" value={field} options={fields.map((x) => [x.id, x.label] as const)} onChange={setField} />
          <Pick label="Do" value={many || how !== 'add' ? how : 'set'} options={[many ? ['add', 'Add this'] : null, ['set', 'Write this instead'], ['empty', 'Empty it']]} onChange={setHow} />
          {how !== 'empty' && (
            <label class="cl-under is-wide">
              <span>{f?.label}</span>
              <input class="input" value={text} onInput={(e) => setText(e.currentTarget.value)} />
            </label>
          )}
        </div>
        <button
          type="button"
          class="button button-primary"
          disabled={!f || (how !== 'empty' && !text.trim())}
          onClick={() => {
            if (!f) return;
            const v = readValue(f, text);
            each(`${f.label} of ${items.length}`, (i) =>
              withValue(i, f.id, how === 'empty' ? '' : many && how === 'add' ? [...new Set([...(Array.isArray(i.values[f.id]) ? (i.values[f.id] as string[]) : []), ...(v as string[])])] : v),
            );
            notify(`${plural(items.length, 'record')} changed.`);
          }}
        >
          Change
        </button>
      </section>
      <section>
        <h3>The place of all their copies</h3>
        <div class="cl-buttons">
          <PlacePick desk={desk} value={place} onChange={setPlace} />
          <button
            type="button"
            class="button"
            disabled={!place}
            onClick={() => {
              desk.edit('Move', (x) => moveCopies(x, new Set(items.flatMap((i) => i.copies.map((n) => n.id))), place, { by: x.settings.by }));
              notify('Moved, and written into their history.');
            }}
          >
            Move there
          </button>
        </div>
      </section>
      <section>
        <h3>For visitors</h3>
        <div class="cl-buttons">
          <button type="button" class="button" onClick={() => each('Show to visitors', (i) => ({ ...i, hidden: undefined }))}>
            Show them in the catalogue
          </button>
          <button type="button" class="button" onClick={() => each('Hide from visitors', (i) => ({ ...i, hidden: true }))}>
            Leave them out
          </button>
        </div>
      </section>
    </Dialog>
  );
}
/** The same person or subject written in two ways becomes one. */
export function NamesDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const c = desk.c;
  const all = [
    ...new Map(
      c.kinds
        .flatMap((k) => k.fields)
        .filter((f) => isList(f) || f.type === 'text')
        .map((f) => [f.id, f]),
    ).values(),
  ].filter((f) => f.id !== 'title' && f.id !== 'isbn' && valuesOf(c, f.id).length);
  const [field, setField] = useState(all[0]?.id ?? '');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const values = valuesOf(c, field);
  const twins = useMemo(() => alike(values), [values]);
  const list = values.filter((v) => v.value.toLowerCase().includes(q.toLowerCase()));
  const choose = (v: string) => {
    const next = new Set(picked);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    setPicked(next);
    const most = values.filter((x) => next.has(x.value)).sort((a, b) => b.count - a.count)[0];
    setTo(most?.value ?? '');
  };
  return (
    <Dialog
      title="Names and words"
      wide
      onClose={onClose}
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={!picked.size}
          onClick={() => {
            desk.edit('Names', (x) => renameValue(x, field, picked, to.trim()));
            setPicked(new Set());
            setTo('');
          }}
        >
          {to.trim() ? 'Write them all like this' : 'Take them out'}
        </button>
      }
    >
      <div class="cl-buttons">
        <Pick
          label="Field"
          value={field}
          options={all.map((f) => [f.id, f.label] as const)}
          onChange={(v) => {
            setField(v);
            setPicked(new Set());
          }}
        />
        <label class="cl-under">
          <span>Search</span>
          <input class="input" type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        </label>
        <label class="cl-under">
          <span>The chosen ones become</span>
          <input class="input" value={to} disabled={!picked.size} onInput={(e) => setTo(e.currentTarget.value)} />
        </label>
      </div>
      {twins.length > 0 && (
        <p>
          Nearly the same:{' '}
          {twins.slice(0, 8).map((g) => (
            <button
              key={g[0].value}
              type="button"
              class="button button-small"
              onClick={() => {
                setPicked(new Set(g.map((x) => x.value)));
                setTo([...g].sort((a, b) => b.count - a.count)[0].value);
              }}
            >
              {g.map((x) => x.value).join(' / ')}
            </button>
          ))}
        </p>
      )}
      <div class="cl-scroll cl-values">
        {list.slice(0, 1500).map((v) => (
          <Check key={v.value} label={`${v.value} (${v.count})`} on={picked.has(v.value)} onChange={() => choose(v.value)} />
        ))}
      </div>
    </Dialog>
  );
}

/* --------------------------------------------------------------------------- settings -- */

const TYPES: readonly (readonly [FieldType, string])[] = [
  ['text', 'A line'],
  ['long', 'A text'],
  ['list', 'Several words'],
  ['people', 'Names'],
  ['choice', 'A choice'],
  ['date', 'A day'],
  ['number', 'A number'],
  ['money', 'An amount'],
  ['link', 'A link'],
];
export function KindsDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const c = desk.c;
  const [at, setAt] = useState(c.kinds[0]?.id ?? '');
  const kind = c.kinds.find((k) => k.id === at) ?? c.kinds[0];
  const change = (f: (k: Kind) => Kind, key = '') => desk.edit('Fields', (x) => ({ ...x, kinds: x.kinds.map((k) => (k.id === kind.id ? f(k) : k)) }), key);
  const set = (id: string, patch: Partial<Field>) => change((k) => ({ ...k, fields: k.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) }), `field${id}`);
  const move = (id: string, by: number) =>
    change((k) => {
      const i = k.fields.findIndex((f) => f.id === id);
      const next = [...k.fields];
      const [f] = next.splice(i, 1);
      next.splice(Math.max(0, i + by), 0, f);
      return { ...k, fields: next };
    });
  const used = (id: string) => c.items.filter((i) => i.kind === kind.id && i.values[id] !== undefined).length;
  const groups = [...new Set(kind.fields.map((f) => f.group))];
  return (
    <Dialog title="Kinds and fields" wide onClose={onClose}>
      <div class="cl-buttons">
        <Pick label="Kind" value={kind.id} options={c.kinds.map((k) => [k.id, k.name] as const)} onChange={setAt} />
        <label class="cl-under">
          <span>Name</span>
          <input class="input" value={kind.name} onInput={(e) => change((k) => ({ ...k, name: e.currentTarget.value }), 'kindname')} />
        </label>
        <label class="cl-under">
          <span>For several</span>
          <input class="input" value={kind.many} onInput={(e) => change((k) => ({ ...k, many: e.currentTarget.value }), 'kindmany')} />
        </label>
        <button
          type="button"
          class="button"
          onClick={() => {
            const id = newId();
            desk.edit('New kind', (x) => ({ ...x, kinds: [...x.kinds, { ...kind, id, name: `${kind.name}, new`, many: `${kind.many}, new` }] }));
            setAt(id);
          }}
        >
          A new kind like this
        </button>
        {c.kinds.length > 1 && !c.items.some((i) => i.kind === kind.id) && (
          <button
            type="button"
            class="button"
            onClick={() => {
              desk.edit('Take out a kind', (x) => ({ ...x, kinds: x.kinds.filter((k) => k.id !== kind.id) }));
              setAt('');
            }}
          >
            Take it out
          </button>
        )}
      </div>
      <div class="cl-scroll cl-fields">
        <table class="cl-table">
          <thead>
            <tr>
              <th>Field</th>
              <th>Holds</th>
              <th>Group</th>
              <th>Staff only</th>
              <th>
                <span class="visually-hidden">Do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {kind.fields.map((f, i) => (
              <tr key={f.id}>
                <td>
                  <input class="input" aria-label={`Name of field ${i + 1}`} value={f.label} onInput={(e) => set(f.id, { label: e.currentTarget.value })} />
                  {f.type === 'choice' && (
                    <input
                      class="input"
                      aria-label={`Choices of ${f.label}`}
                      placeholder="Choices, with commas"
                      value={(f.options ?? []).join(', ')}
                      onChange={(e) =>
                        set(f.id, {
                          options: e.currentTarget.value
                            .split(',')
                            .map((x) => x.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  )}
                </td>
                <td>
                  {f.type === 'language' ? (
                    'Languages'
                  ) : (
                    <Pick label={`${f.label} holds`} hideLabel value={f.type} disabled={used(f.id) > 0} options={TYPES} onChange={(type) => set(f.id, { type })} />
                  )}
                </td>
                <td>
                  <input class="input" aria-label={`Group of ${f.label}`} list="cl-groups" value={f.group} onChange={(e) => set(f.id, { group: e.currentTarget.value })} />
                </td>
                <td>
                  <input type="checkbox" aria-label={`${f.label}: staff only`} checked={!!f.own} onChange={(e) => set(f.id, { own: e.currentTarget.checked || undefined })} />
                </td>
                <td class="cl-buttons">
                  <button type="button" class="icon-button" aria-label={`${f.label} up`} disabled={!i} onClick={() => move(f.id, -1)}>
                    ↑
                  </button>
                  <button type="button" class="icon-button" aria-label={`${f.label} down`} disabled={i === kind.fields.length - 1} onClick={() => move(f.id, 1)}>
                    ↓
                  </button>
                  {f.id !== 'title' && (
                    <button
                      type="button"
                      class="icon-button"
                      aria-label={`Take out ${f.label}`}
                      disabled={used(f.id) > 0}
                      title={used(f.id) ? `${plural(used(f.id), 'record')} use it` : ''}
                      onClick={() => change((k) => ({ ...k, fields: k.fields.filter((x) => x.id !== f.id) }))}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <datalist id="cl-groups">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </div>
      <button type="button" class="button" onClick={() => change((k) => ({ ...k, fields: [...k.fields, { id: newId(), label: 'New field', type: 'text', group: groups.at(-1) ?? 'Notes' }] }))}>
        Another field
      </button>
    </Dialog>
  );
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function SettingsDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const s = desk.c.settings;
  const set = (patch: Partial<Settings>, key = '') => desk.edit('Settings', (c) => ({ ...c, settings: { ...c.settings, ...patch } }), key);
  const [source, setSource] = useState({ name: '', url: '' });
  const dates = useRef<HTMLTextAreaElement>(null);
  const text = (label: string, key: 'name' | 'owner' | 'currency' | 'by' | 'call', help = '') => (
    <label class="cl-under">
      <span>{label}</span>
      <input class="input" value={s[key]} onInput={(e) => set({ [key]: e.currentTarget.value }, `set${key}`)} />
      {help && <small>{help}</small>}
    </label>
  );
  const number = (label: string, key: 'library' | 'museum' | 'person') => (
    <label class="cl-under">
      <span>{label}</span>
      <input class="input input-mono" value={s.numbers[key]} onInput={(e) => set({ numbers: { ...s.numbers, [key]: e.currentTarget.value } }, `num${key}`)} />
      <small>Next: {nextNumber(s.numbers[key], key === 'person' ? desk.c.people.map((p) => p.number) : copyNumbers(desk.c.items))}</small>
    </label>
  );
  return (
    <Dialog title="Settings" wide onClose={onClose}>
      <h3>The house</h3>
      <div class="cl-grid">
        {text('Name of the collection', 'name')}
        {text('Institution', 'owner')}
        {text('Currency', 'currency')}
        {text('Who is working', 'by', 'Written into the history of each thing')}
        <label class="cl-under is-wide">
          <span>Address, for letters and agreements</span>
          <textarea class="input" rows={3} value={s.address} onInput={(e) => set({ address: e.currentTarget.value }, 'setaddress')} />
        </label>
      </div>
      <h3>Numbers</h3>
      <div class="cl-grid">
        {number('Library', 'library')}
        {number('Museum', 'museum')}
        {number('Members', 'person')}
        {text('Call numbers', 'call', '{class} {AUT} {t} {year} {volume}')}
      </div>
      <p class="is-muted">
        {'{0000}'} counts up with as many figures, {'{year}'} is the year.
      </p>
      <h3>Closed</h3>
      <p class="is-muted">Loans are never due on these days.</p>
      <div class="cl-buttons">
        {DAYS.map((d, i) => (
          <Check
            key={d}
            label={d}
            on={s.closed.days.includes(i)}
            disabled={!s.closed.days.includes(i) && s.closed.days.length >= 6}
            onChange={(on) => set({ closed: { ...s.closed, days: on ? [...s.closed.days, i] : s.closed.days.filter((x) => x !== i) } })}
          />
        ))}
      </div>
      <div class="cl-grid">
        <label class="cl-under is-wide">
          <span>Holidays, one day in a line: 2027-01-26</span>
          <textarea
            ref={dates}
            class="input input-mono"
            rows={3}
            defaultValue={s.closed.dates.join('\n')}
            onBlur={(e) => set({ closed: { ...s.closed, dates: e.currentTarget.value.split(/\s+/).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x)) } })}
          />
        </label>
        <Num label="Days something is kept for who asked" value={s.keepDays} min={1} max={365} onChange={(keepDays) => set({ keepDays })} />
      </div>
      <h3>More libraries to look books up in</h3>
      <p class="is-muted">The address of any SRU server that answers in MARCXML, such as that of a Koha.</p>
      <ul class="cl-plain">
        {s.sources.map((x) => (
          <li key={x.url}>
            {x.name}: <code>{x.url}</code>{' '}
            <button type="button" class="icon-button" aria-label={`Take out ${x.name}`} onClick={() => set({ sources: s.sources.filter((y) => y !== x) })}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        class="cl-scan"
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^https?:\/\/\S+$/.test(source.url)) return notify('The address begins with http:// or https://');
          set({ sources: [...s.sources, { name: source.name.trim() || source.url, url: source.url.trim() }] });
          setSource({ name: '', url: '' });
        }}
      >
        <label>
          <span>Name</span>
          <input class="input" value={source.name} onInput={(e) => setSource({ ...source, name: e.currentTarget.value })} />
        </label>
        <label>
          <span>Address</span>
          <input class="input" value={source.url} onInput={(e) => setSource({ ...source, url: e.currentTarget.value })} />
        </label>
        <button type="submit" class="button">
          Add
        </button>
      </form>
    </Dialog>
  );
}
/** Members from a table: the columns are found by their names. */
export async function bringPeople(desk: Desk): Promise<void> {
  const file = await pickFile('.csv,.xlsx,.tsv,.json');
  if (!file) return;
  const { bytes } = await readBinaryFile(file);
  const b = await readIn(desk, file.name, bytes);
  if (b.kind !== 'table') throw new Error('Members come from a table: CSV or Excel.');
  const find = (r: RegExp) => b.head.findIndex((h) => r.test(h.trim().toLowerCase()));
  const col = {
    name: find(/^(name|member|full name|reader)/),
    number: find(/(number|card|no\.?$|id$)/),
    mail: find(/mail/),
    phone: find(/(phone|mobile|contact)/),
    address: find(/address/),
    group: find(/(group|category|type|designation)/),
    until: find(/(until|expir|valid)/),
  };
  if (col.name < 0) throw new Error('This table has no column with names.');
  let n = 0;
  desk.edit('Bring in members', (c) => {
    const people = [...c.people];
    const have = new Set(people.map((p) => p.number.toLowerCase()));
    for (const r of b.rows) {
      const t = (i: number) => (i < 0 ? '' : String(r[i] ?? '').trim());
      if (!t(col.name)) continue;
      const number =
        t(col.number) ||
        nextNumber(
          c.settings.numbers.person,
          people.map((p) => p.number),
        );
      if (have.has(number.toLowerCase())) continue;
      have.add(number.toLowerCase());
      const group = c.groups.find((g) => g.name.toLowerCase() === t(col.group).toLowerCase() || g.id === t(col.group).toLowerCase());
      people.push({
        id: newId(),
        number,
        name: t(col.name),
        group: group?.id ?? c.groups[0]?.id ?? '',
        joined: today(),
        ...(t(col.mail) ? { mail: t(col.mail) } : {}),
        ...(t(col.phone) ? { phone: t(col.phone) } : {}),
        ...(t(col.address) ? { address: t(col.address) } : {}),
        ...(t(col.until) ? { until: t(col.until) } : {}),
      });
      n++;
    }
    return n ? { ...c, people } : c;
  });
  notify(n ? `${plural(n, 'member')} added.` : 'Nobody new was in that table.');
}
