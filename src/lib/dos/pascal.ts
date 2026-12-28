/** Pascal, as it was written for DOS, turned into C for the compiler: units, records, sets, strings, files, nested procedures. */
import { cText, dosBytes, dosChar, Trouble } from './ctext';
import type { Message } from './tools';

/* ---------------------------------------------------------------------------- types -- */

type Ty =
  | { k: 'int'; c: string; lo: number; hi: number }
  | { k: 'char' | 'bool'; lo: number; hi: number }
  | { k: 'enum'; id: number; names: string[]; lo: number; hi: number }
  | { k: 'real' | 'text' | 'nil' | 'void' | 'any' }
  | { k: 'str'; n: number }
  | { k: 'arr'; lo: number; hi: number; idx: Ty; of: Ty; c: string }
  | { k: 'rec'; fields: Map<string, { t: Ty; path: string }>; c: string; order: string[] }
  | { k: 'set'; of: Ty | null }
  | { k: 'ptr'; to: Ty | null; later?: string }
  | { k: 'file'; of: Ty | null }
  | { k: 'proc'; params: Param[]; ret: Ty | null };
type Of<K extends Ty['k']> = Extract<Ty, { k: K }>;
interface Param {
  name: string;
  t: Ty;
  how: 'value' | 'var' | 'const';
}
const int = (c: string, lo: number, hi: number): Ty => ({ k: 'int', c, lo, hi });
const LONG = int('int', -2147483648, 2147483647);
const INTEGER = int('short', -32768, 32767);
const BYTE = int('unsigned char', 0, 255);
const WORD = int('unsigned short', 0, 65535);
const CHAR: Ty = { k: 'char', lo: 0, hi: 255 };
const BOOL: Ty = { k: 'bool', lo: 0, hi: 1 };
const REAL: Ty = { k: 'real' };
const STR: Of<'str'> = { k: 'str', n: 255 };
const VOID: Ty = { k: 'void' };
const ANY: Ty = { k: 'any' };
const ordinal = (t: Ty): t is Of<'int' | 'char' | 'bool' | 'enum'> => t.k === 'int' || t.k === 'char' || t.k === 'bool' || t.k === 'enum';

interface Ex {
  /** The value in C: for strings and sets a pointer. */
  c: string;
  t: Ty;
  /** The place in C, when something can be put there. */
  l?: string;
  /** How long a string in this place may become, when only the caller knows. */
  most?: string;
  v?: number | string;
}
type Sym =
  | { s: 'const'; e: Ex }
  | { s: 'type'; t: Ty }
  | { s: 'var'; name: string; t: Ty; by: 'value' | 'ref' | 'strref' | 'strptr'; owner: Ctx | null; frame: boolean }
  | { s: 'proc'; name: string; params: Param[]; ret: Ty | null; owner: Ctx | null; defined: boolean }
  | { s: 'field'; c: string; t: Ty; most?: string }
  | { s: 'built'; name: string }
  | { s: 'unit' };
interface Ctx {
  parent: Ctx | null;
  name: string;
  /** Its variables live in a struct that nested procedures reach. */
  frame: boolean;
  vars: { sym: Extract<Sym, { s: 'var' }>; decl: string }[];
  locals: string[];
  start: string[];
  ret: Ty | null;
  self: string;
  temps: number;
}

/* ---------------------------------------------------------------------------- words -- */

interface Tok {
  k: 'id' | 'num' | 'real' | 'str' | 'op' | 'end';
  t: string;
  v?: number | string;
  line: number;
  file: string;
  /** {$I+} and {$R+}: whether files and ranges are checked here. */
  io?: boolean;
  range?: boolean;
}
const KEYWORDS = new Set(
  'and array begin case const div do downto else end file for forward function goto if implementation in inline interface label mod nil not of or packed procedure program record repeat set shl shr string then to type unit until uses var while with xor external absolute'.split(
    ' ',
  ),
);
function words(text: string, file: string, directive: (d: string, line: number, at: number) => void): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  let section = '';
  const push = (k: Tok['k'], t: string, v?: number | string) => {
    out.push({ k, t, line, file, ...(v === undefined ? {} : { v }) });
    if (k === 'id' && /^(type|var|const|begin|procedure|function)$/.test(t)) section = t;
  };
  const skipTo = (end: string) => {
    const e = text.indexOf(end, i);
    if (e < 0) throw new Trouble('A comment has no end.', line, file);
    const inner = text.slice(i, e);
    if (inner.startsWith('$')) directive(inner.slice(1), line, out.length);
    line += inner.split('\n').length - 1;
    i = e + end.length;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') {
      line++;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (c === '{') {
      i++;
      skipTo('}');
    } else if (text.startsWith('(*', i)) {
      i += 2;
      skipTo('*)');
    } else if (text.startsWith('//', i)) while (i < text.length && text[i] !== '\n') i++;
    else if (/[a-z_]/i.test(c)) {
      const m = /^\w+/.exec(text.slice(i, i + 200)) as RegExpExecArray;
      push('id', m[0].toLowerCase());
      i += m[0].length;
    } else if (c === '$' || c === '%') {
      const m = (c === '$' ? /^\$([0-9a-f]+)/i : /^%([01]+)/).exec(text.slice(i, i + 40));
      if (!m) throw new Trouble(`After ${c} a number is missing.`, line, file);
      push('num', m[0], Number.parseInt(m[1], c === '$' ? 16 : 2) | 0);
      i += m[0].length;
    } else if (/\d/.test(c)) {
      const m = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(text.slice(i, i + 60)) as RegExpExecArray;
      // 1..5 is two whole numbers with two points between them.
      push(/[.e]/i.test(m[0]) ? 'real' : 'num', m[0], Number(m[0]));
      i += m[0].length;
    } else if (
      c === "'" ||
      c === '#' ||
      (c === '^' &&
        section !== 'type' &&
        section !== 'var' &&
        section !== 'procedure' &&
        section !== 'function' &&
        /[A-Z]/i.test(text[i + 1] ?? '') &&
        !/[\w'\])]/.test(text[i - 1] ?? ' ') &&
        !/\w/.test(text[i + 2] ?? ''))
    ) {
      let s = '';
      for (;;) {
        if (text[i] === "'") {
          i++;
          for (;;) {
            if (i >= text.length || text[i] === '\n') throw new Trouble('A text has no closing quote.', line, file);
            if (text[i] === "'") {
              if (text[i + 1] !== "'") break;
              i++;
            }
            s += text[i++];
          }
          i++;
        } else if (text[i] === '#') {
          const m = /^#(\$[0-9a-f]+|\d+)/i.exec(text.slice(i, i + 12));
          if (!m) throw new Trouble('After # the number of a character is missing.', line, file);
          s += dosChar(m[1][0] === '$' ? Number.parseInt(m[1].slice(1), 16) : Number(m[1]));
          i += m[0].length;
        } else if (text[i] === '^' && /[A-Z]/i.test(text[i + 1] ?? '') && !s) {
          s += String.fromCharCode(text[i + 1].toUpperCase().charCodeAt(0) - 64);
          i += 2;
        } else break;
      }
      push('str', s, s);
    } else {
      const two = text.slice(i, i + 2);
      const op = [':=', '<>', '<=', '>=', '..', '(.', '.)', '+=', '-=', '*='].includes(two) ? two : c;
      if (!'+-*/=<>[]().,;:^@'.includes(c)) throw new Trouble(`“${c}” has no meaning here.`, line, file);
      push('op', op === '(.' ? '[' : op === '.)' ? ']' : op);
      i += op.length;
    }
  }
  push('end', '');
  return out;
}

/* ------------------------------------------------------------------------ C pieces -- */

/** A text for C, with its length in front as Pascal keeps it. */
const pText = (s: string): string => {
  const b = dosBytes(s).slice(0, 255);
  return `((PS)${cText([b.length, ...b])})`;
};
const real = (v: number): string => {
  const s = Math.fround(v).toString();
  return `${/[.e]/.test(s) ? s : `${s}.0`}f`;
};

export interface Turned {
  c: string;
  messages: Message[];
}
/** Turns the main program, and the units it uses from the other files, into one C file. */
export function pascalToC(main: string, files: ReadonlyMap<string, string>): Turned {
  const p = new Pascal(files);
  try {
    return { c: p.program(main), messages: p.messages };
  } catch (e) {
    if (e instanceof Trouble) return { c: '', messages: [...p.messages, { file: e.file, line: e.line, kind: 'error', text: e.message }] };
    throw e;
  }
}

const BUILT =
  'abs addr append arctan assign blockread blockwrite chr clreol clrscr concat copy cos dec delay delete dispose eof eoln erase exp fillchar filepos filesize flush frac freemem getmem gotoxy halt hi high inc insert int ioresult keypressed length ln lo low lowercase maxavail memavail move new nosound odd ord paramcount paramstr pi pos pred ptr random randomize read readkey readln rename reset rewrite round runerror seek sin sizeof sound sqr sqrt str succ swap textattr textbackground textcolor textmode window trunc upcase uppercase val wherex wherey write writeln exit break continue port mem memw close assigned include exclude fsplit'.split(
    ' ',
  );
const GRAPH =
  'initgraph closegraph graphresult grapherrormsg setcolor getcolor setbkcolor putpixel getpixel line lineto linerel moveto moverel rectangle bar circle ellipse arc fillellipse floodfill setfillstyle outtextxy outtext settextstyle setlinestyle settextjustify cleardevice cleardviewport getmaxx getmaxy getmaxcolor getx gety textwidth textheight detectgraph'.split(
    ' ',
  );
const PLUS = 'setmode cls dot dotat drawline box fillbox ring disc print setrgb vsync usebuffer show mouseinit mouseshow mousestate'.split(' ');
const DOS = 'gettime getdate getenv getenviron'.split(' ');

class Pascal {
  readonly messages: Message[] = [];
  private toks: Tok[] = [];
  private at = 0;
  private scopes: Map<string, Sym>[] = [new Map()];
  private ctx: Ctx | null = null;
  private readonly types: string[] = [];
  private readonly protos: string[] = [];
  private readonly globals: string[] = [];
  private readonly funcs: string[] = [];
  private body: string[] = [];
  private readonly inits: string[] = [];
  private readonly strs = new Set<number>();
  private n = 0;
  private crt = false;
  private ioCheck = true;
  private rangeCheck = false;
  private readonly later: Of<'ptr'>[] = [];
  private readonly done = new Set<string>();
  private readonly forwards: { sym: Extract<Sym, { s: 'proc' }>; tok: Tok; shown: string }[] = [];

  constructor(private readonly files: ReadonlyMap<string, string>) {
    const top = this.scopes[0];
    const type = (n: string, t: Ty) => top.set(n, { s: 'type', t });
    type('integer', INTEGER);
    type('smallint', INTEGER);
    type('longint', LONG);
    type('cardinal', LONG);
    type('dword', LONG);
    type('byte', BYTE);
    type('shortint', int('signed char', -128, 127));
    type('word', WORD);
    type('char', CHAR);
    type('boolean', BOOL);
    for (const r of ['real', 'single', 'double', 'extended', 'comp']) type(r, REAL);
    type('text', { k: 'text' });
    type('pointer', { k: 'ptr', to: null });
    type('pchar', { k: 'ptr', to: CHAR });
    for (const b of BUILT) top.set(b, { s: 'built', name: b });
    const val = (n: string, v: number, t: Ty = LONG) => top.set(n, { s: 'const', e: { c: String(v), t, v } });
    val('true', 1, BOOL);
    val('false', 0, BOOL);
    val('maxint', 32767);
    val('maxlongint', 2147483647);
    top.set('nil', { s: 'const', e: { c: '0', t: { k: 'nil' } } });
    top.set('input', { s: 'var', name: 'p_input', t: { k: 'text' }, by: 'value', owner: null, frame: false });
    top.set('output', { s: 'var', name: 'p_output', t: { k: 'text' }, by: 'value', owner: null, frame: false });
  }

  /* -------------------------------------------------------------------- reading -- */

  private get tok(): Tok {
    return this.toks[this.at];
  }
  private fail(text: string, t: Tok = this.tok): never {
    throw new Trouble(text, t.line, t.file);
  }
  private is(t: string): boolean {
    return this.tok.t === t && this.tok.k !== 'str';
  }
  private take(t: string): boolean {
    if (!this.is(t)) return false;
    this.at++;
    return true;
  }
  private need(t: string, where = ''): void {
    if (this.take(t)) return;
    // The mistake is mostly at the end of the line before.
    const before = this.toks[Math.max(0, this.at - 1)];
    const found = this.tok.k === 'end' ? 'the end of the file' : `“${this.tok.t}”`;
    this.fail(`“${t}” is missing${where ? ` ${where}` : ''}; there is ${found}.`, t === ';' || t === 'end' ? before : this.tok);
  }
  private name(what = 'a name'): string {
    const t = this.tok;
    if (t.k !== 'id' || KEYWORDS.has(t.t)) this.fail(`Here ${what} is missing${t.t ? `, not “${t.t}”` : ''}.`);
    this.at++;
    return t.t;
  }
  private find(name: string): Sym | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const s = this.scopes[i].get(name);
      if (s) return s;
    }
    return undefined;
  }
  private declare(name: string, s: Sym): void {
    const here = this.scopes[this.scopes.length - 1];
    const old = here.get(name);
    if (old && old.s !== 'built' && !(old.s === 'const' && this.scopes.length === 1 && this.at < 2)) {
      if (this.scopes.length > 1 || this.own.has(name)) this.fail(`“${name}” is declared twice.`, this.toks[this.at - 1]);
    }
    if (this.scopes.length === 1) this.own.add(name);
    here.set(name, s);
  }
  private readonly own = new Set<string>();
  private readonly lineOf = (): string => `#line ${this.tok.line} "${this.tok.file.replace(/["\\]/g, '_')}"`;

  private load(text: string, file: string): Tok[] {
    const lines: [number, string, number][] = [];
    const toks = words(text, file, (d, line, at) => {
      lines.push([line, d.toUpperCase(), at]);
      if (/^I\s+\S/i.test(d)) this.messages.push({ file, line, kind: 'warning', text: 'Files are not included with {$I name}: make a unit of it and name it after uses.' });
    });
    // {$I-} and {$R+} count from the place where they stand.
    let [io, range] = [true, false];
    let n = 0;
    toks.forEach((t, i) => {
      for (; n < lines.length && lines[n][2] <= i; n++)
        for (const m of lines[n][1].matchAll(/([IR])([+-])/g)) {
          if (m[1] === 'I') io = m[2] === '+';
          else range = m[2] === '+';
        }
      [t.io, t.range] = [io, range];
    });
    return toks;
  }
  private step(): void {
    this.ioCheck = this.tok.io ?? true;
    this.rangeCheck = this.tok.range ?? false;
  }

  /* -------------------------------------------------------------------- programs -- */

  program(main: string): string {
    this.toks = this.load(this.files.get(main) ?? '', main);
    if (this.take('program')) {
      this.name('the name of the program');
      if (this.take('(')) while (!this.take(')')) this.at++;
      this.need(';');
    } else if (this.is('unit')) this.fail('This is a unit. The program that uses it has to be the file that is built.');
    this.uses();
    this.block(true);
    const start = this.body;
    if (!this.is('.')) this.need('.', 'after the last end');
    for (const f of this.forwards) if (!f.sym.defined) this.fail(`“${f.shown}” is announced and nowhere written.`, f.tok);
    return [
      '/* Made from Pascal by Benchtop’s DOS Workshop. */',
      '#include "pasrt.h"',
      '#pragma pack(1)',
      ...this.types,
      '#pragma pack()',
      ...this.globals,
      ...this.protos,
      ...this.funcs,
      'int main(int argc, char **argv)',
      '{',
      '  p_argc = argc; p_argv = argv;',
      ...(this.crt ? ['  __crt = 1;'] : []),
      ...this.inits,
      ...start,
      '  p_halt(0);',
      '  return 0;',
      '}',
      '',
    ].join('\n');
  }
  private uses(): void {
    if (!this.take('uses')) return;
    do {
      const t = this.tok;
      this.unit(this.name('the name of a unit'), t);
      if (this.take('in')) this.at++;
    } while (this.take(','));
    this.need(';');
  }
  private unit(name: string, tok: Tok): void {
    if (this.done.has(name)) return;
    this.done.add(name);
    const top = this.scopes[0];
    const add = (names: readonly string[]) => {
      for (const n of names) if (!this.own.has(n)) top.set(n, { s: 'built', name: n });
    };
    const colours = 'black blue green cyan red magenta brown lightgray darkgray lightblue lightgreen lightcyan lightred lightmagenta yellow white'.split(' ');
    const values = (o: Record<string, number>) => {
      for (const [n, v] of Object.entries(o)) if (!this.own.has(n)) top.set(n, { s: 'const', e: { c: String(v), t: INTEGER, v } });
    };
    if (name === 'crt' || name === 'wincrt') {
      this.crt = true;
      values({ ...Object.fromEntries(colours.map((c, i) => [c, i])), blink: 128, bw40: 0, co40: 1, bw80: 2, co80: 3, c40: 1, c80: 3, mono: 7, font8x8: 256 });
    } else if (name === 'graph') {
      add(GRAPH);
      values({
        ...Object.fromEntries(colours.map((c, i) => [c, i])),
        detect: 0,
        vga: 9,
        vgahi: 2,
        vgamed: 1,
        vgalo: 0,
        grok: 0,
        solidfill: 1,
        emptyfill: 0,
        linefill: 2,
        solidln: 0,
        dottedln: 1,
        normwidth: 1,
        thickwidth: 3,
        defaultfont: 0,
        triplexfont: 1,
        smallfont: 2,
        sansseriffont: 3,
        gothicfont: 4,
        horizdir: 0,
        vertdir: 1,
        lefttext: 0,
        centertext: 1,
        righttext: 2,
        bottomtext: 0,
        toptext: 2,
        topon: 1,
        topoff: 0,
      });
    } else if (name === 'dosplus') {
      add(PLUS);
      values(Object.fromEntries(colours.map((c, i) => [c, i])));
    } else if (name === 'dos' || name === 'sysutils' || name === 'windos') add(DOS);
    else if (name === 'system' || name === 'printer' || name === 'strings' || name === 'objects' || name === 'overlay') {
      if (name === 'objects') this.fail('The unit Objects is not here.', tok);
    } else {
      const file = [...this.files.keys()].find((f) => f.toLowerCase() === `${name}.pas` || f.toLowerCase().endsWith(`/${name}.pas`));
      if (!file) this.fail(`There is no unit “${name}”: Crt, Graph, Dos and DosPlus are here, and the .pas files of this project.`, tok);
      const [toks, at, body] = [this.toks, this.at, this.body];
      this.toks = this.load(this.files.get(file) as string, file);
      this.at = 0;
      this.body = [];
      this.need('unit', 'at the beginning of a unit');
      this.name();
      this.need(';');
      this.need('interface');
      this.uses();
      this.declarations(true, true);
      this.need('implementation');
      this.uses();
      this.declarations(true);
      if (this.take('begin')) {
        this.statements('end');
        this.inits.push(...this.body);
      } else this.need('end');
      [this.toks, this.at, this.body] = [toks, at, body];
      // What a unit declares may be declared anew by the program that uses it.
      this.own.clear();
    }
  }

  /* ---------------------------------------------------------------- declarations -- */

  private block(global: boolean): void {
    this.declarations(global);
    this.need('begin');
    this.statements('end');
  }
  private declarations(global: boolean, headsOnly = false): void {
    for (;;) {
      this.step();
      if (this.take('const')) this.consts();
      else if (this.take('type')) this.typeSection();
      else if (this.take('var')) this.vars(global);
      else if (this.take('label')) {
        while (!this.take(';')) this.at++;
      } else if (this.is('procedure') || this.is('function')) this.routine(headsOnly);
      else if (this.is('constructor') || this.is('destructor') || this.is('operator')) this.fail('Objects are not translated here: records and procedures are.');
      else return;
    }
  }
  private consts(): void {
    while (this.tok.k === 'id' && !KEYWORDS.has(this.tok.t)) {
      const name = this.name();
      if (this.take(':')) {
        const t = this.type();
        this.need('=');
        const c = this.fresh(name);
        // A constant with a type is a variable that begins with a value and keeps it.
        const line = `static ${this.decl(t, c)} = ${this.initial(t)};`;
        this.globals.push(line);
        this.declare(name, { s: 'var', name: c, t, by: 'value', owner: null, frame: false });
      } else {
        this.need('=');
        const e = this.expr();
        if (e.v === undefined && e.t.k !== 'set' && e.t.k !== 'nil') this.fail(`The value of “${name}” has to be known when the program is built.`);
        this.declare(name, { s: 'const', e });
      }
      this.need(';');
    }
  }
  private initial(t: Ty): string {
    if (t.k === 'arr') {
      if (t.of.k === 'char' && this.tok.k === 'str') {
        const b = dosBytes(String(this.toks[this.at++].v));
        return `{{${Array.from({ length: t.hi - t.lo + 1 }, (_, i) => b[i] ?? 32).join(',')}}}`;
      }
      this.need('(');
      const parts: string[] = [];
      for (let i = t.lo; i <= t.hi; i++) {
        parts.push(this.initial(t.of));
        if (i < t.hi) this.need(',', `: ${t.hi - t.lo + 1} values belong here`);
      }
      this.need(')');
      return `{{${parts.join(',')}}}`;
    }
    if (t.k === 'rec') {
      this.need('(');
      const given = new Map<string, string>();
      do {
        const n = this.name('the name of a field');
        const f = t.fields.get(n) ?? this.fail(`This record has no field “${n}”.`);
        this.need(':');
        given.set(n, this.initial(f.t));
      } while (this.take(';') && !this.is(')'));
      this.need(')');
      return `{${t.order.map((n) => given.get(n) ?? this.zero((t.fields.get(n) as { t: Ty }).t)).join(',')}}`;
    }
    const e = this.expr();
    if (t.k === 'str') {
      const b = dosBytes(typeof e.v === 'number' ? dosChar(e.v) : String(e.v ?? '')).slice(0, t.n);
      return `{{${[b.length, ...b].join(',')}}}`;
    }
    if (t.k === 'set') {
      const bits = this.setBits.get(e.c);
      if (!bits) this.fail('This set has to be known when the program is built.');
      return `{{${bits.join(',')}}}`;
    }
    if (t.k === 'real') return real(Number(e.v));
    if (e.v === undefined && e.t.k !== 'nil') this.fail('This value has to be known when the program is built.');
    return typeof e.v === 'string' ? String(dosBytes(e.v)[0] ?? 0) : String(e.v ?? 0);
  }
  private zero(t: Ty): string {
    return t.k === 'arr' || t.k === 'str' || t.k === 'set' ? '{{0}}' : t.k === 'rec' ? `{${t.order.map((n) => this.zero((t.fields.get(n) as { t: Ty }).t)).join(',')}}` : t.k === 'real' ? '0.0f' : '0';
  }
  private readonly setBits = new Map<string, number[]>();

  private typeSection(): void {
    while (this.tok.k === 'id' && !KEYWORDS.has(this.tok.t)) {
      const name = this.name();
      this.need('=');
      // A record may point to itself: its name counts from here.
      this.declare(name, { s: 'type', t: this.type(name) });
      this.need(';');
    }
    this.settle();
  }
  /** Pointers may be declared before what they point to. */
  private settle(): void {
    for (const p of this.later.splice(0)) {
      const s = this.find(p.later as string);
      if (s?.s !== 'type') this.fail(`The type “${p.later}” is nowhere declared.`);
      p.to = s.t;
      delete p.later;
    }
  }
  private struct(prefix: string, inside: string): string {
    const c = `struct ${prefix}${++this.n}`;
    this.types.push(`${c} { ${inside} };`);
    return c;
  }
  private type(name = ''): Ty {
    this.take('packed');
    const t = this.tok;
    if (this.take('^')) {
      const n = this.tok.t;
      const known = this.find(n);
      const p: Of<'ptr'> = { k: 'ptr', to: null };
      this.name('a type');
      if (known?.s === 'type' && n !== name) p.to = known.t;
      else {
        p.later = n;
        this.later.push(p);
      }
      return p;
    }
    if (this.take('array')) {
      this.need('[');
      const dims: Ty[] = [];
      do dims.push(this.type());
      while (this.take(','));
      this.need(']');
      this.need('of');
      let of = this.type();
      for (const idx of dims.reverse()) {
        if (!ordinal(idx) || idx.hi - idx.lo > 1_000_000) this.fail('An array is counted by a range such as 1..100, or by letters.', t);
        const c = this.struct('A', `${this.decl(of, `a[${idx.hi - idx.lo + 1}]`)};`);
        of = { k: 'arr', lo: idx.lo, hi: idx.hi, idx, of, c };
      }
      return of;
    }
    if (this.take('record')) {
      const fields: Of<'rec'>['fields'] = new Map();
      const order: string[] = [];
      const inside = this.fields(fields, order, '');
      this.need('end');
      const c = this.struct('R', inside || 'char empty;');
      return { k: 'rec', fields, c, order };
    }
    if (this.take('object') || this.take('class')) this.fail('Objects are not translated here: records and procedures are.', t);
    if (this.take('set')) {
      this.need('of');
      const of = this.type();
      if (!ordinal(of)) this.fail('A set is made of characters, small numbers or names.', t);
      return { k: 'set', of };
    }
    if (this.take('file')) return { k: 'file', of: this.take('of') ? this.type() : null };
    if (this.take('string')) {
      if (!this.take('[')) return STR;
      const n = this.constant();
      this.need(']');
      return { k: 'str', n: Math.max(1, Math.min(255, n)) };
    }
    if (this.is('(')) {
      this.at++;
      const names: string[] = [];
      const e: Of<'enum'> = { k: 'enum', id: ++this.n, names, lo: 0, hi: 0 };
      do {
        const n = this.name();
        this.declare(n, { s: 'const', e: { c: String(names.length), t: e, v: names.length } });
        names.push(n);
      } while (this.take(','));
      this.need(')');
      e.hi = names.length - 1;
      return e;
    }
    if (this.is('procedure') || this.is('function')) {
      const f = this.tok.t === 'function';
      this.at++;
      const params = this.params();
      let ret: Ty | null = null;
      if (f) {
        this.need(':');
        ret = this.type();
      }
      return { k: 'proc', params, ret };
    }
    if (t.k === 'id' && !KEYWORDS.has(t.t)) {
      const s = this.find(t.t);
      if (s?.s === 'type') {
        this.at++;
        return s.t;
      }
      if (!s && this.toks[this.at + 1]?.t !== '..') this.fail(`The type “${t.t}” is nowhere declared.`);
    }
    const a = this.simple();
    if (!this.take('..')) this.fail('Here a type is missing.', t);
    const b = this.simple();
    if (typeof a.v !== 'number' && typeof a.v !== 'string') this.fail('A range goes from one known value to another.', t);
    const num = (e: Ex) => (typeof e.v === 'string' ? (dosBytes(e.v)[0] ?? 0) : Number(e.v));
    const [lo, hi] = [num(a), num(b)];
    if (!(hi >= lo)) this.fail('This range ends before it begins.', t);
    if (a.t.k === 'char' || a.t.k === 'str') return { k: 'char', lo, hi };
    if (a.t.k === 'enum') return { ...a.t, lo, hi };
    if (a.t.k === 'bool') return { k: 'bool', lo, hi };
    return int(lo >= 0 && hi <= 255 ? 'unsigned char' : lo >= -128 && hi <= 127 ? 'signed char' : lo >= -32768 && hi <= 32767 ? 'short' : lo >= 0 && hi <= 65535 ? 'unsigned short' : 'int', lo, hi);
  }
  private fields(all: Of<'rec'>['fields'], order: string[], path: string): string {
    let out = '';
    const put = (n: string, t: Ty) => {
      if (all.has(n)) this.fail(`The field “${n}” is there twice.`);
      const c = `f_${n}`;
      all.set(n, { t, path: path + c });
      if (!path) order.push(n);
      return `${this.decl(t, c)}; `;
    };
    while (!this.is('end') && !this.is(')')) {
      if (this.take('case')) {
        const first = this.name();
        if (this.take(':')) out += put(first, this.type());
        this.need('of');
        const u = `u${++this.n}`;
        let v = 0;
        let parts = '';
        while (!this.is('end') && !this.is(')')) {
          do this.simple();
          while (this.take(','));
          this.need(':');
          this.need('(');
          const one = this.fields(all, order, `${path}${u}.v${++v}.`);
          this.need(')');
          if (one) parts += `struct { ${one}} v${v}; `;
          if (!this.take(';')) break;
        }
        return `${out}union { ${parts || 'char empty; '}} ${u}; `;
      }
      const names = [this.name('the name of a field')];
      while (this.take(',')) names.push(this.name());
      this.need(':');
      const t = this.type();
      for (const n of names) out += put(n, t);
      if (!this.take(';')) break;
    }
    return out;
  }
  private cType(t: Ty): string {
    switch (t.k) {
      case 'int':
        return t.c;
      case 'char':
      case 'bool':
        return 'unsigned char';
      case 'enum':
        return t.names.length > 256 ? 'unsigned short' : 'unsigned char';
      case 'real':
        return 'float';
      case 'str':
        if (!this.strs.has(t.n)) {
          this.strs.add(t.n);
          this.types.push(`struct S${t.n} { unsigned char s[${t.n + 1}]; };`);
        }
        return `struct S${t.n}`;
      case 'arr':
      case 'rec':
        return t.c;
      case 'set':
        return 'struct PSet';
      case 'text':
      case 'file':
        return 'struct PText';
      case 'void':
        return 'void';
      default:
        return 'void *';
    }
  }
  private decl(t: Ty, name: string): string {
    const c = this.cType(t);
    return `${c}${c.endsWith('*') ? '' : ' '}${name}`;
  }
  private size(t: Ty): string {
    return t.k === 'str' ? String(t.n + 1) : `sizeof(${this.cType(t)})`;
  }
  private fresh(name: string): string {
    return `v_${name}_${++this.n}`;
  }
  private vars(global: boolean): void {
    while (this.tok.k === 'id' && !KEYWORDS.has(this.tok.t)) {
      const names = [this.name()];
      while (this.take(',')) names.push(this.name());
      this.need(':');
      const t = this.type();
      this.settle();
      let place: Ex | null = null;
      if (this.take('absolute')) {
        const e = this.expr();
        if (typeof e.v === 'number' && this.take(':')) place = { c: String(e.v * 16 + this.constant()), t: LONG };
        else if (e.l) place = { c: `(int)&${e.l}`, t: LONG };
        else this.fail('After absolute stands an address such as $B800:0000, or another variable.');
      }
      let start = '';
      if (this.take('=')) start = ` = ${this.initial(t)}`;
      this.need(';');
      for (const n of names) {
        const c = this.fresh(n);
        if (place) {
          const line = `static ${this.cType(t)}${this.cType(t).endsWith('*') ? '' : ' '}*${c} = (${this.cType(t)} *)(${place.c});`;
          if (typeof place.v === 'number' || /^\d+$/.test(place.c)) this.globals.push(line);
          else {
            this.globals.push(`static ${this.cType(t)} *${c};`);
            (global ? this.inits : (this.ctx as Ctx).start).push(`  ${c} = (${this.cType(t)} *)(${place.c});`);
          }
          this.declare(n, { s: 'var', name: c, t, by: 'ref', owner: null, frame: false });
          continue;
        }
        const sym: Extract<Sym, { s: 'var' }> = { s: 'var', name: c, t, by: 'value', owner: global ? null : this.ctx, frame: false };
        if (global || !this.ctx) this.globals.push(`static ${this.decl(t, c)}${start};`);
        else {
          this.ctx.vars.push({ sym, decl: this.decl(t, c) });
          if (start) this.fail('Only the variables of the program can begin with a value.');
        }
        this.declare(n, sym);
      }
    }
  }

  /* -------------------------------------------------------------------- routines -- */

  private params(): Param[] {
    const out: Param[] = [];
    if (!this.take('(')) return out;
    while (!this.take(')')) {
      const how = this.take('var') ? 'var' : this.take('const') ? 'const' : 'value';
      const names = [this.name('the name of a parameter')];
      while (this.take(',')) names.push(this.name());
      const t = this.take(':') ? this.type() : how === 'value' ? this.fail('This parameter has no type.') : ANY;
      for (const name of names) out.push({ name, t, how });
      if (!this.is(')')) this.need(';');
    }
    return out;
  }
  /** How a parameter arrives in C. */
  private byRef(p: Param): boolean {
    return p.how === 'var' || p.t.k === 'any' || (p.how === 'const' && (p.t.k === 'arr' || p.t.k === 'rec'));
  }
  private paramList(params: readonly Param[], names: readonly string[]): string[] {
    return params.flatMap((p, i) => {
      if (p.t.k === 'str') return p.how === 'var' ? [`PS ${names[i]}`, `int m_${names[i]}`] : [`PS ${names[i]}`];
      if (p.t.k === 'any') return [`void *${names[i]}`];
      if (this.byRef(p)) return [`${this.cType(p.t)}${this.cType(p.t).endsWith('*') ? '' : ' '}*${names[i]}`];
      return [this.decl(p.t, names[i])];
    });
  }
  private routine(headsOnly: boolean): void {
    const isFunction = this.tok.t === 'function';
    this.at++;
    const tok = this.tok;
    const name = this.name(isFunction ? 'the name of the function' : 'the name of the procedure');
    if (this.is('.')) this.fail('Objects are not translated here: records and procedures are.');
    const here = this.scopes[this.scopes.length - 1];
    const old = here.get(name);
    const known = old?.s === 'proc' && !old.defined ? old : null;
    // After forward the head may be written again, or left out.
    let params = this.is('(') ? this.params() : [];
    let ret: Ty | null = null;
    if (isFunction && this.take(':')) ret = this.type();
    this.settle();
    this.need(';');
    if (known) {
      if (!params.length) params = known.params;
      ret ??= known.ret;
    }
    if (isFunction && !ret) this.fail(`The function “${name}” has no type for its result.`, tok);
    const outer = this.ctx;
    if (outer && !outer.frame) {
      outer.frame = true;
      for (const v of outer.vars) v.sym.frame = true;
      const c = `struct F_${outer.name}`;
      this.types.push(
        `${c} { ${outer.vars.map((v) => `${v.decl}; `).join('')}${outer.parent ? `struct F_${outer.parent.name} *up; ` : ''}${outer.vars.length || outer.parent ? '' : 'char empty; '}};`,
      );
    }
    const sym: Extract<Sym, { s: 'proc' }> = known ?? { s: 'proc', name: `f_${name}_${++this.n}`, params, ret, owner: outer, defined: false };
    if (!known) this.declare(name, sym);
    const names = params.map((p) => this.fresh(p.name));
    const list = [...(outer ? [`struct F_${outer.name} *up`] : []), ...this.paramList(params, names)].join(', ') || 'void';
    const head = `${ret ? this.cType(ret) : 'void'} ${sym.name}(${list})`;
    if (!known) this.protos.push(`${outer ? '' : 'static '}${ret ? this.cType(ret) : 'void'} ${sym.name}(${list});`);
    if (headsOnly || this.take('forward')) {
      if (!headsOnly) this.need(';');
      this.forwards.push({ sym, tok, shown: name });
      return;
    }
    if (this.take('external') || this.take('inline') || this.is('assembler')) this.fail('Machine code inside Pascal is not translated: write that part as an .asm or .c file.');
    sym.defined = true;
    const ctx: Ctx = { parent: outer, name: `${name}_${this.n}`, frame: false, vars: [], locals: [], start: [], ret, self: name, temps: 0 };
    this.ctx = ctx;
    this.scopes.push(new Map());
    const copies: [Extract<Sym, { s: 'var' }>, string][] = [];
    const arrived: [Extract<Sym, { s: 'var' }>, string][] = [];
    params.forEach((p, i) => {
      const c = names[i];
      if (p.t.k === 'str' && p.how === 'value') {
        // The caller's text stays as it is: a copy is made.
        const own = this.fresh(p.name);
        const v: Extract<Sym, { s: 'var' }> = { s: 'var', name: own, t: p.t, by: 'value', owner: ctx, frame: false };
        ctx.vars.push({ sym: v, decl: this.decl(p.t, own) });
        this.declare(p.name, v);
        copies.push([v, `ps_set(@.s, ${p.t.n}, ${c});`]);
        return;
      }
      const by = p.t.k === 'str' ? (p.how === 'var' ? 'strref' : 'strptr') : this.byRef(p) ? 'ref' : 'value';
      const v: Extract<Sym, { s: 'var' }> = { s: 'var', name: c, t: p.t, by, owner: ctx, frame: false };
      arrived.push([v, c]);
      const type =
        by === 'strref' || by === 'strptr' ? `PS ${c}` : by === 'ref' ? (p.t.k === 'any' ? `void *${c}` : `${this.cType(p.t)}${this.cType(p.t).endsWith('*') ? '' : ' '}*${c}`) : this.decl(p.t, c);
      ctx.vars.push({ sym: v, decl: by === 'strref' ? `${type}; int m_${c}` : type });
      this.declare(p.name, v);
    });
    const result = `r_${name}`;
    if (ret) {
      const v: Extract<Sym, { s: 'var' }> = { s: 'var', name: result, t: ret, by: 'value', owner: ctx, frame: false };
      ctx.vars.push({ sym: v, decl: this.decl(ret, result) });
      this.result.set(ctx, v);
    }
    const keep = this.body;
    this.body = [];
    this.block(false);
    if (!this.take(';')) this.need(';', 'after the end of the procedure');
    const inside = this.body;
    this.body = keep;
    this.scopes.pop();
    const out: string[] = [head, '{'];
    // Parameters that nested procedures use move into the frame with the rest.
    const isParam = new Set(arrived.map(([v]) => v));
    if (ctx.frame) out.push(`  struct F_${ctx.name} fr;`);
    for (const v of ctx.vars) if (!(ctx.frame && v.sym.frame) && !isParam.has(v.sym)) out.push(`  ${v.decl};`);
    out.push(...ctx.locals.map((l) => `  ${l}`));
    if (ctx.frame && outer) out.push('  fr.up = up;');
    for (const [v, c] of arrived)
      if (ctx.frame && v.frame) {
        out.push(`  fr.${c} = ${c};`);
        if (v.by === 'strref') out.push(`  fr.m_${c} = m_${c};`);
      }
    for (const [v, text] of copies) out.push(`  ${text.replace('@', ctx.frame && v.frame ? `fr.${v.name}` : v.name)}`);
    const rv = ret ? (ctx.frame ? `fr.${result}` : result) : '';
    if (ret && (ret.k === 'str' || ret.k === 'set' || ret.k === 'rec' || ret.k === 'arr')) out.push(`  memset(&${rv}, 0, sizeof ${rv});`);
    out.push(...ctx.start, ...inside);
    if (ret) out.push(`  return ${rv};`);
    out.push('}');
    this.funcs.push(...out);
    this.ctx = outer;
  }
  private readonly result = new Map<Ctx, Extract<Sym, { s: 'var' }>>();

  /** Where a variable is, from the procedure that is being written. */
  private place(v: Extract<Sym, { s: 'var' }>): { text: string; most?: string } {
    let before = '';
    if (v.owner) {
      if (v.owner === this.ctx) before = this.ctx.frame && v.frame ? 'fr.' : '';
      else {
        let c = this.ctx;
        before = 'up->';
        for (c = c?.parent ?? null; c && c !== v.owner; c = c.parent) before += 'up->';
      }
    }
    return { text: before + v.name, most: `${before}m_${v.name}` };
  }
  private variable(v: Extract<Sym, { s: 'var' }>): Ex {
    const { text, most } = this.place(v);
    if (v.by === 'strref') this.cType(STR);
    if (v.by === 'strref') return { c: text, t: v.t, l: `(*(struct S255 *)${text})`, most };
    if (v.by === 'strptr') return { c: text, t: v.t };
    return this.at_(v.by === 'ref' ? (v.t.k === 'any' ? `(*(unsigned char *)${text})` : `(*${text})`) : text, v.t);
  }
  /** A place of this type as an expression. */
  private at_(l: string, t: Ty): Ex {
    return { c: t.k === 'str' ? `${l}.s` : t.k === 'set' ? `(&${l})` : l, t, l };
  }

  /* ------------------------------------------------------------------ statements -- */

  private out(s: string): void {
    this.body.push(`  ${s}`);
  }
  private statements(end: 'end' | 'until'): void {
    while (!this.is(end)) {
      if (this.take(';')) continue;
      this.statement();
      if (!this.is(end)) this.need(';', 'between two statements');
    }
    this.at++;
  }
  private statement(): void {
    this.step();
    if (this.is(';') || this.is('end') || this.is('until') || this.is('else')) return;
    // A label: a number or a name, then a colon.
    if ((this.tok.k === 'num' || this.tok.k === 'id') && this.toks[this.at + 1]?.t === ':' && !KEYWORDS.has(this.tok.t)) {
      this.out(`L_${this.tok.t}: ;`);
      this.at += 2;
      this.statement();
      return;
    }
    this.body.push(this.lineOf());
    if (this.take('begin')) {
      this.out('{');
      this.statements('end');
      this.out('}');
    } else if (this.take('if')) {
      const c = this.condition();
      this.need('then');
      this.out(`if (${c}) {`);
      this.statement();
      if (this.take('else')) {
        this.out('} else {');
        this.statement();
      }
      this.out('}');
    } else if (this.take('while')) {
      const c = this.condition();
      this.need('do');
      this.out(`while (${c}) {`);
      this.statement();
      this.out('}');
    } else if (this.take('repeat')) {
      this.out('do {');
      this.statements('until');
      this.out(`} while (!(${this.condition()}));`);
    } else if (this.take('for')) this.forLoop();
    else if (this.take('case')) this.caseOf();
    else if (this.take('with')) this.withDo();
    else if (this.take('goto')) this.out(`goto L_${this.toks[this.at++].t};`);
    else if (this.is('asm') || this.is('inline')) this.fail('Machine code inside Pascal is not translated: write that part as an .asm or .c file.');
    else this.simpleStatement();
  }
  private condition(): string {
    const t = this.tok;
    const e = this.expr();
    if (e.t.k !== 'bool') this.fail('Here something that is true or false is missing, such as a comparison.', t);
    return e.c;
  }
  private forLoop(): void {
    const t = this.tok;
    const v = this.designator(this.name());
    if (!v.l || !ordinal(v.t)) this.fail('A for counts with a whole number, a letter or a name.', t);
    this.need(':=');
    const from = this.ordinalOf(this.expr(), t);
    const down = this.take('downto');
    if (!down) this.need('to');
    const to = this.ordinalOf(this.expr(), t);
    this.need('do');
    const n = ++this.n;
    this.out(`{ int i${n} = ${from.c}, e${n} = ${to.c};`);
    this.out(`for (; i${n} ${down ? '>=' : '<='} e${n}; i${n}${down ? '--' : '++'}) { ${v.l} = i${n};`);
    this.statement();
    this.out('} }');
  }
  private ordinalOf(e: Ex, t: Tok): Ex {
    if (e.t.k === 'str' && typeof e.v === 'string' && dosBytes(e.v).length === 1) return { c: String(dosBytes(e.v)[0]), t: CHAR, v: dosBytes(e.v)[0] };
    if (!ordinal(e.t)) this.fail('Here a whole number, a letter or a name is missing.', t);
    return e;
  }
  private caseOf(): void {
    const t = this.tok;
    const e = this.ordinalOf(this.expr(), t);
    this.need('of');
    const v = `k${++this.n}`;
    this.out(`{ int ${v} = ${e.c};`);
    let first = true;
    while (!this.is('end') && !this.is('else') && !this.is('otherwise')) {
      const tests: string[] = [];
      do {
        const a = this.ordinalOf(this.simple(), this.tok);
        if (a.v === undefined) this.fail('The cases have to be known values.');
        if (this.take('..')) {
          const b = this.ordinalOf(this.simple(), this.tok);
          tests.push(`(${v} >= ${a.c} && ${v} <= ${b.c})`);
        } else tests.push(`${v} == ${a.c}`);
      } while (this.take(','));
      this.need(':');
      this.out(`${first ? '' : 'else '}if (${tests.join(' || ')}) {`);
      first = false;
      this.statement();
      this.out('}');
      if (!this.take(';')) break;
    }
    if (this.take('else') || this.take('otherwise')) {
      this.out(first ? '{' : 'else {');
      this.statements('end');
      this.out('}');
    } else this.need('end', 'at the end of case');
    this.out('}');
  }
  private withDo(): void {
    let open = 0;
    do {
      const t = this.tok;
      const e = this.designator(this.name());
      if (e.t.k !== 'rec' || !e.l) this.fail('After with stands a record.', t);
      const w = `w${++this.n}`;
      this.out(`{ ${e.t.c} *${w} = &${e.l};`);
      const m = new Map<string, Sym>();
      for (const [n, f] of e.t.fields) m.set(n, { s: 'field', c: `${w}->${f.path}`, t: f.t });
      this.scopes.push(m);
      open++;
    } while (this.take(','));
    this.need('do');
    this.statement();
    for (let i = 0; i < open; i++) {
      this.scopes.pop();
      this.out('}');
    }
  }
  private simpleStatement(): void {
    const t = this.tok;
    const name = this.name('a statement');
    const s = this.find(name);
    if (!s) this.fail(`“${name}” is nowhere declared.`, t);
    if (s.s === 'built') {
      if (this.builtStatement(s.name, t)) return;
      if (!this.is('[')) this.fail(`“${name}” gives a value: it cannot stand alone.`, t);
    }
    if (s.s === 'proc') {
      // The name of the function on the left is its result.
      if (this.is(':=')) {
        for (let c = this.ctx; c; c = c.parent) {
          const v = this.result.get(c);
          if (c.self === name && v) {
            this.at++;
            this.assign(this.variable(v), this.expr(v.t), t);
            return;
          }
        }
        this.fail(`“${name}” is no variable.`, t);
      }
      this.out(`${this.call(s, t).c};`);
      return;
    }
    const to = this.designator(name);
    if (to.t.k === 'proc' && !this.is(':=')) {
      this.out(`${this.callThrough(to)};`);
      return;
    }
    const op = ['+=', '-=', '*='].find((o) => this.is(o));
    if (op) {
      this.at++;
      const e = this.expr();
      this.assign(to, this.math(op[0], { ...to }, e, t), t);
      return;
    }
    if (!this.take(':=')) this.fail(this.is('=') ? 'To put a value into a variable write := instead of =.' : `After “${name}” := is missing.`);
    this.assign(to, this.expr(to.t), t);
  }
  private assign(to: Ex, e: Ex, t: Tok): void {
    if (!to.l) this.fail('Nothing can be put here.', t);
    this.out(this.assigned(to, e, t));
  }
  private assigned(to: Ex, e: Ex, t: Tok): string {
    const wrong = (): never => this.fail(`${this.shown(e.t)} does not fit into ${this.shown(to.t)}.`, t);
    switch (to.t.k) {
      case 'str':
        return `ps_set(${to.c}, ${to.most ?? to.t.n}, ${this.asString(e) ?? wrong()});`;
      case 'char': {
        if (e.t.k === 'str') {
          if (typeof e.v !== 'string' || dosBytes(e.v).length !== 1) wrong();
          return `${to.l} = ${dosBytes(e.v as string)[0]};`;
        }
        if (e.t.k !== 'char') wrong();
        return `${to.l} = ${e.c};`;
      }
      case 'int':
        if (e.t.k !== 'int') {
          if (e.t.k === 'real') this.fail('A number with a point does not fit into a whole one: write trunc or round.', t);
          wrong();
        }
        if (typeof e.v === 'number' && (e.v < to.t.lo || e.v > to.t.hi) && !(to.t.c === 'short' && e.v <= 65535))
          this.messages.push({ file: t.file, line: t.line, kind: 'warning', text: `${e.v} is outside ${to.t.lo}..${to.t.hi}.` });
        return `${to.l} = ${this.rangeCheck && typeof e.v !== 'number' ? `p_rng(${e.c}, ${to.t.lo}, ${to.t.hi}, ${t.line})` : e.c};`;
      case 'bool':
        if (e.t.k !== 'bool') wrong();
        return `${to.l} = ${e.c};`;
      case 'enum':
        if (e.t.k !== 'enum' || e.t.id !== to.t.id) wrong();
        return `${to.l} = ${e.c};`;
      case 'real':
        if (e.t.k !== 'int' && e.t.k !== 'real') wrong();
        return `${to.l} = ${typeof e.v === 'number' ? real(e.v) : e.c};`;
      case 'set':
        if (e.t.k !== 'set') wrong();
        return `${to.l} = *${e.c};`;
      case 'ptr':
        if (e.t.k !== 'ptr' && e.t.k !== 'nil') wrong();
        return `${to.l} = ${e.c};`;
      case 'proc':
        if (e.t.k !== 'proc' && e.t.k !== 'nil') wrong();
        return `${to.l} = ${e.c};`;
      case 'arr':
        if (to.t.of.k === 'char' && this.asString(e) && e.t.k !== 'arr') return `ps_toarr(&${to.l}, ${to.t.hi - to.t.lo + 1}, ${this.asString(e)});`;
        if (e.t.k !== 'arr' || (e.t.c !== to.t.c && !(e.t.of.k === to.t.of.k && e.t.hi - e.t.lo === to.t.hi - to.t.lo))) wrong();
        return `memcpy(&${to.l}, &${e.l ?? e.c}, sizeof ${to.l});`;
      case 'rec':
        if (e.t.k !== 'rec' || e.t.c !== to.t.c) wrong();
        return `${to.l} = ${e.c};`;
      default:
        return wrong();
    }
  }
  private shown(t: Ty): string {
    return {
      int: 'a whole number',
      char: 'a character',
      bool: 'true or false',
      enum: 'a name of a list',
      real: 'a number',
      text: 'a text file',
      nil: 'nil',
      void: 'nothing',
      any: 'anything',
      str: 'a string',
      arr: 'an array',
      rec: 'a record',
      set: 'a set',
      ptr: 'a pointer',
      file: 'a file',
      proc: 'a procedure',
    }[t.k];
  }
  private asString(e: Ex): string | null {
    if (e.t.k === 'str') return typeof e.v === 'string' ? pText(e.v) : e.c;
    if (e.t.k === 'char') return typeof e.v === 'number' ? pText(dosChar(e.v)) : `ps_chr(${e.c})`;
    if (e.t.k === 'arr' && e.t.of.k === 'char') return `ps_arr(&${e.l ?? e.c}, ${e.t.hi - e.t.lo + 1})`;
    if (e.t.k === 'ptr' && e.t.to?.k === 'char') return `ps_c(${e.c})`;
    return null;
  }

  /* ----------------------------------------------------------------------- calls -- */

  private args(params: readonly Param[], t: Tok, name: string): string[] {
    const out: string[] = [];
    if (this.take('(')) {
      params.forEach((p, i) => {
        if (i) this.need(',', `: ${name} wants ${params.length} values`);
        const at = this.tok;
        const e = this.expr(p.t);
        if (p.how === 'var') {
          if (!e.l) this.fail('Here a variable is needed, as it gets a new value.', at);
          if (p.t.k === 'any') out.push(e.t.k === 'str' ? `(void *)${e.c}` : `(void *)&${e.l}`);
          else if (p.t.k === 'str') {
            if (e.t.k !== 'str') this.fail(`Here a string variable is needed, not ${this.shown(e.t)}.`, at);
            out.push(e.c, e.most ?? String(e.t.n));
          } else {
            const same = e.t.k === p.t.k && (e.t.k !== 'int' || e.t.c === (p.t as Of<'int'>).c) && (!('c' in e.t) || !('c' in p.t) || e.t.k === 'int' || e.t.c === p.t.c);
            if (!same) this.fail(`This variable has to be ${this.shown(p.t)} of the same type.`, at);
            out.push(`&${e.l}`);
          }
          return;
        }
        if (p.t.k === 'any') out.push(e.l ? `(void *)&${e.l}` : this.fail('Here a variable is needed.', at));
        else if (p.t.k === 'str') out.push(this.asString(e) ?? this.fail(`Here a string is needed, not ${this.shown(e.t)}.`, at));
        else if (p.t.k === 'set') {
          if (e.t.k !== 'set') this.fail(`Here a set is needed, not ${this.shown(e.t)}.`, at);
          out.push(`*${e.c}`);
        } else if (p.t.k === 'arr' || p.t.k === 'rec') {
          if (e.t.k !== p.t.k || e.t.c !== p.t.c) this.fail(`Here ${this.shown(p.t)} of the same type is needed.`, at);
          out.push(this.byRef(p) ? `&${e.l ?? this.fail('Here a variable is needed.', at)}` : e.c);
        } else {
          // The rules are those of an assignment; the text of it gives the value.
          const text = this.assigned({ c: '@', l: '@', t: p.t }, e, at);
          out.push(p.t.k === 'real' && e.t.k === 'int' && e.v === undefined ? `(float)(${e.c})` : text.slice(4, -1));
        }
      });
      if (!this.take(')')) this.fail(params.length ? `“${name}” wants ${params.length} ${params.length === 1 ? 'value' : 'values'}.` : `“${name}” takes no values.`);
    } else if (params.length) this.fail(`“${name}” wants ${params.length} ${params.length === 1 ? 'value' : 'values'} in brackets.`, t);
    return out;
  }
  private call(s: Extract<Sym, { s: 'proc' }>, t: Tok): Ex {
    const list = this.args(s.params, t, t.t);
    if (s.owner) {
      let up = '&fr';
      if (s.owner !== this.ctx) {
        up = 'up';
        for (let c = this.ctx?.parent ?? null; c && c !== s.owner; c = c.parent) up += '->up';
      }
      list.unshift(up);
    }
    return this.given(`${s.name}(${list.join(', ')})`, s.ret);
  }
  /** What a function gives: strings and records come as a whole and are kept for a moment. */
  private given(c: string, ret: Ty | null): Ex {
    if (!ret) return { c, t: VOID };
    if (ret.k === 'str' || ret.k === 'set') {
      const v = this.temp(ret);
      return ret.k === 'str' ? { c: `ps_copy((${v} = ${c}, ${v}.s), 1, 255)`, t: ret } : { c: `pe_or((${v} = ${c}, &${v}), pe_new())`, t: ret };
    }
    if (ret.k === 'rec' || ret.k === 'arr') {
      const v = this.temp(ret);
      return { c: `(*(${v} = ${c}, &${v}))`, t: ret };
    }
    return { c, t: ret };
  }
  private temp(t: Ty): string {
    const v = `t${++this.n}`;
    if (this.ctx) this.ctx.locals.push(`${this.decl(t, v)};`);
    else this.globals.push(`static ${this.decl(t, v)};`);
    return v;
  }
  private callThrough(e: Ex): string {
    const t = e.t as Of<'proc'>;
    const list = this.args(t.params, this.tok, 'This procedure');
    const types = this.paramList(
      t.params,
      t.params.map((_, i) => `a${i}`),
    ).join(', ');
    return `((${t.ret ? this.cType(t.ret) : 'void'} (*)(${types || 'void'}))${e.c})(${list.join(', ')})`;
  }

  /* ----------------------------------------------------------------- expressions -- */

  private designator(name: string): Ex {
    const t = this.toks[this.at - 1];
    const s = this.find(name);
    if (!s) this.fail(`“${name}” is nowhere declared.`, t);
    let e: Ex;
    if (s.s === 'var') e = this.variable(s);
    else if (s.s === 'field') e = this.at_(s.c, s.t);
    else if (s.s === 'const') return s.e;
    else if (s.s === 'type') {
      // A type as a function: byte(x), or a view of a variable.
      this.need('(');
      const x = this.expr();
      this.need(')');
      if (ordinal(s.t) && (ordinal(x.t) || x.t.k === 'ptr'))
        return { c: `((${this.cType(s.t)})(${x.c}))`, t: s.t, ...(typeof x.v === 'number' ? { v: s.t.k === 'int' && s.t.c === 'unsigned char' ? x.v & 255 : x.v } : {}) };
      if (s.t.k === 'ptr') e = { c: `((void *)(${x.c}))`, t: s.t };
      else if (x.l) e = this.at_(`(*(${this.cType(s.t)} *)&${x.l})`, s.t);
      else this.fail('This cannot be seen as that type.', t);
    } else if (s.s === 'proc') return this.call(s, t);
    else if (s.s === 'built') return this.builtValue(s.name, t);
    else this.fail(`“${name}” cannot be used here.`, t);
    return this.more(e);
  }
  private more(e: Ex): Ex {
    let x = e;
    for (;;) {
      const t = this.tok;
      if (this.take('[')) {
        do {
          const i = this.ordinalOf(this.expr(), t);
          if (x.t.k === 'str') {
            x = { c: `${x.c}[${i.c}]`, t: CHAR, ...(x.l ? { l: `${x.c}[${i.c}]` } : {}) };
          } else if (x.t.k === 'arr') {
            const a = x.t;
            if (typeof i.v === 'number' && (i.v < a.lo || i.v > a.hi)) this.fail(`This array goes from ${a.lo} to ${a.hi}.`, t);
            const n = this.rangeCheck && i.v === undefined ? `p_rng(${i.c}, ${a.lo}, ${a.hi}, ${t.line})` : i.c;
            x = this.at_(`${x.l ?? x.c}.a[${a.lo ? `(${n}) - (${a.lo})` : n}]`, a.of);
          } else if (x.t.k === 'ptr' && x.t.to) x = this.at_(`((${this.cType(x.t.to)} *)${x.c})[${i.c}]`, x.t.to);
          else this.fail(`${this.shown(x.t)} has no numbered parts.`, t);
        } while (this.take(','));
        this.need(']');
      } else if (this.is('.') && this.toks[this.at + 1]?.k === 'id') {
        this.at++;
        const n = this.tok.t;
        this.at++;
        if (x.t.k !== 'rec') this.fail(`Only a record has fields such as “${n}”.`, t);
        const f = x.t.fields.get(n) ?? this.fail(`This record has no field “${n}”.`, this.toks[this.at - 1]);
        x = this.at_(`${x.l ?? x.c}.${f.path}`, f.t);
      } else if (this.take('^')) {
        if (x.t.k !== 'ptr') this.fail('^ follows a pointer.', t);
        if (!x.t.to) this.fail('This pointer points to nothing in particular: give it a type first.', t);
        x = this.at_(`(*(${this.cType(x.t.to)} *)${x.c})`, x.t.to);
      } else if (this.is('(') && x.t.k === 'proc' && x.t.ret) x = this.given(this.callThrough(x), x.t.ret);
      else return x;
    }
  }

  expr(want?: Ty): Ex {
    const t = this.tok;
    const a = this.simple(want);
    const op = this.tok.t;
    if (this.tok.k === 'str' || !['=', '<>', '<', '>', '<=', '>=', 'in'].includes(op)) return a;
    this.at++;
    const b = this.simple();
    const c = op === '=' ? '==' : op === '<>' ? '!=' : op;
    if (op === 'in') {
      if (b.t.k !== 'set') this.fail('After in stands a set such as [1, 3..5].', t);
      return { c: `pe_in(${this.ordinalOf(a, t).c}, ${b.c})`, t: BOOL };
    }
    if (a.t.k === 'set' && b.t.k === 'set') {
      if (op === '=' || op === '<>') return { c: `(${op === '<>' ? '!' : ''}pe_eq(${a.c}, ${b.c}))`, t: BOOL };
      return { c: op === '<=' ? `pe_le(${a.c}, ${b.c})` : `pe_le(${b.c}, ${a.c})`, t: BOOL };
    }
    // One letter in quotes is a character where a character is expected.
    const one = (x: Ex, y: Ex): Ex =>
      y.t.k === 'char' && x.t.k === 'str' && typeof x.v === 'string' && dosBytes(x.v).length === 1 ? { c: String(dosBytes(x.v)[0]), t: CHAR, v: dosBytes(x.v)[0] } : x;
    const [x, y] = [one(a, b), one(b, a)];
    if (ordinal(x.t) && ordinal(y.t)) {
      if (x.t.k !== y.t.k) this.fail(`${this.shown(x.t)} and ${this.shown(y.t)} cannot be compared.`, t);
      const v =
        typeof x.v === 'number' && typeof y.v === 'number'
          ? { v: Number(op === '=' ? x.v === y.v : op === '<>' ? x.v !== y.v : op === '<' ? x.v < y.v : op === '>' ? x.v > y.v : op === '<=' ? x.v <= y.v : x.v >= y.v) }
          : {};
      return { c: `(${x.c} ${c} ${y.c})`, t: BOOL, ...v };
    }
    if ((x.t.k === 'real' || x.t.k === 'int') && (y.t.k === 'real' || y.t.k === 'int')) return { c: `(${this.asReal(x)} ${c} ${this.asReal(y)})`, t: BOOL };
    const [s, r] = [this.asString(x), this.asString(y)];
    if (s && r) return { c: `(ps_cmp(${s}, ${r}) ${c} 0)`, t: BOOL };
    if (['ptr', 'nil', 'proc'].includes(x.t.k) && ['ptr', 'nil', 'proc'].includes(y.t.k) && (op === '=' || op === '<>')) return { c: `(${x.c} ${c} ${y.c})`, t: BOOL };
    return this.fail(`${this.shown(x.t)} and ${this.shown(y.t)} cannot be compared.`, t);
  }
  private asReal(e: Ex): string {
    return typeof e.v === 'number' ? real(e.v) : e.t.k === 'int' ? `(float)(${e.c})` : e.c;
  }
  private simple(want?: Ty): Ex {
    const t = this.tok;
    const sign = this.take('-') ? '-' : this.take('+') ? '+' : '';
    let a = this.term(want);
    if (sign) {
      if (a.t.k !== 'int' && a.t.k !== 'real') this.fail('Only numbers have a sign.', t);
      if (sign === '-')
        a = { c: typeof a.v === 'number' ? (a.t.k === 'real' ? real(-a.v) : `(${-a.v})`) : `(-${a.c})`, t: a.t.k === 'int' ? LONG : a.t, ...(typeof a.v === 'number' ? { v: -a.v } : {}) };
    }
    while (this.tok.k !== 'str' && ['+', '-', 'or', 'xor'].includes(this.tok.t)) {
      const op = this.toks[this.at++];
      a = this.math(op.t, a, this.term(), op);
    }
    return a;
  }
  private term(want?: Ty): Ex {
    let a = this.factor(want);
    while (this.tok.k !== 'str' && ['*', '/', 'div', 'mod', 'and', 'shl', 'shr'].includes(this.tok.t)) {
      const op = this.toks[this.at++];
      a = this.math(op.t, a, this.factor(), op);
    }
    return a;
  }
  private math(op: string, a: Ex, b: Ex, t: Tok): Ex {
    const known = typeof a.v === 'number' && typeof b.v === 'number';
    const [x, y] = [Number(a.v), Number(b.v)];
    if (op === '+' && !(a.t.k === 'int' || a.t.k === 'real' || a.t.k === 'set')) {
      const [s, r] = [this.asString(a), this.asString(b)];
      if (s && r) {
        const text = (e: Ex) => (typeof e.v === 'string' ? e.v : typeof e.v === 'number' ? dosChar(e.v) : null);
        const [m, n] = [text(a), text(b)];
        return { c: `ps_cat(${s}, ${r})`, t: STR, ...(m !== null && n !== null ? { v: m + n } : {}) };
      }
    }
    if (a.t.k === 'set' && b.t.k === 'set' && '+-*'.includes(op)) return { c: `${op === '+' ? 'pe_or' : op === '*' ? 'pe_and' : 'pe_sub'}(${a.c}, ${b.c})`, t: a.t.of ? a.t : b.t };
    if (a.t.k === 'bool' && b.t.k === 'bool' && ['and', 'or', 'xor'].includes(op))
      return { c: `(${a.c} ${op === 'and' ? '&&' : op === 'or' ? '||' : '!='} ${b.c})`, t: BOOL, ...(known ? { v: op === 'and' ? x && y : op === 'or' ? x || y : Number(x !== y) } : {}) };
    const numbers = (a.t.k === 'int' || a.t.k === 'real') && (b.t.k === 'int' || b.t.k === 'real');
    if (!numbers) this.fail(`${op} does not go with ${this.shown(a.t)} and ${this.shown(b.t)}.`, t);
    if (op === '/') {
      if (known && y === 0) this.fail('This divides by nothing.', t);
      return { c: `(${this.asReal(a)} / ${this.asReal(b)})`, t: REAL, ...(known ? { v: x / y } : {}) };
    }
    if (a.t.k === 'int' && b.t.k === 'int') {
      const c = { '+': '+', '-': '-', '*': '*', div: '/', mod: '%', and: '&', or: '|', xor: '^', shl: '<<', shr: '>>' }[op] ?? this.fail(`${op} is not known here.`, t);
      if ((op === 'div' || op === 'mod') && b.v === 0) this.fail('This divides by nothing.', t);
      const v = known ? { '+': x + y, '-': x - y, '*': x * y, div: Math.trunc(x / y), mod: x % y, and: x & y, or: x | y, xor: x ^ y, shl: x << y, shr: x >>> y }[op] : undefined;
      return { c: v !== undefined ? `(${v | 0})` : op === 'shr' ? `((int)((unsigned)${a.c} >> ${b.c}))` : `(${a.c} ${c} ${b.c})`, t: LONG, ...(v === undefined ? {} : { v: v | 0 }) };
    }
    if (!'+-*'.includes(op)) this.fail(`${op} is for whole numbers.`, t);
    return { c: `(${this.asReal(a)} ${op} ${this.asReal(b)})`, t: REAL, ...(known ? { v: op === '+' ? x + y : op === '-' ? x - y : x * y } : {}) };
  }
  private factor(want?: Ty): Ex {
    const t = this.tok;
    if (t.k === 'num') {
      this.at++;
      return { c: String(t.v), t: LONG, v: Number(t.v) };
    }
    if (t.k === 'real') {
      this.at++;
      return { c: real(Number(t.v)), t: REAL, v: Number(t.v) };
    }
    if (t.k === 'str') {
      this.at++;
      const b = dosBytes(String(t.v));
      // One letter is a character until something wants a string.
      if (b.length === 1 && want?.k !== 'str') return { c: String(b[0]), t: CHAR, v: b[0] };
      return { c: pText(String(t.v)), t: STR, v: String(t.v) };
    }
    if (this.take('(')) {
      const e = this.expr(want);
      this.need(')');
      return e.t.k === 'str' || e.v !== undefined ? this.more(e) : this.more({ ...e, c: `(${e.c})` });
    }
    if (this.take('not')) {
      const e = this.factor();
      if (e.t.k === 'bool') return { c: `(!${e.c})`, t: BOOL, ...(typeof e.v === 'number' ? { v: e.v ? 0 : 1 } : {}) };
      if (e.t.k === 'int') return { c: `(~${e.c})`, t: LONG, ...(typeof e.v === 'number' ? { v: ~e.v } : {}) };
      this.fail('After not stands a condition or a whole number.', t);
    }
    if (this.take('@')) {
      const n = this.name();
      const s = this.find(n);
      if (s?.s === 'proc') return { c: `(void *)${s.name}`, t: { k: 'proc', params: s.params, ret: s.ret } };
      const e = this.designator(n);
      if (!e.l) this.fail('Only a variable has an address.', t);
      return { c: `((void *)&${e.l})`, t: { k: 'ptr', to: e.t } };
    }
    if (this.take('[')) return this.setOf();
    if (this.take('nil')) return { c: '0', t: { k: 'nil' } };
    const n = this.name('a value');
    const s = this.find(n);
    // A procedure as a value, where one is wanted.
    if (s?.s === 'proc' && want?.k === 'proc') return { c: `(void *)${s.name}`, t: { k: 'proc', params: s.params, ret: s.ret } };
    const e = this.designator(n);
    if (e.t.k === 'void') this.fail(`“${n}” gives no value.`, t);
    if (e.t.k === 'proc' && want?.k !== 'proc' && e.t.ret) return this.given(this.callThrough(e), e.t.ret);
    return e;
  }
  private setOf(): Ex {
    const parts: [Ex, Ex][] = [];
    if (!this.take(']')) {
      do {
        const t = this.tok;
        const a = this.ordinalOf(this.simple(), t);
        parts.push([a, this.take('..') ? this.ordinalOf(this.simple(), t) : a]);
      } while (this.take(','));
      this.need(']');
    }
    const of = parts[0]?.[0].t ?? null;
    if (parts.every(([a, b]) => typeof a.v === 'number' && typeof b.v === 'number')) {
      const bits = new Array<number>(32).fill(0);
      for (const [a, b] of parts) for (let i = Math.max(0, Number(a.v)); i <= Math.min(255, Number(b.v)); i++) bits[i >> 3] |= 1 << (i & 7);
      const c = `s${++this.n}`;
      this.types.push(`static struct PSet ${c} = {{${bits.join(',')}}};`);
      this.setBits.set(`(&${c})`, bits);
      return { c: `(&${c})`, t: { k: 'set', of } };
    }
    return { c: parts.reduce((s, [a, b]) => `pe_add(${s}, ${a.c}, ${b.c})`, 'pe_new()'), t: { k: 'set', of } };
  }
  private constant(): number {
    const t = this.tok;
    const e = this.expr();
    if (typeof e.v !== 'number') this.fail('Here a known whole number is needed.', t);
    return e.v;
  }

  /* -------------------------------------------------------------------- built in -- */

  private values(name: string, most: number, least = most): Ex[] {
    const t = this.tok;
    const out: Ex[] = [];
    if (this.take('(')) {
      if (!this.is(')'))
        do out.push(this.expr());
        while (this.take(','));
      this.need(')');
    }
    if (out.length < least || out.length > most) this.fail(`“${name}” wants ${least === most ? least : `${least} to ${most}`} ${most === 1 ? 'value' : 'values'}.`, t);
    return out;
  }
  private str(e: Ex, t: Tok): string {
    return this.asString(e) ?? this.fail(`Here a string is needed, not ${this.shown(e.t)}.`, t);
  }
  private num(e: Ex, t: Tok): string {
    if (e.t.k !== 'int') this.fail(`Here a whole number is needed, not ${this.shown(e.t)}.`, t);
    return e.c;
  }
  private flo(e: Ex, t: Tok): string {
    if (e.t.k !== 'int' && e.t.k !== 'real') this.fail(`Here a number is needed, not ${this.shown(e.t)}.`, t);
    return this.asReal(e);
  }
  private builtValue(name: string, t: Tok): Ex {
    const I = (c: string): Ex => ({ c, t: LONG });
    const S = (c: string): Ex => ({ c, t: STR });
    const R = (c: string): Ex => ({ c, t: REAL });
    const B = (c: string): Ex => ({ c, t: BOOL });
    if (name === 'sizeof' || name === 'high' || name === 'low') {
      this.need('(');
      const s = this.tok.k === 'id' ? this.find(this.tok.t) : undefined;
      const x = s?.s === 'type' ? { t: this.type() } : this.expr();
      this.need(')');
      if (name === 'sizeof') return I(`(int)${x.t.k === 'str' ? `(${x.t.n + 1})` : this.size(x.t)}`);
      const r = x.t.k === 'arr' ? x.t : ordinal(x.t) ? x.t : x.t.k === 'str' ? { lo: 0, hi: x.t.n } : this.fail('Here a type or an array is needed.', t);
      const v = name === 'high' ? r.hi : r.lo;
      return { c: String(v), t: x.t.k === 'arr' ? (x.t.idx.k === 'int' ? LONG : x.t.idx) : ordinal(x.t) ? x.t : LONG, v };
    }
    if (name === 'port' || name === 'mem' || name === 'memw') {
      this.need('[');
      const a = this.num(this.expr(), t);
      if (name !== 'port') this.need(':');
      const b = name === 'port' ? '' : this.num(this.expr(), t);
      this.need(']');
      if (name === 'port') return { c: `inp(${a})`, t: BYTE, l: `@port ${a}` };
      const l = `(*(${name === 'mem' ? 'unsigned char' : 'unsigned short'} *)((((${a}) & 0xffff) << 4) + ((${b}) & 0xffff)))`;
      return { c: l, t: name === 'mem' ? BYTE : WORD, l };
    }
    const file = (e: Ex): string => (e.t.k === 'text' || e.t.k === 'file' ? `&${e.l}` : this.fail('Here a file is needed.', t));
    switch (name) {
      case 'abs': {
        const [e] = this.values(name, 1);
        return e.t.k === 'int' ? { c: `abs(${e.c})`, t: LONG, ...(typeof e.v === 'number' ? { v: Math.abs(e.v) } : {}) } : R(`fabs(${this.flo(e, t)})`);
      }
      case 'sqr': {
        const [e] = this.values(name, 1);
        if (e.t.k === 'int') return typeof e.v === 'number' ? { c: String(e.v * e.v), t: LONG, v: e.v * e.v } : this.simpleEnough(e.c) ? I(`(${e.c} * ${e.c})`) : I(`(int)pow((float)(${e.c}), 2.0f)`);
        return this.simpleEnough(e.c) ? R(`(${e.c} * ${e.c})`) : R(`pow(${this.flo(e, t)}, 2.0f)`);
      }
      case 'sqrt':
      case 'sin':
      case 'cos':
      case 'exp':
        return R(`${name}(${this.flo(this.values(name, 1)[0], t)})`);
      case 'arctan':
        return R(`atan(${this.flo(this.values(name, 1)[0], t)})`);
      case 'ln':
        return R(`log(${this.flo(this.values(name, 1)[0], t)})`);
      case 'frac':
        return R(`p_frac(${this.flo(this.values(name, 1)[0], t)})`);
      case 'int':
        return R(`p_int(${this.flo(this.values(name, 1)[0], t)})`);
      case 'trunc':
        return I(`((int)${this.flo(this.values(name, 1)[0], t)})`);
      case 'round':
        return I(`p_round(${this.flo(this.values(name, 1)[0], t)})`);
      case 'pi':
        return { c: '3.1415927f', t: REAL, v: Math.PI };
      case 'random': {
        const [e] = this.values(name, 1, 0);
        return e ? I(`random(${this.num(e, t)})`) : R('p_random()');
      }
      case 'odd':
        return B(`((${this.num(this.values(name, 1)[0], t)}) & 1)`);
      case 'ord': {
        const e = this.ordinalOf(this.values(name, 1)[0], t);
        return { c: e.c, t: LONG, ...(e.v === undefined ? {} : { v: e.v }) };
      }
      case 'chr': {
        const [e] = this.values(name, 1);
        return { c: `((${this.num(e, t)}) & 255)`, t: CHAR, ...(typeof e.v === 'number' ? { c: String(e.v & 255), v: e.v & 255 } : {}) };
      }
      case 'succ':
      case 'pred': {
        const e = this.ordinalOf(this.values(name, 1)[0], t);
        const by = name === 'succ' ? 1 : -1;
        return { c: `(${e.c} ${by > 0 ? '+' : '-'} 1)`, t: e.t.k === 'int' ? LONG : e.t, ...(typeof e.v === 'number' ? { v: e.v + by, c: String(e.v + by) } : {}) };
      }
      case 'upcase': {
        const e = this.ordinalOf(this.values(name, 1)[0], t);
        return { c: `toupper(${e.c})`, t: CHAR };
      }
      case 'lo':
        return I(`((${this.num(this.values(name, 1)[0], t)}) & 255)`);
      case 'hi':
        return I(`(((${this.num(this.values(name, 1)[0], t)}) >> 8) & 255)`);
      case 'swap': {
        const e = this.num(this.values(name, 1)[0], t);
        return I(`((((${e}) & 255) << 8) | (((${e}) >> 8) & 255))`);
      }
      case 'length': {
        const [e] = this.values(name, 1);
        return typeof e.v === 'string' ? { c: String(dosBytes(e.v).length), t: LONG, v: dosBytes(e.v).length } : I(`((int)*(${this.str(e, t)}))`);
      }
      case 'copy': {
        const [s, a, b] = this.values(name, 3);
        return S(`ps_copy(${this.str(s, t)}, ${this.num(a, t)}, ${this.num(b, t)})`);
      }
      case 'pos': {
        const [a, b] = this.values(name, 2);
        return I(`ps_pos(${this.str(a, t)}, ${this.str(b, t)})`);
      }
      case 'concat':
        return S(
          this.values(name, 40, 1)
            .map((e) => this.str(e, t))
            .reduce((a, b) => `ps_cat(${a}, ${b})`),
        );
      case 'uppercase':
      case 'lowercase':
        return S(`ps_case(${this.str(this.values(name, 1)[0], t)}, ${name === 'uppercase' ? 1 : 0})`);
      case 'paramcount':
        this.values(name, 0);
        return I('(p_argc - 1)');
      case 'paramstr':
        return S(`ps_param(${this.num(this.values(name, 1)[0], t)})`);
      case 'eof':
      case 'eoln': {
        const [e] = this.values(name, 1, 0);
        return B(`pf_${name}(${e ? file(e) : '&p_input'})`);
      }
      case 'filepos':
        return I(`pf_pos(${file(this.values(name, 1)[0])})`);
      case 'filesize':
        return I(`pf_size(${file(this.values(name, 1)[0])})`);
      case 'ioresult':
        this.values(name, 0);
        return I('p_ioresult()');
      case 'keypressed':
        this.values(name, 0);
        return B('(kbhit() != 0)');
      case 'readkey':
        this.values(name, 0);
        return { c: 'getch()', t: CHAR };
      case 'wherex':
      case 'wherey':
        this.values(name, 0);
        return I(`${name}()`);
      case 'textattr':
        return { c: '__attribute()', t: BYTE, l: '@attr' };
      case 'memavail':
      case 'maxavail':
        this.values(name, 0);
        return I('p_free()');
      case 'assigned': {
        const [e] = this.values(name, 1);
        return B(`(${e.c} != 0)`);
      }
      case 'addr': {
        const [e] = this.values(name, 1);
        return { c: `((void *)&${e.l ?? this.fail('Only a variable has an address.', t)})`, t: { k: 'ptr', to: e.t } };
      }
      case 'ptr': {
        const [a, b] = this.values(name, 2);
        return { c: `((void *)(((${a.c}) << 4) + (${b.c})))`, t: { k: 'ptr', to: null } };
      }
      case 'getenv':
        return S(`ps_env(${this.str(this.values(name, 1)[0], t)})`);
      case 'graphresult':
        this.values(name, 0);
        return I('0');
      case 'grapherrormsg':
        this.values(name, 1);
        return S('ps_c("No error")');
      case 'getcolor':
        this.values(name, 0);
        return I('g_getcolor()');
      case 'getpixel':
      case 'dotat': {
        const [x, y] = this.values(name, 2);
        return I(`getpixel(${this.num(x, t)}, ${this.num(y, t)})`);
      }
      case 'getmaxx':
      case 'getmaxy':
        this.values(name, 0);
        return I(name === 'getmaxx' ? 'maxx()' : 'maxy()');
      case 'getmaxcolor':
        this.values(name, 0);
        return I('15');
      case 'getx':
      case 'gety':
        this.values(name, 0);
        return I(name === 'getx' ? 'g_x()' : 'g_y()');
      case 'textwidth':
        return I(`g_width(${this.str(this.values(name, 1)[0], t)})`);
      case 'textheight':
        return I(`(g_width(${this.str(this.values(name, 1)[0], t)}) ? g_width(ps_chr(65)) : 8)`);
      case 'mouseinit':
        this.values(name, 0);
        return B('mouse_init()');
      case 'usebuffer':
        return B(`usebuffer(${this.values(name, 1)[0].c})`);
      case 'mousestate': {
        const [x, y] = this.values(name, 2);
        if (x.t.k !== 'int' || y.t.k !== 'int' || !x.l || !y.l || x.t.c !== 'int' || y.t.c !== 'int') this.fail('MouseState wants two variables of the type longint.', t);
        return I(`mouse(&${x.l}, &${y.l})`);
      }
      default:
        return this.fail(`“${name}” gives no value.`, t);
    }
  }
  private readonly simpleEnough = (c: string): boolean => /^[\w.>-]+$/.test(c.replace(/^\((.*)\)$/, '$1')) && !/\bf_|\(/.test(c.replace(/^\((.*)\)$/, '$1'));

  private io(line: number): void {
    if (this.ioCheck) this.out(`p_io(${line});`);
  }
  /** True when the name was a procedure of Pascal's own. */
  private builtStatement(name: string, t: Tok): boolean {
    const args = (most: number, least = most) => this.values(name, most, least);
    const file = (e: Ex): string => ((e.t.k === 'text' || e.t.k === 'file') && e.l ? `&${e.l}` : this.fail('Here a file is needed.', t));
    const each = (e: Ex) => (e.t.k === 'file' ? (e.t.of ? this.size(e.t.of) : '128') : '0');
    const plain = (c: string, count: number) => {
      const a = args(count).map((e) => (e.t.k === 'bool' ? e.c : this.num(e, t)));
      this.out(`${c}(${a.join(', ')});`);
    };
    switch (name) {
      case 'write':
      case 'writeln':
        this.write(name === 'writeln', t);
        return true;
      case 'read':
      case 'readln':
        this.read(name === 'readln', t);
        return true;
      case 'inc':
      case 'dec': {
        const [v, by] = args(2, 1);
        if (!v.l) this.fail('Here a variable is needed.', t);
        if (!ordinal(v.t) && v.t.k !== 'ptr') this.fail(`${name} counts whole numbers, letters and names.`, t);
        this.out(
          v.t.k === 'ptr'
            ? `${v.l} = (void *)((char *)${v.l} ${name === 'inc' ? '+' : '-'} (${by?.c ?? '1'}) * ${v.t.to ? this.size(v.t.to) : 1});`
            : `${v.l} = ${v.c} ${name === 'inc' ? '+' : '-'} (${by ? this.num(by, t) : 1});`,
        );
        return true;
      }
      case 'str': {
        this.need('(');
        const e = this.expr();
        const [w, d] = this.widths();
        this.need(',');
        const v = this.expr();
        this.need(')');
        if (v.t.k !== 'str' || !v.l) this.fail('The last value of Str is a string variable.', t);
        this.out(`ps_set(${v.c}, ${v.most ?? v.t.n}, ${e.t.k === 'real' ? `ps_real(${e.c}, ${w ?? '17'}, ${d ?? '-1'})` : `ps_int(${this.num(e, t)}, ${w ?? '0'})`});`);
        return true;
      }
      case 'val': {
        const [s, v, code] = args(3);
        if (!v.l || !code.l || code.t.k !== 'int') this.fail('Val wants a string and two variables.', t);
        this.out(`{ int c; ${v.l} = ${v.t.k === 'real' ? 'ps_valr' : 'ps_val'}(${this.str(s, t)}, &c); ${code.l} = c; }`);
        return true;
      }
      case 'delete': {
        const [s, a, b] = args(3);
        if (s.t.k !== 'str' || !s.l) this.fail('Delete works on a string variable.', t);
        this.out(`ps_del(${s.c}, ${this.num(a, t)}, ${this.num(b, t)});`);
        return true;
      }
      case 'insert': {
        const [a, s, i] = args(3);
        if (s.t.k !== 'str' || !s.l) this.fail('Insert works on a string variable.', t);
        this.out(`ps_ins(${this.str(a, t)}, ${s.c}, ${s.most ?? s.t.n}, ${this.num(i, t)});`);
        return true;
      }
      case 'include':
      case 'exclude': {
        const [s, e] = args(2);
        if (s.t.k !== 'set' || !s.l) this.fail(`${name} works on a set variable.`, t);
        this.out(name === 'include' ? `pe_add(&${s.l}, ${e.c}, ${e.c});` : `${s.l} = *pe_sub(&${s.l}, pe_add(pe_new(), ${e.c}, ${e.c}));`);
        return true;
      }
      case 'new':
      case 'dispose': {
        const [p] = args(1);
        if (p.t.k !== 'ptr' || !p.l || !p.t.to) this.fail(`${name} wants a pointer variable.`, t);
        this.out(name === 'new' ? `${p.l} = p_new(sizeof(${this.cType(p.t.to)}));` : `{ free(${p.l}); ${p.l} = 0; }`);
        return true;
      }
      case 'getmem':
      case 'freemem': {
        const [p, n] = args(2, name === 'getmem' ? 2 : 1);
        if (p.t.k !== 'ptr' || !p.l) this.fail(`${name} wants a pointer variable.`, t);
        this.out(name === 'getmem' ? `${p.l} = p_new(${this.num(n, t)});` : `{ free(${p.l}); ${p.l} = 0; }`);
        return true;
      }
      case 'fillchar': {
        const [v, n, c] = args(3);
        if (!v.l) this.fail('Here a variable is needed.', t);
        this.out(`memset(${v.t.k === 'str' ? v.c : `&${v.l}`}, ${this.ordinalOf(c, t).c}, ${this.num(n, t)});`);
        return true;
      }
      case 'move': {
        const [a, b, n] = args(3);
        if (!a.l || !b.l) this.fail('Here two variables are needed.', t);
        const at = (e: Ex) => (e.t.k === 'str' ? e.c : `&${e.l}`);
        this.out(`memmove(${at(b)}, ${at(a)}, ${this.num(n, t)});`);
        return true;
      }
      case 'assign': {
        const [f, n] = args(2);
        this.out(`pf_assign(${file(f)}, ${this.str(n, t)}, 1);`);
        return true;
      }
      case 'reset':
      case 'rewrite': {
        const [f, n] = args(2, 1);
        this.out(`pf_${name}(${file(f)}, ${n ? this.num(n, t) : each(f)});`);
        this.io(t.line);
        return true;
      }
      case 'append':
      case 'close':
      case 'erase':
        this.out(`pf_${name}(${file(args(1)[0])});`);
        this.io(t.line);
        return true;
      case 'flush':
        this.out(`if ((${file(args(1)[0])})->f) fflush((${file({ ...this.lastFile(t) })})->f);`);
        return true;
      case 'rename': {
        const [f, n] = args(2);
        this.out(`pf_rename(${file(f)}, ${this.str(n, t)});`);
        this.io(t.line);
        return true;
      }
      case 'seek': {
        const [f, n] = args(2);
        this.out(`pf_seek(${file(f)}, ${this.num(n, t)});`);
        this.io(t.line);
        return true;
      }
      case 'blockread':
      case 'blockwrite': {
        const [f, v, n, r] = args(4, 3);
        if (!v.l) this.fail('Here a variable is needed.', t);
        const c = `pf_block(${file(f)}, &${v.l}, ${this.num(n, t)}, ${name === 'blockwrite' ? 1 : 0})`;
        this.out(r?.l ? `${r.l} = ${c};` : `${c};`);
        this.io(t.line);
        return true;
      }
      case 'halt':
      case 'runerror': {
        const [e] = args(1, 0);
        this.out(`p_halt(${e ? this.num(e, t) : 0});`);
        return true;
      }
      case 'exit': {
        const [e] = args(1, 0);
        const v = this.ctx && this.result.get(this.ctx);
        if (!this.ctx) this.out(`p_halt(${e ? this.num(e, t) : 0});`);
        else if (v) {
          if (e) this.assign(this.variable(v), e, t);
          this.out(`return ${this.place(v).text};`);
        } else this.out('return;');
        return true;
      }
      case 'break':
      case 'continue':
        this.out(`${name};`);
        return true;
      case 'randomize':
      case 'clrscr':
      case 'clreol':
      case 'nosound':
      case 'vsync':
      case 'show':
        args(0);
        this.out(`${name}();`);
        return true;
      case 'gotoxy':
        plain('gotoxy', 2);
        return true;
      case 'window':
        plain('window', 4);
        return true;
      case 'textmode': {
        const m = this.num(args(1)[0], t);
        this.out(`textsize((${m}) & 255 ? ((${m}) & 255) < 2 ? 40 : 80 : 40, (${m}) & 256 ? 50 : 25);`);
        return true;
      }
      case 'textcolor':
      case 'textbackground':
      case 'delay':
      case 'sound':
      case 'setmode':
      case 'cls':
        plain(name, 1);
        return true;
      case 'port': {
        const e = this.builtValue(name, t);
        this.need(':=');
        this.out(`outp(${String(e.l).slice(6)}, ${this.num(this.expr(), t)});`);
        return true;
      }
      case 'mem':
      case 'memw': {
        const e = this.builtValue(name, t);
        this.need(':=');
        this.out(`${e.l} = ${this.ordinalOf(this.expr(), t).c};`);
        return true;
      }
      case 'textattr':
        this.need(':=');
        this.out(`textattr(${this.num(this.expr(), t)});`);
        return true;
      case 'gettime':
      case 'getdate': {
        const v = args(4);
        const from = name === 'gettime' ? [4, 5, 6, 9] : [0, 1, 2, 3];
        v.forEach((e, i) => {
          this.out(`${e.l ?? this.fail('Here four variables are needed.', t)} = p_date(${from[i]});`);
        });
        return true;
      }
      case 'initgraph': {
        const [d, m] = args(3);
        if (!d.l || !m.l) this.fail('InitGraph wants two variables and the path of the drivers.', t);
        this.out(`${d.l} = 9; ${m.l} = 2; g_init();`);
        return true;
      }
      case 'detectgraph': {
        const [d, m] = args(2);
        this.out(`${d.l} = 9; ${m.l} = 2;`);
        return true;
      }
      case 'closegraph':
        args(0);
        this.out('g_close();');
        return true;
      case 'cleardevice':
      case 'cleardviewport':
        args(0);
        this.out('cls(0); g_move(0, 0);');
        return true;
      case 'settextjustify':
      case 'setlinestyle':
      case 'setbkcolor':
        args(3, 1);
        return true;
      case 'settextstyle': {
        const [, , size] = args(3);
        this.out(`g_style(${this.num(size, t)});`);
        return true;
      }
      case 'outtextxy': {
        const [x, y, s] = args(3);
        this.out(`g_text(${this.num(x, t)}, ${this.num(y, t)}, ${this.str(s, t)});`);
        return true;
      }
      case 'outtext':
        this.out(`g_out(${this.str(args(1)[0], t)});`);
        return true;
      case 'moverel':
      case 'linerel': {
        const [x, y] = args(2);
        this.out(`g_${name === 'moverel' ? 'move' : 'to'}(g_x() + ${this.num(x, t)}, g_y() + ${this.num(y, t)});`);
        return true;
      }
      case 'ellipse':
      case 'arc': {
        const a = args(name === 'arc' ? 5 : 6).map((e) => this.num(e, t));
        this.out(`g_ellipse(${a.slice(0, 5).join(', ')}, ${a[5] ?? a[4]}, 0);`);
        return true;
      }
      case 'fillellipse': {
        const [x, y, a, b] = args(4).map((e) => this.num(e, t));
        this.out(`g_ellipse(${x}, ${y}, 0, 360, ${a}, ${b}, 1);`);
        return true;
      }
      case 'print': {
        const [x, y, s, c, size] = args(5, 4);
        this.out(`outtext(${this.num(x, t)}, ${this.num(y, t)}, ps_z(${this.str(s, t)}), ${this.num(c, t)}, ${size ? this.num(size, t) : 1});`);
        return true;
      }
    }
    const direct: Record<string, [string, number]> = {
      setcolor: ['g_color', 1],
      putpixel: ['putpixel', 3],
      line: ['g_line', 4],
      lineto: ['g_to', 2],
      moveto: ['g_move', 2],
      rectangle: ['g_rect', 4],
      bar: ['g_bar', 4],
      circle: ['g_circle', 3],
      floodfill: ['g_flood', 3],
      setfillstyle: ['g_fill', 2],
      dot: ['putpixel', 3],
      drawline: ['line', 5],
      box: ['rect', 5],
      fillbox: ['bar', 5],
      ring: ['circle', 4],
      disc: ['disc', 4],
      setrgb: ['palette', 4],
      mouseshow: ['mouse_show', 1],
    };
    if (direct[name]) {
      plain(...direct[name]);
      return true;
    }
    if (name === 'usebuffer' || name === 'readkey') {
      this.out(`${this.builtValue(name, t).c};`);
      return true;
    }
    return false;
  }
  private lastFile(t: Tok): Ex {
    // Flush(f): the file stands two words back.
    const s = this.find(this.toks[this.at - 2]?.t ?? '');
    return s?.s === 'var' ? this.variable(s) : this.fail('Here a file is needed.', t);
  }
  private widths(): [string | null, string | null] {
    let w: string | null = null;
    let d: string | null = null;
    if (this.take(':')) {
      w = this.num(this.expr(), this.tok);
      if (this.take(':')) d = this.num(this.expr(), this.tok);
    }
    return [w, d];
  }
  private write(line: boolean, t: Tok): void {
    let f = '&p_output';
    let typed: Ty | null = null;
    if (this.take('(') && !this.take(')')) {
      let first = true;
      do {
        const at = this.tok;
        const e = this.expr();
        if (first && (e.t.k === 'text' || e.t.k === 'file')) {
          f = `&${e.l}`;
          typed = e.t.k === 'file' ? e.t.of : null;
          first = false;
          continue;
        }
        first = false;
        if (typed) {
          if (!e.l) {
            const v = this.temp(typed);
            this.out(`${this.assigned(this.at_(v, typed), e, at)} pf_write(${f}, &${v}, ${this.size(typed)});`);
          } else this.out(`pf_write(${f}, &${e.l}, ${this.size(typed)});`);
          continue;
        }
        const [w, d] = this.widths();
        if (e.t.k === 'int') this.out(`pw_i(${f}, ${e.c}, ${w ?? 0});`);
        else if (e.t.k === 'char') this.out(`pw_c(${f}, ${e.c}, ${w ?? 0});`);
        else if (e.t.k === 'bool') this.out(`pw_b(${f}, ${e.c}, ${w ?? 0});`);
        else if (e.t.k === 'real') this.out(`pw_r(${f}, ${e.c}, ${w ?? 0}, ${d ?? -1});`);
        else this.out(`pw_s(${f}, ${this.asString(e) ?? this.fail(`${this.shown(e.t)} cannot be written.`, at)}, ${w ?? 0});`);
      } while (this.take(','));
      this.need(')');
    }
    if (line) this.out(`pw_ln(${f});`);
    if (f !== '&p_output') this.io(t.line);
  }
  private read(line: boolean, t: Tok): void {
    let f = '&p_input';
    let typed: Ty | null = null;
    if (this.take('(') && !this.take(')')) {
      let first = true;
      do {
        const at = this.tok;
        const e = this.expr();
        if (first && (e.t.k === 'text' || e.t.k === 'file')) {
          f = `&${e.l}`;
          typed = e.t.k === 'file' ? e.t.of : null;
          first = false;
          continue;
        }
        first = false;
        if (!e.l) this.fail('Here a variable is needed, as it gets a new value.', at);
        if (typed) this.out(`pf_read(${f}, &${e.l}, ${this.size(typed)});`);
        else if (e.t.k === 'int') this.out(`${e.l} = pr_i(${f});`);
        else if (e.t.k === 'real') this.out(`${e.l} = pr_r(${f});`);
        else if (e.t.k === 'char') this.out(`${e.l} = pr_c(${f});`);
        else if (e.t.k === 'str') this.out(`pr_s(${f}, ${e.c}, ${e.most ?? e.t.n});`);
        else this.fail(`${this.shown(e.t)} cannot be read.`, at);
      } while (this.take(','));
      this.need(')');
    }
    if (line) this.out(`pr_ln(${f});`);
    this.io(t.line);
  }
}
