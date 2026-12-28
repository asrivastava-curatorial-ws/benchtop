/**
 * XML documents for the XML & JSON Studio: a DOM (slimdom, so it also works in a worker) in which
 * every node knows where it sits in the source text. Editors change the text itself, a slice at a
 * time, so comments, entities and the author's own formatting stay as they were.
 */
import { type Attr, Document, type Element, type Node, type Text } from 'slimdom';
import { lineColumn, ToolError } from '../errors';
import { decodeXmlEntities, parseXml, type XmlElement, type XmlNode } from '../xml-scan';

export type XNode = Node;
export type XElement = Element;
export type XAttr = Attr;
export type XDocument = Document;

export const XMLNS = 'http://www.w3.org/2000/xmlns/';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export const ELEMENT = 1;
export const ATTRIBUTE = 2;
export const TEXT = 3;
export const CDATA = 4;
export const PI = 7;
export const COMMENT = 8;
export const DOCUMENT = 9;
export const FRAGMENT = 11;

export interface Place {
  start: number;
  end: number;
  /** Just past the start tag (elements). */
  openEnd?: number;
}

export interface ReadXml {
  doc: Document;
  at: Map<XNode, Place>;
  /** The nodes as scanned, with every position. */
  nodes: XmlNode[];
  source: string;
}

/** Entities an internal DTD subset declares: <!ENTITY name "text">. */
function declared(nodes: readonly XmlNode[]): Map<string, string> {
  const out = new Map<string, string>();
  const doctype = nodes.find((n) => n.type === 'doctype');
  if (doctype?.type !== 'doctype') return out;
  for (const m of doctype.raw.matchAll(/<!ENTITY\s+([^\s%"']+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) {
    if (!out.has(m[1])) out.set(m[1], decodeXmlEntities(m[2] ?? m[3] ?? ''));
  }
  return out;
}

function decoder(entities: Map<string, string>): (raw: string) => string {
  if (entities.size === 0) return decodeXmlEntities;
  return (raw) => raw.replace(/&[^;\s&]+;/g, (whole) => entities.get(whole.slice(1, -1)) ?? decodeXmlEntities(whole));
}

const split = (name: string): [string, string] => {
  const colon = name.indexOf(':');
  return colon < 0 ? ['', name] : [name.slice(0, colon), name.slice(colon + 1)];
};

const DOCTYPE = /^<!DOCTYPE\s+([^\s[>]+)(?:\s+PUBLIC\s+(?:"([^"]*)"|'([^']*)')\s+(?:"([^"]*)"|'([^']*)')|\s+SYSTEM\s+(?:"([^"]*)"|'([^']*)'))?/;

/** Reads XML into a DOM with positions. Throws a ToolError that says where a mistake is. */
export function readXml(source: string): ReadXml {
  const text = source.startsWith('\ufeff') ? ` ${source.slice(1)}` : source;
  const nodes = parseXml(text);
  const doc = new Document();
  const at = new Map<XNode, Place>();
  const decode = decoder(declared(nodes));
  const fail = (message: string, offset: number): never => {
    const { line, column } = lineColumn(text, offset);
    throw new ToolError(`${message} (line ${line}, column ${column}).`, { line, column });
  };
  const build = (list: readonly XmlNode[], parent: XNode, scope: ReadonlyMap<string, string>) => {
    let last: Text | null = null;
    for (const n of list) {
      if (n.type === 'text') {
        const value = n.cdata ? n.value : decode(text.slice(n.start, n.end)).replace(/\r\n?/g, '\n');
        if (parent.nodeType === DOCUMENT) {
          if (value.trim()) fail('There is text outside the root element', n.start + (n.value.length - n.value.trimStart().length));
          continue;
        }
        if (last) {
          last.appendData(value);
          const place = at.get(last);
          if (place) place.end = n.end;
        } else if (value !== '') {
          last = doc.createTextNode(value);
          parent.appendChild(last);
          at.set(last, { start: n.start, end: n.end });
        }
        continue;
      }
      last = null;
      if (n.type === 'comment') {
        const node = doc.createComment(n.raw.slice(4, -3));
        parent.appendChild(node);
        at.set(node, { start: n.start, end: n.end });
      } else if (n.type === 'pi') {
        const m = /^<\?([^\s?]+)\s*([\s\S]*?)\?>$/.exec(n.raw);
        if (!m || m[1].toLowerCase() === 'xml') continue;
        const node = doc.createProcessingInstruction(m[1], m[2]);
        parent.appendChild(node);
        at.set(node, { start: n.start, end: n.end });
      } else if (n.type === 'doctype') {
        const m = DOCTYPE.exec(n.raw);
        if (m && parent.nodeType === DOCUMENT && !doc.doctype) doc.appendChild(doc.implementation.createDocumentType(m[1], m[2] ?? m[3] ?? '', m[4] ?? m[5] ?? m[6] ?? m[7] ?? ''));
      } else if (n.type === 'element') parent.appendChild(element(n, parent, scope));
    }
  };
  const element = (n: XmlElement, parent: XNode, outer: ReadonlyMap<string, string>): Element => {
    if (parent.nodeType === DOCUMENT && doc.documentElement) fail('There can be only one root element', n.start);
    let scope = outer;
    const values = n.attrs.map((a) => {
      const raw = text.slice(a.start, a.end);
      const quote = raw.search(/["']/);
      return decode(raw.slice(quote + 1, -1).replace(/[\t\n\r]/g, ' '));
    });
    n.attrs.forEach((a, i) => {
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) {
        if (scope === outer) scope = new Map(outer);
        (scope as Map<string, string>).set(a.name === 'xmlns' ? '' : a.name.slice(6), values[i]);
      }
    });
    const resolve = (prefix: string, offset: number): string | null => {
      if (prefix === 'xml') return XML_NS;
      const uri = scope.get(prefix);
      if (prefix !== '' && !uri) fail(`The prefix "${prefix}" is not declared`, offset);
      return uri || null;
    };
    const [prefix] = split(n.name);
    let node: Element;
    try {
      node = doc.createElementNS(resolve(prefix, n.start + 1), n.name);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      return fail(`"${n.name}" cannot be an element name`, n.start + 1);
    }
    const seen = new Set<string>();
    n.attrs.forEach((a, i) => {
      if (seen.has(a.name)) fail(`The attribute "${a.name}" is there twice`, a.start);
      seen.add(a.name);
      const [p] = split(a.name);
      const uri = a.name === 'xmlns' || p === 'xmlns' ? XMLNS : p ? resolve(p, a.start) : null;
      try {
        node.setAttributeNS(uri, a.name, values[i]);
      } catch {
        fail(`"${a.name}" cannot be an attribute name`, a.start);
      }
      const own = node.attributes[node.attributes.length - 1];
      if (own) at.set(own, { start: a.start, end: a.end });
    });
    at.set(node, { start: n.start, end: n.end, openEnd: n.openEnd });
    build(n.children, node, scope);
    return node;
  };
  build(nodes, doc, new Map());
  if (!doc.documentElement) fail('There is no root element', text.length);
  return { doc, at, nodes, source };
}

/* ------------------------------------------------------------ moving about -- */

export const isElement = (n: XNode | null | undefined): n is Element => n?.nodeType === ELEMENT;
export const isAttr = (n: XNode | null | undefined): n is Attr => n?.nodeType === ATTRIBUTE;
export const isTextNode = (n: XNode): boolean => n.nodeType === TEXT || n.nodeType === CDATA;
export const isDocument = (n: XNode): boolean => n.nodeType === DOCUMENT || n.nodeType === FRAGMENT;

export const parentOf = (n: XNode): XNode | null => (isAttr(n) ? n.ownerElement : n.parentNode);

export function rootOf(node: XNode): XNode {
  let n = node;
  for (let p = parentOf(n); p; p = parentOf(n)) n = p;
  return n;
}

/** Attributes that are not namespace declarations. */
export const attrsOf = (el: Element): Attr[] => (el.attributes as Attr[]).filter((a) => a.namespaceURI !== XMLNS);

export const kids = (n: XNode): readonly XNode[] => n.childNodes;
export const kidElements = (n: XNode): Element[] => n.childNodes.filter(isElement);

export function stringValue(n: XNode): string {
  switch (n.nodeType) {
    case ATTRIBUTE:
      return (n as Attr).value;
    case TEXT:
    case CDATA:
    case COMMENT:
    case PI:
      return (n as Text).data;
    default: {
      let out = '';
      for (const c of n.childNodes) if (c.nodeType !== COMMENT && c.nodeType !== PI) out += stringValue(c);
      return out;
    }
  }
}

/** The namespaces in scope on an element: prefix to address. */
export function scopeOf(node: XNode): Map<string, string> {
  const out = new Map<string, string>([['xml', XML_NS]]);
  const chain: Element[] = [];
  for (let n: XNode | null = isElement(node) ? node : parentOf(node); n; n = n.parentNode) if (isElement(n)) chain.push(n);
  for (const el of chain.reverse()) {
    for (const a of el.attributes as Attr[]) {
      if (a.namespaceURI !== XMLNS) continue;
      const prefix = a.prefix === 'xmlns' ? a.localName : '';
      if (a.value === '') out.delete(prefix);
      else out.set(prefix, a.value);
    }
  }
  return out;
}

/* Document order: each tree is numbered once, when something first asks. */
const numbered = new WeakMap<XNode, Map<XNode, number>>();
let trees = 0;
const treeNumber = new WeakMap<XNode, number>();

export function order(node: XNode): number {
  const root = rootOf(node);
  let map = numbered.get(root);
  if (!map?.has(node)) {
    const fresh = new Map<XNode, number>();
    let n = 0;
    const walk = (at: XNode) => {
      fresh.set(at, n++);
      if (isElement(at)) for (const a of at.attributes as Attr[]) fresh.set(a, n++);
      for (const c of at.childNodes) walk(c);
    };
    walk(root);
    numbered.set(root, fresh);
    map = fresh;
    if (!treeNumber.has(root)) treeNumber.set(root, trees++);
  }
  return (treeNumber.get(root) ?? 0) * 1e10 + (map.get(node) ?? 0);
}

/** Sorts nodes into document order and drops repeats. */
export function inOrder<T extends XNode>(nodes: readonly T[]): T[] {
  if (nodes.length < 2) return [...nodes];
  const unique = [...new Set(nodes)];
  if (unique.length < 2) return unique;
  const keyed = unique.map((n) => [order(n), n] as const);
  let sorted = true;
  for (let i = 1; i < keyed.length; i++) if (keyed[i - 1][0] > keyed[i][0]) sorted = false;
  if (!sorted) keyed.sort((a, b) => a[0] - b[0]);
  return keyed.map((k) => k[1]);
}

/** A path that finds this node again: /library/book[2]/@id */
export function pathTo(node: XNode): string {
  if (isDocument(node)) return '/';
  const parts: string[] = [];
  for (let n: XNode | null = node; n && !isDocument(n); n = parentOf(n)) {
    if (isAttr(n)) {
      parts.push(`@${n.name}`);
      continue;
    }
    const parent = n.parentNode;
    const same = (c: XNode) => (isElement(n) ? isElement(c) && c.nodeName === n.nodeName : c.nodeType === n?.nodeType);
    const list = parent ? parent.childNodes.filter(same) : [n];
    const name = isElement(n) ? n.nodeName : isTextNode(n) ? 'text()' : n.nodeType === COMMENT ? 'comment()' : 'processing-instruction()';
    parts.push(list.length > 1 ? `${name}[${list.indexOf(n as never) + 1}]` : name);
  }
  return `/${parts.reverse().join('/')}`;
}

export const escapeText = (text: string): string => text.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
export const escapeAttr = (text: string): string => text.replace(/[&<"\n\t\r]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;', '\n': '&#10;', '\t': '&#9;', '\r': '&#13;' })[c] ?? c);

/** Names XML allows (without a colon). */
export const isNCName = (name: string): boolean => /^[\p{L}_][\p{L}\p{N}\p{M}._\-·]*$/u.test(name);
export const isXmlName = (name: string): boolean => /^[\p{L}_:][\p{L}\p{N}\p{M}.:_\-·]*$/u.test(name);
