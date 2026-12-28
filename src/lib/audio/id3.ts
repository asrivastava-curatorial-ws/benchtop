/** ID3 tags for MP3 files: title, author, cover, and chapters that podcast apps show (ID3v2.3 with chapter frames). */

export interface TagChapter {
  title: string;
  /** Milliseconds. */
  start: number;
  end: number;
  url?: string;
  picture?: { type: string; bytes: Uint8Array };
}

export interface Mp3Tags {
  title?: string;
  /** Who made it: the author of a book, the show's host. */
  artist?: string;
  album?: string;
  albumArtist?: string;
  /** The narrator, where players show it. */
  composer?: string;
  genre?: string;
  year?: string;
  track?: string;
  disc?: string;
  language?: string;
  publisher?: string;
  copyright?: string;
  comment?: string;
  lyrics?: string;
  url?: string;
  /** Marks podcasts for iTunes, with their feed and episode id. */
  podcast?: { feed: string; guid: string };
  cover?: { type: string; bytes: Uint8Array };
  chapters?: readonly TagChapter[];
}

const latin = (t: string) => /^[\x20-\x7e\n\t]*$/.test(t);
const bytesOf = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));
const utf16 = (t: string): Uint8Array => {
  const out = new Uint8Array(2 + t.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    out[2 + i * 2] = c & 255;
    out[3 + i * 2] = c >> 8;
  }
  return out;
};
const join = (...parts: (Uint8Array | number[])[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

const frame = (id: string, body: Uint8Array): Uint8Array => join(bytesOf(id), u32(body.length), [0, 0], body);
const text = (id: string, value: string | undefined): Uint8Array => {
  const v = value?.trim();
  if (!v) return new Uint8Array(0);
  return frame(id, latin(v) ? join([0], bytesOf(v)) : join([1], utf16(v)));
};
/** Frames with a language, a short name and a long text (comments, lyrics). */
const long = (id: string, language: string, value: string | undefined): Uint8Array => {
  if (!value?.trim()) return new Uint8Array(0);
  const code = bytesOf(/^[a-z]{3}$/.test(language) ? language : 'und');
  return frame(id, latin(value) ? join([0], code, [0], bytesOf(value)) : join([1], code, [0xff, 0xfe, 0, 0], utf16(value)));
};
const link = (url: string): Uint8Array => frame('WXXX', join([0], [0], bytesOf(encodeURI(decodeURI(url)))));
const picture = (p: { type: string; bytes: Uint8Array }): Uint8Array => frame('APIC', join([0], bytesOf(p.type), [0], [3], [0], p.bytes));

const ISO3: Record<string, string> = {
  en: 'eng',
  hi: 'hin',
  kn: 'kan',
  ta: 'tam',
  te: 'tel',
  ml: 'mal',
  bn: 'ben',
  mr: 'mar',
  gu: 'guj',
  pa: 'pan',
  or: 'ori',
  as: 'asm',
  ur: 'urd',
  ne: 'nep',
  sa: 'san',
  fr: 'fre',
  de: 'ger',
  es: 'spa',
  it: 'ita',
  pt: 'por',
  ru: 'rus',
  ja: 'jpn',
  zh: 'chi',
  ar: 'ara',
  nl: 'dut',
};
export const iso3 = (code: string | undefined): string => ISO3[(code ?? '').toLowerCase().split('-')[0]] ?? 'und';

export function writeId3(tags: Mp3Tags): Uint8Array {
  const language = iso3(tags.language);
  const frames: Uint8Array[] = [
    text('TIT2', tags.title),
    text('TPE1', tags.artist),
    text('TALB', tags.album),
    text('TPE2', tags.albumArtist),
    text('TCOM', tags.composer),
    text('TCON', tags.genre),
    text('TYER', tags.year?.slice(0, 4)),
    text('TRCK', tags.track),
    text('TPOS', tags.disc),
    text('TLAN', language === 'und' ? undefined : language),
    text('TPUB', tags.publisher),
    text('TCOP', tags.copyright),
    long('COMM', language, tags.comment),
    long('USLT', language, tags.lyrics),
  ];
  if (tags.url) frames.push(link(tags.url));
  if (tags.podcast) {
    frames.push(frame('PCST', new Uint8Array(4)), text('TGID', tags.podcast.guid));
    if (tags.podcast.feed) frames.push(text('WFED', tags.podcast.feed));
  }
  if (tags.cover) frames.push(picture(tags.cover));
  const chapters = (tags.chapters ?? []).slice(0, 255);
  if (chapters.length) {
    frames.push(frame('CTOC', join(bytesOf('toc'), [0, 3, chapters.length], ...chapters.map((_, i) => join(bytesOf(`ch${i}`), [0])))));
    chapters.forEach((c, i) => {
      const inner = [text('TIT2', c.title || `Chapter ${i + 1}`)];
      if (c.url) inner.push(link(c.url));
      if (c.picture) inner.push(picture(c.picture));
      frames.push(frame('CHAP', join(bytesOf(`ch${i}`), [0], u32(Math.round(c.start)), u32(Math.round(c.end)), [255, 255, 255, 255, 255, 255, 255, 255], ...inner)));
    });
  }
  const body = join(...frames, new Uint8Array(256));
  const n = body.length;
  return join(bytesOf('ID3'), [3, 0, 0, (n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127], body);
}

/* ------------------------------------------------------------------- reading -- */

export interface ReadTags {
  title: string;
  artist: string;
  album: string;
  chapters: { title: string; start: number; end: number; url?: string }[];
  cover: { type: string; bytes: Uint8Array } | null;
  /** Where the sound starts in the file. */
  size: number;
}

/** Reads the tags at the beginning of an MP3 file (ID3v2.3 and 2.4). */
export function readId3(bytes: Uint8Array): ReadTags | null {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;
  const version = bytes[3];
  const safe = (at: number) => (bytes[at] << 21) | (bytes[at + 1] << 14) | (bytes[at + 2] << 7) | bytes[at + 3];
  const plain = (at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  const size = 10 + safe(6);
  const out: ReadTags = { title: '', artist: '', album: '', chapters: [], cover: null, size };
  if (version < 3) return out;
  const read = (x: Uint8Array): string => {
    const [kind] = x;
    const rest = x.subarray(1);
    const label = kind === 1 ? (rest[0] === 0xfe ? 'utf-16be' : 'utf-16le') : kind === 2 ? 'utf-16be' : kind === 3 ? 'utf-8' : 'windows-1252';
    return new TextDecoder(label)
      .decode(rest)
      .replace(/^\ufeff/, '')
      .replace(/\0+$/, '');
  };
  const walk = (from: number, to: number, take: (id: string, body: Uint8Array) => void) => {
    let at = from;
    while (at + 10 <= to && bytes[at] !== 0) {
      const id = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
      const n = version === 4 ? safe(at + 4) : plain(at + 4);
      if (n <= 0 || at + 10 + n > to) break;
      take(id, bytes.subarray(at + 10, at + 10 + n));
      at += 10 + n;
    }
  };
  walk(10, Math.min(size, bytes.length), (id, body) => {
    if (id === 'TIT2') out.title = read(body);
    else if (id === 'TPE1') out.artist = read(body);
    else if (id === 'TALB') out.album = read(body);
    else if (id === 'APIC' && !out.cover) {
      const end = body.indexOf(0, 1);
      const type = String.fromCharCode(...body.subarray(1, end));
      const wide = body[0] === 1 || body[0] === 2;
      let p = end + 2;
      if (wide) while (p + 1 < body.length && (body[p] || body[p + 1])) p += 2;
      else while (p < body.length && body[p]) p++;
      out.cover = { type: type.includes('/') ? type : `image/${type.toLowerCase()}`, bytes: body.slice(p + (wide ? 2 : 1)) };
    } else if (id === 'CHAP') {
      const end = body.indexOf(0);
      const base = body.byteOffset - bytes.byteOffset + end + 1;
      const chapter = { title: '', start: plain(base), end: plain(base + 4), url: undefined as string | undefined };
      walk(base + 16, body.byteOffset - bytes.byteOffset + body.length, (sub, x) => {
        if (sub === 'TIT2') chapter.title = read(x);
        else if (sub === 'WXXX') chapter.url = String.fromCharCode(...x.subarray(x.indexOf(0, 1) + 1)).replace(/\0+$/, '') || undefined;
      });
      out.chapters.push(chapter);
    }
  });
  out.chapters.sort((a, b) => a.start - b.start);
  return out;
}
