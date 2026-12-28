/** Pictures for elsewhere: PNG, JPEG, WebP, AVIF, TIFF, PDF, ICO, GIF and animated PNG, from the finished picture. */
import { ToolError } from '../errors';
import { thumbnail, writeOra, writeOwn, writePng, writePsdFile } from './files';
import { pixelJob } from './jobs';
import type { Doc, Layer } from './model';
import { rgb } from './params';
import { putBitmap } from './pixels';
import { type Method, resize } from './resample';
import type { Studio } from './studio';

export type Format = 'png' | 'jpg' | 'webp' | 'avif' | 'tif' | 'psd' | 'ora' | 'pdf' | 'ico' | 'gif' | 'apng' | 'bimg';
export const FORMATS: readonly { id: Format; name: string; mime: string; what: string; quality?: boolean; film?: boolean; layers?: boolean }[] = [
  { id: 'png', name: 'PNG', mime: 'image/png', what: 'Without loss, with transparency. For screens, drawings and anything edited again.' },
  { id: 'jpg', name: 'JPEG', mime: 'image/jpeg', what: 'Small photos that open everywhere; no transparency.', quality: true },
  { id: 'webp', name: 'WebP', mime: 'image/webp', what: 'Smaller than JPEG, with transparency. For web pages.', quality: true },
  { id: 'avif', name: 'AVIF', mime: 'image/avif', what: 'The smallest photos; takes longer, and older programs cannot open it.', quality: true },
  { id: 'tif', name: 'TIFF', mime: 'image/tiff', what: 'Without loss, for print shops.' },
  { id: 'pdf', name: 'PDF', mime: 'application/pdf', what: 'One page of the size the resolution gives.', quality: true },
  { id: 'psd', name: 'Photoshop (PSD)', mime: 'image/vnd.adobe.photoshop', what: 'With layers, masks, adjustments and effects, for Photoshop, Affinity, GIMP and others.', layers: true },
  { id: 'ora', name: 'OpenRaster (ORA)', mime: 'image/openraster', what: 'With layers, for Krita and GIMP.', layers: true },
  { id: 'ico', name: 'Icon (ICO)', mime: 'image/x-icon', what: 'A Windows icon with 16 to 256 pixels in one file.' },
  { id: 'gif', name: 'GIF', mime: 'image/gif', what: 'At most 256 colours; a film when the picture has frames.', film: true },
  { id: 'apng', name: 'Animated PNG', mime: 'image/png', what: 'A film in full colour, without loss.', film: true },
  { id: 'bimg', name: 'Image Studio file', mime: 'application/zip', what: 'Everything as it is, to go on with later.', layers: true },
];
export interface SaveOptions {
  format: Format;
  /** 1 to 100; 100 without loss for WebP and AVIF. */
  quality: number;
  /** Longest side, or 0 for as it is. */
  longest: number;
  method: Method;
  /** Behind transparent places, or empty to keep them. */
  behind: string;
  loop: boolean;
}
export const SAVE: SaveOptions = { format: 'png', quality: 88, longest: 0, method: 'smooth', behind: '', loop: true };

interface Flat {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
/** Lays the picture on a colour. */
export function onColour(data: Uint8ClampedArray, colour: string): Uint8ClampedArray {
  const c = rgb(colour).map((v) => v * 255);
  const out = data.slice();
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3] / 255;
    if (a === 1) continue;
    for (let z = 0; z < 3; z++) out[i + z] = out[i + z] * a + c[z] * (1 - a);
    out[i + 3] = 255;
  }
  return out;
}
function sized(p: Flat, o: SaveOptions): Flat {
  if (!o.longest || o.longest === Math.max(p.width, p.height)) return p;
  const k = o.longest / Math.max(p.width, p.height);
  return resize(putBitmap({ width: p.width, height: p.height, channels: 4, data: p.data }), Math.max(1, Math.round(p.width * k)), Math.max(1, Math.round(p.height * k)), o.method);
}

async function jpeg(p: Flat, quality: number, dpi: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = p.width;
  canvas.height = p.height;
  canvas.getContext('2d')?.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality / 100));
  if (!blob) throw new ToolError('The JPEG could not be made.');
  const b = new Uint8Array(await blob.arrayBuffer());
  // The resolution goes into the file's own head.
  if (b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a) {
    b[13] = 1;
    b[14] = dpi >> 8;
    b[15] = dpi & 255;
    b[16] = dpi >> 8;
    b[17] = dpi & 255;
  }
  return b;
}

/** Each frame as it is seen: the other frames' layers are hidden, layers that are no frames stay. */
export function filmOf(studio: Studio): { data: Uint8ClampedArray; ms: number }[] {
  const doc = studio.doc;
  if (!doc.frames.length) return [{ data: studio.flat(), ms: 100 }];
  return doc.frames.map((f) => ({ ms: f.ms, data: studio.render(doc.layers.map((l) => (doc.frames.some((x) => x.layer === l.id) ? { ...l, visible: l.id === f.layer } : l)) as Layer[]) }));
}
async function gif(frames: readonly (Flat & { ms: number })[], loop: boolean, report?: (part: number) => void): Promise<Uint8Array> {
  const { applyPalette, GIFEncoder, quantize } = await import('gifenc');
  const out = GIFEncoder();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const clear = f.data.some((v, k) => k % 4 === 3 && v < 128);
    const palette = quantize(f.data, 256, clear ? { format: 'rgba4444', oneBitAlpha: true } : { format: 'rgb565' });
    const index = applyPalette(f.data, palette, clear ? 'rgba4444' : 'rgb565');
    const none = clear ? palette.findIndex((c) => c[3] === 0) : -1;
    out.writeFrame(index, f.width, f.height, { palette, delay: f.ms, repeat: i ? undefined : loop ? 0 : -1, transparent: none >= 0, transparentIndex: Math.max(0, none), dispose: clear ? 2 : 1 });
    report?.((i + 1) / frames.length);
    await new Promise((r) => setTimeout(r));
  }
  out.finish();
  return out.bytes();
}
/** Animated PNG: the frames of ordinary PNG files put into one. */
export function joinPng(frames: readonly { png: Uint8Array; ms: number }[], width: number, height: number, loop: boolean): Uint8Array {
  const table = Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(body.length + 12);
    const v = new DataView(out.buffer);
    v.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    let c = 0xffffffff;
    for (let i = 4; i < body.length + 8; i++) c = table[(c ^ out[i]) & 255] ^ (c >>> 8);
    v.setUint32(body.length + 8, (c ^ 0xffffffff) >>> 0);
    return out;
  };
  const parts = (png: Uint8Array) => {
    const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const out: { type: string; body: Uint8Array }[] = [];
    for (let at = 8; at < png.length; ) {
      const n = v.getUint32(at);
      out.push({ type: String.fromCharCode(...png.subarray(at + 4, at + 8)), body: png.subarray(at + 8, at + 8 + n) });
      at += n + 12;
    }
    return out;
  };
  const list: Uint8Array[] = [frames[0].png.subarray(0, 8)];
  let n = 0;
  frames.forEach((f, i) => {
    const all = parts(f.png);
    if (!i) {
      for (const p of all) if (p.type !== 'IDAT' && p.type !== 'IEND') list.push(chunk(p.type, p.body));
      const control = new Uint8Array(8);
      const v = new DataView(control.buffer);
      v.setUint32(0, frames.length);
      v.setUint32(4, loop ? 0 : 1);
      list.push(chunk('acTL', control));
    }
    const head = new Uint8Array(26);
    const v = new DataView(head.buffer);
    v.setUint32(0, n++);
    v.setUint32(4, width);
    v.setUint32(8, height);
    v.setUint16(20, f.ms);
    v.setUint16(22, 1000);
    list.push(chunk('fcTL', head));
    for (const p of all) {
      if (p.type !== 'IDAT') continue;
      if (!i) {
        list.push(chunk('IDAT', p.body));
        continue;
      }
      const body = new Uint8Array(p.body.length + 4);
      new DataView(body.buffer).setUint32(0, n++);
      body.set(p.body, 4);
      list.push(chunk('fdAT', body));
    }
  });
  list.push(chunk('IEND', new Uint8Array()));
  const out = new Uint8Array(list.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of list) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export async function encodePicture(studio: Studio, o: SaveOptions, report?: (part: number) => void): Promise<{ bytes: Uint8Array; notes: string[] }> {
  const doc: Doc = studio.doc;
  const render = (layers: readonly Layer[]) => studio.render(layers);
  const done = (bytes: Uint8Array, notes: string[] = []) => ({ bytes, notes });
  if (o.format === 'bimg') return done(writeOwn(doc, await thumbnail(doc, render, 256)));
  if (o.format === 'psd') return writePsdFile(doc, render);
  if (o.format === 'ora') return done(await writeOra(doc, render), []);
  const opaque = o.format === 'jpg' || !!o.behind;
  const one = (data: Uint8ClampedArray): Flat => sized({ width: doc.width, height: doc.height, data: opaque ? onColour(data, o.behind || '#ffffff') : data }, o);
  if (o.format === 'gif' || o.format === 'apng') {
    const frames = filmOf(studio).map((f) => ({ ...one(f.data), ms: f.ms }));
    if (o.format === 'gif') return done(await gif(frames, o.loop, report));
    const pngs: { png: Uint8Array; ms: number }[] = [];
    // All frames must be stored alike: with transparency when one has it.
    const clear = frames.some((f) => f.data.some((v, k) => k % 4 === 3 && v < 255));
    for (const f of frames) {
      if (clear && f.data[3] === 255) {
        f.data = f.data.slice();
        f.data[3] = 254;
      }
      pngs.push({ png: await writePng(f.width, f.height, f.data, doc.dpi), ms: f.ms });
      report?.(pngs.length / frames.length);
    }
    return done(pngs.length > 1 ? joinPng(pngs, frames[0].width, frames[0].height, o.loop) : pngs[0].png);
  }
  const p = one(studio.flat());
  const k = p.width / doc.width;
  const dpi = Math.max(1, Math.round(doc.dpi * k));
  switch (o.format) {
    case 'png':
      return done(await writePng(p.width, p.height, p.data, doc.dpi));
    case 'jpg':
      return done(await jpeg(p, o.quality, doc.dpi));
    case 'webp':
    case 'avif': {
      const job = pixelJob({ kind: 'encode', format: o.format, width: p.width, height: p.height, rgba: p.data.slice().buffer, quality: o.quality, lossless: o.quality >= 100 });
      return done(new Uint8Array((await job.done).buffer));
    }
    case 'tif': {
      const clear = p.data.some((v, i) => i % 4 === 3 && v < 255);
      if (clear) {
        const { encodeImage } = await import('utif2');
        return done(new Uint8Array(encodeImage(new Uint8Array(p.data), p.width, p.height, { t282: [doc.dpi], t283: [doc.dpi], t296: [2] } as never)));
      }
      const { writeTiff } = await import('../tiff');
      const data = new Uint8Array(p.width * p.height * 3);
      for (let i = 0, j = 0; j < data.length; i += 4, j += 3) {
        data[j] = p.data[i];
        data[j + 1] = p.data[i + 1];
        data[j + 2] = p.data[i + 2];
      }
      return done(writeTiff({ width: p.width, height: p.height, channels: 3, data, dpi: doc.dpi, compress: true, software: 'Benchtop Image Studio' }));
    }
    case 'ico': {
      const { encodeIco } = await import('../ico');
      const side = Math.max(p.width, p.height);
      const square = new Uint8ClampedArray(side * side * 4);
      const [x0, y0] = [(side - p.width) >> 1, (side - p.height) >> 1];
      for (let y = 0; y < p.height; y++) square.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), ((y + y0) * side + x0) * 4);
      const b = putBitmap({ width: side, height: side, channels: 4, data: square });
      const images = [];
      for (const size of [16, 24, 32, 48, 64, 128, 256]) {
        if (size > side && images.length) break;
        const small = resize(b, size, size);
        images.push({ size, rgba: small.data, png: await writePng(size, size, small.data) });
      }
      return done(encodeIco(images));
    }
    case 'pdf': {
      const { PDFDocument } = await import('pdf-lib');
      const pdf = await PDFDocument.create();
      const clear = !opaque && p.data.some((v, i) => i % 4 === 3 && v < 255);
      const picture = clear || o.quality >= 100 ? await pdf.embedPng(await writePng(p.width, p.height, p.data)) : await pdf.embedJpg(await jpeg(p, o.quality, dpi));
      const [w, h] = [(doc.width / doc.dpi) * 72, (doc.height / doc.dpi) * 72];
      pdf.addPage([w, h]).drawImage(picture, { x: 0, y: 0, width: w, height: h });
      pdf.setTitle(doc.name);
      return done(await pdf.save());
    }
    default:
      throw new ToolError('This format is not known.');
  }
}
