/** Collection Studio's records: narrowed down on the left, listed in the middle, the open one on the right. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { COPY_COLUMNS } from '../../lib/collection/exchange';
import { cell, type Item, placeTree, titleOf } from '../../lib/collection/model';
import { RecordView } from './_cl-record';
import type { Desk, View } from './_cl-state';
import { Check, Dialog, keyOf } from './_studio';

const ROW = 34;
export const columnName = (desk: Desk, id: string): string => {
  if (id === '#kind') return 'Kind';
  if (id === '#copies') return 'Copies';
  if (id === '#changed') return 'Changed';
  if (id === '#') return 'Number';
  const own = COPY_COLUMNS.find((c) => c.id === id);
  if (own) return own.label;
  if (id === 'authors') return 'By';
  for (const k of desk.c.kinds) for (const f of k.fields) if (f.id === id) return f.label;
  return id;
};
const wide = (id: string) =>
  id === 'title'
    ? 'minmax(11rem, 3fr)'
    : id === 'authors' || id === '#place' || id === 'subjects' || id === 'summary'
      ? 'minmax(7rem, 2fr)'
      : id === '#' || id === 'year' || id === '#changed'
        ? 'minmax(5rem, 0.8fr)'
        : 'minmax(6rem, 1.1fr)';

function Narrow({ desk }: { desk: Desk }) {
  const counts = desk.counts();
  const kinds = desk.c.kinds.filter((k) => counts.has(k.id) || desk.kinds.has(k.id));
  const tree = placeTree(desk.c);
  return (
    <aside class="cl-narrow" aria-label="Narrow down">
      <h2>Kinds</h2>
      <ul>
        {kinds.map((k) => (
          <li key={k.id}>
            <Check
              label={k.many}
              on={desk.kinds.has(k.id)}
              onChange={(on) => {
                const next = new Set(desk.kinds);
                if (on) next.add(k.id);
                else next.delete(k.id);
                desk.look({ kinds: next });
              }}
            />
            <span>{counts.get(k.id) ?? 0}</span>
          </li>
        ))}
        {!kinds.length && <li class="is-muted">Nothing yet.</li>}
      </ul>
      {tree.length > 0 && (
        <>
          <h2>Places</h2>
          <ul class="cl-tree">
            <li>
              <button type="button" aria-pressed={!desk.place} onClick={() => desk.look({ place: '' })}>
                Everywhere
              </button>
            </li>
            {tree.map(({ place, depth }) => (
              <li key={place.id} style={{ paddingLeft: `${depth * 0.8}rem` }}>
                <button type="button" aria-pressed={desk.place === place.id} onClick={() => desk.look({ place: desk.place === place.id ? '' : place.id })}>
                  {place.name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

function List({ desk }: { desk: Desk }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(600);
  const anchor = useRef('');
  const items = desk.list;
  const { columns, sort, down } = desk.view;
  const layout = { gridTemplateColumns: `2rem ${columns.map(wide).join(' ')}` };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => setHeight(el.clientHeight));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const at = items.findIndex((i) => i.id === desk.at);
  const reveal = (n: number) => {
    const el = box.current;
    if (!el || n < 0) return;
    const y = n * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW * 2 > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW * 2 - el.clientHeight;
  };
  useEffect(() => reveal(at), [desk.at, desk.view]);
  const toggle = (i: Item, range: boolean) => {
    const next = new Set(desk.picked);
    if (range && anchor.current) {
      const [a, b] = [items.findIndex((x) => x.id === anchor.current), items.indexOf(i)].sort((x, y) => x - y);
      for (const x of items.slice(Math.max(0, a), b + 1)) next.add(x.id);
    } else if (next.has(i.id)) next.delete(i.id);
    else next.add(i.id);
    anchor.current = i.id;
    desk.pick(next);
  };
  const first = Math.max(0, Math.floor(top / ROW) - 4);
  const seen = items.slice(first, Math.ceil((top + height) / ROW) + 4);
  const all = items.length > 0 && desk.picked.size >= items.length;
  const order = (id: string) => desk.look({ view: { ...desk.view, sort: id, down: sort === id && !down } });
  return (
    <div
      class="cl-list"
      ref={box}
      role="grid"
      aria-label="Records"
      aria-rowcount={items.length + 1}
      aria-multiselectable="true"
      aria-activedescendant={at >= 0 ? `cl-row-${desk.at}` : undefined}
      tabIndex={0}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const page = Math.max(1, Math.floor(height / ROW) - 2);
        const by = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key] ?? (e.key === 'Home' ? -items.length : e.key === 'End' ? items.length : 0);
        const k = keyOf(e);
        if (by && items.length) {
          const n = Math.min(items.length - 1, Math.max(0, (at < 0 ? (by > 0 ? -1 : 0) : at) + by));
          if (e.shiftKey) desk.pick([...desk.picked, ...(desk.at ? [desk.at] : []), items[n].id]);
          desk.show(items[n].id);
          reveal(n);
        } else if (e.key === ' ' && at >= 0) toggle(items[at], false);
        else if (k === 'Ctrl+A') desk.pick(items.map((i) => i.id));
        else if (e.key === 'Escape' && desk.picked.size) desk.pick([]);
        else if (e.key === 'Enter' && at >= 0) document.querySelector<HTMLElement>('.cl-record input, .cl-record textarea')?.focus();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div class="cl-row is-head" role="row" tabIndex={-1} style={layout}>
        <span role="columnheader" tabIndex={-1}>
          <input type="checkbox" aria-label="Choose all" checked={all} onChange={() => desk.pick(all ? [] : items.map((i) => i.id))} tabIndex={-1} />
        </span>
        {columns.map((id) => (
          <span key={id} role="columnheader" tabIndex={-1} aria-sort={sort === id ? (down ? 'descending' : 'ascending') : 'none'}>
            <button type="button" tabIndex={-1} onClick={() => order(id)}>
              {columnName(desk, id)}
              {sort === id && <span aria-hidden="true">{down ? ' ↓' : ' ↑'}</span>}
            </button>
          </span>
        ))}
      </div>
      {items.length > 0 && (
        <div class="cl-rows" role="rowgroup" style={{ height: `${items.length * ROW}px` }}>
          {seen.map((i, n) => (
            <div
              key={i.id}
              id={`cl-row-${i.id}`}
              role="row"
              tabIndex={-1}
              aria-rowindex={first + n + 2}
              aria-selected={desk.picked.has(i.id)}
              class={`cl-row${i.id === desk.at ? ' is-open' : ''}`}
              style={{ ...layout, transform: `translateY(${(first + n) * ROW}px)` }}
              onClick={(e) => {
                if (e.shiftKey || e.ctrlKey || e.metaKey) return toggle(i, e.shiftKey);
                anchor.current = i.id;
                desk.show(i.id);
              }}
            >
              <span role="gridcell" tabIndex={-1}>
                <input
                  type="checkbox"
                  aria-label={`Choose ${titleOf(i)}`}
                  tabIndex={-1}
                  checked={desk.picked.has(i.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(i, e.shiftKey);
                  }}
                />
              </span>
              {columns.map((id) => (
                <span key={id} role="gridcell" tabIndex={-1} class={id === 'title' ? 'is-title' : ''}>
                  {cell(desk.c, i, id)}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ColumnsDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { columns } = desk.view;
  const used = new Set(desk.c.items.map((i) => i.kind));
  const fields = [...new Set(desk.c.kinds.filter((k) => used.has(k.id) || !used.size).flatMap((k) => k.fields.map((f) => f.id)))];
  const all = ['#', '#kind', '#place', '#call', '#state', '#copies', '#changed', ...fields];
  const set = (next: readonly string[]) => desk.look({ view: { ...desk.view, columns: next } as View });
  const move = (id: string, by: number) => {
    const next = columns.filter((x) => x !== id);
    next.splice(Math.max(0, columns.indexOf(id) + by), 0, id);
    set(next);
  };
  return (
    <Dialog title="Columns" onClose={onClose}>
      <ul class="cl-columns">
        {[...columns, ...all.filter((x) => !columns.includes(x))].map((id) => (
          <li key={id}>
            <Check label={columnName(desk, id)} on={columns.includes(id)} disabled={id === 'title'} onChange={(on) => set(on ? [...columns, id] : columns.filter((x) => x !== id))} />
            {columns.includes(id) && (
              <span>
                <button type="button" class="button button-small" aria-label={`${columnName(desk, id)} further left`} disabled={columns[0] === id} onClick={() => move(id, -1)}>
                  ↑
                </button>
                <button type="button" class="button button-small" aria-label={`${columnName(desk, id)} further right`} disabled={columns.at(-1) === id} onClick={() => move(id, 1)}>
                  ↓
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

const HELP = [
  ['raman light', 'both words, anywhere'],
  ['"natural selection"', 'these words together'],
  ['author:raman  subject:optics  in:"gallery 2"', 'in one field or place'],
  ['year:1900-1950', 'from … to'],
  ['is:out  is:late  is:in  is:missing  is:repair', 'where it is'],
  ['no:photo  has:isbn', 'what is written down'],
  ['-novel', 'without this word'],
] as const;

export function RecordsView({ desk, onNew, onLookUp, onImport }: { desk: Desk; onNew: () => void; onLookUp: () => void; onImport: () => void }) {
  const [help, setHelp] = useState(false);
  const [columns, setColumns] = useState(false);
  const items = desk.list;
  const n = desk.c.items.length;
  const item = desk.item;
  return (
    <div class="cl-records">
      <Narrow desk={desk} />
      <section class="cl-middle" aria-label="The list">
        <div class="cl-find">
          <label>
            <span class="visually-hidden">Search</span>
            <input
              class="input"
              type="search"
              placeholder={`Search ${n} ${n === 1 ? 'record' : 'records'}`}
              value={desk.query}
              data-testid="cl-search"
              onInput={(e) => desk.look({ query: e.currentTarget.value })}
            />
          </label>
          <button type="button" class="button button-small" aria-expanded={help} onClick={() => setHelp(!help)}>
            How to search
          </button>
          <button type="button" class="button button-small" onClick={() => setColumns(true)}>
            Columns…
          </button>
        </div>
        {help && (
          <dl class="cl-help">
            {HELP.map(([q, what]) => (
              <div key={q}>
                <dt>
                  <code>{q}</code>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        )}
        {n === 0 ? (
          <div class="cl-start">
            <h2>This collection is empty</h2>
            <p>Write down the first thing, look books up by their ISBN, or bring in a list you already have: a spreadsheet, a MARC file, or the export of another program.</p>
            <div class="cl-buttons">
              <button type="button" class="button button-primary" onClick={onNew}>
                New record…
              </button>
              <button type="button" class="button" onClick={onLookUp}>
                Books by ISBN…
              </button>
              <button type="button" class="button" onClick={onImport}>
                Bring in a list…
              </button>
            </div>
          </div>
        ) : (
          <List desk={desk} />
        )}
        <p class="cl-sum" role="status">
          {items.length === n ? `${n} ${n === 1 ? 'record' : 'records'}` : `${items.length} of ${n} records`}
          {desk.picked.size > 0 && `, ${desk.picked.size} chosen`}
        </p>
      </section>
      <section class="cl-record" aria-label="The open record">
        {item ? <RecordView key={item.id} desk={desk} item={item} /> : <p class="is-muted">{n ? 'Choose a record to see and change it.' : ''}</p>}
      </section>
      {columns && <ColumnsDialog desk={desk} onClose={() => setColumns(false)} />}
    </div>
  );
}
