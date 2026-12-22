/**
 * libarchive (compiled to WebAssembly, in a worker): reads 7z, RAR, TAR and
 * its compressed kinds, ISO, CAB, cpio, ar, XAR and LHA, and writes TAR,
 * plain or with gzip, bzip2 or xz.  Encrypted 7z archives are decrypted first
 * (sevenzip.ts), as libarchive cannot.
 */
import { type Item, PasswordNeeded, tidyPath, withFolders } from './archive-studio';

type Engine = typeof import('libarchive.js');

let engine: Promise<Engine['Archive']> | null = null;

function archive(): Promise<Engine['Archive']> {
  engine ??= import('libarchive.js').then(({ Archive }) => {
    Archive.init({ getWorker: () => new Worker(new URL('./archive.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-libarchive' }) });
    return Archive;
  });
  return engine;
}

/** The files of an archive libarchive reads; `password` opens encrypted ones (7z, ZIP and RAR). */
export async function readWithLibarchive(name: string, bytes: Uint8Array, password = ''): Promise<Item[]> {
  if (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf) {
    const { decrypt7z } = await import('./sevenzip');
    const plain = await decrypt7z(bytes, password || null);
    if (plain) return readWithLibarchive(name, plain);
  }
  const Archive = await archive();
  const reader = await Archive.open(new File([bytes as BlobPart], name || 'archive'));
  const encrypted = await reader.hasEncryptedData();
  if (encrypted && !password) throw new PasswordNeeded();
  if (password) await reader.usePassword(password);
  await reader.extractFiles();
  const list = (await reader.getFilesArray()) as { file: File; path: string }[];
  const items: Item[] = [];
  for (const { file, path } of list) {
    const full = tidyPath(`${path}${file.name}`);
    if (!full || !(file instanceof Blob)) continue;
    items.push({ path: full, dir: false, data: new Uint8Array(await file.arrayBuffer()), date: new Date(file.lastModified || Date.now()) });
  }
  return withFolders(items);
}

export type TarCompression = 'none' | 'gzip' | 'bzip2' | 'xz';

/** Writes the files as a TAR (POSIX pax), plain or compressed. */
export async function writeTar(items: readonly Item[], compression: TarCompression): Promise<Uint8Array> {
  // Plain and gzip-compressed TARs are made here: libarchive.js leaves a plain TAR empty.
  if (compression === 'none' || compression === 'gzip') {
    const { writeTarPlain } = await import('./archive-formats');
    const tar = writeTarPlain(items);
    if (compression === 'none') return tar;
    const { gzipSync } = await import('fflate');
    return gzipSync(tar, { level: 6 });
  }
  const Archive = await archive();
  const { ArchiveCompression, ArchiveFormat } = await import('libarchive.js');
  const files = items.filter((i) => !i.dir).map((i) => ({ file: new File([i.data as BlobPart], i.path.split('/').pop() || 'file', { lastModified: i.date.getTime() }), pathname: i.path }));
  if (!files.length) throw new Error('A TAR needs at least one file.');
  const kind = { none: ArchiveCompression.NONE, gzip: ArchiveCompression.GZIP, bzip2: ArchiveCompression.BZIP2, xz: ArchiveCompression.XZ }[compression];
  const out = await Archive.write({ files: files as never, outputFileName: 'archive.tar', compression: kind, format: ArchiveFormat.PAX, passphrase: null });
  return new Uint8Array(await out.arrayBuffer());
}
