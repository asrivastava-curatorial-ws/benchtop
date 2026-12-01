import { fmt } from '../../lib/eng/num';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const hex = (v: number, w = 8) => `0x${(v >>> 0).toString(16).toUpperCase().padStart(w, '0')}`;

export interface Image {
  /** Address → byte, as contiguous runs. */
  runs: { address: number; bytes: Uint8Array }[];
  start?: number;
  notes: string[];
}

/** Reads Intel HEX, checking every record's checksum. */
export function parseIntelHex(text: string): Image {
  const chunks = new Map<number, number>();
  let base = 0;
  let start: number | undefined;
  const notes: string[] = [];
  let line = 0;
  let ended = false;
  for (const raw of text.split(/\r?\n/)) {
    line++;
    const rec = raw.trim();
    if (!rec) continue;
    if (!rec.startsWith(':')) throw new Error(`Line ${line} does not start with “:”, so this is not Intel HEX.`);
    const bytes =
      rec
        .slice(1)
        .match(/../g)
        ?.map((h) => Number.parseInt(h, 16)) ?? [];
    if (bytes.some(Number.isNaN) || bytes.length < 5) throw new Error(`Line ${line} is not a valid record.`);
    const count = bytes[0] as number;
    const address = ((bytes[1] as number) << 8) | (bytes[2] as number);
    const type = bytes[3] as number;
    if (bytes.length !== count + 5) throw new Error(`Line ${line}: the byte count says ${count}, but the record has ${bytes.length - 5} data bytes.`);
    const sum = bytes.reduce((s, b) => (s + b) & 0xff, 0);
    if (sum !== 0) notes.push(`Line ${line}: bad checksum.`);
    const data = bytes.slice(4, 4 + count);
    if (type === 0)
      data.forEach((b, i) => {
        chunks.set(base + address + i, b);
      });
    else if (type === 1) {
      ended = true;
      break;
    } else if (type === 2) base = (((data[0] as number) << 8) | (data[1] as number)) * 16;
    else if (type === 4) base = (((data[0] as number) << 8) | (data[1] as number)) * 65536;
    else if (type === 3) start = (((data[0] as number) << 8) | (data[1] as number)) * 16 + (((data[2] as number) << 8) | (data[3] as number));
    else if (type === 5) start = (((data[0] as number) << 24) | ((data[1] as number) << 16) | ((data[2] as number) << 8) | (data[3] as number)) >>> 0;
  }
  if (!ended) notes.push('No end-of-file record: the file may be cut short.');
  const addresses = [...chunks.keys()].sort((a, b) => a - b);
  const runs: { address: number; bytes: Uint8Array }[] = [];
  let i = 0;
  while (i < addresses.length) {
    let j = i;
    while (j + 1 < addresses.length && (addresses[j + 1] as number) === (addresses[j] as number) + 1) j++;
    const first = addresses[i] as number;
    runs.push({ address: first, bytes: Uint8Array.from(addresses.slice(i, j + 1).map((a) => chunks.get(a) as number)) });
    i = j + 1;
  }
  return { runs, start, notes };
}

const UF2_FAMILIES: Record<number, string> = {
  3834380118: 'Raspberry Pi RP2040',
  3834380121: 'Raspberry Pi RP2350 (Arm, secure)',
  3834380123: 'Raspberry Pi RP2350 (RISC-V)',
  475996592: 'ESP32',
  3218951918: 'ESP32-S2',
  3296614247: 'ESP32-S3',
  3559628908: 'ESP32-C3',
  2913282112: 'Nordic nRF52840',
  1760373640: 'Microchip SAMD21',
  1427194976: 'Microchip SAMD51',
  1467308631: 'ST STM32F4',
  1591873650: 'ST STM32F1',
  374814231: 'Microchip ATmega32',
};

export function parseUf2(bytes: Uint8Array): Image & { family?: string; blocks: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const notes: string[] = [];
  const chunks = new Map<number, Uint8Array>();
  let family: string | undefined;
  let expected = -1;
  const seen = new Set<number>();
  for (let off = 0; off + 512 <= bytes.length; off += 512) {
    if (view.getUint32(off, true) !== 0x0a324655 || view.getUint32(off + 4, true) !== 0x9e5d5157 || view.getUint32(off + 508, true) !== 0x0ab16f30) {
      notes.push(`Block at ${off} has bad magic numbers.`);
      continue;
    }
    const flags = view.getUint32(off + 8, true);
    const address = view.getUint32(off + 12, true);
    const size = view.getUint32(off + 16, true);
    const index = view.getUint32(off + 20, true);
    const count = view.getUint32(off + 24, true);
    if (flags & 0x2000) family = UF2_FAMILIES[view.getUint32(off + 28, true)] ?? hex(view.getUint32(off + 28, true));
    if (flags & 0x1) continue;
    if (expected >= 0 && count !== expected) notes.push('Blocks disagree about the total block count.');
    expected = count;
    seen.add(index);
    chunks.set(address, bytes.slice(off + 32, off + 32 + Math.min(476, size)));
  }
  if (expected >= 0 && seen.size !== expected) notes.push(`${expected - seen.size} of ${expected} blocks are missing.`);
  const runs = [...chunks].sort((a, b) => a[0] - b[0]).map(([address, data]) => ({ address, bytes: data }));
  return { runs: mergeRuns(runs), notes, family, blocks: seen.size };
}

function mergeRuns(runs: { address: number; bytes: Uint8Array }[]) {
  const out: { address: number; bytes: Uint8Array }[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && last.address + last.bytes.length === run.address) {
      const joined = new Uint8Array(last.bytes.length + run.bytes.length);
      joined.set(last.bytes);
      joined.set(run.bytes, last.bytes.length);
      last.bytes = joined;
    } else out.push({ ...run });
  }
  return out;
}

const MACHINES: Record<number, string> = { 3: 'x86', 8: 'MIPS', 20: 'PowerPC', 40: 'Arm', 62: 'x86-64', 83: 'AVR', 94: 'Xtensa (ESP32)', 105: 'MSP430', 183: 'AArch64', 243: 'RISC-V' };

export function parseElf(bytes: Uint8Array): { fields: Field[]; notes: string[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const is64 = bytes[4] === 2;
  const little = bytes[5] === 1;
  const u16 = (o: number) => view.getUint16(o, little);
  const u32 = (o: number) => view.getUint32(o, little);
  const addr = (o: number) => (is64 ? Number(view.getBigUint64(o, little)) : u32(o));
  const machine = u16(18);
  const entry = addr(24);
  const shoff = is64 ? addr(40) : u32(32);
  const shentsize = u16(is64 ? 58 : 46);
  const shnum = u16(is64 ? 60 : 48);
  const shstrndx = u16(is64 ? 62 : 50);
  const sections: { name: number; type: number; flags: number; addr: number; offset: number; size: number; link: number; entsize: number }[] = [];
  for (let i = 0; i < shnum; i++) {
    const o = shoff + i * shentsize;
    if (o + shentsize > bytes.length) break;
    sections.push(
      is64
        ? { name: u32(o), type: u32(o + 4), flags: Number(view.getBigUint64(o + 8, little)), addr: addr(o + 16), offset: addr(o + 24), size: addr(o + 32), link: u32(o + 40), entsize: addr(o + 56) }
        : { name: u32(o), type: u32(o + 4), flags: u32(o + 8), addr: u32(o + 12), offset: u32(o + 16), size: u32(o + 20), link: u32(o + 24), entsize: u32(o + 36) },
    );
  }
  const strings = (section: { offset: number } | undefined, at: number) => {
    if (!section) return '';
    let end = section.offset + at;
    while (end < bytes.length && bytes[end] !== 0) end++;
    return new TextDecoder().decode(bytes.subarray(section.offset + at, end));
  };
  const names = sections.map((s) => strings(sections[shstrndx], s.name));
  let flash = 0;
  let ram = 0;
  const rows: string[] = [];
  sections.forEach((s, i) => {
    const name = names[i] ?? '';
    if (!name || s.size === 0) return;
    const alloc = (s.flags & 2) !== 0;
    const write = (s.flags & 1) !== 0;
    const nobits = s.type === 8;
    if (alloc && !nobits) flash += s.size;
    if (alloc && (write || nobits)) ram += s.size;
    if (alloc) rows.push(`${name} ${fmt(s.size, 9)} bytes at ${hex(s.addr)}`);
  });
  // Largest symbols.
  const symtab = sections.find((s) => s.type === 2);
  const top: { name: string; size: number }[] = [];
  if (symtab) {
    const strtab = sections[symtab.link];
    const ent = symtab.entsize || (is64 ? 24 : 16);
    for (let o = symtab.offset; o + ent <= symtab.offset + symtab.size; o += ent) {
      const nameAt = u32(o);
      const size = is64 ? Number(view.getBigUint64(o + 16, little)) : u32(o + 8);
      const info = bytes[is64 ? o + 4 : o + 12] ?? 0;
      if (size > 0 && (info & 0xf) <= 2) top.push({ name: strings(strtab, nameAt), size });
    }
    top.sort((a, b) => b.size - a.size);
  }
  const fields: Field[] = [
    { label: 'Format', value: `ELF${is64 ? '64' : '32'}, ${little ? 'little' : 'big'}-endian, ${MACHINES[machine] ?? `machine ${machine}`}` },
    { label: 'Entry point', value: hex(entry), mono: true },
    { label: 'Flash (code and initialised data)', value: `${fmt(flash, 9)} bytes`, mono: true },
    { label: 'RAM (data and bss)', value: `${fmt(ram, 9)} bytes`, mono: true },
    { label: 'Sections in memory', value: rows.join('; '), mono: true },
  ];
  if (top.length)
    fields.push({
      label: 'Largest symbols',
      value: top
        .slice(0, 12)
        .map((s) => `${s.name} ${s.size}`)
        .join(', '),
      mono: true,
    });
  return { fields, notes: [] };
}

export default defineTextTool({
  input: { label: 'Firmware file (HEX, BIN, ELF or UF2)', binary: true, accept: '.hex,.ihex,.bin,.elf,.uf2,.axf,.out', placeholder: ':10000000…' },
  output: { label: 'Memory map' },
  options: [
    { key: 'base', label: 'Load address of a raw .bin', type: 'text', default: '0x08000000', mono: true },
    { key: 'convert', label: 'Also make a .bin of the image', type: 'toggle', default: false },
  ],
  run(input, o, ctx) {
    const bytes = ctx.file ? ctx.file.bytes : new TextEncoder().encode(input);
    if (!bytes.length) throw new ToolError('Choose or paste a firmware file.');
    const text = ctx.file ? '' : input;
    const isHex = ctx.file ? bytes[0] === 0x3a : text.trimStart().startsWith(':');
    let image: Image;
    let kind: string;
    const fields: Field[] = [];
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
      const elf = parseElf(bytes);
      return { fields: elf.fields, warnings: elf.notes, output: elf.fields.map((f) => `${f.label}: ${f.value}`).join('\n') };
    }
    if (bytes.length >= 512 && new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === 0x0a324655) {
      const uf2 = parseUf2(bytes);
      image = uf2;
      kind = `UF2, ${uf2.blocks} blocks${uf2.family ? `, for ${uf2.family}` : ''}`;
    } else if (isHex) {
      image = parseIntelHex(ctx.file ? new TextDecoder().decode(bytes) : text);
      kind = 'Intel HEX';
    } else {
      const base = Number(o.base) || 0;
      image = { runs: [{ address: base, bytes }], notes: [] };
      kind = 'Raw binary';
      // A Cortex-M vector table starts with the stack pointer (in RAM) and the reset handler (odd: Thumb).
      if (bytes.length >= 8) {
        const view = new DataView(bytes.buffer, bytes.byteOffset);
        const sp = view.getUint32(0, true);
        const reset = view.getUint32(4, true);
        if ((sp & 0xfff00000) === 0x20000000 && reset & 1)
          fields.push({ label: 'Looks like a Cortex-M vector table', value: `stack ${hex(sp)}, reset handler ${hex(reset & ~1)}`, mono: true, tone: 'ok' });
      }
    }
    const total = image.runs.reduce((s, r) => s + r.bytes.length, 0);
    const all = new Uint8Array(total);
    let at = 0;
    for (const run of image.runs) {
      all.set(run.bytes, at);
      at += run.bytes.length;
    }
    fields.unshift(
      { label: 'Format', value: kind },
      { label: 'Data bytes', value: fmt(total, 10), mono: true },
      {
        label: 'Address range',
        value: image.runs.length ? `${hex(image.runs[0]?.address ?? 0)} – ${hex((image.runs[image.runs.length - 1]?.address ?? 0) + (image.runs[image.runs.length - 1]?.bytes.length ?? 1) - 1)}` : '—',
        mono: true,
      },
      { label: 'Blocks of contiguous data', value: String(image.runs.length), mono: true },
      { label: 'CRC-32 of the data', value: hex(crc32(all)), mono: true },
    );
    if (image.start !== undefined) fields.push({ label: 'Start address', value: hex(image.start), mono: true });
    const erased = all.filter((b) => b === 0xff).length;
    fields.push({ label: 'Erased (0xFF) bytes', value: `${fmt((100 * erased) / Math.max(1, total), 4)} %`, mono: true });
    const map = image.runs.map((r) => `${hex(r.address)} – ${hex(r.address + r.bytes.length - 1)}  ${fmt(r.bytes.length, 10)} bytes`).join('\n');
    let binary: { name: string; mime: string; bytes: Uint8Array } | undefined;
    if (o.convert && image.runs.length) {
      const first = image.runs[0]?.address ?? 0;
      const last = image.runs[image.runs.length - 1] as { address: number; bytes: Uint8Array };
      const size = last.address + last.bytes.length - first;
      if (size > 64 * 1024 * 1024) throw new Error('The image spans more than 64 MB of addresses; a .bin would be mostly padding.');
      const flat = new Uint8Array(size).fill(0xff);
      for (const run of image.runs) flat.set(run.bytes, run.address - first);
      binary = { name: `firmware-${hex(first)}.bin`, mime: 'application/octet-stream', bytes: flat };
    }
    return { fields, warnings: image.notes, output: map, binary };
  },
});
