/** What the translators share: mistakes with their place, and texts as C and DOS want them. */

export class Trouble extends Error {
  constructor(
    text: string,
    readonly line: number,
    readonly file: string,
  ) {
    super(text);
  }
}

/** DOS letters are those of code page 437. */
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const PLACE = new Map([...CP437].map((c, i) => [c, i + 128]));
export const dosBytes = (s: string): number[] => [...s].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : (PLACE.get(c) ?? (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63))));
export const fromDos = (b: ArrayLike<number>): string => Array.from(b, (c) => (c < 128 ? String.fromCharCode(c) : CP437[c - 128])).join('');
/** The letter with this number, as DOS counts them. */
export const dosChar = (n: number): string => fromDos([n & 255]);
/** A source as DOS programs keep it. Files of today are UTF-8; what is not valid as such is from DOS itself. */
export const toSource = (t: string): Uint8Array => Uint8Array.from(dosBytes(t.endsWith('\n') ? t : `${t}\n`));
export function fromSource(b: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return fromDos(b);
  }
}

/** A text for C: everything unusual by its number, so that nothing is taken for something else. */
export const cText = (bytes: readonly number[]): string =>
  `"${bytes.map((b) => (b >= 32 && b < 127 && b !== 34 && b !== 92 && b !== 63 ? String.fromCharCode(b) : `\\${b.toString(8).padStart(3, '0')}`)).join('')}"`;
