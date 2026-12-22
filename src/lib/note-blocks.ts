/**
 * The richer blocks of a note: databases (tables of typed columns shown as a
 * table, board, gallery or calendar), spreadsheets with formulas, slide decks
 * and audio recordings with time marks.  Their data, how stored data is read
 * back, and how each is written into a note's HTML, Markdown and search text.
 */
import { type Cells, cellName, display, literal, type NumberFormat, parseCellName, type SheetCell } from './sheet-calc';
import { escapeHtml } from './text';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const newKey = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10));

/* ------------------------------------------------------------ database -- */

export type ColumnKind = 'text' | 'number' | 'select' | 'tags' | 'date' | 'checkbox' | 'url' | 'email' | 'phone';
export const COLUMN_KINDS: readonly (readonly [ColumnKind, string])[] = [
  ['text', 'Text'],
  ['number', 'Number'],
  ['select', 'Choice'],
  ['tags', 'Tags'],
  ['date', 'Date'],
  ['checkbox', 'Checkbox'],
  ['url', 'Link'],
  ['email', 'E-mail'],
  ['phone', 'Phone'],
];

export const OPTION_COLOURS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type OptionColour = (typeof OPTION_COLOURS)[number];

export interface DbOption {
  readonly id: string;
  readonly name: string;
  readonly color: OptionColour;
}

export interface DbColumn {
  readonly id: string;
  readonly name: string;
  readonly kind: ColumnKind;
  readonly options?: readonly DbOption[];
}

export type DbValue = string | number | boolean | readonly string[] | null;

export interface DbRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, DbValue>>;
}

export type DbViewKind = 'table' | 'board' | 'gallery' | 'calendar';
export type FilterOp = 'contains' | 'is' | 'not' | 'empty' | 'filled' | 'gt' | 'lt';

export interface DbFilter {
  readonly column: string;
  readonly op: FilterOp;
  readonly value: string;
}

export interface DbView {
  readonly kind: DbViewKind;
  readonly sort?: { readonly column: string; readonly desc: boolean };
  readonly filters: readonly DbFilter[];
  /** The choice column the board groups by. */
  readonly group?: string;
  /** The date column the calendar uses, and the month it shows (YYYY-MM). */
  readonly date?: string;
  readonly month?: string;
  readonly search?: string;
}

export interface DatabaseData {
  readonly title: string;
  readonly columns: readonly DbColumn[];
  readonly rows: readonly DbRow[];
  readonly view: DbView;
}

export function newDatabase(): DatabaseData {
  const status: DbColumn = {
    id: newKey(),
    name: 'Status',
    kind: 'select',
    options: [
      { id: newKey(), name: 'To do', color: 'gray' },
      { id: newKey(), name: 'Doing', color: 'blue' },
      { id: newKey(), name: 'Done', color: 'green' },
    ],
  };
  const name: DbColumn = { id: newKey(), name: 'Name', kind: 'text' };
  const due: DbColumn = { id: newKey(), name: 'Due', kind: 'date' };
  return {
    title: '',
    columns: [name, status, due],
    rows: [1, 2, 3].map(() => ({ id: newKey(), cells: {} })),
    view: { kind: 'table', filters: [], group: status.id, date: due.id },
  };
}

function readValue(kind: ColumnKind, v: unknown): DbValue {
  if (v === null || v === undefined) return null;
  switch (kind) {
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
    case 'checkbox':
      return v === true;
    case 'tags':
      return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : typeof v === 'string' && v ? [v] : null;
    default:
      return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
  }
}

export function readDatabase(v: unknown): DatabaseData {
  const d = isObj(v) ? v : {};
  const kinds = new Set(COLUMN_KINDS.map(([k]) => k));
  const columns: DbColumn[] = (Array.isArray(d.columns) ? d.columns : []).filter(isObj).map((c) => {
    const kind = kinds.has(c.kind as ColumnKind) ? (c.kind as ColumnKind) : 'text';
    const options = Array.isArray(c.options)
      ? c.options.filter(isObj).map((o) => ({ id: str(o.id) || newKey(), name: str(o.name), color: (OPTION_COLOURS as readonly string[]).includes(str(o.color)) ? (o.color as OptionColour) : 'gray' }))
      : undefined;
    return { id: str(c.id) || newKey(), name: str(c.name, 'Column'), kind, ...(options ? { options } : {}) };
  });
  if (!columns.length) columns.push({ id: newKey(), name: 'Name', kind: 'text' });
  const byId = new Map(columns.map((c) => [c.id, c]));
  const rows: DbRow[] = (Array.isArray(d.rows) ? d.rows : []).filter(isObj).map((r) => {
    const cells: Record<string, DbValue> = {};
    if (isObj(r.cells))
      for (const [k, value] of Object.entries(r.cells)) {
        const col = byId.get(k);
        if (col) cells[k] = readValue(col.kind, value);
      }
    return { id: str(r.id) || newKey(), cells };
  });
  const view = isObj(d.view) ? d.view : {};
  const kinds2: DbViewKind[] = ['table', 'board', 'gallery', 'calendar'];
  const ops: FilterOp[] = ['contains', 'is', 'not', 'empty', 'filled', 'gt', 'lt'];
  const sort = isObj(view.sort) && byId.has(str(view.sort.column)) ? { column: str(view.sort.column), desc: view.sort.desc === true } : undefined;
  return {
    title: str(d.title),
    columns,
    rows,
    view: {
      kind: kinds2.includes(view.kind as DbViewKind) ? (view.kind as DbViewKind) : 'table',
      ...(sort ? { sort } : {}),
      filters: (Array.isArray(view.filters) ? view.filters : [])
        .filter(isObj)
        .filter((f) => byId.has(str(f.column)) && ops.includes(f.op as FilterOp))
        .map((f) => ({ column: str(f.column), op: f.op as FilterOp, value: str(f.value) })),
      ...(byId.has(str(view.group)) ? { group: str(view.group) } : {}),
      ...(byId.has(str(view.date)) ? { date: str(view.date) } : {}),
      ...(/^\d{4}-\d{2}$/.test(str(view.month)) ? { month: str(view.month) } : {}),
      ...(str(view.search) ? { search: str(view.search) } : {}),
    },
  };
}

/** A cell as text: choices by name, tags joined, checkboxes as ✓. */
export function cellText(col: DbColumn, v: DbValue | undefined): string {
  if (v === null || v === undefined) return '';
  if (col.kind === 'checkbox') return v === true ? '✓' : '';
  if (col.kind === 'select') return col.options?.find((o) => o.id === v)?.name ?? '';
  if (col.kind === 'tags')
    return (Array.isArray(v) ? v : [])
      .map((id) => col.options?.find((o) => o.id === id)?.name ?? '')
      .filter(Boolean)
      .join(', ');
  if (col.kind === 'number' && typeof v === 'number') return v.toLocaleString('en-IN', { maximumFractionDigits: 10 });
  return String(v);
}

function sortKey(col: DbColumn, v: DbValue | undefined): string | number {
  if (v === null || v === undefined || v === '') return '';
  if (col.kind === 'number' && typeof v === 'number') return v;
  if (col.kind === 'checkbox') return v === true ? 1 : 0;
  if (col.kind === 'select') return col.options?.findIndex((o) => o.id === v) ?? -1;
  return cellText(col, v).toLowerCase();
}

function passes(col: DbColumn, v: DbValue | undefined, f: DbFilter): boolean {
  const text = cellText(col, v).toLowerCase();
  const want = f.value.toLowerCase();
  switch (f.op) {
    case 'empty':
      return text === '';
    case 'filled':
      return text !== '';
    case 'contains':
      return text.includes(want);
    case 'is':
      return col.kind === 'checkbox' ? (v === true) === /^(yes|true|1|✓|checked)$/i.test(f.value) : text === want;
    case 'not':
      return text !== want;
    case 'gt':
    case 'lt': {
      const a = col.kind === 'number' ? Number(v) : text;
      const b = col.kind === 'number' ? Number(f.value) : want;
      if (col.kind === 'number' && (v === null || v === undefined || Number.isNaN(b as number))) return false;
      return f.op === 'gt' ? a > b : a < b;
    }
  }
}

/** The rows the view shows, filtered, searched and sorted. */
export function visibleRows(db: DatabaseData): DbRow[] {
  const byId = new Map(db.columns.map((c) => [c.id, c]));
  const search = db.view.search?.trim().toLowerCase();
  let rows = db.rows.filter((r) =>
    db.view.filters.every((f) => {
      const col = byId.get(f.column);
      return !col || passes(col, r.cells[f.column], f);
    }),
  );
  if (search) rows = rows.filter((r) => db.columns.some((c) => cellText(c, r.cells[c.id]).toLowerCase().includes(search)));
  const sort = db.view.sort;
  const col = sort && byId.get(sort.column);
  if (sort && col) {
    rows = [...rows].sort((a, b) => {
      const x = sortKey(col, a.cells[col.id]);
      const y = sortKey(col, b.cells[col.id]);
      // Empty cells go last whichever way it sorts.
      if (x === '' && y !== '') return 1;
      if (y === '' && x !== '') return -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return sort.desc ? -c : c;
    });
  }
  return rows;
}

/** Sum, average, smallest and largest of a number column's shown rows. */
export function columnSummary(rows: readonly DbRow[], col: DbColumn): { count: number; sum: number; avg: number; min: number; max: number } | null {
  if (col.kind !== 'number') return null;
  const nums = rows.map((r) => r.cells[col.id]).filter((v): v is number => typeof v === 'number');
  if (!nums.length) return null;
  const sum = nums.reduce((a, b) => a + b, 0);
  return { count: nums.length, sum, avg: sum / nums.length, min: Math.min(...nums), max: Math.max(...nums) };
}

function databaseHtml(db: DatabaseData): string {
  const rows = visibleRows(db);
  const head = db.columns.map((c) => `<th>${escapeHtml(c.name)}</th>`).join('');
  const body = rows.map((r) => `<tr>${db.columns.map((c) => `<td>${escapeHtml(cellText(c, r.cells[c.id]))}</td>`).join('')}</tr>`).join('');
  return `<figure class="note-database">${db.title ? `<figcaption><strong>${escapeHtml(db.title)}</strong></figcaption>` : ''}<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></figure>`;
}

const mdCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function databaseMarkdown(db: DatabaseData): string {
  const rows = visibleRows(db);
  const lines = [`| ${db.columns.map((c) => mdCell(c.name)).join(' | ')} |`, `| ${db.columns.map(() => '---').join(' | ')} |`];
  for (const r of rows) lines.push(`| ${db.columns.map((c) => mdCell(cellText(c, r.cells[c.id]))).join(' | ')} |`);
  return `${db.title ? `**${db.title}**\n\n` : ''}${lines.join('\n')}`;
}

/** The database as CSV (choices by name), for export. */
export function databaseCsv(db: DatabaseData): string {
  const q = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [
    db.columns.map((c) => q(c.name)).join(','),
    ...visibleRows(db).map((r) => db.columns.map((c) => q(c.kind === 'checkbox' ? (r.cells[c.id] === true ? 'TRUE' : 'FALSE') : cellText(c, r.cells[c.id]))).join(',')),
  ].join('\r\n');
}

/* --------------------------------------------------------- spreadsheet -- */

export interface SheetData {
  readonly cells: Readonly<Record<string, SheetCell>>;
  readonly rows: number;
  readonly cols: number;
  /** Column widths in pixels, by column number. */
  readonly widths?: Readonly<Record<string, number>>;
  /** What formula cells last showed, kept for exports and search. */
  readonly shown?: Readonly<Record<string, string>>;
}

export function newSheet(): SheetData {
  return { cells: {}, rows: 12, cols: 6 };
}

const FORMAT_NAMES: readonly NumberFormat[] = ['general', 'number', 'integer', 'percent', 'currency', 'date', 'datetime', 'text'];

export function readSheet(v: unknown): SheetData {
  const d = isObj(v) ? v : {};
  const cells: Record<string, SheetCell> = {};
  let maxRow = 0;
  let maxCol = 0;
  if (isObj(d.cells))
    for (const [key, c] of Object.entries(d.cells)) {
      const at = parseCellName(key);
      if (!at || at.row >= 1000 || at.col >= 52 || !isObj(c) || typeof c.v !== 'string' || !c.v) continue;
      const s = isObj(c.s) ? c.s : null;
      const style = s
        ? {
            ...(s.bold === true ? { bold: true } : {}),
            ...(s.italic === true ? { italic: true } : {}),
            ...(['left', 'center', 'right'].includes(str(s.align)) ? { align: s.align as 'left' | 'center' | 'right' } : {}),
            ...(FORMAT_NAMES.includes(s.format as NumberFormat) ? { format: s.format as NumberFormat } : {}),
          }
        : null;
      cells[cellName(at.col, at.row)] = style && Object.keys(style).length ? { v: c.v, s: style } : { v: c.v };
      maxRow = Math.max(maxRow, at.row + 1);
      maxCol = Math.max(maxCol, at.col + 1);
    }
  const num = (x: unknown, min: number, max: number, fallback: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(min, Math.min(max, Math.round(x))) : fallback);
  const widths: Record<string, number> = {};
  if (isObj(d.widths)) for (const [k, w] of Object.entries(d.widths)) if (/^\d+$/.test(k) && typeof w === 'number') widths[k] = Math.max(40, Math.min(600, Math.round(w)));
  const shown: Record<string, string> = {};
  if (isObj(d.shown)) for (const [k, s] of Object.entries(d.shown)) if (cells[k] && typeof s === 'string') shown[k] = s;
  return {
    cells,
    rows: Math.max(maxRow, num(d.rows, 1, 1000, 12)),
    cols: Math.max(maxCol, num(d.cols, 1, 52, 6)),
    ...(Object.keys(widths).length ? { widths } : {}),
    ...(Object.keys(shown).length ? { shown } : {}),
  };
}

/** What a cell shows, from the kept values for formulas. */
export function sheetShown(sheet: SheetData, key: string): string {
  const c = sheet.cells[key];
  if (!c) return '';
  if (c.v.startsWith('=') && c.v.length > 1) return sheet.shown?.[key] ?? '';
  return c.s?.format === 'text' ? c.v : display(literal(c.v), c.s?.format ?? 'general');
}

function sheetGrid(sheet: SheetData): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const key of Object.keys(sheet.cells as Cells)) {
    const at = parseCellName(key);
    if (!at) continue;
    rows = Math.max(rows, at.row + 1);
    cols = Math.max(cols, at.col + 1);
  }
  return { rows, cols };
}

function sheetHtml(sheet: SheetData): string {
  const { rows, cols } = sheetGrid(sheet);
  if (!rows) return '';
  const body: string[] = [];
  for (let r = 0; r < rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < cols; c++) {
      const key = cellName(c, r);
      const cell = sheet.cells[key];
      const shown = sheetShown(sheet, key);
      const numeric = cell && !cell.s?.align && /^[-₹\d.,%]+$/.test(shown);
      const style = [cell?.s?.bold ? 'font-weight:bold' : '', cell?.s?.italic ? 'font-style:italic' : '', cell?.s?.align ? `text-align:${cell.s.align}` : numeric ? 'text-align:right' : '']
        .filter(Boolean)
        .join(';');
      cells.push(`<td${style ? ` style="${style}"` : ''}>${escapeHtml(shown)}</td>`);
    }
    body.push(`<tr>${cells.join('')}</tr>`);
  }
  return `<figure class="note-sheet"><table><tbody>${body.join('')}</tbody></table></figure>`;
}

function sheetMarkdown(sheet: SheetData): string {
  const { rows, cols } = sheetGrid(sheet);
  if (!rows) return '';
  const line = (r: number) => `| ${Array.from({ length: cols }, (_, c) => mdCell(sheetShown(sheet, cellName(c, r)))).join(' | ')} |`;
  return [line(0), `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`, ...Array.from({ length: rows - 1 }, (_, i) => line(i + 1))].join('\n');
}

/* -------------------------------------------------------------- slides -- */

export type SlideLayout = 'title' | 'content' | 'two' | 'image' | 'section' | 'quote';
export const SLIDE_LAYOUTS: readonly (readonly [SlideLayout, string])[] = [
  ['title', 'Title'],
  ['content', 'Title and text'],
  ['two', 'Two columns'],
  ['image', 'Picture'],
  ['section', 'Section'],
  ['quote', 'Quote'],
];
export type SlideTheme = 'paper' | 'night' | 'ocean' | 'forest' | 'sunrise';
export const SLIDE_THEMES: Readonly<Record<SlideTheme, { readonly label: string; readonly bg: string; readonly fg: string; readonly accent: string }>> = {
  paper: { label: 'Paper', bg: '#ffffff', fg: '#1f2328', accent: '#0f5540' },
  night: { label: 'Night', bg: '#0d1117', fg: '#e6edf3', accent: '#58a6ff' },
  ocean: { label: 'Ocean', bg: '#0b3d5c', fg: '#f0f6fc', accent: '#7ee0d8' },
  forest: { label: 'Forest', bg: '#f3f1e8', fg: '#22311f', accent: '#3f7d3a' },
  sunrise: { label: 'Sunrise', bg: '#fff4e6', fg: '#3b1f0e', accent: '#d9480f' },
};

export interface Slide {
  readonly id: string;
  readonly layout: SlideLayout;
  readonly title: string;
  /** Lines of text; lines starting with "- " are bullets. **bold** and *italic* work. */
  readonly body: string;
  readonly body2: string;
  /** A picture: the id of one of the note's files. */
  readonly image?: string;
  readonly notes: string;
}

export interface SlidesData {
  readonly theme: SlideTheme;
  readonly aspect: '16:9' | '4:3';
  readonly slides: readonly Slide[];
}

export const newSlide = (layout: SlideLayout = 'content'): Slide => ({ id: newKey(), layout, title: '', body: '', body2: '', notes: '' });

export function newSlides(): SlidesData {
  return {
    theme: 'paper',
    aspect: '16:9',
    slides: [
      { ...newSlide('title'), title: 'Title', body: 'Subtitle' },
      { ...newSlide('content'), title: 'Heading', body: '- First point\n- Second point' },
    ],
  };
}

export function readSlides(v: unknown): SlidesData {
  const d = isObj(v) ? v : {};
  const layouts = SLIDE_LAYOUTS.map(([l]) => l);
  const slides = (Array.isArray(d.slides) ? d.slides : []).filter(isObj).map(
    (s): Slide => ({
      id: str(s.id) || newKey(),
      layout: layouts.includes(s.layout as SlideLayout) ? (s.layout as SlideLayout) : 'content',
      title: str(s.title),
      body: str(s.body),
      body2: str(s.body2),
      ...(typeof s.image === 'string' && /^[0-9a-f]{64}$/.test(s.image) ? { image: s.image } : {}),
      notes: str(s.notes),
    }),
  );
  return {
    theme: str(d.theme) in SLIDE_THEMES ? (d.theme as SlideTheme) : 'paper',
    aspect: d.aspect === '4:3' ? '4:3' : '16:9',
    slides: slides.length ? slides : [newSlide('title')],
  };
}

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+?)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** A slide's text as HTML: paragraphs and bullet lists. */
export function slideTextHtml(text: string): string {
  const out: string[] = [];
  let list: string[] | null = null;
  const flush = () => {
    if (list) out.push(`<ul>${list.map((l) => `<li>${l}</li>`).join('')}</ul>`);
    list = null;
  };
  for (const raw of text.split('\n')) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(raw);
    if (bullet) {
      list ??= [];
      list.push(inline(bullet[1] as string));
    } else {
      flush();
      if (raw.trim()) out.push(`<p>${inline(raw.trim())}</p>`);
    }
  }
  flush();
  return out.join('');
}

/** One slide's inside, for the editor, presenting and exports alike. */
export function slideInnerHtml(slide: Slide, imageSrc: string | null): string {
  return `<div class="sl-inner">${slideLayout(slide, imageSrc)}</div>`;
}

function slideLayout(slide: Slide, imageSrc: string | null): string {
  const title = slide.title ? `<h2 class="sl-title">${inline(slide.title)}</h2>` : '';
  const pic = imageSrc ? `<img class="sl-image" src="${escapeHtml(imageSrc)}" alt="">` : '';
  switch (slide.layout) {
    case 'title':
      return `<div class="sl-center"><h1 class="sl-title">${inline(slide.title)}</h1><div class="sl-sub">${slideTextHtml(slide.body)}</div>${pic}</div>`;
    case 'section':
      return `<div class="sl-center sl-section"><h1 class="sl-title">${inline(slide.title)}</h1><div class="sl-sub">${slideTextHtml(slide.body)}</div></div>`;
    case 'quote':
      return `<div class="sl-center sl-quote"><blockquote>${slideTextHtml(slide.body)}</blockquote>${slide.title ? `<p class="sl-cite">${inline(slide.title)}</p>` : ''}</div>`;
    case 'two':
      return `${title}<div class="sl-two"><div class="sl-body">${slideTextHtml(slide.body)}</div><div class="sl-body">${pic || slideTextHtml(slide.body2)}</div></div>`;
    case 'image':
      return `${title}<div class="sl-picture">${pic || '<div class="sl-no-image">No picture</div>'}</div>${slide.body ? `<div class="sl-caption">${slideTextHtml(slide.body)}</div>` : ''}`;
    default:
      return `${title}<div class="sl-body">${slideTextHtml(slide.body)}</div>${pic ? `<div class="sl-picture sl-picture-small">${pic}</div>` : ''}`;
  }
}

/** The CSS slides need, scoped under `.sl-deck` (sizes in container units, so a slide scales with its box). */
export const SLIDE_CSS = `
.sl-slide { position: relative; overflow: hidden; box-sizing: border-box; container-type: inline-size; aspect-ratio: 16 / 9; border-radius: 6px; text-align: left; }
.sl-slide.sl-4x3 { aspect-ratio: 4 / 3; }
.sl-inner { position: absolute; inset: 0; box-sizing: border-box; padding: 5cqw 6cqw; display: flex; flex-direction: column; gap: 2cqw; font: 2.6cqw/1.35 system-ui, "Segoe UI", "Noto Sans", sans-serif; }
.sl-inner h1.sl-title { font-size: 6cqw; line-height: 1.1; margin: 0; }
.sl-inner h2.sl-title { font-size: 4.2cqw; line-height: 1.15; margin: 0; color: var(--sl-accent); }
.sl-inner p, .sl-inner ul { margin: 0 0 1cqw; }
.sl-inner ul { padding-left: 4cqw; }
.sl-inner code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 0.9em; }
.sl-center { margin: auto 0; display: flex; flex-direction: column; gap: 2cqw; align-items: center; text-align: center; }
.sl-sub { font-size: 3cqw; opacity: 0.8; }
.sl-section { border-left: 1.2cqw solid var(--sl-accent); padding-left: 4cqw; align-items: flex-start; text-align: left; }
.sl-section h1.sl-title { font-size: 7cqw; }
.sl-quote blockquote { font-size: 4.2cqw; font-style: italic; margin: 0; }
.sl-cite { color: var(--sl-accent); }
.sl-two { display: grid; grid-template-columns: 1fr 1fr; gap: 4cqw; flex: 1; min-height: 0; }
.sl-body { min-height: 0; overflow: hidden; }
.sl-picture { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
.sl-picture img, .sl-two img, .sl-center img { max-width: 100%; max-height: 100%; object-fit: contain; }
.sl-center img { max-height: 24cqw; }
.sl-picture-small { flex: 0 1 30%; }
.sl-caption { text-align: center; font-size: 2.4cqw; opacity: 0.8; }
.sl-no-image { opacity: 0.5; }
`;

export function slideColours(theme: SlideTheme): string {
  const t = SLIDE_THEMES[theme];
  return `background:${t.bg};color:${t.fg};--sl-accent:${t.accent}`;
}

function slidesHtml(deck: SlidesData, image: (id: string) => string | null): string {
  const slides = deck.slides
    .map(
      (s, i) =>
        `<section class="sl-slide${deck.aspect === '4:3' ? ' sl-4x3' : ''}" style="${slideColours(deck.theme)}" aria-label="Slide ${i + 1}">${slideInnerHtml(s, s.image ? image(s.image) : null)}</section>${s.notes ? `<p class="note-slide-notes"><small>Notes: ${escapeHtml(s.notes)}</small></p>` : ''}`,
    )
    .join('');
  return `<figure class="note-slides">${slides}</figure>`;
}

function slidesMarkdown(deck: SlidesData): string {
  return deck.slides
    .map((s) => {
      const lines = [s.title ? `### ${s.title}` : '', s.body, s.layout === 'two' && s.body2 ? s.body2 : '', s.notes ? `> Notes: ${s.notes.replace(/\n/g, ' ')}` : ''].filter(Boolean);
      return lines.join('\n\n');
    })
    .join('\n\n---\n\n');
}

/* --------------------------------------------------------------- audio -- */

export interface AudioMark {
  /** Seconds from the start. */
  readonly t: number;
  readonly text: string;
}

export interface AudioData {
  /** The recording: the id of one of the note's files. */
  readonly file?: string;
  readonly title: string;
  readonly marks: readonly AudioMark[];
  readonly transcript: string;
  readonly duration?: number;
}

export const newAudio = (): AudioData => ({ title: '', marks: [], transcript: '' });

export function readAudio(v: unknown): AudioData {
  const d = isObj(v) ? v : {};
  const marks = (Array.isArray(d.marks) ? d.marks : [])
    .filter(isObj)
    .filter((m) => typeof m.t === 'number' && Number.isFinite(m.t) && m.t >= 0)
    .map((m) => ({ t: m.t as number, text: str(m.text) }))
    .sort((a, b) => a.t - b.t);
  return {
    ...(typeof d.file === 'string' && /^[0-9a-f]{64}$/.test(d.file) ? { file: d.file } : {}),
    title: str(d.title),
    marks,
    transcript: str(d.transcript),
    ...(typeof d.duration === 'number' && Number.isFinite(d.duration) && d.duration > 0 ? { duration: d.duration } : {}),
  };
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function audioHtml(a: AudioData, src: string | null): string {
  const marks = a.marks.length ? `<ol class="note-marks">${a.marks.map((m) => `<li><code>${clock(m.t)}</code> ${escapeHtml(m.text)}</li>`).join('')}</ol>` : '';
  const transcript = a.transcript ? `<blockquote class="note-transcript">${escapeHtml(a.transcript).replace(/\n/g, '<br>')}</blockquote>` : '';
  return `<figure class="note-audio">${a.title ? `<figcaption><strong>${escapeHtml(a.title)}</strong></figcaption>` : ''}${src ? `<audio controls preload="metadata" src="${escapeHtml(src)}"></audio>` : '<p>(No recording yet.)</p>'}${marks}${transcript}</figure>`;
}

function audioMarkdown(a: AudioData, link: string | null): string {
  return [a.title ? `**${a.title}**` : '', link ? `[Recording](${link})` : '', ...a.marks.map((m) => `- \`${clock(m.t)}\` ${m.text}`), a.transcript ? `> ${a.transcript.replace(/\n/g, '\n> ')}` : '']
    .filter(Boolean)
    .join('\n\n');
}

/* ------------------------------------------------------------- shared -- */

export type RichBlock =
  | { readonly id: string; readonly type: 'database'; readonly db: DatabaseData }
  | { readonly id: string; readonly type: 'sheet'; readonly sheet: SheetData }
  | { readonly id: string; readonly type: 'slides'; readonly deck: SlidesData }
  | { readonly id: string; readonly type: 'audio'; readonly audio: AudioData };

export const RICH_TYPES = ['database', 'sheet', 'slides', 'audio'] as const;

export function readRichBlock(id: string, v: Record<string, unknown>): RichBlock | null {
  switch (v.type) {
    case 'database':
      return { id, type: 'database', db: readDatabase(v.db) };
    case 'sheet':
      return { id, type: 'sheet', sheet: readSheet(v.sheet) };
    case 'slides':
      return { id, type: 'slides', deck: readSlides(v.deck) };
    case 'audio':
      return { id, type: 'audio', audio: readAudio(v.audio) };
    default:
      return null;
  }
}

/** The note files a rich block uses. */
export function richFiles(b: RichBlock): string[] {
  if (b.type === 'slides') return b.deck.slides.flatMap((s) => (s.image ? [s.image] : []));
  if (b.type === 'audio') return b.audio.file ? [b.audio.file] : [];
  return [];
}

/** A rich block's words, for search and previews. */
export function richText(b: RichBlock): string {
  switch (b.type) {
    case 'database':
      return [b.db.title, ...b.db.columns.map((c) => c.name), ...b.db.rows.flatMap((r) => b.db.columns.map((c) => cellText(c, r.cells[c.id])))].filter(Boolean).join('\n');
    case 'sheet':
      return Object.keys(b.sheet.cells)
        .map((k) => sheetShown(b.sheet, k))
        .filter(Boolean)
        .join(' ');
    case 'slides':
      return b.deck.slides
        .flatMap((s) => [s.title, s.body, s.body2, s.notes])
        .filter(Boolean)
        .join('\n');
    case 'audio':
      return [b.audio.title, ...b.audio.marks.map((m) => m.text), b.audio.transcript].filter(Boolean).join('\n');
  }
}

export function richHtml(b: RichBlock, href: (id: string) => string | null): string {
  switch (b.type) {
    case 'database':
      return databaseHtml(b.db);
    case 'sheet':
      return sheetHtml(b.sheet);
    case 'slides':
      return slidesHtml(b.deck, href);
    case 'audio':
      return audioHtml(b.audio, b.audio.file ? href(b.audio.file) : null);
  }
}

export function richMarkdown(b: RichBlock, link: (id: string) => string | null): string {
  switch (b.type) {
    case 'database':
      return databaseMarkdown(b.db);
    case 'sheet':
      return sheetMarkdown(b.sheet);
    case 'slides':
      return slidesMarkdown(b.deck);
    case 'audio':
      return audioMarkdown(b.audio, b.audio.file ? link(b.audio.file) : null);
  }
}

export const RICH_CSS = `
figure.note-database table, figure.note-sheet table { width: 100%; }
figure.note-sheet td { min-width: 4em; }
figure.note-slides { display: grid; gap: 1em; }
${SLIDE_CSS}
.note-slide-notes { margin: -0.6em 0 0.4em; color: #59636e; }
.note-marks { padding-left: 1.4em; } .note-marks code { margin-right: 0.5em; }
.note-transcript { white-space: normal; }
`;
