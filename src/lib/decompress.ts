/** gzip, zstd and xz decompression for archives inspected in the browser or a worker. */
import { ToolError } from './errors';

export function compression(bytes: Uint8Array): 'gzip' | 'zstd' | 'xz' | 'bzip2' | 'lzma' | 'none' {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  if (bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) return 'zstd';
  if (bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a && bytes[3] === 0x58 && bytes[4] === 0x5a) return 'xz';
  if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68) return 'bzip2';
  if (bytes[0] === 0x5d && bytes[1] === 0x00 && bytes[2] === 0x00) return 'lzma';
  return 'none';
}

export async function decompress(bytes: Uint8Array): Promise<Uint8Array> {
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
      throw new ToolError('bzip2-compressed contents are not supported.');
    case 'lzma':
      throw new ToolError('Legacy LZMA-compressed contents are not supported.');
    default:
      return bytes;
  }
}
