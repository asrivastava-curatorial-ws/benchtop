/** Looking into finished DOS programs and changing them: their header, their texts, and what has packed them. */
import { ToolError } from '../errors';
import { dosBytes, fromDos } from './ctext';

export interface Facts {
  readonly kind: 'com' | 'exe' | 'other';
  /** What it is, in words. */
  readonly name: string;
  /** Where the program itself begins in the file. */
  readonly image: number;
  readonly imageEnd: number;
  /** Where it starts: segment (from the beginning of the program) and offset. */
  readonly cs: number;
  readonly ip: number;
  readonly ss: number;
  readonly sp: number;
  /** Paragraphs of 16 bytes it wants beside itself. */
  readonly min: number;
  readonly max: number;
  /** Places in the file where DOS adds the address of the program while loading. */
  readonly fixes: readonly number[];
  /** Squeezed by one of the packers of the time: its texts cannot be seen then. */
  readonly packer: string;
  readonly rows: readonly (readonly [string, string])[];
}
const hex = (n: number, w = 4): string => n.toString(16).toUpperCase().padStart(w, '0');
const has = (b: Uint8Array, at: number, t: string): boolean => [...t].every((c, i) => b[at + i] === c.charCodeAt(0));
const find = (b: Uint8Array, t: string, to: number): boolean => {
  for (let i = 0; i < Math.min(b.length, to); i++) if (has(b, i, t)) return true;
  return false;
};

export function factsOf(b: Uint8Array): Facts {
  const w = (at: number) => b[at] | (b[at + 1] << 8);
  const size: [string, string] = ['Size', `${b.length.toLocaleString('en-IN')} bytes`];
  if (b.length < 28 || !(has(b, 0, 'MZ') || has(b, 0, 'ZM'))) {
    const ok = b.length <= 65_280;
    const packer = find(b, 'UPX!', 1024) ? 'UPX' : find(b, 'PKLITE', 200) ? 'PKLITE' : has(b, 0, '\xe9') && find(b, 'diet', 200) ? 'DIET' : '';
    return {
      kind: ok ? 'com' : 'other',
      name: ok ? '.COM program: everything in one segment' : 'Not a DOS program',
      image: 0,
      imageEnd: b.length,
      cs: ok ? -16 : 0,
      ip: ok ? 0x100 : 0,
      ss: 0,
      sp: 0xfffe,
      min: 0,
      max: 0,
      fixes: [],
      packer,
      rows: [size, ['Starts at', ok ? '0100' : '0000'], ...(packer ? [['Packed with', packer] as [string, string]] : [])],
    };
  }
  const image = w(8) * 16;
  const [last, pages] = [w(2), w(4)];
  const end = Math.min(b.length, pages * 512 - (last ? 512 - last : 0));
  const later = b.length > 0x40 && w(0x18) >= 0x40 ? w(0x3c) | (w(0x3e) << 16) : 0;
  const mark = later > 0 && later < b.length - 2 ? fromDos(b.subarray(later, later + 2)) : '';
  const newer = { NE: 'Windows or OS/2 program (16 bits)', LE: 'program for a DOS extender (32 bits)', LX: 'OS/2 program', PE: 'Windows program' }[mark];
  const fixes: number[] = [];
  const cs = (w(0x16) << 16) >> 16;
  for (let i = 0; i < w(6); i++) {
    const at = w(0x18) + i * 4;
    if (at + 4 <= b.length) fixes.push(image + w(at + 2) * 16 + w(at));
  }
  const start = image + cs * 16 + w(0x14);
  const packer =
    has(b, 0x1c, 'LZ09') || has(b, 0x1c, 'LZ91')
      ? 'LZEXE'
      : has(b, 0x1e, 'PKLITE') || has(b, 0x1e, 'PKlite')
        ? 'PKLITE'
        : find(b, 'UPX!', 1024)
          ? 'UPX'
          : has(b, start - 2, 'RB')
            ? 'EXEPACK'
            : has(b, 0x1c, 'diet')
              ? 'DIET'
              : '';
  const kb = (p: number) => `${Math.ceil((p * 16) / 1024)} kB`;
  return {
    kind: 'exe',
    name: newer ? `.EXE with a ${newer} behind it` : '.EXE program for DOS',
    image,
    imageEnd: Math.max(image, end),
    cs,
    ip: w(0x14),
    ss: w(0x0e),
    sp: w(0x10),
    min: w(0x0a),
    max: w(0x0c),
    fixes,
    packer,
    rows: [
      size,
      ['Program', `${(Math.max(image, end) - image).toLocaleString('en-IN')} bytes from ${hex(image)}`],
      ...(b.length > end ? [['After it', `${(b.length - end).toLocaleString('en-IN')} bytes more: overlays or data`] as [string, string]] : []),
      ['Starts at', `${hex(cs & 0xffff)}:${hex(w(0x14))}`],
      ['Stack', `${hex(w(0x0e))}:${hex(w(0x10))}`],
      ['Memory beside it', w(0x0c) === 0xffff ? `at least ${kb(w(0x0a))}, then all there is` : kb(w(0x0a)) === kb(w(0x0c)) ? kb(w(0x0a)) : `${kb(w(0x0a))} to ${kb(w(0x0c))}`],
      ['Addresses to set', String(w(6))],
      ...(packer ? [['Packed with', packer] as [string, string]] : []),
    ],
  };
}

/* ------------------------------------------------------------------------- texts -- */

/** How a program knows where a text ends. */
export type End = 'zero' | 'dollar' | 'count' | 'none';
export interface Text {
  readonly at: number;
  readonly length: number;
  readonly text: string;
  readonly end: End;
  /** The longest text that has room here. */
  readonly room: number;
}
export const ENDS: Readonly<Record<End, string>> = {
  zero: 'ends with a zero, as in C',
  dollar: 'ends with $, as DOS prints it',
  count: 'has its length in front, as in Pascal',
  none: 'has a fixed length',
};
const plain = (c: number): boolean => c >= 32 && c < 127;
const isLetter = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const framed = (c: number): boolean => (c >= 176 && c <= 223) || c === 254;
const apart = (c: number): boolean => framed(c) || c === 32 || c === 13 || c === 10 || c === 0;
/** Whether this byte can belong to a text: accents stand in words, the signs of frames beside each other. */
function fits(b: Uint8Array, i: number): boolean {
  const c = b[i];
  const p = b[i - 1] ?? 0;
  const n = b[i + 1] ?? 0;
  // int 21h, which often stands right before a text, ends in an exclamation mark.
  if (c === 0x21 && p === 0xcd) return false;
  if (plain(c) || c === 10 || c === 13 || c === 9) return true;
  if (c >= 128 && c <= 165) return p < 128 && n < 128 && (isLetter(p) || isLetter(n));
  // Between two functions stand bytes that look like corners.
  if (!framed(c) || (c === 0xcc && (p === 0xcc || n === 0xcc)) || (c === 0xc9 && n === 0xc3) || (c === 0xc3 && p === 0xc9)) return false;
  return c === p || c === n || (apart(p) && apart(n));
}
export function findTexts(b: Uint8Array, least = 4, from = 0): Text[] {
  const out: Text[] = [];
  for (let i = from; i < b.length; ) {
    if (!fits(b, i)) {
      i++;
      continue;
    }
    let e = i;
    while (e < b.length && b[e] !== 36 && fits(b, e)) e++;
    const dollar = b[e] === 36;
    // Smaller C puts NULL in front of the first text of a small program.
    if (e - i > 5 && has(b, i, 'NULL') && plain(b[i + 4]) && b[i + 4] !== 32) i += 4;
    // The length in front of a text of Pascal often looks like a letter itself.
    let at = i;
    let end: End = b[e] === 0 ? 'zero' : dollar ? 'dollar' : 'none';
    let stop = e;
    if (i > 0 && b[i - 1] === e - i && e - i >= least) end = 'count';
    else if (b[i] >= least && b[i] < e - i + 1 && b[i] < 128 && !(b[e] === 0 && b[i] !== e - i - 1) && looksCounted(b, i, e)) {
      at = i + 1;
      stop = at + b[i];
      end = 'count';
    }
    const n = stop - at;
    const text = n >= least ? fromDos(b.subarray(at, stop)) : '';
    if (text && likely(text, end)) {
      let room = n;
      if (end === 'zero') while (b[at + room + 1] === 0 && room < n + 255) room++;
      out.push({ at, length: n, text, end, room });
    }
    i = Math.max(stop, i + 1);
    if (dollar && stop === e) i++;
  }
  return out;
}
/** A row of texts, each with its length in front: the next length stands right behind. */
function looksCounted(b: Uint8Array, i: number, e: number): boolean {
  const next = i + 1 + b[i];
  if (next === e) return b[i] < 32 || !plain(b[i]) || !isLetter(b[i]);
  return next < e && b[next] > 2 && next + 1 + b[next] <= e && b[i] < 80 && !isLetter(b[i]);
}
/** Machine code is full of short runs that only look like letters: they have no vowels, and capitals in odd places. */
function likely(t: string, end: End): boolean {
  const words = t
    .replace(/[\u00c0-\u00de]/g, 'E')
    .replace(/[\u00df-\u017f]/g, 'e')
    .split(/[^A-Za-z]+/)
    .filter((w) => w.length > 2 && /[aeiouy]/i.test(w) && !/[a-z][A-Z]/.test(w));
  if (words.some((w) => w.length > 3) || words.length > 1 || /([\u2500-\u25a0])\1\1/.test(t)) return true;
  return end !== 'none' && (words.length > 0 || /%[-\d.]*l?[a-z]/i.test(t) || /^[A-Z\d .,:;\\/_()*?+-]+$/.test(t));
}
export interface Change {
  readonly at: number;
  readonly was: Uint8Array;
  readonly now: Uint8Array;
  readonly what: string;
}
/** The bytes that put another text in the place of this one. */
export function textChange(b: Uint8Array, t: Text, text: string): Change {
  // Lines end as they did before: with two characters in most programs, with one in those of C.
  const now = dosBytes(text.replace(/\r?\n/g, t.text.includes('\r\n') || !t.text.includes('\n') ? '\r\n' : '\n'));
  if (now.length > t.room) throw new ToolError(`There is room for ${t.room} letters here; this has ${now.length}.`);
  const at = t.end === 'count' ? t.at - 1 : t.at;
  const to = t.at + (t.end === 'zero' ? Math.max(t.length, now.length) : t.length) + (t.end === 'dollar' ? 1 : 0);
  const out = b.slice(at, to);
  const start = t.at - at;
  out.fill(t.end === 'zero' ? 0 : 32, start);
  out.set(now, start);
  if (t.end === 'count') out[0] = now.length;
  if (t.end === 'dollar') out[start + now.length] = 36;
  return { at, was: b.slice(at, to), now: out, what: `Text at ${hex(t.at)}: “${text.slice(0, 40)}”` };
}
export function applied(b: Uint8Array, changes: readonly Change[], back = false): Uint8Array {
  const out = b.slice();
  for (const c of back ? [...changes].reverse() : changes) out.set(back ? c.was : c.now, c.at);
  return out;
}

/* ------------------------------------------------------------------ machine code -- */

export interface Line {
  /** Offset in the segment. */
  readonly ip: number;
  /** Place in the file. */
  readonly at: number;
  readonly bytes: Uint8Array;
  readonly text: string;
}
/** What ndisasm wrote, as lines with their places. */
export function readListing(listing: string, file: Uint8Array, ip: number, at: number): Line[] {
  const out: Line[] = [];
  for (const l of listing.split('\n')) {
    const m = /^([0-9A-F]{8})\s+([0-9A-F]+)\s+(.+)$/.exec(l);
    const more = /^\s+-([0-9A-F]+)$/.exec(l);
    const last = out[out.length - 1];
    if (more && last) out[out.length - 1] = { ...last, bytes: file.slice(last.at, last.at + last.bytes.length + more[1].length / 2) };
    if (!m) continue;
    const here = Number.parseInt(m[1], 16);
    const place = at + here - ip;
    // Before a place that is jumped to, ndisasm skips what does not fit.
    if (last && last.at + last.bytes.length < place) {
      const from = last.at + last.bytes.length;
      out.push({ ip: last.ip + last.bytes.length, at: from, bytes: file.slice(from, place), text: `db ${[...file.subarray(from, place)].map((x) => `0x${x.toString(16)}`).join(',')}` });
    }
    out.push({ ip: here, at: place, bytes: file.slice(place, place + m[2].length / 2), text: m[3].trim() });
  }
  return out;
}
/** Where a jump or call in this line goes: an offset, or a segment and an offset. */
export function target(text: string): { ip: number; seg?: number } | null {
  const near = /^(?:j\w+|call|loop\w*)\s+(?:short |near |word )*0x([0-9a-f]+)$/.exec(text);
  if (near) return { ip: Number.parseInt(near[1], 16) & 0xffff };
  const far = /^(?:jmp|call)\s+(?:far |word )*0x([0-9a-f]+):0x([0-9a-f]+)$/.exec(text);
  return far ? { seg: Number.parseInt(far[1], 16), ip: Number.parseInt(far[2], 16) } : null;
}
/** New machine code over old lines, filled up with NOPs so that the next line stays whole. */
export function codeChange(file: Uint8Array, lines: readonly Line[], index: number, code: Uint8Array, what: string): { change: Change; over: number } {
  let room = 0;
  let over = 0;
  while (room < code.length) {
    const l = lines[index + over];
    if (!l) throw new ToolError('There is no room for this at the end.');
    room += l.bytes.length;
    over++;
  }
  const at = lines[index].at;
  const now = new Uint8Array(Math.max(room, lines[index].bytes.length)).fill(0x90);
  now.set(code);
  return { change: { at, was: file.slice(at, at + now.length), now, what: `Code at ${hex(lines[index].ip)}: ${what}` }, over: Math.max(over, 1) };
}

/* ------------------------------------------------------------------------- LZEXE -- */

/** Unpacks a program that LZEXE 0.90 or 0.91 has squeezed: after the program that UNLZEXE by Mitugu Kurizono describes. */
export function unpackLzexe(b: Uint8Array): Uint8Array {
  const w = (at: number) => b[at] | (b[at + 1] << 8);
  const old = has(b, 0x1c, 'LZ09');
  if (!old && !has(b, 0x1c, 'LZ91')) throw new ToolError('This program is not packed with LZEXE.');
  const head = Array.from({ length: 16 }, (_, i) => w(i * 2));
  const loader = (head[4] + head[11]) << 4;
  const info = Array.from({ length: 8 }, (_, i) => w(loader + i * 2));
  /* The addresses that DOS sets while loading */
  const fixes: [number, number][] = [];
  let at = loader + (old ? 0x19d : 0x158);
  if (old)
    for (let seg = 0; seg < 0x10000; seg += 0x1000) {
      let n = w(at);
      for (at += 2; n > 0; n--, at += 2) fixes.push([w(at), seg]);
    }
  else
    for (let [seg, off] = [0, 0]; at < b.length; ) {
      let span = b[at++];
      if (!span) {
        span = w(at);
        at += 2;
        if (!span) {
          seg = (seg + 0x0fff) & 0xffff;
          continue;
        }
        if (span === 1) break;
      }
      off += span;
      seg = (seg + ((off & ~15) >> 4)) & 0xffff;
      off &= 15;
      fixes.push([off, seg]);
    }
  /* The program: letters as they are, or pieces of what came before */
  at = (head[11] - info[4] + head[4]) << 4;
  let out = new Uint8Array(1 << 17);
  let n = 0;
  let bits = w(at);
  let left = 16;
  at += 2;
  const bit = (): number => {
    const x = bits & 1;
    if (--left) bits >>= 1;
    else {
      bits = w(at);
      at += 2;
      left = 16;
    }
    return x;
  };
  for (;;) {
    if (at > b.length + 2) throw new ToolError('This packed program is damaged.');
    if (n + 300 > out.length) {
      const more = new Uint8Array(out.length * 2);
      more.set(out);
      out = more;
    }
    if (bit()) {
      out[n++] = b[at++];
      continue;
    }
    let span: number;
    let length: number;
    if (!bit()) {
      length = (bit() << 1) | bit();
      length += 2;
      span = b[at++] - 0x100;
    } else {
      span = b[at++];
      length = b[at++];
      span = (span | ((length & ~7) << 5) | 0xe000) - 0x10000;
      length = (length & 7) + 2;
      if (length === 2) {
        length = b[at++];
        if (!length) break;
        if (length === 1) continue;
        length++;
      }
    }
    if (n + span < 0) throw new ToolError('This packed program is damaged.');
    for (; length > 0; length--, n++) out[n] = out[n + span];
  }
  /* A header as it was before */
  const table = 0x1c;
  const header = (table + fixes.length * 4 + 511) & ~511;
  const size = header + n;
  const o = new Uint8Array(size + Math.max(0, b.length - (head[2] * 512 - (head[1] ? 512 - head[1] : 0))));
  const put = (i: number, v: number) => {
    o[i] = v & 255;
    o[i + 1] = (v >> 8) & 255;
  };
  let min = head[5];
  let max = head[6];
  if (max) {
    min -= info[5] + ((info[6] + 15) >> 4) + 9;
    if (max !== 0xffff) max -= head[5] - min;
  }
  [0x5a4d, size & 511, (size + 511) >> 9, fixes.length, header >> 4, Math.max(0, min), max, info[3], info[2], 0, info[0], info[1], table, 0].forEach((v, i) => {
    put(i * 2, v);
  });
  fixes.forEach(([off, seg], i) => {
    put(table + i * 4, off);
    put(table + i * 4 + 2, seg);
  });
  o.set(out.subarray(0, n), header);
  // Overlays behind the packed program stay behind it.
  o.set(b.subarray(b.length - (o.length - size)), size);
  return o;
}
export { hex as hexOf };

/* ---------------------------------------------------------------- what an interrupt does -- */

const SERVICES: Readonly<Record<number, Readonly<Record<number, string>>>> = {
  16: {
    0: 'BIOS: set the kind of screen',
    1: 'BIOS: shape of the cursor',
    2: 'BIOS: move the cursor',
    3: 'BIOS: where is the cursor?',
    5: 'BIOS: show another page',
    6: 'BIOS: scroll up',
    7: 'BIOS: scroll down',
    8: 'BIOS: which letter is here?',
    9: 'BIOS: write letters in colour',
    10: 'BIOS: write letters',
    11: 'BIOS: colours of the CGA',
    12: 'BIOS: set a dot',
    13: 'BIOS: which colour is this dot?',
    14: 'BIOS: write a letter',
    15: 'BIOS: which kind of screen?',
    16: 'BIOS: set colours',
    17: 'BIOS: shapes of the letters',
    19: 'BIOS: write a text',
  },
  19: { 0: 'BIOS: reset the disks', 2: 'BIOS: read sectors', 3: 'BIOS: write sectors', 8: 'BIOS: what disk is this?' },
  21: { 134: 'BIOS: wait', 136: 'BIOS: memory above 1 MB' },
  22: { 0: 'BIOS: wait for a key', 1: 'BIOS: is there a key?', 2: 'BIOS: Shift, Ctrl and Alt', 16: 'BIOS: wait for a key', 17: 'BIOS: is there a key?' },
  26: { 0: 'BIOS: the clock in ticks', 1: 'BIOS: set the clock', 2: 'BIOS: the time', 4: 'BIOS: the date' },
  33: {
    1: 'DOS: read a key and show it',
    2: 'DOS: write a letter',
    5: 'DOS: print a letter',
    6: 'DOS: key or letter, directly',
    7: 'DOS: read a key',
    8: 'DOS: read a key',
    9: 'DOS: write a text up to $',
    10: 'DOS: read a line',
    11: 'DOS: is there a key?',
    14: 'DOS: choose a drive',
    25: 'DOS: which drive?',
    26: 'DOS: where to put what is found',
    37: 'DOS: set an interrupt',
    42: 'DOS: the date',
    43: 'DOS: set the date',
    44: 'DOS: the time',
    45: 'DOS: set the time',
    48: 'DOS: which version?',
    49: 'DOS: end and stay in memory',
    51: 'DOS: Ctrl+C',
    53: 'DOS: where does an interrupt go?',
    54: 'DOS: how much room on the disk?',
    57: 'DOS: make a folder',
    58: 'DOS: remove a folder',
    59: 'DOS: go to a folder',
    60: 'DOS: make a file',
    61: 'DOS: open a file',
    62: 'DOS: close a file',
    63: 'DOS: read from a file',
    64: 'DOS: write into a file',
    65: 'DOS: delete a file',
    66: 'DOS: go to a place in a file',
    67: 'DOS: attributes of a file',
    68: 'DOS: ask a device',
    71: 'DOS: which folder?',
    72: 'DOS: take memory',
    73: 'DOS: give memory back',
    74: 'DOS: change a piece of memory',
    75: 'DOS: run a program',
    76: 'DOS: end the program',
    77: 'DOS: how did it end?',
    78: 'DOS: find the first file',
    79: 'DOS: find the next file',
    86: 'DOS: rename a file',
    87: 'DOS: date of a file',
  },
  51: {
    0: 'Mouse: is there one?',
    1: 'Mouse: show it',
    2: 'Mouse: hide it',
    3: 'Mouse: where is it?',
    4: 'Mouse: move it',
    5: 'Mouse: was it pressed?',
    7: 'Mouse: from left to right',
    8: 'Mouse: from top to bottom',
    9: 'Mouse: its picture',
    11: 'Mouse: how far did it go?',
    12: 'Mouse: call me',
  },
  47: { 21: 'CD drive', 22: 'Windows and extenders', 67: 'XMS memory' },
};
const ALONE: Readonly<Record<number, string>> = { 17: 'BIOS: what is built in?', 18: 'BIOS: how much memory?', 32: 'DOS: end the program', 39: 'DOS: end and stay in memory', 103: 'EMS memory' };
/** For each line what it asks of DOS or the BIOS, as far as the lines before it tell. */
export function notesOf(lines: readonly Line[]): string[] {
  let ah = -1;
  let ax = -1;
  return lines.map(({ text }) => {
    const m = /^mov (a[hlx]),0x([0-9a-f]+)$/.exec(text);
    if (m) {
      const v = Number.parseInt(m[2], 16);
      if (m[1] === 'ax') [ax, ah] = [v, v >> 8];
      else if (m[1] === 'ah') [ah, ax] = [v, -1];
      return '';
    }
    if (/^xor a[xh],a[xh]$/.test(text)) [ah, ax] = [0, 0];
    const i = /^int(?:3| 0x([0-9a-f]+))$/.exec(text);
    if (i) {
      const n = Number.parseInt(i[1] ?? '3', 16);
      const said = ALONE[n] ?? SERVICES[n]?.[n === 0x33 ? ax : ah] ?? (n === 0x21 ? 'DOS' : n === 0x33 ? 'Mouse' : SERVICES[n] ? 'BIOS' : '');
      [ah, ax] = [-1, -1];
      return said;
    }
    // Where a jump arrives nobody knows what was before.
    if (/^(?:call|ret|jmp)/.test(text) || /^(?:pop|lods\w|in|mov) a[hx]/.test(text)) [ah, ax] = [-1, -1];
    return '';
  });
}
