/** XPath on a document, for the query panel: 1.0 or 3.1 rules, with the document's own prefixes. */
import { isElement, type ReadXml, scopeOf, type XNode } from './dom';
import { serializeXml } from './serialize';
import { compileText, type Env } from './xpath/eval';
import { builtin } from './xpath/functions';
import { atomText, type Ctx, describe, type Item, isAtomic, isNode, type Scope, XArray, XMap } from './xpath/types';

/** Prefixes usable in an expression: those on the root, and those declared deeper down. */
export function prefixesOf(read: ReadXml): Map<string, string> {
  const root = read.doc.documentElement;
  const out = root ? scopeOf(root) : new Map<string, string>();
  const walk = (n: XNode) => {
    if (isElement(n)) for (const a of n.attributes) if (a.prefix === 'xmlns' && !out.has(a.localName)) out.set(a.localName, a.value);
    n.childNodes.forEach(walk);
  };
  if (root) walk(root);
  return out;
}

export function envFor(names: ReadonlyMap<string, string>, version: '1.0' | '3.1', elementNs?: string): Env {
  return { compat: version === '1.0', ns: (p) => (p === '' ? undefined : names.get(p)), elementNs, functions: (uri, local, arity) => builtin(uri, local, arity) };
}

export interface XPathOptions {
  version: '1.0' | '3.1';
  /** Names without a prefix mean the document's default namespace. */
  defaultNs?: boolean;
  prefixes?: Record<string, string>;
  variables?: Record<string, string>;
  load?: Ctx['load'];
}

export function runXPath(read: ReadXml, expression: string, options: XPathOptions, from?: XNode): Item[] {
  const names = prefixesOf(read);
  for (const [p, uri] of Object.entries(options.prefixes ?? {})) names.set(p, uri);
  const env = envFor(names, options.version, options.defaultNs ? names.get('') : undefined);
  let vars: Scope = null;
  for (const [name, v] of Object.entries(options.variables ?? {})) vars = { name, value: [v], up: vars };
  return compileText(expression, env)({ item: from ?? read.doc, pos: 1, size: 1, vars, compat: env.compat, now: new Date(), load: options.load });
}

/** One result, as text to show and copy. */
export function itemSource(i: Item, read?: ReadXml): string {
  if (isNode(i)) {
    const place = read?.at.get(i);
    if (place && read && i.nodeType === 1) return read.source.slice(place.start, place.end);
    return i.nodeType === 2 || i.nodeType === 3 || i.nodeType === 4 ? describe(i) : serializeXml(i);
  }
  if (i instanceof XMap || i instanceof XArray || !isAtomic(i)) return describe(i);
  return atomText(i);
}
