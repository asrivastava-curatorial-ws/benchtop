/** The finished files: PDF (with text to search, also PDF/A), TIFF, Word and plain text. */
import { zlibSync } from 'fflate';
import { PDFDict, PDFDocument, PDFName, type PDFNumber, type PDFPage, PDFRawStream } from 'pdf-lib';
import { encodeG4 } from './g4';
import type { Word } from './model';

/** A page that is ready: a JPEG in colour or grey, or pure black and white. */
export interface Ready {
  readonly w: number;
  readonly h: number;
  /** Millimetres. */
  readonly mm: readonly [number, number];
  readonly jpeg: Uint8Array | null;
  /** 1 where there is ink; the page is black and white then. */
  readonly ink: Uint8Array | null;
  readonly words: readonly Word[] | null;
}
export interface PdfChoice {
  readonly title: string;
  readonly author: string;
  /** Words can be found and copied. */
  readonly text: boolean;
  /** For keeping: PDF/A-2b. */
  readonly archive: boolean;
  /** Such as en or hi, for what reads aloud. */
  readonly language: string;
  /** Two pages on every A4 sheet, one below the other, in their true size. */
  readonly cards?: boolean;
}

/** Puts a black and white picture on the page, in fax compression: 20 to 60 kB for a page of writing. */
function drawInk(doc: PDFDocument, page: PDFPage, r: Ready, ink: Uint8Array, [x, y, w, h]: readonly number[]): void {
  const c = doc.context;
  const dict = c.obj({
    Type: 'XObject',
    Subtype: 'Image',
    Width: r.w,
    Height: r.h,
    ColorSpace: 'DeviceGray',
    BitsPerComponent: 1,
    Filter: 'CCITTFaxDecode',
    DecodeParms: { K: -1, Columns: r.w, Rows: r.h },
  });
  const ref = c.register(PDFRawStream.of(dict, encodeG4(ink, r.w, r.h)));
  const name = page.node.newXObject('Scan', ref);
  page.node.addContentStream(c.register(c.flateStream(`q ${w.toFixed(3)} 0 0 ${h.toFixed(3)} ${x.toFixed(3)} ${y.toFixed(3)} cm ${name.toString()} Do Q`)));
}

export async function writePdf(pages: AsyncIterable<Ready> | Iterable<Ready>, choice: PdfChoice): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const texts: { page: PDFPage; words: { text: string; x: number; y: number; w: number; h: number }[] }[] = [];
  let n = 0;
  let sheet: PDFPage | null = null;
  for await (const r of pages) {
    const [w, h] = r.mm.map((v) => (v / 25.4) * 72);
    // On a sheet with cards the first lies above the middle, the second below it.
    const [W, H] = choice.cards ? [595.276, 841.89] : [w, h];
    const page: PDFPage = choice.cards && n % 2 && sheet ? sheet : doc.addPage([W, H]);
    sheet = page;
    const [x, top] = choice.cards ? [(W - w) / 2, n % 2 ? H / 2 + 20 : H / 2 - 20 - h] : [0, 0];
    n++;
    const y = H - top - h;
    if (r.ink) drawInk(doc, page, r, r.ink, [x, y, w, h]);
    else if (r.jpeg) page.drawImage(await doc.embedJpg(r.jpeg), { x, y, width: w, height: h });
    if (choice.text && r.words?.length) texts.push({ page, words: r.words.map((t) => ({ text: t.text, x: x + t.x * w, y: top + t.y * h, w: t.w * w, h: t.h * h })) });
  }
  if (texts.length) {
    const [{ fontsFor, finishFonts }, { hiddenText }] = await Promise.all([import('../pdf-text'), import('../pdf-hidden-text')]);
    // For keeping, even plain Latin text needs its font in the file; a Hindi letter asks for that.
    const fonts = await fontsFor(doc, [...texts.flatMap((t) => t.words.map((w) => w.text)), ...(choice.archive ? ['अ'] : [])]);
    for (const t of texts) hiddenText(t.page, fonts.regular, t.words);
    await finishFonts(doc);
  }
  if (choice.title) doc.setTitle(choice.title, { showInWindowTitleBar: true });
  if (choice.author) doc.setAuthor(choice.author);
  doc.setProducer('Benchtop (pdf-lib)');
  doc.setCreator('Benchtop Scan Studio');
  const bytes = await doc.save();
  if (!choice.archive) return bytes;
  const [{ toPdfA }, { srgbProfile }] = await Promise.all([import('../pdf-studio'), import('../icc-srgb')]);
  const made = await toPdfA(
    bytes,
    { mode: 'kept', dpi: 200, hiddenText: true, meta: { title: choice.title || 'Scan', author: choice.author, subject: '', keywords: '', language: choice.language } },
    srgbProfile(),
  );
  return made.bytes;
}
/** For tests: the filter and size of the first picture of a page. */
export function pictureOf(doc: PDFDocument, index: number): { filter: string; width: number; bytes: number } | null {
  const ref = doc.getPage(index).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.values()[0];
  const s = ref && doc.context.lookup(ref);
  if (!(s instanceof PDFRawStream)) return null;
  return { filter: String(s.dict.get(PDFName.of('Filter'))), width: (s.dict.get(PDFName.of('Width')) as PDFNumber).asNumber(), bytes: s.contents.length };
}

/** One TIFF file with all pages: fax compression for black and white, Deflate for the others. */
export function writeTiffPages(pages: readonly { w: number; h: number; dpi: number; ink: Uint8Array | null; rgba: Uint8ClampedArray | null; grey: boolean }[]): Uint8Array {
  const parts: { tags: [number, number, number[]][]; data: Uint8Array }[] = pages.map((p, i) => {
    let data: Uint8Array;
    let [bits, samples, compression, photometric] = [[1], 1, 4, 0];
    if (p.ink) data = encodeG4(p.ink, p.w, p.h);
    else {
      const n = p.w * p.h;
      const c = p.grey ? 1 : 3;
      const raw = new Uint8Array(n * c);
      const src = p.rgba ?? new Uint8ClampedArray(n * 4);
      for (let k = 0; k < n; k++) for (let j = 0; j < c; j++) raw[k * c + j] = src[k * 4 + j];
      // Each value as the difference to its neighbour packs better (predictor 2).
      for (let y = 0; y < p.h; y++) for (let x = p.w * c - 1; x >= c; x--) raw[y * p.w * c + x] = (raw[y * p.w * c + x] - raw[y * p.w * c + x - c]) & 255;
      data = zlibSync(raw, { level: 6 });
      [bits, samples, compression, photometric] = [Array.from({ length: c }, () => 8), c, 8, p.grey ? 1 : 2];
    }
    const tags: [number, number, number[]][] = [
      [254, 4, [2]],
      [256, 4, [p.w]],
      [257, 4, [p.h]],
      [258, 3, bits],
      [259, 3, [compression]],
      [262, 3, [photometric]],
      [273, 4, [0]],
      [277, 3, [samples]],
      [278, 4, [p.h]],
      [279, 4, [data.length]],
      [282, 5, [p.dpi, 1]],
      [283, 5, [p.dpi, 1]],
      [296, 3, [2]],
      [297, 3, [i, pages.length]],
      ...(p.ink ? [] : ([[317, 3, [2]]] as [number, number, number[]][])),
    ];
    return { tags, data };
  });
  const size = (type: number) => (type === 3 ? 2 : type === 5 ? 8 : 4);
  const long = parts.reduce(
    (n, p) =>
      n +
      p.data.length +
      (p.data.length & 1) +
      6 +
      p.tags.length * 12 +
      p.tags.reduce((m, [, t, v]) => m + Math.max(0, (t === 5 ? 1 : v.length) * size(t) > 4 ? (t === 5 ? 8 : v.length * size(t)) : 0) + 2, 0),
    8,
  );
  const out = new Uint8Array(long);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  let at = 8;
  let link = 4;
  for (const p of parts) {
    const place = at;
    out.set(p.data, at);
    at += p.data.length + (p.data.length & 1);
    view.setUint32(link, at, true);
    const base = at;
    view.setUint16(base, p.tags.length, true);
    let extra = base + 6 + p.tags.length * 12;
    p.tags.forEach(([tag, type, values], i) => {
      const e = base + 2 + i * 12;
      const v = tag === 273 ? [place] : values;
      const count = type === 5 ? 1 : v.length;
      view.setUint16(e, tag, true);
      view.setUint16(e + 2, type, true);
      view.setUint32(e + 4, count, true);
      const whole = type === 5 ? 8 : count * size(type);
      const to = whole > 4 ? extra : e + 8;
      if (whole > 4) {
        view.setUint32(e + 8, extra, true);
        extra += whole + (whole & 1);
      }
      v.forEach((n, k) => {
        if (type === 3) view.setUint16(to + k * 2, n, true);
        else view.setUint32(to + k * 4, n, true);
      });
    });
    link = base + 2 + p.tags.length * 12;
    at = extra;
  }
  view.setUint32(link, 0, true);
  return out.slice(0, at);
}

/** The text alone as a Word document: a heading for the scan, and the pages one after the other. */
export async function writeWord(title: string, pages: readonly string[]): Promise<Uint8Array> {
  const { Document, HeadingLevel, Packer, PageBreak, Paragraph, TextRun } = await import('docx');
  const children = [
    ...(title ? [new Paragraph({ text: title, heading: HeadingLevel.TITLE })] : []),
    ...pages.flatMap((text, i) => {
      const own = text.split(/\n\n+/).map((t) => new Paragraph({ children: [new TextRun(t.replace(/\n/g, ' '))], spacing: { after: 160 } }));
      return i ? [new Paragraph({ children: [new PageBreak()] }), ...own] : own;
    }),
  ];
  const blob = await Packer.toBlob(new Document({ title, creator: 'Benchtop Scan Studio', sections: [{ children }] }));
  return new Uint8Array(await blob.arrayBuffer());
}
