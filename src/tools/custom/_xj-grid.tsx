/** The grid: XML and JSON as nested tables whose cells can be changed. */
import { useMemo, useState } from 'preact/hooks';
import { isXmlName } from '../../lib/xj/dom';
import { type Cell, type CellChange, cellAt, groupsOf, inColumn, isRows, jsonCells, type Rows, xmlCells } from '../../lib/xj/grid';
import { scrollRegion } from '../../ui/a11y';
import { attempt, notify } from '../../ui/toast';
import { CommitInput } from './_shared';
import { Broken, modelsFor, type StudioApi, useParsed } from './_xj-state';

const FIRST = 100;

interface Hold {
  selected: string;
  select: (id: string) => void;
  /** Those opened or closed by hand: the first two levels start open. */
  flipped: ReadonlySet<string>;
  flip: (id: string) => void;
  change: (id: string, c: CellChange) => void;
  json: boolean;
}

const glance = (c: Cell): string => {
  const said = c.children
    .filter((x) => x.value !== null && x.value !== '')
    .slice(0, 3)
    .map((x) => x.value)
    .join(', ');
  return said.length > 60 ? `${said.slice(0, 57)}...` : said || `${c.children.length} inside`;
};

function Value({ c, hold, label }: { c: Cell; hold: Hold; label: string }) {
  if (c.value === null) return null;
  const long = c.value.includes('\n') || c.value.length > 80;
  const type = c.type ? ` is-${c.type}` : '';
  const commit = (text: string) => {
    if (text !== c.value) hold.change(c.id, { do: 'value', text });
  };
  if (long)
    return (
      <textarea
        class={`xj-cell${type}`}
        rows={Math.min(8, Math.max(2, c.value.split('\n').length, Math.ceil(c.value.length / 90)))}
        aria-label={label}
        value={c.value}
        spellcheck={false}
        onFocus={() => hold.select(c.id)}
        onChange={(e) => commit(e.currentTarget.value)}
      />
    );
  const list = c.options?.length ? `xj-options-${c.id.replace(/[^\w-]/g, '_')}` : undefined;
  return (
    <span class="xj-valued" onFocusCapture={() => hold.select(c.id)}>
      {list ? <Choice c={c} label={label} list={list} type={type} commit={commit} /> : <CommitInput class={`xj-cell${type}`} type="text" aria-label={label} value={c.value} onCommit={commit} />}
    </span>
  );
}
function Choice({ c, label, list, type, commit }: { c: Cell; label: string; list: string; type: string; commit: (t: string) => void }) {
  return (
    <>
      <input class={`xj-cell${type}`} type="text" list={list} aria-label={label} value={c.value ?? ''} spellcheck={false} onChange={(e) => commit(e.currentTarget.value)} />
      <datalist id={list}>
        {c.options?.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

const labelOf = (c: Cell, json: boolean) => (c.kind === 'attribute' ? `@${c.name}` : c.kind === 'text' ? 'text' : c.kind === 'comment' ? 'comment' : json && c.name === '' ? 'the whole file' : c.name);

function Head({ c, hold, children }: { c: Cell; hold: Hold; children?: preact.ComponentChildren }) {
  return (
    <button type="button" class={`xj-name is-${c.kind}${hold.selected === c.id ? ' is-selected' : ''}`} aria-pressed={hold.selected === c.id} onClick={() => hold.select(c.id)}>
      {labelOf(c, hold.json)}
      {children}
    </button>
  );
}

function Node({ c, hold, depth }: { c: Cell; hold: Hold; depth: number }) {
  const inside = c.children.length > 0;
  const open = depth === 0 || hold.flipped.has(c.id) !== depth < 2;
  if (!inside)
    return (
      <div class="xj-line">
        <span class="xj-fold" />
        <Head c={c} hold={hold} />
        {c.value !== null ? <Value c={c} hold={hold} label={labelOf(c, hold.json)} /> : <span class="is-muted">{c.kind === 'array' ? 'empty list' : c.kind === 'object' ? 'empty' : ''}</span>}
      </div>
    );
  return (
    <div class="xj-node">
      <div class="xj-line">
        <button type="button" class="xj-fold" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${labelOf(c, hold.json)}`} disabled={depth === 0} onClick={() => hold.flip(c.id)}>
          {open ? '−' : '+'}
        </button>
        <Head c={c} hold={hold}>
          {c.kind === 'array' && <span class="is-muted"> ({c.children.length})</span>}
        </Head>
        {!open && <span class="is-muted xj-glance">{glance(c)}</span>}
      </div>
      {open && (
        <div class="xj-inside">
          {groupsOf(c).map((g) => (isRows(g) ? <Table key={`${g.name}:${g.rows[0].id}`} g={g} hold={hold} depth={depth + 1} /> : <Node key={g.id} c={g} hold={hold} depth={depth + 1} />))}
        </div>
      )}
    </div>
  );
}

function Table({ g, hold, depth }: { g: Rows; hold: Hold; depth: number }) {
  const [shown, setShown] = useState(FIRST);
  // Rows of plain values need one column only.
  const plain = g.columns.length === 0 || g.rows.every((r) => r.value !== null && r.children.length === 0);
  return (
    <div class="xj-table-wrap">
      <table class="xj-table">
        <thead>
          <tr>
            <th scope="col">
              {g.name || 'item'} <span class="is-muted">({g.rows.length})</span>
            </th>
            {plain ? (
              <th scope="col">text</th>
            ) : (
              g.columns.map((n) => (
                <th key={n} scope="col">
                  {n}
                </th>
              ))
            )}
            {!plain && g.rows.some((r) => r.value !== null && r.value.trim() !== '' && r.kind === 'element') && <th scope="col">text</th>}
          </tr>
        </thead>
        <tbody>
          {g.rows.slice(0, shown).map((r, i) => (
            <tr key={r.id} class={hold.selected === r.id ? 'is-selected' : ''}>
              <th scope="row">
                <button type="button" class="xj-row" aria-pressed={hold.selected === r.id} aria-label={`${g.name || 'item'} ${i + 1}`} onClick={() => hold.select(r.id)}>
                  {i + 1}
                </button>
              </th>
              {plain ? (
                <td>
                  <Value c={r} hold={hold} label={`${g.name || 'item'} ${i + 1}`} />
                </td>
              ) : (
                g.columns.map((n) => (
                  <td key={n}>
                    {inColumn(r, n).map((x) =>
                      x.children.length || x.value === null ? (
                        <Node key={x.id} c={x} hold={hold} depth={Math.max(2, depth + 1)} />
                      ) : (
                        <Value key={x.id} c={x} hold={hold} label={`${n} of ${g.name || 'item'} ${i + 1}`} />
                      ),
                    )}
                  </td>
                ))
              )}
              {!plain && g.rows.some((x) => x.value !== null && x.value.trim() !== '' && x.kind === 'element') && (
                <td>{r.children.every((x) => x.kind === 'attribute') && <Value c={r} hold={hold} label={`text of ${g.name} ${i + 1}`} />}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {g.rows.length > shown && (
        <button type="button" class="button button-small" onClick={() => setShown(shown + 500)}>
          Show {Math.min(500, g.rows.length - shown)} more of {g.rows.length}
        </button>
      )}
    </div>
  );
}

export function GridView({ api }: { api: StudioApi }) {
  const p = useParsed(api.file);
  const [selected, select] = useState('');
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState('');
  const json = !!p.json;
  const cells = useMemo(() => {
    const m = modelsFor(api.project, api.file);
    return p.read ? xmlCells(p.read, m.xsd) : p.json ? jsonCells(api.file.text, p.json.tree, m.json) : null;
  }, [p, api.project.files]);
  if (!cells) return <Broken api={api} />;
  const change = (id: string, c: CellChange) => attempt(async () => api.edit(api.file.id, cells.change(id, c)));
  const own = selected ? cellAt(cells.root, selected) : undefined;
  const holds = own && (json ? own.kind === 'object' || own.kind === 'array' : own.kind === 'element');
  const isRoot = own?.id === cells.root.id;
  const named = () => {
    const n = name.trim() || 'new';
    if (!json && !isXmlName(n)) {
      notify(`"${n}" cannot be a name in XML.`, 'error');
      return null;
    }
    return n;
  };
  const add = (what: 'element' | 'attribute' | 'value' | 'object' | 'array') => {
    const n = named();
    if (n && own) void change(own.id, { do: 'add', what, name: n });
  };
  const hold: Hold = {
    selected,
    select,
    flipped,
    flip: (id) =>
      setFlipped((s) => {
        const next = new Set(s);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    change,
    json,
  };
  return (
    <div class="xj-grid">
      <div class="xj-bar" role="toolbar" aria-label="Change the grid">
        <input class="input xj-newname" type="text" aria-label="Name for what is added or renamed" placeholder="Name" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        {json ? (
          <>
            <button type="button" class="button button-small" disabled={!holds} onClick={() => add('value')}>
              Add value
            </button>
            <button type="button" class="button button-small" disabled={!holds} onClick={() => add('object')}>
              Add object
            </button>
            <button type="button" class="button button-small" disabled={!holds} onClick={() => add('array')}>
              Add list
            </button>
          </>
        ) : (
          <>
            <button type="button" class="button button-small" disabled={!holds} onClick={() => add('element')}>
              Add element
            </button>
            <button type="button" class="button button-small" disabled={!holds} onClick={() => add('attribute')}>
              Add attribute
            </button>
          </>
        )}
        <button
          type="button"
          class="button button-small"
          disabled={!own || (json && isRoot) || !name.trim()}
          onClick={() => own && named() && void change(own.id, { do: 'rename', name: name.trim() })}
        >
          Rename
        </button>
        <span class="xj-gap" />
        <button type="button" class="button button-small" disabled={!own || isRoot || own.kind === 'attribute' || own.kind === 'text'} onClick={() => own && void change(own.id, { do: 'duplicate' })}>
          Duplicate
        </button>
        <button type="button" class="button button-small" disabled={!own || isRoot || own.kind === 'attribute'} onClick={() => own && void change(own.id, { do: 'move', by: -1 })} aria-label="Move up">
          ↑
        </button>
        <button
          type="button"
          class="button button-small"
          disabled={!own || isRoot || own.kind === 'attribute'}
          onClick={() => own && void change(own.id, { do: 'move', by: 1 })}
          aria-label="Move down"
        >
          ↓
        </button>
        <button type="button" class="button button-small button-danger" disabled={!own || isRoot} onClick={() => own && void change(own.id, { do: 'remove' }).then(() => select(''))}>
          Delete
        </button>
        <span class="xj-gap" />
        <button type="button" class="button button-small" disabled={!own} onClick={() => own && api.goTo(api.file.name, own.start)}>
          Show in text
        </button>
        <span class="is-muted xj-chosen">{own ? own.id : 'Choose a name or a row number to change it.'}</span>
      </div>
      <div class="xj-sheet" {...scrollRegion('Grid')}>
        <Node c={cells.root} hold={hold} depth={0} />
      </div>
    </div>
  );
}
