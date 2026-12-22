/**
 * A small spreadsheet engine: cells hold text, numbers or formulas (=SUM(A1:A9)*2),
 * and are worked out in dependency order with circular references caught.
 * Operators and references are handled here; the worksheet functions (about 400
 * of Excel's) come from a function table, usually Formula.js.
 */

export class CalcError {
  constructor(readonly code: '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#N/A' | '#NUM!' | '#NULL!' | '#CIRC!' | '#ERROR!') {}
  toString(): string {
    return this.code;
  }
}

export type Scalar = number | string | boolean | Date | null | CalcError;
export type CellValue = Scalar;
type Value = Scalar | Scalar[][];

export type Align = 'left' | 'center' | 'right';
export type NumberFormat = 'general' | 'number' | 'integer' | 'percent' | 'currency' | 'date' | 'datetime' | 'text';

export interface CellStyle {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly align?: Align;
  readonly format?: NumberFormat;
}

export interface SheetCell {
  /** What was typed: text, a number, or a formula starting with "=". */
  readonly v: string;
  readonly s?: CellStyle;
}

export type Cells = Readonly<Record<string, SheetCell>>;
export type FunctionTable = Readonly<Record<string, unknown>>;

export const MAX_ROWS = 1000;
export const MAX_COLS = 52;

/* ------------------------------------------------------------- names -- */

export function columnName(col: number): string {
  let name = '';
  let n = col + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

export function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export const cellName = (col: number, row: number): string => `${columnName(col)}${row + 1}`;

export function parseCellName(name: string): { col: number; row: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(name.trim());
  if (!m) return null;
  const col = columnNumber(m[1] as string);
  const row = Number(m[2]) - 1;
  return row >= 0 && col >= 0 ? { col, row } : null;
}

/* ---------------------------------------------------------- tokenizer -- */

type TokenKind = 'num' | 'str' | 'bool' | 'ref' | 'func' | 'name' | 'op' | 'lparen' | 'rparen' | 'sep' | 'colon' | 'err';

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const REF = /^\$?[A-Za-z]{1,3}\$?\d{1,7}(?![A-Za-z0-9_(.])/;
const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#NULL!', '#CIRC!'];

/** The tokens of a formula (without its "="), with their places, for parsing and for rewriting references. */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const rest = src.slice(i);
    const start = i;
    const push = (kind: TokenKind, text: string) => {
      out.push({ kind, text, start, end: start + text.length });
      i = start + text.length;
    };
    if (ch === '"') {
      let j = i + 1;
      let text = '';
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            text += '"';
            j += 2;
            continue;
          }
          break;
        }
        text += src[j];
        j++;
      }
      if (j >= src.length) throw new CalcError('#ERROR!');
      out.push({ kind: 'str', text, start, end: j + 1 });
      i = j + 1;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    if (num) {
      push('num', num[0]);
      continue;
    }
    const err = ERRORS.find((e) => rest.toUpperCase().startsWith(e));
    if (err) {
      push('err', rest.slice(0, err.length));
      continue;
    }
    const ref = REF.exec(rest);
    if (ref) {
      push('ref', ref[0]);
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
    if (word) {
      const text = word[0];
      const after = src.slice(i + text.length).trimStart();
      if (after.startsWith('(')) push('func', text);
      else if (/^(TRUE|FALSE)$/i.test(text)) push('bool', text);
      else push('name', text);
      continue;
    }
    const two = rest.slice(0, 2);
    if (two === '<=' || two === '>=' || two === '<>') {
      push('op', two);
      continue;
    }
    if ('+-*/^&=<>%'.includes(ch)) push('op', ch);
    else if (ch === '(') push('lparen', ch);
    else if (ch === ')') push('rparen', ch);
    else if (ch === ',' || ch === ';') push('sep', ch);
    else if (ch === ':') push('colon', ch);
    else throw new CalcError('#ERROR!');
  }
  return out;
}

/* ------------------------------------------------------------- parser -- */

type Node =
  | { readonly t: 'num'; readonly v: number }
  | { readonly t: 'str'; readonly v: string }
  | { readonly t: 'bool'; readonly v: boolean }
  | { readonly t: 'err'; readonly v: CalcError }
  | { readonly t: 'ref'; readonly col: number; readonly row: number }
  | { readonly t: 'range'; readonly c1: number; readonly r1: number; readonly c2: number; readonly r2: number }
  | { readonly t: 'call'; readonly name: string; readonly args: readonly Node[] }
  | { readonly t: 'neg'; readonly x: Node }
  | { readonly t: 'pct'; readonly x: Node }
  | { readonly t: 'bin'; readonly op: string; readonly a: Node; readonly b: Node };

const PRECEDENCE: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

export function parseFormula(src: string): Node {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => {
    const t = tokens[pos++];
    if (!t) throw new CalcError('#ERROR!');
    return t;
  };

  function primary(): Node {
    const t = next();
    switch (t.kind) {
      case 'num':
        return { t: 'num', v: Number(t.text) };
      case 'str':
        return { t: 'str', v: t.text };
      case 'bool':
        return { t: 'bool', v: t.text.toUpperCase() === 'TRUE' };
      case 'err':
        return { t: 'err', v: new CalcError(t.text.toUpperCase() as CalcError['code']) };
      case 'ref': {
        const a = parseCellName(t.text);
        if (!a) throw new CalcError('#REF!');
        if (peek()?.kind === 'colon') {
          pos++;
          const end = next();
          const b = end.kind === 'ref' ? parseCellName(end.text) : null;
          if (!b) throw new CalcError('#REF!');
          return { t: 'range', c1: Math.min(a.col, b.col), r1: Math.min(a.row, b.row), c2: Math.max(a.col, b.col), r2: Math.max(a.row, b.row) };
        }
        return { t: 'ref', col: a.col, row: a.row };
      }
      case 'func': {
        const name = t.text.toUpperCase();
        next(); // (
        const args: Node[] = [];
        if (peek()?.kind === 'rparen') {
          pos++;
          return { t: 'call', name, args };
        }
        for (;;) {
          // An empty argument (=IF(A1,,2)) counts as nothing given.
          if (peek()?.kind === 'sep' || peek()?.kind === 'rparen') args.push({ t: 'str', v: '' });
          else args.push(expression(0));
          const sep = next();
          if (sep.kind === 'rparen') break;
          if (sep.kind !== 'sep') throw new CalcError('#ERROR!');
        }
        return { t: 'call', name, args };
      }
      case 'name':
        throw new CalcError('#NAME?');
      case 'lparen': {
        const inner = expression(0);
        if (next().kind !== 'rparen') throw new CalcError('#ERROR!');
        return inner;
      }
      case 'op':
        // Negation binds tighter than anything else, as in Excel (=-2^2 is 4).
        if (t.text === '-') return { t: 'neg', x: primary() };
        if (t.text === '+') return primary();
        throw new CalcError('#ERROR!');
      default:
        throw new CalcError('#ERROR!');
    }
  }

  function expression(min: number): Node {
    let left = primary();
    for (;;) {
      const t = peek();
      if (t?.kind !== 'op') break;
      if (t.text === '%') {
        pos++;
        left = { t: 'pct', x: left };
        continue;
      }
      const prec = PRECEDENCE[t.text];
      if (prec === undefined || prec < min) break;
      pos++;
      // Every operator, ^ included, groups from the left, as in Excel (=2^3^2 is 64).
      const right = expression(prec + 0.1);
      left = { t: 'bin', op: t.text, a: left, b: right };
    }
    return left;
  }

  const node = expression(0);
  if (pos < tokens.length) throw new CalcError('#ERROR!');
  return node;
}

/* ---------------------------------------------------------- evaluation -- */

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** A date as Excel's serial day number. */
export const dateSerial = (d: Date): number => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - EXCEL_EPOCH) / 86_400_000;

/** Excel's serial day number as a (local) date. */
export function serialDate(serial: number): Date {
  const ms = EXCEL_EPOCH + Math.round(serial * 86_400_000);
  const u = new Date(ms);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds());
}

/** What a typed entry means when it is not a formula: a number, TRUE/FALSE, a percentage, or text. */
export function literal(v: string): Scalar {
  const t = v.trim();
  if (t === '') return null;
  if (/^[+-]?(\d+([.,]\d+)*\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t.replace(/,/g, '')) && !/^0\d/.test(t)) return Number(t.replace(/,/g, ''));
  if (/^[+-]?\d+(\.\d+)?%$/.test(t)) return Number(t.slice(0, -1)) / 100;
  if (/^(true|false)$/i.test(t)) return t.toUpperCase() === 'TRUE';
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const [y, m, d] = t.split('-').map(Number) as [number, number, number];
    const date = new Date(y, m - 1, d);
    if (date.getMonth() === m - 1) return date;
  }
  return v;
}

const isErr = (v: unknown): v is CalcError => v instanceof CalcError;

function toNumber(v: Scalar): number | CalcError {
  if (v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return dateSerial(v);
  if (isErr(v)) return v;
  const n = Number(v.trim().replace(/,/g, ''));
  return v.trim() !== '' && Number.isFinite(n) ? n : new CalcError('#VALUE!');
}

function toText(v: Scalar): string | CalcError {
  if (v === null) return '';
  if (isErr(v)) return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return generalNumber(v);
  if (v instanceof Date) return isoDate(v);
  return v;
}

function compare(a: Scalar, b: Scalar): number {
  const rank = (v: Scalar) => (typeof v === 'boolean' ? 3 : typeof v === 'string' ? 2 : 1);
  const x = a === null ? (typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0) : a instanceof Date ? dateSerial(a) : a;
  const y = b === null ? (typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0) : b instanceof Date ? dateSerial(b) : b;
  if (rank(x as Scalar) !== rank(y as Scalar)) return rank(x as Scalar) - rank(y as Scalar);
  if (typeof x === 'string' && typeof y === 'string') return x.localeCompare(y, undefined, { sensitivity: 'accent' });
  return Number(x) - Number(y);
}

function binary(op: string, a: Scalar, b: Scalar): Scalar {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  if (op === '&') {
    const x = toText(a);
    const y = toText(b);
    return isErr(x) ? x : isErr(y) ? y : x + y;
  }
  if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
    const c = compare(a, b);
    return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  }
  const x = toNumber(a);
  const y = toNumber(b);
  if (isErr(x)) return x;
  if (isErr(y)) return y;
  switch (op) {
    case '+':
      return x + y;
    case '-':
      return x - y;
    case '*':
      return x * y;
    case '/':
      return y === 0 ? new CalcError('#DIV/0!') : x / y;
    case '^': {
      const r = x ** y;
      return Number.isFinite(r) ? r : new CalcError('#NUM!');
    }
  }
  return new CalcError('#ERROR!');
}

/** Turns what a library function returned into a cell value. */
function fromResult(r: unknown): Value {
  if (r instanceof CalcError) return r;
  if (r instanceof Error) {
    const code = ERRORS.find((e) => r.message.toUpperCase().includes(e));
    return new CalcError((code as CalcError['code'] | undefined) ?? '#VALUE!');
  }
  if (typeof r === 'number') return Number.isFinite(r) ? r : new CalcError('#NUM!');
  if (typeof r === 'string' || typeof r === 'boolean' || r === null || r instanceof Date) return r;
  if (r === undefined) return null;
  if (Array.isArray(r)) return r.map((row) => (Array.isArray(row) ? row.map((c) => single(fromResult(c))) : [single(fromResult(row))]));
  return new CalcError('#VALUE!');
}

/** The top-left value of a range (what a cell shows when a formula gives a whole range). */
function single(v: Value): Scalar {
  if (!Array.isArray(v)) return v;
  return v[0]?.[0] ?? null;
}

/** A function from the table by name, following dotted names (STDEV.S). */
function lookup(table: FunctionTable, name: string): ((...args: unknown[]) => unknown) | null {
  let at: unknown = table;
  for (const part of name.split('.')) {
    if (at === null || (typeof at !== 'object' && typeof at !== 'function')) return null;
    at = (at as Record<string, unknown>)[part];
  }
  return typeof at === 'function' ? (at as (...args: unknown[]) => unknown) : null;
}

export interface Evaluated {
  readonly values: ReadonlyMap<string, CellValue>;
  /** Cells whose value came from a date function, shown as dates unless formatted otherwise. */
  readonly dates: ReadonlySet<string>;
}

/** Works out every cell. */
export function evaluate(cells: Cells, table: FunctionTable): Evaluated {
  const values = new Map<string, CellValue>();
  const dates = new Set<string>();
  const visiting = new Set<string>();
  const parsed = new Map<string, Node | CalcError>();

  const nodeOf = (key: string, src: string): Node | CalcError => {
    let n = parsed.get(key);
    if (!n) {
      try {
        n = parseFormula(src);
      } catch (e) {
        n = e instanceof CalcError ? e : new CalcError('#ERROR!');
      }
      parsed.set(key, n);
    }
    return n;
  };

  function cell(col: number, row: number): Scalar {
    if (col < 0 || row < 0 || col >= MAX_COLS || row >= MAX_ROWS) return new CalcError('#REF!');
    const key = cellName(col, row);
    const known = values.get(key);
    if (known !== undefined) return known;
    const c = cells[key];
    if (!c || c.v === '') return null;
    if (!c.v.startsWith('=') || c.v.length === 1) {
      const v = c.s?.format === 'text' ? c.v : literal(c.v);
      values.set(key, v);
      return v;
    }
    if (visiting.has(key)) return new CalcError('#CIRC!');
    visiting.add(key);
    const node = nodeOf(key, c.v.slice(1));
    let v: Scalar;
    try {
      v = isErr(node) ? node : single(run(node));
    } catch (e) {
      v = e instanceof CalcError ? e : new CalcError('#VALUE!');
    }
    visiting.delete(key);
    if (v instanceof Date) dates.add(key);
    values.set(key, v);
    return v;
  }

  function range(c1: number, r1: number, c2: number, r2: number): Scalar[][] {
    if (c2 >= MAX_COLS || r2 >= MAX_ROWS) throw new CalcError('#REF!');
    const out: Scalar[][] = [];
    for (let r = r1; r <= r2; r++) {
      const row: Scalar[] = [];
      for (let c = c1; c <= c2; c++) row.push(cell(c, r));
      out.push(row);
    }
    return out;
  }

  function scalar(n: Node): Scalar {
    const v = run(n);
    if (Array.isArray(v)) {
      if (v.length === 1 && v[0]?.length === 1) return v[0][0] as Scalar;
      return new CalcError('#VALUE!');
    }
    return v;
  }

  function truthy(v: Scalar): boolean | CalcError {
    if (isErr(v)) return v;
    if (typeof v === 'string') {
      if (/^(true|false)$/i.test(v)) return v.toUpperCase() === 'TRUE';
      return new CalcError('#VALUE!');
    }
    const n = toNumber(v);
    return isErr(n) ? n : n !== 0;
  }

  function call(name: string, args: readonly Node[]): Value {
    // Functions whose arguments are only worked out when needed.
    switch (name) {
      case 'IF': {
        const test = truthy(scalar(args[0] ?? { t: 'bool', v: false }));
        if (isErr(test)) return test;
        const pick = test ? args[1] : args[2];
        return pick ? run(pick) : test;
      }
      case 'IFERROR': {
        const v = args[0] ? run(args[0]) : null;
        return isErr(single(v)) ? (args[1] ? run(args[1]) : '') : v;
      }
      case 'IFNA': {
        const v = args[0] ? run(args[0]) : null;
        const s = single(v);
        return isErr(s) && s.code === '#N/A' ? (args[1] ? run(args[1]) : '') : v;
      }
      case 'IFS': {
        for (let i = 0; i + 1 < args.length; i += 2) {
          const test = truthy(scalar(args[i] as Node));
          if (isErr(test)) return test;
          if (test) return run(args[i + 1] as Node);
        }
        return new CalcError('#N/A');
      }
      case 'CHOOSE': {
        const n = toNumber(scalar(args[0] ?? { t: 'num', v: 0 }));
        if (isErr(n)) return n;
        const pick = args[Math.trunc(n)];
        return pick && n >= 1 ? run(pick) : new CalcError('#VALUE!');
      }
      case 'ISBLANK':
        return args[0]?.t === 'ref' ? cell(args[0].col, args[0].row) === null : false;
      case 'ROW':
        return args[0]?.t === 'ref' ? args[0].row + 1 : args[0]?.t === 'range' ? args[0].r1 + 1 : new CalcError('#VALUE!');
      case 'COLUMN':
        return args[0]?.t === 'ref' ? args[0].col + 1 : args[0]?.t === 'range' ? args[0].c1 + 1 : new CalcError('#VALUE!');
      case 'ROWS':
        return args[0]?.t === 'range' ? args[0].r2 - args[0].r1 + 1 : 1;
      case 'COLUMNS':
        return args[0]?.t === 'range' ? args[0].c2 - args[0].c1 + 1 : 1;
      case 'PI':
        return Math.PI;
      case 'TODAY': {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
      }
      case 'NOW':
        return new Date();
    }
    const fn = lookup(table, name);
    if (!fn) return new CalcError('#NAME?');
    const values = args.map((a) => run(a));
    // Errors in arguments pass straight through, as in Excel.
    for (const v of values) {
      const first = Array.isArray(v) ? null : v;
      if (isErr(first)) return first;
    }
    try {
      return fromResult(fn(...values.map((v) => (Array.isArray(v) ? v.map((row) => row.map((c) => (isErr(c) ? new Error(c.code) : c))) : v))));
    } catch (e) {
      return fromResult(e instanceof Error ? e : new Error('#VALUE!'));
    }
  }

  function run(n: Node): Value {
    switch (n.t) {
      case 'num':
      case 'str':
      case 'bool':
        return n.v;
      case 'err':
        return n.v;
      case 'ref':
        return cell(n.col, n.row);
      case 'range':
        return range(n.c1, n.r1, n.c2, n.r2);
      case 'neg': {
        const x = toNumber(scalar(n.x));
        return isErr(x) ? x : -x;
      }
      case 'pct': {
        const x = toNumber(scalar(n.x));
        return isErr(x) ? x : x / 100;
      }
      case 'bin':
        return binary(n.op, scalar(n.a), scalar(n.b));
      case 'call':
        return call(n.name, n.args);
    }
  }

  for (const key of Object.keys(cells)) {
    const at = parseCellName(key);
    if (at) cell(at.col, at.row);
  }
  return { values, dates };
}

/* ---------------------------------------------------------- rewriting -- */

/** Rewrites the references in a formula; `map` gives a cell's new place, or null where it no longer exists. */
function rewrite(formula: string, map: (col: number, row: number, absCol: boolean, absRow: boolean) => { col: number; row: number } | null): string {
  if (!formula.startsWith('=')) return formula;
  const src = formula.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return formula;
  }
  let out = '';
  let last = 0;
  for (const t of tokens) {
    if (t.kind !== 'ref') continue;
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(t.text);
    if (!m) continue;
    const absCol = m[1] === '$';
    const absRow = m[3] === '$';
    const at = map(columnNumber(m[2] as string), Number(m[4]) - 1, absCol, absRow);
    out += src.slice(last, t.start);
    out += at && at.col >= 0 && at.row >= 0 ? `${absCol ? '$' : ''}${columnName(at.col)}${absRow ? '$' : ''}${at.row + 1}` : '#REF!';
    last = t.end;
  }
  return `=${out}${src.slice(last)}`;
}

/** A formula copied by (dCol, dRow): relative references move with it, $-fixed ones stay. */
export function shiftFormula(formula: string, dCol: number, dRow: number): string {
  return rewrite(formula, (col, row, absCol, absRow) => ({ col: absCol ? col : col + dCol, row: absRow ? row : row + dRow }));
}

/** The cells after inserting (count > 0) or deleting (count < 0) rows or columns at `index`, with formulas following. */
export function insertLines(cells: Cells, axis: 'row' | 'col', index: number, count: number): Record<string, SheetCell> {
  const move = (col: number, row: number) => {
    const at = axis === 'row' ? row : col;
    if (count < 0 && at >= index && at < index - count) return null;
    const moved = at >= index ? at + count : at;
    return axis === 'row' ? { col, row: moved } : { col: moved, row };
  };
  const out: Record<string, SheetCell> = {};
  for (const [key, c] of Object.entries(cells)) {
    const at = parseCellName(key);
    if (!at) continue;
    const to = move(at.col, at.row);
    if (!to || to.col >= MAX_COLS || to.row >= MAX_ROWS) continue;
    out[cellName(to.col, to.row)] = c.v.startsWith('=') ? { ...c, v: rewrite(c.v, (col, row) => move(col, row)) } : c;
  }
  return out;
}

/* ------------------------------------------------------------ display -- */

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function generalNumber(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-9)) return n.toExponential(5).replace(/\.?0+e/, 'e');
  return String(Number(n.toPrecision(12)));
}

const grouped = (n: number, digits: number) => n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** A value as the cell shows it. */
export function display(v: CellValue, format: NumberFormat = 'general', isDate = false): string {
  if (v === null) return '';
  if (isErr(v)) return v.code;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return v;
  const asDate = v instanceof Date ? v : null;
  if (format === 'date' || format === 'datetime' || (format === 'general' && (asDate || isDate))) {
    const d = asDate ?? serialDate(v as number);
    if (Number.isNaN(d.getTime())) return '#VALUE!';
    const time = asDate && (d.getHours() || d.getMinutes() || d.getSeconds());
    return format === 'datetime' || (format === 'general' && time) ? `${isoDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}` : isoDate(d);
  }
  const n = asDate ? dateSerial(asDate) : (v as number);
  switch (format) {
    case 'number':
      return grouped(n, 2);
    case 'integer':
      return grouped(Math.round(n), 0);
    case 'percent':
      return `${(n * 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
    case 'currency':
      return `${n < 0 ? '-' : ''}₹${grouped(Math.abs(n), 2)}`;
    default:
      return generalNumber(n);
  }
}

/** Plain values for an export: numbers stay numbers, dates become ISO text. */
export function plainValue(v: CellValue): string | number | boolean | null {
  if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  if (v instanceof Date) return isoDate(v);
  return v.code;
}

/** The used area: one past the last row and column that hold anything. */
export function extent(cells: Cells): { cols: number; rows: number } {
  let cols = 0;
  let rows = 0;
  for (const [key, c] of Object.entries(cells)) {
    if (!c.v) continue;
    const at = parseCellName(key);
    if (!at) continue;
    cols = Math.max(cols, at.col + 1);
    rows = Math.max(rows, at.row + 1);
  }
  return { cols, rows };
}
