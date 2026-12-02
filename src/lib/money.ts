/**
 * Money for the Money Tracker, Bill Splitter and Trip Planner: amounts kept as whole minor units
 * (paise, cents) so sums never drift, formatted the way each currency is written (rupees with lakh
 * and crore grouping), split into parts that always add up to the whole, and dates as YYYY-MM-DD.
 */

export interface Currency {
  readonly code: string;
  readonly name: string;
  /** The locale whose grouping the amounts use (en-IN for 1,00,000). */
  readonly locale: string;
}

export const CURRENCIES: readonly Currency[] = [
  { code: 'INR', name: 'Indian rupee', locale: 'en-IN' },
  { code: 'USD', name: 'US dollar', locale: 'en-US' },
  { code: 'EUR', name: 'Euro', locale: 'en-IE' },
  { code: 'GBP', name: 'Pound sterling', locale: 'en-GB' },
  { code: 'AED', name: 'UAE dirham', locale: 'en-AE' },
  { code: 'SGD', name: 'Singapore dollar', locale: 'en-SG' },
  { code: 'AUD', name: 'Australian dollar', locale: 'en-AU' },
  { code: 'CAD', name: 'Canadian dollar', locale: 'en-CA' },
  { code: 'JPY', name: 'Japanese yen', locale: 'ja-JP' },
  { code: 'CNY', name: 'Chinese yuan', locale: 'zh-CN' },
  { code: 'THB', name: 'Thai baht', locale: 'th-TH' },
  { code: 'LKR', name: 'Sri Lankan rupee', locale: 'en-LK' },
  { code: 'NPR', name: 'Nepalese rupee', locale: 'en-NP' },
  { code: 'BDT', name: 'Bangladeshi taka', locale: 'en-BD' },
  { code: 'MYR', name: 'Malaysian ringgit', locale: 'en-MY' },
  { code: 'CHF', name: 'Swiss franc', locale: 'de-CH' },
];

export const currencyOf = (code: string): Currency => CURRENCIES.find((c) => c.code === code) ?? (CURRENCIES[0] as Currency);

const decimalCache = new Map<string, number>();

/** Digits after the point: 2 for rupees, 0 for yen. */
export function decimalsOf(code: string): number {
  let digits = decimalCache.get(code);
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      digits = 2;
    }
    decimalCache.set(code, digits);
  }
  return digits;
}

const formatters = new Map<string, Intl.NumberFormat>();

/** "₹1,23,456.50"; whole amounts drop the paise unless `exact`. */
export function formatMoney(minor: number, code: string, exact = false): string {
  const digits = decimalsOf(code);
  const whole = minor % 10 ** digits === 0 && !exact;
  const key = `${code}:${whole}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.NumberFormat(currencyOf(code).locale, { style: 'currency', currency: code, minimumFractionDigits: whole ? 0 : digits, maximumFractionDigits: digits });
    formatters.set(key, format);
  }
  return format.format(minor / 10 ** digits);
}

/** The amount typed (with or without symbols and grouping) in minor units, or null. */
export function parseMoney(text: string, code: string): number | null {
  let clean = text.replace(/[\s\u00a0,']/g, '').replace(/[^\d.\-+]/g, '');
  if (/^\(.*\)$/.test(text.trim())) clean = `-${clean}`;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(clean)) return null;
  const value = Number(clean);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10 ** decimalsOf(code));
}

/** The amount for an input box: "1500.5" (no grouping, so it can be edited). */
export const plainMoney = (minor: number, code: string): string => {
  const digits = decimalsOf(code);
  return minor % 10 ** digits === 0 ? String(minor / 10 ** digits) : (minor / 10 ** digits).toFixed(digits);
};

/**
 * Splits a whole into parts in proportion to weights, in whole minor units that add up exactly:
 * each part is rounded down and the leftover units go to the largest remainders.
 */
export function apportion(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (sum <= 0 || weights.length === 0) return weights.map(() => 0);
  const sign = total < 0 ? -1 : 1;
  const whole = Math.abs(total);
  const exact = weights.map((w) => (Math.max(0, w) / sum) * whole);
  const parts = exact.map(Math.floor);
  let left = whole - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((value, i) => ({ i, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) parts[(order[k] as { i: number }).i]++;
  return parts.map((p) => p * sign);
}

/* ------------------------------------------------------------------- dates -- */

const pad = (n: number) => String(n).padStart(2, '0');

export const isoDate = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const today = (): string => isoDate(new Date());

export const isIsoDate = (text: unknown): text is string => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`));

/** The date `days` after an ISO date. */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return isoDate(new Date(y, m - 1, d + days));
}

/** Whole days from one ISO date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A date as banks and spreadsheets write it, as YYYY-MM-DD: 2026-12-02, 02/12/2026 and 02-12-26
 * (day first, as in India), 2 Dec 2026, Dec 2, 2026.  Null when it cannot be read.
 */
export function parseDate(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  const make = (y: number, mo: number, d: number): string | null => {
    const year = y < 100 ? 2000 + y : y;
    const date = new Date(year, mo - 1, d);
    return date.getFullYear() === year && date.getMonth() === mo - 1 && date.getDate() === d ? isoDate(date) : null;
  };
  if (m) return make(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(t);
  if (m) return make(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -](\d{2,4})\b/.exec(t);
  if (m && MONTHS.includes(m[2] as string)) return make(Number(m[3]), MONTHS.indexOf(m[2] as string) + 1, Number(m[1]));
  m = /^([a-z]{3})[a-z]* (\d{1,2}) (\d{4})\b/.exec(t);
  if (m && MONTHS.includes(m[1] as string)) return make(Number(m[3]), MONTHS.indexOf(m[1] as string) + 1, Number(m[2]));
  return null;
}

/* --------------------------------------------------------------------- CSV -- */

/** Rows of a CSV file (commas or semicolons, quoted fields, CRLF or LF). */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\ufeff/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i] as string;
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

export const csvCell = (value: string | number): string => {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (rows: readonly (readonly (string | number)[])[]): string => `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
