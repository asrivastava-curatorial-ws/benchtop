/** format-number(), format-integer() and format-date(): numbers and dates as people write them. */
import { days, fromDays, secondsOf } from './cast';
import { err, type Moment, zoneText } from './types';

export interface DecimalFormat {
  decimal: string;
  grouping: string;
  percent: string;
  perMille: string;
  zero: string;
  digit: string;
  pattern: string;
  minus: string;
  exponent: string;
  infinity: string;
  nan: string;
}

export const DECIMAL_FORMAT: DecimalFormat = {
  decimal: '.',
  grouping: ',',
  percent: '%',
  perMille: '‰',
  zero: '0',
  digit: '#',
  pattern: ';',
  minus: '-',
  exponent: 'e',
  infinity: 'Infinity',
  nan: 'NaN',
};

/** Rounds the way format-number does: half to even on the decimal digits as written. */
function fixed(n: number, places: number): string {
  const text = plainDecimal(n);
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length <= places) return `${whole}.${fraction.padEnd(places, '0')}`;
  let digits = BigInt(whole + fraction.slice(0, places) || '0');
  const rest = fraction.slice(places);
  const half = `5${'0'.repeat(rest.length - 1)}`;
  if (rest > half || (rest === half && digits % 2n === 1n)) digits += 1n;
  const out = digits.toString().padStart(places + 1, '0');
  return `${out.slice(0, out.length - places)}.${out.slice(out.length - places)}`;
}

function plainDecimal(n: number): string {
  const text = String(n);
  const m = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!m) return text;
  const [, whole, fraction = '', power] = m;
  const digits = whole + fraction;
  const point = whole.length + Number(power);
  return point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits.padEnd(point, '0') : `${digits.slice(0, point)}.${digits.slice(point)}`;
}

export function formatNumber(n: number, picture: string, f: DecimalFormat = DECIMAL_FORMAT): string {
  if (Number.isNaN(n)) return f.nan;
  const zeroCode = f.zero.codePointAt(0) ?? 48;
  const isDigit = (c: string) => {
    const code = c.codePointAt(0) ?? 0;
    return code >= zeroCode && code <= zeroCode + 9;
  };
  const active = (c: string) => c === f.decimal || c === f.grouping || c === f.digit || isDigit(c);
  const pictures = picture.split(f.pattern);
  if (pictures.length > 2) err('FODF1310', `The picture "${picture}" has more than one "${f.pattern}".`);
  const negative = n < 0 || Object.is(n, -0);
  const second = negative && pictures.length === 2;
  const chars = [...(second ? pictures[1] : pictures[0])];
  const first = chars.findIndex(active);
  if (first < 0) err('FODF1310', `The picture "${picture}" has no digits in it.`);
  let last = chars.length - 1;
  while (!active(chars[last])) last--;
  const prefix = chars.slice(0, first).join('');
  const suffix = chars.slice(last + 1).join('');
  let core = chars.slice(first, last + 1);
  let scale = 1;
  const whole = prefix + suffix;
  if (whole.includes(f.percent)) scale = 100;
  else if (whole.includes(f.perMille)) scale = 1000;
  // 0.###e0
  let exponentDigits = 0;
  const e = core.indexOf(f.exponent);
  if (e > 0 && core.slice(e + 1).length && core.slice(e + 1).every(isDigit)) {
    exponentDigits = core.length - e - 1;
    core = core.slice(0, e);
  }
  const point = core.indexOf(f.decimal);
  const left = point < 0 ? core : core.slice(0, point);
  const right = point < 0 ? [] : core.slice(point + 1);
  if (left.concat(right).some((c) => !active(c))) err('FODF1310', `The picture "${picture}" has other characters between its digits.`);
  const count = (list: string[], test: (c: string) => boolean) => list.filter(test).length;
  let minWhole = count(left, isDigit);
  const minFraction = count(right, isDigit);
  const maxFraction = minFraction + count(right, (c) => c === f.digit);
  if (minWhole === 0 && maxFraction === 0) minWhole = 1;
  const groups: number[] = [];
  let seen = 0;
  for (let i = left.length - 1; i >= 0; i--) {
    if (left[i] === f.grouping) groups.push(seen);
    else seen++;
  }
  const even = groups.length > 0 && groups.every((g, i) => g === groups[0] * (i + 1)) && seen - groups[groups.length - 1] <= groups[0];
  let amount = Math.abs(n);
  let sign = second ? '' : negative && n !== 0 ? f.minus : negative && Object.is(n, -0) ? f.minus : '';
  if (!Number.isFinite(amount)) return `${sign}${prefix}${f.infinity}${suffix}`;
  let exponent = 0;
  if (exponentDigits) {
    const lead = Math.max(
      minWhole,
      count(left, (c) => isDigit(c)),
    );
    if (amount !== 0) {
      exponent = Math.floor(Math.log10(amount)) + 1 - lead;
      amount /= 10 ** exponent;
      if (Number(fixed(amount, maxFraction)) >= 10 ** lead) {
        amount /= 10;
        exponent++;
      }
    }
  } else if (scale !== 1) amount = Number((amount * scale).toPrecision(15));
  let [w, d = ''] = fixed(amount, maxFraction).split('.');
  while (d.length > minFraction && d.endsWith('0')) d = d.slice(0, -1);
  w = w.replace(/^0+/, '').padStart(minWhole, '0');
  if (w === '' && d === '') w = '0';
  if (/^0*$/.test(w + d) && !second && !Object.is(n, -0)) sign = '';
  let grouped = '';
  for (let i = 0; i < w.length; i++) {
    const after = w.length - i;
    if (i > 0 && (even ? after % groups[0] === 0 : groups.includes(after))) grouped += f.grouping;
    grouped += w[i];
  }
  const localise = (text: string) => (f.zero === '0' ? text : [...text].map((c) => (/\d/.test(c) ? String.fromCodePoint(zeroCode + Number(c)) : c)).join(''));
  const tail = exponentDigits ? `${f.exponent}${exponent < 0 ? f.minus : ''}${localise(String(Math.abs(exponent)).padStart(exponentDigits, '0'))}` : '';
  return `${sign}${prefix}${localise(grouped)}${d ? f.decimal + localise(d) : ''}${tail}${suffix}`;
}

/* ------------------------------------------------------------------ whole numbers -- */

export function roman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const parts: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let rest = n;
  let out = '';
  for (const [v, s] of parts)
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  return out;
}

export function letters(n: number): string {
  if (n <= 0) return String(n);
  let out = '';
  for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / 26)) out = String.fromCharCode(97 + ((rest - 1) % 26)) + out;
  return out;
}

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

export function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  for (const [size, name] of [
    [1e9, 'billion'],
    [1e6, 'million'],
    [1e3, 'thousand'],
    [100, 'hundred'],
  ] as const) {
    if (n >= size) return `${words(Math.floor(n / size))} ${name}${n % size ? ` ${n % size < 100 ? 'and ' : ''}${words(n % size)}` : ''}`;
  }
  return String(n);
}

const ORDINALS: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
/** twenty-six becomes twenty-sixth. */
const ordinalWords = (text: string): string => text.replace(/[a-z]+$/, (last) => ORDINALS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));

const suffixOf = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));

/** A whole number by a picture as xsl:number and format-integer take it: 1, 001, a, A, i, I, w, W, Ww, १, with ;o for ordinals. */
export function formatInteger(n: number, picture: string, group?: { separator: string; size: number }): string {
  const [form, modifier = ''] = picture.split(';');
  const minus = n < 0 ? '-' : '';
  const size = Math.abs(n);
  const ordinal = modifier.startsWith('o');
  const capital = (t: string) => t.replace(/(^|[ -])(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  let out: string;
  switch (form) {
    case 'a':
      out = letters(size);
      break;
    case 'A':
      out = letters(size).toUpperCase();
      break;
    case 'i':
      out = roman(size).toLowerCase();
      break;
    case 'I':
      out = roman(size);
      break;
    case 'w':
      out = ordinal ? ordinalWords(words(size)) : words(size);
      break;
    case 'W':
      out = (ordinal ? ordinalWords(words(size)) : words(size)).toUpperCase();
      break;
    case 'Ww':
      out = capital(ordinal ? ordinalWords(words(size)) : words(size));
      break;
    default: {
      const digits = [...form].filter((c) => /\p{Nd}/u.test(c));
      const mark = [...form].reverse().findIndex((c) => !/[\p{Nd}#]/u.test(c));
      const separator = mark > 0 ? [...form].reverse()[mark] : '';
      out = String(size).padStart(digits.length, '0');
      if (separator) out = out.replace(new RegExp(`\\B(?=(\\d{${mark}})+(?!\\d))`, 'g'), separator);
      else if (group?.separator && group.size > 0) out = out.replace(new RegExp(`\\B(?=(\\d{${group.size}})+(?!\\d))`, 'g'), group.separator);
      const zero = digits.length ? zeroFor(digits[0]) : 48;
      if (zero !== 48) out = out.replace(/\d/g, (c) => String.fromCodePoint(zero + Number(c)));
      if (ordinal) out += suffixOf(size);
      return minus + out;
    }
  }
  return minus + out;
}

/** The zero of the digits a character belongs to (Devanagari १ gives ०). */
function zeroFor(c: string): number {
  let code = c.codePointAt(0) ?? 48;
  while (code > 0 && /\p{Nd}/u.test(String.fromCodePoint(code - 1)) && Number(String.fromCodePoint(code).normalize('NFKC')) !== 0) code--;
  for (let i = 0; i < 10; i++) {
    const at = (c.codePointAt(0) ?? 48) - i;
    if (/\p{Nd}/u.test(String.fromCodePoint(at)) && !/\p{Nd}/u.test(String.fromCodePoint(at - 1))) return at;
  }
  return code;
}

/* ------------------------------------------------------------------------- dates -- */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function weekOf(m: Moment): { week: number; year: number } {
  const day = days(m.year, m.month, m.day);
  const weekday = (((day + 3) % 7) + 7) % 7;
  const thursday = fromDays(day - weekday + 3);
  return { week: Math.floor((day - weekday + 3 - days(thursday.year, 1, 1)) / 7) + 1, year: thursday.year };
}

/** [D01]/[M01]/[Y0001], [MNn], [H01]:[m01], [h]:[m01] [PN]… */
export function formatMoment(m: Moment, picture: string, has: 'date' | 'time' | 'both', language = 'en'): string {
  let out = '';
  let i = 0;
  const names = (kind: 'month' | 'weekday', width: 'long' | 'short', n: number): string => {
    if (language === 'en' || language === '') return (kind === 'month' ? MONTHS : WEEKDAYS)[n];
    try {
      const at = kind === 'month' ? new Date(Date.UTC(2024, n, 15)) : new Date(Date.UTC(2024, 0, 1 + n));
      return new Intl.DateTimeFormat(language, { [kind]: width, timeZone: 'UTC' }).format(at);
    } catch {
      return (kind === 'month' ? MONTHS : WEEKDAYS)[n];
    }
  };
  while (i < picture.length) {
    const c = picture[i];
    if (c === '[' && picture[i + 1] !== '[') {
      const close = picture.indexOf(']', i);
      if (close < 0) err('FOFD1340', `The picture "${picture}" has a "[" that is not closed.`);
      out += part(picture.slice(i + 1, close).replace(/\s/g, ''));
      i = close + 1;
      continue;
    }
    if ((c === '[' || c === ']') && picture[i + 1] === c) i++;
    out += c;
    i++;
  }
  return out;

  function part(marker: string): string {
    const m1 = /^([YMDdFWwHhPmsfZzCE])([^,]*)(?:,(\*|\d+)(?:-(\*|\d+))?)?$/.exec(marker);
    if (!m1) return err('FOFD1340', `"[${marker}]" is not a part of a date.`);
    const [, field, given, min, max] = m1;
    if (has === 'date' && 'HhPmsf'.includes(field)) err('FOFD1350', `A date has no "[${field}]".`);
    if (has === 'time' && 'YMDdFWwCE'.includes(field)) err('FOFD1350', `A time has no "[${field}]".`);
    const least = min && min !== '*' ? Number(min) : 0;
    const most = max && max !== '*' ? Number(max) : max === '*' || !min ? Number.POSITIVE_INFINITY : min === '*' ? Number.POSITIVE_INFINITY : Number(min);
    const ordinal = /[oc]$/.test(given) && given.length > 1;
    const form = ordinal ? given.slice(0, -1) : given;
    const number = (n: number, usual: string) => {
      const p = form || usual;
      if (/^[NnWwaAiI]/.test(p)) return formatInteger(n, p + (ordinal ? ';o' : ''));
      return formatInteger(n, `${p.padStart(Math.max(p.length, least), p.replace(/#/g, '')[0] === '1' ? '0' : (p[0] ?? '0'))}${ordinal ? ';o' : ''}`);
    };
    const named = (kind: 'month' | 'weekday', n: number) => {
      const wantShort = most <= 4;
      let name = names(kind, wantShort ? 'short' : 'long', n);
      if (Number.isFinite(most) && name.length > most) name = [...name].slice(0, most).join('');
      const p = form || (kind === 'weekday' ? 'n' : 'Nn');
      return p.startsWith('Nn') ? name : p.startsWith('N') ? name.toUpperCase() : name.toLowerCase();
    };
    switch (field) {
      case 'Y': {
        if (/^[NnWwaAiI]/.test(form)) return number(Math.abs(m.year), '1');
        const width = Number.isFinite(most) ? most : form.replace(/[^\p{Nd}#]/gu, '').length === 2 ? 2 : Number.POSITIVE_INFINITY;
        return number(Number.isFinite(width) ? Math.abs(m.year) % 10 ** width : Math.abs(m.year), '1');
      }
      case 'M':
        return /^[Nn]/.test(form) ? named('month', m.month - 1) : number(m.month, '1');
      case 'D':
        return number(m.day, '1');
      case 'd':
        return number(days(m.year, m.month, m.day) - days(m.year, 1, 1) + 1, '1');
      case 'F': {
        const weekday = (((days(m.year, m.month, m.day) + 3) % 7) + 7) % 7;
        return form === '' || /^[Nn]/.test(form) ? named('weekday', weekday) : number(weekday + 1, '1');
      }
      case 'W':
        return number(weekOf(m).week, '1');
      case 'w':
        return number(Math.floor((m.day - 1 + ((((days(m.year, m.month, 1) + 3) % 7) + 7) % 7)) / 7) + 1, '1');
      case 'H':
        return number(m.hour, '1');
      case 'h':
        return number(m.hour % 12 || 12, '1');
      case 'P': {
        const half = m.hour < 12 ? 'am' : 'pm';
        const p = form || 'n';
        return p.startsWith('Nn') ? half[0].toUpperCase() + half.slice(1) : p.startsWith('N') ? half.toUpperCase() : half;
      }
      case 'm':
        return number(m.minute, '01');
      case 's':
        return number(Math.floor(m.second), '01');
      case 'f': {
        const width = Math.max(form.length || 1, least);
        const digits = String(Math.round((m.second % 1) * 1e6)).padStart(6, '0');
        const whole = form === '' || form === '1' ? digits.replace(/0+$/, '').padEnd(Math.max(1, least), '0') : digits.slice(0, width);
        return Number.isFinite(most) ? whole.slice(0, most) : whole;
      }
      case 'Z':
      case 'z': {
        if (m.zone === null) return '';
        if (form === 'Z') return m.zone === 0 ? 'Z' : zoneText(m.zone);
        const text = m.zone === 0 ? '+00:00' : zoneText(m.zone);
        const shown = form === '0' || form === '1' ? text.replace(/([+-])0?(\d+):00/, '$1$2') : /^\d{4}$/.test(form) ? text.replace(':', '') : text;
        return field === 'z' ? `GMT${shown}` : shown;
      }
      default:
        return field === 'C' ? 'ISO' : m.year < 0 ? 'BC' : 'AD';
    }
  }
}

export { secondsOf };
