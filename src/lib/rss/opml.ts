/** Lists of feeds, as every reader exports and imports them. */
import { escapeAttribute, escapeHtml, type FeedNode, first, isNode, readTree, say } from './tree';

export interface ListedFeed {
  title: string;
  url: string;
  home: string;
  /** Folders inside folders are joined with " / ". */
  folder: string;
}

export function readOpml(text: string): ListedFeed[] {
  const root = readTree(text.replace(/^\ufeff/, ''));
  const body = root && root.name.toLowerCase() === 'opml' ? first(root, 'body') : null;
  if (!body) throw new Error('This is not an OPML file: it has no list of feeds.');
  const out: ListedFeed[] = [];
  const walk = (n: FeedNode, folder: string) => {
    for (const o of n.children) {
      if (!isNode(o) || o.name !== 'outline') continue;
      const at = (name: string) =>
        Object.entries(o.attributes)
          .find(([k]) => k.toLowerCase() === name)?.[1]
          .trim() ?? '';
      const title = at('title') || at('text');
      const url = at('xmlurl');
      if (url) out.push({ title: title || url, url, home: at('htmlurl'), folder });
      walk(o, url || !title ? folder : folder ? `${folder} / ${title}` : title);
    }
  };
  walk(body, '');
  return out.filter((f, i) => out.findIndex((x) => x.url === f.url) === i);
}

export function writeOpml(title: string, feeds: readonly ListedFeed[], now = new Date()): string {
  const folders = [...new Set(feeds.map((f) => f.folder))].sort((a, b) => a.localeCompare(b));
  const outline = (f: ListedFeed, pad: string) =>
    `${pad}<outline type="rss" text="${escapeAttribute(f.title)}" title="${escapeAttribute(f.title)}" xmlUrl="${escapeAttribute(f.url)}"${f.home ? ` htmlUrl="${escapeAttribute(f.home)}"` : ''}/>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeHtml(title)}</title>`,
    `    <dateCreated>${now.toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
    ...folders.flatMap((folder) => {
      const own = feeds.filter((f) => f.folder === folder);
      return folder
        ? [`    <outline text="${escapeAttribute(folder)}" title="${escapeAttribute(folder)}">`, ...own.map((f) => outline(f, '      ')), '    </outline>']
        : own.map((f) => outline(f, '    '));
    }),
    '  </body>',
    '</opml>',
    '',
  ].join('\n');
}

export const opmlTitle = (text: string): string => say(first(readTree(text), 'head'), 'title');
