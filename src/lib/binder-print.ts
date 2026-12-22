/**
 * A whole binder printed as one PDF: PDF sections as they are, pictures and
 * text laid out on pages, Office sections through a converter (the Office
 * Editor), and the binder's header and footer on every page with page numbers
 * running through all the sections.
 */
import { PDFDocument, type PDFFont, rgb } from 'pdf-lib';
import type { Binder, Section } from './binder';
import { drawText, finishFonts, fontsFor, textWidth } from './pdf-text';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;

const isText = (s: Section) => /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|ini|log|html?)$/i.test(s.fileName) || s.type.startsWith('text/');

/** Lines of text broken to fit a width. */
function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!para) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const next = line + word;
      if (line && textWidth(font, next.trimEnd(), size) > width) {
        out.push(line.trimEnd());
        line = word.trimStart();
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export interface Printed {
  readonly pdf: Uint8Array;
  /** Sections that could not be printed, by name. */
  readonly skipped: readonly string[];
}

/** The binder's visible sections as one PDF. `convert` turns an Office section into a PDF, or gives null. */
export async function binderPdf(binder: Binder, convert?: (section: Section) => Promise<Uint8Array | null>): Promise<Printed> {
  const doc = await PDFDocument.create();
  doc.setTitle(binder.title || 'Binder');
  if (binder.author) doc.setAuthor(binder.author);
  if (binder.subject) doc.setSubject(binder.subject);
  doc.setCreator('Benchtop');
  const sections = binder.sections.filter((s) => !s.hidden);
  const texts = [binder.header, binder.footer, binder.title, ...sections.map((s) => s.name), ...sections.filter(isText).map((s) => new TextDecoder().decode(s.bytes))];
  const fonts = await fontsFor(doc, texts);
  const owner: string[] = [];
  const skipped: string[] = [];

  const placeholder = (s: Section, why: string) => {
    const page = doc.addPage(A4);
    drawText(page, fonts.bold, s.name, { x: MARGIN, y: A4[1] - MARGIN - 20, size: 16 });
    let y = A4[1] - MARGIN - 50;
    for (const line of wrap(fonts.regular, why, 11, A4[0] - MARGIN * 2)) {
      drawText(page, fonts.regular, line, { x: MARGIN, y, size: 11, color: rgb(0.35, 0.38, 0.42) });
      y -= 16;
    }
    owner.push(s.name);
  };

  for (const s of sections) {
    const pdfBytes = s.fileName.toLowerCase().endsWith('.pdf') || s.type === 'application/pdf' ? s.bytes : null;
    try {
      if (pdfBytes) {
        const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        for (const page of await doc.copyPages(src, src.getPageIndices())) {
          doc.addPage(page);
          owner.push(s.name);
        }
      } else if (/\.(png|jpe?g)$/i.test(s.fileName) || /^image\/(png|jpeg)$/.test(s.type)) {
        const image = /\.png$/i.test(s.fileName) || s.type === 'image/png' ? await doc.embedPng(s.bytes) : await doc.embedJpg(s.bytes);
        const landscape = image.width > image.height;
        const size: [number, number] = landscape ? [A4[1], A4[0]] : A4;
        const page = doc.addPage(size);
        const scale = Math.min((size[0] - MARGIN * 2) / image.width, (size[1] - MARGIN * 2) / image.height, 1);
        const w = image.width * scale;
        const h = image.height * scale;
        page.drawImage(image, { x: (size[0] - w) / 2, y: (size[1] - h) / 2, width: w, height: h });
        owner.push(s.name);
      } else if (isText(s)) {
        const lines = wrap(fonts.regular, new TextDecoder().decode(s.bytes), 10, A4[0] - MARGIN * 2);
        const perPage = Math.floor((A4[1] - MARGIN * 2 - 20) / 14);
        for (let i = 0; i < Math.max(1, lines.length); i += perPage) {
          const page = doc.addPage(A4);
          let y = A4[1] - MARGIN - 20;
          for (const line of lines.slice(i, i + perPage)) {
            if (line) drawText(page, fonts.regular, line, { x: MARGIN, y, size: 10 });
            y -= 14;
          }
          owner.push(s.name);
        }
      } else {
        const converted = convert ? await convert(s) : null;
        if (converted) {
          const src = await PDFDocument.load(converted, { ignoreEncryption: true });
          for (const page of await doc.copyPages(src, src.getPageIndices())) {
            doc.addPage(page);
            owner.push(s.name);
          }
        } else {
          skipped.push(s.name);
          placeholder(s, `${s.fileName} could not be turned into pages here. Open the section and save it as a PDF from the Office Editor, then add that PDF to the binder in its place.`);
        }
      }
    } catch (error) {
      skipped.push(s.name);
      placeholder(s, `${s.fileName} could not be printed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const pages = doc.getPages();
  const fill = (template: string, i: number) =>
    template
      .replace(/\{page\}/g, String(i + 1))
      .replace(/\{pages\}/g, String(pages.length))
      .replace(/\{section\}/g, owner[i] ?? '')
      .replace(/\{binder\}/g, binder.title);
  pages.forEach((page, i) => {
    const { width, height } = page.getSize();
    for (const [template, y] of [
      [binder.header, height - 28],
      [binder.footer, 20],
    ] as const) {
      const text = template.trim() ? fill(template, i) : '';
      if (!text) continue;
      const w = textWidth(fonts.regular, text, 9);
      drawText(page, fonts.regular, text, { x: (width - w) / 2, y, size: 9, color: rgb(0.35, 0.38, 0.42) });
    }
  });
  if (!pages.length) doc.addPage(A4);
  await finishFonts(doc);
  return { pdf: await doc.save(), skipped };
}
