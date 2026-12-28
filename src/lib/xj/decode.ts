/** Bytes of XML or JSON as text: by the byte order mark, by the XML declaration, else as UTF-8. */
export function decodeText(bytes: Uint8Array): string {
  const as = (name: string, from = 0) => new TextDecoder(name).decode(bytes.subarray(from));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return as('utf-8', 3);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le', 2);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be', 2);
  if (bytes[0] === 0x3c && bytes[1] === 0) return as('utf-16le');
  if (bytes[0] === 0 && bytes[1] === 0x3c) return as('utf-16be');
  const head = as('latin1').slice(0, 200);
  const named = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([\w.:-]+)["']/.exec(head)?.[1];
  if (named && !/^utf-?8$/i.test(named)) {
    try {
      return as(named.toLowerCase());
    } catch {
      // A name this program does not know: UTF-8 is the best guess.
    }
  }
  return as('utf-8');
}
