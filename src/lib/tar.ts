/** A small tar reader (ustar, PAX and GNU long names) over bytes already in memory. */

export interface TarEntry {
  readonly name: string;
  readonly size: number;
  /** '0' file, '5' directory, '2' symlink, '1' hard link … */
  readonly type: string;
  readonly link: string;
  readonly mode: number;
  readonly data: Uint8Array;
}

const text = (b: Uint8Array): string => {
  const end = b.indexOf(0);
  return new TextDecoder().decode(end === -1 ? b : b.subarray(0, end));
};
const octal = (b: Uint8Array): number => {
  if ((b[0] ?? 0) & 0x80) {
    let v = 0;
    for (let i = 1; i < b.length; i++) v = v * 256 + (b[i] ?? 0);
    return v;
  }
  return Number.parseInt(text(b).trim() || '0', 8) || 0;
};

export function* readTar(bytes: Uint8Array): Generator<TarEntry> {
  let at = 0;
  let longName: string | null = null;
  let longLink: string | null = null;
  let pax: Record<string, string> = {};
  while (at + 512 <= bytes.length) {
    const header = bytes.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const size = octal(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] || 48);
    const data = bytes.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = text(data);
      continue;
    }
    if (type === 'K') {
      longLink = text(data);
      continue;
    }
    if (type === 'x' || type === 'g') {
      if (type === 'x') {
        pax = {};
        const body = new TextDecoder().decode(data);
        let p = 0;
        while (p < body.length) {
          const space = body.indexOf(' ', p);
          const length = Number(body.slice(p, space));
          if (!length) break;
          const record = body.slice(space + 1, p + length - 1);
          const eq = record.indexOf('=');
          pax[record.slice(0, eq)] = record.slice(eq + 1);
          p += length;
        }
      }
      continue;
    }
    const magic = text(header.subarray(257, 263));
    const prefix = magic.startsWith('ustar') ? text(header.subarray(345, 500)) : '';
    const name = pax.path ?? longName ?? (prefix ? `${prefix}/${text(header.subarray(0, 100))}` : text(header.subarray(0, 100)));
    const link = pax.linkpath ?? longLink ?? text(header.subarray(157, 257));
    yield { name, size: pax.size ? Number(pax.size) : size, type, link, mode: octal(header.subarray(100, 108)), data };
    longName = null;
    longLink = null;
    pax = {};
  }
}

export async function maybeGunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const { gunzipSync } = await import('fflate');
    return gunzipSync(bytes);
  }
  return bytes;
}
