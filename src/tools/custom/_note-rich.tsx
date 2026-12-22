/**
 * The editors of the richer note blocks: databases (table, board, gallery and
 * calendar views), spreadsheets with formulas, slide decks you can present and
 * save as PowerPoint, and audio recordings with time marks.  Loaded the first
 * time a note shows one of them.
 */
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { sendToTool } from '../../app/handoff';
import {
  type AudioData,
  type AudioMark,
  COLUMN_KINDS,
  type ColumnKind,
  cellText,
  clock,
  columnSummary,
  type DatabaseData,
  type DbColumn,
  type DbOption,
  type DbRow,
  type DbValue,
  type DbView,
  databaseCsv,
  type FilterOp,
  newSlide,
  OPTION_COLOURS,
  type OptionColour,
  type SheetData,
  SLIDE_CSS,
  SLIDE_LAYOUTS,
  SLIDE_THEMES,
  type Slide,
  type SlideLayout,
  type SlidesData,
  type SlideTheme,
  slideColours,
  slideInnerHtml,
  visibleRows,
} from '../../lib/note-blocks';
import type { Attachment } from '../../lib/notes-format';
import {
  type Cells,
  cellName,
  columnName,
  display,
  evaluate,
  type FunctionTable,
  insertLines,
  literal,
  MAX_COLS,
  MAX_ROWS,
  type NumberFormat,
  parseCellName,
  plainValue,
  type SheetCell,
  shiftFormula,
} from '../../lib/sheet-calc';
import { escapeHtml } from '../../lib/text';
import { readXlsx } from '../../lib/xlsx-read';
import { htmlToPdf, isDesktop, pickFile, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';

const newKey = (): string => crypto.randomUUID().slice(0, 8);

// The slides' own look, shared with the exports.
if (typeof document !== 'undefined' && !document.getElementById('bt-slide-css')) {
  const style = document.createElement('style');
  style.id = 'bt-slide-css';
  style.textContent = SLIDE_CSS;
  document.head.append(style);
}

/** What the note gives a block editor for its files. */
export interface NoteFiles {
  readonly list: readonly Attachment[];
  /** Keeps a copy of a file in the note; `patch` says how the block changes once it is kept. */
  readonly attach: (file: Blob, name: string, patch: (a: Attachment, block: unknown) => Record<string, unknown>) => Promise<Attachment>;
  readonly useUrl: (id: string | undefined) => string | null;
  readonly bytes: (id: string) => Promise<Uint8Array>;
  readonly noteName: string;
}

async function readCsvRows(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  if (/\.(xlsx|xlsm)$/.test(name)) {
    const sheets = readXlsx(new Uint8Array(await file.arrayBuffer()));
    const first = sheets[0];
    if (!first) throw new Error('This workbook has no sheets.');
    return first.rows.map((row) => row.map((c) => (c === null ? '' : String(c))));
  }
  const text = await file.text();
  const { default: Papa } = await import('papaparse');
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: name.endsWith('.tsv') ? '\t' : '' });
  return parsed.data;
}

/* ============================================================ database == */

const FILTER_OPS: readonly (readonly [FilterOp, string])[] = [
  ['contains', 'contains'],
  ['is', 'is'],
  ['not', 'is not'],
  ['empty', 'is empty'],
  ['filled', 'is not empty'],
  ['gt', 'is more than'],
  ['lt', 'is less than'],
];

const VIEWS: readonly (readonly [DbView['kind'], string])[] = [
  ['table', 'Table'],
  ['board', 'Board'],
  ['gallery', 'Gallery'],
  ['calendar', 'Calendar'],
];

function Chip({ option, onRemove }: { option: DbOption; onRemove?: () => void }) {
  return (
    <span class={`nr-chip nr-colour-${option.color}`}>
      {option.name || 'Untitled'}
      {onRemove && (
        <button type="button" class="nr-chip-x" aria-label={`Remove ${option.name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </span>
  );
}

/** One cell's editor, by the column's kind. */
function CellInput({ col, value, onChange, label }: { col: DbColumn; value: DbValue | undefined; onChange: (v: DbValue, added?: DbOption) => void; label: string }) {
  /** Asks for a new choice; gives it with the value it makes, or an existing choice of that name. */
  const ask = (make: (id: string) => DbValue): void => {
    const name = window.prompt(`New choice for ${col.name}`)?.trim();
    if (!name) return;
    const existing = col.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      onChange(make(existing.id));
      return;
    }
    const option: DbOption = { id: newKey(), name, color: OPTION_COLOURS[(col.options?.length ?? 0) % OPTION_COLOURS.length] as OptionColour };
    onChange(make(option.id), option);
  };
  switch (col.kind) {
    case 'checkbox':
      return <input type="checkbox" class="nr-check" checked={value === true} aria-label={label} onChange={(e) => onChange(e.currentTarget.checked)} />;
    case 'select':
      return (
        <select
          class={`nr-input nr-select${typeof value === 'string' && value ? ` nr-colour-${col.options?.find((o) => o.id === value)?.color ?? 'gray'}` : ''}`}
          value={typeof value === 'string' ? value : ''}
          aria-label={label}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (v === '\u0000new') {
              e.currentTarget.value = typeof value === 'string' ? value : '';
              ask((id) => id);
            } else onChange(v || null);
          }}
        >
          <option value="">—</option>
          {col.options?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
          <option value={'\u0000new'}>+ New choice…</option>
        </select>
      );
    case 'tags': {
      const ids = Array.isArray(value) ? value : [];
      return (
        <span class="nr-tags">
          {ids.map((id) => {
            const o = col.options?.find((x) => x.id === id);
            return o ? <Chip key={id} option={o} onRemove={() => onChange(ids.filter((x) => x !== id))} /> : null;
          })}
          <select
            class="nr-input nr-tag-add"
            value=""
            aria-label={`Add to ${label}`}
            onChange={(e) => {
              const v = e.currentTarget.value;
              e.currentTarget.value = '';
              if (v === '\u0000new') ask((id) => (ids.includes(id) ? ids : [...ids, id]));
              else if (v && !ids.includes(v)) onChange([...ids, v]);
            }}
          >
            <option value="">+</option>
            {col.options
              ?.filter((o) => !ids.includes(o.id))
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            <option value={'\u0000new'}>New tag…</option>
          </select>
        </span>
      );
    }
    case 'date':
      return <input type="date" class="nr-input" value={typeof value === 'string' ? value : ''} aria-label={label} onChange={(e) => onChange(e.currentTarget.value || null)} />;
    case 'number':
      return (
        <input
          class="nr-input nr-number"
          inputMode="decimal"
          value={typeof value === 'number' ? String(value) : ''}
          aria-label={label}
          onChange={(e) => {
            const t = e.currentTarget.value.trim().replace(/,/g, '');
            onChange(t === '' ? null : Number.isFinite(Number(t)) ? Number(t) : null);
          }}
        />
      );
    default: {
      const text = typeof value === 'string' ? value : '';
      const href = col.kind === 'url' ? (/^https?:\/\//i.test(text) ? text : '') : col.kind === 'email' && text.includes('@') ? `mailto:${text}` : '';
      return (
        <span class="nr-text-cell">
          <input
            class="nr-input"
            type={(col.kind === 'email' ? 'email' : col.kind === 'url' ? 'url' : col.kind === 'phone' ? 'tel' : 'text') as 'text'}
            value={text}
            aria-label={label}
            onChange={(e) => onChange(e.currentTarget.value || null)}
          />
          {href && (
            <a class="nr-open" href={href} target="_blank" rel="noreferrer" aria-label={`Open ${text}`}>
              ↗
            </a>
          )}
        </span>
      );
    }
  }
}

/** Values kept when a column changes kind. */
function convert(from: DbColumn, to: ColumnKind, v: DbValue | undefined, options: DbOption[]): DbValue {
  const text = cellText(from, v ?? null);
  if (!text) return to === 'checkbox' ? false : null;
  switch (to) {
    case 'number': {
      const n = Number(text.replace(/,/g, ''));
      return Number.isFinite(n) ? n : null;
    }
    case 'checkbox':
      return /^(✓|true|yes|1|done)$/i.test(text);
    case 'select':
    case 'tags': {
      const names = to === 'tags' ? text.split(/\s*,\s*/).filter(Boolean) : [text];
      const ids = names.map((name) => {
        let o = options.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!o) {
          o = { id: newKey(), name, color: OPTION_COLOURS[options.length % OPTION_COLOURS.length] as OptionColour };
          options.push(o);
        }
        return o.id;
      });
      return to === 'tags' ? ids : (ids[0] ?? null);
    }
    case 'date':
      return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
    default:
      return text;
  }
}

function ColumnMenu({ db, col, onClose, update }: { db: DatabaseData; col: DbColumn; onClose: () => void; update: (db: DatabaseData) => void }) {
  const index = db.columns.findIndex((c) => c.id === col.id);
  const setCol = (patch: Partial<DbColumn>) => update({ ...db, columns: db.columns.map((c) => (c.id === col.id ? { ...c, ...patch } : c)) });
  const changeKind = (kind: ColumnKind) => {
    const options = [...(col.options ?? [])];
    const rows = db.rows.map((r) => ({ ...r, cells: { ...r.cells, [col.id]: convert(col, kind, r.cells[col.id], options) } }));
    const next: DbColumn = { id: col.id, name: col.name, kind, ...(kind === 'select' || kind === 'tags' ? { options } : {}) };
    update({ ...db, rows, columns: db.columns.map((c) => (c.id === col.id ? next : c)) });
  };
  const move = (by: number) => {
    const cols = [...db.columns];
    const j = index + by;
    if (j < 0 || j >= cols.length) return;
    [cols[index], cols[j]] = [cols[j] as DbColumn, cols[index] as DbColumn];
    update({ ...db, columns: cols });
  };
  const remove = () => {
    if (db.columns.length === 1) return notify('A database needs at least one column.');
    const view = { ...db.view, filters: db.view.filters.filter((f) => f.column !== col.id) };
    if (view.sort?.column === col.id) delete (view as { sort?: unknown }).sort;
    if (view.group === col.id) delete (view as { group?: unknown }).group;
    if (view.date === col.id) delete (view as { date?: unknown }).date;
    update({ ...db, view, columns: db.columns.filter((c) => c.id !== col.id), rows: db.rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([k]) => k !== col.id)) })) });
    onClose();
  };
  return (
    <div class="nr-popover" role="dialog" aria-label={`Column ${col.name}`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <label class="nr-field">
        <span>Name</span>
        <input class="input" value={col.name} onChange={(e) => setCol({ name: e.currentTarget.value })} />
      </label>
      <label class="nr-field">
        <span>Kind</span>
        <select class="input" value={col.kind} onChange={(e) => changeKind(e.currentTarget.value as ColumnKind)}>
          {COLUMN_KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {(col.kind === 'select' || col.kind === 'tags') && (
        <fieldset class="nr-options">
          <legend>Choices</legend>
          {(col.options ?? []).map((o) => (
            <div key={o.id} class="nr-option-row">
              <input
                class="input"
                value={o.name}
                aria-label="Choice name"
                onChange={(e) => setCol({ options: col.options?.map((x) => (x.id === o.id ? { ...x, name: e.currentTarget.value } : x)) })}
              />
              <select
                class={`input nr-colour-${o.color}`}
                value={o.color}
                aria-label="Colour"
                onChange={(e) => setCol({ options: col.options?.map((x) => (x.id === o.id ? { ...x, color: e.currentTarget.value as OptionColour } : x)) })}
              >
                {OPTION_COLOURS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button type="button" class="icon-button" aria-label={`Delete ${o.name}`} onClick={() => setCol({ options: col.options?.filter((x) => x.id !== o.id) })}>
                <Icon name="close" size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            class="button button-small"
            onClick={() => setCol({ options: [...(col.options ?? []), { id: newKey(), name: 'New', color: OPTION_COLOURS[(col.options?.length ?? 0) % OPTION_COLOURS.length] as OptionColour }] })}
          >
            + Choice
          </button>
        </fieldset>
      )}
      <div class="nr-menu-row">
        <button type="button" class="button button-small" onClick={() => update({ ...db, view: { ...db.view, sort: { column: col.id, desc: false } } })}>
          Sort A→Z
        </button>
        <button type="button" class="button button-small" onClick={() => update({ ...db, view: { ...db.view, sort: { column: col.id, desc: true } } })}>
          Sort Z→A
        </button>
      </div>
      <div class="nr-menu-row">
        <button type="button" class="button button-small" disabled={index === 0} onClick={() => move(-1)}>
          ← Move
        </button>
        <button type="button" class="button button-small" disabled={index === db.columns.length - 1} onClick={() => move(1)}>
          Move →
        </button>
        <button type="button" class="button button-small button-danger" onClick={remove}>
          Delete column
        </button>
      </div>
      <button type="button" class="button button-small" onClick={onClose}>
        Done
      </button>
    </div>
  );
}

/** A row as a card: its first text column as the title, and its other fields; opens to edit. */
function RowCard({ db, row, open, onToggle, setCell, removeRow, draggable }: CardProps) {
  const titleCol = db.columns.find((c) => c.kind === 'text') ?? db.columns[0];
  const title = titleCol ? cellText(titleCol, row.cells[titleCol.id]) : '';
  return (
    <div
      class={`nr-card${open ? ' is-open' : ''}`}
      draggable={draggable && !open}
      onDragStart={(e) => {
        e.dataTransfer?.setData('application/x-benchtop-row', row.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      }}
    >
      <button type="button" class="nr-card-title" aria-expanded={open} onClick={onToggle}>
        {title || 'Untitled'}
      </button>
      {!open && (
        <div class="nr-card-fields">
          {db.columns
            .filter((c) => c !== titleCol)
            .map((c) => {
              const v = row.cells[c.id];
              if (v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length)) return null;
              if (c.kind === 'select') {
                const o = c.options?.find((x) => x.id === v);
                return o ? <Chip key={c.id} option={o} /> : null;
              }
              if (c.kind === 'tags') return (v as string[]).map((id) => c.options?.find((o) => o.id === id)).map((o) => (o ? <Chip key={o.id} option={o} /> : null));
              return (
                <span key={c.id} class="nr-card-field">
                  <span class="nr-card-label">{c.name}</span> {cellText(c, v)}
                </span>
              );
            })}
        </div>
      )}
      {open && (
        <div class="nr-card-edit">
          {db.columns.map((c) => (
            <div key={c.id} class="nr-field">
              <span>{c.name}</span>
              <CellInput col={c} value={row.cells[c.id]} label={c.name} onChange={(v, added) => setCell(row.id, c.id, v, added)} />
            </div>
          ))}
          <button type="button" class="button button-small button-danger" onClick={() => removeRow(row.id)}>
            Delete row
          </button>
        </div>
      )}
    </div>
  );
}

interface CardProps {
  readonly db: DatabaseData;
  readonly row: DbRow;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly setCell: (row: string, col: string, v: DbValue, added?: DbOption) => void;
  readonly removeRow: (row: string) => void;
  readonly draggable?: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export function DatabaseEditor({ db, update }: { db: DatabaseData; update: (db: DatabaseData) => void }) {
  const [menu, setMenu] = useState<string | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => visibleRows(db), [db]);
  const view = db.view;
  const setView = (patch: Partial<DbView>) => update({ ...db, view: { ...view, ...patch } });

  const setCell = (rowId: string, colId: string, v: DbValue, added?: DbOption) =>
    update({
      ...db,
      columns: added ? db.columns.map((c) => (c.id === colId ? { ...c, options: [...(c.options ?? []), added] } : c)) : db.columns,
      rows: db.rows.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [colId]: v } } : r)),
    });
  const addRow = (cells: Record<string, DbValue> = {}) => {
    const id = newKey();
    update({ ...db, rows: [...db.rows, { id, cells }] });
    return id;
  };
  const removeRow = (id: string) => update({ ...db, rows: db.rows.filter((r) => r.id !== id) });
  const addColumn = () => {
    const id = newKey();
    update({ ...db, columns: [...db.columns, { id, name: `Column ${db.columns.length + 1}`, kind: 'text' }] });
    setMenu(id);
  };

  const importFile = () =>
    attempt(async () => {
      const file = await pickFile('.csv,.tsv,.txt,.xlsx,.xlsm');
      if (!file) return;
      const table = await readCsvRows(file);
      const [header, ...body] = table;
      if (!header?.length) throw new Error('This file has no rows.');
      const columns = [...db.columns];
      const order = header.map((name, i) => {
        const clean = name.trim() || `Column ${i + 1}`;
        let col = columns.find((c) => c.name.toLowerCase() === clean.toLowerCase());
        if (!col) {
          const values = body.map((r) => (r[i] ?? '').trim()).filter(Boolean);
          const all = (test: (v: string) => boolean) => values.length > 0 && values.every(test);
          const kind: ColumnKind = all((v) => Number.isFinite(Number(v.replace(/,/g, ''))))
            ? 'number'
            : all((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))
              ? 'date'
              : all((v) => /^(true|false)$/i.test(v))
                ? 'checkbox'
                : 'text';
          col = { id: newKey(), name: clean, kind };
          columns.push(col);
        }
        return col.id;
      });
      const options = new Map(columns.map((c) => [c.id, [...(c.options ?? [])]]));
      const asText: DbColumn = { id: '', name: '', kind: 'text' };
      const empty = db.rows.every((r) => Object.values(r.cells).every((v) => v === null || v === '' || v === false || (Array.isArray(v) && !v.length)));
      const added = body.map((r) => {
        const cells: Record<string, DbValue> = {};
        order.forEach((id, i) => {
          const raw = (r[i] ?? '').trim();
          const col = columns.find((c) => c.id === id);
          if (raw && col) cells[id] = convert(asText, col.kind, raw, options.get(id) ?? []);
        });
        return { id: newKey(), cells };
      });
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i] as DbColumn;
        if (col.kind === 'select' || col.kind === 'tags') columns[i] = { ...col, options: options.get(col.id) ?? [] };
      }
      update({ ...db, columns, rows: empty ? added : [...db.rows, ...added] });
      notify(`${added.length} ${added.length === 1 ? 'row' : 'rows'} added from ${file.name}`);
    });

  const exportCsv = () =>
    attempt(async () => {
      const out = await saveFile(`${(db.title || 'database').replace(/[\\/:*?"<>|]/g, '_')}.csv`, `\uFEFF${databaseCsv(db)}`, 'text/csv');
      if (out.saved) notify(`Saved to ${out.location}`);
    });

  const groupCol = db.columns.find((c) => c.id === view.group && c.kind === 'select') ?? db.columns.find((c) => c.kind === 'select');
  const dateCol = db.columns.find((c) => c.id === view.date && c.kind === 'date') ?? db.columns.find((c) => c.kind === 'date');

  return (
    <div class="nr-db" data-testid="nr-database" data-own-paste>
      <div class="nr-db-bar">
        <input class="nr-db-title" value={db.title} placeholder="Untitled database" aria-label="Database name" onChange={(e) => update({ ...db, title: e.currentTarget.value })} />
        <div class="nr-views" role="radiogroup" aria-label="View">
          {VIEWS.map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={view.kind === k}
              class={`button button-small${view.kind === k ? ' is-on' : ''}`}
              onClick={() => setView({ kind: k })}
              data-testid={`nr-view-${k}`}
            >
              {label}
            </button>
          ))}
        </div>
        <input class="input nr-search" type="search" placeholder="Search" aria-label="Search rows" value={view.search ?? ''} onInput={(e) => setView({ search: e.currentTarget.value })} />
        <button type="button" class={`button button-small${view.filters.length ? ' is-on' : ''}`} onClick={() => setFiltering(!filtering)} aria-expanded={filtering}>
          Filter{view.filters.length ? ` (${view.filters.length})` : ''}
        </button>
        {view.sort && (
          <button type="button" class="button button-small is-on" title="Stop sorting" onClick={() => setView({ sort: undefined })}>
            Sorted by {db.columns.find((c) => c.id === view.sort?.column)?.name} {view.sort.desc ? '↓' : '↑'} ×
          </button>
        )}
        <button type="button" class="button button-small" onClick={importFile}>
          Import…
        </button>
        <button type="button" class="button button-small" onClick={exportCsv}>
          CSV
        </button>
      </div>
      {filtering && (
        <div class="nr-filters">
          {view.filters.map((f, i) => (
            <div key={i} class="nr-filter-row">
              <select class="input" aria-label="Column" value={f.column} onChange={(e) => setView({ filters: view.filters.map((x, j) => (j === i ? { ...x, column: e.currentTarget.value } : x)) })}>
                {db.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select class="input" aria-label="Test" value={f.op} onChange={(e) => setView({ filters: view.filters.map((x, j) => (j === i ? { ...x, op: e.currentTarget.value as FilterOp } : x)) })}>
                {FILTER_OPS.map(([op, label]) => (
                  <option key={op} value={op}>
                    {label}
                  </option>
                ))}
              </select>
              {f.op !== 'empty' && f.op !== 'filled' && (
                <input class="input" aria-label="Value" value={f.value} onInput={(e) => setView({ filters: view.filters.map((x, j) => (j === i ? { ...x, value: e.currentTarget.value } : x)) })} />
              )}
              <button type="button" class="icon-button" aria-label="Remove filter" onClick={() => setView({ filters: view.filters.filter((_, j) => j !== i) })}>
                <Icon name="close" size={12} />
              </button>
            </div>
          ))}
          <button type="button" class="button button-small" onClick={() => setView({ filters: [...view.filters, { column: db.columns[0]?.id ?? '', op: 'contains', value: '' }] })}>
            + Filter
          </button>
        </div>
      )}

      {view.kind === 'table' && (
        <div class="nr-table-wrap">
          <table class="nr-table">
            <thead>
              <tr>
                {db.columns.map((c) => (
                  <th key={c.id} scope="col">
                    <button type="button" class="nr-col-button" aria-haspopup="dialog" aria-expanded={menu === c.id} onClick={() => setMenu(menu === c.id ? null : c.id)}>
                      {c.name || 'Untitled'}
                      {view.sort?.column === c.id ? (view.sort.desc ? ' ↓' : ' ↑') : ''}
                    </button>
                    {menu === c.id && <ColumnMenu db={db} col={c} update={update} onClose={() => setMenu(null)} />}
                  </th>
                ))}
                <th scope="col" class="nr-add-col">
                  <button type="button" class="icon-button" title="Add a column" aria-label="Add a column" onClick={addColumn} data-testid="nr-add-column">
                    <Icon name="plus" size={13} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  {db.columns.map((c) => (
                    <td key={c.id} class={`nr-kind-${c.kind}`}>
                      <CellInput col={c} value={r.cells[c.id]} label={`${c.name}, row ${i + 1}`} onChange={(v, added) => setCell(r.id, c.id, v, added)} />
                    </td>
                  ))}
                  <td class="nr-row-tools">
                    <button type="button" class="icon-button" title="Delete row" aria-label={`Delete row ${i + 1}`} onClick={() => removeRow(r.id)}>
                      <Icon name="close" size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                {db.columns.map((c) => {
                  const s = columnSummary(rows, c);
                  return (
                    <td key={c.id} class="nr-summary">
                      {s ? `Σ ${s.sum.toLocaleString('en-IN', { maximumFractionDigits: 4 })} · avg ${s.avg.toLocaleString('en-IN', { maximumFractionDigits: 4 })}` : ''}
                    </td>
                  );
                })}
                <td />
              </tr>
            </tfoot>
          </table>
          <button type="button" class="nr-new-row" onClick={() => addRow()} data-testid="nr-add-row">
            + New row
          </button>
          <span class="nr-count">
            {rows.length} of {db.rows.length} {db.rows.length === 1 ? 'row' : 'rows'}
          </span>
        </div>
      )}

      {view.kind === 'board' &&
        (groupCol ? (
          <div class="nr-board">
            <label class="nr-field nr-inline">
              <span>Group by</span>
              <select class="input" value={groupCol.id} onChange={(e) => setView({ group: e.currentTarget.value })}>
                {db.columns
                  .filter((c) => c.kind === 'select')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <div class="nr-lanes">
              {[...(groupCol.options ?? []), null].map((o) => {
                const lane = rows.filter((r) => (o ? r.cells[groupCol.id] === o.id : !groupCol.options?.some((x) => x.id === r.cells[groupCol.id])));
                return (
                  <section
                    key={o?.id ?? 'none'}
                    class="nr-lane"
                    aria-label={o?.name ?? `No ${groupCol.name}`}
                    onDragOver={(e) => e.dataTransfer?.types.includes('application/x-benchtop-row') && e.preventDefault()}
                    onDrop={(e) => {
                      const id = e.dataTransfer?.getData('application/x-benchtop-row');
                      if (!id) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setCell(id, groupCol.id, o?.id ?? null);
                    }}
                  >
                    <h4>
                      {o ? <Chip option={o} /> : <span class="tone-muted">No {groupCol.name}</span>} <span class="nr-count">{lane.length}</span>
                    </h4>
                    {lane.map((r) => (
                      <RowCard key={r.id} db={db} row={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} setCell={setCell} removeRow={removeRow} draggable />
                    ))}
                    <button type="button" class="nr-new-row" onClick={() => setOpen(addRow(o ? { [groupCol.id]: o.id } : {}))}>
                      + New
                    </button>
                  </section>
                );
              })}
            </div>
          </div>
        ) : (
          <p class="tone-muted nr-empty">
            A board groups rows by a Choice column. Open a column's menu in the table and set its kind to Choice.{' '}
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                update({
                  ...db,
                  columns: [
                    ...db.columns,
                    {
                      id: newKey(),
                      name: 'Status',
                      kind: 'select',
                      options: [
                        { id: newKey(), name: 'To do', color: 'gray' },
                        { id: newKey(), name: 'Done', color: 'green' },
                      ],
                    },
                  ],
                })
              }
            >
              Add a Status column
            </button>
          </p>
        ))}

      {view.kind === 'gallery' && (
        <div class="nr-gallery">
          {rows.map((r) => (
            <RowCard key={r.id} db={db} row={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} setCell={setCell} removeRow={removeRow} />
          ))}
          <button type="button" class="nr-card nr-card-new" onClick={() => setOpen(addRow())}>
            + New
          </button>
        </div>
      )}

      {view.kind === 'calendar' &&
        (dateCol ? (
          <Calendar
            db={db}
            rows={rows}
            dateCol={dateCol}
            month={view.month}
            setMonth={(month) => setView({ month, date: dateCol.id })}
            open={open}
            setOpen={setOpen}
            setCell={setCell}
            removeRow={removeRow}
            addRow={addRow}
          />
        ) : (
          <p class="tone-muted nr-empty">
            A calendar places rows by a Date column.{' '}
            <button type="button" class="button button-small" onClick={() => update({ ...db, columns: [...db.columns, { id: newKey(), name: 'Date', kind: 'date' }] })}>
              Add a Date column
            </button>
          </p>
        ))}
    </div>
  );
}

function Calendar(props: {
  db: DatabaseData;
  rows: DbRow[];
  dateCol: DbColumn;
  month?: string;
  setMonth: (m: string) => void;
  open: string | null;
  setOpen: (id: string | null) => void;
  setCell: CardProps['setCell'];
  removeRow: CardProps['removeRow'];
  addRow: (cells?: Record<string, DbValue>) => string;
}) {
  const today = new Date();
  const [y, m] = (props.month ?? `${today.getFullYear()}-${pad2(today.getMonth() + 1)}`).split('-').map(Number) as [number, number];
  const first = new Date(y, m - 1, 1);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const shift = (by: number) => {
    const d = new Date(y, m - 1 + by, 1);
    props.setMonth(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
  };
  const byDay = new Map<string, DbRow[]>();
  for (const r of props.rows) {
    const v = r.cells[props.dateCol.id];
    if (typeof v === 'string' && v) byDay.set(v.slice(0, 10), [...(byDay.get(v.slice(0, 10)) ?? []), r]);
  }
  const undated = props.rows.filter((r) => !r.cells[props.dateCol.id]);
  return (
    <div class="nr-calendar">
      <div class="nr-cal-bar">
        <button type="button" class="button button-small" aria-label="Previous month" onClick={() => shift(-1)}>
          ‹
        </button>
        <strong>{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</strong>
        <button type="button" class="button button-small" aria-label="Next month" onClick={() => shift(1)}>
          ›
        </button>
        <button type="button" class="button button-small" onClick={() => props.setMonth(`${today.getFullYear()}-${pad2(today.getMonth() + 1)}`)}>
          Today
        </button>
      </div>
      <div class="nr-cal-grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} class="nr-cal-head" aria-hidden="true">
            {d}
          </div>
        ))}
        {days.map((d) => {
          const key = isoDay(d);
          const items = byDay.get(key) ?? [];
          return (
            <div key={key} class={`nr-cal-day${d.getMonth() !== m - 1 ? ' is-other' : ''}${key === isoDay(today) ? ' is-today' : ''}`} role="group" aria-label={key}>
              <span class="nr-cal-num">{d.getDate()}</span>
              {items.map((r) => (
                <RowCard
                  key={r.id}
                  db={props.db}
                  row={r}
                  open={props.open === r.id}
                  onToggle={() => props.setOpen(props.open === r.id ? null : r.id)}
                  setCell={props.setCell}
                  removeRow={props.removeRow}
                />
              ))}
              <button type="button" class="nr-cal-add" aria-label={`Add a row on ${key}`} onClick={() => props.setOpen(props.addRow({ [props.dateCol.id]: key }))}>
                +
              </button>
            </div>
          );
        })}
      </div>
      {undated.length > 0 && (
        <p class="tone-muted">
          {undated.length} {undated.length === 1 ? 'row has' : 'rows have'} no date; they show in the table.
        </p>
      )}
    </div>
  );
}

/* ========================================================= spreadsheet == */

let formulaFunctions: Promise<FunctionTable> | null = null;
const loadFunctions = () => {
  formulaFunctions ??= import('@formulajs/formulajs').then((m) => m as unknown as FunctionTable);
  return formulaFunctions;
};

const FORMATS: readonly (readonly [NumberFormat, string])[] = [
  ['general', 'General'],
  ['number', '1,234.56'],
  ['integer', '1,235'],
  ['percent', 'Percent'],
  ['currency', '₹ Currency'],
  ['date', 'Date'],
  ['datetime', 'Date and time'],
  ['text', 'Text'],
];

interface Pos {
  readonly c: number;
  readonly r: number;
}

/** The formula cells' values as shown, for exports and search. */
function shownOf(cells: Cells, table: FunctionTable): Record<string, string> {
  const { values, dates } = evaluate(cells, table);
  const shown: Record<string, string> = {};
  for (const [key, c] of Object.entries(cells)) if (c.v.startsWith('=') && c.v.length > 1) shown[key] = display(values.get(key) ?? null, c.s?.format ?? 'general', dates.has(key));
  return shown;
}

function parseTable(text: string): string[][] {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  return rows.map((r) => r.split('\t'));
}

export function SheetEditor({ sheet, update, name }: { sheet: SheetData; update: (sheet: SheetData) => void; name: string }) {
  const [fns, setFns] = useState<FunctionTable | null>(null);
  const [sel, setSel] = useState<Pos>({ c: 0, r: 0 });
  const [end, setEnd] = useState<Pos>({ c: 0, r: 0 });
  const [editing, setEditing] = useState<{ text: string; inCell: boolean } | null>(null);
  const grid = useRef<HTMLTableElement>(null);
  const cellInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void loadFunctions().then(
      (t) => live && setFns(t),
      () => notify('The spreadsheet functions could not be loaded.', 'error'),
    );
    return () => {
      live = false;
    };
  }, []);

  const result = useMemo(() => evaluate(sheet.cells, fns ?? {}), [sheet.cells, fns]);

  // Formula cells saved without their values (the functions had not loaded) get them once they have.
  useEffect(() => {
    if (!fns) return;
    const missing = Object.entries(sheet.cells).some(([k, c]) => c.v.startsWith('=') && c.v.length > 1 && sheet.shown?.[k] === undefined);
    if (missing) update({ ...sheet, shown: shownOf(sheet.cells, fns) });
  }, [fns]);

  const commit = (cells: Record<string, SheetCell>, size?: { rows?: number; cols?: number }) => {
    const ext = Object.keys(cells).reduce(
      (acc, key) => {
        const at = parseCellName(key);
        return at ? { rows: Math.max(acc.rows, at.row + 1), cols: Math.max(acc.cols, at.col + 1) } : acc;
      },
      { rows: size?.rows ?? sheet.rows, cols: size?.cols ?? sheet.cols },
    );
    update({ ...sheet, cells, rows: Math.min(MAX_ROWS, ext.rows), cols: Math.min(MAX_COLS, ext.cols), shown: shownOf(cells, fns ?? {}) });
  };

  const box = { c1: Math.min(sel.c, end.c), r1: Math.min(sel.r, end.r), c2: Math.max(sel.c, end.c), r2: Math.max(sel.r, end.r) };
  const inBox = (c: number, r: number) => c >= box.c1 && c <= box.c2 && r >= box.r1 && r <= box.r2;
  const each = (fn: (key: string, c: number, r: number) => void) => {
    for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) fn(cellName(c, r), c, r);
  };
  const selKey = cellName(sel.c, sel.r);
  const selCell = sheet.cells[selKey];

  const setCellValue = (key: string, v: string) => {
    const cells = { ...sheet.cells } as Record<string, SheetCell>;
    const old = cells[key];
    if (!v && !old?.s) delete cells[key];
    else cells[key] = old?.s ? { v, s: old.s } : { v };
    commit(cells);
  };

  const finishEdit = (move: Pos | null) => {
    if (editing) setCellValue(selKey, editing.text);
    setEditing(null);
    if (move) go(move.c, move.r, false);
    grid.current?.focus();
  };

  const go = (c: number, r: number, extend: boolean) => {
    const next = { c: Math.max(0, Math.min(MAX_COLS - 1, c)), r: Math.max(0, Math.min(MAX_ROWS - 1, r)) };
    if (next.r >= sheet.rows || next.c >= sheet.cols) update({ ...sheet, rows: Math.max(sheet.rows, next.r + 1), cols: Math.max(sheet.cols, next.c + 1) });
    if (extend) setEnd(next);
    else {
      setSel(next);
      setEnd(next);
    }
  };

  const style = (patch: Partial<NonNullable<SheetCell['s']>>) => {
    const cells = { ...sheet.cells } as Record<string, SheetCell>;
    each((key) => {
      const old = cells[key];
      const s: Record<string, unknown> = { ...(old?.s ?? {}), ...patch };
      for (const k of Object.keys(s)) if (s[k] === undefined || s[k] === false || s[k] === 'general') delete s[k];
      if (!old && !Object.keys(s).length) return;
      cells[key] = Object.keys(s).length ? { v: old?.v ?? '', s: s as SheetCell['s'] } : { v: old?.v ?? '' };
      if (!cells[key]?.v && !cells[key]?.s) delete cells[key];
    });
    commit(cells);
  };

  const clear = () => {
    const cells = { ...sheet.cells } as Record<string, SheetCell>;
    each((key) => {
      if (cells[key]?.s) cells[key] = { v: '', s: cells[key].s };
      else delete cells[key];
    });
    commit(cells);
  };

  const tsv = () => {
    const lines: string[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      const row: string[] = [];
      for (let c = box.c1; c <= box.c2; c++) {
        const key = cellName(c, r);
        row.push(display(result.values.get(key) ?? null, sheet.cells[key]?.s?.format ?? 'general', result.dates.has(key)));
      }
      lines.push(row.join('\t'));
    }
    return lines.join('\n');
  };

  const paste = (text: string) => {
    const rows = parseTable(text);
    const cells = { ...sheet.cells } as Record<string, SheetCell>;
    rows.forEach((row, i) => {
      row.forEach((v, j) => {
        const key = cellName(sel.c + j, sel.r + i);
        if (sel.c + j >= MAX_COLS || sel.r + i >= MAX_ROWS) return;
        if (v === '') delete cells[key];
        else cells[key] = cells[key]?.s ? { v, s: cells[key].s } : { v };
      });
    });
    commit(cells, { rows: Math.max(sheet.rows, sel.r + rows.length), cols: Math.max(sheet.cols, sel.c + Math.max(...rows.map((r) => r.length))) });
    setEnd({ c: Math.min(MAX_COLS - 1, sel.c + Math.max(...rows.map((r) => r.length)) - 1), r: Math.min(MAX_ROWS - 1, sel.r + rows.length - 1) });
  };

  const fill = (axis: 'down' | 'right') => {
    const cells = { ...sheet.cells } as Record<string, SheetCell>;
    each((key, c, r) => {
      const from = axis === 'down' ? { c, r: box.r1 } : { c: box.c1, r };
      if (from.c === c && from.r === r) return;
      const src = sheet.cells[cellName(from.c, from.r)];
      if (!src) delete cells[key];
      else cells[key] = { ...src, v: src.v.startsWith('=') ? shiftFormula(src.v, c - from.c, r - from.r) : src.v };
    });
    commit(cells);
  };

  const lines = (axis: 'row' | 'col', at: number, count: number) => {
    const cells = insertLines(sheet.cells, axis, at, count);
    const rows = axis === 'row' ? Math.max(1, sheet.rows + count) : sheet.rows;
    const cols = axis === 'col' ? Math.max(1, sheet.cols + count) : sheet.cols;
    update({ ...sheet, cells, rows: Math.min(MAX_ROWS, rows), cols: Math.min(MAX_COLS, cols), shown: shownOf(cells, fns ?? {}) });
  };

  const onKey = (e: KeyboardEvent) => {
    if (editing?.inCell) {
      // Keys typed before the cell's box takes the focus still go into it.
      if (e.target === cellInput.current) return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setEditing({ text: editing.text + e.key, inCell: true });
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        finishEdit(e.key === 'Enter' ? { c: sel.c, r: sel.r + 1 } : { c: sel.c + 1, r: sel.r });
      } else if (e.key === 'Escape') setEditing(null);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (k.startsWith('Arrow')) {
      e.preventDefault();
      const from = e.shiftKey ? end : sel;
      const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k] as [number, number];
      go(from.c + d[0], from.r + d[1], e.shiftKey);
    } else if (k === 'Enter' || k === 'F2') {
      e.preventDefault();
      setEditing({ text: selCell?.v ?? '', inCell: true });
    } else if (k === 'Tab') {
      e.preventDefault();
      go(sel.c + (e.shiftKey ? -1 : 1), sel.r, false);
    } else if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      clear();
    } else if (mod && k.toLowerCase() === 'b') {
      e.preventDefault();
      style({ bold: !selCell?.s?.bold });
    } else if (mod && k.toLowerCase() === 'i') {
      e.preventDefault();
      style({ italic: !selCell?.s?.italic });
    } else if (mod && k.toLowerCase() === 'd') {
      e.preventDefault();
      fill('down');
    } else if (mod && k.toLowerCase() === 'r') {
      e.preventDefault();
      fill('right');
    } else if (mod && k.toLowerCase() === 'a') {
      e.preventDefault();
      setSel({ c: 0, r: 0 });
      setEnd({ c: sheet.cols - 1, r: sheet.rows - 1 });
    } else if (k.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      setEditing({ text: k, inCell: true });
    }
  };

  useLayoutEffect(() => {
    if (editing?.inCell) {
      const input = cellInput.current;
      input?.focus();
      if (input && editing.text.length <= 1) input.setSelectionRange(input.value.length, input.value.length);
    }
  }, [editing?.inCell]);

  const importFile = () =>
    attempt(async () => {
      const file = await pickFile('.csv,.tsv,.txt,.xlsx,.xlsm');
      if (!file) return;
      const rows = await readCsvRows(file);
      const cells: Record<string, SheetCell> = {};
      rows.slice(0, MAX_ROWS).forEach((row, r) => {
        row.slice(0, MAX_COLS).forEach((v, c) => {
          if (v !== '') cells[cellName(c, r)] = { v };
        });
      });
      commit(cells, { rows: Math.max(12, Math.min(MAX_ROWS, rows.length + 1)), cols: Math.max(6, Math.min(MAX_COLS, Math.max(...rows.map((r) => r.length)))) });
      notify(`${file.name} imported`);
    });

  const exportAs = (format: 'csv' | 'xlsx') =>
    attempt(async () => {
      const base = (name || 'Sheet').replace(/[\\/:*?"<>|]/g, '_');
      let rows = 0;
      let cols = 0;
      for (const key of Object.keys(sheet.cells)) {
        const at = parseCellName(key);
        if (at && sheet.cells[key]?.v) {
          rows = Math.max(rows, at.row + 1);
          cols = Math.max(cols, at.col + 1);
        }
      }
      if (format === 'csv') {
        const q = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
        const text = Array.from({ length: rows }, (_, r) =>
          Array.from({ length: cols }, (_, c) => {
            const v = plainValue(result.values.get(cellName(c, r)) ?? null);
            return q(v === null ? '' : String(v));
          }).join(','),
        ).join('\r\n');
        const out = await saveFile(`${base}.csv`, `\uFEFF${text}`, 'text/csv');
        if (out.saved) notify(`Saved to ${out.location}`);
        return;
      }
      const { writeXlsx } = await import('../../lib/xlsx-write');
      const grid = Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => {
          const key = cellName(c, r);
          const cell = sheet.cells[key];
          if (!cell) return null;
          const v = result.values.get(key) ?? null;
          const value = v instanceof Date || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' || v === null ? v : v.code;
          return {
            value,
            ...(cell.v.startsWith('=') && cell.v.length > 1 ? { formula: cell.v.slice(1) } : {}),
            ...(cell.s?.bold ? { bold: true } : {}),
            ...(cell.s?.italic ? { italic: true } : {}),
            ...(cell.s?.align ? { align: cell.s.align } : {}),
            ...(cell.s?.format ? { format: cell.s.format } : result.dates.has(key) ? { format: 'date' as const } : {}),
          };
        }),
      );
      const widths = Array.from({ length: cols }, (_, c) => Math.round((sheet.widths?.[String(c)] ?? 96) / 7));
      const out = await saveFile(`${base}.xlsx`, writeXlsx([{ name: name || 'Sheet1', rows: grid, widths }]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      if (out.saved) notify(`Saved to ${out.location}`);
    });

  const resize = (col: number, e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = sheet.widths?.[String(col)] ?? 96;
    let width = startW;
    const move = (ev: PointerEvent) => {
      width = Math.max(40, Math.min(600, startW + ev.clientX - startX));
      const th = grid.current?.querySelector<HTMLElement>(`[data-col="${col}"]`);
      if (th) th.style.width = `${width}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      update({ ...sheet, widths: { ...(sheet.widths ?? {}), [String(col)]: Math.round(width) } });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const shownText = (key: string) => {
    const cell = sheet.cells[key];
    if (!cell) return '';
    if (cell.v.startsWith('=') && cell.v.length > 1 && !fns) return sheet.shown?.[key] ?? '…';
    return display(result.values.get(key) ?? (cell.s?.format === 'text' ? cell.v : literal(cell.v)), cell.s?.format ?? 'general', result.dates.has(key));
  };

  return (
    <div class="nr-sheet" data-testid="nr-sheet" data-own-paste>
      <div class="nr-sheet-bar" role="toolbar" aria-label="Spreadsheet">
        <button type="button" class={`button button-small${selCell?.s?.bold ? ' is-on' : ''}`} title="Bold (Ctrl+B)" aria-label="Bold" onClick={() => style({ bold: !selCell?.s?.bold })}>
          <b>B</b>
        </button>
        <button type="button" class={`button button-small${selCell?.s?.italic ? ' is-on' : ''}`} title="Italic (Ctrl+I)" aria-label="Italic" onClick={() => style({ italic: !selCell?.s?.italic })}>
          <i>I</i>
        </button>
        {(['left', 'center', 'right'] as const).map((a) => (
          <button
            key={a}
            type="button"
            class={`button button-small${selCell?.s?.align === a ? ' is-on' : ''}`}
            aria-label={`Align ${a}`}
            title={`Align ${a}`}
            onClick={() => style({ align: selCell?.s?.align === a ? undefined : a })}
          >
            {a === 'left' ? '⇤' : a === 'center' ? '↔' : '⇥'}
          </button>
        ))}
        <select class="input nr-format" aria-label="Number format" value={selCell?.s?.format ?? 'general'} onChange={(e) => style({ format: e.currentTarget.value as NumberFormat })}>
          {FORMATS.map(([f, label]) => (
            <option key={f} value={f}>
              {label}
            </option>
          ))}
        </select>
        <span class="nr-sep" />
        <button type="button" class="button button-small" title="Insert a row above" onClick={() => lines('row', box.r1, 1)}>
          + Row
        </button>
        <button type="button" class="button button-small" title="Delete the selected rows" onClick={() => lines('row', box.r1, -(box.r2 - box.r1 + 1))}>
          − Row
        </button>
        <button type="button" class="button button-small" title="Insert a column to the left" onClick={() => lines('col', box.c1, 1)}>
          + Column
        </button>
        <button type="button" class="button button-small" title="Delete the selected columns" onClick={() => lines('col', box.c1, -(box.c2 - box.c1 + 1))}>
          − Column
        </button>
        <button type="button" class="button button-small" title="Fill down (Ctrl+D)" onClick={() => fill('down')}>
          Fill ↓
        </button>
        <span class="nr-sep" />
        <button type="button" class="button button-small" onClick={importFile}>
          Import…
        </button>
        <button type="button" class="button button-small" onClick={() => exportAs('xlsx')}>
          XLSX
        </button>
        <button type="button" class="button button-small" onClick={() => exportAs('csv')}>
          CSV
        </button>
      </div>
      <div class="nr-formula">
        <output class="nr-cell-name" aria-label="Selected cell">
          {box.c1 === box.c2 && box.r1 === box.r2 ? selKey : `${cellName(box.c1, box.r1)}:${cellName(box.c2, box.r2)}`}
        </output>
        <input
          class="input nr-formula-input"
          aria-label="Cell contents"
          placeholder="Type a value, or a formula such as =SUM(A1:A5)"
          value={editing ? editing.text : (selCell?.v ?? '')}
          onFocus={() => !editing && setEditing({ text: selCell?.v ?? '', inCell: false })}
          onInput={(e) => setEditing({ text: e.currentTarget.value, inCell: false })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              finishEdit({ c: sel.c, r: sel.r + 1 });
            } else if (e.key === 'Escape') {
              setEditing(null);
              grid.current?.focus();
            }
          }}
          onBlur={() => editing && !editing.inCell && finishEdit(null)}
        />
      </div>
      <div class="nr-grid">
        <table
          ref={grid}
          class="nr-grid-table"
          tabIndex={0}
          role="grid"
          aria-label="Spreadsheet cells: arrow keys move, type to fill a cell"
          aria-rowcount={sheet.rows + 1}
          aria-colcount={sheet.cols + 1}
          onKeyDown={onKey}
          onCopy={(e) => {
            if (editing) return;
            e.preventDefault();
            e.clipboardData?.setData('text/plain', tsv());
          }}
          onCut={(e) => {
            if (editing) return;
            e.preventDefault();
            e.clipboardData?.setData('text/plain', tsv());
            clear();
          }}
          onPaste={(e) => {
            if (editing) return;
            const text = e.clipboardData?.getData('text/plain');
            if (!text) return;
            e.preventDefault();
            e.stopPropagation();
            paste(text);
          }}
        >
          <thead>
            <tr>
              <td class="nr-corner" />
              {Array.from({ length: sheet.cols }, (_, c) => (
                <th key={c} data-col={c} scope="col" class={c >= box.c1 && c <= box.c2 ? 'is-sel' : ''} style={{ width: `${sheet.widths?.[String(c)] ?? 96}px` }}>
                  {columnName(c)}
                  <span class="nr-resize" aria-hidden="true" onPointerDown={(e) => resize(c, e)} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: sheet.rows }, (_, r) => (
              <tr key={r}>
                <th scope="row" class={r >= box.r1 && r <= box.r2 ? 'is-sel' : ''}>
                  {r + 1}
                </th>
                {Array.from({ length: sheet.cols }, (_, c) => {
                  const key = cellName(c, r);
                  const cell = sheet.cells[key];
                  const isSel = c === sel.c && r === sel.r;
                  const value = result.values.get(key);
                  const numeric = typeof value === 'number' || value instanceof Date;
                  const align = cell?.s?.align ?? (numeric ? 'right' : undefined);
                  return (
                    <td
                      key={c}
                      tabIndex={-1}
                      role="gridcell"
                      aria-selected={inBox(c, r)}
                      class={`${inBox(c, r) ? 'is-in' : ''}${isSel ? ' is-sel' : ''}${value && typeof value === 'object' && 'code' in value ? ' is-error' : ''}`}
                      style={{ fontWeight: cell?.s?.bold ? 700 : undefined, fontStyle: cell?.s?.italic ? 'italic' : undefined, textAlign: align }}
                      title={cell?.v.startsWith('=') ? cell.v : undefined}
                      onMouseDown={(e) => {
                        if (editing) finishEdit(null);
                        if (e.shiftKey) setEnd({ c, r });
                        else {
                          setSel({ c, r });
                          setEnd({ c, r });
                        }
                      }}
                      onMouseEnter={(e) => (e.buttons & 1 ? setEnd({ c, r }) : undefined)}
                      onDblClick={() => setEditing({ text: cell?.v ?? '', inCell: true })}
                    >
                      {isSel && editing?.inCell ? (
                        <input
                          ref={cellInput}
                          class="nr-cell-input"
                          aria-label={`Edit ${key}`}
                          value={editing.text}
                          onInput={(e) => setEditing({ text: e.currentTarget.value, inCell: true })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              finishEdit({ c, r: r + (e.shiftKey ? -1 : 1) });
                            } else if (e.key === 'Tab') {
                              e.preventDefault();
                              finishEdit({ c: c + (e.shiftKey ? -1 : 1), r });
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditing(null);
                              grid.current?.focus();
                            }
                          }}
                          onBlur={() => editing && finishEdit(null)}
                        />
                      ) : (
                        shownText(key)
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="nr-sheet-foot">
        <button type="button" class="button button-small" onClick={() => update({ ...sheet, rows: Math.min(MAX_ROWS, sheet.rows + 10) })}>
          + 10 rows
        </button>
        <SelectionSummary values={result.values} box={box} />
      </div>
    </div>
  );
}

function SelectionSummary({ values, box }: { values: ReadonlyMap<string, unknown>; box: { c1: number; r1: number; c2: number; r2: number } }) {
  const nums: number[] = [];
  for (let r = box.r1; r <= box.r2; r++)
    for (let c = box.c1; c <= box.c2; c++) {
      const v = values.get(cellName(c, r));
      if (typeof v === 'number') nums.push(v);
    }
  if (nums.length < 2) return null;
  const sum = nums.reduce((a, b) => a + b, 0);
  const f = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 6 });
  return (
    <span class="nr-count" aria-live="polite">
      Sum {f(sum)} · Average {f(sum / nums.length)} · Count {nums.length}
    </span>
  );
}

/* ============================================================== slides == */

function SlideBox({ slide, deck, files, label }: { slide: Slide; deck: SlidesData; files: NoteFiles; label: string }) {
  const url = files.useUrl(slide.image);
  const html = useMemo(() => slideInnerHtml(slide, slide.image ? url : null), [slide, url]);
  const cls = `sl-slide${deck.aspect === '4:3' ? ' sl-4x3' : ''}`;
  // A thumbnail inside a labelled button is hidden; the slide itself is a picture with a name.
  return label ? (
    <div class={cls} style={slideColours(deck.theme)} role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <div class={cls} style={slideColours(deck.theme)} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
  );
}

async function dataUrlOf(bytes: Uint8Array, type: string): Promise<string> {
  const blob = new Blob([bytes as BlobPart], { type });
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read.'));
    reader.readAsDataURL(blob);
  });
}

async function imageSize(url: string): Promise<{ w: number; h: number }> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return { w: img.naturalWidth || 1, h: img.naturalHeight || 1 };
}

function bulletRuns(text: string, color: string, size: number) {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => {
      const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
      const plain = (bullet ? (bullet[1] as string) : line.trim())
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/\*(.+?)\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1');
      return { text: plain, options: { bullet: !!bullet, breakLine: true, color, fontSize: size } };
    });
}

async function deckToPptx(deck: SlidesData, files: NoteFiles): Promise<Uint8Array> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = deck.aspect === '4:3' ? 'LAYOUT_4x3' : 'LAYOUT_16x9';
  const W = deck.aspect === '4:3' ? 10 : 10;
  const H = deck.aspect === '4:3' ? 7.5 : 5.625;
  const theme = SLIDE_THEMES[deck.theme];
  const fg = theme.fg.slice(1);
  const accent = theme.accent.slice(1);
  for (const s of deck.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: theme.bg.slice(1) };
    let picture: { data: string; w: number; h: number } | null = null;
    if (s.image) {
      const a = files.list.find((x) => x.id === s.image);
      if (a) {
        const data = await dataUrlOf(await files.bytes(a.id), a.type);
        picture = { data, ...(await imageSize(data)) };
      }
    }
    const place = (x: number, y: number, w: number, h: number) => {
      if (!picture) return;
      const scale = Math.min(w / picture.w, h / picture.h);
      const pw = picture.w * scale;
      const ph = picture.h * scale;
      slide.addImage({ data: picture.data, x: x + (w - pw) / 2, y: y + (h - ph) / 2, w: pw, h: ph });
    };
    const titleBox = { x: 0.6, y: 0.4, w: W - 1.2, h: 0.9 };
    switch (s.layout) {
      case 'title':
      case 'section':
        slide.addText(s.title || ' ', { x: 0.6, y: H * 0.3, w: W - 1.2, h: 1.2, fontSize: s.layout === 'section' ? 40 : 36, bold: true, color: fg, align: 'center', valign: 'middle' });
        if (s.body) slide.addText(bulletRuns(s.body, accent, 20), { x: 0.6, y: H * 0.3 + 1.3, w: W - 1.2, h: 1, align: 'center', valign: 'top' });
        if (picture && s.layout === 'title') place(W / 2 - 1.5, H * 0.3 + 2.3, 3, H * 0.7 - 2.6);
        break;
      case 'quote':
        slide.addText(bulletRuns(s.body || ' ', fg, 28), { x: 1, y: H * 0.2, w: W - 2, h: H * 0.45, italic: true, align: 'center', valign: 'middle' });
        if (s.title) slide.addText(`— ${s.title}`, { x: 1, y: H * 0.68, w: W - 2, h: 0.6, fontSize: 18, color: accent, align: 'center' });
        break;
      case 'two':
        slide.addText(s.title || ' ', { ...titleBox, fontSize: 28, bold: true, color: fg });
        slide.addText(bulletRuns(s.body || ' ', fg, 18), { x: 0.6, y: 1.4, w: W / 2 - 0.8, h: H - 1.9, valign: 'top' });
        if (picture) place(W / 2 + 0.2, 1.4, W / 2 - 0.8, H - 1.9);
        else slide.addText(bulletRuns(s.body2 || ' ', fg, 18), { x: W / 2 + 0.2, y: 1.4, w: W / 2 - 0.8, h: H - 1.9, valign: 'top' });
        break;
      case 'image':
        if (s.title) slide.addText(s.title, { ...titleBox, fontSize: 28, bold: true, color: fg });
        place(0.6, s.title ? 1.4 : 0.5, W - 1.2, H - (s.title ? 1.4 : 0.5) - (s.body ? 1 : 0.4));
        if (s.body) slide.addText(bulletRuns(s.body, fg, 16), { x: 0.6, y: H - 0.9, w: W - 1.2, h: 0.6, align: 'center' });
        break;
      default:
        slide.addText(s.title || ' ', { ...titleBox, fontSize: 28, bold: true, color: fg });
        slide.addText(bulletRuns(s.body || ' ', fg, 20), { x: 0.6, y: 1.4, w: W - 1.2, h: picture ? H * 0.45 : H - 1.9, valign: 'top' });
        if (picture) place(0.6, 1.5 + H * 0.45, W - 1.2, H - 1.9 - H * 0.45);
    }
    if (s.notes) slide.addNotes(s.notes);
  }
  const out = await pptx.write({ outputType: 'uint8array' });
  return out as Uint8Array;
}

async function deckHtml(deck: SlidesData, files: NoteFiles, title: string): Promise<string> {
  const images = new Map<string, string>();
  for (const s of deck.slides)
    if (s.image && !images.has(s.image)) {
      const a = files.list.find((x) => x.id === s.image);
      if (a) images.set(a.id, await dataUrlOf(await files.bytes(a.id), a.type));
    }
  const slides = deck.slides
    .map((s) => `<section class="sl-slide${deck.aspect === '4:3' ? ' sl-4x3' : ''}" style="${slideColours(deck.theme)}">${slideInnerHtml(s, s.image ? (images.get(s.image) ?? null) : null)}</section>`)
    .join('\n');
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page { size: A4 landscape; margin: 0; }
html, body { margin: 0; background: #555; }
body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sl-slide { width: 100%; border-radius: 0; break-after: page; }
@media screen { body { padding: 2rem; display: grid; gap: 2rem; } }
${SLIDE_CSS}
</style></head><body>${slides}</body></html>`;
}

function Presenter({ deck, files, start, onClose }: { deck: SlidesData; files: NoteFiles; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [notes, setNotes] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const slide = deck.slides[i] as Slide;
  useEffect(() => {
    const el = root.current;
    el?.focus();
    void el?.requestFullscreen?.().catch(() => {});
    const left = () => {
      if (!document.fullscreenElement) onClose();
    };
    document.addEventListener('fullscreenchange', left);
    return () => {
      document.removeEventListener('fullscreenchange', left);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  const next = (by: number) => setI((n) => Math.max(0, Math.min(deck.slides.length - 1, n + by)));
  return (
    <div
      ref={root}
      class="nr-present"
      tabIndex={-1}
      role="dialog"
      aria-label="Presenting"
      onKeyDown={(e) => {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) next(1);
        else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) next(-1);
        else if (e.key === 'Home') setI(0);
        else if (e.key === 'End') setI(deck.slides.length - 1);
        else if (e.key.toLowerCase() === 'n') setNotes(!notes);
        else if (e.key === 'Escape') onClose();
        else return;
        e.preventDefault();
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        next(e.clientX < window.innerWidth / 3 ? -1 : 1);
      }}
    >
      <div class={`nr-present-stage${deck.aspect === '4:3' ? ' is-4x3' : ''}`}>
        <SlideBox slide={slide} deck={deck} files={files} label={`Slide ${i + 1}`} />
      </div>
      {notes && slide.notes && <div class="nr-present-notes">{slide.notes}</div>}
      <div class="nr-present-bar">
        <span>
          {i + 1} / {deck.slides.length}
        </span>
        <button type="button" class="button button-small" onClick={() => setNotes(!notes)}>
          Notes (N)
        </button>
        <button type="button" class="button button-small" onClick={onClose}>
          End (Esc)
        </button>
      </div>
    </div>
  );
}

export function SlidesEditor({ deck, update, files, blockId }: { deck: SlidesData; update: (deck: SlidesData) => void; files: NoteFiles; blockId: string }) {
  const [at, setAt] = useState(0);
  const [presenting, setPresenting] = useState(false);
  const index = Math.min(at, deck.slides.length - 1);
  const slide = deck.slides[index] as Slide;
  const setSlide = (patch: Partial<Slide>) => update({ ...deck, slides: deck.slides.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  const insert = (s: Slide) => {
    const slides = [...deck.slides];
    slides.splice(index + 1, 0, s);
    update({ ...deck, slides });
    setAt(index + 1);
  };
  const move = (by: number) => {
    const j = index + by;
    if (j < 0 || j >= deck.slides.length) return;
    const slides = [...deck.slides];
    [slides[index], slides[j]] = [slides[j] as Slide, slides[index] as Slide];
    update({ ...deck, slides });
    setAt(j);
  };
  const remove = () => {
    if (deck.slides.length === 1) return notify('A deck needs at least one slide.');
    update({ ...deck, slides: deck.slides.filter((_, i) => i !== index) });
    setAt(Math.max(0, index - 1));
  };
  const pictures = files.list.filter((a) => a.type.startsWith('image/'));
  const choosePicture = () =>
    attempt(async () => {
      const file = await pickFile('image/*');
      if (!file) return;
      const slideId = slide.id;
      await files.attach(file, file.name, (a, block) => {
        const current = (block as { deck: SlidesData }).deck;
        return { deck: { ...current, slides: current.slides.map((s) => (s.id === slideId ? { ...s, image: a.id } : s)) } };
      });
    });
  const exportAs = (kind: 'pptx' | 'pdf') =>
    attempt(async () => {
      const base = (files.noteName || 'Slides').replace(/[\\/:*?"<>|]/g, '_');
      if (kind === 'pptx') {
        const out = await saveFile(`${base}.pptx`, await deckToPptx(deck, files), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
        if (out.saved) notify(`Saved to ${out.location}`);
        return;
      }
      const html = await deckHtml(deck, files, base);
      if (!isDesktop) printDocument(html);
      else {
        const out = await saveFile(`${base}.pdf`, await htmlToPdf(html, { paper: 'A4', landscape: true, background: true }), 'application/pdf');
        if (out.saved) notify(`Saved to ${out.location}`);
      }
    });

  return (
    <div class="nr-slides" data-testid="nr-slides" data-block={blockId}>
      <div class="nr-slides-bar">
        <button type="button" class="button button-small button-primary" onClick={() => setPresenting(true)} data-testid="nr-present">
          <Icon name="play" size={12} /> Present
        </button>
        <label class="nr-field nr-inline">
          <span>Theme</span>
          <select class="input" value={deck.theme} onChange={(e) => update({ ...deck, theme: e.currentTarget.value as SlideTheme })}>
            {Object.entries(SLIDE_THEMES).map(([k, t]) => (
              <option key={k} value={k}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label class="nr-field nr-inline">
          <span>Shape</span>
          <select class="input" value={deck.aspect} onChange={(e) => update({ ...deck, aspect: e.currentTarget.value as '16:9' | '4:3' })}>
            <option value="16:9">16:9</option>
            <option value="4:3">4:3</option>
          </select>
        </label>
        <button type="button" class="button button-small" onClick={() => exportAs('pptx')} data-testid="nr-pptx">
          PowerPoint
        </button>
        <button type="button" class="button button-small" onClick={() => exportAs('pdf')}>
          PDF
        </button>
      </div>
      <div class="nr-slides-body">
        <ol class="nr-thumbs" aria-label="Slides">
          {deck.slides.map((s, i) => (
            <li key={s.id}>
              <button type="button" class={`nr-thumb${i === index ? ' is-on' : ''}`} aria-current={i === index} onClick={() => setAt(i)} aria-label={`Slide ${i + 1}${s.title ? `: ${s.title}` : ''}`}>
                <span class="nr-thumb-num">{i + 1}</span>
                <SlideBox slide={s} deck={deck} files={files} label="" />
              </button>
            </li>
          ))}
        </ol>
        <div class="nr-slide-edit">
          <SlideBox slide={slide} deck={deck} files={files} label={`Slide ${index + 1} preview`} />
          <div class="nr-slide-tools">
            <select class="input" aria-label="Layout" value={slide.layout} onChange={(e) => setSlide({ layout: e.currentTarget.value as SlideLayout })}>
              {SLIDE_LAYOUTS.map(([l, label]) => (
                <option key={l} value={l}>
                  {label}
                </option>
              ))}
            </select>
            <button type="button" class="button button-small" onClick={() => insert(newSlide('content'))} data-testid="nr-add-slide">
              + Slide
            </button>
            <button type="button" class="button button-small" onClick={() => insert({ ...slide, id: newKey() })}>
              Duplicate
            </button>
            <button type="button" class="button button-small" aria-label="Move slide up" disabled={index === 0} onClick={() => move(-1)}>
              ↑
            </button>
            <button type="button" class="button button-small" aria-label="Move slide down" disabled={index === deck.slides.length - 1} onClick={() => move(1)}>
              ↓
            </button>
            <button type="button" class="button button-small button-danger" onClick={remove}>
              Delete slide
            </button>
          </div>
          <label class="nr-field">
            <span>{slide.layout === 'quote' ? 'Who said it' : 'Title'}</span>
            <input class="input" value={slide.title} onInput={(e) => setSlide({ title: e.currentTarget.value })} data-testid="nr-slide-title" />
          </label>
          <label class="nr-field">
            <span>
              {slide.layout === 'quote'
                ? 'Quote'
                : slide.layout === 'title' || slide.layout === 'section'
                  ? 'Subtitle'
                  : slide.layout === 'image'
                    ? 'Caption'
                    : 'Text (lines starting with “- ” are bullets)'}
            </span>
            <textarea class="input" rows={4} value={slide.body} onInput={(e) => setSlide({ body: e.currentTarget.value })} />
          </label>
          {slide.layout === 'two' && !slide.image && (
            <label class="nr-field">
              <span>Right column</span>
              <textarea class="input" rows={4} value={slide.body2} onInput={(e) => setSlide({ body2: e.currentTarget.value })} />
            </label>
          )}
          <div class="nr-field">
            <span>Picture</span>
            <div class="nr-menu-row">
              <select class="input" aria-label="Picture from this note" value={slide.image ?? ''} onChange={(e) => setSlide({ image: e.currentTarget.value || undefined })}>
                <option value="">None</option>
                {pictures.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button type="button" class="button button-small" onClick={choosePicture}>
                Add a picture…
              </button>
            </div>
          </div>
          <label class="nr-field">
            <span>Speaker notes</span>
            <textarea class="input" rows={2} value={slide.notes} onInput={(e) => setSlide({ notes: e.currentTarget.value })} />
          </label>
        </div>
      </div>
      {presenting && <Presenter deck={deck} files={files} start={index} onClose={() => setPresenting(false)} />}
    </div>
  );
}

/* =============================================================== audio == */

const RECORD_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];

interface Recording {
  readonly recorder: MediaRecorder;
  readonly stream: MediaStream;
  readonly context: AudioContext;
  readonly analyser: AnalyserNode;
  readonly chunks: Blob[];
  started: number;
  /** Seconds recorded before the last pause. */
  before: number;
  marks: AudioMark[];
}

function Waveform({ url, duration, time, marks, onSeek }: { url: string; duration: number; time: number; marks: readonly AudioMark[]; onSeek: (t: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const bytes = await (await fetch(url)).arrayBuffer();
        const ctx = new AudioContext();
        const buffer = await ctx.decodeAudioData(bytes);
        void ctx.close();
        const data = buffer.getChannelData(0);
        const bins = 600;
        const out = new Float32Array(bins);
        const step = Math.max(1, Math.floor(data.length / bins));
        for (let i = 0; i < bins; i++) {
          let peak = 0;
          for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) peak = Math.max(peak, Math.abs(data[j] as number));
          out[i] = peak;
        }
        if (live) setPeaks(out);
      } catch {
        if (live) setPeaks(new Float32Array(0));
      }
    })();
    return () => {
      live = false;
    };
  }, [url]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !peaks) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth * dpr;
    const h = c.clientHeight * dpr;
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) return;
    const css = getComputedStyle(c);
    g.clearRect(0, 0, w, h);
    const done = duration ? time / duration : 0;
    const n = peaks.length || 1;
    for (let i = 0; i < peaks.length; i++) {
      const x = (i / n) * w;
      const ph = Math.max(1, (peaks[i] as number) * h * 0.95);
      g.fillStyle = i / n <= done ? css.getPropertyValue('--accent') || '#0f5540' : css.getPropertyValue('--line-strong') || '#999';
      g.fillRect(x, (h - ph) / 2, Math.max(1, w / n - 0.5), ph);
    }
    g.fillStyle = css.getPropertyValue('--warn') || '#d97706';
    for (const m of marks) if (duration) g.fillRect((m.t / duration) * w - dpr, 0, 2 * dpr, h);
  }, [peaks, time, duration, marks]);
  return (
    <canvas
      ref={canvas}
      class="nr-wave"
      role="slider"
      tabIndex={0}
      aria-label="Position in the recording"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={clock(time)}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (duration) onSeek(((e.clientX - r.left) / r.width) * duration);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') onSeek(Math.min(duration, time + 5));
        else if (e.key === 'ArrowLeft') onSeek(Math.max(0, time - 5));
        else return;
        e.preventDefault();
      }}
    />
  );
}

export function AudioEditor({ audio, update, files }: { audio: AudioData; update: (audio: AudioData) => void; files: NoteFiles }) {
  const [rec, setRec] = useState<Recording | null>(null);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(audio.duration ?? 0);
  const [rate, setRate] = useState(1);
  const player = useRef<HTMLAudioElement>(null);
  const live = useRef<Recording | null>(null);
  const url = files.useUrl(audio.file);
  const attachment = audio.file ? files.list.find((a) => a.id === audio.file) : undefined;

  useEffect(() => {
    if (!rec) return;
    let frame = 0;
    const buf = new Uint8Array(rec.analyser.fftSize);
    const tick = () => {
      rec.analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 3));
      setElapsed(rec.before + (rec.recorder.state === 'recording' ? (performance.now() - rec.started) / 1000 : 0));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [rec]);

  // Leaving the note stops the recording and keeps what was recorded.
  useEffect(
    () => () => {
      if (live.current && live.current.recorder.state !== 'inactive') live.current.recorder.stop();
    },
    [],
  );

  const start = () =>
    attempt(async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('Recording needs a microphone and a browser engine that can record sound.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mimeType = RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const r: Recording = { recorder, stream, context, analyser, chunks: [], started: performance.now(), before: 0, marks: [] };
      recorder.ondataavailable = (e) => {
        if (e.data.size) r.chunks.push(e.data);
      };
      recorder.onstop = () => {
        for (const t of stream.getTracks()) t.stop();
        void context.close();
        const seconds = r.before + (performance.now() - r.started) / 1000;
        const type = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(r.chunks, { type: type.split(';')[0] });
        const ext = type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm';
        const now = new Date();
        const name = `Recording ${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}-${pad2(now.getMinutes())}.${ext}`;
        live.current = null;
        setRec(null);
        setPaused(false);
        if (!blob.size) return notify('Nothing was recorded.', 'error');
        void attempt(async () => {
          await files.attach(blob, name, (a, block) => {
            const current = (block as { audio: AudioData }).audio;
            return { audio: { ...current, file: a.id, duration: seconds, marks: [...current.marks, ...r.marks].sort((x, y) => x.t - y.t) } };
          });
        });
      };
      recorder.start(1000);
      live.current = r;
      setRec(r);
      setElapsed(0);
    });

  const pause = () => {
    if (!rec) return;
    if (rec.recorder.state === 'recording') {
      rec.before += (performance.now() - rec.started) / 1000;
      rec.recorder.pause();
      setPaused(true);
    } else if (rec.recorder.state === 'paused') {
      rec.started = performance.now();
      rec.recorder.resume();
      setPaused(false);
    }
  };

  const markNow = () => {
    if (rec) {
      rec.marks.push({ t: elapsed, text: '' });
      notify(`Mark at ${clock(elapsed)}`);
      return;
    }
    const t = player.current?.currentTime ?? 0;
    update({ ...audio, marks: [...audio.marks, { t, text: '' }].sort((a, b) => a.t - b.t) });
  };

  const seek = (t: number) => {
    const p = player.current;
    if (!p) return;
    p.currentTime = t;
    setTime(t);
  };

  const replace = () =>
    attempt(async () => {
      const file = await pickFile('audio/*,.mp3,.wav,.ogg,.oga,.flac,.m4a,.aac,.opus,.webm');
      if (!file) return;
      await files.attach(file, file.name, (a, block) => ({ audio: { ...(block as { audio: AudioData }).audio, file: a.id } }));
    });

  const transcribe = () =>
    attempt(async () => {
      if (!attachment) return;
      const bytes = await files.bytes(attachment.id);
      sendToTool('transcribe', { files: [new File([bytes as BlobPart], attachment.name, { type: attachment.type })] });
    });

  return (
    <div class="nr-audio" data-testid="nr-audio">
      <input class="nr-db-title" value={audio.title} placeholder="Untitled recording" aria-label="Recording name" onChange={(e) => update({ ...audio, title: e.currentTarget.value })} />
      {rec ? (
        <div class="nr-recording" aria-live="polite">
          <span class={`nr-rec-dot${paused ? ' is-paused' : ''}`} aria-hidden="true" />
          <span class="nr-rec-time">{clock(elapsed)}</span>
          <span class="nr-level" aria-hidden="true">
            <span style={{ width: `${Math.round(level * 100)}%` }} />
          </span>
          <button type="button" class="button button-small" onClick={pause}>
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" class="button button-small" onClick={markNow} data-testid="nr-mark">
            Mark
          </button>
          <button type="button" class="button button-small button-primary" onClick={() => rec.recorder.stop()} data-testid="nr-stop">
            Stop
          </button>
        </div>
      ) : url ? (
        <div class="nr-player">
          <audio
            ref={player}
            src={url}
            preload="metadata"
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d)) setLength(d);
              e.currentTarget.playbackRate = rate;
            }}
            onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
          >
            <track kind="captions" />
          </audio>
          <div class="nr-player-bar">
            <button type="button" class="button button-small" onClick={() => (player.current?.paused ? void player.current.play() : player.current?.pause())} aria-label="Play or pause">
              <Icon name="play" size={12} /> / <Icon name="pause" size={12} />
            </button>
            <span class="nr-rec-time">
              {clock(time)} / {clock(length || audio.duration || 0)}
            </span>
            <select
              class="input"
              aria-label="Speed"
              value={String(rate)}
              onChange={(e) => {
                const r = Number(e.currentTarget.value);
                setRate(r);
                if (player.current) player.current.playbackRate = r;
              }}
            >
              {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
            <button type="button" class="button button-small" onClick={markNow}>
              Mark here
            </button>
            <button type="button" class="button button-small" onClick={transcribe} title="Turn the speech into text with the Transcribe tool">
              Transcribe…
            </button>
            <button type="button" class="button button-small" onClick={start}>
              Record again
            </button>
            <button type="button" class="button button-small" onClick={replace}>
              Use a file…
            </button>
          </div>
          <Waveform url={url} duration={length || audio.duration || 0} time={time} marks={audio.marks} onSeek={seek} />
        </div>
      ) : (
        <div class="nr-player-bar">
          <button type="button" class="button button-primary" onClick={start} data-testid="nr-record">
            ● Record
          </button>
          <button type="button" class="button" onClick={replace}>
            Use a file…
          </button>
          <span class="tone-muted">While recording, press Mark to note a moment; marks keep their time.</span>
        </div>
      )}
      {audio.marks.length > 0 && (
        <ol class="nr-marks" aria-label="Marks">
          {audio.marks.map((m, i) => (
            <li key={`${m.t}-${i}`}>
              <button type="button" class="button button-small nr-mark-time" onClick={() => seek(m.t)} aria-label={`Play from ${clock(m.t)}`}>
                {clock(m.t)}
              </button>
              <input
                class="input"
                value={m.text}
                placeholder="What happens here"
                aria-label={`Mark at ${clock(m.t)}`}
                onChange={(e) => update({ ...audio, marks: audio.marks.map((x, j) => (j === i ? { ...x, text: e.currentTarget.value } : x)) })}
              />
              <button type="button" class="icon-button" aria-label={`Delete the mark at ${clock(m.t)}`} onClick={() => update({ ...audio, marks: audio.marks.filter((_, j) => j !== i) })}>
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ol>
      )}
      <details class="nr-transcript" open={!!audio.transcript}>
        <summary>Transcript</summary>
        <textarea
          class="input"
          rows={4}
          value={audio.transcript}
          placeholder="Paste or type what was said"
          aria-label="Transcript"
          onChange={(e) => update({ ...audio, transcript: e.currentTarget.value })}
        />
      </details>
    </div>
  );
}

/** The editor for one rich block. */
export function RichEditor({
  block,
  update,
  files,
}: {
  block: { id: string; type: string; [k: string]: unknown };
  update: (patch: Record<string, unknown>) => void;
  files: NoteFiles;
}): JSX.Element | null {
  switch (block.type) {
    case 'database':
      return <DatabaseEditor db={block.db as DatabaseData} update={(db) => update({ db })} />;
    case 'sheet':
      return <SheetEditor sheet={block.sheet as SheetData} update={(sheet) => update({ sheet })} name={files.noteName} />;
    case 'slides':
      return <SlidesEditor deck={block.deck as SlidesData} update={(deck) => update({ deck })} files={files} blockId={block.id} />;
    case 'audio':
      return <AudioEditor audio={block.audio as AudioData} update={(audio) => update({ audio })} files={files} />;
    default:
      return null;
  }
}
