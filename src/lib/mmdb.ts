/** Reading MaxMind DB files (.mmdb), the format DB-IP and MaxMind publish IP databases in. */
import { ToolError } from './errors';

const MARKER = [0xab, 0xcd, 0xef, 0x4d, 0x61, 0x78, 0x4d, 0x69, 0x6e, 0x64, 0x2e, 0x63, 0x6f, 0x6d];

export class Mmdb {
  readonly metadata: Record<string, unknown>;
  private readonly nodeCount: number;
  private readonly recordSize: number;
  private readonly ipVersion: number;
  private readonly dataStart: number;
  private ipv4Start = 0;

  constructor(private readonly b: Uint8Array) {
    let at = -1;
    for (let i = b.length - MARKER.length; i >= Math.max(0, b.length - 128 * 1024); i--) {
      if (MARKER.every((x, k) => b[i + k] === x)) {
        at = i + MARKER.length;
        break;
      }
    }
    if (at < 0) throw new ToolError('This is not a MaxMind DB (.mmdb) file.');
    this.metadata = this.decode(at, at)[0] as Record<string, unknown>;
    this.nodeCount = Number(this.metadata.node_count);
    this.recordSize = Number(this.metadata.record_size);
    this.ipVersion = Number(this.metadata.ip_version);
    if (![24, 28, 32].includes(this.recordSize)) throw new ToolError(`Record size ${this.recordSize} is not supported.`);
    this.dataStart = (this.nodeCount * this.recordSize * 2) / 8 + 16;
    if (this.ipVersion === 6) {
      let node = 0;
      for (let i = 0; i < 96 && node < this.nodeCount; i++) node = this.record(node, 0);
      this.ipv4Start = node;
    }
  }

  private record(node: number, side: 0 | 1): number {
    const b = this.b;
    const bytes = (this.recordSize * 2) / 8;
    const o = node * bytes;
    if (this.recordSize === 24) {
      const p = o + side * 3;
      return ((b[p] as number) << 16) | ((b[p + 1] as number) << 8) | (b[p + 2] as number);
    }
    if (this.recordSize === 28) {
      const middle = b[o + 3] as number;
      return side === 0
        ? (((middle & 0xf0) << 20) | ((b[o] as number) << 16) | ((b[o + 1] as number) << 8) | (b[o + 2] as number)) >>> 0
        : (((middle & 0x0f) << 24) | ((b[o + 4] as number) << 16) | ((b[o + 5] as number) << 8) | (b[o + 6] as number)) >>> 0;
    }
    const p = o + side * 4;
    return (((b[p] as number) << 24) | ((b[p + 1] as number) << 16) | ((b[p + 2] as number) << 8) | (b[p + 3] as number)) >>> 0;
  }

  /** Decodes the value at `offset`, resolving pointers against `base` (the data section start). */
  private decode(offset: number, base: number): [unknown, number] {
    const b = this.b;
    const ctrl = b[offset++] as number;
    let type = ctrl >> 5;
    if (type === 1) {
      const size = (ctrl >> 3) & 3;
      const v = ctrl & 7;
      let pointer: number;
      if (size === 0) pointer = (v << 8) | (b[offset++] as number);
      else if (size === 1) pointer = ((v << 16) | ((b[offset] as number) << 8) | (b[offset + 1] as number)) + 2048;
      else if (size === 2) pointer = ((v << 24) | ((b[offset] as number) << 16) | ((b[offset + 1] as number) << 8) | (b[offset + 2] as number)) + 526336;
      else pointer = (((b[offset] as number) << 24) | ((b[offset + 1] as number) << 16) | ((b[offset + 2] as number) << 8) | (b[offset + 3] as number)) >>> 0;
      offset += size === 3 ? 4 : size;
      return [this.decode(base + pointer, base)[0], offset];
    }
    if (type === 0) type = 7 + (b[offset++] as number);
    let size = ctrl & 31;
    if (size === 29) size = 29 + (b[offset++] as number);
    else if (size === 30) {
      size = 285 + (((b[offset] as number) << 8) | (b[offset + 1] as number));
      offset += 2;
    } else if (size === 31) {
      size = 65821 + (((b[offset] as number) << 16) | ((b[offset + 1] as number) << 8) | (b[offset + 2] as number));
      offset += 3;
    }
    const uint = () => {
      let v = 0;
      for (let i = 0; i < size; i++) v = v * 256 + (b[offset + i] as number);
      return v;
    };
    switch (type) {
      case 2:
        return [new TextDecoder().decode(b.subarray(offset, offset + size)), offset + size];
      case 3:
        return [new DataView(b.buffer, b.byteOffset + offset, 8).getFloat64(0), offset + 8];
      case 4:
        return [b.slice(offset, offset + size), offset + size];
      case 5:
      case 6:
      case 9:
      case 10:
        return [uint(), offset + size];
      case 8: {
        let v = uint();
        if (size === 4 && v >= 2 ** 31) v -= 2 ** 32;
        return [v, offset + size];
      }
      case 7: {
        const map: Record<string, unknown> = {};
        for (let i = 0; i < size; i++) {
          const [k, o1] = this.decode(offset, base);
          const [v, o2] = this.decode(o1, base);
          map[String(k)] = v;
          offset = o2;
        }
        return [map, offset];
      }
      case 11: {
        const list: unknown[] = [];
        for (let i = 0; i < size; i++) {
          const [v, o1] = this.decode(offset, base);
          list.push(v);
          offset = o1;
        }
        return [list, offset];
      }
      case 14:
        return [size !== 0, offset];
      case 15:
        return [new DataView(b.buffer, b.byteOffset + offset, 4).getFloat32(0), offset + 4];
      default:
        throw new ToolError(`Unknown data type ${type} in the database.`);
    }
  }

  /** The record for an IPv4 or IPv6 address, with the length of the network prefix it came from. */
  lookup(ip: string): { data: unknown; prefix: number } | null {
    const bits = toBits(ip);
    if (!bits) throw new ToolError(`"${ip}" is not an IP address.`);
    let node = bits.length === 32 && this.ipVersion === 6 ? this.ipv4Start : 0;
    let i = 0;
    for (; i < bits.length && node < this.nodeCount; i++) node = this.record(node, bits[i] as 0 | 1);
    if (node === this.nodeCount) return null;
    if (node < this.nodeCount) return null;
    const offset = node - this.nodeCount - 16 + this.dataStart;
    return { data: this.decode(offset, this.dataStart)[0], prefix: i };
  }
}

export function toBits(ip: string): (0 | 1)[] | null {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (v4) {
    const parts = v4.slice(1).map(Number);
    if (parts.some((p) => p > 255)) return null;
    return parts.flatMap((p) => Array.from({ length: 8 }, (_, k) => ((p >> (7 - k)) & 1) as 0 | 1));
  }
  const text = ip.trim().replace(/^\[|\]$/g, '');
  if (!/^[0-9a-f:.]+$/i.test(text) || !text.includes(':')) return null;
  const [head = '', tail = ''] = text.split('::');
  if (text.split('::').length > 2) return null;
  const groups = (s: string) => (s ? s.split(':') : []);
  let h = groups(head);
  let t = groups(tail);
  const last = (t.length ? t : h)[(t.length ? t : h).length - 1] ?? '';
  if (last.includes('.')) {
    const v4bits = toBits(last);
    if (!v4bits) return null;
    const hex = [0, 16].map((s) => Number.parseInt(v4bits.slice(s, s + 16).join(''), 2).toString(16));
    if (t.length) t = [...t.slice(0, -1), ...hex];
    else h = [...h.slice(0, -1), ...hex];
  }
  if (!text.includes('::') && h.length !== 8) return null;
  const all = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (all.length !== 8) return null;
  return all.flatMap((g) => {
    const n = Number.parseInt(g, 16);
    return Array.from({ length: 16 }, (_, k) => ((n >> (15 - k)) & 1) as 0 | 1);
  });
}
