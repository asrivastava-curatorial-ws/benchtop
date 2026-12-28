/** What a feed holds, however it was written: the same shape as the Benchtop server's (src-tauri/src/hub/feeds.rs). */

export interface Enclosure {
  url: string;
  kind: string;
  length: number;
}

export interface Item {
  id: string;
  title: string;
  link: string;
  /** Milliseconds since 1970. */
  date: number | null;
  author: string;
  summary: string;
  /** HTML. */
  content: string;
  categories: string[];
  enclosures: Enclosure[];
  image: string;
  source: string;
  sourceUrl: string;
}

export interface Feed {
  title: string;
  link: string;
  description: string;
  image: string;
  items: Item[];
}

export type FeedKind = 'rss' | 'atom' | 'json' | 'rdf';

export const emptyItem = (more: Partial<Item> = {}): Item => ({
  id: '',
  title: '',
  link: '',
  date: null,
  author: '',
  summary: '',
  content: '',
  categories: [],
  enclosures: [],
  image: '',
  source: '',
  sourceUrl: '',
  ...more,
});

export interface PageRules {
  /** Finds the items; the others are looked for inside one. */
  item: string;
  title: string;
  link: string;
  date: string;
  summary: string;
  image: string;
  /** Instead of items: a new item whenever the text of `item` (or of the whole page) changes. */
  watch?: boolean;
}

export interface Source {
  url: string;
  name: string;
  page: PageRules | null;
}

export interface Rule {
  action: 'keep' | 'drop' | 'replace';
  field: 'any' | 'title' | 'text' | 'author' | 'category' | 'link' | 'source';
  how: 'contains' | 'word' | 'is' | 'starts' | 'regex';
  value: string;
  with: string;
  case: boolean;
}

/** A feed the server makes. */
export interface Recipe {
  slug: string;
  title: string;
  description: string;
  home: string;
  kind: 'mix' | 'written';
  sources: Source[];
  rules: Rule[];
  limit: number;
  every: number;
  dedupe: boolean;
  label: boolean;
  days: number;
  listed: boolean;
}

export const newRecipe = (more: Partial<Recipe> = {}): Recipe => ({
  slug: '',
  title: '',
  description: '',
  home: '',
  kind: 'mix',
  sources: [],
  rules: [],
  limit: 100,
  every: 30,
  dedupe: true,
  label: false,
  days: 0,
  listed: true,
  ...more,
});

export interface Built {
  feed: Feed;
  at: number;
  problems: string[];
}

export const newRule = (more: Partial<Rule> = {}): Rule => ({ action: 'keep', field: 'any', how: 'contains', value: '', with: '', case: false, ...more });

/** A name for addresses: small letters, digits and hyphens. */
export function slugOf(title: string, taken: readonly string[] = []): string {
  const plain =
    title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/, '') || 'feed';
  let slug = plain;
  for (let n = 2; taken.includes(slug); n++) slug = `${plain}-${n}`;
  return slug;
}
