/** Failure mode and effects analysis: a worksheet with severity, occurrence and detection, RPN, priorities, a Pareto chart and CSV in and out. */
import { useMemo, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { svgDataUrl } from '../../lib/markdown-doc';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

export interface FmeaRow {
  readonly id: string;
  item: string;
  mode: string;
  effect: string;
  s: number;
  cause: string;
  o: number;
  controls: string;
  d: number;
  action: string;
  owner: string;
  due: string;
  s2: number;
  o2: number;
  d2: number;
}

const COLUMNS: readonly [keyof FmeaRow, string][] = [
  ['item', 'Item / function'],
  ['mode', 'Failure mode'],
  ['effect', 'Effect'],
  ['s', 'S'],
  ['cause', 'Cause'],
  ['o', 'O'],
  ['controls', 'Current controls'],
  ['d', 'D'],
  ['action', 'Recommended action'],
  ['owner', 'Owner'],
  ['due', 'Due'],
  ['s2', 'S after'],
  ['o2', 'O after'],
  ['d2', 'D after'],
];

const blank = (): FmeaRow => ({ id: uid(), item: '', mode: '', effect: '', s: 5, cause: '', o: 5, controls: '', d: 5, action: '', owner: '', due: '', s2: 0, o2: 0, d2: 0 });

const STARTER: FmeaRow[] = [
  {
    ...blank(),
    item: 'Exhibit motor drive',
    mode: 'Motor overheats',
    effect: 'Exhibit stops; burn risk to touch',
    s: 8,
    cause: 'Blocked ventilation',
    o: 4,
    controls: 'Weekly visual check',
    d: 6,
    action: 'Add thermal cut-out and temperature alarm',
    owner: 'Workshop',
  },
  {
    ...blank(),
    item: 'Touch kiosk',
    mode: 'Screen unresponsive',
    effect: 'Visitors cannot use exhibit',
    s: 5,
    cause: 'Software freeze',
    o: 6,
    controls: 'Daily restart',
    d: 3,
    action: 'Watchdog that restarts the app',
    owner: 'IT',
  },
  {
    ...blank(),
    item: 'Emergency stop',
    mode: 'Fails to cut power',
    effect: 'Injury possible',
    s: 10,
    cause: 'Contactor welded',
    o: 2,
    controls: 'Monthly functional test',
    d: 4,
    action: 'Dual-channel safety relay',
    owner: 'Electrical',
  },
];

export const rpn = (r: Pick<FmeaRow, 's' | 'o' | 'd'>): number => r.s * r.o * r.d;

/** H/M/L by severity first, then RPN — a plain rule, not the AIAG-VDA action-priority table. */
export function priority(r: Pick<FmeaRow, 's' | 'o' | 'd'>): 'High' | 'Medium' | 'Low' {
  const n = rpn(r);
  if ((r.s >= 9 && r.o >= 3) || n >= 200) return 'High';
  if (r.s >= 9 || n >= 100 || (r.s >= 7 && r.o >= 5)) return 'Medium';
  return 'Low';
}

const cell = (s: string | number) => {
  const t = String(s);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function toCsv(rows: FmeaRow[]): string {
  const head = [...COLUMNS.map(([, label]) => label), 'RPN', 'Priority', 'RPN after'];
  const lines = rows.map((r) => [...COLUMNS.map(([k]) => r[k] as string | number), rpn(r), priority(r), r.s2 && r.o2 && r.d2 ? rpn({ s: r.s2, o: r.o2, d: r.d2 }) : ''].map(cell).join(','));
  return [head.map(cell).join(','), ...lines].join('\n');
}

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

export function fromCsv(text: string): FmeaRow[] {
  const [head, ...body] = parseCsvRows(text);
  if (!head) return [];
  const index = new Map(head.map((h, i) => [h.trim().toLowerCase(), i]));
  return body.map((cells) => {
    const r = blank();
    for (const [k, label] of COLUMNS) {
      const i = index.get(label.toLowerCase());
      if (i === undefined) continue;
      const v = cells[i] ?? '';
      if (typeof r[k] === 'number') (r as unknown as Record<string, number>)[k] = Math.max(0, Math.min(10, Math.round(Number(v) || 0)));
      else (r as unknown as Record<string, string>)[k] = v;
    }
    return r;
  });
}

function pareto(rows: FmeaRow[]): string {
  const sorted = [...rows].sort((a, b) => rpn(b) - rpn(a)).slice(0, 12);
  const total = sorted.reduce((a, r) => a + rpn(r), 0) || 1;
  const w = 640;
  const h = 260;
  const bw = (w - 60) / Math.max(1, sorted.length);
  const max = Math.max(1, ...sorted.map(rpn));
  let run = 0;
  const pts: string[] = [];
  const bars = sorted.map((r, i) => {
    run += rpn(r);
    const x = 40 + i * bw;
    const bh = (rpn(r) / max) * (h - 70);
    pts.push(`${x + bw / 2},${h - 40 - (run / total) * (h - 70)}`);
    const colour = priority(r) === 'High' ? '#cf222e' : priority(r) === 'Medium' ? '#bf8700' : '#2f81f7';
    const label = (r.mode || r.item || `#${i + 1}`).slice(0, 14);
    return `<rect x="${x + 2}" y="${h - 40 - bh}" width="${bw - 4}" height="${bh}" rx="3" fill="${colour}"><title>${esc(r.mode)}: RPN ${rpn(r)}</title></rect><text x="${x + bw / 2}" y="${h - 26}" font-size="9" text-anchor="middle" fill="#57606a">${esc(label)}</text><text x="${x + bw / 2}" y="${h - 44 - bh}" font-size="10" text-anchor="middle" fill="#1f2328">${rpn(r)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif"><rect width="100%" height="100%" fill="#fff"/><text x="40" y="18" font-size="13" fill="#1f2328">Risk priority numbers, highest first (line: cumulative share)</text>${bars.join('')}<polyline points="${pts.join(' ')}" fill="none" stroke="#1f2328" stroke-width="1.5"/><line x1="36" y1="${h - 40}" x2="${w - 16}" y2="${h - 40}" stroke="#8c959f"/></svg>`;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function Fmea() {
  const [rows, setRows, ready] = useDocument<FmeaRow[]>(
    'fmea',
    () => STARTER,
    (v) => (Array.isArray(v) ? (v as FmeaRow[]) : null),
  );
  const [sort, setSort] = useState<'order' | 'rpn'>('order');
  const shown = useMemo(() => (sort === 'rpn' ? [...rows].sort((a, b) => rpn(b) - rpn(a)) : rows), [rows, sort]);
  const chart = useMemo(() => pareto(rows), [rows]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const edit = (id: string, key: keyof FmeaRow, value: string): void =>
    setRows(rows.map((r) => (r.id === id ? { ...r, [key]: typeof r[key] === 'number' ? Math.max(0, Math.min(10, Math.round(Number(value) || 0))) : value } : r)));
  const counts = { High: 0, Medium: 0, Low: 0 };
  for (const r of rows) counts[priority(r)] += 1;
  return (
    <section class="ws-main" data-testid="fmea">
      <div class="ws-toolbar">
        <button type="button" class="button button-small" data-testid="fmea-add" onClick={() => setRows([...rows, blank()])}>
          Add row
        </button>
        <label class="ws-toolbar">
          <input type="checkbox" checked={sort === 'rpn'} onChange={(e) => setSort(e.currentTarget.checked ? 'rpn' : 'order')} /> Sort by RPN
        </label>
        <span class="grow ws-muted" data-testid="fmea-summary">
          {rows.length} failure modes · {counts.High} high, {counts.Medium} medium, {counts.Low} low priority
        </span>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            void pickFile('.csv').then(async (f) => {
              if (f) setRows(fromCsv(await f.text()));
            })
          }
        >
          Open CSV
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('fmea.csv', toCsv(rows), 'text/csv')}>
          Save CSV
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('fmea-pareto.svg', chart, 'image/svg+xml')}>
          Save chart
        </button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table class="ws-table fmea-table">
          <thead>
            <tr>
              {COLUMNS.map(([k, label]) => (
                <th key={k}>{label}</th>
              ))}
              <th>RPN</th>
              <th>Priority</th>
              <th>After</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                {COLUMNS.map(([k, label]) => (
                  <td key={k}>
                    {typeof r[k] === 'number' ? (
                      <input
                        type="number"
                        min={k.endsWith('2') ? 0 : 1}
                        max={10}
                        value={r[k] as number}
                        aria-label={label}
                        style={{ width: '3.5em' }}
                        onInput={(e) => edit(r.id, k, e.currentTarget.value)}
                      />
                    ) : (
                      <textarea rows={2} value={r[k] as string} aria-label={label} onInput={(e) => edit(r.id, k, e.currentTarget.value)} />
                    )}
                  </td>
                ))}
                <td class="mono">{rpn(r)}</td>
                <td>
                  <span class={`ws-pill${priority(r) === 'Low' ? '' : ' is-warn'}`}>{priority(r)}</span>
                </td>
                <td class="mono">{r.s2 && r.o2 && r.d2 ? rpn({ s: r.s2, o: r.o2, d: r.d2 }) : '—'}</td>
                <td>
                  <Sure class="button button-small button-quiet" sure="Delete?" onConfirm={() => setRows(rows.filter((x) => x.id !== r.id))}>
                    ✕
                  </Sure>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <img src={svgDataUrl(chart)} alt="Pareto chart of risk priority numbers" style={{ maxWidth: '100%', borderRadius: '6px' }} />
      <p class="ws-muted">
        S, O and D run 1–10 (10 worst; for detection, 10 means the failure is unlikely to be caught). Priority here is a simple rule — severity 9–10 with occurrence 3 or more, or RPN 200 and over, is
        high — not the AIAG-VDA action-priority table.
      </p>
    </section>
  );
}

export default defineWorkspaceTool(Fmea);
