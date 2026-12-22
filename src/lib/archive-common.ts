/** Pieces shared by the archive readers and writers. */

let table: Uint32Array | null = null;

/** CRC-32 as zlib computes it; `seed` continues an earlier one. */
export function crc32(bytes: Uint8Array, seed = 0): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = ~seed >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = (table[(crc ^ (bytes[i] as number)) & 0xff] as number) ^ (crc >>> 8);
  return ~crc >>> 0;
}

/** The archive needs a password (or the one given does not open it). */
export class PasswordNeeded extends Error {
  constructor(message = 'This archive is protected by a password.') {
    super(message);
  }
}
