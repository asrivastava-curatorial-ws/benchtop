/** Fax compression (CCITT Group 4, ITU-T T.6): nothing is lost, and a page of writing takes 20 to 60 kB. */

const split = (s: string): string[] => s.trim().split(/\s+/);
const WHITE = split(`00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101
101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010
00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010
00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100`);
const BLACK = split(`0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000
0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001
000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111
000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111`);
/** From 64 on, in steps of 64. */
const MORE = split('00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111');
const WHITE_64 = [
  ...split(`11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011
011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011`),
  ...MORE,
];
const BLACK_64 = [
  ...split(`0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010
0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101`),
  ...MORE,
];
const VERTICAL: Record<number, string> = { 0: '1', 1: '011', 2: '000011', 3: '0000011', [-1]: '010', [-2]: '000010', [-3]: '0000010' };

/** `ink` is 1 where it is black, one byte for every place. */
export function encodeG4(ink: Uint8Array, w: number, h: number): Uint8Array {
  let out = new Uint8Array(Math.max(1024, (w * h) >> 6));
  let [size, held, bits] = [0, 0, 0];
  const put = (code: string) => {
    for (let i = 0; i < code.length; i++) {
      held = (held << 1) | (code.charCodeAt(i) & 1);
      if (++bits === 8) {
        if (size === out.length) {
          const more = new Uint8Array(out.length * 2);
          more.set(out);
          out = more;
        }
        out[size++] = held;
        [held, bits] = [0, 0];
      }
    }
  };
  const run = (length: number, black: boolean) => {
    let n = length;
    while (n > 2623) {
      put(MORE[12]);
      n -= 2560;
    }
    if (n > 63) {
      put((black ? BLACK_64 : WHITE_64)[(n >> 6) - 1]);
      n &= 63;
    }
    put((black ? BLACK : WHITE)[n]);
  };
  /** Where the colour of a row changes, from left to right; ends with the width, more than once. */
  const changes = (y: number, to: Int32Array): void => {
    let [n, last] = [0, 0];
    if (y >= 0)
      for (let x = 0, i = y * w; x < w; x++, i++)
        if (ink[i] !== last) {
          to[n++] = x;
          last = ink[i];
        }
    to[n] = to[n + 1] = to[n + 2] = to[n + 3] = w;
  };
  let above = new Int32Array(w + 5);
  let row = new Int32Array(w + 5);
  changes(-1, above);
  for (let y = 0; y < h; y++) {
    changes(y, row);
    let a0 = -1;
    let black = false;
    // Next change of this row, and of the row above, that count.
    let [i, j] = [0, 0];
    while (a0 < w) {
      const at = Math.max(a0, 0);
      while (row[i] < w && (row[i] < at || (a0 >= 0 && row[i] <= a0) || i % 2 !== (black ? 1 : 0))) i++;
      const a1 = row[i];
      j = Math.max(0, j - 3);
      while (above[j] < w && (above[j] <= a0 || j % 2 !== (black ? 1 : 0))) j++;
      const b1 = above[j];
      const b2 = b1 < w ? above[j + 1] : w;
      if (b2 < a1) {
        put('0001');
        a0 = b2;
        continue;
      }
      const d = a1 - b1;
      if (d >= -3 && d <= 3) {
        put(VERTICAL[d]);
        a0 = a1;
        black = !black;
      } else {
        const a2 = a1 < w ? row[i + 1] : w;
        put('001');
        run(a1 - at, black);
        run(a2 - a1, !black);
        a0 = a2;
      }
      if (a0 >= w) break;
    }
    [above, row] = [row, above];
  }
  put('000000000001000000000001');
  while (bits) put('0');
  return out.slice(0, size);
}
