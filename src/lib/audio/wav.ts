/** WAV files as a stream: headers of any size (RF64 past 4 GB), PCM of 8 to 32 bits and floats, and markers. */

export interface WavInfo {
  readonly rate: number;
  readonly channels: number;
  readonly bits: number;
  readonly float: boolean;
  readonly frames: number;
  /** Where the samples start. */
  readonly dataAt: number;
  readonly markers: { readonly frame: number; readonly label: string }[];
}

const tag = (b: Uint8Array, at: number) => String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

/** Reads the header; `size` is the whole file's size when `bytes` is only its beginning. */
export function readWavHeader(bytes: Uint8Array, size = bytes.length): WavInfo {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = tag(bytes, 0);
  if ((riff !== 'RIFF' && riff !== 'RF64') || tag(bytes, 8) !== 'WAVE') throw new Error('This is not a WAV file.');
  let at = 12;
  let format = 1;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let align = 0;
  let dataAt = 0;
  let dataSize = 0;
  let long = 0;
  const cues = new Map<number, number>();
  const labels = new Map<number, string>();
  while (at + 8 <= bytes.length) {
    const id = tag(bytes, at);
    let length = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'ds64' && body + 16 <= bytes.length) long = Number(v.getBigUint64(body + 8, true));
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      rate = v.getUint32(body + 4, true);
      align = v.getUint16(body + 12, true);
      bits = v.getUint16(body + 14, true);
      if (format === 0xfffe && body + 26 <= bytes.length) format = v.getUint16(body + 24, true);
    } else if (id === 'data') {
      if (length === 0xffffffff) length = long || size - body;
      dataAt = body;
      dataSize = Math.min(length || size - body, size - body);
    } else if (id === 'cue ' && body + 4 <= bytes.length) {
      const n = v.getUint32(body, true);
      for (let i = 0; i < n && body + 4 + (i + 1) * 24 <= bytes.length; i++) cues.set(v.getUint32(body + 4 + i * 24, true), v.getUint32(body + 4 + i * 24 + 20, true));
    } else if (id === 'LIST' && tag(bytes, body) === 'adtl') {
      for (let p = body + 4; p + 12 <= Math.min(body + length, bytes.length); ) {
        const n = v.getUint32(p + 4, true);
        if (tag(bytes, p) === 'labl') labels.set(v.getUint32(p + 8, true), new TextDecoder().decode(bytes.subarray(p + 12, p + 8 + n)).replace(/\0.*$/s, ''));
        p += 8 + n + (n % 2);
      }
    }
    at = body + length + (length % 2);
  }
  if (!channels || !rate || !dataAt) throw new Error('The WAV file has no sound in it.');
  if (format !== 1 && format !== 3) throw new Error('This WAV file is compressed inside. Convert it with the Audio Toolkit first.');
  const frames = Math.floor(dataSize / (align || (channels * bits) / 8));
  const markers = [...cues].map(([id, frame]) => ({ frame, label: labels.get(id) ?? '' })).sort((a, b) => a.frame - b.frame);
  return { rate, channels, bits, float: format === 3, frames, dataAt, markers };
}

/** Interleaved PCM to one array per channel. */
export function decodePcm(bytes: Uint8Array, channels: number, bits: number, float = false): Float32Array[] {
  const width = bits / 8;
  const frames = Math.floor(bytes.length / (width * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let c = 0; c < channels; c++) {
    const o = out[c];
    let p = c * width;
    const step = width * channels;
    if (float) for (let i = 0; i < frames; i++, p += step) o[i] = bits === 64 ? v.getFloat64(p, true) : v.getFloat32(p, true);
    else if (bits === 24) for (let i = 0; i < frames; i++, p += step) o[i] = ((bytes[p] << 8) | (bytes[p + 1] << 16) | (bytes[p + 2] << 24)) / 2147483648;
    else if (bits === 16) for (let i = 0; i < frames; i++, p += step) o[i] = v.getInt16(p, true) / 32768;
    else if (bits === 32) for (let i = 0; i < frames; i++, p += step) o[i] = v.getInt32(p, true) / 2147483648;
    else for (let i = 0; i < frames; i++, p += step) o[i] = (bytes[p] - 128) / 128;
  }
  return out;
}

/** One array per channel to interleaved 16 or 24-bit PCM; 16-bit gets triangular dither, so quiet fades stay smooth. */
export function encodePcm(channels: readonly Float32Array[], bits: 16 | 24): Uint8Array {
  const n = channels[0]?.length ?? 0;
  const count = channels.length;
  const width = bits / 8;
  const out = new Uint8Array(n * count * width);
  for (let c = 0; c < count; c++) {
    const x = channels[c];
    let p = c * width;
    const step = width * count;
    if (bits === 24)
      for (let i = 0; i < n; i++, p += step) {
        const s = x[i];
        // The same scale as decodePcm, so that a copy of a recording is the recording, bit for bit.
        const q = Math.max(-8388608, Math.min(8388607, Math.round(s * 8388608)));
        out[p] = q;
        out[p + 1] = q >> 8;
        out[p + 2] = q >> 16;
      }
    else
      for (let i = 0; i < n; i++, p += step) {
        const s = x[i] * 32767 + (s0() - s0());
        const q = s > 32767 ? 32767 : s < -32768 ? -32768 : Math.round(s);
        out[p] = q;
        out[p + 1] = q >> 8;
      }
  }
  return out;
}
let seed = 1;
/** A quick random number from 0 to 1, for dither. */
const s0 = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 4294967296;
};

export interface WavShape {
  readonly rate: number;
  readonly channels: number;
  /** 32 are floating-point numbers. */
  readonly bits: 16 | 24 | 32;
  readonly frames: number;
}

/** The header of a WAV file with this many frames; past 4 GB it becomes RF64. */
export function wavHeader({ rate, channels, bits, frames }: WavShape): Uint8Array {
  const align = (channels * bits) / 8;
  const data = frames * align;
  const long = data + 36 > 0xffffffff;
  const out = new Uint8Array(long ? 80 : 44);
  const v = new DataView(out.buffer);
  const write = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  };
  write(0, long ? 'RF64' : 'RIFF');
  v.setUint32(4, long ? 0xffffffff : 36 + data + (data % 2), true);
  write(8, 'WAVE');
  let at = 12;
  if (long) {
    write(12, 'ds64');
    v.setUint32(16, 28, true);
    v.setBigUint64(20, BigInt(72 + data), true);
    v.setBigUint64(28, BigInt(data), true);
    v.setBigUint64(36, BigInt(frames), true);
    at = 48;
  }
  write(at, 'fmt ');
  v.setUint32(at + 4, 16, true);
  v.setUint16(at + 8, bits === 32 ? 3 : 1, true);
  v.setUint16(at + 10, channels, true);
  v.setUint32(at + 12, rate, true);
  v.setUint32(at + 16, rate * align, true);
  v.setUint16(at + 20, align, true);
  v.setUint16(at + 22, bits, true);
  write(at + 24, 'data');
  v.setUint32(at + 28, long ? 0xffffffff : data, true);
  return out;
}

/** The marker chunks that go after the samples: chapters that other editors show. */
export function wavMarkers(markers: readonly { frame: number; label: string }[]): Uint8Array {
  if (!markers.length) return new Uint8Array(0);
  const texts = markers.map((m) => new TextEncoder().encode(`${m.label}\0`));
  const adtl = texts.reduce((n, t) => n + 12 + t.length + (t.length % 2), 4);
  const out = new Uint8Array(12 + markers.length * 24 + 8 + adtl);
  const v = new DataView(out.buffer);
  const write = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  };
  write(0, 'cue ');
  v.setUint32(4, 4 + markers.length * 24, true);
  v.setUint32(8, markers.length, true);
  markers.forEach((m, i) => {
    const p = 12 + i * 24;
    v.setUint32(p, i + 1, true);
    v.setUint32(p + 4, m.frame, true);
    write(p + 8, 'data');
    v.setUint32(p + 20, m.frame, true);
  });
  let p = 12 + markers.length * 24;
  write(p, 'LIST');
  v.setUint32(p + 4, adtl, true);
  write(p + 8, 'adtl');
  p += 12;
  texts.forEach((t, i) => {
    write(p, 'labl');
    v.setUint32(p + 4, 4 + t.length, true);
    v.setUint32(p + 8, i + 1, true);
    out.set(t, p + 12);
    p += 12 + t.length + (t.length % 2);
  });
  return out;
}
