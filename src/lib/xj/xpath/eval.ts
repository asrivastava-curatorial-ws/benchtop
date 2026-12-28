/**
 * Evaluates XPath: an expression becomes a function of its context. It keeps XPath 1.0's rules in
 * `compat` mode (stylesheets that say version="1.0") and the 3.1 rules otherwise.
 */
import { attrsOf, DOCUMENT, inOrder, isAttr, isDocument, isElement, isTextNode, order, parentOf, rootOf, scopeOf, type XElement, type XNode } from '../dom';
import { arithmetic, castTo, compare, toNumber } from './cast';
import { ATOM_TYPES, type Axis, type Expr, type Name, parseXPath, type SeqType, type Step, type Test } from './parse';
import {
  Atom,
  type Atomic,
  atomize,
  atomText,
  type Ctx,
  describe,
  err,
  Fn,
  type Item,
  int,
  isAtomic,
  isInt,
  isNode,
  isNumeric,
  itemText,
  lookup,
  untyped,
  value,
  XArray,
  XMap,
  XPathError,
} from './types';

export const FN = 'http://www.w3.org/2005/xpath-functions';
export const XS = 'http://www.w3.org/2001/XMLSchema';

export type Impl = (args: Item[][], c: Ctx, env: Env) => Item[];

/** What an expression knows before it runs. */
export interface Env {
  compat: boolean;
  /** Address of a prefix. */
  ns: (prefix: string) => string | undefined;
  /** For element names without a prefix (xpath-default-namespace). */
  elementNs?: string;
  /** Functions by address, name and number of arguments. */
  functions: (uri: string, local: string, arity: number) => Impl | undefined;
  /** Look functions up when the expression is read, not when it first runs. */
  strict?: boolean;
}

export type Compiled = (c: Ctx) => Item[];

/* ------------------------------------------------------------------ truth, etc -- */

export function truth(items: readonly Item[]): boolean {
  if (items.length === 0) return false;
  const first = items[0];
  if (isNode(first)) return true;
  if (items.length > 1) return err('FORG0006', 'Several values cannot be taken as true or false.');
  if (typeof first === 'boolean') return first;
  if (typeof first === 'string') return first !== '';
  if (typeof first === 'number') return first !== 0 && !Number.isNaN(first);
  if (first instanceof Atom) {
    if (first.type === 'untyped' || first.type === 'anyURI') return first.value !== '';
    if (first.type === 'integer' || first.type === 'decimal') return first.value !== 0;
  }
  return err('FORG0006', `${describe(first)} cannot be taken as true or false.`);
}

export function one(items: readonly Item[], what = 'value'): Atomic | undefined {
  const atoms = atomize(items);
  if (atoms.length > 1) return err('XPTY0004', `One ${what} was expected, not ${atoms.length}.`);
  return atoms[0];
}

export const text1 = (items: readonly Item[], c: Ctx): string => {
  if (c.compat) return items.length ? itemText(items[0], true) : '';
  const a = one(items);
  return a === undefined ? '' : atomText(a);
};

/** Compares as = < > do: any pair that fits makes it true. */
function general(op: string, left: Item[], right: Item[], c: Ctx): boolean {
  const zone = -c.now.getTimezoneOffset();
  const test = (n: number) => (op === '=' ? n === 0 : op === '!=' ? n !== 0 : op === '<' ? n < 0 : op === '<=' ? n <= 0 : op === '>' ? n > 0 : n >= 0);
  if (c.compat) {
    const single = (s: Item[]) => (s.length === 1 && typeof s[0] === 'boolean' ? s[0] : undefined);
    if (single(left) !== undefined || single(right) !== undefined) return test(Number(truth(left)) - Number(truth(right)));
    const a = atomize(left);
    const b = atomize(right);
    const numbers = op !== '=' && op !== '!=';
    return a.some((x) =>
      b.some((y) => {
        if (numbers || isNumeric(x) || isNumeric(y)) {
          const d = toNumber(x) - toNumber(y);
          const same = toNumber(x) === toNumber(y);
          return test(same ? 0 : d);
        }
        return test(atomText(x, true) === atomText(y, true) ? 0 : 1);
      }),
    );
  }
  const a = atomize(left);
  const b = atomize(right);
  const isUntyped = (x: Atomic): boolean => x instanceof Atom && x.type === 'untyped';
  const fitted = (x: Atomic, other: Atomic): Atomic => {
    if (!isUntyped(x)) return x;
    if (isUntyped(other) || typeof other === 'string') return atomText(x);
    if (isNumeric(other)) return toNumber(x);
    return castTo(x, other instanceof Atom ? other.type : 'boolean');
  };
  return a.some((x) => b.some((y) => test(compare(fitted(x, y), fitted(y, x), zone))));
}

const VALUE_OP: Record<string, (n: number) => boolean> = { eq: (n) => n === 0, ne: (n) => n !== 0, lt: (n) => n < 0, le: (n) => n <= 0, gt: (n) => n > 0, ge: (n) => n >= 0 };

/* -------------------------------------------------------------------- types -- */

export function matchesType(item: Item, type: SeqType, env: Env): boolean {
  const t = type.item;
  if (t === 'item') return true;
  if (t === 'empty') return false;
  if (t === 'map') return item instanceof XMap;
  if (t === 'array') return item instanceof XArray;
  if (t === 'function') return item instanceof Fn || item instanceof XMap || item instanceof XArray;
  if ('test' in t) return isNode(item) && testNode(item, t.test, 'self', env);
  if (!isAtomic(item)) return false;
  const local = t.atomic.replace(/^.*[:}]/, '');
  const want = ATOM_TYPES[local];
  if (!want) return err('XPST0051', `There is no type ${t.atomic}.`);
  if (want === 'any') return true;
  if (want === 'numeric') return isNumeric(item);
  const have = item instanceof Atom ? item.type : typeof item === 'number' ? 'double' : typeof item;
  if (local !== want && local !== 'untypedAtomic' && ['string', 'integer'].includes(want)) {
    // A derived type: the value has to fit it.
    if (have !== want) return false;
    try {
      castTo(item, local);
      return want === 'integer';
    } catch {
      return false;
    }
  }
  return have === want || (want === 'decimal' && have === 'integer') || (want === 'duration' && (have === 'dayTimeDuration' || have === 'yearMonthDuration'));
}

export function instanceOf(items: readonly Item[], type: SeqType, env: Env): boolean {
  if (type.item === 'empty') return items.length === 0;
  if (items.length === 0) return type.many === '?' || type.many === '*';
  if (items.length > 1 && (type.many === '' || type.many === '?')) return false;
  return items.every((i) => matchesType(i, type, env));
}

/** The conversion rules for function arguments and `as`: values fit themselves to the type. */
export function convert(items: Item[], type: SeqType, env: Env, what: string): Item[] {
  let out: Item[] = items;
  const t = type.item;
  if (typeof t === 'object' && 'atomic' in t) {
    const local = t.atomic.replace(/^.*[:}]/, '');
    const want = ATOM_TYPES[local];
    out = atomize(items).map((a) => {
      if (a instanceof Atom && a.type === 'untyped' && want !== 'any' && want !== 'untyped') return castTo(a, want === 'numeric' ? 'double' : local, env.ns);
      if (want === 'double' && isNumeric(a)) return value(a);
      if (want === 'string' && a instanceof Atom && a.type === 'anyURI') return a.value;
      if (env.compat && want === 'string') return atomText(a, true);
      if (env.compat && (want === 'numeric' || want === 'double')) return toNumber(a);
      return a;
    });
  }
  if (!instanceOf(out, type, env)) {
    const shown = out.length ? out.slice(0, 3).map(describe).join(', ') : 'nothing';
    err('XPTY0004', `${what} does not fit its type: it is ${shown}.`);
  }
  return out;
}

/* -------------------------------------------------------------------- nodes -- */

export function testNode(n: XNode, test: Test, axis: Axis, env: Env): boolean {
  switch (test.kind) {
    case 'node':
      return true;
    case 'text':
      return isTextNode(n);
    case 'comment':
      return n.nodeType === 8;
    case 'pi':
      return n.nodeType === 7 && (test.target === undefined || n.nodeName === test.target);
    case 'document':
      return isDocument(n);
    case 'element':
      return isElement(n) && (!test.name || fits(n, test.name, env.elementNs ?? '', env));
    case 'attribute':
      return isAttr(n) && (!test.name || fits(n, test.name, '', env));
    default:
      if (axis === 'attribute' || axis === 'namespace') return isAttr(n) && fits(n, test.name, '', env);
      return isElement(n) && fits(n, test.name, env.elementNs ?? '', env);
  }
}

function fits(n: { localName: string | null; namespaceURI: string | null }, name: Name, plain: string, env: Env): boolean {
  if (name.local !== '*' && n.localName !== name.local) return false;
  if (name.prefix === '*') return true;
  const uri = name.uri !== undefined ? name.uri : name.prefix ? prefixUri(name.prefix, env) : plain;
  return (n.namespaceURI ?? '') === uri;
}

function prefixUri(prefix: string, env: Env): string {
  if (prefix === 'xml') return 'http://www.w3.org/XML/1998/namespace';
  const uri = env.ns(prefix);
  return uri ?? err('XPST0081', `The prefix "${prefix}" is not declared.`);
}

function* walkDown(n: XNode): Generator<XNode> {
  for (const c of n.childNodes) {
    yield c;
    yield* walkDown(c);
  }
}
function* walkUp(n: XNode): Generator<XNode> {
  for (let p = parentOf(n); p; p = parentOf(p)) yield p;
}
function* siblings(n: XNode, back: boolean): Generator<XNode> {
  if (isAttr(n)) return;
  for (let s = back ? n.previousSibling : n.nextSibling; s; s = back ? s.previousSibling : s.nextSibling) yield s;
}
function* backwards(n: XNode): Generator<XNode> {
  for (let i = n.childNodes.length - 1; i >= 0; i--) yield* backwards(n.childNodes[i]);
  yield n;
}

/** The nodes of an axis, nearest first. */
function* along(n: XNode, axis: Axis): Generator<XNode> {
  switch (axis) {
    case 'child':
      yield* n.childNodes;
      return;
    case 'attribute':
      if (isElement(n)) yield* attrsOf(n);
      return;
    case 'self':
      yield n;
      return;
    case 'descendant':
      yield* walkDown(n);
      return;
    case 'descendant-or-self':
      yield n;
      yield* walkDown(n);
      return;
    case 'parent': {
      const p = parentOf(n);
      if (p) yield p;
      return;
    }
    case 'ancestor':
      yield* walkUp(n);
      return;
    case 'ancestor-or-self':
      yield n;
      yield* walkUp(n);
      return;
    case 'following-sibling':
      yield* siblings(n, false);
      return;
    case 'preceding-sibling':
      yield* siblings(n, true);
      return;
    case 'following':
      if (isAttr(n) && n.ownerElement) yield* walkDown(n.ownerElement);
      for (let at: XNode | null = isAttr(n) ? n.ownerElement : n; at; at = at.parentNode)
        for (const s of siblings(at, false)) {
          yield s;
          yield* walkDown(s);
        }
      return;
    case 'preceding':
      for (let at: XNode | null = isAttr(n) ? n.ownerElement : n; at; at = at.parentNode) for (const s of siblings(at, true)) yield* backwards(s);
      return;
    case 'namespace':
      if (isElement(n)) yield* namespaces(n);
      return;
  }
}

const REVERSE = new Set<Axis>(['ancestor', 'ancestor-or-self', 'preceding', 'preceding-sibling', 'parent']);

/** Namespace nodes, stood in for by attributes named after the prefix. */
export function namespaces(el: XElement): XNode[] {
  const doc = el.ownerDocument;
  const out: XNode[] = [];
  if (!doc) return out;
  for (const [prefix, uri] of scopeOf(el)) {
    const a = doc.createAttributeNS(null, prefix || 'xmlns');
    a.value = uri;
    out.push(a);
  }
  return out;
}

/* ---------------------------------------------------------------- compiling -- */

const constant =
  (items: Item[]): Compiled =>
  () =>
    items;

export function compile(e: Expr, env: Env): Compiled {
  switch (e.t) {
    case 'str':
      return constant([e.v]);
    case 'num':
      return constant([e.type === 'double' ? e.v : new Atom(e.type, e.v)]);
    case 'dot':
      return (c) => (c.item === undefined ? err('XPDY0002', 'There is no context item here for "."') : [c.item]);
    case 'var': {
      const name = varKey(e.name, env);
      return (c) => lookup(c.vars, name) ?? err('XPST0008', `There is no variable $${e.name.prefix ? `${e.name.prefix}:` : ''}${e.name.local}.`);
    }
    case 'seq': {
      const parts = e.items.map((i) => compile(i, env));
      return (c) => parts.flatMap((p) => p(c));
    }
    case 'step': {
      const step = compileStep(e.step, env);
      return (c) => {
        const from = contextNode(c);
        const out = step(from, c);
        return REVERSE.has(e.step.axis) ? inOrder(out) : out;
      };
    }
    case 'path':
      return compilePath(e, env);
    case 'filter': {
      const base = compile(e.e, env);
      const preds = e.preds.map((p) => predicate(p, env));
      return (c) => preds.reduce((list, p) => p(list, c), base(c));
    }
    case 'call':
      return compileCall(e, env);
    case 'dyncall': {
      const f = compile(e.e, env);
      if (e.args.some((a) => a.t === 'hole')) return (c) => [partial(callable(f(c)), e.args, env, c)];
      const args = e.args.map((a) => compile(a, env));
      return (c) =>
        callable(f(c)).call(
          args.map((a) => a(c)),
          c,
        );
    }
    case 'hole':
      return () => err('XPST0003', '"?" can only stand for an argument.');
    case 'fnref': {
      const uri = functionUri(e.name, env);
      return (c) => {
        const impl = env.functions(uri, e.name.local, e.arity) ?? missing(e.name, e.arity, env);
        // position(), last(), name() and others without arguments speak of the context they were named in.
        return [new Fn(e.name.local, e.arity, (args, now) => impl(args, { ...now, item: c.item, pos: c.pos, size: c.size }, env))];
      };
    }
    case 'inline': {
      const body = compile(e.body, env);
      return (made) => [
        new Fn('', e.params.length, (args, c) => {
          let vars = made.vars;
          e.params.forEach((name, i) => {
            vars = { name, value: args[i] ?? [], up: vars };
          });
          return body({ ...c, item: undefined, vars });
        }),
      ];
    }
    case 'map': {
      const entries = e.entries.map((x) => [compile(x.k, env), compile(x.v, env)] as const);
      return (c) => {
        const map = new XMap();
        for (const [k, v] of entries) {
          const key = one(k(c), 'key') ?? err('XPTY0004', 'A map key is empty.');
          const id = XMap.keyOf(key);
          if (map.entries.has(id)) err('XQDY0137', `The map has the key ${atomText(key)} twice.`);
          map.entries.set(id, { key, value: v(c) });
        }
        return [map];
      };
    }
    case 'array': {
      if (e.body) {
        const body = compile(e.body, env);
        return (c) => [new XArray(body(c).map((i) => [i]))];
      }
      const members = (e.members ?? []).map((m) => compile(m, env));
      return (c) => [new XArray(members.map((m) => m(c)))];
    }
    case 'lookup': {
      const base = e.e ? compile(e.e, env) : (c: Ctx) => (c.item === undefined ? [] : [c.item]);
      const key = e.key === '*' ? null : compile(e.key, env);
      return (c) =>
        base(c).flatMap((i) => {
          if (i instanceof XMap) return key ? atomize(key(c)).flatMap((k) => i.get(k) ?? []) : [...i.entries.values()].flatMap((x) => x.value);
          if (i instanceof XArray) return key ? atomize(key(c)).flatMap((k) => member(i, k)) : i.members.flat();
          return err('XPTY0004', `"?" looks into maps and arrays, not ${describe(i)}.`);
        });
    }
    case 'bin':
      return compileBinary(e, env);
    case 'neg':
    case 'plus': {
      const inner = compile(e.e, env);
      const k = e.t === 'neg' ? -1 : 1;
      return (c) => {
        const items = inner(c);
        if (c.compat) return [k * toNumber(items.length ? atomize([items[0]])[0] : undefined)];
        const a = one(items, 'number');
        if (a === undefined) return [];
        return [arithmetic('*', a, int(k))];
      };
    }
    case 'if': {
      const [test, a, b] = [compile(e.c, env), compile(e.a, env), compile(e.b, env)];
      return (c) => (truth(test(c)) ? a(c) : b(c));
    }
    case 'for':
    case 'let':
      return compileLoop(e, env);
    case 'some':
    case 'every': {
      const binds = e.binds.map((b) => ({ name: varKeyText(b.name, env), run: compile(b.expr, env) }));
      const ret = compile(e.ret, env);
      const want = e.t === 'some';
      const go = (i: number, c: Ctx): boolean => {
        if (i === binds.length) return truth(ret(c));
        const items = binds[i].run(c);
        const test = (x: Item) => go(i + 1, { ...c, vars: { name: binds[i].name, value: [x], up: c.vars } });
        return want ? items.some(test) : items.every(test);
      };
      return (c) => [go(0, c)];
    }
    case 'instance': {
      const inner = compile(e.e, env);
      return (c) => [instanceOf(inner(c), e.type, env)];
    }
    case 'treat': {
      const inner = compile(e.e, env);
      return (c) => {
        const items = inner(c);
        return instanceOf(items, e.type, env) ? items : err('XPDY0050', 'The value is not of the type "treat as" names.');
      };
    }
    case 'cast':
    case 'castable': {
      const inner = compile(e.e, env);
      const name = e.type.replace(/^.*[:}]/, '');
      const cast = (c: Ctx): Item[] => {
        const a = one(inner(c));
        if (a === undefined) return e.optional ? [] : err('XPTY0004', `Nothing cannot be cast to ${e.type}.`);
        return [castTo(a, name, env.ns)];
      };
      if (e.t === 'cast') return cast;
      return (c) => {
        try {
          cast(c);
          return [true];
        } catch (error) {
          if (error instanceof XPathError) return [false];
          throw error;
        }
      };
    }
  }
}

/** Variables are told apart by address and name, so two prefixes for one address are one variable. */
export function varKey(name: Name, env: { ns: (prefix: string) => string | undefined }): string {
  const uri = name.uri ?? (name.prefix ? env.ns(name.prefix) : '');
  return uri ? `{${uri}}${name.local}` : name.local;
}
export const varKeyText = (text: string, env: Env) => {
  const colon = text.indexOf(':');
  return colon < 0 ? text : varKey({ prefix: text.slice(0, colon), local: text.slice(colon + 1) }, env);
};

function contextNode(c: Ctx): XNode {
  if (c.item === undefined) return err('XPDY0002', 'There is no context node to start this path from.');
  return isNode(c.item) ? c.item : err('XPTY0020', `A path has to start from a node, not ${describe(c.item)}.`);
}

function member(a: XArray, k: Atomic): Item[] {
  const i = toNumber(k);
  if (!Number.isInteger(i) || i < 1 || i > a.members.length) return err('FOAY0001', `The array has ${a.members.length} members; there is no member ${atomText(k)}.`);
  return a.members[i - 1];
}

/** What can be called: functions, and maps and arrays by key. */
export function callable(items: Item[]): Fn {
  const f = items.length === 1 ? items[0] : undefined;
  if (f instanceof Fn) return f;
  if (f instanceof XMap) return new Fn('map', 1, ([k]) => f.get(one(k) as Atomic) ?? []);
  if (f instanceof XArray) return new Fn('array', 1, ([k]) => member(f, one(k) as Atomic));
  return err('XPTY0004', 'This is not a function, so it cannot be called.');
}

function partial(f: Fn, args: Expr[], env: Env, c: Ctx): Fn {
  const fixed = args.map((a) => (a.t === 'hole' ? null : compile(a, env)(c)));
  return new Fn(f.name, fixed.filter((x) => x === null).length, (rest, now) => {
    let i = 0;
    return f.call(
      fixed.map((x) => x ?? rest[i++]),
      now,
    );
  });
}

/** A predicate over a list: a number picks a position, anything else is a test. */
function predicate(e: Expr, env: Env): (items: Item[], c: Ctx) => Item[] {
  if (e.t === 'num') return (items) => (Number.isInteger(e.v) && e.v >= 1 && e.v <= items.length ? [items[e.v - 1]] : []);
  if (e.t === 'call' && e.name.local === 'last' && e.name.prefix === '' && e.args.length === 0) return (items) => items.slice(-1);
  const run = compile(e, env);
  return (items, c) => {
    const size = items.length;
    return items.filter((item, i) => {
      const r = run({ ...c, item, pos: i + 1, size });
      if (r.length === 1 && isAtomic(r[0]) && isNumeric(r[0])) return value(r[0]) === i + 1;
      return truth(r);
    });
  };
}

type StepRun = (from: XNode, c: Ctx) => XNode[];

export function compileStep(step: Step, env: Env): StepRun {
  const preds = step.preds.map((p) => predicate(p, env));
  const { axis, test } = step;
  return (from, c) => {
    let list: XNode[] = [];
    for (const n of along(from, axis)) if (testNode(n, test, axis, env)) list.push(n);
    for (const p of preds) list = p(list, c) as XNode[];
    return list;
  };
}

function compilePath(e: Extract<Expr, { t: 'path' }>, env: Env): Compiled {
  const rootNode = (c: Ctx): XNode => {
    const root = rootOf(contextNode(c));
    return isDocument(root) ? root : c.compat ? root : err('XPDY0050', 'The path starts at "/", but this tree has no document at its root.');
  };
  // //name without a predicate is the descendants by that name: no need to go through every node's children.
  const parts = e.parts.map((part) => {
    const deep = part.sep === '//' || (part.sep === '' && e.root === '//');
    if (part.e.t === 'step') {
      const { axis, test, preds } = part.e.step;
      if (deep && axis === 'child' && preds.length === 0) return { deep: false, step: compileStep({ axis: 'descendant', test, preds }, env), reverse: false };
      return { deep, step: compileStep(part.e.step, env), reverse: REVERSE.has(axis) };
    }
    return { deep, run: compile(part.e, env) };
  });
  return (c) => {
    let current: Item[];
    let i = 0;
    if (e.root) {
      current = [rootNode(c)];
      if (parts.length === 0) return current;
    } else {
      const first = parts[0];
      current = first.step ? first.step(contextNode(c), c) : (first.run as Compiled)(c);
      if (first.reverse) current = inOrder(current as XNode[]);
      i = 1;
    }
    for (; i < parts.length; i++) {
      const part = parts[i];
      if (part.deep) current = inOrder(current.flatMap((n) => (isNode(n) ? [n, ...walkDown(n)] : err('XPTY0019', 'A path goes through nodes only.'))));
      const next: Item[] = [];
      const size = current.length;
      if (part.step) {
        for (const n of current) next.push(...part.step(isNode(n) ? n : err('XPTY0019', `A path goes through nodes only, not ${describe(n)}.`), c));
      } else {
        current.forEach((n, k) => {
          if (!isNode(n)) err('XPTY0019', `A path goes through nodes only, not ${describe(n)}.`);
          for (const x of (part.run as Compiled)({ ...c, item: n, pos: k + 1, size })) next.push(x);
        });
      }
      const nodes = next.filter(isNode).length;
      if (nodes && nodes < next.length) err('XPTY0018', 'A step gives nodes and values mixed.');
      current = nodes ? (size === 1 && part.step && !part.reverse ? next : inOrder(next as XNode[])) : next;
    }
    return current;
  };
}

function compileLoop(e: Extract<Expr, { t: 'for' | 'let' }>, env: Env): Compiled {
  const binds = e.binds.map((b) => ({ name: varKeyText(b.name, env), run: compile(b.expr, env) }));
  const ret = compile(e.ret, env);
  if (e.t === 'let') {
    return (c) => {
      let vars = c.vars;
      for (const b of binds) vars = { name: b.name, value: b.run({ ...c, vars }), up: vars };
      return ret({ ...c, vars });
    };
  }
  const go = (i: number, c: Ctx): Item[] => {
    if (i === binds.length) return ret(c);
    return binds[i].run(c).flatMap((x) => go(i + 1, { ...c, vars: { name: binds[i].name, value: [x], up: c.vars } }));
  };
  return (c) => go(0, c);
}

function compileBinary(e: Extract<Expr, { t: 'bin' }>, env: Env): Compiled {
  const a = compile(e.a, env);
  const b = compile(e.b, env);
  const { op } = e;
  const nodesOnly = (items: Item[]): XNode[] => items.map((i) => (isNode(i) ? i : err('XPTY0004', `"${op}" joins nodes, not ${describe(i)}.`)));
  switch (op) {
    case 'or':
      return (c) => [truth(a(c)) || truth(b(c))];
    case 'and':
      return (c) => [truth(a(c)) && truth(b(c))];
    case '=':
    case '!=':
    case '<':
    case '<=':
    case '>':
    case '>=':
      return (c) => [general(op, a(c), b(c), c)];
    case 'eq':
    case 'ne':
    case 'lt':
    case 'le':
    case 'gt':
    case 'ge': {
      const test = VALUE_OP[op];
      const plain = (x: Atomic): Atomic => (x instanceof Atom && x.type === 'untyped' ? x.value : x);
      return (c) => {
        const x = one(a(c));
        const y = one(b(c));
        return x === undefined || y === undefined ? [] : [test(compare(plain(x), plain(y), -c.now.getTimezoneOffset()))];
      };
    }
    case 'is':
    case '<<':
    case '>>':
      return (c) => {
        const [x] = nodesOnly(a(c));
        const [y] = nodesOnly(b(c));
        if (!x || !y) return [];
        return [op === 'is' ? x === y : op === '<<' ? order(x) < order(y) : order(x) > order(y)];
      };
    case '||':
      return (c) => [text1(a(c), c) + text1(b(c), c)];
    case '!':
      return (c) => {
        const items = a(c);
        return items.flatMap((item, i) => b({ ...c, item, pos: i + 1, size: items.length }));
      };
    case 'to':
      return (c) => {
        const x = one(a(c));
        const y = one(b(c));
        if (x === undefined || y === undefined) return [];
        const from = value(castTo(x, 'integer') as Atom);
        const to = value(castTo(y, 'integer') as Atom);
        if (to - from > 5e6) err('FOAR0002', 'That range is too long.');
        const out: Item[] = [];
        for (let i = from; i <= to; i++) out.push(int(i));
        return out;
      };
    case 'union':
      return (c) => inOrder([...nodesOnly(a(c)), ...nodesOnly(b(c))]);
    case 'intersect':
      return (c) => {
        const other = new Set(nodesOnly(b(c)));
        return inOrder(nodesOnly(a(c)).filter((n) => other.has(n)));
      };
    case 'except':
      return (c) => {
        const other = new Set(nodesOnly(b(c)));
        return inOrder(nodesOnly(a(c)).filter((n) => !other.has(n)));
      };
    default:
      return (c) => {
        const x = a(c);
        const y = b(c);
        if (c.compat) {
          const p = toNumber(x.length ? atomize([x[0]])[0] : undefined);
          const q = toNumber(y.length ? atomize([y[0]])[0] : undefined);
          return [op === '+' ? p + q : op === '-' ? p - q : op === '*' ? p * q : op === 'div' ? p / q : op === 'idiv' ? Math.trunc(p / q) : p % q];
        }
        const p = one(x, 'number');
        const q = one(y, 'number');
        return p === undefined || q === undefined ? [] : [arithmetic(op, p, q, -c.now.getTimezoneOffset())];
      };
  }
}

export function functionUri(name: Name, env: Env): string {
  if (name.uri !== undefined) return name.uri;
  if (!name.prefix) return FN;
  const usual: Record<string, string> = { fn: FN, xs: XS, math: `${FN}/math`, map: `${FN}/map`, array: `${FN}/array` };
  return env.ns(name.prefix) ?? usual[name.prefix] ?? err('XPST0081', `The prefix "${name.prefix}" of the function ${name.prefix}:${name.local}() is not declared.`);
}

function missing(name: Name, arity: number, env: Env): never {
  const uri = functionUri(name, env);
  const others: number[] = [];
  for (let n = 0; n < 9; n++) if (env.functions(uri, name.local, n)) others.push(n);
  const said = `${name.prefix ? `${name.prefix}:` : ''}${name.local}()`;
  return err('XPST0017', others.length ? `${said} takes ${others.join(' or ')} argument${others.length === 1 && others[0] === 1 ? '' : 's'}, not ${arity}.` : `There is no function ${said}.`);
}

function compileCall(e: Extract<Expr, { t: 'call' }>, env: Env): Compiled {
  const uri = functionUri(e.name, env);
  const arity = e.args.length;
  const find = () => env.functions(uri, e.name.local, arity) ?? missing(e.name, arity, env);
  if (e.args.some((a) => a.t === 'hole')) return (c) => [partial(new Fn(e.name.local, arity, (args, now) => find()(args, now, env)), e.args, env, c)];
  const args = e.args.map((a) => compile(a, env));
  let impl: Impl | null = env.strict ? find() : null;
  return (c) => {
    impl ??= find();
    return impl(
      args.map((a) => a(c)),
      c,
      env,
    );
  };
}

/* ------------------------------------------------------------------- one-off -- */

const cache = new Map<string, Expr>();

export function parsed(source: string, compat: boolean): Expr {
  const key = `${compat ? 1 : 3}${source}`;
  let e = cache.get(key);
  if (!e) {
    e = parseXPath(source, compat);
    if (cache.size > 2000) cache.clear();
    cache.set(key, e);
  }
  return e;
}

export const compileText = (source: string, env: Env): Compiled => compile(parsed(source, env.compat), env);

export const isDoc = (n: XNode): boolean => n.nodeType === DOCUMENT;
export { isInt, untyped };
