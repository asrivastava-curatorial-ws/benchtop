/** XML and JSON as one kind of tree of cells, for the grid; each change comes back as new text. */
import { findNodeAtLocation, type JSONPath, type Node as JsonNode } from 'jsonc-parser';
import { schemaAt } from './complete';
import { attrsOf, COMMENT, isElement, isTextNode, kidElements, type ReadXml, stringValue, type XAttr, type XElement, type XNode } from './dom';
import { duplicate, insert, move, remove, rename, renameAttribute, setAttribute, setNodeText, setText, splice } from './edit';
import type { JSchema } from './jschema';
import { duplicateJson, insertJson, moveJson, removeJson, renameJson, setJson, valueFrom } from './json-edit';
import type { Schema, SimpleType } from './xsd';

export interface Cell {
  /** Its path; the same after edits elsewhere. */
  id: string;
  name: string;
  kind: 'element' | 'attribute' | 'text' | 'comment' | 'object' | 'array' | 'value';
  /** Text to change, or null for what only holds others. */
  value: string | null;
  /** For JSON: string, number, boolean or null. */
  type?: string;
  children: Cell[];
  options?: string[];
  start: number;
  end: number;
}
export type CellChange =
  | { do: 'value'; text: string }
  | { do: 'rename'; name: string }
  | { do: 'remove' }
  | { do: 'duplicate' }
  | { do: 'move'; by: -1 | 1 }
  | { do: 'add'; what: 'element' | 'attribute' | 'value' | 'object' | 'array'; name: string };

const choicesOf = (t: SimpleType | undefined): string[] | undefined => {
  if (!t) return undefined;
  if (t.facets.enumeration) return t.facets.enumeration.map((e) => e.value);
  return t.base === 'boolean' ? ['true', 'false'] : undefined;
};

export function xmlCells(read: ReadXml, schema: Schema | null): { root: Cell; change: (id: string, c: CellChange) => string } {
  const nodes = new Map<string, XNode>();
  const go = (n: XNode, id: string, chain: { ns: string; name: string }[]): Cell => {
    nodes.set(id, n);
    const p = read.at.get(n) ?? { start: 0, end: 0 };
    if (!isElement(n))
      return { id, name: n.nodeType === COMMENT ? 'comment' : 'text', kind: n.nodeType === COMMENT ? 'comment' : 'text', value: stringValue(n), children: [], start: p.start, end: p.end };
    const own = [...chain, { ns: n.namespaceURI ?? '', name: n.localName }];
    const type = schema?.declarationOf(own)?.type();
    const children: Cell[] = attrsOf(n).map((a) => {
      const at = read.at.get(a) ?? p;
      const key = `${id}/@${a.name}`;
      nodes.set(key, a);
      return {
        id: key,
        name: a.name,
        kind: 'attribute' as const,
        value: a.value,
        children: [],
        start: at.start,
        end: at.end,
        options: choicesOf(type?.kind === 'complex' ? type.attributes.find((u) => u.name === a.localName)?.type : undefined),
      };
    });
    const inside = n.childNodes.filter((c) => isElement(c) || c.nodeType === COMMENT || (isTextNode(c) && stringValue(c).trim() !== ''));
    const elements = kidElements(n);
    const counts = new Map<string, number>();
    if (elements.length)
      for (const c of inside) {
        const name = isElement(c) ? c.nodeName : c.nodeType === COMMENT ? '#comment' : '#text';
        const nth = (counts.get(name) ?? 0) + 1;
        counts.set(name, nth);
        children.push(go(c, `${id}/${name}[${nth}]`, own));
      }
    return {
      id,
      name: n.nodeName,
      kind: 'element',
      value: elements.length ? null : stringValue(n),
      children,
      start: p.start,
      end: p.end,
      options: choicesOf(type?.kind === 'simple' ? type : type?.text),
    };
  };
  const el = read.doc.documentElement as XElement;
  const root = go(el, `/${el.nodeName}`, []);
  return {
    root,
    change: (id, c) => {
      const n = nodes.get(id);
      if (!n) return read.source;
      const attribute = n.nodeType === 2 ? (n as XAttr) : null;
      const owner = attribute?.ownerElement as XElement | undefined;
      switch (c.do) {
        case 'value':
          return splice(read.source, attribute && owner ? setAttribute(read, owner, attribute.name, c.text) : isElement(n) ? setText(read, n, c.text) : setNodeText(read, n, c.text));
        case 'rename':
          return splice(read.source, attribute ? renameAttribute(read, attribute, c.name) : isElement(n) ? rename(read, n, c.name) : []);
        case 'remove':
          return n === el ? read.source : splice(read.source, attribute && owner ? setAttribute(read, owner, attribute.name, null) : remove(read, n));
        case 'duplicate':
          return isElement(n) && n !== el ? splice(read.source, duplicate(read, n)) : read.source;
        case 'move':
          return isElement(n) ? splice(read.source, move(read, n, c.by)) : read.source;
        case 'add': {
          const into = isElement(n) ? n : owner;
          if (!into) return read.source;
          return splice(read.source, c.what === 'attribute' ? setAttribute(read, into, c.name, '') : insert(read, into, `<${c.name}/>`, null));
        }
      }
    },
  };
}

export function jsonCells(source: string, tree: JsonNode, schema: JSchema | null): { root: Cell; change: (id: string, c: CellChange) => string } {
  const paths = new Map<string, JSONPath>();
  const go = (n: JsonNode, name: string, path: JSONPath): Cell => {
    const id = `/${path.map((p) => String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;
    paths.set(id, path);
    const place = { start: n.offset, end: n.offset + n.length };
    if (n.type === 'object')
      return {
        id,
        name,
        kind: 'object',
        value: null,
        children: (n.children ?? []).flatMap((p) => (p.children?.[1] ? [go(p.children[1], String(p.children[0].value), [...path, String(p.children[0].value)])] : [])),
        ...place,
      };
    if (n.type === 'array') return { id, name, kind: 'array', value: null, children: (n.children ?? []).map((c, i) => go(c, String(i + 1), [...path, i])), ...place };
    const own = schema && schemaAt(schema, path)?.resolved;
    return {
      id,
      name,
      kind: 'value',
      type: n.type,
      value: n.type === 'string' ? String(n.value) : source.slice(place.start, place.end),
      children: [],
      options: own?.enum?.filter((v) => typeof v !== 'object').map(String) ?? (n.type === 'boolean' ? ['true', 'false'] : undefined),
      ...place,
    };
  };
  const root = go(tree, '', []);
  return {
    root,
    change: (id, c) => {
      const path = paths.get(id);
      if (!path) return source;
      const node = findNodeAtLocation(tree, path);
      switch (c.do) {
        case 'value':
          return setJson(source, path, valueFrom(c.text, node?.value));
        case 'rename':
          return path.length && typeof path[path.length - 1] === 'string' ? renameJson(source, path, c.name) : source;
        case 'remove':
          return path.length ? removeJson(source, path) : source;
        case 'duplicate':
          return path.length ? duplicateJson(source, path) : source;
        case 'move':
          return path.length ? moveJson(source, path, c.by) : source;
        case 'add': {
          const value = c.what === 'object' ? {} : c.what === 'array' ? [] : '';
          const into = node?.type === 'object' || node?.type === 'array' ? path : path.slice(0, -1);
          const holder = findNodeAtLocation(tree, into);
          if (holder?.type === 'array') {
            // A new row looks like the ones before it.
            const last = holder.children?.[holder.children.length - 1];
            const like = last?.type === 'object' && c.what === 'object' ? Object.fromEntries((last.children ?? []).map((p) => [String(p.children?.[0].value), ''])) : value;
            return insertJson(source, [...into, holder.children?.length ?? 0], like);
          }
          if (holder?.type !== 'object') return source;
          const names = (holder.children ?? []).map((p) => String(p.children?.[0].value));
          let name = c.name;
          for (let i = 2; names.includes(name); i++) name = `${c.name}${i}`;
          return setJson(source, [...into, name], value);
        }
      }
    },
  };
}

/** The cells of a tree by their ids. */
export function cellAt(root: Cell, id: string): Cell | undefined {
  if (root.id === id) return root;
  for (const c of root.children) {
    const found = cellAt(c, id);
    if (found) return found;
  }
  return undefined;
}
/** The smallest cell around a place in the text. */
export function cellAround(root: Cell, offset: number): Cell {
  let at = root;
  for (;;) {
    const next: Cell | undefined = at.children.find((c) => c.start <= offset && offset <= c.end);
    if (!next) return at;
    at = next;
  }
}

/** Brothers of one name (or the items of a list), shown as the rows of a table. */
export interface Rows {
  name: string;
  rows: Cell[];
  columns: string[];
}
const nameIn = (c: Cell) => (c.kind === 'attribute' ? `@${c.name}` : c.name);
export function groupsOf(c: Cell): (Cell | Rows)[] {
  const out: (Cell | Rows)[] = [];
  const table = (name: string, rows: Cell[]): Rows => {
    const columns: string[] = [];
    for (const r of rows) for (const x of r.children) if (!columns.includes(nameIn(x))) columns.push(nameIn(x));
    return { name, rows, columns };
  };
  if (c.kind === 'array') {
    if (c.children.length && c.children.every((x) => x.kind === 'object')) return [table('', c.children)];
    return c.children;
  }
  for (let i = 0; i < c.children.length; ) {
    const own = c.children[i];
    let j = i + 1;
    if (own.kind === 'element') while (c.children[j]?.kind === 'element' && c.children[j].name === own.name) j++;
    if (j - i > 1) out.push(table(own.name, c.children.slice(i, j)));
    else out.push(own);
    i = j;
  }
  return out;
}
/** What stands in a column of a row. */
export const inColumn = (row: Cell, column: string): Cell[] => row.children.filter((c) => nameIn(c) === column);
export const isRows = (x: Cell | Rows): x is Rows => 'rows' in x;
