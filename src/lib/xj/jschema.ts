/**
 * JSON Schema (draft 4 to 2020-12) read into nodes the diagram, documentation, samples and code
 * generator share. References are followed when asked for, so schemas that refer to themselves
 * are fine. Every node knows its path in its file, so edits change the text in place.
 */
import { findNodeAtLocation, type JSONPath, type Node as JsonNode, type ParseError, parseTree, printParseErrorCode } from 'jsonc-parser';
import { lineColumn, ToolError } from '../errors';
import type { TextFile } from './xsd';
import { findFile } from './xsd';

export interface JRef {
  name: string;
  target: JSchema | null;
}
export interface JProperty {
  name: string;
  required: boolean;
  schema: JSchema;
  /** Set for patternProperties: the name is a pattern. */
  pattern?: boolean;
}

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads JSON with places, and says plainly where a mistake is. */
export function readJson(text: string, name = 'The file'): { value: unknown; tree: JsonNode } {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: false, disallowComments: true });
  if (errors.length || !tree) {
    const at = errors[0]?.offset ?? 0;
    const { line, column } = lineColumn(text, at);
    const said = (errors[0] ? printParseErrorCode(errors[0].error) : 'ValueExpected').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    throw new ToolError(`${name} is not valid JSON: ${said} (line ${line}, column ${column}).`, { line, column });
  }
  return { value: plainValue(tree), tree };
}
/** The value of a tree node, keeping "__proto__" an ordinary key. */
export function plainValue(n: JsonNode): unknown {
  if (n.type === 'array') return (n.children ?? []).map(plainValue);
  if (n.type === 'object') {
    const out: Raw = {};
    for (const p of n.children ?? [])
      if (p.children?.[1]) Object.defineProperty(out, String(p.children[0].value), { value: plainValue(p.children[1]), enumerable: true, configurable: true, writable: true });
    return out;
  }
  return n.value;
}

export class JsonSchemas {
  private readonly read = new Map<string, { value: unknown; tree: JsonNode; text: string }>();
  private readonly nodes = new Map<string, JSchema>();
  readonly problems: { message: string; file: string; path: JSONPath }[] = [];
  readonly root: JSchema;

  constructor(
    private readonly files: readonly TextFile[],
    readonly main: string,
  ) {
    this.root = this.at(main, []);
  }

  file(name: string): { value: unknown; tree: JsonNode; text: string } {
    let got = this.read.get(name);
    if (!got) {
      const file = this.files.find((f) => f.name === name);
      if (!file) throw new ToolError(`"${name}" is not among the files here.`);
      got = { ...readJson(file.text, file.name), text: file.text };
      this.read.set(name, got);
    }
    return got;
  }

  at(file: string, path: JSONPath): JSchema {
    const key = `${file}#${JSON.stringify(path)}`;
    let node = this.nodes.get(key);
    if (!node) {
      let raw = this.file(file).value;
      for (const p of path) raw = isObject(raw) || Array.isArray(raw) ? (raw as Raw)[p as string] : undefined;
      node = new JSchema(this, file, path, isObject(raw) ? raw : raw === false ? { not: {} } : {});
      this.nodes.set(key, node);
    }
    return node;
  }

  /** Follows a $ref from the file it stands in. */
  follow(ref: string, from: JSchema): JSchema | null {
    const hash = ref.indexOf('#');
    const address = hash < 0 ? ref : ref.slice(0, hash);
    const fragment = decodeURIComponent(hash < 0 ? '' : ref.slice(hash + 1));
    let file = from.file;
    if (address) {
      const own = this.file(from.file).value;
      if (!(isObject(own) && (own.$id === address || own.id === address))) {
        const inner = this.byId(from.file, address);
        if (inner && !fragment) return inner;
        const found = findFile(this.files, address);
        if (!found) return this.lost(ref, from);
        file = found.name;
      }
    }
    if (fragment === '') return this.at(file, []);
    if (!fragment.startsWith('/')) return this.byAnchor(file, fragment) ?? this.lost(ref, from);
    const path: JSONPath = [];
    let raw = this.file(file).value;
    for (const part of fragment.slice(1).split('/')) {
      const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
      const step = Array.isArray(raw) ? Number(key) : key;
      if (!(isObject(raw) || Array.isArray(raw)) || !(step in (raw as Raw))) return this.lost(ref, from);
      raw = (raw as Raw)[step as string];
      path.push(step);
    }
    return this.at(file, path);
  }
  private lost(ref: string, from: JSchema): null {
    if (!this.problems.some((p) => p.message.includes(`"${ref}"`))) this.problems.push({ message: `"${ref}" leads nowhere.`, file: from.file, path: [...from.path, '$ref'] });
    return null;
  }
  private search(file: string, test: (raw: Raw) => boolean): JSchema | null {
    const go = (raw: unknown, path: JSONPath): JSONPath | null => {
      if (Array.isArray(raw)) {
        for (let i = 0; i < raw.length; i++) {
          const found = go(raw[i], [...path, i]);
          if (found) return found;
        }
      } else if (isObject(raw)) {
        if (path.length && test(raw)) return path;
        for (const [k, v] of Object.entries(raw)) {
          const found = go(v, [...path, k]);
          if (found) return found;
        }
      }
      return null;
    };
    const path = go(this.file(file).value, []);
    return path && this.at(file, path);
  }
  private byId(file: string, id: string): JSchema | null {
    return this.search(file, (raw) => raw.$id === id || raw.id === id);
  }
  private byAnchor(file: string, anchor: string): JSchema | null {
    return this.search(file, (raw) => raw.$anchor === anchor || raw.$dynamicAnchor === anchor || raw.$id === `#${anchor}` || raw.id === `#${anchor}`);
  }

  /** Named definitions, from every file read so far. */
  definitions(): { name: string; schema: JSchema }[] {
    const out: { name: string; schema: JSchema }[] = [];
    for (const [file, { value }] of this.read)
      for (const key of ['$defs', 'definitions'])
        if (isObject(value) && isObject(value[key])) for (const name of Object.keys(value[key] as Raw)) out.push({ name, schema: this.at(file, [key, name]) });
    return out;
  }
  /** Where a node stands in its file. */
  place(node: JSchema): { file: string; start: number; end: number } | undefined {
    const found = findNodeAtLocation(this.file(node.file).tree, node.path);
    return found && { file: node.file, start: found.offset, end: found.offset + found.length };
  }
}

const TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];
const OBJECT_WORDS = ['properties', 'required', 'additionalProperties', 'patternProperties', 'minProperties', 'maxProperties', 'propertyNames', 'dependencies'];
const ARRAY_WORDS = ['items', 'prefixItems', 'minItems', 'maxItems', 'uniqueItems', 'contains'];
const STRING_WORDS = ['minLength', 'maxLength', 'pattern', 'format'];
const NUMBER_WORDS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'];

export class JSchema {
  constructor(
    readonly set: JsonSchemas,
    readonly file: string,
    readonly path: JSONPath,
    readonly raw: Raw,
  ) {}

  private text(key: string): string {
    const v = this.raw[key];
    return typeof v === 'string' ? v : '';
  }
  private sub(...path: JSONPath): JSchema {
    return this.set.at(this.file, [...this.path, ...path]);
  }
  get title(): string {
    return this.text('title');
  }
  get description(): string {
    return this.text('description');
  }
  get format(): string {
    return this.text('format');
  }
  get enum(): unknown[] | undefined {
    if (Array.isArray(this.raw.enum)) return this.raw.enum;
    return 'const' in this.raw ? [this.raw.const] : undefined;
  }
  get id(): string {
    return `${this.file}#${JSON.stringify(this.path)}`;
  }

  /** What a $ref leads to, and what it is called. */
  get ref(): JRef | null {
    const to = this.raw.$ref ?? this.raw.$dynamicRef ?? this.raw.$recursiveRef;
    if (typeof to !== 'string') return null;
    const target = this.set.follow(to === '#' && this.raw.$recursiveRef ? '#' : to, this);
    const last = to.split(/[#/]/).filter(Boolean).pop() ?? '';
    return { name: decodeURIComponent(last.replace(/\.schema\.json$|\.json$/, '')) || target?.title || 'the whole schema', target };
  }
  /** This node, or the one its reference leads to. */
  get resolved(): JSchema {
    let at: JSchema = this;
    for (let i = 0; i < 30; i++) {
      const to = at.ref?.target;
      if (!to) break;
      at = to;
    }
    return at;
  }

  /** The types it allows; worked out from its other keywords when it does not say. */
  get types(): string[] {
    const { raw } = this;
    if (typeof raw.type === 'string') return [raw.type];
    if (Array.isArray(raw.type)) return raw.type.filter((t): t is string => typeof t === 'string');
    if (this.enum) return [...new Set(this.enum.map(typeName))];
    const has = (words: string[]) => words.some((w) => w in raw);
    if (has(OBJECT_WORDS)) return ['object'];
    if (has(ARRAY_WORDS)) return ['array'];
    if (has(STRING_WORDS)) return ['string'];
    if (has(NUMBER_WORDS)) return ['number'];
    return [];
  }

  /** Properties of its own, then those of the schemas it is made of (allOf and references). */
  get properties(): JProperty[] {
    return this.gather(new Set());
  }
  private gather(seen: Set<string>): JProperty[] {
    if (seen.has(this.id)) return [];
    seen.add(this.id);
    const { raw } = this;
    const required = new Set(Array.isArray(raw.required) ? (raw.required as unknown[]).map(String) : []);
    const out: JProperty[] = [];
    const add = (p: JProperty) => {
      const have = out.find((o) => o.name === p.name && !o.pattern === !p.pattern);
      if (have) have.required ||= p.required;
      else out.push({ ...p });
    };
    const to = this.ref?.target;
    if (to) for (const p of to.gather(seen)) add(p);
    for (let i = 0; Array.isArray(raw.allOf) && i < raw.allOf.length; i++) for (const p of this.sub('allOf', i).gather(seen)) add(p);
    if (isObject(raw.properties)) for (const name of Object.keys(raw.properties)) add({ name, required: required.has(name), schema: this.sub('properties', name) });
    for (const p of out) if (required.has(p.name)) p.required = true;
    if (isObject(raw.patternProperties)) for (const name of Object.keys(raw.patternProperties)) add({ name, required: false, schema: this.sub('patternProperties', name), pattern: true });
    return out;
  }
  /** false when no other properties may stand here; a schema when they must fit one. */
  get additional(): boolean | JSchema {
    const v = this.raw.additionalProperties ?? this.raw.unevaluatedProperties;
    if (v === false) return false;
    return isObject(v) ? this.sub('additionalProperties' in this.raw ? 'additionalProperties' : 'unevaluatedProperties') : true;
  }
  /** The schema of every item (after the first ones prefixItems names). */
  get items(): JSchema | null {
    const { items, additionalItems } = this.raw;
    if (Array.isArray(items)) return isObject(additionalItems) ? this.sub('additionalItems') : null;
    return isObject(items) ? this.sub('items') : null;
  }
  get tuple(): JSchema[] {
    const key = Array.isArray(this.raw.prefixItems) ? 'prefixItems' : Array.isArray(this.raw.items) ? 'items' : null;
    return key ? (this.raw[key] as unknown[]).map((_, i) => this.sub(key, i)) : [];
  }
  /** The alternatives of anyOf and oneOf. */
  get choices(): { word: 'anyOf' | 'oneOf'; of: JSchema[] } | null {
    for (const word of ['oneOf', 'anyOf'] as const) if (Array.isArray(this.raw[word])) return { word, of: (this.raw[word] as unknown[]).map((_, i) => this.sub(word, i)) };
    return null;
  }
  get parts(): JSchema[] {
    return Array.isArray(this.raw.allOf) ? this.raw.allOf.map((_, i) => this.sub('allOf', i)) : [];
  }

  /** Its type in a word or two: string, array of Book, Address. */
  get label(): string {
    const ref = this.ref;
    if (ref) return ref.name;
    if (this.choices) return this.choices.of.map((c) => c.label).join(this.choices.word === 'oneOf' ? ' or ' : ' and/or ');
    const types = this.types;
    if (types.length === 1 && types[0] === 'array') return this.items ? `array of ${this.items.label}` : 'array';
    if (types.length === 0) return this.parts.length ? this.parts.map((p) => p.label).join(' with ') : 'anything';
    return types.join(' or ') + (this.format ? ` (${this.format})` : '');
  }
  /** Its limits in words. */
  get limits(): string[] {
    const { raw } = this;
    const out: string[] = [];
    if (this.enum) out.push(`${this.enum.length > 1 ? 'one of ' : 'always '}${this.enum.map((v) => JSON.stringify(v)).join(', ')}`);
    const range = (low: unknown, high: unknown, what: string) => {
      if (low !== undefined || high !== undefined) out.push(`${low ?? 0} to ${high ?? 'any number of'} ${what}`);
    };
    range(raw.minLength, raw.maxLength, 'characters');
    range(raw.minItems, raw.maxItems, 'items');
    range(raw.minProperties, raw.maxProperties, 'properties');
    const open = (v: unknown) => typeof v === 'number';
    if (raw.minimum !== undefined) out.push(`${raw.exclusiveMinimum === true ? 'more than' : 'at least'} ${raw.minimum}`);
    if (open(raw.exclusiveMinimum)) out.push(`more than ${raw.exclusiveMinimum}`);
    if (raw.maximum !== undefined) out.push(`${raw.exclusiveMaximum === true ? 'less than' : 'at most'} ${raw.maximum}`);
    if (open(raw.exclusiveMaximum)) out.push(`less than ${raw.exclusiveMaximum}`);
    if (raw.multipleOf !== undefined) out.push(`a multiple of ${raw.multipleOf}`);
    if (typeof raw.pattern === 'string') out.push(`matches ${raw.pattern}`);
    if (raw.uniqueItems === true) out.push('no repeats');
    if (raw.default !== undefined) out.push(`${JSON.stringify(raw.default)} unless given`);
    return out;
  }
}

export function typeName(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return TYPES.includes(typeof v) ? typeof v : 'object';
}

/** Whether a JSON file reads like a schema. */
export function looksLikeSchema(value: unknown): boolean {
  if (!isObject(value)) return false;
  if (typeof value.$schema === 'string' && /json-schema/.test(value.$schema)) return true;
  if (value.openapi || value.swagger) return false;
  return (
    (isObject(value.properties) && (value.type === 'object' || Array.isArray(value.required))) ||
    isObject(value.$defs) ||
    (isObject(value.definitions) && (typeof value.$ref === 'string' || typeof value.type === 'string'))
  );
}
