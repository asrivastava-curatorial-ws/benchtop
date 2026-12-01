/** Memory images: Intel HEX and Motorola S-record in and out, C arrays, and the usual checksums. */
import { ToolError } from './errors';

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');

/** Reads Intel HEX (record types 00, 01, 02, 04; 03 and 05 are accepted and ignored). */
export function parseIntelHex(text: string): { bytes: Uint8Array; base: number; used: number } {
  const chunks: { at: number; data: number[] }[] = [];
  let upper = 0;
  let lineNo = 0;
  for (const raw of text.split(/\r?\n/)) {
    lineNo += 1;
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith(':') || !/^:[0-9A-Fa-f]+$/.test(line) || line.length % 2 === 0) throw new ToolError(`Line ${lineNo} is not an Intel HEX record.`);
    const b = (line.slice(1).match(/../g) ?? []).map((h) => Number.parseInt(h, 16));
    const count = b[0] ?? 0;
    if (b.length !== count + 5) throw new ToolError(`Line ${lineNo} says ${count} data bytes but has ${b.length - 5}.`);
    if (b.reduce((a, x) => a + x, 0) % 256 !== 0) throw new ToolError(`Line ${lineNo} has a wrong checksum.`);
    const address = ((b[1] ?? 0) << 8) | (b[2] ?? 0);
    const type = b[3];
    const data = b.slice(4, 4 + count);
    if (type === 0) chunks.push({ at: upper + address, data });
    else if (type === 1) break;
    else if (type === 2) upper = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) * 16;
    else if (type === 4) upper = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) * 65536;
  }
  if (!chunks.length) return { bytes: new Uint8Array(0), base: 0, used: 0 };
  const base = Math.min(...chunks.map((c) => c.at));
  const end = Math.max(...chunks.map((c) => c.at + c.data.length));
  if (end - base > 16 * 1024 * 1024) throw new ToolError('The image spans more than 16 MB.');
  const bytes = new Uint8Array(end - base).fill(0xff);
  let used = 0;
  for (const c of chunks) {
    bytes.set(c.data, c.at - base);
    used += c.data.length;
  }
  return { bytes, base, used };
}

export function toIntelHex(bytes: Uint8Array, base = 0, perLine = 16): string {
  const out: string[] = [];
  let upper = -1;
  for (let i = 0; i < bytes.length; i += perLine) {
    const at = base + i;
    const hi = Math.floor(at / 65536);
    if (hi !== upper) {
      upper = hi;
      const rec = [2, 0, 0, 4, (hi >> 8) & 255, hi & 255];
      out.push(`:${rec.map(hex2).join('')}${hex2((256 - (rec.reduce((a, x) => a + x, 0) % 256)) % 256)}`);
    }
    const data = Array.from(bytes.subarray(i, Math.min(bytes.length, i + perLine)));
    const rec = [data.length, (at >> 8) & 255, at & 255, 0, ...data];
    out.push(`:${rec.map(hex2).join('')}${hex2((256 - (rec.reduce((a, x) => a + x, 0) % 256)) % 256)}`);
  }
  out.push(':00000001FF');
  return `${out.join('\n')}\n`;
}

/** Reads Motorola S-records (S1/S2/S3 data). */
export function parseSrec(text: string): { bytes: Uint8Array; base: number; used: number } {
  const chunks: { at: number; data: number[] }[] = [];
  let lineNo = 0;
  for (const raw of text.split(/\r?\n/)) {
    lineNo += 1;
    const line = raw.trim();
    if (!line) continue;
    const m = /^S([0-9])([0-9A-Fa-f]+)$/.exec(line);
    if (!m) throw new ToolError(`Line ${lineNo} is not an S-record.`);
    const kind = Number(m[1]);
    const b = ((m[2] ?? '').match(/../g) ?? []).map((h) => Number.parseInt(h, 16));
    if (b.length !== (b[0] ?? 0) + 1) throw new ToolError(`Line ${lineNo} has the wrong length.`);
    if ((b.reduce((a, x) => a + x, 0) & 255) !== 255) throw new ToolError(`Line ${lineNo} has a wrong checksum.`);
    const width = kind === 1 ? 2 : kind === 2 ? 3 : kind === 3 ? 4 : 0;
    if (!width) continue;
    const at = b.slice(1, 1 + width).reduce((a, x) => a * 256 + x, 0);
    chunks.push({ at, data: b.slice(1 + width, b.length - 1) });
  }
  if (!chunks.length) return { bytes: new Uint8Array(0), base: 0, used: 0 };
  const base = Math.min(...chunks.map((c) => c.at));
  const end = Math.max(...chunks.map((c) => c.at + c.data.length));
  const bytes = new Uint8Array(end - base).fill(0xff);
  let used = 0;
  for (const c of chunks) {
    bytes.set(c.data, c.at - base);
    used += c.data.length;
  }
  return { bytes, base, used };
}

export function toSrec(bytes: Uint8Array, base = 0, perLine = 16): string {
  const top = base + bytes.length;
  const width = top <= 0x10000 ? 2 : top <= 0x1000000 ? 3 : 4;
  const kind = width - 1;
  const rec = (k: number, fields: number[]) => {
    const body = [fields.length + 1, ...fields];
    return `S${k}${body.map(hex2).join('')}${hex2(255 - (body.reduce((a, x) => a + x, 0) & 255))}`;
  };
  const addr = (a: number) => Array.from({ length: width }, (_, i) => Math.floor(a / 256 ** (width - 1 - i)) & 255);
  const out = [rec(0, [0, 0, ...new TextEncoder().encode('benchtop')])];
  for (let i = 0; i < bytes.length; i += perLine) out.push(rec(kind, [...addr(base + i), ...bytes.subarray(i, Math.min(bytes.length, i + perLine))]));
  out.push(rec(10 - kind, addr(base)));
  return `${out.join('\n')}\n`;
}

export function toCArray(bytes: Uint8Array, name = 'eeprom_image'): string {
  const rows: string[] = [];
  for (let i = 0; i < bytes.length; i += 12) rows.push(`  ${Array.from(bytes.subarray(i, i + 12), (b) => `0x${hex2(b)}`).join(', ')},`);
  return `#include <stdint.h>\n\n/* ${bytes.length} bytes */\nconst uint8_t ${name}[${bytes.length}] = {\n${rows.join('\n')}\n};\n`;
}

export function crc16Ccitt(bytes: Uint8Array, init = 0xffff): number {
  let crc = init;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function crc16Modbus(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

let crcTable: Uint32Array | null = null;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = (crcTable[(crc ^ b) & 255] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export const sum8 = (bytes: Uint8Array): number => bytes.reduce((a, b) => (a + b) & 255, 0);
export const xor8 = (bytes: Uint8Array): number => bytes.reduce((a, b) => a ^ b, 0);
/** The byte that makes the 8-bit sum of the range zero (two's complement). */
export const twosComplement8 = (bytes: Uint8Array): number => (256 - sum8(bytes)) & 255;
