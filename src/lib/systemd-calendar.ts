/** systemd calendar events (OnCalendar=): parsing, normal form, next elapse times and cron conversion. */
import { ToolError } from './errors';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** One component: null means "any"; otherwise the allowed values. */
type Values = number[] | null;

export interface CalendarSpec {
  readonly weekdays: Values;
  readonly years: Values;
  readonly months: Values;
  readonly days: Values;
  /** Days counted back from the end of the month (the "~" form): 1 = last day. */
  readonly fromEnd: boolean;
  readonly hours: Values;
  readonly minutes: Values;
  readonly seconds: Values;
  readonly utc: boolean;
  readonly zone?: string;
}

const SHORTHANDS: Record<string, string> = {
  minutely: '*-*-* *:*:00',
  hourly: '*-*-* *:00:00',
  daily: '*-*-* 00:00:00',
  monthly: '*-*-01 00:00:00',
  weekly: 'Mon *-*-* 00:00:00',
  yearly: '*-01-01 00:00:00',
  annually: '*-01-01 00:00:00',
  quarterly: '*-01,04,07,10-01 00:00:00',
  semiannually: '*-01,07-01 00:00:00',
};

function component(text: string, min: number, max: number, what: string): Values {
  if (text === '*') return null;
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|\d+)(?:\.\.(\d+))?(?:\/(\d+))?$/.exec(part);
    if (!m) throw new ToolError(`"${part}" is not a valid ${what}.`);
    const start = m[1] === '*' ? min : Number(m[1]);
    const end = m[2] !== undefined ? Number(m[2]) : m[3] !== undefined ? max : start;
    const step = m[3] !== undefined ? Number(m[3]) : 1;
    if (step < 1) throw new ToolError(`The repetition in "${part}" must be at least 1.`);
    if (start < min || end > max || start > end) throw new ToolError(`"${part}" is outside ${min}–${max} for the ${what}.`);
    for (let v = start; v <= end; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

function weekdays(text: string): Values {
  const out = new Set<number>();
  const index = (name: string): number => {
    const lower = name.toLowerCase();
    const i = LONG_DAYS.findIndex((d) => d === lower || d.slice(0, 3) === lower);
    if (i === -1) throw new ToolError(`"${name}" is not a weekday.`);
    return i;
  };
  for (const part of text.split(',')) {
    const [a, b] = part.split('..');
    if (!a) continue;
    if (b === undefined) out.add(index(a));
    else {
      let i = index(a);
      const end = index(b);
      for (let n = 0; n < 7; n++) {
        out.add(i);
        if (i === end) break;
        i = (i + 1) % 7;
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

export function parseCalendar(input: string): CalendarSpec {
  let text = input.trim().replace(/\s+/g, ' ');
  if (!text) throw new ToolError('Type a calendar expression such as "Mon..Fri 09:00" or "daily".');
  const shorthand = SHORTHANDS[text.toLowerCase()];
  if (shorthand) text = shorthand;
  const words = text.split(' ');
  let utc = false;
  let zone: string | undefined;
  const last = words[words.length - 1] ?? '';
  if (/^(UTC|GMT|Z)$/i.test(last)) {
    utc = true;
    words.pop();
  } else if (/^[A-Za-z]+\/[A-Za-z_]+/.test(last)) {
    zone = last;
    words.pop();
  }
  let wd: Values = null;
  if (words[0] && /^[A-Za-z]/.test(words[0])) wd = weekdays(words.shift() ?? '');
  let date = '*-*-*';
  let time = '00:00:00';
  for (const word of words) {
    if (word.includes('-') || word.includes('~')) date = word;
    else if (word.includes(':')) time = word;
    else throw new ToolError(`"${word}" is not a date (Y-M-D) or a time (H:M:S).`);
  }
  if (words.length === 0 && wd) time = '00:00:00';
  const fromEnd = date.includes('~');
  const dateParts = date.split(/[-~]/);
  if (dateParts.length === 2) dateParts.unshift('*');
  if (dateParts.length !== 3) throw new ToolError(`"${date}" is not a date like *-*-01 or 2026-06-*.`);
  const timeParts = time.split(':');
  if (timeParts.length === 2) timeParts.push('00');
  if (timeParts.length !== 3) throw new ToolError(`"${time}" is not a time like 09:30 or *:0/15.`);
  return {
    weekdays: wd,
    years: component(dateParts[0] ?? '*', 1970, 2199, 'year'),
    months: component(dateParts[1] ?? '*', 1, 12, 'month'),
    days: component(dateParts[2] ?? '*', 1, 31, 'day'),
    fromEnd,
    hours: component(timeParts[0] ?? '*', 0, 23, 'hour'),
    minutes: component(timeParts[1] ?? '*', 0, 59, 'minute'),
    seconds: component((timeParts[2] ?? '00').replace(/\.\d+$/, ''), 0, 59, 'second'),
    utc,
    ...(zone ? { zone } : {}),
  };
}

function compress(values: Values, pad: number): string {
  if (values === null) return '*';
  const pieces: string[] = [];
  let i = 0;
  while (i < values.length) {
    let j = i;
    while (j + 1 < values.length && (values[j + 1] ?? 0) === (values[j] ?? 0) + 1) j++;
    const a = String(values[i]).padStart(pad, '0');
    const b = String(values[j]).padStart(pad, '0');
    pieces.push(j - i >= 2 ? `${a}..${b}` : j === i ? a : `${a},${b}`);
    i = j + 1;
  }
  return pieces.join(',');
}

export function normalForm(spec: CalendarSpec): string {
  const wd = spec.weekdays ? `${compressDays(spec.weekdays)} ` : '';
  const date = `${compress(spec.years, 4)}-${compress(spec.months, 2)}${spec.fromEnd ? '~' : '-'}${compress(spec.days, 2)}`;
  const time = `${compress(spec.hours, 2)}:${compress(spec.minutes, 2)}:${compress(spec.seconds, 2)}`;
  return `${wd}${date} ${time}${spec.utc ? ' UTC' : spec.zone ? ` ${spec.zone}` : ''}`;
}

function compressDays(days: number[]): string {
  const order = days.map((d) => (d + 6) % 7).sort((a, b) => a - b);
  return compress(order, 0)
    .split(',')
    .map((part) =>
      part
        .split('..')
        .map((n) => DAYS[(Number(n) + 1) % 7])
        .join('..'),
    )
    .join(',');
}

const has = (values: Values, v: number): boolean => values === null || values.includes(v);
const range = (values: Values, min: number, max: number): number[] => values ?? Array.from({ length: max - min + 1 }, (_, i) => min + i);

/** The next `count` times after `from` that match, in UTC or the local time zone. */
export function nextElapses(spec: CalendarSpec, from: Date, count: number, utc: boolean): Date[] {
  const out: Date[] = [];
  const make = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date => (utc ? new Date(Date.UTC(y, mo, d, h, mi, s)) : new Date(y, mo, d, h, mi, s));
  const parts = (date: Date) => (utc ? { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate() } : { y: date.getFullYear(), m: date.getMonth(), d: date.getDate() });
  const start = parts(from);
  const hours = range(spec.hours, 0, 23);
  const minutes = range(spec.minutes, 0, 59);
  const seconds = range(spec.seconds, 0, 59);
  for (let offset = 0; offset < 366 * 30 && out.length < count; offset++) {
    const day = make(start.y, start.m, start.d + offset);
    const { y, m, d } = parts(day);
    if (!has(spec.years, y) || !has(spec.months, m + 1)) continue;
    const length = utc ? new Date(Date.UTC(y, m + 1, 0)).getUTCDate() : new Date(y, m + 1, 0).getDate();
    const dayNumber = spec.fromEnd ? length - d + 1 : d;
    if (!has(spec.days, dayNumber)) continue;
    const weekday = utc ? day.getUTCDay() : day.getDay();
    if (!has(spec.weekdays, weekday)) continue;
    for (const h of hours) {
      for (const mi of minutes) {
        for (const s of seconds) {
          const at = make(y, m, d, h, mi, s);
          if (at.getTime() > from.getTime()) {
            out.push(at);
            if (out.length >= count) return out;
          }
        }
      }
    }
    if (spec.years && y > (spec.years[spec.years.length - 1] ?? 0)) break;
  }
  return out;
}

/** cron "m h dom mon dow" → OnCalendar, with a warning when cron's day OR-rule differs from systemd's AND. */
export function cronToCalendar(cron: string): { calendar: string; warnings: string[] } {
  const fields = cron.trim().split(/\s+/);
  const warnings: string[] = [];
  const macros: Record<string, string> = { '@yearly': 'yearly', '@annually': 'yearly', '@monthly': 'monthly', '@weekly': 'weekly', '@daily': 'daily', '@midnight': 'daily', '@hourly': 'hourly' };
  const macro = macros[(fields[0] ?? '').toLowerCase()];
  if (macro) return { calendar: macro, warnings };
  if (fields[0] === '@reboot') return { calendar: '', warnings: ['@reboot has no calendar form; use OnBootSec= in the timer instead.'] };
  if (fields.length !== 5) throw new ToolError('A cron schedule has five fields: minute hour day-of-month month day-of-week.');
  const [mi, h, dom, mon, dow] = fields as [string, string, string, string, string];
  const conv = (f: string): string => f.replace(/^\*\/(\d+)$/, '0/$1').replace(/(\d+)-(\d+)(\/\d+)?/g, '$1..$2$3');
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const monthText = conv(mon.toLowerCase().replace(/[a-z]{3}/g, (name) => String(months.indexOf(name) + 1)));
  const dowText =
    dow === '*' || dow === '?'
      ? ''
      : dow
          .toLowerCase()
          .split(',')
          .map((part) => {
            const [rangePart, step] = part.split('/');
            if (step) warnings.push('A stepped day-of-week was expanded.');
            const names = (rangePart ?? '').split('-').map((x) => (/^\d$/.test(x) ? DAYS[Number(x) % 7] : x.charAt(0).toUpperCase() + x.slice(1, 3)));
            return names.join('..');
          })
          .join(',');
  if (dom !== '*' && dom !== '?' && dowText) warnings.push('cron runs when EITHER the day of month OR the weekday matches; systemd needs BOTH. Use two OnCalendar= lines to keep cron behaviour.');
  const date = `*-${
    monthText === '*'
      ? '*'
      : monthText
          .split(',')
          .map((v) => v.padStart(2, '0'))
          .join(',')
  }-${dom === '*' || dom === '?' ? '*' : conv(dom)}`;
  const time = `${h === '*' ? '*' : conv(h)}:${mi === '*' ? '*' : conv(mi)}:00`;
  return { calendar: `${dowText ? `${dowText} ` : ''}${date} ${time}`, warnings };
}

/** OnCalendar → cron when the expression fits cron's model. */
export function calendarToCron(spec: CalendarSpec): string | null {
  if (spec.years !== null || spec.fromEnd) return null;
  if (!(spec.seconds?.length === 1 && spec.seconds[0] === 0)) return null;
  const field = (values: Values): string => (values === null ? '*' : compress(values, 0).replace(/\.\./g, '-'));
  return `${field(spec.minutes)} ${field(spec.hours)} ${field(spec.days)} ${field(spec.months)} ${spec.weekdays ? compress(spec.weekdays, 0).replace(/\.\./g, '-') : '*'}`;
}
