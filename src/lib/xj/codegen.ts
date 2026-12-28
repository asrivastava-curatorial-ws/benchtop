/**
 * Classes from a schema: XSD (reading and writing XML) or JSON Schema (JSON), in seven languages.
 * Both schemas become one plain model first; each language writes that model.
 */
import type { JSchema } from './jschema';
import type { ElementDecl, Particle, Schema, SchemaType, SimpleType } from './xsd';
import { XSD_NS } from './xsd';

export type Prim = 'string' | 'int' | 'long' | 'integer' | 'decimal' | 'double' | 'bool' | 'date' | 'dateTime' | 'time' | 'bytes' | 'any';
export type CodeRef = { prim: Prim } | { type: string };

export interface CodeField {
  /** The name in the document. */
  wire: string;
  /** The name in code, before a language's own spelling. */
  name: string;
  ns: string;
  kind: 'element' | 'attribute' | 'text' | 'property' | 'map';
  type: CodeRef;
  list: boolean;
  /** xs:list: several values in one text. */
  spaced?: boolean;
  optional: boolean;
  nullable: boolean;
  doc: string;
}
export interface CodeType {
  name: string;
  doc: string;
  fields: CodeField[];
  /** Set for lists of allowed values. */
  values?: { name: string; value: string }[];
}
export interface CodeModel {
  format: 'xml' | 'json';
  types: CodeType[];
  /** The type of the whole document, and for XML the name of its root element. */
  root: string;
  element?: { name: string; ns: string };
}

const words = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const pascal = (text: string): string => {
  const said = words(text)
    .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .join('');
  return /^[\p{L}]/u.test(said) ? said : `T${said}`;
};
const camel = (text: string): string => {
  const p = pascal(text);
  return p[0].toLowerCase() + p.slice(1);
};
const snake = (text: string): string => {
  const s = words(text).join('_').toLowerCase();
  return /^[\p{L}_]/u.test(s) ? s : `_${s}`;
};

const PRIMS: Record<string, Prim> = {
  boolean: 'bool',
  int: 'int',
  short: 'int',
  byte: 'int',
  unsignedShort: 'int',
  unsignedByte: 'int',
  long: 'long',
  unsignedInt: 'long',
  integer: 'integer',
  nonNegativeInteger: 'integer',
  positiveInteger: 'integer',
  nonPositiveInteger: 'integer',
  negativeInteger: 'integer',
  unsignedLong: 'integer',
  decimal: 'decimal',
  float: 'double',
  double: 'double',
  date: 'date',
  dateTime: 'dateTime',
  dateTimeStamp: 'dateTime',
  time: 'time',
  base64Binary: 'bytes',
};

class Names {
  private readonly used = new Set<string>();
  take(wanted: string): string {
    let name = wanted;
    for (let i = 2; this.used.has(name.toLowerCase()); i++) name = `${wanted}${i}`;
    this.used.add(name.toLowerCase());
    return name;
  }
}

/** Two fields of one class never share a name. */
function distinct(fields: CodeField[]): CodeField[] {
  const names = new Names();
  for (const f of fields) f.name = names.take(camel(f.name));
  return fields;
}

export function modelOfXsd(schema: Schema, root: ElementDecl): CodeModel {
  const types: CodeType[] = [];
  const names = new Names();
  const known = new Map<SchemaType, string>();
  const enums = new Map<string, string>();
  const simple = (t: SimpleType, called: string): CodeRef => {
    if (t.variety === 'union') return { prim: 'string' };
    const one = t.variety === 'list' ? (t.item ?? t) : t;
    const { enumeration } = one.facets;
    if (enumeration?.length && enumeration.length <= 200 && (PRIMS[one.base] ?? 'string') === 'string') {
      const key = one.name ? `{${one.ns}}${one.name}` : `${called}:${enumeration.map((e) => e.value).join('|')}`;
      let name = enums.get(key);
      if (!name) {
        name = names.take(pascal(one.name || called));
        enums.set(key, name);
        const inner = new Names();
        types.push({ name, doc: one.doc, fields: [], values: enumeration.map((e) => ({ name: inner.take(pascal(e.value) === 'T' ? 'Empty' : pascal(e.value)), value: e.value })) });
      }
      return { type: name };
    }
    return { prim: PRIMS[one.base] ?? 'string' };
  };
  const refer = (t: SchemaType, called: string): CodeRef => {
    if (t.kind === 'simple') return simple(t, called);
    if (t.name === 'anyType' && t.ns === XSD_NS) return { prim: 'any' };
    if (t.text && !t.attributes.length) return simple(t.text, called);
    let name = known.get(t);
    if (!name) {
      name = names.take(pascal(t.name || called));
      known.set(t, name);
      const type: CodeType = { name, doc: t.doc, fields: [] };
      types.push(type);
      const fields: CodeField[] = [];
      for (const a of t.attributes)
        fields.push({
          wire: a.name,
          name: a.name,
          ns: a.ns,
          kind: 'attribute',
          type: simple(a.type, `${name} ${a.name}`),
          list: a.type.variety === 'list',
          spaced: a.type.variety === 'list',
          optional: !a.required,
          nullable: false,
          doc: a.doc,
        });
      if (t.text)
        fields.push({
          wire: '',
          name: 'value',
          ns: '',
          kind: 'text',
          type: simple(t.text, `${name} value`),
          list: t.text.variety === 'list',
          spaced: t.text.variety === 'list',
          optional: false,
          nullable: false,
          doc: '',
        });
      else if (t.mixed) fields.push({ wire: '', name: 'text', ns: '', kind: 'text', type: { prim: 'string' }, list: false, optional: true, nullable: false, doc: '' });
      const add = (p: Particle | null, must: boolean, many: boolean): void => {
        if (!p || p.max === 0) return;
        const need = must && p.min > 0;
        const list = many || p.max > 1;
        if (p.term.kind === 'any') return;
        if (p.term.kind === 'element') {
          const e = p.term;
          for (const one of e.abstract ? schema.substitutes(e).filter((s) => !s.abstract) : [e, ...schema.substitutes(e).filter((s) => !s.abstract)]) {
            const own = one.type();
            const spaced = own.kind === 'simple' && own.variety === 'list';
            const twice = fields.find((f) => f.kind === 'element' && f.wire === one.name && f.ns === one.ns);
            if (twice) {
              twice.list = true;
              twice.spaced = false;
              continue;
            }
            fields.push({
              wire: one.name,
              name: one.name,
              ns: one.ns,
              kind: 'element',
              type: refer(own, one.name),
              list: list || spaced,
              spaced: spaced && !list,
              optional: !need || one !== e,
              nullable: one.nillable,
              doc: one.doc,
            });
          }
          return;
        }
        for (const i of p.term.items) add(i, need && (p.term.kind !== 'choice' || p.term.items.length === 1), list);
      };
      add(t.content, true, false);
      type.fields = distinct(fields);
    }
    return { type: name };
  };
  const top = refer(root.type(), root.name);
  let name = 'type' in top ? top.type : '';
  if (!name) {
    // A root of plain text gets a class of its own.
    name = names.take(pascal(root.name));
    types.push({ name, doc: root.doc, fields: [{ wire: '', name: 'value', ns: '', kind: 'text', type: top, list: false, optional: false, nullable: false, doc: '' }] });
  }
  return { format: 'xml', types, root: name, element: { name: root.name, ns: root.ns } };
}

export function modelOfJson(root: JSchema): CodeModel {
  const types: CodeType[] = [];
  const names = new Names();
  const known = new Map<string, string>();
  const ref = (s0: JSchema, called: string): { type: CodeRef; list: boolean; nullable: boolean } => {
    const s = s0.resolved;
    const name = s0.ref?.name ?? (s.title || called);
    const kinds = s.types.filter((t) => t !== 'null');
    let nullable = s.types.includes('null');
    if (s.choices) {
      const ways = s.choices.of.filter((c) => !(c.resolved.types.length === 1 && c.resolved.types[0] === 'null'));
      if (ways.length < s.choices.of.length) nullable = true;
      if (ways.length === 1 && !s.properties.length) return { ...ref(ways[0], called), nullable: true };
      if (!s.properties.length) return { type: { prim: 'any' }, list: false, nullable };
    }
    if (s.enum?.every((v) => typeof v === 'string') && s.enum.length > 1) {
      let known1 = known.get(s.id);
      if (!known1) {
        known1 = names.take(pascal(name));
        known.set(s.id, known1);
        const inner = new Names();
        types.push({ name: known1, doc: s.description, fields: [], values: (s.enum as string[]).map((v) => ({ name: inner.take(pascal(v) === 'T' ? 'Empty' : pascal(v)), value: v })) });
      }
      return { type: { type: known1 }, list: false, nullable };
    }
    if (s.properties.length || (kinds.length === 1 && kinds[0] === 'object')) {
      const fields = s.properties.filter((p) => !p.pattern);
      if (!fields.length) return { type: { prim: 'any' }, list: false, nullable };
      let made = known.get(s.id);
      if (!made) {
        made = names.take(pascal(name));
        known.set(s.id, made);
        const type: CodeType = { name: made, doc: s.description, fields: [] };
        types.push(type);
        type.fields = distinct(
          fields.map((p) => {
            const to = ref(p.schema, p.name);
            return {
              wire: p.name,
              name: p.name,
              ns: '',
              kind: 'property' as const,
              type: to.type,
              list: to.list,
              optional: !p.required,
              nullable: to.nullable,
              doc: p.schema.description || (p.schema.ref ? '' : p.schema.resolved.description),
            };
          }),
        );
      }
      return { type: { type: made }, list: false, nullable };
    }
    if (kinds.length !== 1) return { type: { prim: 'any' }, list: false, nullable };
    if (kinds[0] === 'array') {
      const inner = s.items ? ref(s.items, called.replace(/ies$/, 'y').replace(/([^s])s$/, '$1')) : null;
      // Lists of lists stay open.
      return !inner || inner.list ? { type: { prim: 'any' }, list: true, nullable } : { type: inner.type, list: true, nullable };
    }
    const prim: Prim =
      kinds[0] === 'integer'
        ? 'long'
        : kinds[0] === 'number'
          ? 'double'
          : kinds[0] === 'boolean'
            ? 'bool'
            : s.format === 'date'
              ? 'date'
              : s.format === 'date-time'
                ? 'dateTime'
                : s.format === 'time'
                  ? 'time'
                  : 'string';
    return { type: { prim }, list: false, nullable };
  };
  const top = ref(root, root.title || 'Document');
  let name = 'type' in top.type && !top.list ? top.type.type : '';
  if (!name) {
    name = names.take('Document');
    types.push({ name, doc: '', fields: [{ wire: 'items', name: 'items', ns: '', kind: 'property', type: top.type, list: top.list, optional: false, nullable: false, doc: '' }] });
  }
  return { format: 'json', types, root: name };
}

/* -------------------------------------------------------------------- languages -- */

export interface CodeLanguage {
  id: string;
  name: string;
  extension: string;
  syntax: 'typescript' | 'cpp' | 'python' | 'text';
  /** What the code needs besides the language itself. */
  needs: (format: 'xml' | 'json') => string;
  write: (m: CodeModel, pack: string) => string;
}

const S = JSON.stringify;
const lineDoc = (doc: string, pad: string, open: string, middle: string, close: string): string[] => {
  const lines = doc.split('\n').filter((l) => l.trim());
  if (!lines.length) return [];
  if (lines.length === 1 && close) return [`${pad}${open} ${lines[0].replaceAll('*/', '* /')} ${close.trim()}`];
  if (!close) return lines.map((l) => `${pad}${open} ${l}`);
  return [`${pad}${open}`, ...lines.map((l) => `${pad}${middle} ${l.replaceAll('*/', '* /')}`), `${pad}${close}`];
};
const jdoc = (doc: string, pad: string) => lineDoc(doc, pad, '/**', ' *', ' */');
const isEnum = (m: CodeModel, r: CodeRef) => 'type' in r && !!m.types.find((t) => t.name === r.type)?.values;

/* ------------------------------ TypeScript */

function typescript(m: CodeModel): string {
  const prim: Record<Prim, string> = {
    string: 'string',
    int: 'number',
    long: 'number',
    integer: 'number',
    decimal: 'number',
    double: 'number',
    bool: 'boolean',
    date: 'string',
    dateTime: 'string',
    time: 'string',
    bytes: 'string',
    any: 'unknown',
  };
  const type = (r: CodeRef) => ('type' in r ? r.type : prim[r.prim]);
  const key = (f: CodeField) => (m.format === 'json' ? (/^[A-Za-z_$][\w$]*$/.test(f.wire) ? f.wire : S(f.wire)) : f.name);
  const out: string[] = [];
  for (const t of m.types) {
    out.push(...jdoc(t.doc, ''));
    if (t.values) {
      out.push(`export type ${t.name} = ${t.values.map((v) => S(v.value)).join(' | ')};`, '');
      continue;
    }
    out.push(`export interface ${t.name} {`);
    for (const f of t.fields)
      out.push(...jdoc(f.doc, '  '), `  ${key(f)}${f.optional && !(f.list && m.format === 'xml') ? '?' : ''}: ${type(f.type)}${f.list ? '[]' : ''}${f.nullable ? ' | null' : ''};`);
    out.push('}', '');
  }
  if (m.format === 'json') {
    out.push(
      `export const parse${m.root} = (text: string): ${m.root} => JSON.parse(text) as ${m.root};`,
      `export const write${m.root} = (value: ${m.root}): string => JSON.stringify(value, null, 2);`,
    );
    return `${out.join('\n')}\n`;
  }
  out.push(
    '/* Reading and writing, with the DOM of a browser (or xmldom, slimdom… elsewhere). */',
    '',
    'const children = (el: Element, ns: string, name: string): Element[] =>',
    "  Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).localName === name && ((n as Element).namespaceURI ?? '') === ns);",
    "const textOf = (el: Element): string => el.textContent ?? '';",
    'const add = (doc: Document, to: Element, ns: string, name: string): Element => to.appendChild(doc.createElementNS(ns || null, name));',
    'const put = (doc: Document, to: Element, text: string): Node => to.appendChild(doc.createTextNode(text));',
    '',
  );
  const read = (r: CodeRef, text: string): string => {
    if ('type' in r) return isEnum(m, r) ? `${text}.trim() as ${r.type}` : text;
    if (['int', 'long', 'integer', 'decimal', 'double'].includes(r.prim)) return `Number(${text})`;
    if (r.prim === 'bool') return `/^\\s*(true|1)\\s*$/.test(${text})`;
    return text;
  };
  const isClass = (r: CodeRef) => 'type' in r && !isEnum(m, r);
  for (const t of m.types.filter((x) => !x.values)) {
    out.push(`function read${t.name}(el: Element): ${t.name} {`, '  return {');
    for (const f of t.fields) {
      if (f.kind === 'attribute') {
        const get = f.ns ? `el.getAttributeNS(${S(f.ns)}, ${S(f.wire)})` : `el.getAttribute(${S(f.wire)})`;
        const value = f.spaced ? `(${get} ?? '').split(/\\s+/).filter(Boolean).map((v) => ${read(f.type, 'v')})` : read(f.type, `(${get} ?? '')`);
        out.push(f.optional && !f.list ? `    ${f.name}: ${get} === null ? undefined : ${value},` : `    ${f.name}: ${value},`);
      } else if (f.kind === 'text') out.push(`    ${f.name}: ${f.spaced ? `textOf(el).split(/\\s+/).filter(Boolean).map((v) => ${read(f.type, 'v')})` : read(f.type, 'textOf(el)')},`);
      else {
        const all = `children(el, ${S(f.ns)}, ${S(f.wire)})`;
        const one = (x: string) => (isClass(f.type) ? `read${type(f.type)}(${x})` : 'prim' in f.type && f.type.prim === 'any' ? x : read(f.type, `textOf(${x})`));
        if (f.spaced) out.push(`    ${f.name}: ${all}.flatMap((e) => textOf(e).split(/\\s+/).filter(Boolean).map((v) => ${read(f.type, 'v')})),`);
        else if (f.list) out.push(`    ${f.name}: ${all}.map((e) => ${one('e')}),`);
        else out.push(`    ${f.name}: ${all}.map((e) => ${one('e')})[0],`);
      }
    }
    out.push('  };', '}', '', `function write${t.name}(doc: Document, el: Element, v: ${t.name}): Element {`);
    for (const f of t.fields) {
      const v = `v.${f.name}`;
      if (f.kind === 'attribute') {
        const set = (x: string) => (f.ns ? `el.setAttributeNS(${S(f.ns)}, ${S(f.wire)}, ${x})` : `el.setAttribute(${S(f.wire)}, ${x})`);
        const text = f.spaced ? `${v}.join(' ')` : `String(${v})`;
        out.push(f.spaced ? `  if (${v}.length) ${set(text)};` : f.optional ? `  if (${v} !== undefined) ${set(text)};` : `  ${set(text)};`);
      } else if (f.kind === 'text') out.push(`  ${f.optional ? `if (${v} !== undefined) ` : ''}put(doc, el, ${f.spaced ? `${v}.join(' ')` : `String(${v})`});`);
      else {
        const at = `add(doc, el, ${S(f.ns)}, ${S(f.wire)})`;
        const one = (x: string) => (isClass(f.type) ? `write${type(f.type)}(doc, ${at}, ${x})` : `put(doc, ${at}, String(${x}))`);
        if (f.spaced) out.push(`  if (${v}.length) put(doc, ${at}, ${v}.join(' '));`);
        else if (f.list) out.push(`  for (const x of ${v}) ${one('x')};`);
        else out.push(f.optional || f.nullable ? `  if (${v} !== undefined && ${v} !== null) ${one(v)};` : `  ${one(v)};`);
      }
    }
    out.push('  return el;', '}', '');
  }
  const { name, ns } = m.element ?? { name: 'root', ns: '' };
  out.push(
    `export function parse${m.root}(text: string): ${m.root} {`,
    "  const doc = new DOMParser().parseFromString(text, 'application/xml');",
    `  return read${m.root}(doc.documentElement);`,
    '}',
    '',
    `export function serialize${m.root}(value: ${m.root}): string {`,
    `  const doc = document.implementation.createDocument(${ns ? S(ns) : 'null'}, ${S(name)}, null);`,
    `  write${m.root}(doc, doc.documentElement, value);`,
    '  return new XMLSerializer().serializeToString(doc);',
    '}',
  );
  return `${out.join('\n')}\n`;
}

/* ------------------------------------ Java */

const JAVA_WORDS = new Set(
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null'.split(
    ' ',
  ),
);

function java(m: CodeModel, pack: string): string {
  const xml = m.format === 'xml';
  const boxed: Record<Prim, string> = {
    string: 'String',
    int: 'Integer',
    long: 'Long',
    integer: 'java.math.BigInteger',
    decimal: 'java.math.BigDecimal',
    double: 'Double',
    bool: 'Boolean',
    date: xml ? 'javax.xml.datatype.XMLGregorianCalendar' : 'java.time.LocalDate',
    dateTime: xml ? 'javax.xml.datatype.XMLGregorianCalendar' : 'java.time.OffsetDateTime',
    time: xml ? 'javax.xml.datatype.XMLGregorianCalendar' : 'String',
    bytes: 'byte[]',
    any: 'Object',
  };
  const type = (r: CodeRef) => ('type' in r ? r.type : boxed[r.prim]);
  const id = (n: string) => (JAVA_WORDS.has(n) ? `${n}Value` : n);
  const out: string[] = [];
  const holder = `${m.root}Classes`;
  if (pack) out.push(`package ${pack};`, '');
  out.push(
    ...(xml ? ['import jakarta.xml.bind.annotation.*;'] : ['import com.fasterxml.jackson.annotation.*;']),
    'import java.util.ArrayList;',
    'import java.util.List;',
    '',
    `/** Made from a schema. The root is {@link ${m.root}}. */`,
    `public final class ${holder} {`,
    `    private ${holder}() {}`,
    '',
  );
  for (const t of m.types) {
    out.push(...jdoc(t.doc, '    '));
    if (t.values) {
      if (xml) out.push('    @XmlEnum');
      out.push(`    public enum ${t.name} {`);
      out.push(t.values.map((v) => `        ${xml ? `@XmlEnumValue(${S(v.value)}) ` : `@JsonProperty(${S(v.value)}) `}${snake(v.name).toUpperCase()}(${S(v.value)})`).join(',\n') + ';', '');
      out.push('        public final String value;', '', `        ${t.name}(String value) {`, '            this.value = value;', '        }', '    }', '');
      continue;
    }
    if (xml) {
      if (t.name === m.root) out.push(`    @XmlRootElement(name = ${S(m.element?.name)}${m.element?.ns ? `, namespace = ${S(m.element.ns)}` : ''})`);
      out.push('    @XmlAccessorType(XmlAccessType.FIELD)');
    } else out.push('    @JsonInclude(JsonInclude.Include.NON_NULL)');
    out.push(`    public static class ${t.name} {`);
    for (const f of t.fields) {
      out.push(...jdoc(f.doc, '        '));
      const ns = f.ns ? `, namespace = ${S(f.ns)}` : '';
      if (!xml) out.push(`        @JsonProperty(${f.optional ? '' : 'required = true, '}value = ${S(f.wire)})`);
      else if (f.kind === 'attribute') out.push(`        @XmlAttribute(name = ${S(f.wire)}${ns}${f.optional ? '' : ', required = true'})`);
      else if (f.kind === 'text') out.push('        @XmlValue');
      else out.push(`        @XmlElement(name = ${S(f.wire)}${ns}${f.optional ? '' : ', required = true'}${f.nullable ? ', nillable = true' : ''})`);
      if (xml && f.spaced && f.kind === 'element') out.push('        @XmlList');
      if (xml && 'prim' in f.type && ['date', 'dateTime', 'time'].includes(f.type.prim)) out.push(`        @XmlSchemaType(name = "${f.type.prim}")`);
      out.push(f.list ? `        public List<${type(f.type)}> ${id(f.name)} = new ArrayList<>();` : `        public ${type(f.type)} ${id(f.name)};`, '');
    }
    if (out[out.length - 1] === '') out.pop();
    out.push('    }', '');
  }
  if (xml)
    out.push(
      `    public static ${m.root} read(java.io.File file) throws jakarta.xml.bind.JAXBException {`,
      `        return (${m.root}) jakarta.xml.bind.JAXBContext.newInstance(${m.root}.class).createUnmarshaller().unmarshal(file);`,
      '    }',
      '',
      `    public static void write(${m.root} value, java.io.File file) throws jakarta.xml.bind.JAXBException {`,
      `        jakarta.xml.bind.Marshaller m = jakarta.xml.bind.JAXBContext.newInstance(${m.root}.class).createMarshaller();`,
      '        m.setProperty(jakarta.xml.bind.Marshaller.JAXB_FORMATTED_OUTPUT, true);',
      '        m.marshal(value, file);',
      '    }',
    );
  else {
    const mapper = 'new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules().disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)';
    out.push(
      `    public static ${m.root} read(java.io.File file) throws java.io.IOException {`,
      `        return ${mapper}.readValue(file, ${m.root}.class);`,
      '    }',
      '',
      `    public static void write(${m.root} value, java.io.File file) throws java.io.IOException {`,
      `        ${mapper}.writerWithDefaultPrettyPrinter().writeValue(file, value);`,
      '    }',
    );
  }
  out.push('}');
  return `${out.join('\n')}\n`;
}

/* -------------------------------------- C# */

const CS_WORDS = new Set(
  'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while'.split(
    ' ',
  ),
);

function csharp(m: CodeModel, pack: string): string {
  const xml = m.format === 'xml';
  const prim: Record<Prim, string> = {
    string: 'string',
    int: 'int',
    long: 'long',
    integer: xml ? 'string' : 'long',
    decimal: 'decimal',
    double: 'double',
    bool: 'bool',
    date: xml ? 'DateTime' : 'DateOnly',
    dateTime: xml ? 'DateTime' : 'DateTimeOffset',
    time: xml ? 'DateTime' : 'TimeOnly',
    bytes: 'byte[]',
    any: xml ? 'System.Xml.XmlElement' : 'object',
  };
  const VALUE = new Set<Prim>(['int', 'long', 'decimal', 'double', 'bool', 'date', 'dateTime', 'time']);
  const type = (r: CodeRef) => ('type' in r ? r.type : prim[r.prim]);
  const value = (r: CodeRef) => ('type' in r ? isEnum(m, r) : VALUE.has(r.prim) && !(xml && r.prim === 'integer'));
  const out: string[] = [
    'using System;',
    'using System.Collections.Generic;',
    'using System.IO;',
    ...(xml ? ['using System.Xml.Serialization;'] : ['using System.Text.Json;', 'using System.Text.Json.Serialization;']),
    '',
  ];
  out.push(`namespace ${pack || 'Schema'}`, '{');
  const doc = (d: string, pad: string) =>
    d.trim()
      ? [
          `${pad}/// <summary>`,
          ...d
            .split('\n')
            .filter(Boolean)
            .map((l) => `${pad}/// ${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}`),
          `${pad}/// </summary>`,
        ]
      : [];
  for (const t of m.types) {
    out.push(...doc(t.doc, '    '));
    if (t.values) {
      if (!xml) out.push(`    [JsonConverter(typeof(JsonStringEnumConverter<${t.name}>))]`);
      out.push(`    public enum ${t.name}`, '    {');
      out.push(t.values.map((v) => `        [${xml ? `XmlEnum(${S(v.value)})` : `JsonStringEnumMemberName(${S(v.value)})`}] ${v.name}`).join(',\n'), '    }', '');
      continue;
    }
    if (xml && t.name === m.root) out.push(`    [XmlRoot(${S(m.element?.name)}${m.element?.ns ? `, Namespace = ${S(m.element.ns)}` : ''})]`);
    out.push(`    public class ${t.name}`, '    {');
    const hasOwn = new Set([t.name]);
    for (const f of t.fields) {
      out.push(...doc(f.doc, '        '));
      let name = pascal(f.name);
      if (hasOwn.has(name) || CS_WORDS.has(name)) name += 'Value';
      hasOwn.add(name);
      const ns = f.ns ? `, Namespace = ${S(f.ns)}` : '';
      const kind = 'prim' in f.type && ['date', 'time', 'integer'].includes(f.type.prim) ? `, DataType = "${f.type.prim}"` : '';
      const maybe = f.optional && !f.list && value(f.type);
      if (!xml) out.push(`        [JsonPropertyName(${S(f.wire)})]`);
      else if (f.kind === 'attribute') out.push(`        [XmlAttribute(${S(f.wire)}${ns}${kind})]`);
      else if (f.kind === 'text') out.push('        [XmlText]');
      else if ('prim' in f.type && f.type.prim === 'any') out.push(`        [XmlAnyElement(${S(f.wire)}${ns})]`);
      else out.push(`        [XmlElement(${S(f.wire)}${ns}${kind}${f.nullable && !f.list ? ', IsNullable = true' : ''})]`);
      if (!xml && f.optional) out.push('        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]');
      if (f.list && !(xml && f.spaced)) out.push(`        public List<${type(f.type)}> ${name} { get; set; } = new();`);
      else if (f.list) out.push(`        public string ${name} { get; set; }`);
      else if (xml) {
        out.push(`        public ${type(f.type)}${f.nullable && value(f.type) ? '?' : ''} ${name} { get; set; }`);
        if (maybe) out.push(`        [XmlIgnore] public bool ${name}Specified { get; set; }`);
      } else out.push(`        public ${type(f.type)}${f.optional || f.nullable ? '?' : ''} ${name} { get; set; }`);
      out.push('');
    }
    if (out[out.length - 1] === '') out.pop();
    out.push('    }', '');
  }
  out.push('    public static class Document', '    {');
  if (xml)
    out.push(
      `        private static readonly XmlSerializer Serializer = new(typeof(${m.root}));`,
      '',
      `        public static ${m.root} Read(string path) { using var s = File.OpenRead(path); return (${m.root})Serializer.Deserialize(s); }`,
      '',
      `        public static void Write(${m.root} value, string path) { using var s = File.Create(path); Serializer.Serialize(s, value); }`,
    );
  else
    out.push(
      `        public static ${m.root} Read(string path) => JsonSerializer.Deserialize<${m.root}>(File.ReadAllText(path));`,
      '',
      `        public static void Write(${m.root} value, string path) => File.WriteAllText(path, JsonSerializer.Serialize(value, new JsonSerializerOptions { WriteIndented = true }));`,
    );
  out.push('    }', '}');
  return `${out.join('\n')}\n`;
}

/* ------------------------------------ Python */

const PY_WORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case type self'.split(
    ' ',
  ),
);

function python(m: CodeModel): string {
  const xml = m.format === 'xml';
  const prim: Record<Prim, string> = {
    string: 'str',
    int: 'int',
    long: 'int',
    integer: 'int',
    decimal: 'Decimal',
    double: 'float',
    bool: 'bool',
    date: 'str',
    dateTime: 'str',
    time: 'str',
    bytes: 'str',
    any: xml ? 'ET.Element' : 'Any',
  };
  const type = (r: CodeRef) => ('type' in r ? r.type : prim[r.prim]);
  const id = (n: string) => {
    const s = snake(n);
    return PY_WORDS.has(s) ? `${s}_` : s;
  };
  const isClass = (r: CodeRef) => 'type' in r && !isEnum(m, r);
  const out: string[] = [
    '"""Made from a schema."""',
    '',
    'from __future__ import annotations',
    '',
    ...(xml ? ['import xml.etree.ElementTree as ET'] : ['import json']),
    'from dataclasses import dataclass, field',
    'from decimal import Decimal',
    'from enum import Enum',
    'from typing import Any, Optional',
    '',
    '',
  ];
  if (xml)
    out.push(
      'def _bool(text: str) -> bool:',
      '    return text.strip() in ("true", "1")',
      '',
      '',
      'def _text(value: Any) -> str:',
      '    if isinstance(value, Enum):',
      '        return str(value.value)',
      '    if isinstance(value, bool):',
      '        return "true" if value else "false"',
      '    return str(value)',
      '',
      '',
    );
  const parse = (r: CodeRef, x: string) =>
    'type' in r
      ? `${r.type}(${x}.strip())`
      : r.prim === 'bool'
        ? `_bool(${x})`
        : ['int', 'long', 'integer'].includes(r.prim)
          ? `int(${x})`
          : r.prim === 'decimal'
            ? `Decimal(${x}.strip())`
            : r.prim === 'double'
              ? `float(${x})`
              : x;
  const tag = (f: CodeField) => S(f.ns ? `{${f.ns}}${f.wire}` : f.wire);
  // Classes are written after the ones they hold; annotations are not evaluated, so order matters only for enums.
  for (const t of [...m.types].sort((a, b) => Number(!a.values) - Number(!b.values))) {
    if (t.values) {
      out.push(`class ${t.name}(Enum):`);
      if (t.doc) out.push(`    """${t.doc.replaceAll('"""', "'''")}"""`, '');
      for (const v of t.values) out.push(`    ${snake(v.name).toUpperCase()} = ${S(v.value)}`);
      out.push('', '');
      continue;
    }
    out.push('@dataclass', `class ${t.name}:`);
    if (t.doc) out.push(`    """${t.doc.replaceAll('"""', "'''")}"""`, '');
    const optional = (f: CodeField) => (f.optional || f.nullable) && !f.list;
    const fields = [...t.fields].sort((a, b) => Number(optional(a) || a.list) - Number(optional(b) || b.list));
    if (!fields.length) out.push('    pass');
    for (const f of fields) {
      for (const l of f.doc.split('\n').filter(Boolean)) out.push(`    # ${l}`);
      out.push(
        f.list ? `    ${id(f.name)}: list[${type(f.type)}] = field(default_factory=list)` : optional(f) ? `    ${id(f.name)}: Optional[${type(f.type)}] = None` : `    ${id(f.name)}: ${type(f.type)}`,
      );
    }
    out.push('');
    if (!xml) {
      out.push('    @classmethod', `    def from_dict(cls, data: dict[str, Any]) -> ${t.name}:`, '        return cls(');
      for (const f of t.fields) {
        const one = (x: string) => ('type' in f.type ? (isClass(f.type) ? `${f.type.type}.from_dict(${x})` : `${f.type.type}(${x})`) : x);
        const get = `data[${S(f.wire)}]`;
        const simple = !('type' in f.type);
        if (f.list) out.push(`            ${id(f.name)}=${simple ? `list(data.get(${S(f.wire)}) or [])` : `[${one('x')} for x in data.get(${S(f.wire)}) or []]`},`);
        else if (optional(f)) out.push(`            ${id(f.name)}=${simple ? `data.get(${S(f.wire)})` : `${one(get)} if data.get(${S(f.wire)}) is not None else None`},`);
        else out.push(`            ${id(f.name)}=${one(get)},`);
      }
      out.push('        )', '', '    def to_dict(self) -> dict[str, Any]:', '        out: dict[str, Any] = {}');
      for (const f of t.fields) {
        const v = `self.${id(f.name)}`;
        const one = (x: string) => ('type' in f.type ? (isClass(f.type) ? `${x}.to_dict()` : `${x}.value`) : x);
        const set = `out[${S(f.wire)}] = ${f.list ? ('type' in f.type ? `[${one('x')} for x in ${v}]` : `list(${v})`) : one(v)}`;
        if (f.list ? f.optional : optional(f)) out.push(`        if ${v}${f.list ? '' : ' is not None'}:`, `            ${set}`);
        else out.push(`        ${set}`);
      }
      out.push('        return out', '', '');
      continue;
    }
    out.push('    @classmethod', `    def from_xml(cls, el: ET.Element) -> ${t.name}:`, '        return cls(');
    for (const f of t.fields) {
      if (f.kind === 'attribute') {
        const get = `el.get(${tag(f)})`;
        if (f.spaced) out.push(`            ${id(f.name)}=[${parse(f.type, 'x')} for x in (${get} or "").split()],`);
        else
          out.push(
            f.optional ? `            ${id(f.name)}=${parse(f.type, `el.attrib[${tag(f)}]`)} if ${get} is not None else None,` : `            ${id(f.name)}=${parse(f.type, `el.attrib[${tag(f)}]`)},`,
          );
      } else if (f.kind === 'text') out.push(`            ${id(f.name)}=${f.spaced ? `[${parse(f.type, 'x')} for x in (el.text or "").split()]` : parse(f.type, '(el.text or "")')},`);
      else {
        const any = 'prim' in f.type && f.type.prim === 'any';
        const one = (x: string) => (any ? x : isClass(f.type) ? `${type(f.type)}.from_xml(${x})` : parse(f.type, `(${x}.text or "")`));
        if (f.spaced) out.push(`            ${id(f.name)}=[${parse(f.type, 'x')} for e in el.findall(${tag(f)}) for x in (e.text or "").split()],`);
        else if (f.list) out.push(`            ${id(f.name)}=[${one('e')} for e in el.findall(${tag(f)})],`);
        else out.push(`            ${id(f.name)}=${f.optional || f.nullable ? `next((${one('e')} for e in el.findall(${tag(f)})), None)` : `${one(`el.find(${tag(f)})`)}`},`);
      }
    }
    out.push('        )', '', '    def to_xml(self, tag: str) -> ET.Element:', '        el = ET.Element(tag)');
    for (const f of t.fields) {
      const v = `self.${id(f.name)}`;
      const any = 'prim' in f.type && f.type.prim === 'any';
      const text = f.spaced ? `" ".join(_text(x) for x in ${v})` : `_text(${v})`;
      const when = f.list ? (f.spaced ? `if ${v}:` : '') : f.optional || f.nullable ? `if ${v} is not None:` : '';
      const pad = when ? '            ' : '        ';
      if (when) out.push(`        ${when}`);
      if (f.kind === 'attribute') out.push(`${pad}el.set(${tag(f)}, ${text})`);
      else if (f.kind === 'text') out.push(`${pad}el.text = ${text}`);
      else if (f.list && !f.spaced)
        out.push(
          `        for x in ${v}:`,
          any ? '            el.append(x)' : isClass(f.type) ? `            el.append(x.to_xml(${tag(f)}))` : `            ET.SubElement(el, ${tag(f)}).text = _text(x)`,
        );
      else out.push(any ? `${pad}el.append(${v})` : isClass(f.type) ? `${pad}el.append(${v}.to_xml(${tag(f)}))` : `${pad}ET.SubElement(el, ${tag(f)}).text = ${text}`);
    }
    out.push('        return el', '', '');
  }
  if (xml) {
    const { name, ns } = m.element ?? { name: 'root', ns: '' };
    if (ns) out.push(`ET.register_namespace("", ${S(ns)})`, '', '');
    out.push(
      `def read(path: str) -> ${m.root}:`,
      `    return ${m.root}.from_xml(ET.parse(path).getroot())`,
      '',
      '',
      `def write(value: ${m.root}, path: str) -> None:`,
      `    tree = ET.ElementTree(value.to_xml(${S(ns ? `{${ns}}${name}` : name)}))`,
      '    ET.indent(tree)',
      '    tree.write(path, encoding="utf-8", xml_declaration=True)',
    );
  } else
    out.push(
      `def read(path: str) -> ${m.root}:`,
      '    with open(path, encoding="utf-8") as f:',
      `        return ${m.root}.from_dict(json.load(f))`,
      '',
      '',
      `def write(value: ${m.root}, path: str) -> None:`,
      '    with open(path, "w", encoding="utf-8") as f:',
      '        json.dump(value.to_dict(), f, indent=2, ensure_ascii=False)',
    );
  return `${out.join('\n')}\n`;
}

/* ---------------------------------------- Go */

function go(m: CodeModel, pack: string): string {
  const xml = m.format === 'xml';
  const prim: Record<Prim, string> = {
    string: 'string',
    int: 'int32',
    long: 'int64',
    integer: 'int64',
    decimal: 'float64',
    double: 'float64',
    bool: 'bool',
    date: 'string',
    dateTime: 'string',
    time: 'string',
    bytes: 'string',
    any: xml ? 'AnyElement' : 'any',
  };
  const type = (r: CodeRef) => ('type' in r ? r.type : prim[r.prim]);
  const out: string[] = ['// Package made from a schema.', `package ${(pack || 'schema').replace(/^.*[./]/, '').toLowerCase()}`, '', `import (`, `\t"encoding/${m.format}"`, '\t"os"', ')', ''];
  const doc = (name: string, d: string, pad: string) => lineDoc(d ? `${name}: ${d}` : '', pad, '//', '//', '');
  let any = false;
  for (const t of m.types) {
    out.push(...doc(t.name, t.doc, ''));
    if (t.values) {
      out.push(`type ${t.name} string`, '', 'const (', ...t.values.map((v) => `\t${t.name}${v.name} ${t.name} = ${S(v.value)}`), ')', '');
      continue;
    }
    out.push(`type ${t.name} struct {`);
    if (xml && t.name === m.root) out.push(`\tXMLName xml.Name \`xml:"${m.element?.ns ? `${m.element.ns} ` : ''}${m.element?.name}"\``);
    const used = new Set(['XMLName']);
    for (const f of t.fields) {
      let name = pascal(f.name);
      if (used.has(name)) name += 'Value';
      used.add(name);
      if ('prim' in f.type && f.type.prim === 'any' && xml) any = true;
      out.push(...doc(name, f.doc, '\t'));
      const maybe = !f.list && (f.optional || f.nullable);
      const kind = f.spaced && xml ? 'string' : `${f.list ? '[]' : maybe ? '*' : ''}${type(f.type)}`;
      const tail = f.optional ? ',omitempty' : '';
      const tag = !xml
        ? `json:"${f.wire}${tail}"`
        : f.kind === 'attribute'
          ? `xml:"${f.ns ? `${f.ns} ` : ''}${f.wire},attr${tail}"`
          : f.kind === 'text'
            ? 'xml:",chardata"'
            : `xml:"${f.ns ? `${f.ns} ` : ''}${f.wire}${tail}"`;
      out.push(`\t${name} ${f.kind === 'text' && !f.spaced ? type(f.type) : kind} \`${tag}\``);
    }
    out.push('}', '');
  }
  if (any) out.push('// AnyElement keeps what it holds as it was written.', 'type AnyElement struct {', '\tXMLName xml.Name', '\tInner   string `xml:",innerxml"`', '}', '');
  out.push(
    `// Read reads a ${m.root} from a file.`,
    `func Read(path string) (*${m.root}, error) {`,
    '\tdata, err := os.ReadFile(path)',
    '\tif err != nil {',
    '\t\treturn nil, err',
    '\t}',
    `\tvar v ${m.root}`,
    `\tif err := ${m.format}.Unmarshal(data, &v); err != nil {`,
    '\t\treturn nil, err',
    '\t}',
    '\treturn &v, nil',
    '}',
    '',
  );
  out.push(
    `// Write writes a ${m.root} to a file.`,
    `func Write(v *${m.root}, path string) error {`,
    `\tdata, err := ${m.format}.MarshalIndent(v, "", "  ")`,
    '\tif err != nil {',
    '\t\treturn err',
    '\t}',
    `\treturn os.WriteFile(path, ${xml ? 'append([]byte(xml.Header), data...)' : 'data'}, 0o644)`,
    '}',
  );
  return `${out.join('\n')}\n`;
}

/* ------------------------------------ Kotlin */

const KT_WORDS = new Set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'.split(' '));

function kotlin(m: CodeModel, pack: string): string {
  const xml = m.format === 'xml';
  const prim: Record<Prim, string> = {
    string: 'String',
    int: 'Int',
    long: 'Long',
    integer: xml ? 'java.math.BigInteger' : 'Long',
    decimal: xml ? 'java.math.BigDecimal' : 'Double',
    double: 'Double',
    bool: 'Boolean',
    date: 'String',
    dateTime: 'String',
    time: 'String',
    bytes: 'String',
    any: xml ? 'Any' : 'JsonElement',
  };
  const type = (r: CodeRef) => ('type' in r ? r.type : prim[r.prim]);
  const id = (n: string) => (KT_WORDS.has(n) ? `\`${n}\`` : n);
  const out: string[] = [];
  if (pack) out.push(`package ${pack}`, '');
  if (xml)
    out.push(
      'import com.fasterxml.jackson.annotation.JsonProperty',
      'import com.fasterxml.jackson.dataformat.xml.XmlMapper',
      'import com.fasterxml.jackson.dataformat.xml.annotation.*',
      'import com.fasterxml.jackson.module.kotlin.readValue',
      'import com.fasterxml.jackson.module.kotlin.registerKotlinModule',
      'import java.io.File',
      '',
    );
  else out.push('import java.io.File', 'import kotlinx.serialization.*', 'import kotlinx.serialization.json.*', '');
  for (const t of m.types) {
    out.push(...jdoc(t.doc, ''));
    if (t.values) {
      if (!xml) out.push('@Serializable');
      out.push(
        `enum class ${t.name}(val value: String) {`,
        t.values.map((v) => `    @${xml ? 'JsonProperty' : 'SerialName'}(${S(v.value)}) ${snake(v.name).toUpperCase()}(${S(v.value)})`).join(',\n'),
        '}',
        '',
      );
      continue;
    }
    if (!xml) out.push('@Serializable');
    else if (t.name === m.root) out.push(`@JacksonXmlRootElement(localName = ${S(m.element?.name)}${m.element?.ns ? `, namespace = ${S(m.element.ns)}` : ''})`);
    if (!t.fields.length) {
      out.push(`class ${t.name}`, '');
      continue;
    }
    out.push(`data class ${t.name}(`);
    for (const f of t.fields) {
      out.push(...jdoc(f.doc, '    '));
      const list = f.list && !(xml && f.spaced);
      const maybe = !list && (f.optional || f.nullable);
      const kind = list ? `List<${type(f.type)}>` : f.spaced ? 'String' : type(f.type);
      const ns = f.ns ? `, namespace = ${S(f.ns)}` : '';
      if (!xml) out.push(`    @SerialName(${S(f.wire)})`);
      else if (f.kind === 'text') out.push('    @field:JacksonXmlText');
      else {
        out.push(`    @field:JacksonXmlProperty(localName = ${S(f.wire)}${ns}${f.kind === 'attribute' ? ', isAttribute = true' : ''})`);
        if (list) out.push('    @field:JacksonXmlElementWrapper(useWrapping = false)');
      }
      out.push(`    val ${id(f.name)}: ${kind}${maybe ? '?' : ''}${list ? ' = emptyList()' : maybe ? ' = null' : ''},`);
    }
    out.push(')', '');
  }
  if (xml)
    out.push(
      'private val mapper = XmlMapper().registerKotlinModule()',
      '',
      `fun read(file: File): ${m.root} = mapper.readValue(file)`,
      '',
      `fun write(value: ${m.root}, file: File) = mapper.writerWithDefaultPrettyPrinter().writeValue(file, value)`,
    );
  else
    out.push(
      'private val format = Json { prettyPrint = true; explicitNulls = false }',
      '',
      `fun read(file: File): ${m.root} = format.decodeFromString(file.readText())`,
      '',
      `fun write(value: ${m.root}, file: File) = file.writeText(format.encodeToString(value))`,
    );
  return `${out.join('\n')}\n`;
}

/* -------------------------------------- Rust */

const RS_WORDS = new Set(
  'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while abstract become box do final macro override priv try typeof unsized virtual yield'.split(
    ' ',
  ),
);

function rust(m: CodeModel): string {
  const xml = m.format === 'xml';
  const prim: Record<Prim, string> = {
    string: 'String',
    int: 'i32',
    long: 'i64',
    integer: 'i64',
    decimal: 'f64',
    double: 'f64',
    bool: 'bool',
    date: 'String',
    dateTime: 'String',
    time: 'String',
    bytes: 'String',
    any: xml ? 'serde::de::IgnoredAny' : 'serde_json::Value',
  };
  const out: string[] = ['//! Made from a schema.', '', 'use serde::{Deserialize, Serialize};', ''];
  // A type that holds itself needs a Box.
  const holds = new Map(m.types.map((t) => [t.name, t.fields.filter((f) => !f.list && 'type' in f.type).map((f) => (f.type as { type: string }).type)]));
  const loops = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (holds.get(from) ?? []).some((n) => loops(n, to, seen));
  };
  for (const t of m.types) {
    out.push(...lineDoc(t.doc, '', '///', '///', ''));
    if (t.values) {
      out.push(
        '#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]',
        `pub enum ${t.name} {`,
        ...t.values.flatMap((v) => [`    #[serde(rename = ${S(v.value)})]`, `    ${v.name},`]),
        '}',
        '',
      );
      continue;
    }
    out.push('#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]');
    if (xml && t.name === m.root) out.push(`#[serde(rename = ${S(m.element?.name)})]`);
    out.push(`pub struct ${t.name} {`);
    if (xml && t.name === m.root && m.element?.ns) out.push(`    #[serde(rename = "@xmlns", default)]`, '    pub xmlns: String,');
    for (const f of t.fields) {
      let kind = 'type' in f.type ? f.type.type : prim[f.type.prim];
      if (xml && 'prim' in f.type && f.type.prim === 'any') continue;
      if ('type' in f.type && !f.list && loops(f.type.type, t.name)) kind = `Box<${kind}>`;
      const list = f.list && !(xml && f.spaced);
      const maybe = !list && (f.optional || f.nullable);
      if (f.spaced && xml) kind = 'String';
      const wire = !xml ? f.wire : f.kind === 'attribute' ? `@${f.wire}` : f.kind === 'text' ? '$text' : f.wire;
      const extra = list ? ', default' : maybe ? ', default, skip_serializing_if = "Option::is_none"' : '';
      const name = snake(f.name);
      out.push(
        ...lineDoc(f.doc, '    ', '///', '///', ''),
        `    #[serde(rename = ${S(wire)}${extra})]`,
        `    pub ${RS_WORDS.has(name) ? (name === 'self' || name === 'super' || name === 'crate' ? `${name}_` : `r#${name}`) : name}: ${list ? `Vec<${kind}>` : maybe ? `Option<${kind}>` : kind},`,
      );
    }
    out.push('}', '');
  }
  const crate = xml ? 'quick_xml' : 'serde_json';
  out.push(
    `pub fn read(path: &std::path::Path) -> Result<${m.root}, Box<dyn std::error::Error>> {`,
    xml ? '    Ok(quick_xml::de::from_str(&std::fs::read_to_string(path)?)?)' : '    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)',
    '}',
    '',
    `pub fn write(value: &${m.root}, path: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {`,
    `    std::fs::write(path, ${crate === 'quick_xml' ? 'quick_xml::se::to_string(value)?' : 'serde_json::to_string_pretty(value)?'})?;`,
    '    Ok(())',
    '}',
  );
  return `${out.join('\n')}\n`;
}

export const LANGUAGES: CodeLanguage[] = [
  { id: 'typescript', name: 'TypeScript', extension: 'ts', syntax: 'typescript', needs: () => 'Nothing else.', write: typescript },
  { id: 'python', name: 'Python', extension: 'py', syntax: 'python', needs: () => 'Python 3.9 or newer, nothing else.', write: python },
  {
    id: 'java',
    name: 'Java',
    extension: 'java',
    syntax: 'cpp',
    needs: (f) => (f === 'xml' ? 'Java 11 or newer with jakarta.xml.bind-api and jaxb-runtime 4.' : 'Java 11 or newer with jackson-databind and jackson-datatype-jsr310.'),
    write: java,
  },
  { id: 'csharp', name: 'C#', extension: 'cs', syntax: 'cpp', needs: (f) => (f === 'xml' ? '.NET 6 or newer, nothing else.' : '.NET 9 or newer, nothing else.'), write: csharp },
  { id: 'go', name: 'Go', extension: 'go', syntax: 'cpp', needs: () => 'Go 1.18 or newer, nothing else.', write: go },
  {
    id: 'kotlin',
    name: 'Kotlin',
    extension: 'kt',
    syntax: 'cpp',
    needs: (f) => (f === 'xml' ? 'jackson-dataformat-xml and jackson-module-kotlin.' : 'kotlinx-serialization-json and its compiler plugin.'),
    write: kotlin,
  },
  { id: 'rust', name: 'Rust', extension: 'rs', syntax: 'cpp', needs: (f) => (f === 'xml' ? 'serde (derive) and quick-xml (serialize).' : 'serde (derive) and serde_json.'), write: rust },
];
