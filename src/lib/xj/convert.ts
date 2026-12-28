/** XML to JSON and back (four ways of writing it), XSD to JSON Schema and back, and XML to a table. */
import { ToolError } from '../errors';
import { attrsOf, COMMENT, escapeAttr, escapeText, isElement, isTextNode, isXmlName, kidElements, type ReadXml, stringValue, type XElement } from './dom';
import type { JSchema } from './jschema';
import { type ComplexType, type ElementDecl, type Facets, type Particle, Schema, type SchemaType, type SimpleType, type TextFile, XSD_NS } from './xsd';

export interface XmlJsonOptions {
  /** plain: attributes as "@id", text as "#text". parker: values only. badgerfish: "$" and "@". jsonml: arrays, nothing lost. */
  style: 'plain' | 'parker' | 'badgerfish' | 'jsonml';
  attributePrefix: string;
  textKey: string;
  /** Numbers and booleans as such, and not as text. */
  typed: boolean;
  /** Names without their prefix. */
  stripPrefixes: boolean;
  /** With a schema: what may repeat is always an array, and values take the types it gives. */
  schema?: Schema;
}
export const XML_JSON: XmlJsonOptions = { style: 'plain', attributePrefix: '@', textKey: '#text', typed: true, stripPrefixes: false };

type Json = unknown;

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
/** A text as a number or boolean, when writing it again gives the same text. */
function typedValue(text: string): Json {
  const t = text.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (NUMBER.test(t)) {
    const n = Number(t);
    if (Number.isFinite(n) && (String(n) === t || (t.includes('.') && Number(n) === Number(t) && t.replace(/0+$/, '').replace(/\.$/, '') === String(n)))) return n;
  }
  return text;
}

const NUMERIC = new Set([
  'decimal',
  'float',
  'double',
  'integer',
  'long',
  'int',
  'short',
  'byte',
  'nonNegativeInteger',
  'positiveInteger',
  'nonPositiveInteger',
  'negativeInteger',
  'unsignedLong',
  'unsignedInt',
  'unsignedShort',
  'unsignedByte',
]);

function bySchema(text: string, type: SimpleType): Json {
  if (type.variety === 'list')
    return text.trim()
      ? text
          .trim()
          .split(/\s+/)
          .map((t) => bySchema(t, type.item ?? { ...type, variety: 'atomic' }))
      : [];
  if (NUMERIC.has(type.base)) {
    const n = Number(text.trim());
    return Number.isSafeInteger(n) || !Number.isInteger(n) ? (Number.isFinite(n) ? n : text) : text;
  }
  if (type.base === 'boolean') return text.trim() === 'true' || text.trim() === '1';
  return text;
}

export function xmlToJson(read: ReadXml, options: XmlJsonOptions = XML_JSON): Json {
  const root = read.doc.documentElement as XElement;
  const name = (el: { nodeName: string; localName: string }) => (options.stripPrefixes ? el.localName : el.nodeName);
  const { schema } = options;
  const own = (text: string, type?: SimpleType) => (type ? bySchema(text, type) : options.typed && !schema ? typedValue(text) : text);

  if (options.style === 'jsonml') {
    const go = (el: XElement): Json[] => {
      const attributes = [...el.attributes].map((a) => [a.name, a.value]);
      const out: Json[] = [el.nodeName];
      if (attributes.length) out.push(Object.fromEntries(attributes));
      for (const c of el.childNodes) {
        if (isElement(c)) out.push(go(c));
        else if (isTextNode(c) && (stringValue(c).trim() || !kidElements(el).length)) out.push(stringValue(c));
      }
      return out;
    };
    return go(root);
  }

  const set = (into: Record<string, Json>, key: string, value: Json, many: boolean) => {
    if (Object.hasOwn(into, key)) {
      const have = into[key];
      if (Array.isArray(have) && lists.has(have)) have.push(value);
      else {
        const list = [have, value];
        lists.add(list);
        into[key] = list;
      }
    } else if (many) {
      const list = [value];
      lists.add(list);
      into[key] = list;
    } else Object.defineProperty(into, key, { value, enumerable: true, configurable: true, writable: true });
  };
  const lists = new WeakSet<unknown[]>();

  const go = (el: XElement, chain: { ns: string; name: string }[]): Json => {
    const path = [...chain, { ns: el.namespaceURI ?? '', name: el.localName }];
    const decl = schema?.declarationOf(path);
    const type = decl?.type();
    const text = type?.kind === 'simple' ? type : type?.kind === 'complex' ? type.text : undefined;
    const children = kidElements(el);
    const words = el.childNodes.filter(isTextNode).map(stringValue).join('');
    if (options.style === 'badgerfish') {
      const out: Record<string, Json> = {};
      for (const a of el.attributes) out[`@${a.name}`] = own(a.value);
      if (words.trim()) out.$ = own(children.length ? words.trim() : words, text);
      for (const c of children) set(out, name(c), go(c, path), false);
      return out;
    }
    const attributes = options.style === 'parker' ? [] : attrsOf(el).filter((a) => a.name !== 'xsi:schemaLocation' && a.name !== 'xsi:noNamespaceSchemaLocation');
    if (el.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance', 'nil') === 'true') return null;
    // With a schema, what can have attributes or children is always an object.
    const always = options.style === 'plain' && type?.kind === 'complex' && type.name !== 'anyType' && (type.attributes.length > 0 || type.content !== null);
    if (!children.length && !attributes.length && !always) return words === '' && !text ? (options.style === 'parker' ? null : '') : own(words, text);
    if (!children.length && options.style === 'parker') return own(words, text);
    const out: Record<string, Json> = {};
    for (const a of attributes) {
      const use = type?.kind === 'complex' ? type.attributes.find((u) => u.name === a.localName) : undefined;
      set(out, options.attributePrefix + (options.stripPrefixes ? a.localName : a.name), own(a.value, use?.type), false);
    }
    if (words.trim() || (text && !children.length)) set(out, options.textKey, own(children.length ? words.trim() : words, text), false);
    for (const c of children) set(out, name(c), go(c, path), !!type && type.kind === 'complex' && repeats(type.content, c.namespaceURI ?? '', c.localName));
    return out;
  };
  const value = go(root, []);
  return options.style === 'parker' ? value : { [name(root)]: value };
}

function repeats(p: Particle | null, ns: string, name: string, many = false): boolean {
  if (!p) return false;
  const now = many || p.max > 1;
  if (p.term.kind === 'element') return p.term.name === name && p.term.ns === ns && now;
  if (p.term.kind === 'any') return false;
  const { items } = p.term;
  // The same name in two places of a sequence repeats too.
  if (items.filter((i) => i.term.kind === 'element' && i.term.name === name && i.term.ns === ns).length > 1) return true;
  return items.some((i) => repeats(i, ns, name, now));
}

/* ------------------------------------------------------------------- JSON to XML -- */

export interface JsonXmlOptions {
  root: string;
  /** Name for items of a list that has no name of its own. */
  item: string;
  attributePrefix: string;
  textKey: string;
  indent: string;
  /** Lists as repeated elements, or as one element around them. */
  wrap: boolean;
  /** Always put everything in the root element, even when there is just one property. */
  alwaysRoot?: boolean;
}
export const JSON_XML: JsonXmlOptions = { root: 'root', item: 'item', attributePrefix: '@', textKey: '#text', indent: '  ', wrap: false };

/** A name XML allows: what does not fit becomes "_". */
export const xmlName = (name: string): string => {
  if (isXmlName(name) && !/^xml$/i.test(name)) return name;
  const fixed = name.replace(/[^\p{L}\p{N}\p{M}_.\-:]/gu, '_').replace(/:/g, '_');
  return /^[\p{L}_]/u.test(fixed) ? fixed : `_${fixed}`;
};

export function jsonToXml(value: Json, options: JsonXmlOptions = JSON_XML): string {
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const plain = (v: Json) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
  const element = (name: string, v: Json, depth: number): void => {
    const pad = options.indent.repeat(depth);
    const tag = xmlName(name);
    if (Array.isArray(v)) {
      lines.push(`${pad}<${tag}>`);
      for (const x of v) element(options.item, x, depth + 1);
      lines.push(`${pad}</${tag}>`);
      return;
    }
    if (typeof v !== 'object' || v === null) {
      if (v === null) lines.push(`${pad}<${tag} xsi:nil="true" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>`);
      else lines.push(v === '' ? `${pad}<${tag}/>` : `${pad}<${tag}>${escapeText(plain(v))}</${tag}>`);
      return;
    }
    const entries = Object.entries(v as Record<string, Json>);
    const isAttribute = (k: string, x: Json) => options.attributePrefix !== '' && k.startsWith(options.attributePrefix) && k !== options.textKey && (typeof x !== 'object' || x === null);
    const attributes = entries.filter(([k, x]) => isAttribute(k, x)).map(([k, x]) => ` ${xmlName(k.slice(options.attributePrefix.length))}="${escapeAttr(x === null ? '' : plain(x))}"`);
    const text = entries.find(([k]) => k === options.textKey)?.[1];
    const rest = entries.filter(([k, x]) => k !== options.textKey && !isAttribute(k, x));
    const head = `${pad}<${tag}${attributes.join('')}`;
    if (!rest.length) {
      lines.push(text === undefined || text === '' ? `${head}/>` : `${head}>${escapeText(plain(text))}</${tag}>`);
      return;
    }
    lines.push(`${head}>${text === undefined ? '' : escapeText(plain(text))}`);
    for (const [k, x] of rest) {
      if (Array.isArray(x) && !options.wrap) for (const one of x) element(k, one, depth + 1);
      else element(k, x, depth + 1);
    }
    lines.push(`${pad}</${tag}>`);
  };
  // One property holding an object is the root element itself.
  if (!options.alwaysRoot && typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const only = keys.length === 1 && !keys[0].startsWith(options.attributePrefix || '\u0000') ? (value as Record<string, Json>)[keys[0]] : undefined;
    if (only !== undefined && !Array.isArray(only) && only !== null) {
      element(keys[0], only, 0);
      return `${lines.join('\n')}\n`;
    }
  }
  element(options.root || 'root', value, 0);
  return `${lines.join('\n')}\n`;
}

/** JsonML back to XML. */
export function jsonMlToXml(value: Json): string {
  const go = (v: Json): string => {
    if (!Array.isArray(v)) return escapeText(String(v ?? ''));
    const [name, ...rest] = v;
    if (typeof name !== 'string') throw new ToolError('In JsonML every element is a list that starts with its name.');
    const attributes = typeof rest[0] === 'object' && rest[0] !== null && !Array.isArray(rest[0]) ? (rest.shift() as Record<string, Json>) : {};
    const head = `<${name}${Object.entries(attributes)
      .map(([k, x]) => ` ${k}="${escapeAttr(String(x))}"`)
      .join('')}`;
    return rest.length ? `${head}>${rest.map(go).join('')}</${name}>` : `${head}/>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${go(value)}\n`;
}

/* ------------------------------------------------------------------ XML to a table -- */

export interface TableChoice {
  /** Name of the element that becomes a row, with its parent. */
  path: string;
  rows: number;
}

/** Elements that repeat, most rows first: each could be the rows of a table. */
export function tablesIn(read: ReadXml): TableChoice[] {
  const count = new Map<string, number>();
  const walk = (el: XElement, path: string) => {
    for (const c of kidElements(el)) {
      const at = `${path}/${c.nodeName}`;
      if (kidElements(c).length || attrsOf(c).length) count.set(at, (count.get(at) ?? 0) + 1);
      walk(c, at);
    }
  };
  const root = read.doc.documentElement as XElement;
  walk(root, `/${root.nodeName}`);
  return [...count]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .map(([path, rows]) => ({ path, rows }));
}

export function xmlTable(read: ReadXml, path: string): { columns: string[]; rows: string[][] } {
  const steps = path.split('/').filter(Boolean);
  let level: XElement[] = [read.doc.documentElement as XElement].filter((e) => e.nodeName === steps[0]);
  for (const s of steps.slice(1)) level = level.flatMap((e) => kidElements(e).filter((c) => c.nodeName === s));
  const columns: string[] = [];
  const rows = level.map((row) => {
    const cells = new Map<string, string>();
    const put = (key: string, value: string) => {
      if (!columns.includes(key)) columns.push(key);
      cells.set(key, cells.has(key) ? `${cells.get(key)}; ${value}` : value);
    };
    const go = (el: XElement, at: string) => {
      for (const a of attrsOf(el)) put(`${at}@${a.name}`, a.value);
      const children = kidElements(el);
      if (!children.length) {
        const text = stringValue(el).trim();
        if (at || text) put(at.replace(/\/$/, '') || '#text', text);
        return;
      }
      for (const c of children) go(c, `${at}${c.nodeName}/`);
    };
    go(row, '');
    return cells;
  });
  return { columns, rows: rows.map((r) => columns.map((c) => r.get(c) ?? '')) };
}

/* ------------------------------------------------------------- XSD to JSON Schema -- */

const JSON_TYPE: Record<string, { type: string; format?: string; contentEncoding?: string }> = {
  boolean: { type: 'boolean' },
  decimal: { type: 'number' },
  float: { type: 'number' },
  double: { type: 'number' },
  date: { type: 'string', format: 'date' },
  dateTime: { type: 'string', format: 'date-time' },
  dateTimeStamp: { type: 'string', format: 'date-time' },
  time: { type: 'string', format: 'time' },
  duration: { type: 'string', format: 'duration' },
  anyURI: { type: 'string', format: 'uri' },
  base64Binary: { type: 'string', contentEncoding: 'base64' },
};
const LIMITS: Record<string, [string?, string?]> = {
  positiveInteger: ['1'],
  nonNegativeInteger: ['0'],
  negativeInteger: [undefined, '-1'],
  nonPositiveInteger: [undefined, '0'],
  byte: ['-128', '127'],
  short: ['-32768', '32767'],
  unsignedByte: ['0', '255'],
  unsignedShort: ['0', '65535'],
  unsignedInt: ['0', '4294967295'],
  unsignedLong: ['0'],
};

/** A pattern of XSD as JavaScript's: whole values, with \i and \c written out. */
export const jsPattern = (pattern: string): string =>
  `^(?:${pattern.replace(/\\i/g, '[A-Za-z_:]').replace(/\\c/g, '[-.0-9:A-Z_a-z]').replace(/\\d/g, '[0-9]')})$`
    .replace(/\[([^\]]*)\[0-9\]([^\]]*)\]/g, '[$10-9$2]')
    .replace(/^\^\(\?:([^|]*)\)\$$/, '^$1$');

function simpleToJson(t: SimpleType): Record<string, Json> {
  if (t.variety === 'list' && t.item)
    return {
      type: 'array',
      items: simpleToJson(t.item),
      ...(t.facets.minLength !== undefined ? { minItems: t.facets.minLength } : {}),
      ...(t.facets.maxLength !== undefined ? { maxItems: t.facets.maxLength } : {}),
    };
  if (t.variety === 'union' && t.members?.length) return { anyOf: t.members.map(simpleToJson) };
  const out: Record<string, Json> = NUMERIC.has(t.base) && !JSON_TYPE[t.base] ? { type: 'integer' } : { ...(JSON_TYPE[t.base] ?? { type: 'string' }) };
  const f: Facets = t.facets;
  const numeric = out.type === 'integer' || out.type === 'number';
  if (numeric) {
    const [low, high] = LIMITS[t.base] ?? [];
    const min = f.minInclusive ?? (f.minExclusive === undefined ? low : undefined);
    const max = f.maxInclusive ?? (f.maxExclusive === undefined ? high : undefined);
    if (min !== undefined) out.minimum = Number(min);
    if (max !== undefined) out.maximum = Number(max);
    if (f.minExclusive !== undefined) out.exclusiveMinimum = Number(f.minExclusive);
    if (f.maxExclusive !== undefined) out.exclusiveMaximum = Number(f.maxExclusive);
    if (f.fractionDigits !== undefined && f.fractionDigits > 0 && f.fractionDigits < 10) out.multipleOf = Number(`1e-${f.fractionDigits}`);
  } else {
    if (f.minLength !== undefined || f.length !== undefined) out.minLength = f.length ?? f.minLength;
    if (f.maxLength !== undefined || f.length !== undefined) out.maxLength = f.length ?? f.maxLength;
    if (f.pattern?.length) out.pattern = f.pattern.length === 1 ? jsPattern(f.pattern[0]) : f.pattern.map((p) => `(?:${jsPattern(p)})`).join('|');
  }
  if (f.enumeration) out.enum = f.enumeration.map((e) => (numeric ? Number(e.value) : e.value));
  return out;
}

/** The JSON Schema of the JSON that xmlToJson writes (plain style) for documents of this schema. */
export function xsdToJsonSchema(schema: Schema, root: ElementDecl, options: Pick<XmlJsonOptions, 'attributePrefix' | 'textKey'> = XML_JSON): Record<string, Json> {
  const defs: Record<string, Json> = {};
  const name = (t: SchemaType) => t.name || 'Type';
  const ref = (t: SchemaType): Record<string, Json> => {
    if (t.ns === XSD_NS || !t.name) return body(t);
    const key = name(t);
    if (!Object.hasOwn(defs, key)) {
      defs[key] = {};
      defs[key] = body(t);
    }
    return { $ref: `#/$defs/${key}` };
  };
  const inner = new Map<SchemaType, string>();
  const body = (t: SchemaType): Record<string, Json> => {
    const doc = t.doc ? { description: t.doc } : {};
    if (t.kind === 'simple') return { ...doc, ...simpleToJson(t) };
    if (t.name === 'anyType' && t.ns === XSD_NS) return {};
    if (t.text && !t.attributes.length) return { ...doc, ...simpleToJson(t.text) };
    const properties: Record<string, Json> = {};
    const required: string[] = [];
    for (const a of t.attributes) {
      const key = options.attributePrefix + a.name;
      properties[key] = {
        ...(a.doc ? { description: a.doc } : {}),
        ...simpleToJson(a.type),
        ...(a.default !== undefined ? { default: a.default } : {}),
        ...(a.fixed !== undefined ? { const: a.fixed } : {}),
      };
      if (a.required) required.push(key);
    }
    if (t.text) {
      properties[options.textKey] = simpleToJson(t.text);
      required.push(options.textKey);
    } else if (t.mixed) properties[options.textKey] = { type: 'string' };
    const choices: string[][][] = [];
    fields(t.content, properties, required, true, false, choices);
    const out: Record<string, Json> = { ...doc, type: 'object', properties };
    if (required.length) out.required = [...new Set(required)];
    if (!t.anyAttribute && !open(t.content)) out.additionalProperties = false;
    // A choice asks for one of its ways.
    const ways = choices.filter((c) => c.every((w) => w.length));
    if (ways.length === 1) out.oneOf = ways[0].map((w) => ({ required: w }));
    else if (ways.length) out.allOf = ways.map((c) => ({ oneOf: c.map((w) => ({ required: w })) }));
    return out;
  };
  const open = (p: Particle | null): boolean => !!p && (p.term.kind === 'any' || (p.term.kind !== 'element' && p.term.items.some(open)));
  const fields = (p: Particle | null, into: Record<string, Json>, required: string[], must: boolean, many: boolean, choices: string[][][]): void => {
    if (!p || p.max === 0) return;
    const need = must && p.min > 0;
    const list = many || p.max > 1;
    if (p.term.kind === 'element') {
      const e = p.term;
      const type = e.type();
      let one: Record<string, Json>;
      if (type.kind === 'complex' && !type.name) {
        const known = inner.get(type);
        if (known) one = { $ref: `#/$defs/${known}` };
        else if (e.global) {
          inner.set(type, e.name);
          defs[e.name] = {};
          defs[e.name] = body(type);
          one = { $ref: `#/$defs/${e.name}` };
        } else one = body(type);
      } else one = ref(type);
      if (e.nillable) one = { anyOf: [one, { type: 'null' }] };
      if (e.doc) one = { description: e.doc, ...one };
      const twice = Object.hasOwn(into, e.name);
      into[e.name] =
        list || twice
          ? {
              type: 'array',
              items: one,
              ...(p.min > 1 ? { minItems: p.min } : p.min === 1 && need ? { minItems: 1 } : {}),
              ...(Number.isFinite(p.max) && p.max > 1 && !many ? { maxItems: p.max } : {}),
            }
          : one;
      if (need) required.push(e.name);
      return;
    }
    if (p.term.kind === 'any') return;
    if (p.term.kind === 'choice') {
      const ways = p.term.items.map((i) => {
        const names: string[] = [];
        fields(i, into, names, true, list, choices);
        return names;
      });
      if (need && !list && ways.length > 1) choices.push(ways);
      return;
    }
    for (const i of p.term.items) fields(i, into, required, need, list, choices);
  };
  const type = root.type();
  const top = type.kind === 'complex' && !type.name ? body(type) : ref(type);
  const out: Record<string, Json> = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: root.name,
    ...(root.doc ? { description: root.doc } : {}),
    type: 'object',
    properties: { [root.name]: top },
    required: [root.name],
    additionalProperties: false,
  };
  if (Object.keys(defs).length) out.$defs = defs;
  void schema;
  return out;
}

/* ------------------------------------------------------------- JSON Schema to XSD -- */

const XS_FORMAT: Record<string, string> = { date: 'xs:date', 'date-time': 'xs:dateTime', time: 'xs:time', uri: 'xs:anyURI', duration: 'xs:duration' };

/** An XSD for the XML that jsonToXml writes for data of this schema. */
export function jsonSchemaToXsd(root: JSchema, options: Pick<JsonXmlOptions, 'root' | 'item' | 'attributePrefix' | 'textKey'> = JSON_XML): string {
  const lines: string[] = [];
  const types = new Map<string, { name: string; schema: JSchema; done: boolean }>();
  const pad = (n: number) => '  '.repeat(n);
  const doc = (s: JSchema, depth: number): string[] =>
    s.description ? [`${pad(depth)}<xs:annotation>`, `${pad(depth + 1)}<xs:documentation>${escapeText(s.description)}</xs:documentation>`, `${pad(depth)}</xs:annotation>`] : [];
  const complex = (s: JSchema) => {
    const r = s.resolved;
    return r.types.includes('object') || r.properties.length > 0;
  };
  const named = (s: JSchema, called: string): string => {
    const r = s.resolved;
    let t = types.get(r.id);
    if (!t) {
      let name = xmlName(called.replace(/(^|[-_. ])(\p{L})/gu, (_, _s: string, c: string) => c.toUpperCase()));
      const used = new Set([...types.values()].map((x) => x.name));
      while (used.has(name)) name += '2';
      t = { name, schema: r, done: false };
      types.set(r.id, t);
    }
    return t.name;
  };
  /** The type of a value: a name, or the lines of a type in place. */
  const simple = (s: JSchema, depth: number): string | string[] => {
    const r = s.resolved;
    const { raw } = r;
    const kind = r.types.filter((t) => t !== 'null');
    let base = kind.length > 1 ? 'xs:string' : ({ integer: 'xs:integer', number: 'xs:decimal', boolean: 'xs:boolean' }[kind[0] ?? ''] ?? XS_FORMAT[r.format] ?? 'xs:string');
    if (kind[0] === 'number' && !Number.isFinite(Number(raw.multipleOf))) base = 'xs:double';
    const facets: string[] = [];
    const add = (name: string, v: unknown) => facets.push(`<xs:${name} value="${escapeAttr(String(v))}"/>`);
    if (r.enum) for (const v of r.enum) if (v !== null) add('enumeration', typeof v === 'object' ? JSON.stringify(v) : v);
    if (typeof raw.pattern === 'string')
      add('pattern', `${raw.pattern.startsWith('^') ? '' : '.*'}${raw.pattern.replace(/^\^/, '').replace(/\$$/, '').replace(/\(\?:/g, '(')}${raw.pattern.endsWith('$') ? '' : '.*'}`);
    if (typeof raw.minLength === 'number') add('minLength', raw.minLength);
    if (typeof raw.maxLength === 'number') add('maxLength', raw.maxLength);
    if (typeof raw.minimum === 'number') add(raw.exclusiveMinimum === true ? 'minExclusive' : 'minInclusive', raw.minimum);
    if (typeof raw.exclusiveMinimum === 'number') add('minExclusive', raw.exclusiveMinimum);
    if (typeof raw.maximum === 'number') add(raw.exclusiveMaximum === true ? 'maxExclusive' : 'maxInclusive', raw.maximum);
    if (typeof raw.exclusiveMaximum === 'number') add('maxExclusive', raw.exclusiveMaximum);
    if (!facets.length) return base;
    return [
      `${pad(depth)}<xs:simpleType>`,
      `${pad(depth + 1)}<xs:restriction base="${base}">`,
      ...facets.map((f) => pad(depth + 2) + f),
      `${pad(depth + 1)}</xs:restriction>`,
      `${pad(depth)}</xs:simpleType>`,
    ];
  };
  const element = (name: string, s: JSchema, occurs: string, depth: number): string[] => {
    const r = s.resolved;
    const nil = r.types.includes('null') ? ' nillable="true"' : '';
    const head = `${pad(depth)}<xs:element name="${xmlName(name)}"`;
    const notes = s.description ? doc(s, depth + 1) : [];
    let type: string | string[];
    if (complex(s)) type = named(s, s.ref?.name ?? (r.title || name));
    else if (r.types.includes('array')) {
      // A list inside a list: an element around its items.
      type = [
        `${pad(depth + 1)}<xs:complexType>`,
        `${pad(depth + 2)}<xs:sequence>`,
        ...(r.items ? element(options.item, r.items, ' minOccurs="0" maxOccurs="unbounded"', depth + 3) : []),
        `${pad(depth + 2)}</xs:sequence>`,
        `${pad(depth + 1)}</xs:complexType>`,
      ];
    } else if (r.types.length === 0 && !r.enum && !r.choices) type = 'xs:anyType';
    else type = simple(s, depth + 1);
    if (typeof type === 'string') return notes.length ? [`${head} type="${type}"${occurs}${nil}>`, ...notes, `${pad(depth)}</xs:element>`] : [`${head} type="${type}"${occurs}${nil}/>`];
    return [`${head}${occurs}${nil}>`, ...notes, ...type, `${pad(depth)}</xs:element>`];
  };
  const body = (s: JSchema, name: string): string[] => {
    const out = [`${pad(1)}<xs:complexType name="${name}">`, ...doc(s, 2)];
    const all = s.properties.filter((p) => !p.pattern);
    const isAttribute = (n: string) => options.attributePrefix !== '' && n.startsWith(options.attributePrefix);
    const attributes = all.filter((p) => isAttribute(p.name));
    const text = all.find((p) => p.name === options.textKey);
    const fields = all.filter((p) => !isAttribute(p.name) && p !== text);
    const attributeLines = (depth: number) =>
      attributes.flatMap((p) => {
        const type = simple(p.schema, depth + 1);
        const head = `${pad(depth)}<xs:attribute name="${xmlName(p.name.slice(options.attributePrefix.length))}"${p.required ? ' use="required"' : ''}`;
        return typeof type === 'string' ? [`${head} type="${type}"/>`] : [`${head}>`, ...type, `${pad(depth)}</xs:attribute>`];
      });
    if (text && !fields.length) {
      const type = simple(text.schema, 4);
      return [
        ...out,
        `${pad(2)}<xs:simpleContent>`,
        `${pad(3)}<xs:extension base="${typeof type === 'string' ? type : 'xs:string'}">`,
        ...attributeLines(4),
        `${pad(3)}</xs:extension>`,
        `${pad(2)}</xs:simpleContent>`,
        `${pad(1)}</xs:complexType>`,
      ];
    }
    if (text) out[0] = out[0].replace('>', ' mixed="true">');
    out.push(`${pad(2)}<xs:sequence>`);
    for (const p of fields) {
      const r = p.schema.resolved;
      const list = r.types.includes('array') && !complex(p.schema);
      const min = p.required && !(list && !(Number(r.raw.minItems) > 0)) ? '' : ' minOccurs="0"';
      if (list) out.push(...element(p.name, r.items ?? r, `${min} maxOccurs="${typeof r.raw.maxItems === 'number' ? r.raw.maxItems : 'unbounded'}"`, 3));
      else out.push(...element(p.name, p.schema, min, 3));
    }
    if (s.additional !== false && (fields.length === 0 || typeof s.additional === 'object')) out.push(`${pad(3)}<xs:any minOccurs="0" maxOccurs="unbounded" processContents="skip"/>`);
    out.push(`${pad(2)}</xs:sequence>`, ...attributeLines(2), `${pad(1)}</xs:complexType>`);
    return out;
  };
  lines.push('<?xml version="1.0" encoding="UTF-8"?>', '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" elementFormDefault="qualified">');
  const top = root.resolved;
  const only = top.properties.length === 1 && top.properties[0].required && complex(top.properties[0].schema) ? top.properties[0] : null;
  if (only) lines.push(...element(only.name, only.schema, '', 1));
  else lines.push(...element(options.root || 'root', root, '', 1));
  for (;;) {
    const next = [...types.values()].find((t) => !t.done);
    if (!next) break;
    next.done = true;
    lines.push(...body(next.schema, next.name));
  }
  lines.push('</xs:schema>');
  return `${lines.join('\n')}\n`;
}

export const schemaFrom = (files: readonly TextFile[], main: string): Schema => new Schema(files, main);
export const hasComments = (el: XElement): boolean => el.childNodes.some((n) => n.nodeType === COMMENT);
export type { ComplexType };
