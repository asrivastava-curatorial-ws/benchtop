/**
 * Kindle books without copy protection: MOBI (the older kind, one long page) and AZW3 (KF8, an EPUB taken apart).
 * Written from the descriptions of the format on the MobileRead wiki and what KindleUnpack documents.
 */
import { unzlibSync } from 'fflate';

export interface MobiBook {
  readonly title: string;
  readonly authors: readonly string[];
  readonly publisher: string;
  readonly description: string;
  readonly isbn: string;
  readonly subjects: readonly string[];
  readonly date: string;
  readonly rights: string;
  readonly language: string;
  readonly rtl: boolean;
  readonly fixed: boolean;
  /** Pages as whole documents (KF8), or insides of bodies (MOBI); addresses are paths already. */
  readonly pages: readonly { readonly path: string; readonly text: string }[];
  readonly files: readonly { readonly path: string; readonly type: string; readonly data: Uint8Array }[];
  readonly toc: readonly { readonly title: string; readonly href: string; readonly level: number }[];
  readonly cover: string;
  readonly kf8: boolean;
}

const latin = (b: Uint8Array): string => new TextDecoder('windows-1252').decode(b);
const u16 = (b: Uint8Array, o: number): number => (b[o] << 8) | b[o + 1];
const u32 = (b: Uint8Array, o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const magic = (b: Uint8Array, o = 0): string => String.fromCharCode(...b.subarray(o, o + 4));
const NONE = 0xffffffff;

export const isMobi = (b: Uint8Array): boolean => /^(BOOKMOBI|TEXtREAd)$/.test(String.fromCharCode(...b.subarray(60, 68)));

/* ------------------------------------------------------------------- unpacking -- */

function palmdoc(d: Uint8Array): Uint8Array {
  let out = new Uint8Array(8192);
  let n = 0;
  const room = (k: number) => {
    if (n + k <= out.length) return;
    const more = new Uint8Array(Math.max(out.length * 2, n + k));
    more.set(out);
    out = more;
  };
  for (let p = 0; p < d.length; ) {
    const c = d[p++];
    if (c >= 1 && c <= 8) {
      room(c);
      out.set(d.subarray(p, p + c), n);
      n += c;
      p += c;
    } else if (c < 128) {
      room(1);
      out[n++] = c;
    } else if (c >= 192) {
      room(2);
      out[n++] = 32;
      out[n++] = c ^ 128;
    } else {
      const v = (c << 8) | (d[p++] ?? 0);
      const [back, k] = [(v >> 3) & 0x7ff, (v & 7) + 3];
      room(k);
      for (let i = 0; i < k; i++, n++) out[n] = out[n - back] ?? 0;
    }
  }
  return out.subarray(0, n);
}
/** Huffman codes over a dictionary of phrases, which are packed the same way themselves. */
function huffman(huff: Uint8Array, cdics: readonly Uint8Array[]): (d: Uint8Array) => Uint8Array {
  const [off1, off2] = [u32(huff, 8), u32(huff, 12)];
  const first = Array.from({ length: 256 }, (_, i) => {
    const v = u32(huff, off1 + i * 4);
    const len = v & 0x1f;
    return { len, ends: (v & 0x80) !== 0, most: ((v >>> 8) + 1) * 2 ** (32 - len) - 1 };
  });
  const least = [0];
  const most = [0];
  for (let i = 1; i <= 32; i++) {
    least.push(u32(huff, off2 + (i - 1) * 8) * 2 ** (32 - i));
    most.push((u32(huff, off2 + (i - 1) * 8 + 4) + 1) * 2 ** (32 - i) - 1);
  }
  const words: { data: Uint8Array; plain: boolean }[] = [];
  for (const c of cdics) {
    const [phrases, bits] = [u32(c, 8), u32(c, 12)];
    const n = Math.min(1 << bits, phrases - words.length);
    for (let i = 0; i < n; i++) {
      const off = u16(c, 16 + i * 2);
      const len = u16(c, 16 + off);
      words.push({ data: c.subarray(18 + off, 18 + off + (len & 0x7fff)), plain: (len & 0x8000) !== 0 });
    }
  }
  const unpack = (d: Uint8Array, depth: number): Uint8Array => {
    const parts: Uint8Array[] = [];
    const total = d.length * 8;
    const at = (bit: number): number => {
      const o = bit >> 3;
      const s = bit & 7;
      const hi = (((d[o] ?? 0) << 24) | ((d[o + 1] ?? 0) << 16) | ((d[o + 2] ?? 0) << 8) | (d[o + 3] ?? 0)) >>> 0;
      return s ? ((hi << s) | ((d[o + 4] ?? 0) >> (8 - s))) >>> 0 : hi;
    };
    for (let bit = 0; bit < total; ) {
      const code = at(bit);
      const f = first[code >>> 24];
      let { len, most: top } = f;
      if (!f.ends) {
        while (len <= 32 && code < least[len]) len++;
        top = most[len];
      }
      bit += len;
      if (bit > total || len > 32 || !len) break;
      const w = words[Math.floor((top - code) / 2 ** (32 - len))];
      if (!w) break;
      if (!w.plain && depth < 40) {
        w.data = unpack(w.data, depth + 1);
        w.plain = true;
      }
      parts.push(w.data);
    }
    return joined(parts);
  };
  return (d) => unpack(d, 0);
}
function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* --------------------------------------------------------------------- indexes -- */

interface Row {
  readonly name: string;
  readonly tags: ReadonlyMap<number, readonly number[]>;
}
const bitsOf = (v: number): number => v.toString(2).replace(/0/g, '').length;
function readIndex(record: (n: number) => Uint8Array, start: number): { rows: Row[]; words: (offset: number) => string } {
  const head = record(start);
  if (magic(head) !== 'INDX') return { rows: [], words: () => '' };
  const [size, count, extra] = [u32(head, 4), u32(head, 24), u32(head, 52)];
  const table: [number, number, number, number][] = [];
  let bytes = 0;
  if (magic(head, size) === 'TAGX') {
    const long = u32(head, size + 4);
    bytes = u32(head, size + 8);
    for (let o = size + 12; o < size + long; o += 4) table.push([head[o], head[o + 1], head[o + 2], head[o + 3]]);
  }
  const rows: Row[] = [];
  for (let r = 0; r < count; r++) {
    const d = record(start + 1 + r);
    const [idxt, n] = [u32(d, 20), u32(d, 24)];
    for (let j = 0; j < n; j++) {
      const from = u16(d, idxt + 4 + j * 2);
      const to = j + 1 < n ? u16(d, idxt + 6 + j * 2) : idxt;
      const long = d[from];
      const name = latin(d.subarray(from + 1, from + 1 + long));
      const control = from + 1 + long;
      let at = control + bytes;
      const number = (): number => {
        let v = 0;
        for (let k = 0; k < 5 && at < to; k++) {
          const b = d[at++];
          v = v * 128 + (b & 0x7f);
          if (b & 0x80) break;
        }
        return v;
      };
      const plan: { tag: number; times: number; until: number; each: number }[] = [];
      let c = 0;
      for (const [tag, each, mask, end] of table) {
        if (end === 1) {
          c++;
          continue;
        }
        let v = d[control + c] & mask;
        if (!v) continue;
        if (v === mask && bitsOf(mask) > 1) plan.push({ tag, times: 0, until: number(), each });
        else {
          let m = mask;
          while (!(m & 1)) {
            m >>= 1;
            v >>= 1;
          }
          plan.push({ tag, times: v, until: 0, each });
        }
      }
      const tags = new Map<number, number[]>();
      for (const p of plan) {
        const values: number[] = [];
        if (p.times) for (let k = 0; k < p.times * p.each; k++) values.push(number());
        else for (const end = at + p.until; at < end; ) values.push(number());
        tags.set(p.tag, values);
      }
      rows.push({ name, tags });
    }
  }
  const words = (offset: number): string => {
    const d = record(start + 1 + count + Math.floor(offset / 0x10000));
    let at = offset % 0x10000;
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const b = d[at++] ?? 0x80;
      n = (n << 7) | (b & 0x7f);
      if (b & 0x80) break;
    }
    return new TextDecoder().decode(d.subarray(at, at + n));
  };
  return { rows, words: extra ? words : () => '' };
}

/* ------------------------------------------------------------------------ files -- */

function kindOf(d: Uint8Array): { type: string; ext: string; data: Uint8Array } | null {
  const m = magic(d);
  if (d[0] === 0xff && d[1] === 0xd8) return { type: 'image/jpeg', ext: 'jpg', data: d };
  if (m === '\u0089PNG') return { type: 'image/png', ext: 'png', data: d };
  if (m === 'GIF8') return { type: 'image/gif', ext: 'gif', data: d };
  if (m.startsWith('BM')) return { type: 'image/bmp', ext: 'bmp', data: d };
  if (m === 'RIFF') return { type: 'image/webp', ext: 'webp', data: d };
  if (m === 'FONT') {
    const [flags, start, keyLong, keyAt] = [u32(d, 8), u32(d, 12), u32(d, 16), u32(d, 20)];
    let f = d.slice(start);
    if (flags & 2) {
      const key = d.subarray(keyAt, keyAt + keyLong);
      for (let i = 0; i < Math.min(1040, f.length); i++) f[i] ^= key[i % keyLong];
    }
    if (flags & 1) f = unzlibSync(f) as typeof f;
    const own = magic(f);
    return own === 'OTTO' ? { type: 'font/otf', ext: 'otf', data: f } : { type: 'font/ttf', ext: 'ttf', data: f };
  }
  return null;
}
const LANGUAGES: Record<number, string> = {
  1: 'ar',
  2: 'bg',
  3: 'ca',
  4: 'zh',
  5: 'cs',
  6: 'da',
  7: 'de',
  8: 'el',
  9: 'en',
  10: 'es',
  11: 'fi',
  12: 'fr',
  13: 'he',
  14: 'hu',
  15: 'is',
  16: 'it',
  17: 'ja',
  18: 'ko',
  19: 'nl',
  20: 'no',
  21: 'pl',
  22: 'pt',
  24: 'ro',
  25: 'ru',
  26: 'hr',
  27: 'sk',
  29: 'sv',
  30: 'th',
  31: 'tr',
  32: 'ur',
  34: 'uk',
  57: 'hi',
  69: 'bn',
  70: 'pa',
  71: 'gu',
  73: 'ta',
  74: 'te',
  75: 'kn',
  76: 'ml',
  78: 'mr',
  79: 'sa',
  97: 'ne',
};

/** Byte positions are what this format thinks in: text is handled as bytes and only read at the end. */
const find = (b: Uint8Array, what: number, from: number): number => {
  const i = b.indexOf(what, from);
  return i < 0 ? b.length : i;
};

export function readMobi(bytes: Uint8Array): MobiBook {
  if (!isMobi(bytes)) throw new Error('This file is no Kindle book.');
  const total = u16(bytes, 76);
  const offsets = Array.from({ length: total }, (_, i) => u32(bytes, 78 + i * 8));
  const all = (n: number): Uint8Array => (n >= 0 && n < total ? bytes.subarray(offsets[n], n + 1 < total ? offsets[n + 1] : bytes.length) : new Uint8Array(0));
  const exthOf = (h: Uint8Array): Map<number, Uint8Array[]> => {
    const map = new Map<number, Uint8Array[]>();
    if (magic(h, 16) !== 'MOBI') return map;
    let at = 16 + u32(h, 20);
    if (!(u32(h, 128) & 0x40) || magic(h, at) !== 'EXTH') return map;
    const n = u32(h, at + 8);
    at += 12;
    for (let i = 0; i < n && at + 8 <= h.length; i++) {
      const [type, long] = [u32(h, at), u32(h, at + 4)];
      if (long < 8) break;
      map.set(type, [...(map.get(type) ?? []), h.subarray(at + 8, at + long)]);
      at += long;
    }
    return map;
  };
  const main = all(0);
  const hasMobi = magic(main, 16) === 'MOBI';
  let exth = exthOf(main);
  const firstImage = hasMobi && main.length >= 112 ? u32(main, 108) : NONE;
  // Many files hold the book twice: for old devices, and behind a boundary for new ones.
  const boundary = exth.get(121)?.[0] ? u32(exth.get(121)?.[0] ?? new Uint8Array(4), 0) : NONE;
  let base = 0;
  let head = main;
  if (boundary !== NONE && boundary < total && magic(all(boundary), 16) === 'MOBI' && u32(all(boundary), 36) === 8) {
    base = boundary;
    head = all(boundary);
    const own = exthOf(head);
    if (own.size) exth = own;
  }
  const kf8 = hasMobi && u32(head, 36) === 8;
  const record = (n: number) => all(base + n);
  if (u16(head, 12)) throw new Error('This Kindle book is copy-protected, so it cannot be opened here.');
  const utf8 = hasMobi ? u32(head, 28) === 65001 : false;
  const read = (b: Uint8Array): string => (utf8 ? new TextDecoder().decode(b) : latin(b));
  const say = (n: number): string[] => (exth.get(n) ?? []).map((b) => read(b).replace(/\0/g, '').trim()).filter(Boolean);

  const packing = u16(head, 0);
  let unpack: (d: Uint8Array) => Uint8Array = (d) => d;
  if (packing === 2) unpack = palmdoc;
  else if (packing === 17480) {
    const [h, n] = [u32(head, 112), u32(head, 116)];
    unpack = huffman(
      record(h),
      Array.from({ length: n - 1 }, (_, i) => record(h + 1 + i)),
    );
  } else if (packing !== 1) throw new Error('This Kindle book is packed in a way that is not known.');
  const long = hasMobi ? u32(head, 20) : 0;
  const flags = long >= 228 && head.length > 243 ? u16(head, 242) : 0;
  const trimmed = (d: Uint8Array): Uint8Array => {
    let end = d.length;
    for (let i = bitsOf(flags >> 1); i > 0; i--) {
      let n = 0;
      for (const b of d.subarray(Math.max(0, end - 4), end)) n = b & 0x80 ? b & 0x7f : (n << 7) | (b & 0x7f);
      end -= n;
    }
    if (flags & 1 && end > 0) end -= (d[end - 1] & 3) + 1;
    return d.subarray(0, Math.max(0, end));
  };
  const raw = joined(Array.from({ length: u16(head, 8) }, (_, i) => unpack(trimmed(record(i + 1)))));

  // Pictures and fonts, by their number.
  const files: { path: string; type: string; data: Uint8Array }[] = [];
  const paths = new Map<number, string>();
  if (firstImage !== NONE)
    for (let n = firstImage, i = 1; n < (base || total); n++, i++) {
      const d = all(n);
      const m = magic(d);
      if (m === 'BOUN') break;
      let k: ReturnType<typeof kindOf> = null;
      try {
        k = kindOf(d);
      } catch {
        /* A broken font is left out. */
      }
      if (!k) continue;
      const path = `${k.type.startsWith('font') ? 'fonts' : 'images'}/${String(i).padStart(4, '0')}.${k.ext}`;
      paths.set(i, path);
      files.push({ path, type: k.type, data: k.data });
    }
  const cover = exth.get(201)?.[0] ? (paths.get(u32(exth.get(201)?.[0] ?? new Uint8Array(4), 0) + 1) ?? '') : '';
  const full = hasMobi ? read(head.subarray(u32(head, 84), u32(head, 84) + u32(head, 88))) : '';
  const about = {
    title: say(503)[0] || full || latin(bytes.subarray(0, 32)).replace(/\0.*$/, '').replace(/_/g, ' '),
    authors: say(100).flatMap((a) => a.split(/\s*;\s*/)),
    publisher: say(101)[0] ?? '',
    description: say(103)[0] ?? '',
    isbn: say(104)[0] ?? '',
    subjects: say(105).flatMap((s) => s.split(/\s*;\s*/)),
    date: (say(106)[0] ?? '').slice(0, 10),
    rights: say(109)[0] ?? '',
    language: say(524)[0] || (hasMobi ? (LANGUAGES[u32(head, 92) & 0x3ff] ?? '') : '') || 'en',
    rtl: say(527)[0] === 'rtl' || say(525)[0] === 'horizontal-rl',
    fixed: say(122)[0] === 'true',
  };
  const ncxAt = hasMobi && long >= 232 && head.length > 248 ? u32(head, 244) : NONE;
  const ncx = ncxAt !== NONE ? readIndex(record, ncxAt) : { rows: [], words: () => '' };
  const book = kf8 ? newKind(head, record, raw, ncx, paths, read) : oldKind(raw, ncx, paths, read);
  return { ...about, ...book, files: [...files, ...book.files], cover, kf8 };
}

type Parts = Pick<MobiBook, 'pages' | 'files' | 'toc'>;
type Index = ReturnType<typeof readIndex>;

/** One long page of HTML, with byte positions for addresses. */
function oldKind(raw: Uint8Array, ncx: Index, paths: ReadonlyMap<number, string>, read: (b: Uint8Array) => string): Parts {
  const marks = latin(raw);
  const wanted = new Set<number>();
  for (const m of marks.matchAll(/\bfilepos\s*=\s*["']?(\d+)/gi)) wanted.add(Number(m[1]));
  for (const r of ncx.rows) if (r.tags.get(1)) wanted.add(r.tags.get(1)?.[0] ?? 0);
  // A mark goes before the tag that the position falls into.
  const places = [...wanted]
    .filter((p) => p > 0 && p < raw.length)
    .sort((a, b) => a - b)
    .map((p) => {
      const [open, close] = [marks.lastIndexOf('<', p), marks.lastIndexOf('>', p - 1)];
      return { p, at: open > close && open < p ? open : p };
    });
  let html = '';
  let from = 0;
  for (const { p, at } of places) {
    if (at < from) {
      html += `<a id="pos${p}"></a>`;
      continue;
    }
    html += `${read(raw.subarray(from, at))}<a id="pos${p}"></a>`;
    from = at;
  }
  html += read(raw.subarray(from));
  const guide = [...html.matchAll(/<reference\b[^>]*>/gi)].map((m) => m[0]);
  const body = (/<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html)?.[1] ?? html)
    .replace(/<guide>[\s\S]*?<\/guide>/gi, '')
    .replace(/<img\b[^>]*\brecindex\s*=\s*["']?0*(\d+)["']?[^>]*>/gi, (tag, n: string) =>
      paths.has(Number(n)) ? tag.replace(/\brecindex\s*=\s*["']?\d+["']?/i, `src="../${paths.get(Number(n))}"`).replace(/\s(?:hirecindex|lowrecindex)\s*=\s*["']?\d+["']?/gi, '') : '',
    );
  const parts = body
    .split(/<\/?\s*mbp:pagebreak\b[^>]*>/i)
    .map((t) => t.replace(/<\/?mbp:[^>]*>/gi, '').trim())
    .filter((t) => /<img|[^\s<>][^<>]*(?:<|$)/i.test(t.replace(/<a id="pos\d+"><\/a>/g, '')));
  const where = new Map<string, string>();
  const pages = parts.map((t, i) => {
    const path = `text/part-${String(i + 1).padStart(3, '0')}.xhtml`;
    for (const m of t.matchAll(/<a id="pos(\d+)">/g)) where.set(m[1], path);
    return { path, text: t };
  });
  const to = (p: string | number): string => {
    const n = String(Number(p));
    return where.has(n) ? `${where.get(n)}#pos${n}` : (pages[0]?.path ?? '');
  };
  const linked = pages.map((p) => ({
    ...p,
    text: p.text.replace(/<a\b([^>]*?)\bfilepos\s*=\s*["']?(\d+)["']?/gi, (_, a: string, n: string) => {
      const [path, part] = to(n).split('#');
      return `<a${a}href="${path === p.path ? '' : path.replace(/^text\//, '')}#${part ?? ''}"`;
    }),
  }));
  let toc = ncx.rows.map((r) => ({ title: ncx.words(r.tags.get(3)?.[0] ?? 0), href: to(r.tags.get(1)?.[0] ?? 0), level: (r.tags.get(4)?.[0] ?? 0) + 1 })).filter((e) => e.title);
  if (!toc.length) {
    // The contents are a page of the book then; the guide says where.
    const at = /filepos\s*=\s*["']?(\d+)/i.exec(guide.find((g) => /type\s*=\s*["']?toc/i.test(g)) ?? '')?.[1];
    const page = at ? linked.find((p) => p.path === where.get(String(Number(at)))) : undefined;
    if (page)
      toc = [...page.text.matchAll(/<a\b[^>]*href="([^"]*#pos\d+)"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map((m) => ({
          title: m[2]
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
          href: m[1].startsWith('#') ? page.path + m[1] : `text/${m[1]}`,
          level: 1,
        }))
        .filter((e) => e.title);
  }
  return { pages: linked, files: [], toc };
}

/** KF8: pages cut into skeletons and fragments, styles as flows of their own. */
function newKind(head: Uint8Array, record: (n: number) => Uint8Array, raw: Uint8Array, ncx: Index, paths: ReadonlyMap<number, string>, read: (b: Uint8Array) => string): Parts {
  const fdst = record(u32(head, 192));
  const flows: Uint8Array[] = [];
  if (magic(fdst) === 'FDST') for (let i = 0, n = u32(fdst, 8); i < n; i++) flows.push(raw.subarray(u32(fdst, 12 + i * 8), u32(fdst, 16 + i * 8)));
  if (!flows.length) flows.push(raw);
  const text = flows[0];
  const skeletons = readIndex(record, u32(head, 252)).rows.map((r) => ({ count: r.tags.get(1)?.[0] ?? 0, from: r.tags.get(6)?.[0] ?? 0, long: r.tags.get(6)?.[1] ?? 0 }));
  const fragments = readIndex(record, u32(head, 248)).rows.map((r) => ({ at: Number(r.name), long: r.tags.get(6)?.[1] ?? 0 }));
  const parts: { path: string; data: Uint8Array; from: number; to: number }[] = [];
  let next = 0;
  for (const [n, s] of skeletons.entries()) {
    let page = text.slice(s.from, s.from + s.long);
    let at = s.from + s.long;
    for (let i = 0; i < s.count && next < fragments.length; i++, next++) {
      const f = fragments[next];
      const place = f.at - s.from;
      page = joined([page.subarray(0, place), text.subarray(at, at + f.long), page.subarray(place)]) as typeof page;
      at += f.long;
    }
    parts.push({ path: `text/part-${String(n + 1).padStart(4, '0')}.xhtml`, data: page, from: s.from, to: at });
  }
  if (!skeletons.length) parts.push({ path: 'text/part-0001.xhtml', data: text, from: 0, to: text.length });
  // Places that addresses lead to: a fragment and an offset, in digits of base 32.
  const wanted = parts.map(() => new Map<number, string>());
  const placeOf = (fid: number, off: number): string => {
    const f = fragments[fid];
    if (!f) return '';
    const pos = f.at + off;
    let i = parts.findIndex((p) => pos >= p.from && pos < p.to);
    if (i < 0) i = parts.length - 1;
    const p = parts[i];
    // The beginning of the tag it falls into, or of the next one.
    let at = Math.min(p.data.length - 1, pos - p.from);
    const [open, close] = [p.data.lastIndexOf(60, at), p.data.lastIndexOf(62, at - 1)];
    at = open > close ? open : find(p.data, 60, at);
    // Closing tags cannot have an id.
    while (at < p.data.length && (p.data[at + 1] === 47 || p.data[at + 1] === 33)) at = find(p.data, 60, at + 1);
    const end = find(p.data, 62, at);
    const tag = latin(p.data.subarray(at, end + 1));
    if (at >= p.data.length || /^<(html|body|head)\b/i.test(tag)) return p.path;
    const id = /\sid\s*=\s*["']([^"']+)/.exec(tag)?.[1];
    if (id) return `${p.path}#${id}`;
    const own = wanted[i].get(at) ?? `k${i + 1}-${wanted[i].size + 1}`;
    wanted[i].set(at, own);
    return `${p.path}#${own}`;
  };
  const number = (t: string) => Number.parseInt(t, 32);
  const links = new Map<string, string>();
  const POS = /kindle:pos:fid:([0-9A-V]+):off:([0-9A-V]+)/gi;
  for (const p of parts) for (const m of latin(p.data).matchAll(POS)) if (!links.has(m[0])) links.set(m[0], placeOf(number(m[1]), number(m[2])));
  const toc = ncx.rows.map((r) => {
    const place = r.tags.get(6);
    return { title: ncx.words(r.tags.get(3)?.[0] ?? 0), href: place ? placeOf(place[0], place[1] ?? 0) : '', level: (r.tags.get(4)?.[0] ?? 0) + 1 };
  });
  const flowPath = new Map<number, string>();
  const files: { path: string; type: string; data: Uint8Array }[] = [];
  const embed = (t: string, up: string): string =>
    t
      .replace(/kindle:embed:([0-9A-V]+)(?:\?mime=[\w/+.-]+)?/gi, (_, n: string) => (paths.has(number(n)) ? up + paths.get(number(n)) : ''))
      .replace(/kindle:flow:([0-9A-V]+)(?:\?mime=[\w/+.-]+)?/gi, (_, n: string) => (flowPath.has(number(n)) ? up + flowPath.get(number(n)) : ''));
  flows.forEach((f, i) => {
    if (!i) return;
    const t = read(f.subarray(0, 400));
    flowPath.set(i, /<svg\b/i.test(t) ? `images/drawing-${i}.svg` : `styles/style-${String(i).padStart(4, '0')}.css`);
  });
  flows.forEach((f, i) => {
    const path = flowPath.get(i);
    if (path) files.push({ path, type: path.endsWith('.svg') ? 'image/svg+xml' : 'text/css', data: new TextEncoder().encode(embed(read(f), '../')) });
  });
  const pages = parts.map((p, i) => {
    // Ids go in from the end, so that places stay right.
    let data = p.data;
    for (const [at, id] of [...wanted[i]].sort((a, b) => b[0] - a[0])) {
      let e = at + 1;
      while (e < data.length && /[\w:-]/.test(String.fromCharCode(data[e]))) e++;
      data = joined([data.subarray(0, e), new TextEncoder().encode(` id="${id}"`), data.subarray(e)]);
    }
    const text = embed(
      read(data).replace(POS, (all) => {
        const to = links.get(all) ?? '';
        const [path, part] = to.split('#');
        return path === p.path && part ? `#${part}` : to.replace(/^text\//, '');
      }),
      '../',
    )
      .replace(/\s(?:aid|data-AmznRemoved(?:-M8)?|data-AmznPageBreak)\s*=\s*"[^"]*"/gi, '')
      .replace(/<\?xml[^>]*\?>/, '');
    return { path: p.path, text };
  });
  return { pages, files, toc: toc.filter((e) => e.title && e.href) };
}
