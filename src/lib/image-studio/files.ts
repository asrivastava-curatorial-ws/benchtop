/** Opening and saving pictures: many formats in, with their layers where there are any, and out again. */
import type { Color, LayerEffectsInfo, Psd, Layer as PsdLayer } from 'ag-psd';
import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from 'fflate';
import { ToolError } from '../errors';
import { ADJUSTMENTS } from './adjust';
import { adjustLayer, type Blend, type Doc, type Effect, fillLayer, type GradientKindOnly, groupLayer, type Layer, type Mask, newId, rasterLayer, textLayer, walk } from './model';
import { type Curves, defaults, FLAT, type GradientStop, hex, type LevelSet, type Levels, type Lut, opacityIn, readCube, rgb, type Values } from './params';
import { type Bitmap, bitmap, contentBox, copyOut, putBitmap, rect, reframe } from './pixels';

export interface Opened {
  doc: Doc;
  /** What could not be taken over. */
  notes: string[];
}

export const newDoc = (name: string, width: number, height: number, layers: Layer[], dpi = 96): Doc => ({
  id: newId(),
  name,
  width,
  height,
  dpi,
  layers,
  active: layers.length ? [layers[layers.length - 1].id] : [],
  guides: [],
  channels: [],
  paths: [],
  frames: [],
});

const MOST = 16_384;
function sized(width: number, height: number): void {
  if (width < 1 || height < 1) throw new ToolError('This picture has no size.');
  if (width > MOST || height > MOST) throw new ToolError(`This picture is ${width} × ${height} pixels. At most ${MOST} on a side can be opened.`);
}
export const pixelsOf = (width: number, height: number, data: Uint8ClampedArray): Bitmap => putBitmap({ width, height, channels: 4, data });

/** A picture the browser can read by itself. */
async function decode(blob: Blob): Promise<Bitmap> {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(blob);
  } catch {
    throw new ToolError('This file is not a picture that can be read here, or it is damaged.');
  }
  sized(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new ToolError('A drawing surface could not be made.');
  ctx.drawImage(picture, 0, 0);
  picture.close();
  return pixelsOf(canvas.width, canvas.height, ctx.getImageData(0, 0, canvas.width, canvas.height).data);
}

export const RAW = 'cr2 cr3 crw nef nrw arw srf sr2 dng raf orf rw2 rwl pef ptx srw x3f 3fr fff iiq mos mrw erf kdc dcr mef'.split(' ');
export const OPENS = `image/*,.psd,.psb,.ora,.bimg,.tif,.tiff,.heic,.heif,.svg,.ico,.avif,${RAW.map((e) => `.${e}`).join(',')}`;

const extension = (name: string): string => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
const plain = (name: string): string => name.replace(/\.[^.]+$/, '') || 'Picture';
const starts = (b: Uint8Array, ...bytes: number[]): boolean => bytes.every((v, i) => b[i] === v);

/** The resolution a JPEG or PNG names, or 0. */
export function dpiOf(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (starts(b, 0x89, 0x50)) {
    for (let at = 8; at + 12 < b.length; ) {
      const n = v.getUint32(at);
      const type = strFromU8(b.subarray(at + 4, at + 8));
      if (type === 'pHYs') return b[at + 16] === 1 ? Math.round(v.getUint32(at + 8) * 0.0254) : 0;
      if (type === 'IDAT') return 0;
      at += n + 12;
    }
    return 0;
  }
  if (starts(b, 0xff, 0xd8, 0xff, 0xe0) && strFromU8(b.subarray(6, 10)) === 'JFIF') {
    const n = v.getUint16(14);
    return b[13] === 1 ? n : b[13] === 2 ? Math.round(n * 2.54) : 0;
  }
  return 0;
}

export async function openPicture(name: string, bytes: Uint8Array, type = ''): Promise<Opened> {
  const ext = extension(name);
  const one = (b: Bitmap, dpi = 96, notes: string[] = []): Opened => ({ doc: newDoc(plain(name), b.width, b.height, [rasterLayer('Background', b.id)], dpi || 96), notes });
  if (starts(bytes, 0x38, 0x42, 0x50, 0x53)) return readPsdFile(name, bytes);
  if (starts(bytes, 0x50, 0x4b) && (ext === 'ora' || ext === 'bimg')) return ext === 'ora' ? readOra(name, bytes) : readOwn(name, bytes);
  if (ext === 'svg' || type === 'image/svg+xml') return one(await decodeSvg(bytes));
  if (starts(bytes, 0x47, 0x49, 0x46)) {
    const film = readGif(bytes);
    if (film.frames.length === 1) return one(pixelsOf(film.width, film.height, film.frames[0].data));
    const layers = film.frames.map((f, i) => rasterLayer(`Frame ${i + 1}`, pixelsOf(film.width, film.height, f.data).id, { visible: i === 0 }));
    const doc = newDoc(plain(name), film.width, film.height, layers);
    return { doc: { ...doc, active: [layers[0].id], frames: layers.map((l, i) => ({ layer: l.id, ms: film.frames[i].ms })) }, notes: [] };
  }
  if (RAW.includes(ext)) return one(await readRaw(bytes), 300);
  if (starts(bytes, 0x49, 0x49, 0x2a) || starts(bytes, 0x4d, 0x4d, 0, 0x2a)) {
    const pages = await readTiffPages(bytes);
    const layers = pages.map((p, i) => rasterLayer(pages.length > 1 ? `Page ${i + 1}` : 'Background', p.bitmap.id, { visible: i === 0 })).reverse();
    return { doc: newDoc(plain(name), Math.max(...pages.map((p) => p.bitmap.width)), Math.max(...pages.map((p) => p.bitmap.height)), layers, pages[0].dpi), notes: [] };
  }
  const { decodeHeif, isHeif } = await import('../heic');
  if (isHeif(bytes)) {
    const p = await decodeHeif(bytes);
    return one(pixelsOf(p.width, p.height, new Uint8ClampedArray(p.data as unknown as ArrayLike<number>)));
  }
  return one(await decode(new Blob([bytes as BlobPart], { type })), dpiOf(bytes));
}

export async function decodeSvg(bytes: Uint8Array, longest = 0): Promise<Bitmap> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new ToolError('This SVG drawing could not be read.');
    });
    let [w, h] = [img.naturalWidth || 1000, img.naturalHeight || 1000];
    const k = longest ? longest / Math.max(w, h) : Math.max(1, 1000 / Math.max(w, h));
    w = Math.round(w * k);
    h = Math.round(h * k);
    sized(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new ToolError('A drawing surface could not be made.');
    ctx.drawImage(img, 0, 0, w, h);
    return pixelsOf(w, h, ctx.getImageData(0, 0, w, h).data);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Camera files, developed with LibRaw: the camera's white balance, sRGB. */
async function readRaw(bytes: Uint8Array): Promise<Bitmap> {
  const { default: LibRaw } = await import('libraw-wasm');
  const raw = new LibRaw();
  try {
    await raw.open(bytes.slice(), { useCameraWb: true, outputColor: 1, outputBps: 8, userQual: 3, noAutoBright: false, autoBrightThr: 0.003 });
    const image = (await raw.imageData()) as { data: Uint8Array; width: number; height: number; colors?: number } | undefined;
    if (!image?.data) throw new ToolError('This camera file could not be developed.');
    sized(image.width, image.height);
    const n = image.width * image.height;
    const c = Math.round(image.data.length / n);
    const data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) data[i * 4 + k] = image.data[i * c + (c >= 3 ? k : 0)];
      data[i * 4 + 3] = 255;
    }
    return pixelsOf(image.width, image.height, data);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`This camera file could not be developed: ${(error as Error).message ?? error}.`);
  } finally {
    (raw as unknown as { dispose?: () => void }).dispose?.();
  }
}

/** Every page of a TIFF. */
export async function readTiffPages(bytes: Uint8Array): Promise<{ bitmap: Bitmap; dpi: number }[]> {
  const UTIF = await import('utif2');
  const buffer = bytes.slice().buffer;
  const pages = UTIF.decode(buffer);
  const out: { bitmap: Bitmap; dpi: number }[] = [];
  for (const page of pages) {
    const tags = page as unknown as Record<string, number[] | undefined>;
    // Small pictures of the pages themselves are left out.
    if ((tags.t254?.[0] ?? 0) & 1 && pages.length > 1) continue;
    UTIF.decodeImage(buffer, page);
    if (!page.width || !page.height) continue;
    sized(page.width, page.height);
    const res = tags.t282?.[0] ?? 0;
    out.push({ bitmap: pixelsOf(page.width, page.height, new Uint8ClampedArray(UTIF.toRGBA8(page))), dpi: Math.round(res * (tags.t296?.[0] === 3 ? 2.54 : 1)) || 96 });
  }
  if (!out.length) throw new ToolError('This TIFF file has no picture that can be read here.');
  return out;
}

/* ------------------------------------------------------------------------- GIF -- */

export interface Film {
  width: number;
  height: number;
  frames: { data: Uint8ClampedArray; ms: number }[];
}
/** Every frame as it is seen, with what earlier frames left. */
export function readGif(b: Uint8Array): Film {
  const u16 = (i: number) => b[i] | (b[i + 1] << 8);
  if (b.length < 13 || !/^GIF8[79]a/.test(strFromU8(b.subarray(0, 6)))) throw new ToolError('This is not a GIF file.');
  const [width, height] = [u16(6), u16(8)];
  sized(width, height);
  let at = 13;
  const colours = (flags: number): Uint8Array | null => {
    if (!(flags & 0x80)) return null;
    const n = 3 * 2 ** ((flags & 7) + 1);
    const t = b.subarray(at, at + n);
    at += n;
    return t;
  };
  const global = colours(b[10]);
  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames: Film['frames'] = [];
  let [ms, clear, dispose] = [100, -1, 0];
  while (at < b.length && b[at] !== 0x3b) {
    const kind = b[at++];
    if (kind === 0x21) {
      const label = b[at++];
      if (label === 0xf9 && b[at] === 4) {
        const f = b[at + 1];
        dispose = (f >> 2) & 7;
        ms = u16(at + 2) * 10 || 100;
        clear = f & 1 ? b[at + 4] : -1;
      }
      while (b[at]) at += b[at] + 1;
      at++;
      continue;
    }
    if (kind !== 0x2c) break;
    const [x, y, w, h] = [u16(at), u16(at + 2), u16(at + 4), u16(at + 6)];
    const flags = b[at + 8];
    at += 9;
    const table = colours(flags) ?? global ?? new Uint8Array(768);
    const least = b[at++];
    const data: number[] = [];
    while (b[at]) {
      for (let i = 1; i <= b[at]; i++) data.push(b[at + i]);
      at += b[at] + 1;
    }
    at++;
    const pixels = lzw(data, least, w * h);
    const before = dispose === 3 ? canvas.slice() : null;
    const rows = flags & 0x40 ? [0, 4, 2, 1].flatMap((s, i) => Array.from({ length: Math.ceil((h - s) / [8, 8, 4, 2][i]) }, (_, k) => s + k * [8, 8, 4, 2][i])) : null;
    for (let row = 0; row < h; row++) {
      const ty = y + (rows ? rows[row] : row);
      if (ty >= height) continue;
      for (let col = 0; col < w; col++) {
        const v = pixels[row * w + col];
        if (v === clear || x + col >= width) continue;
        const o = (ty * width + x + col) * 4;
        canvas[o] = table[v * 3];
        canvas[o + 1] = table[v * 3 + 1];
        canvas[o + 2] = table[v * 3 + 2];
        canvas[o + 3] = 255;
      }
    }
    frames.push({ data: canvas.slice(), ms });
    if (before) canvas.set(before);
    else if (dispose === 2) for (let row = 0; row < h; row++) canvas.fill(0, ((y + row) * width + x) * 4, ((y + row) * width + Math.min(width, x + w)) * 4);
    [ms, clear, dispose] = [100, -1, 0];
  }
  if (!frames.length) throw new ToolError('This GIF file has no picture in it.');
  return { width, height, frames };
}
function lzw(data: readonly number[], least: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  const clear = 1 << least;
  let bits = least + 1;
  let next = clear + 2;
  let old = -1;
  let first = 0;
  let buffer = 0;
  let have = 0;
  let o = 0;
  for (let i = 0; i < clear; i++) suffix[i] = i;
  for (const byte of data) {
    buffer |= byte << have;
    have += 8;
    while (have >= bits) {
      let code = buffer & ((1 << bits) - 1);
      buffer >>= bits;
      have -= bits;
      if (code === clear) {
        bits = least + 1;
        next = clear + 2;
        old = -1;
        continue;
      }
      if (code === clear + 1) return out;
      const now = code;
      let n = 0;
      if (old < 0) {
        first = code;
        if (o < size) out[o++] = code;
        old = code;
        continue;
      }
      if (code >= next) {
        stack[n++] = first;
        code = old;
      }
      while (code >= clear) {
        stack[n++] = suffix[code];
        code = prefix[code];
      }
      first = code;
      stack[n++] = first;
      while (n && o < size) out[o++] = stack[--n];
      if (next < 4096) {
        prefix[next] = old;
        suffix[next] = first;
        next++;
        if (next === 1 << bits && bits < 12) bits++;
      }
      old = now;
    }
  }
  return out;
}

/* ------------------------------------------------------------------- its own file -- */

/** Everything, changeable as before: the document as JSON, each bitmap packed without loss. */
export function writeOwn(doc: Doc, thumbnail?: Uint8Array): Uint8Array {
  const files: Zippable = {};
  const list: { id: string; width: number; height: number; channels: number }[] = [];
  const add = (id: string) => {
    if (list.some((b) => b.id === id)) return;
    const b = bitmap(id);
    list.push({ id, width: b.width, height: b.height, channels: b.channels });
    files[`pixels/${id}`] = [new Uint8Array(b.data.buffer, b.data.byteOffset, b.data.byteLength), { level: 3 }];
  };
  walk(doc.layers, (l) => {
    if (l.kind === 'raster') add(l.bitmap);
    if (l.mask) add(l.mask.bitmap);
    for (const f of l.filters) if (f.mask) add(f.mask);
  });
  for (const c of doc.channels) add(c.bitmap);
  files['picture.json'] = strToU8(JSON.stringify({ format: 'benchtop-image', version: 1, doc, bitmaps: list }));
  if (thumbnail) files['thumbnail.png'] = [thumbnail, { level: 0 }];
  return zipSync(files);
}
export function readOwn(name: string, bytes: Uint8Array): Opened {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new ToolError('This file is damaged.');
  }
  const head =
    files['picture.json'] &&
    (JSON.parse(strFromU8(files['picture.json'])) as { format?: string; version?: number; doc: Doc; bitmaps: { id: string; width: number; height: number; channels: 1 | 4 }[] });
  if (head?.format !== 'benchtop-image') throw new ToolError('This is not an Image Studio file.');
  if ((head.version ?? 1) > 1) throw new ToolError('This file was made by a newer version of Image Studio.');
  // New names, so that a file can be open twice.
  const names = new Map<string, string>();
  for (const b of head.bitmaps) {
    const data = files[`pixels/${b.id}`];
    if (!data || data.length !== b.width * b.height * b.channels) throw new ToolError('This file is damaged: some of its pixels are missing.');
    names.set(b.id, putBitmap({ width: b.width, height: b.height, channels: b.channels, data: new Uint8ClampedArray(data.slice().buffer) }).id);
  }
  const text = JSON.stringify(head.doc).replace(/"(b[0-9a-z]+)"/g, (all, id: string) => (names.has(id) ? `"${names.get(id)}"` : all));
  const doc = JSON.parse(text) as Doc;
  return { doc: { ...doc, id: newId(), name: plain(name) }, notes: [] };
}

/* ------------------------------------------------------------------- OpenRaster -- */

const ORA: Partial<Record<Blend, string>> = {
  normal: 'src-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'colour-dodge': 'color-dodge',
  'colour-burn': 'color-burn',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
  difference: 'difference',
  colour: 'color',
  luminosity: 'luminosity',
  hue: 'hue',
  saturation: 'saturation',
  add: 'plus',
};

async function readOra(name: string, bytes: Uint8Array): Promise<Opened> {
  const files = unzipSync(bytes);
  if (!files['stack.xml']) throw new ToolError('This is not an OpenRaster file.');
  const xml = new DOMParser().parseFromString(strFromU8(files['stack.xml']), 'text/xml');
  const image = xml.querySelector('image');
  const n = (e: Element, k: string, usual: number) => (e.hasAttribute(k) ? Number(e.getAttribute(k)) : usual);
  if (!image) throw new ToolError('This OpenRaster file has no picture.');
  const read = async (stack: Element): Promise<Layer[]> => {
    const out: Layer[] = [];
    // The first is the uppermost there.
    for (const e of [...stack.children].reverse()) {
      const blend = (Object.entries(ORA).find(([, v]) => `svg:${v}` === e.getAttribute('composite-op'))?.[0] ?? 'normal') as Blend;
      const base = { visible: e.getAttribute('visibility') !== 'hidden', opacity: n(e, 'opacity', 1), blend };
      if (e.tagName === 'stack')
        out.push(groupLayer(e.getAttribute('name') || 'Group', await read(e), { ...base, blend: blend === 'normal' && e.getAttribute('isolation') !== 'isolate' ? 'pass' : blend }));
      if (e.tagName === 'layer') {
        const src = files[e.getAttribute('src') ?? ''];
        if (!src) continue;
        const b = await decode(new Blob([src as BlobPart], { type: 'image/png' }));
        out.push(rasterLayer(e.getAttribute('name') || 'Layer', b.id, { ...base, x: n(e, 'x', 0), y: n(e, 'y', 0) }));
      }
    }
    return out;
  };
  const stack = [...image.children].find((c) => c.tagName === 'stack');
  const [w, h] = [n(image, 'w', 0), n(image, 'h', 0)];
  sized(w, h);
  return { doc: newDoc(plain(name), w, h, stack ? await read(stack) : [], n(image, 'xres', 96)), notes: [] };
}

/** What a layer looks like by itself (its text drawn, its filters done), at its place. */
export type Render = (layers: readonly Layer[]) => Uint8ClampedArray;

export async function writeOra(doc: Doc, render: Render): Promise<Uint8Array> {
  const files: Zippable = { mimetype: [strToU8('image/openraster'), { level: 0 }] };
  let count = 0;
  const attr = (t: string) => t.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const write = async (layers: readonly Layer[], pad: string): Promise<string> => {
    const out: string[] = [];
    for (const l of [...layers].reverse()) {
      const base = `name="${attr(l.name)}" opacity="${l.opacity.toFixed(3)}" visibility="${l.visible ? 'visible' : 'hidden'}" composite-op="svg:${ORA[l.blend === 'pass' ? 'normal' : l.blend] ?? 'src-over'}"`;
      if (l.kind === 'group') {
        out.push(`${pad}<stack ${base}${l.blend === 'pass' ? '' : ' isolation="isolate"'}>\n${await write(l.layers, `${pad}  `)}${pad}</stack>\n`);
        continue;
      }
      if (l.kind === 'adjust') continue;
      const own = pixelsOf(doc.width, doc.height, render([{ ...l, opacity: 1, blend: 'normal', visible: true, clip: false }]));
      const box = contentBox(own) ?? rect(0, 0, 1, 1);
      const file = `data/layer${count++}.png`;
      files[file] = [await writePng(box.w, box.h, copyOut(own, box)), { level: 0 }];
      out.push(`${pad}<layer ${base} x="${box.x}" y="${box.y}" src="${file}"/>\n`);
    }
    return out.join('');
  };
  const stack = await write(doc.layers, '    ');
  files['stack.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<image version="0.0.5" w="${doc.width}" h="${doc.height}" xres="${doc.dpi}" yres="${doc.dpi}">\n  <stack>\n${stack}  </stack>\n</image>\n`,
  );
  const flat = await writePng(doc.width, doc.height, render(doc.layers));
  files['mergedimage.png'] = [flat, { level: 0 }];
  files['Thumbnails/thumbnail.png'] = [await thumbnail(doc, render, 256), { level: 0 }];
  return zipSync(files);
}

export async function thumbnail(doc: Doc, render: Render, most: number): Promise<Uint8Array> {
  const k = Math.min(1, most / Math.max(doc.width, doc.height));
  const from = document.createElement('canvas');
  from.width = doc.width;
  from.height = doc.height;
  from.getContext('2d')?.putImageData(new ImageData(render(doc.layers) as Uint8ClampedArray<ArrayBuffer>, doc.width, doc.height), 0, 0);
  const to = document.createElement('canvas');
  to.width = Math.max(1, Math.round(doc.width * k));
  to.height = Math.max(1, Math.round(doc.height * k));
  const ctx = to.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new ToolError('A drawing surface could not be made.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, to.width, to.height);
  return writePng(to.width, to.height, ctx.getImageData(0, 0, to.width, to.height).data);
}

/* ------------------------------------------------------------------------- PNG -- */

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc(...parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { zlibSync } = await import('fflate');
  return zlibSync(data, { level: 6 });
}
/** A PNG with exactly these pixels, also where they are half transparent, and its size for printing. */
export async function writePng(width: number, height: number, data: Uint8ClampedArray, dpi = 0): Promise<Uint8Array> {
  let opaque = true;
  for (let i = 3; i < data.length; i += 4)
    if (data[i] !== 255) {
      opaque = false;
      break;
    }
  const c = opaque ? 3 : 4;
  const line = width * c;
  const raw = new Uint8Array((line + 1) * height);
  let above = new Uint8Array(line);
  let now = new Uint8Array(line);
  const tries = Array.from({ length: 3 }, () => new Uint8Array(line));
  for (let y = 0; y < height; y++) {
    for (let x = 0, i = y * width * 4, o = 0; x < width; x++, i += 4, o += c) {
      now[o] = data[i];
      now[o + 1] = data[i + 1];
      now[o + 2] = data[i + 2];
      if (c === 4) now[o + 3] = data[i + 3];
    }
    // Of three ways to store the line, the one with the smallest numbers.
    const sums = [0, 0, 0];
    for (let i = 0; i < line; i++) {
      const a = i >= c ? now[i - c] : 0;
      const b = above[i];
      const d = i >= c ? above[i - c] : 0;
      const p = a + b - d;
      const [pa, pb, pd] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - d)];
      const made = [(now[i] - a) & 255, (now[i] - b) & 255, (now[i] - (pa <= pb && pa <= pd ? a : pb <= pd ? b : d)) & 255];
      for (let k = 0; k < 3; k++) {
        tries[k][i] = made[k];
        sums[k] += made[k] < 128 ? made[k] : 256 - made[k];
      }
    }
    const best = sums.indexOf(Math.min(...sums));
    raw[y * (line + 1)] = [1, 2, 4][best];
    raw.set(tries[best], y * (line + 1) + 1);
    [above, now] = [now, above];
  }
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(body.length + 12);
    const v = new DataView(out.buffer);
    v.setUint32(0, body.length);
    out.set(strToU8(type), 4);
    out.set(body, 8);
    v.setUint32(body.length + 8, crc(out.subarray(4, body.length + 8)));
    return out;
  };
  const head = new Uint8Array(13);
  const v = new DataView(head.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  head.set([8, opaque ? 2 : 6, 0, 0, 0], 8);
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', head), chunk('sRGB', Uint8Array.of(0))];
  if (dpi) {
    const size = new Uint8Array(9);
    const s = new DataView(size.buffer);
    s.setUint32(0, Math.round(dpi / 0.0254));
    s.setUint32(4, Math.round(dpi / 0.0254));
    size[8] = 1;
    parts.push(chunk('pHYs', size));
  }
  parts.push(chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array()));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* ------------------------------------------------------------------------- PSD -- */

const PSD: readonly (readonly [Blend, string])[] = [
  ['pass', 'pass through'],
  ['normal', 'normal'],
  ['dissolve', 'dissolve'],
  ['darken', 'darken'],
  ['multiply', 'multiply'],
  ['colour-burn', 'color burn'],
  ['linear-burn', 'linear burn'],
  ['darker-colour', 'darker color'],
  ['lighten', 'lighten'],
  ['screen', 'screen'],
  ['colour-dodge', 'color dodge'],
  ['add', 'linear dodge'],
  ['lighter-colour', 'lighter color'],
  ['overlay', 'overlay'],
  ['soft-light', 'soft light'],
  ['hard-light', 'hard light'],
  ['vivid-light', 'vivid light'],
  ['linear-light', 'linear light'],
  ['pin-light', 'pin light'],
  ['hard-mix', 'hard mix'],
  ['difference', 'difference'],
  ['exclusion', 'exclusion'],
  ['subtract', 'subtract'],
  ['divide', 'divide'],
  ['hue', 'hue'],
  ['saturation', 'saturation'],
  ['colour', 'color'],
  ['luminosity', 'luminosity'],
];
const fromPsd = (m: string | undefined): Blend => PSD.find(([, n]) => n === m)?.[0] ?? 'normal';
const toPsd = (b: Blend) => (PSD.find(([o]) => o === b)?.[1] ?? 'normal') as NonNullable<PsdLayer['blendMode']>;

function colour(c: Color | undefined, usual = '#000000'): string {
  if (!c) return usual;
  if ('r' in c) return hex(c.r, c.g, c.b);
  if ('fr' in c) return hex(c.fr * 255, c.fg * 255, c.fb * 255);
  if ('c' in c) return hex(255 * (1 - c.c / 255) * (1 - c.k / 255), 255 * (1 - c.m / 255) * (1 - c.k / 255), 255 * (1 - c.y / 255) * (1 - c.k / 255));
  if ('k' in c) return hex(255 - c.k, 255 - c.k, 255 - c.k);
  return usual;
}
const rgb255 = (h: string) => {
  const [r, g, b] = rgb(h);
  return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
};
const px = (v: { value: number } | undefined, usual = 0): number => v?.value ?? usual;
const HUES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;
const PARTS = [...HUES, 'whites', 'neutrals', 'blacks'] as const;

function adjustmentFrom(a: NonNullable<PsdLayer['adjustment']>): { id: string; values: Values } | null {
  const of = (id: string, more: Record<string, Values[string]>) => ({ id, values: { ...defaults(ADJUSTMENTS.find((x) => x.id === id)?.params ?? []), ...more } });
  const set = (l: { shadowInput: number; highlightInput: number; shadowOutput: number; highlightOutput: number; midtoneInput: number } | undefined): LevelSet =>
    l ? { black: l.shadowInput, white: l.highlightInput, gamma: l.midtoneInput, outBlack: l.shadowOutput, outWhite: l.highlightOutput } : FLAT;
  const line = (c: { input: number; output: number }[] | undefined) =>
    c?.length
      ? c.map((p) => ({ x: p.input, y: p.output }))
      : [
          { x: 0, y: 0 },
          { x: 255, y: 255 },
        ];
  switch (a.type) {
    case 'brightness/contrast':
      return of('brightness', { brightness: Math.max(-100, Math.min(100, (a.brightness ?? 0) / 1.5)), contrast: a.contrast ?? 0 });
    case 'levels':
      return of('levels', { levels: { all: set(a.channels?.[0]), red: set(a.channels?.[1]), green: set(a.channels?.[2]), blue: set(a.channels?.[3]) } satisfies Levels });
    case 'curves':
      return of('curves', { curves: { all: line(a.channels?.[0]), red: line(a.channels?.[1]), green: line(a.channels?.[2]), blue: line(a.channels?.[3]) } satisfies Curves });
    case 'exposure':
      return of('exposure', { exposure: a.exposure ?? 0, offset: a.offset ?? 0, gamma: a.gamma ?? 1 });
    case 'vibrance':
      return of('vibrance', { vibrance: a.vibrance ?? 0, saturation: a.saturation ?? 0 });
    case 'hue/saturation': {
      const m = a.colorize ? a.colorization : a.master;
      const parts: Record<string, number> = {};
      HUES.forEach((h, i) => {
        const c = a[h];
        if (c) Object.assign(parts, { [`h${i}`]: c.hue, [`s${i}`]: c.saturation, [`l${i}`]: c.lightness });
      });
      return of('hue', {
        hue: a.colorize && (m?.hue ?? 0) > 180 ? (m?.hue ?? 0) - 360 : (m?.hue ?? 0),
        saturation: m?.saturation ?? 0,
        lightness: m?.lightness ?? 0,
        colourise: !!a.colorize,
        ...parts,
      });
    }
    case 'color balance': {
      const v: Record<string, Values[string]> = { keep: a.preserveLuminosity !== false };
      [a.shadows, a.midtones, a.highlights].forEach((t, i) => {
        if (t) Object.assign(v, { [`cr${i}`]: t.cyanRed, [`mg${i}`]: t.magentaGreen, [`yb${i}`]: t.yellowBlue });
      });
      return of('colour-balance', v);
    }
    case 'black & white':
      return of('black-white', { ...Object.fromEntries(HUES.map((h, i) => [`w${i}`, a[h] ?? 50])), tinted: !!a.useTint, tint: colour(a.tintColor, '#e1d3b3') });
    case 'photo filter':
      return of('photo-filter', { colour: colour(a.color, '#ec8a00'), density: a.density ?? 25, keep: a.preserveLuminosity !== false });
    case 'channel mixer': {
      const v: Record<string, Values[string]> = { mono: !!a.monochrome };
      (a.monochrome ? [a.gray, a.gray, a.gray] : [a.red, a.green, a.blue]).forEach((c, i) => {
        if (c) Object.assign(v, { [`m${i}0`]: c.red, [`m${i}1`]: c.green, [`m${i}2`]: c.blue, [`k${i}`]: c.constant });
      });
      return of('channel-mixer', v);
    }
    case 'invert':
      return of('invert', {});
    case 'posterize':
      return of('posterise', { levels: Math.min(32, a.levels ?? 4) });
    case 'threshold':
      return of('threshold', { level: a.level ?? 128 });
    case 'gradient map':
      return of('gradient-map', { gradient: (a.colorStops ?? []).map((s) => ({ at: s.location > 1 ? s.location / 4096 : s.location, colour: colour(s.color) })), turn: !!a.reverse });
    case 'selective color': {
      const v: Record<string, Values[string]> = { relative: a.mode !== 'absolute' };
      PARTS.forEach((p, i) => {
        const c = a[p];
        if (c) Object.assign(v, { [`c${i}`]: c.c, [`m${i}`]: c.m, [`y${i}`]: c.y, [`k${i}`]: c.k });
      });
      return of('selective', v);
    }
    case 'color lookup':
      if (a.lut3DFileData && a.lutFormat === 'cube')
        try {
          return of('lookup', { lut: readCube(a.lut3DFileName ?? 'Table', strFromU8(a.lut3DFileData)) });
        } catch {
          return null;
        }
      return null;
    default:
      return null;
  }
}
function adjustmentTo(id: string, v: Values): PsdLayer['adjustment'] | null {
  const n = (k: string) => Number(v[k] ?? 0);
  switch (id) {
    case 'brightness':
      return { type: 'brightness/contrast', brightness: Math.round(n('brightness') * 1.5), contrast: n('contrast') };
    case 'levels': {
      const l = v.levels as Levels;
      return {
        type: 'levels',
        channels: [l.all, l.red, l.green, l.blue].map((c) => ({ shadowInput: c.black, highlightInput: c.white, midtoneInput: c.gamma, shadowOutput: c.outBlack, highlightOutput: c.outWhite })),
      };
    }
    case 'curves': {
      const c = v.curves as Curves;
      return { type: 'curves', channels: [c.all, c.red, c.green, c.blue].map((l) => l.map((p) => ({ input: Math.round(p.x), output: Math.round(p.y) }))) };
    }
    case 'exposure':
      return { type: 'exposure', exposure: n('exposure'), offset: n('offset'), gamma: n('gamma') };
    case 'vibrance':
      return { type: 'vibrance', vibrance: n('vibrance'), saturation: n('saturation') };
    case 'hue': {
      const one = { hue: n('hue'), saturation: n('saturation'), lightness: n('lightness') };
      const part = (i: number) => ({
        a: (i * 60 + 315) % 360,
        b: (i * 60 + 345) % 360,
        c: (i * 60 + 15) % 360,
        d: (i * 60 + 45) % 360,
        hue: n(`h${i}`),
        saturation: n(`s${i}`),
        lightness: n(`l${i}`),
      });
      return {
        type: 'hue/saturation',
        colorize: !!v.colourise,
        colorization: v.colourise ? { ...one, hue: (one.hue + 360) % 360 } : { hue: 0, saturation: 25, lightness: 0 },
        master: { a: 0, b: 0, c: 0, d: 0, ...(v.colourise ? { hue: 0, saturation: 0, lightness: 0 } : one) },
        ...Object.fromEntries(HUES.map((h, i) => [h, part(i)])),
      } as PsdLayer['adjustment'];
    }
    case 'colour-balance': {
      const t = (i: number) => ({ cyanRed: n(`cr${i}`), magentaGreen: n(`mg${i}`), yellowBlue: n(`yb${i}`) });
      return { type: 'color balance', shadows: t(0), midtones: t(1), highlights: t(2), preserveLuminosity: !!v.keep };
    }
    case 'black-white':
      return { type: 'black & white', ...(Object.fromEntries(HUES.map((h, i) => [h, n(`w${i}`)])) as Record<(typeof HUES)[number], number>), useTint: !!v.tinted, tintColor: rgb255(String(v.tint)) };
    case 'photo-filter':
      return { type: 'photo filter', color: rgb255(String(v.colour)), density: n('density'), preserveLuminosity: !!v.keep };
    case 'channel-mixer': {
      const c = (i: number) => ({ red: n(`m${i}0`), green: n(`m${i}1`), blue: n(`m${i}2`), constant: n(`k${i}`) });
      return { type: 'channel mixer', monochrome: !!v.mono, red: c(0), green: c(1), blue: c(2), gray: c(0) };
    }
    case 'invert':
      return { type: 'invert' };
    case 'posterise':
      return { type: 'posterize', levels: n('levels') };
    case 'threshold':
      return { type: 'threshold', level: n('level') };
    case 'gradient-map':
      return {
        type: 'gradient map',
        gradientType: 'solid',
        reverse: !!v.turn,
        smoothness: 4096,
        colorStops: (v.gradient as GradientStop[]).map((s) => ({ color: rgb255(s.colour), location: s.at, midpoint: 0.5 })),
        opacityStops: [0, 1].map((location) => ({ opacity: 1, location, midpoint: 0.5 })),
      };
    case 'selective':
      return {
        type: 'selective color',
        mode: v.relative ? 'relative' : 'absolute',
        ...(Object.fromEntries(PARTS.map((p, i) => [p, { c: n(`c${i}`), m: n(`m${i}`), y: n(`y${i}`), k: n(`k${i}`) }])) as Record<
          (typeof PARTS)[number],
          { c: number; m: number; y: number; k: number }
        >),
      };
    default:
      return null;
  }
}

function effectsFrom(e: LayerEffectsInfo | undefined): Effect[] {
  if (!e || e.disabled) return [];
  const out: Effect[] = [];
  for (const [list, kind] of [
    [e.dropShadow, 'shadow'],
    [e.innerShadow, 'inner-shadow'],
  ] as const)
    for (const s of list ?? [])
      out.push({
        kind,
        on: s.enabled !== false,
        blend: fromPsd(s.blendMode ?? 'multiply'),
        colour: colour(s.color),
        opacity: Math.round((s.opacity ?? 0.75) * 100),
        angle: s.angle ?? 120,
        distance: px(s.distance, 5),
        spread: px(s.choke),
        size: px(s.size, 5),
      });
  for (const [g, kind] of [
    [e.outerGlow, 'glow'],
    [e.innerGlow, 'inner-glow'],
  ] as const)
    if (g)
      out.push({
        kind,
        on: g.enabled !== false,
        blend: fromPsd(g.blendMode ?? 'screen'),
        colour: colour(g.color, '#ffffbe'),
        opacity: Math.round((g.opacity ?? 0.75) * 100),
        spread: px(g.choke),
        size: px(g.size, 5),
      });
  if (e.bevel)
    out.push({
      kind: 'bevel',
      on: e.bevel.enabled !== false,
      angle: e.bevel.angle ?? 120,
      altitude: e.bevel.altitude ?? 30,
      depth: e.bevel.strength ?? 100,
      size: px(e.bevel.size, 5),
      soften: px(e.bevel.soften),
      light: colour(e.bevel.highlightColor, '#ffffff'),
      dark: colour(e.bevel.shadowColor),
      lightOpacity: Math.round((e.bevel.highlightOpacity ?? 0.75) * 100),
      darkOpacity: Math.round((e.bevel.shadowOpacity ?? 0.75) * 100),
      form: e.bevel.style === 'outer bevel' ? 'outer' : e.bevel.style === 'inner bevel' ? 'inner' : 'emboss',
    });
  for (const f of e.solidFill ?? []) out.push({ kind: 'overlay', on: f.enabled !== false, blend: fromPsd(f.blendMode), colour: colour(f.color), opacity: Math.round((f.opacity ?? 1) * 100) });
  for (const g of e.gradientOverlay ?? []) {
    if (g.gradient?.type !== 'solid') continue;
    const stops = g.gradient.colorStops.map((s) => ({ at: g.reverse ? 1 - s.location : s.location, colour: colour(s.color) }));
    out.push({
      kind: 'gradient',
      on: g.enabled !== false,
      blend: fromPsd(g.blendMode),
      gradient: { kind: (g.type === 'shape burst' ? 'radial' : (g.type ?? 'linear')) as GradientKindOnly, stops },
      angle: g.angle ?? 90,
      scale: g.scale ?? 100,
      opacity: Math.round((g.opacity ?? 1) * 100),
    });
  }
  for (const s of e.stroke ?? [])
    out.push({
      kind: 'stroke',
      on: s.enabled !== false,
      blend: fromPsd(s.blendMode),
      colour: colour(s.color),
      opacity: Math.round((s.opacity ?? 1) * 100),
      size: px(s.size, 3),
      place: s.position === 'center' ? 'centre' : (s.position ?? 'outside'),
    });
  return out;
}
function effectsTo(list: readonly Effect[]): LayerEffectsInfo | undefined {
  if (!list.length) return undefined;
  const p = (value: number) => ({ units: 'Pixels' as const, value });
  const out: LayerEffectsInfo = { scale: 1 };
  for (const e of list) {
    const base = 'blend' in e ? { present: true, showInDialog: true, enabled: e.on, blendMode: toPsd(e.blend), opacity: e.opacity / 100 } : { present: true, showInDialog: true, enabled: e.on };
    if (e.kind === 'shadow' || e.kind === 'inner-shadow') {
      const s = {
        ...base,
        color: rgb255(e.colour),
        angle: e.angle,
        distance: p(e.distance),
        size: p(e.size),
        choke: p(e.spread),
        useGlobalLight: false,
        antialiased: false,
        ...(e.kind === 'shadow' ? { layerConceals: true } : {}),
      };
      if (e.kind === 'shadow') out.dropShadow = [...(out.dropShadow ?? []), s];
      else out.innerShadow = [...(out.innerShadow ?? []), s];
    } else if (e.kind === 'glow') out.outerGlow = { ...base, color: rgb255(e.colour), size: p(e.size), choke: p(e.spread), technique: 'softer', range: 50, noise: 0, jitter: 0, antialiased: false };
    else if (e.kind === 'inner-glow')
      out.innerGlow = { ...base, color: rgb255(e.colour), size: p(e.size), choke: p(e.spread), technique: 'softer', source: 'edge', range: 50, noise: 0, jitter: 0, antialiased: false };
    else if (e.kind === 'bevel')
      out.bevel = {
        present: true,
        showInDialog: true,
        enabled: e.on,
        size: p(e.size),
        soften: p(e.soften),
        strength: e.depth,
        angle: e.angle,
        altitude: e.altitude,
        useGlobalLight: false,
        highlightBlendMode: 'screen',
        shadowBlendMode: 'multiply',
        highlightColor: rgb255(e.light),
        shadowColor: rgb255(e.dark),
        highlightOpacity: e.lightOpacity / 100,
        shadowOpacity: e.darkOpacity / 100,
        style: e.form === 'inner' ? 'inner bevel' : e.form === 'outer' ? 'outer bevel' : 'emboss',
        technique: 'smooth',
        direction: 'up',
        useTexture: false,
        useShape: false,
        antialiasGloss: false,
      };
    else if (e.kind === 'overlay') out.solidFill = [...(out.solidFill ?? []), { ...base, color: rgb255(e.colour) }];
    else if (e.kind === 'gradient')
      out.gradientOverlay = [
        ...(out.gradientOverlay ?? []),
        {
          ...base,
          type: e.gradient.kind,
          angle: e.angle,
          scale: e.scale,
          reverse: false,
          dither: false,
          align: true,
          offset: { x: 0, y: 0 },
          gradient: {
            name: 'Gradient',
            type: 'solid',
            smoothness: 1,
            colorStops: e.gradient.stops.map((s) => ({ color: rgb255(s.colour), location: s.at, midpoint: 0.5 })),
            opacityStops: e.gradient.stops.map((s) => ({ opacity: opacityIn(s.colour), location: s.at, midpoint: 0.5 })),
          },
        },
      ];
    else out.stroke = [...(out.stroke ?? []), { ...base, size: p(e.size), position: e.place === 'centre' ? 'center' : e.place, fillType: 'color', color: rgb255(e.colour) }];
  }
  return out;
}

export async function readPsdFile(name: string, bytes: Uint8Array): Promise<Opened> {
  const { readPsd } = await import('ag-psd');
  let psd: Psd;
  try {
    psd = readPsd(bytes, { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true, skipCompositeImageData: false });
  } catch (error) {
    throw new ToolError(`This Photoshop file could not be read: ${(error as Error).message}.`);
  }
  sized(psd.width, psd.height);
  const notes = new Set<string>();
  const eight = (d: ArrayLike<number>, size: number): Uint8ClampedArray => {
    if (d instanceof Uint8ClampedArray || d instanceof Uint8Array) return new Uint8ClampedArray(d.buffer.slice(d.byteOffset, d.byteOffset + size));
    const out = new Uint8ClampedArray(size);
    const k = d instanceof Uint16Array ? 1 / 257 : 255;
    for (let i = 0; i < size; i++) out[i] = d[i] * k;
    return out;
  };
  const read = (list: readonly PsdLayer[]): Layer[] =>
    list.map((l): Layer => {
      const base = {
        visible: !l.hidden,
        opacity: l.opacity ?? 1,
        blend: fromPsd(l.blendMode),
        clip: !!l.clipping,
        lockAlpha: !!l.transparencyProtected,
        effects: effectsFrom(l.effects),
        mask: null as Mask | null,
      };
      const m = l.mask?.imageData;
      if (m && l.mask) {
        const own = putBitmap({
          width: m.width,
          height: m.height,
          channels: 1,
          data: Uint8ClampedArray.from({ length: m.width * m.height }, (_, i) => eight(m.data.subarray(i * 4, i * 4 + 1), 1)[0]),
        });
        const whole = reframe(own, l.mask.left ?? 0, l.mask.top ?? 0, psd.width, psd.height, l.mask.defaultColor ?? 0);
        base.mask = { bitmap: whole.id, on: !l.mask.disabled, linked: true };
      }
      const label = l.name || 'Layer';
      if (l.children) return groupLayer(label, read(l.children), { ...base, open: l.opened ?? false });
      if (l.adjustment) {
        const a = adjustmentFrom(l.adjustment);
        if (a) return adjustLayer(label, a.id, a.values, base);
        notes.add(`The adjustment “${label}” (${l.adjustment.type}) is not known here; it is left out.`);
        return adjustLayer(label, 'invert', {}, { ...base, visible: false });
      }
      if (l.vectorFill?.type === 'color' && !l.vectorMask) return fillLayer(label, colour(l.vectorFill.color), base);
      const p = l.imageData;
      const b =
        p?.width && p.height
          ? putBitmap({ width: p.width, height: p.height, channels: 4, data: eight(p.data, p.width * p.height * 4) })
          : putBitmap({ width: 1, height: 1, channels: 4, data: new Uint8ClampedArray(4) });
      if (l.text?.text) {
        const s = l.text.style ?? l.text.styleRuns?.[0]?.style;
        const t = l.text.transform ?? [1, 0, 0, 1, l.left ?? 0, l.top ?? 0];
        const size = (s?.fontSize ?? 24) * Math.hypot(t[2], t[3]);
        // As pixels it looks just as it did; the text beside it can be made live again.
        notes.add('Texts were kept as pictures, just as they looked. Their words are in the layers’ names.');
        void textLayer({ size });
        return rasterLayer(l.text.text.replace(/\s+/g, ' ').slice(0, 60), b.id, { ...base, x: l.left ?? 0, y: l.top ?? 0 });
      }
      if (l.placedLayer) notes.add('Smart objects were kept as pictures.');
      return rasterLayer(label, b.id, { ...base, x: l.left ?? 0, y: l.top ?? 0 });
    });
  let layers = psd.children?.length ? read(psd.children) : [];
  if (!layers.length && psd.imageData) layers = [rasterLayer('Background', pixelsOf(psd.width, psd.height, eight(psd.imageData.data, psd.width * psd.height * 4)).id)];
  if (!layers.length) throw new ToolError('This Photoshop file has no picture that can be read here.');
  if ((psd.bitsPerChannel ?? 8) > 8) notes.add(`The file has ${psd.bitsPerChannel} bits a channel; here it has 8.`);
  const dpi = psd.imageResources?.resolutionInfo?.horizontalResolution ?? 96;
  return { doc: newDoc(plain(name), psd.width, psd.height, layers, Math.round(dpi)), notes: [...notes] };
}

export async function writePsdFile(doc: Doc, render: Render): Promise<{ bytes: Uint8Array; notes: string[] }> {
  const { writePsdUint8Array } = await import('ag-psd');
  const notes = new Set<string>();
  const write = (layers: readonly Layer[]): PsdLayer[] => {
    const out: PsdLayer[] = [];
    for (const l of layers) {
      const base: PsdLayer = { name: l.name, hidden: !l.visible, opacity: l.opacity, blendMode: toPsd(l.blend), clipping: l.clip, transparencyProtected: l.lockAlpha, effects: effectsTo(l.effects) };
      if (l.mask) {
        const m = bitmap(l.mask.bitmap);
        const four = new Uint8ClampedArray(m.width * m.height * 4);
        for (let i = 0; i < m.data.length; i++) {
          four[i * 4] = m.data[i];
          four[i * 4 + 1] = m.data[i];
          four[i * 4 + 2] = m.data[i];
          four[i * 4 + 3] = 255;
        }
        base.mask = { top: 0, left: 0, bottom: m.height, right: m.width, defaultColor: 0, disabled: !l.mask.on, imageData: { width: m.width, height: m.height, data: four } };
      }
      if (l.kind === 'group') {
        out.push({ ...base, opened: l.open, children: write(l.layers) });
        continue;
      }
      if (l.kind === 'adjust') {
        const a = adjustmentTo(l.effect, l.values);
        if (a) out.push({ ...base, adjustment: a });
        else notes.add(`Photoshop has no layer like “${l.name}”; it is left out. The finished picture in the file shows it.`);
        continue;
      }
      if (l.kind === 'fill' && !l.gradient) {
        out.push({ ...base, vectorFill: { type: 'color', color: rgb255(l.colour) } });
        continue;
      }
      if (l.filters.some((f) => f.on)) notes.add('Filters of single layers are worked into their pixels.');
      const own = pixelsOf(doc.width, doc.height, render([{ ...l, opacity: 1, blend: 'normal', visible: true, clip: false, mask: null, effects: [] }]));
      const box = contentBox(own);
      if (!box) out.push(base);
      else out.push({ ...base, left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h, imageData: { width: box.w, height: box.h, data: copyOut(own, box) } });
    }
    return out;
  };
  const psd: Psd = {
    width: doc.width,
    height: doc.height,
    children: write(doc.layers),
    imageData: { width: doc.width, height: doc.height, data: render(doc.layers) },
    imageResources: {
      resolutionInfo: { horizontalResolution: doc.dpi, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches', verticalResolution: doc.dpi, verticalResolutionUnit: 'PPI', heightUnit: 'Inches' },
    },
  };
  return { bytes: writePsdUint8Array(psd, { noBackground: true, psb: doc.width > 30_000 || doc.height > 30_000 }), notes: [...notes] };
}
export type { Lut };
