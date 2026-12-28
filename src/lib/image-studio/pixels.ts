/** Pixels: bitmaps kept apart from the documents that use them, and what changes in them step by step. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
export const isEmpty = (r: Rect): boolean => r.w <= 0 || r.h <= 0;
export function union(a: Rect | null, b: Rect | null): Rect | null {
  if (!a || isEmpty(a)) return b && !isEmpty(b) ? b : null;
  if (!b || isEmpty(b)) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
export const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
/** Whole pixels around it. */
export function whole(r: Rect): Rect {
  const x = Math.floor(r.x);
  const y = Math.floor(r.y);
  return { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y };
}

export interface Bitmap {
  id: string;
  width: number;
  height: number;
  /** 4: red, green, blue and opacity, not multiplied. 1: a mask. */
  channels: 4 | 1;
  data: Uint8ClampedArray;
}
/** Goes up with every change, for small pictures of the layers. */
const versions = new Map<string, number>();
export const versionOf = (id: string): string => `${id}:${versions.get(id) ?? 0}`;

const store = new Map<string, Bitmap>();
/** What has changed since the screen last took it. */
const stale = new Map<string, Rect>();
let made = 0;

export function putBitmap(b: Omit<Bitmap, 'id'> & { id?: string }): Bitmap {
  const own: Bitmap = { ...b, id: b.id ?? `b${Date.now().toString(36)}${(made++).toString(36)}` };
  store.set(own.id, own);
  stale.set(own.id, rect(0, 0, own.width, own.height));
  return own;
}
export const newBitmap = (width: number, height: number, channels: 4 | 1 = 4): Bitmap => putBitmap({ width, height, channels, data: new Uint8ClampedArray(width * height * channels) });
export function bitmap(id: string): Bitmap {
  const b = store.get(id);
  if (!b) throw new Error('These pixels are gone.');
  return b;
}
export const hasBitmap = (id: string): boolean => store.has(id);
export const cloneBitmap = (b: Bitmap): Bitmap => putBitmap({ width: b.width, height: b.height, channels: b.channels, data: b.data.slice() });
export function touch(id: string, r?: Rect): void {
  const b = store.get(id);
  if (!b) return;
  const all = rect(0, 0, b.width, b.height);
  versions.set(id, (versions.get(id) ?? 0) + 1);
  const now = union(stale.get(id) ?? null, r ? intersect(whole(r), all) : all);
  if (now) stale.set(id, now);
}
export function takeStale(id: string): Rect | null {
  const r = stale.get(id) ?? null;
  stale.delete(id);
  return r;
}
/** Lets go of everything that is not in the list. */
export function keepOnly(ids: ReadonlySet<string>): void {
  for (const id of [...store.keys()])
    if (!ids.has(id)) {
      store.delete(id);
      stale.delete(id);
      versions.delete(id);
    }
}
export const memoryUsed = (): number => [...store.values()].reduce((n, b) => n + b.data.byteLength, 0);

export function copyOut(b: Bitmap, r: Rect): Uint8ClampedArray {
  const c = b.channels;
  const out = new Uint8ClampedArray(r.w * r.h * c);
  for (let y = 0; y < r.h; y++) {
    const from = ((r.y + y) * b.width + r.x) * c;
    out.set(b.data.subarray(from, from + r.w * c), y * r.w * c);
  }
  return out;
}
export function copyIn(b: Bitmap, r: Rect, data: Uint8ClampedArray): void {
  const c = b.channels;
  for (let y = 0; y < r.h; y++) b.data.set(data.subarray(y * r.w * c, (y + 1) * r.w * c), ((r.y + y) * b.width + r.x) * c);
  touch(b.id, r);
}

/** The smallest box around what is not transparent (or not black, in a mask). */
export function contentBox(b: Bitmap): Rect | null {
  const c = b.channels;
  const o = c - 1;
  const { width: w, height: h, data: d } = b;
  const rowHas = (y: number) => {
    for (let i = y * w * c + o, end = i + w * c; i < end; i += c) if (d[i]) return true;
    return false;
  };
  let top = 0;
  while (top < h && !rowHas(top)) top++;
  if (top === h) return null;
  let bottom = h - 1;
  while (!rowHas(bottom)) bottom--;
  let left = w;
  let right = -1;
  for (let y = top; y <= bottom; y++) {
    const row = y * w * c + o;
    for (let x = 0; x < left; x++)
      if (d[row + x * c]) {
        left = x;
        break;
      }
    for (let x = w - 1; x > right; x--)
      if (d[row + x * c]) {
        right = x;
        break;
      }
  }
  return rect(left, top, right - left + 1, bottom - top + 1);
}

/** A bitmap of another size with this one placed in it. */
export function reframe(b: Bitmap, x: number, y: number, width: number, height: number, fill = 0): Bitmap {
  const c = b.channels;
  const data = new Uint8ClampedArray(width * height * c);
  if (fill) data.fill(fill);
  const r = intersect(rect(x, y, b.width, b.height), rect(0, 0, width, height));
  for (let row = 0; row < r.h; row++) {
    const from = ((r.y - y + row) * b.width + (r.x - x)) * c;
    data.set(b.data.subarray(from, from + r.w * c), ((r.y + row) * width + r.x) * c);
  }
  return putBitmap({ width, height, channels: c, data });
}

/* ---------------------------------------------------------- steps that can be undone -- */

/** The pixels of one place before and after a change. */
export interface Patch {
  bitmap: string;
  at: Rect;
  before: Uint8ClampedArray;
  after: Uint8ClampedArray;
}
const TILE = 128;

/**
 * Watches one bitmap while it is painted on: `about(r)` before a place changes, `done()` for the
 * patches. Only the tiles that were painted are kept.
 */
export class Painting {
  private readonly tiles = new Map<number, { at: Rect; before: Uint8ClampedArray }>();
  private readonly across: number;
  constructor(readonly target: Bitmap) {
    this.across = Math.ceil(target.width / TILE);
  }
  about(r: Rect): void {
    const b = this.target;
    const own = intersect(whole(r), rect(0, 0, b.width, b.height));
    if (isEmpty(own)) return;
    for (let ty = Math.floor(own.y / TILE); ty * TILE < own.y + own.h; ty++)
      for (let tx = Math.floor(own.x / TILE); tx * TILE < own.x + own.w; tx++) {
        const key = ty * this.across + tx;
        if (this.tiles.has(key)) continue;
        const at = intersect(rect(tx * TILE, ty * TILE, TILE, TILE), rect(0, 0, b.width, b.height));
        this.tiles.set(key, { at, before: copyOut(b, at) });
      }
  }
  /** The colour a pixel had before the painting began. */
  before(x: number, y: number): readonly [Uint8ClampedArray, number] | null {
    const t = this.tiles.get(Math.floor(y / TILE) * this.across + Math.floor(x / TILE));
    return t ? [t.before, ((y - t.at.y) * t.at.w + (x - t.at.x)) * this.target.channels] : null;
  }
  done(): Patch[] {
    return [...this.tiles.values()].map((t) => ({ bitmap: this.target.id, at: t.at, before: t.before, after: copyOut(this.target, t.at) })).filter((p) => p.before.some((v, i) => v !== p.after[i]));
  }
  undo(): void {
    for (const t of this.tiles.values()) copyIn(this.target, t.at, t.before);
  }
}
export const applyPatches = (list: readonly Patch[], which: 'before' | 'after'): void => {
  for (const p of which === 'after' ? list : [...list].reverse()) if (store.has(p.bitmap)) copyIn(bitmap(p.bitmap), p.at, p[which]);
};
export const patchSize = (list: readonly Patch[]): number => list.reduce((n, p) => n + p.before.byteLength * 2, 0);
