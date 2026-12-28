/** The podcast feed: RSS 2.0 with the tags of Apple Podcasts and of the open podcast namespace, written and read. */
import { sha1 } from '@noble/hashes/legacy.js';
import { attr, parseXml, rootElement, type XmlElement } from '../xml-scan';
import { type Item, newItem, newProject, type Project, uuid } from './model';
import { escapeXml, notesHtml, toMarkdown } from './notes';

export interface EpisodeFiles {
  /** Paths inside the finished folder. */
  audio: string;
  bytes: number;
  seconds: number;
  type: string;
  page?: string;
  picture?: string;
  chapters?: string;
  transcripts?: { path: string; type: string }[];
}

/** The show's id for life: worked out from its first feed address, as the namespace asks. */
export function feedGuid(address: string): string {
  const name = address.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
  const space = 'ead4c236bf5858c6a2c6a6b28d128cb6'.match(/../g)?.map((h) => Number.parseInt(h, 16)) ?? [];
  const hash = sha1(new Uint8Array([...space, ...new TextEncoder().encode(name)])).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const h = [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Whole address of a file in the finished folder. */
export const addressOf = (base: string, path: string): string => `${base.replace(/\/*$/, '/')}${path.split('/').map(encodeURIComponent).join('/')}`;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function rfc2822(iso: string): string {
  const d = new Date(iso);
  const t = Number.isNaN(d.getTime()) ? new Date(0) : d;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${DAYS[t.getUTCDay()]}, ${two(t.getUTCDate())} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())} GMT`;
}
const cdata = (html: string) => `<![CDATA[${html.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

export function writeFeed(p: Project, files: Readonly<Record<string, EpisodeFiles>>, cover: string | null, now = new Date()): string {
  const x = escapeXml;
  const base = p.address.trim();
  const at = (path: string) => x(addressOf(base, path));
  const home = x(p.link.trim() || (base ? addressOf(base, '').replace(/\/$/, '/') : ''));
  const medium = p.kind === 'audiobook' ? 'audiobook' : 'podcast';
  const guid = p.guid || (base ? feedGuid(addressOf(base, 'feed.xml')) : '');
  const line = (tag: string, value: string | null | undefined, extra = '') => (value?.toString().trim() ? [`<${tag}${extra}>${value}</${tag}>`] : []);
  const person = (q: { name: string; role: string; link?: string }) => `<podcast:person role="${x(q.role || 'host')}"${q.link ? ` href="${x(q.link)}"` : ''}>${x(q.name)}</podcast:person>`;
  const items = p.items
    .filter((i) => !i.draft && (files[i.id] || i.remote))
    .map((i) => ({ i, t: new Date(i.date).getTime() || 0 }))
    .sort((a, b) => (p.kind === 'podcast' && p.order === 'episodic' ? b.t - a.t : 0))
    .map(({ i }, n) => {
      const f = files[i.id];
      const html = notesHtml(i.notes || i.subtitle || i.title);
      const url = f ? at(f.audio) : x(i.remote?.url ?? '');
      const number = i.number ?? (p.kind === 'audiobook' ? n + 1 : null);
      return [
        '<item>',
        `<title>${x(i.title.trim())}</title>`,
        ...line('itunes:title', x(i.title.trim())),
        ...(f?.page ? [`<link>${at(f.page)}</link>`] : []),
        `<guid isPermaLink="false">${x(i.guid)}</guid>`,
        `<pubDate>${rfc2822(i.date)}</pubDate>`,
        `<description>${cdata(html)}</description>`,
        `<enclosure url="${url}" length="${f ? f.bytes : (i.remote?.bytes ?? 0)}" type="${x(f ? f.type : (i.remote?.type ?? 'audio/mpeg'))}"/>`,
        `<itunes:duration>${Math.round(f ? f.seconds : (i.remote?.seconds ?? 0))}</itunes:duration>`,
        ...line('itunes:subtitle', x(i.subtitle.trim())),
        `<itunes:explicit>${i.explicit || p.explicit ? 'true' : 'false'}</itunes:explicit>`,
        `<itunes:episodeType>${i.type}</itunes:episodeType>`,
        ...(number ? [`<itunes:episode>${number}</itunes:episode>`, `<podcast:episode>${number}</podcast:episode>`] : []),
        ...(i.season ? [`<itunes:season>${i.season}</itunes:season>`, `<podcast:season>${i.season}</podcast:season>`] : []),
        ...(f?.picture ? [`<itunes:image href="${at(f.picture)}"/>`] : []),
        ...(f?.chapters ? [`<podcast:chapters url="${at(f.chapters)}" type="application/json+chapters"/>`] : []),
        ...(f?.transcripts ?? []).map((t) => `<podcast:transcript url="${at(t.path)}" type="${x(t.type)}"${/vtt|srt|subrip/.test(t.type) ? ' rel="captions"' : ''}/>`),
        ...i.people.filter((q) => q.name.trim()).map(person),
        '</item>',
      ].join('\n');
    });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
${[
  `<title>${x(p.title.trim())}</title>`,
  ...(home ? [`<link>${home}</link>`] : []),
  ...(base ? [`<atom:link href="${at('feed.xml')}" rel="self" type="application/rss+xml"/>`] : []),
  `<description>${cdata(notesHtml(p.description || p.title))}</description>`,
  `<language>${x(p.language || 'en')}</language>`,
  ...line('copyright', x(p.copyright)),
  `<lastBuildDate>${rfc2822(now.toISOString())}</lastBuildDate>`,
  '<generator>Benchtop Audiobook &amp; Podcast Studio</generator>',
  ...line('itunes:author', x(p.author || p.publisher)),
  ...(p.email.trim() ? [`<itunes:owner><itunes:name>${x(p.publisher || p.author || p.title)}</itunes:name><itunes:email>${x(p.email.trim())}</itunes:email></itunes:owner>`] : []),
  ...(cover ? [`<itunes:image href="${at(cover)}"/>`, `<image><url>${at(cover)}</url><title>${x(p.title)}</title><link>${home}</link></image>`] : []),
  ...(p.category
    ? [p.subcategory ? `<itunes:category text="${x(p.category)}"><itunes:category text="${x(p.subcategory)}"/></itunes:category>` : `<itunes:category text="${x(p.category)}"/>`]
    : p.kind === 'audiobook'
      ? ['<itunes:category text="Arts"><itunes:category text="Books"/></itunes:category>']
      : []),
  `<itunes:explicit>${p.explicit ? 'true' : 'false'}</itunes:explicit>`,
  `<itunes:type>${p.kind === 'podcast' ? p.order : 'serial'}</itunes:type>`,
  ...line('podcast:guid', guid),
  `<podcast:medium>${medium}</podcast:medium>`,
  ...(p.email.trim() ? [`<podcast:locked owner="${x(p.email.trim())}">${p.locked ? 'yes' : 'no'}</podcast:locked>`] : []),
  ...(/^https?:\/\//.test(p.funding.trim()) ? [`<podcast:funding url="${x(p.funding.trim())}">Support the show</podcast:funding>`] : []),
  ...(p.kind === 'podcast' && p.author ? [person({ name: p.author, role: 'host' })] : []),
  ...items,
].join('\n')}
</channel>
</rss>
`;
}

/* ------------------------------------------------------------------- chapters -- */

export interface ChapterMark {
  title: string;
  /** Seconds. */
  start: number;
  end: number;
  url?: string;
}
/** The chapters file of the podcast namespace (JSON, version 1.2.0). */
export const chaptersJson = (list: readonly ChapterMark[], meta: { title?: string; podcast?: string; author?: string } = {}): string =>
  JSON.stringify(
    {
      version: '1.2.0',
      ...(meta.author ? { author: meta.author } : {}),
      ...(meta.title ? { title: meta.title } : {}),
      ...(meta.podcast ? { podcastName: meta.podcast } : {}),
      chapters: list.map((c) => ({ startTime: Math.round(c.start * 1000) / 1000, title: c.title, ...(c.url ? { url: c.url } : {}), endTime: Math.round(c.end * 1000) / 1000 })),
    },
    null,
    1,
  );

/* -------------------------------------------------------------------- reading -- */

const local = (e: XmlElement) => e.name.toLowerCase();
const kids = (e: XmlElement, name: string): XmlElement[] => e.children.filter((c): c is XmlElement => c.type === 'element' && local(c) === name);
const kid = (e: XmlElement, ...names: string[]): XmlElement | undefined => {
  for (const n of names) {
    const k = kids(e, n)[0];
    if (k) return k;
  }
  return undefined;
};
const inner = (e: XmlElement | undefined): string =>
  e
    ? e.children
        .map((c) => (c.type === 'text' ? c.value : c.type === 'element' ? inner(c) : ''))
        .join('')
        .trim()
    : '';

const secondsOf = (t: string): number => (t.includes(':') ? t.split(':').reduce((n, v) => n * 60 + (Number(v) || 0), 0) : Number(t) || 0);

/** An existing show from its feed. Its episodes keep their ids and their files stay where they are. */
export function readFeed(xml: string): Project {
  const root = rootElement(parseXml(xml.replace(/^\ufeff/, '')));
  const channel = root && local(root) === 'rss' ? kid(root, 'channel') : undefined;
  if (!channel) throw new Error('This is not a podcast feed (RSS with a channel in it).');
  const get = (...names: string[]) => inner(kid(channel, ...names));
  const category = kid(channel, 'itunes:category');
  const owner = kid(channel, 'itunes:owner');
  const items: Item[] = kids(channel, 'item').map((e) => {
    const has = (...names: string[]) => inner(kid(e, ...names));
    const enclosure = kid(e, 'enclosure');
    const date = new Date(has('pubdate'));
    const type = has('itunes:episodetype').toLowerCase();
    return newItem('episode', has('title', 'itunes:title') || 'Untitled', 'podcast', {
      notes: toMarkdown(has('content:encoded', 'description', 'itunes:summary')),
      subtitle: has('itunes:subtitle'),
      number: Number.parseInt(has('itunes:episode', 'podcast:episode'), 10) || null,
      season: Number.parseInt(has('itunes:season', 'podcast:season'), 10) || null,
      type: type === 'trailer' || type === 'bonus' ? type : 'full',
      date: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
      guid: has('guid') || (enclosure ? (attr(enclosure, 'url') ?? uuid()) : uuid()),
      explicit: /^(?:true|yes|explicit)$/i.test(has('itunes:explicit')),
      people: kids(e, 'podcast:person').map((q) => ({ name: inner(q), role: attr(q, 'role') ?? 'host', ...(attr(q, 'href') ? { link: attr(q, 'href') } : {}) })),
      remote: enclosure
        ? { url: attr(enclosure, 'url') ?? '', bytes: Number(attr(enclosure, 'length')) || 0, type: attr(enclosure, 'type') ?? 'audio/mpeg', seconds: secondsOf(has('itunes:duration')) }
        : null,
    });
  });
  return newProject('podcast', {
    title: get('title') || 'Untitled show',
    subtitle: get('itunes:subtitle'),
    description: toMarkdown(get('description', 'itunes:summary')),
    author: get('itunes:author', 'managingeditor'),
    publisher: owner ? inner(kid(owner, 'itunes:name')) : '',
    email: owner ? inner(kid(owner, 'itunes:email')) : '',
    language: get('language') || 'en',
    copyright: get('copyright'),
    link: get('link'),
    category: category ? (attr(category, 'text') ?? '') : '',
    subcategory: category ? (attr(kid(category, 'itunes:category') ?? category, 'text') ?? '').replace(attr(category, 'text') ?? '\0', '') : '',
    order: get('itunes:type').toLowerCase() === 'serial' ? 'serial' : 'episodic',
    explicit: /^(?:true|yes|explicit)$/i.test(get('itunes:explicit')),
    guid: get('podcast:guid'),
    locked: get('podcast:locked').toLowerCase() === 'yes',
    funding: attr(kid(channel, 'podcast:funding') ?? channel, 'url') ?? '',
    items,
  });
}
/** Where the feed says its cover is. */
export function feedCover(xml: string): string {
  const root = rootElement(parseXml(xml.replace(/^\ufeff/, '')));
  const channel = root ? kid(root, 'channel') : undefined;
  const image = channel ? kid(channel, 'itunes:image') : undefined;
  return (image && attr(image, 'href')) || (channel ? inner(kid(kid(channel, 'image') ?? channel, 'url')) : '');
}
