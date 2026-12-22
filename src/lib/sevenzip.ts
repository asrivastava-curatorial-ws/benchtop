/**
 * 7z encryption (7-Zip's AES-256 with its SHA-256 key derivation), for the
 * parts of 7z that libarchive cannot do: an encrypted archive is opened by
 * decrypting its streams (and its header, when the names are hidden) into a
 * plain 7z that libarchive then reads; and archives are encrypted when saved.
 * Written from the 7z format notes in 7-Zip's DOC/7zFormat.txt.
 */
import { cbc } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { crc32, PasswordNeeded } from './archive-common';
import { decodeLzma, decodeLzma2, decodesCleanly } from './lzma-decode';

export const SIGNATURE = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] as const;
const AES = '06f10701';
const COPY = '00';
const LZMA = '030101';
const LZMA2 = '21';

/** The password is wrong (or the archive damaged): what it decrypted made no sense. */
export class WrongPassword extends PasswordNeeded {
  constructor() {
    super('That password does not open this archive.');
  }
}

/* ------------------------------------------------------------- the key -- */

const utf16 = (text: string) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[i * 2] = c & 0xff;
    out[i * 2 + 1] = c >>> 8;
  }
  return out;
};

/**
 * 7-Zip's key: SHA-256 over 2^cycles rounds of salt, password (UTF-16LE) and
 * a 64-bit round counter; with cycles 0x3f, salt and password themselves.
 */
export function deriveKey(password: string, salt: Uint8Array, cycles: number): Uint8Array {
  const pw = utf16(password);
  if (cycles === 0x3f) {
    const key = new Uint8Array(32);
    key.set([...salt, ...pw].slice(0, 32));
    return key;
  }
  if (cycles > 24) throw new Error('This archive asks for more key rounds than 7-Zip allows.');
  const unit = salt.length + pw.length + 8;
  const rounds = 2 ** cycles;
  const batch = Math.max(1, Math.min(rounds, Math.floor((1 << 20) / unit)));
  const buf = new Uint8Array(batch * unit);
  for (let i = 0; i < batch; i++) {
    buf.set(salt, i * unit);
    buf.set(pw, i * unit + salt.length);
  }
  const view = new DataView(buf.buffer);
  const hash = sha256.create();
  let low = 0;
  let high = 0;
  for (let done = 0; done < rounds; ) {
    const n = Math.min(batch, rounds - done);
    for (let i = 0; i < n; i++) {
      const at = i * unit + salt.length + pw.length;
      view.setUint32(at, low, true);
      view.setUint32(at + 4, high, true);
      low = (low + 1) >>> 0;
      if (low === 0) high = (high + 1) >>> 0;
    }
    hash.update(buf.subarray(0, n * unit));
    done += n;
  }
  return hash.digest();
}

interface AesProps {
  readonly cycles: number;
  readonly salt: Uint8Array;
  readonly iv: Uint8Array;
}

export function readAesProps(props: Uint8Array): AesProps {
  const b0 = props[0] ?? 0;
  const cycles = b0 & 0x3f;
  if ((b0 & 0xc0) === 0) return { cycles, salt: new Uint8Array(0), iv: new Uint8Array(16) };
  const b1 = props[1] ?? 0;
  const saltSize = ((b0 >>> 7) & 1) + (b1 >>> 4);
  const ivSize = ((b0 >>> 6) & 1) + (b1 & 0x0f);
  if (props.length !== 2 + saltSize + ivSize) throw new Error('The archive’s encryption settings are damaged.');
  const iv = new Uint8Array(16);
  iv.set(props.subarray(2 + saltSize, 2 + saltSize + ivSize));
  return { cycles, salt: props.slice(2, 2 + saltSize), iv };
}

const keys = new Map<string, Uint8Array>();

function keyFor(password: string, p: AesProps): Uint8Array {
  const id = `${p.cycles}:${Array.from(p.salt).join(',')}:${password}`;
  let key = keys.get(id);
  if (!key) {
    key = deriveKey(password, p.salt, p.cycles);
    if (keys.size > 16) keys.clear();
    keys.set(id, key);
  }
  return key;
}

const subtle = (): SubtleCrypto | null => globalThis.crypto?.subtle ?? null;

/** AES-256-CBC without padding: the browser's own AES when there is one (it is several times faster). */
async function cbcDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const s = subtle();
  if (!s || data.length < 16) return cbc(key, iv, { disablePadding: true }).decrypt(data);
  const k = await s.importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt', 'decrypt']);
  // WebCrypto insists on PKCS#7 padding, so add one block that decrypts to a whole block of it.
  const pad = new Uint8Array(await s.encrypt({ name: 'AES-CBC', iv: data.slice(data.length - 16) }, k, new Uint8Array(0)));
  const joined = new Uint8Array(data.length + 16);
  joined.set(data);
  joined.set(pad.subarray(0, 16), data.length);
  return new Uint8Array(await s.decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, joined));
}

async function cbcEncrypt(key: Uint8Array, iv: Uint8Array, padded: Uint8Array): Promise<Uint8Array> {
  const s = subtle();
  if (!s) return cbc(key, iv, { disablePadding: true }).encrypt(padded);
  const k = await s.importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt']);
  // The last block WebCrypto adds is its padding; the blocks before it are plain CBC.
  return new Uint8Array(await s.encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, padded as BufferSource)).slice(0, padded.length);
}

export async function aesDecrypt(data: Uint8Array, props: Uint8Array, password: string): Promise<Uint8Array> {
  if (data.length % 16) throw new Error('The encrypted data is damaged (not whole blocks).');
  const p = readAesProps(props);
  return cbcDecrypt(keyFor(password, p), p.iv, data);
}

/** Encrypts as 7-Zip does (no salt, a random IV, 2^19 rounds); returns the coder's properties too. */
export async function aesEncrypt(data: Uint8Array, password: string, cycles = 19): Promise<{ props: Uint8Array; data: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const key = keyFor(password, { cycles, salt: new Uint8Array(0), iv });
  const padded = new Uint8Array(Math.ceil(data.length / 16) * 16);
  padded.set(data);
  const props = new Uint8Array(18);
  props[0] = cycles | 0x40;
  props[1] = 0x0f;
  props.set(iv, 2);
  return { props, data: await cbcEncrypt(key, iv, padded) };
}

/* ------------------------------------------------------------ headers -- */

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  byte(): number {
    if (this.pos >= this.b.length) throw new Error('The 7z header ends too soon.');
    return this.b[this.pos++] as number;
  }
  bytes(n: number): Uint8Array {
    if (this.pos + n > this.b.length) throw new Error('The 7z header ends too soon.');
    const out = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  num(): number {
    const first = this.byte();
    let mask = 0x80;
    let value = 0;
    for (let i = 0; i < 8; i++) {
      if ((first & mask) === 0) return value + (first & (mask - 1)) * 2 ** (8 * i);
      value += this.byte() * 2 ** (8 * i);
      mask >>>= 1;
    }
    return value;
  }
  u32(): number {
    const b = this.bytes(4);
    return ((b[0] as number) | ((b[1] as number) << 8) | ((b[2] as number) << 16) | ((b[3] as number) << 24)) >>> 0;
  }
  bits(count: number): boolean[] {
    const out: boolean[] = [];
    let b = 0;
    for (let i = 0; i < count; i++) {
      if (i % 8 === 0) b = this.byte();
      out.push((b & (0x80 >>> (i % 8))) !== 0);
    }
    return out;
  }
}

export interface Coder {
  readonly id: string;
  readonly numIn: number;
  readonly numOut: number;
  readonly props: Uint8Array;
}

export interface Folder {
  readonly coders: readonly Coder[];
  readonly bindPairs: readonly { readonly inIndex: number; readonly outIndex: number }[];
  /** In-stream indices fed by packed streams, in order. */
  readonly packed: readonly number[];
  readonly unpackSizes: readonly number[];
  readonly crc?: number;
}

interface SubStreams {
  /** The size of each file in each folder. */
  readonly sizes: number[][];
  /** Their CRCs, where the archive keeps them. */
  readonly crcs: (number | undefined)[][];
}

interface StreamsInfo {
  packPos: number;
  packSizes: number[];
  folders: Folder[];
  /** Where SubStreamsInfo sits in the header bytes, to copy it as it is. */
  sub?: [number, number];
  subStreams?: SubStreams;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function readDigests(r: Reader, count: number): (number | undefined)[] {
  const all = r.byte();
  const defined = all ? new Array<boolean>(count).fill(true) : r.bits(count);
  return defined.map((d) => (d ? r.u32() : undefined));
}

function readFolder(r: Reader): Omit<Folder, 'unpackSizes' | 'crc'> {
  const n = r.num();
  if (n < 1 || n > 64) throw new Error('The 7z header is damaged (coders).');
  const coders: Coder[] = [];
  for (let i = 0; i < n; i++) {
    const flags = r.byte();
    if (flags & 0x80) throw new Error('This 7z archive uses alternative methods, which Benchtop does not read.');
    const id = hex(r.bytes(flags & 0x0f));
    const complex = (flags & 0x10) !== 0;
    const numIn = complex ? r.num() : 1;
    const numOut = complex ? r.num() : 1;
    const props = flags & 0x20 ? r.bytes(r.num()).slice() : new Uint8Array(0);
    coders.push({ id, numIn, numOut, props });
  }
  const totalOut = coders.reduce((s, c) => s + c.numOut, 0);
  const totalIn = coders.reduce((s, c) => s + c.numIn, 0);
  const bindPairs: { inIndex: number; outIndex: number }[] = [];
  for (let i = 0; i < totalOut - 1; i++) bindPairs.push({ inIndex: r.num(), outIndex: r.num() });
  const numPacked = totalIn - bindPairs.length;
  const packed: number[] = [];
  if (numPacked === 1) {
    for (let i = 0; i < totalIn; i++)
      if (!bindPairs.some((b) => b.inIndex === i)) {
        packed.push(i);
        break;
      }
  } else for (let i = 0; i < numPacked; i++) packed.push(r.num());
  return { coders, bindPairs, packed };
}

function readStreamsInfo(r: Reader): StreamsInfo {
  const info: StreamsInfo = { packPos: 0, packSizes: [], folders: [] };
  for (;;) {
    const id = r.byte();
    if (id === 0x00) return info;
    if (id === 0x06) {
      info.packPos = r.num();
      const count = r.num();
      for (;;) {
        const p = r.byte();
        if (p === 0x00) break;
        if (p === 0x09) for (let i = 0; i < count; i++) info.packSizes.push(r.num());
        else if (p === 0x0a) readDigests(r, count);
        else throw new Error('The 7z header is damaged (pack info).');
      }
    } else if (id === 0x07) {
      if (r.byte() !== 0x0b) throw new Error('The 7z header is damaged (folders).');
      const count = r.num();
      if (r.byte() !== 0) throw new Error('This 7z archive keeps its folder list elsewhere, which Benchtop does not read.');
      const raw = Array.from({ length: count }, () => readFolder(r));
      if (r.byte() !== 0x0c) throw new Error('The 7z header is damaged (sizes).');
      const sizes = raw.map((f) => Array.from({ length: f.coders.reduce((s, c) => s + c.numOut, 0) }, () => r.num()));
      let crcs: (number | undefined)[] = [];
      for (;;) {
        const p = r.byte();
        if (p === 0x00) break;
        if (p === 0x0a) crcs = readDigests(r, count);
        else throw new Error('The 7z header is damaged (unpack info).');
      }
      info.folders = raw.map((f, i) => ({ ...f, unpackSizes: sizes[i] as number[], ...(crcs[i] !== undefined ? { crc: crcs[i] } : {}) }));
    } else if (id === 0x08) {
      const start = r.pos - 1;
      info.subStreams = readSubStreams(r, info.folders);
      info.sub = [start, r.pos];
    } else throw new Error('The 7z header is damaged.');
  }
}

/** The folder's own output: the stream no other coder reads. */
const finalSize = (f: Folder) => f.unpackSizes.find((_, i) => !f.bindPairs.some((b) => b.outIndex === i)) ?? 0;

function readSubStreams(r: Reader, folders: readonly Folder[]): SubStreams {
  let counts = folders.map(() => 1);
  let p = r.byte();
  if (p === 0x0d) {
    counts = folders.map(() => r.num());
    p = r.byte();
  }
  const sizes = folders.map((f, i) => {
    const n = counts[i] as number;
    return n === 0 ? [] : [finalSize(f)];
  });
  if (p === 0x09) {
    folders.forEach((f, i) => {
      const n = counts[i] as number;
      if (n < 2) return;
      const list: number[] = [];
      for (let k = 1; k < n; k++) list.push(r.num());
      list.push(finalSize(f) - list.reduce((a, b) => a + b, 0));
      sizes[i] = list;
    });
    p = r.byte();
  }
  const known = (i: number) => counts[i] === 1 && folders[i]?.crc !== undefined;
  const unknownCrcs = folders.reduce((s, _, i) => s + (known(i) ? 0 : (counts[i] as number)), 0);
  let digests: (number | undefined)[] = [];
  while (p !== 0x00) {
    if (p === 0x0a) digests = readDigests(r, unknownCrcs);
    else {
      // An attribute this reader does not know: it says how long it is.
      r.bytes(r.num());
    }
    p = r.byte();
  }
  let next = 0;
  const crcs = folders.map((f, i) => (known(i) ? [f.crc] : Array.from({ length: counts[i] as number }, () => digests[next++])));
  return { sizes, crcs };
}

/* ---------------------------------------------------------- unpacking -- */

function outIndexOwner(folder: Folder, outIndex: number): { coder: number; inStart: number } {
  let o = 0;
  let i = 0;
  for (let c = 0; c < folder.coders.length; c++) {
    const coder = folder.coders[c] as Coder;
    if (outIndex < o + coder.numOut) return { coder: c, inStart: i };
    o += coder.numOut;
    i += coder.numIn;
  }
  throw new Error('The 7z header is damaged (streams).');
}

/** Unpacks a folder with simple coders (copy, LZMA, LZMA2, AES): enough for headers. */
export async function unpackFolder(folder: Folder, packs: readonly Uint8Array[], password: string | null): Promise<Uint8Array> {
  const finalOut = Array.from({ length: folder.unpackSizes.length }, (_, i) => i).find((i) => !folder.bindPairs.some((b) => b.outIndex === i));
  if (finalOut === undefined) throw new Error('The 7z header is damaged (no output).');
  const decode = async (outIndex: number): Promise<Uint8Array> => {
    const { coder: c, inStart } = outIndexOwner(folder, outIndex);
    const coder = folder.coders[c] as Coder;
    if (coder.numIn !== 1 || coder.numOut !== 1) throw new Error('This 7z header uses a method Benchtop cannot unpack.');
    const bound = folder.bindPairs.find((b) => b.inIndex === inStart);
    const input = bound ? await decode(bound.outIndex) : (packs[folder.packed.indexOf(inStart)] as Uint8Array);
    if (!input) throw new Error('The 7z header is damaged (streams).');
    const size = folder.unpackSizes[outIndex] as number;
    switch (coder.id) {
      case COPY:
        return input.subarray(0, size);
      case LZMA:
        return decodeLzma(input, coder.props, size);
      case LZMA2:
        return decodeLzma2(input, size);
      case AES:
        if (password === null) throw new PasswordNeeded();
        return (await aesDecrypt(input, coder.props, password)).subarray(0, size);
      default:
        throw new Error(`This 7z header uses a method (${coder.id}) Benchtop cannot unpack.`);
    }
  };
  const out = await decode(finalOut);
  if (folder.crc !== undefined && crc32(out) !== folder.crc) throw password !== null ? new WrongPassword() : new Error('The 7z header is damaged (checksum).');
  return out;
}

/** Whether decrypted data starts as the stream its next coder expects: a cheap test of a password. */
function plausible(coder: Coder | undefined, data: Uint8Array, size: number): boolean {
  if (!data.length || !coder) return true;
  if (coder.id === LZMA) return data[0] === 0 && decodesCleanly('lzma', data, coder.props, size);
  if (coder.id === LZMA2) {
    const c = data[0] as number;
    return (c === 0 || c === 1 || c >= 0xe0) && decodesCleanly('lzma2', data, coder.props, size);
  }
  return true;
}

/* ------------------------------------------------------- re-writing -- */

class Writer {
  private parts: number[] = [];
  byte(b: number) {
    this.parts.push(b & 0xff);
  }
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.parts.push((b[i] as number) & 0xff);
  }
  u32(v: number) {
    for (let i = 0; i < 4; i++) this.parts.push((v >>> (8 * i)) & 0xff);
  }
  u64(v: number | bigint) {
    let x = BigInt(v);
    for (let i = 0; i < 8; i++) {
      this.parts.push(Number(x & 0xffn));
      x >>= 8n;
    }
  }
  bits(flags: readonly boolean[]) {
    for (let i = 0; i < flags.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) if (flags[i + j]) b |= 0x80 >> j;
      this.byte(b);
    }
  }
  /** 7z's variable-length number. */
  num(value: number | bigint) {
    let v = BigInt(value);
    let first = 0;
    let mask = 0x80;
    let i = 0;
    for (; i < 8; i++) {
      if (v < 1n << BigInt(7 * (i + 1))) {
        first |= Number(v >> BigInt(8 * i));
        break;
      }
      first |= mask;
      mask >>= 1;
    }
    this.byte(first);
    for (; i > 0; i--) {
      this.byte(Number(v & 0xffn));
      v >>= 8n;
    }
  }
  get length() {
    return this.parts.length;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

function writeFolder(w: Writer, f: Folder) {
  w.num(f.coders.length);
  for (const c of f.coders) {
    const id = c.id.match(/../g)?.map((x) => Number.parseInt(x, 16)) ?? [0];
    const complex = c.numIn !== 1 || c.numOut !== 1;
    w.byte(id.length | (complex ? 0x10 : 0) | (c.props.length ? 0x20 : 0));
    w.bytes(id);
    if (complex) {
      w.num(c.numIn);
      w.num(c.numOut);
    }
    if (c.props.length) {
      w.num(c.props.length);
      w.bytes(c.props);
    }
  }
  for (const b of f.bindPairs) {
    w.num(b.inIndex);
    w.num(b.outIndex);
  }
  if (f.packed.length > 1) for (const p of f.packed) w.num(p);
}

/** PackInfo and UnPackInfo for these folders, from packPos. */
export function writeStreams(w: Writer, packPos: number, packSizes: readonly number[], folders: readonly Folder[]) {
  w.byte(0x06);
  w.num(packPos);
  w.num(packSizes.length);
  w.byte(0x09);
  for (const s of packSizes) w.num(s);
  w.byte(0x00);
  w.byte(0x07);
  w.byte(0x0b);
  w.num(folders.length);
  w.byte(0);
  for (const f of folders) writeFolder(w, f);
  w.byte(0x0c);
  for (const f of folders) for (const s of f.unpackSizes) w.num(s);
  if (folders.some((f) => f.crc !== undefined)) {
    w.byte(0x0a);
    const all = folders.every((f) => f.crc !== undefined);
    w.byte(all ? 1 : 0);
    if (!all) {
      for (let i = 0; i < folders.length; i += 8) {
        let b = 0;
        for (let j = 0; j < 8; j++) if (folders[i + j]?.crc !== undefined) b |= 0x80 >> j;
        w.byte(b);
      }
    }
    for (const f of folders) if (f.crc !== undefined) w.u32(f.crc);
  }
  w.byte(0x00);
}

/** The folder with its AES coders taken out, and the data for its packed streams decrypted. */
async function stripAes(f: Folder, packs: Uint8Array[], password: string): Promise<{ folder: Folder; packs: Uint8Array[] }> {
  let coders = f.coders.map((c) => ({ ...c }));
  let bindPairs = f.bindPairs.map((b) => ({ ...b }));
  let packed = [...f.packed];
  const data = [...packs];
  let unpackSizes = [...f.unpackSizes];
  for (;;) {
    const c = coders.findIndex((x) => x.id === AES);
    if (c < 0) break;
    const inIdx = coders.slice(0, c).reduce((s, x) => s + x.numIn, 0);
    const outIdx = coders.slice(0, c).reduce((s, x) => s + x.numOut, 0);
    const p = packed.indexOf(inIdx);
    if (p < 0) throw new Error('This 7z archive encrypts in an order Benchtop does not read.');
    const bound = bindPairs.find((b) => b.outIndex === outIdx);
    const consumerIndex = bound ? outIndexOwnerOfIn(coders, bound.inIndex) : -1;
    const consumer = coders[consumerIndex];
    const consumerOut = coders.slice(0, Math.max(0, consumerIndex)).reduce((s, x) => s + x.numOut, 0);
    const plain = (await aesDecrypt(data[p] as Uint8Array, (coders[c] as Coder).props, password)).subarray(0, unpackSizes[outIdx]);
    if (!plausible(consumer, plain, unpackSizes[consumerOut] ?? 0)) throw new WrongPassword();
    data[p] = plain;
    if (!bound) {
      // Encrypted but not compressed: the copy method takes AES's place.
      coders[c] = { id: COPY, numIn: 1, numOut: 1, props: new Uint8Array(0) };
      continue;
    }
    // The consumer now reads the decrypted data as a packed stream.
    packed[p] = bound.inIndex;
    bindPairs = bindPairs.filter((b) => b !== bound);
    // Renumber the streams around the removed coder.
    bindPairs = bindPairs.map((b) => ({ inIndex: b.inIndex > inIdx ? b.inIndex - 1 : b.inIndex, outIndex: b.outIndex > outIdx ? b.outIndex - 1 : b.outIndex }));
    packed = packed.map((x) => (x > inIdx ? x - 1 : x));
    unpackSizes = unpackSizes.filter((_, i) => i !== outIdx);
    coders = coders.filter((_, i) => i !== c);
  }
  return { folder: { coders, bindPairs, packed, unpackSizes, ...(f.crc !== undefined ? { crc: f.crc } : {}) }, packs: data };
}

function outIndexOwnerOfIn(coders: readonly Coder[], inIndex: number): number {
  let i = 0;
  for (let c = 0; c < coders.length; c++) {
    const n = (coders[c] as Coder).numIn;
    if (inIndex < i + n) return c;
    i += n;
  }
  return -1;
}

const hasAes = (folders: readonly Folder[]) => folders.some((f) => f.coders.some((c) => c.id === AES));

export interface SevenZipLayout {
  /** The archive is encrypted (its data, its names or both). */
  readonly encrypted: boolean;
  /** Its names are hidden too. */
  readonly encryptedNames: boolean;
}

/** Whether a 7z archive is encrypted, without a password. */
export async function inspect7z(bytes: Uint8Array): Promise<SevenZipLayout> {
  const { header, encodedFolders } = await readNextHeader(bytes);
  if (encodedFolders && hasAes(encodedFolders)) return { encrypted: true, encryptedNames: true };
  if (header[0] !== 0x01) return { encrypted: false, encryptedNames: false };
  const main = mainStreams(header);
  return { encrypted: !!main && hasAes(main.info.folders), encryptedNames: false };
}

async function readNextHeader(bytes: Uint8Array, password: string | null = null): Promise<{ header: Uint8Array; encodedFolders?: Folder[] }> {
  if (!SIGNATURE.every((b, i) => bytes[i] === b)) throw new Error('This is not a 7z archive.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = Number(view.getBigUint64(12, true));
  const size = Number(view.getBigUint64(20, true));
  if (32 + offset + size > bytes.length) throw new Error('This 7z archive is cut short.');
  let header = bytes.subarray(32 + offset, 32 + offset + size);
  if (crc32(header) !== view.getUint32(28, true)) throw new Error('This 7z archive’s header is damaged.');
  if (header[0] !== 0x17) return { header };
  const r = new Reader(header);
  r.byte();
  const info = readStreamsInfo(r);
  const folder = info.folders[0];
  if (!folder) throw new Error('The 7z header is damaged.');
  if (password === null && hasAes(info.folders)) return { header, encodedFolders: info.folders };
  let at = 32 + info.packPos;
  const packs = info.packSizes.map((s) => {
    const p = bytes.subarray(at, at + s);
    at += s;
    return p;
  });
  try {
    header = await unpackFolder(folder, packs, password);
  } catch (e) {
    if (e instanceof PasswordNeeded) throw e;
    if (password !== null && hasAes(info.folders)) throw new WrongPassword();
    throw e;
  }
  return { header, encodedFolders: info.folders };
}

function mainStreams(header: Uint8Array): { info: StreamsInfo; before: [number, number]; after: number } | null {
  const r = new Reader(header);
  if (r.byte() !== 0x01) throw new Error('The 7z header is damaged.');
  let id = r.byte();
  const propsStart = r.pos - 1;
  if (id === 0x02) {
    // Archive properties: type, size, bytes … until 0.
    for (let t = r.byte(); t !== 0; t = r.byte()) r.bytes(r.num());
    id = r.byte();
  }
  const propsEnd = r.pos - 1;
  if (id === 0x03) throw new Error('This 7z archive has extra streams, which Benchtop does not read.');
  if (id !== 0x04) return null;
  const info = readStreamsInfo(r);
  return { info, before: [propsStart, propsEnd], after: r.pos };
}

/**
 * An encrypted 7z archive as a plain one (for libarchive), or null when the
 * archive is not encrypted.  Throws PasswordNeeded without a password and
 * WrongPassword when it does not fit.
 */
export async function decrypt7z(bytes: Uint8Array, password: string | null): Promise<Uint8Array | null> {
  const layout = await inspect7z(bytes);
  if (!layout.encrypted) return null;
  if (password === null || password === '') throw new PasswordNeeded();
  const { header } = await readNextHeader(bytes, password);
  const main = mainStreams(header);
  if (!main) {
    // Only the names were encrypted and there are no files: the plain header is enough.
    return rebuild(header, []);
  }
  const { info } = main;
  let at = 32 + info.packPos;
  const allPacks = info.packSizes.map((s) => {
    const p = bytes.subarray(at, at + s);
    at += s;
    return p;
  });
  const packs: Uint8Array[] = [];
  const folders: Folder[] = [];
  let next = 0;
  for (const [index, f] of info.folders.entries()) {
    const mine = allPacks.slice(next, next + f.packed.length);
    next += f.packed.length;
    const stripped = hasAes([f]) ? await stripAes(f, mine, password) : { folder: f, packs: mine };
    // Stored files have no structure to check a password by, so check the first one's CRC.
    if (hasAes([f]) && stripped.folder.coders.every((c) => c.id === COPY) && stripped.packs.length === 1) {
      const size = info.subStreams?.sizes[index]?.[0];
      const crc = info.subStreams?.crcs[index]?.[0];
      if (size !== undefined && crc !== undefined && crc32((stripped.packs[0] as Uint8Array).subarray(0, size)) !== crc) throw new WrongPassword();
    }
    folders.push(stripped.folder);
    packs.push(...stripped.packs);
  }
  const w = new Writer();
  w.byte(0x01);
  if (main.before[1] > main.before[0]) w.bytes(header.subarray(main.before[0], main.before[1]));
  w.byte(0x04);
  writeStreams(
    w,
    0,
    packs.map((p) => p.length),
    folders,
  );
  if (info.sub) w.bytes(header.subarray(info.sub[0], info.sub[1]));
  w.byte(0x00);
  w.bytes(header.subarray(main.after));
  return rebuild(w.done(), packs);
}

/** A 7z archive from its packed streams and a plain header. */
export function rebuild(header: Uint8Array, packs: readonly Uint8Array[]): Uint8Array {
  const packed = packs.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(32 + packed + header.length);
  out.set([...SIGNATURE, 0x00, 0x04], 0);
  let at = 32;
  for (const p of packs) {
    out.set(p, at);
    at += p.length;
  }
  out.set(header, at);
  const start = new Writer();
  start.u64(packed);
  start.u64(header.length);
  start.u32(crc32(header));
  const sb = start.done();
  new DataView(out.buffer).setUint32(8, crc32(sb), true);
  out.set(sb, 12);
  return out;
}

/** A header that hides the names: compressed (LZMA, from LZMA-JS output) and encrypted, after `dataLength` bytes of packed data. */
export async function encodedHeader(plain: Uint8Array, lzmaAlone: Uint8Array, dataLength: number, password: string): Promise<{ pack: Uint8Array; descriptor: Uint8Array }> {
  const props = lzmaAlone.subarray(0, 5);
  const compressed = lzmaAlone.subarray(13);
  const enc = await aesEncrypt(compressed, password);
  // In 7-Zip's own order: AES reads the packed stream and LZMA reads AES's output.
  const folder: Folder = {
    coders: [
      { id: AES, numIn: 1, numOut: 1, props: enc.props },
      { id: LZMA, numIn: 1, numOut: 1, props },
    ],
    bindPairs: [{ inIndex: 1, outIndex: 0 }],
    packed: [0],
    unpackSizes: [compressed.length, plain.length],
    crc: crc32(plain),
  };
  const w = new Writer();
  w.byte(0x17);
  writeStreams(w, dataLength, [enc.data.length], [folder]);
  w.byte(0x00);
  return { pack: enc.data, descriptor: w.done() };
}

/** The folder for data compressed with LZMA (or copied, without `lzmaProps`), encrypted when `aesProps` are given. */
export function dataFolder(total: number, coded: number, lzmaProps: Uint8Array | null, aesProps: Uint8Array | null): Folder {
  const first: Coder = lzmaProps ? { id: LZMA, numIn: 1, numOut: 1, props: lzmaProps } : { id: COPY, numIn: 1, numOut: 1, props: new Uint8Array(0) };
  if (!aesProps) return { coders: [first], bindPairs: [], packed: [0], unpackSizes: [total] };
  // 7-Zip's own order: AES first, reading the packed stream.
  return {
    coders: [{ id: AES, numIn: 1, numOut: 1, props: aesProps }, first],
    bindPairs: [{ inIndex: 1, outIndex: 0 }],
    packed: [0],
    unpackSizes: [coded, total],
  };
}

export { Writer as SevenZipWriter };
