/** Turning values from one type into another, comparing them, and date and duration arithmetic. */
import { ATOM_TYPES } from './parse';
import { Atom, type Atomic, type AtomType, atomText, dec, err, int, isNumeric, type Moment, type NameValue, type Span, untyped, value } from './types';

const DAY = 86400;

export function days(y: number, m: number, d: number): number {
  const year = m <= 2 ? y - 1 : y;
  const era = Math.floor(year / 400);
  const yoe = year - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

export function fromDays(z: number): { year: number; month: number; day: number } {
  const n = z + 719468;
  const era = Math.floor(n / 146097);
  const doe = n - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day: doy - Math.floor((153 * mp + 2) / 5) + 1 };
}

const lastDay = (y: number, m: number) => (m === 2 ? (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);

/** Seconds since 1970 in UTC (or as if UTC when there is no zone). */
export const secondsOf = (m: Moment, implicit = 0): number => days(m.year, m.month, m.day) * DAY + m.hour * 3600 + m.minute * 60 + m.second - (m.zone ?? implicit) * 60;

export function momentAt(seconds: number, zone: number | null): Moment {
  const local = seconds + (zone ?? 0) * 60;
  const day = Math.floor(local / DAY);
  const rest = local - day * DAY;
  return { ...fromDays(day), hour: Math.floor(rest / 3600), minute: Math.floor((rest % 3600) / 60), second: Math.round((rest % 60) * 1e6) / 1e6, zone };
}

const ZONE = '(Z|[+-]\\d\\d:\\d\\d)?';
const FORMS: Partial<Record<AtomType, RegExp>> = {
  date: new RegExp(`^(-?\\d{4,})-(\\d\\d)-(\\d\\d)${ZONE}$`),
  dateTime: new RegExp(`^(-?\\d{4,})-(\\d\\d)-(\\d\\d)T(\\d\\d):(\\d\\d):(\\d\\d(?:\\.\\d+)?)${ZONE}$`),
  time: new RegExp(`^(\\d\\d):(\\d\\d):(\\d\\d(?:\\.\\d+)?)${ZONE}$`),
  gYear: new RegExp(`^(-?\\d{4,})${ZONE}$`),
  gYearMonth: new RegExp(`^(-?\\d{4,})-(\\d\\d)${ZONE}$`),
  gMonth: new RegExp(`^--(\\d\\d)${ZONE}$`),
  gMonthDay: new RegExp(`^--(\\d\\d)-(\\d\\d)${ZONE}$`),
  gDay: new RegExp(`^---(\\d\\d)${ZONE}$`),
};

const zoneOf = (text: string | undefined): number | null => {
  if (!text) return null;
  if (text === 'Z') return 0;
  const n = Number(text.slice(1, 3)) * 60 + Number(text.slice(4, 6));
  return text[0] === '-' ? -n : n;
};

function parseMoment(type: AtomType, text: string): Moment | null {
  const m = FORMS[type]?.exec(text);
  if (!m) return null;
  const n = (i: number) => Number(m[i]);
  const base: Moment = { year: 1972, month: 1, day: 1, hour: 0, minute: 0, second: 0, zone: zoneOf(m[m.length - 1]) };
  let out: Moment;
  switch (type) {
    case 'date':
      out = { ...base, year: n(1), month: n(2), day: n(3) };
      break;
    case 'dateTime':
      out = { ...base, year: n(1), month: n(2), day: n(3), hour: n(4), minute: n(5), second: n(6) };
      break;
    case 'time':
      out = { ...base, hour: n(1), minute: n(2), second: n(3) };
      break;
    case 'gYear':
      out = { ...base, year: n(1) };
      break;
    case 'gYearMonth':
      out = { ...base, year: n(1), month: n(2) };
      break;
    case 'gMonth':
      out = { ...base, month: n(1) };
      break;
    case 'gMonthDay':
      out = { ...base, month: n(1), day: n(2) };
      break;
    default:
      out = { ...base, day: n(1) };
  }
  if (out.month < 1 || out.month > 12 || out.day < 1 || out.day > lastDay(out.year, out.month) || out.hour > 24 || out.minute > 59 || out.second >= 60) return null;
  if (out.hour === 24) return out.minute || out.second ? null : momentAt(secondsOf({ ...out, hour: 0 }, 0) + DAY + (out.zone ?? 0) * 60 - (out.zone ?? 0) * 60, out.zone);
  return out;
}

const DURATION = /^(-)?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

function parseSpan(type: AtomType, text: string): Span | null {
  const m = DURATION.exec(text);
  if (!m || text.endsWith('T') || /^-?P$/.test(text)) return null;
  const [, sign, y, mo, d, h, mi, s] = m;
  if (type === 'dayTimeDuration' && (y || mo)) return null;
  if (type === 'yearMonthDuration' && (d || h || mi || s)) return null;
  const k = sign ? -1 : 1;
  return { months: k * (Number(y ?? 0) * 12 + Number(mo ?? 0)) || 0, seconds: k * (Number(d ?? 0) * DAY + Number(h ?? 0) * 3600 + Number(mi ?? 0) * 60 + Number(s ?? 0)) || 0 };
}

export function parseDouble(text: string): number {
  const t = text.trim();
  if (t === 'INF' || t === '+INF') return Number.POSITIVE_INFINITY;
  if (t === '-INF') return Number.NEGATIVE_INFINITY;
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t) ? Number(t) : Number.NaN;
}

/** number(): never fails; what is not a number is NaN. */
export function toNumber(a: Atomic | undefined): number {
  if (a === undefined) return Number.NaN;
  if (typeof a === 'number') return a;
  if (typeof a === 'boolean') return a ? 1 : 0;
  if (typeof a === 'string') return parseDouble(a);
  if (a.type === 'integer' || a.type === 'decimal') return a.value;
  return a.type === 'untyped' ? parseDouble(a.value) : Number.NaN;
}

const INTEGER_RANGE: Record<string, [number, number]> = {
  nonNegativeInteger: [0, Number.POSITIVE_INFINITY],
  positiveInteger: [1, Number.POSITIVE_INFINITY],
  nonPositiveInteger: [Number.NEGATIVE_INFINITY, 0],
  negativeInteger: [Number.NEGATIVE_INFINITY, -1],
  int: [-2147483648, 2147483647],
  short: [-32768, 32767],
  byte: [-128, 127],
  unsignedInt: [0, 4294967295],
  unsignedShort: [0, 65535],
  unsignedByte: [0, 255],
  unsignedLong: [0, Number.POSITIVE_INFINITY],
};

/** Makes a value of the named xs: type, or fails as the cast rules say. */
export function castTo(a: Atomic, name: string, resolve?: (prefix: string) => string | undefined): Atomic {
  const type = ATOM_TYPES[name];
  if (!type) return err('XPST0051', `There is no type xs:${name}.`);
  const from = typeof a === 'object' ? a.type : typeof a;
  if (type === 'any' || type === from) return a;
  const text = atomText(a);
  const bad = (): never => err('FORG0001', `"${text}" is not a valid xs:${name}.`);
  const textual = from === 'string' || from === 'untyped';
  switch (type) {
    case 'string': {
      if (name === 'string') return text;
      if (name === 'normalizedString') return text.replace(/[\t\n\r]/g, ' ');
      const token = text.replace(/\s+/g, ' ').trim();
      if (name === 'NCName' && !/^[\p{L}_][\p{L}\p{N}._\-·]*$/u.test(token)) bad();
      return token;
    }
    case 'untyped':
      return untyped(text);
    case 'boolean': {
      if (typeof a === 'number' || isNumeric(a)) return value(a) !== 0 && !Number.isNaN(value(a));
      const t = text.trim();
      return t === 'true' || t === '1' ? true : t === 'false' || t === '0' ? false : bad();
    }
    case 'double':
    case 'numeric': {
      if (type === 'numeric' && isNumeric(a)) return a;
      if (typeof a === 'boolean') return a ? 1 : 0;
      if (isNumeric(a)) return value(a);
      if (!textual) return bad();
      const n = parseDouble(text);
      return Number.isNaN(n) && text.trim() !== 'NaN' ? bad() : n;
    }
    case 'decimal':
    case 'integer': {
      let n: number;
      if (typeof a === 'boolean') n = a ? 1 : 0;
      else if (isNumeric(a)) {
        n = value(a);
        if (!Number.isFinite(n)) return err('FOCA0002', `${text} cannot be a whole or decimal number.`);
      } else {
        const t = text.trim();
        if (!textual || !(type === 'integer' ? /^[+-]?\d+$/ : /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/).test(t)) return bad();
        n = Number(t);
      }
      if (type === 'decimal') return dec(n);
      n = Math.trunc(n);
      const range = INTEGER_RANGE[name];
      if (range && (n < range[0] || n > range[1])) return bad();
      return int(n);
    }
    case 'anyURI':
      return new Atom('anyURI', text.trim());
    case 'QName': {
      if (!textual) return bad();
      const [prefix, local] = text.trim().includes(':') ? text.trim().split(':') : ['', text.trim()];
      const uri = prefix ? resolve?.(prefix) : (resolve?.('') ?? '');
      if (prefix && !uri) return err('FONS0004', `The prefix "${prefix}" is not declared.`);
      return new Atom('QName', { prefix, local, uri: uri ?? '' } satisfies NameValue);
    }
    case 'hexBinary':
      if (from === 'base64Binary') return new Atom('hexBinary', [...atob(String((a as Atom).value))].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(''));
      return /^([0-9a-fA-F]{2})*$/.test(text.trim()) ? new Atom('hexBinary', text.trim().toUpperCase()) : bad();
    case 'base64Binary':
      if (from === 'hexBinary') return new Atom('base64Binary', btoa((text.match(/../g) ?? []).map((h) => String.fromCharCode(Number.parseInt(h, 16))).join('')));
      return /^[A-Za-z0-9+/\s]*={0,2}$/.test(text.trim()) ? new Atom('base64Binary', text.replace(/\s/g, '')) : bad();
    case 'duration':
    case 'dayTimeDuration':
    case 'yearMonthDuration': {
      if (typeof a === 'object' && (a.type === 'duration' || a.type === 'dayTimeDuration' || a.type === 'yearMonthDuration')) {
        const span = a.value as Span;
        return new Atom(type, type === 'dayTimeDuration' ? { months: 0, seconds: span.seconds } : type === 'yearMonthDuration' ? { months: span.months, seconds: 0 } : span);
      }
      const span = textual ? parseSpan(type, text.trim()) : null;
      return span ? new Atom(type, span) : bad();
    }
    default: {
      if (typeof a === 'object' && (a.type === 'dateTime' || a.type === 'date')) {
        const m = a.value as Moment;
        if (type === 'time' && a.type === 'date') return bad();
        const cleared: Moment =
          type === 'date' ? { ...m, hour: 0, minute: 0, second: 0 } : type === 'time' ? { ...m, year: 1972, month: 1, day: 1 } : type === 'dateTime' ? m : { ...m, hour: 0, minute: 0, second: 0 };
        return new Atom(type, cleared);
      }
      const m = textual ? parseMoment(type, text.trim()) : null;
      return m ? new Atom(type, m) : bad();
    }
  }
}

const isSpan = (a: Atomic): a is Atom => a instanceof Atom && (a.type === 'dayTimeDuration' || a.type === 'yearMonthDuration' || a.type === 'duration');
const isMoment = (a: Atomic): a is Atom => a instanceof Atom && ['date', 'time', 'dateTime', 'gYear', 'gYearMonth', 'gMonth', 'gMonthDay', 'gDay'].includes(a.type);

/** a compared with b: below zero, zero or above; NaN when they have no order (NaN itself). */
export function compare(a: Atomic, b: Atomic, implicitZone = 0): number {
  if (isNumeric(a) && isNumeric(b)) return value(a) - value(b) || (value(a) === value(b) ? 0 : Number.NaN);
  const textish = (x: Atomic) => typeof x === 'string' || (x instanceof Atom && (x.type === 'untyped' || x.type === 'anyURI'));
  if (textish(a) && textish(b)) {
    const x = atomText(a);
    const y = atomText(b);
    if (x === y) return 0;
    // By code point, as XPath orders text.
    const p = [...x];
    const q = [...y];
    for (let i = 0; i < Math.min(p.length, q.length); i++) if (p[i] !== q[i]) return (p[i].codePointAt(0) ?? 0) - (q[i].codePointAt(0) ?? 0);
    return p.length - q.length;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (isMoment(a) && isMoment(b) && a.type === b.type) return secondsOf(a.value, implicitZone) - secondsOf(b.value, implicitZone);
  if (isSpan(a) && isSpan(b)) return a.value.months - b.value.months || a.value.seconds - b.value.seconds;
  if (a instanceof Atom && b instanceof Atom && a.type === b.type) {
    if (a.type === 'QName') return a.value.uri === b.value.uri && a.value.local === b.value.local ? 0 : 1;
    return a.value === b.value ? 0 : a.value < b.value ? -1 : 1;
  }
  const say = (x: Atomic) => (x instanceof Atom ? `xs:${x.type === 'untyped' ? 'untypedAtomic' : x.type}` : `xs:${typeof x === 'number' ? 'double' : typeof x}`);
  return err('XPTY0004', `${say(a)} and ${say(b)} cannot be compared.`);
}

export function addSpan(at: Atom, span: Span, sign: number): Atom {
  const m = at.value as Moment;
  let year = m.year;
  let month = m.month;
  let day = m.day;
  if (span.months) {
    const total = year * 12 + (month - 1) + sign * span.months;
    year = Math.floor(total / 12);
    month = total - year * 12 + 1;
    day = Math.min(day, lastDay(year, month));
  }
  const moved = momentAt(secondsOf({ ...m, year, month, day, zone: 0 }) + sign * span.seconds, null);
  if (at.type === 'time') return new Atom('time', { ...moved, year: 1972, month: 1, day: 1, zone: m.zone });
  return new Atom(at.type, { ...moved, ...(at.type === 'date' ? { hour: 0, minute: 0, second: 0 } : {}), zone: m.zone });
}

/** + - * div idiv mod on two values. */
export function arithmetic(op: string, x: Atomic, y: Atomic, implicitZone = 0): Atomic {
  const plain = (a: Atomic): Atomic => (a instanceof Atom && a.type === 'untyped' ? (castTo(a, 'double') as number) : a);
  const a = plain(x);
  const b = plain(y);
  if (isNumeric(a) && isNumeric(b)) {
    const p = value(a);
    const q = value(b);
    const whole = a instanceof Atom && b instanceof Atom;
    const ints = whole && a.type === 'integer' && b.type === 'integer';
    const wrap = (n: number): Atomic => (ints ? int(n) : whole ? dec(Number.isInteger(n) ? n : Number(n.toPrecision(15))) : n);
    switch (op) {
      case '+':
        return wrap(p + q);
      case '-':
        return wrap(p - q);
      case '*':
        return wrap(p * q);
      case 'div':
        if (whole && q === 0) return err('FOAR0001', 'Division by zero.');
        return whole ? dec(p / q) : p / q;
      case 'idiv':
        if (q === 0) return err('FOAR0001', 'Division by zero.');
        if (Number.isNaN(p / q) || !Number.isFinite(p)) return err('FOAR0002', 'The result is not a whole number.');
        return int(Math.trunc(p / q));
      default:
        if (whole && q === 0) return err('FOAR0001', 'Division by zero.');
        return wrap(p % q);
    }
  }
  if (isMoment(a) && isMoment(b) && op === '-' && a.type === b.type) return new Atom('dayTimeDuration', { months: 0, seconds: secondsOf(a.value, implicitZone) - secondsOf(b.value, implicitZone) });
  if (isMoment(a) && isSpan(b) && (op === '+' || op === '-')) return addSpan(a, b.value, op === '+' ? 1 : -1);
  if (isSpan(a) && isMoment(b) && op === '+') return addSpan(b, a.value, 1);
  if (isSpan(a) && isSpan(b)) {
    if (op === '+' || op === '-') {
      const k = op === '+' ? 1 : -1;
      return new Atom(a.type, { months: a.value.months + k * b.value.months, seconds: a.value.seconds + k * b.value.seconds });
    }
    if (op === 'div') return dec(a.type === 'yearMonthDuration' ? a.value.months / b.value.months : a.value.seconds / b.value.seconds);
  }
  if (isSpan(a) && isNumeric(b) && (op === '*' || op === 'div')) {
    const k = op === '*' ? value(b) : 1 / value(b);
    return new Atom(a.type, { months: Math.round(a.value.months * k), seconds: a.value.seconds * k });
  }
  if (isNumeric(a) && isSpan(b) && op === '*') return arithmetic(op, b, a);
  const say = (v: Atomic) => (v instanceof Atom ? `xs:${v.type}` : `xs:${typeof v === 'number' ? 'double' : typeof v}`);
  return err('XPTY0004', `"${op}" cannot be used on ${say(a)} and ${say(b)}.`);
}
