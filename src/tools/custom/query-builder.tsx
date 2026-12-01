/** Visual SQL query builder: tick tables and columns, add joins, filters, grouping and sorting, and run the query on an in-memory SQLite copy of your schema and data. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { parseSchema } from '../../lib/ddl';
import { useDocument } from '../../lib/kv-store';
import { splitSql } from '../../lib/sql-split';
import { copyText } from '../../platform';
import { defineWorkspaceTool } from '../types';

const SAMPLE = `CREATE TABLE gallery (id INTEGER PRIMARY KEY, name TEXT NOT NULL, floor INTEGER);
CREATE TABLE exhibit (id INTEGER PRIMARY KEY, gallery_id INTEGER REFERENCES gallery(id), title TEXT NOT NULL, year INTEGER, visitors INTEGER);
INSERT INTO gallery VALUES (1, 'Engines', 0), (2, 'Electricity', 1), (3, 'Space', 2);
INSERT INTO exhibit VALUES (1, 1, 'Steam engine', 1885, 5200), (2, 1, 'Diesel cutaway', 1932, 3100), (3, 2, 'Tesla coil', 1960, 8800),
  (4, 2, 'Van de Graaff', 1975, 6100), (5, 3, 'Rocket engine', 1999, 7400), (6, 3, 'Lunar module model', 2004, 9100);`;

export interface Join {
  table: string;
  kind: 'INNER' | 'LEFT';
  on: string;
}
export interface Filter {
  column: string;
  op: string;
  value: string;
}
export interface Query {
  from: string;
  joins: Join[];
  columns: { column: string; agg: string; alias: string }[];
  filters: Filter[];
  groupBy: string[];
  orderBy: { column: string; desc: boolean }[];
  limit: string;
  distinct: boolean;
}

const OPS = ['=', '<>', '<', '<=', '>', '>=', 'LIKE', 'IN', 'IS NULL', 'IS NOT NULL'];
const AGGS = ['', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COUNT DISTINCT'];

const literal = (v: string): string => (/^-?\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : `'${v.replace(/'/g, "''")}'`);

export function buildSql(q: Query): string {
  if (!q.from) return '';
  const picked = q.columns.filter((c) => c.column);
  const cols = picked.length
    ? picked.map((c) => {
        const expr = c.agg === 'COUNT DISTINCT' ? `COUNT(DISTINCT ${c.column})` : c.agg ? `${c.agg}(${c.column === '*' && c.agg !== 'COUNT' ? '' : c.column})` : c.column;
        return c.alias ? `${expr} AS ${/^\w+$/.test(c.alias) ? c.alias : `"${c.alias}"`}` : expr;
      })
    : ['*'];
  const lines = [`SELECT ${q.distinct ? 'DISTINCT ' : ''}${cols.join(',\n       ')}`, `FROM ${q.from}`];
  for (const j of q.joins) lines.push(`${j.kind} JOIN ${j.table} ON ${j.on}`);
  const where = q.filters
    .filter((f) => f.column)
    .map((f) => {
      if (f.op === 'IS NULL' || f.op === 'IS NOT NULL') return `${f.column} ${f.op}`;
      if (f.op === 'IN')
        return `${f.column} IN (${f.value
          .split(',')
          .map((x) => literal(x.trim()))
          .join(', ')})`;
      return `${f.column} ${f.op} ${literal(f.value)}`;
    });
  if (where.length) lines.push(`WHERE ${where.join('\n  AND ')}`);
  const groups = q.groupBy.filter(Boolean);
  const orders = q.orderBy.filter((o) => o.column);
  if (groups.length) lines.push(`GROUP BY ${groups.join(', ')}`);
  if (orders.length) lines.push(`ORDER BY ${orders.map((o) => `${o.column}${o.desc ? ' DESC' : ''}`).join(', ')}`);
  if (/^\d+$/.test(q.limit.trim())) lines.push(`LIMIT ${q.limit.trim()}`);
  return `${lines.join('\n')};`;
}

/** Suggests the ON clause from foreign keys either way between the two tables. */
export function suggestOn(tables: Map<string, { columns: { name: string; references?: string }[] }>, from: string[], to: string): string {
  const target = tables.get(to.toLowerCase());
  for (const f of from) {
    const source = tables.get(f.toLowerCase());
    for (const c of source?.columns ?? []) {
      const m = c.references ? /^([`"\w.]+)\s*\(([^)]+)\)/.exec(c.references) : null;
      if (m && (m[1] ?? '').replace(/[`"]/g, '').toLowerCase() === to.toLowerCase()) return `${f}.${c.name} = ${to}.${(m[2] ?? 'id').replace(/[`"\s]/g, '')}`;
    }
    for (const c of target?.columns ?? []) {
      const m = c.references ? /^([`"\w.]+)\s*\(([^)]+)\)/.exec(c.references) : null;
      if (m && (m[1] ?? '').replace(/[`"]/g, '').toLowerCase() === f.toLowerCase()) return `${to}.${c.name} = ${f}.${(m[2] ?? 'id').replace(/[`"\s]/g, '')}`;
    }
  }
  return `${from[0] ?? ''}.id = ${to}.${from[0] ?? 'x'}_id`;
}

const blankQuery = (): Query => ({
  from: 'exhibit',
  joins: [{ table: 'gallery', kind: 'INNER', on: 'exhibit.gallery_id = gallery.id' }],
  columns: [
    { column: 'gallery.name', agg: '', alias: 'gallery' },
    { column: 'exhibit.visitors', agg: 'SUM', alias: 'visitors' },
  ],
  filters: [{ column: 'exhibit.year', op: '>=', value: '1900' }],
  groupBy: ['gallery.name'],
  orderBy: [{ column: 'visitors', desc: true }],
  limit: '',
  distinct: false,
});

function QueryBuilder() {
  const [state, setState, ready] = useDocument<{ ddl: string; q: Query }>(
    'query-builder',
    () => ({ ddl: SAMPLE, q: blankQuery() }),
    (v) => (v && typeof (v as { ddl?: unknown }).ddl === 'string' ? (v as { ddl: string; q: Query }) : null),
  );
  const [result, setResult] = useState<{ columns: string[]; rows: unknown[][] } | { error: string } | null>(null);
  const schema = useMemo(() => {
    try {
      return parseSchema(state.ddl);
    } catch {
      return null;
    }
  }, [state.ddl]);
  const q = state.q;
  const sql = useMemo(() => buildSql(q), [q]);
  const used = [q.from, ...q.joins.map((j) => j.table)].filter(Boolean);
  const columns = used.flatMap((t) => (schema?.tables.get(t.toLowerCase())?.columns ?? []).map((c) => `${t}.${c.name}`));
  const setQ = (patch: Partial<Query>): void => setState({ ...state, q: { ...q, ...patch } });

  useEffect(() => {
    if (!sql) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const initSqlJs = (await import('sql.js')).default as unknown as (config: object) => Promise<import('sql.js').SqlJsStatic>;
        const wasmUrl = (await import('sql.js/dist/sql-wasm-browser.wasm?url')).default;
        const SQL = await initSqlJs({ locateFile: () => wasmUrl });
        const db = new SQL.Database();
        try {
          for (const s of splitSql(state.ddl)) db.run(s);
          const r = db.exec(sql)[0];
          if (live) setResult({ columns: r?.columns ?? [], rows: (r?.values ?? []).slice(0, 500) });
        } finally {
          db.close();
        }
      } catch (e) {
        if (live) setResult({ error: e instanceof Error ? e.message : String(e) });
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sql, state.ddl]);

  if (!ready) return <p class="ws-muted">Opening…</p>;
  const tables = [...(schema?.tables.values() ?? [])].map((t) => t.name);
  const columnSelect = (value: string, onChange: (v: string) => void, label: string, extra: string[] = []) => (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.currentTarget.value)}>
      <option value="">—</option>
      {[...extra, ...columns].map((c) => (
        <option key={c}>{c}</option>
      ))}
    </select>
  );
  const list = <T,>(items: T[], key: keyof Query, render: (item: T, set: (patch: Partial<T>) => void) => preact.ComponentChildren, blank: T) => (
    <>
      {items.map((item, i) => (
        <div key={i} class="ws-toolbar">
          {render(item, (patch) => setQ({ [key]: items.map((x, j) => (j === i ? { ...x, ...patch } : x)) } as Partial<Query>))}
          <button type="button" class="button button-small button-quiet" aria-label="Remove" onClick={() => setQ({ [key]: items.filter((_, j) => j !== i) } as Partial<Query>)}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" class="button button-small button-quiet" onClick={() => setQ({ [key]: [...items, blank] } as Partial<Query>)}>
        Add
      </button>
    </>
  );

  return (
    <section class="ws-main" data-testid="query-builder">
      <div class="ws-grid2">
        <div class="ws-col">
          <details>
            <summary>Schema and data ({tables.length} tables)</summary>
            <textarea class="mono" rows={10} value={state.ddl} spellcheck={false} onInput={(e) => setState({ ...state, ddl: e.currentTarget.value })} aria-label="CREATE TABLE and INSERT statements" />
          </details>
          <label>
            From
            <select value={q.from} onChange={(e) => setQ({ from: e.currentTarget.value, joins: [], columns: [], filters: [], groupBy: [], orderBy: [] })} data-testid="qb-from">
              {tables.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <strong>Joins</strong>
          {list(
            q.joins,
            'joins',
            (j, set) => (
              <>
                <select value={j.kind} aria-label="Join kind" onChange={(e) => set({ kind: e.currentTarget.value as Join['kind'] })}>
                  <option>INNER</option>
                  <option>LEFT</option>
                </select>
                <select
                  value={j.table}
                  aria-label="Join table"
                  onChange={(e) => {
                    const t = e.currentTarget.value;
                    set({
                      table: t,
                      on: suggestOn(
                        schema?.tables ?? new Map(),
                        used.filter((u) => u !== j.table),
                        t,
                      ),
                    });
                  }}
                >
                  {tables.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <input class="mono grow" value={j.on} aria-label="Join condition" onInput={(e) => set({ on: e.currentTarget.value })} />
              </>
            ),
            { table: tables.find((t) => !used.includes(t)) ?? '', kind: 'INNER', on: suggestOn(schema?.tables ?? new Map(), used, tables.find((t) => !used.includes(t)) ?? '') },
          )}
          <strong>Columns</strong>
          {list(
            q.columns,
            'columns',
            (c, set) => (
              <>
                <select value={c.agg} aria-label="Aggregate" onChange={(e) => set({ agg: e.currentTarget.value })}>
                  {AGGS.map((a) => (
                    <option key={a} value={a}>
                      {a || '(value)'}
                    </option>
                  ))}
                </select>
                {columnSelect(c.column, (v) => set({ column: v }), 'Column', ['*'])}
                <input class="mono" size={10} value={c.alias} placeholder="as" aria-label="Alias" onInput={(e) => set({ alias: e.currentTarget.value })} />
              </>
            ),
            { column: columns[0] ?? '*', agg: '', alias: '' },
          )}
          <label class="ws-toolbar">
            <input type="checkbox" checked={q.distinct} onChange={(e) => setQ({ distinct: e.currentTarget.checked })} /> Distinct rows
          </label>
          <strong>Filters (all must match)</strong>
          {list(
            q.filters,
            'filters',
            (f, set) => (
              <>
                {columnSelect(f.column, (v) => set({ column: v }), 'Filter column')}
                <select value={f.op} aria-label="Comparison" onChange={(e) => set({ op: e.currentTarget.value })}>
                  {OPS.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
                {!f.op.startsWith('IS') && (
                  <input
                    class="mono grow"
                    value={f.value}
                    aria-label="Value"
                    placeholder={f.op === 'IN' ? 'a, b, c' : f.op === 'LIKE' ? '%steam%' : 'value'}
                    onInput={(e) => set({ value: e.currentTarget.value })}
                  />
                )}
              </>
            ),
            { column: '', op: '=', value: '' },
          )}
          <strong>Group by</strong>
          {q.groupBy.map((g, i) => (
            <div key={i} class="ws-toolbar">
              {columnSelect(g, (v) => setQ({ groupBy: q.groupBy.map((x, j) => (j === i ? v : x)) }), 'Group by')}
              <button type="button" class="button button-small button-quiet" aria-label="Remove" onClick={() => setQ({ groupBy: q.groupBy.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <button type="button" class="button button-small button-quiet" onClick={() => setQ({ groupBy: [...q.groupBy, ''] })}>
            Add
          </button>
          <strong>Order by</strong>
          {list(
            q.orderBy,
            'orderBy',
            (o, set) => (
              <>
                {columnSelect(o.column, (v) => set({ column: v }), 'Order by', q.columns.map((c) => c.alias).filter(Boolean))}
                <label class="ws-toolbar">
                  <input type="checkbox" checked={o.desc} onChange={(e) => set({ desc: e.currentTarget.checked })} /> descending
                </label>
              </>
            ),
            { column: '', desc: false },
          )}
          <label>
            Limit
            <input class="mono" size={6} value={q.limit} onInput={(e) => setQ({ limit: e.currentTarget.value })} />
          </label>
        </div>
        <div class="ws-col">
          <div class="ws-toolbar">
            <strong class="grow">SQL</strong>
            <button type="button" class="button button-small button-quiet" onClick={() => void copyText(sql)}>
              Copy
            </button>
          </div>
          <pre class="mono" style={{ background: 'var(--bg)', padding: '8px', borderRadius: '6px', margin: 0, whiteSpace: 'pre-wrap' }} data-testid="qb-sql">
            {sql}
          </pre>
          <strong>Result (SQLite, in memory)</strong>
          {result && 'error' in result && <p class="tool-note is-warning">{result.error}</p>}
          {result && 'rows' in result && (
            <div style={{ overflow: 'auto', maxHeight: '420px' }}>
              <table class="ws-table" data-testid="qb-result">
                <thead>
                  <tr>
                    {result.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r, i) => (
                    <tr key={i}>
                      {r.map((v, j) => (
                        <td key={j} class="mono">
                          {v === null ? 'NULL' : String(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(QueryBuilder);
