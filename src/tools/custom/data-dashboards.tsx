/**
 * Data Dashboards: a Power BI-style report builder on DuckDB, in the app and
 * offline.  Load CSV, Excel, JSON, Parquet, Arrow and SQLite files (or a
 * folder of them), shape them with SQL views, and build pages of cards,
 * charts, tables, pivot matrices, maps, slicers and text from fields or SQL.
 * Clicking a bar, slice or country filters the rest of the page.  Saves
 * dashboards with their data (.bdash), and reads and writes DuckLocal's .dash.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { categoryText, chartSvg, formatValue, mapSvg, type Row } from '../../lib/dash-chart';
import {
  AGGS,
  type Agg,
  type Dashboard,
  type DateBin,
  emptyDashboard,
  fromDash,
  ident,
  literal,
  measureName,
  newId,
  newVisual,
  type Page,
  readDashboard,
  type Selection,
  toDash,
  VISUALS,
  type Visual,
  type VisualFilter,
  type VisualKind,
  visualSql,
  withFilters,
} from '../../lib/dashboard';
import { allRows, displayValue, type Engine, insertArrowIpc, insertColumns, insertCsv, loadDuck, runQuery } from '../../lib/duck';
import { errorMessage } from '../../lib/errors';
import { renderMarkdown } from '../../lib/markdown-doc';
import { readTableFile, TABLE_ACCEPT } from '../../lib/table-files';
import { tableName } from '../../lib/tabular';
import { htmlToPdf, isDesktop, pickFiles, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { printDocument } from '../../ui/print';
import { sanitizeHtml } from '../../ui/sanitize';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';

interface ColumnInfo {
  readonly name: string;
  readonly type: string;
}

type Schema = ReadonlyMap<string, readonly ColumnInfo[]>;

const isNumeric = (t: string) => /INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC|HUGEINT/i.test(t);
const isDate = (t: string) => /DATE|TIME/i.test(t);

async function describe(e: Engine, name: string): Promise<ColumnInfo[]> {
  const r = await runQuery(e, `DESCRIBE ${ident(name)}`, 10_000);
  return r.rows.map((row) => ({ name: String(row[0]), type: String(row[1]) }));
}

async function loadFileInto(e: Engine, file: File, taken: Set<string>, wanted?: string): Promise<string[]> {
  const sources = await readTableFile(file.name, new Uint8Array(await file.arrayBuffer()));
  const made: string[] = [];
  for (const source of sources) {
    const name = wanted && sources.length === 1 ? wanted : tableName(source.name, taken);
    taken.add(name);
    if (source.kind === 'csv') await insertCsv(e, name, file.name, source.bytes);
    else if (source.kind === 'columns') await insertColumns(e, name, source.columns);
    else await insertArrowIpc(e, name, source.bytes);
    made.push(name);
  }
  return made;
}

/* ------------------------------------------------------------ sample -- */

const CITIES: readonly (readonly [string, string, number, number])[] = [
  ['Bengaluru', 'South', 12.97, 77.59],
  ['Delhi', 'North', 28.61, 77.21],
  ['Mumbai', 'West', 19.08, 72.88],
  ['Kolkata', 'East', 22.57, 88.36],
  ['Chennai', 'South', 13.08, 80.27],
  ['Guwahati', 'East', 26.14, 91.74],
  ['Hyderabad', 'South', 17.39, 78.49],
  ['Pune', 'West', 18.52, 73.86],
  ['Jaipur', 'North', 26.91, 75.79],
  ['Bhopal', 'North', 23.26, 77.41],
];

/** A made-up year of museum sales, to try the tool with. */
function sampleRows(): Record<string, unknown>[] {
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const kinds = ['Tickets', 'Workshops', 'Shop', 'Café', 'Planetarium'];
  const channels = ['Counter', 'Online', 'School groups'];
  const rows: Record<string, unknown>[] = [];
  for (let d = 0; d < 365; d += 3) {
    const date = new Date(Date.UTC(2026, 0, 1 + d));
    for (const [city, region, lat, lon] of CITIES) {
      if (rand() < 0.45) continue;
      const kind = kinds[Math.floor(rand() * kinds.length)] as string;
      const channel = channels[Math.floor(rand() * channels.length)] as string;
      const visitors = Math.round(20 + rand() * 180 * (region === 'South' ? 1.3 : 1));
      const price = { Tickets: 80, Workshops: 350, Shop: 220, Café: 120, Planetarium: 150 }[kind] as number;
      rows.push({ date: date.toISOString().slice(0, 10), city, region, lat, lon, category: kind, channel, visitors, revenue: Math.round(visitors * price * (0.8 + rand() * 0.4)) });
    }
  }
  return rows;
}

function sampleDashboard(table: string): Dashboard {
  const v = (kind: VisualKind, patch: Partial<Visual>): Visual => ({ ...newVisual(kind, table), ...patch });
  return {
    ...emptyDashboard(),
    title: 'Museum sales 2026',
    sources: [{ name: table, file: `${table}.csv` }],
    pages: [
      {
        id: newId('p'),
        name: 'Overview',
        visuals: [
          v('card', { title: 'Revenue', values: [{ column: 'revenue', agg: 'sum' }], format: 'currency' }),
          v('card', { title: 'Visitors', values: [{ column: 'visitors', agg: 'sum' }] }),
          v('card', { title: 'Revenue per visitor', values: [{ column: 'SUM(revenue) / SUM(visitors)', agg: 'expr' }], format: 'currency' }),
          v('slicer', { title: 'Region', x: 'region' }),
          v('column', { title: 'Revenue by category', x: 'category', values: [{ column: 'revenue', agg: 'sum' }], format: 'currency' }),
          v('pie', { title: 'Visitors by channel', x: 'channel', values: [{ column: 'visitors', agg: 'sum' }] }),
          v('line', { title: 'Revenue by month', x: 'date', bin: 'month', series: 'channel', values: [{ column: 'revenue', agg: 'sum' }], width: 12, format: 'currency' }),
          v('map', { title: 'Cities', lat: 'lat', lon: 'lon', x: 'city', values: [{ column: 'revenue', agg: 'sum' }], width: 6, height: 6 }),
          v('table', {
            title: 'Cities by revenue',
            x: 'city',
            values: [
              { column: 'visitors', agg: 'sum' },
              { column: 'revenue', agg: 'sum' },
            ],
            sort: 'value-desc',
            width: 6,
            height: 6,
          }),
        ],
      },
    ],
  };
}

/* ------------------------------------------------------------- visuals -- */

interface Result {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

function toRows(r: Result): Row[] {
  const xi = r.columns.indexOf('x');
  const si = r.columns.indexOf('s');
  const vis = r.columns.map((c, i) => (/^v\d+$/.test(c) ? i : -1)).filter((i) => i >= 0);
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  if (xi < 0 && !vis.length && r.columns.length >= 2) return r.rows.map((row) => ({ x: row[0], v: row.slice(1).map(num) }));
  return r.rows.map((row) => ({ x: xi >= 0 ? row[xi] : null, ...(si >= 0 ? { s: categoryText(row[si]) } : {}), v: vis.map((i) => num(row[i])) }));
}

function useWidth<T extends HTMLElement>(): [preact.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(400);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(120, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

interface ViewProps {
  readonly visual: Visual;
  readonly engine: Engine | null;
  readonly sql: string;
  /** Changes when data is added or replaced, so the visual asks again. */
  readonly data: number;
  readonly selected: ReadonlySet<string>;
  readonly onPick: (value: string) => void;
  readonly slicerValues: readonly string[];
  readonly onSlicer: (values: string[]) => void;
}

function VisualBody({ visual: v, engine, sql, data, selected, onPick, slicerValues, onSlicer }: ViewProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [mapHtml, setMapHtml] = useState('');
  const height = v.height * 60 - 44;

  useEffect(() => {
    if (!engine || !sql || v.kind === 'text') return;
    let live = true;
    runQuery(engine, sql, v.kind === 'scatter' || v.kind === 'map' || v.kind === 'histogram' ? 100_000 : 5000).then(
      (r) => {
        if (!live) return;
        setResult({ columns: r.columns.map((c) => c.name), rows: r.rows });
        setError('');
      },
      (e: unknown) => {
        if (!live) return;
        setError(errorMessage(e));
        setResult(null);
      },
    );
    return () => {
      live = false;
    };
  }, [engine, sql, data, v.kind]);

  useEffect(() => {
    if (v.kind !== 'map' || !result) return;
    let live = true;
    const latI = result.columns.indexOf('lat');
    const lonI = result.columns.indexOf('lon');
    const labelI = result.columns.indexOf('label');
    const valueI = result.columns.indexOf('v0');
    const input =
      latI >= 0 && lonI >= 0
        ? {
            points: result.rows.flatMap((r) =>
              Number.isFinite(Number(r[latI])) && Number.isFinite(Number(r[lonI]))
                ? [{ lat: Number(r[latI]), lon: Number(r[lonI]), ...(labelI >= 0 ? { label: String(r[labelI]) } : {}), ...(valueI >= 0 ? { value: Number(r[valueI]) } : {}) }]
                : [],
            ),
          }
        : { regions: toRows(result) };
    void mapSvg(input, { width, height, format: v.format, selected, label: v.title || 'Map' }).then((svg) => live && setMapHtml(svg));
    return () => {
      live = false;
    };
  }, [result, width, height, selected]);

  if (v.kind === 'text') return <div class="dd-text" dangerouslySetInnerHTML={{ __html: sanitizeHtml(renderMarkdown(v.text ?? '')) }} />;
  if (error) return <p class="dd-error">{error}</p>;
  if (!result) return <div ref={ref} class="dd-wait" aria-busy="true" />;

  const click = (e: MouseEvent) => {
    const el = (e.target as Element).closest('[data-x]');
    const x = el?.getAttribute('data-x');
    if (x) onPick(x);
  };

  switch (v.kind) {
    case 'card': {
      const row = result.rows[0] ?? [];
      return (
        <div ref={ref} class="dd-card">
          {(result.columns.length ? result.columns : ['v0']).map((c, i) => (
            <div key={c}>
              <strong class="dd-big">{formatValue(typeof row[i] === 'bigint' ? Number(row[i]) : (row[i] as number), v.format)}</strong>
              {result.columns.length > 1 && <span class="tone-muted">{v.values[i] ? measureName(v.values[i]) : c}</span>}
            </div>
          ))}
        </div>
      );
    }
    case 'table':
    case 'matrix': {
      if (v.kind === 'matrix' && result.columns.includes('s')) {
        const rows = toRows(result);
        const xs = [...new Set(rows.map((r) => categoryText(r.x)))];
        const ss = [...new Set(rows.map((r) => r.s ?? ''))].slice(0, 40);
        const cell = new Map(rows.map((r) => [`${categoryText(r.x)}\u0000${r.s}`, r.v[0]]));
        return (
          <div ref={ref} class="dd-table-wrap">
            <table class="dd-table">
              <thead>
                <tr>
                  <th scope="col">{v.x}</th>
                  {ss.map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                {xs.map((x) => (
                  <tr key={x} class={selected.has(x) ? 'is-picked' : ''} onClick={() => onPick(x)}>
                    <th scope="row">{x}</th>
                    {ss.map((s) => (
                      <td key={s}>{formatValue(cell.get(`${x}\u0000${s}`) ?? null, v.format)}</td>
                    ))}
                    <td>
                      {formatValue(
                        ss.reduce((sum, s) => sum + (cell.get(`${x}\u0000${s}`) ?? 0), 0),
                        v.format,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      const xi = result.columns.indexOf('x');
      return (
        <div ref={ref} class="dd-table-wrap">
          <table class="dd-table">
            <thead>
              <tr>
                {result.columns.map((c, i) => (
                  <th key={c} scope="col">
                    {c === 'x' ? (v.x ?? 'x') : /^v\d+$/.test(c) && v.mode === 'fields' && v.values[Number(c.slice(1))] ? measureName(v.values[Number(c.slice(1))] as never) : c}
                    {i === 0 ? '' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.slice(0, 1000).map((row, r) => (
                <tr key={r} class={xi >= 0 && selected.has(categoryText(row[xi])) ? 'is-picked' : ''} onClick={() => xi >= 0 && onPick(categoryText(row[xi]))}>
                  {row.map((cell, i) => (
                    <td key={i} class={typeof cell === 'number' || typeof cell === 'bigint' ? 'is-num' : ''}>
                      {typeof cell === 'number' && /^v\d+$/.test(result.columns[i] ?? '') ? formatValue(cell, v.format) : displayValue(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'slicer': {
      const values = result.rows.map((r) => (r[0] === null ? '' : String(r[0])));
      return (
        <div ref={ref} class="dd-slicer" role="group" aria-label={v.title || v.x}>
          {values.length > 12 ? (
            <select class="input" multiple size={Math.max(3, v.height * 2)} aria-label={v.title || v.x} onChange={(e) => onSlicer([...e.currentTarget.selectedOptions].map((o) => o.value))}>
              {values.map((x) => (
                <option key={x} value={x} selected={slicerValues.includes(x)}>
                  {x || '(blank)'}
                </option>
              ))}
            </select>
          ) : (
            values.map((x) => (
              <label key={x} class="dd-check">
                <input type="checkbox" checked={slicerValues.includes(x)} onChange={(e) => onSlicer(e.currentTarget.checked ? [...slicerValues, x] : slicerValues.filter((y) => y !== x))} />{' '}
                {x || '(blank)'}
              </label>
            ))
          )}
          {slicerValues.length > 0 && (
            <button type="button" class="link-button" onClick={() => onSlicer([])}>
              Clear
            </button>
          )}
        </div>
      );
    }
    case 'map':
      return (
        <div ref={ref} class="dd-chart" onClick={click} onKeyDown={() => undefined} role="presentation">
          <div dangerouslySetInnerHTML={{ __html: mapHtml }} />
        </div>
      );
    default: {
      const svg = chartSvg(toRows(result), {
        kind: v.kind as 'column',
        width,
        height,
        valueNames: v.mode === 'fields' ? v.values.map(measureName) : result.columns.filter((c) => /^v\d+$/.test(c)),
        format: v.format,
        selected,
        label: v.title || v.kind,
      });
      return (
        <div ref={ref} class="dd-chart" onClick={click} onKeyDown={() => undefined} role="presentation">
          <div dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
      );
    }
  }
}

/* -------------------------------------------------------------- editor -- */

function Editor({ visual: v, schema, sources, update, close }: { visual: Visual; schema: Schema; sources: readonly string[]; update: (patch: Partial<Visual>) => void; close: () => void }) {
  const columns = schema.get(v.source) ?? [];
  const colSelect = (value: string | undefined, onChange: (c: string | undefined) => void, labelText: string, filter?: (c: ColumnInfo) => boolean) => (
    <label class="dd-field">
      <span>{labelText}</span>
      <select class="input" value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value || undefined)}>
        <option value="">—</option>
        {columns.filter(filter ?? (() => true)).map((c) => (
          <option key={c.name} value={c.name}>
            {c.name} ({c.type.toLowerCase()})
          </option>
        ))}
      </select>
    </label>
  );
  const xType = columns.find((c) => c.name === v.x)?.type ?? '';
  return (
    <aside class="dd-editor" aria-label="Visual settings" data-testid="dd-editor">
      <div class="dd-row">
        <strong>Visual</strong>
        <button type="button" class="button button-small" onClick={close} data-testid="dd-editor-close">
          Done
        </button>
      </div>
      <label class="dd-field">
        <span>Kind</span>
        <select class="input" value={v.kind} onChange={(e) => update({ kind: e.currentTarget.value as VisualKind })} data-testid="dd-kind">
          {VISUALS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label class="dd-field">
        <span>Title</span>
        <input class="input" value={v.title} onInput={(e) => update({ title: e.currentTarget.value })} data-testid="dd-title" />
      </label>
      {v.kind === 'text' ? (
        <label class="dd-field">
          <span>Text (Markdown)</span>
          <textarea class="input" rows={8} value={v.text ?? ''} onInput={(e) => update({ text: e.currentTarget.value })} />
        </label>
      ) : (
        <>
          <div class="dd-row" role="radiogroup" aria-label="Built from">
            {(['fields', 'sql'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={v.mode === m} class={`button button-small${v.mode === m ? ' is-on' : ''}`} onClick={() => update({ mode: m })}>
                {m === 'fields' ? 'Fields' : 'SQL'}
              </button>
            ))}
          </div>
          {v.mode === 'sql' ? (
            <label class="dd-field">
              <span>SQL: name the category column x, a legend column s, and values v0, v1…; $name uses a filter</span>
              <textarea class="input dd-sql" rows={8} spellcheck={false} value={v.sql ?? ''} onInput={(e) => update({ sql: e.currentTarget.value })} data-testid="dd-sql" />
            </label>
          ) : (
            <>
              <label class="dd-field">
                <span>Data</span>
                <select class="input" value={v.source} onChange={(e) => update({ source: e.currentTarget.value })} data-testid="dd-source">
                  {sources.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              {v.kind === 'map' && (
                <>
                  {colSelect(
                    v.lat,
                    (c) => update({ lat: c }),
                    'Latitude (for points)',
                    (c) => isNumeric(c.type),
                  )}
                  {colSelect(
                    v.lon,
                    (c) => update({ lon: c }),
                    'Longitude (for points)',
                    (c) => isNumeric(c.type),
                  )}
                </>
              )}
              {v.kind !== 'card' &&
                colSelect(
                  v.x,
                  (c) => update({ x: c }),
                  v.kind === 'map'
                    ? v.lat
                      ? 'Label'
                      : 'Country'
                    : v.kind === 'scatter'
                      ? 'X (numbers)'
                      : v.kind === 'histogram'
                        ? 'Numbers to count'
                        : v.kind === 'slicer'
                          ? 'Column'
                          : v.kind === 'table'
                            ? 'Group by (or leave empty for rows)'
                            : 'Category (x)',
                )}
              {v.x && isDate(xType) && v.kind !== 'scatter' && (
                <label class="dd-field">
                  <span>Dates by</span>
                  <select class="input" value={v.bin ?? 'none'} onChange={(e) => update({ bin: e.currentTarget.value as DateBin })}>
                    {(['none', 'day', 'week', 'month', 'quarter', 'year'] as const).map((b) => (
                      <option key={b} value={b}>
                        {b === 'none' ? 'Each date' : b}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {['column', 'bar', 'stacked', 'line', 'area', 'heatmap', 'matrix', 'scatter'].includes(v.kind) &&
                colSelect(v.series, (c) => update({ series: c }), v.kind === 'heatmap' || v.kind === 'matrix' ? 'Rows / columns by' : 'Legend (series)')}
              {!['slicer', 'histogram'].includes(v.kind) && (
                <fieldset class="dd-values">
                  <legend>{v.kind === 'scatter' ? 'Y (numbers)' : 'Values'}</legend>
                  {v.values.map((m, i) => (
                    <div key={i} class="dd-row">
                      {m.agg === 'expr' ? (
                        <input
                          class="input dd-sql"
                          aria-label="Formula"
                          placeholder="SUM(revenue) / SUM(visitors)"
                          value={m.column}
                          onChange={(e) => update({ values: v.values.map((x, j) => (j === i ? { ...x, column: e.currentTarget.value } : x)) })}
                        />
                      ) : (
                        <select
                          class="input"
                          aria-label="Column"
                          value={m.column}
                          onChange={(e) => update({ values: v.values.map((x, j) => (j === i ? { ...x, column: e.currentTarget.value } : x)) })}
                        >
                          <option value="*">Rows</option>
                          {columns.map((c) => (
                            <option key={c.name} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <select class="input" aria-label="How" value={m.agg} onChange={(e) => update({ values: v.values.map((x, j) => (j === i ? { ...x, agg: e.currentTarget.value as Agg } : x)) })}>
                        {AGGS.map(([a, label]) => (
                          <option key={a} value={a}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button type="button" class="icon-button" aria-label="Remove value" onClick={() => update({ values: v.values.filter((_, j) => j !== i) })}>
                        <Icon name="close" size={12} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    class="button button-small"
                    onClick={() => update({ values: [...v.values, { column: columns.find((c) => isNumeric(c.type))?.name ?? '*', agg: 'sum' }] })}
                    data-testid="dd-add-value"
                  >
                    + Value
                  </button>
                </fieldset>
              )}
              <fieldset class="dd-values">
                <legend>Filters on this visual</legend>
                {v.filters.map((f, i) => (
                  <div key={i} class="dd-row">
                    <select class="input" aria-label="Column" value={f.column} onChange={(e) => update({ filters: v.filters.map((x, j) => (j === i ? { ...x, column: e.currentTarget.value } : x)) })}>
                      {columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      class="input"
                      aria-label="Test"
                      value={f.op}
                      onChange={(e) => update({ filters: v.filters.map((x, j) => (j === i ? { ...x, op: e.currentTarget.value as VisualFilter['op'] } : x)) })}
                    >
                      {['=', '!=', '>', '<', '>=', '<=', 'contains', 'in', 'empty', 'filled'].map((op) => (
                        <option key={op} value={op}>
                          {op === 'in' ? 'is one of (a, b, c)' : op}
                        </option>
                      ))}
                    </select>
                    {f.op !== 'empty' && f.op !== 'filled' && (
                      <input class="input" aria-label="Value" value={f.value} onInput={(e) => update({ filters: v.filters.map((x, j) => (j === i ? { ...x, value: e.currentTarget.value } : x)) })} />
                    )}
                    <button type="button" class="icon-button" aria-label="Remove filter" onClick={() => update({ filters: v.filters.filter((_, j) => j !== i) })}>
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))}
                <button type="button" class="button button-small" onClick={() => update({ filters: [...v.filters, { column: columns[0]?.name ?? '', op: '=', value: '' }] })}>
                  + Filter
                </button>
              </fieldset>
              {!['card', 'slicer', 'histogram', 'scatter', 'map'].includes(v.kind) && (
                <label class="dd-field">
                  <span>Order</span>
                  <select class="input" value={v.sort ?? ''} onChange={(e) => update({ sort: (e.currentTarget.value || undefined) as Visual['sort'] })}>
                    <option value="">Automatic</option>
                    <option value="value-desc">Largest value first</option>
                    <option value="value-asc">Smallest value first</option>
                    <option value="x-asc">Category A → Z</option>
                    <option value="x-desc">Category Z → A</option>
                  </select>
                </label>
              )}
              {!['card', 'slicer'].includes(v.kind) && (
                <label class="dd-field">
                  <span>Show at most</span>
                  <input class="input" type="number" min={1} max={100000} value={v.limit ?? ''} placeholder="All" onInput={(e) => update({ limit: Number(e.currentTarget.value) || undefined })} />
                </label>
              )}
            </>
          )}
          <label class="dd-field">
            <span>Numbers as</span>
            <select class="input" value={v.format ?? 'number'} onChange={(e) => update({ format: e.currentTarget.value as Visual['format'] })}>
              <option value="number">Numbers</option>
              <option value="currency">Rupees (₹)</option>
              <option value="percent">Percent (0.25 → 25%)</option>
            </select>
          </label>
        </>
      )}
      <label class="dd-field">
        <span>Width ({v.width} of 12)</span>
        <input type="range" min={1} max={12} value={v.width} onInput={(e) => update({ width: Number(e.currentTarget.value) })} />
      </label>
      <label class="dd-field">
        <span>Height ({v.height} rows)</span>
        <input type="range" min={1} max={14} value={v.height} onInput={(e) => update({ height: Number(e.currentTarget.value) })} />
      </label>
    </aside>
  );
}

/* ---------------------------------------------------------------- tool -- */

function DataDashboards() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [dash, setDash] = useState<Dashboard>(emptyDashboard);
  const [schema, setSchema] = useState<Schema>(new Map());
  const [dataVersion, setDataVersion] = useState(0);
  const [pageAt, setPageAt] = useState(0);
  const [selections, setSelections] = useState<ReadonlyMap<string, Selection>>(new Map());
  const [filterValues, setFilterValues] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [editing, setEditing] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const [busy, setBusy] = useState('');
  const [changed, setChanged] = useState(false);
  const [missing, setMissing] = useState<readonly { name: string; file: string }[]>([]);
  const [dataPanel, setDataPanel] = useState(false);
  const [viewSql, setViewSql] = useState({ name: '', sql: '' });
  const [stats, setStats] = useState<{ table: string; rows: Result } | null>(null);
  const page = dash.pages[Math.min(pageAt, dash.pages.length - 1)] as Page;
  const selection: Selection = selections.get(page.id) ?? new Map();

  const getEngine = async () => {
    if (engine) return engine;
    setBusy('Starting DuckDB…');
    try {
      const e = await loadDuck();
      setEngine(e);
      return e;
    } finally {
      setBusy('');
    }
  };

  const refreshSchema = async (e: Engine, names: readonly string[]) => {
    const next = new Map(schema);
    for (const n of names) next.set(n, await describe(e, n));
    setSchema(next);
    setDataVersion((n) => n + 1);
    return next;
  };

  const change = (next: Dashboard) => {
    setDash(next);
    setChanged(true);
  };
  const setPage = (patch: Partial<Page>) => change({ ...dash, pages: dash.pages.map((p) => (p.id === page.id ? { ...p, ...patch } : p)) });
  const setVisual = (id: string, patch: Partial<Visual>) => setPage({ visuals: page.visuals.map((v) => (v.id === id ? { ...v, ...patch } : v)) });

  const tables = [...dash.sources.map((s) => s.name), ...dash.views.map((v) => v.name)].filter((n) => schema.has(n));

  const addData = (files: readonly File[]) =>
    attempt(async () => {
      if (!files.length) return;
      const e = await getEngine();
      setBusy('Loading…');
      try {
        const taken = new Set([...schema.keys()]);
        const made: { name: string; file: string }[] = [];
        for (const f of files) {
          // A file a loaded dashboard is waiting for keeps the table name its visuals use.
          const want = missing.find((m) => m.file.split(/[\\/]/).pop()?.toLowerCase() === f.name.toLowerCase() || m.name.toLowerCase() === f.name.replace(/\.[^.]+$/, '').toLowerCase());
          for (const name of await loadFileInto(e, f, taken, want?.name)) made.push({ name, file: f.name });
        }
        await refreshSchema(
          e,
          made.map((m) => m.name),
        );
        const sources = [...dash.sources.filter((s) => !made.some((m) => m.name === s.name)), ...made];
        const stillMissing = missing.filter((m) => !made.some((x) => x.name === m.name));
        setMissing(stillMissing);
        if (!stillMissing.length) for (const v of dash.views) await e.conn.query(`CREATE OR REPLACE VIEW ${ident(v.name)} AS ${v.sql}`).catch(() => undefined);
        if (!stillMissing.length && dash.views.length) await refreshSchema(e, [...made.map((m) => m.name), ...dash.views.map((v) => v.name)]);
        change({ ...dash, sources });
        notify(`Loaded ${made.map((m) => m.name).join(', ')}`);
      } finally {
        setBusy('');
      }
    });

  useIncomingFiles(
    (files) => void addData(files),
    (f) => new RegExp(`(${TABLE_ACCEPT.replace(/,/g, '|').replace(/\./g, '\\.')})$`, 'i').test(f.name),
  );

  const loadSample = () =>
    attempt(async () => {
      const e = await getEngine();
      const { columnsFromObjects } = await import('../../lib/tabular');
      const name = schema.has('museum_sales') ? `museum_sales_${schema.size}` : 'museum_sales';
      await insertColumns(e, name, columnsFromObjects(sampleRows()));
      await e.conn.query(`CREATE OR REPLACE TABLE ${ident(name)} AS SELECT * REPLACE (CAST(date AS DATE) AS date) FROM ${ident(name)}`);
      await refreshSchema(e, [name]);
      setDash(sampleDashboard(name));
      setPageAt(0);
      setSelections(new Map());
      setChanged(true);
    });

  const addVisual = (kind: VisualKind) => {
    const v = newVisual(kind, tables[0] ?? '');
    setPage({ visuals: [...page.visuals, v] });
    setEditing(v.id);
  };

  const sqlFor = (v: Visual, sel: Selection = selection) => {
    if (v.kind === 'text') return '';
    if (v.mode === 'sql') return withFilters(v.sql ?? '', dash.filters, filterValues);
    const cols = new Set((schema.get(v.source) ?? []).map((c) => c.name));
    return v.source && cols.size ? visualSql(v, sel, cols, v.kind === 'slicer' ? v.x : v.x) : '';
  };

  const pick = (v: Visual, value: string) => {
    if (v.mode === 'sql') {
      const f = dash.filters.find((x) => x.type === 'click' && x.visual === v.id);
      if (!f) return;
      const now = filterValues.get(f.name) ?? [];
      const next = now.includes(value) ? now.filter((x) => x !== value) : f.multiple ? [...now, value] : [value];
      setFilterValues(new Map(filterValues).set(f.name, next));
      return;
    }
    if (!v.x || !value) return;
    const now = selection.get(v.x) ?? [];
    const next = now.includes(value) ? now.filter((x) => x !== value) : [value];
    setSelections(new Map(selections).set(page.id, new Map(selection).set(v.x, next)));
  };

  const slicerSet = (v: Visual, values: string[]) => {
    if (!v.x) return;
    setSelections(new Map(selections).set(page.id, new Map(selection).set(v.x, values)));
  };

  const openDashboard = (files: readonly File[]) =>
    attempt(async () => {
      const f = files[0];
      if (!f) return;
      if (changed && !window.confirm('This dashboard has changes that are not saved. Open another anyway?')) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      const e = await getEngine();
      setBusy(`Opening ${f.name}…`);
      try {
        let next: Dashboard;
        const loaded: string[] = [];
        if (/\.dash$/i.test(f.name)) next = fromDash(new TextDecoder().decode(bytes), f.name.replace(/\.dash$/i, ''));
        else {
          const entries = unzipSync(bytes);
          const json = entries['dashboard.json'];
          if (!json) throw new Error('This file has no dashboard.json, so it is not a Benchtop dashboard.');
          next = readDashboard(JSON.parse(strFromU8(json)));
          for (const s of next.sources) {
            const data = entries[`data/${s.name}.csv`];
            if (!data) continue;
            await insertCsv(e, s.name, `${s.name}.csv`, data);
            loaded.push(s.name);
          }
        }
        const lacking = next.sources.filter((s) => !loaded.includes(s.name)).map((s) => ({ name: s.name, file: s.file }));
        if (!lacking.length)
          for (const v of next.views) await e.conn.query(`CREATE OR REPLACE VIEW ${ident(v.name)} AS ${v.sql}`).catch((err: unknown) => notify(`View ${v.name}: ${errorMessage(err)}`, 'error'));
        await refreshSchema(e, [...loaded, ...(lacking.length ? [] : next.views.map((v) => v.name))]);
        setDash(next);
        setMissing(lacking);
        setPageAt(0);
        setSelections(new Map());
        setFilterValues(new Map());
        setChanged(false);
        if (lacking.length) notify(`Add the data files: ${lacking.map((m) => m.file || m.name).join(', ')}`);
      } finally {
        setBusy('');
      }
    });

  const save = (format: 'bdash' | 'dash' | 'html' | 'pdf') =>
    attempt(async () => {
      const base = (dash.title || 'Dashboard').replace(/[\\/:*?"<>|]/g, '_');
      if (format === 'dash') {
        const out = await saveFile(
          `${base}.dash`,
          toDash(dash, (v) => sqlFor(v, new Map())),
          'text/plain',
        );
        if (out.saved) notify(`Saved to ${out.location}. Put the data files beside it as named in its sources.`);
        return;
      }
      if (format === 'bdash') {
        const e = await getEngine();
        setBusy('Saving the data…');
        try {
          const entries: Record<string, Uint8Array> = { 'dashboard.json': strToU8(JSON.stringify({ format: 'benchtop-dashboard', version: 1, ...dash }, null, 1)) };
          for (const s of dash.sources) {
            if (!schema.has(s.name)) continue;
            const path = `export_${s.name}_${Date.now()}.csv`;
            await e.conn.query(`COPY (SELECT * FROM ${ident(s.name)}) TO ${literal(path)} (FORMAT CSV, HEADER)`);
            entries[`data/${s.name}.csv`] = await e.db.copyFileToBuffer(path);
            await e.db.dropFile(path);
          }
          const out = await saveFile(`${base}.bdash`, zipSync(entries), 'application/zip');
          if (out.saved) {
            setChanged(false);
            notify(`Saved to ${out.location}`);
          }
        } finally {
          setBusy('');
        }
        return;
      }
      // A page as a document: its visuals as they are drawn now.
      const cards = [...document.querySelectorAll<HTMLElement>('[data-testid="dd-page"] .dd-visual')]
        .map((el) => {
          const span = Number(el.dataset.width) || 12;
          return `<section style="grid-column: span ${span}"><h3>${el.querySelector('.dd-visual-title')?.textContent ?? ''}</h3>${el.querySelector('.dd-body')?.innerHTML ?? ''}</section>`;
        })
        .join('');
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${base}</title><style>body{font:13px system-ui,sans-serif;color:#1f2328;margin:24px}main{display:grid;grid-template-columns:repeat(12,1fr);gap:12px}section{border:1px solid #d1d9e0;border-radius:8px;padding:8px;overflow:hidden;break-inside:avoid}h1{font-size:20px}h3{margin:0 0 6px;font-size:13px}svg{max-width:100%;height:auto}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #eee;padding:2px 4px;text-align:left}.dd-big{font-size:28px;font-weight:700;display:block}</style></head><body><h1>${dash.title} — ${page.name}</h1><main>${cards}</main></body></html>`;
      if (format === 'html') {
        const out = await saveFile(`${base} - ${page.name}.html`, html, 'text/html');
        if (out.saved) notify(`Saved to ${out.location}`);
      } else if (!isDesktop) printDocument(html);
      else {
        const out = await saveFile(`${base} - ${page.name}.pdf`, await htmlToPdf(html, { landscape: true }), 'application/pdf');
        if (out.saved) notify(`Saved to ${out.location}`);
      }
    });

  const exportVisual = (v: Visual, format: 'csv' | 'svg') =>
    attempt(async () => {
      if (format === 'svg') {
        const svg = document.querySelector(`[data-visual="${v.id}"] .dd-body svg`);
        if (!svg) return notify('This visual has no picture to save.');
        const out = await saveFile(`${v.title || v.kind}.svg`, svg.outerHTML, 'image/svg+xml');
        if (out.saved) notify(`Saved to ${out.location}`);
        return;
      }
      const e = await getEngine();
      const { header, rows } = await allRows(e, sqlFor(v));
      const q = (x: unknown) => {
        const s = displayValue(x) === 'NULL' ? '' : displayValue(x);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const out = await saveFile(`${v.title || v.kind}.csv`, `\uFEFF${[header.join(','), ...rows.map((r) => r.map(q).join(','))].join('\r\n')}`, 'text/csv');
      if (out.saved) notify(`Saved to ${out.location}`);
    });

  const createView = () =>
    attempt(async () => {
      const e = await getEngine();
      const name = viewSql.name.trim().replace(/\W+/g, '_');
      if (!name || !viewSql.sql.trim()) throw new Error('A view needs a name and SQL.');
      await e.conn.query(`CREATE OR REPLACE VIEW ${ident(name)} AS ${viewSql.sql.replace(/;\s*$/, '')}`);
      await refreshSchema(e, [name]);
      change({ ...dash, views: [...dash.views.filter((v) => v.name !== name), { name, sql: viewSql.sql.replace(/;\s*$/, '') }] });
      setViewSql({ name: '', sql: '' });
      notify(`View ${name} made`);
    });

  const columnStats = (table: string) =>
    attempt(async () => {
      const e = await getEngine();
      const r = await runQuery(e, `SUMMARIZE ${ident(table)}`, 1000);
      setStats({ table, rows: { columns: r.columns.map((c) => c.name), rows: r.rows } });
    });

  const editingVisual = page.visuals.find((v) => v.id === editing);
  const anySelection = [...selection.values()].some((v) => v.length) || [...filterValues.values()].some((v) => v.length);

  return (
    <div class={`dd-studio${viewing ? ' is-viewing' : ''}`} data-testid="data-dashboards">
      <div class="dd-bar">
        <input class="dd-dash-title" aria-label="Dashboard name" value={dash.title} onInput={(e) => change({ ...dash, title: e.currentTarget.value })} />
        <button type="button" class="button button-primary" onClick={() => attempt(async () => addData(await pickFiles(TABLE_ACCEPT)))} data-testid="dd-add-data">
          <Icon name="plus" size={14} /> Add data…
        </button>
        <button type="button" class="button" onClick={() => attempt(async () => openDashboard(await pickFiles('.bdash,.dash')))} data-testid="dd-open">
          <Icon name="open" size={14} /> Open…
        </button>
        <select
          class="input dd-more"
          aria-label="Save"
          value=""
          onChange={(e) => {
            const v = e.currentTarget.value as 'bdash' | 'dash' | 'html' | 'pdf';
            e.currentTarget.value = '';
            if (v) void save(v);
          }}
          data-testid="dd-save"
        >
          <option value="">Save…</option>
          <option value="bdash">Dashboard with its data (.bdash)</option>
          <option value="dash">DuckLocal dashboard (.dash)</option>
          <option value="html">This page as a web page</option>
          <option value="pdf">This page as PDF</option>
        </select>
        <button type="button" class={`button${dataPanel ? ' is-on' : ''}`} onClick={() => setDataPanel(!dataPanel)} aria-expanded={dataPanel} data-testid="dd-data">
          Data and views
        </button>
        <button type="button" class={`button${viewing ? ' is-on' : ''}`} onClick={() => setViewing(!viewing)} aria-pressed={viewing}>
          {viewing ? 'Edit' : 'View'}
        </button>
        {anySelection && (
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              setSelections(new Map(selections).set(page.id, new Map()));
              setFilterValues(new Map());
            }}
            data-testid="dd-clear"
          >
            Clear filters
          </button>
        )}
        <span class="dd-status">{busy || (changed ? 'Not saved' : '')}</span>
      </div>

      {missing.length > 0 && (
        <p class="dd-missing" role="status">
          This dashboard needs its data: add {missing.map((m) => m.file || m.name).join(', ')} with “Add data…” (matched by file name).
        </p>
      )}

      {dataPanel && (
        <div class="dd-data">
          <div class="dd-tables">
            {tables.length ? (
              tables.map((t) => (
                <details key={t}>
                  <summary>
                    {t} <span class="tone-muted">· {(schema.get(t) ?? []).length} columns</span>
                  </summary>
                  <ul>
                    {(schema.get(t) ?? []).map((c) => (
                      <li key={c.name}>
                        <code>{c.name}</code> <span class="tone-muted">{c.type.toLowerCase()}</span>
                      </li>
                    ))}
                  </ul>
                  <button type="button" class="button button-small" onClick={() => columnStats(t)}>
                    Column statistics
                  </button>
                </details>
              ))
            ) : (
              <p class="tone-muted">No data yet.</p>
            )}
          </div>
          <div class="dd-view-form">
            <strong>New view (SQL)</strong>
            <input class="input" placeholder="Name, such as sales_by_city" value={viewSql.name} onInput={(e) => setViewSql({ ...viewSql, name: e.currentTarget.value })} aria-label="View name" />
            <textarea
              class="input dd-sql"
              rows={5}
              spellcheck={false}
              placeholder="SELECT city, SUM(revenue) AS revenue FROM museum_sales GROUP BY city"
              value={viewSql.sql}
              onInput={(e) => setViewSql({ ...viewSql, sql: e.currentTarget.value })}
              aria-label="View SQL"
            />
            <button type="button" class="button button-small" onClick={createView}>
              Make the view
            </button>
            {dash.views.length > 0 && <p class="tone-muted">Views: {dash.views.map((v) => v.name).join(', ')}</p>}
          </div>
          {stats && (
            <div class="dd-stats">
              <div class="dd-row">
                <strong>{stats.table}</strong>
                <button type="button" class="icon-button" aria-label="Close statistics" onClick={() => setStats(null)}>
                  <Icon name="close" size={12} />
                </button>
              </div>
              <div class="dd-table-wrap">
                <table class="dd-table">
                  <thead>
                    <tr>
                      {stats.rows.columns.map((c) => (
                        <th key={c} scope="col">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {stats.rows.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td key={j}>{displayValue(c)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <nav class="dd-pages" aria-label="Pages">
        {dash.pages.map((p, i) => (
          <button
            key={p.id}
            type="button"
            class={`dd-page-tab${p.id === page.id ? ' is-on' : ''}`}
            aria-current={p.id === page.id}
            onClick={() => setPageAt(i)}
            onDblClick={() => {
              const name = window.prompt('Page name', p.name)?.trim();
              if (name) change({ ...dash, pages: dash.pages.map((x) => (x.id === p.id ? { ...x, name } : x)) });
            }}
          >
            {p.name}
          </button>
        ))}
        {!viewing && (
          <>
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                change({ ...dash, pages: [...dash.pages, { id: newId('p'), name: `Page ${dash.pages.length + 1}`, visuals: [] }] });
                setPageAt(dash.pages.length);
              }}
            >
              + Page
            </button>
            {dash.pages.length > 1 && (
              <button
                type="button"
                class="button button-small"
                onClick={() => {
                  if (!window.confirm(`Delete the page ${page.name}?`)) return;
                  change({ ...dash, pages: dash.pages.filter((p) => p.id !== page.id) });
                  setPageAt(0);
                }}
              >
                Delete page
              </button>
            )}
            <select
              class="input dd-more"
              aria-label="Add a visual"
              value=""
              disabled={!tables.length}
              onChange={(e) => {
                const k = e.currentTarget.value as VisualKind;
                e.currentTarget.value = '';
                if (k) addVisual(k);
              }}
              data-testid="dd-add-visual"
            >
              <option value="">+ Visual…</option>
              {VISUALS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </>
        )}
      </nav>

      {!tables.length && !missing.length ? (
        <div class="dd-empty">
          <Icon name="sample" size={28} />
          <p>Add CSV, Excel, JSON, Parquet, Arrow or SQLite files, then build pages of charts, cards, tables and maps from their columns. Or open a .bdash or DuckLocal .dash dashboard.</p>
          <button type="button" class="button" onClick={loadSample} data-testid="dd-sample">
            Try it with sample data
          </button>
        </div>
      ) : (
        <div class={`dd-work${editingVisual && !viewing ? ' has-editor' : ''}`}>
          <div class="dd-page" data-testid="dd-page">
            {page.visuals.map((v, i) => (
              <section
                key={v.id}
                class={`dd-visual${editing === v.id ? ' is-editing' : ''}`}
                data-visual={v.id}
                data-width={v.width}
                style={{ '--dd-span': v.width, '--dd-rows': v.height }}
                aria-label={v.title || v.kind}
              >
                <header class="dd-visual-head">
                  <span class="dd-visual-title">{v.title || (VISUALS.find(([k]) => k === v.kind)?.[1] ?? v.kind)}</span>
                  {!viewing && (
                    <span class="dd-visual-tools">
                      <button
                        type="button"
                        class="icon-button"
                        title="Change"
                        aria-label={`Change ${v.title || v.kind}`}
                        onClick={() => setEditing(editing === v.id ? null : v.id)}
                        data-testid="dd-edit-visual"
                      >
                        <Icon name="settings" size={13} />
                      </button>
                      <button
                        type="button"
                        class="icon-button"
                        title="Move earlier"
                        aria-label="Move earlier"
                        disabled={i === 0}
                        onClick={() => {
                          const list = [...page.visuals];
                          [list[i - 1], list[i]] = [list[i] as Visual, list[i - 1] as Visual];
                          setPage({ visuals: list });
                        }}
                      >
                        <Icon name="left" size={13} />
                      </button>
                      <button
                        type="button"
                        class="icon-button"
                        title="Move later"
                        aria-label="Move later"
                        disabled={i === page.visuals.length - 1}
                        onClick={() => {
                          const list = [...page.visuals];
                          [list[i + 1], list[i]] = [list[i] as Visual, list[i + 1] as Visual];
                          setPage({ visuals: list });
                        }}
                      >
                        <Icon name="right" size={13} />
                      </button>
                      <button
                        type="button"
                        class="icon-button"
                        title="Duplicate"
                        aria-label="Duplicate"
                        onClick={() => setPage({ visuals: [...page.visuals.slice(0, i + 1), { ...v, id: newId() }, ...page.visuals.slice(i + 1)] })}
                      >
                        <Icon name="copy" size={13} />
                      </button>
                      <button type="button" class="icon-button" title="Save the numbers as CSV" aria-label="Save as CSV" onClick={() => exportVisual(v, 'csv')}>
                        <Icon name="save" size={13} />
                      </button>
                      <button
                        type="button"
                        class="icon-button"
                        title="Delete"
                        aria-label={`Delete ${v.title || v.kind}`}
                        onClick={() => setPage({ visuals: page.visuals.filter((x) => x.id !== v.id) })}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </span>
                  )}
                </header>
                <div class="dd-body">
                  <VisualBody
                    visual={v}
                    engine={missing.length ? null : engine}
                    sql={sqlFor(v)}
                    data={dataVersion}
                    selected={
                      new Set(
                        v.mode === 'sql'
                          ? dash.filters.find((f) => f.visual === v.id)
                            ? (filterValues.get(dash.filters.find((f) => f.visual === v.id)?.name ?? '') ?? [])
                            : []
                          : v.x
                            ? (selection.get(v.x) ?? [])
                            : [],
                      )
                    }
                    onPick={(x) => pick(v, x)}
                    slicerValues={v.x ? [...(selection.get(v.x) ?? [])] : []}
                    onSlicer={(vals) => slicerSet(v, vals)}
                  />
                </div>
              </section>
            ))}
            {!page.visuals.length && <p class="tone-muted dd-hint">Add a visual with “+ Visual…”.</p>}
          </div>
          {editingVisual && !viewing && <Editor visual={editingVisual} schema={schema} sources={tables} update={(patch) => setVisual(editingVisual.id, patch)} close={() => setEditing(null)} />}
        </div>
      )}
      {dash.filters.some((f) => f.type !== 'click') && (
        <div class="dd-row dd-typed">
          {dash.filters
            .filter((f) => f.type !== 'click')
            .map((f) => (
              <label key={f.name} class="dd-field">
                <span>
                  {f.name} ({f.column}
                  {f.type === 'time' ? ': last 30 days, this year, 2026-01-01..2026-03-31' : ''})
                </span>
                <input
                  class="input"
                  value={(filterValues.get(f.name) ?? [f.default ?? ''])[0] ?? ''}
                  onChange={(e) => setFilterValues(new Map(filterValues).set(f.name, e.currentTarget.value ? [e.currentTarget.value] : []))}
                />
              </label>
            ))}
        </div>
      )}
    </div>
  );
}

export default defineWorkspaceTool(DataDashboards);
