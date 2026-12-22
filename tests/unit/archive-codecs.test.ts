import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cabChecksum, writeCab, writeIso, writeRar, writeTarPlain } from '../../src/lib/archive-formats';
import { crc32, detect, type Item, PasswordNeeded, withFolders, write7z, writeLz4, writeZstd } from '../../src/lib/archive-studio';
import { bunzip2 } from '../../src/lib/bzip2';
import { compression, decompress } from '../../src/lib/decompress';
import { compressLz4, decompressLz4, xxh32 } from '../../src/lib/lz4';
import { decodeLzma, decodeLzma2, decodeLzmaAlone } from '../../src/lib/lzma-decode';
import { decrypt7z, inspect7z, WrongPassword } from '../../src/lib/sevenzip';

type LibArchive = {
  Archive: { open(file: File): Promise<{ extractFiles(): Promise<unknown>; getFilesArray(): Promise<{ file: File; path: string }[]> }> };
};
const lib = async (): Promise<LibArchive> => (await import('../../node_modules/libarchive.js/dist/libarchive-node.mjs' as string)) as LibArchive;

/** What a file holds, briefly: its length and CRC-32 (so a failed comparison stays readable). */
const digest = (data: Uint8Array) => `${data.length}:${crc32(data).toString(16)}`;

/** Files libarchive finds in an archive, with their digests. */
async function listed(name: string, bytes: Uint8Array): Promise<Record<string, string>> {
  const { Archive } = await lib();
  const reader = await Archive.open(new File([bytes as BlobPart], name));
  await reader.extractFiles();
  const files = await reader.getFilesArray();
  return Object.fromEntries(await Promise.all(files.map(async ({ file, path }) => [`${path}${file.name}`, digest(new Uint8Array(await file.arrayBuffer()))] as const)));
}

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/archives/${name}`, import.meta.url)));

/** When BENCHTOP_ARCHIVE_OUT is set, what the writers make is kept there to be checked with 7-Zip, cabextract, unrar and others. */
function keep(name: string, bytes: Uint8Array) {
  const dir = process.env.BENCHTOP_ARCHIVE_OUT;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), bytes);
}

// The same words and noise as the script that made the fixtures (an LCG, so they match exactly).
const WORDS = ['archive', 'studio', 'benchtop', 'bangalore', 'museum', 'binder', 'lzma', 'curator', '\n', '1234'].map((w) => new TextEncoder().encode(`${w} `));
const lcg = (x: number) => (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
function sample(n: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let at = 0; at < n; ) {
    x = lcg(x);
    const w = WORDS[(x >>> 16) % WORDS.length] as Uint8Array;
    const k = Math.min(w.length, n - at);
    out.set(w.subarray(0, k), at);
    at += k;
  }
  return out;
}
function noise(n: number, seed = 11): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = lcg(x);
    out[i] = (x >>> 16) & 0xff;
  }
  return out;
}
const join2 = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const mixed = () => join2(sample(20000), noise(1500), new Uint8Array(1000).fill(0x61), sample(3000, 9));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

const text = (s: string) => new TextEncoder().encode(s);
const when = new Date(Date.UTC(2026, 11, 21, 10, 30, 0));
const items = (): Item[] =>
  withFolders([
    { path: 'readme.txt', dir: false, data: text('Read me first\n'), date: when },
    { path: 'docs/guide.md', dir: false, data: text(`# Guide\n${'Lots of words. '.repeat(4000)}`), date: when },
    { path: 'docs/हिन्दी नाम.txt', dir: false, data: text('नमस्ते '.repeat(50)), date: when },
    { path: 'docs/A very long file name that is well past eight characters.data', dir: false, data: noise(70000, 3), date: when },
    { path: 'docs/img/empty.bin', dir: false, data: new Uint8Array(0), date: when },
    { path: 'empty-folder', dir: true, data: new Uint8Array(0), date: when },
  ]);

describe('LZMA and LZMA2 decoding', () => {
  it('unpacks raw LZMA2 as xz writes it, with other lc/lp/pb and uncompressed chunks', () => {
    expect(same(decodeLzma2(fixture('lzma2-a.bin'), 25500), mixed())).toBe(true);
    expect(same(decodeLzma2(fixture('lzma2-b.bin'), 25500), mixed())).toBe(true);
    expect(same(decodeLzma2(fixture('lzma2-noise.bin'), 5000), join2(noise(3000, 5), sample(2000)))).toBe(true);
  });

  it('unpacks raw LZMA and .lzma files of unknown size', () => {
    expect(same(decodeLzma(fixture('lzma-raw.bin'), Uint8Array.from([0x5d, 0, 0, 0x80, 0]), 25500), mixed())).toBe(true);
    expect(same(decodeLzmaAlone(fixture('mixed.lzma')), mixed())).toBe(true);
  });

  it('refuses damaged or cut streams', () => {
    const cut = fixture('lzma2-a.bin').subarray(0, 2000);
    expect(() => decodeLzma2(cut, 25500)).toThrow();
    expect(() => decodeLzma2(fixture('lzma2-a.bin'), 25000)).toThrow();
  });
});

describe('bzip2', () => {
  it('unpacks several blocks, joined streams and long runs', () => {
    expect(same(bunzip2(fixture('big.bz2')), sample(250000, 3))).toBe(true);
    expect(same(bunzip2(fixture('two.bz2')), join2(sample(5000), noise(700)))).toBe(true);
    const runs = new TextDecoder().decode(bunzip2(fixture('runs.bz2')));
    expect(runs).toBe(`${'x'.repeat(300)}yyyy${'z'.repeat(255)}${'q'.repeat(256)}${'w'.repeat(5000)}end`);
  });

  it('notices a damaged block', () => {
    const bad = fixture('big.bz2');
    bad[5000] = (bad[5000] as number) ^ 0x10;
    expect(() => bunzip2(bad)).toThrow(/bzip2/);
  });
});

describe('LZ4', () => {
  it('computes xxHash32', () => {
    expect(xxh32(new Uint8Array(0))).toBe(0x02cc5d05);
    expect(xxh32(text('abc'))).toBe(0x32d153ff);
  });

  it('reads frames lz4 writes: independent, linked with block checksums, and legacy', () => {
    for (const name of ['mixed.lz4', 'mixed-linked.lz4', 'mixed-legacy.lz4']) expect(same(decompressLz4(fixture(name)), mixed()), name).toBe(true);
  });

  it('writes frames that read back, across 4 MB blocks and for data that does not shrink', async () => {
    for (const data of [new Uint8Array(0), text('tiny'), mixed(), noise(50000), sample(9_000_000, 5)]) {
      const packed = compressLz4(data);
      expect(same(decompressLz4(packed), data)).toBe(true);
    }
    const big = sample(9_000_000, 5);
    const packed = await writeLz4(big);
    expect(packed.length).toBeLessThan(big.length / 2);
    keep('sample.lz4', packed);
  });

  it('notices a damaged frame', () => {
    const packed = compressLz4(mixed());
    packed[200] = (packed[200] as number) ^ 0x55;
    expect(() => decompressLz4(packed)).toThrow(/LZ4/);
  });
});

describe('decompress', () => {
  it('recognises and unpacks bzip2, .lzma and LZ4 too', async () => {
    expect(compression(fixture('two.bz2'))).toBe('bzip2');
    expect(compression(fixture('mixed.lzma'))).toBe('lzma');
    expect(compression(fixture('mixed.lz4'))).toBe('lz4');
    expect(compression(fixture('mixed-legacy.lz4'))).toBe('lz4');
    expect(same(await decompress(fixture('mixed.lzma')), mixed())).toBe(true);
    expect(same(await decompress(fixture('mixed.lz4')), mixed())).toBe(true);
    expect((await decompress(fixture('two.bz2'))).length).toBe(5700);
  });

  it('saves Zstandard that fzstd reads back', async () => {
    const { decompress: unzstd } = await import('fzstd');
    const data = mixed();
    for (const level of [1, 6, 9]) {
      const packed = await writeZstd(data, level);
      expect(compression(packed)).toBe('zstd');
      expect(same(unzstd(packed), data)).toBe(true);
    }
    keep('mixed.zst', await writeZstd(data, 6));
  });

  it('labels compressed TARs and single files, and says how each is saved', () => {
    const lz4 = Uint8Array.from([0x04, 0x22, 0x4d, 0x18]);
    const zst = Uint8Array.from([0x28, 0xb5, 0x2f, 0xfd]);
    expect(detect('a.tar.lz4', lz4)).toMatchObject({ label: 'TAR + LZ4', saveAs: 'tar.lz4' });
    expect(detect('notes.txt.lz4', lz4)).toMatchObject({ saveAs: 'lz4', asTar: { saveAs: 'tar.lz4' } });
    expect(detect('a.tzst', zst)).toMatchObject({ label: 'TAR + Zstandard', saveAs: 'tar.zst' });
    expect(detect('dump.sql.zst', zst).saveAs).toBe('zst');
    expect(detect('dump.sql.bz2', fixture('two.bz2')).saveAs).toBe(null);
    const iso = new Uint8Array(40000);
    iso.set(text('CD001'), 32769);
    expect(detect('disc.iso', iso).saveAs).toBe('iso');
    expect(detect('x.cab', text('MSCF')).saveAs).toBe('cab');
    expect(detect('x.rar', Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 1, 0])).saveAs).toBe('rar');
  });
});

describe('encrypted 7z', () => {
  const plain = async () => listed('plain.7z', fixture('plain.7z'));

  it('tells encrypted archives (and hidden names) from plain ones', async () => {
    expect(await inspect7z(fixture('plain.7z'))).toEqual({ encrypted: false, encryptedNames: false });
    expect(await inspect7z(fixture('enc-names.7z'))).toEqual({ encrypted: true, encryptedNames: false });
    expect(await inspect7z(fixture('enc-copy.7z'))).toEqual({ encrypted: true, encryptedNames: false });
    for (const name of ['enc-hidden.7z', 'enc-lzma.7z', 'enc-bcj-nonsolid.7z']) expect(await inspect7z(fixture(name)), name).toEqual({ encrypted: true, encryptedNames: true });
    expect(await decrypt7z(fixture('plain.7z'), null)).toBe(null);
  });

  it('asks for the password and refuses a wrong one', async () => {
    for (const name of ['enc-hidden.7z', 'enc-names.7z', 'enc-copy.7z']) {
      await expect(decrypt7z(fixture(name), null)).rejects.toBeInstanceOf(PasswordNeeded);
      await expect(decrypt7z(fixture(name), 'Benchtop2')).rejects.toBeInstanceOf(PasswordNeeded);
    }
    await expect(decrypt7z(fixture('enc-hidden.7z'), 'nope')).rejects.toBeInstanceOf(WrongPassword);
    await expect(decrypt7z(fixture('enc-names.7z'), 'nope')).rejects.toThrow(/password/);
  });

  it('opens what 7-Zip encrypts: LZMA2, LZMA, stored, BCJ chains, non-solid, hidden names', async () => {
    const expected = await plain();
    expect(Object.keys(expected)).toContain('docs/हिन्दी.txt');
    for (const name of ['enc-hidden.7z', 'enc-names.7z', 'enc-lzma.7z', 'enc-copy.7z', 'enc-bcj-nonsolid.7z']) {
      const opened = await decrypt7z(fixture(name), 'Benchtop1');
      expect(opened, name).not.toBe(null);
      expect(await inspect7z(opened as Uint8Array)).toEqual({ encrypted: false, encryptedNames: false });
      expect(await listed(name, opened as Uint8Array), name).toEqual(expected);
    }
  });

  it('writes 7z with a password (LZMA or stored, names hidden or not) that it opens again', async () => {
    const want = await listed('x.7z', await write7z(items(), { method: 'lzma', level: 5 }));
    expect(want['docs/हिन्दी नाम.txt']).toBe(digest(text('नमस्ते '.repeat(50))));
    for (const [method, hideNames] of [
      ['lzma', true],
      ['lzma', false],
      ['store', true],
      ['store', false],
    ] as const) {
      const bytes = await write7z(items(), { method, level: 5, password: 'Curator B', hideNames });
      keep(`sealed-${method}${hideNames ? '-hidden' : ''}.7z`, bytes);
      expect(await inspect7z(bytes)).toEqual({ encrypted: true, encryptedNames: hideNames });
      await expect(decrypt7z(bytes, null)).rejects.toBeInstanceOf(PasswordNeeded);
      await expect(decrypt7z(bytes, 'curator b')).rejects.toBeInstanceOf(PasswordNeeded);
      expect(await listed('x.7z', (await decrypt7z(bytes, 'Curator B')) as Uint8Array), `${method} ${hideNames}`).toEqual(want);
    }
  });

  it('hides names in an archive with only folders and empty files', async () => {
    const bytes = await write7z([{ path: 'folder/empty.txt', dir: false, data: new Uint8Array(0), date: when }], { method: 'lzma', password: 'pw', hideNames: true });
    expect((await inspect7z(bytes)).encryptedNames).toBe(true);
    expect(await listed('x.7z', (await decrypt7z(bytes, 'pw')) as Uint8Array)).toEqual({ 'folder/empty.txt': '0:0' });
  });
});

describe('ISO, CAB and RAR writers', () => {
  const expected = () =>
    Object.fromEntries(
      items()
        .filter((i) => !i.dir)
        .map((i) => [i.path, digest(i.data)]),
    );

  it('writes ISO 9660 images with Joliet names that libarchive reads', async () => {
    const iso = writeIso(items(), { volume: 'Exhibit files', date: when });
    keep('exhibit.iso', iso);
    expect(iso.length % 2048).toBe(0);
    expect(new TextDecoder().decode(iso.subarray(32769, 32774))).toBe('CD001');
    expect(new DataView(iso.buffer).getUint32(32768 + 80, true)).toBe(iso.length / 2048);
    expect(iso[34816]).toBe(2);
    expect([...iso.subarray(34816 + 88, 34816 + 91)]).toEqual([0x25, 0x2f, 0x45]);
    expect(await listed('x.iso', iso)).toEqual(expected());
  });

  it('gives ISO 9660 names in 8.3 form, unique in each folder', async () => {
    const clash = withFolders([
      { path: 'Report for January.txt', dir: false, data: text('1'), date: when },
      { path: 'Report for February.txt', dir: false, data: text('2'), date: when },
      { path: 'Report for March.text', dir: false, data: text('3'), date: when },
    ]);
    const iso = writeIso(clash, { date: when });
    const ascii = new TextDecoder('latin1').decode(iso);
    expect(ascii).toContain('REPORT_F.TXT;1');
    expect(ascii).toContain('REPORT_1.TXT;1');
    expect(ascii).toContain('REPORT_F.TEX;1');
    expect(await listed('x.iso', iso)).toEqual({ 'Report for January.txt': digest(text('1')), 'Report for February.txt': digest(text('2')), 'Report for March.text': digest(text('3')) });
  });

  it('refuses a file an ISO cannot hold', () => {
    const huge = { path: 'big.bin', dir: false, data: { length: 2 ** 32 } as unknown as Uint8Array, date: when };
    expect(() => writeIso([huge])).toThrow(/4 GB/);
  });

  it('computes the cabinet checksum as [MS-CAB] does', () => {
    expect(cabChecksum(Uint8Array.from([1, 2, 3, 4]))).toBe(0x04030201);
    expect(cabChecksum(Uint8Array.from([1, 2, 3, 4, 5, 6, 7]))).toBe((0x04030201 ^ 0x050607) >>> 0);
    expect(cabChecksum(Uint8Array.from([9]), 0x100)).toBe(0x109);
  });

  it('writes cabinets (MSZIP or stored) that libarchive reads', async () => {
    for (const compress of [true, false]) {
      const cab = await writeCab(items(), { compress, level: 9 });
      keep(compress ? 'exhibit-mszip.cab' : 'exhibit-stored.cab', cab);
      expect(new TextDecoder().decode(cab.subarray(0, 4))).toBe('MSCF');
      expect(await listed('x.cab', cab), String(compress)).toEqual(expected());
    }
    const packed = await writeCab(items(), { compress: true });
    const stored = await writeCab(items(), { compress: false });
    expect(packed.length).toBeLessThan(stored.length * 0.75);
    await expect(writeCab([{ path: 'only', dir: true, data: new Uint8Array(0), date: when }])).rejects.toThrow(/at least one file/);
  });

  it('writes TARs with long and non-English names that libarchive reads', async () => {
    const deep = `${'deep-folder/'.repeat(12)}file with a long name.txt`;
    const many = withFolders([...items(), { path: deep, dir: false, data: text('deep'), date: when }, { path: `${'x'.repeat(130)}.txt`, dir: false, data: text('wide'), date: when }]);
    const tar = writeTarPlain(many);
    keep('exhibit.tar', tar);
    expect(tar.length % 10240).toBe(0);
    expect(new TextDecoder().decode(tar.subarray(257, 262))).toBe('ustar');
    expect(await listed('x.tar', tar)).toEqual({ ...expected(), [deep]: digest(text('deep')), [`${'x'.repeat(130)}.txt`]: digest(text('wide')) });
  });

  it('writes stored RAR 5 archives that libarchive reads', async () => {
    const rar = writeRar(items());
    keep('exhibit.rar', rar);
    expect([...rar.subarray(0, 8)]).toEqual([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
    expect(await listed('x.rar', rar)).toEqual(expected());
  });
});
