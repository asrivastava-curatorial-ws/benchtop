/** Where a site keeps its feeds. */
import { textContent } from 'domutils';
import { parseDocument } from 'htmlparser2';
import { absolute, squash } from './read';
import { pick } from './select';

export interface FoundFeed {
  url: string;
  title: string;
  /** How it was found. */
  how: 'named by the page' | 'linked on the page' | 'known for this site' | 'a usual address';
}

const FEED_TYPE = /^(application|text)\/(rss\+xml|atom\+xml|rdf\+xml|feed\+json|json|xml)$/i;

/** Feeds a page names in its head, then links that look like feeds. */
export function feedsOnPage(html: string, base: string): FoundFeed[] {
  const doc = parseDocument(html);
  const out: FoundFeed[] = [];
  const add = (f: FoundFeed) => {
    if (/^https?:/.test(f.url) && !out.some((x) => x.url === f.url)) out.push(f);
  };
  for (const l of pick('link[rel][href]', doc)) {
    const rel = l.attribs.rel.toLowerCase().split(/\s+/);
    if (!(rel.includes('alternate') || rel.includes('feed')) || rel.includes('stylesheet')) continue;
    const type = (l.attribs.type ?? '').toLowerCase().trim();
    if (!FEED_TYPE.test(type) && !rel.includes('feed')) continue;
    // WordPress names its REST address as application/json.
    if (type === 'application/json' && !/feed/i.test(l.attribs.href)) continue;
    add({ url: absolute(base, l.attribs.href), title: squash(l.attribs.title ?? ''), how: 'named by the page' });
  }
  for (const a of pick('a[href]', doc)) {
    const url = absolute(base, a.attribs.href);
    const said = squash(textContent(a)) || a.attribs.title || a.attribs['aria-label'] || '';
    if (/(\/|\.)(rss|atom|feed)(\.xml|\.json)?\/?($|\?)|\/feeds?\/|\.rdf($|\?)|[?&]feed=(rss2?|atom)|\/rss\/|feedburner\.com\//i.test(url) || /^(rss|atom)( feeds?)?$/i.test(said))
      add({ url, title: said.slice(0, 80), how: 'linked on the page' });
  }
  return out.slice(0, 40);
}

/** Addresses that sites of a known kind use, worked out from a page's address alone. */
export function knownFeeds(address: string): FoundFeed[] {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return [];
  }
  const host = u.hostname.replace(/^(www|m|old|new)\./, '').toLowerCase();
  const path = u.pathname.split('/').filter(Boolean);
  const out: FoundFeed[] = [];
  const add = (url: string, title: string) => out.push({ url, title, how: 'known for this site' });
  if (host === 'youtube.com') {
    if (path[0] === 'channel' && path[1]) add(`https://www.youtube.com/feeds/videos.xml?channel_id=${path[1]}`, 'Videos of the channel');
    const play = u.searchParams.get('list');
    if (play) add(`https://www.youtube.com/feeds/videos.xml?playlist_id=${play}`, 'Videos of the playlist');
  } else if (host === 'reddit.com') {
    if ((path[0] === 'r' || path[0] === 'user' || path[0] === 'u') && path[1]) add(`https://www.reddit.com/${path[0] === 'u' ? 'user' : path[0]}/${path[1]}/.rss`, `Posts in ${path[0]}/${path[1]}`);
  } else if (host === 'github.com' && path[0]) {
    if (path[1]) {
      const repo = `https://github.com/${path[0]}/${path[1]}`;
      add(`${repo}/releases.atom`, `Releases of ${path[1]}`);
      add(`${repo}/tags.atom`, `Tags of ${path[1]}`);
      add(`${repo}/commits.atom`, `Commits to ${path[1]}`);
    } else add(`https://github.com/${path[0]}.atom`, `What ${path[0]} does in public`);
  } else if (host === 'gitlab.com' && path.length > 1) {
    const repo = `https://gitlab.com/${path.slice(0, path.indexOf('-') < 0 ? undefined : path.indexOf('-')).join('/')}`;
    add(`${repo}/-/tags?format=atom`, 'Tags');
    add(`${repo}/-/commits/HEAD?format=atom`, 'Commits');
  } else if (host === 'medium.com' && path[0]) add(`https://medium.com/feed/${path[0]}`, `Stories of ${path[0]}`);
  else if (host.endsWith('.medium.com')) add(`https://${host}/feed`, 'Stories');
  else if (host.endsWith('.substack.com')) add(`https://${host}/feed`, 'Newsletter');
  else if (host.endsWith('.blogspot.com')) add(`https://${host}/feeds/posts/default?alt=rss`, 'Posts');
  else if (host.endsWith('.tumblr.com')) add(`https://${host}/rss`, 'Posts');
  else if (host.endsWith('.wordpress.com')) add(`https://${host}/feed/`, 'Posts');
  else if (host === 'bsky.app' && path[0] === 'profile' && path[1]) add(`https://bsky.app/profile/${path[1]}/rss`, `Posts of ${path[1]}`);
  else if (host === 'vimeo.com' && path[0]) add(`https://vimeo.com/${path[0]}/videos/rss`, `Videos of ${path[0]}`);
  else if (host === 'stackoverflow.com' || host.endsWith('.stackexchange.com')) {
    if (path[0] === 'questions' && path[1] === 'tagged' && path[2]) add(`https://${host}/feeds/tag/${path[2]}`, `Questions tagged ${path[2]}`);
    else add(`https://${host}/feeds`, 'New questions');
  } else if (host === 'arxiv.org' && path[0] === 'list' && path[1]) add(`https://rss.arxiv.org/rss/${path[1]}`, `New papers in ${path[1]}`);
  else if (host === 'news.google.com') {
    const q = u.searchParams.get('q');
    if (q) add(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`, `News about ${q}`);
  } else if (host === 'archive.org' && path[0] === 'details' && path[1]) add(`https://archive.org/services/collection-rss.php?collection=${encodeURIComponent(path[1])}`, `New in ${path[1]}`);
  else if (/(^|\.)wikipedia\.org$/.test(host) && path[0] === 'wiki' && path[1])
    add(`https://${u.hostname}/w/index.php?title=${path[1]}&action=history&feed=atom`, `Changes to ${decodeURIComponent(path[1]).replaceAll('_', ' ')}`);
  else if (/^@[\w.]+$/.test(path[0] ?? '') && path.length === 1) add(`${u.origin}/${path[0]}.rss`, `Posts of ${path[0]} (Mastodon)`);
  return out;
}

/** Addresses worth trying when a page names none. */
export function usualFeeds(address: string): FoundFeed[] {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return [];
  }
  const own = u.pathname.replace(/\/(index\.\w+)?$/, '');
  const places = [...new Set([own, ''])];
  return places.flatMap((p) => ['/feed', '/rss', '/rss.xml', '/feed.xml', '/atom.xml', '/index.xml'].map((f) => ({ url: `${u.origin}${p}${f}`, title: '', how: 'a usual address' as const })));
}

/** What a person types: "example.org", "feed:https://…", a whole address. */
export function addressOf(typed: string): string {
  let t = typed
    .trim()
    .replace(/^(feed|rss):\/*(?=https?:)/i, '')
    .replace(/^feed:\/\//i, 'https://');
  if (!t) return '';
  if (!/^https?:\/\//i.test(t)) {
    if (/\s/.test(t) || !/^[\w-]+(\.[\w-]+)+|^localhost\b|^\d+\.\d+\.\d+\.\d+/.test(t)) return '';
    t = `https://${t}`;
  }
  try {
    return new URL(t).href;
  } catch {
    return '';
  }
}
