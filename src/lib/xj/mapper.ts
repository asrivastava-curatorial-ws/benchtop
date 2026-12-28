/**
 * The data mapper: what goes where between two structures (XML, JSON or CSV), written as rules
 * for the fields of the target. The rules become an XSLT stylesheet, which also runs elsewhere.
 *
 * In an expression, {/order/line/title} stands for a field of the source.
 */
import { parseJson } from '../json';
import { JSON_XML, jsonToXml, xmlName } from './convert';
import { parseCsv, writeCsv } from './csv';
import { attrsOf, escapeAttr, escapeText, isTextNode, kidElements, type ReadXml, readXml, scopeOf, stringValue, type XElement, XML_NS } from './dom';
import type { JSchema } from './jschema';
import { functionNames } from './xpath/functions';
import { parseXPath } from './xpath/parse';
import { type ElementDecl, type Particle, type Schema, type SimpleType, typeLabel } from './xsd';
import { transform } from './xslt/engine';

export type DataKind = 'xml' | 'json' | 'csv';
export type ValueType = 'string' | 'number' | 'boolean' | 'any';

export interface Field {
  /** Its place, as a path without positions: /order/line/@sku. */
  path: string;
  name: string;
  /** The name a JSON or CSV file gives it. */
  key: string;
  ns: string;
  kind: 'element' | 'attribute';
  /** What it holds of its own, or null for one that only holds others. */
  value: ValueType | null;
  label: string;
  many: boolean;
  optional: boolean;
  doc: string;
  children: Field[];
}
export interface Structure {
  kind: DataKind;
  root: Field;
  prefixes: Map<string, string>;
  /** JSON that starts with a list. */
  list?: boolean;
}

export interface Rule {
  /** Makes one of these for each of those: a path of the source. */
  each?: string;
  /** Only where this is true. */
  where?: string;
  sort?: string;
  descending?: boolean;
  /** What stands in it. */
  value?: string;
}
export interface MapSide {
  kind: DataKind;
  /** The file its structure is taken from, and the root element there. */
  file: string;
  root?: string;
}
export interface Mapping {
  format: 'benchtop-map';
  version: 1;
  source: MapSide;
  target: MapSide;
  rules: Record<string, Rule>;
}
export const newMapping = (): Mapping => ({ format: 'benchtop-map', version: 1, source: { kind: 'xml', file: '' }, target: { kind: 'xml', file: '' }, rules: {} });

/* -------------------------------------------------------------------- structures -- */

const NUMERIC = /^(decimal|float|double|integer|long|int|short|byte|nonNegativeInteger|positiveInteger|nonPositiveInteger|negativeInteger|unsigned\w+)$/;
const typeFor = (t: SimpleType): ValueType => (t.variety !== 'atomic' ? 'string' : NUMERIC.test(t.base) ? 'number' : t.base === 'boolean' ? 'boolean' : 'string');

export function structureOfXsd(schema: Schema, root: ElementDecl): Structure {
  const prefixes = new Map<string, string>();
  const names = new Map<string, string>();
  const said = [...scopeOf(schema.main.root)];
  const prefixOf = (ns: string): string => {
    if (!ns) return '';
    let p = names.get(ns);
    if (p === undefined) {
      p = said.find(([x, uri]) => uri === ns && x)?.[0] ?? '';
      if (!p || prefixes.has(p)) p = ns === XML_NS ? 'xml' : `n${names.size + 1}`;
      names.set(ns, p);
      if (ns !== XML_NS) prefixes.set(p, ns);
    }
    return p;
  };
  const open: unknown[] = [];
  const go = (e: ElementDecl, path: string, many: boolean, optional: boolean): Field => {
    const p = prefixOf(e.ns);
    const own = `${path}/${p ? `${p}:` : ''}${e.name}`;
    const t = e.type();
    const f: Field = {
      path: own,
      name: e.name,
      key: e.name,
      ns: e.ns,
      kind: 'element',
      value: t.kind === 'simple' ? typeFor(t) : t.text ? typeFor(t.text) : t.mixed ? 'string' : null,
      label: typeLabel(t),
      many,
      optional,
      doc: e.doc,
      children: [],
    };
    // What holds itself is shown twice at most.
    if (t.kind !== 'complex' || open.filter((o) => o === t).length > 1 || open.length > 30) return f;
    open.push(t);
    for (const a of t.attributes) {
      const ap = prefixOf(a.ns);
      f.children.push({
        path: `${own}/@${ap ? `${ap}:` : ''}${a.name}`,
        name: a.name,
        key: a.name,
        ns: a.ns,
        kind: 'attribute',
        value: typeFor(a.type),
        label: typeLabel(a.type),
        many: false,
        optional: !a.required,
        doc: a.doc,
        children: [],
      });
    }
    const add = (q: Particle | null, must: boolean, more: boolean): void => {
      if (!q || q.max === 0 || q.term.kind === 'any') return;
      const need = must && q.min > 0;
      const list = more || q.max > 1;
      if (q.term.kind === 'element') {
        for (const d of [q.term, ...schema.substitutes(q.term)]) {
          if (d.abstract) continue;
          const have = f.children.find((c) => c.kind === 'element' && c.name === d.name && c.ns === d.ns);
          if (have) have.many = true;
          else f.children.push(go(d, own, list, !need || d !== q.term));
        }
      } else for (const i of q.term.items) add(i, need && q.term.kind !== 'choice', list);
    };
    add(t.content, true, false);
    open.pop();
    return f;
  };
  return { kind: 'xml', root: go(root, '', false, false), prefixes };
}

const kindOfText = (values: readonly string[]): ValueType => {
  const some = values.filter((v) => v.trim() !== '');
  if (some.length && some.every((v) => /^\s*(true|false)\s*$/.test(v))) return 'boolean';
  return some.length && some.every((v) => /^\s*-?(0|[1-9]\d*)(\.\d+)?\s*$/.test(v)) ? 'number' : 'string';
};

export function structureOfXml(read: ReadXml): Structure {
  const prefixes = new Map<string, string>();
  const names = new Map<string, string>();
  const prefixOf = (n: { namespaceURI: string | null; prefix: string | null }): string => {
    const ns = n.namespaceURI ?? '';
    if (!ns) return '';
    let p = names.get(ns);
    if (p === undefined) {
      p = n.prefix || `n${names.size + 1}`;
      while (prefixes.has(p)) p += '_';
      names.set(ns, p);
      if (ns !== XML_NS) prefixes.set(p, ns);
    }
    return p;
  };
  const go = (els: XElement[], path: string, many: boolean, optional: boolean): Field => {
    const first = els[0];
    const p = prefixOf(first);
    const own = `${path}/${p ? `${p}:` : ''}${first.localName}`;
    const texts = els.filter((e) => kidElements(e).length === 0).map(stringValue);
    const mixed = els.some((e) => kidElements(e).length > 0 && e.childNodes.some((c) => isTextNode(c) && stringValue(c).trim()));
    const f: Field = { path: own, name: first.localName, key: first.localName, ns: first.namespaceURI ?? '', kind: 'element', value: null, label: '', many, optional, doc: '', children: [] };
    const attributes = new Map<string, { a: ReturnType<typeof attrsOf>[number]; values: string[] }>();
    for (const e of els)
      for (const a of attrsOf(e)) {
        if (a.namespaceURI === 'http://www.w3.org/2001/XMLSchema-instance') continue;
        const have = attributes.get(a.name) ?? { a, values: [] };
        have.values.push(a.value);
        attributes.set(a.name, have);
      }
    for (const { a, values } of attributes.values()) {
      const ap = prefixOf(a);
      const value = kindOfText(values);
      f.children.push({
        path: `${own}/@${ap ? `${ap}:` : ''}${a.localName}`,
        name: a.localName,
        key: a.localName,
        ns: a.namespaceURI ?? '',
        kind: 'attribute',
        value,
        label: value,
        many: false,
        optional: values.length < els.length,
        doc: '',
        children: [],
      });
    }
    const groups = new Map<string, XElement[]>();
    let repeated = new Set<string>();
    for (const e of els) {
      const seen = new Set<string>();
      for (const c of kidElements(e)) {
        const k = `{${c.namespaceURI ?? ''}}${c.localName}`;
        if (seen.has(k)) repeated = new Set([...repeated, k]);
        seen.add(k);
        groups.set(k, [...(groups.get(k) ?? []), c]);
      }
    }
    for (const [k, list] of groups) f.children.push(go(list, own, repeated.has(k), list.length < els.length));
    if (groups.size === 0 || mixed) f.value = groups.size ? 'string' : kindOfText(texts);
    if (groups.size === 0 && attributes.size > 0 && texts.every((t) => t.trim() === '')) f.value = null;
    f.label = f.value ?? '';
    return f;
  };
  return { kind: 'xml', root: go([read.doc.documentElement as XElement], '', false, false), prefixes };
}

const jsonField = (key: string, path: string, many: boolean, optional: boolean): Field => ({
  path: `${path}/${xmlName(key)}`,
  name: xmlName(key),
  key,
  ns: '',
  kind: 'element',
  value: null,
  label: '',
  many,
  optional,
  doc: '',
  children: [],
});

export function structureOfJson(value: unknown): Structure {
  const go = (key: string, values: unknown[], path: string, many: boolean, optional: boolean): Field => {
    const f = jsonField(key, path, many, optional);
    const flat = values.filter((v) => v !== null);
    const objects = flat.filter((v): v is Record<string, unknown> => typeof v === 'object' && !Array.isArray(v));
    const lists = flat.filter(Array.isArray) as unknown[][];
    if (lists.length) f.children.push(go('item', lists.flat(), f.path, true, false));
    for (const k of [...new Set(objects.flatMap((o) => Object.keys(o)))]) {
      const own = objects.filter((o) => Object.hasOwn(o, k)).map((o) => o[k]);
      const list = own.some(Array.isArray);
      f.children.push(go(k, list ? own.flatMap((v) => (Array.isArray(v) ? v : [v])) : own, f.path, list, own.length < objects.length));
    }
    if (!f.children.length) {
      const kinds = new Set(flat.map((v) => typeof v));
      f.value = kinds.size === 1 && kinds.has('number') ? 'number' : kinds.size === 1 && kinds.has('boolean') ? 'boolean' : kinds.size === 1 && kinds.has('string') ? 'string' : 'any';
    }
    f.label = f.value === 'any' ? '' : (f.value ?? '');
    return f;
  };
  return { kind: 'json', root: go('root', [value], '', false, false), prefixes: new Map(), list: Array.isArray(value) };
}

export function structureOfJsonSchema(root: JSchema): Structure {
  const open: string[] = [];
  const go = (key: string, s0: JSchema, path: string, many: boolean, optional: boolean): Field => {
    const s = s0.resolved;
    const f = jsonField(key, path, many, optional);
    f.doc = s0.description || s.description;
    f.label = s0.label;
    if (open.filter((o) => o === s.id).length > 1) return f;
    open.push(s.id);
    const ways = [s, ...(s.choices?.of ?? []).map((c) => c.resolved)];
    for (const w of ways)
      for (const p of w.properties) {
        if (p.pattern || f.children.some((c) => c.key === p.name)) continue;
        const r = p.schema.resolved;
        const list = r.types.includes('array') && !!r.items;
        f.children.push(go(p.name, list ? (r.items as JSchema) : p.schema, f.path, list, !p.required || w !== s));
      }
    if (!f.children.length && s.types.includes('array') && s.items) f.children.push(go('item', s.items, f.path, true, false));
    open.pop();
    if (!f.children.length) {
      const kinds = ways.flatMap((w) => w.types).filter((t) => t !== 'null');
      f.value =
        kinds.length && kinds.every((k) => k === 'integer' || k === 'number')
          ? 'number'
          : kinds.length && kinds.every((k) => k === 'boolean')
            ? 'boolean'
            : kinds.length && kinds.every((k) => k === 'string')
              ? 'string'
              : 'any';
    }
    return f;
  };
  return { kind: 'json', root: go('root', root, '', false, false), prefixes: new Map(), list: root.resolved.types[0] === 'array' };
}

export function structureOfCsv(text: string): Structure {
  const [header = [], ...rows] = parseCsv(text);
  const root = jsonField('rows', '', false, false);
  const row = jsonField('row', root.path, true, false);
  root.children.push(row);
  const used = new Set<string>();
  header.forEach((h, i) => {
    let key = h.trim() || `column ${i + 1}`;
    while (used.has(xmlName(key))) key += ' 2';
    used.add(xmlName(key));
    const f = jsonField(key, row.path, false, true);
    f.value = kindOfText(rows.map((r) => r[i] ?? ''));
    f.label = f.value;
    row.children.push(f);
  });
  return { kind: 'csv', root, prefixes: new Map() };
}

/** The source as the XML the rules speak of. */
export function sourceXml(kind: DataKind, text: string): string {
  if (kind === 'xml') return text;
  if (kind === 'json') return jsonToXml(parseJson(text), { ...JSON_XML, root: 'root', attributePrefix: '', textKey: '', alwaysRoot: true });
  const [header = [], ...rows] = parseCsv(text);
  const fields = structureOfCsv(text).root.children[0].children;
  return `<rows>\n${rows
    .filter((r) => r.some((c) => c !== ''))
    .map((r) => `  <row>${header.map((_, i) => (r[i] ? `<${fields[i].name}>${escapeText(r[i])}</${fields[i].name}>` : '')).join('')}</row>`)
    .join('\n')}\n</rows>\n`;
}

/* -------------------------------------------------------------------- finding fields -- */

export function allFields(f: Field): Field[] {
  return [f, ...f.children.flatMap(allFields)];
}
export const fieldAt = (s: Structure, path: string): Field | undefined => {
  let at: Field | undefined = s.root;
  if (at.path === path) return at;
  while (at) {
    const next: Field | undefined = at.children.find((c) => path === c.path || path.startsWith(`${c.path}/`));
    if (!next || next.path === path) return next;
    at = next;
  }
  return undefined;
};
const above = (path: string): string => path.slice(0, path.lastIndexOf('/'));
/** The path and those around it, nearest first. */
const upward = (path: string): string[] => (path ? [path, ...upward(above(path))] : []);

/** How to get from one place in the source to another. */
export function relative(from: string, to: string): string {
  if (from === to) return '.';
  if (from === '') return to.slice(1);
  const a = from.split('/').slice(1);
  const b = to.split('/').slice(1);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  if (same === 0) return to;
  const up = a.length - same;
  return [...Array.from({ length: up }, () => '..'), ...b.slice(same)].join('/');
}

const TOKEN = /\{(\/[^{}]*)\}/g;
/** The source fields an expression speaks of. */
export const usedIn = (expression = ''): string[] => [...expression.matchAll(TOKEN)].map((m) => m[1]);

/** Where the source stands while a target field is filled: the nearest "for each" around it. */
export function contextOf(m: Mapping, target: string): string {
  return upward(target).find((p) => m.rules[p]?.each) ?? '';
}
const eachOf = (m: Mapping, target: string) => m.rules[contextOf(m, target)]?.each ?? '';

/** Draws a line from a source field to a target field: sets what repeats, and what stands in it. */
export function connect(m: Mapping, source: Structure, target: Structure, from: string, to: string): Mapping {
  const s = fieldAt(source, from);
  const t = fieldAt(target, to);
  if (!s || !t) return m;
  const rules: Record<string, Rule> = { ...m.rules };
  const next: Mapping = { ...m, rules };
  const manyIn = upward(from).filter((p) => fieldAt(source, p)?.many);
  const manyOut = upward(to).filter((p) => fieldAt(target, p)?.many);
  if (t.value === null && t.children.length) {
    rules[to] = { ...rules[to], each: from };
    return next;
  }
  // Lists are followed from the outside in.
  const outs = manyOut.filter((p) => !rules[p]?.each).reverse();
  for (const out of outs) {
    const around = eachOf(next, above(out));
    const free = manyIn.filter((p) => p !== around && (around === '' || p.startsWith(`${around}/`))).reverse();
    if (!free.length) break;
    // One list inside another that has no place of its own is taken as a whole.
    const pick = outs.indexOf(out) === outs.length - 1 ? free[free.length - 1] : free[0];
    rules[out] = { ...rules[out], each: pick };
  }
  const old = rules[to]?.value;
  rules[to] = { ...rules[to], value: old ? (old.startsWith('concat(') && old.endsWith(')') ? `${old.slice(0, -1)}, ' ', {${from}})` : `concat(${old}, ' ', {${from}})`) : `{${from}}` };
  return next;
}

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Lines between fields of the same name, for targets that have none yet. */
export function matchNames(m: Mapping, source: Structure, target: Structure): { mapping: Mapping; made: number } {
  let next = m;
  let made = 0;
  const from = allFields(source.root).filter((f) => f.value !== null);
  for (const t of allFields(target.root)) {
    if (t.value === null || next.rules[t.path]?.value !== undefined) continue;
    const parents = (f: Field) => upward(above(f.path)).map((p) => plain(p.slice(p.lastIndexOf('/') + 1).replace(/^.*:/, '')));
    const near = from
      .filter((s) => plain(s.name) === plain(t.name))
      .map((s) => ({ s, score: parents(s).filter((p) => parents(t).includes(p)).length * 3 + (s.many === t.many ? 1 : 0) + (parents(s)[0] === parents(t)[0] ? 2 : 0) }))
      .sort((a, b) => b.score - a.score);
    // Two equally good ones are left to the person.
    if (!near.length || (near.length > 1 && near[0].score === near[1].score)) continue;
    next = connect(next, source, target, near[0].s.path, t.path);
    made++;
  }
  return { mapping: next, made };
}

/* --------------------------------------------------------------------- the stylesheet -- */

const OLD = new Set(
  'last position count id local-name namespace-uri name string concat starts-with contains substring-before substring-after substring string-length normalize-space translate boolean not true false lang number sum floor ceiling round current document format-number function-available element-available generate-id key system-property unparsed-entity-uri'.split(
    ' ',
  ),
);

/** Whether an expression needs a newer XPath than 1.0. */
function isNew(xpath: string): boolean {
  try {
    parseXPath(xpath, true);
  } catch {
    return true;
  }
  const known = new Set(functionNames().map((f) => f.name));
  return (
    [...xpath.replace(/"[^"]*"|'[^']*'/g, "''").matchAll(/([\w.-]+(?::[\w.-]+)?)\s*\(/g)].some((x) => (known.has(x[1]) || x[1].includes(':')) && !OLD.has(x[1])) ||
    /\bif\s*\(|\bfor\s+\$|\blet\s+\$|=>|\|\||!(?!=)|\bmap\s*\{/.test(xpath)
  );
}

export interface Problem {
  target: string;
  message: string;
}

export function toXslt(m: Mapping, source: Structure, target: Structure): { xslt: string; problems: Problem[] } {
  const problems: Problem[] = [];
  let needsNew = false;
  const expression = (text: string, context: string, at: string): string => {
    const said = text.replace(TOKEN, (_, path: string) => {
      if (!fieldAt(source, path)) problems.push({ target: at, message: `The source has no ${path}.` });
      return relative(context, path);
    });
    if (isNew(said)) needsNew = true;
    try {
      parseXPath(said, false);
    } catch (error) {
      problems.push({ target: at, message: `"${text}" cannot be read: ${(error as Error).message}` });
      return "''";
    }
    return said;
  };
  const active = new Set<string>();
  for (const [path, r] of Object.entries(m.rules)) if (r.each || (r.value !== undefined && r.value !== '')) for (const p of upward(path)) active.add(p);
  const lines: string[] = [];
  const tag = (f: Field) => f.path.slice(f.path.lastIndexOf('/') + 1).replace(/^@/, '');
  const isPath = (text = '') => /^\{[^{}]*\}$/.test(text);
  const go = (f: Field, outer: string, depth: number): void => {
    const rule = m.rules[f.path] ?? {};
    const need = !f.optional && f.path !== target.root.path;
    if (!active.has(f.path) && f.path !== target.root.path) {
      if (need) problems.push({ target: f.path, message: `${f.kind === 'attribute' ? '@' : ''}${f.name} has to be there, and nothing fills it.` });
      return;
    }
    const pad = '  '.repeat(depth);
    const context = rule.each ?? outer;
    const value = rule.value ? expression(rule.value, context, f.path) : rule.each && f.value !== null && !f.children.some((c) => active.has(c.path)) ? '.' : null;
    const name = tag(f);
    if (f.kind === 'attribute') {
      if (value === null) return;
      const set = `<xsl:attribute name="${name}"${f.ns && f.ns !== XML_NS ? ` namespace="${escapeAttr(f.ns)}"` : ''}><xsl:value-of select="${escapeAttr(value)}"/></xsl:attribute>`;
      lines.push(f.optional && isPath(rule.value) ? `${pad}<xsl:if test="${escapeAttr(value)}">${set}</xsl:if>` : pad + set);
      return;
    }
    let inside = pad;
    let d = depth;
    const close: string[] = [];
    if (rule.each) {
      if (!fieldAt(source, rule.each)) problems.push({ target: f.path, message: `The source has no ${rule.each}.` });
      const where = rule.where ? `[${expression(rule.where, rule.each, f.path)}]` : '';
      lines.push(`${pad}<xsl:for-each select="${escapeAttr(relative(outer, rule.each) + where)}">`);
      if (rule.sort) {
        const key = expression(rule.sort, rule.each, f.path);
        const numeric = usedIn(rule.sort).length === 1 && fieldAt(source, usedIn(rule.sort)[0])?.value === 'number';
        lines.push(`${pad}  <xsl:sort select="${escapeAttr(key)}"${numeric ? ' data-type="number"' : ''}${rule.descending ? ' order="descending"' : ''}/>`);
      }
      close.unshift(`${pad}</xsl:for-each>`);
      d++;
    } else if (f.optional && value !== null && isPath(rule.value) && !f.children.some((c) => active.has(c.path))) {
      lines.push(`${pad}<xsl:if test="${escapeAttr(value)}">`);
      close.unshift(`${pad}</xsl:if>`);
      d++;
    }
    inside = '  '.repeat(d);
    const parts = f.children.filter((c) => active.has(c.path) || !c.optional);
    if (!parts.some((c) => active.has(c.path))) lines.push(value === null ? `${inside}<${name}/>` : `${inside}<${name}><xsl:value-of select="${escapeAttr(value)}"/></${name}>`);
    else {
      lines.push(`${inside}<${name}>`);
      for (const c of parts.filter((x) => x.kind === 'attribute')) go(c, context, d + 1);
      if (value !== null) lines.push(`${inside}  <xsl:value-of select="${escapeAttr(value)}"/>`);
      for (const c of parts.filter((x) => x.kind !== 'attribute')) go(c, context, d + 1);
      lines.push(`${inside}</${name}>`);
    }
    if (parts.length && !parts.some((c) => active.has(c.path))) for (const c of parts) problems.push({ target: c.path, message: `${c.name} has to be there, and nothing fills it.` });
    lines.push(...close);
  };
  go(target.root, '', 2);
  const own = [...new Map([...source.prefixes, ...target.prefixes])];
  // Two structures may use one prefix for two addresses; the target's then gets another.
  for (const [p, uri] of target.prefixes)
    if (source.prefixes.has(p) && source.prefixes.get(p) !== uri) problems.push({ target: target.root.path, message: `The prefix "${p}" means two things: rename it in one of the files.` });
  const only = own.filter(([p]) => source.prefixes.has(p) && !target.prefixes.has(p)).map(([p]) => p);
  const head = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<xsl:stylesheet version="${needsNew ? '3.0' : '1.0'}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"${needsNew ? ' xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:map="http://www.w3.org/2005/xpath-functions/map"' : ''}${own.map(([p, uri]) => ` xmlns:${p}="${escapeAttr(uri)}"`).join('')}${only.length || needsNew ? ` exclude-result-prefixes="${[...only, ...(needsNew ? ['xs', 'map'] : [])].join(' ')}"` : ''}>`,
    '  <xsl:output method="xml" indent="yes"/>',
    '  <xsl:template match="/">',
  ];
  return { xslt: [...head, ...lines, '  </xsl:template>', '</xsl:stylesheet>', ''].join('\n'), problems };
}

/* ------------------------------------------------------------------------- running it -- */

const typed = (text: string, type: ValueType | null): unknown => {
  if (type === 'number') {
    const n = Number(text);
    return text.trim() !== '' && Number.isFinite(n) ? n : text;
  }
  if (type === 'boolean') return /^\s*(true|1)\s*$/.test(text);
  if (type === 'any' && /^(-?(0|[1-9]\d*)(\.\d+)?|true|false|null)$/.test(text)) return JSON.parse(text);
  return text;
};

/** The XML the stylesheet wrote, as the JSON the target describes. */
export function resultJson(xml: string, target: Structure): unknown {
  const go = (el: XElement, f: Field): unknown => {
    if (!f.children.length) return typed(stringValue(el), f.value);
    const one = (c: Field) => kidElements(el).filter((k) => k.localName === c.name);
    if (f.children.length === 1 && f.children[0].key === 'item' && f.children[0].many) return one(f.children[0]).map((k) => go(k, f.children[0]));
    const out: Record<string, unknown> = {};
    for (const c of f.children) {
      const own = one(c);
      const value = c.many ? own.map((k) => go(k, c)) : own.length ? go(own[0], c) : undefined;
      if (value !== undefined && !(c.many && !own.length && c.optional)) Object.defineProperty(out, c.key, { value, enumerable: true, configurable: true, writable: true });
    }
    return out;
  };
  return go(readXml(xml).doc.documentElement as XElement, target.root);
}

export interface MapResult {
  text: string;
  xslt: string;
  problems: Problem[];
}

export function runMapping(m: Mapping, source: Structure, target: Structure, input: string, limit = 20_000): MapResult {
  const { xslt, problems } = toXslt(m, source, target);
  const xml = transform(sourceXml(m.source.kind, input), xslt, { limit }).text;
  if (m.target.kind === 'xml') return { text: xml, xslt, problems };
  if (m.target.kind === 'json') return { text: `${JSON.stringify(resultJson(xml, target), null, 2)}\n`, xslt, problems };
  const row = target.root.children[0];
  const rows = kidElements(readXml(xml).doc.documentElement as XElement);
  return {
    text: writeCsv([
      row.children.map((c) => c.key),
      ...rows.map((r) =>
        row.children.map((c) => {
          const cell = kidElements(r).find((k) => k.localName === c.name);
          return cell ? stringValue(cell) : '';
        }),
      ),
    ]),
    xslt,
    problems,
  };
}

/** Ways to work out a value; "$" is what is there already. */
export const RECIPES: { name: string; write: string; info: string }[] = [
  { name: 'Join texts', write: "concat($, ' ', )", info: 'Puts texts one after the other.' },
  { name: 'Tidy spaces', write: 'normalize-space($)', info: 'No blanks at the ends, single ones between.' },
  { name: 'Capitals', write: 'upper-case($)', info: 'All in capital letters.' },
  { name: 'Small letters', write: 'lower-case($)', info: 'All in small letters.' },
  { name: 'Part of a text', write: 'substring($, 1, 10)', info: 'From a place, so many characters.' },
  { name: 'Text before', write: "substring-before($, ' ')", info: 'What stands before a mark.' },
  { name: 'Text after', write: "substring-after($, ' ')", info: 'What stands after a mark.' },
  { name: 'Replace', write: "replace($, 'old', 'new')", info: 'By a pattern.' },
  { name: 'Number as text', write: "format-number($, '#,##0.00')", info: 'With grouping and decimals.' },
  { name: 'Round', write: 'round($)', info: 'To a whole number.' },
  { name: 'Times', write: '$ * 1', info: 'Multiplies.' },
  { name: 'Date as text', write: "format-date(xs:date($), '[D01]/[M01]/[Y0001]')", info: 'A date written another way.' },
  { name: 'Today', write: 'string(current-date())', info: 'The date it runs.' },
  { name: 'Total', write: 'sum($)', info: 'Of every one there is.' },
  { name: 'How many', write: 'count($)', info: 'Of every one there is.' },
  { name: 'As one list', write: "string-join($, ', ')", info: 'Every one, with a mark between.' },
  { name: 'If … else', write: "if ($ = '') then 'none' else $", info: 'One value or another.' },
  { name: 'Look it up', write: "(map { 'a': 'first', 'b': 'second' }(string($)), 'other')[1]", info: 'A value for each code.' },
  { name: 'Its number', write: 'position()', info: '1 for the first, 2 for the second…' },
];
