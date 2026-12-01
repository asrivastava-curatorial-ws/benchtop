import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** ISO 8601 week number and week-year of a date. */
export function isoWeek(d: Date): { week: number; year: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { week: Math.ceil(((t.getTime() - start.getTime()) / 86400000 + 1) / 7), year: t.getUTCFullYear() };
}

export function monthGrid(year: number, month: number, mondayFirst: boolean): (number | null)[][] {
  const first = new Date(year, month, 1).getDay();
  const offset = mondayFirst ? (first + 6) % 7 : first;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(offset).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, r) => cells.slice(r * 7, r * 7 + 7));
}

export default defineTextTool({
  input: {
    label: 'Holidays and notes (optional, "YYYY-MM-DD text" per line)',
    sample: '2026-01-26 Republic Day\n2026-08-15 Independence Day\n2026-10-02 Gandhi Jayanti',
    placeholder: '2026-01-26 Republic Day',
  },
  output: { label: 'Calendar' },
  options: [
    { key: 'year', label: 'Year', type: 'number', default: 2026, min: 1583, max: 9999, step: 1 },
    {
      key: 'month',
      label: 'Month',
      type: 'select',
      choices: [
        { value: '0', label: 'Whole year' },
        ...['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => ({ value: String(i + 1), label: m })),
      ],
      default: '0',
    },
    { key: 'monday', label: 'Weeks start on Monday', type: 'toggle', default: true },
    { key: 'weeks', label: 'Show ISO week numbers', type: 'toggle', default: true },
    {
      key: 'format',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'text', label: 'Text' },
        { value: 'html', label: 'HTML (printable)' },
        { value: 'ics', label: 'iCalendar (.ics)' },
      ],
      default: 'text',
    },
  ],
  run(input, o) {
    const year = Math.round(Number(o.year));
    const months = o.month === '0' ? Array.from({ length: 12 }, (_, i) => i) : [Number(o.month) - 1];
    const notes = new Map<string, string>();
    for (const line of input.split(/\r?\n/)) {
      const m = /^\s*(\d{4}-\d{2}-\d{2})\s+(.+)$/.exec(line);
      if (m) notes.set(m[1] as string, (m[2] as string).trim());
      else if (line.trim()) throw new ToolError(`"${line.trim()}" is not "YYYY-MM-DD text".`);
    }
    const names = o.monday ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const key = (m: number, d: number) => `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const monthName = (m: number) => new Date(year, m, 1).toLocaleString('en', { month: 'long' });
    if (o.format === 'ics') {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
      const events = [...notes]
        .filter(([d]) => d.startsWith(String(year)))
        .map(
          ([d, text], i) =>
            `BEGIN:VEVENT\r\nUID:benchtop-${d}-${i}@calendar\r\nDTSTAMP:${stamp}Z\r\nDTSTART;VALUE=DATE:${d.replace(/-/g, '')}\r\nSUMMARY:${text.replace(/[,;\\]/g, (c) => `\\${c}`)}\r\nEND:VEVENT`,
        );
      return {
        output: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Benchtop//Calendar//EN\r\n${events.join('\r\n')}${events.length ? '\r\n' : ''}END:VCALENDAR\r\n`,
        filename: `calendar-${year}.ics`,
        info: `${events.length} events from your list.`,
      };
    }
    if (o.format === 'html') {
      const blocks = months.map((m) => {
        const rows = monthGrid(year, m, !!o.monday)
          .map((week) => {
            const firstDay = week.find((d) => d !== null);
            const wk = o.weeks && firstDay ? `<td class="wk">${isoWeek(new Date(year, m, firstDay)).week}</td>` : o.weeks ? '<td class="wk"></td>' : '';
            return `<tr>${wk}${week.map((d) => (d ? `<td${notes.has(key(m, d)) ? ` class="note" title="${esc(notes.get(key(m, d)) as string)}"` : ''}>${d}</td>` : '<td></td>')).join('')}</tr>`;
          })
          .join('');
        const list = [...notes]
          .filter(([d]) => d.startsWith(key(m, 1).slice(0, 7)))
          .map(([d, t]) => `<li>${Number(d.slice(8))} — ${esc(t)}</li>`)
          .join('');
        return `<section><h2>${monthName(m)} ${year}</h2><table><tr>${o.weeks ? '<th class="wk">Wk</th>' : ''}${names.map((n) => `<th>${n}</th>`).join('')}</tr>${rows}</table>${list ? `<ul>${list}</ul>` : ''}</section>`;
      });
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Calendar ${year}</title><style>body{font-family:system-ui,sans-serif;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px;padding:16px}h2{font-size:16px;margin:0 0 6px}table{border-collapse:collapse;width:100%}td,th{text-align:center;padding:3px;font-size:13px}th{color:#57606a}.wk{color:#8c959f;font-size:11px}.note{background:#ffd8b5;border-radius:4px;font-weight:700}ul{font-size:12px;padding-left:16px}@media print{body{gap:8px}}</style></head><body>${blocks.join('')}</body></html>`;
      return { output: html, language: 'html', filename: `calendar-${year}.html`, preview: { kind: 'html', html } };
    }
    const text = months
      .map((m) => {
        const head = `${monthName(m)} ${year}`;
        const lines = [head.padStart(Math.floor((22 + head.length) / 2) + (o.weeks ? 3 : 0)), `${o.weeks ? 'Wk ' : ''}${names.join(' ')}`];
        for (const week of monthGrid(year, m, !!o.monday)) {
          const firstDay = week.find((d) => d !== null);
          lines.push(
            `${o.weeks ? `${String(firstDay ? isoWeek(new Date(year, m, firstDay)).week : '').padStart(2)} ` : ''}${week.map((d) => (d ? (notes.has(key(m, d)) ? `${String(d).padStart(2)}*`.slice(-2) : String(d).padStart(2)) : '  ')).join(' ')}`,
          );
        }
        const marked = [...notes].filter(([d]) => d.startsWith(key(m, 1).slice(0, 7))).map(([d, t]) => `  ${d.slice(8)}* ${t}`);
        return [...lines, ...marked].join('\n');
      })
      .join('\n\n');
    return {
      output: text,
      fields: [
        { label: 'Leap year', value: leap ? 'yes (366 days)' : 'no (365 days)' },
        { label: 'ISO weeks in the year', value: String(isoWeek(new Date(year, 11, 28)).week) },
      ],
    };
  },
});
