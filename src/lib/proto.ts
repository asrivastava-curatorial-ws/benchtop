/** A Protocol Buffers (.proto) reader with checks, code generation and a wire-format codec. */
import { ToolError } from './errors';

export interface ProtoField {
  readonly name: string;
  readonly type: string;
  readonly number: number;
  readonly label: 'optional' | 'required' | 'repeated' | '';
  readonly mapKey?: string;
  readonly oneof?: string;
  readonly options: string;
  readonly line: number;
}

export interface ProtoEnum {
  readonly name: string;
  readonly full: string;
  readonly values: { name: string; number: number; line: number }[];
  readonly line: number;
}

export interface ProtoMessage {
  readonly name: string;
  readonly full: string;
  readonly fields: ProtoField[];
  readonly messages: ProtoMessage[];
  readonly enums: ProtoEnum[];
  readonly reserved: { ranges: [number, number][]; names: string[] };
  readonly line: number;
}

export interface ProtoService {
  readonly name: string;
  readonly rpcs: { name: string; input: string; output: string; clientStream: boolean; serverStream: boolean; line: number }[];
}

export interface ProtoFile {
  readonly syntax: string;
  readonly package: string;
  readonly imports: string[];
  readonly options: string[];
  readonly messages: ProtoMessage[];
  readonly enums: ProtoEnum[];
  readonly services: ProtoService[];
}

interface Token {
  readonly text: string;
  readonly line: number;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    if (c === '\n') {
      line++;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (source.startsWith('//', i)) {
      while (i < source.length && source.charAt(i) !== '\n') i++;
    } else if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      line += (source.slice(i, stop).match(/\n/g) ?? []).length;
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source.charAt(j) !== c) j += source.charAt(j) === '\\' ? 2 : 1;
      tokens.push({ text: source.slice(i, j + 1), line });
      i = j + 1;
    } else if (/[A-Za-z_.0-9-]/.test(c)) {
      const word = /^[A-Za-z0-9_.+-]+/.exec(source.slice(i))?.[0] ?? c;
      tokens.push({ text: word, line });
      i += word.length;
    } else {
      tokens.push({ text: c, line });
      i++;
    }
  }
  return tokens;
}

export const SCALARS = new Set(['double', 'float', 'int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'bool', 'string', 'bytes']);
const MAX_FIELD = 536_870_911;

export function parseProto(source: string): ProtoFile {
  const tokens = tokenize(source);
  let p = 0;
  const peek = (offset = 0): string => tokens[p + offset]?.text ?? '';
  const lineAt = (): number => tokens[Math.min(p, tokens.length - 1)]?.line ?? 1;
  const next = (): string => {
    const token = tokens[p++];
    if (!token) throw new ToolError('The file ends too early.');
    return token.text;
  };
  const expect = (text: string): void => {
    const line = lineAt();
    const got = next();
    if (got !== text) throw new ToolError(`Line ${line}: expected "${text}" but found "${got}".`);
  };
  const skipBlock = (): void => {
    let depth = 0;
    do {
      const t = next();
      if (t === '{') depth++;
      if (t === '}') depth--;
    } while (depth > 0);
  };
  const skipStatement = (): void => {
    while (peek() !== ';' && peek() !== '') {
      if (peek() === '{') {
        skipBlock();
        return;
      }
      next();
    }
    if (peek() === ';') next();
  };
  const fieldOptions = (): string => {
    if (peek() !== '[') return '';
    let text = '';
    next();
    let depth = 1;
    while (depth > 0) {
      const t = next();
      if (t === '[') depth++;
      if (t === ']') depth--;
      if (depth > 0) text += (text && !/^[=,]$/.test(t) && !text.endsWith('=') ? ' ' : '') + t;
    }
    return text.replace(/\s*=\s*/g, ' = ').replace(/\s*,\s*/g, ', ');
  };
  const parseEnum = (prefix: string): ProtoEnum => {
    const line = lineAt();
    expect('enum');
    const name = next();
    expect('{');
    const values: ProtoEnum['values'] = [];
    while (peek() !== '}') {
      if (peek() === 'option' || peek() === 'reserved') {
        skipStatement();
        continue;
      }
      if (peek() === ';') {
        next();
        continue;
      }
      const valueLine = lineAt();
      const valueName = next();
      expect('=');
      const number = Number(next());
      fieldOptions();
      expect(';');
      values.push({ name: valueName, number, line: valueLine });
    }
    expect('}');
    return { name, full: prefix + name, values, line };
  };
  const parseMessage = (prefix: string): ProtoMessage => {
    const line = lineAt();
    expect('message');
    const name = next();
    const full = prefix + name;
    expect('{');
    const message: ProtoMessage = { name, full, fields: [], messages: [], enums: [], reserved: { ranges: [], names: [] }, line };
    const field = (label: ProtoField['label'], oneof?: string): void => {
      const fieldLine = lineAt();
      let type = next();
      let mapKey: string | undefined;
      if (type === 'map') {
        expect('<');
        mapKey = next();
        expect(',');
        type = next();
        expect('>');
      }
      const fieldName = next();
      expect('=');
      const number = Number(next());
      const options = fieldOptions();
      expect(';');
      message.fields.push({ name: fieldName, type, number, label, ...(mapKey ? { mapKey } : {}), ...(oneof ? { oneof } : {}), options, line: fieldLine });
    };
    while (peek() !== '}') {
      const word = peek();
      if (word === '') throw new ToolError(`Message ${name} is not closed.`);
      if (word === ';') next();
      else if (word === 'message') message.messages.push(parseMessage(`${full}.`));
      else if (word === 'enum') message.enums.push(parseEnum(`${full}.`));
      else if (word === 'option' || word === 'extensions' || word === 'extend') skipStatement();
      else if (word === 'reserved') {
        next();
        while (peek() !== ';') {
          const t = next();
          if (t === ',') continue;
          if (t.startsWith('"') || t.startsWith("'")) message.reserved.names.push(t.slice(1, -1));
          else if (peek() === 'to') {
            next();
            const end = next();
            message.reserved.ranges.push([Number(t), end === 'max' ? MAX_FIELD : Number(end)]);
          } else message.reserved.ranges.push([Number(t), Number(t)]);
        }
        expect(';');
      } else if (word === 'oneof') {
        next();
        const group = next();
        expect('{');
        while (peek() !== '}') {
          if (peek() === 'option') skipStatement();
          else field('', group);
        }
        expect('}');
      } else if (word === 'repeated' || word === 'optional' || word === 'required') {
        next();
        field(word);
      } else field('');
    }
    expect('}');
    return message;
  };
  const file: ProtoFile = { syntax: 'proto2', package: '', imports: [], options: [], messages: [], enums: [], services: [] };
  let syntax = 'proto2';
  let pkg = '';
  while (p < tokens.length) {
    const word = peek();
    if (word === 'syntax' || word === 'edition') {
      next();
      expect('=');
      syntax = next().replace(/["']/g, '');
      expect(';');
    } else if (word === 'package') {
      next();
      pkg = next();
      expect(';');
    } else if (word === 'import') {
      next();
      if (peek() === 'public' || peek() === 'weak') next();
      file.imports.push(next().replace(/["']/g, ''));
      expect(';');
    } else if (word === 'option') {
      const start = p;
      skipStatement();
      file.options.push(
        tokens
          .slice(start + 1, p - 1)
          .map((t) => t.text)
          .join(' ')
          .replace(/ = /g, ' = '),
      );
    } else if (word === 'message') file.messages.push(parseMessage(pkg ? `${pkg}.` : ''));
    else if (word === 'enum') file.enums.push(parseEnum(pkg ? `${pkg}.` : ''));
    else if (word === 'service') {
      next();
      const service: ProtoService = { name: next(), rpcs: [] };
      expect('{');
      while (peek() !== '}') {
        if (peek() === 'rpc') {
          const line = lineAt();
          next();
          const name = next();
          expect('(');
          const clientStream = peek() === 'stream';
          if (clientStream) next();
          const input = next();
          expect(')');
          expect('returns');
          expect('(');
          const serverStream = peek() === 'stream';
          if (serverStream) next();
          const output = next();
          expect(')');
          if (peek() === '{') skipBlock();
          else expect(';');
          service.rpcs.push({ name, input, output, clientStream, serverStream, line });
        } else skipStatement();
      }
      expect('}');
      file.services.push(service);
    } else if (word === ';') next();
    else throw new ToolError(`Line ${lineAt()}: unexpected "${word}".`);
  }
  return { ...file, syntax, package: pkg };
}

export function allMessages(file: ProtoFile): ProtoMessage[] {
  const out: ProtoMessage[] = [];
  const walk = (message: ProtoMessage): void => {
    out.push(message);
    message.messages.forEach(walk);
  };
  file.messages.forEach(walk);
  return out;
}

export function allEnums(file: ProtoFile): ProtoEnum[] {
  return [...file.enums, ...allMessages(file).flatMap((message) => message.enums)];
}

/** Finds the definition a type name refers to, following protobuf's scoping rules. */
export function resolveType(file: ProtoFile, scope: string, name: string): { kind: 'message'; def: ProtoMessage } | { kind: 'enum'; def: ProtoEnum } | null {
  const messages = new Map(allMessages(file).map((m) => [m.full, m]));
  const enums = new Map(allEnums(file).map((e) => [e.full, e]));
  const lookup = (full: string) => {
    const message = messages.get(full);
    if (message) return { kind: 'message' as const, def: message };
    const en = enums.get(full);
    if (en) return { kind: 'enum' as const, def: en };
    return null;
  };
  if (name.startsWith('.')) return lookup(name.slice(1));
  const parts = scope.split('.').filter(Boolean);
  for (let i = parts.length; i >= 0; i--) {
    const found = lookup([...parts.slice(0, i), name].join('.'));
    if (found) return found;
  }
  return null;
}

export function checkProto(file: ProtoFile): string[] {
  const problems: string[] = [];
  const proto3 = file.syntax === 'proto3';
  for (const message of allMessages(file)) {
    const numbers = new Map<number, string>();
    const names = new Set<string>();
    for (const field of message.fields) {
      const where = `Line ${field.line}: ${message.full}.${field.name}`;
      if (!Number.isInteger(field.number) || field.number < 1 || field.number > MAX_FIELD)
        problems.push(`${where} has field number ${field.number}; numbers run from 1 to ${MAX_FIELD.toLocaleString('en')}.`);
      if (field.number >= 19000 && field.number <= 19999) problems.push(`${where} uses ${field.number}, which is reserved for the protobuf implementation (19000–19999).`);
      const clash = numbers.get(field.number);
      if (clash) problems.push(`${where} reuses field number ${field.number} (also ${clash}).`);
      numbers.set(field.number, field.name);
      if (names.has(field.name)) problems.push(`${where} is declared twice.`);
      names.add(field.name);
      if (message.reserved.ranges.some(([a, b]) => field.number >= a && field.number <= b)) problems.push(`${where} uses reserved number ${field.number}.`);
      if (message.reserved.names.includes(field.name)) problems.push(`${where} uses a reserved name.`);
      if (proto3 && field.label === 'required') problems.push(`${where}: proto3 has no "required" fields.`);
      if (!SCALARS.has(field.type) && !field.type.startsWith('google.protobuf.') && !resolveType(file, message.full, field.type))
        problems.push(`${where} has unknown type "${field.type}" (if it comes from an import, ignore this).`);
      if (field.mapKey && (!SCALARS.has(field.mapKey) || ['double', 'float', 'bytes'].includes(field.mapKey))) problems.push(`${where}: map keys must be an integer, bool or string type.`);
      if (!/^[a-z][a-z0-9_]*$/.test(field.name)) problems.push(`${where}: the style guide uses lower_snake_case field names.`);
    }
    if (!/^[A-Z][A-Za-z0-9]*$/.test(message.name)) problems.push(`Line ${message.line}: the style guide uses PascalCase message names (${message.name}).`);
  }
  for (const en of allEnums(file)) {
    if (proto3 && en.values[0]?.number !== 0) problems.push(`Line ${en.line}: in proto3 the first value of enum ${en.full} must be 0.`);
    const seen = new Set<number>();
    for (const value of en.values) {
      if (seen.has(value.number)) problems.push(`Line ${value.line}: ${en.full}.${value.name} reuses ${value.number} (needs option allow_alias = true).`);
      seen.add(value.number);
    }
  }
  return problems;
}

const INT64 = new Set(['int64', 'uint64', 'sint64', 'fixed64', 'sfixed64']);

function tsType(file: ProtoFile, scope: string, type: string): string {
  if (SCALARS.has(type)) return type === 'bool' ? 'boolean' : type === 'string' ? 'string' : type === 'bytes' ? 'Uint8Array' : INT64.has(type) ? 'string' : 'number';
  const found = resolveType(file, scope, type);
  return found ? found.def.full.replace(/\./g, '_') : 'unknown';
}

export function toTypeScript(file: ProtoFile): string {
  const out: string[] = [`// Generated from a .proto file by Benchtop (${file.syntax}). 64-bit integers are strings, as in proto3 JSON.`];
  for (const en of allEnums(file)) out.push(`export enum ${en.full.replace(/\./g, '_')} {\n${en.values.map((v) => `  ${v.name} = ${v.number},`).join('\n')}\n}`);
  for (const message of allMessages(file)) {
    const lines = message.fields.map((field) => {
      const base = tsType(file, message.full, field.type);
      const type = field.mapKey ? `Record<${field.mapKey === 'string' ? 'string' : 'string | number'}, ${base}>` : field.label === 'repeated' ? `${base}[]` : base;
      const optional = field.label === 'optional' || field.oneof || (file.syntax !== 'proto3' && field.label !== 'required' && field.label !== 'repeated') ? '?' : '';
      const camel = field.name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
      return `  ${camel}${optional}: ${type};${field.oneof ? ` // oneof ${field.oneof}` : ''}`;
    });
    out.push(`export interface ${message.full.replace(/\./g, '_')} {\n${lines.join('\n')}\n}`);
  }
  for (const service of file.services)
    out.push(
      `export interface ${service.name} {\n${service.rpcs.map((rpc) => `  ${rpc.name.charAt(0).toLowerCase()}${rpc.name.slice(1)}(request: ${rpc.clientStream ? 'AsyncIterable<' : ''}${tsType(file, file.package, rpc.input)}${rpc.clientStream ? '>' : ''}): ${rpc.serverStream ? 'AsyncIterable' : 'Promise'}<${tsType(file, file.package, rpc.output)}>;`).join('\n')}\n}`,
    );
  return `${out.join('\n\n')}\n`;
}

export function toJsonSchema(file: ProtoFile): Record<string, unknown> {
  const defs: Record<string, unknown> = {};
  const scalar = (type: string): Record<string, unknown> => {
    if (type === 'bool') return { type: 'boolean' };
    if (type === 'string') return { type: 'string' };
    if (type === 'bytes') return { type: 'string', contentEncoding: 'base64' };
    if (INT64.has(type)) return { type: ['string', 'integer'], description: `${type} (string in proto3 JSON)` };
    if (type === 'double' || type === 'float') return { type: 'number' };
    return { type: 'integer' };
  };
  for (const en of allEnums(file)) defs[en.full] = { type: 'string', enum: en.values.map((v) => v.name) };
  for (const message of allMessages(file)) {
    const properties: Record<string, unknown> = {};
    for (const field of message.fields) {
      const found = SCALARS.has(field.type) ? null : resolveType(file, message.full, field.type);
      const base = SCALARS.has(field.type) ? scalar(field.type) : found ? { $ref: `#/$defs/${found.def.full}` } : {};
      const camel = field.name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
      properties[camel] = field.mapKey ? { type: 'object', additionalProperties: base } : field.label === 'repeated' ? { type: 'array', items: base } : base;
    }
    const required = message.fields.filter((field) => field.label === 'required').map((field) => field.name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()));
    defs[message.full] = { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
  }
  const first = allMessages(file)[0];
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...(first ? { $ref: `#/$defs/${first.full}` } : {}), $defs: defs };
}

/* ---------- wire format ---------- */

class Reader {
  pos = 0;
  constructor(readonly bytes: Uint8Array) {}
  get done(): boolean {
    return this.pos >= this.bytes.length;
  }
  varint(): bigint {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (this.pos >= this.bytes.length) throw new ToolError(`A varint runs past the end of the data at byte ${this.pos}.`);
      const b = this.bytes[this.pos++] ?? 0;
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) throw new ToolError(`A varint is too long at byte ${this.pos}.`);
    }
  }
  take(n: number): Uint8Array {
    if (this.pos + n > this.bytes.length) throw new ToolError(`A field claims ${n} bytes but only ${this.bytes.length - this.pos} remain (byte ${this.pos}).`);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
}

const zigzag = (v: bigint): bigint => (v >> 1n) ^ -(v & 1n);
const toNumberOrString = (v: bigint): number | string => (v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString());
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

function scalarFromVarint(type: string, v: bigint): unknown {
  switch (type) {
    case 'bool':
      return v !== 0n;
    case 'int32':
      return Number(BigInt.asIntN(32, v));
    case 'uint32':
      return Number(BigInt.asUintN(32, v));
    case 'sint32':
    case 'sint64':
      return toNumberOrString(zigzag(v));
    case 'int64':
      return toNumberOrString(BigInt.asIntN(64, v));
    default:
      return toNumberOrString(BigInt.asUintN(64, v));
  }
}

function fixed(type: string, bytes: Uint8Array): unknown {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (type) {
    case 'double':
      return view.getFloat64(0, true);
    case 'float':
      return view.getFloat32(0, true);
    case 'fixed32':
      return view.getUint32(0, true);
    case 'sfixed32':
      return view.getInt32(0, true);
    case 'fixed64':
      return toNumberOrString(view.getBigUint64(0, true));
    case 'sfixed64':
      return toNumberOrString(view.getBigInt64(0, true));
    default:
      return bytes.length === 8 ? toNumberOrString(view.getBigUint64(0, true)) : view.getUint32(0, true);
  }
}

/** Decodes bytes as `message`; without a schema (message null) the fields are shown by number. */
export function decodeMessage(file: ProtoFile | null, message: ProtoMessage | null, bytes: Uint8Array, depth = 0): Record<string, unknown> {
  if (depth > 64) throw new ToolError('The message nests too deeply.');
  const reader = new Reader(bytes);
  const out: Record<string, unknown> = {};
  const put = (name: string, value: unknown, repeated: boolean): void => {
    if (repeated) {
      const list = (out[name] as unknown[] | undefined) ?? [];
      list.push(value);
      out[name] = list;
    } else if (name in out && !message) {
      const existing = out[name];
      out[name] = Array.isArray(existing) ? [...existing, value] : [existing, value];
    } else out[name] = value;
  };
  while (!reader.done) {
    const tag = reader.varint();
    const number = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    const field = message?.fields.find((f) => f.number === number);
    const name = field ? field.name : String(number);
    const repeated = field?.label === 'repeated' || Boolean(field?.mapKey);
    const type = field?.type ?? '';
    const found = field && file && !SCALARS.has(type) ? resolveType(file, message?.full ?? '', type) : null;
    switch (wire) {
      case 0: {
        const v = reader.varint();
        if (found?.kind === 'enum') put(name, found.def.values.find((e) => BigInt(e.number) === BigInt.asIntN(32, v))?.name ?? Number(v), repeated);
        else put(name, field ? scalarFromVarint(type, v) : toNumberOrString(v), repeated);
        break;
      }
      case 1:
        put(name, fixed(field ? type : 'fixed64', reader.take(8)), repeated);
        break;
      case 5:
        put(name, fixed(field ? type : 'fixed32', reader.take(4)), repeated);
        break;
      case 2: {
        const length = Number(reader.varint());
        const chunk = reader.take(length);
        if (field?.mapKey && file) {
          const entry: ProtoMessage = {
            name: 'Entry',
            full: `${message?.full ?? ''}.Entry`,
            fields: [
              { name: 'key', type: field.mapKey, number: 1, label: '', options: '', line: 0 },
              { name: 'value', type, number: 2, label: '', options: '', line: 0 },
            ],
            messages: [],
            enums: [],
            reserved: { ranges: [], names: [] },
            line: 0,
          };
          const pair = decodeMessage(file, entry, chunk, depth + 1);
          const map = (out[name] as Record<string, unknown> | undefined) ?? {};
          map[String(pair.key ?? '')] = pair.value;
          out[name] = map;
        } else if (type === 'string') put(name, new TextDecoder().decode(chunk), repeated);
        else if (type === 'bytes') put(name, base64(chunk), repeated);
        else if (found?.kind === 'message') put(name, decodeMessage(file, found.def, chunk, depth + 1), repeated);
        else if (field && SCALARS.has(type)) {
          const inner = new Reader(chunk);
          const list = (out[name] as unknown[] | undefined) ?? [];
          while (!inner.done) {
            if (['double', 'fixed64', 'sfixed64'].includes(type)) list.push(fixed(type, inner.take(8)));
            else if (['float', 'fixed32', 'sfixed32'].includes(type)) list.push(fixed(type, inner.take(4)));
            else list.push(scalarFromVarint(type, inner.varint()));
          }
          out[name] = list;
        } else {
          let guess: unknown;
          try {
            guess = chunk.length > 0 ? decodeMessage(null, null, chunk, depth + 1) : '';
          } catch {
            guess = undefined;
          }
          const text = new TextDecoder('utf-8', { fatal: false }).decode(chunk);
          const printable = /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}\n\r\t]*$/u.test(text);
          put(name, printable && text.length > 0 ? text : (guess ?? base64(chunk)), repeated);
        }
        break;
      }
      default:
        throw new ToolError(`Field ${number} uses wire type ${wire}, which is not valid (byte ${reader.pos}).`);
    }
  }
  return out;
}

class Writer {
  bytes: number[] = [];
  varint(value: bigint): void {
    let v = BigInt.asUintN(64, value);
    while (v >= 0x80n) {
      this.bytes.push(Number(v & 0x7fn) | 0x80);
      v >>= 7n;
    }
    this.bytes.push(Number(v));
  }
  tag(number: number, wire: number): void {
    this.varint((BigInt(number) << 3n) | BigInt(wire));
  }
  raw(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i++) this.bytes.push(bytes[i] ?? 0);
  }
}

const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function encodeScalar(w: Writer, field: ProtoField, type: string, value: unknown): void {
  const big = (): bigint => BigInt(typeof value === 'boolean' ? Number(value) : (String(value ?? 0).split('.')[0] ?? '0'));
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  switch (type) {
    case 'string': {
      const bytes = new TextEncoder().encode(String(value ?? ''));
      w.tag(field.number, 2);
      w.varint(BigInt(bytes.length));
      w.raw(bytes);
      return;
    }
    case 'bytes': {
      const bytes = fromBase64(String(value ?? ''));
      w.tag(field.number, 2);
      w.varint(BigInt(bytes.length));
      w.raw(bytes);
      return;
    }
    case 'double':
      view.setFloat64(0, Number(value), true);
      w.tag(field.number, 1);
      w.raw(new Uint8Array(buf, 0, 8));
      return;
    case 'float':
      view.setFloat32(0, Number(value), true);
      w.tag(field.number, 5);
      w.raw(new Uint8Array(buf, 0, 4));
      return;
    case 'fixed32':
    case 'sfixed32':
      view.setUint32(0, Number(BigInt.asUintN(32, big())), true);
      w.tag(field.number, 5);
      w.raw(new Uint8Array(buf, 0, 4));
      return;
    case 'fixed64':
    case 'sfixed64':
      view.setBigUint64(0, BigInt.asUintN(64, big()), true);
      w.tag(field.number, 1);
      w.raw(new Uint8Array(buf, 0, 8));
      return;
    case 'sint32':
    case 'sint64': {
      const v = big();
      w.tag(field.number, 0);
      w.varint(v >= 0n ? v << 1n : (-v << 1n) - 1n);
      return;
    }
    case 'bool':
      w.tag(field.number, 0);
      w.varint(value === true || value === 'true' || value === 1 ? 1n : 0n);
      return;
    default:
      w.tag(field.number, 0);
      w.varint(big());
  }
}

/** Encodes a JSON object (field names in snake_case or camelCase) as `message`. */
export function encodeMessage(file: ProtoFile, message: ProtoMessage, value: Record<string, unknown>, depth = 0): Uint8Array {
  if (depth > 64) throw new ToolError('The message nests too deeply.');
  const w = new Writer();
  for (const field of message.fields) {
    const camel = field.name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    const item = value[field.name] ?? value[camel];
    if (item === undefined || item === null) continue;
    const found = SCALARS.has(field.type) ? null : resolveType(file, message.full, field.type);
    const one = (v: unknown): void => {
      if (found?.kind === 'message') {
        const inner = encodeMessage(file, found.def, (v ?? {}) as Record<string, unknown>, depth + 1);
        w.tag(field.number, 2);
        w.varint(BigInt(inner.length));
        w.raw(inner);
      } else if (found?.kind === 'enum') {
        const number = typeof v === 'number' ? v : (found.def.values.find((e) => e.name === v)?.number ?? 0);
        w.tag(field.number, 0);
        w.varint(BigInt(number));
      } else encodeScalar(w, field, field.type, v);
    };
    if (field.mapKey) {
      for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
        const entry: ProtoMessage = {
          name: 'Entry',
          full: `${message.full}.Entry`,
          fields: [
            { name: 'key', type: field.mapKey, number: 1, label: '', options: '', line: 0 },
            { name: 'value', type: field.type, number: 2, label: '', options: '', line: 0 },
          ],
          messages: [],
          enums: [],
          reserved: { ranges: [], names: [] },
          line: 0,
        };
        const inner = encodeMessage(file, entry, { key: k, value: v }, depth + 1);
        w.tag(field.number, 2);
        w.varint(BigInt(inner.length));
        w.raw(inner);
      }
    } else if (field.label === 'repeated' && Array.isArray(item)) item.forEach(one);
    else one(item);
  }
  return Uint8Array.from(w.bytes);
}

export function formatProto(file: ProtoFile): string {
  const out: string[] = [`syntax = "${file.syntax}";`];
  if (file.package) out.push('', `package ${file.package};`);
  if (file.imports.length) out.push('', ...file.imports.map((i) => `import "${i}";`));
  if (file.options.length) out.push('', ...file.options.map((o) => `option ${o};`));
  const enumText = (en: ProtoEnum, indent: string): string => `${indent}enum ${en.name} {\n${en.values.map((v) => `${indent}  ${v.name} = ${v.number};`).join('\n')}\n${indent}}`;
  const messageText = (message: ProtoMessage, indent: string): string => {
    const inner: (string | { oneof: string })[] = [];
    if (message.reserved.ranges.length) inner.push(`${indent}  reserved ${message.reserved.ranges.map(([a, b]) => (a === b ? String(a) : `${a} to ${b === MAX_FIELD ? 'max' : b}`)).join(', ')};`);
    if (message.reserved.names.length) inner.push(`${indent}  reserved ${message.reserved.names.map((n) => `"${n}"`).join(', ')};`);
    for (const en of message.enums) inner.push(enumText(en, `${indent}  `));
    for (const nested of message.messages) inner.push(messageText(nested, `${indent}  `));
    const groups = new Map<string, ProtoField[]>();
    const fieldLine = (f: ProtoField, pad: string): string =>
      `${pad}${f.label ? `${f.label} ` : ''}${f.mapKey ? `map<${f.mapKey}, ${f.type}>` : f.type} ${f.name} = ${f.number}${f.options ? ` [${f.options}]` : ''};`;
    for (const field of message.fields) {
      if (!field.oneof) {
        inner.push(fieldLine(field, `${indent}  `));
        continue;
      }
      const list = groups.get(field.oneof);
      if (list) list.push(field);
      else {
        groups.set(field.oneof, [field]);
        inner.push({ oneof: field.oneof });
      }
    }
    const resolved = inner.map((entry) => {
      if (typeof entry === 'string') return entry;
      const fields = groups.get(entry.oneof) ?? [];
      return `${indent}  oneof ${entry.oneof} {\n${fields.map((f) => fieldLine(f, `${indent}    `)).join('\n')}\n${indent}  }`;
    });
    return `${indent}message ${message.name} {\n${resolved.join('\n')}\n${indent}}`;
  };
  for (const en of file.enums) out.push('', enumText(en, ''));
  for (const message of file.messages) out.push('', messageText(message, ''));
  for (const service of file.services)
    out.push(
      '',
      `service ${service.name} {\n${service.rpcs.map((r) => `  rpc ${r.name}(${r.clientStream ? 'stream ' : ''}${r.input}) returns (${r.serverStream ? 'stream ' : ''}${r.output});`).join('\n')}\n}`,
    );
  return `${out.join('\n')}\n`;
}
