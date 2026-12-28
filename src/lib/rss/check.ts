/** Looks a feed over: what the specifications ask, what readers and podcast apps trip over, and what to do about it. */
import { ToolError } from '../errors';
import { readXml } from '../xj/dom';
import { parseDate } from './dates';
import { absolute, plain } from './read';
import { all, type FeedNode, first, isNode, readTree, say, textOf } from './tree';

export type Level = 'error' | 'warning' | 'note';
export interface Finding {
  level: Level;
  message: string;
  /** Where in the text. */
  offset: number;
  line: number;
  /** How often it is there. */
  times: number;
}
export interface Report {
  kind: 'rss' | 'atom' | 'json' | 'rdf' | 'unknown';
  version: string;
  findings: Finding[];
  items: number;
  podcast: boolean;
}

const RSS_CHANNEL = new Set(
  'title link description language copyright managingEditor webMaster pubDate lastBuildDate category generator docs cloud ttl image rating textInput skipHours skipDays item'.split(' '),
);
const RSS_ITEM = new Set('title link description author category comments enclosure guid pubDate source'.split(' '));
const ONCE_IN_CHANNEL = 'title link description language copyright managingEditor webMaster pubDate lastBuildDate generator docs cloud ttl image rating textInput skipHours skipDays'.split(' ');
const ONCE_IN_ITEM = 'title link description author comments enclosure guid pubDate source'.split(' ');
const DAYS = new Set(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
const RFC822 =
  /^(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{2}|\d{4}) (\d{2}):(\d{2})(?::(\d{2}))? (GMT|UT|EST|EDT|CST|CDT|MST|MDT|PST|PDT|Z|[+-]\d{4})$/;
const RFC3339 = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LANGUAGE = /^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?(-[a-z0-9]{5,8})*$/i;

class Findings {
  list: Finding[] = [];
  constructor(readonly text: string) {}
  add(level: Level, said: string, offset = 0): void {
    const message = said.charAt(0).toUpperCase() + said.slice(1);
    const same = this.list.find((f) => f.level === level && f.message === message);
    if (same) same.times++;
    else this.list.push({ level, message, offset, line: this.text.slice(0, offset).split('\n').length, times: 1 });
  }
}

const full = (url: string): boolean => {
  try {
    return !!new URL(url).protocol;
  } catch {
    return false;
  }
};

function html(found: Findings, node: FeedNode | undefined, where: string): void {
  if (!node) return;
  const inside = node.children.filter(isNode);
  if (inside.length) {
    found.add('error', `${where} has tags in its <${node.name}>. HTML has to be escaped (&lt;p&gt;) or stand in <![CDATA[…]]>.`, inside[0].start);
    return;
  }
  const t = textOf(node);
  const bad = /<(script|iframe|object|embed|style|form|input)\b/i.exec(t);
  if (bad) found.add('warning', `${where} has <${bad[1].toLowerCase()}> in its text. Readers take that out.`, node.start);
  const own = /\bon(?:click|load|error|mouseover)\s*=/i.exec(t.replace(/>[^<]*</g, '><'));
  if (own) found.add('warning', `${where} has script in its tags (${own[0].replace(/\s*=$/, '')}). Readers take that out.`, node.start);
  for (const m of t.matchAll(/\b(?:href|src)\s*=\s*["']([^"'#][^"']*)["']/gi))
    if (!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(m[1])) {
      found.add('warning', `${where} has links without the site's address, such as “${m[1].slice(0, 60)}”. In a reader they lead nowhere.`, node.start);
      break;
    }
}

function rssDate(found: Findings, node: FeedNode | undefined, what: string, now: number): number | null {
  if (!node) return null;
  const t = textOf(node).trim();
  const m = RFC822.exec(t);
  const at = parseDate(t);
  if (!m) found.add('error', `${what} is not a date as RSS writes it: “${t.slice(0, 60)}”. It should look like “Fri, 25 Dec 2026 10:30:00 +0530”.`, node.start);
  else {
    if (m[4].length === 2) found.add('warning', `${what} gives the year with two digits. Four are safer.`, node.start);
    if (at === null) found.add('error', `${what} is no real date: “${t}”.`, node.start);
    else if (m[1]) {
      const day = Math.floor(
        Date.UTC(Number(m[4].length === 2 ? `20${m[4]}` : m[4]), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(m[3]), Number(m[2])) / 86_400_000,
      );
      const right = WEEKDAYS[(((day + 4) % 7) + 7) % 7];
      if (right !== m[1]) found.add('error', `${what} names the wrong day of the week: ${m[2]} ${m[3]} ${m[4]} is a ${right}.`, node.start);
    }
  }
  if (at !== null && at > now + 86_400_000) found.add('warning', `${what} lies in the future (${t}). Many readers hide such items or keep them on top.`, node.start);
  return at;
}

function link(found: Findings, node: FeedNode | undefined, what: string): string {
  const t = textOf(node).trim();
  if (!node) return '';
  if (!t) found.add('error', `${what} is empty.`, node.start);
  else if (!full(t)) found.add('error', `${what} is not a whole address: “${t.slice(0, 80)}”. It has to begin with https:// or the like.`, node.start);
  else if (/\s/.test(t)) found.add('error', `${what} has spaces in it.`, node.start);
  return t;
}

function podcast(found: Findings, channel: FeedNode, items: readonly FeedNode[]): void {
  const image = first(channel, 'itunes:image');
  if (!image?.attributes.href) found.add('error', 'Podcast: there is no cover (<itunes:image href="…"/>). Apple Podcasts asks for one of 1400 to 3000 pixels.', channel.start);
  else if (!/\.(jpe?g|png)(\?|$)/i.test(image.attributes.href)) found.add('warning', 'Podcast: the cover should be a JPEG or PNG file.', image.start);
  const category = first(channel, 'itunes:category');
  if (!category?.attributes.text) found.add('error', 'Podcast: there is no category (<itunes:category text="…"/>).', channel.start);
  const explicit = first(channel, 'itunes:explicit');
  if (!explicit) found.add('error', 'Podcast: <itunes:explicit> is missing (true or false).', channel.start);
  else if (!/^(true|false|yes|no|clean|explicit)$/i.test(textOf(explicit).trim())) found.add('error', 'Podcast: <itunes:explicit> has to be true or false.', explicit.start);
  if (!first(channel, 'language')) found.add('error', 'Podcast: <language> is missing.', channel.start);
  if (!first(channel, 'itunes:author')) found.add('warning', 'Podcast: <itunes:author> is missing.', channel.start);
  if (!first(channel, 'itunes:owner')) found.add('note', 'Podcast: there is no <itunes:owner>. Spotify and others send their checking code to its e-mail address.', channel.start);
  for (const item of items) {
    const e = first(item, 'enclosure');
    if (!e) found.add('warning', 'Podcast: an episode has no sound (<enclosure>).', item.start);
    else if (e.attributes.type && !/^(audio|video)\/|^application\/pdf$/.test(e.attributes.type)) found.add('warning', `Podcast: an episode's file is said to be “${e.attributes.type}”.`, e.start);
    const long = first(item, 'itunes:duration');
    if (!long) found.add('note', 'Podcast: an episode has no <itunes:duration>.', item.start);
    else if (!/^(\d+|(\d+:)?\d{1,2}:\d{2})$/.test(textOf(long).trim())) found.add('warning', `Podcast: “${textOf(long).trim()}” is no length. Write seconds, or hours:minutes:seconds.`, long.start);
    const type = say(item, 'itunes:episodeType');
    if (type && !/^(full|trailer|bonus)$/i.test(type)) found.add('error', `Podcast: “${type}” is no kind of episode (full, trailer or bonus).`, first(item, 'itunes:episodeType')?.start);
  }
}

function rss(found: Findings, root: FeedNode, options: Options): Report {
  const version = root.attributes.version ?? '';
  if (root.name === 'rss') {
    if (!version) found.add('error', '<rss> has no version. Write <rss version="2.0">.', root.start);
    else if (version !== '2.0') found.add('warning', `This is RSS ${version}. RSS 2.0 is what readers expect today.`, root.start);
  }
  const channels = all(root, 'channel');
  const channel = root.name === 'channel' ? root : channels[0];
  const report = (items: number): Report => ({
    kind: root.name === 'rdf:RDF' ? 'rdf' : 'rss',
    version: root.name === 'rdf:RDF' ? 'RSS 1.0' : `RSS ${version || '2.0'}`,
    findings: found.list,
    items,
    podcast: !!channel?.children.some((c) => isNode(c) && c.name.startsWith('itunes:')),
  });
  if (!channel) {
    found.add('error', 'There is no <channel>.', root.start);
    return report(0);
  }
  if (channels.length > 1) found.add('error', 'There is more than one <channel>. Readers use the first.', channels[1].start);
  const items = [...all(channel, 'item'), ...(channel === root ? [] : all(root, 'item'))];
  if (root.name === 'rdf:RDF') found.add('note', 'This is RSS 1.0 (RDF). It is read everywhere, but RSS 2.0 or Atom is easier to keep right.', root.start);
  if (root.name !== 'rdf:RDF' && all(root, 'item').length && channel !== root) found.add('error', 'Items stand outside <channel>.', all(root, 'item')[0].start);
  for (const name of ['title', 'link', 'description'])
    if (!first(channel, name)) found.add('error', `The channel has no <${name}>. RSS asks for it.`, channel.start);
    else if (name !== 'link' && !textOf(first(channel, name)).trim()) found.add('warning', `The channel's <${name}> is empty.`, first(channel, name)?.start);
  link(found, first(channel, 'link'), "The channel's <link>");
  for (const name of ONCE_IN_CHANNEL) {
    const many = all(channel, name);
    if (many.length > 1) found.add('error', `The channel has <${name}> ${many.length} times. Once is allowed.`, many[1].start);
  }
  for (const c of channel.children) if (isNode(c) && !c.space && !c.name.includes(':') && !RSS_CHANNEL.has(c.name)) found.add('error', `<${c.name}> is no element of an RSS channel.`, c.start);
  for (const c of channel.children) if (isNode(c) && c.space === '?') found.add('error', `The prefix of <${c.name}> is not declared (xmlns:${c.name.split(':')[0]}="…" on <rss>).`, c.start);
  const language = first(channel, 'language');
  if (language && !LANGUAGE.test(textOf(language).trim())) found.add('error', `“${textOf(language).trim()}” is no language code. Write en, en-IN, hi or kn, for example.`, language.start);
  rssDate(found, first(channel, 'pubDate'), 'The channel’s <pubDate>', options.now);
  rssDate(found, first(channel, 'lastBuildDate'), '<lastBuildDate>', options.now);
  const ttl = first(channel, 'ttl');
  if (ttl && !/^\d+$/.test(textOf(ttl).trim())) found.add('error', '<ttl> has to be a whole number of minutes.', ttl.start);
  for (const d of all(first(channel, 'skipDays') ?? channel, 'day')) if (!DAYS.has(textOf(d).trim())) found.add('error', `“${textOf(d).trim()}” is no day in <skipDays>.`, d.start);
  for (const h of all(first(channel, 'skipHours') ?? channel, 'hour')) if (!/^(\d|1\d|2[0-4])$/.test(textOf(h).trim())) found.add('error', `“${textOf(h).trim()}” is no hour in <skipHours>.`, h.start);
  const image = first(channel, 'image');
  if (image && root.name === 'rss') {
    for (const name of ['url', 'title', 'link']) if (!say(image, name)) found.add('error', `The channel's <image> has no <${name}>.`, image.start);
    if (Number(say(image, 'width')) > 144) found.add('error', 'The channel’s <image> says it is wider than 144 pixels, the most RSS allows.', image.start);
    if (Number(say(image, 'height')) > 400) found.add('error', 'The channel’s <image> says it is higher than 400 pixels, the most RSS allows.', image.start);
    if (say(image, 'link') && say(image, 'link') !== say(channel, 'link')) found.add('note', 'The <link> of the channel’s <image> should be the same as the channel’s.', image.start);
  }
  const self = all(channel, 'atom:link').find((l) => l.attributes.rel === 'self');
  if (!self) found.add('note', 'The feed does not say its own address (<atom:link rel="self" href="…"/>). Readers use it when a feed is passed on.', channel.start);
  else if (options.url && absolute(options.url, self.attributes.href ?? '') !== options.url)
    found.add('note', `The feed says its address is ${self.attributes.href}, but it was read from ${options.url}.`, self.start);
  if (!items.length) found.add('warning', 'The feed has no items.', channel.start);

  const seen = new Map<string, FeedNode>();
  let before: number | null = null;
  let ordered = true;
  for (const item of items) {
    const title = plain(textOf(first(item, 'title')));
    const name = title ? `“${title.length > 50 ? `${title.slice(0, 49)}…` : title}”` : 'an item';
    if (!first(item, 'title') && !first(item, 'description')) found.add('error', 'An item has neither <title> nor <description>. It needs one of them.', item.start);
    for (const once of ONCE_IN_ITEM) {
      const many = all(item, once);
      if (many.length > 1)
        found.add(
          once === 'enclosure' ? 'warning' : 'error',
          once === 'enclosure' ? `${name} has ${many.length} enclosures. Most readers use only the first.` : `${name} has <${once}> ${many.length} times. Once is allowed.`,
          many[1].start,
        );
    }
    for (const c of item.children) {
      if (!isNode(c)) continue;
      if (!c.space && !c.name.includes(':') && !RSS_ITEM.has(c.name)) found.add('error', `<${c.name}> is no element of an RSS item.`, c.start);
      if (c.space === '?') found.add('error', `The prefix of <${c.name}> is not declared (xmlns:${c.name.split(':')[0]}="…" on <rss>).`, c.start);
    }
    if (first(item, 'link')) link(found, first(item, 'link'), `The <link> of ${name}`);
    const titleText = textOf(first(item, 'title'));
    if (/&(?:amp|lt|gt|quot|#\d+);/.test(titleText)) found.add('warning', `The title of ${name} is escaped twice: readers show “&amp;” and the like.`, first(item, 'title')?.start);
    if (/<\/?[a-z]/i.test(titleText)) found.add('warning', `The title of ${name} has HTML in it. Titles are plain text.`, first(item, 'title')?.start);
    const guid = first(item, 'guid');
    if (!guid && root.name === 'rss') found.add('warning', `${name} has no <guid>. Without one, readers may show it again when its title or address changes.`, item.start);
    else if (guid) {
      const id = textOf(guid).trim();
      if (!id) found.add('error', `The <guid> of ${name} is empty.`, guid.start);
      else {
        if (guid.attributes.isPermaLink !== undefined && !/^(true|false)$/.test(guid.attributes.isPermaLink)) found.add('error', 'isPermaLink has to be true or false.', guid.start);
        if (guid.attributes.isPermaLink !== 'false' && !full(id)) found.add('error', `The <guid> of ${name} is not an address. Write <guid isPermaLink="false">.`, guid.start);
        const other = seen.get(id);
        if (other) found.add('error', `Two items have the same <guid> “${id.slice(0, 80)}”. Readers show only one of them.`, guid.start);
        seen.set(id, item);
      }
    }
    const author = first(item, 'author');
    if (author && !/^[^\s@]+@[^\s@]+(\s*\(.*\))?$/.test(textOf(author).trim()))
      found.add('warning', `The <author> of ${name} is no e-mail address. RSS wants “ravi@example.org (Ravi)”; for a name alone use <dc:creator>.`, author.start);
    for (const e of all(item, 'enclosure')) {
      for (const a of ['url', 'length', 'type']) if (!e.attributes[a]) found.add('error', `The <enclosure> of ${name} has no ${a}.`, e.start);
      if (e.attributes.url && !/^https?:\/\//.test(e.attributes.url)) found.add('error', `The <enclosure> of ${name} needs a whole address with http:// or https://.`, e.start);
      if (e.attributes.length && !/^\d+$/.test(e.attributes.length)) found.add('error', `The length of the <enclosure> of ${name} has to be a number of bytes.`, e.start);
      else if (e.attributes.length === '0') found.add('note', `The <enclosure> of ${name} says it has 0 bytes. Podcast apps show the size.`, e.start);
      if (e.attributes.type && !/^[\w.+-]+\/[\w.+-]+$/.test(e.attributes.type)) found.add('error', `“${e.attributes.type}” is no media type (such as audio/mpeg).`, e.start);
    }
    const at = rssDate(found, first(item, 'pubDate'), `The <pubDate> of ${name}`, options.now);
    if (!first(item, 'pubDate') && !first(item, 'dc:date')) found.add('note', `${name} has no <pubDate>. Readers then use the time they first saw it.`, item.start);
    if (at !== null && before !== null && at > before) ordered = false;
    if (at !== null) before = at;
    html(found, first(item, 'description'), `The text of ${name}`);
    html(found, first(item, 'content:encoded'), `The whole text of ${name}`);
  }
  if (!ordered) found.add('note', 'The items are not in the order of their dates (newest first).', items[0]?.start ?? 0);
  const made = report(items.length);
  if (made.podcast) podcast(found, channel, items);
  return made;
}

function atom(found: Findings, root: FeedNode, options: Options): Report {
  const entries = all(root, 'atom:entry');
  const old = root.attributes.version === '0.3';
  if (old) found.add('error', 'This is Atom 0.3, a draft given up in 2005. Write Atom 1.0 (xmlns="http://www.w3.org/2005/Atom").', root.start);
  const one = (node: FeedNode, name: string, what: string, needed = true) => {
    const many = all(node, `atom:${name}`);
    if (!many.length && needed) found.add('error', `${what} has no <${name}>. Atom asks for it.`, node.start);
    if (many.length > 1) found.add('error', `${what} has <${name}> ${many.length} times. Once is allowed.`, many[1].start);
    return many[0];
  };
  const date = (node: FeedNode | undefined, what: string) => {
    if (!node) return;
    const t = textOf(node).trim();
    if (!RFC3339.test(t)) found.add('error', `${what} is not a date as Atom writes it: “${t.slice(0, 60)}”. It should look like 2026-12-25T10:30:00+05:30.`, node.start);
    else if ((parseDate(t) ?? 0) > options.now + 86_400_000) found.add('warning', `${what} lies in the future (${t}).`, node.start);
  };
  const id = (node: FeedNode | undefined, what: string) => {
    const t = textOf(node).trim();
    if (node && !/^[a-z][a-z0-9+.-]*:\S+$/i.test(t)) found.add('error', `${what} has to be an address or a urn: “${t.slice(0, 80)}” is neither.`, node.start);
    return t;
  };
  one(root, 'title', 'The feed');
  id(one(root, 'id', 'The feed'), "The feed's <id>");
  date(one(root, old ? 'modified' : 'updated', 'The feed'), "The feed's <updated>");
  const links = (node: FeedNode) => all(node, 'atom:link');
  for (const l of [...links(root), ...entries.flatMap(links)]) if (!l.attributes.href) found.add('error', 'A <link> has no href.', l.start);
  if (!links(root).some((l) => l.attributes.rel === 'self')) found.add('note', 'The feed does not say its own address (<link rel="self" href="…"/>).', root.start);
  for (const p of all(root, 'atom:author')) if (!say(p, 'atom:name')) found.add('error', 'An <author> has no <name>.', p.start);
  const authored = !!first(root, 'atom:author');
  const seen = new Set<string>();
  if (!entries.length) found.add('warning', 'The feed has no entries.', root.start);
  for (const e of entries) {
    const title = plain(textOf(first(e, 'atom:title')));
    const name = title ? `“${title.length > 50 ? `${title.slice(0, 49)}…` : title}”` : 'an entry';
    one(e, 'title', name);
    const own = id(one(e, 'id', name), `The <id> of ${name}`);
    if (own && seen.has(own)) found.add('error', `Two entries have the same <id> “${own.slice(0, 80)}”.`, first(e, 'atom:id')?.start);
    seen.add(own);
    date(one(e, old ? 'modified' : 'updated', name), `The <updated> of ${name}`);
    date(one(e, 'published', name, false), `The <published> of ${name}`);
    if (!authored && !first(e, 'atom:author') && !first(first(e, 'atom:source'), 'atom:author')) found.add('error', `${name} has no <author>, and neither has the feed.`, e.start);
    const content = one(e, 'content', name, false);
    one(e, 'summary', name, false);
    if (!content && !links(e).some((l) => !l.attributes.rel || l.attributes.rel === 'alternate')) found.add('error', `${name} has neither <content> nor a link to a page.`, e.start);
    for (const t of [first(e, 'atom:title'), first(e, 'atom:summary'), content]) {
      if (!t) continue;
      const type = t.attributes.type ?? 'text';
      if (type === 'xhtml' && !t.children.some((c) => isNode(c) && /(^|:)div$/.test(c.name))) found.add('error', `A text of type xhtml in ${name} needs a <div> around it.`, t.start);
      if ((type === 'text' || type === 'html') && t.children.some(isNode))
        found.add('error', `<${t.name.replace('atom:', '')}> of ${name} is of type ${type}, but has tags in it. Escape them, or use type="xhtml".`, t.start);
      if (type === 'text' && /<\/?[a-z][^>]*>/i.test(textOf(t)))
        found.add('warning', `<${t.name.replace('atom:', '')}> of ${name} has HTML, but its type is text: readers show the tags. Write type="html".`, t.start);
      if (type === 'html') html(found, t, `The text of ${name}`);
    }
  }
  return { kind: 'atom', version: old ? 'Atom 0.3' : 'Atom 1.0', findings: found.list, items: entries.length, podcast: false };
}

function json(found: Findings, text: string): Report {
  let value: Record<string, unknown>;
  const none: Report = { kind: 'json', version: 'JSON Feed', findings: found.list, items: 0, podcast: false };
  try {
    value = JSON.parse(text) as Record<string, unknown>;
  } catch (error) {
    const at = /position (\d+)/.exec((error as Error).message);
    found.add('error', `This is not valid JSON: ${(error as Error).message}`, Number(at?.[1] ?? 0));
    return none;
  }
  const where = (needle: string) => Math.max(0, text.indexOf(needle));
  const version = typeof value.version === 'string' ? value.version : '';
  if (!/^https:\/\/jsonfeed\.org\/version\/1(\.1)?$/.test(version)) found.add('error', '“version” has to be "https://jsonfeed.org/version/1.1".', where('"version"'));
  if (typeof value.title !== 'string' || !value.title) found.add('error', 'The feed has no “title”.');
  if (!value.feed_url) found.add('note', 'The feed does not say its own address (“feed_url”).');
  if (value.author && !value.authors) found.add('note', '“author” is from version 1. Version 1.1 has a list, “authors”.', where('"author"'));
  if (!Array.isArray(value.items)) {
    found.add('error', 'The feed has no list of “items”.');
    return none;
  }
  const seen = new Set<string>();
  for (const [n, raw] of value.items.entries()) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const name = typeof item.title === 'string' && item.title ? `“${item.title.slice(0, 50)}”` : `item ${n + 1}`;
    if (item.id === undefined || item.id === '') found.add('error', `${name} has no “id”.`);
    else {
      if (typeof item.id !== 'string') found.add('warning', `The “id” of ${name} is not in quotes.`, where(`"id": ${String(item.id)}`));
      if (seen.has(String(item.id))) found.add('error', `Two items have the same “id”: ${String(item.id)}.`, where(String(item.id)));
      seen.add(String(item.id));
    }
    if (!item.content_html && !item.content_text) found.add('error', `${name} has neither “content_html” nor “content_text”.`, where(`"${String(item.id)}"`));
    for (const key of ['date_published', 'date_modified'])
      if (item[key] !== undefined && !(typeof item[key] === 'string' && RFC3339.test(item[key])))
        found.add('error', `“${key}” of ${name} is not a date such as 2026-12-25T10:30:00+05:30.`, where(String(item[key])));
    for (const key of ['url', 'external_url', 'image', 'banner_image'])
      if (typeof item[key] === 'string' && item[key] && !full(item[key])) found.add('error', `“${key}” of ${name} is not a whole address.`, where(item[key]));
    for (const a of Array.isArray(item.attachments) ? (item.attachments as Record<string, unknown>[]) : [])
      if (!a.url || !a.mime_type) found.add('error', `An attachment of ${name} needs “url” and “mime_type”.`);
  }
  if (!value.items.length) found.add('warning', 'The feed has no items.');
  return { ...none, version: version.endsWith('1') && !version.endsWith('1.1') ? 'JSON Feed 1' : 'JSON Feed 1.1', items: value.items.length };
}

interface Options {
  now: number;
  /** Where it was read from. */
  url?: string;
}

export function checkFeed(source: string, options: { now?: number; url?: string; type?: string } = {}): Report {
  const own: Options = { now: options.now ?? Date.now(), url: options.url };
  const found = new Findings(source);
  const text = source.replace(/^\ufeff/, '');
  if (options.type) {
    const kind = options.type.split(';')[0].trim().toLowerCase();
    if (/^text\/(html|plain)$/.test(kind))
      found.add('warning', `The server says this is “${kind}”. Browsers and some readers then do not see a feed; application/rss+xml or application/xml is right.`);
  }
  if (text.trimStart().startsWith('{')) return sorted(json(found, source));
  const lead = /^\s+/.exec(text);
  if (lead && /^\s+<\?xml/.test(text)) found.add('error', 'There is empty space before <?xml …?>. The declaration has to be the very first thing.', 0);
  try {
    readXml(text);
  } catch (error) {
    const at =
      error instanceof ToolError && error.line
        ? text
            .split('\n')
            .slice(0, error.line - 1)
            .join('\n').length +
          (error.line > 1 ? 1 : 0) +
          (error.column ?? 1) -
          1
        : 0;
    found.add('error', `The XML is not well-formed: ${(error as Error).message} Strict readers stop here.`, at);
  }
  // The reader above is lenient with these; strict readers are not.
  const bare = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, (t) => ' '.repeat(t.length));
  const declared = new Set([...bare.matchAll(/<!ENTITY\s+(\S+)/g)].map((m) => m[1]));
  for (const m of bare.matchAll(/&(?:([a-zA-Z_:][\w:.-]*);|#\d+;|#x[\da-fA-F]+;)?/g)) {
    if (m[0] === '&') found.add('error', 'An “&” stands alone. Write &amp; for it. Strict readers stop here.', m.index);
    else if (m[1] && !['amp', 'lt', 'gt', 'quot', 'apos'].includes(m[1]) && !declared.has(m[1]))
      found.add('error', `XML does not know &${m[1]};. Write the character itself. Strict readers stop here.`, m.index);
  }
  const root = readTree(text);
  if (!root) {
    found.add('error', 'There is no XML in it.');
    return { kind: 'unknown', version: '', findings: found.list, items: 0, podcast: false };
  }
  if (root.name === 'rss' || root.name === 'rdf:RDF' || root.name === 'channel') return sorted(rss(found, root, own));
  if (root.name === 'atom:feed') return sorted(atom(found, root, own));
  if (root.name === 'feed') {
    found.add('error', 'The feed says no namespace. Write <feed xmlns="http://www.w3.org/2005/Atom">.', root.start);
    return { kind: 'unknown', version: '', findings: found.list, items: 0, podcast: false };
  }
  found.add('error', /^html$/i.test(root.name) ? 'This is a web page, not a feed.' : `This is not a feed: its root element is <${root.name}>.`, root.start);
  return { kind: 'unknown', version: '', findings: found.list, items: 0, podcast: false };
}

const RANK: Record<Level, number> = { error: 0, warning: 1, note: 2 };
const sorted = (r: Report): Report => ({ ...r, findings: [...r.findings].sort((a, b) => RANK[a.level] - RANK[b.level] || a.offset - b.offset) });
