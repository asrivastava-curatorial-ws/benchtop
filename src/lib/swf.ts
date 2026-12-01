/** Reading Flash SWF files: header, tags, ActionScript presence, strings, and embedded pictures, sounds and fonts (what swfdump, swfextract and swfstrings do). */
import { unzlibSync } from 'fflate';
import { ToolError } from './errors';
import { encodePng } from './metadata';

export const TAG_NAMES: Record<number, string> = {
  0: 'End',
  1: 'ShowFrame',
  2: 'DefineShape',
  4: 'PlaceObject',
  5: 'RemoveObject',
  6: 'DefineBits',
  7: 'DefineButton',
  8: 'JPEGTables',
  9: 'SetBackgroundColor',
  10: 'DefineFont',
  11: 'DefineText',
  12: 'DoAction',
  13: 'DefineFontInfo',
  14: 'DefineSound',
  15: 'StartSound',
  17: 'DefineButtonSound',
  18: 'SoundStreamHead',
  19: 'SoundStreamBlock',
  20: 'DefineBitsLossless',
  21: 'DefineBitsJPEG2',
  22: 'DefineShape2',
  24: 'Protect',
  26: 'PlaceObject2',
  28: 'RemoveObject2',
  32: 'DefineShape3',
  33: 'DefineText2',
  34: 'DefineButton2',
  35: 'DefineBitsJPEG3',
  36: 'DefineBitsLossless2',
  37: 'DefineEditText',
  39: 'DefineSprite',
  41: 'ProductInfo',
  43: 'FrameLabel',
  45: 'SoundStreamHead2',
  46: 'DefineMorphShape',
  48: 'DefineFont2',
  56: 'ExportAssets',
  57: 'ImportAssets',
  58: 'EnableDebugger',
  59: 'DoInitAction',
  60: 'DefineVideoStream',
  61: 'VideoFrame',
  62: 'DefineFontInfo2',
  64: 'EnableDebugger2',
  65: 'ScriptLimits',
  66: 'SetTabIndex',
  69: 'FileAttributes',
  70: 'PlaceObject3',
  71: 'ImportAssets2',
  73: 'DefineFontAlignZones',
  74: 'CSMTextSettings',
  75: 'DefineFont3',
  76: 'SymbolClass',
  77: 'Metadata',
  78: 'DefineScalingGrid',
  82: 'DoABC',
  83: 'DefineShape4',
  84: 'DefineMorphShape2',
  86: 'DefineSceneAndFrameLabelData',
  87: 'DefineBinaryData',
  88: 'DefineFontName',
  89: 'StartSound2',
  90: 'DefineBitsJPEG4',
  91: 'DefineFont4',
  93: 'EnableTelemetry',
};

export interface SwfTag {
  readonly code: number;
  readonly name: string;
  readonly offset: number;
  readonly length: number;
  readonly body: Uint8Array;
}

export interface Swf {
  readonly compression: 'none' | 'zlib' | 'lzma';
  readonly version: number;
  readonly fileLength: number;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  readonly frameCount: number;
  readonly tags: SwfTag[];
  readonly background?: string;
  readonly as3: boolean;
  readonly useNetwork: boolean;
}

class Bits {
  private bit = 0;
  constructor(
    private readonly b: Uint8Array,
    public pos: number,
  ) {}
  read(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.pos] ?? 0;
      v = (v << 1) | ((byte >> (7 - this.bit)) & 1);
      this.bit += 1;
      if (this.bit === 8) {
        this.bit = 0;
        this.pos += 1;
      }
    }
    return v >>> 0;
  }
  align(): number {
    if (this.bit) {
      this.bit = 0;
      this.pos += 1;
    }
    return this.pos;
  }
}

export function readSwf(file: Uint8Array): Swf {
  const sig = String.fromCharCode(file[0] ?? 0, file[1] ?? 0, file[2] ?? 0);
  if (!['FWS', 'CWS', 'ZWS'].includes(sig)) throw new ToolError('This is not a SWF file (it should start with FWS, CWS or ZWS).');
  const version = file[3] ?? 0;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const fileLength = view.getUint32(4, true);
  let body: Uint8Array;
  if (sig === 'FWS') body = file.subarray(8);
  else if (sig === 'CWS') {
    try {
      body = unzlibSync(file.subarray(8));
    } catch {
      throw new ToolError('The compressed part of this SWF is damaged.');
    }
  } else throw new ToolError('This SWF is LZMA-compressed (ZWS, Flash Player 11+). Benchtop reads uncompressed and zlib-compressed SWF; play it in the bundled Ruffle player instead.');
  const bits = new Bits(body, 0);
  const nbits = bits.read(5);
  const rect = [0, 0, 0, 0].map(() => {
    const v = bits.read(nbits);
    return v & (1 << (nbits - 1)) ? v - (1 << nbits) : v;
  });
  let pos = bits.align();
  const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const frameRate = bv.getUint16(pos, true) / 256;
  const frameCount = bv.getUint16(pos + 2, true);
  pos += 4;
  const tags: SwfTag[] = [];
  let background: string | undefined;
  let as3 = false;
  let useNetwork = false;
  while (pos + 2 <= body.length) {
    const head = bv.getUint16(pos, true);
    let length = head & 0x3f;
    const code = head >> 6;
    let start = pos + 2;
    if (length === 0x3f) {
      length = bv.getUint32(start, true);
      start += 4;
    }
    if (start + length > body.length) break;
    const tagBody = body.subarray(start, start + length);
    tags.push({ code, name: TAG_NAMES[code] ?? `Unknown(${code})`, offset: pos + 8, length, body: tagBody });
    if (code === 9) background = `#${Array.from(tagBody.subarray(0, 3), (x) => x.toString(16).padStart(2, '0')).join('')}`;
    if (code === 69) {
      as3 = ((tagBody[0] ?? 0) & 0x08) !== 0;
      useNetwork = ((tagBody[0] ?? 0) & 0x01) !== 0;
    }
    pos = start + length;
    if (code === 0) break;
  }
  return {
    compression: sig === 'FWS' ? 'none' : sig === 'CWS' ? 'zlib' : 'lzma',
    version,
    fileLength,
    width: (rect[1] as number) / 20 - (rect[0] as number) / 20,
    height: (rect[3] as number) / 20 - (rect[2] as number) / 20,
    frameRate,
    frameCount,
    tags,
    background,
    as3,
    useNetwork,
  };
}

export interface Asset {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly kind: 'image' | 'sound' | 'binary' | 'text';
  readonly note?: string;
}

const id16 = (b: Uint8Array): number => (b[0] ?? 0) | ((b[1] ?? 0) << 8);

/** Strips the erroneous FF D9 FF D8 header some SWF JPEGs carry. */
function cleanJpeg(b: Uint8Array): Uint8Array {
  if (b[0] === 0xff && b[1] === 0xd9 && b[2] === 0xff && b[3] === 0xd8) return b.subarray(4);
  return b;
}

/** Embedded pictures (JPEG as is, lossless bitmaps as PNG), MP3 sounds and binary data, like swfextract. */
export function extractAssets(swf: Swf): Asset[] {
  const out: Asset[] = [];
  let tables: Uint8Array | null = null;
  const names = new Map<number, string>();
  for (const t of swf.tags)
    if (t.code === 76 || t.code === 56) {
      const n = id16(t.body);
      let p = 2;
      for (let i = 0; i < n && p < t.body.length; i++) {
        const id = id16(t.body.subarray(p));
        p += 2;
        const end = t.body.indexOf(0, p);
        names.set(id, new TextDecoder().decode(t.body.subarray(p, end < 0 ? t.body.length : end)));
        p = (end < 0 ? t.body.length : end) + 1;
      }
    }
  const label = (id: number, ext: string) => `${id}${names.get(id) ? `-${names.get(id)?.replace(/[^\w.-]+/g, '_')}` : ''}.${ext}`;
  for (const t of swf.tags) {
    const id = id16(t.body);
    if (t.code === 8) tables = t.body;
    else if (t.code === 6) {
      const data = cleanJpeg(t.body.subarray(2));
      const head = tables ? cleanJpeg(tables) : null;
      // DefineBits shares JPEGTables: tables (without their end marker) then the image (without its start marker).
      const joined = head ? new Uint8Array([...head.subarray(0, head.length - 2), ...data.subarray(2)]) : data;
      out.push({ name: `images/${label(id, 'jpg')}`, bytes: joined, kind: 'image' });
    } else if (t.code === 21 || t.code === 35 || t.code === 90) {
      const size = t.code === 21 ? t.body.length - 2 : new DataView(t.body.buffer, t.body.byteOffset + 2, 4).getUint32(0, true);
      const start = t.code === 90 ? 10 : t.code === 35 ? 6 : 2;
      const data = cleanJpeg(t.body.subarray(start, start + size));
      const isPng = data[0] === 0x89 && data[1] === 0x50;
      const isGif = data[0] === 0x47 && data[1] === 0x49;
      out.push({
        name: `images/${label(id, isPng ? 'png' : isGif ? 'gif' : 'jpg')}`,
        bytes: data,
        kind: 'image',
        note: t.code !== 21 && !isPng && !isGif ? 'its transparency mask is stored separately and not applied' : undefined,
      });
    } else if (t.code === 20 || t.code === 36) {
      const format = t.body[2];
      const w = id16(t.body.subarray(3));
      const h = id16(t.body.subarray(5));
      try {
        if (format === 5) {
          const px = unzlibSync(t.body.subarray(7));
          const rgba = new Uint8Array(w * h * 4);
          for (let i = 0; i < w * h; i++) {
            const a = t.code === 36 ? (px[i * 4] ?? 255) : 255;
            // DefineBitsLossless2 colours are premultiplied by alpha.
            const un = (c: number) => (a && t.code === 36 ? Math.min(255, Math.round((c * 255) / a)) : c);
            rgba[i * 4] = un(px[i * 4 + 1] ?? 0);
            rgba[i * 4 + 1] = un(px[i * 4 + 2] ?? 0);
            rgba[i * 4 + 2] = un(px[i * 4 + 3] ?? 0);
            rgba[i * 4 + 3] = a;
          }
          out.push({ name: `images/${label(id, 'png')}`, bytes: encodePng(w, h, rgba), kind: 'image' });
        } else if (format === 3) {
          const colours = (t.body[7] ?? 0) + 1;
          const px = unzlibSync(t.body.subarray(8));
          const stride = t.code === 36 ? 4 : 3;
          const rowBytes = (w + 3) & ~3;
          const rgba = new Uint8Array(w * h * 4);
          for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
              const c = px[colours * stride + y * rowBytes + x] ?? 0;
              const o = (y * w + x) * 4;
              rgba[o] = px[c * stride] ?? 0;
              rgba[o + 1] = px[c * stride + 1] ?? 0;
              rgba[o + 2] = px[c * stride + 2] ?? 0;
              rgba[o + 3] = stride === 4 ? (px[c * stride + 3] ?? 255) : 255;
            }
          out.push({ name: `images/${label(id, 'png')}`, bytes: encodePng(w, h, rgba), kind: 'image' });
        }
      } catch {
        /* a damaged bitmap is skipped */
      }
    } else if (t.code === 14) {
      const flags = t.body[2] ?? 0;
      const format = flags >> 4;
      const data = t.body.subarray(7);
      if (format === 2) out.push({ name: `sounds/${label(id, 'mp3')}`, bytes: data.subarray(2), kind: 'sound' });
      else out.push({ name: `sounds/${label(id, format === 0 || format === 3 ? 'pcm' : format === 1 ? 'adpcm' : 'snd')}`, bytes: data, kind: 'sound', note: 'raw samples, not MP3' });
    } else if (t.code === 87) out.push({ name: `binary/${label(id, 'bin')}`, bytes: t.body.subarray(6), kind: 'binary' });
    else if (t.code === 77) out.push({ name: 'metadata.xml', bytes: t.body, kind: 'text' });
  }
  return out;
}

/** Readable text in the file: edit-text initial values, frame labels, export names and long runs in action code (like swfstrings). */
export function swfStrings(swf: Swf, min = 4): string[] {
  const out = new Set<string>();
  const runs = (b: Uint8Array) => {
    for (const m of new TextDecoder('utf-8', { fatal: false }).decode(b).matchAll(new RegExp(`[\\p{L}\\p{N}\\p{P}\\p{Zs}]{${min},}`, 'gu'))) out.add(m[0].trim());
  };
  for (const t of swf.tags) {
    if (t.code === 43) out.add(new TextDecoder().decode(t.body.subarray(0, Math.max(0, t.body.indexOf(0)))));
    if ([37, 12, 59, 82, 56, 76, 11, 33, 48, 75].includes(t.code)) runs(t.body);
  }
  return [...out].filter((s) => s.length >= min);
}
