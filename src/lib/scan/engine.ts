/** The Scan Studio's worker as seen from the page, and the ways pictures get in. */
import type { Look } from './clean';
import type { Wipe } from './model';
import type { Quad } from './pix';
import type { Answer, Ask, Made, Measured } from './scan.worker';
import type { Pose } from './warp';

export type { Made, Measured };
export interface Picture {
  readonly name: string;
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  /** 0 when the file says nothing that can be believed. */
  readonly dpi: number;
}
/** No picture is larger than this, in pixels: A3 at 400 dots per inch. */
const MOST = 32_000_000;

export class Engine {
  private readonly worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
  private readonly waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private count = 0;
  private readonly known = new Set<string>();
  private line: Promise<unknown> = Promise.resolve();
  constructor(private readonly blobOf: (file: string) => Promise<Blob | null>) {
    this.worker.onmessage = (e: MessageEvent<Answer>) => {
      const w = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      if (!w) return;
      if ('error' in e.data) w.reject(new Error(e.data.error));
      else w.resolve(e.data.ok as never);
    };
    this.worker.onerror = (e) => {
      for (const w of this.waiting.values()) w.reject(new Error(e.message || 'The page could not be worked on.'));
      this.waiting.clear();
    };
  }
  close(): void {
    this.worker.terminate();
    for (const w of this.waiting.values()) w.reject(new Error('Stopped.'));
    this.waiting.clear();
  }
  private ask<T>(ask: Ask, move: Transferable[] = []): Promise<T> {
    const id = ++this.count;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: never) => void, reject });
      this.worker.postMessage({ id, ask }, move);
    });
  }
  /** Asks about a picture, and hands it over first when the worker does not have it (any more). */
  private on<T>(ask: Exclude<Ask, { do: 'open' }>): Promise<T> {
    const work = async (): Promise<T> => {
      for (let turn = 0; turn < 2; turn++) {
        if (this.known.has(ask.key)) {
          const got = await this.ask<T | null>(ask);
          if (got !== null || ask.do === 'find' || ask.do === 'gutter') return got as T;
        }
        const blob = await this.blobOf(ask.key);
        if (!blob) throw new Error('The picture of this page is gone.');
        const p = await pixels(blob);
        await this.ask({ do: 'open', key: ask.key, w: p.width, h: p.height, data: p.data.buffer as ArrayBuffer }, [p.data.buffer as ArrayBuffer]);
        this.known.add(ask.key);
        // The worker keeps three.
        while (this.known.size > 3) this.known.delete(this.known.values().next().value as string);
      }
      throw new Error('The picture could not be read.');
    };
    // One after the other, so that a picture is not handed over twice.
    const run = this.line.then(work, work);
    this.line = run.catch(() => {});
    return run;
  }
  find = (key: string): Promise<{ quad: Quad; sure: number } | null> => this.on({ do: 'find', key });
  measure = (key: string, pose: Pose): Promise<Measured> => this.on({ do: 'measure', key, pose });
  gutter = (key: string, pose: Pose): Promise<number | null> => this.on({ do: 'gutter', key, pose });
  make = (key: string, pose: Pose, look: Look, wipes: readonly Wipe[], most = Infinity, fax = false): Promise<Made> => this.on({ do: 'make', key, pose, look, wipes, most, fax });
}

/** The pixels of a picture file, the right way up. */
export async function pixels(blob: Blob): Promise<ImageData> {
  const b = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const s = Math.min(1, Math.sqrt(MOST / (b.width * b.height)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(b.width * s));
  c.height = Math.max(1, Math.round(b.height * s));
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('There is not enough memory for this picture.');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(b, 0, 0, c.width, c.height);
  b.close();
  return g.getImageData(0, 0, c.width, c.height);
}
export const canvasOf = (w: number, h: number, data: Uint8ClampedArray): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')?.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c;
};
export async function jpegOf(w: number, h: number, data: Uint8ClampedArray, quality: number): Promise<Uint8Array> {
  const c = canvasOf(w, h, data);
  const blob = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/jpeg', quality));
  if (!blob) throw new Error('The page could not be packed.');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Dots per inch as a JPEG or PNG tells them, when they can be those of a scanner. */
export function dotsOf(b: Uint8Array): number {
  let dpi = 0;
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 18 < b.length && b[i] === 0xff; ) {
      const long = (b[i + 2] << 8) | b[i + 3];
      if (b[i + 1] === 0xe0 && b[i + 4] === 0x4a && b[i + 5] === 0x46) {
        const n = (b[i + 12] << 8) | b[i + 13];
        dpi = b[i + 11] === 1 ? n : b[i + 11] === 2 ? n * 2.54 : 0;
        break;
      }
      if (b[i + 1] === 0xda) break;
      i += long + 2;
    }
  } else if (b[0] === 0x89 && b[1] === 0x50) {
    for (let i = 8; i + 12 < Math.min(b.length, 4000); ) {
      const long = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      if (String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]) === 'pHYs') {
        const n = ((b[i + 8] << 24) | (b[i + 9] << 16) | (b[i + 10] << 8) | b[i + 11]) >>> 0;
        dpi = b[i + 16] === 1 ? n * 0.0254 : 0;
        break;
      }
      i += long + 12;
    }
  }
  const round = Math.round(dpi);
  // Cameras write 72 or 96 without meaning it.
  return round >= 100 && round <= 4800 ? round : 0;
}

const pngOf = async (c: HTMLCanvasElement): Promise<Blob> => {
  const b = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/png'));
  if (!b) throw new Error('The picture could not be kept.');
  return b;
};
/** All pages of a file: a picture is one, a PDF or a TIFF can have many. */
export async function picturesOf(name: string, bytes: Uint8Array, type: string, step: (n: number, of: number) => void = () => {}): Promise<Picture[]> {
  const stem = name.replace(/\.[^.]+$/, '');
  const text = String.fromCharCode(...bytes.subarray(0, 5));
  if (text === '%PDF-') {
    const { openPdf, renderPage } = await import('../pdf-render');
    const { doc, close } = await openPdf(bytes);
    try {
      const out: Picture[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        step(n, doc.numPages);
        // 200 dots per inch are enough for writing, and for reading it.
        const c = await renderPage(doc, n, 200 / 72);
        out.push({ name: doc.numPages > 1 ? `${stem} ${n}` : stem, blob: await pngOf(c), width: c.width, height: c.height, dpi: 200 });
        c.width = 0;
      }
      return out;
    } finally {
      await close();
    }
  }
  const plain = (bytes[0] === 0xff && bytes[1] === 0xd8) || (bytes[0] === 0x89 && bytes[1] === 0x50) || text.startsWith('RIFF') || text.startsWith('GIF8') || text.startsWith('BM');
  if (plain) {
    const blob = new Blob([bytes as BlobPart], { type: type || 'image/*' });
    const b = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const s = Math.min(1, Math.sqrt(MOST / (b.width * b.height)));
    const size = [Math.max(1, Math.round(b.width * s)), Math.max(1, Math.round(b.height * s))];
    b.close();
    return [{ name: stem, blob, width: size[0], height: size[1], dpi: Math.round(dotsOf(bytes) * s) }];
  }
  const files = await import('../image-studio/files');
  if ((bytes[0] === 0x49 && bytes[1] === 0x49) || (bytes[0] === 0x4d && bytes[1] === 0x4d)) {
    const pages = await files.readTiffPages(bytes).catch(() => []);
    if (pages.length) {
      const out: Picture[] = [];
      for (const [i, p] of pages.entries()) {
        step(i + 1, pages.length);
        const c = canvasOf(p.bitmap.width, p.bitmap.height, p.bitmap.data as Uint8ClampedArray);
        out.push({ name: pages.length > 1 ? `${stem} ${i + 1}` : stem, blob: await pngOf(c), width: c.width, height: c.height, dpi: p.dpi >= 100 ? Math.round(p.dpi) : 0 });
      }
      return out;
    }
  }
  const { isHeif, decodeHeif } = await import('../heic');
  if (isHeif(bytes)) {
    const p = await decodeHeif(bytes);
    const c = canvasOf(p.width, p.height, p.data);
    return [
      {
        name: stem,
        blob: await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be kept.'))), 'image/jpeg', 0.95)),
        width: c.width,
        height: c.height,
        dpi: 0,
      },
    ];
  }
  // AVIF, and whatever else the web view can show.
  const blob = new Blob([bytes as BlobPart], { type });
  const b = await createImageBitmap(blob).catch(() => null);
  if (!b) throw new Error(`${name} is no picture that can be opened here.`);
  return [{ name: stem, blob, width: b.width, height: b.height, dpi: 0 }];
}
