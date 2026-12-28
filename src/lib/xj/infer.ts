/** Schemas worked out from sample documents: XSD from XML, and JSON Schema from JSON. */
import { attrsOf, escapeAttr, isElement, isTextNode, kidElements, readXml, scopeOf, stringValue, type XElement, XML_NS } from './dom';

/* ------------------------------------------------------------------ simple types -- */

const INT = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.\d*|\.\d+|\d+)$/;
const DOUBLE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(Z|[+-]\d\d:\d\d)?$/;
const DATETIME = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/;
const URI = /^(https?|ftp|mailto|urn|file):\S+$/i;

/** The narrowest built-in type every value fits. */
export function builtInFor(values: readonly string[]): string {
  const all = (re: RegExp) => values.length > 0 && values.every((v) => re.test(v.trim()));
  if (values.length === 0) return 'string';
  if (all(/^(true|false)$/)) return 'boolean';
  // Codes such as 007 or 560001-type numbers with leading zeros are text.
  if (all(INT) && !values.some((v) => /^[+-]?0\d/.test(v.trim()))) {
    const numbers = values.map((v) => BigInt(v.trim().replace(/^\+/, '')));
    const small = numbers.every((n) => n >= -2147483648n && n <= 2147483647n);
    return small ? 'int' : numbers.every((n) => n >= -(2n ** 63n) && n < 2n ** 63n) ? 'long' : 'integer';
  }
  if (all(DECIMAL) && !values.some((v) => /^[+-]?0\d/.test(v.trim()))) return 'decimal';
  if (all(DOUBLE) && !values.some((v) => /^[+-]?0\d/.test(v.trim()))) return 'double';
  if (all(DATETIME)) return 'dateTime';
  if (all(DATE)) return 'date';
  if (all(TIME)) return 'time';
  if (all(URI)) return 'anyURI';
  return 'string';
}

/** The few values a field keeps repeating, when it reads like a set list. */
function setOf(values: readonly string[], type: string): string[] | null {
  if (type !== 'string') return null;
  const distinct = [...new Set(values)];
  const max = Math.min(12, Math.floor(values.length / 3));
  return distinct.length >= 2 && distinct.length <= max && distinct.every((v) => v.length > 0 && v.length <= 40) ? distinct.sort() : null;
}

/* --------------------------------------------------------------------------- XSD -- */

export interface InferXsdOptions {
  /** Values that keep repeating become a list of allowed values. */
  enumerations: boolean;
  /** Types declared by name, or each inside its element. */
  style: 'named' | 'nested';
}

interface Seen {
  ns: string;
  name: string;
  count: number;
  /** Runs of children, one list per element seen. */
  runs: { key: string; times: number }[][];
  attributes: Map<string, { ns: string; name: string; values: string[] }>;
  text: string[];
  mixed: boolean;
  empty: number;
}

const keyOf = (ns: string, name: string) => `{${ns}}${name}`;

/** One schema for each namespace the samples use: file name and text. */
export function inferXsd(samples: readonly string[], options: InferXsdOptions = { enumerations: true, style: 'named' }): { name: string; text: string }[] {
  const seen = new Map<string, Seen>();
  const prefixes = new Map<string, string>();
  const roots: string[] = [];
  const visit = (el: XElement) => {
    const ns = el.namespaceURI ?? '';
    const key = keyOf(ns, el.localName);
    let s = seen.get(key);
    if (!s) {
      s = { ns, name: el.localName, count: 0, runs: [], attributes: new Map(), text: [], mixed: false, empty: 0 };
      seen.set(key, s);
    }
    s.count++;
    for (const [p, uri] of scopeOf(el)) if (p && uri !== XML_NS && !prefixes.has(uri)) prefixes.set(uri, p);
    for (const a of attrsOf(el)) {
      if (a.namespaceURI === 'http://www.w3.org/2001/XMLSchema-instance') continue;
      const id = keyOf(a.namespaceURI ?? '', a.localName);
      const have = s.attributes.get(id) ?? { ns: a.namespaceURI ?? '', name: a.localName, values: [] };
      have.values.push(a.value);
      s.attributes.set(id, have);
    }
    const children = kidElements(el);
    const own = el.childNodes.filter(isTextNode).map(stringValue).join('');
    if (children.length) {
      if (own.trim()) s.mixed = true;
      const runs: { key: string; times: number }[] = [];
      for (const c of children) {
        const k = keyOf(c.namespaceURI ?? '', c.localName);
        const last = runs[runs.length - 1];
        if (last?.key === k) last.times++;
        else runs.push({ key: k, times: 1 });
        visit(c);
      }
      s.runs.push(runs);
    } else {
      s.runs.push([]);
      if (own.trim()) s.text.push(own);
      else s.empty++;
    }
  };
  for (const text of samples) {
    const root = readXml(text).doc.documentElement as XElement;
    const key = keyOf(root.namespaceURI ?? '', root.localName);
    if (!roots.includes(key)) roots.push(key);
    visit(root);
  }

  const spaces = [...new Set([...seen.values()].map((s) => s.ns))];
  const fileName = (ns: string, i: number) => (i === 0 ? 'schema.xsd' : `${(prefixes.get(ns) ?? `ns${i}`).replace(/[^\w-]/g, '')}.xsd`);
  const used = new Map<string, number>();
  // In how many different elements each one stands.
  for (const s of seen.values()) for (const k of new Set(s.runs.flat().map((r) => r.key))) used.set(k, (used.get(k) ?? 0) + 1);

  /** The children in an order all samples follow, or null when there is none. */
  const inOneOrder = (runs: Seen['runs']): string[] | null => {
    if (runs.some((r) => new Set(r.map((x) => x.key)).size !== r.length)) return null;
    const after = new Map<string, Set<string>>();
    const names: string[] = [];
    for (const r of runs) {
      r.forEach((x, i) => {
        if (!names.includes(x.key)) names.push(x.key);
        const set = after.get(x.key) ?? new Set<string>();
        for (const y of r.slice(i + 1)) set.add(y.key);
        after.set(x.key, set);
      });
    }
    const out: string[] = [];
    const left = [...names];
    while (left.length) {
      const next = left.find((n) => !left.some((o) => o !== n && after.get(o)?.has(n)));
      if (!next) return null;
      out.push(next);
      left.splice(left.indexOf(next), 1);
    }
    return out;
  };

  return spaces.map((ns, i) => {
    const lines: string[] = [];
    const own = [...seen.values()].filter((s) => s.ns === ns);
    const others = spaces.filter((o) => o !== ns);
    const p = (uri: string) => (uri === ns ? '' : `${prefixes.get(uri) || `ns${spaces.indexOf(uri)}`}:`);
    const global = (s: Seen) => {
      const key = keyOf(s.ns, s.name);
      // Elements seen in more than one place, in other namespaces or as a root are declared once.
      return roots.includes(key) || (used.get(key) ?? 0) > 1 || own.every((o) => !o.runs.some((r) => r.some((x) => x.key === key)));
    };
    const spaceDecls = others.map((o) => ` xmlns:${p(o).slice(0, -1)}="${escapeAttr(o)}"`).join('');
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"${ns ? ` xmlns="${escapeAttr(ns)}" targetNamespace="${escapeAttr(ns)}"` : ''}${spaceDecls} elementFormDefault="qualified">`);
    for (const o of others) lines.push(`  <xs:import${o ? ` namespace="${escapeAttr(o)}"` : ''} schemaLocation="${fileName(o, spaces.indexOf(o))}"/>`);
    const pad = (n: number) => '  '.repeat(n);
    const values = (list: string[], required: boolean): { type: string; set: string[] | null } => {
      const type = builtInFor(list);
      return { type, set: options.enumerations && required ? setOf(list, type) : options.enumerations ? setOf(list, type) : null };
    };
    const enumeration = (set: string[], depth: number) => [
      `${pad(depth)}<xs:simpleType>`,
      `${pad(depth + 1)}<xs:restriction base="xs:string">`,
      ...set.map((v) => `${pad(depth + 2)}<xs:enumeration value="${escapeAttr(v)}"/>`),
      `${pad(depth + 1)}</xs:restriction>`,
      `${pad(depth)}</xs:simpleType>`,
    ];
    const attributeLines = (s: Seen, depth: number): string[] =>
      [...s.attributes.values()].flatMap((a) => {
        const use = a.values.length === s.count ? ' use="required"' : '';
        if (a.ns) return a.ns === XML_NS ? [`${pad(depth)}<xs:attribute ref="xml:${a.name}"${use}/>`] : [`${pad(depth)}<xs:anyAttribute namespace="##other" processContents="lax"/>`];
        const { type, set } = values(a.values, use !== '');
        if (!set) return [`${pad(depth)}<xs:attribute name="${a.name}" type="xs:${type}"${use}/>`];
        return [`${pad(depth)}<xs:attribute name="${a.name}"${use}>`, ...enumeration(set, depth + 1), `${pad(depth)}</xs:attribute>`];
      });
    const simple = (s: Seen) => s.runs.every((r) => r.length === 0) && s.attributes.size === 0;
    const open = new Set<string>();
    const elementLines = (s: Seen, depth: number, occurs: string): string[] => {
      const key = keyOf(s.ns, s.name);
      const head = `${pad(depth)}<xs:element name="${s.name}"`;
      if (simple(s)) {
        const { type, set } = values(s.text, true);
        const kind = s.empty && type !== 'string' ? 'string' : type;
        if (s.text.length === 0) return [`${head} type="xs:string"${occurs}/>`];
        if (set && !s.empty) return [`${head}${occurs}>`, ...enumeration(set, depth + 1), `${pad(depth)}</xs:element>`];
        return [`${head} type="xs:${kind}"${occurs}/>`];
      }
      open.add(key);
      const body = typeLines(s, depth + 1);
      open.delete(key);
      return [`${head}${occurs}>`, ...body, `${pad(depth)}</xs:element>`];
    };
    const typeLines = (s: Seen, depth: number): string[] => {
      const names = inOneOrder(s.runs);
      const hasChildren = s.runs.some((r) => r.length);
      const attributes = attributeLines(s, depth + 1);
      if (!hasChildren) {
        if (!s.text.length) return attributes.length ? [`${pad(depth)}<xs:complexType>`, ...attributes, `${pad(depth)}</xs:complexType>`] : [`${pad(depth)}<xs:complexType/>`];
        const type = s.empty ? 'string' : builtInFor(s.text);
        return [
          `${pad(depth)}<xs:complexType>`,
          `${pad(depth + 1)}<xs:simpleContent>`,
          `${pad(depth + 2)}<xs:extension base="xs:${type}">`,
          ...attributeLines(s, depth + 3),
          `${pad(depth + 2)}</xs:extension>`,
          `${pad(depth + 1)}</xs:simpleContent>`,
          `${pad(depth)}</xs:complexType>`,
        ];
      }
      const child = (key: string, occurs: string): string[] => {
        const c = seen.get(key) as Seen;
        if (c.ns !== ns || global(c) || open.has(key)) return [`${pad(depth + 2)}<xs:element ref="${p(c.ns)}${c.name}"${occurs}/>`];
        return elementLines(c, depth + 2, occurs);
      };
      const mixed = s.mixed ? ' mixed="true"' : '';
      const inner: string[] = [];
      if (names) {
        inner.push(`${pad(depth + 1)}<xs:sequence>`);
        for (const key of names) {
          const times = s.runs.map((r) => r.find((x) => x.key === key)?.times ?? 0);
          const min = Math.min(...times) === 0 ? ' minOccurs="0"' : '';
          const max = Math.max(...times) > 1 ? ' maxOccurs="unbounded"' : '';
          inner.push(...child(key, min + max));
        }
        inner.push(`${pad(depth + 1)}</xs:sequence>`);
      } else {
        const all = [...new Set(s.runs.flatMap((r) => r.map((x) => x.key)))];
        const once = s.runs.every((r) => new Set(r.map((x) => x.key)).size === r.length && r.every((x) => x.times === 1));
        if (once) {
          inner.push(`${pad(depth + 1)}<xs:all>`);
          for (const key of all) inner.push(...child(key, s.runs.every((r) => r.some((x) => x.key === key)) ? '' : ' minOccurs="0"'));
          inner.push(`${pad(depth + 1)}</xs:all>`);
        } else {
          inner.push(`${pad(depth + 1)}<xs:choice${s.runs.some((r) => r.length === 0) ? ' minOccurs="0"' : ''} maxOccurs="unbounded">`);
          for (const key of all) inner.push(...child(key, ''));
          inner.push(`${pad(depth + 1)}</xs:choice>`);
        }
      }
      return [`${pad(depth)}<xs:complexType${mixed}>`, ...inner, ...attributes, `${pad(depth)}</xs:complexType>`];
    };
    const pascal = (name: string) => name.replace(/(^|[-_.])(\p{L})/gu, (_, _s: string, c: string) => c.toUpperCase());
    const names = new Set<string>();
    const typeOf = new Map<string, string>();
    for (const s of own.filter(global)) {
      if (simple(s) || options.style === 'nested') {
        lines.push(...elementLines(s, 1, ''));
        continue;
      }
      let name = pascal(s.name);
      while (names.has(name)) name += '2';
      names.add(name);
      typeOf.set(keyOf(s.ns, s.name), name);
      lines.push(`  <xs:element name="${s.name}" type="${name}"/>`);
      open.add(keyOf(s.ns, s.name));
      const body = typeLines(s, 1);
      open.delete(keyOf(s.ns, s.name));
      lines.push(...body.map((l, k) => (k === 0 ? l.replace('<xs:complexType', `<xs:complexType name="${name}"`) : l)));
    }
    lines.push('</xs:schema>');
    return { name: fileName(ns, i), text: `${lines.join('\n')}\n` };
  });
}

export const hasElements = (el: XElement): boolean => el.childNodes.some(isElement);

/* ------------------------------------------------------------------- JSON Schema -- */

export interface InferJsonOptions {
  draft: '2020-12' | '2019-09' | '7' | '4';
  formats: boolean;
  enumerations: boolean;
  /** Say that no other properties may stand in an object. */
  closed: boolean;
  title: string;
}

const DRAFTS: Record<InferJsonOptions['draft'], string> = {
  '2020-12': 'https://json-schema.org/draft/2020-12/schema',
  '2019-09': 'https://json-schema.org/draft/2019-09/schema',
  '7': 'http://json-schema.org/draft-07/schema#',
  '4': 'http://json-schema.org/draft-04/schema#',
};
const FORMATS: [string, RegExp][] = [
  ['date-time', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i],
  ['date', /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/],
  ['time', /^\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i],
  ['email', /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/],
  ['uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  ['uri', /^[a-z][a-z0-9+.-]*:\/\/\S+$/i],
  ['ipv4', /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/],
];

/** A JSON Schema that every sample fits. */
export function inferJsonSchema(samples: readonly unknown[], options: InferJsonOptions): Record<string, unknown> {
  const node = (values: readonly unknown[], depth: number): Record<string, unknown> => {
    const kinds = new Map<string, unknown[]>();
    for (const v of values) {
      const k = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? 'number' : typeof v;
      kinds.set(k, [...(kinds.get(k) ?? []), v]);
    }
    const out: Record<string, unknown> = {};
    const types = [...kinds.keys()].map((k) => (k === 'number' && (kinds.get(k) ?? []).every((n) => Number.isInteger(n)) ? 'integer' : k));
    if (types.length === 1) out.type = types[0];
    else if (types.length > 1) out.type = [...types.filter((t) => t !== 'null'), ...types.filter((t) => t === 'null')];
    const objects = kinds.get('object') as Record<string, unknown>[] | undefined;
    if (objects && depth < 200) {
      const names = [...new Set(objects.flatMap((o) => Object.keys(o)))];
      const properties: Record<string, unknown> = {};
      for (const n of names) {
        const inside = objects.filter((o) => Object.hasOwn(o, n)).map((o) => o[n]);
        Object.defineProperty(properties, n, { value: node(inside, depth + 1), enumerable: true, configurable: true, writable: true });
      }
      out.properties = properties;
      const required = names.filter((n) => objects.every((o) => Object.hasOwn(o, n)));
      if (required.length) out.required = required;
      if (options.closed) out.additionalProperties = false;
    }
    const arrays = kinds.get('array') as unknown[][] | undefined;
    if (arrays) {
      const items = arrays.flat();
      if (items.length) out.items = node(items, depth + 1);
    }
    const strings = kinds.get('string') as string[] | undefined;
    if (strings) {
      const format = options.formats ? FORMATS.find(([, re]) => strings.every((s) => re.test(s)))?.[0] : undefined;
      if (format) out.format = format;
      else if (options.enumerations && types.length === 1) {
        const set = setOf(strings, 'string');
        if (set) {
          delete out.type;
          out.enum = set;
        }
      }
    }
    return out;
  };
  return { $schema: DRAFTS[options.draft], ...(options.title ? { title: options.title } : {}), ...node(samples, 0) };
}
