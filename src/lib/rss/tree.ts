/** Reads XML as feeds in the wild have it: unknown entities, bare ampersands and wrongly closed tags do not stop it. */
import { Parser } from 'htmlparser2';

export interface FeedNode {
  /** The usual name whatever prefix the feed gave: atom:link, content:encoded, itunes:image; no prefix for RSS. */
  name: string;
  attributes: Record<string, string>;
  children: (FeedNode | string)[];
  start: number;
  end: number;
  parent: FeedNode | null;
  /** Whether its namespace is one this tool knows ('' has no namespace). */
  space: string;
}

const SPACES: Record<string, string> = {
  'http://purl.org/rss/1.0/': '',
  'http://my.netscape.com/rdf/simple/0.9/': '',
  'http://backend.userland.com/rss2': '',
  'http://blogs.law.harvard.edu/tech/rss': '',
  'http://www.w3.org/2005/Atom': 'atom',
  'http://purl.org/atom/ns#': 'atom',
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#': 'rdf',
  'http://purl.org/rss/1.0/modules/content/': 'content',
  'http://purl.org/dc/elements/1.1/': 'dc',
  'http://purl.org/dc/terms/': 'dcterms',
  'http://www.itunes.com/dtds/podcast-1.0.dtd': 'itunes',
  'http://search.yahoo.com/mrss/': 'media',
  'http://search.yahoo.com/mrss': 'media',
  'https://podcastindex.org/namespace/1.0': 'podcast',
  'https://github.com/Podcastindex-org/podcast-namespace/blob/main/docs/1.0.md': 'podcast',
  'http://purl.org/rss/1.0/modules/syndication/': 'sy',
  'http://purl.org/rss/1.0/modules/slash/': 'slash',
  'http://wellformedweb.org/CommentAPI/': 'wfw',
  'http://purl.org/syndication/thread/1.0': 'thr',
  'http://www.georss.org/georss': 'georss',
  'http://www.w3.org/2003/01/geo/wgs84_pos#': 'geo',
  'http://www.w3.org/1999/xhtml': 'xhtml',
  'http://www.google.com/schemas/play-podcasts/1.0': 'googleplay',
};

/** Prefixes that say what they are even when the feed forgot to declare them. */
const USUAL = new Set(Object.values(SPACES).filter(Boolean));

export function readTree(text: string): FeedNode | null {
  const root: FeedNode = { name: '#document', attributes: {}, children: [], start: 0, end: text.length, parent: null, space: '' };
  let now = root;
  const spaces: Record<string, string>[] = [{}];
  const named = (name: string, scope: Record<string, string>, attribute = false): [string, string] => {
    const at = name.indexOf(':');
    const prefix = at < 0 ? '' : name.slice(0, at);
    const local = at < 0 ? name : name.slice(at + 1);
    if (attribute && !prefix) return [local, ''];
    const uri = scope[prefix];
    if (uri === undefined) return prefix ? [`${prefix.toLowerCase()}:${local}`, USUAL.has(prefix.toLowerCase()) ? prefix : '?'] : [local, ''];
    const known = SPACES[uri] ?? SPACES[uri.replace(/^https:/, 'http:')] ?? Object.entries(SPACES).find(([k]) => k.toLowerCase() === uri.toLowerCase())?.[1];
    if (known === undefined) return [prefix ? `${prefix}:${local}` : local, uri];
    return [known ? `${known}:${local}` : local, uri];
  };
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        const scope = { ...spaces[spaces.length - 1] };
        for (const [k, v] of Object.entries(attributes))
          if (k === 'xmlns') scope[''] = v.trim();
          else if (k.startsWith('xmlns:')) scope[k.slice(6)] = v.trim();
        spaces.push(scope);
        const [own, space] = named(name, scope);
        const node: FeedNode = { name: own, attributes: {}, children: [], start: parser.startIndex, end: parser.endIndex + 1, parent: now, space };
        for (const [k, v] of Object.entries(attributes)) if (k !== 'xmlns' && !k.startsWith('xmlns:')) node.attributes[named(k, scope, true)[0]] = v;
        now.children.push(node);
        now = node;
      },
      ontext(data) {
        const last = now.children.length - 1;
        if (typeof now.children[last] === 'string') now.children[last] += data;
        else now.children.push(data);
      },
      onclosetag() {
        now.end = parser.endIndex + 1;
        now = now.parent ?? root;
        if (spaces.length > 1) spaces.pop();
      },
    },
    { xmlMode: true, decodeEntities: true, recognizeCDATA: true },
  );
  parser.write(text);
  parser.end();
  return (root.children.find((c) => typeof c !== 'string') as FeedNode | undefined) ?? null;
}

export const isNode = (c: FeedNode | string): c is FeedNode => typeof c !== 'string';
export const all = (n: FeedNode, name: string): FeedNode[] => n.children.filter((c): c is FeedNode => isNode(c) && c.name === name);
export const first = (n: FeedNode | null | undefined, name: string): FeedNode | undefined => n?.children.find((c): c is FeedNode => isNode(c) && c.name === name);
export const textOf = (n: FeedNode | undefined): string => (n ? n.children.map((c) => (isNode(c) ? textOf(c) : c)).join('') : '');
export const say = (n: FeedNode | undefined, ...names: string[]): string => {
  for (const name of names) {
    const t = textOf(first(n, name)).trim();
    if (t) return t;
  }
  return '';
};

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
export const escapeHtml = (t: string): string => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const escapeAttribute = (t: string): string => escapeHtml(t).replaceAll('"', '&quot;');

/** An XHTML element's inside, as HTML. */
export function innerHtml(n: FeedNode): string {
  return n.children
    .map((c) => {
      if (!isNode(c)) return escapeHtml(c);
      const name = c.name.replace(/^xhtml:/, '');
      const attributes = Object.entries(c.attributes)
        .map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`)
        .join('');
      return VOID.has(name) ? `<${name}${attributes}>` : `<${name}${attributes}>${innerHtml(c)}</${name}>`;
    })
    .join('');
}
