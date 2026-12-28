/**
 * An XSLT processor for the XML & JSON Studio: 1.0 as written, and the parts of 2.0 and 3.0 that
 * stylesheets use (grouping, functions, sequences, regular expressions, several results, modes,
 * text value templates, try/catch, iterate…). It runs instruction by instruction, so the debugger
 * can stop at any line, look at the variables and step on.
 *
 * Not here: schema-aware processing, packages, streaming, accumulators and xsl:evaluate.
 */
import { Document } from 'slimdom';
import {
  attrsOf,
  inOrder,
  isAttr,
  isDocument,
  isElement,
  isTextNode,
  order,
  parentOf,
  type ReadXml,
  readXml,
  rootOf,
  scopeOf,
  stringValue,
  type XAttr,
  type XElement,
  XML_NS,
  XMLNS,
  type XNode,
} from '../dom';
import { RAW_TEXT, serializeXml } from '../serialize';
import { compare } from '../xpath/cast';
import { type Compiled, compile, compileText, convert, type Env, FN, type Impl, instanceOf, parsed, text1, truth, varKey, varKeyText } from '../xpath/eval';
import { DECIMAL_FORMAT, type DecimalFormat, formatInteger, formatNumber } from '../xpath/format';
import { builtin, functionNames, toRegExp } from '../xpath/functions';
import { type Expr, nameOf, parseSequenceType, type SeqType } from '../xpath/parse';
import { Atom, type Atomic, atomize, atomText, type Ctx, describe, err, Fn, type Item, isAtomic, isNode, itemText, lookup, type Scope, XArray, XMap, XPathError } from '../xpath/types';
import { type Pattern, parsePattern } from './pattern';

export const XSL = 'http://www.w3.org/1999/XSL/Transform';

/** A mistake in a stylesheet or its run, with the place in the stylesheet it comes from. */
export class XsltError extends Error {
  constructor(
    message: string,
    readonly code: string,
    /** Which stylesheet, and where in it. */
    readonly file: string,
    readonly offset: number | undefined,
    readonly value?: Item[],
  ) {
    super(message);
    this.name = 'XsltError';
  }
}

export interface Sheet {
  file: string;
  read: ReadXml;
}

interface SortKey {
  run: Compiled | null;
  body: XElement | null;
  order: string;
  type: string;
  lang: string;
  caseOrder: string;
}

interface Template {
  el: XElement;
  match: Pattern[] | null;
  name: string;
  modes: string[];
  priority: number | null;
  /** Later imports win over earlier ones. */
  precedence: number;
  /** Place among all templates, for equal priorities. */
  index: number;
}

interface Rule {
  template: Template;
  pattern: Pattern;
  priority: number;
}

interface Global {
  key: string;
  el: XElement;
  precedence: number;
}

interface UserFunction {
  key: string;
  el: XElement;
  params: XElement[];
  precedence: number;
  /** The body as one expression, where it is nothing but xsl:variable, xsl:choose, xsl:if and xsl:sequence. */
  direct?: Compiled | null;
}

/** A function calling itself as its last act: it runs again with new values and no deeper stack. */
class Again {
  constructor(readonly args: Item[][]) {}
}

interface KeyDef {
  match: Pattern[];
  use: Compiled | null;
  el: XElement;
}

/** What the instructions running now share: carried in the XPath context as its host. */
interface Host {
  current: Item | undefined;
  group?: Item[];
  groupKey?: Item[];
  regex?: string[];
  rule?: { rule: Rule; mode: string } | null;
  mode: string;
  tunnel: Map<string, Item[]>;
  trace: (label: string, items: Item[]) => void;
}

/** A frame of the call stack, for the debugger. */
export interface Frame {
  what: string;
  el: XElement;
  vars: Scope;
  item: Item | undefined;
}

export interface Stop {
  el: XElement;
  file: string;
  offset: number;
  depth: number;
  frames: readonly Frame[];
  vars: Scope;
  item: Item | undefined;
  pos: number;
  size: number;
}

export interface Message {
  text: string;
  file: string;
  offset?: number;
  kind: 'message' | 'trace' | 'warning';
}

export interface Results {
  /** The main result. */
  text: string;
  method: string;
  /** xsl:result-document: file name to text. */
  others: { href: string; text: string; method: string }[];
  messages: Message[];
}

export interface RunOptions {
  /** Values for global parameters, as text. */
  params?: Record<string, string>;
  /** Start with this template instead of matching the document. */
  initialTemplate?: string;
  initialMode?: string;
  /** Reads another document or text by the address in the stylesheet. */
  load?: (href: string, as: 'xml' | 'text' | 'json') => { doc?: XNode; text?: string };
  now?: Date;
}

type Step = Generator<Stop, void, void>;

/** Hands a template's instructions to the driver, so templates that call each other do not fill the JavaScript stack. */
function* later(steps: Step): Step {
  yield { nested: steps } as unknown as Stop;
}

/** Runs instructions one by one: the driver keeps its own stack of what is waiting. */
export class Steps<T = void> {
  private readonly waiting: Generator<Stop, unknown, void>[];
  /** What the first generator gave back, once it is done. */
  value: T | undefined;
  constructor(steps: Generator<Stop, T, void>) {
    this.waiting = [steps];
  }
  /** The next instruction, or null at the end. */
  next(): Stop | null {
    let thrown: { error: unknown } | null = null;
    for (;;) {
      const top = this.waiting[this.waiting.length - 1];
      if (!top) return null;
      try {
        const s = thrown ? top.throw(thrown.error) : top.next();
        thrown = null;
        if (s.done) {
          this.waiting.pop();
          if (this.waiting.length === 0) this.value = s.value as T;
          continue;
        }
        const { nested } = s.value as unknown as { nested?: Step };
        if (!nested) return s.value;
        this.waiting.push(nested);
      } catch (error) {
        this.waiting.pop();
        if (this.waiting.length === 0) throw error;
        thrown = { error };
      }
    }
  }
}

/* ------------------------------------------------------------------ output -- */

/** Where instructions write: into a tree, or into a sequence of items. */
interface Out {
  /** Set for trees: the node new nodes are added to. */
  node?: XNode;
  items?: Item[];
  /** An atomic value came last (values next to each other are separated by a space). */
  atom?: boolean;
}

const YES = new Set(['yes', 'true', '1']);

const DECLARATIONS = new Set(
  'stylesheet transform import include template variable param function key output strip-space preserve-space decimal-format attribute-set namespace-alias character-map output-character mode import-schema accumulator accumulator-rule use-package global-context-item expose accept override package'.split(
    ' ',
  ),
);
const EXPRESSIONS = new Set(['select', 'test', 'use', 'group-by', 'group-adjacent', 'value']);
const AVT = new Set([
  'name',
  'namespace',
  'href',
  'separator',
  'order',
  'lang',
  'data-type',
  'case-order',
  'format',
  'regex',
  'flags',
  'letter-value',
  'grouping-separator',
  'grouping-size',
  'ordinal',
]);

/** Names of the instructions, to tell a wrong name from one of a later version. */
const INSTRUCTIONS = new Set(
  'analyze-string apply-imports apply-templates assert attribute break call-template choose comment copy copy-of document element fallback for-each for-each-group if iterate map map-entry message namespace next-iteration next-match number on-completion on-empty on-non-empty perform-sort processing-instruction result-document sequence sort text try value-of variable param where-populated with-param when otherwise matching-substring non-matching-substring catch'.split(
    ' ',
  ),
);

export class Stylesheet {
  readonly templates: Template[] = [];
  private readonly rules = new Map<string, Rule[]>();
  private readonly named = new Map<string, Template>();
  private readonly globals = new Map<string, Global>();
  private readonly functions = new Map<string, UserFunction>();
  private readonly keys = new Map<string, KeyDef[]>();
  private readonly formats = new Map<string, DecimalFormat>();
  private readonly attributeSets = new Map<string, XElement[]>();
  private readonly modes = new Map<string, string>();
  private readonly aliases = new Map<string, { uri: string; prefix: string }>();
  private readonly strip: { test: string; uri: string; strip: boolean; precedence: number }[] = [];
  readonly output: Record<string, string> = {};
  readonly outputs = new Map<string, Record<string, string>>();
  private readonly cdata = new Set<string>();
  private readonly charMaps = new Map<string, { own: [string, string][]; use: string[] }>();
  /** Which stylesheet each root element came from. */
  private readonly fileOf = new Map<XNode, Sheet>();
  readonly version: number;
  readonly warnings: Message[] = [];
  private precedence = 0;
  private index = 0;

  /**
   * @param load reads xsl:import and xsl:include by their address.
   */
  constructor(
    text: string,
    readonly file = 'stylesheet.xsl',
    private readonly load?: (href: string) => { text: string; file: string },
  ) {
    const root = this.readSheet(text, file);
    this.version = Number(root.getAttribute('version') ?? root.getAttributeNS(XSL, 'version') ?? '1') || 1;
    if (root.namespaceURI !== XSL) {
      // A literal result element as the whole stylesheet: one template for "/".
      if (!root.getAttributeNS(XSL, 'version')) this.fail(root, 'XTSE0150', 'This is not a stylesheet: its root is neither xsl:stylesheet nor an element with xsl:version.');
      const t: Template = { el: root, match: parsePattern('/', this.env(root)), name: '', modes: [''], priority: null, precedence: 0, index: 0 };
      this.templates.push(t);
      this.simplified = root;
    } else {
      if (root.localName !== 'stylesheet' && root.localName !== 'transform') this.fail(root, 'XTSE0010', `This is not a stylesheet: its root is xsl:${root.localName}.`);
      this.module(root, new Set([file]));
    }
    this.sortRules();
  }

  private simplified: XElement | null = null;

  private readSheet(text: string, file: string): XElement {
    let read: ReadXml;
    try {
      read = readXml(text);
    } catch (error) {
      const at = error as { line?: number; column?: number; message: string };
      throw new XsltError(`${file} is not well-formed: ${at.message}`, 'XTSE0165', file, offsetAt(text, at.line, at.column));
    }
    this.fileOf.set(read.doc, { file, read });
    return read.doc.documentElement as XElement;
  }

  sheetOf(el: XNode): Sheet | undefined {
    return this.fileOf.get(rootOf(el));
  }
  placeOf(node: XNode): { file: string; offset: number | undefined } {
    const sheet = this.sheetOf(node);
    return { file: sheet?.file ?? this.file, offset: sheet?.read.at.get(node)?.start };
  }

  fail(node: XNode, code: string, message: string, value?: Item[]): never {
    const { file, offset } = this.placeOf(node);
    throw new XsltError(message, code, file, offset, value);
  }

  /* -------------------------------------------------------------- reading it -- */

  private module(root: XElement, open: ReadonlySet<string>): void {
    const children = root.childNodes.filter(isElement);
    for (const el of children) {
      if (el.namespaceURI !== XSL) continue;
      if (el.localName === 'import') this.include(el, open, true);
    }
    const mine = this.precedence;
    for (const el of children) {
      if (el.namespaceURI !== XSL) continue;
      this.declare(el, mine, open);
    }
  }

  private include(el: XElement, open: ReadonlySet<string>, imported: boolean): void {
    const href = this.need(el, 'href');
    if (!this.load) this.fail(el, 'XTSE0165', `"${href}" cannot be read here.`);
    let got: { text: string; file: string } = { text: '', file: '' };
    try {
      got = this.load(href);
    } catch (error) {
      this.fail(el, 'XTSE0165', `"${href}" cannot be read: ${error instanceof Error ? error.message : ''}`);
    }
    if (open.has(got.file)) this.fail(el, 'XTSE0180', `"${href}" includes itself.`);
    const root = this.readSheet(got.text, got.file);
    if (imported) {
      this.module(root, new Set([...open, got.file]));
      this.precedence++;
    } else {
      const children = root.childNodes.filter(isElement).filter((c) => c.namespaceURI === XSL);
      for (const c of children) if (c.localName === 'import') this.include(c, new Set([...open, got.file]), true);
      for (const c of children) this.declare(c, this.precedence, new Set([...open, got.file]));
    }
  }

  private declare(el: XElement, precedence: number, open: ReadonlySet<string>): void {
    switch (el.localName) {
      case 'import':
        return;
      case 'include':
        this.include(el, open, false);
        return;
      case 'template': {
        const match = el.getAttribute('match');
        const name = el.getAttribute('name');
        if (match === null && name === null) this.fail(el, 'XTSE0500', 'A template needs a match or a name.');
        const t: Template = {
          el,
          match: match === null ? null : this.pattern(match, el),
          name: name ? this.qname(name, el) : '',
          modes: (el.getAttribute('mode') ?? '')
            .trim()
            .split(/\s+/)
            .map((m) => this.modeName(m, el)),
          priority: el.getAttribute('priority') === null ? null : Number(el.getAttribute('priority')),
          precedence,
          index: this.index++,
        };
        this.templates.push(t);
        if (t.name) {
          const old = this.named.get(t.name);
          if (old && old.precedence === precedence) this.fail(el, 'XTSE0660', `There are two templates called "${name}".`);
          if (!old || old.precedence < precedence) this.named.set(t.name, t);
        }
        return;
      }
      case 'variable':
      case 'param': {
        const key = this.qname(this.need(el, 'name'), el);
        const old = this.globals.get(key);
        if (old && old.precedence === precedence) this.fail(el, 'XTSE0630', `There are two global variables called $${el.getAttribute('name')}.`);
        if (!old || old.precedence < precedence) this.globals.set(key, { key, el, precedence });
        return;
      }
      case 'function': {
        const params = el.childNodes.filter(isElement).filter((c) => c.namespaceURI === XSL && c.localName === 'param');
        const key = `${this.qname(this.need(el, 'name'), el)}#${params.length}`;
        const old = this.functions.get(key);
        if (!old || old.precedence <= precedence) this.functions.set(key, { key, el, params, precedence });
        return;
      }
      case 'key': {
        const key = this.qname(this.need(el, 'name'), el);
        const use = el.getAttribute('use');
        const list = this.keys.get(key) ?? [];
        list.push({ match: this.pattern(this.need(el, 'match'), el), use: use === null ? null : this.expr(use, el), el });
        this.keys.set(key, list);
        return;
      }
      case 'output': {
        const name = el.getAttribute('name');
        const into = name ? (this.outputs.get(this.qname(name, el)) ?? {}) : this.output;
        for (const a of attrsOf(el)) {
          if (a.name === 'cdata-section-elements') for (const q of a.value.trim().split(/\s+/)) this.cdata.add(this.expanded(q, el, true));
          else if (a.name === 'use-character-maps') into[a.name] = `${into[a.name] ?? ''} ${this.mapNames(a.value, el)}`.trim();
          else into[a.name] = a.value;
        }
        if (name) this.outputs.set(this.qname(name, el), into);
        return;
      }
      case 'strip-space':
      case 'preserve-space':
        for (const t of this.need(el, 'elements').trim().split(/\s+/)) {
          const n = nameOf(t);
          this.strip.push({
            test: n.local,
            uri: n.prefix === '*' ? '*' : n.prefix ? (this.ns(el)(n.prefix) ?? '') : n.local === '*' ? '*' : this.defaultNs(el),
            strip: el.localName === 'strip-space',
            precedence,
          });
        }
        return;
      case 'decimal-format': {
        const f: DecimalFormat = { ...DECIMAL_FORMAT };
        const map: Record<string, keyof DecimalFormat> = {
          'decimal-separator': 'decimal',
          'grouping-separator': 'grouping',
          percent: 'percent',
          'per-mille': 'perMille',
          'zero-digit': 'zero',
          digit: 'digit',
          'pattern-separator': 'pattern',
          'minus-sign': 'minus',
          'exponent-separator': 'exponent',
          infinity: 'infinity',
          NaN: 'nan',
        };
        for (const a of attrsOf(el)) if (map[a.name]) f[map[a.name]] = a.value;
        const name = el.getAttribute('name');
        this.formats.set(name ? this.qname(name, el) : '', f);
        return;
      }
      case 'attribute-set': {
        const key = this.qname(this.need(el, 'name'), el);
        this.attributeSets.set(key, [...(this.attributeSets.get(key) ?? []), el]);
        return;
      }
      case 'namespace-alias': {
        const pick = (p: string) => (p === '#default' ? '' : p);
        const from = pick(this.need(el, 'stylesheet-prefix'));
        const to = pick(this.need(el, 'result-prefix'));
        const scope = scopeOf(el);
        this.aliases.set(scope.get(from) ?? '', { uri: scope.get(to) ?? '', prefix: to });
        return;
      }
      case 'character-map': {
        const own = el.childNodes.filter((n): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === 'output-character');
        this.charMaps.set(this.qname(this.need(el, 'name'), el), {
          own: own.map((o) => [this.need(o, 'character'), o.getAttribute('string') ?? '']),
          use: this.mapNames(el.getAttribute('use-character-maps') ?? '', el)
            .split(' ')
            .filter(Boolean),
        });
        return;
      }
      case 'mode':
        this.modes.set(this.modeName(el.getAttribute('name') ?? '', el), el.getAttribute('on-no-match') ?? 'text-only-copy');
        return;
      case 'import-schema':
      case 'accumulator':
      case 'use-package':
      case 'global-context-item':
        this.warnings.push({ kind: 'warning', text: `xsl:${el.localName} is not supported here and has no effect.`, ...this.placeOf(el) });
        return;
      default:
        if (this.versionAt(el) <= 3)
          this.fail(el, 'XTSE0010', INSTRUCTIONS.has(el.localName) ? `xsl:${el.localName} cannot stand directly in the stylesheet: it belongs inside a template.` : `There is no xsl:${el.localName}.`);
    }
  }

  private sortRules(): void {
    for (const template of this.templates) {
      if (!template.match) continue;
      for (const pattern of template.match) {
        const rule: Rule = { template, pattern, priority: template.priority ?? pattern.priority };
        for (const mode of template.modes) this.rules.set(mode, [...(this.rules.get(mode) ?? []), rule]);
      }
    }
    for (const list of this.rules.values()) list.sort((a, b) => b.template.precedence - a.template.precedence || b.priority - a.priority || b.template.index - a.template.index);
  }

  /* ----------------------------------------------------------- names and text -- */

  private readonly scopes = new WeakMap<XElement, Map<string, string>>();
  private ns(el: XElement): (prefix: string) => string | undefined {
    let scope = this.scopes.get(el);
    if (!scope) {
      scope = scopeOf(el);
      this.scopes.set(el, scope);
    }
    const s = scope;
    return (prefix) => s.get(prefix);
  }
  private near(el: XElement, name: string): string | null {
    for (let n: XNode | null = el; n && isElement(n); n = n.parentNode) {
      const v = n.namespaceURI === XSL ? n.getAttribute(name) : n.getAttributeNS(XSL, name);
      if (v !== null) return v;
    }
    return null;
  }
  private defaultNs(el: XElement): string {
    return this.near(el, 'xpath-default-namespace') ?? '';
  }
  versionAt(el: XElement): number {
    return Number(this.near(el, 'version')) || this.version;
  }
  private readonly envs = new WeakMap<XElement, Env>();
  env(el: XElement): Env {
    let env = this.envs.get(el);
    if (!env) {
      env = { compat: this.versionAt(el) < 2, ns: this.ns(el), elementNs: this.defaultNs(el), functions: (uri, local, arity) => this.find(uri, local, arity) };
      this.envs.set(el, env);
    }
    return env;
  }
  private expanded(name: string, el: XElement, elementName = false): string {
    const q = nameOf(name.trim());
    const uri = q.uri ?? (q.prefix ? this.ns(el)(q.prefix) : elementName ? (this.ns(el)('') ?? '') : '');
    if (uri === undefined) this.fail(el, 'XTSE0280', `The prefix "${q.prefix}" is not declared.`);
    return `{${uri}}${q.local}`;
  }
  private qname(name: string, el: XElement): string {
    const q = nameOf(name.trim());
    if (q.prefix && this.ns(el)(q.prefix) === undefined) this.fail(el, 'XTSE0280', `The prefix "${q.prefix}" is not declared.`);
    return varKey(q, { ns: this.ns(el) });
  }
  private modeName(mode: string, el: XElement): string {
    if (mode === '' || mode === '#default' || mode === '#unnamed') return '';
    return mode.startsWith('#') ? mode : this.qname(mode, el);
  }
  private need(el: XElement, name: string): string {
    const v = el.getAttribute(name);
    return v ?? this.fail(el, 'XTSE0010', `<${el.nodeName}> needs the attribute "${name}".`);
  }

  /** Runs `work`, saying where in the stylesheet an XPath mistake came from. */
  at<T>(node: XNode, work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof XPathError) {
        const said = isAttr(node) ? ` (in ${node.name}="${node.value}")` : '';
        return this.fail(node, error.code, `${error.message}${said}`);
      }
      if (error instanceof RangeError && /call stack/i.test(error.message)) return this.fail(node, 'XTDE0560', 'The templates call each other without end.');
      throw error;
    }
  }

  private readonly exprs = new WeakMap<XElement, Map<string, Compiled>>();
  expr(source: string, el: XElement): Compiled {
    let own = this.exprs.get(el);
    if (!own) {
      own = new Map();
      this.exprs.set(el, own);
    }
    let run = own.get(source);
    if (!run) {
      const holder = [...el.attributes].find((a) => a.value === source || a.value.includes(source)) ?? el;
      const compiled = this.at(holder, () => compileText(source, this.env(el)));
      run = (c) => this.at(holder, () => compiled(c));
      own.set(source, run);
    }
    return run;
  }
  /** Every expression and pattern read once, to find mistakes before anything runs. */
  checkExpressions(): XsltError[] {
    const out: XsltError[] = [];
    const attempt = (work: () => void) => {
      try {
        work();
      } catch (error) {
        if (error instanceof XsltError) out.push(error);
        else throw error;
      }
    };
    const walk = (n: XNode): void => {
      if (isElement(n)) {
        const own = n.namespaceURI === XSL;
        if (own && !DECLARATIONS.has(n.localName) && !INSTRUCTIONS.has(n.localName) && this.versionAt(n) <= 3) attempt(() => this.fail(n, 'XTSE0010', `There is no xsl:${n.localName}.`));
        for (const a of attrsOf(n)) {
          if (own && EXPRESSIONS.has(a.name)) attempt(() => this.at(a, () => compileText(a.value, { ...this.env(n), strict: true })));
          else if (own && (a.name === 'match' || (n.localName === 'number' && (a.name === 'count' || a.name === 'from')) || a.name === 'group-starting-with' || a.name === 'group-ending-with'))
            attempt(() => this.pattern(a.value, n));
          else if (a.value.includes('{') && (!own || AVT.has(a.name))) attempt(() => this.parts(a.value, a, n));
        }
        if (own && n.localName === 'call-template') {
          const name = n.getAttribute('name');
          if (name) attempt(() => void (this.named.has(this.qname(name, n)) || this.fail(n, 'XTSE0650', `There is no template called "${name}".`)));
        }
      }
      n.childNodes.forEach(walk);
    };
    for (const root of this.fileOf.keys()) walk(root);
    return out;
  }

  /** A function's body as an expression, or null where it has instructions that build nodes. */
  directBody(f: UserFunction): Compiled | null {
    if (f.direct === undefined) f.direct = this.direct(f.el, f, f.params.length);
    return f.direct;
  }
  private direct(parent: XElement, f: UserFunction, skip = 0): Compiled | null {
    const list = parent.childNodes.filter((n) => !(isTextNode(n) && stringValue(n).trim() === '') && n.nodeType !== 8 && n.nodeType !== 7).slice(skip);
    if (list.length === 0) return () => [];
    const last = list.pop() as XNode;
    if (!isElement(last) || last.namespaceURI !== XSL) return null;
    const set: { key: string; el: XElement; run: Compiled }[] = [];
    for (const v of list) {
      const select = isElement(v) && v.namespaceURI === XSL && v.localName === 'variable' ? v.getAttribute('select') : null;
      if (select === null) return null;
      const el = v as XElement;
      set.push({ key: this.qname(this.need(el, 'name'), el), el, run: this.expr(select, el) });
    }
    const condition = (el: XElement) => this.expr(this.need(el, 'test'), el);
    let result: Compiled | null = null;
    const select = last.getAttribute('select');
    if (last.localName === 'sequence' && select !== null) result = this.lastAct(select, last, f);
    else if (last.localName === 'if') {
      const [test, then] = [condition(last), this.direct(last, f)];
      result = then && ((c) => (truth(test(c)) ? then(c) : []));
    } else if (last.localName === 'choose') {
      const arms: { test: Compiled | null; run: Compiled }[] = [];
      for (const w of last.childNodes.filter(isElement)) {
        const run = this.direct(w, f);
        if (!run) return null;
        arms.push({ test: w.localName === 'when' ? condition(w) : null, run });
      }
      result = (c) => arms.find((a) => !a.test || truth(a.test(c)))?.run(c) ?? [];
    }
    if (!result || set.length === 0) return result;
    const then = result;
    return (c) => {
      let { vars } = c;
      const { run } = c.host as { run: Run };
      for (const v of set) {
        const at = { ...c, vars };
        vars = { name: v.key, value: run.typed(v.el, v.run(at), at), up: vars };
      }
      return then({ ...c, vars });
    };
  }
  /** An expression whose value is the function's own: a call to itself there is a loop. */
  private lastAct(source: string, el: XElement, f: UserFunction): Compiled {
    const env = this.env(el);
    const holder = el.attributes.find((a) => a.name === 'select') ?? el;
    const go = (e: Expr): Compiled => {
      if (e.t === 'if') {
        const [test, a, b] = [compile(e.c, env), go(e.a), go(e.b)];
        return (c) => (truth(test(c)) ? a(c) : b(c));
      }
      if (e.t === 'let') {
        const inner = go(e.ret);
        const binds = e.binds.map((b) => ({ name: varKeyText(b.name, env), run: compile(b.expr, env) }));
        return (c) => {
          let { vars } = c;
          for (const b of binds) vars = { name: b.name, value: b.run({ ...c, vars }), up: vars };
          return inner({ ...c, vars });
        };
      }
      if (
        e.t === 'call' &&
        e.args.length === f.params.length &&
        !e.args.some((a) => a.t === 'hole') &&
        `${this.qname(e.name.uri === undefined && e.name.prefix ? `${e.name.prefix}:${e.name.local}` : e.name.local, el)}#${e.args.length}` === f.key
      ) {
        const args = e.args.map((a) => compile(a, env));
        return (c) => [new Again(args.map((a) => a(c))) as unknown as Item];
      }
      return compile(e, env);
    };
    const run = this.at(holder, () => go(parsed(source, env.compat)));
    return (c) => this.at(holder, () => run(c));
  }

  private pattern(source: string, el: XElement): Pattern[] {
    return this.at(el, () => parsePattern(source, this.env(el)));
  }

  private readonly templatesOfText = new WeakMap<XNode, (string | Compiled)[]>();
  /** An attribute value template (or, for text nodes, a text value template). */
  private parts(source: string, holder: XNode, el: XElement): (string | Compiled)[] {
    let parts = this.templatesOfText.get(holder);
    if (parts) return parts;
    parts = [];
    let text = '';
    let i = 0;
    while (i < source.length) {
      const c = source[i];
      if ((c === '{' || c === '}') && source[i + 1] === c) {
        text += c;
        i += 2;
      } else if (c === '{') {
        if (text) parts.push(text);
        text = '';
        let j = i + 1;
        let depth = 1;
        for (; j < source.length; j++) {
          const d = source[j];
          if (d === '"' || d === "'") {
            const end = source.indexOf(d, j + 1);
            if (end < 0) break;
            j = end;
          } else if (d === '{') depth++;
          else if (d === '}' && --depth === 0) break;
        }
        if (depth > 0 || j >= source.length) this.fail(el, 'XTSE0350', `"${source}" has a "{" that is not closed.`);
        const inner = source.slice(i + 1, j);
        if (inner.replace(/\(:[\s\S]*?:\)/g, '').trim() !== '') parts.push(this.expr(inner, el));
        i = j + 1;
      } else if (c === '}') {
        this.fail(el, 'XTSE0370', `"${source}" has a "}" with no "{" before it; write "}}" for the character itself.`);
      } else {
        text += c;
        i++;
      }
    }
    if (text) parts.push(text);
    this.templatesOfText.set(holder, parts);
    return parts;
  }

  /** Functions stylesheets add to XPath: their own, XSLT's, and EXSLT's node-set. */
  private find(uri: string, local: string, arity: number): Impl | undefined {
    const own = this.functions.get(`${uri ? `{${uri}}` : ''}${local}#${arity}`);
    if (own) return (args, c) => (c.host as { run: Run }).run.callFunction(own, args, c);
    if (uri === FN) {
      const f = XSLT_FUNCTIONS[local];
      if (f && arity >= f.min && arity <= f.max) return f.impl;
      if (local === 'format-number') return (args, c, env) => [formatNumber(numberOf(args[0], c), text1(args[1], c), (c.host as { run: Run }).run.sheet.format(args[2] ? text1(args[2], c) : '', env))];
    }
    if (local === 'node-set' && (uri === 'http://exslt.org/common' || uri === 'urn:schemas-microsoft-com:xslt' || uri === 'http://xml.apache.org/xalan') && arity === 1) return ([v]) => v;
    if (local === 'object-type' && uri === 'http://exslt.org/common' && arity === 1) return ([v]) => [v.every(isNode) ? 'node-set' : typeof v[0]];
    return builtin(uri, local, arity);
  }
  format(name: string, env: Env): DecimalFormat {
    if (!name) return this.formats.get('') ?? DECIMAL_FORMAT;
    return this.formats.get(varKey(nameOf(name), env)) ?? err('FODF1280', `There is no decimal format "${name}".`);
  }

  knows(uri: string, local: string): boolean {
    for (let n = 0; n < 8; n++) if (this.find(uri, local, n)) return true;
    return false;
  }

  /** Blank text nodes a source document loses by xsl:strip-space. */
  stripped(doc: XNode): void {
    if (!this.strip.length) return;
    const verdict = (el: XElement): boolean => {
      let best: { score: number; strip: boolean } | null = null;
      this.strip.forEach((s, i) => {
        if (s.test !== '*' && s.test !== el.localName) return;
        if (s.uri !== '*' && s.uri !== (el.namespaceURI ?? '')) return;
        const score = s.precedence * 1000 + (s.test === '*' ? (s.uri === '*' ? 0 : 1) : 2) * 100 + i / 1000;
        if (!best || score > best.score) best = { score, strip: s.strip };
      });
      return (best as { strip: boolean } | null)?.strip ?? false;
    };
    const walk = (n: XNode, keep: boolean) => {
      let own = keep;
      if (isElement(n)) {
        const space = n.getAttributeNS(XML_NS, 'space');
        if (space) own = space === 'preserve';
      }
      const strip = isElement(n) && !own && verdict(n);
      for (const c of [...n.childNodes]) {
        if (strip && isTextNode(c) && /^[ \t\r\n]*$/.test(stringValue(c))) n.removeChild(c);
        else walk(c, own);
      }
    };
    walk(doc, false);
  }

  /* ------------------------------------------------------- what a run looks up -- */

  template(name: string): Template | undefined {
    return this.named.get(name);
  }
  rulesFor(mode: string): Rule[] {
    const list = this.rules.get(mode) ?? [];
    const all = this.rules.get('#all');
    if (!all) return list;
    return [...list, ...all].sort((a, b) => b.template.precedence - a.template.precedence || b.priority - a.priority || b.template.index - a.template.index);
  }
  noMatch(mode: string): string {
    return this.modes.get(mode) ?? 'text-only-copy';
  }
  keyDefs(name: string): KeyDef[] | undefined {
    return this.keys.get(name);
  }
  globalList(): Global[] {
    return [...this.globals.values()];
  }
  global(key: string): Global | undefined {
    return this.globals.get(key);
  }
  attributeSet(name: string): XElement[] | undefined {
    return this.attributeSets.get(name);
  }
  get cdataNames(): ReadonlySet<string> {
    return this.cdata;
  }
  mapNames(names: string, el: XElement): string {
    return names
      .split(/\s+/)
      .filter(Boolean)
      .map((q) => this.qname(q, el))
      .join(' ');
  }
  /** The characters to write as other text, from the character maps an output names. */
  characters(names: string | undefined): ReadonlyMap<string, string> | undefined {
    if (!names) return undefined;
    const out = new Map<string, string>();
    const seen = new Set<string>();
    const take = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      const map = this.charMaps.get(name);
      if (!map) throw new XsltError(`There is no xsl:character-map called "${name}".`, 'XTSE1590', this.file, undefined);
      map.use.forEach(take);
      for (const [c, text] of map.own) out.set(c, text);
    };
    names.split(' ').forEach(take);
    return out;
  }
  get whole(): XElement | null {
    return this.simplified;
  }

  /* --------------------------------------------------------- shared with a run -- */

  avt(source: string, holder: XNode, el: XElement, c: Ctx): string {
    if (!source.includes('{') && !source.includes('}')) return source;
    return this.parts(source, holder, el)
      .map((p) => (typeof p === 'string' ? p : joined(p(c), ' ', c)))
      .join('');
  }
  attr(el: XElement, name: string, c: Ctx): string | null {
    const a = el.getAttributeNode(name);
    return a ? this.avt(a.value, a, el, c) : null;
  }
  expandsText(el: XElement): boolean {
    return YES.has(this.near(el, 'expand-text') ?? 'no');
  }
  textParts(node: XNode, el: XElement): (string | Compiled)[] {
    return this.parts(stringValue(node), node, el);
  }
  key(name: string, el: XElement): string {
    return this.qname(name, el);
  }
  mode(name: string, el: XElement): string {
    return this.modeName(name, el);
  }
  nameIn(name: string, el: XElement, elementName: boolean): { uri: string; prefix: string; local: string } {
    const q = nameOf(name);
    if (q.uri !== undefined) return { uri: q.uri, prefix: '', local: q.local };
    const uri = q.prefix ? this.ns(el)(q.prefix) : elementName ? (this.ns(el)('') ?? '') : '';
    if (uri === undefined) this.fail(el, 'XTDE0830', `The prefix "${q.prefix}" is not declared.`);
    return { uri, prefix: q.prefix, local: q.local };
  }
  alias(uri: string): { uri: string; prefix: string } | undefined {
    return this.aliases.get(uri);
  }
  /** Prefixes the result does not need (exclude-result-prefixes and extension prefixes). */
  private readonly excludedAt = new WeakMap<XElement, Set<string>>();
  excluded(el: XElement): Set<string> {
    let out = this.excludedAt.get(el);
    if (out) return out;
    out = new Set([XSL]);
    for (let n: XNode | null = el; n && isElement(n); n = n.parentNode) {
      for (const name of ['exclude-result-prefixes', 'extension-element-prefixes']) {
        const v = n.namespaceURI === XSL ? n.getAttribute(name) : n.getAttributeNS(XSL, name);
        for (const p of v?.trim().split(/\s+/) ?? []) {
          if (p === '#all') for (const uri of scopeOf(n).values()) out.add(uri);
          else out.add(this.ns(n)(p === '#default' ? '' : p) ?? '');
        }
      }
    }
    this.excludedAt.set(el, out);
    return out;
  }

  /** The names in scope for the studio's completion: templates, functions, keys, modes. */
  summary(): { templates: string[]; functions: string[]; variables: string[]; modes: string[] } {
    return { templates: [...this.named.keys()], functions: [...this.functions.keys()], variables: [...this.globals.keys()], modes: [...this.rules.keys()].filter(Boolean) };
  }
}

const offsetAt = (text: string, line?: number, column?: number): number | undefined => {
  if (!line) return undefined;
  let at = 0;
  for (let i = 1; i < line; i++) at = text.indexOf('\n', at) + 1;
  return at + (column ?? 1) - 1;
};

const numberOf = (items: Item[], c: Ctx): number => {
  const a = atomize(items)[0];
  if (a === undefined) return Number.NaN;
  return typeof a === 'number' ? a : typeof a === 'object' && (a.type === 'integer' || a.type === 'decimal') ? a.value : Number(atomText(a, c.compat).trim() || Number.NaN);
};

/** The text of a sequence: its first item in 1.0, all of them with a separator since 2.0. */
function joined(items: Item[], separator: string, c: Ctx): string {
  if (c.compat) return items.length ? itemText(items[0], true) : '';
  return atomize(items)
    .map((a) => atomText(a))
    .join(separator);
}

const hostOf = (c: Ctx): Host & { run: Run } => c.host ?? err('XTDE1360', 'This function only works inside a stylesheet.');

const XSLT_FUNCTIONS: Record<string, { min: number; max: number; impl: Impl }> = {
  current: { min: 0, max: 0, impl: (_a, c) => (hostOf(c).current === undefined ? [] : [hostOf(c).current as Item]) },
  key: { min: 2, max: 3, impl: (args, c, env) => hostOf(c).run.lookupKey(text1(args[0], c), args[1], args[2], c, env) },
  document: {
    min: 1,
    max: 2,
    impl: ([v], c) =>
      inOrder(
        (v.every(isNode) ? v.map((n) => itemText(n)) : [text1(v, c)]).map((href) => {
          if (href === '') return hostOf(c).run.sheet.whole ?? rootOf(hostOf(c).run.sheet.templates[0].el);
          return hostOf(c).run.document(href);
        }),
      ),
  },
  doc: { min: 1, max: 1, impl: ([v], c) => (v.length ? [hostOf(c).run.document(text1(v, c))] : []) },
  'current-group': { min: 0, max: 0, impl: (_a, c) => hostOf(c).group ?? [] },
  'current-grouping-key': { min: 0, max: 0, impl: (_a, c) => hostOf(c).groupKey ?? [] },
  'regex-group': { min: 1, max: 1, impl: ([n], c) => [hostOf(c).regex?.[numberOf(n, c)] ?? ''] },
  'generate-id': {
    min: 0,
    max: 1,
    impl: (args, c) => {
      const [n] = args.length ? args[0] : c.item === undefined ? [] : [c.item];
      return [n === undefined ? '' : isNode(n) ? `d${order(n).toString(36)}` : err('XPTY0004', 'generate-id() takes a node.')];
    },
  },
  'system-property': {
    min: 1,
    max: 1,
    impl: ([v], c) => {
      const said: Record<string, string> = {
        version: c.compat ? '1.0' : '3.0',
        vendor: 'Benchtop',
        'vendor-url': 'https://github.com/asrivastava-curatorial-ws/benchtop',
        'product-name': 'Benchtop',
        'product-version': '5',
        'is-schema-aware': 'no',
        'supports-serialization': 'yes',
        'supports-backwards-compatibility': 'yes',
      };
      const local = text1(v, c).replace(/^.*:/, '');
      return [c.compat && local === 'version' ? 1 : (said[local] ?? '')];
    },
  },
  'function-available': {
    min: 1,
    max: 2,
    impl: ([v], c, env) => {
      const q = nameOf(text1(v, c));
      return [hostOf(c).run.sheet.knows(q.prefix ? (env.ns(q.prefix) ?? '') : FN, q.local)];
    },
  },
  'element-available': {
    min: 1,
    max: 1,
    impl: ([v], c, env) => {
      const q = nameOf(text1(v, c));
      return [(q.prefix ? env.ns(q.prefix) : env.ns('')) === XSL && INSTRUCTIONS.has(q.local)];
    },
  },
  'unparsed-entity-uri': { min: 1, max: 2, impl: () => [''] },
  'copy-of': {
    min: 0,
    max: 1,
    impl: (args, c) => {
      const run = hostOf(c).run;
      return (args.length ? args[0] : c.item === undefined ? [] : [c.item]).map((i) => (isNode(i) ? run.copy(i) : i));
    },
  },
  'current-output-uri': { min: 0, max: 0, impl: () => [] },
};

/* --------------------------------------------------------------------- running -- */

const BREAK = Symbol('break');
const NEXT = Symbol('next');

/** One run of a stylesheet over a document. */
export class Run {
  readonly messages: Message[] = [];
  readonly others: { href: string; text: string; method: string }[] = [];
  readonly frames: Frame[] = [];
  /** The main result as far as it has got. */
  readonly result: XNode;
  private readonly made = new Document();
  private readonly globals = new Map<string, Item[]>();
  private readonly making = new Set<string>();
  private readonly keyIndex = new Map<string, Map<XNode, Map<string, XNode[]>>>();
  private readonly docs = new Map<string, XNode>();
  private readonly now: Date;
  private steps = 0;
  /** When functions that loop are stopped. */
  until = Number.POSITIVE_INFINITY;
  private outputUsed: Record<string, string> = {};
  /** What xsl:next-iteration passes on. */
  private handed: Map<string, Item[]> | null = null;

  constructor(
    readonly sheet: Stylesheet,
    private readonly source: XNode | null,
    private readonly options: RunOptions = {},
  ) {
    this.now = options.now ?? new Date();
    this.result = this.made.createDocumentFragment();
    this.globalScope = this.lazyGlobals();
    if (source) sheet.stripped(source);
  }

  /** Every instruction it runs, one at a time. */
  *go(): Step {
    const { sheet, options } = this;
    const out: Out = { node: this.result };
    const c = this.context(this.source ?? undefined, 1, 1, null, this.host(''));
    if (sheet.whole) yield* this.literal(sheet.whole, c, out);
    else if (options.initialTemplate) {
      const t = sheet.template(options.initialTemplate) ?? sheet.template(`{${XSL}}${options.initialTemplate}`);
      if (!t) throw new XsltError(`There is no template called "${options.initialTemplate}".`, 'XTDE0040', sheet.file, undefined);
      yield* this.runTemplate(t, null, c, out, new Map(), `template ${options.initialTemplate}`);
    } else if (this.source) yield* this.apply([this.source], options.initialMode ?? '', c, out, new Map(), null);
    else {
      const t = sheet.template(`{${XSL}}initial-template`);
      if (!t) throw new XsltError('Choose an XML document to transform.', 'XTDE0040', sheet.file, undefined);
      yield* this.runTemplate(t, null, c, out, new Map(), 'template xsl:initial-template');
    }
  }

  /** Runs to the end without stopping. */
  finish(limit = Number.POSITIVE_INFINITY): Results {
    const until = Date.now() + limit;
    this.until = Date.now() + Math.min(limit, 60_000);
    const steps = new Steps(this.go());
    for (let n = 0; steps.next(); n++) {
      if ((n & 1023) === 0 && Date.now() > until) throw new XsltError('It ran longer than its time limit; the templates may call each other without end.', 'XTDE0000', this.sheet.file, undefined);
    }
    return this.results();
  }

  results(): Results {
    const { text, method } = this.write(this.result, { ...this.sheet.output, ...this.outputUsed });
    return { text, method, others: this.others, messages: [...this.sheet.warnings, ...this.messages] };
  }

  private write(node: XNode, output: Record<string, string>): { text: string; method: string } {
    const first = node.childNodes.find((n) => isElement(n));
    const early = node.childNodes.slice(0, first ? node.childNodes.indexOf(first) : 0).some((n) => isTextNode(n) && stringValue(n).trim() !== '');
    const guess = first && isElement(first) && first.localName.toLowerCase() === 'html' && !early ? (first.namespaceURI ? 'xhtml' : 'html') : 'xml';
    const method: string = output.method ?? guess;
    if (method !== 'xml' && method !== 'html' && method !== 'xhtml' && method !== 'text') {
      if (method.replace(/^.*:/, '') === 'json') return { text: stringValue(node), method: 'json' };
      throw new XsltError(`There is no output method "${method}".`, 'XTSE1570', this.sheet.file, undefined);
    }
    const text = serializeXml(node, {
      method,
      indent: output.indent !== undefined ? YES.has(output.indent) : method === 'html',
      omitDeclaration: YES.has(output['omit-xml-declaration'] ?? 'no'),
      standalone: output.standalone,
      encoding: output.encoding,
      version: output.version && method !== 'html' ? output.version : undefined,
      doctypePublic: output['doctype-public'],
      doctypeSystem: output['doctype-system'],
      cdata: this.sheet.cdataNames,
      characters: this.sheet.characters(output['use-character-maps']),
      noMeta: ['no', 'false', '0'].includes(output['include-content-type'] ?? ''),
    });
    return { text, method };
  }

  private host(mode: string, more: Partial<Host> = {}): Host {
    const host = {
      current: undefined,
      mode,
      tunnel: new Map<string, Item[]>(),
      trace: (label: string, items: Item[]) => this.messages.push({ kind: 'trace', text: `${label ? `${label}: ` : ''}${items.map(describe).join(', ')}`, file: this.sheet.file }),
      run: this,
      ...more,
    };
    return host;
  }
  private context(item: Item | undefined, pos: number, size: number, vars: Scope, host: Host): Ctx {
    return { item, pos, size, vars, host: { ...host, current: item }, compat: this.sheet.version < 2, now: this.now, load: this.options.load };
  }
  /** The context as an instruction sees it: 1.0 rules where the stylesheet says 1.0, and globals in reach. */
  private seen(el: XElement, c: Ctx): Ctx {
    const compat = this.sheet.versionAt(el) < 2;
    return compat === c.compat ? c : { ...c, compat };
  }

  document(href: string): XNode {
    let doc = this.docs.get(href);
    if (!doc) {
      if (!this.options.load) return err('FODC0002', `"${href}" cannot be read here.`);
      doc = this.options.load(href, 'xml').doc ?? err('FODC0002', `"${href}" is not an XML document.`);
      this.sheet.stripped(doc);
      this.docs.set(href, doc);
    }
    return doc;
  }

  lookupKey(name: string, values: Item[], top: Item[] | undefined, c: Ctx, env: Env): Item[] {
    const id = varKey(nameOf(name), env);
    const defs = this.sheet.keyDefs(id) ?? err('XTDE1260', `There is no xsl:key called "${name}".`);
    const from = top?.[0] ?? c.item;
    if (!isNode(from)) return err('XTDE1270', 'key() needs a document to look in.');
    const root = rootOf(from);
    let byRoot = this.keyIndex.get(id);
    if (!byRoot) {
      byRoot = new Map();
      this.keyIndex.set(id, byRoot);
    }
    let index = byRoot.get(root);
    if (!index) {
      index = new Map();
      byRoot.set(root, index);
      const into = index;
      const visit = (n: XNode) => {
        for (const d of defs) {
          if (!d.match.some((p) => p.test(n, this.context(n, 1, 1, null, this.host(''))))) continue;
          const kc = this.context(n, 1, 1, null, this.host(''));
          const items = d.use ? d.use(kc) : drain(this.sequence(d.el, kc));
          for (const v of new Set(atomize(items).map((a) => atomText(a, c.compat)))) into.set(v, [...(into.get(v) ?? []), n]);
        }
        if (isElement(n)) attrsOf(n).forEach(visit);
        n.childNodes.forEach(visit);
      };
      visit(root);
    }
    const found = index;
    const nodes = inOrder(atomize(values).flatMap((v) => found.get(atomText(v, c.compat)) ?? []));
    return top?.[0] && isNode(top[0]) && !isDocument(top[0]) ? nodes.filter((n) => under(n, top[0] as XNode)) : nodes;
  }

  /* ------------------------------------------------------------- variables -- */

  global(key: string): Item[] | undefined {
    const have = this.globals.get(key);
    if (have) return have;
    const g = this.sheet.global(key);
    if (!g) return undefined;
    if (this.making.has(key)) this.sheet.fail(g.el, 'XTDE0640', `$${g.el.getAttribute('name')} depends on itself.`);
    this.making.add(key);
    const given = g.el.localName === 'param' ? this.options.params?.[g.el.getAttribute('name') ?? ''] : undefined;
    const c = this.context(this.source ?? undefined, 1, 1, this.globalScope, this.host(''));
    const v = given !== undefined ? this.typed(g.el, [new Atom('untyped', given)], c) : drain(this.valueOf(g.el, c));
    this.globals.set(key, v);
    this.making.delete(key);
    return v;
  }
  /** A scope whose lookups fall through to the globals. */
  private readonly globalScope: Scope;
  private lazyGlobals(): Scope {
    const run = this;
    let chain: Scope = null;
    for (const g of this.sheet.globalList()) {
      chain = {
        name: g.key,
        get value() {
          return run.global(g.key) ?? [];
        },
        up: chain,
      } as NonNullable<Scope>;
    }
    return chain;
  }

  typed(el: XElement, items: Item[], c: Ctx): Item[] {
    const as = el.getAttribute('as');
    if (as === null) return items;
    const type = this.type(as, el);
    return this.sheet.at(el, () => convert(items, type, { ...this.sheet.env(el), compat: c.compat }, el.getAttribute('name') ? `$${el.getAttribute('name')}` : `The result of ${el.nodeName}`));
  }
  private type(as: string, el: XElement): SeqType {
    return this.sheet.at(el, () => parseSequenceType(as));
  }

  /** The value of an xsl:variable, xsl:param or xsl:with-param. */
  private *valueOf(el: XElement, c0: Ctx): Generator<Stop, Item[], void> {
    const c = this.seen(el, c0);
    const select = el.getAttribute('select');
    if (select !== null) return this.typed(el, this.sheet.expr(select, el)(c), c);
    const as = el.getAttribute('as');
    if (as === null) {
      if (!el.childNodes.some((n) => this.counts(n))) return [''];
      const node = this.made.createDocumentFragment();
      yield* this.body(el, c, { node });
      return [node];
    }
    const items: Item[] = [];
    yield* this.body(el, c, { items });
    return this.typed(el, items, c);
  }
  private *sequence(el: XElement, c: Ctx): Generator<Stop, Item[], void> {
    const items: Item[] = [];
    yield* this.body(el, c, { items });
    return items;
  }

  callFunction(f: UserFunction, args: Item[][], c: Ctx): Item[] {
    const { el } = f;
    const scope = (given: Item[][]): Scope => {
      let vars: Scope = this.globalScope;
      f.params.forEach((p, i) => {
        vars = { name: this.sheet.key(p.getAttribute('name') ?? '', p), value: this.typed(p, given[i], c), up: vars };
      });
      return vars;
    };
    let vars = scope(args);
    let inner = this.context(undefined, 1, 1, vars, this.host('', { rule: null }));
    const direct = this.sheet.directBody(f);
    if (direct) {
      for (let turns = 0; ; turns++) {
        const items = direct(inner);
        const again = items.length === 1 ? items[0] : null;
        if (!(again instanceof Again)) return this.typed(el, items, c);
        if ((turns & 1023) === 1023 && Date.now() > this.until) this.sheet.fail(el, 'XTDE0560', `${el.getAttribute('name')}() calls itself without end.`);
        vars = scope(again.args);
        inner = { ...inner, vars };
      }
    }
    if (this.frames.length > 2000) this.sheet.fail(el, 'XTDE0560', `${el.getAttribute('name')}() calls itself without end.`);
    this.frames.push({ what: `function ${el.getAttribute('name')}`, el, vars, item: undefined });
    const items = drain(this.sequence(el, inner));
    this.frames.pop();
    return this.typed(el, items, c);
  }

  /* ------------------------------------------------------------------ writing -- */

  copy(n: XNode): XNode {
    return this.made.importNode(isDocument(n) && n.nodeType === 9 ? asFragment(n, this.made) : n, true);
  }

  private add(out: Out, item: Item, el: XElement): void {
    if (out.items) {
      out.items.push(item);
      return;
    }
    const node = out.node as XNode;
    if (isNode(item)) {
      out.atom = false;
      if (isAttr(item)) this.setAttribute(node, item, el);
      else if (isDocument(item)) for (const k of [...item.childNodes]) this.add(out, k, el);
      else if (isTextNode(item)) this.text(out, stringValue(item), RAW_TEXT.has(item));
      else node.appendChild(this.made.importNode(item, true));
      return;
    }
    if (item instanceof XArray) {
      for (const m of item.members) for (const x of m) this.add(out, x, el);
      return;
    }
    if (item instanceof XMap || item instanceof Fn) this.sheet.fail(el, 'XTDE0450', 'A map or function cannot be written into the result.');
    const said = itemText(item);
    this.text(out, out.atom ? ` ${said}` : said);
    out.atom = true;
  }

  private text(out: Out, text: string, raw = false): void {
    if (text === '') return;
    if (out.items) {
      out.items.push(this.made.createTextNode(text));
      return;
    }
    out.atom = false;
    const node = out.node as XNode;
    const last = node.lastChild;
    if (last && isTextNode(last) && RAW_TEXT.has(last) === raw) (last as unknown as { appendData(t: string): void }).appendData(text);
    else {
      const t = this.made.createTextNode(text);
      if (raw) RAW_TEXT.add(t);
      node.appendChild(t);
    }
  }

  private setAttribute(node: XNode, a: { name: string; prefix: string | null; localName: string; namespaceURI: string | null; value: string }, el: XElement): void {
    if (!isElement(node)) {
      if (node.nodeType === 11 && node !== this.result) this.sheet.fail(el, 'XTDE0420', `The attribute "${a.name}" is not inside an element.`);
      this.sheet.fail(el, 'XTDE0420', `The attribute "${a.name}" is outside any element.`);
    }
    if (node.childNodes.length) {
      if (this.sheet.versionAt(el) < 2) {
        this.messages.push({ kind: 'warning', text: `The attribute "${a.name}" comes after the element's content, so it is left out.`, ...this.sheet.placeOf(el) });
        return;
      }
      this.sheet.fail(el, 'XTDE0410', `The attribute "${a.name}" comes after the element's content; attributes have to come first.`);
    }
    node.setAttributeNS(a.namespaceURI, a.namespaceURI && a.prefix ? `${a.prefix}:${a.localName}` : a.localName, a.value);
  }

  /** Whether a node of the stylesheet is an instruction (blank text is not). */
  private counts(n: XNode): boolean {
    if (isElement(n)) return true;
    if (!isTextNode(n)) return false;
    if (stringValue(n).trim() !== '') return true;
    const p = n.parentNode;
    if (p && isElement(p) && p.namespaceURI === XSL && p.localName === 'text') return true;
    for (let at: XNode | null = p; at && isElement(at); at = at.parentNode) {
      const space = at.getAttributeNS(XML_NS, 'space');
      if (space)
        return (
          space === 'preserve' &&
          !(p && isElement(p) && p.namespaceURI === XSL && ['choose', 'apply-templates', 'call-template', 'stylesheet', 'transform', 'apply-imports', 'next-match'].includes(p.localName))
        );
    }
    return false;
  }

  /** The instructions inside an element, in order; variables reach to the end of it. */
  private *body(parent: XElement, c0: Ctx, result: Out, skip = 0): Generator<Stop, void, void> {
    let c = c0;
    let n = 0;
    let out = result;
    const depends = (node: XNode): node is XElement => isElement(node) && node.namespaceURI === XSL && (node.localName === 'on-empty' || node.localName === 'on-non-empty');
    // With xsl:on-empty or xsl:on-non-empty the parts are held back until it is known whether there is anything.
    const held: { items: Item[]; when?: XElement; c: Ctx }[] | null = parent.childNodes.some(depends) ? [] : null;
    for (const node of parent.childNodes) {
      if (!this.counts(node)) continue;
      if (n++ < skip) continue;
      if (held) {
        const items: Item[] = [];
        held.push({ items, when: depends(node) ? node : undefined, c });
        if (depends(node)) continue;
        out = { items };
      }
      if (!isElement(node)) {
        if (this.sheet.expandsText(parent)) {
          const cc = this.seen(parent, c);
          for (const p of this.sheet.textParts(node, parent)) this.text(out, typeof p === 'string' ? p : joined(p(cc), ' ', cc));
        } else this.text(out, stringValue(node));
        continue;
      }
      if (node.namespaceURI === XSL && (node.localName === 'variable' || (node.localName === 'param' && !['template', 'function', 'iterate'].includes(parent.localName)))) {
        yield this.stop(node, c);
        const value = yield* this.valueOf(node, c);
        c = { ...c, vars: { name: this.sheet.key(this.name(node), node), value, up: c.vars } };
        const top = this.frames[this.frames.length - 1];
        if (top) top.vars = c.vars;
        continue;
      }
      yield* this.instruction(node, c, out);
    }
    if (!held) return;
    const there = (i: Item): boolean => (isNode(i) ? (isDocument(i) ? i.childNodes.length > 0 : !isTextNode(i) || stringValue(i) !== '') : itemText(i) !== '');
    const any = held.some((h) => h.items.some(there));
    for (const h of held) {
      if (!h.when) for (const i of h.items) this.add(result, i, parent);
      else if ((h.when.localName === 'on-non-empty') === any) {
        const select = h.when.getAttribute('select');
        if (select !== null) for (const i of this.sheet.expr(select, h.when)(this.seen(h.when, h.c))) this.add(result, i, h.when);
        else yield* this.body(h.when, h.c, result);
      }
    }
  }
  private name(el: XElement): string {
    return el.getAttribute('name') ?? this.sheet.fail(el, 'XTSE0010', `<${el.nodeName}> needs the attribute "name".`);
  }

  private stop(el: XElement, c: Ctx): Stop {
    this.steps++;
    const { file, offset } = this.sheet.placeOf(el);
    return { el, file, offset: offset ?? 0, depth: this.frames.length, frames: this.frames, vars: c.vars, item: c.item, pos: c.pos, size: c.size };
  }
  get count(): number {
    return this.steps;
  }

  /* ---------------------------------------------------------------- templates -- */

  private *params(el: XElement, c: Ctx, kind: 'with-param' | 'param' = 'with-param'): Generator<Stop, { plain: Map<string, Item[]>; tunnel: Map<string, Item[]> }, void> {
    const plain = new Map<string, Item[]>();
    const tunnel = new Map((c.host as Host).tunnel);
    for (const p of el.childNodes) {
      if (!isElement(p) || p.namespaceURI !== XSL || p.localName !== kind) continue;
      const v = yield* this.valueOf(p, c);
      (YES.has(p.getAttribute('tunnel') ?? 'no') ? tunnel : plain).set(this.sheet.key(this.name(p), p), v);
    }
    return { plain, tunnel };
  }

  private *runTemplate(t: Template, rule: { rule: Rule; mode: string } | null, c: Ctx, out: Out, plain: Map<string, Item[]>, what: string, tunnel?: Map<string, Item[]>): Step {
    if (this.frames.length > 20000) this.sheet.fail(t.el, 'XTDE0560', 'The templates call each other without end.');
    const host: Host = {
      ...(c.host as Host),
      rule,
      mode: rule?.mode ?? (c.host as Host).mode,
      tunnel: tunnel ?? (c.host as Host).tunnel,
      current: c.item,
      group: undefined,
      groupKey: undefined,
      regex: undefined,
    };
    let inner: Ctx = { ...c, vars: this.globalScope, host };
    this.frames.push({ what, el: t.el, vars: inner.vars, item: c.item });
    if (t.el === this.sheet.whole) {
      yield* this.literal(t.el, inner, out);
      this.frames.pop();
      return;
    }
    let count = 0;
    for (const p of t.el.childNodes) {
      if (!this.counts(p)) continue;
      if (!isElement(p) || p.namespaceURI !== XSL || p.localName !== 'param') break;
      count++;
      const key = this.sheet.key(this.name(p), p);
      const given = (YES.has(p.getAttribute('tunnel') ?? 'no') ? host.tunnel : plain).get(key);
      if (given === undefined && YES.has(p.getAttribute('required') ?? 'no')) this.sheet.fail(p, 'XTDE0700', `The template needs the parameter $${p.getAttribute('name')}.`);
      const value = given !== undefined ? this.typed(p, given, inner) : yield* this.valueOf(p, inner);
      inner = { ...inner, vars: { name: key, value, up: inner.vars } };
      this.frames[this.frames.length - 1].vars = inner.vars;
    }
    const as = t.el.getAttribute('as');
    if (as !== null) {
      const items: Item[] = [];
      yield* later(this.body(t.el, inner, { items }, count));
      for (const i of this.typed(t.el, items, inner)) this.add(out, i, t.el);
    } else yield* later(this.body(t.el, inner, out, count));
    this.frames.pop();
  }

  private *apply(items: readonly Item[], mode: string, c: Ctx, out: Out, plain: Map<string, Item[]>, tunnel: Map<string, Item[]> | null): Step {
    const rules = this.sheet.rulesFor(mode);
    const size = items.length;
    for (let i = 0; i < size; i++) {
      const item = items[i];
      const host: Host = { ...(c.host as Host), mode, tunnel: tunnel ?? (c.host as Host).tunnel, current: item };
      const inner: Ctx = { ...c, item, pos: i + 1, size, host, vars: this.globalScope };
      yield* this.applyRule(rules, 0, item, mode, inner, out, plain);
    }
  }
  /** The best rule from `from` on for this item, or the built-in one. */
  private *applyRule(rules: Rule[], from: number, item: Item, mode: string, c: Ctx, out: Out, plain: Map<string, Item[]>): Step {
    for (let i = from; i < rules.length; i++) {
      const rule = rules[i];
      if (!isNode(item) ? !rule.pattern.atomic?.(item, c) : !this.sheet.at(rule.template.el, () => rule.pattern.test(item, c))) continue;
      const what = `template match="${rule.template.el.getAttribute('match') ?? '/'}"${mode ? ` mode="${mode}"` : ''}`;
      yield* this.runTemplate(rule.template, { rule, mode }, c, out, plain, what);
      return;
    }
    yield* this.builtIn(item, mode, c, out, plain);
  }

  private *builtIn(item: Item, mode: string, c: Ctx, out: Out, plain: Map<string, Item[]>): Step {
    const how = this.sheet.noMatch(mode);
    if (!isNode(item)) {
      if (!how.endsWith('skip')) this.text(out, itemText(item));
      return;
    }
    const into = (n: XNode, o: Out): Step => this.apply(n.childNodes, mode, c, o, plain, null);
    switch (how) {
      case 'fail':
        throw new XsltError(`No template matches ${describe(item)}${mode ? ` in mode "${mode}"` : ''}.`, 'XTDE0555', this.sheet.file, undefined);
      case 'deep-skip':
        if (isDocument(item)) yield* into(item, out);
        return;
      case 'deep-copy':
        this.add(out, item, this.sheet.templates[0].el);
        return;
      case 'shallow-copy': {
        if (isElement(item)) {
          const el = this.shell(item);
          this.append(out, el);
          const own: Out = { node: el };
          yield* this.apply(attrsOf(item), mode, c, own, plain, null);
          yield* into(item, own);
        } else if (isDocument(item)) yield* into(item, out);
        else this.add(out, item, this.sheet.templates[0].el);
        return;
      }
      default:
        if (isElement(item) || isDocument(item)) {
          if (how === 'shallow-skip' && isElement(item)) yield* this.apply(attrsOf(item), mode, c, out, plain, null);
          yield* into(item, out);
        } else if (how !== 'shallow-skip' && (isTextNode(item) || isAttr(item))) this.text(out, stringValue(item));
    }
  }

  /** An element's tag and namespaces without its attributes and content. */
  private shell(n: XElement): XElement {
    const el = this.made.createElementNS(n.namespaceURI, n.nodeName);
    for (const [prefix, uri] of scopeOf(n)) if (prefix !== 'xml') el.setAttributeNS(XMLNS, prefix ? `xmlns:${prefix}` : 'xmlns', uri);
    return el;
  }
  private append(out: Out, node: XNode): void {
    out.atom = false;
    if (out.items) out.items.push(node);
    else (out.node as XNode).appendChild(node as never);
  }

  /* --------------------------------------------------------------- instructions -- */

  private *instruction(el: XElement, c0: Ctx, out: Out): Step {
    const c = this.seen(el, c0);
    yield this.stop(el, c);
    if (el.namespaceURI !== XSL) {
      yield* this.literal(el, c, out);
      return;
    }
    const { sheet } = this;
    const attr = (name: string) => el.getAttribute(name);
    const value = (name: string): Item[] => sheet.expr(this.must(el, name), el)(c);
    switch (el.localName) {
      case 'apply-templates': {
        const select = attr('select');
        let items: Item[] = select !== null ? sheet.expr(select, el)(c) : isNode(c.item) ? [...c.item.childNodes] : [];
        if (c.compat && items.some((i) => !isNode(i))) sheet.fail(el, 'XTTE0520', 'xsl:apply-templates works on nodes; select gives a value.');
        items = yield* this.sorted(el, items, c);
        const { plain, tunnel } = yield* this.params(el, c);
        const said = attr('mode');
        const mode = said === '#current' ? (c.host as Host).mode : sheet.mode(said ?? '', el);
        yield* this.apply(items, mode, c, out, plain, tunnel);
        return;
      }
      case 'call-template': {
        const name = this.must(el, 'name');
        const t = sheet.template(sheet.key(name, el));
        if (!t) return sheet.fail(el, 'XTSE0650', `There is no template called "${name}".`);
        const { plain, tunnel } = yield* this.params(el, c);
        yield* this.runTemplate(t, (c.host as Host).rule ?? null, c, out, plain, `template ${name}`, tunnel);
        return;
      }
      case 'apply-imports':
      case 'next-match': {
        const now = (c.host as Host).rule;
        if (!now) return sheet.fail(el, 'XTDE0560', `xsl:${el.localName} only works in a template that was reached by its match.`);
        if (c.item === undefined) return;
        const rules = sheet.rulesFor(now.mode);
        const { plain, tunnel } = yield* this.params(el, c);
        const inner: Ctx = { ...c, host: { ...(c.host as Host), tunnel } };
        const at = rules.indexOf(now.rule);
        // The same template can stand under several patterns: go past all of its rules.
        const rest = rules.slice(at + 1).filter((r) => r.template !== now.rule.template && (el.localName === 'next-match' || r.template.precedence < now.rule.template.precedence));
        yield* this.applyRule(rest, 0, c.item, now.mode, inner, out, plain);
        return;
      }
      case 'for-each': {
        const items = yield* this.sorted(el, value('select'), c);
        const skip = this.sorts(el).length;
        for (let i = 0; i < items.length; i++) yield* this.body(el, this.focus(c, items[i], i + 1, items.length), out, skip);
        return;
      }
      case 'for-each-group':
        yield* this.groups(el, c, out);
        return;
      case 'iterate': {
        const items = value('select');
        const isParam = (n: XNode): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === 'param';
        const params = el.childNodes.filter(isParam);
        const done = el.childNodes.find((n): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === 'on-completion');
        let vars = c.vars;
        for (const p of params) vars = { name: sheet.key(this.name(p), p), value: yield* this.valueOf(p, { ...c, vars }), up: vars };
        const outer = c.vars;
        let ended = false;
        for (let i = 0; i < items.length && !ended; i++) {
          this.handed = null;
          try {
            yield* this.body(el, { ...this.focus(c, items[i], i + 1, items.length), vars }, out, params.length + (done ? 1 : 0));
          } catch (signal) {
            if (signal === BREAK) ended = true;
            else if (signal !== NEXT) throw signal;
          }
          const handed = this.handed as Map<string, Item[]> | null;
          if (handed) {
            const before = vars;
            vars = outer;
            for (const p of params) {
              const key = sheet.key(this.name(p), p);
              vars = { name: key, value: handed.get(key) ?? lookup(before, key) ?? [], up: vars };
            }
          }
        }
        if (done && !ended) {
          const select = done.getAttribute('select');
          const dc = { ...c, vars, item: undefined };
          if (select !== null) for (const i of sheet.expr(select, done)(dc)) this.add(out, i, done);
          else yield* this.body(done, dc, out);
        }
        return;
      }
      case 'next-iteration': {
        const { plain } = yield* this.params(el, c);
        this.handed = plain;
        throw NEXT;
      }
      case 'break': {
        const select = attr('select');
        if (select !== null) for (const i of sheet.expr(select, el)(c)) this.add(out, i, el);
        else yield* this.body(el, c, out);
        throw BREAK;
      }
      case 'on-completion':
        return;
      case 'if':
        if (truth(value('test'))) yield* this.body(el, c, out);
        return;
      case 'choose': {
        for (const w of el.childNodes) {
          if (!isElement(w)) continue;
          if (w.localName === 'otherwise' || truth(sheet.expr(this.must(w, 'test'), w)(c))) {
            yield* this.body(w, c, out);
            return;
          }
        }
        return;
      }
      case 'value-of': {
        const select = attr('select');
        const separator = sheet.attr(el, 'separator', c);
        let text: string;
        if (select !== null) {
          const items = sheet.expr(select, el)(c);
          text = separator !== null ? joined(items, separator, { ...c, compat: false }) : joined(items, ' ', c);
        } else text = joined(yield* this.sequence(el, c), separator ?? '', { ...c, compat: false });
        this.text(out, text, YES.has(attr('disable-output-escaping') ?? 'no'));
        return;
      }
      case 'text': {
        const raw = YES.has(attr('disable-output-escaping') ?? 'no');
        if (sheet.expandsText(el)) {
          for (const t of el.childNodes) for (const p of sheet.textParts(t, el)) this.text(out, typeof p === 'string' ? p : joined(p(c), ' ', c), raw);
        } else this.text(out, stringValue(el), raw);
        return;
      }
      case 'sequence': {
        const select = attr('select');
        for (const i of select !== null ? sheet.expr(select, el)(c) : yield* this.sequence(el, c)) this.add(out, i, el);
        return;
      }
      case 'copy-of':
        for (const i of value('select')) {
          if (!isNode(i)) this.add(out, i, el);
          else if (out.items) out.items.push(this.copy(i));
          else this.add(out, i, el);
        }
        return;
      case 'copy': {
        const select = attr('select');
        const item = select !== null ? sheet.expr(select, el)(c)[0] : c.item;
        if (item === undefined) return;
        const inner = select !== null ? this.focus(c, item, 1, 1) : c;
        if (!isNode(item)) {
          this.add(out, item, el);
          return;
        }
        if (isElement(item)) {
          const made = this.shell(item);
          this.append(out, made);
          yield* this.useSets(attr('use-attribute-sets'), el, made, inner);
          yield* this.body(el, inner, { node: made });
        } else if (isDocument(item)) yield* this.body(el, inner, out);
        else this.add(out, item, el);
        return;
      }
      case 'element': {
        const name = (sheet.attr(el, 'name', c) ?? this.must(el, 'name')).trim();
        const given = sheet.attr(el, 'namespace', c);
        const q = given === null ? sheet.nameIn(name, el, true) : { uri: given, ...parts(name) };
        let made: XElement;
        try {
          made = this.made.createElementNS(q.uri || null, q.uri && q.prefix ? `${q.prefix}:${q.local}` : q.local);
        } catch {
          return sheet.fail(el, 'XTDE0820', `"${name}" cannot be an element name.`);
        }
        this.append(out, made);
        yield* this.useSets(attr('use-attribute-sets'), el, made, c);
        yield* this.body(el, c, { node: made });
        return;
      }
      case 'attribute': {
        const name = (sheet.attr(el, 'name', c) ?? this.must(el, 'name')).trim();
        const given = sheet.attr(el, 'namespace', c);
        const q = given === null ? sheet.nameIn(name, el, false) : { uri: given, ...parts(name) };
        if (!q.local || /[\s<>&"'/=]/.test(name) || (name === 'xmlns' && !q.uri)) sheet.fail(el, 'XTDE0850', `"${name}" cannot be an attribute name.`);
        const text = yield* this.textOf(el, c, ' ');
        const prefix = q.uri ? q.prefix || 'ns0' : null;
        if (out.items) {
          const a = this.made.createAttributeNS(q.uri || null, prefix ? `${prefix}:${q.local}` : q.local);
          a.value = text;
          out.items.push(a);
        } else this.setAttribute(out.node as XNode, { name, prefix, localName: q.local, namespaceURI: q.uri || null, value: text }, el);
        return;
      }
      case 'namespace': {
        const prefix = sheet.attr(el, 'name', c) ?? '';
        const uri = yield* this.textOf(el, c, ' ');
        const node = out.node;
        if (node && isElement(node)) node.setAttributeNS(XMLNS, prefix ? `xmlns:${prefix}` : 'xmlns', uri);
        return;
      }
      case 'comment': {
        const text = (yield* this.textOf(el, c, ' ')).replace(/--/g, '- -').replace(/-$/, '- ');
        this.append(out, this.made.createComment(text));
        return;
      }
      case 'processing-instruction': {
        const name = sheet.attr(el, 'name', c) ?? this.must(el, 'name');
        const text = (yield* this.textOf(el, c, ' ')).replace(/\?>/g, '? >').trimStart();
        this.append(out, this.made.createProcessingInstruction(name, text));
        return;
      }
      case 'number':
        this.text(out, this.number(el, c));
        return;
      case 'message':
      case 'assert': {
        if (el.localName === 'assert' && truth(value('test'))) return;
        const select = attr('select');
        const node = this.made.createDocumentFragment();
        if (select !== null) for (const i of sheet.expr(select, el)(c)) this.add({ node, atom: false }, i, el);
        yield* this.body(el, c, { node });
        const text = node.childNodes.some(isElement) ? serializeXml(node) : stringValue(node);
        this.messages.push({ kind: 'message', text, ...sheet.placeOf(el) });
        if (el.localName === 'assert' || YES.has((sheet.attr(el, 'terminate', c) ?? 'no').trim()))
          sheet.fail(el, (sheet.attr(el, 'error-code', c) ?? 'XTMM9000').replace(/^.*[:}]/, ''), text || 'The stylesheet stopped the transformation.');
        return;
      }
      case 'result-document': {
        const href = sheet.attr(el, 'href', c);
        const own: Record<string, string> = {};
        for (const a of attrsOf(el))
          if (!['href', 'format', 'validation', 'type'].includes(a.name)) own[a.name] = a.name === 'use-character-maps' ? sheet.mapNames(a.value, el) : sheet.avt(a.value, a, el, c);
        const format = sheet.attr(el, 'format', c);
        const output = { ...(format ? sheet.outputs.get(sheet.key(format, el)) : sheet.output), ...own };
        if (!href) {
          this.outputUsed = output;
          yield* this.body(el, c, { node: this.result });
          return;
        }
        if (this.others.some((o) => o.href === href)) sheet.fail(el, 'XTDE1490', `The result "${href}" is written twice.`);
        const node = this.made.createDocumentFragment();
        yield* this.body(el, c, { node });
        this.others.push({ href, ...this.write(node, output) });
        return;
      }
      case 'document': {
        const node = this.made.createDocumentFragment();
        yield* this.body(el, c, { node });
        this.add(out, node, el);
        return;
      }
      case 'perform-sort': {
        const select = attr('select');
        const skip = this.sorts(el).length;
        const items: Item[] = [];
        if (select === null) yield* this.body(el, c, { items }, skip);
        for (const i of yield* this.sorted(el, select !== null ? sheet.expr(select, el)(c) : items, c)) this.add(out, i, el);
        return;
      }
      case 'analyze-string':
        yield* this.analyse(el, c, out);
        return;
      case 'try': {
        const handlers = el.childNodes.filter((n): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === 'catch');
        const items: Item[] = [];
        const depth = this.frames.length;
        try {
          const select = attr('select');
          if (select !== null) items.push(...sheet.expr(select, el)(c));
          else yield* this.body(el, c, { items });
        } catch (error) {
          if (!(error instanceof XsltError)) throw error;
          this.frames.length = depth;
          const handler = handlers.find((h) => (h.getAttribute('errors') ?? '*').split(/\s+/).some((e) => e === '*' || e.replace(/^.*[:}]/, '') === error.code || e.endsWith(':*')));
          if (!handler) throw error;
          const ERR = 'http://www.w3.org/2005/xqt-errors';
          let vars = c.vars;
          for (const [name, v] of [
            ['code', new Atom('QName', { prefix: 'err', local: error.code, uri: ERR })],
            ['description', error.message],
            ['value', undefined],
            ['module', error.file],
          ] as const)
            vars = { name: `{${ERR}}${name}`, value: v === undefined ? (error.value ?? []) : [v], up: vars };
          const select = handler.getAttribute('select');
          const hc = { ...c, vars };
          if (select !== null) for (const i of sheet.expr(select, handler)(hc)) this.add(out, i, handler);
          else yield* this.body(handler, hc, out);
          return;
        }
        for (const i of items) this.add(out, i, el);
        return;
      }
      case 'where-populated': {
        const items = yield* this.sequence(el, c);
        for (const i of items) if (!isNode(i) || !(isElement(i) || isDocument(i)) || i.childNodes.length) this.add(out, i, el);
        return;
      }
      case 'map': {
        const items = yield* this.sequence(el, c);
        const map = new XMap();
        for (const m of items) if (m instanceof XMap) for (const [k, e] of m.entries) map.entries.set(k, e);
        this.add(out, map, el);
        return;
      }
      case 'map-entry': {
        const key = atomize(value('key'))[0];
        const select = attr('select');
        this.add(out, new XMap().with(key, select !== null ? sheet.expr(select, el)(c) : yield* this.sequence(el, c)), el);
        return;
      }
      case 'fallback':
      case 'catch':
      case 'sort':
      case 'param':
        return;
      default: {
        const fallback = el.childNodes.filter((n): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === 'fallback');
        if (!fallback.length) sheet.fail(el, 'XTSE0010', `There is no xsl:${el.localName}, or it cannot stand here.`);
        for (const f of fallback) yield* this.body(f, c, out);
      }
    }
  }
  private must(el: XElement, name: string): string {
    return el.getAttribute(name) ?? this.sheet.fail(el, 'XTSE0010', `<${el.nodeName}> needs the attribute "${name}".`);
  }

  private focus(c: Ctx, item: Item, pos: number, size: number): Ctx {
    return { ...c, item, pos, size, host: { ...(c.host as Host), current: item, rule: null } };
  }

  /** The text of xsl:attribute, xsl:comment and the like. */
  private *textOf(el: XElement, c: Ctx, usual: string): Generator<Stop, string, void> {
    const select = el.getAttribute('select');
    const separator = this.sheet.attr(el, 'separator', c);
    if (select !== null) return joined(this.sheet.expr(select, el)(c), separator ?? usual, { ...c, compat: false });
    if (separator !== null) return (yield* this.sequence(el, c)).map((i) => itemText(i)).join(separator);
    const node = this.made.createDocumentFragment();
    yield* this.body(el, c, { node });
    return stringValue(node);
  }

  private *literal(el: XElement, c: Ctx, out: Out): Step {
    const { sheet } = this;
    const alias = sheet.alias(el.namespaceURI ?? '');
    const uri = alias ? alias.uri : (el.namespaceURI ?? '');
    const prefix = alias ? alias.prefix : (el.prefix ?? '');
    const made = this.made.createElementNS(uri || null, prefix ? `${prefix}:${el.localName}` : el.localName);
    const excluded = sheet.excluded(el);
    for (const [p, u] of scopeOf(el)) {
      if (p === 'xml' || excluded.has(u)) continue;
      const a = sheet.alias(u);
      const name = a ? a.prefix : p;
      made.setAttributeNS(XMLNS, name ? `xmlns:${name}` : 'xmlns', a ? a.uri : u);
    }
    this.append(out, made);
    yield* this.useSets(el.getAttributeNS(XSL, 'use-attribute-sets'), el, made, c);
    for (const a of attrsOf(el) as XAttr[]) {
      if (a.namespaceURI === XSL) continue;
      const other = a.namespaceURI ? sheet.alias(a.namespaceURI) : undefined;
      const text = sheet.avt(a.value, a, el, c);
      if (other) made.setAttributeNS(other.uri || null, other.uri && other.prefix ? `${other.prefix}:${a.localName}` : a.localName, text);
      else made.setAttributeNS(a.namespaceURI, a.name, text);
    }
    yield* this.body(el, c, { node: made });
  }

  private *useSets(names: string | null, el: XElement, made: XElement, c: Ctx, open: readonly string[] = []): Step {
    for (const name of names?.trim().split(/\s+/).filter(Boolean) ?? []) {
      const key = this.sheet.key(name, el);
      const sets = this.sheet.attributeSet(key);
      if (!sets) this.sheet.fail(el, 'XTSE0710', `There is no attribute set called "${name}".`);
      if (open.includes(key)) this.sheet.fail(el, 'XTSE0720', `The attribute set "${name}" uses itself.`);
      for (const s of sets) {
        yield* this.useSets(s.getAttribute('use-attribute-sets'), s, made, c, [...open, key]);
        yield* this.body(s, { ...c, vars: this.globalScope }, { node: made });
      }
    }
  }

  /* ------------------------------------------------------------ sorting, groups -- */

  private sorts(el: XElement): XElement[] {
    return el.childNodes.filter((n): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === 'sort');
  }

  private *sorted(el: XElement, items: Item[], c: Ctx): Generator<Stop, Item[], void> {
    const keys = this.sorts(el);
    if (!keys.length || items.length < 2) return items;
    const { sheet } = this;
    const defs: SortKey[] = keys.map((k) => ({
      run: k.getAttribute('select') !== null || !k.childNodes.some((n) => this.counts(n)) ? sheet.expr(k.getAttribute('select') ?? '.', k) : null,
      body: k,
      order: sheet.attr(k, 'order', c) ?? 'ascending',
      type: sheet.attr(k, 'data-type', c) ?? '',
      lang: sheet.attr(k, 'lang', c) ?? '',
      caseOrder: sheet.attr(k, 'case-order', c) ?? '',
    }));
    const rows: { item: Item; keys: (Atomic | undefined)[] }[] = [];
    for (let i = 0; i < items.length; i++) {
      const kc = this.focus(c, items[i], i + 1, items.length);
      const values: (Atomic | undefined)[] = [];
      for (const d of defs) {
        const got = d.run ? d.run(kc) : yield* this.sequence(d.body as XElement, kc);
        const a = c.compat ? (got.length ? itemText(got[0], true) : '') : atomize(got)[0];
        if (d.type === 'number') values.push(a === undefined ? Number.NaN : numberOf([a], c));
        else if (d.type === 'text' || c.compat) values.push(a === undefined ? '' : atomText(a, c.compat));
        else values.push(a instanceof Atom && a.type === 'untyped' ? (a.value as string) : a);
      }
      rows.push({ item: items[i], keys: values });
    }
    const compareText = (d: SortKey) => {
      const collator = new Intl.Collator(d.lang || 'en', { caseFirst: d.caseOrder === 'upper-first' ? 'upper' : d.caseOrder === 'lower-first' ? 'lower' : 'false' });
      return (a: string, b: string) => collator.compare(a, b);
    };
    const byText = defs.map((d) => (c.compat || d.lang || d.caseOrder ? compareText(d) : null));
    const rank = (a: Atomic | undefined) => (a === undefined ? 0 : typeof a === 'number' && Number.isNaN(a) ? 1 : 2);
    rows.sort((x, y) => {
      for (let i = 0; i < defs.length; i++) {
        const a = x.keys[i];
        const b = y.keys[i];
        const way = defs[i].order.trim() === 'descending' ? -1 : 1;
        const r = rank(a) - rank(b);
        if (r) return way * r;
        if (rank(a) < 2) continue;
        const text = byText[i];
        const d = typeof a === 'string' && typeof b === 'string' && text ? text(a, b) : sheet.at(keys[i], () => compare(a as Atomic, b as Atomic));
        if (d) return way * d;
      }
      return 0;
    });
    return rows.map((r) => r.item);
  }

  private *groups(el: XElement, c: Ctx, out: Out): Step {
    const { sheet } = this;
    const items = sheet.expr(this.must(el, 'select'), el)(c);
    const groups: { key: Item[]; items: Item[] }[] = [];
    const by = el.getAttribute('group-by');
    const adjacent = el.getAttribute('group-adjacent');
    const starting = el.getAttribute('group-starting-with');
    const ending = el.getAttribute('group-ending-with');
    if (by !== null || adjacent !== null) {
      const run = sheet.expr((by ?? adjacent) as string, el);
      const index = new Map<string, { key: Item[]; items: Item[] }>();
      let last = '';
      items.forEach((item, i) => {
        const keys = atomize(run(this.focus(c, item, i + 1, items.length)));
        if (adjacent !== null) {
          const id = keys.map(XMap.keyOf).join('\u0001');
          if (groups.length && id === last) groups[groups.length - 1].items.push(item);
          else groups.push({ key: keys, items: [item] });
          last = id;
          return;
        }
        for (const id of new Set(keys.map(XMap.keyOf))) {
          const g = index.get(id);
          if (g) g.items.push(item);
          else {
            const made = { key: [keys.find((k) => XMap.keyOf(k) === id) as Item], items: [item] };
            index.set(id, made);
            groups.push(made);
          }
        }
      });
    } else {
      const source = starting ?? ending;
      if (source === null) return sheet.fail(el, 'XTSE1080', 'xsl:for-each-group needs group-by, group-adjacent, group-starting-with or group-ending-with.');
      const pattern = sheet.at(el, () => parsePattern(source, sheet.env(el)));
      let open = false;
      items.forEach((item, i) => {
        const hit = isNode(item) && pattern.some((p) => p.test(item, this.focus(c, item, i + 1, items.length)));
        if (!open || (starting !== null && hit)) groups.push({ key: [], items: [item] });
        else groups[groups.length - 1].items.push(item);
        open = !(ending !== null && hit);
      });
    }
    // Sort keys see each group by its first item and by current-group().
    let ordered = groups;
    const keys = this.sorts(el);
    if (keys.length && groups.length > 1) {
      const lead = new Map<Item, { key: Item[]; items: Item[] }>();
      const stand = groups.map((g, i) => {
        const marker = new Atom('integer', i);
        lead.set(marker, g);
        return marker as Item;
      });
      const focus = this.focus;
      this.focus = (cc, item, pos, size) => {
        const g = lead.get(item);
        const f = focus.call(this, cc, g ? g.items[0] : item, pos, size);
        return g ? { ...f, host: { ...f.host, group: g.items, groupKey: g.key } } : f;
      };
      try {
        ordered = (yield* this.sorted(el, stand, c)).map((m) => lead.get(m) as { key: Item[]; items: Item[] });
      } finally {
        this.focus = focus;
      }
    }
    for (let i = 0; i < ordered.length; i++) {
      const g = ordered[i];
      const f = this.focus(c, g.items[0], i + 1, ordered.length);
      yield* this.body(el, { ...f, host: { ...f.host, group: g.items, groupKey: g.key } }, out, keys.length);
    }
  }

  private *analyse(el: XElement, c: Ctx, out: Out): Step {
    const { sheet } = this;
    const text = text1(sheet.expr(this.must(el, 'select'), el)(c), c);
    const pattern = sheet.at(el, () => toRegExp(sheet.attr(el, 'regex', c) ?? this.must(el, 'regex'), sheet.attr(el, 'flags', c) ?? '', 'g'));
    const child = (name: string) => el.childNodes.find((n): n is XElement => isElement(n) && n.namespaceURI === XSL && n.localName === name);
    const yes = child('matching-substring');
    const no = child('non-matching-substring');
    const pieces: { text: string; groups?: string[] }[] = [];
    let from = 0;
    for (const m of text.matchAll(pattern)) {
      if (m[0] === '') continue;
      if (m.index > from) pieces.push({ text: text.slice(from, m.index) });
      pieces.push({ text: m[0], groups: [...m].map((g) => g ?? '') });
      from = m.index + m[0].length;
    }
    if (from < text.length) pieces.push({ text: text.slice(from) });
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const part = p.groups ? yes : no;
      if (!part) continue;
      const f = this.focus(c, p.text, i + 1, pieces.length);
      yield* this.body(part, { ...f, host: { ...f.host, regex: p.groups } }, out);
    }
  }

  /** xsl:number. */
  private number(el: XElement, c: Ctx): string {
    const { sheet } = this;
    const format = sheet.attr(el, 'format', c) ?? '1';
    const separator = sheet.attr(el, 'grouping-separator', c) ?? '';
    const size = Number(sheet.attr(el, 'grouping-size', c) ?? 0);
    const given = el.getAttribute('value');
    let numbers: number[];
    if (given !== null) {
      numbers = atomize(sheet.expr(given, el)(c)).map((a) => Math.round(numberOf([a], c)));
      if (c.compat) numbers = numbers.slice(0, 1);
      if (numbers.some((n) => Number.isNaN(n))) return 'NaN';
    } else {
      const select = el.getAttribute('select');
      const node = select !== null ? sheet.expr(select, el)(c)[0] : c.item;
      if (!isNode(node)) return sheet.fail(el, 'XTTE0990', 'xsl:number counts nodes, and there is no node here.');
      const count = el.getAttribute('count');
      const from = el.getAttribute('from');
      const env = sheet.env(el);
      const counted = count !== null ? sheet.at(el, () => parsePattern(count, env)) : null;
      const starts = from !== null ? sheet.at(el, () => parsePattern(from, env)) : null;
      const like = (n: XNode): boolean => (counted ? counted.some((p) => p.test(n, c)) : n.nodeType === node.nodeType && n.nodeName === node.nodeName);
      const start = (n: XNode): boolean => !!starts?.some((p) => p.test(n, c));
      const place = (n: XNode): number => {
        let i = 1;
        for (let s = n.previousSibling; s; s = s.previousSibling) if (like(s)) i++;
        return i;
      };
      const level = el.getAttribute('level') ?? 'single';
      numbers = [];
      if (level === 'any') {
        let n = 0;
        const root = rootOf(node);
        const last = order(node);
        const walk = (at: XNode): boolean => {
          if (order(at) > last) return false;
          if (start(at)) n = 0;
          if (like(at)) n++;
          return at.childNodes.every(walk);
        };
        walk(root);
        numbers = n ? [n] : [];
      } else {
        for (let at: XNode | null = node; at; at = parentOf(at)) {
          if (like(at)) {
            numbers.unshift(place(at));
            if (level === 'single') break;
          }
          if (start(at)) break;
        }
      }
    }
    return numbering(numbers, format, separator && size ? { separator, size } : undefined, sheet.attr(el, 'ordinal', c) ?? '');
  }
}

/** Numbers written by a format such as "1.1", "(a)" or "I - ". */
export function numbering(numbers: readonly number[], format: string, group?: { separator: string; size: number }, ordinal = ''): string {
  const parts2 = format.match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu) ?? ['1'];
  const isForm = (t: string) => /[\p{L}\p{N}]/u.test(t);
  const forms = parts2.filter(isForm);
  const start = isForm(parts2[0]) ? '' : parts2[0];
  const end = parts2.length > 1 && !isForm(parts2[parts2.length - 1]) ? parts2[parts2.length - 1] : '';
  const between = parts2.slice(start ? 1 : 0, end ? -1 : undefined).filter((t) => !isForm(t));
  if (!forms.length) return `${start}${numbers.join('.')}${end}`;
  let out = start;
  numbers.forEach((n, i) => {
    if (i > 0) out += between.length ? between[Math.min(i - 1, between.length - 1)] : '.';
    out += formatInteger(n, forms[Math.min(i, forms.length - 1)] + (ordinal && ordinal !== 'no' ? ';o' : ''), group);
  });
  return numbers.length ? out + end : '';
}

const parts = (name: string) => {
  const colon = name.indexOf(':');
  return colon < 0 ? { prefix: '', local: name } : { prefix: name.slice(0, colon), local: name.slice(colon + 1) };
};

function asFragment(doc: XNode, made: Document): XNode {
  const f = made.createDocumentFragment();
  for (const k of doc.childNodes) if (k.nodeType !== 10) f.appendChild(made.importNode(k, true));
  return f;
}

const under = (n: XNode, top: XNode): boolean => {
  for (let p: XNode | null = n; p; p = parentOf(p)) if (p === top) return true;
  return false;
};

/** Runs a generator to its end for its value (inside functions, where the debugger does not stop). */
function drain<T>(steps: Generator<Stop, T, void>): T {
  const run = new Steps(steps);
  while (run.next());
  return run.value as T;
}

/** Transforms in one go. */
export function transform(xml: string | null, xslt: string, options: RunOptions & { file?: string; loadSheet?: (href: string) => { text: string; file: string }; limit?: number } = {}): Results {
  const sheet = new Stylesheet(xslt, options.file, options.loadSheet);
  const source = xml === null ? null : readXml(xml).doc;
  return new Run(sheet, source, options).finish(options.limit);
}

export { functionNames, instanceOf, isAtomic };
