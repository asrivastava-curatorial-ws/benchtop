/** The reader: subscriptions, what has arrived, and what the person did with it. Nothing here touches the network or the screen. */
import { loadDocument, saveDocument } from '../kv-store';
import type { Enclosure, Item, Rule } from './model';
import { parseFeed, plain } from './read';

export interface Subscription {
  id: string;
  url: string;
  /** What the person calls it; '' for the feed's own title. */
  name: string;
  title: string;
  home: string;
  folder: string;
  /** Minutes between updates; 0 for the usual. */
  every: number;
  /** Fetch the whole article from the page when one is opened. */
  whole: boolean;
  paused: boolean;
  etag: string;
  modified: string;
  /** When it was last read, and when it last had something new. */
  at: number;
  fresh: number;
  problem: string;
}

/** What the lists show. The text of an article is kept apart, by feed. */
export interface Head {
  id: string;
  feed: string;
  title: string;
  link: string;
  author: string;
  date: number;
  /** The first words. */
  lead: string;
  image: string;
  categories: string[];
  /** Whether a sound or film comes with it. */
  media: '' | 'audio' | 'video' | 'file';
  read: boolean;
  star: boolean;
  tags: string[];
}

export interface Text {
  content: string;
  summary: string;
  enclosures: Enclosure[];
  /** The whole article taken from the page, once it was asked for. */
  whole?: string;
  note?: string;
}

/** What happens by itself to what arrives. */
export interface Filter {
  id: string;
  /** '' for every feed. */
  feed: string;
  folder: string;
  field: Rule['field'];
  how: Rule['how'];
  value: string;
  act: 'read' | 'star' | 'drop' | 'tag';
  tag: string;
}

export interface Saved {
  id: string;
  name: string;
  query: string;
}

export interface Library {
  feeds: Subscription[];
  filters: Filter[];
  saved: Saved[];
  /** Ids that arrived before and are gone, so they do not come back as new. */
  gone: Record<string, string[]>;
  every: number;
  /** Articles kept for each feed, besides starred ones. */
  keep: number;
  pictures: boolean;
}

export const newLibrary = (): Library => ({ feeds: [], filters: [], saved: [], gone: {}, every: 30, keep: 300, pictures: true });

export const newSubscription = (more: Partial<Subscription> & Pick<Subscription, 'id' | 'url'>): Subscription => ({
  name: '',
  title: '',
  home: '',
  folder: '',
  every: 0,
  whole: false,
  paused: false,
  etag: '',
  modified: '',
  at: 0,
  fresh: 0,
  problem: '',
  ...more,
});

export const nameOf = (f: Subscription | undefined): string => (f ? f.name || f.title || f.url.replace(/^https?:\/\/(www\.)?/, '') : '');

const mediaOf = (list: readonly Enclosure[]): Head['media'] => {
  const kind = (e: Enclosure) =>
    /^audio\//.test(e.kind) || /\.(mp3|m4a|ogg|opus|wav|aac)(\?|$)/i.test(e.url) ? 'audio' : /^video\//.test(e.kind) || /\.(mp4|webm|mkv|mov)(\?|$)/i.test(e.url) ? 'video' : 'file';
  const kinds = list.filter((e) => !e.kind.startsWith('image/')).map(kind);
  return kinds.find((k) => k !== 'file') ?? kinds[0] ?? '';
};

export function headOf(item: Item, feed: string, now: number): Head {
  const lead = plain(item.summary || item.content);
  return {
    id: item.id,
    feed,
    title: item.title,
    link: item.link,
    author: item.author,
    date: Math.min(item.date ?? now, now + 86_400_000),
    lead: lead === item.title ? '' : [...lead].slice(0, 220).join(''),
    image: item.image,
    categories: item.categories.slice(0, 12),
    media: mediaOf(item.enclosures),
    read: false,
    star: false,
    tags: [],
  };
}

export function matches(rule: Pick<Rule, 'field' | 'how' | 'value'>, item: Pick<Item, 'title' | 'author' | 'link' | 'categories' | 'summary' | 'content'>): boolean {
  const value = rule.value.trim();
  if (!value) return false;
  const text = () => plain(`${item.summary} ${item.content}`);
  const fields =
    rule.field === 'title'
      ? [item.title]
      : rule.field === 'author'
        ? [item.author]
        : rule.field === 'link'
          ? [item.link]
          : rule.field === 'category'
            ? item.categories
            : rule.field === 'text'
              ? [text()]
              : [item.title, item.author, ...item.categories, text()];
  if (rule.how === 'regex') {
    try {
      const re = new RegExp(value, 'iu');
      return fields.some((f) => re.test(f));
    } catch {
      return false;
    }
  }
  const want = value.toLowerCase();
  if (rule.how === 'word') {
    const re = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${want.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}(?![\\p{L}\\p{N}\\p{M}])`, 'u');
    return fields.some((f) => re.test(f.toLowerCase()));
  }
  return fields.some((f) => {
    const t = f.toLowerCase();
    return rule.how === 'is' ? t === want : rule.how === 'starts' ? t.startsWith(want) : t.includes(want);
  });
}

export interface Arrived {
  heads: Head[];
  texts: Record<string, Text>;
  feed: Subscription;
  /** Ids that were dropped or have gone past the number kept. */
  gone: string[];
  added: number;
}

/** Puts what a feed holds now together with what is kept of it. */
export function arrive(library: Library, feed: Subscription, heads: readonly Head[], texts: Readonly<Record<string, Text>>, text: string, base: string, now: number): Arrived {
  const got = parseFeed(text, base);
  const own = new Map(heads.filter((h) => h.feed === feed.id).map((h) => [h.id, h]));
  const gone = new Set(library.gone[feed.id] ?? []);
  const words: Record<string, Text> = { ...texts };
  let added = 0;
  for (const item of got.items) {
    if (gone.has(item.id)) continue;
    const known = own.get(item.id);
    const next: Text = { ...(words[item.id] ?? {}), content: item.content, summary: item.summary, enclosures: item.enclosures };
    if (known) {
      const made = headOf(item, feed.id, now);
      own.set(item.id, { ...made, date: item.date === null ? known.date : made.date, read: known.read, star: known.star, tags: known.tags });
      words[item.id] = next;
      continue;
    }
    const head = headOf(item, feed.id, now);
    let drop = false;
    for (const f of library.filters) {
      if ((f.feed && f.feed !== feed.id) || (f.folder && f.folder !== feed.folder) || !matches(f, item)) continue;
      if (f.act === 'drop') drop = true;
      if (f.act === 'read') head.read = true;
      if (f.act === 'star') head.star = true;
      if (f.act === 'tag' && f.tag && !head.tags.includes(f.tag)) head.tags.push(f.tag);
    }
    if (drop) {
      gone.add(item.id);
      continue;
    }
    own.set(item.id, head);
    words[item.id] = next;
    added++;
  }
  // The oldest go when there are too many; what is starred or tagged stays.
  const now2 = new Set(got.items.map((i) => i.id));
  const list = [...own.values()].sort((a, b) => b.date - a.date);
  let left = library.keep;
  const kept = list.filter((h) => {
    if (h.star || h.tags.length) return true;
    if (left-- > 0) return true;
    // Remembered only while the feed still has it.
    if (now2.has(h.id)) gone.add(h.id);
    delete words[h.id];
    return false;
  });
  return {
    heads: kept,
    texts: words,
    feed: { ...feed, title: got.title || feed.title, home: got.link || feed.home, at: now, fresh: added ? now : feed.fresh, problem: '' },
    gone: [...gone].filter((id) => now2.has(id)),
    added,
  };
}

export const due = (library: Library, f: Subscription, now: number): boolean => !f.paused && now - f.at >= (f.every || library.every) * 60_000 - 5_000;

/** Which articles a list shows. */
export interface Choice {
  kind: 'all' | 'star' | 'today' | 'folder' | 'feed' | 'tag' | 'saved';
  id: string;
}

/**
 * What a person types in the search field: words that all have to be there, "a phrase", -without,
 * and author:, title:, feed:, tag:, is:unread, is:star, has:audio, after:2026-12-01.
 */
export function searchFor(query: string, feeds: ReadonlyMap<string, Subscription>): (h: Head) => boolean {
  const parts = [...query.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)].map((m) => ({ not: m[1] === '-', key: (m[2] ?? '').toLowerCase(), value: (m[3] ?? m[4] ?? '').toLowerCase() }));
  const tests = parts
    .filter((p) => p.value)
    .map((p) => {
      const has = (t: string) => t.toLowerCase().includes(p.value);
      const at = Date.parse(p.value);
      const test = (h: Head): boolean => {
        switch (p.key) {
          case 'author':
            return has(h.author);
          case 'title':
            return has(h.title);
          case 'feed':
            return has(nameOf(feeds.get(h.feed)));
          case 'tag':
            return [...h.tags, ...h.categories].some(has);
          case 'link':
            return has(h.link);
          case 'is':
            return p.value === 'unread' ? !h.read : p.value === 'read' ? h.read : /^star/.test(p.value) ? h.star : false;
          case 'has':
            return p.value === 'audio' || p.value === 'video'
              ? h.media === p.value
              : p.value === 'media' || p.value === 'file'
                ? h.media !== ''
                : /^(image|picture)$/.test(p.value)
                  ? h.image !== ''
                  : false;
          case 'after':
            return Number.isFinite(at) && h.date >= at;
          case 'before':
            return Number.isFinite(at) && h.date < at;
          case '':
            return has(h.title) || has(h.author) || has(h.lead) || h.categories.some(has) || h.tags.some(has);
          default:
            // "https:" and the like are words, not keys.
            return `${p.key}:${p.value}` !== ':' && [h.title, h.link, h.lead].some((t) => t.toLowerCase().includes(`${p.key}:${p.value}`));
        }
      };
      return p.not ? (h: Head) => !test(h) : test;
    });
  return (h) => tests.every((t) => t(h));
}

export function choose(library: Library, heads: readonly Head[], choice: Choice, options: { query?: string; unread?: boolean; oldest?: boolean; stay?: string } = {}): Head[] {
  const feeds = new Map(library.feeds.map((f) => [f.id, f]));
  const saved = choice.kind === 'saved' ? library.saved.find((s) => s.id === choice.id) : undefined;
  const inside = saved ? searchFor(saved.query, feeds) : null;
  const wanted = options.query?.trim() ? searchFor(options.query, feeds) : null;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const list = heads.filter((h) => {
    const feed = feeds.get(h.feed);
    if (!feed) return false;
    if (choice.kind === 'star' && !h.star) return false;
    if (choice.kind === 'today' && h.date < midnight.getTime()) return false;
    if (choice.kind === 'folder' && feed.folder !== choice.id) return false;
    if (choice.kind === 'feed' && h.feed !== choice.id) return false;
    if (choice.kind === 'tag' && !h.tags.includes(choice.id)) return false;
    if (inside && !inside(h)) return false;
    // The open article stays in the list after it was read.
    if (options.unread && h.read && `${h.feed} ${h.id}` !== options.stay) return false;
    return !wanted || wanted(h);
  });
  return list.sort((a, b) => (options.oldest ? a.date - b.date : b.date - a.date) || a.title.localeCompare(b.title));
}

export function unreadCounts(library: Library, heads: readonly Head[]): { all: number; star: number; today: number; feed: Map<string, number>; folder: Map<string, number> } {
  const feeds = new Map(library.feeds.map((f) => [f.id, f.folder]));
  const out = { all: 0, star: 0, today: 0, feed: new Map<string, number>(), folder: new Map<string, number>() };
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  for (const h of heads) {
    const folder = feeds.get(h.feed);
    if (folder === undefined) continue;
    if (h.star) out.star++;
    if (h.read) continue;
    out.all++;
    if (h.date >= midnight.getTime()) out.today++;
    out.feed.set(h.feed, (out.feed.get(h.feed) ?? 0) + 1);
    out.folder.set(folder, (out.folder.get(folder) ?? 0) + 1);
  }
  return out;
}

/* ------------------------------------------------------------------ keeping -- */

export const HEADS = 'rss-heads';
export const textKey = (feed: string): string => `rss-texts/${feed}`;
export const loadHeads = async (): Promise<Head[]> => (await loadDocument<Head[]>(HEADS)) ?? [];
export const saveHeads = (heads: readonly Head[]): Promise<void> => saveDocument(HEADS, heads);
export const loadTexts = async (feed: string): Promise<Record<string, Text>> => (await loadDocument<Record<string, Text>>(textKey(feed))) ?? {};
export const saveTexts = (feed: string, texts: Record<string, Text>): Promise<void> => saveDocument(textKey(feed), texts);

export function readLibrary(stored: unknown): Library | null {
  if (!stored || typeof stored !== 'object' || !Array.isArray((stored as Library).feeds)) return null;
  const s = stored as Library;
  return { ...newLibrary(), ...s, feeds: s.feeds.map((f) => newSubscription(f)) };
}
