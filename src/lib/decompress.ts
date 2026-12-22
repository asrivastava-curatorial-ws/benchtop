/** gzip, zstd, xz, bzip2, LZMA and LZ4 decompression for archives inspected in the browser or a worker. */
import { ToolError } from './errors';

export type Compression = 'gzip' | 'zstd' | 'xz' | 'bzip2' | 'lzma' | 'lz4' | 'none';

export function compression(bytes: Uint8Array): Compression {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  if (bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) return 'zstd';
  if (bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a && bytes[3] === 0x58 && bytes[4] === 0x5a) return 'xz';
  if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68 && (bytes[3] ?? 0) >= 0x31 && (bytes[3] ?? 0) <= 0x39) return 'bzip2';
  if (bytes[0] === 0x5d && bytes[1] === 0x00 && bytes[2] === 0x00) return 'lzma';
  if ((bytes[0] === 0x04 && bytes[1] === 0x22 && bytes[2] === 0x4d && bytes[3] === 0x18) || (bytes[0] === 0x02 && bytes[1] === 0x21 && bytes[2] === 0x4c && bytes[3] === 0x18)) return 'lz4';
  return 'none';
}

export async function decompress(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    switch (compression(bytes)) {
      case 'gzip': {
        const { gunzipSync } = await import('fflate');
        return gunzipSync(bytes);
      }
      case 'zstd': {
        const { decompress: unzstd } = await import('fzstd');
        return unzstd(bytes);
      }
      case 'xz': {
        const { XzReadableStream } = await import('xz-decompress');
        const stream = new XzReadableStream(new Blob([new Uint8Array(bytes)]).stream());
        return new Uint8Array(await new Response(stream).arrayBuffer());
      }
      case 'bzip2':
        return (await import('./bzip2')).bunzip2(bytes);
      case 'lzma':
        return (await import('./lzma-decode')).decodeLzmaAlone(bytes);
      case 'lz4':
        return (await import('./lz4')).decompressLz4(bytes);
      default:
        return bytes;
    }
  } catch (e) {
    throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e));
  }
}
