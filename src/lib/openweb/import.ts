/**
 * OpenWeb Directory importers; `parse` tells the format from the file name and content.
 *
 * OpenWeb Directory JSON (nested or compact), Netscape bookmark HTML (every browser and most
 * bookmark managers), Firefox JSON backups, Chromium "Bookmarks" files, Fraidycat exports, OPML,
 * CSV and TSV (Raindrop.io included) and plain lists of URLs.  Ported from src/import.rs.
 */
import { type NewLink, newLink, PATH_SEP } from './model';

export interface Parsed {
  readonly format: string;
  readonly links: NewLink[];
  readonly categoryDescriptions: [string, string][];
}

/** Folder names that hold bookmarks without being categories of their own. */
const ROOTS = new Set([
  'bookmarks menu',
  'bookmarks toolbar',
  'bookmarks bar',
  'other bookmarks',
  'mobile bookmarks',
  'favorites bar',
  'favorites',
  'favourites',
  'bookmarks',
  'menu',
  'toolbar',
  'unfiled',
  'mobile',
  'other',
  'imported',
  'openweb directory',
  'synced',
  'speed dial',
  'trash',
]);

/** A folder path as (category, section): container folders are skipped, deeper folders join the section. */
export function pathToCategory(path: readonly string[]): [string, string] {
  const parts = path.filter((s) => s.trim() !== '');
  while (parts.length && ROOTS.has((parts[0] as string).trim().toLowerCase())) parts.shift();
  if (parts.length === 0) return ['', ''];
  if (parts.length === 1) return [parts[0] as string, ''];
  return [parts[0] as string, parts.slice(1).join(PATH_SEP)];
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const isObject = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const arrayOf = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);

/** The first of `keys` that holds a non-empty string (or a number, as text). */
function str(v: Json | undefined, keys: readonly string[]): string {
  if (!isObject(v)) return '';
  for (const k of keys) {
    const x = v[k];
    if (typeof x === 'string' && x !== '') return x;
    if (typeof x === 'number') return String(x);
  }
  return '';
}

const splitTags = (text: string) =>
  text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

function tagsOf(v: Json | undefined): string[] {
  if (!isObject(v)) return [];
  const t = v.tags;
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  if (typeof t === 'string') return splitTags(t);
  return [];
}

function linkFrom(v: Json, category: string, section: string): NewLink {
  return newLink({
    url: str(v, ['url', 'href', 'link', 'uri']),
    title: str(v, ['title', 'name', 'text']),
    description: str(v, ['description', 'desc', 'note', 'excerpt', 'summary']),
    category: str(v, ['category']) || category,
    section: str(v, ['section', 'subcategory']) || section,
    tags: tagsOf(v),
    broken: isObject(v) && v.broken === true,
  });
}

/** Reads a file of links in any supported format. */
export function parse(fileName: string, text: string): Parsed {
  const t = text.replace(/^\ufeff/, '').trimStart();
  const lowerName = fileName.toLowerCase();
  if (t.startsWith('{') || t.startsWith('[')) {
    let value: Json;
    try {
      value = JSON.parse(t) as Json;
    } catch {
      throw new Error('The file looks like JSON but could not be read.');
    }
    return parseJson(value);
  }
  const head = t.slice(0, 4000).toLowerCase();
  if (head.includes('<opml')) return { format: 'OPML', links: parseOpml(t), categoryDescriptions: [] };
  if (head.includes('netscape-bookmark-file') || head.includes('<dt>') || head.includes('<dl')) return { format: 'Netscape bookmark HTML', links: parseNetscape(t), categoryDescriptions: [] };
  const first = (t.split('\n', 1)[0] ?? '').toLowerCase();
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || (first.includes(',') && (first.includes('url') || first.includes('link')) && !first.includes('://')))
    return { format: 'CSV', links: parseCsv(t, lowerName.endsWith('.tsv')), categoryDescriptions: [] };
  return { format: 'list of URLs', links: parseLines(t), categoryDescriptions: [] };
}

function parseJson(v: Json): Parsed {
  const out: NewLink[] = [];
  const descriptions: [string, string][] = [];
  if (isObject(v) && Array.isArray(v.categories)) {
    // OpenWeb Directory JSON v1: categories → sections → links.
    for (const c of v.categories) {
      const name = str(c, ['name', 'title']);
      const d = str(c, ['description']);
      if (d) descriptions.push([name, d]);
      if (!isObject(c)) continue;
      for (const sec of arrayOf(c.sections)) {
        const sectionName = str(sec, ['name', 'title']);
        for (const l of arrayOf(isObject(sec) ? sec.links : undefined)) out.push(linkFrom(l, name, sectionName));
      }
      for (const l of arrayOf(c.links)) out.push(linkFrom(l, name, ''));
    }
    return { format: 'OpenWeb Directory JSON', links: out, categoryDescriptions: descriptions };
  }
  if (isObject(v) && v.cats !== undefined && v.secs !== undefined && Array.isArray(v.items)) {
    // Compact build format {v: 2, cats, secs, items: [[url, title, desc, catIdx, secIdx, …, broken]]}.
    const name = (list: Json | undefined, i: Json | undefined) => {
      const item = Array.isArray(list) && typeof i === 'number' ? list[i] : undefined;
      return typeof item === 'string' ? item : '';
    };
    for (const r of v.items) {
      if (!Array.isArray(r)) continue;
      out.push(
        newLink({
          url: typeof r[0] === 'string' ? r[0] : '',
          title: typeof r[1] === 'string' ? r[1] : '',
          description: typeof r[2] === 'string' ? r[2] : '',
          category: name(v.cats, r[3]),
          section: name(v.secs, r[4]),
          broken: typeof r[6] === 'number' && r[6] !== 0,
        }),
      );
    }
    return { format: 'compact directory JSON', links: out, categoryDescriptions: descriptions };
  }
  if (isObject(v) && v.follows !== undefined) {
    // Fraidycat: the first tag is the category, further tags the section.
    const items = Array.isArray(v.follows) ? v.follows : isObject(v.follows) ? Object.values(v.follows) : [];
    for (const it of items) {
      const tags = tagsOf(it);
      const link = linkFrom(it, tags[0] ?? 'Follows', tags.length > 1 ? tags.slice(1).join(PATH_SEP) : '');
      out.push({ ...link, tags: [] });
    }
    return { format: 'Fraidycat JSON', links: out, categoryDescriptions: descriptions };
  }
  if (isObject(v) && isObject(v.roots)) {
    // Chromium "Bookmarks" file.
    const walk = (n: Json, path: string[]) => {
      if (!isObject(n)) return;
      if (n.type === 'url') {
        const [category, section] = pathToCategory(path);
        out.push(newLink({ url: str(n, ['url']), title: str(n, ['name']), category, section }));
        return;
      }
      path.push(str(n, ['name']));
      for (const child of arrayOf(n.children)) walk(child, path);
      path.pop();
    };
    for (const root of Object.values(v.roots)) if (isObject(root)) walk(root, []);
    return { format: 'Chromium bookmarks JSON', links: out, categoryDescriptions: descriptions };
  }
  if (isObject(v) && (v.type === 'text/x-moz-place-container' || v.typeCode !== undefined)) {
    // Firefox JSON backup.
    const walk = (n: Json, path: string[]) => {
      if (!isObject(n)) return;
      if (n.type === 'text/x-moz-place') {
        const [category, section] = pathToCategory(path);
        out.push(newLink({ url: str(n, ['uri']), title: str(n, ['title']), category, section, tags: tagsOf(n) }));
        return;
      }
      const isRoot = n.root !== undefined;
      if (!isRoot) path.push(str(n, ['title']));
      for (const child of arrayOf(n.children)) walk(child, path);
      if (!isRoot) path.pop();
    };
    walk(v, []);
    return { format: 'Firefox JSON backup', links: out, categoryDescriptions: descriptions };
  }
  // A flat list: [ … ], {"links": [ … ]} or {"bookmarks": [ … ]}.
  const list = Array.isArray(v) ? v : isObject(v) && Array.isArray(v.links) ? v.links : isObject(v) && Array.isArray(v.bookmarks) ? v.bookmarks : null;
  if (list) {
    for (const it of list) {
      if (typeof it === 'string') out.push(newLink({ url: it }));
      else if (isObject(it)) {
        let link = linkFrom(it, '', '');
        // "folder": "Category/Section" (Raindrop and Pocket-style exports).
        const folder = str(it, ['folder', 'collection', 'path']);
        if (!link.category && folder) {
          const [category, section] = pathToCategory(folder.split('/').map((x) => x.trim()));
          link = { ...link, category, section: link.section || section };
        }
        out.push(link);
      }
    }
    return { format: 'JSON list of links', links: out, categoryDescriptions: descriptions };
  }
  throw new Error('This JSON layout is not recognised. OpenWeb Directory reads its own JSON, browser bookmark files, Fraidycat exports and lists of links.');
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

/** Decodes the HTML entities found in bookmark files. */
export function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp|#39);/g, (_, e: string) => {
    const named = ENTITIES[e];
    if (named !== undefined) return named;
    const code = e.startsWith('#x') ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    try {
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    } catch {
      return '';
    }
  });
}

const stripTags = (s: string) => s.replace(/<[^>]*>/g, '');

/** A Netscape bookmark file: <DL> nesting makes folders, <H3> names them, <A HREF> are links and <DD> their descriptions. */
export function parseNetscape(t: string): NewLink[] {
  const token = /<h3[^>]*>([\s\S]*?)<\/h3>|<dl[^>]*>|<\/dl>|<a\s([^>]*)>([\s\S]*?)<\/a>|<dd>([^<]*)/gi;
  const attribute = /\b([a-z_]+)\s*=\s*"([^"]*)"/gi;
  const stack: string[] = [];
  let pending: string | null = null;
  const out: NewLink[] = [];
  let lastWasLink = false;
  for (const m of t.matchAll(token)) {
    const lead = m[0].slice(0, 3).toLowerCase();
    if (m[1] !== undefined) {
      pending = unescapeHtml(stripTags(m[1])).trim();
      lastWasLink = false;
    } else if (lead.startsWith('<dl')) {
      stack.push(pending ?? '');
      pending = null;
      lastWasLink = false;
    } else if (lead.startsWith('</d')) {
      stack.pop();
      lastWasLink = false;
    } else if (m[2] !== undefined) {
      let href = '';
      let tags: string[] = [];
      for (const kv of m[2].matchAll(attribute)) {
        const name = (kv[1] as string).toLowerCase();
        if (name === 'href') href = unescapeHtml(kv[2] as string);
        else if (name === 'tags') tags = splitTags(unescapeHtml(kv[2] as string));
      }
      const [category, section] = pathToCategory(stack);
      out.push(newLink({ url: href, title: unescapeHtml(stripTags(m[3] ?? '')), category, section, tags }));
      lastWasLink = true;
    } else if (m[4] !== undefined) {
      const last = out.at(-1);
      if (lastWasLink && last) out[out.length - 1] = { ...last, description: unescapeHtml(m[4]).trim() };
      lastWasLink = false;
    }
  }
  return out;
}

/** The attributes of one XML start tag, values unescaped. */
function attributes(tag: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) map.set((m[1] as string).toLowerCase(), unescapeHtml(m[3] ?? m[4] ?? ''));
  return map;
}

/** OPML outlines: a link's folder path is made of the outlines around it that are not links themselves. */
export function parseOpml(t: string): NewLink[] {
  const path: string[] = [];
  const out: NewLink[] = [];
  const body = t.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of body.matchAll(/<outline\b([^>]*?)(\/?)>|<\/outline\s*>/gi)) {
    if (m[0].startsWith('</')) {
      path.pop();
      continue;
    }
    const a = attributes(m[1] ?? '');
    const text = a.get('text') || a.get('title') || '';
    const url = a.get('htmlurl') || a.get('url') || a.get('xmlurl') || '';
    if (url) {
      const [category, section] = pathToCategory(path);
      out.push(newLink({ url, title: text, description: a.get('description') ?? '', category, section }));
    }
    if (m[2] !== '/') path.push(url ? '' : text);
  }
  return out;
}

/** CSV or TSV rows (quoted fields, CRLF or LF). */
export function csvRows(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

function parseCsv(t: string, tsv: boolean): NewLink[] {
  const rows = csvRows(t, tsv ? '\t' : ',');
  const headers = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const column = (names: readonly string[]) => {
    const i = headers.findIndex((h) => names.includes(h));
    return i < 0 ? null : i;
  };
  const cu = column(['url', 'link', 'href', 'address']);
  if (cu === null) throw new Error('The CSV needs a column named url.');
  const ct = column(['title', 'name']);
  const cd = column(['description', 'note', 'excerpt', 'desc']);
  const cc = column(['category']);
  const cs = column(['section', 'subcategory']);
  const cf = column(['folder', 'collection', 'path']);
  const ctg = column(['tags']);
  return rows.slice(1).map((r) => {
    const g = (i: number | null) => (i === null ? '' : (r[i] ?? '').trim());
    let category = g(cc);
    let section = g(cs);
    const folder = g(cf);
    if (!category && folder) {
      const [c, s] = pathToCategory(folder.split('/').map((x) => x.trim()));
      category = c;
      if (!section) section = s;
    }
    return newLink({ url: g(cu), title: g(ct), description: g(cd), category, section, tags: splitTags(g(ctg)) });
  });
}

/**
 * One URL per line, optionally followed by a title ("URL | Title", "URL<Tab>Title" or "URL Title"); '#' starts a
 * comment, and Markdown list markers ("- ", "* ") in front are ignored.
 */
export function parseLines(t: string): NewLink[] {
  return t
    .split('\n')
    .map((l) => l.trim().replace(/^([-*] )+/, ''))
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((line) => {
      const at = [' | ', '\t', ' '].map((sep) => [sep, line.indexOf(sep)] as const).find(([, i]) => i >= 0);
      const [url, title] = at
        ? [
            line.slice(0, at[1]).trim(),
            line
              .slice(at[1] + at[0].length)
              .trim()
              .replace(/^(- )+/, ''),
          ]
        : [line, ''];
      return newLink({ url, title });
    });
}
