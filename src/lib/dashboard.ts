/**
 * Dashboards over DuckDB: the dashboard file (sources, views, pages of
 * visuals, filters), the SQL each visual asks, and DuckLocal's .dash files
 * read and written, so dashboards move between the two.
 */

/** How a value is summed up; 'expr' is a SQL formula over the group, such as SUM(revenue) / SUM(visitors). */
export type Agg = 'sum' | 'avg' | 'count' | 'countd' | 'min' | 'max' | 'median' | 'none' | 'expr';
export type VisualKind = 'card' | 'table' | 'matrix' | 'bar' | 'column' | 'stacked' | 'line' | 'area' | 'scatter' | 'pie' | 'histogram' | 'heatmap' | 'map' | 'slicer' | 'text';
export type DateBin = 'none' | 'day' | 'week' | 'month' | 'quarter' | 'year';
export type FilterOp = '=' | '!=' | '>' | '<' | '>=' | '<=' | 'contains' | 'in' | 'empty' | 'filled';

export const VISUALS: readonly (readonly [VisualKind, string])[] = [
  ['card', 'Card (one number)'],
  ['column', 'Column chart'],
  ['bar', 'Bar chart'],
  ['stacked', 'Stacked columns'],
  ['line', 'Line chart'],
  ['area', 'Area chart'],
  ['pie', 'Pie / donut'],
  ['scatter', 'Scatter plot'],
  ['histogram', 'Histogram'],
  ['heatmap', 'Heat map'],
  ['map', 'Map'],
  ['table', 'Table'],
  ['matrix', 'Matrix (pivot)'],
  ['slicer', 'Slicer'],
  ['text', 'Text'],
];

export const AGGS: readonly (readonly [Agg, string])[] = [
  ['sum', 'Sum'],
  ['avg', 'Average'],
  ['count', 'Count'],
  ['countd', 'Count of distinct'],
  ['min', 'Smallest'],
  ['max', 'Largest'],
  ['median', 'Median'],
  ['none', 'As is'],
  ['expr', 'Formula (SQL)'],
];

export interface Measure {
  readonly column: string;
  readonly agg: Agg;
  readonly label?: string;
}

export interface VisualFilter {
  readonly column: string;
  readonly op: FilterOp;
  readonly value: string;
}

export interface Visual {
  readonly id: string;
  readonly kind: VisualKind;
  readonly title: string;
  /** Width in twelfths of the page, and height in rows of 60 pixels. */
  readonly width: number;
  readonly height: number;
  /** The table or view it reads; empty for text. */
  readonly source: string;
  /** Built from fields, or written as SQL (its first column is the category, the rest are values). */
  readonly mode: 'fields' | 'sql';
  readonly sql?: string;
  readonly x?: string;
  readonly bin?: DateBin;
  readonly series?: string;
  readonly values: readonly Measure[];
  readonly lat?: string;
  readonly lon?: string;
  readonly filters: readonly VisualFilter[];
  readonly sort?: 'value-desc' | 'value-asc' | 'x-asc' | 'x-desc';
  readonly limit?: number;
  readonly text?: string;
  readonly format?: 'number' | 'currency' | 'percent';
}

export interface DashFilter {
  /** The name SQL refers to it by, as $name. */
  readonly name: string;
  readonly column: string;
  /** A click on a visual, or a box to type in. */
  readonly type: 'click' | 'time' | 'string' | 'number';
  readonly visual?: string;
  readonly multiple?: boolean;
  readonly default?: string;
}

export interface Page {
  readonly id: string;
  readonly name: string;
  readonly visuals: readonly Visual[];
}

export interface Source {
  /** The table's name in SQL. */
  readonly name: string;
  /** The file it came from (to find it again when a dashboard is opened without its data). */
  readonly file: string;
}

export interface Dashboard {
  readonly title: string;
  readonly sources: readonly Source[];
  readonly views: readonly { readonly name: string; readonly sql: string }[];
  readonly filters: readonly DashFilter[];
  readonly pages: readonly Page[];
}

let n = 0;
export const newId = (prefix = 'v') => `${prefix}${Date.now().toString(36)}${(n++).toString(36)}`;

export const emptyDashboard = (): Dashboard => ({ title: 'Dashboard', sources: [], views: [], filters: [], pages: [{ id: newId('p'), name: 'Page 1', visuals: [] }] });

export function newVisual(kind: VisualKind, source: string): Visual {
  return {
    id: newId(),
    kind,
    title: '',
    width: kind === 'card' || kind === 'slicer' ? 3 : kind === 'table' || kind === 'matrix' || kind === 'map' ? 12 : 6,
    height: kind === 'card' ? 2 : kind === 'slicer' ? 3 : 5,
    source: kind === 'text' ? '' : source,
    mode: 'fields',
    values: [],
    filters: [],
    ...(kind === 'text' ? { text: 'Write notes here. **Markdown** works.' } : {}),
  };
}

/* ------------------------------------------------------------ reading -- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const KINDS = new Set(VISUALS.map(([k]) => k));
const AGG_SET = new Set(AGGS.map(([a]) => a));
const OPS = new Set<FilterOp>(['=', '!=', '>', '<', '>=', '<=', 'contains', 'in', 'empty', 'filled']);
const BINS = new Set<DateBin>(['none', 'day', 'week', 'month', 'quarter', 'year']);

function readVisual(v: Record<string, unknown>): Visual | null {
  if (!KINDS.has(v.kind as VisualKind)) return null;
  const clampInt = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d);
  return {
    id: str(v.id) || newId(),
    kind: v.kind as VisualKind,
    title: str(v.title),
    width: clampInt(v.width, 1, 12, 6),
    height: clampInt(v.height, 1, 20, 5),
    source: str(v.source),
    mode: v.mode === 'sql' ? 'sql' : 'fields',
    ...(typeof v.sql === 'string' ? { sql: v.sql } : {}),
    ...(typeof v.x === 'string' && v.x ? { x: v.x } : {}),
    ...(BINS.has(v.bin as DateBin) ? { bin: v.bin as DateBin } : {}),
    ...(typeof v.series === 'string' && v.series ? { series: v.series } : {}),
    values: (Array.isArray(v.values) ? v.values : [])
      .filter(isObj)
      .flatMap((m) =>
        typeof m.column === 'string' ? [{ column: m.column, agg: AGG_SET.has(m.agg as Agg) ? (m.agg as Agg) : 'sum', ...(typeof m.label === 'string' && m.label ? { label: m.label } : {}) }] : [],
      ),
    ...(typeof v.lat === 'string' && v.lat ? { lat: v.lat } : {}),
    ...(typeof v.lon === 'string' && v.lon ? { lon: v.lon } : {}),
    filters: (Array.isArray(v.filters) ? v.filters : [])
      .filter(isObj)
      .flatMap((f) => (typeof f.column === 'string' && OPS.has(f.op as FilterOp) ? [{ column: f.column, op: f.op as FilterOp, value: str(f.value) }] : [])),
    ...(['value-desc', 'value-asc', 'x-asc', 'x-desc'].includes(str(v.sort)) ? { sort: v.sort as Visual['sort'] } : {}),
    ...(typeof v.limit === 'number' && v.limit > 0 ? { limit: Math.min(100_000, Math.round(v.limit)) } : {}),
    ...(typeof v.text === 'string' ? { text: v.text } : {}),
    ...(['number', 'currency', 'percent'].includes(str(v.format)) ? { format: v.format as Visual['format'] } : {}),
  };
}

export function readDashboard(v: unknown): Dashboard {
  if (!isObj(v)) throw new Error('This is not a Benchtop dashboard.');
  const pages = (Array.isArray(v.pages) ? v.pages : []).filter(isObj).map((p) => ({
    id: str(p.id) || newId('p'),
    name: str(p.name, 'Page'),
    visuals: (Array.isArray(p.visuals) ? p.visuals : []).filter(isObj).flatMap((x) => {
      const r = readVisual(x);
      return r ? [r] : [];
    }),
  }));
  return {
    title: str(v.title, 'Dashboard'),
    sources: (Array.isArray(v.sources) ? v.sources : []).filter(isObj).flatMap((s) => (typeof s.name === 'string' ? [{ name: s.name, file: str(s.file) }] : [])),
    views: (Array.isArray(v.views) ? v.views : []).filter(isObj).flatMap((s) => (typeof s.name === 'string' && typeof s.sql === 'string' ? [{ name: s.name, sql: s.sql }] : [])),
    filters: (Array.isArray(v.filters) ? v.filters : []).filter(isObj).flatMap((f) =>
      typeof f.name === 'string' && typeof f.column === 'string' && ['click', 'time', 'string', 'number'].includes(str(f.type))
        ? [
            {
              name: f.name,
              column: f.column,
              type: f.type as DashFilter['type'],
              ...(typeof f.visual === 'string' ? { visual: f.visual } : {}),
              ...(f.multiple === true ? { multiple: true } : {}),
              ...(typeof f.default === 'string' ? { default: f.default } : {}),
            },
          ]
        : [],
    ),
    pages: pages.length ? pages : [{ id: newId('p'), name: 'Page 1', visuals: [] }],
  };
}

/* ---------------------------------------------------------------- SQL -- */

export const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
export const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;

function valueLiteral(text: string): string {
  return /^-?\d+(\.\d+)?$/.test(text.trim()) ? text.trim() : literal(text);
}

export function filterSql(f: VisualFilter): string {
  const col = ident(f.column);
  switch (f.op) {
    case 'empty':
      return `(${col} IS NULL OR CAST(${col} AS VARCHAR) = '')`;
    case 'filled':
      return `(${col} IS NOT NULL AND CAST(${col} AS VARCHAR) <> '')`;
    case 'contains':
      return `CAST(${col} AS VARCHAR) ILIKE ${literal(`%${f.value.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)} ESCAPE '\\'`;
    case 'in': {
      const list = f.value
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      return list.length ? `CAST(${col} AS VARCHAR) IN (${list.map(literal).join(', ')})` : 'FALSE';
    }
    default:
      return `${col} ${f.op} ${valueLiteral(f.value)}`;
  }
}

/** A page selection (from slicers and clicks): each column keeps the values chosen. */
export type Selection = ReadonlyMap<string, readonly string[]>;

export function selectionSql(selection: Selection, columns: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [column, values] of selection) {
    if (!columns.has(column) || !values.length) continue;
    out.push(values.length === 1 ? `CAST(${ident(column)} AS VARCHAR) = ${literal(values[0] as string)}` : `CAST(${ident(column)} AS VARCHAR) IN (${values.map(literal).join(', ')})`);
  }
  return out;
}

/** A value row by row: a column, or a formula's SQL. */
const valueSql = (m: Measure) => (m.agg === 'expr' ? `(${m.column || 'NULL'})` : ident(m.column));

function measureSql(m: Measure): string {
  const col = ident(m.column);
  switch (m.agg) {
    case 'expr':
      return valueSql(m);
    case 'count':
      return m.column === '*' ? 'COUNT(*)' : `COUNT(${col})`;
    case 'countd':
      return `COUNT(DISTINCT ${col})`;
    case 'avg':
      return `AVG(${col})`;
    case 'median':
      return `MEDIAN(${col})`;
    case 'none':
      return col;
    default:
      return `${m.agg.toUpperCase()}(${col})`;
  }
}

export const measureName = (m: Measure) =>
  m.label || (m.agg === 'none' || m.agg === 'expr' ? m.column : m.agg === 'count' && m.column === '*' ? 'Rows' : `${AGGS.find(([a]) => a === m.agg)?.[1]} of ${m.column}`);

function dimSql(column: string, bin: DateBin | undefined): string {
  return bin && bin !== 'none' ? `CAST(date_trunc('${bin}', ${ident(column)}) AS DATE)` : ident(column);
}

/**
 * The SQL a visual built from fields asks: x (and series) grouped, the values
 * aggregated, filtered by the visual's own filters and the page's selection.
 * Columns come back as x, s (when there is a series) and v0, v1, …
 */
export function visualSql(v: Visual, selection: Selection, columns: ReadonlySet<string>, skipSelectionOn?: string): string {
  const where = [
    ...v.filters.filter((f) => columns.has(f.column)).map(filterSql),
    ...selectionSql(skipSelectionOn ? new Map([...selection].filter(([c]) => c !== skipSelectionOn)) : selection, columns),
  ];
  const from = `FROM ${ident(v.source)}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
  const values = v.values.length ? v.values : [{ column: '*', agg: 'count' as Agg }];
  const limit = (fallback: number) => ` LIMIT ${Math.min(100_000, v.limit ?? fallback)}`;
  switch (v.kind) {
    case 'card':
      return `SELECT ${values.map((m, i) => `${measureSql(m.agg === 'none' ? { ...m, agg: 'sum' } : m)} AS v${i}`).join(', ')} ${from}`;
    case 'table': {
      if (!v.x && v.values.every((m) => m.agg === 'none')) {
        const cols = v.values.map((m) => m.column).filter(Boolean);
        return `SELECT ${cols.length ? cols.map(ident).join(', ') : '*'} ${from}${limit(1000)}`;
      }
      break;
    }
    case 'scatter': {
      const y = values[0] as Measure;
      if (!v.x) return `SELECT NULL AS x, NULL AS v0 WHERE FALSE`;
      return `SELECT ${ident(v.x)} AS x${v.series ? `, CAST(${ident(v.series)} AS VARCHAR) AS s` : ''}, ${y.column === '*' ? ident(v.x) : valueSql(y)} AS v0 ${from}${limit(5000)}`;
    }
    case 'histogram': {
      const col = v.x ?? values[0]?.column;
      return col && col !== '*' ? `SELECT ${ident(col)} AS x ${from}${limit(100_000)}` : `SELECT NULL AS x WHERE FALSE`;
    }
    case 'map': {
      if (v.lat && v.lon) {
        const m = v.values[0];
        const head = `SELECT ${ident(v.lat)} AS lat, ${ident(v.lon)} AS lon${v.x ? `, CAST(${ident(v.x)} AS VARCHAR) AS label` : ''}`;
        // With a value to add up, each place is one point sized by its total.
        if (m && m.agg !== 'none') return `${head}, ${measureSql(m)} AS v0 ${from} GROUP BY ALL${limit(20_000)}`;
        return `${head}${m && m.column !== '*' ? `, ${valueSql(m)} AS v0` : ''} ${from}${limit(20_000)}`;
      }
      if (!v.x) return `SELECT NULL AS x, NULL AS v0 WHERE FALSE`;
      break;
    }
    case 'slicer':
      return v.x ? `SELECT DISTINCT CAST(${dimSql(v.x, v.bin)} AS VARCHAR) AS x ${from} ORDER BY 1${limit(500)}` : `SELECT NULL AS x WHERE FALSE`;
    case 'text':
      return '';
  }
  if (!v.x) return `SELECT ${values.map((m, i) => `${measureSql(m)} AS v${i}`).join(', ')} ${from}`;
  const x = dimSql(v.x, v.bin);
  const series = v.series && ['stacked', 'line', 'area', 'column', 'bar', 'heatmap', 'matrix'].includes(v.kind) ? `CAST(${ident(v.series)} AS VARCHAR)` : null;
  const order =
    v.sort === 'value-desc'
      ? 'ORDER BY v0 DESC NULLS LAST'
      : v.sort === 'value-asc'
        ? 'ORDER BY v0 ASC NULLS LAST'
        : v.sort === 'x-desc'
          ? 'ORDER BY x DESC'
          : ['line', 'area'].includes(v.kind) || (v.bin && v.bin !== 'none')
            ? 'ORDER BY x'
            : v.sort === 'x-asc'
              ? 'ORDER BY x'
              : 'ORDER BY v0 DESC NULLS LAST';
  return `SELECT ${x} AS x${series ? `, ${series} AS s` : ''}, ${values.map((m, i) => `${measureSql(m.agg === 'none' ? { ...m, agg: 'sum' } : m)} AS v${i}`).join(', ')} ${from} GROUP BY ALL ${order}${limit(series ? 5000 : 500)}`;
}

/** SQL with its $filters filled in: TRUE when a filter is not set, else its condition. */
export function withFilters(sql: string, filters: readonly DashFilter[], values: ReadonlyMap<string, readonly string[]>): string {
  // Strings, quoted names and comments keep any $ in them.
  return sql.replace(/('(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\$\$[\s\S]*?\$\$)|\$([A-Za-z_]\w*)/g, (whole, kept: string | undefined, name: string | undefined) => {
    if (kept || !name) return whole;
    const f = filters.find((x) => x.name === name);
    const chosen = f ? (values.get(f.name) ?? (f.default ? [f.default] : [])) : [];
    if (!f || !chosen.length) return 'TRUE';
    const col = ident(f.column);
    if (f.type === 'time') return timeCondition(col, chosen[0] as string);
    if (f.type === 'string') return `CAST(${col} AS VARCHAR) ILIKE ${literal(`%${chosen[0]}%`)}`;
    if (f.type === 'number') return Number.isFinite(Number(chosen[0])) ? `${col} = ${Number(chosen[0])}` : 'TRUE';
    return chosen.length === 1 ? `CAST(${col} AS VARCHAR) = ${literal(chosen[0] as string)}` : `CAST(${col} AS VARCHAR) IN (${chosen.map(literal).join(', ')})`;
  });
}

/** "last 30 days", "last 12 months", "this year", "2026-01-01..2026-03-31" as a condition. */
export function timeCondition(col: string, text: string): string {
  const t = text.trim().toLowerCase();
  const last = /^last\s+(\d+)\s+(day|week|month|year)s?$/.exec(t);
  if (last) return `${col} >= CURRENT_DATE - INTERVAL ${Number(last[1])} ${(last[2] as string).toUpperCase()}`;
  if (t === 'today') return `CAST(${col} AS DATE) = CURRENT_DATE`;
  if (t === 'this month') return `date_trunc('month', ${col}) = date_trunc('month', CURRENT_DATE)`;
  if (t === 'this year') return `date_trunc('year', ${col}) = date_trunc('year', CURRENT_DATE)`;
  const range = /^(\d{4}-\d{2}-\d{2})\s*\.\.\s*(\d{4}-\d{2}-\d{2})$/.exec(t);
  if (range) return `${col} BETWEEN DATE ${literal(range[1] as string)} AND DATE ${literal(range[2] as string)}`;
  return 'TRUE';
}

/* ----------------------------------------------------- DuckLocal .dash -- */

interface Block {
  readonly type: string;
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
}

/** The blocks of a DuckLocal .dash file: type "name" { key = value … }, with heredocs and comments. */
export function parseDash(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let current: { type: string; name: string; attrs: Record<string, string> } | null = null;
  const unquote = (v: string) => {
    const t = v.trim();
    if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    return t;
  };
  const stripComment = (line: string) => {
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && line[i - 1] !== '\\') quoted = !quoted;
      if (c === '#' && !quoted) return line.slice(0, i);
    }
    return line;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = stripComment(lines[i] as string).trim();
    if (!line) continue;
    if (!current) {
      const m = /^([a-z_]+)\s+"([^"]*)"\s*\{\s*(\})?$/.exec(line);
      if (!m) throw new Error(`Line ${i + 1} of the .dash file: expected a block such as plot "name" {.`);
      current = { type: m[1] as string, name: m[2] as string, attrs: {} };
      if (m[3]) {
        blocks.push(current);
        current = null;
      }
      continue;
    }
    if (line === '}') {
      blocks.push(current);
      current = null;
      continue;
    }
    const kv = /^([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`Line ${i + 1} of the .dash file: expected key = value.`);
    const key = kv[1] as string;
    const value = kv[2] as string;
    const heredoc = /^<<\s*([A-Za-z_]\w*)\s*$/.exec(value);
    if (heredoc) {
      const end = heredoc[1] as string;
      const body: string[] = [];
      let j = i + 1;
      for (; j < lines.length && (lines[j] as string).trim() !== end; j++) body.push(lines[j] as string);
      const indent = ((lines[j] ?? '').match(/^\s*/) ?? [''])[0].length;
      current.attrs[key] = body.map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length))).join('\n');
      i = j;
    } else current.attrs[key] = unquote(value);
  }
  if (current) throw new Error(`The block ${current.type} "${current.name}" is not closed with }.`);
  return blocks;
}

const PLOT_KINDS: Record<string, VisualKind> = {
  line: 'line',
  bar: 'column',
  stacked_bar: 'stacked',
  area: 'area',
  scatter: 'scatter',
  pie: 'pie',
  heatmap: 'heatmap',
  histogram: 'histogram',
  map: 'map',
  timeline: 'line',
  table: 'table',
  card: 'card',
  text: 'text',
};

/** A DuckLocal .dash file as a dashboard; its sources are the files to load, by name. */
export function fromDash(text: string, title = 'Dashboard'): Dashboard {
  const blocks = parseDash(text);
  const queries = new Map(blocks.filter((b) => b.type === 'query').map((b) => [b.name, b.attrs.sql ?? '']));
  const visuals: Visual[] = [];
  const idOf = new Map<string, string>();
  for (const b of blocks.filter((x) => x.type === 'plot')) {
    const kind = PLOT_KINDS[b.attrs.type ?? ''] ?? 'table';
    const queryName = (b.attrs.query ?? '').replace(/^query\./, '');
    const id = newId();
    idOf.set(b.name, id);
    const sql = queries.get(queryName) ?? '';
    // The query's columns are renamed to what the visual reads: x, s and v0.
    const wrapped = sql && kind !== 'text' ? wrapQuery(sql, b.attrs, kind) : '';
    visuals.push({
      id,
      kind,
      title: b.attrs.title ?? b.name,
      width: Math.max(1, Math.min(12, Number(b.attrs.width) || (kind === 'card' ? 3 : 12))),
      height: Math.max(1, Math.min(20, Math.round(((Number(b.attrs.height) || 10) * 30) / 60))),
      source: '',
      mode: kind === 'text' ? 'fields' : 'sql',
      ...(wrapped ? { sql: wrapped } : {}),
      values: [],
      filters: [],
      ...(kind === 'text' ? { text: [b.attrs.description, b.attrs.text].filter(Boolean).join('\n\n') } : {}),
      ...(b.attrs.lat ? { lat: b.attrs.lat } : {}),
      ...(b.attrs.lng ? { lon: b.attrs.lng } : {}),
    });
  }
  const filters: DashFilter[] = blocks
    .filter((b) => b.type === 'filter')
    .map((b) => {
      const plot = (b.attrs.plot ?? '').replace(/^plot\./, '');
      const plotBlock = blocks.find((x) => x.type === 'plot' && x.name === plot);
      const type = b.attrs.type === 'time' || b.attrs.type === 'string' || b.attrs.type === 'number' ? b.attrs.type : 'click';
      return {
        name: b.name,
        column: b.attrs.column ?? plotBlock?.attrs.x ?? '',
        type,
        ...(plot ? { visual: idOf.get(plot) ?? '' } : {}),
        ...(b.attrs.multiple === 'true' ? { multiple: true } : {}),
        ...(b.attrs.default ? { default: b.attrs.default } : {}),
      };
    });
  return {
    title,
    sources: blocks.filter((b) => b.type === 'source').map((b) => ({ name: b.name, file: b.attrs.path ?? '' })),
    views: blocks.filter((b) => b.type === 'view').map((b) => ({ name: b.name, sql: b.attrs.sql ?? '' })),
    filters,
    pages: [{ id: newId('p'), name: 'Page 1', visuals }],
  };
}

function wrapQuery(sql: string, attrs: Readonly<Record<string, string>>, kind: VisualKind): string {
  const inner = sql.trim().replace(/;\s*$/, '');
  if (kind === 'table') return inner;
  if (kind === 'card') return attrs.value ? `SELECT ${ident(attrs.value)} AS v0 FROM (${inner}) AS q` : inner;
  if (kind === 'map') {
    const lat = attrs.lat || 'lat';
    const lng = attrs.lng || 'lng';
    return `SELECT ${ident(lat)} AS lat, ${ident(lng)} AS lon${attrs.size ? `, ${ident(attrs.size)} AS v0` : ''} FROM (${inner}) AS q`;
  }
  if (kind === 'histogram') return `SELECT ${ident(attrs.x || attrs.y || 'x')} AS x FROM (${inner}) AS q`;
  const x = attrs.x ? ident(attrs.x) : 'NULL';
  const y = attrs.y ? ident(attrs.y) : 'NULL';
  const s = attrs.series ? `, CAST(${ident(attrs.series)} AS VARCHAR) AS s` : '';
  return `SELECT ${x} AS x${s}, ${y} AS v0 FROM (${inner}) AS q`;
}

const KIND_TO_DASH: Partial<Record<VisualKind, string>> = {
  line: 'line',
  column: 'bar',
  bar: 'bar',
  stacked: 'stacked_bar',
  area: 'area',
  scatter: 'scatter',
  pie: 'pie',
  heatmap: 'heatmap',
  histogram: 'histogram',
  map: 'map',
  table: 'table',
  matrix: 'table',
  card: 'card',
  text: 'text',
};

const dashName = (text: string, used: Set<string>) => {
  let base =
    text
      .replace(/\W+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase() || 'item';
  if (/^\d/.test(base)) base = `n_${base}`;
  let name = base;
  for (let i = 2; used.has(name); i++) name = `${base}_${i}`;
  used.add(name);
  return name;
};

const heredoc = (sql: string) =>
  `<<SQL\n${sql
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n')}\n    SQL`;

/** A dashboard as a DuckLocal .dash file (each visual's SQL becomes a query, and the visual a plot). */
export function toDash(d: Dashboard, sqlOf: (v: Visual) => string): string {
  const out: string[] = [`# Written by Benchtop's Data Dashboards from "${d.title.replace(/"/g, "'")}"`, ''];
  for (const s of d.sources) out.push(`source "${s.name}" {`, `  path = "${(s.file || `${s.name}.parquet`).replace(/"/g, '\\"')}"`, '}', '');
  for (const v of d.views) out.push(`view "${v.name}" {`, `  sql = ${heredoc(v.sql)}`, '}', '');
  const used = new Set<string>();
  for (const page of d.pages)
    for (const v of page.visuals) {
      const kind = KIND_TO_DASH[v.kind];
      if (!kind) continue;
      const name = dashName(v.title || `${v.kind} ${v.id}`, used);
      if (kind !== 'text') out.push(`query "${name}" {`, `  sql = ${heredoc(sqlOf(v))}`, '}', '');
      out.push(`plot "${name}" {`, `  type = "${kind}"`);
      if (kind !== 'text') out.push(`  query = query.${name}`);
      if (v.title) out.push(`  title = "${v.title.replace(/"/g, "'")}"`);
      if (['line', 'bar', 'stacked_bar', 'area', 'scatter', 'heatmap'].includes(kind)) out.push('  x = x', '  y = v0', ...(v.series ? ['  series = s'] : []));
      if (kind === 'pie') out.push('  x = x', '  y = v0');
      if (kind === 'card') out.push('  value = v0');
      if (kind === 'histogram') out.push('  x = x');
      if (kind === 'map') out.push('  lat = lat', '  lng = lon');
      if (kind === 'text') out.push(`  text = ${heredoc(v.text ?? '')}`);
      out.push(`  width = ${v.width}`, `  height = ${v.height * 2}`, '}', '');
    }
  return `${out.join('\n').trimEnd()}\n`;
}
