/**
 * OpenWeb Directory exporters for browsers, bookmark managers, feed readers and sharing.
 * Ported from src/export.rs.
 */
import { type Link, PATH_SEP } from './model';

export interface Format {
  readonly id: string;
  readonly name: string;
  readonly ext: string;
  readonly mime: string;
  readonly help: string;
}

export const FORMATS: readonly Format[] = [
  {
    id: 'html',
    name: 'Bookmarks HTML (all browsers)',
    ext: 'html',
    mime: 'text/html',
    help: 'Netscape bookmark file. Import it in Firefox (Library → Import and Backup → Import Bookmarks from HTML), Chrome, Edge, Brave, Vivaldi and Opera (Bookmarks → Import), Safari (File → Import From → Bookmarks HTML File), and in Raindrop, linkding, Linkwarden, Floccus, Pinboard and Shiori.',
  },
  {
    id: 'firefox-json',
    name: 'Firefox JSON backup',
    ext: 'json',
    mime: 'application/json',
    help: 'Firefox backup format (Library → Import and Backup → Restore → Choose File). Restoring replaces all your Firefox bookmarks: use the HTML format to add to them instead.',
  },
  {
    id: 'fraidycat',
    name: 'Fraidycat JSON',
    ext: 'json',
    mime: 'application/json',
    help: "Fraidycat follows (Fraidycat → Settings → Import). The category becomes the tag; Fraidycat finds each site's feed itself.",
  },
  {
    id: 'opml',
    name: 'OPML (feed readers)',
    ext: 'opml',
    mime: 'text/x-opml',
    help: 'An outline for feed readers such as Fraidycat, FreshRSS, Miniflux, Feedly, Inoreader, NetNewsWire and Thunderbird. Site addresses are given; the readers discover the feeds.',
  },
  {
    id: 'csv',
    name: 'CSV (spreadsheets, Raindrop.io)',
    ext: 'csv',
    mime: 'text/csv',
    help: 'Columns url, title, note, folder, tags, created, category and section. Opens in any spreadsheet; Raindrop.io imports it directly.',
  },
  { id: 'md', name: 'Markdown', ext: 'md', mime: 'text/markdown', help: 'Headings per category and section with lists of links, for READMEs, Obsidian, Logseq or an awesome-list.' },
  { id: 'txt', name: 'Plain URL list', ext: 'txt', mime: 'text/plain', help: 'One URL per line, for scripts, wget and curl, archivers and link checkers.' },
  {
    id: 'json',
    name: 'OpenWeb Directory JSON',
    ext: 'json',
    mime: 'application/json',
    help: "OpenWeb Directory's own format: share it, keep it in Git, or open it in another copy of OpenWeb Directory or Benchtop.",
  },
];

export const formatById = (id: string): Format | undefined => FORMATS.find((f) => f.id === id) ?? FORMATS.find((f) => f.ext === id);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const titleOf = (l: Link) => l.title || l.url;

type Grouped = [string, [string, Link[]][]][];

/** Links (already in order) grouped by category, then by section, keeping their order. */
export function grouped(links: readonly Link[]): Grouped {
  const out: Grouped = [];
  for (const l of links) {
    let last = out.at(-1);
    if (!last || last[0] !== l.category) {
      last = [l.category, []];
      out.push(last);
    }
    const section = last[1].find((s) => s[0] === l.section);
    if (section) section[1].push(l);
    else last[1].push([l.section, [l]]);
  }
  return out;
}

/** The file for `format` (an id from FORMATS); `at` is the time stamped into it. */
export function render(format: string, links: readonly Link[], descriptions: ReadonlyMap<string, string>, title: string, at = new Date()): string {
  switch (format) {
    case 'firefox-json':
      return firefoxJson(links, title, at);
    case 'fraidycat':
      return fraidycat(links, at);
    case 'opml':
      return opml(links, title, at);
    case 'csv':
      return csv(links);
    case 'md':
      return markdown(links, descriptions, title);
    case 'txt':
      return `${links.map((l) => l.url).join('\n')}\n`;
    case 'json':
      return openwebJson(links, descriptions, title, at);
    default:
      return netscape(links, title, at);
  }
}

const unix = (at: Date) => Math.floor(at.getTime() / 1000);

export function netscape(links: readonly Link[], title: string, at = new Date()): string {
  const t = unix(at);
  let o =
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<!-- This is an automatically generated file.\n     It will be read and overwritten.\n     DO NOT EDIT! -->\n' +
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n';
  o += `    <DT><H3 ADD_DATE="${t}" LAST_MODIFIED="${t}">${esc(title)}</H3>\n    <DL><p>\n`;
  for (const [cat, sections] of grouped(links)) {
    o += `        <DT><H3 ADD_DATE="${t}">${esc(cat)}</H3>\n        <DL><p>\n`;
    for (const [sec, ls] of sections) {
      const parts = sec.split(PATH_SEP);
      parts.forEach((p, i) => {
        const pad = '    '.repeat(3 + i);
        o += `${pad}<DT><H3 ADD_DATE="${t}">${esc(p)}</H3>\n${pad}<DL><p>\n`;
      });
      const pad = '    '.repeat(3 + parts.length);
      for (const l of ls) {
        const tags = l.tags.length ? ` TAGS="${esc(l.tags.join(','))}"` : '';
        o += `${pad}<DT><A HREF="${esc(l.url)}" ADD_DATE="${l.addedAt}"${tags}>${esc(titleOf(l))}</A>\n`;
        if (l.description) o += `${pad}<DD>${esc(l.description)}\n`;
      }
      for (let i = parts.length - 1; i >= 0; i--) o += `${'    '.repeat(3 + i)}</DL><p>\n`;
    }
    o += '        </DL><p>\n';
  }
  return `${o}    </DL><p>\n</DL><p>\n`;
}

/** A Firefox "bookmarks-*.json" backup: everything goes into one folder in the Bookmarks Menu. */
export function firefoxJson(links: readonly Link[], title: string, at = new Date()): string {
  const us = unix(at) * 1_000_000;
  let id = 100;
  const next = (prefix: string): [number, string] => {
    id += 1;
    return [id, `${prefix}${String(id).padStart(9, '0')}`.slice(0, 12)];
  };
  const folder = (name: string, [fid, guid]: [number, string], index: number, children: unknown[]) => ({
    guid,
    title: name,
    index,
    dateAdded: us,
    lastModified: us,
    id: fid,
    typeCode: 2,
    type: 'text/x-moz-place-container',
    children,
  });
  const categories: unknown[] = [];
  grouped(links).forEach(([cat, sections], ci) => {
    const sectionNodes: unknown[] = [];
    sections.forEach(([sec, ls], si) => {
      const items = ls.map((l, li) => {
        const [lid, guid] = next('owl');
        return {
          guid,
          title: titleOf(l),
          index: li,
          dateAdded: l.addedAt * 1_000_000,
          lastModified: us,
          id: lid,
          typeCode: 1,
          type: 'text/x-moz-place',
          uri: l.url,
          ...(l.tags.length ? { tags: l.tags.join(',') } : {}),
        };
      });
      // Nested section paths become nested folders.
      const parts = sec.split(PATH_SEP);
      let node = folder(parts.at(-1) as string, next('ows'), parts.length === 1 ? si : 0, items);
      for (const p of parts.slice(0, -1).reverse()) node = folder(p, next('ows'), si, [node]);
      sectionNodes.push(node);
    });
    categories.push(folder(cat, next('owc'), ci, sectionNodes));
  });
  const top = folder(title, next('owt'), 0, categories);
  const root = (guid: string, rootName: string, name: string, index: number, rid: number, children: unknown[]) => ({
    guid,
    title: name,
    index,
    dateAdded: us,
    lastModified: us,
    id: rid,
    typeCode: 2,
    type: 'text/x-moz-place-container',
    root: rootName,
    children,
  });
  return JSON.stringify({
    guid: 'root________',
    title: '',
    index: 0,
    dateAdded: us,
    lastModified: us,
    id: 1,
    typeCode: 2,
    type: 'text/x-moz-place-container',
    root: 'placesRoot',
    children: [
      root('menu________', 'bookmarksMenuFolder', 'menu', 0, 2, [top]),
      root('toolbar_____', 'toolbarFolder', 'toolbar', 1, 3, []),
      root('unfiled_____', 'unfiledBookmarksFolder', 'unfiled', 3, 5, []),
      root('mobile______', 'mobileFolder', 'mobile', 4, 6, []),
    ],
  });
}

/** FNV-1a, 32 bits, over the UTF-8 bytes. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^(www\.)+/, '');
  } catch {
    return '';
  }
};

/** A Fraidycat export: {"follows": {"<host>-<hash>": {url, title, tags, importance, editedAt}}}. */
export function fraidycat(links: readonly Link[], at = new Date()): string {
  const follows: Record<string, unknown> = {};
  const iso = at.toISOString();
  for (const l of links) follows[`${hostOf(l.url)}-${fnv(l.url).toString(16).padStart(8, '0')}`] = { url: l.url, title: titleOf(l), tags: [l.category, ...l.tags], importance: 0, editedAt: iso };
  return JSON.stringify({ follows }, null, 2);
}

export function opml(links: readonly Link[], title: string, at = new Date()): string {
  let o = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>${esc(title)}</title><dateCreated>${at.toISOString()}</dateCreated></head>\n  <body>\n`;
  for (const [cat, sections] of grouped(links)) {
    o += `    <outline text="${esc(cat)}" title="${esc(cat)}">\n`;
    for (const [sec, ls] of sections) {
      o += `      <outline text="${esc(sec)}" title="${esc(sec)}">\n`;
      for (const l of ls) {
        const t = esc(titleOf(l));
        const u = esc(l.url);
        const desc = l.description ? ` description="${esc(l.description)}"` : '';
        o += `        <outline type="rss" text="${t}" title="${t}" xmlUrl="${u}" htmlUrl="${u}"${desc}/>\n`;
      }
      o += '      </outline>\n';
    }
    o += '    </outline>\n';
  }
  return `${o}  </body>\n</opml>\n`;
}

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function csv(links: readonly Link[]): string {
  const rows = [['url', 'title', 'note', 'folder', 'tags', 'created', 'category', 'section']];
  for (const l of links) {
    const folder = `${l.category.replace(/\//g, '-')}/${l.section.replace(/\//g, '-').split(PATH_SEP).join('/')}`;
    rows.push([l.url, titleOf(l), l.description, folder, l.tags.join(','), String(l.addedAt), l.category, l.section]);
  }
  return rows.map((r) => `${r.map(csvCell).join(',')}\n`).join('');
}

const slug = (s: string) => [...s.toLowerCase()].map((c) => (/[\p{L}\p{N}]/u.test(c) ? c : c === ' ' || c === '-' ? '-' : '')).join('');

export function markdown(links: readonly Link[], descriptions: ReadonlyMap<string, string>, title: string): string {
  const md = (s: string) => s.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
  let o = `# ${title}\n\n`;
  const g = grouped(links);
  for (const [cat] of g) o += `- [${md(cat)}](#${slug(cat)})\n`;
  for (const [cat, sections] of g) {
    o += `\n## ${cat}\n\n`;
    const d = descriptions.get(cat);
    if (d) o += `${d}\n\n`;
    for (const [sec, ls] of sections) {
      o += `### ${sec}\n\n`;
      for (const l of ls) {
        o += `- [${md(titleOf(l))}](${l.url.replace(/ /g, '%20').replace(/\)/g, '%29')})`;
        if (l.description) o += ` — ${l.description}`;
        o += '\n';
      }
      o += '\n';
    }
  }
  return o;
}

export function openwebJson(links: readonly Link[], descriptions: ReadonlyMap<string, string>, title: string, at = new Date()): string {
  const categories = grouped(links).map(([cat, sections]) => ({
    name: cat,
    ...(descriptions.has(cat) ? { description: descriptions.get(cat) } : {}),
    sections: sections.map(([sec, ls]) => ({
      name: sec,
      links: ls.map((l) => ({
        url: l.url,
        ...(l.title ? { title: l.title } : {}),
        ...(l.description ? { description: l.description } : {}),
        ...(l.tags.length ? { tags: l.tags } : {}),
        ...(l.broken ? { broken: true } : {}),
      })),
    })),
  }));
  return JSON.stringify({ format: 'openweb-directory', version: 1, title, exported: at.toISOString(), categories }, null, 2);
}
