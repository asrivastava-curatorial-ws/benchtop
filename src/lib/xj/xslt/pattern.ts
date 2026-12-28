/** XSLT match patterns: whether a node fits, and how specific the pattern is. */
import { isDocument, parentOf, type XNode } from '../dom';
import { compile, type Env, testNode, truth } from '../xpath/eval';
import { type Expr, parseXPath, type Step, type Test } from '../xpath/parse';
import { type Ctx, type Item, isAtomic, isNode, isNumeric, value, XPathError } from '../xpath/types';

export interface Pattern {
  /** The default priority. */
  priority: number;
  test: (n: XNode, c: Ctx) => boolean;
  /** Patterns such as .[. instance of xs:string] that fit values. */
  atomic?: (i: Item, c: Ctx) => boolean;
}

const bad = (source: string, why: string): never => {
  throw new XPathError('XTSE0340', `"${source}" cannot be a match pattern: ${why}.`);
};

function priorityOf(step: Step): number {
  if (step.preds.length) return 0.5;
  const { test } = step;
  switch (test.kind) {
    case 'name':
      if (test.name.local === '*' && test.name.prefix === '*') return -0.5;
      return test.name.local === '*' || test.name.prefix === '*' ? -0.25 : 0;
    case 'pi':
      return test.target ? 0 : -0.5;
    case 'element':
    case 'attribute':
      return test.name && test.name.local !== '*' ? 0 : -0.5;
    default:
      return -0.5;
  }
}

/** Reads a pattern; each alternative around "|" stands for itself. */
export function parsePattern(source: string, env: Env): Pattern[] {
  const out: Pattern[] = [];
  const split = (e: Expr): void => {
    if (e.t === 'bin' && e.op === 'union') {
      split(e.a);
      split(e.b);
    } else out.push(one(e, source, env));
  };
  split(parseXPath(source, env.compat));
  return out;
}

function one(e: Expr, source: string, env: Env): Pattern {
  if (e.t === 'dot' || (e.t === 'filter' && e.e.t === 'dot')) {
    const preds = e.t === 'filter' ? e.preds.map((p) => compile(p, env)) : [];
    const fits = (item: Item, c: Ctx) => preds.every((p) => truth(p({ ...c, item, pos: 1, size: 1 })));
    return { priority: preds.length ? 1 : -1, test: fits, atomic: fits };
  }
  type Part = { sep: '' | '/' | '//'; step: Step } | { sep: '' | '/' | '//'; nodes: (c: Ctx) => Item[] };
  const parts: Part[] = [];
  let root: '' | '/' | '//' = '';
  const push = (sep: '' | '/' | '//', x: Expr): void => {
    if (x.t === 'step') {
      const { axis } = x.step;
      if (axis !== 'child' && axis !== 'attribute' && axis !== 'descendant' && axis !== 'descendant-or-self' && axis !== 'self') bad(source, `the axis ${axis}:: is not allowed`);
      parts.push({ sep, step: x.step });
    } else if (x.t === 'call' && ['key', 'id', 'doc', 'root', 'document'].includes(x.name.local)) parts.push({ sep, nodes: compile(x, env) });
    else if (x.t === 'filter' && x.e.t === 'call') parts.push({ sep, nodes: compile(x, env) });
    else if (x.t === 'var') parts.push({ sep, nodes: compile(x, env) });
    else bad(source, 'it has to be a path');
  };
  if (e.t === 'path') {
    root = e.root;
    for (const p of e.parts) push(p.sep, p.e);
  } else push('', e);

  if (!parts.length) return { priority: -0.5, test: (n) => isDocument(n) };
  const compiled = parts.map((p) => ('step' in p ? { sep: p.sep, axis: p.step.axis, test: p.step.test, preds: p.step.preds.map((x) => ({ e: x, run: compile(x, env) })) } : p));
  const priority = parts.length === 1 && !root && 'step' in parts[0] ? priorityOf(parts[0].step) : 0.5;

  const isKind = (n: XNode, test: Test, axis: Step['axis']): boolean => {
    if (axis === 'attribute') return n.nodeType === 2 && testNode(n, test, 'attribute', env);
    if (n.nodeType === 2) return false;
    if (test.kind === 'node' && isDocument(n)) return false;
    return testNode(n, test, 'child', env);
  };
  /** Whether n fits step i, by itself and by its predicates among its siblings. */
  const stepFits = (n: XNode, i: number, c: Ctx): boolean => {
    const s = compiled[i];
    if ('nodes' in s) return s.nodes({ ...c, item: n }).includes(n);
    if (!isKind(n, s.test, s.axis)) return false;
    if (!s.preds.length) return true;
    const parent = parentOf(n);
    let list: XNode[] = parent ? (n.nodeType === 2 ? [n] : parent.childNodes.filter((k) => isKind(k, s.test, s.axis))) : [n];
    for (const p of s.preds) {
      const size = list.length;
      const check = (m: XNode, pos: number): boolean => {
        const r = p.run({ ...c, item: m, pos, size, host: c.host ? { ...c.host, current: n } : c.host });
        if (r.length === 1 && isAtomic(r[0]) && isNumeric(r[0])) return value(r[0]) === pos;
        return truth(r);
      };
      // Only n's own answer matters after the last predicate; earlier ones decide positions.
      if (p === s.preds[s.preds.length - 1]) return check(n, list.indexOf(n) + 1);
      list = list.filter((m, k) => check(m, k + 1));
      if (!list.includes(n)) return false;
    }
    return true;
  };
  const from = (n: XNode, i: number, c: Ctx): boolean => {
    if (!stepFits(n, i, c)) return false;
    const s = compiled[i];
    const parent = parentOf(n);
    if (i === 0) return root === '' ? true : root === '/' ? !!parent && isDocument(parent) : !!parent || isDocument(n);
    const deep = s.sep === '//' || ('axis' in s && (s.axis === 'descendant' || s.axis === 'descendant-or-self'));
    if (!deep) return !!parent && from(parent, i - 1, c);
    for (let p = parent; p; p = parentOf(p)) if (from(p, i - 1, c)) return true;
    return false;
  };
  return { priority, test: (n, c) => isNode(n) && from(n, compiled.length - 1, c) };
}
