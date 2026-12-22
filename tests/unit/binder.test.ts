import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  BINDER_CLSID,
  type Binder,
  binderStream,
  emptyBinder,
  fitsObd,
  oleKind,
  parseBinderStream,
  readBbinder,
  readBinder,
  readObd,
  readSummary,
  type Section,
  sectionId,
  unbind,
  writeBbinder,
  writeObd,
  writeSummary,
} from '../../src/lib/binder';
import { binderPdf } from '../../src/lib/binder-print';
import { clsidBytes, clsidText, readCfb, storage, stream, streamAt, writeCfb } from '../../src/lib/cfb';

/** A stand-in for a Word 97 document: the streams Word writes, under Word's class id (or none). */
function wordDoc(text: string, withClsid = true): Uint8Array {
  return writeCfb(
    storage(
      'Root Entry',
      [stream('WordDocument', new TextEncoder().encode(text.padEnd(600, '.'))), stream('1Table', new Uint8Array(4096)), stream('\u0001CompObj', new Uint8Array(106)), storage('ObjectPool', [])],
      withClsid ? clsidBytes('00020906-0000-0000-C000-000000000046') : undefined,
    ),
  );
}

const section = (name: string, fileName: string, bytes: Uint8Array, hidden = false): Section => ({ id: sectionId(), name, hidden, fileName, type: 'application/octet-stream', bytes });

async function onePagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 400]);
  doc.addPage([300, 400]);
  return doc.save();
}

describe('Office Binder files', () => {
  it('writes the section list as Office 97 binders do, and reads it back', () => {
    const bytes = binderStream(
      [
        { name: 'Report', hidden: false },
        { name: 'Budget ₹', hidden: true },
      ],
      new Date(2026, 0, 1),
      new Date(2026, 0, 2),
    );
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x90);
    expect(view.getUint32(4, true)).toBe(8);
    expect(view.getUint32(0x24, true)).toBe(2);
    expect(view.getUint32(0x2c, true)).toBe(1);
    expect(parseBinderStream(bytes).records).toEqual([
      { name: 'Report', storage: 1, hidden: false },
      { name: 'Budget ₹', storage: 2, hidden: true },
    ]);
  });

  it('keeps summary properties', () => {
    const props = readSummary(
      writeSummary('F29F85E0-4FF9-1068-AB91-08002B27B3D9', [
        [2, 'Annual report'],
        [4, 'Curator'],
        [5, 'museum, 2026'],
      ]),
    );
    expect(props).toEqual({ title: 'Annual report', author: 'Curator', keywords: 'museum, 2026' });
  });

  it('tells Office documents by class id, or by their streams when the class id is missing', () => {
    expect(oleKind(readCfb(wordDoc('a')))?.ext).toBe('doc');
    expect(oleKind(readCfb(wordDoc('a', false)))?.clsid).toBe('00020906-0000-0000-C000-000000000046');
    expect(fitsObd(section('x', 'x.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46])))).toBe(false);
  });

  it('writes .obd files with one storage per section and reads them back', () => {
    const binder: Binder = {
      ...emptyBinder(),
      title: 'Gallery plan',
      author: 'Curator',
      sections: [section('Overview', 'overview.doc', wordDoc('overview')), section('Notes', 'notes.doc', wordDoc('notes', false), true)],
    };
    const bytes = writeObd(binder);
    const root = readCfb(bytes);
    expect(clsidText(root.clsid)).toBe(BINDER_CLSID);
    expect(root.children.map((c) => c.name).sort()).toEqual(['\u0005DocumentSummaryInformation', '\u0005SummaryInformation', '1', '2', 'Binder', 'HdrFtr']);
    const second = root.children.find((c) => c.name === '2');
    // A section that came without a class id gets Word's, so Binder knows which program shows it.
    expect(second?.kind === 'storage' && clsidText(second.clsid)).toBe('00020906-0000-0000-C000-000000000046');
    expect(streamAt(root, '1/\u0001Ole')?.length).toBe(20);
    const back = readObd(bytes);
    expect(back.title).toBe('Gallery plan');
    expect(back.author).toBe('Curator');
    expect(back.sections.map((s) => [s.name, s.hidden, s.fileName])).toEqual([
      ['Overview', false, 'Overview.doc'],
      ['Notes', true, 'Notes.doc'],
    ]);
    // Each section comes back as a document of its own, without Binder's own streams.
    const doc = readCfb(back.sections[0]?.bytes ?? new Uint8Array());
    expect(doc.children.map((c) => c.name).sort()).toEqual(['\u0001CompObj', '1Table', 'ObjectPool', 'WordDocument']);
    expect(new TextDecoder().decode(streamAt(doc, 'WordDocument') ?? new Uint8Array()).startsWith('overview')).toBe(true);
  });

  it('refuses sections Office Binder cannot hold', () => {
    expect(() => writeObd({ ...emptyBinder(), sections: [section('Scan', 'scan.pdf', new Uint8Array(600))] })).toThrow(/not a Word, Excel, PowerPoint or Visio file/);
  });
});

describe('Benchtop binders', () => {
  it('keep sections of any kind, in order, with the binder settings', () => {
    const binder: Binder = {
      ...emptyBinder(),
      title: 'Mixed',
      header: '{binder} — {section}',
      sections: [section('Plan', 'plan.pdf', new Uint8Array([1, 2])), section('Notes', 'notes.txt', new TextEncoder().encode('hello'), true)],
    };
    const bytes = writeBbinder(binder);
    const files = unzipSync(bytes);
    expect(strFromU8(files.mimetype ?? new Uint8Array())).toBe('application/vnd.benchtop.binder+zip');
    const back = readBinder(bytes);
    expect(back.title).toBe('Mixed');
    expect(back.header).toBe('{binder} — {section}');
    expect(back.sections.map((s) => [s.name, s.hidden, s.fileName, [...s.bytes].length])).toEqual([
      ['Plan', false, 'plan.pdf', 2],
      ['Notes', true, 'notes.txt', 5],
    ]);
    expect(() => readBbinder(new Uint8Array([1, 2, 3]))).toThrow(/not a Benchtop binder/);
    expect(Object.keys(unzipSync(unbind(back)))).toEqual(['01 plan.pdf', '02 notes.txt']);
  });

  it('prints visible sections as one PDF with page numbers running through', async () => {
    const binder: Binder = {
      ...emptyBinder(),
      title: 'Print test',
      header: '{binder}',
      footer: 'Page {page} of {pages}',
      sections: [
        section('Two pages', 'two.pdf', await onePagePdf()),
        section('Words', 'words.txt', new TextEncoder().encode('Line\n'.repeat(120))),
        section('Hidden', 'hidden.txt', new TextEncoder().encode('x'), true),
        section('Old Word', 'old.doc', wordDoc('w')),
      ],
    };
    const { pdf, skipped } = await binderPdf(binder);
    const doc = await PDFDocument.load(pdf);
    // 2 PDF pages, 3 pages of text (120 lines at 51 a page), and a page saying the Word section needs converting.
    expect(doc.getPageCount()).toBe(6);
    expect(skipped).toEqual(['Old Word']);
    const converted = await binderPdf(binder, async () => onePagePdf());
    expect(converted.skipped).toEqual([]);
    expect((await PDFDocument.load(converted.pdf)).getPageCount()).toBe(7);
  });
});
