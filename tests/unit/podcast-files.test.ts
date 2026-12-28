/** Zip files, whole projects in one file, and scripts as text. */
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { MemorySounds } from '../../src/lib/audio/store';
import { RATE } from '../../src/lib/audio/timeline';
import { readBundle, soundsUsed, writeBundle } from '../../src/lib/podcast/bundle';
import { type Block, newItem, newProject, type Project } from '../../src/lib/podcast/model';
import { readScript, scriptText } from '../../src/lib/podcast/script';
import { openZip, ZipWriter } from '../../src/lib/podcast/zip';

const collect = async (run: (zip: ZipWriter) => Promise<void>): Promise<Uint8Array> => {
  const parts: Uint8Array[] = [];
  const zip = new ZipWriter((b) => void parts.push(b.slice()));
  await run(zip);
  await zip.close();
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
};

describe('zip files', () => {
  it('writes what other programs read', async () => {
    const bytes = await collect(async (z) => {
      await z.add('mimetype', 'application/epub+zip');
      await z.add('notes/ಕನ್ನಡ.txt', 'ನಮಸ್ಕಾರ '.repeat(500));
      await z.begin('sound.mp3');
      await z.piece(strToU8('abc'));
      await z.piece(strToU8('def'));
      await z.end();
      await z.add('empty.txt', '');
    });
    const read = unzipSync(bytes);
    expect(Object.keys(read)).toEqual(['mimetype', 'notes/ಕನ್ನಡ.txt', 'sound.mp3', 'empty.txt']);
    expect(new TextDecoder().decode(read['sound.mp3'])).toBe('abcdef');
    expect(new TextDecoder().decode(read['notes/ಕನ್ನಡ.txt'])).toBe('ನಮಸ್ಕಾರ '.repeat(500));
    // An EPUB must begin with its type, unpacked and without extra fields.
    expect(new TextDecoder().decode(bytes.subarray(30, 58))).toBe('mimetypeapplication/epub+zip');
    expect(bytes[28] | (bytes[29] << 8)).toBe(0);
    expect(bytes[6] & 8).toBe(0);
  });
  it('reads its own files and those of others, a piece at a time', async () => {
    const own = await collect(async (z) => {
      await z.add('a.json', '{"a":1}'.repeat(100));
      await z.begin('long.wav', 5e9);
      await z.piece(new Uint8Array(1000).fill(7));
      await z.end();
    });
    const list = await openZip(new Blob([own as BlobPart]));
    expect(list.map((e) => [e.name, e.size])).toEqual([
      ['a.json', 700],
      ['long.wav', 1000],
    ]);
    expect((await list[1].bytes()).every((v) => v === 7)).toBe(true);
    expect((await (await list[1].data()).slice(10, 20).arrayBuffer()).byteLength).toBe(10);
    expect(new TextDecoder().decode(await list[0].bytes())).toBe('{"a":1}'.repeat(100));
    const other = await openZip(new Blob([zipSync({ 'x/y.txt': strToU8('hello hello hello hello') }) as BlobPart]));
    expect(new TextDecoder().decode(await other[0].bytes())).toBe('hello hello hello hello');
    await expect(openZip(new Blob(['not a zip']))).rejects.toThrow('not a ZIP');
  });
});

describe('a project in one file', () => {
  const tone = (n: number, f: number) => Float32Array.from({ length: n }, (_, i) => Math.round(Math.sin((2 * Math.PI * f * i) / RATE) * 0.98 * 8388608) / 8388608);
  const make = async (): Promise<{ p: Project; store: MemorySounds; voice: Float32Array }> => {
    const store = new MemorySounds();
    const voice = tone(RATE * 11 + 17, 220);
    for (const [id, sound] of [
      ['one', [voice]],
      ['raw', [tone(5000, 440)]],
      ['pad', [tone(3001, 300), tone(3001, 330)]],
      ['unused', [tone(3000, 100)]],
    ] as const) {
      await store.create(id, sound.length);
      await store.append(id, sound);
      await store.finish(id);
    }
    await store.put('cover-x.jpg', new Uint8Array([255, 216, 1, 2, 3]));
    const item = newItem('chapter', 'One', 'audiobook');
    item.timeline.tracks[0].clips = [{ id: 'c', sound: 'one', at: 0, from: 0, length: voice.length, gain: 0, fadeIn: 0, fadeOut: 0 }];
    const info = (name: string, channels: number, frames: number) => ({ name, channels, frames, how: 'recorded' as const });
    const p = newProject('audiobook', {
      id: 'book-one',
      title: 'River',
      cover: 'cover-x.jpg',
      items: [item],
      sounds: { one: { ...info('Take', 1, voice.length), of: 'raw' }, raw: info('Raw', 1, 5000), pad: info('Pad', 2, 3001), unused: info('Unused', 1, 3000) },
      pads: [{ id: 'p', name: 'Bell', sound: 'pad' }],
      transcripts: { one: { language: 'en', words: [['hello', 0, 100, 0.9]] }, unused: { language: 'en', words: [] } },
    });
    return { p, store, voice };
  };
  it('comes back bit for bit, without what nothing uses', async () => {
    const { p, store, voice } = await make();
    expect(soundsUsed(p).sort()).toEqual(['one', 'pad', 'raw']);
    const parts: Uint8Array[] = [];
    let last = 0;
    await writeBundle(
      p,
      store,
      (b) => void parts.push(b.slice()),
      (f) => (last = f),
    );
    expect(last).toBe(1);
    const file = new Blob(parts as BlobPart[]);
    const names = (await openZip(file)).map((e) => e.name);
    expect(names).toEqual(['project.json', 'pictures/cover-x.jpg', ...names.filter((n) => n.startsWith('sounds/'))]);
    const into = new MemorySounds();
    const back = await readBundle(
      file,
      () => into,
      () => false,
    );
    expect(back).toMatchObject({ id: 'book-one', title: 'River', cover: 'cover-x.jpg' });
    expect(Object.keys(back.sounds).sort()).toEqual(['one', 'pad', 'raw']);
    const [x] = await into.read('one', 0, voice.length);
    expect(x.every((v, i) => v === voice[i])).toBe(true);
    expect((await into.info('pad'))?.channels).toBe(2);
    expect(await into.get('cover-x.jpg')).toEqual(new Uint8Array([255, 216, 1, 2, 3]));
    expect(new TextDecoder().decode((await into.get('one.words')) ?? undefined)).toContain('hello');
    // One that is here already gets another id, so nothing is written over.
    const second = await readBundle(
      file,
      () => new MemorySounds(),
      (id) => id === 'book-one',
    );
    expect(second.id).not.toBe('book-one');
  });
  it('refuses files that are not whole', async () => {
    const { p, store } = await make();
    const parts: Uint8Array[] = [];
    await writeBundle({ ...p, sounds: { ...p.sounds, raw: p.sounds.raw } }, store, (b) => void parts.push(b.slice()));
    const whole = new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
    const entries = unzipSync(whole);
    delete entries['sounds/raw.wav'];
    const into = new MemorySounds();
    await expect(
      readBundle(
        new Blob([zipSync(entries) as BlobPart]),
        () => into,
        () => false,
      ),
    ).rejects.toThrow('“Raw” is missing');
    expect(await into.list()).toHaveLength(0);
    await expect(
      readBundle(
        new Blob([zipSync({ 'a.txt': strToU8('a') }) as BlobPart]),
        () => into,
        () => false,
      ),
    ).rejects.toThrow('not a project');
  });
});

describe('scripts as text', () => {
  const voices = [
    { id: 'n', name: 'Narrator', model: '', rate: 1, speaker: 0 },
    { id: 'm', name: 'Meera', model: '', rate: 1, speaker: 0 },
  ];
  it('keeps paragraphs, notes, headings and who reads them', () => {
    const text = '# The Stairs\n\nShe climbed.\n\n> softly\n\nMeera: Is anyone there?';
    const blocks = readScript(text, [], voices);
    expect(blocks.map((b) => [b.kind, b.text, b.voice])).toEqual([
      ['heading', 'The Stairs', undefined],
      ['text', 'She climbed.', undefined],
      ['note', 'softly', undefined],
      ['text', 'Is anyone there?', 'm'],
    ]);
    expect(scriptText(blocks, voices)).toBe(text);
  });
  it('keeps the ids of paragraphs that stay, so their recordings stay with them', () => {
    const old = readScript('One.\n\nTwo.\n\nThree.', [], voices);
    const ids = (list: Block[]) => list.map((b) => b.id);
    const next = readScript('One.\n\nTwo and a half.\n\nThree.', old, voices);
    expect(ids(next)[0]).toBe(ids(old)[0]);
    expect(ids(next)[2]).toBe(ids(old)[2]);
    const moved = readScript('Three.\n\nOne.', old, voices);
    expect(new Set(ids(moved))).toEqual(new Set([ids(old)[0], ids(old)[2]]));
    expect(new Set(ids(readScript('Same.\n\nSame.', [], voices))).size).toBe(2);
  });
});
