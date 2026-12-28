/** Fonts of this computer, and font files opened by hand. */
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';

const COMMON =
  'Arial,Arial Black,Bahnschrift,Baskerville,Bodoni MT,Book Antiqua,Bookman Old Style,Calibri,Cambria,Candara,Cantarell,Century Gothic,Century Schoolbook,Comic Sans MS,Consolas,Constantia,Copperplate,Corbel,Courier New,DejaVu Sans,DejaVu Sans Mono,DejaVu Serif,Didot,Franklin Gothic Medium,Futura,Garamond,Geneva,Georgia,Gill Sans,Helvetica,Helvetica Neue,Impact,Inter,Kannada MN,Lato,Leelawadee UI,Liberation Mono,Liberation Sans,Liberation Serif,Lohit Devanagari,Lohit Kannada,Lucida Console,Lucida Sans Unicode,Mangal,Montserrat,Nirmala UI,Noto Sans,Noto Sans Devanagari,Noto Sans Kannada,Noto Serif,Open Sans,Optima,Palatino,Palatino Linotype,Perpetua,Poppins,Roboto,Rockwell,Segoe Print,Segoe Script,Segoe UI,Source Sans Pro,Tahoma,Times New Roman,Trebuchet MS,Tunga,Ubuntu,Ubuntu Mono,Verdana'.split(
    ',',
  );
/** Fonts that come with Benchtop. */
export const OWN_FONTS = ['Barlow', 'Barlow Semi Condensed', 'JetBrains Mono', 'Kalam', 'Benchtop Sans'];

let known: Promise<string[]> | null = null;
const opened = new Set<string>();

function measured(): string[] {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return [];
  const probe = 'mmmmmmmmmmlliWQ@0Oo';
  const wide = (font: string) => {
    ctx.font = `64px ${font}`;
    return ctx.measureText(probe).width;
  };
  const plain = ['monospace', 'serif', 'sans-serif'].map((f) => [f, wide(f)] as const);
  return COMMON.filter((name) => plain.some(([f, w]) => wide(`"${name}", ${f}`) !== w));
}

/** The names of the families that can be used, in order. */
export function fontFamilies(): Promise<string[]> {
  known ??= (isDesktop ? invoke<string[]>('font_families').catch(() => measured()) : Promise.resolve(measured())).then((list) =>
    [...new Set([...OWN_FONTS, ...list])].sort((a, b) => a.localeCompare(b)),
  );
  return known.then((list) => [...new Set([...opened, ...list])]);
}

/** Makes a font file usable on the page; gives its name. */
export async function useFontFile(name: string, bytes: Uint8Array): Promise<string> {
  const family = name.replace(/\.[^.]+$/, '').replace(/["\\]/g, '');
  const face = new FontFace(family, bytes.slice().buffer);
  await face.load();
  document.fonts.add(face);
  opened.add(family);
  return family;
}

export interface InstalledFont {
  family: string;
  style: string;
  /** Names it for fontFile; no path. */
  token: string;
}
export const installedFonts = (): Promise<InstalledFont[]> => (isDesktop ? invoke<InstalledFont[]>('font_list') : Promise.resolve([]));
export const fontFile = async (token: string): Promise<Uint8Array> => new Uint8Array(await invoke<ArrayBuffer>('font_file', { token }));
