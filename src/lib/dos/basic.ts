/** BASIC, as QBasic knew it, turned into C for the compiler: SUBs, TYPEs, files, pictures, music, GOTO and all. */
import { cText, dosBytes, Trouble } from './ctext';
import type { Turned } from './pascal';
import type { Message } from './tools';

/* ---------------------------------------------------------------------------- words -- */

interface Tok {
  k: 'id' | 'num' | 'flo' | 'str' | 'op' | 'nl' | 'data' | 'end';
  t: string;
  /** The mark at the end of a name: % & ! # $ */
  suf: string;
  v: number | string;
  line: number;
  file: string;
}
function words(text: string, file: string, files: ReadonlyMap<string, string>, depth = 0): Tok[] {
  const out: Tok[] = [];
  let line = 0;
  const push = (k: Tok['k'], t: string, v: number | string = 0, suf = '') => out.push({ k, t, suf, v, line, file });
  const wrong = (why: string): never => {
    throw new Trouble(why, line, file);
  };
  let joined = false;
  // Old editors end a file with the character 26.
  for (const raw of text.split(String.fromCharCode(26))[0].split(/\r?\n/)) {
    line++;
    let i = 0;
    let fresh = !joined;
    joined = false;
    while (i < raw.length) {
      const c = raw[i];
      const rest = raw.slice(i);
      if (/\s/.test(c)) i++;
      else if (c === "'" || /^rem\b/i.test(rest)) {
        const meta = /\$include\s*:\s*'([^']+)'/i.exec(rest);
        if (meta) {
          const name = [...files.keys()].find((f) => f.toLowerCase() === meta[1].toLowerCase());
          // QB.BI only announces what is built in here.
          if (!name && !/^(qb|qbx)\.bi$/i.test(meta[1])) wrong(`The file “${meta[1]}” is not in this project.`);
          if (name && depth < 8) out.push(...words(files.get(name) as string, name, files, depth + 1).filter((t) => t.k !== 'end'));
        }
        break;
      } else if (c === '_' && /^_\s*$/.test(rest)) {
        joined = true;
        break;
      } else if (/[a-z]/i.test(c)) {
        const m = /^([a-z]\w*)([%&!#$]?)/i.exec(rest) as RegExpExecArray;
        const name = m[1].toLowerCase();
        i += m[0].length;
        const before = out[out.length - 1];
        if (name === 'data' && !m[2] && (fresh || before?.t === ':' || before?.t === 'then')) {
          let q = false;
          let e = i;
          for (; e < raw.length && (q || (raw[e] !== ':' && raw[e] !== "'")); e++) if (raw[e] === '"') q = !q;
          push('data', 'data', raw.slice(i, e));
          i = e;
        } else push('id', name, m[1], m[2]);
      } else if (c === '_') wrong(`“${/^\w+/.exec(rest)?.[0]}” belongs to a newer BASIC and is not here.`);
      else if (/^&[hob]/i.test(rest)) {
        const m = /^&([hob])([0-9a-f]*)([&%]?)/i.exec(rest) as RegExpExecArray;
        const n = Number.parseInt(m[2] || '0', m[1].toLowerCase() === 'h' ? 16 : m[1].toLowerCase() === 'o' ? 8 : 2);
        // &HFFFF is -1, as in 16 bits, unless & at the end asks for a long number.
        push('num', m[0], n > 0xffff ? n | 0 : n > 0x7fff && m[3] !== '&' ? n - 0x10000 : n);
        i += m[0].length;
      } else if (/\d/.test(c) || (c === '.' && /\d/.test(raw[i + 1] ?? ''))) {
        const m = /^(\d*\.?\d*(?:[ed][+-]?\d+)?)([%&!#]?)/i.exec(rest) as RegExpExecArray;
        const v = Number(m[1].replace(/d/i, 'e'));
        push(/[.ed]/i.test(m[1]) || m[2] === '!' || m[2] === '#' || v > 2147483647 ? 'flo' : 'num', m[1], v);
        i += m[0].length;
      } else if (c === '"') {
        const e = raw.indexOf('"', i + 1);
        push('str', 'text', raw.slice(i + 1, e < 0 ? raw.length : e));
        i = e < 0 ? raw.length : e + 1;
      } else {
        const two = rest.slice(0, 2);
        const op = ['<=', '>=', '<>', '=<', '=>', '><'].includes(two) ? two : c;
        if (!'+-*/\\^=<>(),;:#.?$@'.includes(c)) wrong(`“${c}” has no meaning here.`);
        push('op', { '=<': '<=', '=>': '>=', '><': '<>' }[op] ?? op);
        i += op.length;
      }
      fresh = false;
    }
    if (!joined) push('nl', 'the end of the line');
  }
  push('end', 'the end of the file');
  return out;
}

/* ---------------------------------------------------------------------------- types -- */

type Store = '%' | '&' | '!' | '#' | '$' | Fixed | Udt;
interface Fixed {
  fix: number;
}
interface Udt {
  udt: string;
  c: string;
  fields: Map<string, Store>;
}
const isFixed = (s: Store): s is Fixed => typeof s === 'object' && 'fix' in s;
const isUdt = (s: Store): s is Udt => typeof s === 'object' && 'udt' in s;
interface Ex {
  c: string;
  k: 'i' | 'f' | 's' | 'u';
  /** Where it is kept, when something can be put there. */
  l?: string;
  st?: Store;
  /** True or false for C, when it is a comparison. */
  cond?: string;
  v?: number | string;
}
interface Var {
  c: string;
  st: Store;
  arr: boolean;
}
interface Param {
  name: string;
  st: Store;
  arr: boolean;
  c: string;
}
interface Routine {
  name: string;
  c: string;
  main: boolean;
  fn: Store | null;
  params: Param[];
  toks: Tok[];
  defs: Map<string, Store>;
  keeps: boolean;
  vars: Map<string, Var>;
  as: Map<string, Store>;
  consts: Map<string, Ex>;
  locals: string[];
  start: string[];
  over: string[];
  gosubs: number[];
  labels: Set<string>;
  wanted: [string, Tok][];
  parent: Routine | null;
}
interface Block {
  k: 'for' | 'do' | 'while' | 'if' | 'select';
  n: number;
  tok: Tok;
  v?: string;
  strings?: boolean;
  last?: boolean;
}

const real = (v: number): string => {
  const s = Math.fround(v).toString();
  return `${/[.e]/.test(s) ? s : `${s}.0`}f`;
};
const even = (v: number): number => {
  const f = Math.floor(v);
  return v - f > 0.5 || (v - f === 0.5 && f % 2) ? f + 1 : f;
};
const STATEMENTS = new Set(
  'beep bload bsave call case chain chdir circle clear close cls color common const data date$ declare def defdbl defint deflng defsng defstr dim do draw else elseif end erase error exit field files for function get gosub goto if input key kill let line locate loop lset mid$ mkdir name next on open option out paint palette pcopy play poke preset print pset put randomize read redim rem reset restore resume return rmdir rset run screen seek select shared shell sleep sound static stop sub swap system time$ tron troff type view wait wend while width window write'.split(
    ' ',
  ),
);
const FUNCTIONS = new Set(
  'abs asc atn cdbl chr$ cint clng command$ cos csng csrlin cvd cvi cvl cvs date$ environ$ eof erl err exp fix fre freefile hex$ inkey$ inp input$ instr int lbound lcase$ left$ len loc lof log ltrim$ mid$ mkd$ mki$ mkl$ mks$ oct$ peek point pos right$ rnd rtrim$ screen seek sgn sin space$ sqr str$ string$ tan time$ timer ubound ucase$ val varptr varseg'.split(
    ' ',
  ),
);

export function basicToC(main: string, files: ReadonlyMap<string, string>): Turned {
  const b = new Basic(files);
  try {
    return { c: b.program(main), messages: b.messages };
  } catch (e) {
    if (e instanceof Trouble) return { c: '', messages: [...b.messages, { file: e.file, line: e.line, kind: 'error', text: e.message }] };
    throw e;
  }
}

class Basic {
  readonly messages: Message[] = [];
  private toks: Tok[] = [];
  private at = 0;
  private n = 0;
  private base = 0;
  private readonly types: string[] = [];
  private readonly udts = new Map<string, Udt>();
  private readonly fixes = new Set<number>();
  private readonly globals: string[] = [];
  private readonly protos: string[] = [];
  private readonly funcs: string[] = [];
  private readonly routines = new Map<string, Routine>();
  private readonly shared = new Map<string, Var>();
  private readonly sharedAs = new Map<string, Store>();
  private readonly data: string[] = [];
  private readonly dataAt = new Map<string, number>();
  private readonly restores = new Set<string>();
  private readonly texts = new Map<string, string>();
  private main!: Routine;
  private me!: Routine;
  private body: string[] = [];
  private blocks: Block[] = [];
  /** Whether the statement at hand has made strings that have to be thrown away. */
  private made = false;
  private statements = 0;
  private resumes = false;
  private handlers: string[] = [];
  private doubled = false;
  private lastLine = -1;

  constructor(private readonly files: ReadonlyMap<string, string>) {}

  /* -------------------------------------------------------------------- reading -- */

  private get tok(): Tok {
    return this.toks[this.at];
  }
  private fail(text: string, t: Tok = this.tok): never {
    throw new Trouble(text, t.line, t.file);
  }
  private is(...t: string[]): boolean {
    return this.tok.k !== 'str' && this.tok.k !== 'data' && t.includes(this.tok.t) && this.tok.suf === '';
  }
  private take(t: string): boolean {
    if (!this.is(t)) return false;
    this.at++;
    return true;
  }
  private need(t: string, where = ''): void {
    if (!this.take(t)) this.fail(`${/[a-z]/.test(t) ? t.toUpperCase() : `“${t}”`} is missing${where ? ` ${where}` : ''}${this.over() ? '' : `; there is “${this.shown(this.tok)}”`}.`);
  }
  private shown(t: Tok): string {
    return t.k === 'str' ? `"${t.v}"` : t.k === 'id' ? `${t.v}${t.suf}` : t.t;
  }
  /** At the end of a statement. */
  private over(): boolean {
    return this.tok.k === 'nl' || this.tok.k === 'end' || this.is(':', 'else');
  }
  private lineOver(): boolean {
    return this.tok.k === 'nl' || this.tok.k === 'end';
  }
  private skipLine(): void {
    while (this.tok.k !== 'nl' && this.tok.k !== 'end') this.at++;
  }

  /* -------------------------------------------------------------------- programs -- */

  program(file: string): string {
    const all = words(this.files.get(file) ?? '', file, this.files);
    const defs = new Map<string, Store>();
    const fresh = (over: Partial<Routine>): Routine => ({
      name: 'main',
      c: 'main',
      main: false,
      fn: null,
      params: [],
      toks: [],
      defs: new Map(),
      keeps: false,
      vars: new Map(),
      as: new Map(),
      consts: new Map(),
      locals: [],
      start: [],
      over: [],
      gosubs: [],
      labels: new Set(),
      wanted: [],
      parent: null,
      ...over,
    });
    const main = fresh({ main: true });
    // The routines are taken out first: they may stand anywhere, and are called before they are written.
    const heads: [Routine, Tok[]][] = [];
    let here: Tok[] = main.toks;
    let inside: Tok | null = null;
    const ends: Tok = { k: 'end', t: 'the end of the file', suf: '', v: 0, line: 0, file };
    for (let i = 0; i < all.length; ) {
      let e = i;
      while (all[e].k !== 'nl' && all[e].k !== 'end') e++;
      const row = all.slice(i, e + 1);
      i = e + 1;
      const [a, b] = row;
      if (a.k === 'id' && (a.t === 'sub' || a.t === 'function') && !a.suf) {
        if (inside) throw new Trouble(`${inside.t.toUpperCase()} has no END ${inside.t.toUpperCase()}.`, inside.line, inside.file);
        inside = a;
        if (b?.k !== 'id') throw new Trouble('Here a name is missing.', a.line, a.file);
        const r = fresh({ name: b.t, c: `f_${b.t}`, toks: [], defs: new Map(defs) });
        if (a.t === 'function') r.fn = (b.suf as Store) || (defs.get(b.t[0]) ?? '!');
        if (this.routines.has(b.t)) throw new Trouble(`“${this.shown(b)}” is there twice.`, a.line, a.file);
        this.routines.set(b.t, r);
        heads.push([r, row]);
        here = r.toks;
      } else if (inside && a.k === 'id' && a.t === 'end' && b?.t === inside.t) {
        here.push(...row.slice(2).filter((t) => t.k === 'nl'), { ...ends, line: a.line, file: a.file });
        here = main.toks;
        inside = null;
      } else {
        if (!inside && a.k === 'id' && /^def(int|lng|sng|dbl|str)$/.test(a.t)) this.letters(row, defs);
        if (a.k === 'id' && a.t === 'resume') this.resumes = true;
        if (row.some((t, n) => t.t === 'resume' && t.k === 'id' && row[n - 1]?.t !== 'error')) this.resumes = true;
        here.push(...row);
      }
    }
    if (inside) throw new Trouble(`${inside.t.toUpperCase()} has no END ${inside.t.toUpperCase()}.`, inside.line, inside.file);
    if (main.toks[main.toks.length - 1]?.k !== 'end') main.toks.push({ ...ends, line: all[all.length - 1].line });
    this.main = main;
    this.me = main;
    this.early(main);
    for (const [r, row] of heads) this.head(r, row);
    this.routine(main);
    const start = this.body;
    for (const [r] of heads) this.routine(r);
    const table = this.data.length ? this.data.map((d) => cText(dosBytes(d))) : ['""'];
    return [
      '/* Made from BASIC by Benchtop’s DOS Workshop. */',
      '#include "basrt.h"',
      '#pragma pack(1)',
      ...this.types,
      '#pragma pack()',
      `int b_datas = ${this.data.length};`,
      `char *b_data[] = { ${table.join(', ')} };`,
      ...[...this.restores].map((l) => `#define D_${l} ${this.dataAt.get(l) ?? 0}`),
      ...this.globals,
      ...this.protos,
      ...this.funcs,
      ...start,
      '',
    ].join('\n');
  }
  /** DEFINT A-Z and its like */
  private letters(row: readonly Tok[], defs: Map<string, Store>): void {
    const st = { defint: '%', deflng: '&', defsng: '!', defdbl: '#', defstr: '$' }[row[0].t] as Store;
    for (let i = 1; i < row.length && row[i].k === 'id'; i++) {
      const a = row[i].t.charCodeAt(0);
      let b = a;
      if (row[i + 1]?.t === '-') {
        b = row[i + 2]?.t.charCodeAt(0) ?? a;
        i += 2;
      }
      for (let c = a; c <= b; c++) defs.set(String.fromCharCode(c), st);
      if (row[i + 1]?.t === ',') i++;
    }
  }
  /** TYPE and CONST are needed for the heads of the routines. */
  private early(main: Routine): void {
    this.toks = main.toks;
    for (this.at = 0; this.tok.k !== 'end'; ) {
      const first = this.at === 0 || this.toks[this.at - 1].k === 'nl' || this.toks[this.at - 1].t === ':';
      if (first && this.is('type') && this.toks[this.at + 1].k === 'id') this.typeBlock();
      else if (first && this.is('const')) {
        this.at++;
        this.constants(main.consts);
      } else this.at++;
    }
    this.at = 0;
  }
  private typeBlock(): void {
    this.at++;
    const name = this.tok.t;
    this.at++;
    const u: Udt = { udt: name, c: `struct T_${name}`, fields: new Map() };
    let inside = '';
    for (;;) {
      while (this.tok.k === 'nl' || this.is(':')) this.at++;
      if (this.take('end')) {
        this.need('type');
        break;
      }
      const f = this.tok;
      if (f.k !== 'id') this.fail('END TYPE is missing.');
      this.at++;
      this.need('as', `after ${this.shown(f)}`);
      const st = this.asType();
      if (st === '$') this.fail('A string inside a TYPE needs a length, such as STRING * 20.', f);
      u.fields.set(f.t, st);
      inside += `${this.ctype(st)} f_${f.t}; `;
    }
    this.udts.set(name, u);
    this.types.push(`${u.c} { ${inside || 'char empty; '}};`);
  }
  private asType(): Store {
    const t = this.tok;
    this.at++;
    if (t.k !== 'id') this.fail('After AS a type is missing.', t);
    if (t.t === 'integer') return '%';
    if (t.t === 'long') return '&';
    if (t.t === 'single') return '!';
    if (t.t === 'double') return this.double(t);
    if (t.t === 'any') return '!';
    if (t.t === 'string') {
      if (!this.take('*')) return '$';
      const e = this.unary();
      if (typeof e.v !== 'number' || e.v < 1) this.fail('Here a known length is needed.', t);
      return { fix: even(e.v) };
    }
    return this.udts.get(t.t) ?? this.fail(`The type “${this.shown(t)}” is nowhere declared.`, t);
  }
  private double(t: Tok): Store {
    if (!this.doubled) this.messages.push({ file: t.file, line: t.line, kind: 'warning', text: 'DOUBLE counts with about 7 digits here, as SINGLE does.' });
    this.doubled = true;
    return '#';
  }
  private ctype(st: Store): string {
    if (isFixed(st)) {
      if (!this.fixes.has(st.fix)) {
        this.fixes.add(st.fix);
        this.types.push(`struct BF${st.fix} { char s[${st.fix}]; };`);
      }
      return `struct BF${st.fix}`;
    }
    if (isUdt(st)) return st.c;
    return { '%': 'short', '&': 'int', '!': 'float', '#': 'float', $: 'BS' }[st];
  }
  private key(st: Store): string {
    return isFixed(st) ? '$' : isUdt(st) ? '.' : st;
  }
  private head(r: Routine, row: Tok[]): void {
    this.toks = row;
    this.at = 2;
    this.me = r;
    if (this.take('(')) {
      while (!this.take(')')) {
        this.take('byval');
        const t = this.tok;
        if (t.k !== 'id') this.fail('Here the name of a parameter is missing.');
        this.at++;
        const arr = this.take('(');
        if (arr) {
          while (this.tok.k === 'num') this.at++;
          this.need(')');
        }
        const st = this.take('as') ? this.asType() : this.byName(t);
        const c = `p_${t.t}${r.params.length}`;
        r.params.push({ name: t.t, st, arr, c });
        if (!t.suf) r.as.set(arr ? `${t.t}()` : t.t, st);
        r.vars.set(t.t + this.key(st) + (arr ? '()' : ''), { c: `(*${c})`, st, arr });
        if (!this.is(')')) this.need(',');
      }
    }
    if (r.fn && this.take('as')) r.fn = this.asType();
    if (r.fn && typeof r.fn === 'object') this.fail('A FUNCTION gives a number or a string.');
    r.keeps = this.take('static');
    const list = r.params.map((p) => (p.arr ? `struct BArr *${p.c}` : isFixed(p.st) ? `BS *${p.c}` : `${this.ctype(p.st)} *${p.c}`)).join(', ') || 'void';
    this.protos.push(`${r.fn ? this.ctype(r.fn) : 'void'} ${r.c}(${list});`);
  }

  private routine(r: Routine): void {
    this.me = r;
    this.toks = r.toks;
    this.at = 0;
    this.body = [];
    this.blocks = [];
    this.lastLine = -1;
    if (r.fn) r.locals.push(`${this.ctype(r.fn)} result = 0;`);
    while (this.tok.k !== 'end') this.line();
    const open = this.blocks[this.blocks.length - 1];
    if (open) this.fail({ for: 'FOR without NEXT.', do: 'DO without LOOP.', while: 'WHILE without WEND.', if: 'IF without END IF.', select: 'SELECT CASE without END SELECT.' }[open.k], open.tok);
    for (const [l, t] of r.wanted) if (!r.labels.has(l)) this.fail(`The ${/^\d/.test(l) ? 'line' : 'label'} “${l}” is nowhere${r.main ? '' : ' in this routine'}.`, t);
    const inside = this.body;
    const out: string[] = [];
    if (r.main) {
      out.push('int main(int argc, char **argv)', '{', '  int m = 0;');
      if (r.gosubs.length) this.globals.push('static short gs[128];', 'static int gp = 0;');
      out.push(...r.locals.map((l) => `  ${l}`), '  b_argc = argc; b_argv = argv;', ...r.start.map((s) => `  ${s}`));
      if (this.handlers.length) out.push('  if (setjmp(b_jump)) { b_free(0); switch (b_handler) {', ...this.handlers.map((h, i) => `    case ${i + 1}: goto ${h ? `L_${h}` : 'RN'};`), '  } }');
      out.push(...inside, ...(this.resumes || this.handlers.includes('') ? [`S_${this.statements + 1}: ;`] : []), '  b_end(0);');
    } else {
      const list = r.params.map((p) => (p.arr ? `struct BArr *${p.c}` : isFixed(p.st) ? `BS *${p.c}` : `${this.ctype(p.st)} *${p.c}`)).join(', ') || 'void';
      out.push(`${r.fn ? this.ctype(r.fn) : 'void'} ${r.c}(${list})`, '{', '  int m = b_top;');
      if (r.gosubs.length) out.push('  short gs[64]; int gp = 0;');
      out.push(...r.locals.map((l) => `  ${l}`), ...r.start.map((s) => `  ${s}`), ...inside, 'OUT: ;', ...r.over.map((s) => `  ${s}`));
      out.push(r.fn === '$' ? '  b_free(m);\n  return bs_out(&result);' : r.fn ? '  return result;' : '  return;');
    }
    if (r.gosubs.length) out.push('RET: ;', '  if (!gp) b_err(3);', '  switch (gs[--gp]) {', ...r.gosubs.map((g) => `    case ${g}: goto G${g};`), '  }');
    if (r.main && (this.resumes || this.handlers.includes(''))) {
      const all = Array.from({ length: this.statements }, (_, i) => i + 1);
      out.push(
        'RS: ;',
        '  switch (b_failed) {',
        ...all.map((i) => `    case ${i}: goto S_${i};`),
        '  }',
        'RN: ;',
        '  __resume();',
        'RT: ;',
        '  switch (b_failed) {',
        ...all.map((i) => `    case ${i}: goto S_${i + 1};`),
        '  }',
      );
    }
    if (r.main) out.push('  return 0;');
    out.push('}');
    if (r.main) this.body = out;
    else this.funcs.push(...out);
  }

  /* ------------------------------------------------------------------- variables -- */

  private byName(t: Tok): Store {
    if (t.suf === '#') return this.double(t);
    return (t.suf as Store) || (this.me.defs.get(t.t[0]) ?? '!');
  }
  /** The variable with this name, made if it was never seen. */
  private variable(t: Tok, arr = false, name = t.t, dims = 1): Var {
    const r = this.me;
    const full = arr ? `${name}()` : name;
    let st: Store | undefined;
    if (!t.suf) for (let q: Routine | null = r; q && !st; q = q.parent) st = q.as.get(full);
    if (!t.suf && !st) st = this.sharedAs.get(full);
    st ??= this.byName(t);
    const key = name + this.key(st) + (arr ? '()' : '');
    for (let q: Routine | null = r; q; q = q.parent) {
      const v = q.vars.get(key);
      if (v) return v;
    }
    const s = this.shared.get(key);
    if (s) return s;
    const v = this.declare(r.parent ?? r, name, st, arr, r.keeps);
    // An array that was never announced goes from 0 to 10.
    if (arr)
      (r.parent ?? r).start.push(
        this.dimmed(
          v,
          Array.from({ length: dims }, () => ['0', '10'] as [string, string]),
          false,
        ),
      );
    return v;
  }
  private declare(r: Routine, name: string, st: Store, arr: boolean, keeps: boolean): Var {
    const letter = isFixed(st) ? 'f' : isUdt(st) ? 'u' : { '%': 'i', '&': 'l', '!': 's', '#': 'd', $: 't' }[st];
    const global = r.main || keeps;
    const c = `${global ? 'g' : 'v'}_${name.replace(/\./g, '_')}_${letter}${arr ? 'a' : ''}${r.main ? '' : keeps ? `_${++this.n}` : ''}`;
    const type = arr ? 'struct BArr' : this.ctype(st);
    if (global) this.globals.push(`static ${type} ${c};`);
    else {
      r.locals.push(`${type} ${c};`);
      r.start.push(arr || typeof st === 'object' ? `memset(&${c}, ${isFixed(st) && !arr ? 32 : 0}, sizeof ${c});` : `${c} = 0;`);
      if (arr) r.over.push(`b_erase(&${c});`);
      else if (st === '$') r.over.push(`bs_drop(&${c});`);
    }
    if (global && !arr && isFixed(st)) this.main.start.push(`memset(&${c}, 32, sizeof ${c});`);
    const v = { c, st, arr };
    r.vars.set(name + this.key(st) + (arr ? '()' : ''), v);
    return v;
  }
  private dimmed(v: Var, dims: readonly [string, string][], keep: boolean): string {
    return `b_dim(&${v.c}, sizeof(${this.ctype(v.st)}), ${v.st === '$' ? 1 : 0}, ${keep ? 1 : 0}, ${dims.length}, ${dims.map((d) => d.join(', ')).join(', ')});`;
  }
  private value(l: string, st: Store): Ex {
    if (isFixed(st)) {
      this.made = true;
      return { c: `bs_of(${l}.s, ${st.fix})`, k: 's', l, st };
    }
    return { c: l, k: isUdt(st) ? 'u' : st === '$' ? 's' : st === '%' || st === '&' ? 'i' : 'f', l, st };
  }
  /** x, x(3), x.y, x(3).y.z: a place in the memory */
  private place(whole = false): Ex {
    const t = this.tok;
    if (t.k !== 'id') this.fail(this.over() ? 'Here a variable is missing.' : `Here a variable is missing; there is “${this.shown(t)}”.`);
    this.at++;
    let name = t.t;
    let v: Var;
    const known = () => [...this.lookups()].some((m) => m.has(`${name}.`));
    if (this.is('(')) {
      this.at++;
      const subs: string[] = [];
      if (!this.is(')'))
        do subs.push(this.asI(this.expr()));
        while (this.take(','));
      this.need(')');
      v = this.variable(t, true, name, subs.length || 1);
      if (!subs.length || whole) return { c: v.c, k: 'u', l: v.c };
      const at = subs.length === 1 ? `b_a1(&${v.c}, ${subs[0]})` : subs.length === 2 ? `b_a2(&${v.c}, ${subs[0]}, ${subs[1]})` : `b_an(&${v.c}, ${subs.length}, ${subs.join(', ')})`;
      return this.fields(this.value(`(*(${this.ctype(v.st)} *)${at})`, v.st));
    }
    // Names may have points in them, unless the part before is a record.
    while (this.is('.') && !known() && this.toks[this.at + 1].k === 'id') {
      this.at += 2;
      name += `.${this.toks[this.at - 1].t}`;
    }
    v = this.variable({ ...t, suf: name === t.t ? t.suf : this.toks[this.at - 1].suf }, false, name);
    return this.fields(this.value(v.c, v.st));
  }
  private *lookups(): Iterable<Map<string, Var>> {
    for (let q: Routine | null = this.me; q; q = q.parent) yield q.vars;
    yield this.shared;
  }
  private fields(e: Ex): Ex {
    let x = e;
    while (x.st && isUdt(x.st) && this.is('.')) {
      this.at++;
      const f = this.tok;
      this.at++;
      const st = x.st.fields.get(f.t) ?? this.fail(`${x.st.udt.toUpperCase()} has no part “${this.shown(f)}”.`, f);
      x = this.value(`${x.l}.f_${f.t}`, st);
    }
    return x;
  }

  /* ----------------------------------------------------------------- expressions -- */

  private asI(e: Ex, t: Tok = this.tok): string {
    if (e.k === 'i') return e.c;
    if (e.k === 'f') return typeof e.v === 'number' ? String(even(e.v)) : `b_cint(${e.c})`;
    return this.fail(`Here a number is needed, not ${e.k === 's' ? 'a string' : 'a record'}.`, t);
  }
  private asF(e: Ex, t: Tok = this.tok): string {
    if (e.k === 'f') return e.c;
    if (e.k === 'i') return typeof e.v === 'number' ? real(e.v) : `(float)(${e.c})`;
    return this.fail(`Here a number is needed, not ${e.k === 's' ? 'a string' : 'a record'}.`, t);
  }
  private asS(e: Ex, t: Tok = this.tok): string {
    if (e.k !== 's') this.fail(`Here a string is needed, not ${e.k === 'u' ? 'a record' : 'a number'}.`, t);
    return e.c;
  }
  private I = (c: string): Ex => ({ c, k: 'i' });
  private F = (c: string): Ex => ({ c, k: 'f' });
  private S = (c: string): Ex => {
    this.made = true;
    return { c, k: 's' };
  };
  private int(): string {
    const t = this.tok;
    return this.asI(this.expr(), t);
  }
  private flo(): string {
    const t = this.tok;
    return this.asF(this.expr(), t);
  }
  private text(): string {
    const t = this.tok;
    return this.asS(this.expr(), t);
  }
  /** What stands after IF, WHILE and UNTIL. */
  private condition(): string {
    const was = this.made;
    this.made = false;
    const t = this.tok;
    const e = this.expr();
    if (e.k !== 'i' && e.k !== 'f') this.fail('Here a comparison is needed.', t);
    const c = e.cond ?? (e.k === 'f' ? `${e.c} != 0.0f` : e.c);
    const out = this.made ? `b_ok(m, ${c})` : c;
    this.made = was;
    return out;
  }
  private known(v: number, whole: boolean): Ex {
    return whole && Math.abs(v) <= 2147483647 ? { c: v < 0 ? `(${v})` : String(v), k: 'i', v } : { c: v < 0 ? `(${real(v)})` : real(v), k: 'f', v };
  }
  private static readonly ORDER = ['imp', 'eqv', 'xor', 'or', 'and'];
  private expr(level = 0): Ex {
    if (level === Basic.ORDER.length) {
      const t = this.tok;
      if (this.take('not')) {
        const e = this.expr(level);
        if (e.cond) return { c: `(-(!(${e.cond})))`, k: 'i', cond: `!(${e.cond})` };
        return typeof e.v === 'number' ? this.known(~even(e.v), true) : this.I(`(~${this.asI(e, t)})`);
      }
      return this.compare();
    }
    let a = this.expr(level + 1);
    const op = Basic.ORDER[level];
    while (this.is(op)) {
      const t = this.tok;
      this.at++;
      const b = this.expr(level + 1);
      // Two comparisons: the second is looked at only when it matters, unless a FUNCTION is called there.
      if (a.cond && b.cond && (op === 'and' || op === 'or')) {
        const c = `(${a.cond}) ${/\bf_/.test(b.cond) ? (op === 'and' ? '&' : '|') : op === 'and' ? '&&' : '||'} (${b.cond})`;
        a = { c: `(-(${c}))`, k: 'i', cond: c };
        continue;
      }
      const [x, y] = [this.asI(a, t), this.asI(b, t)];
      if (typeof a.v === 'number' && typeof b.v === 'number' && (op === 'and' || op === 'or')) {
        a = this.known(op === 'and' ? even(a.v) & even(b.v) : even(a.v) | even(b.v), true);
        continue;
      }
      a = this.I({ and: `(${x} & ${y})`, or: `(${x} | ${y})`, xor: `(${x} ^ ${y})`, eqv: `(~(${x} ^ ${y}))`, imp: `(~${x} | ${y})` }[op] as string);
    }
    return a;
  }
  private compare(): Ex {
    let a = this.sum();
    while (this.is('=', '<>', '<', '>', '<=', '>=')) {
      const t = this.tok;
      this.at++;
      const b = this.sum();
      const op = { '=': '==', '<>': '!=' }[t.t] ?? t.t;
      if ((a.k === 's') !== (b.k === 's') || a.k === 'u' || b.k === 'u') this.fail('A number and a string cannot be compared.', t);
      const cond = a.k === 's' ? `bs_cmp(${a.c}, ${b.c}) ${op} 0` : a.k === 'i' && b.k === 'i' ? `${a.c} ${op} ${b.c}` : `${this.asF(a)} ${op} ${this.asF(b)}`;
      a = { c: `(-(${cond}))`, k: 'i', cond };
    }
    return a;
  }
  private sum(): Ex {
    let a = this.modulo();
    while (this.is('+', '-')) {
      const t = this.tok;
      this.at++;
      const b = this.modulo();
      if (t.t === '+' && a.k === 's' && b.k === 's') {
        a = this.S(`bs_cat(${a.c}, ${b.c})`);
        continue;
      }
      if (a.k === 's' || b.k === 's') this.fail('A number and a string do not go together: STR$ makes a string of a number, VAL a number of a string.', t);
      if (typeof a.v === 'number' && typeof b.v === 'number') a = this.known(t.t === '+' ? a.v + b.v : a.v - b.v, a.k === 'i' && b.k === 'i');
      else a = a.k === 'i' && b.k === 'i' ? this.I(`(${a.c} ${t.t} ${b.c})`) : this.F(`(${this.asF(a, t)} ${t.t} ${this.asF(b, t)})`);
    }
    return a;
  }
  private modulo(): Ex {
    let a = this.whole();
    while (this.is('mod')) {
      const t = this.tok;
      this.at++;
      const b = this.whole();
      a = this.divided(a, b, t, true);
    }
    return a;
  }
  /** \ and MOD, for whole numbers */
  private divided(a: Ex, b: Ex, t: Tok, rest: boolean): Ex {
    const [x, y] = [this.asI(a, t), this.asI(b, t)];
    if (typeof b.v !== 'number') return this.I(`${rest ? 'b_mod' : 'b_idiv'}(${x}, ${y})`);
    const by = even(b.v);
    if (!by) this.fail('This divides by zero.', t);
    if (typeof a.v !== 'number') return this.I(`(${x} ${rest ? '%' : '/'} ${y})`);
    return this.known(rest ? even(a.v) % by : Math.trunc(even(a.v) / by), true);
  }
  private whole(): Ex {
    let a = this.product();
    while (this.is('\\')) {
      const t = this.tok;
      this.at++;
      const b = this.product();
      a = this.divided(a, b, t, false);
    }
    return a;
  }
  private product(): Ex {
    let a = this.unary();
    while (this.is('*', '/')) {
      const t = this.tok;
      this.at++;
      const b = this.unary();
      if (a.k === 's' || b.k === 's') this.fail(`${t.t} is for numbers.`, t);
      const known = typeof a.v === 'number' && typeof b.v === 'number';
      if (t.t === '*') {
        if (known) a = this.known(Number(a.v) * Number(b.v), a.k === 'i' && b.k === 'i');
        else a = a.k === 'i' && b.k === 'i' ? this.I(`(${a.c} * ${b.c})`) : this.F(`(${this.asF(a, t)} * ${this.asF(b, t)})`);
      } else if (typeof b.v === 'number') {
        if (!b.v) this.fail('This divides by zero.', t);
        a = known ? this.known(Number(a.v) / b.v, false) : this.F(`(${this.asF(a, t)} / ${this.asF(b, t)})`);
      } else a = this.F(`b_div(${this.asF(a, t)}, ${this.asF(b, t)})`);
    }
    return a;
  }
  private unary(): Ex {
    const t = this.tok;
    if (this.take('-')) {
      const e = this.unary();
      if (typeof e.v === 'number') return this.known(-e.v, e.k === 'i');
      if (e.k === 's' || e.k === 'u') this.fail('Only numbers have a sign.', t);
      return { c: `(-${e.c})`, k: e.k };
    }
    if (this.take('+')) return this.unary();
    let a = this.atom();
    while (this.is('^')) {
      const p = this.tok;
      this.at++;
      const b = this.is('-', '+') ? this.unary() : this.atom();
      if (typeof a.v === 'number' && typeof b.v === 'number') a = this.known(a.v ** b.v, false);
      else if (b.v === 2 && a.l && /^\w+$/.test(a.c)) a = this.F(a.k === 'i' ? `((float)${a.c} * (float)${a.c})` : `(${a.c} * ${a.c})`);
      else a = this.F(`b_pow(${this.asF(a, p)}, ${this.asF(b, p)})`);
    }
    return a;
  }
  private literal(s: string): string {
    const b = dosBytes(s);
    const k = b.join(',');
    let c = this.texts.get(k);
    if (!c) {
      c = `k${++this.n}`;
      this.texts.set(k, c);
      this.globals.push(`static struct { int n; char s[${b.length + 1}]; } ${c} = { ${b.length}, ${cText(b)} };`);
    }
    return `((BS)&${c})`;
  }
  private atom(): Ex {
    const t = this.tok;
    if (t.k === 'num' || t.k === 'flo') {
      this.at++;
      return this.known(Number(t.v), t.k === 'num');
    }
    if (t.k === 'str') {
      this.at++;
      return { c: this.literal(String(t.v)), k: 's', v: String(t.v) };
    }
    if (this.take('(')) {
      const e = this.expr();
      this.need(')');
      // In brackets it is a value and no place any more.
      return { ...e, c: e.v === undefined ? `(${e.c})` : e.c, l: undefined, st: undefined };
    }
    if (t.k !== 'id') this.fail(this.over() ? 'Here a value is missing.' : `Here a value is missing; there is “${this.shown(t)}”.`);
    const r = this.routines.get(t.t);
    if (r?.fn && !(r === this.me && this.toks[this.at + 1].t !== '(') && (!t.suf || t.suf === this.key(r.fn))) {
      this.at++;
      const c = `${r.c}(${this.args(r, t, true).join(', ')})`;
      if (r.fn === '$') return this.S(c);
      return r.fn === '%' || r.fn === '&' ? this.I(c) : this.F(c);
    }
    if (r?.fn && r === this.me) {
      this.at++;
      return this.value('result', r.fn);
    }
    if (r) this.fail(`“${this.shown(t)}” is a SUB: it gives no value.`, t);
    for (let q: Routine | null = this.me; q; q = q.parent) {
      const k = q.consts.get(t.t);
      if (k) return this.used(k);
    }
    const k = this.main.consts.get(t.t);
    if (k) return this.used(k);
    if (FUNCTIONS.has(t.t + t.suf)) return this.built(t);
    if (STATEMENTS.has(t.t + t.suf)) this.fail(`Here a value is missing; there is ${this.shown(t).toUpperCase()}.`);
    return this.place();
  }
  private used(k: Ex): Ex {
    this.at++;
    return k;
  }
  /** What a SUB or FUNCTION is given: variables themselves, values in a place of their own. */
  private args(r: Routine, t: Tok, brackets: boolean): string[] {
    const out: string[] = [];
    if (brackets && !this.take('(')) {
      if (r.params.length) this.fail(`${this.shown(t)} wants ${r.params.length} ${r.params.length === 1 ? 'value' : 'values'} in brackets.`, t);
      return out;
    }
    const wrong = () => this.fail(`${this.shown(t)} wants ${r.params.length || 'no'} ${r.params.length === 1 ? 'value' : 'values'}.`, t);
    r.params.forEach((p, i) => {
      if (i && !this.take(',')) wrong();
      const at = this.tok;
      if (brackets ? this.is(')') : this.over()) wrong();
      if (p.arr) {
        const e = this.toks[this.at + 1]?.t === '(' ? this.place(true) : this.wholeArray(at);
        const v = [...this.lookups()].flatMap((m) => [...m.values()]).find((x) => x.arr && x.c === e.c);
        if (!v) this.fail(`Here an array is needed: write ${this.shown(at)}().`, at);
        if (this.key(v.st) !== this.key(p.st) || (isUdt(v.st) && v.st !== p.st)) this.fail('This array holds something else than the routine wants.', at);
        out.push(`&${e.c}`);
        return;
      }
      const e = this.expr();
      if (isUdt(p.st)) {
        if (!e.l || e.st !== p.st) this.fail(`Here a variable of the type ${p.st.udt.toUpperCase()} is needed.`, at);
        out.push(`&${e.l}`);
        return;
      }
      if (e.l && e.st === p.st) {
        out.push(`&${e.l}`);
        return;
      }
      const own = `t${++this.n}`;
      const text = p.st === '$' || isFixed(p.st);
      const type = text ? 'BS' : this.ctype(p.st);
      if (this.me.main || this.me.parent) this.globals.push(`static ${type} ${own};`);
      else {
        this.me.locals.push(`${type} ${own}${text ? ' = 0' : ''};`);
        if (text) this.me.over.push(`bs_drop(&${own});`);
      }
      if (e.l && !text && e.k !== 's' && e.st)
        this.messages.push({ file: at.file, line: at.line, kind: 'warning', text: `${this.shown(at)} is of another type than ${this.shown(t)} wants: it gets a copy, and changes do not come back.` });
      out.push(text ? `(bs_let(&${own}, ${this.asS(e, at)}), &${own})` : `(${own} = ${p.st === '%' || p.st === '&' ? this.asI(e, at) : this.asF(e, at)}, &${own})`);
    });
    if (brackets ? !this.take(')') : this.is(',')) wrong();
    return out;
  }
  private wholeArray(t: Tok): Ex {
    this.at++;
    const v = this.variable(t, true);
    return { c: v.c, k: 'u', l: v.c };
  }

  private built(t: Tok): Ex {
    this.at++;
    const f = t.t + t.suf;
    const none = () => {
      if (this.take('(')) this.need(')');
    };
    const one = <T>(read: () => T): T => {
      this.need('(', `after ${f.toUpperCase()}`);
      const v = read();
      this.need(')');
      return v;
    };
    const flo = () => one(() => this.flo());
    const int = () => one(() => this.int());
    const text = () => one(() => this.text());
    const channel = () =>
      one(() => {
        this.take('#');
        return this.int();
      });
    switch (f) {
      case 'abs': {
        const e = one(() => this.expr());
        return e.k === 'i' ? this.I(`abs(${e.c})`) : this.F(`fabs(${this.asF(e, t)})`);
      }
      case 'sgn':
        return this.I(`b_sgn(${flo()})`);
      case 'int': {
        const e = one(() => this.expr());
        return e.k === 'i' ? e : this.F(`floor(${this.asF(e, t)})`);
      }
      case 'fix': {
        const e = one(() => this.expr());
        return e.k === 'i' ? e : this.F(`b_fix(${this.asF(e, t)})`);
      }
      case 'cint':
      case 'clng':
        return this.I(`(${int()})`);
      case 'csng':
      case 'cdbl':
        return this.F(`(${flo()})`);
      case 'sin':
      case 'cos':
      case 'tan':
      case 'exp':
        return this.F(`${f}(${flo()})`);
      case 'atn':
        return this.F(`atan(${flo()})`);
      case 'log':
        return this.F(`b_log(${flo()})`);
      case 'sqr':
        return this.F(`b_sqr(${flo()})`);
      case 'rnd':
        return this.F(`b_rnd(${this.is('(') ? flo() : '1.0f'})`);
      case 'len': {
        const e = one(() => this.expr());
        if (e.k === 's') return this.I(e.st && isFixed(e.st) ? String(e.st.fix) : `bs_len(${e.c})`);
        return e.l ? this.I(`((int)sizeof(${e.l}))`) : this.fail('LEN wants a string or a variable.', t);
      }
      case 'asc':
        return this.I(`bs_asc(${text()})`);
      case 'val':
        return this.F(`bs_val(${text()})`);
      case 'chr$':
        return this.S(`bs_chr(${int()})`);
      case 'str$': {
        const e = one(() => this.expr());
        return this.S(e.k === 'i' ? `bs_i(${e.c})` : `bs_f(${this.asF(e, t)})`);
      }
      case 'hex$':
        return this.S(`bs_radix(${int()}, 4)`);
      case 'oct$':
        return this.S(`bs_radix(${int()}, 3)`);
      case 'ucase$':
      case 'lcase$':
        return this.S(`bs_case(${text()}, ${f === 'ucase$' ? 1 : 0})`);
      case 'ltrim$':
      case 'rtrim$':
        return this.S(`bs_trim(${text()}, ${f === 'ltrim$' ? 1 : 0})`);
      case 'space$':
        return this.S(`bs_fill(${int()}, 32)`);
      case 'string$':
        return this.S(
          one(() => {
            const n = this.int();
            this.need(',');
            const e = this.expr();
            return `bs_fill(${n}, ${e.k === 's' ? `bs_asc(${e.c})` : this.asI(e, t)})`;
          }),
        );
      case 'left$':
      case 'right$':
        return this.S(
          one(() => {
            const s = this.text();
            this.need(',');
            return `bs_${f.slice(0, -1)}(${s}, ${this.int()})`;
          }),
        );
      case 'mid$':
        return this.S(
          one(() => {
            const s = this.text();
            this.need(',');
            const a = this.int();
            return `bs_mid(${s}, ${a}, ${this.take(',') ? this.int() : '65535'})`;
          }),
        );
      case 'instr':
        return this.I(
          one(() => {
            const e = this.expr();
            this.need(',');
            if (e.k === 's') return `bs_instr(1, ${e.c}, ${this.text()})`;
            const s = this.text();
            this.need(',');
            return `bs_instr(${this.asI(e, t)}, ${s}, ${this.text()})`;
          }),
        );
      case 'cvi':
      case 'cvl':
        return this.I(`bs_cv(${text()}, ${f === 'cvi' ? 2 : 4})`);
      case 'cvs':
      case 'cvd':
        return this.F(`bs_cvs(${text()})`);
      case 'mki$':
      case 'mkl$':
      case 'mks$':
      case 'mkd$': {
        const whole = f === 'mki$' || f === 'mkl$';
        const v = whole ? int() : flo();
        const own = `t${++this.n}`;
        (this.me.main || this.me.parent ? this.globals : this.me.locals).push(`${this.me.main || this.me.parent ? 'static ' : ''}${whole ? 'int' : 'float'} ${own};`);
        return this.S(`(${own} = ${v}, bs_mk(&${own}, ${f === 'mki$' ? 2 : 4}))`);
      }
      case 'inkey$':
        none();
        return this.S('b_inkey()');
      case 'input$':
        return this.S(
          one(() => {
            const n = this.int();
            if (!this.take(',')) return `b_input(${n}, 0)`;
            this.take('#');
            return `b_input(${n}, ${this.int()})`;
          }),
        );
      case 'date$':
      case 'time$':
        none();
        return this.S(`b_${t.t}()`);
      case 'command$':
        none();
        return this.S('b_command()');
      case 'environ$':
        return this.S(`b_environ(${text()})`);
      case 'timer':
        return this.F('b_timer()');
      case 'csrlin':
        return this.I('bg_csrlin()');
      case 'pos':
        int();
        return this.I('bg_pos()');
      case 'err':
        return this.I('b_errno');
      case 'erl':
        return this.I('b_erl');
      case 'freefile':
        none();
        return this.I('bf_free()');
      case 'eof':
        return this.I(`bf_eof(${channel()})`);
      case 'lof':
        return this.I(`bf_lof(${channel()})`);
      case 'loc':
        return this.I(`bf_loc(${channel()}, 0)`);
      case 'seek':
        return this.I(`bf_loc(${channel()}, 1)`);
      case 'fre':
        one(() => this.expr());
        return this.I('b_fre()');
      case 'peek':
        return this.I(`b_peek(${int()})`);
      case 'inp':
        return this.I(`inp(${int()})`);
      case 'point':
        return this.I(
          one(() => {
            const x = this.flo();
            this.need(',');
            return `bg_point(${x}, ${this.flo()})`;
          }),
        );
      case 'screen':
        return this.I(
          one(() => {
            const y = this.int();
            this.need(',');
            const x = this.int();
            return `bg_char(${y}, ${x}, ${this.take(',') ? this.int() : '0'})`;
          }),
        );
      case 'lbound':
      case 'ubound':
        return this.I(
          one(() => {
            const a = this.tok;
            this.at++;
            if (this.take('(')) this.need(')');
            const v = this.variable(a, true);
            return `b_bound(&${v.c}, ${this.take(',') ? this.int() : '1'}, ${f === 'ubound' ? 1 : 0})`;
          }),
        );
      case 'varseg':
      case 'varptr': {
        const e = one(() => this.place());
        return this.I(`((int)((unsigned)&${e.l} ${f === 'varseg' ? '>> 4' : '& 15'}))`);
      }
    }
    return this.fail(`${f.toUpperCase()} is not translated here.`, t);
  }

  /* ------------------------------------------------------------------ statements -- */

  private out(s: string): void {
    this.body.push(`  ${s}`);
  }
  private line(): void {
    const t = this.tok;
    if (t.k === 'nl') {
      this.at++;
      return;
    }
    // A line may begin with its number, or with a name and a colon.
    const next = this.toks[this.at + 1];
    if (t.k === 'num') {
      this.label(String(t.v), t);
      this.at++;
    } else if (t.k === 'id' && next.t === ':' && next.k === 'op' && !STATEMENTS.has(t.t + t.suf) && !this.routines.has(t.t)) {
      this.label(t.t, t);
      this.at += 2;
    }
    this.run(false);
    if (this.tok.k === 'nl') this.at++;
    else if (this.tok.k !== 'end') this.fail(this.is('else') ? 'ELSE has no IF.' : `“${this.shown(this.tok)}” does not belong here.`);
  }
  private label(l: string, t: Tok): void {
    if (this.me.labels.has(l)) this.fail(`“${l}” marks two lines.`, t);
    this.me.labels.add(l);
    if (this.me.main) this.dataAt.set(l, this.data.length);
    this.body.push(`L_${l}: ;`);
  }
  /** Statements up to the end of the line, or up to an ELSE that belongs to an IF on this line. */
  private run(inIf: boolean): void {
    for (;;) {
      while (this.take(':'));
      if (this.lineOver() || (inIf && this.is('else'))) return;
      this.statement();
      if (this.is(':') || this.lineOver() || (inIf && this.is('else'))) continue;
      this.fail(this.is('else') ? 'ELSE has no IF.' : `“${this.shown(this.tok)}” does not belong here.`);
    }
  }
  private statement(): void {
    const t = this.tok;
    this.made = false;
    if (t.k === 'data') {
      this.at++;
      if (!this.me.main) this.fail('DATA stands in the main program, not in a routine.', t);
      for (const m of String(t.v).matchAll(/\s*(?:"([^"]*)"?\s*|([^,]*))(?:,|$)/g)) {
        if (m[0] === '' && m.index === String(t.v).length && !/,\s*$/.test(String(t.v))) break;
        this.data.push(m[1] ?? (m[2] ?? '').trim());
        if (!m[0].endsWith(',')) break;
      }
      return;
    }
    const block = t.k === 'id' && !t.suf && /^(else|elseif|case|next|loop|wend|end)$/.test(t.t) && (t.t !== 'end' || /^(if|select)$/.test(this.toks[this.at + 1].t));
    if (!block) {
      if (this.lastLine !== t.line) {
        this.body.push(`#line ${t.line} "${t.file.replace(/["\\]/g, '_')}"`);
        this.lastLine = t.line;
      }
      if (this.me.main && (this.resumes || this.handlers.includes(''))) this.body.push(`S_${++this.statements}: b_stmt = ${this.statements};`);
      this.out(`bl = ${t.line};`);
    }
    this.one(t);
    if (this.made) this.out('b_free(m);');
  }
  private one(t: Tok): void {
    if (this.is('?')) {
      this.at++;
      this.print(false);
      return;
    }
    if (t.k !== 'id') this.fail(`A statement cannot begin with “${this.shown(t)}”.`);
    const f = t.t + t.suf;
    const next = this.toks[this.at + 1];
    const r = this.routines.get(t.t);
    if (r && !r.fn && next.t !== '=') {
      this.at++;
      this.call(r, t, false);
      return;
    }
    // The name of the function on the left is its result.
    if (r?.fn && next.t === '=' && (r === this.me || this.me.name === t.t)) {
      this.at += 2;
      this.assign(this.value('result', r.fn), t);
      return;
    }
    if (STATEMENTS.has(f) && !(next.t === '=' && next.k === 'op' && !/^(mid|date|time)\$$/.test(f)) && !(next.t === '.' && next.k === 'op')) {
      this.at++;
      this.known2(f, t);
      return;
    }
    const v = this.place();
    if (!this.take('=')) this.fail(v.k === 'u' || this.over() || this.tok.k !== 'op' ? `There is no SUB “${this.shown(t)}”.` : `After “${this.shown(t)}” = is missing.`, t);
    this.assign(v, t);
  }
  private assign(v: Ex, t: Tok): void {
    const at = this.tok;
    this.store(v, this.expr(), at.k === 'nl' ? t : at);
  }
  private store(v: Ex, e: Ex, t: Tok): void {
    const st = v.st;
    if (!v.l || !st) this.fail('Nothing can be put here.', t);
    if (isUdt(st)) {
      if (e.st !== st) this.fail(`Here a record of the type ${st.udt.toUpperCase()} is needed.`, t);
      this.out(`${v.l} = ${e.l};`);
    } else if (isFixed(st)) this.out(`bs_fix(${v.l}.s, ${st.fix}, ${this.asS(e, t)}, 0);`);
    else if (st === '$') this.out(`bs_let(&${v.l}, ${this.asS(e, t)});`);
    else {
      if (typeof e.v === 'number' && st === '%' && (even(e.v) > 32767 || even(e.v) < -32768))
        this.messages.push({ file: t.file, line: t.line, kind: 'warning', text: `${e.v} is too large for an INTEGER: use a LONG (&).` });
      this.out(`${v.l} = ${st === '%' || st === '&' ? this.asI(e, t) : this.asF(e, t)};`);
    }
  }
  private call(r: Routine, t: Tok, brackets: boolean): void {
    this.out(`${r.c}(${this.args(r, t, brackets).join(', ')});`);
  }
  private jump(): string {
    const t = this.tok;
    if (t.k !== 'num' && t.k !== 'id') this.fail('Here a line number or a label is missing.');
    this.at++;
    const l = t.k === 'num' ? String(t.v) : t.t;
    this.me.wanted.push([l, t]);
    return `L_${l}`;
  }
  private gosub(l: string, more = ''): void {
    const g = ++this.n;
    this.me.gosubs.push(g);
    this.out(`if (gp > 60) b_err(7);`);
    this.out(`gs[gp++] = ${g}; ${more}goto ${l};`);
    this.body.push(`G${g}: ;`);
  }
  private innermost(k: Block['k'], t: Tok, name: string): Block {
    const b = this.blocks[this.blocks.length - 1];
    if (!b || b.k !== k)
      this.fail(
        b
          ? `${name} stands inside ${b.k.toUpperCase()} of line ${b.tok.line}, which is not closed.`
          : `${name} has no ${{ for: 'FOR', do: 'DO', while: 'WHILE', if: 'IF', select: 'SELECT CASE' }[k]}.`,
        t,
      );
    return b;
  }
  private optional(read: () => string, none: string): string {
    return this.over() || this.is(',') ? none : read();
  }
  private channel(): string {
    this.take('#');
    return this.int();
  }
  private constants(to: Map<string, Ex>): void {
    do {
      const t = this.tok;
      this.at++;
      this.need('=');
      const e = this.expr();
      if (e.v === undefined) this.fail('A CONST has to be known when the program is built.', t);
      to.set(t.t, e.k === 's' ? { c: e.c, k: 's', v: e.v } : t.suf === '%' || t.suf === '&' ? this.known(even(Number(e.v)), true) : this.known(Number(e.v), e.k === 'i'));
    } while (this.take(','));
  }
  /** DIM, REDIM, COMMON, SHARED and STATIC */
  private dim(how: 'dim' | 'redim' | 'shared' | 'static', t: Tok): void {
    const all = how !== 'shared' && this.take('shared');
    if (all && !this.me.main) this.fail('SHARED variables are announced in the main program.', t);
    const keep = how === 'redim' && this.take('preserve');
    do {
      const n = this.tok;
      if (n.k !== 'id') this.fail('Here the name of a variable is missing.');
      this.at++;
      const dims: [string, string][] = [];
      const arr = this.take('(');
      if (arr) {
        if (!this.is(')'))
          do {
            const a = this.int();
            dims.push(this.take('to') ? [a, this.int()] : [String(this.base), a]);
          } while (this.take(','));
        this.need(')');
      }
      if (dims.length > 5) this.fail('An array has five dimensions at most here.', n);
      const full = arr ? `${n.t}()` : n.t;
      const said = this.take('as') ? this.asType() : null;
      if (said) this.me.as.set(full, said);
      const st = said ?? this.me.as.get(full) ?? this.sharedAs.get(full) ?? this.byName(n);
      const key = n.t + this.key(st) + (arr ? '()' : '');
      let v = this.me.vars.get(key);
      if (how === 'shared') {
        // The variable of the main program under its own name.
        const was = this.me;
        this.me = this.main;
        if (said) this.main.as.set(full, said);
        const st2 = said ?? this.main.as.get(full) ?? st;
        const k2 = n.t + this.key(st2) + (arr ? '()' : '');
        v = this.main.vars.get(k2) ?? this.declare(this.main, n.t, st2, arr, false);
        this.me = was;
        this.me.as.set(full, st2);
        this.me.vars.set(k2, v);
        continue;
      }
      if (!v && how === 'redim' && this.shared.has(key)) v = this.shared.get(key);
      v ??= this.declare(this.me, n.t, st, arr, how === 'static' || this.me.keeps);
      if (all) {
        this.shared.set(key, v);
        if (st !== (n.suf as Store)) this.sharedAs.set(full, st);
      }
      if (dims.length) {
        const text = this.dimmed(v, dims, keep);
        // A STATIC array is made once.
        this.out(how === 'static' || (this.me.keeps && how === 'dim') ? `if (!${v.c}.d) ${text}` : text);
      }
    } while (this.take(','));
  }
  private point(): [string, string, string] {
    const step = this.take('step') ? '1' : '0';
    this.need('(');
    const x = this.flo();
    this.need(',');
    const y = this.flo();
    this.need(')');
    return [step, x, y];
  }

  private known2(f: string, t: Tok): void {
    switch (f) {
      case 'rem':
        this.skipLine();
        return;
      case 'let': {
        const v = this.place();
        this.need('=');
        this.assign(v, t);
        return;
      }
      case 'print':
        this.print(false);
        return;
      case 'write':
        this.print(true);
        return;
      case 'cls':
        this.optional(() => this.int(), '');
        this.out('bg_cls();');
        return;
      case 'if':
        this.ifThen(t);
        return;
      case 'elseif': {
        const b = this.innermost('if', t, 'ELSEIF');
        if (b.last) this.fail('After ELSE no ELSEIF follows.', t);
        const c = this.condition();
        this.need('then');
        this.out(`} else if (${c}) {`);
        return;
      }
      case 'else':
        this.innermost('if', t, 'ELSE').last = true;
        this.out('} else {');
        return;
      case 'end':
        if (this.take('if')) {
          this.innermost('if', t, 'END IF');
          this.blocks.pop();
          this.out('}');
        } else if (this.take('select')) {
          this.innermost('select', t, 'END SELECT');
          const b = this.blocks.pop() as Block;
          this.out('}');
          this.body.push(`X${b.n}: ;`);
        } else {
          this.optional(() => this.int(), '');
          this.out('b_end(0);');
        }
        return;
      case 'system':
      case 'stop':
        this.out('b_end(0);');
        return;
      case 'for':
        this.forNext(t);
        return;
      case 'next': {
        do {
          const b = this.innermost('for', t, 'NEXT');
          if (this.tok.k === 'id' && !this.over()) {
            const at = this.tok;
            const v = this.place();
            if (v.l !== b.v) this.fail(`This NEXT belongs to the FOR of line ${b.tok.line}, which counts with another variable.`, at);
          }
          this.blocks.pop();
          this.out('}');
          this.body.push(`X${b.n}: ;`);
        } while (this.take(','));
        return;
      }
      case 'while': {
        const c = this.condition();
        this.blocks.push({ k: 'while', n: ++this.n, tok: t });
        this.out(`while (${c}) {`);
        return;
      }
      case 'wend':
        this.innermost('while', t, 'WEND');
        this.body.push('  }', `X${(this.blocks.pop() as Block).n}: ;`);
        return;
      case 'do': {
        const n = ++this.n;
        const how = this.take('while') ? 1 : this.take('until') ? 2 : 0;
        const c = how ? this.condition() : '1';
        this.blocks.push({ k: 'do', n, tok: t });
        this.out(how === 2 ? `while (!(${c})) {` : how ? `while (${c}) {` : 'for (;;) {');
        return;
      }
      case 'loop': {
        this.innermost('do', t, 'LOOP');
        const how = this.take('while') ? 1 : this.take('until') ? 2 : 0;
        if (how) {
          const c = this.condition();
          this.out(`bl = ${t.line};`);
          this.out(how === 1 ? `if (!(${c})) break;` : `if (${c}) break;`);
        }
        this.body.push('  }', `X${(this.blocks.pop() as Block).n}: ;`);
        return;
      }
      case 'exit': {
        const w = this.tok;
        this.at++;
        if (w.t === 'sub' || w.t === 'function' || w.t === 'def') {
          if (this.me.main) this.fail(`EXIT ${w.t.toUpperCase()} stands in a routine.`, w);
          this.out('goto OUT;');
          return;
        }
        const b = [...this.blocks].reverse().find((x) => x.k === w.t);
        if (!b) this.fail(`EXIT ${this.shown(w).toUpperCase()} is not inside one.`, w);
        this.out(`goto X${b.n};`);
        return;
      }
      case 'select': {
        this.need('case');
        const e = this.expr();
        const n = ++this.n;
        const v = `k${n}`;
        const global = this.me.main;
        const type = e.k === 's' ? 'BS' : e.k === 'i' ? 'int' : 'float';
        (global ? this.globals : this.me.locals).push(`${global ? 'static ' : ''}${type} ${v} = 0;`);
        if (e.k === 's' && !global) this.me.over.push(`bs_drop(&${v});`);
        this.out(e.k === 's' ? `bs_let(&${v}, ${e.c});` : `${v} = ${e.k === 'i' ? e.c : this.asF(e, t)};`);
        if (this.made) this.out('b_free(m);');
        this.made = false;
        this.out('if (0) {');
        this.blocks.push({ k: 'select', n, tok: t, v, strings: e.k === 's' });
        this.selects.set(n, { c: v, k: e.k });
        return;
      }
      case 'case':
        this.caseOf(t);
        return;
      case 'goto':
        this.out(`goto ${this.jump()};`);
        return;
      case 'gosub':
        this.gosub(this.jump());
        return;
      case 'return':
        if (!this.over()) this.out(`{ if (gp) gp--; else b_err(3); goto ${this.jump()}; }`);
        else this.out('goto RET;');
        if (!this.me.gosubs.length) this.me.gosubs.push(0);
        if (this.me.gosubs[0] === 0) this.zeroGosub();
        return;
      case 'on':
        this.on(t);
        return;
      case 'resume':
        if (!this.me.main) this.fail('RESUME stands in the main program.', t);
        this.out('__resume();');
        if (this.take('next')) this.out('goto RT;');
        else if (this.over() || (this.tok.k === 'num' && this.tok.v === 0)) {
          if (!this.over()) this.at++;
          this.out('goto RS;');
        } else this.out(`goto ${this.jump()};`);
        return;
      case 'error':
        this.out(`b_err(${this.int()});`);
        return;
      case 'dim':
        this.dim('dim', t);
        return;
      case 'redim':
        this.dim('redim', t);
        return;
      case 'common':
        this.dim('dim', t);
        return;
      case 'shared':
        if (this.me.main) this.fail('In the main program write DIM SHARED.', t);
        this.dim('shared', t);
        return;
      case 'static':
        this.dim('static', t);
        return;
      case 'erase':
        do {
          const a = this.tok;
          this.at++;
          if (this.take('(')) this.need(')');
          const v = this.variable(a, true);
          // An array of the program stays and is emptied.
          this.out(`if (${v.c}.d) { if (${v.c}.str) b_erase(&${v.c}); else memset(${v.c}.d, 0, b_room(&${v.c}, ${v.c}.d)); }`);
        } while (this.take(','));
        return;
      case 'option':
        if (this.tok.t !== 'base') this.fail('OPTION BASE 0 or 1 is known here.');
        this.at++;
        this.base = Number(this.tok.v);
        this.at++;
        return;
      case 'const':
        this.constants(this.me.consts);
        return;
      case 'type':
        while (!(this.is('end') && this.toks[this.at + 1].t === 'type') && this.tok.k !== 'end') this.at++;
        this.at += 2;
        return;
      case 'declare':
      case 'key':
      case 'clear':
      case 'tron':
      case 'troff':
        this.skipLine();
        return;
      case 'defint':
      case 'deflng':
      case 'defsng':
      case 'defdbl':
      case 'defstr': {
        const row = [t];
        while (!this.over()) row.push(this.toks[this.at++]);
        this.letters(row, this.me.defs);
        return;
      }
      case 'def':
        this.define(t);
        return;
      case 'call':
        this.callBy();
        return;
      case 'swap': {
        const a = this.place();
        this.need(',');
        const b = this.place();
        if (a.st !== b.st && !(typeof a.st === 'object' && typeof b.st === 'object' && this.ctype(a.st) === this.ctype(b.st))) this.fail('SWAP wants two variables of the same type.', t);
        this.out(a.st === '$' ? `bs_swap(&${a.l}, &${b.l});` : `b_swap(&${a.l}, &${b.l}, sizeof(${this.ctype(a.st as Store)}));`);
        return;
      }
      case 'randomize':
        this.out(`b_randomize(${this.over() ? 'b_timer()' : this.flo()});`);
        return;
      case 'restore':
        if (this.over()) this.out('bd_restore(0);');
        else {
          const l = this.tok.k === 'num' ? String(this.tok.v) : this.tok.t;
          const at = this.tok;
          this.at++;
          this.main.wanted.push([l, at]);
          this.restores.add(l);
          this.out(`bd_restore(D_${l});`);
          if (!this.me.main && !this.main.labels.has(l)) this.fail(`The label “${l}” is nowhere in the main program.`, at);
        }
        return;
      case 'read':
        do {
          const at = this.tok;
          const v = this.place();
          this.store(v, v.k === 's' ? this.S('bd_s()') : v.k === 'i' ? this.I('bd_i()') : this.F('bd_f()'), at);
        } while (this.take(','));
        return;
      case 'input':
        this.input();
        return;
      case 'line':
        if (this.take('input')) this.lineInput();
        else this.drawLine();
        return;
      case 'mid$': {
        this.need('(');
        const at = this.tok;
        const v = this.place();
        this.need(',');
        const a = this.int();
        const n = this.take(',') ? this.int() : '65535';
        this.need(')');
        this.need('=');
        const s = this.text();
        if (v.st === '$') this.out(`bs_mids(&${v.l}, ${a}, ${n}, ${s});`);
        else if (v.st && isFixed(v.st)) this.out(`bs_midf(${v.l}.s, ${v.st.fix}, ${a}, ${n}, ${s});`);
        else this.fail('MID$ changes a string.', at);
        return;
      }
      case 'lset':
      case 'rset': {
        const v = this.place();
        this.need('=');
        const s = this.text();
        const right = f === 'rset' ? 1 : 0;
        if (v.st && isFixed(v.st)) this.out(`bs_fix(${v.l}.s, ${v.st.fix}, ${s}, ${right});`);
        else if (v.st === '$') {
          this.made = true;
          this.out(`bs_set(&${v.l}, ${s}, ${right});`);
        } else this.fail(`${f.toUpperCase()} works on a string.`, t);
        return;
      }
      case 'open':
        this.open(t);
        return;
      case 'close':
        if (this.over()) this.out('bf_close(0);');
        else
          do this.out(`bf_close(${this.channel()});`);
          while (this.take(','));
        return;
      case 'reset':
        this.out('bf_close(0);');
        return;
      case 'seek': {
        const n = this.channel();
        this.need(',');
        this.out(`bf_seek(${n}, ${this.int()});`);
        return;
      }
      case 'get':
      case 'put':
        this.getPut(f, t);
        return;
      case 'kill':
        this.out(`bf_kill(${this.text()});`);
        return;
      case 'name': {
        const a = this.text();
        this.need('as');
        this.out(`bf_name(${a}, ${this.text()});`);
        return;
      }
      case 'mkdir':
      case 'rmdir':
      case 'chdir':
        this.out(`bf_dir(${f === 'mkdir' ? 0 : f === 'rmdir' ? 1 : 2}, ${this.text()});`);
        return;
      case 'files':
        this.out(`bf_files(${this.over() ? '0' : this.text()});`);
        return;
      case 'shell':
        this.out(`fflush(stdout); system(${this.over() ? '"COMMAND"' : `bs_z(${this.text()})`});`);
        return;
      case 'poke':
      case 'out': {
        const a = this.int();
        this.need(',');
        this.out(`${f === 'poke' ? 'b_poke' : 'outp'}(${a}, ${this.int()});`);
        return;
      }
      case 'wait': {
        const p = this.int();
        this.need(',');
        const a = this.int();
        this.out(`b_wait(${p}, ${a}, ${this.take(',') ? this.int() : 0});`);
        return;
      }
      case 'sleep':
        this.out(`b_sleep(${this.over() ? '0.0f' : this.flo()});`);
        return;
      case 'beep':
        this.out('bm_beep();');
        return;
      case 'sound': {
        const h = this.flo();
        this.need(',');
        this.out(`bm_sound(${h}, ${this.flo()});`);
        return;
      }
      case 'play':
        if (this.is('on', 'off', 'stop')) this.fail('Music that calls a routine is not translated here.', t);
        this.out(`bm_play(${this.text()});`);
        return;
      case 'draw':
        this.out(`bg_draw(${this.text()});`);
        return;
      case 'locate': {
        const [y, x, c] = this.list(5, '-1');
        this.out(`bg_locate(${y}, ${x}, ${c});`);
        return;
      }
      case 'color': {
        const [a, b] = this.list(3, '-1');
        this.out(`bg_color(${a}, ${b});`);
        return;
      }
      case 'screen': {
        const [m, , a, v] = this.list(4, '-1');
        this.out(`bg_screen(${m}, ${a}, ${v});`);
        return;
      }
      case 'width': {
        if (this.is('#', 'lprint')) this.fail('WIDTH is known here for the screen.', t);
        const [c, l] = this.list(2, '0');
        this.out(`bg_width(${c}, ${l});`);
        return;
      }
      case 'view':
        if (this.take('print')) {
          if (this.over()) this.out('bg_view(0, 0);');
          else {
            const a = this.int();
            this.need('to');
            this.out(`bg_view(${a}, ${this.int()});`);
          }
        } else if (!this.over()) this.fail('VIEW for pictures is not translated here; VIEW PRINT is.', t);
        return;
      case 'window': {
        if (this.over()) {
          this.out('bg_window(0, 0.0f, 0.0f, 0.0f, 0.0f);');
          return;
        }
        const down = this.take('screen');
        const [, a, b] = this.point();
        this.need('-');
        const [, c, d] = this.point();
        this.out(`bg_window(${down ? 2 : 1}, ${a}, ${b}, ${c}, ${d});`);
        return;
      }
      case 'palette': {
        if (this.take('using')) this.fail('PALETTE USING is not translated here: write PALETTE number, colour.', t);
        const [a, c] = this.list(2, '-1');
        this.out(`bg_palette(${a}, ${c});`);
        return;
      }
      case 'pcopy': {
        const a = this.int();
        this.need(',');
        this.out(`copypage(${a}, ${this.int()});`);
        return;
      }
      case 'pset':
      case 'preset': {
        const p = this.point();
        this.out(`bg_pset(${p.join(', ')}, ${this.take(',') ? this.int() : f === 'pset' ? '-1' : '0'});`);
        return;
      }
      case 'circle': {
        const p = this.point();
        this.need(',');
        const r = this.flo();
        const more: string[] = [];
        const none = ['-1', '0.0f', '6.2831853f', '0.0f'];
        while (this.take(',') && more.length < 4) more.push(this.optional(() => (more.length ? this.flo() : this.int()), none[more.length]));
        this.out(`bg_circle(${p.join(', ')}, ${r}, ${none.map((n, i) => more[i] ?? n).join(', ')});`);
        return;
      }
      case 'paint': {
        const p = this.point();
        const c = this.take(',') ? this.optional(() => this.int(), '-1') : '-1';
        const b = this.take(',') ? this.optional(() => this.int(), '-1') : '-1';
        this.out(`bg_paint(${p.join(', ')}, ${c}, ${b});`);
        return;
      }
    }
    this.fail(`${f.toUpperCase()} is not translated here.`, t);
  }
  private readonly selects = new Map<number, Ex>();
  private zeroGosub(): void {
    // RETURN was seen before any GOSUB: the table begins without an entry.
    this.me.gosubs = this.me.gosubs.filter((g) => g);
    if (!this.me.gosubs.length) {
      const g = ++this.n;
      this.me.gosubs.push(g);
      this.body.push(`  if (0) { G${g}: ; }`);
    }
  }
  private list(n: number, none: string): string[] {
    const out: string[] = [];
    if (!this.over())
      do out.push(this.optional(() => this.int(), none));
      while (this.take(','));
    if (out.length > n) this.fail(`This takes ${n} values at most.`);
    while (out.length < n) out.push(none);
    return out;
  }
  private ifThen(t: Tok): void {
    const c = this.condition();
    if (!this.is('goto')) this.need('then');
    this.out(`if (${c}) {`);
    if (this.tok.k === 'nl') {
      this.blocks.push({ k: 'if', n: ++this.n, tok: t });
      return;
    }
    const branch = () => {
      if (this.tok.k === 'num') this.out(`goto ${this.jump()};`);
      const depth = this.blocks.length;
      this.run(true);
      if (this.blocks.length > depth) this.fail(`${this.blocks[depth].k.toUpperCase()} has to end on this line, as the IF does.`, this.blocks[depth].tok);
    };
    branch();
    if (this.take('else')) {
      this.out('} else {');
      branch();
    }
    this.out('}');
    this.made = false;
  }
  private forNext(t: Tok): void {
    const v = this.place();
    if (!v.st || (v.k !== 'i' && v.k !== 'f')) this.fail('FOR counts with a number.', t);
    this.need('=');
    const whole = v.k === 'i';
    const read = () => {
      const at = this.tok;
      const e = this.expr();
      return { c: whole ? this.asI(e, at) : this.asF(e, at), v: e.v };
    };
    const a = read();
    this.need('to');
    const b = read();
    const s = this.take('step') ? read() : { c: whole ? '1' : '1.0f', v: 1 };
    const n = ++this.n;
    const own = (name: string) => {
      (this.me.main ? this.globals : this.me.locals).push(`${this.me.main ? 'static ' : ''}${whole ? 'int' : 'float'} ${name}${n};`);
      return `${name}${n}`;
    };
    const end = typeof b.v === 'number' ? b.c : own('e');
    const step = typeof s.v === 'number' ? s.c : own('s');
    if (end !== b.c) this.out(`${end} = ${b.c};`);
    if (step !== s.c) this.out(`${step} = ${s.c};`);
    this.out(`${v.l} = ${a.c};`);
    if (this.made) this.out('b_free(m);');
    this.made = false;
    const test = typeof s.v === 'number' ? `${v.l} ${s.v < 0 ? '>=' : '<='} ${end}` : `${step} < ${whole ? '0' : '0.0f'} ? ${v.l} >= ${end} : ${v.l} <= ${end}`;
    this.out(`for (; ${test}; ${v.l} = ${v.l} + ${step}) {`);
    this.blocks.push({ k: 'for', n, tok: t, v: v.l });
  }
  private caseOf(t: Tok): void {
    const b = this.innermost('select', t, 'CASE');
    const v = this.selects.get(b.n) as Ex;
    if (this.take('else')) {
      this.out('} else {');
      return;
    }
    const was = this.made;
    this.made = false;
    const tests: string[] = [];
    const cmp = (op: string, e: Ex, at: Tok) => {
      if ((v.k === 's') !== (e.k === 's')) this.fail(`This CASE compares ${e.k === 's' ? 'a string with a number' : 'a number with a string'}.`, at);
      return v.k === 's' ? `bs_cmp(${v.c}, ${e.c}) ${op} 0` : v.k === 'i' && e.k === 'i' ? `${v.c} ${op} ${e.c}` : `${this.asF(v)} ${op} ${this.asF(e)}`;
    };
    do {
      const at = this.tok;
      if (this.take('is')) {
        const op = this.tok.t;
        if (!['=', '<>', '<', '>', '<=', '>='].includes(op)) this.fail('After IS a comparison is missing.');
        this.at++;
        tests.push(cmp({ '=': '==', '<>': '!=' }[op] ?? op, this.expr(), at));
      } else {
        const a = this.expr();
        if (this.take('to')) tests.push(`(${cmp('>=', a, at)} && ${cmp('<=', this.expr(), at)})`);
        else tests.push(cmp('==', a, at));
      }
    } while (this.take(','));
    const c = tests.join(' || ');
    this.out(`} else if (${this.made ? `b_ok(m, ${c})` : c}) {`);
    this.made = was;
  }
  private on(t: Tok): void {
    if (this.take('error')) {
      if (this.take('resume')) {
        this.need('next');
        if (!this.me.main) this.fail('ON ERROR stands in the main program.', t);
        if (!this.handlers.includes('')) this.handlers.push('');
        this.resumes = true;
        this.out(`b_handler = ${this.handlers.indexOf('') + 1};`);
        return;
      }
      this.need('goto');
      if (this.tok.k === 'num' && this.tok.v === 0) {
        this.at++;
        this.out('b_handler = 0;');
        return;
      }
      const at = this.tok;
      const l = this.tok.k === 'num' ? String(this.tok.v) : this.tok.t;
      this.at++;
      this.main.wanted.push([l, at]);
      if (!this.handlers.includes(l)) this.handlers.push(l);
      if (!this.me.main) this.fail('ON ERROR stands in the main program.', t);
      this.out(`b_handler = ${this.handlers.indexOf(l) + 1};`);
      return;
    }
    if (this.is('timer', 'key', 'play', 'com', 'pen', 'strig')) this.fail(`ON ${this.tok.t.toUpperCase()} is not translated here: ask for it in the loop of the program.`, t);
    const v = this.int();
    const sub = this.take('gosub');
    if (!sub) this.need('goto');
    const to: string[] = [];
    do to.push(this.jump());
    while (this.take(','));
    if (!sub) {
      this.out(`switch (${v}) { ${to.map((l, i) => `case ${i + 1}: goto ${l};`).join(' ')} }`);
      return;
    }
    const g = ++this.n;
    this.me.gosubs.push(g);
    this.out('if (gp > 60) b_err(7);');
    this.out(`switch (${v}) { ${to.map((l, i) => `case ${i + 1}: gs[gp++] = ${g}; goto ${l};`).join(' ')} }`);
    this.body.push(`G${g}: ;`);
  }
  /** DEF SEG and DEF FNname(x) = … */
  private define(t: Tok): void {
    if (this.take('seg')) {
      this.out(`b_seg(${this.take('=') ? this.int() : '-1'});`);
      return;
    }
    const n = this.tok;
    if (n.k !== 'id' || !n.t.startsWith('fn')) this.fail('After DEF stands SEG, or a name that begins with FN.');
    this.at++;
    const st = this.byName(n);
    const was = this.me;
    const r: Routine = { ...was, name: n.t, c: `f_${n.t}`, main: false, fn: st, params: [], vars: new Map(), as: new Map(), parent: was, locals: [], start: [], over: [] };
    if (this.take('(')) {
      while (!this.take(')')) {
        const p = this.tok;
        this.at++;
        const pt = this.take('as') ? this.asType() : this.byName(p);
        const c = `p_${p.t}${r.params.length}`;
        r.params.push({ name: p.t, st: pt, arr: false, c });
        r.vars.set(p.t + this.key(pt), { c: `(*${c})`, st: pt, arr: false });
        if (!p.suf) r.as.set(p.t, pt);
        if (!this.is(')')) this.need(',');
      }
    }
    if (!this.take('=')) this.fail('Longer functions are written as FUNCTION … END FUNCTION here.', t);
    this.me = r;
    const at = this.tok;
    const e = this.expr();
    this.me = was;
    const c = st === '$' ? this.asS(e, at) : st === '%' || st === '&' ? this.asI(e, at) : this.asF(e, at);
    const list = r.params.map((p) => `${this.ctype(p.st)} *${p.c}`).join(', ') || 'void';
    this.protos.push(`${this.ctype(st)} ${r.c}(${list});`);
    this.funcs.push(`${this.ctype(st)} ${r.c}(${list})`, '{', `  return ${st === '$' ? `bs_mid(${c}, 1, 65535)` : c};`, '}');
    this.routines.set(n.t, r);
    this.made = false;
  }
  private callBy(): void {
    const t = this.tok;
    if (t.k !== 'id') this.fail('After CALL the name of a SUB is missing.');
    this.at++;
    const r = this.routines.get(t.t);
    if (r && !r.fn) {
      this.call(r, t, true);
      return;
    }
    if (t.t === 'interrupt' || t.t === 'interruptx') {
      this.need('(');
      const n = this.int();
      this.need(',');
      const a = this.place();
      this.need(',');
      const b = this.place();
      this.need(')');
      if (a.k !== 'u' || b.k !== 'u') this.fail('INTERRUPT wants two records of the type RegType.', t);
      this.out(`b_interrupt(${n}, (short *)&${a.l}, (short *)&${b.l}, ${t.t === 'interruptx' ? 1 : 0});`);
      return;
    }
    this.fail(`There is no SUB “${this.shown(t)}”.`, t);
  }

  /* --------------------------------------------------------- writing and reading -- */

  private print(write: boolean): void {
    const file = this.take('#');
    if (file) {
      this.out(`bp_to(${this.int()});`);
      if (!this.over()) this.need(',');
    }
    let nl = true;
    if (write) {
      let first = true;
      if (!this.over())
        do {
          const e = this.expr();
          if (!first) this.out(`bw_raw(44);`);
          first = false;
          this.out(e.k === 's' ? `bw_s(${e.c});` : e.k === 'i' ? `bw_i(${e.c});` : `bw_f(${this.asF(e)});`);
        } while (this.take(',') || this.take(';'));
    } else if (this.take('using')) {
      this.out(`bu_start(${this.text()});`);
      this.need(';', 'after the pattern of USING');
      while (!this.over()) {
        const at = this.tok;
        const e = this.expr();
        this.out(e.k === 's' ? `bu_s(${e.c});` : e.k === 'i' ? `bu_i(${e.c});` : `bu_f(${this.asF(e, at)});`);
        nl = true;
        if (this.take(';') || this.take(',')) nl = false;
        else break;
      }
      this.out('bu_end();');
    } else
      while (!this.over()) {
        if (this.take(';')) {
          nl = false;
          continue;
        }
        if (this.take(',')) {
          this.out('bp_zone();');
          nl = false;
          continue;
        }
        nl = true;
        const t = this.tok;
        if ((this.is('tab') || this.is('spc')) && this.toks[this.at + 1].t === '(') {
          this.at += 2;
          this.out(`bp_${t.t}(${this.int()});`);
          this.need(')');
          nl = false;
          if (this.over()) nl = false;
          continue;
        }
        const e = this.expr();
        if (e.k === 'u') this.fail('A record cannot be printed: print its parts.', t);
        this.out(e.k === 's' ? `bp_s(${e.c});` : e.k === 'i' ? `bp_i(${e.c});` : `bp_f(${e.c});`);
      }
    if (nl) this.out('bp_nl();');
    if (file) this.out('bp_to(0);');
  }
  private into(v: Ex, t: Tok): void {
    this.store(v, v.k === 's' ? this.S('bi_s()') : v.k === 'i' ? this.I('bi_i()') : this.F('bi_f()'), t);
  }
  private input(): void {
    if (this.take('#')) {
      this.out(`bi_from(${this.int()});`);
      do {
        this.need(',');
        const t = this.tok;
        this.into(this.place(), t);
      } while (this.is(','));
      return;
    }
    this.take(';');
    let [prompt, q] = ['0', 1];
    if (this.tok.k === 'str') {
      prompt = this.literal(String(this.tok.v));
      this.at++;
      if (this.take(',')) q = 0;
      else this.need(';', 'after the question');
    }
    this.out(`bi_ask(${prompt}, ${q});`);
    this.out('do {');
    do {
      const t = this.tok;
      this.into(this.place(), t);
    } while (this.take(','));
    this.out('} while (bi_redo());');
  }
  private lineInput(): void {
    let n = '0';
    let prompt = '0';
    if (this.take('#')) {
      n = this.int();
      this.need(',');
    } else {
      this.take(';');
      if (this.tok.k === 'str') {
        prompt = this.literal(String(this.tok.v));
        this.at++;
        if (!this.take(',')) this.need(';', 'after the question');
      }
    }
    const t = this.tok;
    const v = this.place();
    if (v.k !== 's') this.fail('LINE INPUT reads into a string.', t);
    this.store(v, this.S(`bi_line(${n}, ${prompt})`), t);
  }
  private open(t: Tok): void {
    const modes: Record<string, number> = { input: 1, output: 2, append: 3, binary: 4, random: 5, i: 1, o: 2, a: 3, b: 4, r: 5 };
    const first = this.expr();
    if (this.take(',')) {
      // OPEN "O", #1, "file", as in the oldest ones
      const n = this.channel();
      this.need(',');
      const name = this.text();
      const rec = this.take(',') ? this.int() : '128';
      this.out(`bf_open(${name}, ${modes[String(first.v).toLowerCase()] ?? this.fail('The way to open a file is I, O, A, B or R.', t)}, ${n}, ${rec});`);
      return;
    }
    const name = this.asS(first, t);
    let mode = 5;
    if (this.take('for')) {
      mode = modes[this.tok.t] ?? this.fail('A file is opened FOR INPUT, OUTPUT, APPEND, BINARY or RANDOM.');
      this.at++;
    }
    if (this.is('access')) while (!this.is('as') && !this.over()) this.at++;
    this.need('as');
    const n = this.channel();
    let rec = '128';
    if (this.tok.t === 'len') {
      this.at++;
      this.need('=');
      rec = this.int();
    }
    this.out(`bf_open(${name}, ${mode}, ${n}, ${rec});`);
  }
  private getPut(f: string, t: Tok): void {
    if (this.is('(', 'step')) {
      const a = this.point();
      const array = (): { v: Var; at: string } => {
        const n = this.tok;
        this.at++;
        const v = this.variable(n, true);
        const subs: string[] = [];
        if (this.take('(')) {
          if (!this.is(')'))
            do subs.push(this.int());
            while (this.take(','));
          this.need(')');
        }
        return {
          v,
          at: !subs.length
            ? `${v.c}.d`
            : subs.length === 1
              ? `b_a1(&${v.c}, ${subs[0]})`
              : subs.length === 2
                ? `b_a2(&${v.c}, ${subs[0]}, ${subs[1]})`
                : `b_an(&${v.c}, ${subs.length}, ${subs.join(', ')})`,
        };
      };
      if (f === 'get') {
        this.need('-');
        const b = this.point();
        this.need(',');
        const to = array();
        this.out(`bg_get(${a.join(', ')}, ${b.join(', ')}, ${to.at}, b_room(&${to.v.c}, ${to.at}));`);
        return;
      }
      this.need(',');
      const from = array();
      let how = 4;
      if (this.take(',')) {
        how = ['pset', 'preset', 'and', 'or', 'xor'].indexOf(this.tok.t);
        if (how < 0) this.fail('A picture is put with PSET, PRESET, AND, OR or XOR.');
        this.at++;
      }
      this.out(`bg_put(${a.join(', ')}, ${from.at}, ${how});`);
      return;
    }
    const n = this.channel();
    let at = '0';
    if (this.take(',')) at = this.optional(() => this.int(), '0');
    if (!this.take(',')) this.fail(`${f.toUpperCase()} wants a variable: ${f.toUpperCase()} #1, , x`, t);
    const v = this.place();
    if (v.st === '$') this.out(f === 'get' ? `bf_gets(${n}, ${at}, &${v.l});` : `bf_puts(${n}, ${at}, ${v.l});`);
    else this.out(`bf_${f}(${n}, ${at}, &${v.l}, sizeof(${this.ctype(v.st as Store)}));`);
  }
  private drawLine(): void {
    let from = ['0', '0.0f', '0.0f'];
    if (!this.is('-')) {
      const p = this.point();
      from = [p[0] === '1' ? '2' : '1', p[1], p[2]];
    }
    this.need('-');
    const to = this.point();
    let c = '-1';
    let box = 0;
    let style = '65535';
    if (this.take(',')) c = this.optional(() => this.int(), '-1');
    if (this.take(',') && !this.is(',')) {
      box = this.is('b') ? 1 : this.is('bf') ? 2 : this.fail('Here stands B for a box or BF for a filled one.');
      this.at++;
    }
    if (this.take(',')) style = this.int();
    this.out(`bg_line(${from.join(', ')}, ${to.join(', ')}, ${c}, ${box}, ${style});`);
  }
}
