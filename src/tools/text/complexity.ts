import { cyclomatic, findFunctions, nloc, tokens } from '../../lib/code-functions';
import { esc, figure, INK, MUTED } from '../../lib/eng/plot';
import { readSources } from '../../lib/source-files';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `==> billing.py <==
def price(order, customer):
    total = 0
    for line in order.lines:
        if line.qty <= 0:
            continue
        unit = line.unit_price
        if customer.is_student and line.kind == "ticket":
            unit *= 0.5
        elif customer.is_senior or customer.is_child:
            unit *= 0.6
        total += unit * line.qty
    return round(total, 2)

==> booking.ts <==
export function seatFor(show: Show, party: number): Seat | null {
  for (const row of show.rows) {
    let run = 0;
    for (const seat of row.seats) {
      run = seat.free ? run + 1 : 0;
      if (run === party) return seat;
    }
  }
  return party > 1 && show.allowSplit ? seatFor(show, 1) : null;
}

const label = (seat: Seat) => {
  return seat.vip ? 'VIP ' + seat.code : seat.code;
};
`;

export interface Metric {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly nloc: number;
  readonly ccn: number;
  readonly tokens: number;
  readonly params: number;
  readonly depth: number;
}

export function measure(path: string, text: string): Metric[] {
  return findFunctions(path, text).map((fn) => ({
    name: fn.name,
    file: fn.file,
    line: fn.line,
    nloc: nloc(fn.ownBody),
    ccn: cyclomatic(fn),
    tokens: tokens(fn.ownBody),
    params: fn.params,
    depth: fn.depth,
  }));
}

function chart(metrics: readonly Metric[], limit: number): string {
  const top = [...metrics].sort((a, b) => b.ccn - a.ccn).slice(0, 20);
  const max = Math.max(limit, ...top.map((m) => m.ccn));
  const labelW = 260;
  const barW = 320;
  const rowH = 22;
  const body = top
    .map((m, i) => {
      const y = 40 + i * rowH;
      const w = (m.ccn / max) * barW;
      const name = `${m.name} (${m.file.split('/').pop() ?? m.file}:${m.line})`;
      return `<text x='${labelW - 8}' y='${y + 14}' text-anchor='end' font-size='11' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(name.length > 40 ? `${name.slice(0, 39)}…` : name)}</text><rect x='${labelW}' y='${y + 3}' width='${Math.max(2, w)}' height='15' rx='2' fill='${m.ccn > limit ? '#c0392b' : '#4c7dbf'}'/><text x='${labelW + Math.max(2, w) + 6}' y='${y + 14}' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${m.ccn}</text>`;
    })
    .join('');
  const lx = labelW + (limit / max) * barW;
  const guide = `<path d='M${lx} 34V${40 + top.length * rowH}' stroke='#c0392b' stroke-dasharray='4 3'/><text x='${lx + 4}' y='32' font-size='10' fill='#c0392b' font-family='Barlow, system-ui, sans-serif'>limit ${limit}</text>`;
  return figure(labelW + barW + 60, 50 + top.length * rowH, body + guide, 'Most complex functions (cyclomatic complexity)');
}

export default defineTextTool({
  input: { label: 'Project ZIP, a source file, or files with ==> path <== headers', binary: true, accept: '.zip,.js,.ts,.tsx,.jsx,.py,.c,.cpp,.h,.java,.go,.rs,.cs,.php,.swift,.kt', sample: SAMPLE },
  output: { label: 'Functions' },
  options: [
    { key: 'ccn', label: 'Warn above complexity', type: 'number', default: 15, min: 1, max: 100, step: 1 },
    { key: 'length', label: 'Warn above lines of code', type: 'number', default: 100, min: 5, max: 5000, step: 5 },
    { key: 'params', label: 'Warn above parameters', type: 'number', default: 6, min: 1, max: 50, step: 1 },
    {
      key: 'sort',
      label: 'Sort by',
      type: 'segmented',
      choices: [
        { value: 'ccn', label: 'Complexity' },
        { value: 'nloc', label: 'Length' },
        { value: 'file', label: 'File' },
      ],
      default: 'ccn',
    },
    { key: 'csv', label: 'Output as CSV', type: 'toggle', default: false },
  ],
  async run(input, o, ctx) {
    const bytes = ctx.file?.bytes ?? null;
    let files = await readSources(input, bytes);
    if (files.length === 1 && ctx.file && !(bytes && bytes[0] === 0x50 && bytes[1] === 0x4b)) files = [{ path: ctx.file.name, text: files[0]?.text ?? '' }];
    const metrics = files.flatMap((file) => measure(file.path, file.text));
    if (metrics.length === 0) return { output: '', info: files.length ? 'No functions were found in these files.' : 'Paste code or open a file.' };
    const sorted = [...metrics].sort((a, b) => (o.sort === 'file' ? a.file.localeCompare(b.file) || a.line - b.line : o.sort === 'nloc' ? b.nloc - a.nloc : b.ccn - a.ccn));
    const total = metrics.reduce((s, m) => s + m.nloc, 0);
    const avg = metrics.reduce((s, m) => s + m.ccn, 0) / metrics.length;
    const over = metrics.filter((m) => m.ccn > o.ccn || m.nloc > o.length || m.params > o.params);
    const fields: Field[] = [
      { label: 'Files', value: String(files.length) },
      { label: 'Functions', value: String(metrics.length) },
      { label: 'Lines of code in functions', value: total.toLocaleString('en') },
      { label: 'Average complexity', value: avg.toFixed(2) },
      { label: 'Highest complexity', value: String(Math.max(...metrics.map((m) => m.ccn))) },
      { label: 'Over a limit', value: String(over.length) },
    ];
    const warnings = over
      .slice(0, 50)
      .map(
        (m) =>
          `${m.file}:${m.line} ${m.name} — ${[m.ccn > o.ccn ? `complexity ${m.ccn}` : '', m.nloc > o.length ? `${m.nloc} lines` : '', m.params > o.params ? `${m.params} parameters` : ''].filter(Boolean).join(', ')}`,
      );
    const output = o.csv
      ? [
          'file,line,function,nloc,ccn,tokens,params,max_nesting',
          ...sorted.map((m) => [m.file, m.line, m.name, m.nloc, m.ccn, m.tokens, m.params, m.depth].map((v) => (/[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(',')),
        ].join('\n')
      : [
          '  NLOC   CCN  token  param  nest  function@line@file',
          ...sorted.map(
            (m) =>
              `${String(m.nloc).padStart(6)}${String(m.ccn).padStart(6)}${String(m.tokens).padStart(7)}${String(m.params).padStart(7)}${String(m.depth).padStart(6)}  ${m.name}@${m.line}@${m.file}`,
          ),
        ].join('\n');
    return { output, fields, warnings, preview: { kind: 'svg', svg: chart(metrics, o.ccn) } };
  },
});
