/**
 * Values in XPath: a sequence is a plain array of items. Strings, booleans and doubles are the
 * JavaScript values; every other atomic type is an Atom that names its type.
 */
import { ToolError } from '../../errors';
import { isAttr, stringValue, type XNode } from '../dom';

export class XPathError extends ToolError {
  constructor(
    readonly code: string,
    message: string,
    /** Where in the expression, when known. */
    readonly offset?: number,
  ) {
    super(message);
    this.name = 'XPathError';
  }
}

export const err = (code: string, message: string): never => {
  throw new XPathError(code, message);
};

/** A point in time without its zone applied: the fields as written, and the zone in minutes. */
export interface Moment {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** With its fraction. */
  second: number;
  zone: number | null;
}

export interface Span {
  months: number;
  seconds: number;
}

export interface NameValue {
  prefix: string;
  local: string;
  uri: string;
}

export type AtomType =
  | 'integer'
  | 'decimal'
  | 'untyped'
  | 'date'
  | 'time'
  | 'dateTime'
  | 'gYear'
  | 'gYearMonth'
  | 'gMonth'
  | 'gMonthDay'
  | 'gDay'
  | 'duration'
  | 'dayTimeDuration'
  | 'yearMonthDuration'
  | 'QName'
  | 'anyURI'
  | 'hexBinary'
  | 'base64Binary';

export class Atom {
  constructor(
    readonly type: AtomType,
    // biome-ignore lint/suspicious/noExplicitAny: each type keeps its own kind of value.
    readonly value: any,
  ) {}
}

export class Fn {
  constructor(
    readonly name: string,
    readonly arity: number,
    readonly call: (args: Item[][], c: Ctx) => Item[],
  ) {}
}

export class XMap {
  /** By a key that tells types that compare equal as one. */
  readonly entries = new Map<string, { key: Atomic; value: Item[] }>();
  static keyOf(k: Atomic): string {
    if (typeof k === 'number') return `n${k}`;
    if (typeof k === 'boolean') return `b${k}`;
    if (typeof k === 'string') return `s${k}`;
    if (k.type === 'integer' || k.type === 'decimal') return `n${k.value}`;
    if (k.type === 'untyped' || k.type === 'anyURI') return `s${k.value}`;
    return `${k.type}${JSON.stringify(k.value)}`;
  }
  get(k: Atomic): Item[] | undefined {
    return this.entries.get(XMap.keyOf(k))?.value;
  }
  with(k: Atomic, value: Item[]): XMap {
    const out = new XMap();
    for (const [id, e] of this.entries) out.entries.set(id, e);
    out.entries.set(XMap.keyOf(k), { key: k, value });
    return out;
  }
}

export class XArray {
  constructor(readonly members: Item[][]) {}
}

export type Atomic = string | number | boolean | Atom;
export type Item = Atomic | XNode | Fn | XMap | XArray;

export type Scope = { name: string; value: Item[]; up: Scope } | null;

/** What an expression is evaluated in. */
export interface Ctx {
  item: Item | undefined;
  pos: number;
  size: number;
  vars: Scope;
  /** The host's own (XSLT keeps the current item, group, keys… here). */
  // biome-ignore lint/suspicious/noExplicitAny: each host has its own shape.
  host?: any;
  /** XPath 1.0 rules for comparing and converting. */
  compat: boolean;
  now: Date;
  /** Reads a document or a text by address, for doc() and unparsed-text(). */
  load?: (href: string, as: 'xml' | 'text' | 'json') => { doc?: XNode; text?: string };
}

export const isNode = (i: unknown): i is XNode => typeof i === 'object' && i !== null && 'nodeType' in i;
export const isAtomic = (i: Item): i is Atomic => typeof i !== 'object' || i instanceof Atom;

export function lookup(vars: Scope, name: string): Item[] | undefined {
  for (let s = vars; s; s = s.up) if (s.name === name) return s.value;
  return undefined;
}

export const isInt = (a: Atomic): boolean => a instanceof Atom && a.type === 'integer';
export const isNumeric = (a: Atomic): boolean => typeof a === 'number' || (a instanceof Atom && (a.type === 'integer' || a.type === 'decimal'));
export const int = (n: number): Atom => new Atom('integer', n === 0 ? 0 : n);
export const dec = (n: number): Atom => new Atom('decimal', n === 0 ? 0 : n);
export const untyped = (s: string): Atom => new Atom('untyped', s);

/** The number in a numeric atomic value. */
export const value = (a: Atomic): number => (a instanceof Atom ? (a.value as number) : (a as number));

const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0');

export function zoneText(zone: number | null): string {
  if (zone === null) return '';
  if (zone === 0) return 'Z';
  return `${zone < 0 ? '-' : '+'}${pad(Math.trunc(Math.abs(zone) / 60))}:${pad(Math.abs(zone) % 60)}`;
}

const secondText = (s: number) => {
  const whole = Math.floor(s);
  const rest = Math.round((s - whole) * 1e6);
  return pad(whole) + (rest ? `.${String(rest).padStart(6, '0').replace(/0+$/, '')}` : '');
};

/** A plain decimal, never with an exponent. */
export function decimalText(n: number): string {
  if (Number.isInteger(n)) return BigInt(n).toString();
  const text = String(n);
  if (!/e/i.test(text)) return text;
  return n.toFixed(Math.min(100, Math.max(0, 17 - Math.floor(Math.log10(Math.abs(n)))))).replace(/\.?0+$/, '');
}

export function doubleText(n: number, compat = false): string {
  if (Number.isNaN(n)) return 'NaN';
  if (!Number.isFinite(n)) return compat ? (n > 0 ? 'Infinity' : '-Infinity') : n > 0 ? 'INF' : '-INF';
  if (n === 0) return compat || !Object.is(n, -0) ? '0' : '-0';
  const size = Math.abs(n);
  if (compat || (size >= 1e-6 && size < 1e6)) return decimalText(n);
  const [mantissa, exponent] = n.toExponential().split('e');
  return `${mantissa.includes('.') ? mantissa : `${mantissa}.0`}E${Number(exponent)}`;
}

function spanText(type: AtomType, span: Span): string {
  const { months, seconds } = span;
  const negative = months < 0 || seconds < 0;
  const m = Math.abs(months);
  const s = Math.abs(seconds);
  let out = `${negative ? '-' : ''}P`;
  const years = Math.trunc(m / 12);
  if (years) out += `${years}Y`;
  if (m % 12) out += `${m % 12}M`;
  if (type !== 'yearMonthDuration') {
    const days = Math.trunc(s / 86400);
    if (days) out += `${days}D`;
    const hours = Math.trunc((s % 86400) / 3600);
    const minutes = Math.trunc((s % 3600) / 60);
    const rest = Math.round((s % 60) * 1e6) / 1e6;
    if (hours || minutes || rest) out += `T${hours ? `${hours}H` : ''}${minutes ? `${minutes}M` : ''}${rest ? `${decimalText(rest)}S` : ''}`;
  }
  if (/^-?P$/.test(out)) return type === 'yearMonthDuration' ? 'P0M' : 'PT0S';
  return out;
}

export function momentText(type: AtomType, m: Moment): string {
  const date = `${m.year < 0 ? '-' : ''}${pad(m.year, 4)}-${pad(m.month)}-${pad(m.day)}`;
  const time = `${pad(m.hour)}:${pad(m.minute)}:${secondText(m.second)}`;
  const zone = zoneText(m.zone);
  switch (type) {
    case 'date':
      return date + zone;
    case 'time':
      return time + zone;
    case 'gYear':
      return `${m.year < 0 ? '-' : ''}${pad(m.year, 4)}${zone}`;
    case 'gYearMonth':
      return `${pad(m.year, 4)}-${pad(m.month)}${zone}`;
    case 'gMonth':
      return `--${pad(m.month)}${zone}`;
    case 'gMonthDay':
      return `--${pad(m.month)}-${pad(m.day)}${zone}`;
    case 'gDay':
      return `---${pad(m.day)}${zone}`;
    default:
      return `${date}T${time}${zone}`;
  }
}

export function atomText(a: Atomic, compat = false): string {
  if (typeof a === 'string') return a;
  if (typeof a === 'number') return doubleText(a, compat);
  if (typeof a === 'boolean') return String(a);
  switch (a.type) {
    case 'integer':
    case 'decimal':
      return decimalText(a.value);
    case 'duration':
    case 'dayTimeDuration':
    case 'yearMonthDuration':
      return spanText(a.type, a.value);
    case 'QName':
      return a.value.prefix ? `${a.value.prefix}:${a.value.local}` : a.value.local;
    case 'date':
    case 'time':
    case 'dateTime':
    case 'gYear':
    case 'gYearMonth':
    case 'gMonth':
    case 'gMonthDay':
    case 'gDay':
      return momentText(a.type, a.value);
    default:
      return String(a.value);
  }
}

export function itemText(i: Item, compat = false): string {
  if (isNode(i)) return stringValue(i);
  if (isAtomic(i)) return atomText(i, compat);
  if (i instanceof XArray) return i.members.map((m) => m.map((x) => itemText(x, compat)).join(' ')).join(' ');
  return err('FOTY0014', 'A map or function has no text value.');
}

export function atomize(items: readonly Item[]): Atomic[] {
  const out: Atomic[] = [];
  for (const i of items) {
    if (isNode(i)) out.push(i.nodeType === 8 || i.nodeType === 7 ? stringValue(i) : untyped(stringValue(i)));
    else if (i instanceof XArray) for (const m of i.members) out.push(...atomize(m));
    else if (isAtomic(i)) out.push(i);
    else err('FOTY0013', 'A map or function cannot be used as a value here.');
  }
  return out;
}

/** What a sequence says of itself, for the debugger and the results list. */
export function describe(i: Item): string {
  if (isNode(i)) {
    if (isAttr(i)) return `@${i.name}="${i.value}"`;
    if (i.nodeType === 1) return `<${i.nodeName}>`;
    if (i.nodeType === 9 || i.nodeType === 11) return 'document';
    return JSON.stringify(stringValue(i));
  }
  if (typeof i === 'string') return JSON.stringify(i);
  if (i instanceof Fn) return `function ${i.name || '(anonymous)'}#${i.arity}`;
  if (i instanceof XMap) return `map{${[...i.entries.values()].map((e) => `${atomText(e.key)}: ${e.value.map(describe).join(', ')}`).join('; ')}}`;
  if (i instanceof XArray) return `[${i.members.map((m) => m.map(describe).join(', ')).join('; ')}]`;
  return atomText(i as Atomic);
}
