import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';
import { isoWeek } from './calendar-maker';

const DAY = 86400000;

/** "3 days ago", "in 2 hours" — the largest unit that fits, like Intl.RelativeTimeFormat. */
export function timeAgo(then: Date, now: Date): string {
  const diff = then.getTime() - now.getTime();
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365.2425 * DAY],
    ['month', 30.436875 * DAY],
    ['week', 7 * DAY],
    ['day', DAY],
    ['hour', 3600000],
    ['minute', 60000],
    ['second', 1000],
  ];
  const fmt = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, ms] of units) if (Math.abs(diff) >= ms || unit === 'second') return fmt.format(Math.round(diff / ms), unit);
  return 'now';
}

export function toMilitary(text: string): string {
  const m = /^\s*(\d{1,2})(?::?(\d{2}))?(?::(\d{2}))?\s*([ap])\.?\s*m?\.?\s*$/i.exec(text);
  if (m) {
    let h = Number(m[1]) % 12;
    if ((m[4] as string).toLowerCase() === 'p') h += 12;
    return `${String(h).padStart(2, '0')}${m[2] ?? '00'}${m[3] ? `:${m[3]}` : ''} hours`;
  }
  const n = /^\s*(\d{1,2}):?(\d{2})(?::(\d{2}))?\s*(?:h|hrs|hours)?\s*$/i.exec(text);
  if (n) {
    const h = Number(n[1]);
    if (h > 24 || Number(n[2]) > 59) throw new ToolError(`"${text.trim()}" is not a time.`);
    const suffix = h >= 12 && h < 24 ? 'PM' : 'AM';
    return `${((h + 11) % 12) + 1}:${n[2]}${n[3] ? `:${n[3]}` : ''} ${suffix}`;
  }
  throw new ToolError(`"${text.trim()}" is not a time like 2:30 pm, 1430 or 14:30.`);
}

export const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export default defineTextTool({
  input: { label: 'Dates, times or years — one per line', sample: '2026-03-15\n2:45 pm\n1730\n2024\n2025-12-31T23:59:00', placeholder: 'One date, time or year per line' },
  output: { label: 'Answers' },
  options: [
    {
      key: 'what',
      label: 'Show',
      type: 'select',
      choices: [
        { value: 'all', label: 'Everything that fits each line' },
        { value: 'week', label: 'Week number (ISO 8601)' },
        { value: 'ago', label: 'Time ago / from now' },
        { value: 'military', label: '12-hour ⇄ 24-hour (military) time' },
        { value: 'leap', label: 'Leap year' },
      ],
      default: 'all',
    },
  ],
  runOnEmpty: false,
  run(input, o) {
    const now = new Date();
    const out = input
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((line) => {
        const t = line.trim();
        const answers: string[] = [];
        const want = (k: string) => o.what === 'all' || o.what === k;
        if (/^\d{4}$/.test(t)) {
          const y = Number(t);
          if (want('leap')) answers.push(isLeap(y) ? `${y} is a leap year (366 days)` : `${y} is not a leap year; next: ${Array.from({ length: 8 }, (_, i) => y + i + 1).find(isLeap)}`);
          if (want('week')) answers.push(`${isoWeek(new Date(y, 11, 28)).week} ISO weeks`);
        } else if (/\d{4}-\d{2}-\d{2}|\d{1,2}\s+\w+\s+\d{4}|\w+\s+\d{1,2},?\s+\d{4}/.test(t) && !Number.isNaN(Date.parse(t))) {
          const d = new Date(t.length === 10 ? `${t}T00:00:00` : t);
          if (want('week')) {
            const w = isoWeek(d);
            answers.push(
              `week ${w.week} of ${w.year} (${d.toLocaleDateString('en', { weekday: 'long' })}), day ${Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / DAY) + 1} of the year`,
            );
          }
          if (want('ago')) answers.push(timeAgo(d, now));
          if (want('leap')) answers.push(isLeap(d.getFullYear()) ? 'in a leap year' : 'not in a leap year');
        } else if (want('military')) {
          try {
            answers.push(toMilitary(t));
          } catch (e) {
            answers.push(e instanceof Error ? e.message : String(e));
          }
        }
        return `${t}  →  ${answers.join(' · ') || 'nothing to show for this line'}`;
      });
    return { output: out.join('\n'), info: `"Now" is ${now.toLocaleString()}.` };
  },
});
