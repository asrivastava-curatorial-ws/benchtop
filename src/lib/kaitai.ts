/**
 * Interprets a Kaitai Struct (.ksy) description directly against bytes: the
 * common subset of seq, types, instances, enums, repeat, if, switch-on and
 * the expression language.  Each parsed value remembers where it came from.
 */
import { ToolError } from './errors';

export interface KsyNode {
  readonly name: string;
  readonly offset: number;
  readonly size: number;
  readonly type: string;
  value: unknown;
  readonly children?: KsyNode[];
  readonly enumName?: string;
  readonly kind?: 'struct' | 'array';
}

type Spec = Record<string, unknown>;
const isObj = (v: unknown): v is Spec => typeof v === 'object' && v !== null && !Array.isArray(v);

/* ---------- expressions ---------- */

type Tok = { t: 'num'; v: number | bigint } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string };

function lex(text: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) {
      i += ws[0].length;
      continue;
    }
    const num = /^(0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)/.exec(rest);
    if (num) {
      const raw = num[0].replace(/_/g, '');
      out.push({ t: 'num', v: raw.startsWith('0x') || raw.startsWith('0b') || raw.startsWith('0o') ? Number(raw) : Number(raw) });
      i += num[0].length;
      continue;
    }
    const str = /^("([^"\\]|\\.)*"|'[^']*')/.exec(rest);
    if (str) {
      out.push({ t: 'str', v: str[0].startsWith('"') ? (JSON.parse(str[0]) as string) : str[0].slice(1, -1) });
      i += str[0].length;
      continue;
    }
    const id = /^[A-Za-z_][\w]*(::[A-Za-z_]\w*)*/.exec(rest);
    if (id) {
      out.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = /^(<<|>>|<=|>=|==|!=|[-+*/%<>&|^~?:().,[\]])/.exec(rest);
    if (!op) throw new ToolError(`The expression "${text}" has an unexpected character "${rest.charAt(0)}".`);
    out.push({ t: 'op', v: op[0] });
    i += op[0].length;
  }
  return out;
}

export interface Scope {
  lookup(name: string): unknown;
  enumValue(path: string): number;
}

const num = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : typeof v === 'boolean' ? Number(v) : Number(v));
const truthy = (v: unknown): boolean => (typeof v === 'bigint' ? v !== 0n : Boolean(v));

export function evaluate(text: string | number | boolean, scope: Scope): unknown {
  if (typeof text !== 'string') return text;
  const toks = lex(text);
  let p = 0;
  const peek = (): Tok | undefined => toks[p];
  const isOp = (v: string): boolean => {
    const t = peek();
    return t?.t === 'op' && t.v === v;
  };
  const isWord = (v: string): boolean => {
    const t = peek();
    return t?.t === 'id' && t.v === v;
  };
  const expect = (v: string): void => {
    if (!isOp(v)) throw new ToolError(`The expression "${text}" is missing "${v}".`);
    p++;
  };
  const primary = (): unknown => {
    const t = toks[p++];
    if (!t) throw new ToolError(`The expression "${text}" ends too early.`);
    if (t.t === 'num' || t.t === 'str') return t.v;
    if (t.t === 'op' && t.v === '(') {
      const v = ternary();
      expect(')');
      return v;
    }
    if (t.t === 'op' && t.v === '[') {
      const items: unknown[] = [];
      while (!isOp(']')) {
        items.push(ternary());
        if (isOp(',')) p++;
      }
      p++;
      return items;
    }
    if (t.t === 'id') {
      if (t.v === 'true') return true;
      if (t.v === 'false') return false;
      if (t.v.includes('::')) return scope.enumValue(t.v);
      return scope.lookup(t.v);
    }
    throw new ToolError(`The expression "${text}" has an unexpected "${t.v}".`);
  };
  const postfix = (): unknown => {
    let v = primary();
    for (;;) {
      if (isOp('.')) {
        p++;
        const t = toks[p++];
        if (t?.t !== 'id') throw new ToolError(`The expression "${text}" has a "." without a name after it.`);
        const name = t.v;
        if (name === 'length' || name === 'size') v = Array.isArray(v) || typeof v === 'string' || v instanceof Uint8Array ? (v as { length: number }).length : num(v);
        else if (name === 'to_i') {
          if (isOp('(')) {
            p++;
            const radix = num(ternary());
            expect(')');
            v = Number.parseInt(String(v), radix);
          } else v = typeof v === 'string' ? Number.parseInt(v, 10) : num(v);
        } else if (name === 'to_s') v = String(v);
        else if (name === 'first') v = (v as unknown[])[0];
        else if (name === 'last') v = (v as unknown[])[(v as unknown[]).length - 1];
        else if (name === 'reverse') v = typeof v === 'string' ? [...v].reverse().join('') : [...(v as unknown[])].reverse();
        else if (name === 'min') v = Math.min(...(v as number[]).map(num));
        else if (name === 'max') v = Math.max(...(v as number[]).map(num));
        else if (isObj(v) && name in v) v = v[name];
        else if (isObj(v) && typeof (v as { get?: unknown }).get === 'function') v = (v as unknown as { get: (n: string) => unknown }).get(name);
        else throw new ToolError(`"${name}" is not known in "${text}".`);
      } else if (isOp('[')) {
        p++;
        const index = num(ternary());
        expect(']');
        v = (v as ArrayLike<unknown>)[index];
      } else return v;
    }
  };
  const unary = (): unknown => {
    if (isOp('-')) {
      p++;
      return -num(unary());
    }
    if (isOp('~')) {
      p++;
      return ~num(unary());
    }
    if (isWord('not')) {
      p++;
      return !truthy(unary());
    }
    return postfix();
  };
  const levels: string[][] = [['*', '/', '%'], ['+', '-'], ['<<', '>>'], ['<', '<=', '>', '>='], ['==', '!='], ['&'], ['^'], ['|']];
  const binary = (level: number): unknown => {
    if (level < 0) return unary();
    let left = binary(level - 1);
    const ops = levels[level] ?? [];
    for (;;) {
      const t = peek();
      if (t?.t !== 'op' || !ops.includes(t.v)) return left;
      p++;
      const right = binary(level - 1);
      const a = left;
      const b = right;
      switch (t.v) {
        case '+':
          left = typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : num(a) + num(b);
          break;
        case '-':
          left = num(a) - num(b);
          break;
        case '*':
          left = num(a) * num(b);
          break;
        case '/':
          left = Number.isInteger(num(a)) && Number.isInteger(num(b)) ? Math.floor(num(a) / num(b)) : num(a) / num(b);
          break;
        case '%':
          left = ((num(a) % num(b)) + num(b)) % num(b);
          break;
        case '<<':
          left = num(a) * 2 ** num(b);
          break;
        case '>>':
          left = Math.floor(num(a) / 2 ** num(b));
          break;
        case '<':
          left = num(a) < num(b);
          break;
        case '<=':
          left = num(a) <= num(b);
          break;
        case '>':
          left = num(a) > num(b);
          break;
        case '>=':
          left = num(a) >= num(b);
          break;
        case '==':
          left = typeof a === 'string' || typeof b === 'string' ? String(a) === String(b) : num(a) === num(b);
          break;
        case '!=':
          left = typeof a === 'string' || typeof b === 'string' ? String(a) !== String(b) : num(a) !== num(b);
          break;
        case '&':
          left = Number(BigInt(Math.trunc(num(a))) & BigInt(Math.trunc(num(b))));
          break;
        case '^':
          left = Number(BigInt(Math.trunc(num(a))) ^ BigInt(Math.trunc(num(b))));
          break;
        case '|':
          left = Number(BigInt(Math.trunc(num(a))) | BigInt(Math.trunc(num(b))));
          break;
      }
    }
  };
  const logic = (): unknown => {
    let left = binary(levels.length - 1);
    for (;;) {
      if (isWord('and')) {
        p++;
        const right = binary(levels.length - 1);
        left = truthy(left) && truthy(right);
      } else if (isWord('or')) {
        p++;
        const right = binary(levels.length - 1);
        left = truthy(left) || truthy(right);
      } else return left;
    }
  };
  function ternary(): unknown {
    const cond = logic();
    if (!isOp('?')) return cond;
    p++;
    const a = ternary();
    expect(':');
    const b = ternary();
    return truthy(cond) ? a : b;
  }
  const result = ternary();
  if (p < toks.length) throw new ToolError(`The expression "${text}" has extra text after it.`);
  return result;
}

/* ---------- interpreter ---------- */

interface Stream {
  readonly bytes: Uint8Array;
  pos: number;
  readonly start: number;
  readonly end: number;
  bitBuffer: number;
  bitCount: number;
}

const PRIMITIVE = /^([us])([1248])(le|be)?$|^f([48])(le|be)?$|^b(\d+)(le|be)?$/;

export interface KsyResult {
  readonly root: KsyNode;
  readonly id: string;
  readonly consumed: number;
}

export function interpretKsy(spec: unknown, bytes: Uint8Array, options: { maxRepeat?: number } = {}): KsyResult {
  if (!isObj(spec)) throw new ToolError('A .ksy description is a YAML mapping with meta, seq, types…');
  const meta = isObj(spec.meta) ? spec.meta : {};
  const defaultEndian = meta.endian === 'be' ? 'be' : 'le';
  const defaultEncoding = typeof meta.encoding === 'string' ? meta.encoding : 'UTF-8';
  const maxRepeat = options.maxRepeat ?? 100_000;
  const rootTypes = isObj(spec.types) ? spec.types : {};
  const rootEnums = isObj(spec.enums) ? spec.enums : {};

  const findType = (name: string, scopes: Spec[]): Spec | null => {
    const parts = name.split('::');
    for (let i = scopes.length - 1; i >= 0; i--) {
      let at: unknown = scopes[i];
      for (const part of parts) at = isObj(at) && isObj(at.types) ? at.types[part] : undefined;
      if (isObj(at)) return at;
    }
    return isObj(rootTypes[name]) ? (rootTypes[name] as Spec) : null;
  };
  const findEnum = (name: string, scopes: Spec[]): Spec | null => {
    const parts = name.split('::');
    const enumName = parts.pop() ?? name;
    for (let i = scopes.length - 1; i >= 0; i--) {
      let at: unknown = scopes[i];
      for (const part of parts) at = isObj(at) && isObj(at.types) ? at.types[part] : undefined;
      const found = isObj(at) && isObj(at.enums) ? at.enums[enumName] : undefined;
      if (isObj(found)) return found;
    }
    return isObj(rootEnums[enumName]) ? (rootEnums[enumName] as Spec) : null;
  };
  const enumLabel = (en: Spec, value: unknown): string | undefined => {
    const entry = en[String(value)];
    if (typeof entry === 'string') return entry;
    if (isObj(entry) && typeof entry.id === 'string') return entry.id;
    return undefined;
  };

  const readPrimitive = (io: Stream, type: string): unknown => {
    const m = PRIMITIVE.exec(type);
    if (!m) return undefined;
    if (m[6]) {
      const bits = Number(m[6]);
      let value = 0n;
      for (let i = 0; i < bits; i++) {
        if (io.bitCount === 0) {
          if (io.pos >= io.end) throw new ToolError(`Reading ${type} ran past the end of the data at byte ${io.pos}.`);
          io.bitBuffer = io.bytes[io.pos++] ?? 0;
          io.bitCount = 8;
        }
        io.bitCount--;
        value = (value << 1n) | BigInt((io.bitBuffer >> io.bitCount) & 1);
      }
      return bits === 1 ? value === 1n : Number(value);
    }
    io.bitCount = 0;
    const size = m[2] ? Number(m[2]) : Number(m[4]);
    const endian = (m[3] ?? m[5] ?? defaultEndian) === 'le';
    if (io.pos + size > io.end) throw new ToolError(`Reading ${type} at byte ${io.pos} needs ${size} bytes but only ${io.end - io.pos} remain.`);
    const view = new DataView(io.bytes.buffer, io.bytes.byteOffset + io.pos, size);
    io.pos += size;
    if (m[4]) return size === 4 ? view.getFloat32(0, endian) : view.getFloat64(0, endian);
    const signed = m[1] === 's';
    switch (size) {
      case 1:
        return signed ? view.getInt8(0) : view.getUint8(0);
      case 2:
        return signed ? view.getInt16(0, endian) : view.getUint16(0, endian);
      case 4:
        return signed ? view.getInt32(0, endian) : view.getUint32(0, endian);
      default: {
        const big = signed ? view.getBigInt64(0, endian) : view.getBigUint64(0, endian);
        return big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big;
      }
    }
  };

  const decode = (bytesIn: Uint8Array, encoding: string): string => {
    const label = encoding.toLowerCase().replace(/_/g, '-');
    try {
      return new TextDecoder(label === 'ascii' ? 'windows-1252' : label).decode(bytesIn);
    } catch {
      return new TextDecoder().decode(bytesIn);
    }
  };

  const parseType = (typeSpec: Spec, io: Stream, name: string, parent: Record<string, unknown> | null, scopes: Spec[], depth: number, initial: Record<string, unknown> = {}): KsyNode => {
    if (depth > 64) throw new ToolError('The description nests types more than 64 levels deep.');
    const values: Record<string, unknown> = { ...initial };
    const children: KsyNode[] = [];
    const start = io.pos;
    const typeScopes = [...scopes, typeSpec];
    const self: Record<string, unknown> = values;
    const scope = (extra: Record<string, unknown> = {}): Scope => ({
      lookup: (id) => {
        if (id in extra) return extra[id];
        if (id === '_io') return { size: io.end - io.start, pos: io.pos - io.start, eof: io.pos >= io.end };
        if (id === '_parent') return parent;
        if (id === '_root') return rootValues;
        if (id in values) return values[id];
        const instance = isObj(typeSpec.instances) ? typeSpec.instances[id] : undefined;
        if (isObj(instance)) {
          const node = parseInstance(id, instance, io, self, typeScopes, depth);
          children.push(node);
          values[id] = node.value;
          return node.value;
        }
        throw new ToolError(`"${id}" is used before it is read (in ${name}).`);
      },
      enumValue: (path) => {
        const parts = path.split('::');
        const label = parts.pop() ?? '';
        const en = findEnum(parts.join('::'), typeScopes);
        if (!en) throw new ToolError(`There is no enum ${parts.join('::')}.`);
        const hit = Object.entries(en).find(([, v]) => v === label || (isObj(v) && v.id === label));
        if (!hit) throw new ToolError(`Enum ${parts.join('::')} has no value ${label}.`);
        return Number(hit[0]);
      },
    });
    const readAttr = (attr: Spec, ctxExtra: Record<string, unknown>): KsyNode => {
      const id = typeof attr.id === 'string' ? attr.id : '_unnamed';
      const sc = scope(ctxExtra);
      const offset = io.pos;
      if (attr.contents !== undefined) {
        const expected: number[] = [];
        for (const part of Array.isArray(attr.contents) ? attr.contents : [attr.contents]) {
          if (typeof part === 'number') expected.push(part);
          else for (const b of new TextEncoder().encode(String(part))) expected.push(b);
        }
        if (io.pos + expected.length > io.end) throw new ToolError(`${id}: the data ends before the expected ${expected.length} bytes.`);
        const got = io.bytes.subarray(io.pos, io.pos + expected.length);
        io.pos += expected.length;
        const mismatch = expected.findIndex((b, i) => got[i] !== b);
        if (mismatch !== -1)
          throw new ToolError(
            `${id}: expected byte 0x${(expected[mismatch] ?? 0).toString(16).padStart(2, '0')} at offset ${offset + mismatch} but found 0x${(got[mismatch] ?? 0).toString(16).padStart(2, '0')}.`,
          );
        return { name: id, offset, size: expected.length, type: 'contents', value: Array.from(got) };
      }
      let type = attr.type;
      if (isObj(type) && type['switch-on'] !== undefined) {
        const on = evaluate(type['switch-on'] as string, sc);
        const cases = isObj(type.cases) ? type.cases : {};
        let chosen: unknown = cases._;
        for (const [k, v] of Object.entries(cases)) {
          if (k === '_') continue;
          const keyValue = /^[A-Za-z_]\w*::/.test(k) ? sc.enumValue(k) : evaluate(k, sc);
          if (keyValue === on || String(keyValue) === String(on)) {
            chosen = v;
            break;
          }
        }
        type = chosen;
      }
      const typeName = typeof type === 'string' ? type : undefined;
      const sizeOf = (): number | undefined => {
        if (attr['size-eos'] === true) return io.end - io.pos;
        if (attr.size !== undefined) return num(evaluate(attr.size as string, sc));
        return undefined;
      };
      const size = sizeOf();
      if (size !== undefined && (size < 0 || io.pos + size > io.end)) throw new ToolError(`${id}: size ${size} at offset ${io.pos} runs past the end of the data (${io.end - io.pos} bytes left).`);
      if (typeName === 'str' || typeName === 'strz') {
        const encoding = typeof attr.encoding === 'string' ? attr.encoding : defaultEncoding;
        let end: number;
        let next: number;
        if (typeName === 'strz' || attr.terminator !== undefined) {
          const terminator = attr.terminator === undefined ? 0 : num(attr.terminator);
          const limit = size !== undefined ? io.pos + size : io.end;
          end = io.pos;
          while (end < limit && io.bytes[end] !== terminator) end++;
          next = size !== undefined ? limit : Math.min(end + (attr.consume === false ? 0 : 1), io.end);
        } else {
          end = io.pos + (size ?? io.end - io.pos);
          next = end;
        }
        const text = decode(io.bytes.subarray(io.pos, end), encoding);
        io.pos = next;
        return { name: id, offset, size: next - offset, type: typeName, value: text };
      }
      if (typeName && PRIMITIVE.test(typeName)) {
        const value = readPrimitive(io, typeName);
        const en = typeof attr.enum === 'string' ? findEnum(attr.enum, typeScopes) : null;
        const label = en ? enumLabel(en, value) : undefined;
        return { name: id, offset, size: io.pos - offset, type: typeName, value, ...(label ? { enumName: label } : {}) };
      }
      if (typeName) {
        const params = /^([\w:]+)\((.*)\)$/.exec(typeName);
        const userType = findType(params?.[1] ?? typeName, typeScopes);
        if (!userType) throw new ToolError(`${id}: there is no type "${typeName}".`);
        const sub: Stream = size !== undefined ? { bytes: io.bytes, pos: io.pos, start: io.pos, end: io.pos + size, bitBuffer: 0, bitCount: 0 } : io;
        const paramValues: Record<string, unknown> = {};
        if (params?.[2] && Array.isArray(userType.params)) {
          const args = params[2].split(',').map((arg) => evaluate(arg.trim(), sc));
          userType.params.forEach((param, index) => {
            if (isObj(param) && typeof param.id === 'string') paramValues[param.id] = args[index];
          });
        }
        const node = parseType(userType, sub, id, self, typeScopes, depth + 1, paramValues);
        if (size !== undefined) io.pos += size;
        return { ...node, name: id, offset, size: io.pos - offset, type: typeName };
      }
      const length = size ?? 0;
      if (size === undefined) throw new ToolError(`${id}: raw bytes need a size, size-eos or a type.`);
      const raw = io.bytes.slice(io.pos, io.pos + length);
      io.pos += length;
      return { name: id, offset, size: length, type: 'bytes', value: raw };
    };
    const readWithRepeat = (attr: Spec): KsyNode | null => {
      const id = typeof attr.id === 'string' ? attr.id : '_unnamed';
      if (attr.if !== undefined && !truthy(evaluate(attr.if as string, scope()))) return null;
      const repeat = attr.repeat;
      if (!repeat) return readAttr(attr, {});
      const items: KsyNode[] = [];
      const offset = io.pos;
      const count = repeat === 'expr' ? num(evaluate(attr['repeat-expr'] as string, scope())) : Number.POSITIVE_INFINITY;
      for (let index = 0; index < Math.min(count, maxRepeat); index++) {
        if (repeat === 'eos' && io.pos >= io.end) break;
        const item = readAttr(attr, { _index: index });
        items.push({ ...item, name: `${id}[${index}]` });
        if (repeat === 'until') {
          const stop = evaluate(attr['repeat-until'] as string, scope({ _: item.value, _index: index }));
          if (truthy(stop)) break;
        }
      }
      if (items.length >= maxRepeat) throw new ToolError(`${id} repeats more than ${maxRepeat.toLocaleString('en')} times; check its repeat settings.`);
      return { name: id, offset, size: io.pos - offset, type: `${typeof attr.type === 'string' ? attr.type : 'bytes'}[]`, value: items.map((item) => item.value), children: items, kind: 'array' };
    };
    if (parent === null) rootValues = values;
    for (const attr of Array.isArray(typeSpec.seq) ? typeSpec.seq : []) {
      if (!isObj(attr)) continue;
      const node = readWithRepeat(attr);
      if (!node) continue;
      children.push(node);
      values[node.name] = node.enumName ?? node.value;
    }
    if (isObj(typeSpec.instances)) {
      for (const [id, instance] of Object.entries(typeSpec.instances)) {
        if (id in values || !isObj(instance)) continue;
        const node = parseInstance(id, instance, io, self, typeScopes, depth);
        children.push(node);
        values[id] = node.value;
      }
    }
    return { name, offset: start, size: io.pos - start, type: 'struct', value: values, children, kind: 'struct' };

    function parseInstance(id: string, instance: Spec, ioIn: Stream, _self: Record<string, unknown>, scopesIn: Spec[], depthIn: number): KsyNode {
      if (instance.value !== undefined) {
        const value = evaluate(instance.value as string, scope());
        return { name: id, offset: ioIn.pos, size: 0, type: 'value', value };
      }
      const saved = ioIn.pos;
      if (instance.pos !== undefined) ioIn.pos = ioIn.start + num(evaluate(instance.pos as string, scope()));
      void scopesIn;
      void depthIn;
      const node = readWithRepeat({ ...instance, id }) ?? { name: id, offset: ioIn.pos, size: 0, type: 'skipped', value: null };
      ioIn.pos = saved;
      return node;
    }
  };
  let rootValues: Record<string, unknown> = {};
  const io: Stream = { bytes, pos: 0, start: 0, end: bytes.length, bitBuffer: 0, bitCount: 0 };
  const root = parseType(spec, io, typeof meta.id === 'string' ? meta.id : 'root', null, [], 0);
  return { root, id: typeof meta.id === 'string' ? meta.id : 'root', consumed: io.pos };
}

/** Plain JSON for the parsed tree: byte arrays become hex strings, enums their names. */
export function toPlain(node: KsyNode): unknown {
  if (node.kind === 'struct') return Object.fromEntries((node.children ?? []).map((child) => [child.name, toPlain(child)]));
  if (node.kind === 'array') return (node.children ?? []).map(toPlain);
  if (node.enumName) return node.enumName;
  if (node.value instanceof Uint8Array) return Array.from(node.value, (b) => b.toString(16).padStart(2, '0')).join(' ');
  if (typeof node.value === 'bigint') return node.value.toString();
  return node.value;
}
