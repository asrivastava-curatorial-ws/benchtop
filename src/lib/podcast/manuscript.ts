/** Reads a manuscript (EPUB, Word, OpenDocument, HTML, Markdown, text or PDF text) into chapters and paragraphs to be read aloud. */
import { strFromU8, unzipSync } from 'fflate';
import { newId } from '../audio/timeline';
import { ToolError } from '../errors';
import { decodeXmlEntities } from '../xml-scan';
import type { Block } from './model';

export interface Manuscript {
  title: string;
  author: string;
  language: string;
  description: string;
  publisher: string;
  isbn: string;
  cover: { bytes: Uint8Array; type: string } | null;
  chapters: { title: string; blocks: Block[] }[];
}

/** One line of text with what it is: 1 to 6 for headings, 0 for a paragraph. */
interface Line {
  level: number;
  text: string;
}

const tidy = (text: string): string =>
  text
    .replace(/\u00ad/g, '')
    .replace(/[ \t\r\n\u00a0]+/g, ' ')
    .trim();

/* ----------------------------------------------------------------- HTML -- */

const BLOCKS = new Set(
  'address article aside blockquote body dd div dl dt fieldset figcaption figure footer form header hr li main nav ol p pre section table tbody td tfoot th thead tr ul br title'.split(' '),
);
const SKIP = new Set(['script', 'style', 'head', 'svg', 'math', 'nav', 'template', 'audio', 'video']);
const NAMED: Record<string, string> = {
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  shy: '',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
  ouml: 'ö',
  uuml: 'ü',
  auml: 'ä',
  times: '×',
  deg: '°',
  frac12: '½',
  bull: '•',
  emsp: ' ',
  ensp: ' ',
  thinsp: ' ',
};
const entities = (text: string) => decodeXmlEntities(text.replace(/&([a-z]+\d*);/gi, (all, name: string) => NAMED[name] ?? all));

/** The lines of a web page: headings and paragraphs in reading order. Works on untidy HTML too. */
export function htmlLines(html: string): Line[] {
  const out: Line[] = [];
  let level = 0;
  let text = '';
  const flush = () => {
    const t = tidy(entities(text));
    if (t) out.push({ level, text: t });
    text = '';
  };
  const pattern = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<[!?][^>]*>|[^<]+|</g;
  for (let m = pattern.exec(html); m; m = pattern.exec(html)) {
    const [all, cdata, close, name, attrs = ''] = m;
    if (cdata !== undefined) text += cdata;
    else if (!name) {
      if (!all.startsWith('<!') && !all.startsWith('<?')) text += all;
    } else {
      const tag = name.toLowerCase().replace(/^.*:/, '');
      if (!close && SKIP.has(tag) && !attrs.endsWith('/')) {
        const end = new RegExp(`</${name}\\s*>`, 'gi');
        end.lastIndex = pattern.lastIndex;
        const found = end.exec(html);
        // A page's own contents list is not read aloud; everything after a tag left open would be lost otherwise.
        if (found) pattern.lastIndex = found.index + found[0].length;
        continue;
      }
      const heading = /^h([1-6])$/.exec(tag);
      if (heading) {
        flush();
        level = close ? 0 : Number(heading[1]);
      } else if (BLOCKS.has(tag)) {
        if (tag === 'br' && level) text += ' ';
        else flush();
      } else if (tag === 'sup' && !close && /^\s*(?:<a[^>]*>)?\s*[\d*†‡]+/.test(html.slice(pattern.lastIndex, pattern.lastIndex + 200))) {
        // Footnote marks would be read as numbers.
        const end = html.indexOf('</sup>', pattern.lastIndex);
        if (end > 0 && end - pattern.lastIndex < 300) pattern.lastIndex = end + 6;
      }
    }
  }
  flush();
  return out;
}

const htmlTitle = (html: string) => tidy(entities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''));

/* ------------------------------------------------------- lines into chapters -- */

const NUMBER =
  '(?:\\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[- ]\\w+)?|thirty(?:[- ]\\w+)?|the \\w+)';
const ENGLISH = new RegExp(`^(?:chapter|part|book|section|letter|canto|act|scene)\\s+${NUMBER}\\b.{0,80}$`, 'iu');
const INDIAN = /^(?:अध्याय|भाग|प्रकरण|ಅಧ್ಯಾಯ|ಭಾಗ|அத்தியாயம்|பகுதி|అధ్యాయం|భాగం|അധ്യായം|ഭാഗം|অধ্যায়|পর্ব|પ્રકરણ|ਅਧਿਆਇ|ଅଧ୍ୟାୟ)(?:\s.{0,80}|[:.].{0,80})?$/u;
const CHAPTER = { test: (t: string): boolean => ENGLISH.test(t) || INDIAN.test(t) };
const NAMED_PART = /^(?:prologue|epilogue|introduction|preface|foreword|afterword|acknowledg(?:e)?ments|dedication|conclusion|interlude|प्रस्तावना|भूमिका|ಮುನ್ನುಡಿ|ಪರಿಚಯ)[.:]?$/iu;

const block = (l: Line): Block => ({ id: newId(), kind: l.level ? 'heading' : 'text', text: l.text });

/** Splits lines into chapters: at the headings of the level that makes sense, or at lines that look like chapter titles. */
export function toChapters(lines: Line[], fallback: string): { title: string; blocks: Block[] }[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const l of lines) counts[l.level]++;
  // A single top heading is the title of the whole; the chapters are one level down.
  let level = 1;
  while (level < 6 && counts[level] < 2 && counts.slice(level + 1).some((n) => n > 1)) level++;
  const byHeading = counts[level] > 1 || (counts[level] === 1 && lines.length > 1);
  const starts = (l: Line) => (byHeading ? l.level > 0 && l.level <= level : l.text.length < 90 && (CHAPTER.test(l.text) || NAMED_PART.test(l.text)));
  const out: { title: string; blocks: Block[] }[] = [];
  for (const l of lines) {
    if (starts(l)) {
      const last = out[out.length - 1];
      // "Chapter 3" followed by its name in a second heading is one title.
      if (last && last.blocks.length === 1 && byHeading && (CHAPTER.test(last.title) || /^\W*(?:\p{Nd}+|[ivxlcdm]+)\W*$/iu.test(last.title)) && !CHAPTER.test(l.text)) {
        last.title = `${last.title}: ${l.text}`;
        last.blocks.push(block({ ...l, level: l.level || 1 }));
      } else out.push({ title: l.text, blocks: [block({ ...l, level: l.level || 1 })] });
    } else {
      if (!out.length) out.push({ title: fallback, blocks: [] });
      out[out.length - 1].blocks.push(block(l));
    }
  }
  return out.filter((c) => c.blocks.length);
}

/** Plain text: paragraphs are set apart by empty lines, or are single lines when there are none. */
export function textLines(text: string): Line[] {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n');
  const lines = clean.split('\n');
  const full = lines.filter((l) => l.trim());
  const blank = lines.length - full.length;
  // Text wrapped at a fixed width has lines of nearly the same length inside paragraphs.
  const wrapped = blank > 0 && full.length > blank * 1.2;
  const parts = wrapped ? clean.split(/\n[ \t]*\n+/) : lines;
  return parts.flatMap((p) => {
    const rows = p
      .split('\n')
      .map((r) => r.trim())
      .filter(Boolean);
    if (!rows.length) return [];
    if (rows.length > 1 && (CHAPTER.test(rows[0]) || NAMED_PART.test(rows[0])))
      return [
        { level: 0, text: tidy(rows[0]) },
        { level: 0, text: tidy(rows.slice(1).join(' ')) },
      ];
    // A word broken at the end of a line is put together again.
    return [{ level: 0, text: tidy(rows.join('\n').replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')) }];
  });
}

/** Markdown: # headings, and the marks that would be read aloud taken out. */
export function markdownLines(text: string): Line[] {
  const body = text.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const plain = (t: string) =>
    tidy(
      t
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/\[\^[^\]]+\]/g, '')
        .replace(/(\*\*|__|\*|_|~~|`)(?=\S)([\s\S]*?\S)\1/g, '$2')
        .replace(/<[^>]+>/g, ''),
    );
  return body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^(.+)\n(=+|-+)[ \t]*$/gm, (_, t: string, u: string) => `${u[0] === '=' ? '#' : '##'} ${t}`)
    .split(/\n[ \t]*\n+|\n(?=#{1,6} )|(?<=^#{1,6} .*)\n/m)
    .flatMap((p): Line[] => {
      const h = /^(#{1,6})\s+(.*?)\s*#*$/s.exec(p.trim());
      if (h) return [{ level: h[1].length, text: plain(h[2]) }];
      if (/^\s*([-*_]\s*){3,}$/.test(p)) return [];
      if (/^\s*(?:[-*+]|\d+[.)])\s/.test(p)) return p.split(/\n(?=\s*(?:[-*+]|\d+[.)])\s)/).map((i) => ({ level: 0, text: plain(i.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')) }));
      return [{ level: 0, text: plain(p.replace(/^>\s?/gm, '')) }];
    })
    .filter((l) => l.text);
}

/* ------------------------------------------------------------- Word and Writer -- */

const attrOf = (tag: string, name: string) => decodeXmlEntities(new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '');

export function docxLines(files: Record<string, Uint8Array>): Line[] {
  const doc = files['word/document.xml'];
  if (!doc) throw new ToolError('This file has no Word document inside.');
  const styles = files['word/styles.xml'] ? strFromU8(files['word/styles.xml']) : '';
  const levels = new Map<string, number>();
  for (const [, tag, body] of styles.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = attrOf(tag, 'w:styleId');
    const name = /<w:name w:val="([^"]*)"/.exec(body)?.[1] ?? '';
    const outline = /<w:outlineLvl w:val="(\d)"/.exec(body)?.[1];
    const h = /^heading (\d)$/i.exec(name);
    if (h) levels.set(id, Number(h[1]));
    else if (/^title$/i.test(name)) levels.set(id, 1);
    else if (outline) levels.set(id, Number(outline) + 1);
  }
  const xml = strFromU8(doc).replace(/<w:(del|moveFrom)\b[^>]*>[\s\S]*?<\/w:\1>/g, '');
  const out: Line[] = [];
  for (const [p] of xml.matchAll(/<w:p\b(?:[^>]*\/>|[\s\S]*?<\/w:p>)/g)) {
    const style = /<w:pStyle w:val="([^"]*)"/.exec(p)?.[1] ?? '';
    const own = /<w:outlineLvl w:val="(\d)"/.exec(p)?.[1];
    let text = '';
    for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br[^>]*\/>|<w:noBreakHyphen\/>/g))
      text += m[1] !== undefined ? decodeXmlEntities(m[1]) : m[0].includes('Hyphen') ? '-' : ' ';
    const t = tidy(text);
    if (t) out.push({ level: levels.get(style) ?? (own && Number(own) < 6 ? Number(own) + 1 : 0), text: t });
  }
  return out;
}

export function odtLines(files: Record<string, Uint8Array>): Line[] {
  const doc = files['content.xml'];
  if (!doc) throw new ToolError('This file has no text document inside.');
  const xml = strFromU8(doc).replace(/<text:(tracked-changes|note)\b[\s\S]*?<\/text:\1>/g, '');
  const out: Line[] = [];
  for (const [, tag, attrs, body] of xml.matchAll(/<text:(h|p)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/text:\1>)/g)) {
    const text = tidy(decodeXmlEntities((body ?? '').replace(/<text:(?:s|tab|line-break)\b[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '')));
    if (text) out.push({ level: tag === 'h' ? Math.min(6, Number(attrOf(attrs, 'text:outline-level')) || 1) : 0, text });
  }
  return out;
}

/* --------------------------------------------------------------------- EPUB -- */

const resolve = (base: string, href: string): string => {
  const parts = `${base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : ''}${decodeURIComponent(href.replace(/[?#].*$/, ''))}`.split('/');
  const out: string[] = [];
  for (const p of parts)
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  return out.join('/');
};

export function readEpub(files: Record<string, Uint8Array>): Manuscript {
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  if (files['META-INF/encryption.xml'] && /EncryptedData[\s\S]*?\.x?html/i.test(text('META-INF/encryption.xml'))) throw new ToolError('This EPUB is copy-protected, so its text cannot be read.');
  const opfPath = decodeXmlEntities(/<rootfile\b[^>]*full-path="([^"]+)"/.exec(text('META-INF/container.xml'))?.[1] ?? '') || Object.keys(files).find((n) => n.endsWith('.opf')) || '';
  const opf = text(opfPath);
  if (!opf) throw new ToolError('This EPUB has no package file, so its chapters cannot be found.');
  const meta = (name: string) => tidy(entities((new RegExp(`<dc:${name}\\b[^>]*>([\\s\\S]*?)</dc:${name}>`, 'i').exec(opf)?.[1] ?? '').replace(/<[^>]+>/g, '')));
  const items = new Map<string, { href: string; type: string; props: string }>();
  for (const [tag] of opf.matchAll(/<(?:opf:)?item\b[^>]*>/g))
    items.set(attrOf(tag, 'id'), { href: resolve(opfPath, attrOf(tag, 'href')), type: attrOf(tag, 'media-type'), props: attrOf(tag, 'properties') });
  const spine = [...opf.matchAll(/<(?:opf:)?itemref\b[^>]*>/g)]
    .filter(([tag]) => attrOf(tag, 'linear') !== 'no')
    .map(([tag]) => items.get(attrOf(tag, 'idref')))
    .filter((i): i is { href: string; type: string; props: string } => !!i);

  // Titles from the contents list, by file.
  const titles = new Map<string, string>();
  const nav = [...items.values()].find((i) => i.props.split(/\s+/).includes('nav'));
  const ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml');
  const add = (base: string, href: string, title: string) => {
    const file = resolve(base, href);
    if (!titles.has(file) && tidy(title)) titles.set(file, tidy(entities(title.replace(/<[^>]+>/g, ''))));
  };
  if (nav) {
    const toc = /<nav\b[^>]*(?:epub:type|role)="[^"]*toc[^"]*"[^>]*>([\s\S]*?)<\/nav>/i.exec(text(nav.href))?.[1] ?? text(nav.href);
    for (const [, href, title] of toc.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) add(nav.href, decodeXmlEntities(href), title);
  } else if (ncx)
    for (const [, title, href] of text(ncx.href).matchAll(/<navLabel>\s*<text>([\s\S]*?)<\/text>\s*<\/navLabel>\s*<content\b[^>]*src="([^"]+)"/g)) add(ncx.href, decodeXmlEntities(href), title);

  const chapters: Manuscript['chapters'] = [];
  for (const { href, props } of spine) {
    if (props.split(/\s+/).includes('nav')) continue;
    const page = text(href);
    if (!page || /<body\b[^>]*epub:type="[^"]*\b(?:cover|toc|titlepage|copyright-page|index|landmarks)\b/i.test(page)) continue;
    const lines = htmlLines(page);
    if (!lines.length) continue;
    const listed = titles.get(href);
    const heads = lines.filter((l) => l.level === 1).length;
    if (heads > 1) {
      chapters.push(...toChapters(lines, listed ?? chapters[chapters.length - 1]?.title ?? 'Beginning'));
      continue;
    }
    const first = lines.findIndex((l) => l.level > 0);
    const own = first >= 0 && first < 4 ? lines[first].text : '';
    if (!listed && !own && chapters.length) {
      // A long chapter cut into several files goes on.
      chapters[chapters.length - 1].blocks.push(...lines.map(block));
      continue;
    }
    chapters.push({ title: listed ?? (own || `Part ${chapters.length + 1}`), blocks: lines.map(block) });
  }
  const coverItem = [...items.values()].find((i) => i.props.split(/\s+/).includes('cover-image')) ?? items.get(attrOf(/<meta\b[^>]*name="cover"[^>]*>/.exec(opf)?.[0] ?? '', 'content'));
  const picture = coverItem && /^image\/(jpeg|png|webp)$/.test(coverItem.type) ? files[coverItem.href] : undefined;
  const isbn = /97[89][\d-]{10,14}/.exec([...opf.matchAll(/<dc:identifier\b[^>]*>([\s\S]*?)<\/dc:identifier>/g)].map((m) => m[1]).join(' '))?.[0]?.replace(/-/g, '') ?? '';
  return {
    title: meta('title'),
    author: meta('creator'),
    language: meta('language'),
    description: meta('description'),
    publisher: meta('publisher'),
    isbn: isbn.length === 13 ? isbn : '',
    cover: picture && coverItem ? { bytes: picture, type: coverItem.type } : null,
    chapters,
  };
}

/* ----------------------------------------------------------------- any file -- */

const EMPTY: Omit<Manuscript, 'chapters'> = { title: '', author: '', language: '', description: '', publisher: '', isbn: '', cover: null };

/** Everything but PDF, whose text the caller gets first and passes on as plain text. */
export function readManuscript(name: string, bytes: Uint8Array): Manuscript {
  const ext = name.toLowerCase().replace(/^.*\./, '');
  const stem = name.replace(/\.[^.]*$/, '');
  const zip = (): Record<string, Uint8Array> => {
    try {
      return unzipSync(bytes);
    } catch {
      throw new ToolError(`${name} is damaged, or is not the kind of file its name says.`);
    }
  };
  const core = (files: Record<string, Uint8Array>) => {
    const xml = files['docProps/core.xml'] ?? files['meta.xml'];
    const get = (tag: string) => tidy(decodeXmlEntities(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml ? strFromU8(xml) : '')?.[1] ?? ''));
    return { ...EMPTY, title: get('dc:title') || stem, author: get('dc:creator') };
  };
  let out: Manuscript;
  if (ext === 'epub') out = readEpub(zip());
  else if (ext === 'docx' || ext === 'docm') {
    const files = zip();
    out = { ...core(files), chapters: toChapters(docxLines(files), 'Beginning') };
  } else if (ext === 'odt') {
    const files = zip();
    out = { ...core(files), chapters: toChapters(odtLines(files), 'Beginning') };
  } else {
    const text = decodeText(bytes);
    if (/^x?html?$/.test(ext)) out = { ...EMPTY, title: htmlTitle(text) || stem, chapters: toChapters(htmlLines(text.replace(/^[\s\S]*?<body\b[^>]*>/i, '')), 'Beginning') };
    else if (ext === 'md' || ext === 'markdown') {
      const lines = markdownLines(text);
      const tops = lines.filter((l) => l.level === 1);
      out = { ...EMPTY, title: tops.length === 1 ? tops[0].text : stem, chapters: toChapters(lines, 'Beginning') };
      if (tops.length === 1 && out.chapters.length > 1 && out.chapters[0].title === tops[0].text && out.chapters[0].blocks.length === 1) out.chapters.shift();
    } else out = { ...EMPTY, title: stem, chapters: toChapters(textLines(text), 'Beginning') };
  }
  if (!out.chapters.length) throw new ToolError(`${name} has no text to read aloud${ext === 'pdf' ? '; it may be a scan' : ''}.`);
  return out;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/* ---------------------------------------------------------------- measuring -- */

export const countWords = (text: string): number => text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0;
export const scriptWords = (blocks: readonly Block[]): number => blocks.reduce((n, b) => n + (b.kind === 'note' ? 0 : countWords(b.text)), 0);
/** How long a script takes to read, in seconds, at the usual 155 words a minute. */
export const readingTime = (count: number, perMinute = 155): number => (count / perMinute) * 60;

/** Applies the project's own pronunciations, on whole words. */
export function sayAs(text: string, rules: readonly { from: string; to: string }[]): string {
  let out = text;
  for (const { from, to } of rules) {
    if (!from.trim()) continue;
    const word = from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${word}(?![\\p{L}\\p{M}\\p{N}])`, from === from.toLowerCase() ? 'giu' : 'gu'), to);
  }
  return out;
}
