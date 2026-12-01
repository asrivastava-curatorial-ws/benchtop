import { esc, figure, INK, MUTED } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { exclusiveTime, type PlanNode, parsePgPlan, planWarnings } from '../../lib/pg-plan';
import { splitSql } from '../../lib/sql-split';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, city TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, total REAL, placed TEXT);
CREATE INDEX orders_customer ON orders(customer_id);

-- The last statement is the one explained.
SELECT c.city, COUNT(*) AS n, SUM(o.total) AS revenue
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.placed >= '2026-01-01'
GROUP BY c.city
ORDER BY revenue DESC;`;

interface Row {
  readonly depth: number;
  readonly label: string;
  readonly value: number;
  readonly note: string;
}

function barChart(rows: readonly Row[], unit: string, title: string): string {
  const max = Math.max(1e-9, ...rows.map((row) => row.value));
  const labelW = Math.min(520, Math.max(220, ...rows.map((row) => row.depth * 14 + row.label.length * 6.6 + 16)));
  const barW = 300;
  const width = labelW + barW + 140;
  const top = 36;
  const body = rows
    .map((row, index) => {
      const y = top + index * 24;
      const w = (row.value / max) * barW;
      return `<text x='${10 + row.depth * 14}' y='${y + 15}' font-size='12' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(row.label)}</text><rect x='${labelW}' y='${y + 4}' width='${Math.max(1, w)}' height='14' rx='2' fill='#4c7dbf'/><text x='${labelW + Math.max(1, w) + 6}' y='${y + 15}' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${esc(row.note || `${row.value.toLocaleString('en', { maximumFractionDigits: 2 })} ${unit}`)}</text>`;
    })
    .join('');
  return figure(width, top + rows.length * 24 + 14, body, title);
}

function sqliteTree(rows: readonly (readonly unknown[])[]): { text: string; chart: Row[]; warnings: string[] } {
  const children = new Map<number, { id: number; detail: string }[]>();
  for (const row of rows) {
    const [id, parent, , detail] = row;
    const list = children.get(Number(parent)) ?? [];
    list.push({ id: Number(id), detail: String(detail) });
    children.set(Number(parent), list);
  }
  const lines: string[] = [];
  const chart: Row[] = [];
  const warnings: string[] = [];
  const walk = (parent: number, depth: number): void => {
    for (const child of children.get(parent) ?? []) {
      lines.push(`${'   '.repeat(depth)}${depth ? '└─ ' : ''}${child.detail}`);
      chart.push({
        depth,
        label: child.detail,
        value: /^SCAN /.test(child.detail) ? 3 : /USE TEMP B-TREE/.test(child.detail) ? 2 : 1,
        note: /^SCAN /.test(child.detail)
          ? 'reads every row'
          : /USE TEMP B-TREE/.test(child.detail)
            ? 'sorts in a temporary tree'
            : /USING (COVERING )?INDEX|PRIMARY KEY/.test(child.detail)
              ? 'uses an index'
              : '',
      });
      if (/^SCAN \w+$/.test(child.detail) || /^SCAN \w+ AS \w+$/.test(child.detail)) warnings.push(`${child.detail}: a full table scan. An index on the columns in its WHERE or JOIN may avoid it.`);
      if (/AUTOMATIC (COVERING|PARTIAL)? ?INDEX/.test(child.detail))
        warnings.push(`${child.detail}: SQLite builds a temporary index for this query each time; creating that index permanently would be faster.`);
      if (/USE TEMP B-TREE FOR (ORDER|GROUP) BY/.test(child.detail)) warnings.push(`${child.detail}: an index whose column order matches the ORDER BY or GROUP BY would skip this sort.`);
      walk(child.id, depth + 1);
    }
  };
  walk(0, 0);
  return { text: lines.join('\n'), chart, warnings };
}

async function explainSqlite(script: string, runQuery: boolean) {
  const statements = splitSql(script);
  const last = statements.pop();
  if (!last) throw new ToolError('There is no statement to explain.');
  const initSqlJs = (await import('sql.js')).default as unknown as (config: object) => Promise<import('sql.js').SqlJsStatic>;
  const wasmUrl = (await import('sql.js/dist/sql-wasm-browser.wasm?url')).default;
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database();
  try {
    statements.forEach((statement, index) => {
      try {
        db.run(statement);
      } catch (error) {
        throw new ToolError(`Statement ${index + 1} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    let plan: (readonly unknown[])[] = [];
    try {
      plan = db.exec(`EXPLAIN QUERY PLAN ${last}`)[0]?.values ?? [];
    } catch (error) {
      throw new ToolError(`The last statement could not be explained: ${error instanceof Error ? error.message : String(error)}`);
    }
    const tree = sqliteTree(plan);
    const fields: Field[] = [
      { label: 'Setup statements', value: String(statements.length) },
      { label: 'Plan steps', value: String(plan.length) },
    ];
    let output = `QUERY PLAN\n${tree.text || '(SQLite reported no plan steps)'}`;
    if (runQuery) {
      const started = performance.now();
      const result = db.exec(last);
      const ms = performance.now() - started;
      const rows = result.reduce((sum, part) => sum + part.values.length, 0);
      fields.push({ label: 'Rows returned', value: rows.toLocaleString('en') }, { label: 'Run time', value: `${ms.toFixed(2)} ms` });
    }
    const bytecode = db.exec(`EXPLAIN ${last}`)[0]?.values ?? [];
    output += `\n\nBytecode (${bytecode.length} instructions)\naddr  opcode           p1    p2    p3    p4\n${bytecode.map((row) => `${String(row[0]).padEnd(6)}${String(row[1]).padEnd(17)}${String(row[2]).padEnd(6)}${String(row[3]).padEnd(6)}${String(row[4]).padEnd(6)}${row[5] === null ? '' : String(row[5])}`).join('\n')}`;
    return { output, fields, warnings: tree.warnings, preview: tree.chart.length ? { kind: 'svg' as const, svg: barChart(tree.chart, '', 'SQLite query plan') } : undefined };
  } finally {
    db.close();
  }
}

function postgres(input: string) {
  const { root, planning, execution } = parsePgPlan(input);
  const lines: string[] = [];
  const chart: Row[] = [];
  const analyzed = root.actualTime !== undefined;
  const walk = (node: PlanNode, depth: number): void => {
    const own = exclusiveTime(node);
    const name = `${node.type}${node.relation ? ` on ${node.relation}` : ''}`;
    const cost = node.totalCost !== undefined ? `cost ${node.startupCost ?? 0}..${node.totalCost}` : '';
    const rows = node.planRows !== undefined ? `est. ${node.planRows.toLocaleString('en')} rows` : '';
    const actual = node.actualRows !== undefined ? `got ${node.actualRows.toLocaleString('en')} rows × ${node.loops ?? 1} loops, ${(own ?? 0).toFixed(3)} ms own time` : '';
    lines.push(`${'   '.repeat(depth)}${depth ? '└─ ' : ''}${name}  (${[cost, rows, actual].filter(Boolean).join('; ')})`);
    for (const detail of node.detail) lines.push(`${'   '.repeat(depth + 1)}${detail}`);
    chart.push({ depth, label: name, value: analyzed ? (own ?? 0) : (node.totalCost ?? 0) - node.children.reduce((sum, child) => sum + (child.totalCost ?? 0), 0), note: '' });
    for (const child of node.children) walk(child, depth + 1);
  };
  walk(root, 0);
  const fields: Field[] = [
    { label: 'Top node', value: root.type },
    { label: 'Total cost', value: root.totalCost !== undefined ? root.totalCost.toLocaleString('en') : '—' },
    { label: 'Estimated rows', value: root.planRows !== undefined ? root.planRows.toLocaleString('en') : '—' },
  ];
  if (planning !== undefined) fields.push({ label: 'Planning time', value: `${planning} ms` });
  if (execution !== undefined) fields.push({ label: 'Execution time', value: `${execution} ms` });
  return {
    output: lines.join('\n'),
    fields,
    warnings: planWarnings(root),
    preview: { kind: 'svg' as const, svg: barChart(chart, analyzed ? 'ms' : 'cost', analyzed ? 'Time spent in each node (excluding children)' : 'Estimated cost of each node (excluding children)') },
  };
}

export default defineTextTool({
  input: { label: 'SQL script or EXPLAIN output', language: 'sql', sample: SAMPLE },
  output: { label: 'Plan' },
  options: [
    {
      key: 'engine',
      label: 'Database',
      type: 'segmented',
      choices: [
        { value: 'sqlite', label: 'SQLite (runs here)' },
        { value: 'postgres', label: 'PostgreSQL (paste EXPLAIN output)' },
      ],
      default: 'sqlite',
    },
    { key: 'run', label: 'Also run the query and time it', type: 'toggle', default: true, showIf: (v) => v.engine === 'sqlite' },
  ],
  async run(input, o) {
    if (o.engine === 'postgres') return postgres(input);
    const result = await explainSqlite(input, o.run);
    return result.preview ? result : { output: result.output, fields: result.fields, warnings: result.warnings };
  },
});
