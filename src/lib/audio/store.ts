/**
 * Where recordings are kept: in the browser's own database here, and as WAV files on the disk in the
 * desktop app (src/platform/sounds.ts). Both hold 24-bit sound at 44.1 kHz and give it back in pieces,
 * so an hour of speech never has to fit in memory.
 */
import { RATE } from './timeline';
import { decodePcm, encodePcm } from './wav';

export interface SoundShape {
  readonly rate: number;
  readonly channels: number;
  readonly bits: number;
  readonly frames: number;
}

export interface KeptSound {
  readonly id: string;
  readonly bytes: number;
  readonly frames: number;
  /** Seconds since 1970. */
  readonly made: number;
}

/** The recordings of one project. */
export interface SoundStore {
  create(id: string, channels: number, bits?: 16 | 24): Promise<void>;
  append(id: string, sound: readonly Float32Array[]): Promise<void>;
  finish(id: string): Promise<SoundShape>;
  info(id: string): Promise<SoundShape | null>;
  /** One array per channel, `count` long; silence past the ends. */
  read(id: string, from: number, count: number): Promise<Float32Array[]>;
  remove(ids: readonly string[]): Promise<void>;
  list(): Promise<KeptSound[]>;
  /** Small files kept beside the recordings: waveform pictures, covers. */
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array | null>;
  /** Removes everything of the project. */
  forget(): Promise<void>;
}

/* ----------------------------------------------------------- in the browser -- */

const DB = 'benchtop-sounds';
const BLOCK = 1 << 16;

interface Meta {
  channels: number;
  bits: 16 | 24;
  frames: number;
  made: number;
}

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser keeps no files, so there is nowhere to record to. Use a normal window, or the desktop app.'));
      return;
    }
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      for (const name of ['sounds', 'blocks', 'files']) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(new Error('The browser did not open its storage, so nothing can be recorded. Leave private browsing, or free some space.'));
    };
  });
  return opening;
}

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    const fail = () =>
      reject(
        tx.error?.name === 'QuotaExceededError'
          ? new Error('The browser’s storage is full. Remove recordings you do not need, or use the desktop app, which keeps them on the disk.')
          : (tx.error ?? new Error('The recording could not be kept.')),
      );
    tx.onerror = fail;
    tx.onabort = fail;
  });
const ask = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The browser’s storage did not answer.'));
  });
const range = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/** Recordings in IndexedDB, in blocks of a second and a half. */
export class BrowserSounds implements SoundStore {
  /** Sound that does not fill a block yet. */
  private readonly loose = new Map<string, { meta: Meta; parts: Uint8Array[]; size: number }>();

  constructor(private readonly project: string) {}
  private key(id: string): string {
    return `${this.project}/${id}`;
  }

  async create(id: string, channels: number, bits: 16 | 24 = 24): Promise<void> {
    // Asks the browser not to clear recordings away when space gets short.
    void navigator.storage?.persist?.().catch(() => {});
    const meta: Meta = { channels, bits, frames: 0, made: Math.floor(Date.now() / 1000) };
    const db = await open();
    const tx = db.transaction('sounds', 'readwrite');
    tx.objectStore('sounds').put(meta, this.key(id));
    await done(tx);
    this.loose.set(id, { meta, parts: [], size: 0 });
  }

  private async flush(id: string, all: boolean): Promise<void> {
    const w = this.loose.get(id);
    if (!w) throw new Error('This recording is no longer open.');
    const full = (BLOCK * w.meta.channels * w.meta.bits) / 8;
    if (w.size < full && !(all && w.size)) return;
    const joined = new Uint8Array(w.size);
    let at = 0;
    for (const p of w.parts) {
      joined.set(p, at);
      at += p.length;
    }
    const db = await open();
    const tx = db.transaction(['sounds', 'blocks'], 'readwrite');
    let from = 0;
    while (from + full <= joined.length || (all && from < joined.length)) {
      const block = joined.slice(from, from + full);
      tx.objectStore('blocks').put(block, `${this.key(id)}/${String(Math.floor(w.meta.frames / BLOCK)).padStart(7, '0')}`);
      w.meta.frames += (block.length * 8) / (w.meta.channels * w.meta.bits);
      from += block.length;
    }
    tx.objectStore('sounds').put({ ...w.meta }, this.key(id));
    w.parts = from < joined.length ? [joined.slice(from)] : [];
    w.size = joined.length - from;
    await done(tx);
  }

  async append(id: string, sound: readonly Float32Array[]): Promise<void> {
    const w = this.loose.get(id);
    if (!w) throw new Error('This recording is no longer open.');
    const bytes = encodePcm(sound, w.meta.bits);
    w.parts.push(bytes);
    w.size += bytes.length;
    await this.flush(id, false);
  }

  async finish(id: string): Promise<SoundShape> {
    if (this.loose.has(id)) {
      await this.flush(id, true);
      this.loose.delete(id);
    }
    const shape = await this.info(id);
    if (!shape) throw new Error('This recording is no longer there.');
    return shape;
  }

  private async meta(id: string): Promise<Meta | undefined> {
    const db = await open();
    return ask<Meta | undefined>(db.transaction('sounds', 'readonly').objectStore('sounds').get(this.key(id)));
  }
  async info(id: string): Promise<SoundShape | null> {
    const m = await this.meta(id);
    return m ? { rate: RATE, channels: m.channels, bits: m.bits, frames: m.frames } : null;
  }

  async read(id: string, from: number, count: number): Promise<Float32Array[]> {
    const m = await this.meta(id);
    if (!m) throw new Error('A recording this project uses is missing.');
    const out = Array.from({ length: m.channels }, () => new Float32Array(count));
    const a = Math.max(0, from);
    const b = Math.min(m.frames, from + count);
    if (b <= a) return out;
    const db = await open();
    const store = db.transaction('blocks', 'readonly').objectStore('blocks');
    const first = Math.floor(a / BLOCK);
    const last = Math.floor((b - 1) / BLOCK);
    const blocks = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => ask<Uint8Array | undefined>(store.get(`${this.key(id)}/${String(first + i).padStart(7, '0')}`))));
    const align = (m.channels * m.bits) / 8;
    blocks.forEach((bytes, i) => {
      if (!bytes) return;
      const start = (first + i) * BLOCK;
      const lo = Math.max(a, start);
      const hi = Math.min(b, start + BLOCK);
      decodePcm(bytes.subarray((lo - start) * align, (hi - start) * align), m.channels, m.bits).forEach((x, c) => {
        out[c].set(x, lo - from);
      });
    });
    return out;
  }

  async remove(ids: readonly string[]): Promise<void> {
    const db = await open();
    const tx = db.transaction(['sounds', 'blocks', 'files'], 'readwrite');
    for (const id of ids) {
      tx.objectStore('sounds').delete(this.key(id));
      tx.objectStore('blocks').delete(range(`${this.key(id)}/`));
      tx.objectStore('files').delete(`${this.key(id)}.peaks`);
      this.loose.delete(id);
    }
    await done(tx);
  }

  async list(): Promise<KeptSound[]> {
    const db = await open();
    const store = db.transaction('sounds', 'readonly').objectStore('sounds');
    const prefix = `${this.project}/`;
    const [keys, metas] = await Promise.all([ask(store.getAllKeys(range(prefix))), ask<Meta[]>(store.getAll(range(prefix)))]);
    return keys
      .map((k, i) => ({ id: String(k).slice(prefix.length), bytes: (metas[i].frames * metas[i].channels * metas[i].bits) / 8, frames: metas[i].frames, made: metas[i].made }))
      .sort((a, b) => a.made - b.made);
  }

  async put(name: string, bytes: Uint8Array): Promise<void> {
    const db = await open();
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(bytes, this.key(name));
    await done(tx);
  }
  async get(name: string): Promise<Uint8Array | null> {
    const db = await open();
    const got = await ask<Uint8Array | undefined>(db.transaction('files', 'readonly').objectStore('files').get(this.key(name)));
    return got ?? null;
  }

  async forget(): Promise<void> {
    const db = await open();
    const tx = db.transaction(['sounds', 'blocks', 'files'], 'readwrite');
    for (const name of ['sounds', 'blocks', 'files']) tx.objectStore(name).delete(range(`${this.project}/`));
    await done(tx);
    this.loose.clear();
  }
}

/** Keeps recordings in memory, for tests. */
export class MemorySounds implements SoundStore {
  readonly sounds = new Map<string, { channels: number; bits: 16 | 24; data: Float32Array[]; made: number }>();
  readonly files = new Map<string, Uint8Array>();
  async create(id: string, channels: number, bits: 16 | 24 = 24): Promise<void> {
    this.sounds.set(id, { channels, bits, data: Array.from({ length: channels }, () => new Float32Array(0)), made: this.sounds.size });
  }
  async append(id: string, sound: readonly Float32Array[]): Promise<void> {
    const s = this.sounds.get(id);
    if (!s) throw new Error('This recording is no longer open.');
    s.data = s.data.map((old, c) => {
      const out = new Float32Array(old.length + sound[c].length);
      out.set(old);
      out.set(sound[c], old.length);
      return out;
    });
  }
  async finish(id: string): Promise<SoundShape> {
    return (await this.info(id)) as SoundShape;
  }
  async info(id: string): Promise<SoundShape | null> {
    const s = this.sounds.get(id);
    return s ? { rate: RATE, channels: s.channels, bits: s.bits, frames: s.data[0].length } : null;
  }
  async read(id: string, from: number, count: number): Promise<Float32Array[]> {
    const s = this.sounds.get(id);
    if (!s) throw new Error('A recording this project uses is missing.');
    return s.data.map((x) => {
      const out = new Float32Array(count);
      const a = Math.max(0, from);
      out.set(x.subarray(a, Math.max(a, from + count)), a - from);
      return out;
    });
  }
  async remove(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.sounds.delete(id);
  }
  async list(): Promise<KeptSound[]> {
    return [...this.sounds].map(([id, s]) => ({ id, bytes: s.data[0].length * s.channels * 3, frames: s.data[0].length, made: s.made }));
  }
  async put(name: string, bytes: Uint8Array): Promise<void> {
    this.files.set(name, bytes);
  }
  async get(name: string): Promise<Uint8Array | null> {
    return this.files.get(name) ?? null;
  }
  async forget(): Promise<void> {
    this.sounds.clear();
    this.files.clear();
  }
}

/** Remembers the pieces read last, so that playing does not ask the disk for every tenth of a second. */
export function cachedReader(store: Pick<SoundStore, 'read'>, piece = 1 << 16, keep = 24): (sound: string, from: number, count: number) => Promise<Float32Array[]> {
  const pieces = new Map<string, Promise<Float32Array[]>>();
  const load = (sound: string, n: number) => {
    const key = `${sound}/${n}`;
    let got = pieces.get(key);
    if (got) pieces.delete(key);
    else {
      got = store.read(sound, n * piece, piece);
      got.catch(() => pieces.delete(key));
    }
    pieces.set(key, got);
    if (pieces.size > keep) pieces.delete(pieces.keys().next().value as string);
    return got;
  };
  return async (sound, from, count) => {
    const first = Math.floor(from / piece);
    const last = Math.floor((from + count - 1) / piece);
    if (first === last) return (await load(sound, first)).map((x) => x.subarray(from - first * piece, from - first * piece + count));
    const all = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => load(sound, first + i)));
    return all[0].map((_, c) => {
      const out = new Float32Array(count);
      all.forEach((x, i) => {
        const start = (first + i) * piece;
        const a = Math.max(from, start);
        const b = Math.min(from + count, start + piece);
        out.set(x[c].subarray(a - start, b - start), a - from);
      });
      return out;
    });
  };
}
