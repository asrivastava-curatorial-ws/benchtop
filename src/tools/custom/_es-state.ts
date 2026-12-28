/** Ebook Studio's shelf, and the book that is open: its files, its history, the reader's place and marks. */
import { type Book, bookOf, itemAt, newMeta, packEpub, pagesOf, plainText } from '../../lib/ebook/book';
import { checked, type Remark } from '../../lib/ebook/check';
import { toBook } from '../../lib/ebook/convert';
import type { Shelved } from '../../lib/ebook/out';
import { loadDocument, saveDocument, uid } from '../../lib/kv-store';

export interface Listed {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly series: string;
  readonly number: string;
  readonly language: string;
  readonly subjects: readonly string[];
  /** A small picture as a data address. */
  readonly cover: string;
  readonly added: number;
  readonly opened: number;
  readonly changed: number;
  /** How far it has been read, 0 to 1. */
  readonly read: number;
  readonly words: number;
  readonly fixed: boolean;
}
export type Colour = 'yellow' | 'green' | 'blue' | 'pink';
export interface Highlight {
  readonly id: string;
  /** The page of the book, and the characters in it. */
  readonly path: string;
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly colour: Colour;
  readonly note: string;
  readonly at: number;
}
export interface Bookmark {
  readonly path: string;
  readonly offset: number;
  readonly text: string;
  readonly at: number;
}
export interface Reading {
  readonly path: string;
  readonly offset: number;
  readonly part: number;
  readonly marks: readonly Highlight[];
  readonly places: readonly Bookmark[];
}
interface Step {
  book: Book;
  name: string;
  at: string;
}
const LIST = 'ebook-studio:shelf';
const bookKey = (id: string) => `ebook-studio:book:${id}`;
const readKey = (id: string) => `ebook-studio:reading:${id}`;
export const listBooks = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string');
const NOTHING: Reading = { path: '', offset: 0, part: 0, marks: [], places: [] };

async function small(book: Book): Promise<string> {
  const i = itemAt(book, book.cover);
  if (!i) return '';
  try {
    const url = URL.createObjectURL(new Blob([(i.text ?? i.data ?? '') as BlobPart], { type: i.type }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const s = Math.min(1, 260 / Math.max(1, img.naturalWidth), 400 / Math.max(1, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.naturalWidth || 260) * s));
      c.height = Math.max(1, Math.round((img.naturalHeight || 390) * s));
      const g = c.getContext('2d');
      if (!g) return '';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.82);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Not a picture this web view can draw.
    return '';
  }
}

export class Desk {
  /** Lengths of the pages in characters, for how far one is. */
  private lengths: { book: Book; list: Map<string, number>; all: number } | null = null;
  /** The file that is open in the editor. */
  at = '';
  reading: Reading;
  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private timer = 0;
  private asked = false;
  private closed = false;
  private found: { book: Book; list: Remark[] } | null = null;
  private saved: Book | null;

  private constructor(
    readonly id: string,
    public book: Book,
    reading: Reading,
    fresh: boolean,
  ) {
    this.reading = reading;
    this.saved = fresh ? null : book;
    this.at = pagesOf(book)[0]?.id ?? '';
  }
  static async open(id: string): Promise<Desk | null> {
    const book = await loadDocument<Book>(bookKey(id));
    if (!book?.items || !book.meta) return null;
    const reading = (await loadDocument<Reading>(readKey(id))) ?? NOTHING;
    return new Desk(id, book, { ...NOTHING, ...reading }, false);
  }
  static async add(book: Book): Promise<Desk> {
    const d = new Desk(uid(), book, NOTHING, true);
    await d.keep();
    return d;
  }
  static async bring(name: string, bytes: Uint8Array): Promise<Desk> {
    return Desk.add(await toBook(name, bytes));
  }
  static async fresh(title: string, author: string, language: string): Promise<Desk> {
    const meta = newMeta({ title, language, people: author ? [{ name: author, role: 'aut', fileAs: '' }] : [] });
    return Desk.add(bookOf(meta, [{ title: 'Chapter 1', body: '<h1>Chapter 1</h1>\n<p>Begin here.</p>' }]));
  }
  static async remove(ids: ReadonlySet<string>): Promise<void> {
    for (const id of ids) {
      await saveDocument(bookKey(id), null);
      await saveDocument(readKey(id), null);
    }
    await saveDocument(
      LIST,
      (await listBooks()).filter((x) => !ids.has(x.id)),
    );
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    await this.keep();
    this.listeners.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  tell(): void {
    if (this.asked) return;
    this.asked = true;
    queueMicrotask(() => {
      this.asked = false;
      for (const f of this.listeners) f();
    });
  }
  async keep(): Promise<void> {
    const { book } = this;
    const list = await listBooks();
    const was = list.find((x) => x.id === this.id);
    const own: Listed = {
      id: this.id,
      title: book.meta.title,
      authors: book.meta.people.filter((p) => p.role === 'aut').map((p) => p.name),
      series: book.meta.series,
      number: book.meta.number,
      language: book.meta.language,
      subjects: book.meta.subjects,
      cover: was && this.saved && itemAt(this.saved, this.saved.cover) === itemAt(book, book.cover) ? was.cover : await small(book),
      added: was?.added ?? Date.now(),
      opened: Date.now(),
      changed: this.saved === book && was ? was.changed : Date.now(),
      read: this.part,
      words: was && this.saved === book ? was.words : Math.round([...this.sizes.list.values()].reduce((a, b) => a + b, 0) / 5.7),
      fixed: book.fixed,
    };
    if (this.saved !== book) {
      await saveDocument(bookKey(this.id), book);
      this.saved = book;
    }
    await saveDocument(readKey(this.id), this.reading);
    await saveDocument(LIST, [own, ...list.filter((x) => x.id !== own.id)]);
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 900);
  }

  /* -------------------------------------------------------------------- history -- */

  edit(name: string, change: (b: Book) => Book, key = ''): void {
    const next = change(this.book);
    if (next === this.book) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ book: this.book, name, at: this.at });
      if (this.past.length > 200) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  private take(b: Book): void {
    this.book = b;
    if (!b.items.some((i) => i.id === this.at)) this.at = pagesOf(b)[0]?.id ?? '';
    this.keepSoon();
    this.tell();
  }
  get undoName(): string {
    return this.past[this.past.length - 1]?.name ?? '';
  }
  get redoName(): string {
    return this.future[this.future.length - 1]?.name ?? '';
  }
  private step(from: Step[], to: Step[]): void {
    const s = from.pop();
    if (!s) return;
    to.push({ book: this.book, name: s.name, at: this.at });
    this.lastKey = '';
    this.at = s.at;
    this.take(s.book);
  }
  undo = (): void => this.step(this.past, this.future);
  redo = (): void => this.step(this.future, this.past);
  /** The next change is a step of its own. */
  pause(): void {
    this.lastKey = '';
  }

  /* -------------------------------------------------------------------- reading -- */

  get sizes(): { list: Map<string, number>; all: number } {
    if (this.lengths?.book !== this.book) {
      const list = new Map(pagesOf(this.book).map((p) => [p.path, Math.max(1, plainText(p.text ?? '').length)]));
      this.lengths = { book: this.book, list, all: [...list.values()].reduce((a, b) => a + b, 0) || 1 };
    }
    return this.lengths;
  }
  /** How far the place in a page is into the whole book. */
  partOf(path: string, inside: number): number {
    let n = 0;
    for (const [p, long] of this.sizes.list) {
      if (p === path) return Math.min(1, (n + long * inside) / this.sizes.all);
      n += long;
    }
    return 0;
  }
  get part(): number {
    return this.reading.path ? this.reading.part : 0;
  }
  moved(path: string, offset: number, inside: number): void {
    if (this.reading.path === path && this.reading.offset === offset) return;
    this.reading = { ...this.reading, path, offset, part: this.partOf(path, inside) };
    this.keepSoon();
    this.tell();
  }
  mark(m: Highlight | null, id = m?.id ?? ''): void {
    const marks = this.reading.marks.filter((x) => x.id !== id);
    this.reading = { ...this.reading, marks: m ? [...marks, m] : marks };
    this.keepSoon();
    this.tell();
  }
  bookmark(b: Bookmark): void {
    const same = this.reading.places.find((x) => x.path === b.path && Math.abs(x.offset - b.offset) < 40);
    this.reading = { ...this.reading, places: same ? this.reading.places.filter((x) => x !== same) : [...this.reading.places, b] };
    this.keepSoon();
    this.tell();
  }

  get remarks(): Remark[] {
    if (this.found?.book !== this.book) this.found = { book: this.book, list: checked(this.book) };
    return this.found.list;
  }
}

/** A book as it lies beside a catalogue on the network. */
export async function forShelf(l: Listed): Promise<{ about: Shelved; files: { path: string; data: Uint8Array }[] } | null> {
  const book = await loadDocument<Book>(bookKey(l.id));
  if (!book) return null;
  const data = packEpub(book);
  const name = `${
    [l.authors[0], l.title]
      .filter(Boolean)
      .join(' - ')
      .replace(/[^\p{L}\p{M}\p{N} ,()-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90) || 'Book'
  } ${l.id.slice(-4)}`;
  const files = [{ path: `${name}.epub`, data }];
  let cover = '';
  if (l.cover) {
    cover = `${name}.jpg`;
    files.push({ path: cover, data: Uint8Array.from(atob(l.cover.split(',')[1]), (c) => c.charCodeAt(0)) });
  }
  return {
    about: {
      id: book.meta.id || `urn:benchtop:${l.id}`,
      title: l.title,
      authors: l.authors,
      language: l.language,
      description: book.meta.description,
      subjects: l.subjects,
      series: l.series,
      number: l.number,
      changed: l.changed,
      bytes: data.length,
      file: `${name}.epub`,
      cover,
      coverType: 'image/jpeg',
    },
    files,
  };
}
