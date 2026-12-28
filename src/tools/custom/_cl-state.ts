/** Collection Studio's collection at work: kept piece by piece, with its history and what is looked at. */
import { type Collection, type Item, itemById, matcher, newCollection, type Place, type Purpose, placesIn, search, sorted } from '../../lib/collection/model';
import { loadDocument, saveDocument } from '../../lib/kv-store';

export interface Listed {
  id: string;
  name: string;
  records: number;
  changed: number;
}
const LIST = 'collection-studio:list';
const EACH = 400;
const headKey = (id: string) => `collection-studio:${id}`;
const partKey = (id: string, n: number) => `collection-studio:${id}:${n}`;
export const photoKey = (id: string): string => `collection-studio:photo:${id}`;
export const listCollections = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);

export interface PhotoFile {
  bytes: Uint8Array;
  type: string;
}
const addresses = new Map<string, Promise<string>>();
export const loadPhoto = async (id: string): Promise<PhotoFile | null> => (await loadDocument<PhotoFile | null>(photoKey(id))) ?? null;
/** The address of a picture for the screen, made once. */
export function photoUrl(id: string): Promise<string> {
  let u = addresses.get(id);
  if (!u) {
    u = loadPhoto(id).then((p) => (p ? URL.createObjectURL(new Blob([p.bytes as BlobPart], { type: p.type })) : ''));
    addresses.set(id, u);
  }
  return u;
}
export async function keepPhoto(id: string, photo: PhotoFile): Promise<void> {
  await saveDocument(photoKey(id), photo);
  addresses.delete(id);
}
/** Pictures as they came can be very large: 2000 points are enough for a page and a screen. */
export async function readPhoto(file: Blob): Promise<PhotoFile> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 2000 / Math.max(image.width, image.height));
  if (k === 1 && file.size < 900_000 && /^image\/(jpeg|png|webp)$/.test(file.type)) return { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type };
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * k);
  canvas.height = Math.round(image.height * k);
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.86));
  if (!blob) throw new Error('This picture cannot be used.');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/jpeg' };
}

interface Step {
  c: Collection;
  name: string;
}
export interface View {
  columns: readonly string[];
  sort: string;
  down: boolean;
}
export class Desk {
  c: Collection;
  /** The open record. */
  at = '';
  picked: ReadonlySet<string> = new Set();
  query = '';
  kinds: ReadonlySet<string> = new Set();
  place = '';
  view: View = { columns: ['#', 'title', 'authors', 'year', '#kind', '#place', '#state'], sort: 'title', down: false };
  changed = 0;
  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private timer = 0;
  private closed = false;
  private asked = false;
  private saving: Promise<void> = Promise.resolve();
  /** What stands in the store, piece by piece. */
  private kept: (readonly Item[])[] = [];
  private seen: { c: Collection; key: string; items: readonly Item[] } | null = null;

  constructor(
    c: Collection,
    private listed = false,
  ) {
    this.c = c;
    if (listed) this.kept = pieces(c.items);
  }
  static async open(id: string): Promise<Desk | null> {
    const h = await loadDocument<{ c: Collection; parts: number; view?: View }>(headKey(id));
    if (h?.c?.v !== 1) return null;
    const parts = await Promise.all(Array.from({ length: h.parts }, (_, n) => loadDocument<Item[]>(partKey(id, n))));
    const d = new Desk({ ...h.c, items: parts.flatMap((p) => p ?? []) }, true);
    if (h.view?.columns?.length) d.view = h.view;
    return d;
  }
  static async remove(id: string): Promise<void> {
    const h = await loadDocument<{ parts: number }>(headKey(id));
    for (let n = 0; n < (h?.parts ?? 0); n++) {
      for (const i of (await loadDocument<Item[]>(partKey(id, n))) ?? []) for (const p of i.photos) await saveDocument(photoKey(p.id), null);
      await saveDocument(partKey(id, n), null);
    }
    await saveDocument(headKey(id), null);
    await saveDocument(
      LIST,
      (await listCollections()).filter((x) => x.id !== id),
    );
  }
  static fresh = (name = 'My collection', purpose: Purpose = 'both'): Desk => new Desk(newCollection(name, purpose));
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
  /** Writes what changed: the pieces that hold changed records, and the rest of the collection. */
  keep(force = false): Promise<void> {
    if (!force && !this.listed && !this.past.length) return Promise.resolve();
    this.saving = this.saving.then(() => this.write()).catch(() => undefined);
    return this.saving;
  }
  private async write(): Promise<void> {
    const { c, view } = this;
    const next = pieces(c.items);
    const was = this.kept;
    for (let n = 0; n < next.length; n++) if (!was[n] || was[n].length !== next[n].length || next[n].some((x, i) => x !== was[n][i])) await saveDocument(partKey(c.id, n), next[n]);
    await saveDocument(headKey(c.id), { c: { ...c, items: [] }, parts: next.length, view });
    for (let n = next.length; n < was.length; n++) await saveDocument(partKey(c.id, n), null);
    this.kept = next;
    this.listed = true;
    await saveDocument(LIST, [{ id: c.id, name: c.settings.name, records: c.items.length, changed: this.changed || Date.now() }, ...(await listCollections()).filter((x) => x.id !== c.id)]);
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 700);
  }

  /** One step of the history; changes with the same key grow together. */
  edit(name: string, change: (c: Collection) => Collection, key = ''): void {
    const next = change(this.c);
    if (next === this.c) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ c: this.c, name });
      if (this.past.length > 60) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  settle(): void {
    this.lastKey = '';
  }
  private take(c: Collection): void {
    this.c = c;
    this.changed = Date.now();
    const all = itemById(c);
    if (this.at && !all.has(this.at)) this.at = '';
    if ([...this.picked].some((x) => !all.has(x))) this.picked = new Set([...this.picked].filter((x) => all.has(x)));
    this.keepSoon();
    this.tell();
  }
  get undoName(): string {
    return this.past.at(-1)?.name ?? '';
  }
  get redoName(): string {
    return this.future.at(-1)?.name ?? '';
  }
  private step(from: Step[], to: Step[]): void {
    const s = from.pop();
    if (!s) return;
    to.push({ c: this.c, name: s.name });
    this.lastKey = '';
    this.take(s.c);
  }
  undo = (): void => this.step(this.past, this.future);
  redo = (): void => this.step(this.future, this.past);

  /* ----------------------------------------------------------------------- looking -- */

  get item(): Item | undefined {
    return itemById(this.c).get(this.at);
  }
  show(id: string): void {
    this.at = id;
    this.lastKey = '';
    this.tell();
  }
  pick(ids: Iterable<string>): void {
    this.picked = new Set(ids);
    this.tell();
  }
  look(change: Partial<Pick<Desk, 'query' | 'kinds' | 'place' | 'view'>>): void {
    Object.assign(this, change);
    if (change.view) this.keepSoon();
    this.tell();
  }
  /** The records in the list, as it is narrowed down and put in order now. */
  get list(): readonly Item[] {
    const key = JSON.stringify([this.query, [...this.kinds], this.place, this.view.sort, this.view.down]);
    if (this.seen?.c !== this.c || this.seen.key !== key) {
      const items = sorted(this.c, search(this.c, this.query, { ...(this.kinds.size ? { kinds: this.kinds } : {}), ...(this.place ? { place: this.place } : {}) }), this.view.sort, this.view.down);
      this.seen = { c: this.c, key, items };
    }
    return this.seen.items;
  }
  /** Those chosen in the list, or the open one. */
  get chosen(): readonly Item[] {
    return this.picked.size ? this.list.filter((i) => this.picked.has(i.id)) : this.item ? [this.item] : [];
  }
  /** How many records there are of each kind, with the words that were typed but without the kinds chosen. */
  counts(): Map<string, number> {
    const fits = matcher(this.c, this.query);
    const places = this.place ? placesIn(this.c, this.place) : null;
    const n = new Map<string, number>();
    for (const i of this.c.items) if ((!places || i.copies.some((x) => places.has(x.place))) && fits(i)) n.set(i.kind, (n.get(i.kind) ?? 0) + 1);
    return n;
  }
}
const pieces = (items: readonly Item[]): (readonly Item[])[] => Array.from({ length: Math.ceil(items.length / EACH) }, (_, n) => items.slice(n * EACH, (n + 1) * EACH));

export type { Place };
