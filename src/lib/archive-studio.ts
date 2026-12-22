/**
 * Archive Studio's model: the files and folders of an archive, kept in memory
 * so they can be added, renamed, moved, edited and deleted, and written back as
 * ZIP (with AES-256 passwords), 7z (LZMA, with AES-256 passwords), TAR and its
 * compressed kinds, ISO, CAB and stored RAR 5.  ZIP goes through zip.js; 7z is
 * written here (and encrypted 7z opened, sevenzip.ts); ISO, CAB and RAR are
 * written by archive-formats.ts; reading the other formats and writing TAR goes
 * through libarchive (archive-engine.ts).
 */
import { crc32, PasswordNeeded } from './archive-common';
import { compression, decompress } from './decompress';

export { crc32, PasswordNeeded };

export interface Item {
  /** Path inside the archive, with forward slashes; folders end without a slash. */
  readonly path: string;
  readonly dir: boolean;
  readonly data: Uint8Array;
  readonly date: Date;
  /** Size inside the archive, when it was read from one. */
  readonly packed?: number;
  readonly crc?: number;
  readonly encrypted?: boolean;
  readonly comment?: string;
  /** Unix permissions, when the archive had them. */
  readonly mode?: number;
}

export type SaveFormat = 'zip' | '7z' | 'tar' | 'tar.gz' | 'tar.bz2' | 'tar.xz' | 'tar.zst' | 'tar.lz4' | 'gz' | 'zst' | 'lz4' | 'iso' | 'cab' | 'rar';

export const SAVE_FORMATS: readonly (readonly [SaveFormat, string, string])[] = [
  ['zip', 'ZIP', '.zip'],
  ['7z', '7-Zip', '.7z'],
  ['tar', 'TAR', '.tar'],
  ['tar.gz', 'TAR + gzip', '.tar.gz'],
  ['tar.bz2', 'TAR + bzip2', '.tar.bz2'],
  ['tar.xz', 'TAR + xz', '.tar.xz'],
  ['tar.zst', 'TAR + Zstandard', '.tar.zst'],
  ['tar.lz4', 'TAR + LZ4', '.tar.lz4'],
  ['gz', 'gzip (one file)', '.gz'],
  ['zst', 'Zstandard (one file)', '.zst'],
  ['lz4', 'LZ4 (one file)', '.lz4'],
  ['iso', 'ISO disc image', '.iso'],
  ['cab', 'Cabinet (CAB)', '.cab'],
  ['rar', 'RAR 5 (stored, not compressed)', '.rar'],
];

/** Formats that hold exactly one file. */
export const ONE_FILE: readonly SaveFormat[] = ['gz', 'zst', 'lz4'];

export interface Detected {
  /** What the file is, for people: "ZIP", "7-Zip", "RAR 5", "TAR + gzip"… */
  readonly label: string;
  /** How it is read. */
  readonly reader: 'zip' | 'libarchive' | 'stream';
  /** The format it is saved back in, when it can be. */
  readonly saveAs: SaveFormat | null;
  /** For a compressed stream: how it is labelled and saved when a TAR turns out to be inside. */
  readonly asTar?: { readonly label: string; readonly saveAs: SaveFormat | null };
}

const starts = (bytes: Uint8Array, magic: readonly number[], at = 0) => magic.every((b, i) => bytes[at + i] === b);
const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
const isTar = (bytes: Uint8Array) => ascii(bytes, 257, 5) === 'ustar';

/** What kind of archive a file is, from its first bytes (and name, for TAR without a magic number). */
export function detect(name: string, bytes: Uint8Array): Detected {
  const lower = name.toLowerCase();
  if (starts(bytes, [0x50, 0x4b, 0x03, 0x04]) || starts(bytes, [0x50, 0x4b, 0x05, 0x06]) || starts(bytes, [0x50, 0x4b, 0x07, 0x08])) {
    const office = /\.(docx|xlsx|pptx|odt|ods|odp|epub|jar|apk|xpi|vsix|whl|nupkg|3mf|kmz)$/.exec(lower)?.[1];
    return { label: office ? `ZIP (${office.toUpperCase()})` : 'ZIP', reader: 'zip', saveAs: 'zip' };
  }
  if (starts(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return { label: '7-Zip', reader: 'libarchive', saveAs: '7z' };
  if (starts(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return { label: bytes[6] === 1 ? 'RAR 5' : 'RAR', reader: 'libarchive', saveAs: 'rar' };
  const packed = compression(bytes);
  if (packed !== 'none') {
    const kind = { gzip: 'gz', bzip2: 'bz2', xz: 'xz', zstd: 'zst', lzma: 'lzma', lz4: 'lz4' }[packed];
    const name = { gzip: 'gzip', bzip2: 'bzip2', xz: 'xz', zstd: 'Zstandard', lzma: 'LZMA', lz4: 'LZ4' }[packed];
    const asTar = { label: `TAR + ${name}`, saveAs: ({ gzip: 'tar.gz', bzip2: 'tar.bz2', xz: 'tar.xz', zstd: 'tar.zst', lz4: 'tar.lz4', lzma: null } as const)[packed] };
    const tarName = /\.(tgz|tbz2?|txz|tzst|tlz4|tar\.(gz|bz2|xz|zst|lzma|lz4))$/.test(lower);
    const one = { label: `${kind} (compressed file)`, saveAs: ({ gzip: 'gz', zstd: 'zst', lz4: 'lz4', bzip2: null, xz: null, lzma: null } as const)[packed] };
    return { ...(tarName ? asTar : one), reader: 'stream', asTar };
  }
  if (isTar(bytes) || lower.endsWith('.tar')) return { label: 'TAR', reader: 'libarchive', saveAs: 'tar' };
  if (ascii(bytes, 32769, 5) === 'CD001') return { label: 'ISO disc image', reader: 'libarchive', saveAs: 'iso' };
  if (ascii(bytes, 0, 4) === 'MSCF') return { label: 'Cabinet (CAB)', reader: 'libarchive', saveAs: 'cab' };
  if (ascii(bytes, 0, 8) === '!<arch>\n') return { label: lower.endsWith('.deb') ? 'Debian package (ar)' : 'ar archive', reader: 'libarchive', saveAs: null };
  if (/^07070[127]/.test(ascii(bytes, 0, 6))) return { label: 'cpio', reader: 'libarchive', saveAs: null };
  if (ascii(bytes, 0, 4) === 'xar!') return { label: 'XAR', reader: 'libarchive', saveAs: null };
  if (/^-l[hz].-$/.test(ascii(bytes, 2, 5))) return { label: 'LHA', reader: 'libarchive', saveAs: null };
  return { label: 'Archive', reader: 'libarchive', saveAs: null };
}

/** The bytes of a compressed stream (.gz, .bz2, .xz, .zst, .lzma, .lz4) unpacked, and whether a TAR is inside. */
export async function unpackStream(bytes: Uint8Array): Promise<{ data: Uint8Array; tar: boolean }> {
  const data = await decompress(bytes);
  return { data, tar: isTar(data) };
}

/* ------------------------------------------------------------- paths -- */

/** A path safe inside an archive: forward slashes, no leading slash or drive letter, no "." or "..". */
export function tidyPath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:/, '')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Folder items for every folder a file is in, so the tree is complete. */
export function withFolders(items: readonly Item[]): Item[] {
  const have = new Set(items.filter((i) => i.dir).map((i) => i.path));
  const out = [...items];
  for (const i of items) {
    for (let p = parentOf(i.path); p; p = parentOf(p)) {
      if (have.has(p)) continue;
      have.add(p);
      out.push({ path: p, dir: true, data: new Uint8Array(0), date: i.date });
    }
  }
  return out;
}

/** A path not yet taken: "name (2).txt" and so on. */
export function freePath(items: readonly Item[], path: string): string {
  const taken = new Set(items.map((i) => i.path.toLowerCase()));
  if (!taken.has(path.toLowerCase())) return path;
  const dot = baseName(path).lastIndexOf('.');
  const stem = dot > 0 ? path.slice(0, path.length - (baseName(path).length - dot)) : path;
  const ext = dot > 0 ? baseName(path).slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Renames a file, or a folder and everything in it. */
export function renamePath(items: readonly Item[], from: string, to: string): Item[] {
  const target = tidyPath(to);
  if (!target) throw new Error('A name cannot be empty.');
  if (target === from) return [...items];
  if (target.startsWith(`${from}/`)) throw new Error('A folder cannot go inside itself.');
  const moving = (p: string) => p === from || p.startsWith(`${from}/`);
  if (items.some((i) => !moving(i.path) && (i.path.toLowerCase() === target.toLowerCase() || i.path.toLowerCase().startsWith(`${target.toLowerCase()}/`))))
    throw new Error(`Something called ${baseName(target)} is already there.`);
  return withFolders(items.map((i) => (moving(i.path) ? { ...i, path: target + i.path.slice(from.length) } : i)));
}

/** Moves files and folders into a folder ("" for the top). */
export function moveInto(items: readonly Item[], paths: readonly string[], folder: string): Item[] {
  let out = [...items];
  // Folders first would make their contents move twice; a path inside another moved one moves with it.
  const roots = paths.filter((p) => !paths.some((q) => q !== p && p.startsWith(`${q}/`)));
  for (const p of roots) {
    if (folder === p || folder.startsWith(`${p}/`)) throw new Error('A folder cannot go inside itself.');
    if (parentOf(p) === folder) continue;
    out = renamePath(out, p, folder ? `${folder}/${baseName(p)}` : baseName(p));
  }
  return out;
}

/** Removes files and folders (with everything in them). */
export function removePaths(items: readonly Item[], paths: readonly string[]): Item[] {
  return items.filter((i) => !paths.some((p) => i.path === p || i.path.startsWith(`${p}/`)));
}

/** Adds files under a folder, renaming any that would clash. */
export function addFiles(items: readonly Item[], folder: string, files: readonly { path: string; data: Uint8Array; date?: Date }[]): Item[] {
  let out = [...items];
  for (const f of files) {
    const path = tidyPath(folder ? `${folder}/${f.path}` : f.path);
    if (!path) continue;
    const existing = out.find((i) => i.path === path && !i.dir);
    if (existing) out = out.map((i) => (i === existing ? { ...i, data: f.data, date: f.date ?? new Date(), packed: undefined, crc: undefined, encrypted: undefined } : i));
    else out.push({ path: freePath(out, path), dir: false, data: f.data, date: f.date ?? new Date() });
  }
  return withFolders(out);
}

/* ------------------------------------------------------------- CRC-32 -- */

/* ---------------------------------------------------------------- ZIP -- */

async function zipjs() {
  const z = await import('@zip.js/zip.js');
  // Everything runs here; the browser's own (de)compression streams do the work.
  z.configure({ useWebWorkers: false });
  return z;
}

/** The files of a ZIP, with their sizes, dates and comments; `password` opens encrypted ones. */
export async function readZip(bytes: Uint8Array, password = ''): Promise<{ items: Item[]; comment: string; encrypted: boolean }> {
  const z = await zipjs();
  const reader = new z.ZipReader(new z.Uint8ArrayReader(bytes));
  try {
    const entries = await reader.getEntries();
    const encrypted = entries.some((e) => e.encrypted);
    if (encrypted && !password) throw new PasswordNeeded();
    const items: Item[] = [];
    for (const e of entries) {
      const path = tidyPath(e.filename);
      if (!path) continue;
      if (e.directory) {
        items.push({ path, dir: true, data: new Uint8Array(0), date: e.lastModDate });
        continue;
      }
      let data: Uint8Array;
      try {
        data = e.getData ? await e.getData(new z.Uint8ArrayWriter(), { password: e.encrypted ? password : undefined, checkSignature: true }) : new Uint8Array(0);
      } catch (error) {
        if (e.encrypted && /password/i.test(String(error))) throw new PasswordNeeded('That password does not open this archive.');
        throw error;
      }
      const external = (e as unknown as { externalFileAttributes?: number }).externalFileAttributes ?? 0;
      const mode = external >>> 16;
      items.push({
        path,
        dir: false,
        data,
        date: e.lastModDate,
        packed: e.compressedSize,
        crc: (e as unknown as { signature?: number }).signature,
        encrypted: e.encrypted,
        ...(e.comment ? { comment: e.comment } : {}),
        ...(mode ? { mode } : {}),
      });
    }
    const comment = reader.comment?.length ? new TextDecoder().decode(reader.comment) : '';
    return { items: withFolders(items), comment, encrypted };
  } finally {
    await reader.close();
  }
}

export interface ZipOptions {
  /** 0 (store) to 9 (smallest). */
  readonly level: number;
  readonly password?: string;
  /** The old ZipCrypto scheme that every program opens but is easy to break; AES-256 otherwise. */
  readonly zipCrypto?: boolean;
  readonly comment?: string;
}

export async function writeZip(items: readonly Item[], options: ZipOptions): Promise<Uint8Array> {
  const z = await zipjs();
  const writer = new z.ZipWriter(new z.Uint8ArrayWriter(), {
    level: options.level,
    ...(options.password ? { password: options.password, ...(options.zipCrypto ? { zipCrypto: true } : { encryptionStrength: 3 as const }) } : {}),
  });
  const sorted = [...items].sort((a, b) => a.path.localeCompare(b.path));
  for (const i of sorted) {
    if (i.dir) {
      // Folders are listed only when empty; the others are implied by their files.
      if (!sorted.some((x) => x.path.startsWith(`${i.path}/`))) await writer.add(`${i.path}/`, undefined, { directory: true, lastModDate: i.date });
      continue;
    }
    await writer.add(i.path, new z.Uint8ArrayReader(i.data), { lastModDate: i.date, ...(i.comment ? { comment: i.comment } : {}) });
  }
  return writer.close(options.comment ? new TextEncoder().encode(options.comment) : undefined);
}

/* ----------------------------------------------------------------- 7z -- */

const FILETIME_EPOCH = 116_444_736_000_000_000n;

export interface SevenZipOptions {
  /** LZMA (compressed, solid) or copy (stored). */
  readonly method: 'lzma' | 'store';
  /** 1 (fastest) to 9 (smallest). */
  readonly level?: number;
  /** Encrypts the files with AES-256, as 7-Zip does. */
  readonly password?: string;
  /** With a password, encrypts the list of names too, so nothing opens without it. */
  readonly hideNames?: boolean;
  readonly onProgress?: (fraction: number) => void;
}

function lzma(data: Uint8Array, level: number, onProgress?: (fraction: number) => void): Promise<Uint8Array> {
  return import('@blu3r4y/lzma').then(
    ({ compress }) =>
      new Promise<Uint8Array>((resolve, reject) => {
        compress(
          data,
          Math.min(9, Math.max(1, level)) as 1,
          (result, error) => {
            if (error || !result) reject(error instanceof Error ? error : new Error('LZMA compression failed.'));
            else resolve(Uint8Array.from(result as ArrayLike<number>, (b) => b & 0xff));
          },
          (percent) => onProgress?.(Math.max(0, percent)),
        );
      }),
  );
}

/** Writes a 7z archive: one solid LZMA stream (or stored files), with names, dates and attributes, encrypted if asked. */
export async function write7z(items: readonly Item[], options: SevenZipOptions): Promise<Uint8Array> {
  const z = await import('./sevenzip');
  const password = options.password || '';
  const entries = [...withFolders(items)].sort((a, b) => (a.dir === b.dir ? a.path.localeCompare(b.path) : a.dir ? -1 : 1));
  const files = entries.filter((e) => !e.dir && e.data.length > 0);
  const total = files.reduce((s, f) => s + f.data.length, 0);
  const unpacked = new Uint8Array(total);
  let at = 0;
  for (const f of files) {
    unpacked.set(f.data, at);
    at += f.data.length;
  }
  let packed: Uint8Array = new Uint8Array(0);
  let props: Uint8Array | null = null;
  let coded = 0;
  let aesProps: Uint8Array | null = null;
  if (files.length) {
    if (options.method === 'lzma') {
      const alone = await lzma(unpacked, options.level ?? 5, options.onProgress);
      // LZMA-JS writes the .lzma header: 5 bytes of properties, then 8 of size.
      props = alone.subarray(0, 5);
      packed = alone.subarray(13);
    } else packed = unpacked;
    coded = packed.length;
    if (password) {
      const enc = await z.aesEncrypt(packed, password);
      packed = enc.data;
      aesProps = enc.props;
    }
  }

  const h = new z.SevenZipWriter();
  h.byte(0x01); // Header
  if (files.length) {
    h.byte(0x04); // MainStreamsInfo
    z.writeStreams(h, 0, [packed.length], [z.dataFolder(total, coded, props, aesProps)]);
    h.byte(0x08); // SubStreamsInfo
    h.byte(0x0d);
    h.num(files.length);
    if (files.length > 1) {
      h.byte(0x09);
      for (const f of files.slice(0, -1)) h.num(f.data.length);
    }
    h.byte(0x0a);
    h.byte(1);
    for (const f of files) h.u32(crc32(f.data));
    h.byte(0x00);
    h.byte(0x00);
  }
  h.byte(0x05); // FilesInfo
  const ordered = [...files, ...entries.filter((e) => e.dir || e.data.length === 0)];
  h.num(ordered.length);
  const empty = ordered.map((e) => e.dir || e.data.length === 0);
  if (empty.some(Boolean)) {
    const field = new z.SevenZipWriter();
    field.bits(empty);
    h.byte(0x0e);
    h.num(field.length);
    h.bytes(field.done());
    const emptyFiles = ordered.filter((_, i) => empty[i]).map((e) => !e.dir);
    if (emptyFiles.some(Boolean)) {
      const ef = new z.SevenZipWriter();
      ef.bits(emptyFiles);
      h.byte(0x0f);
      h.num(ef.length);
      h.bytes(ef.done());
    }
  }
  const names = new z.SevenZipWriter();
  names.byte(0);
  for (const e of ordered) {
    for (let i = 0; i < e.path.length; i++) {
      const c = e.path.charCodeAt(i);
      names.byte(c);
      names.byte(c >> 8);
    }
    names.byte(0);
    names.byte(0);
  }
  h.byte(0x11);
  h.num(names.length);
  h.bytes(names.done());
  const times = new z.SevenZipWriter();
  times.byte(1);
  times.byte(0);
  for (const e of ordered) times.u64(BigInt(Math.max(0, e.date.getTime())) * 10_000n + FILETIME_EPOCH);
  h.byte(0x14);
  h.num(times.length);
  h.bytes(times.done());
  const attrs = new z.SevenZipWriter();
  attrs.byte(1);
  attrs.byte(0);
  for (const e of ordered) attrs.u32((e.dir ? 0x10 : 0x20) | (e.mode ? 0x8000 | (e.mode << 16) : 0));
  h.byte(0x15);
  h.num(attrs.length);
  h.bytes(attrs.done());
  h.byte(0x00);
  h.byte(0x00);
  const header = h.done();
  if (password && options.hideNames) {
    // The header itself compressed and encrypted, after the data; a short plain one points to it.
    const sealed = await z.encodedHeader(header, await lzma(header, 5), packed.length, password);
    return z.rebuild(sealed.descriptor, [packed, sealed.pack]);
  }
  return z.rebuild(header, files.length ? [packed] : []);
}

/* ------------------------------------------------- gzip, zstd and LZ4 -- */

export async function writeGzip(item: Item, level: number): Promise<Uint8Array> {
  const { gzipSync } = await import('fflate');
  return gzipSync(item.data, { level: Math.min(9, Math.max(0, level)) as 6, filename: baseName(item.path), mtime: item.date });
}

/** Archive Studio's 0–9 scale as Zstandard levels (1 to 19). */
const ZSTD_LEVELS = [1, 1, 2, 3, 5, 7, 9, 12, 15, 19] as const;

/** Zstandard, by the reference library compiled to WebAssembly; `level` is 0 to 9. */
export async function writeZstd(data: Uint8Array, level: number): Promise<Uint8Array> {
  const z = await import('@bokuweb/zstd-wasm');
  // The library finds its WebAssembly beside itself (the build copies it).
  await z.init();
  return z.compress(data, ZSTD_LEVELS[Math.min(9, Math.max(0, Math.round(level)))]);
}

/** An LZ4 frame, as the lz4 program writes. */
export async function writeLz4(data: Uint8Array): Promise<Uint8Array> {
  return (await import('./lz4')).compressLz4(data);
}

/* -------------------------------------------------------------- summary -- */

export function summary(items: readonly Item[]): { files: number; folders: number; bytes: number; packed: number | null } {
  const files = items.filter((i) => !i.dir);
  const allPacked = files.every((f) => f.packed !== undefined);
  return { files: files.length, folders: items.length - files.length, bytes: files.reduce((s, f) => s + f.data.length, 0), packed: allPacked ? files.reduce((s, f) => s + (f.packed ?? 0), 0) : null };
}
