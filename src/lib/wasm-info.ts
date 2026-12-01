/** Reads the section layout, imports and exports of a WebAssembly binary. */
import { ToolError } from './errors';

export interface WasmSection {
  readonly id: number;
  readonly name: string;
  readonly offset: number;
  readonly size: number;
  readonly count?: number;
}

export interface WasmImport {
  readonly module: string;
  readonly name: string;
  readonly kind: string;
  readonly detail: string;
}

export interface WasmExport {
  readonly name: string;
  readonly kind: string;
  readonly index: number;
}

export interface WasmInfo {
  readonly version: number;
  readonly sections: WasmSection[];
  readonly imports: WasmImport[];
  readonly exports: WasmExport[];
  readonly types: string[];
  readonly functions: number[];
  readonly memories: string[];
  readonly start?: number;
  readonly names: Map<number, string>;
  readonly customs: string[];
}

const SECTION_NAMES = ['custom', 'type', 'import', 'function', 'table', 'memory', 'global', 'export', 'start', 'element', 'code', 'data', 'data count', 'tag'];
const KINDS = ['func', 'table', 'memory', 'global', 'tag'];
const VALTYPES: Record<number, string> = { 127: 'i32', 126: 'i64', 125: 'f32', 124: 'f64', 123: 'v128', 112: 'funcref', 111: 'externref' };

class Bytes {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  u8(): number {
    if (this.pos >= this.b.length) throw new ToolError(`The module ends unexpectedly at byte ${this.pos}.`);
    return this.b[this.pos++] ?? 0;
  }
  uleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = this.u8();
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
      if (shift > 35) throw new ToolError(`A LEB128 number is too long at byte ${this.pos}.`);
    }
  }
  name(): string {
    const length = this.uleb();
    if (this.pos + length > this.b.length) throw new ToolError(`A name runs past the end of the module at byte ${this.pos}.`);
    const text = new TextDecoder().decode(this.b.subarray(this.pos, this.pos + length));
    this.pos += length;
    return text;
  }
  limits(): string {
    const flags = this.u8();
    const min = this.uleb();
    const max = flags & 1 ? this.uleb() : undefined;
    return `${min}${max !== undefined ? `..${max}` : ''}${flags & 2 ? ' shared' : ''}${flags & 4 ? ' i64' : ''}`;
  }
  valtype(): string {
    const code = this.u8();
    if (code === 0x63 || code === 0x64) return `(ref ${code === 0x63 ? 'null ' : ''}${this.uleb()})`;
    return VALTYPES[code] ?? `0x${code.toString(16)}`;
  }
}

export function readWasmInfo(bytes: Uint8Array): WasmInfo {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) throw new ToolError('This is not a WebAssembly binary: it does not start with \\0asm.');
  const r = new Bytes(bytes);
  r.pos = 4;
  const version = (r.u8() | (r.u8() << 8) | (r.u8() << 16) | (r.u8() << 24)) >>> 0;
  const info: WasmInfo = { version, sections: [], imports: [], exports: [], types: [], functions: [], memories: [], names: new Map(), customs: [] };
  let start: number | undefined;
  let importedFuncs = 0;
  while (r.pos < bytes.length) {
    const id = r.u8();
    const size = r.uleb();
    const offset = r.pos;
    const end = offset + size;
    if (end > bytes.length) throw new ToolError(`Section ${SECTION_NAMES[id] ?? id} claims ${size} bytes but the file ends at ${bytes.length}.`);
    let count: number | undefined;
    const body = new Bytes(bytes.subarray(0, end));
    body.pos = offset;
    try {
      switch (id) {
        case 0: {
          const name = body.name();
          info.customs.push(name);
          if (name === 'name') {
            while (body.pos < end) {
              const sub = body.u8();
              const subSize = body.uleb();
              const subEnd = body.pos + subSize;
              if (sub === 1) {
                const n = body.uleb();
                for (let i = 0; i < n; i++) info.names.set(body.uleb(), body.name());
              }
              body.pos = subEnd;
            }
          }
          break;
        }
        case 1:
          count = body.uleb();
          for (let i = 0; i < count; i++) {
            const form = body.u8();
            if (form !== 0x60) {
              info.types.push(`(type form 0x${form.toString(16)})`);
              break;
            }
            const params = Array.from({ length: body.uleb() }, () => body.valtype());
            const results = Array.from({ length: body.uleb() }, () => body.valtype());
            info.types.push(`(func${params.length ? ` (param ${params.join(' ')})` : ''}${results.length ? ` (result ${results.join(' ')})` : ''})`);
          }
          break;
        case 2:
          count = body.uleb();
          for (let i = 0; i < count; i++) {
            const module = body.name();
            const name = body.name();
            const kind = body.u8();
            let detail = '';
            if (kind === 0) {
              const type = body.uleb();
              detail = info.types[type] ?? `type ${type}`;
              importedFuncs++;
            } else if (kind === 1) detail = `${body.valtype()} ${body.limits()}`;
            else if (kind === 2) detail = body.limits();
            else if (kind === 3) detail = `${body.valtype()}${body.u8() ? ' mutable' : ''}`;
            else if (kind === 4) {
              body.u8();
              detail = `type ${body.uleb()}`;
            }
            info.imports.push({ module, name, kind: KINDS[kind] ?? `kind ${kind}`, detail });
          }
          break;
        case 3:
          count = body.uleb();
          for (let i = 0; i < count; i++) info.functions.push(body.uleb());
          break;
        case 5:
          count = body.uleb();
          for (let i = 0; i < count; i++) info.memories.push(body.limits());
          break;
        case 7:
          count = body.uleb();
          for (let i = 0; i < count; i++) {
            const name = body.name();
            const kind = body.u8();
            info.exports.push({ name, kind: KINDS[kind] ?? `kind ${kind}`, index: body.uleb() });
          }
          break;
        case 8:
          start = body.uleb();
          break;
        case 4:
        case 6:
        case 9:
        case 10:
        case 11:
          count = body.uleb();
          break;
        default:
          break;
      }
    } catch (error) {
      throw new ToolError(`Section ${SECTION_NAMES[id] ?? id} at byte ${offset} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    info.sections.push({
      id,
      name: id === 0 ? `custom “${info.customs[info.customs.length - 1] ?? ''}”` : (SECTION_NAMES[id] ?? `unknown ${id}`),
      offset,
      size,
      ...(count !== undefined ? { count } : {}),
    });
    r.pos = end;
  }
  void importedFuncs;
  return start === undefined ? info : { ...info, start };
}

/** The signature of function `index` (imports first, then the module's own functions). */
export function functionType(info: WasmInfo, index: number): string {
  const imported = info.imports.filter((item) => item.kind === 'func');
  if (index < imported.length) return imported[index]?.detail ?? '';
  return info.types[info.functions[index - imported.length] ?? -1] ?? '';
}
