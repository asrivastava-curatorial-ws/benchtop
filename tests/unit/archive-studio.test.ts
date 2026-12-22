import { describe, expect, it } from 'vitest';
import {
  addFiles,
  crc32,
  detect,
  freePath,
  type Item,
  moveInto,
  PasswordNeeded,
  readZip,
  removePaths,
  renamePath,
  summary,
  tidyPath,
  withFolders,
  write7z,
  writeZip,
} from '../../src/lib/archive-studio';

type LibArchive = {
  Archive: { open(file: File): Promise<{ usePassword(p: string): Promise<void>; extractFiles(): Promise<unknown>; getFilesArray(): Promise<{ file: File; path: string }[]> }> };
};

const lib = async (): Promise<LibArchive> => (await import('../../node_modules/libarchive.js/dist/libarchive-node.mjs' as string)) as LibArchive;

const text = (s: string) => new TextEncoder().encode(s);
const when = new Date(2026, 11, 21, 10, 30, 0);
const file = (path: string, body: string): Item => ({ path, dir: false, data: text(body), date: when });

const sample = (): Item[] =>
  withFolders([
    file('readme.txt', 'Read me first\n'),
    file('docs/guide.md', `# Guide\n${'Lots of words. '.repeat(400)}`),
    file('docs/img/empty.bin', ''),
    { path: 'empty-folder', dir: true, data: new Uint8Array(0), date: when },
  ]);

async function listWithLibarchive(name: string, bytes: Uint8Array, password = '') {
  const { Archive } = await lib();
  const reader = await Archive.open(new File([bytes as BlobPart], name));
  if (password) await reader.usePassword(password);
  await reader.extractFiles();
  const files = await reader.getFilesArray();
  return Object.fromEntries(await Promise.all(files.map(async ({ file, path }) => [`${path}${file.name}`, new TextDecoder().decode(await file.arrayBuffer())] as const)));
}

describe('archive paths', () => {
  it('keeps paths inside the archive', () => {
    expect(tidyPath('C:\\Users\\..\\x/./y.txt')).toBe('Users/x/y.txt');
    expect(tidyPath('/../../etc/passwd')).toBe('etc/passwd');
  });

  it('adds the folders files are in, and finds free names', () => {
    const items = withFolders([file('a/b/c.txt', 'x')]);
    expect(items.map((i) => i.path).sort()).toEqual(['a', 'a/b', 'a/b/c.txt']);
    expect(freePath(items, 'a/b/c.txt')).toBe('a/b/c (2).txt');
    expect(freePath(items, 'A/B/C.TXT')).toBe('A/B/C (2).TXT');
  });

  it('renames and moves folders with everything in them', () => {
    let items = sample();
    items = renamePath(items, 'docs', 'manual');
    expect(items.map((i) => i.path)).toContain('manual/img/empty.bin');
    expect(items.some((i) => i.path.startsWith('docs'))).toBe(false);
    expect(() => renamePath(items, 'manual', 'manual/inner')).toThrow(/inside itself/);
    expect(() => renamePath(items, 'readme.txt', 'manual')).toThrow(/already there/);
    items = moveInto(items, ['readme.txt', 'manual/img'], 'empty-folder');
    expect(items.map((i) => i.path)).toEqual(expect.arrayContaining(['empty-folder/readme.txt', 'empty-folder/img/empty.bin']));
    items = removePaths(items, ['empty-folder/img']);
    expect(items.some((i) => i.path.includes('img'))).toBe(false);
  });

  it('replaces a file added again and renames clashes it cannot replace', () => {
    let items = addFiles(sample(), 'docs', [{ path: 'guide.md', data: text('new guide') }]);
    expect(new TextDecoder().decode(items.find((i) => i.path === 'docs/guide.md')?.data)).toBe('new guide');
    items = addFiles(items, '', [{ path: 'docs', data: text('a file called docs') }]);
    expect(items.find((i) => i.path === 'docs (2)')?.dir).toBe(false);
  });

  it('counts files and bytes', () => {
    expect(summary(sample())).toEqual({ files: 3, folders: 3, bytes: 14 + 8 + 15 * 400, packed: null });
  });
});

describe('archive formats', () => {
  it('computes CRC-32 as zlib does', () => {
    expect(crc32(text('123456789'))).toBe(0xcbf43926);
  });

  it('recognises archives by their first bytes', () => {
    expect(detect('x', Uint8Array.from([0x50, 0x4b, 3, 4])).label).toBe('ZIP');
    expect(detect('a.docx', Uint8Array.from([0x50, 0x4b, 3, 4])).label).toBe('ZIP (DOCX)');
    expect(detect('x', Uint8Array.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])).saveAs).toBe('7z');
    expect(detect('x', Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 1])).label).toBe('RAR 5');
    expect(detect('x.tgz', Uint8Array.from([0x1f, 0x8b, 8])).saveAs).toBe('tar.gz');
    expect(detect('x.txt.gz', Uint8Array.from([0x1f, 0x8b, 8])).saveAs).toBe('gz');
  });

  it('writes ZIPs with AES-256 passwords and comments, and reads them back', async () => {
    const zip = await writeZip(sample(), { level: 9, password: 'museum', comment: 'Exhibit files' });
    await expect(readZip(zip)).rejects.toBeInstanceOf(PasswordNeeded);
    await expect(readZip(zip, 'wrong')).rejects.toThrow(/password/);
    const back = await readZip(zip, 'museum');
    expect(back.comment).toBe('Exhibit files');
    expect(back.encrypted).toBe(true);
    expect(back.items.map((i) => i.path).sort()).toEqual(['docs', 'docs/guide.md', 'docs/img', 'docs/img/empty.bin', 'empty-folder', 'readme.txt']);
    expect(new TextDecoder().decode(back.items.find((i) => i.path === 'readme.txt')?.data)).toBe('Read me first\n');
    expect(back.items.find((i) => i.path === 'readme.txt')?.date.getTime()).toBe(when.getTime());
  });

  it('writes ZipCrypto ZIPs that libarchive opens too', async () => {
    const zip = await writeZip([file('a.txt', 'old scheme')], { level: 6, password: 'pw', zipCrypto: true });
    expect(await listWithLibarchive('a.zip', zip, 'pw')).toEqual({ 'a.txt': 'old scheme' });
  });

  it('writes 7z archives (LZMA and stored) that libarchive reads', async () => {
    for (const method of ['lzma', 'store'] as const) {
      const bytes = await write7z(sample(), { method, level: 5 });
      expect([...bytes.subarray(0, 6)]).toEqual([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
      const files = await listWithLibarchive('x.7z', bytes);
      expect(files['readme.txt']).toBe('Read me first\n');
      expect(files['docs/guide.md']?.startsWith('# Guide')).toBe(true);
      expect(files['docs/img/empty.bin']).toBe('');
    }
    const lzma = await write7z(sample(), { method: 'lzma', level: 5 });
    const stored = await write7z(sample(), { method: 'store' });
    expect(lzma.length).toBeLessThan(stored.length / 3);
  });

  it('writes an empty 7z archive', async () => {
    const bytes = await write7z([{ path: 'only-folder', dir: true, data: new Uint8Array(0), date: when }], { method: 'lzma' });
    expect(await listWithLibarchive('x.7z', bytes)).toEqual({});
  });
});
