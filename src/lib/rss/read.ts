/** Reads RSS 0.9x, 1.0 and 2.0, Atom 0.3 and 1.0 and JSON Feed into one shape. */
import { decode as decodeEntities } from 'he';
import { parseDate } from './dates';
import { type Enclosure, emptyItem, type Feed, type FeedKind, type Item } from './model';
import { all, escapeHtml, type FeedNode, first, innerHtml, readTree, say, textOf } from './tree';

export const squash = (t: string): string => t.replace(/\s+/g, ' ').trim();

/** The words of a piece of HTML. "Mix <1>" and "a < b" are words, not tags. */
export const plain = (html: string): string =>
  squash(
    decodeEntities(
      html
        .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<[a-z/!?][^>]*>?/gi, ' '),
    ),
  );

export function absolute(base: string, link: string): string {
  const l = link.trim();
  if (!l) return '';
  try {
    return new URL(l, base || undefined).href;
  } catch {
    return l;
  }
}

function media(node: FeedNode, item: Item, base: string): void {
  for (const group of [node, ...all(node, 'media:group')]) {
    for (const c of all(group, 'media:content')) {
      const url = absolute(base, c.attributes.url ?? '');
      if (!url) continue;
      const kind = c.attributes.type ?? '';
      const picture = kind.startsWith('image') || c.attributes.medium === 'image' || (!kind && /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url));
      if (picture) item.image ||= url;
      else if (!item.enclosures.some((e) => e.url === url)) item.enclosures.push({ url, kind, length: Number(c.attributes.fileSize) || 0 });
    }
    const thumb = first(group, 'media:thumbnail');
    if (thumb) item.image ||= absolute(base, thumb.attributes.url ?? '');
    const said = say(group, 'media:description');
    if (!item.content && said) item.content = escapeHtml(said).replace(/\n/g, '<br>');
    if (!item.title) item.title = plain(say(group, 'media:title'));
  }
}

function rssItem(node: FeedNode, base: string): Item {
  const guid = first(node, 'guid');
  const id = textOf(guid).trim();
  let link = say(node, 'link') || (all(node, 'atom:link').find((l) => !l.attributes.rel || l.attributes.rel === 'alternate')?.attributes.href ?? '');
  if (!link && /^https?:/.test(id) && guid?.attributes.isPermaLink !== 'false') link = id;
  const encoded = say(node, 'content:encoded');
  const description = say(node, 'description', 'itunes:summary', 'atom:summary');
  const item = emptyItem({
    id,
    title: plain(say(node, 'title', 'media:title', 'itunes:title', 'dc:title')),
    link: absolute(base, link),
    date: parseDate(say(node, 'pubDate', 'dc:date', 'atom:published', 'atom:updated', 'date')),
    author: plain(say(node, 'dc:creator', 'author', 'itunes:author')),
    categories: [...all(node, 'category'), ...all(node, 'dc:subject')].map((c) => squash(textOf(c))).filter(Boolean),
    content: encoded || description,
    summary: encoded ? description : '',
  });
  for (const e of all(node, 'enclosure')) {
    const url = absolute(base, e.attributes.url ?? '');
    if (!url) continue;
    if ((e.attributes.type ?? '').startsWith('image')) item.image ||= url;
    item.enclosures.push({ url, kind: e.attributes.type ?? '', length: Number(e.attributes.length) || 0 });
  }
  const image = first(node, 'itunes:image');
  if (image) item.image = absolute(base, image.attributes.href ?? '');
  media(node, item, base);
  return item;
}

function atomText(node: FeedNode | undefined): string {
  if (!node) return '';
  if (node.attributes.type === 'xhtml') return innerHtml(node.children.find((c): c is FeedNode => typeof c !== 'string' && /div$/.test(c.name)) ?? node).trim();
  const t = textOf(node).trim();
  return node.attributes.type === 'html' || node.attributes.type === 'text/html' ? t : escapeHtml(t);
}

function atomItem(node: FeedNode, base: string): Item {
  const links = all(node, 'atom:link');
  const item = emptyItem({
    id: say(node, 'atom:id'),
    title: plain(atomText(first(node, 'atom:title'))),
    link: absolute(base, links.find((l) => !l.attributes.rel || l.attributes.rel === 'alternate')?.attributes.href ?? ''),
    date: parseDate(say(node, 'atom:published', 'atom:issued', 'atom:updated', 'atom:modified')),
    author: all(node, 'atom:author')
      .map((a) => say(a, 'atom:name'))
      .filter(Boolean)
      .join(', '),
    summary: atomText(first(node, 'atom:summary')),
    content: atomText(first(node, 'atom:content')),
    categories: all(node, 'atom:category')
      .map((c) => c.attributes.label || c.attributes.term || '')
      .filter(Boolean),
    enclosures: links
      .filter((l) => l.attributes.rel === 'enclosure')
      .map((l): Enclosure => ({ url: absolute(base, l.attributes.href ?? ''), kind: l.attributes.type ?? '', length: Number(l.attributes.length) || 0 })),
  });
  media(node, item, base);
  if (!item.link && /^https?:/.test(item.id)) item.link = item.id;
  return item;
}

interface JsonAuthor {
  name?: unknown;
}
type JsonValue = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const list = (v: unknown): JsonValue[] => (Array.isArray(v) ? v.filter((x): x is JsonValue => !!x && typeof x === 'object') : []);

function jsonFeed(value: JsonValue, base: string): Feed {
  const names = (v: JsonValue) =>
    (list(v.authors).length ? (list(v.authors) as JsonAuthor[]) : v.author ? [v.author as JsonAuthor] : [])
      .map((a) => str(a.name))
      .filter(Boolean)
      .join(', ');
  return {
    title: str(value.title),
    link: absolute(base, str(value.home_page_url)),
    description: str(value.description),
    image: absolute(base, str(value.icon)),
    items: list(value.items).map((v) =>
      emptyItem({
        id: str(v.id),
        title: str(v.title),
        link: absolute(base, str(v.url) || str(v.external_url)),
        date: parseDate(str(v.date_published)) ?? parseDate(str(v.date_modified)),
        author: names(v),
        summary: escapeHtml(str(v.summary)),
        content: str(v.content_html) || escapeHtml(str(v.content_text)).replace(/\n/g, '<br>'),
        categories: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string') : [],
        enclosures: list(v.attachments)
          .map((a) => ({ url: absolute(base, str(a.url)), kind: str(a.mime_type), length: Number(a.size_in_bytes) || 0 }))
          .filter((e) => e.url),
        image: absolute(base, str(v.image)),
      }),
    ),
  };
}

export interface ReadFeed extends Feed {
  kind: FeedKind;
}

/** Throws a plain sentence when the text is no feed. */
export function parseFeed(text: string, base = ''): ReadFeed {
  const source = text.replace(/^\ufeff/, '').trimStart();
  let feed: Feed;
  let kind: FeedKind;
  if (source.startsWith('{')) {
    let value: JsonValue;
    try {
      value = JSON.parse(source) as JsonValue;
    } catch (error) {
      throw new Error(`This is not valid JSON: ${(error as Error).message}`);
    }
    if (!Array.isArray(value.items)) throw new Error('This is JSON, but not a JSON Feed: it has no items.');
    kind = 'json';
    feed = jsonFeed(value, base);
  } else {
    if (/^<!doctype html|^<html/i.test(source)) throw new Error('This is a web page, not a feed.');
    const root = readTree(source);
    if (!root) throw new Error('There is no XML in it.');
    if (root.name === 'rss' || root.name === 'rdf:RDF' || root.name === 'channel') {
      const channel = root.name === 'channel' ? root : first(root, 'channel');
      if (!channel) throw new Error('The feed has no <channel>.');
      const image = first(channel, 'itunes:image')?.attributes.href || say(first(channel, 'image') ?? first(root, 'image'), 'url');
      kind = root.name === 'rdf:RDF' ? 'rdf' : 'rss';
      feed = {
        title: plain(say(channel, 'title')),
        link: absolute(base, say(channel, 'link')),
        description: plain(say(channel, 'description', 'itunes:summary')),
        image: absolute(base, image),
        items: [...all(channel, 'item'), ...(channel === root ? [] : all(root, 'item'))].map((n) => rssItem(n, base)),
      };
    } else if (root.name === 'atom:feed' || root.name === 'feed') {
      kind = 'atom';
      feed = {
        title: plain(atomText(first(root, 'atom:title'))),
        link: absolute(base, all(root, 'atom:link').find((l) => !l.attributes.rel || l.attributes.rel === 'alternate')?.attributes.href ?? ''),
        description: plain(atomText(first(root, 'atom:subtitle'))),
        image: absolute(base, say(root, 'atom:logo', 'atom:icon')),
        items: all(root, 'atom:entry').map((n) => atomItem(n, base)),
      };
    } else throw new Error(/^html$/i.test(root.name) ? 'This is a web page, not a feed.' : `This is not a feed: its root element is <${root.name}>.`);
  }
  for (const item of feed.items) {
    item.id ||= item.link || `${item.title}|${item.date ?? 0}`;
    item.title ||= [...plain(item.summary || item.content)].slice(0, 90).join('');
  }
  return { ...feed, kind };
}
