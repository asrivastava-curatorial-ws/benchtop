/**
 * XSD 1.0/1.1 schemas read into a model: elements, types, content models and facets, over every
 * file a schema includes or imports. Each part remembers its place in the source, so the diagram,
 * the documentation and the property panel can change the text itself.
 */
import { ToolError } from '../errors';
import { attrsOf, isElement, type Place, type ReadXml, readXml, scopeOf, stringValue, type XElement, type XNode } from './dom';

export const XSD_NS = 'http://www.w3.org/2001/XMLSchema';

export interface TextFile {
  name: string;
  text: string;
}
export interface Where extends Place {
  file: string;
}

export interface Facets {
  enumeration?: { value: string; doc: string }[];
  pattern?: string[];
  length?: number;
  minLength?: number;
  maxLength?: number;
  minInclusive?: string;
  maxInclusive?: string;
  minExclusive?: string;
  maxExclusive?: string;
  totalDigits?: number;
  fractionDigits?: number;
  whiteSpace?: string;
}

export interface SimpleType {
  kind: 'simple';
  name: string;
  ns: string;
  variety: 'atomic' | 'list' | 'union';
  /** The built-in type it rests on, such as "decimal". */
  base: string;
  /** The named type it was made from. */
  from: string;
  facets: Facets;
  item?: SimpleType;
  members?: SimpleType[];
  doc: string;
  el?: XElement;
}

export interface AttributeUse {
  kind: 'attribute';
  name: string;
  ns: string;
  type: SimpleType;
  typeName: string;
  required: boolean;
  fixed?: string;
  default?: string;
  doc: string;
  el: XElement;
}

export interface ElementDecl {
  kind: 'element';
  name: string;
  ns: string;
  type: () => SimpleType | ComplexType;
  /** The name of its type as written, or '' for one written in place. */
  typeName: string;
  nillable: boolean;
  abstract: boolean;
  default?: string;
  fixed?: string;
  doc: string;
  /** Where it is declared. */
  el: XElement;
  /** Where it is used, when that is a reference. */
  ref?: XElement;
  global: boolean;
}

export interface Group {
  kind: 'sequence' | 'choice' | 'all';
  items: Particle[];
  /** Set for a named xs:group. */
  name?: string;
  el: XElement;
}
export interface Any {
  kind: 'any';
  ns: string;
  process: string;
  el: XElement;
}
export interface Particle {
  min: number;
  max: number;
  term: ElementDecl | Group | Any;
  /** The element in the schema that carries minOccurs and maxOccurs. */
  el: XElement;
}

export interface ComplexType {
  kind: 'complex';
  name: string;
  ns: string;
  mixed: boolean;
  abstract: boolean;
  content: Particle | null;
  /** The text's type, for elements with attributes and text only. */
  text?: SimpleType;
  attributes: AttributeUse[];
  anyAttribute: boolean;
  base: string;
  derivation?: 'extension' | 'restriction';
  doc: string;
  el?: XElement;
}

export type SchemaType = SimpleType | ComplexType;

export const BUILT_IN =
  'string boolean decimal float double duration dateTime time date gYearMonth gYear gMonthDay gDay gMonth hexBinary base64Binary anyURI QName NOTATION normalizedString token language NMTOKEN NMTOKENS Name NCName ID IDREF IDREFS ENTITY ENTITIES integer nonPositiveInteger negativeInteger long int short byte nonNegativeInteger unsignedLong unsignedInt unsignedShort unsignedByte positiveInteger anySimpleType anyAtomicType anyType dateTimeStamp yearMonthDuration dayTimeDuration'.split(
    ' ',
  );
const LISTS: Record<string, string> = { NMTOKENS: 'NMTOKEN', IDREFS: 'IDREF', ENTITIES: 'ENTITY' };

const FACET_NAMES = ['length', 'minLength', 'maxLength', 'minInclusive', 'maxInclusive', 'minExclusive', 'maxExclusive', 'totalDigits', 'fractionDigits', 'whiteSpace'] as const;

export const isXsd = (n: XNode | null | undefined, name?: string): n is XElement => isElement(n) && n.namespaceURI === XSD_NS && (name === undefined || n.localName === name);
export const xsdKids = (el: XElement, name?: string): XElement[] => el.childNodes.filter((n): n is XElement => isXsd(n, name));

/** The text of xs:annotation/xs:documentation, with its layout tidied. */
export function docOf(el: XElement): string {
  const note = xsdKids(el, 'annotation')[0];
  if (!note) return '';
  return xsdKids(note, 'documentation')
    .map((d) =>
      stringValue(d)
        .split('\n')
        .map((l) => l.trim())
        .join('\n')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n');
}

const builtIn = (name: string): SimpleType => ({
  kind: 'simple',
  name,
  ns: XSD_NS,
  variety: LISTS[name] ? 'list' : 'atomic',
  base: LISTS[name] ?? name,
  from: '',
  facets: {},
  item: LISTS[name] ? builtIn(LISTS[name]) : undefined,
  doc: '',
});

const ANY_TYPE: ComplexType = { kind: 'complex', name: 'anyType', ns: XSD_NS, mixed: true, abstract: false, content: null, attributes: [], anyAttribute: true, base: '', doc: '' };

/** The file a schemaLocation speaks of, among those at hand: by its whole path, else by its last part. */
export function findFile(files: readonly TextFile[], href: string): TextFile | undefined {
  const clean = decodeURIComponent(href.replace(/[?#].*$/, '')).replace(/^\.\//, '');
  const last = (p: string) => p.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return files.find((f) => f.name === clean) ?? files.find((f) => last(f.name) === last(clean));
}

/** The target namespace a schema's text declares, without reading all of it. */
const targetOf = (text: string): string | null => /<(?:[\w.-]+:)?schema\b[^>]*?\btargetNamespace\s*=\s*["']([^"']*)["']/.exec(text)?.[1] ?? null;

interface Loaded {
  file: string;
  read: ReadXml;
  root: XElement;
  /** The target namespace, which included files without one take over. */
  target: string;
}

export class Schema {
  readonly files: Loaded[] = [];
  readonly main: Loaded;
  readonly problems: { message: string; file: string; offset?: number }[] = [];
  private readonly fileOf = new Map<XNode, Loaded>();
  private readonly globals: Record<'element' | 'type' | 'group' | 'attributeGroup' | 'attribute', Map<string, XElement>> = {
    element: new Map(),
    type: new Map(),
    group: new Map(),
    attributeGroup: new Map(),
    attribute: new Map(),
  };
  private readonly types = new WeakMap<XElement, SchemaType>();
  private readonly elements = new WeakMap<XElement, ElementDecl>();
  private readonly members = new Map<string, XElement[]>();

  constructor(sources: readonly TextFile[], main: string) {
    const first = sources.find((f) => f.name === main) ?? sources[0];
    if (!first) throw new ToolError('Choose a schema first.');
    this.main = this.load(first, sources, null);
  }

  private load(file: TextFile, sources: readonly TextFile[], target: string | null): Loaded {
    const read = readXml(file.text);
    const root = read.doc.documentElement as XElement;
    if (!(isXsd(root, 'schema') as boolean)) throw new ToolError(`${file.name} is not an XML Schema: its root is <${root.nodeName}>.`);
    const loaded: Loaded = { file: file.name, read, root, target: root.getAttribute('targetNamespace') ?? target ?? '' };
    this.files.push(loaded);
    this.fileOf.set(root, loaded);
    for (const el of xsdKids(root)) {
      if (el.localName === 'include' || el.localName === 'redefine' || el.localName === 'override' || el.localName === 'import') {
        const href = el.getAttribute('schemaLocation');
        const uri = el.getAttribute('namespace') ?? '';
        const byName = !href && el.localName === 'import' ? sources.find((f) => targetOf(f.text) === uri && f.name !== file.name) : undefined;
        if (!href && el.localName === 'import' && !byName) {
          if (uri !== 'http://www.w3.org/XML/1998/namespace')
            this.problems.push({ message: `The import of ${uri || 'a namespace'} names no file, so its parts are unknown here.`, file: file.name, offset: read.at.get(el)?.start });
          continue;
        }
        const found = href ? findFile(sources, href) : byName;
        if (!found) this.problems.push({ message: `"${href ?? ''}" is not among the files here; add it to read the whole schema.`, file: file.name, offset: read.at.get(el)?.start });
        else if (!this.files.some((l) => l.file === found.name)) this.load(found, sources, el.localName === 'import' ? null : loaded.target);
        if (el.localName === 'redefine' || el.localName === 'override') for (const inner of xsdKids(el)) this.declare(inner, loaded, true);
        continue;
      }
      this.declare(el, loaded);
    }
    return loaded;
  }

  private declare(el: XElement, file: Loaded, over = false): void {
    const name = el.getAttribute('name');
    if (!name) return;
    const kind = el.localName === 'complexType' || el.localName === 'simpleType' ? 'type' : el.localName;
    if (kind !== 'element' && kind !== 'type' && kind !== 'group' && kind !== 'attributeGroup' && kind !== 'attribute') return;
    const key = `{${file.target}}${name}`;
    if (over || !this.globals[kind].has(key)) this.globals[kind].set(key, el);
    if (kind === 'element') {
      const head = el.getAttribute('substitutionGroup');
      for (const h of head ? head.trim().split(/\s+/) : []) {
        const of = this.resolve(h, el);
        this.members.set(of, [...(this.members.get(of) ?? []), el]);
      }
    }
  }

  private loadedOf(el: XElement): Loaded {
    let n: XNode = el;
    while (n.parentNode && !this.fileOf.has(n)) n = n.parentNode;
    return this.fileOf.get(n) ?? this.main;
  }
  /** Where a node stands: its file and its range there. */
  where(el: XNode): Where | undefined {
    const file = this.loadedOf(el as XElement);
    const place = file.read.at.get(el);
    return place && { file: file.file, ...place };
  }
  /** A name such as "tns:Book" with its namespace in place of the prefix. */
  resolve(name: string, at: XElement): string {
    const [prefix, local] = name.includes(':') ? name.split(':') : ['', name];
    const uri = scopeOf(at).get(prefix);
    if (prefix && uri === undefined) this.problems.push({ message: `The prefix "${prefix}" is not declared.`, file: this.loadedOf(at).file, offset: this.where(at)?.start });
    // An included file without a target namespace speaks of its includer's.
    return `{${uri ?? this.loadedOf(at).target}}${local}`;
  }

  /* ---------------------------------------------------------------- types -- */

  private typeByName(name: string, at: XElement): SchemaType {
    const key = this.resolve(name, at);
    if (key.startsWith(`{${XSD_NS}}`)) {
      const local = key.slice(XSD_NS.length + 2);
      if (local === 'anyType') return ANY_TYPE;
      if (!BUILT_IN.includes(local)) this.problem(`There is no built-in type xs:${local}.`, at);
      return builtIn(local);
    }
    const el = this.globals.type.get(key);
    if (!el) {
      this.problem(`There is no type "${name}".`, at);
      return builtIn('string');
    }
    return this.typeOf(el);
  }
  private problem(message: string, el: XElement): void {
    const where = this.where(el);
    if (!this.problems.some((p) => p.message === message && p.offset === where?.start)) this.problems.push({ message, file: where?.file ?? this.main.file, offset: where?.start });
  }

  typeOf(el: XElement): SchemaType {
    const have = this.types.get(el);
    if (have) return have;
    if (el.localName === 'simpleType') {
      const made: SimpleType = { ...builtIn('string'), name: el.getAttribute('name') ?? '', ns: this.loadedOf(el).target, el, doc: docOf(el) };
      this.types.set(el, made);
      this.readSimple(el, made);
      return made;
    }
    const made: ComplexType = {
      kind: 'complex',
      name: el.getAttribute('name') ?? '',
      ns: this.loadedOf(el).target,
      mixed: el.getAttribute('mixed') === 'true',
      abstract: el.getAttribute('abstract') === 'true',
      content: null,
      attributes: [],
      anyAttribute: false,
      base: '',
      doc: docOf(el),
      el,
    };
    this.types.set(el, made);
    this.readComplex(el, made);
    return made;
  }

  private readSimple(el: XElement, into: SimpleType): void {
    const restriction = xsdKids(el, 'restriction')[0];
    const list = xsdKids(el, 'list')[0];
    const union = xsdKids(el, 'union')[0];
    const simple = (t: SchemaType): SimpleType => (t.kind === 'simple' ? t : (t.text ?? builtIn('string')));
    if (restriction) {
      const inner = xsdKids(restriction, 'simpleType')[0];
      const name = restriction.getAttribute('base');
      const base = simple(inner ? this.typeOf(inner) : name ? this.typeByName(name, restriction) : builtIn('string'));
      Object.assign(into, { variety: base.variety, base: base.base, from: name ?? '', item: base.item, members: base.members, facets: this.facets(restriction, base.facets) });
    } else if (list) {
      const name = list.getAttribute('itemType');
      const inner = xsdKids(list, 'simpleType')[0];
      const item = simple(inner ? this.typeOf(inner) : name ? this.typeByName(name, list) : builtIn('string'));
      Object.assign(into, { variety: 'list', base: item.base, from: name ?? '', item, facets: {} });
    } else if (union) {
      const names = (union.getAttribute('memberTypes') ?? '').trim().split(/\s+/).filter(Boolean);
      const members = [...names.map((n) => simple(this.typeByName(n, union))), ...xsdKids(union, 'simpleType').map((t) => simple(this.typeOf(t)))];
      Object.assign(into, { variety: 'union', base: members[0]?.base ?? 'string', from: names.join(' '), members, facets: {} });
    } else this.problem('An xs:simpleType needs xs:restriction, xs:list or xs:union.', el);
  }

  private facets(el: XElement, base: Facets): Facets {
    const out: Facets = { ...base };
    const values = xsdKids(el, 'enumeration');
    if (values.length) out.enumeration = values.map((v) => ({ value: v.getAttribute('value') ?? '', doc: docOf(v) }));
    const patterns = xsdKids(el, 'pattern');
    if (patterns.length) out.pattern = patterns.map((p) => p.getAttribute('value') ?? '');
    for (const name of FACET_NAMES) {
      const v = xsdKids(el, name)[0]?.getAttribute('value');
      if (v === null || v === undefined) continue;
      if (/length|digits/i.test(name)) (out as Record<string, unknown>)[name] = Number(v);
      else (out as Record<string, unknown>)[name] = v;
    }
    return out;
  }

  private readComplex(el: XElement, into: ComplexType): void {
    const simple = xsdKids(el, 'simpleContent')[0];
    const complex = xsdKids(el, 'complexContent')[0];
    if (complex?.getAttribute('mixed') === 'true') into.mixed = true;
    const from = simple ?? complex;
    const derived = from && (xsdKids(from, 'extension')[0] ?? xsdKids(from, 'restriction')[0]);
    if (!derived) {
      into.content = this.contentOf(el);
      this.attributes(el, into);
      return;
    }
    const name = derived.getAttribute('base') ?? '';
    into.base = name;
    into.derivation = derived.localName as 'extension' | 'restriction';
    const base = name ? this.typeByName(name, derived) : ANY_TYPE;
    const content = this.contentOf(derived);
    if (simple) {
      const text = base.kind === 'simple' ? base : (base.text ?? builtIn('string'));
      into.text = derived.localName === 'restriction' ? { ...text, facets: this.facets(derived, text.facets) } : text;
      if (base.kind === 'complex') into.attributes.push(...base.attributes);
    } else if (base.kind === 'complex' && base.name !== 'anyType') {
      if (base.mixed) into.mixed = true;
      if (derived.localName === 'extension') {
        into.content = !base.content ? content : !content ? base.content : { min: 1, max: 1, el: derived, term: { kind: 'sequence', items: [base.content, content], el: derived } };
      } else into.content = content;
      into.attributes.push(...base.attributes);
      into.anyAttribute = base.anyAttribute;
    } else into.content = content;
    this.attributes(derived, into);
  }

  private attributes(el: XElement, into: ComplexType, depth = 0): void {
    for (const a of xsdKids(el)) {
      if (a.localName === 'anyAttribute') into.anyAttribute = true;
      else if (a.localName === 'attributeGroup') {
        const ref = a.getAttribute('ref');
        const group = ref ? this.globals.attributeGroup.get(this.resolve(ref, a)) : undefined;
        if (!group) this.problem(`There is no attribute group "${ref}".`, a);
        else if (depth < 30) this.attributes(group, into, depth + 1);
      } else if (a.localName === 'attribute') {
        const use = this.attributeUse(a);
        const at = into.attributes.findIndex((o) => o.name === use.name && o.ns === use.ns);
        if (a.getAttribute('use') === 'prohibited') {
          if (at >= 0) into.attributes.splice(at, 1);
        } else if (at >= 0) into.attributes[at] = use;
        else into.attributes.push(use);
      }
    }
  }
  private attributeUse(a: XElement): AttributeUse {
    const ref = a.getAttribute('ref');
    const key = ref ? this.resolve(ref, a) : '';
    const decl = ref ? this.globals.attribute.get(key) : a;
    const file = this.loadedOf(decl ?? a);
    if (ref && !decl && !key.startsWith('{http://www.w3.org/XML/1998/namespace}')) this.problem(`There is no attribute "${ref}".`, a);
    const from = decl ?? a;
    const inner = xsdKids(from, 'simpleType')[0];
    const typeName = from.getAttribute('type') ?? '';
    const type = inner ? this.typeOf(inner) : typeName ? this.typeByName(typeName, from) : builtIn('string');
    const qualified = ref !== null || (a.getAttribute('form') ?? file.root.getAttribute('attributeFormDefault')) === 'qualified';
    return {
      kind: 'attribute',
      name: ref ? key.replace(/^.*\}/, '') : (a.getAttribute('name') ?? ''),
      ns: ref ? key.slice(1, key.indexOf('}')) : qualified ? file.target : '',
      type: type.kind === 'simple' ? type : builtIn('string'),
      typeName: typeName || (inner ? '' : 'xs:string'),
      required: a.getAttribute('use') === 'required',
      fixed: a.getAttribute('fixed') ?? from.getAttribute('fixed') ?? undefined,
      default: a.getAttribute('default') ?? from.getAttribute('default') ?? undefined,
      doc: docOf(a) || docOf(from),
      el: a,
    };
  }

  private contentOf(el: XElement): Particle | null {
    const first = xsdKids(el).find((c) => ['sequence', 'choice', 'all', 'group'].includes(c.localName));
    return first ? this.particle(first) : null;
  }

  private particle(el: XElement, depth = 0): Particle | null {
    const min = Number(el.getAttribute('minOccurs') ?? 1);
    const most = el.getAttribute('maxOccurs');
    const max = most === 'unbounded' ? Number.POSITIVE_INFINITY : Number(most ?? 1);
    if (el.localName === 'element') return { min, max, el, term: this.elementOf(el) };
    if (el.localName === 'any') return { min, max, el, term: { kind: 'any', ns: el.getAttribute('namespace') ?? '##any', process: el.getAttribute('processContents') ?? 'strict', el } };
    if (el.localName === 'group') {
      const ref = el.getAttribute('ref');
      const def = ref ? this.globals.group.get(this.resolve(ref, el)) : undefined;
      if (!def) {
        this.problem(`There is no group "${ref}".`, el);
        return null;
      }
      const inner = xsdKids(def).find((c) => ['sequence', 'choice', 'all'].includes(c.localName));
      if (!inner || depth > 30) return null;
      const made = this.particle(inner, depth + 1);
      return made && { min, max, el, term: { ...(made.term as Group), name: def.getAttribute('name') ?? '' } };
    }
    if (el.localName !== 'sequence' && el.localName !== 'choice' && el.localName !== 'all') return null;
    return {
      min,
      max,
      el,
      term: {
        kind: el.localName,
        el,
        items: xsdKids(el)
          .map((c) => this.particle(c, depth))
          .filter((p): p is Particle => p !== null),
      },
    };
  }

  /* ------------------------------------------------------------- elements -- */

  elementOf(el: XElement): ElementDecl {
    const have = this.elements.get(el);
    if (have) return have;
    const ref = el.getAttribute('ref');
    if (ref) {
      const decl = this.globals.element.get(this.resolve(ref, el));
      if (decl) {
        const made = { ...this.elementOf(decl), ref: el };
        this.elements.set(el, made);
        return made;
      }
      this.problem(`There is no element "${ref}".`, el);
    }
    const file = this.loadedOf(el);
    const global = isXsd(el.parentNode, 'schema') || isXsd(el.parentNode, 'redefine') || isXsd(el.parentNode, 'override');
    const qualified = global || (el.getAttribute('form') ?? file.root.getAttribute('elementFormDefault')) === 'qualified';
    const typeName = el.getAttribute('type') ?? '';
    const inner = xsdKids(el, 'complexType')[0] ?? xsdKids(el, 'simpleType')[0];
    const head = el.getAttribute('substitutionGroup');
    let type: SchemaType | null = null;
    const made: ElementDecl = {
      kind: 'element',
      name: el.getAttribute('name') ?? ref?.replace(/^.*:/, '') ?? '',
      ns: qualified ? file.target : '',
      typeName,
      type: () => {
        type ??= inner ? this.typeOf(inner) : typeName ? this.typeByName(typeName, el) : this.headType(head, el);
        return type;
      },
      nillable: el.getAttribute('nillable') === 'true',
      abstract: el.getAttribute('abstract') === 'true',
      default: el.getAttribute('default') ?? undefined,
      fixed: el.getAttribute('fixed') ?? undefined,
      doc: docOf(el),
      el,
      global,
    };
    this.elements.set(el, made);
    return made;
  }
  private headType(head: string | null, el: XElement): SchemaType {
    const of = head ? this.globals.element.get(this.resolve(head.trim().split(/\s+/)[0], el)) : undefined;
    return of ? this.elementOf(of).type() : ANY_TYPE;
  }

  /** Elements that may stand where this one is named (its substitution group). */
  substitutes(e: ElementDecl): ElementDecl[] {
    return (this.members.get(`{${e.ns}}${e.name}`) ?? []).flatMap((el) => {
      const m = this.elementOf(el);
      return [m, ...this.substitutes(m)];
    });
  }

  globalElement(ns: string, name: string): ElementDecl | undefined {
    const el = this.globals.element.get(`{${ns}}${name}`);
    return el && this.elementOf(el);
  }
  globalType(ns: string, name: string): SchemaType | undefined {
    const el = this.globals.type.get(`{${ns}}${name}`);
    return el && this.typeOf(el);
  }
  /** Global parts in the order written, from every file. */
  list(kind: 'element' | 'type' | 'group' | 'attributeGroup' | 'attribute'): XElement[] {
    return [...this.globals[kind].values()];
  }
  topElements(): ElementDecl[] {
    return this.list('element').map((el) => this.elementOf(el));
  }
  /** Elements no other element refers to: the likely roots. */
  roots(): ElementDecl[] {
    const used = new Set<string>();
    for (const f of this.files) {
      const walk = (n: XNode) => {
        if (isXsd(n, 'element') && n.getAttribute('ref')) used.add(this.resolve(n.getAttribute('ref') ?? '', n));
        n.childNodes.forEach(walk);
      };
      walk(f.root);
    }
    const all = this.topElements().filter((e) => !e.abstract);
    const free = all.filter((e) => !used.has(`{${e.ns}}${e.name}`));
    return free.length ? free : all;
  }

  /** The declaration for an element in a document, from its chain of ancestors (outermost first). */
  declarationOf(chain: readonly { ns: string; name: string; type?: string }[]): ElementDecl | undefined {
    let at = this.globalElement(chain[0]?.ns ?? '', chain[0]?.name ?? '');
    for (const step of chain.slice(1)) {
      if (!at) return undefined;
      const t = at.type();
      at = t.kind === 'complex' && t.content ? this.childNamed(t.content, step.ns, step.name) : undefined;
    }
    return at;
  }
  private childNamed(p: Particle, ns: string, name: string): ElementDecl | undefined {
    if (p.term.kind === 'element') {
      if (p.term.name === name && p.term.ns === ns) return p.term;
      return this.substitutes(p.term).find((s) => s.name === name && s.ns === ns);
    }
    if (p.term.kind === 'any') return this.globalElement(ns, name);
    for (const i of p.term.items) {
      const found = this.childNamed(i, ns, name);
      if (found) return found;
    }
    return undefined;
  }
}

/** Every element a content model can hold, in order. */
export function elementsIn(p: Particle | null): { decl: ElementDecl; particle: Particle }[] {
  if (!p) return [];
  if (p.term.kind === 'element') return [{ decl: p.term, particle: p }];
  if (p.term.kind === 'any') return [];
  return p.term.items.flatMap(elementsIn);
}

export const occurs = (p: { min: number; max: number }): string => {
  if (p.min === 1 && p.max === 1) return '';
  const max = Number.isFinite(p.max) ? String(p.max) : '∞';
  return p.min === p.max ? max : `${p.min}..${max}`;
};

/** A type's name for people: xs:string, Book, or what an unnamed one rests on. */
export function typeLabel(t: SchemaType): string {
  if (t.ns === XSD_NS && t.name) return `xs:${t.name}`;
  if (t.name) return t.name;
  if (t.kind === 'complex') return t.text ? typeLabel(t.text) : t.base || '';
  if (t.variety === 'list') return `list of ${typeLabel(t.item ?? t)}`;
  if (t.variety === 'union') return (t.members ?? []).map(typeLabel).join(' or ');
  return t.from || `xs:${t.base}`;
}

/** Facets in words: "1 to 10", "matches \d+", "one of a, b". */
export function facetText(f: Facets): string[] {
  const out: string[] = [];
  if (f.enumeration) out.push(`one of ${f.enumeration.map((e) => e.value).join(', ')}`);
  if (f.length !== undefined) out.push(`${f.length} characters`);
  if (f.minLength !== undefined || f.maxLength !== undefined) out.push(`${f.minLength ?? 0} to ${f.maxLength ?? 'any number of'} characters`);
  const low = f.minInclusive !== undefined ? `at least ${f.minInclusive}` : f.minExclusive !== undefined ? `more than ${f.minExclusive}` : '';
  const high = f.maxInclusive !== undefined ? `at most ${f.maxInclusive}` : f.maxExclusive !== undefined ? `less than ${f.maxExclusive}` : '';
  if (low || high) out.push([low, high].filter(Boolean).join(', '));
  if (f.totalDigits !== undefined) out.push(`up to ${f.totalDigits} digits`);
  if (f.fractionDigits !== undefined) out.push(`up to ${f.fractionDigits} decimals`);
  for (const p of f.pattern ?? []) out.push(`matches ${p}`);
  return out;
}

export const attributeNames = (el: XElement): string[] => attrsOf(el).map((a) => a.name);
