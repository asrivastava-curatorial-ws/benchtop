/** Reads XPath 1.0 to 3.1 expressions into a tree. */
import { type AtomType, XPathError } from './types';

export type Axis =
  | 'child'
  | 'descendant'
  | 'attribute'
  | 'self'
  | 'descendant-or-self'
  | 'following-sibling'
  | 'following'
  | 'namespace'
  | 'parent'
  | 'ancestor'
  | 'preceding-sibling'
  | 'preceding'
  | 'ancestor-or-self';

const AXES = new Set<string>([
  'child',
  'descendant',
  'attribute',
  'self',
  'descendant-or-self',
  'following-sibling',
  'following',
  'namespace',
  'parent',
  'ancestor',
  'preceding-sibling',
  'preceding',
  'ancestor-or-self',
]);

/** A name as written: prefix:local, Q{uri}local or a wildcard. */
export interface Name {
  prefix: string;
  local: string;
  /** From Q{uri}local. */
  uri?: string;
}

export type Test = { kind: 'name'; name: Name } | { kind: 'node' | 'text' | 'comment' | 'document' } | { kind: 'pi'; target?: string } | { kind: 'element' | 'attribute'; name?: Name };

export interface SeqType {
  item: 'empty' | 'item' | 'function' | 'map' | 'array' | { test: Test } | { atomic: string };
  many: '' | '?' | '*' | '+';
}

export interface Step {
  axis: Axis;
  test: Test;
  preds: Expr[];
}

export type Binding = { name: string; at?: string; expr: Expr };

export type Expr = { at: number } & (
  | { t: 'str'; v: string }
  | { t: 'num'; v: number; type: 'integer' | 'decimal' | 'double' }
  | { t: 'var'; name: Name }
  | { t: 'dot' }
  | { t: 'seq'; items: Expr[] }
  | { t: 'step'; step: Step }
  | { t: 'path'; root: '' | '/' | '//'; parts: { sep: '' | '/' | '//'; e: Expr }[] }
  | { t: 'filter'; e: Expr; preds: Expr[] }
  | { t: 'call'; name: Name; args: Expr[] }
  | { t: 'dyncall'; e: Expr; args: Expr[] }
  | { t: 'hole' }
  | { t: 'fnref'; name: Name; arity: number }
  | { t: 'inline'; params: string[]; body: Expr }
  | { t: 'map'; entries: { k: Expr; v: Expr }[] }
  | { t: 'array'; members: Expr[] | null; body?: Expr }
  | { t: 'lookup'; e: Expr | null; key: Expr | '*' }
  | { t: 'bin'; op: string; a: Expr; b: Expr }
  | { t: 'neg'; e: Expr }
  | { t: 'plus'; e: Expr }
  | { t: 'if'; c: Expr; a: Expr; b: Expr }
  | { t: 'for' | 'let'; binds: Binding[]; ret: Expr }
  | { t: 'some' | 'every'; binds: Binding[]; ret: Expr }
  | { t: 'instance' | 'treat'; e: Expr; type: SeqType }
  | { t: 'cast' | 'castable'; e: Expr; type: string; optional: boolean }
);

interface Token {
  k: 'num' | 'str' | 'name' | 'sym' | 'end';
  v: string;
  at: number;
  end: number;
  type?: 'integer' | 'decimal' | 'double';
}

const NAME = /[\p{L}_][\p{L}\p{N}\p{M}._\-·]*/uy;
const NUMBER = /(?:\.\d+|\d+(?:\.\d*)?)(?:[eE][+-]?\d+)?/y;
const SYMBOLS = ['::', '//', '..', '!=', '<=', '>=', '<<', '>>', '||', '=>', ':='];

export function tokenize(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const fail = (message: string, at: number): never => {
    throw new XPathError('XPST0003', message, at);
  };
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(' && source[i + 1] === ':') {
      let depth = 1;
      const from = i;
      i += 2;
      while (depth > 0) {
        if (i >= source.length) fail('A comment (: is not closed', from);
        if (source.startsWith('(:', i)) {
          depth++;
          i += 2;
        } else if (source.startsWith(':)', i)) {
          depth--;
          i += 2;
        } else i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      let v = '';
      let j = i + 1;
      for (;;) {
        const end = source.indexOf(ch, j);
        if (end < 0) fail('A text is not closed with its quotation mark', i);
        v += source.slice(j, end);
        if (source[end + 1] !== ch) {
          out.push({ k: 'str', v, at: i, end: end + 1 });
          i = end + 1;
          break;
        }
        v += ch;
        j = end + 2;
      }
      continue;
    }
    NUMBER.lastIndex = i;
    const number = /[.\d]/.test(ch) ? NUMBER.exec(source) : null;
    if (number) {
      const v = number[0];
      out.push({ k: 'num', v, at: i, end: i + v.length, type: /e/i.test(v) ? 'double' : v.includes('.') ? 'decimal' : 'integer' });
      i += v.length;
      continue;
    }
    if (ch === 'Q' && source[i + 1] === '{') {
      const close = source.indexOf('}', i);
      if (close < 0) fail('Q{ is not closed', i);
      NAME.lastIndex = close + 1;
      const local = source[close + 1] === '*' ? ['*'] : NAME.exec(source);
      if (!local) return fail('A name must follow Q{…}', close);
      const end = close + 1 + local[0].length;
      out.push({ k: 'name', v: source.slice(i, end), at: i, end });
      i = end;
      continue;
    }
    NAME.lastIndex = i;
    const name = NAME.exec(source);
    if (name) {
      let end = i + name[0].length;
      // prefix:local and prefix:* (but not axis::).
      if (source[end] === ':' && source[end + 1] !== ':' && source[end + 1] !== '=') {
        NAME.lastIndex = end + 1;
        const local = NAME.exec(source);
        if (local) end += 1 + local[0].length;
        else if (source[end + 1] === '*') end += 2;
      }
      out.push({ k: 'name', v: source.slice(i, end), at: i, end });
      i = end;
      continue;
    }
    if (ch === '*' && source[i + 1] === ':') {
      NAME.lastIndex = i + 2;
      const local = NAME.exec(source);
      if (local) {
        out.push({ k: 'name', v: `*:${local[0]}`, at: i, end: i + 2 + local[0].length });
        i += 2 + local[0].length;
        continue;
      }
    }
    const two = SYMBOLS.find((s) => source.startsWith(s, i));
    const v = two ?? ch;
    if (!two && !'()[]{},.@/|+-=<>*$!?#:'.includes(ch)) fail(`"${ch}" cannot be used here`, i);
    out.push({ k: 'sym', v, at: i, end: i + v.length });
    i += v.length;
  }
  out.push({ k: 'end', v: '', at: source.length, end: source.length });
  return out;
}

export function nameOf(text: string): Name {
  if (text.startsWith('Q{')) {
    const close = text.indexOf('}');
    return { prefix: '', local: text.slice(close + 1), uri: text.slice(2, close).trim() };
  }
  const colon = text.indexOf(':');
  return colon < 0 ? { prefix: '', local: text } : { prefix: text.slice(0, colon), local: text.slice(colon + 1) };
}

const KINDS = new Set(['node', 'text', 'comment', 'processing-instruction', 'element', 'attribute', 'document-node', 'schema-element', 'schema-attribute', 'item', 'empty-sequence', 'namespace-node']);
const VALUE_OPS = new Set(['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'is']);
const GENERAL_OPS = new Set(['=', '!=', '<', '<=', '>', '>=', '<<', '>>']);

export function parseXPath(source: string, compat = false): Expr {
  const tokens = tokenize(source);
  let p = 0;
  const peek = (n = 0) => tokens[Math.min(p + n, tokens.length - 1)];
  const next = () => tokens[p < tokens.length - 1 ? p++ : p];
  const is = (v: string, n = 0) => peek(n).k !== 'str' && peek(n).v === v;
  const fail = (message: string, at = peek().at): never => {
    throw new XPathError('XPST0003', message, at);
  };
  const take = (v: string) => {
    if (!is(v)) fail(peek().k === 'end' ? `Something is missing at the end: "${v}" was expected` : `"${v}" was expected, not "${peek().v}"`);
    return next();
  };
  const skip = (v: string) => {
    if (!is(v)) return false;
    next();
    return true;
  };
  const word = (v: string, n = 0) => peek(n).k === 'name' && peek(n).v === v;

  const expr = (): Expr => {
    const at = peek().at;
    const first = single();
    if (!is(',')) return first;
    const items = [first];
    while (skip(',')) items.push(single());
    return { t: 'seq', items, at };
  };

  const variable = (): string => {
    take('$');
    if (peek().k !== 'name') fail('A variable name must follow $');
    return next().v;
  };

  const single = (): Expr => {
    const at = peek().at;
    if ((word('for') || word('let')) && is('$', 1)) {
      const t = next().v as 'for' | 'let';
      const binds: Binding[] = [];
      do {
        const name = variable();
        if (t === 'let') take(':=');
        else {
          if (!word('in')) fail('"in" was expected');
          next();
        }
        binds.push({ name, expr: single() });
      } while (skip(','));
      if (word('for') || word('let')) return { t, binds, ret: single(), at };
      if (!word('return')) fail('"return" was expected');
      next();
      return { t, binds, ret: single(), at };
    }
    if ((word('some') || word('every')) && is('$', 1)) {
      const t = next().v as 'some' | 'every';
      const binds: Binding[] = [];
      do {
        const name = variable();
        if (!word('in')) fail('"in" was expected');
        next();
        binds.push({ name, expr: single() });
      } while (skip(','));
      if (!word('satisfies')) fail('"satisfies" was expected');
      next();
      return { t, binds, ret: single(), at };
    }
    if (word('if') && is('(', 1)) {
      next();
      take('(');
      const c = expr();
      take(')');
      if (!word('then')) fail('"then" was expected');
      next();
      const a = single();
      if (!word('else')) fail('"else" was expected (XPath\'s if always has one)');
      next();
      return { t: 'if', c, a, b: single(), at };
    }
    return binary(0);
  };

  // From the loosest to the tightest.
  const LEVELS: ((v: Token) => boolean)[] = [
    (v) => v.k === 'name' && v.v === 'or',
    (v) => v.k === 'name' && v.v === 'and',
    (v) => (v.k === 'sym' && GENERAL_OPS.has(v.v)) || (v.k === 'name' && VALUE_OPS.has(v.v)),
    (v) => v.k === 'sym' && v.v === '||',
    (v) => v.k === 'name' && v.v === 'to',
    (v) => v.k === 'sym' && (v.v === '+' || v.v === '-'),
    (v) => (v.k === 'sym' && v.v === '*') || (v.k === 'name' && (v.v === 'div' || v.v === 'idiv' || v.v === 'mod')),
    (v) => (v.k === 'sym' && v.v === '|') || (v.k === 'name' && v.v === 'union'),
    (v) => v.k === 'name' && (v.v === 'intersect' || v.v === 'except'),
  ];

  const binary = (level: number): Expr => {
    if (level === LEVELS.length) return typed();
    // In XPath 1.0 = and != bind looser than < and >, and both may be chained.
    if (level === 2 && compat) return equality();
    let a = binary(level + 1);
    while (LEVELS[level](peek())) {
      const op = next();
      a = { t: 'bin', op: op.v === '|' ? 'union' : op.v, a, b: binary(level + 1), at: op.at };
      if (level === 2 || level === 4) break;
    }
    return a;
  };
  const chain = (ops: readonly string[], below: () => Expr): Expr => {
    let a = below();
    while (peek().k === 'sym' && ops.includes(peek().v)) {
      const op = next();
      a = { t: 'bin', op: op.v, a, b: below(), at: op.at };
    }
    return a;
  };
  const equality = () => chain(['=', '!='], () => chain(['<', '<=', '>', '>='], () => binary(3)));

  const typed = (): Expr => {
    const at = peek().at;
    let e = arrow();
    if (word('cast') && word('as', 1)) {
      p += 2;
      e = { t: 'cast', e, ...singleType(), at };
    }
    if (word('castable') && word('as', 1)) {
      p += 2;
      e = { t: 'castable', e, ...singleType(), at };
    }
    if (word('treat') && word('as', 1)) {
      p += 2;
      e = { t: 'treat', e, type: sequenceType(), at };
    }
    if (word('instance') && word('of', 1)) {
      p += 2;
      e = { t: 'instance', e, type: sequenceType(), at };
    }
    return e;
  };
  const singleType = () => {
    if (peek().k !== 'name') fail('A type name was expected');
    return { type: next().v, optional: skip('?') };
  };

  const arrow = (): Expr => {
    let e = unary();
    while (is('=>')) {
      const at = next().at;
      if (peek().k === 'name') {
        const name = nameOf(next().v);
        e = { t: 'call', name, args: [e, ...args()], at };
      } else {
        let f: Expr;
        if (is('$')) f = { t: 'var', at: peek().at, name: nameOf(variable()) };
        else {
          take('(');
          f = paren(at);
        }
        e = { t: 'dyncall', e: f, args: [e, ...args()], at };
      }
    }
    return e;
  };
  const paren = (at: number): Expr => {
    if (skip(')')) return { t: 'seq', items: [], at };
    const e = expr();
    take(')');
    return e;
  };

  const unary = (): Expr => {
    const at = peek().at;
    if (skip('-')) return { t: 'neg', e: unary(), at };
    if (skip('+')) return { t: 'plus', e: unary(), at };
    let e = path();
    while (is('!')) {
      const bang = next().at;
      e = { t: 'bin', op: '!', a: e, b: path(), at: bang };
    }
    return e;
  };

  const startsStep = (): boolean => {
    const t = peek();
    if (t.k === 'end') return false;
    if (t.k === 'name' || t.k === 'num' || t.k === 'str') return true;
    return ['.', '..', '@', '*', '$', '(', '[', '?'].includes(t.v);
  };

  const path = (): Expr => {
    const at = peek().at;
    if (is('/') || is('//')) {
      const root = next().v as '/' | '//';
      if (root === '/' && !startsStep()) return { t: 'path', root, parts: [], at };
      // "/" before an operator name or a star that multiplies is the root itself; a step is the usual meaning.
      const parts: { sep: '' | '/' | '//'; e: Expr }[] = [{ sep: '', e: step() }];
      while (is('/') || is('//')) parts.push({ sep: next().v as '/' | '//', e: step() });
      return { t: 'path', root, parts, at };
    }
    const first = step();
    if (!is('/') && !is('//')) return first;
    const parts: { sep: '' | '/' | '//'; e: Expr }[] = [{ sep: '', e: first }];
    while (is('/') || is('//')) parts.push({ sep: next().v as '/' | '//', e: step() });
    return { t: 'path', root: '', parts, at };
  };

  const predicates = (): Expr[] => {
    const preds: Expr[] = [];
    while (skip('[')) {
      preds.push(expr());
      take(']');
    }
    return preds;
  };

  const kindTest = (): Test => {
    const t = next();
    const kind = t.v;
    take('(');
    let test: Test;
    const named = (k: 'element' | 'attribute'): Test => {
      let name: Name | undefined;
      if (skip('*')) name = undefined;
      else if (peek().k === 'name') name = nameOf(next().v);
      if (skip(',')) {
        next();
        skip('?');
      }
      return { kind: k, name };
    };
    switch (kind) {
      case 'node':
      case 'text':
      case 'comment':
        test = { kind };
        break;
      case 'processing-instruction': {
        const target = peek();
        test = { kind: 'pi', target: target.k === 'str' || target.k === 'name' ? next().v : undefined };
        break;
      }
      case 'element':
      case 'schema-element':
        test = named('element');
        break;
      case 'attribute':
      case 'schema-attribute':
        test = named('attribute');
        break;
      case 'document-node':
        if (!is(')')) kindTest();
        test = { kind: 'document' };
        break;
      default:
        return fail(`${kind}() cannot be used here`, t.at);
    }
    take(')');
    return test;
  };

  const nodeTest = (axis: Axis): Test => {
    const t = peek();
    if (is('*')) {
      next();
      return { kind: 'name', name: { prefix: '*', local: '*' } };
    }
    if (t.k !== 'name') return fail(t.k === 'end' ? 'The path stops in the middle: a name is missing' : `A name was expected, not "${t.v}"`);
    if (is('(', 1) && KINDS.has(t.v)) return kindTest();
    next();
    void axis;
    return { kind: 'name', name: nameOf(t.v) };
  };

  const step = (): Expr => {
    const t = peek();
    const at = t.at;
    const axisStep = (axis: Axis, test: Test): Expr => ({ t: 'step', step: { axis, test, preds: predicates() }, at });
    if (is('..')) {
      next();
      return axisStep('parent', { kind: 'node' });
    }
    if (is('@')) {
      next();
      return axisStep('attribute', nodeTest('attribute'));
    }
    if (t.k === 'name' && is('::', 1)) {
      if (!AXES.has(t.v)) fail(`There is no axis called "${t.v}"`, at);
      next();
      next();
      return axisStep(t.v as Axis, nodeTest(t.v as Axis));
    }
    if (is('*')) return axisStep('child', nodeTest('child'));
    if (t.k === 'name') {
      const after = peek(1);
      const call = after.k === 'sym' && after.v === '(' && !['if', 'typeswitch', 'switch'].includes(t.v);
      if (call && KINDS.has(t.v) && t.v !== 'item' && t.v !== 'empty-sequence') {
        const test = kindTest();
        return axisStep(test.kind === 'attribute' ? 'attribute' : 'child', test);
      }
      const primary = (after.v === '#' && after.k === 'sym') || call || ((t.v === 'map' || t.v === 'array') && after.v === '{') || (t.v === 'function' && after.v === '(');
      if (!primary) return axisStep('child', nodeTest('child'));
    }
    return postfix();
  };

  const args = (): Expr[] => {
    take('(');
    const out: Expr[] = [];
    if (skip(')')) return out;
    do {
      if (is('?') && (is(',', 1) || is(')', 1))) out.push({ t: 'hole', at: next().at });
      else out.push(single());
    } while (skip(','));
    take(')');
    return out;
  };

  const lookupKey = (): Expr | '*' => {
    const t = peek();
    if (skip('*')) return '*';
    if (t.k === 'name') {
      next();
      return { t: 'str', v: t.v, at: t.at };
    }
    if (t.k === 'num') {
      next();
      return { t: 'num', v: Number(t.v), type: 'integer', at: t.at };
    }
    take('(');
    return paren(t.at);
  };

  const postfix = (): Expr => {
    let e = primary();
    for (;;) {
      const at = peek().at;
      if (is('[')) e = { t: 'filter', e, preds: predicates(), at };
      else if (is('(')) e = { t: 'dyncall', e, args: args(), at };
      else if (is('?')) {
        next();
        e = { t: 'lookup', e, key: lookupKey(), at };
      } else return e;
    }
  };

  const primary = (): Expr => {
    const t = next();
    const at = t.at;
    if (t.k === 'str') return { t: 'str', v: t.v, at };
    if (t.k === 'num') return { t: 'num', v: Number(t.v), type: compat ? 'double' : (t.type ?? 'integer'), at };
    if (t.k === 'name') {
      if (t.v === 'function' && is('(')) {
        take('(');
        const params: string[] = [];
        if (!is(')')) {
          do {
            params.push(variable());
            if (word('as')) {
              next();
              sequenceType();
            }
          } while (skip(','));
        }
        take(')');
        if (word('as')) {
          next();
          sequenceType();
        }
        take('{');
        const body: Expr = is('}') ? { t: 'seq', items: [], at } : expr();
        take('}');
        return { t: 'inline', params, body, at };
      }
      if (t.v === 'map' && is('{')) {
        take('{');
        const entries: { k: Expr; v: Expr }[] = [];
        if (!is('}')) {
          do {
            const k = single();
            take(':');
            entries.push({ k, v: single() });
          } while (skip(','));
        }
        take('}');
        return { t: 'map', entries, at };
      }
      if (t.v === 'array' && is('{')) {
        take('{');
        const body: Expr = is('}') ? { t: 'seq', items: [], at } : expr();
        take('}');
        return { t: 'array', members: null, body, at };
      }
      if (skip('#')) {
        const n = next();
        if (n.k !== 'num') fail('A number of arguments must follow #', n.at);
        return { t: 'fnref', name: nameOf(t.v), arity: Number(n.v), at };
      }
      return { t: 'call', name: nameOf(t.v), args: args(), at };
    }
    switch (t.v) {
      case '$':
        if (peek().k !== 'name') fail('A variable name must follow $');
        return { t: 'var', name: nameOf(next().v), at };
      case '(':
        return paren(at);
      case '.':
        return { t: 'dot', at };
      case '[': {
        const members: Expr[] = [];
        if (!is(']')) {
          do members.push(single());
          while (skip(','));
        }
        take(']');
        return { t: 'array', members, at };
      }
      case '?':
        return { t: 'lookup', e: null, key: lookupKey(), at };
      default:
        return fail(t.k === 'end' ? (source.trim() ? 'The expression stops in the middle' : 'The expression is empty') : `"${t.v}" cannot be used here`, at);
    }
  };

  const sequenceType = (): SeqType => {
    const t = peek();
    let item: SeqType['item'];
    if (skip('(')) {
      const inner = sequenceType();
      take(')');
      item = inner.item;
    } else if (t.k !== 'name') return fail('A type was expected');
    else if (is('(', 1)) {
      if (t.v === 'empty-sequence' || t.v === 'item') {
        p += 2;
        take(')');
        item = t.v === 'item' ? 'item' : 'empty';
      } else if (t.v === 'function' || t.v === 'map' || t.v === 'array') {
        // Their parameters are read and not checked further.
        next();
        let depth = 0;
        do {
          const s = next();
          if (s.k === 'end') fail('A type is not closed');
          if (s.k === 'sym' && s.v === '(') depth++;
          if (s.k === 'sym' && s.v === ')') depth--;
        } while (depth > 0);
        if (t.v === 'function' && word('as')) {
          next();
          sequenceType();
        }
        item = t.v;
      } else item = { test: kindTest() };
    } else {
      next();
      item = { atomic: t.v };
    }
    const many = item !== 'empty' && peek().k === 'sym' && ['?', '*', '+'].includes(peek().v) ? (next().v as '?' | '*' | '+') : '';
    return { item, many };
  };

  if (source.trim() === '') fail('The expression is empty', 0);
  const out = expr();
  if (peek().k !== 'end') fail(`"${peek().v}" was not expected here`);
  return out;
}

/** Reads a type as an `as` attribute has it. */
export function parseSequenceType(source: string): SeqType {
  const e = parseXPath(`. instance of ${source}`);
  if (e.t !== 'instance') throw new XPathError('XPST0003', `"${source}" is not a type`);
  return e.type;
}

export const ATOM_TYPES: Record<string, AtomType | 'string' | 'boolean' | 'double' | 'numeric' | 'any'> = {
  string: 'string',
  normalizedString: 'string',
  token: 'string',
  language: 'string',
  NMTOKEN: 'string',
  Name: 'string',
  NCName: 'string',
  ID: 'string',
  IDREF: 'string',
  ENTITY: 'string',
  boolean: 'boolean',
  double: 'double',
  float: 'double',
  decimal: 'decimal',
  integer: 'integer',
  int: 'integer',
  long: 'integer',
  short: 'integer',
  byte: 'integer',
  nonNegativeInteger: 'integer',
  positiveInteger: 'integer',
  nonPositiveInteger: 'integer',
  negativeInteger: 'integer',
  unsignedInt: 'integer',
  unsignedLong: 'integer',
  unsignedShort: 'integer',
  unsignedByte: 'integer',
  untypedAtomic: 'untyped',
  date: 'date',
  time: 'time',
  dateTime: 'dateTime',
  dateTimeStamp: 'dateTime',
  gYear: 'gYear',
  gYearMonth: 'gYearMonth',
  gMonth: 'gMonth',
  gMonthDay: 'gMonthDay',
  gDay: 'gDay',
  duration: 'duration',
  dayTimeDuration: 'dayTimeDuration',
  yearMonthDuration: 'yearMonthDuration',
  QName: 'QName',
  anyURI: 'anyURI',
  hexBinary: 'hexBinary',
  base64Binary: 'base64Binary',
  numeric: 'numeric',
  anyAtomicType: 'any',
  anySimpleType: 'any',
};
