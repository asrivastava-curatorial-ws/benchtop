/**
 * The OpenWeb Directory library: links kept in memory (with a key index for duplicates) and
 * saved to IndexedDB a record at a time.  Every change returns what to write, so the store
 * never rewrites the whole library.  Ported from src/db.rs (which uses SQLite).
 */
import { DEFAULT_CATEGORY, DEFAULT_SECTION, type Link, type NewLink, nowSeconds, type Scope, scopeIsEmpty, tidy, urlKey } from './model';

export interface ImportReport {
  read: number;
  added: number;
  updated: number;
  skippedDuplicates: number;
  invalid: number;
}

export const emptyReport = (): ImportReport => ({ read: 0, added: 0, updated: 0, skippedDuplicates: 0, invalid: 0 });

/** What a change wrote: links to store and ids to remove (and whether the descriptions changed). */
export interface Changes {
  readonly put: Link[];
  readonly removed: number[];
  readonly descriptions?: boolean;
}

export interface CategoryInfo {
  readonly name: string;
  readonly description: string;
  readonly count: number;
  readonly sections: number;
}

export interface SectionInfo {
  readonly name: string;
  readonly count: number;
}

export interface Query {
  readonly category?: string | null;
  readonly section?: string | null;
  readonly q?: string;
  readonly offset?: number;
  readonly limit?: number;
}

export interface Stats {
  readonly links: number;
  readonly categories: number;
  readonly sections: number;
  readonly broken: number;
}

const SEP = String.fromCharCode(31);
const byName = (a: string, b: string) => {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};
const sectionKey = (category: string, section: string) => `${category}${SEP}${section}`;

export class Library {
  private readonly links = new Map<number, Link>();
  private readonly keys = new Map<string, number>();
  /** Lower-case text each link is searched in. */
  private readonly hay = new Map<number, string>();
  readonly descriptions = new Map<string, string>();
  private nextId = 1;
  /** Bumped on every change, for views that cache what they computed. */
  version = 0;

  constructor(links: readonly Link[] = [], descriptions: Iterable<readonly [string, string]> = []) {
    for (const l of links) this.index(l);
    for (const [k, v] of descriptions) this.descriptions.set(k, v);
  }

  get size(): number {
    return this.links.size;
  }

  private index(l: Link): void {
    const old = this.links.get(l.id);
    if (old && this.keys.get(old.key) === old.id) this.keys.delete(old.key);
    this.links.set(l.id, l);
    this.keys.set(l.key, l.id);
    this.hay.set(l.id, [l.title, l.description, l.url, l.section, l.category, l.tags.join(SEP)].join(SEP).toLowerCase());
    if (l.id >= this.nextId) this.nextId = l.id + 1;
  }

  private drop(id: number): void {
    const old = this.links.get(id);
    if (!old) return;
    this.links.delete(id);
    this.hay.delete(id);
    if (this.keys.get(old.key) === id) this.keys.delete(old.key);
  }

  get(id: number): Link | undefined {
    return this.links.get(id);
  }

  /** Adds links (tidied with the default category and section); `update` changes links that are already there. */
  insertMany(incoming: readonly NewLink[], update: boolean, report: ImportReport, defaultCategory = DEFAULT_CATEGORY, defaultSection = DEFAULT_SECTION): Changes {
    const put: Link[] = [];
    const now = nowSeconds();
    for (const raw of incoming) {
      report.read += 1;
      const l = tidy(raw, defaultCategory, defaultSection);
      const parsed = urlKey(l.url);
      if (!parsed) {
        report.invalid += 1;
        continue;
      }
      const existing = this.keys.get(parsed.key);
      if (existing !== undefined) {
        if (!update) {
          report.skippedDuplicates += 1;
          continue;
        }
        const old = this.links.get(existing) as Link;
        const next: Link = {
          ...old,
          category: l.category,
          section: l.section,
          title: l.title || old.title,
          description: l.description || old.description,
          tags: l.tags.length ? l.tags : old.tags,
          broken: l.broken,
        };
        this.index(next);
        put.push(next);
        report.updated += 1;
        continue;
      }
      const link: Link = {
        id: this.nextId++,
        url: parsed.clean,
        key: parsed.key,
        title: l.title,
        description: l.description,
        category: l.category,
        section: l.section,
        tags: l.tags,
        broken: l.broken,
        addedAt: now,
      };
      this.index(link);
      put.push(link);
      report.added += 1;
    }
    if (put.length) this.version++;
    return { put, removed: [] };
  }

  /** Category descriptions from an import (only filled where a category has none yet unless `replace`). */
  setDescriptions(items: readonly (readonly [string, string])[], replace = true): Changes {
    let changed = false;
    for (const [name, description] of items) {
      if (!replace && this.descriptions.get(name)) continue;
      if (this.descriptions.get(name) !== description) {
        this.descriptions.set(name, description);
        changed = true;
      }
    }
    if (changed) this.version++;
    return { put: [], removed: [], descriptions: changed };
  }

  /** Adds one link; null when the address is not usable, or the existing link when it is a duplicate. */
  add(fields: NewLink): { readonly link: Link | null; readonly duplicate: Link | null; readonly changes: Changes } {
    const parsed = urlKey(fields.url);
    if (!parsed) return { link: null, duplicate: null, changes: { put: [], removed: [] } };
    const existing = this.keys.get(parsed.key);
    if (existing !== undefined) return { link: null, duplicate: this.links.get(existing) ?? null, changes: { put: [], removed: [] } };
    const changes = this.insertMany([fields], false, emptyReport());
    return { link: changes.put[0] ?? null, duplicate: null, changes };
  }

  /** Edits a link; fails when the new address is unusable or belongs to another link. */
  update(id: number, fields: NewLink): { readonly link: Link | null; readonly error?: string; readonly changes: Changes } {
    const old = this.links.get(id);
    if (!old) return { link: null, error: 'That link is no longer in the library.', changes: { put: [], removed: [] } };
    const l = tidy(fields);
    const parsed = urlKey(l.url);
    if (!parsed) return { link: null, error: 'That is not a web address OpenWeb Directory can keep.', changes: { put: [], removed: [] } };
    const other = this.keys.get(parsed.key);
    if (other !== undefined && other !== id) return { link: null, error: 'Another link already has this address.', changes: { put: [], removed: [] } };
    const next: Link = { ...old, url: parsed.clean, key: parsed.key, title: l.title, description: l.description, category: l.category, section: l.section, tags: l.tags, broken: l.broken };
    this.index(next);
    this.version++;
    return { link: next, changes: { put: [next], removed: [] } };
  }

  private all(): Link[] {
    return [...this.links.values()];
  }

  categories(): CategoryInfo[] {
    const counts = new Map<string, { count: number; sections: Set<string> }>();
    for (const l of this.links.values()) {
      let c = counts.get(l.category);
      if (!c) {
        c = { count: 0, sections: new Set() };
        counts.set(l.category, c);
      }
      c.count++;
      c.sections.add(l.section);
    }
    return [...counts].map(([name, c]) => ({ name, description: this.descriptions.get(name) ?? '', count: c.count, sections: c.sections.size })).sort((a, b) => byName(a.name, b.name));
  }

  /** The sections of a category, in the order they were first added. */
  sections(category: string): SectionInfo[] {
    const found = new Map<string, { count: number; first: number }>();
    for (const l of this.links.values()) {
      if (l.category !== category) continue;
      const s = found.get(l.section);
      if (s) {
        s.count++;
        s.first = Math.min(s.first, l.id);
      } else found.set(l.section, { count: 1, first: l.id });
    }
    return [...found].sort((a, b) => a[1].first - b[1].first).map(([name, s]) => ({ name, count: s.count }));
  }

  /** Links matching a category/section filter and every word searched for; a page of them and the total. */
  query(q: Query): { readonly links: Link[]; readonly total: number } {
    const words = (q.q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const found: Link[] = [];
    for (const l of this.links.values()) {
      if (q.category != null && l.category !== q.category) continue;
      if (q.section != null && l.section !== q.section) continue;
      if (words.length) {
        const text = this.hay.get(l.id) ?? '';
        if (!words.every((w) => text.includes(w))) continue;
      }
      found.push(l);
    }
    found.sort((a, b) => byName(a.category, b.category) || a.id - b.id);
    const limit = q.limit && q.limit > 0 ? Math.min(q.limit, 5000) : 200;
    const offset = Math.max(0, q.offset ?? 0);
    return { links: found.slice(offset, offset + limit), total: found.length };
  }

  private inScope(s: Scope): (l: Link) => boolean {
    if (s.all) return () => true;
    const categories = new Set(s.categories ?? []);
    const sections = new Set((s.sections ?? []).map(([c, x]) => sectionKey(c, x)));
    const ids = new Set(s.ids ?? []);
    return (l) => categories.has(l.category) || sections.has(sectionKey(l.category, l.section)) || ids.has(l.id);
  }

  /** Every link in the scope: by category, then sections in the order they were first added, then as added. */
  select(s: Scope): Link[] {
    if (scopeIsEmpty(s)) return [];
    const test = this.inScope(s);
    const chosen = this.all().filter(test);
    const firstOfSection = new Map<string, number>();
    for (const l of this.links.values()) {
      const k = sectionKey(l.category, l.section);
      const first = firstOfSection.get(k);
      if (first === undefined || l.id < first) firstOfSection.set(k, l.id);
    }
    return chosen.sort(
      (a, b) => byName(a.category, b.category) || (firstOfSection.get(sectionKey(a.category, a.section)) ?? 0) - (firstOfSection.get(sectionKey(b.category, b.section)) ?? 0) || a.id - b.id,
    );
  }

  count(s: Scope): number {
    if (scopeIsEmpty(s)) return 0;
    const test = this.inScope(s);
    let n = 0;
    for (const l of this.links.values()) if (test(l)) n++;
    return n;
  }

  /** Removes every link in the scope (and the descriptions of categories left empty). */
  delete(s: Scope): Changes & { readonly count: number } {
    if (scopeIsEmpty(s)) return { put: [], removed: [], count: 0 };
    const test = this.inScope(s);
    const removed = this.all()
      .filter(test)
      .map((l) => l.id);
    for (const id of removed) this.drop(id);
    const left = new Set([...this.links.values()].map((l) => l.category));
    let descriptions = false;
    for (const name of [...this.descriptions.keys()]) {
      if (!left.has(name)) {
        this.descriptions.delete(name);
        descriptions = true;
      }
    }
    if (removed.length || descriptions) this.version++;
    return { put: [], removed, descriptions, count: removed.length };
  }

  private rewrite(test: (l: Link) => boolean, change: (l: Link) => Link): Link[] {
    const put: Link[] = [];
    for (const l of this.all()) {
      if (!test(l)) continue;
      const next = change(l);
      this.index(next);
      put.push(next);
    }
    if (put.length) this.version++;
    return put;
  }

  /** Moves the links in a scope to another category and section. */
  moveTo(s: Scope, category: string, section: string): Changes {
    const c = category.trim() || DEFAULT_CATEGORY;
    const x = section.trim() || DEFAULT_SECTION;
    if (scopeIsEmpty(s)) return { put: [], removed: [] };
    return { put: this.rewrite(this.inScope(s), (l) => ({ ...l, category: c, section: x })), removed: [] };
  }

  renameSection(category: string, from: string, toCategory: string, to: string): Changes {
    const c = toCategory.trim() || category;
    const x = to.trim() || DEFAULT_SECTION;
    return {
      put: this.rewrite(
        (l) => l.category === category && l.section === from,
        (l) => ({ ...l, category: c, section: x }),
      ),
      removed: [],
    };
  }

  renameCategory(from: string, to: string): Changes {
    const name = to.trim();
    if (!name || name === from) return { put: [], removed: [] };
    const put = this.rewrite(
      (l) => l.category === from,
      (l) => ({ ...l, category: name }),
    );
    const description = this.descriptions.get(from);
    let descriptions = false;
    if (description !== undefined) {
      this.descriptions.delete(from);
      if (!this.descriptions.has(name)) this.descriptions.set(name, description);
      descriptions = true;
    }
    return { put, removed: [], descriptions };
  }

  stats(): Stats {
    const categories = new Set<string>();
    const sections = new Set<string>();
    let broken = 0;
    for (const l of this.links.values()) {
      categories.add(l.category);
      sections.add(sectionKey(l.category, l.section));
      if (l.broken) broken++;
    }
    return { links: this.links.size, categories: categories.size, sections: sections.size, broken };
  }

  /** Every link, oldest first (for saving the whole library). */
  list(): Link[] {
    return this.all().sort((a, b) => a.id - b.id);
  }
}

/* --------------------------------------------------------------- storage -- */

const DB = 'benchtop-openweb';

/** Where a library is kept; IndexedDB in the app, memory in tests and private windows. */
export interface LibraryStore {
  load(): Promise<{ links: Link[]; descriptions: [string, string][] }>;
  save(changes: Changes, library: Library): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryStore implements LibraryStore {
  links = new Map<number, Link>();
  descriptions: [string, string][] = [];
  async load() {
    return { links: [...this.links.values()], descriptions: [...this.descriptions] };
  }
  async save(changes: Changes, library: Library) {
    for (const l of changes.put) this.links.set(l.id, l);
    for (const id of changes.removed) this.links.delete(id);
    if (changes.descriptions) this.descriptions = [...library.descriptions];
  }
  async clear() {
    this.links.clear();
    this.descriptions = [];
  }
}

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('links')) db.createObjectStore('links', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return opening;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('The library could not be saved.'));
    tx.onabort = () => reject(tx.error ?? new Error('The library could not be saved.'));
  });

/** The library in IndexedDB (falls back to memory where IndexedDB is not available). */
export class IdbStore implements LibraryStore {
  private readonly fallback = new MemoryStore();
  async load() {
    const db = await openDb();
    if (!db) return this.fallback.load();
    const tx = db.transaction(['links', 'meta'], 'readonly');
    const links = tx.objectStore('links').getAll();
    const meta = tx.objectStore('meta').get('descriptions');
    await done(tx);
    return { links: (links.result as Link[]) ?? [], descriptions: (meta.result as [string, string][] | undefined) ?? [] };
  }
  async save(changes: Changes, library: Library) {
    const db = await openDb();
    if (!db) return this.fallback.save(changes, library);
    if (!changes.put.length && !changes.removed.length && !changes.descriptions) return;
    const tx = db.transaction(['links', 'meta'], 'readwrite');
    const links = tx.objectStore('links');
    for (const l of changes.put) links.put(l);
    for (const id of changes.removed) links.delete(id);
    if (changes.descriptions) tx.objectStore('meta').put([...library.descriptions], 'descriptions');
    await done(tx);
  }
  async clear() {
    const db = await openDb();
    if (!db) return this.fallback.clear();
    const tx = db.transaction(['links', 'meta'], 'readwrite');
    tx.objectStore('links').clear();
    tx.objectStore('meta').clear();
    await done(tx);
  }
}
