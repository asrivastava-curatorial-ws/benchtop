/** Writes feeds: RSS 2.0, Atom 1.0 and JSON Feed 1.1. */
import { rfc822, rfc3339 } from './dates';
import type { Enclosure } from './model';
import { plain } from './read';
import { escapeAttribute as attr, escapeHtml as esc } from './tree';

export interface WrittenItem {
  id: string;
  title: string;
  link: string;
  date: number | null;
  author: string;
  summary: string;
  content: string;
  categories: string[];
  enclosures: Enclosure[];
  image: string;
}

export interface WrittenFeed {
  title: string;
  link: string;
  description: string;
  image: string;
  language: string;
  author: string;
  email: string;
  copyright: string;
  items: WrittenItem[];
}

export const newWritten = (more: Partial<WrittenFeed> = {}): WrittenFeed => ({
  title: '',
  link: '',
  description: '',
  image: '',
  language: 'en-IN',
  author: '',
  email: '',
  copyright: '',
  items: [],
  ...more,
});

/** CDATA cannot hold "]]>", so it is split there. */
const cdata = (t: string): string => `<![CDATA[${t.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
// biome-ignore lint/suspicious/noControlCharactersInRegex: XML forbids exactly these.
const clean = (t: string): string => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
const isLink = (t: string): boolean => /^https?:\/\//i.test(t);

const newest = (f: WrittenFeed, now: number): number => f.items.reduce((most, i) => Math.max(most, i.date ?? 0), 0) || now;

export function toRss(f: WrittenFeed, options: { self?: string; now?: number } = {}): string {
  const now = options.now ?? Date.now();
  const media = f.items.some((i) => i.image);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"${media ? ' xmlns:media="http://search.yahoo.com/mrss/"' : ''}>`,
    '  <channel>',
    `    <title>${esc(f.title)}</title>`,
    `    <link>${esc(f.link)}</link>`,
    `    <description>${esc(f.description || f.title)}</description>`,
  ];
  if (options.self) lines.push(`    <atom:link href="${attr(options.self)}" rel="self" type="application/rss+xml"/>`);
  if (f.language) lines.push(`    <language>${esc(f.language)}</language>`);
  if (f.copyright) lines.push(`    <copyright>${esc(f.copyright)}</copyright>`);
  if (f.email) lines.push(`    <managingEditor>${esc(f.email)}${f.author ? ` (${esc(f.author)})` : ''}</managingEditor>`);
  lines.push(`    <lastBuildDate>${rfc822(newest(f, now))}</lastBuildDate>`, '    <generator>Benchtop RSS Studio</generator>');
  if (f.image) lines.push('    <image>', `      <url>${esc(f.image)}</url>`, `      <title>${esc(f.title)}</title>`, `      <link>${esc(f.link)}</link>`, '    </image>');
  for (const i of f.items) {
    lines.push('    <item>', `      <title>${esc(i.title)}</title>`);
    if (i.link) lines.push(`      <link>${esc(i.link)}</link>`);
    lines.push(`      <guid isPermaLink="${isLink(i.id) && i.id === i.link}">${esc(i.id || i.link)}</guid>`);
    if (i.date !== null) lines.push(`      <pubDate>${rfc822(i.date)}</pubDate>`);
    if (i.author) lines.push(`      <dc:creator>${esc(i.author)}</dc:creator>`);
    for (const c of i.categories) lines.push(`      <category>${esc(c)}</category>`);
    lines.push(`      <description>${cdata(i.summary || i.content)}</description>`);
    if (i.summary && i.content) lines.push(`      <content:encoded>${cdata(i.content)}</content:encoded>`);
    // Readers look at one enclosure only.
    for (const e of i.enclosures.slice(0, 1)) lines.push(`      <enclosure url="${attr(e.url)}" length="${Math.max(0, Math.round(e.length))}" type="${attr(e.kind || 'application/octet-stream')}"/>`);
    if (i.image) lines.push(`      <media:thumbnail url="${attr(i.image)}"/>`);
    lines.push('    </item>');
  }
  lines.push('  </channel>', '</rss>', '');
  return clean(lines.join('\n'));
}

export function toAtom(f: WrittenFeed, options: { self?: string; now?: number } = {}): string {
  const now = options.now ?? Date.now();
  const id = f.link || options.self || `urn:feed:${encodeURIComponent(f.title)}`;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<feed xmlns="http://www.w3.org/2005/Atom"${f.language ? ` xml:lang="${attr(f.language)}"` : ''}>`,
    `  <title>${esc(f.title)}</title>`,
    `  <id>${esc(id)}</id>`,
    `  <updated>${rfc3339(newest(f, now))}</updated>`,
  ];
  if (f.link) lines.push(`  <link href="${attr(f.link)}" rel="alternate" type="text/html"/>`);
  if (options.self) lines.push(`  <link href="${attr(options.self)}" rel="self" type="application/atom+xml"/>`);
  if (f.description) lines.push(`  <subtitle>${esc(f.description)}</subtitle>`);
  if (f.copyright) lines.push(`  <rights>${esc(f.copyright)}</rights>`);
  if (f.image) lines.push(`  <logo>${esc(f.image)}</logo>`);
  lines.push('  <author>', `    <name>${esc(f.author || f.title)}</name>`, ...(f.email ? [`    <email>${esc(f.email)}</email>`] : []), '  </author>', '  <generator>Benchtop RSS Studio</generator>');
  for (const i of f.items) {
    const own = /^[a-z][a-z0-9+.-]*:/i.test(i.id) ? i.id : i.link || `${id}#${encodeURIComponent(i.id)}`;
    lines.push('  <entry>', `    <title>${esc(i.title)}</title>`, `    <id>${esc(own)}</id>`, `    <updated>${rfc3339(i.date ?? now)}</updated>`);
    if (i.date !== null) lines.push(`    <published>${rfc3339(i.date)}</published>`);
    if (i.link) lines.push(`    <link href="${attr(i.link)}" rel="alternate"/>`);
    for (const e of i.enclosures) lines.push(`    <link href="${attr(e.url)}" rel="enclosure"${e.kind ? ` type="${attr(e.kind)}"` : ''}${e.length ? ` length="${Math.round(e.length)}"` : ''}/>`);
    if (i.author) lines.push(`    <author><name>${esc(i.author)}</name></author>`);
    for (const c of i.categories) lines.push(`    <category term="${attr(c)}"/>`);
    if (i.summary) lines.push(`    <summary type="html">${esc(i.summary)}</summary>`);
    lines.push(`    <content type="html">${esc(i.content || i.summary)}</content>`, '  </entry>');
  }
  lines.push('</feed>', '');
  return clean(lines.join('\n'));
}

export function toJsonFeed(f: WrittenFeed, options: { self?: string } = {}): string {
  const given = <T>(key: string, value: T): Record<string, T> => (value === '' || value === null || (Array.isArray(value) && !value.length) ? {} : { [key]: value });
  return `${JSON.stringify(
    {
      version: 'https://jsonfeed.org/version/1.1',
      title: f.title,
      ...given('home_page_url', f.link),
      ...given('feed_url', options.self ?? ''),
      ...given('description', f.description),
      ...given('icon', f.image),
      ...given('language', f.language),
      ...(f.author ? { authors: [{ name: f.author }] } : {}),
      items: f.items.map((i) => ({
        id: i.id || i.link,
        ...given('url', i.link),
        title: i.title,
        ...given('summary', plain(i.summary)),
        content_html: i.content || i.summary,
        ...given('image', i.image),
        ...(i.date === null ? {} : { date_published: rfc3339(i.date) }),
        ...(i.author ? { authors: [{ name: i.author }] } : {}),
        ...given('tags', i.categories),
        ...given(
          'attachments',
          i.enclosures.map((e) => ({ url: e.url, mime_type: e.kind || 'application/octet-stream', ...(e.length ? { size_in_bytes: Math.round(e.length) } : {}) })),
        ),
      })),
    },
    null,
    2,
  )}\n`;
}
