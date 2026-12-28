/** Makes the finished files: every chapter or episode is mixed and encoded once, and goes into each package that wants it. */
import { type Mp3Tags, writeId3 } from '../../lib/audio/id3';
import { duration, frames, newId, RATE } from '../../lib/audio/timeline';
import { compare, fillTimes } from '../../lib/podcast/align';
import { addressOf, type ChapterMark, chaptersJson, type EpisodeFiles, feedGuid, writeFeed } from '../../lib/podcast/feed';
import { type Item, isOut, type Project } from '../../lib/podcast/model';
import { notesHtml, plainText } from '../../lib/podcast/notes';
import { cue, daisy, epubReadAloud, type FinishedChapter, fileName, m3u, type PackageFile, w3cAudiobook } from '../../lib/podcast/packages';
import { labels, type SiteItem, website } from '../../lib/podcast/site';
import { captions, type LineWord, type Paragraph, paragraphs, timelineWords, toSrt, toText, toTranscriptJson, toVtt } from '../../lib/podcast/transcript';
import { ZipWriter } from '../../lib/podcast/zip';
import { isDesktop, saveFile } from '../../platform';
import { appendBytes, cancelSound, encodeOut, type OutPlace, pickOut, sizeOut, writeOut } from '../../platform/sounds';
import { hashOf, type Studio } from './_aps-state';
import { readable } from './_aps-voice';

export interface Choices {
  /** Which files to make. */
  mp3: boolean;
  sample: boolean;
  one: boolean;
  m4b: boolean;
  m4bRate: number;
  epub: boolean;
  daisy: boolean;
  w3c: boolean;
  site: boolean;
  keypad: boolean;
  /** Printed labels with codes that open a stop. */
  labels: boolean;
  feed: boolean;
  transcripts: boolean;
  /** Packages carry their sound at 64 kbit/s. */
  small: boolean;
  /** In a browser, which cannot see what is there already: leaves out sound that has not changed. */
  changed: boolean;
}

export const choicesFor = (p: Project): Choices => ({
  mp3: true,
  sample: p.kind === 'audiobook',
  one: false,
  m4b: p.kind === 'audiobook' && isDesktop,
  m4bRate: 96,
  epub: false,
  daisy: false,
  w3c: false,
  site: p.kind !== 'audiobook',
  keypad: p.kind === 'guide',
  labels: p.kind === 'guide',
  feed: p.kind === 'podcast',
  transcripts: p.kind === 'podcast',
  small: true,
  changed: false,
});

/** Where files go: a folder on the disk, or one ZIP in a browser. */
export interface Sink {
  readonly place: string;
  readonly token: string | null;
  write(path: string, data: string | Uint8Array): Promise<void>;
  /** A file in pieces; nothing else is written until it ends. */
  begin(path: string): Promise<{ piece(bytes: Uint8Array): Promise<void>; end(): Promise<void> }>;
  close(): Promise<string>;
}

export async function openSink(name: string): Promise<Sink | null> {
  if (isDesktop) {
    const out: OutPlace | null = await pickOut(name);
    if (!out) return null;
    return {
      place: out.path,
      token: out.token,
      write: (path, data) => writeOut(out.token, path, typeof data === 'string' ? new TextEncoder().encode(data) : data),
      begin: async (path) => {
        await writeOut(out.token, path, new Uint8Array(0));
        return { piece: (bytes) => writeOut(out.token, path, bytes, true), end: async () => {} };
      },
      close: async () => out.path,
    };
  }
  const parts: BlobPart[] = [];
  const zip = new ZipWriter((bytes) => void parts.push(bytes as BlobPart));
  return {
    place: `${name}.zip`,
    token: null,
    write: (path, data) => zip.add(`${name}/${path}`, data),
    begin: async (path) => {
      await zip.begin(`${name}/${path}`);
      return { piece: (bytes) => zip.piece(bytes), end: () => zip.end() };
    },
    close: async () => {
      await zip.close();
      const saved = await saveFile(`${name}.zip`, new Blob(parts, { type: 'application/zip' }), 'application/zip');
      return saved.saved ? saved.location : '';
    },
  };
}

/** Collects a package that is itself a zip (EPUB, W3C audiobook), piece by piece, into the sink at the end. */
class Package {
  private readonly parts: Uint8Array[] = [];
  readonly zip = new ZipWriter((bytes) => void this.parts.push(bytes));
  constructor(readonly path: string) {}
  async into(sink: Sink): Promise<void> {
    await this.zip.close();
    const out = await sink.begin(this.path);
    for (const p of this.parts.splice(0)) await out.piece(p);
    await out.end();
  }
}

export const safeName = (t: string): string =>
  t
    .replace(/[<>:"/\\|?*]|\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 100) || 'Untitled';

/** Items that have something to publish. */
export const ready = (p: Project): Item[] => p.items.filter((i) => !i.draft && (i.remote || duration(i.timeline) > 0));

const marksOf = (item: Item, shift: number, seconds: number): ChapterMark[] => {
  const list = item.timeline.markers.filter((m) => m.kind === 'chapter').map((m) => ({ title: m.title, start: Math.max(0, (m.at + shift) / RATE), url: m.url }));
  if (!list.length) return [];
  if (list[0].start > 1) list.unshift({ title: item.title, start: 0, url: undefined });
  else list[0].start = 0;
  return list.map((m, i) => ({ ...m, end: list[i + 1]?.start ?? seconds })).filter((m) => m.end > m.start);
};

/** Every paragraph with the time it is read in the finished file. */
export function scriptTimes(s: Studio, item: Item, shift: number, seconds: number): FinishedChapter['script'] {
  const blocks = readable(item.script);
  if (!blocks.length) return [];
  const end = Math.round(seconds * RATE);
  const times: Record<string, { from: number; to: number } | null> = {};
  for (const k of item.timeline.tracks)
    for (const c of k.clips) {
      if (!c.block) continue;
      const t = times[c.block];
      times[c.block] = { from: Math.min(t?.from ?? Number.POSITIVE_INFINITY, c.at), to: Math.max(t?.to ?? 0, c.at + c.length) };
    }
  // Recordings without marks are lined up by what was heard in them.
  if (blocks.some((b) => !times[b.id])) {
    const heard = timelineWords(item.timeline, s.project.transcripts);
    if (heard.length) for (const [id, t] of Object.entries(compare(item.script, heard).times)) times[id] ??= t;
  }
  const moved = Object.fromEntries(Object.entries(times).map(([id, t]) => [id, t ? { from: Math.max(0, t.from + shift), to: Math.min(end, t.to + shift) } : null]));
  const byId = new Map(blocks.map((b) => [b.id, b]));
  return fillTimes(blocks, moved, end).map((t) => ({ block: byId.get(t.id) as (typeof blocks)[number], from: t.from, to: t.to }));
}
/** What a stop says, for those who would rather read it or cannot hear it: what was heard, or else its script. */
function textOf(s: Studio, item: Item, shift: number, seconds: number, words: readonly LineWord[]): Paragraph[] {
  if (words.length) return paragraphs(words);
  return scriptTimes(s, item, shift, seconds).map(({ block, from, to }) => ({
    speaker: '',
    track: '',
    from,
    to,
    words: [{ text: block.text, from, to, sure: 1, track: '', speaker: '', clip: '', sound: '', index: 0 }],
  }));
}
/** Whether the read-along times are known, or only shared out by length. */
export function timesKnown(s: Studio, item: Item): boolean {
  const blocks = readable(item.script);
  const done = new Set(item.timeline.tracks.flatMap((k) => k.clips.map((c) => c.block)));
  return blocks.every((b) => done.has(b.id)) || timelineWords(item.timeline, s.project.transcripts).length > 0;
}

const joined = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export interface Made {
  place: string;
  token: string | null;
  files: number;
  seconds: number;
  /** Episodes or stops whose sound was there already. */
  same: number;
}

/** Makes everything that was chosen. */
export async function publish(s: Studio, want: Choices): Promise<Made | null> {
  let p = s.project;
  const items = ready(p);
  const own = items.filter((i) => !isOut(i));
  if (!items.length) throw new Error('There is nothing to publish yet. Record something, or take away “Not ready” in Details.');
  const sink = await openSink(safeName(p.title));
  if (!sink) return null;
  if (p.kind === 'podcast' && !p.guid && p.address.trim()) {
    // The show's id is worked out once and then never changes.
    s.change((q) => ({ ...q, guid: feedGuid(addressOf(q.address.trim(), 'feed.xml')) }));
    p = s.project;
  }
  let count = 0;
  const write = async (path: string, data: string | Uint8Array) => {
    await sink.write(path, data);
    count++;
  };

  const coverBytes = p.cover ? await s.store.get(p.cover) : null;
  const coverType = p.cover?.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const coverPath = coverBytes ? `cover.${coverType === 'image/png' ? 'png' : 'jpg'}` : null;
  const small = coverBytes ? await thumbnail(coverBytes, coverType, 600) : null;
  if (coverBytes && coverPath) await write(coverPath, coverBytes);

  const book = p.kind === 'audiobook';
  const packed = want.epub || want.daisy || want.w3c;
  const web = want.site || want.feed;
  // Shops want their bit rate; packages and the web can do with less.
  const light = book && want.small && (packed || web || want.one);
  const mainRate = p.bitrate;
  const lightRate = p.channels === 2 ? 96 : 64;

  const epub = want.epub ? new Package(`${safeName(p.title)}.epub`) : null;
  const lpf = want.w3c ? new Package(`${safeName(p.title)}.lpf`) : null;
  if (epub) await epub.zip.add('mimetype', 'application/epub+zip');
  const one = want.one ? new LongMp3(`${safeName(p.title)}.mp3`) : null;
  let m4b: { sound: string } | null = null;
  if (want.m4b && own.length) {
    m4b = { sound: `book-${newId()}` };
    await s.store.create(m4b.sound, p.channels, 16);
  }

  const chapters: FinishedChapter[] = [];
  const site: SiteItem[] = [];
  const feed: Record<string, EpisodeFiles> = {};
  const wholeMarks: { title: string; start: number }[] = [];
  const m4bMarks: { title: string; start: number; end: number }[] = [];
  let m4bAt = 0;
  let total = 0;
  let same = 0;

  const tagsOf = (item: Item, n: number, marks: readonly ChapterMark[], seconds: number, words: readonly LineWord[]): Mp3Tags => {
    const notes = plainText(notesHtml(item.notes || p.description));
    return {
      title: item.title,
      artist: p.author,
      album: p.title,
      albumArtist: book ? p.author : p.publisher || p.author,
      composer: book ? p.narrator : undefined,
      genre: p.genre || (p.kind === 'podcast' ? 'Podcast' : undefined),
      year: book ? p.year : item.date.slice(0, 4),
      track: book || p.kind === 'guide' ? `${n}/${own.length}` : item.number ? String(item.number) : undefined,
      disc: item.season ? String(item.season) : undefined,
      language: p.language,
      publisher: p.publisher,
      copyright: p.copyright,
      comment: notes.slice(0, 3000),
      lyrics: words.length ? toText(words, false).slice(0, 60000) : undefined,
      url: p.kind === 'podcast' && p.address ? p.address : undefined,
      podcast: p.kind === 'podcast' ? { feed: p.address ? addressOf(p.address, 'feed.xml') : '', guid: item.guid } : undefined,
      cover: small ? { type: 'image/jpeg', bytes: small } : undefined,
      chapters: marks.map((m) => ({ title: m.title, start: m.start * 1000, end: Math.min(m.end, seconds) * 1000, url: m.url })),
    };
  };

  for (const item of items) {
    if (item.remote && isOut(item)) {
      site.push({ item, audio: item.remote.url, seconds: item.remote.seconds, chapters: [], transcript: [], ...(p.kind === 'podcast' ? { page: `episodes/${pageName(item)}` } : {}) });
      continue;
    }
    const n = own.indexOf(item) + 1;
    const name = p.kind === 'podcast' ? pageName(item).replace(/\.html$/, '') : fileName(n, item.title, own.length);
    const folder = p.kind === 'podcast' ? 'audio' : 'MP3';
    const audio = `${folder}/${name}.mp3`;
    const all = timelineWords(item.timeline, s.project.transcripts);
    const keep = want.mp3 || (web && !light);
    // An episode that is out already and has not changed is not made again.
    const key = book
      ? ''
      : hashOf([s.hashFor(item), p.target, p.head, p.tail, mainRate, p.cover, item.timeline.markers, all.map((w) => w.text).join(' '), { ...tagsOf(item, n, [], 0, []), cover: null }]);
    const before = !book && item.out?.key === key && item.out.name === name ? item.out : null;
    const there = before && (sink.token ? (await sizeOut(sink.token, audio)) === before.bytes : want.changed) ? before : null;
    const parts: Uint8Array[] = [];
    const done = there ? { frames: Math.round(there.seconds * RATE), shift: there.shift } : await s.finish(item, { format: 'mp3', bitrate: mainRate }, (b) => void parts.push(b));
    const seconds = done.frames / RATE;
    total += seconds;
    const { shift } = done;
    const marks = marksOf(item, shift, seconds);
    const words = all.map((w) => ({ ...w, from: Math.max(0, w.from + shift), to: w.to + shift })).filter((w) => w.to > 0 && w.from < done.frames);
    const mp3 = joined(parts);
    parts.length = 0;
    const tagged = joined([writeId3(tagsOf(item, n, marks, seconds, words)), mp3]);
    if (there) same++;
    else {
      if (keep) await write(audio, tagged);
      if (!book && keep) s.changeItem({ out: { key, name, bytes: tagged.length, seconds, shift } }, item.id);
    }

    let lean = mp3;
    if (light) {
      const list: Uint8Array[] = [];
      await s.finish(item, { format: 'mp3', bitrate: lightRate, what: `Making the small file of ${item.title}` }, (b) => void list.push(b));
      lean = joined(list);
    }
    const inPackage = `audio/${name}.mp3`;
    if (epub) await epub.zip.add(`OEBPS/${inPackage}`, lean);
    if (lpf) await lpf.zip.add(inPackage, lean);
    if (want.daisy) await write(`DAISY/${name}.mp3`, lean);
    if (one) {
      wholeMarks.push({ title: item.title, start: one.seconds });
      one.add(lean, (lean.length * 8) / ((light ? lightRate : mainRate) * 1000));
    }
    if (packed) chapters.push({ id: item.id, title: item.title, audio: inPackage, seconds, script: scriptTimes(s, item, shift, seconds) });
    if (m4b) {
      const book16 = m4b.sound;
      await s.finish(item, { format: 'pcm16', bitrate: 0, what: `Adding ${item.title} to the M4B` }, (b) => appendBytes(p.id, book16, b));
      m4bMarks.push({ title: item.title, start: Math.round(m4bAt * 1000), end: Math.round((m4bAt + seconds) * 1000) });
      m4bAt += seconds;
    }

    const heard = captions(words);
    const files: EpisodeFiles = { audio: light ? `web/${name}.mp3` : audio, bytes: there ? there.bytes : light ? lean.length : tagged.length, seconds, type: 'audio/mpeg' };
    if (light && web) {
      const t = joined([writeId3({ ...tagsOf(item, n, marks, seconds, []), lyrics: undefined }), lean]);
      await write(files.audio, t);
      files.bytes = t.length;
    }
    if (want.transcripts && heard.length) {
      const base = `transcripts/${name}`;
      await write(`${base}.vtt`, toVtt(heard));
      await write(`${base}.srt`, toSrt(heard));
      await write(`${base}.json`, toTranscriptJson(heard));
      await write(`${base}.txt`, toText(words));
      files.transcripts = [
        { path: `${base}.vtt`, type: 'text/vtt' },
        { path: `${base}.srt`, type: 'application/x-subrip' },
        { path: `${base}.json`, type: 'application/json' },
      ];
    }
    if (web && marks.length > 1) {
      files.chapters = `chapters/${name}.json`;
      await write(files.chapters, chaptersJson(marks, { title: item.title, podcast: p.title, author: p.author }));
    }
    if (want.site && p.kind === 'podcast') files.page = `episodes/${pageName(item)}`;
    feed[item.id] = files;
    site.push({
      item,
      audio: files.audio,
      seconds,
      page: files.page,
      chapters: marks,
      transcript: p.kind === 'guide' ? textOf(s, item, shift, seconds, words) : want.transcripts ? paragraphs(words) : [],
    });
  }

  const several = async (list: readonly PackageFile[], into: (path: string, data: string | Uint8Array) => Promise<void>, skip?: string) => {
    for (const f of list) if (f.path !== skip) await into(f.path, f.data);
  };
  if (want.mp3 && p.kind !== 'podcast') {
    await write(
      'MP3/playlist.m3u8',
      m3u(
        own.map((i, k) => ({ title: i.title, audio: `${fileName(k + 1, i.title, own.length)}.mp3`, seconds: feed[i.id]?.seconds ?? 0 })),
        p.title,
      ),
    );
  }
  if (want.sample && book) {
    const first = own.find((i) => i.role === 'chapter') ?? own[0];
    const parts: Uint8Array[] = [];
    await s.finish(first, { format: 'mp3', bitrate: mainRate, limit: frames(295), what: 'Making the sample' }, (b) => void parts.push(b));
    await write('MP3/Retail-Sample.mp3', joined([writeId3({ title: `${p.title}, sample`, artist: p.author, album: p.title }), ...parts]));
  }
  const packageCover = coverBytes && coverPath ? { path: coverPath, type: coverType } : null;
  if (epub) {
    await several(epubReadAloud(p, chapters, packageCover), (path, data) => epub.zip.add(path, data), 'mimetype');
    if (coverBytes && coverPath) await epub.zip.add(`OEBPS/${coverPath}`, coverBytes);
    await epub.into(sink);
    count++;
  }
  if (lpf) {
    await several(w3cAudiobook(p, chapters, packageCover), (path, data) => lpf.zip.add(path, data));
    if (coverBytes && coverPath) await lpf.zip.add(coverPath, coverBytes);
    await lpf.into(sink);
    count++;
  }
  if (want.daisy)
    await several(
      daisy(
        p,
        chapters.map((c) => ({ ...c, audio: c.audio.replace('audio/', '') })),
      ),
      (path, data) => write(`DAISY/${path}`, data),
    );
  if (one) {
    const seconds = one.seconds;
    const marks = wholeMarks.map((m, i) => ({ title: m.title, start: m.start * 1000, end: (wholeMarks[i + 1]?.start ?? seconds) * 1000 }));
    const tags = writeId3({
      title: p.title,
      artist: p.author,
      album: p.title,
      albumArtist: p.author,
      composer: p.narrator,
      genre: p.genre,
      year: p.year,
      language: p.language,
      publisher: p.publisher,
      copyright: p.copyright,
      comment: plainText(notesHtml(p.description)),
      cover: small ? { type: 'image/jpeg', bytes: small } : undefined,
      chapters: marks,
    });
    await one.into(sink, tags);
    await write(`${safeName(p.title)}.cue`, cue(p, `${safeName(p.title)}.mp3`, 'MP3', wholeMarks));
    count++;
  }
  if (m4b && sink.token) {
    const token = sink.token;
    const { sound } = m4b;
    await s.store.finish(sound);
    const id = newId();
    let art: string | undefined;
    if (small) {
      art = 'art.jpg';
      await s.store.put(art, small);
    }
    await s.work(`Encoding ${p.title}.m4b`, (report, onStop) => {
      onStop(() => void cancelSound(id));
      return encodeOut(
        {
          id,
          project: p.id,
          sound,
          token,
          path: `${safeName(p.title)}.m4b`,
          format: 'm4b',
          bitrate: want.m4bRate,
          tags: [
            ['title', p.title],
            ['artist', p.author],
            ['album_artist', p.author],
            ['album', p.title],
            ['composer', p.narrator],
            ['genre', p.genre || 'Audiobook'],
            ['date', p.year],
            ['copyright', p.copyright],
            ['publisher', p.publisher],
            ['description', plainText(notesHtml(p.description)).slice(0, 250)],
            ['synopsis', plainText(notesHtml(p.description))],
            // Tells iTunes and Apple Books that this is an audiobook.
            ['media_type', '2'],
          ],
          chapters: m4bMarks,
          cover: art,
        },
        report,
      );
    });
    await s.store.remove([sound]);
    count++;
  }
  if (want.site) await several(website(p, site, coverPath, { keypad: want.keypad, feed: want.feed && !!p.address.trim() }), write);
  if (want.labels && p.kind === 'guide' && p.address.trim()) {
    const { toSVG } = await import('bwip-js/generic');
    const options = (text: string) => ({ bcid: 'qrcode', text, scale: 4, eclevel: 'M' }) as Parameters<typeof toSVG>[0];
    await write(
      'labels.html',
      labels(p, own, p.address.trim(), (text) => toSVG(options(text))),
    );
  }
  if (want.feed) await write('feed.xml', writeFeed(p, feed, coverPath));
  const place = await sink.close();
  if (!place) return null;
  return { place, token: sink.token, files: count, seconds: total, same };
}

/** An episode's page and file name: its date and title when it first came out. A new title later does not break old links. */
const pageName = (i: Item): string => `${i.out?.name ?? `${i.date.slice(0, 10)}-${fileName(0, i.title).replace(/^0+-?/, '') || i.guid.slice(0, 8)}`}.html`;

/** A long MP3 put together from chapters; its tags come first but are known last. */
class LongMp3 {
  seconds = 0;
  private readonly parts: Blob[] = [];
  constructor(private readonly path: string) {}
  add(bytes: Uint8Array, seconds: number): void {
    this.parts.push(new Blob([bytes as BlobPart]));
    this.seconds += seconds;
  }
  async into(sink: Sink, tags: Uint8Array): Promise<void> {
    const out = await sink.begin(this.path);
    await out.piece(tags);
    for (const p of this.parts) await out.piece(new Uint8Array(await p.arrayBuffer()));
    await out.end();
  }
}

/** A smaller cover for the files themselves. */
async function thumbnail(bytes: Uint8Array, type: string, size: number): Promise<Uint8Array | null> {
  const map = await createImageBitmap(new Blob([bytes as BlobPart], { type })).catch(() => null);
  if (!map) return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const side = Math.min(map.width, map.height);
  c.getContext('2d')?.drawImage(map, (map.width - side) / 2, (map.height - side) / 2, side, side, 0, 0, size, size);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
