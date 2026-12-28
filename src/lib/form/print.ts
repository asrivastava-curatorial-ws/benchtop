/** Form sheets and posters as PDF: drawn sharply in black and white, so that every script comes out right and files stay small. */
import { qrModules } from '../qr-mini';
import { type Ready, writePdf } from '../scan/out';
import type { Form } from './model';
import { drawSheet, type Measure, PAGE, type Sheet, sheetsOf } from './paper';

/** Dots for a millimetre: about 400 to an inch. */
const DOTS = 15.75;
const FACE = '"Benchtop Sans", "Noto Sans", system-ui, sans-serif';

let loaded: Promise<void> | null = null;
/** Benchtop's own letters (Latin and Devanagari); other scripts come from the system. */
export const letters = (): Promise<void> => {
  loaded ??= (async () => {
    for (const [file, weight] of [
      ['Regular', '400'],
      ['Bold', '700'],
    ]) {
      const f = new FontFace('Benchtop Sans', `url(${new URL(`fonts/BenchtopSans-${file}.ttf`, document.baseURI).href})`, { weight });
      document.fonts.add(await f.load());
    }
  })().catch(() => {
    loaded = null;
  });
  return loaded;
};
const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('There is not enough memory for this page.');
  return [c, g];
};
const measureWith =
  (g: CanvasRenderingContext2D): Measure =>
  (t, size, bold) => {
    g.font = `${bold ? 700 : 400} ${size * 10}px ${FACE}`;
    return g.measureText(t).width / 10;
  };
export async function sheetsFor(f: Form, lang: string): Promise<Sheet[]> {
  await letters();
  return sheetsOf(f, lang, measureWith(canvas(8, 8)[1]));
}
export function sheetPicture(s: Sheet, dots: number): HTMLCanvasElement {
  const [c, g] = canvas(PAGE.w * dots, PAGE.h * dots);
  drawSheet(g, s, dots, FACE);
  return c;
}
function inkPage(c: HTMLCanvasElement): Ready {
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('There is not enough memory for this page.');
  const { data } = g.getImageData(0, 0, c.width, c.height);
  const ink = new Uint8Array(c.width * c.height);
  for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4] < 128 ? 1 : 0;
  return { w: c.width, h: c.height, mm: [PAGE.w, PAGE.h], jpeg: null, ink, words: null };
}
const plain = (title: string) => ({ title, author: '', text: false, archive: false, language: 'en' });
export const sheetsPdf = (f: Form, sheets: readonly Sheet[]): Promise<Uint8Array> => drawnPdf(f.title, sheets);
/** Any sheets in the form of `Sheet`, as a PDF. */
export async function drawnPdf(title: string, sheets: readonly Sheet[]): Promise<Uint8Array> {
  await letters();
  const pages = function* () {
    for (const s of sheets) {
      const c = sheetPicture(s, DOTS);
      yield inkPage(c);
      c.width = 0;
    }
  };
  return writePdf(pages(), plain(title));
}

/** What a phone's camera needs to join a wireless network. */
export const wifiText = (name: string, password: string): string => {
  const safe = (t: string) => t.replace(/([\\;,":])/g, '\\$1');
  return `WIFI:T:${password ? 'WPA' : 'nopass'};S:${safe(name)};${password ? `P:${safe(password)};` : ''};`;
};
export interface Poster {
  readonly title: string;
  readonly text: string;
  readonly url: string;
  readonly wifi: { readonly name: string; readonly password: string } | null;
}
export async function posterPicture(p: Poster, dots = DOTS): Promise<HTMLCanvasElement> {
  await letters();
  const [c, g] = canvas(PAGE.w * dots, PAGE.h * dots);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  g.textAlign = 'center';
  const measure = measureWith(g);
  const write = (text: string, y: number, size: number, bold: boolean, x = PAGE.w / 2, width = 178): number => {
    let line = '';
    let at = y;
    const put = () => {
      g.font = `${bold ? 700 : 400} ${size * dots}px ${FACE}`;
      g.fillText(line, x * dots, at * dots);
      at += size * 1.25;
    };
    for (const word of text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, size, bold) > width) {
        put();
        line = word;
      } else line = next;
    }
    if (line) put();
    return at;
  };
  const qr = (text: string, x: number, y: number, size: number) => {
    const code = qrModules(text);
    // Whole dots for every field, so that no field is wider than another.
    const one = Math.max(1, Math.floor((size * dots) / code.length));
    const [x0, y0] = [Math.round(x * dots - (one * code.length) / 2), Math.round(y * dots)];
    code.forEach((row, j) => {
      row.forEach((on, i) => {
        if (on) g.fillRect(x0 + i * one, y0 + j * one, one, one);
      });
    });
  };
  let y = write(p.title, 42, 15, true);
  if (p.text) y = write(p.text, y + 2, 6.5, false);
  if (p.wifi) {
    const top = Math.max(y + 14, 118);
    qr(wifiText(p.wifi.name, p.wifi.password), 60, top, 66);
    qr(p.url, 150, top, 66);
    const a = write('1. Join the Wi-Fi', top + 78, 6.5, true, 60, 80);
    write(p.wifi.name, a, 5, false, 60, 80);
    const b = write('2. Open the form', top + 78, 6.5, true, 150, 80);
    write(p.url.replace(/^https?:\/\//, ''), b, 5, false, 150, 80);
  } else {
    const top = Math.max(y + 12, 105);
    qr(p.url, PAGE.w / 2, top, 110);
    write(p.url.replace(/^https?:\/\//, ''), top + 124, 6.5, false);
  }
  return c;
}
export const posterPdf = async (p: Poster): Promise<Uint8Array> => writePdf([inkPage(await posterPicture(p))], plain(p.title));
