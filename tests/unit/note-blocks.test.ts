import * as formulajs from '@formulajs/formulajs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  cellText,
  columnSummary,
  type DatabaseData,
  databaseCsv,
  newDatabase,
  readAudio,
  readDatabase,
  readSheet,
  readSlides,
  sheetShown,
  slideTextHtml,
  visibleRows,
} from '../../src/lib/note-blocks';
import { emptyNote, type Note, noteHtml, noteMarkdownZip, noteText, packNote, referencedFiles, unpackNote } from '../../src/lib/notes-format';
import { evaluate } from '../../src/lib/sheet-calc';
import { readXlsx } from '../../src/lib/xlsx-read';
import { writeXlsx } from '../../src/lib/xlsx-write';

const PIC = 'a'.repeat(64);

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('missing');
  return v;
}
const SOUND = 'b'.repeat(64);

function sample(): DatabaseData {
  return readDatabase({
    title: 'Exhibits',
    columns: [
      { id: 'n', name: 'Name', kind: 'text' },
      {
        id: 's',
        name: 'Status',
        kind: 'select',
        options: [
          { id: 'o1', name: 'Open', color: 'green' },
          { id: 'o2', name: 'Closed', color: 'red' },
        ],
      },
      { id: 'c', name: 'Cost', kind: 'number' },
      { id: 'd', name: 'Opened', kind: 'date' },
      { id: 't', name: 'Tags', kind: 'tags', options: [{ id: 'x', name: 'Physics', color: 'blue' }] },
      { id: 'k', name: 'Done', kind: 'checkbox' },
    ],
    rows: [
      { id: 'r1', cells: { n: 'Pendulum', s: 'o1', c: 1200, d: '2026-12-01', t: ['x'], k: true } },
      { id: 'r2', cells: { n: 'Telescope', s: 'o2', c: '300', bogus: 1 } },
      { id: 'r3', cells: { n: 'Dynamo', c: 50 } },
    ],
    view: { kind: 'board', filters: [{ column: 'c', op: 'gt', value: '100' }], sort: { column: 'c', desc: true }, group: 's', date: 'd', month: '2026-12' },
  });
}

describe('database blocks', () => {
  it('reads stored data, dropping what does not fit', () => {
    const db = sample();
    expect(db.rows[1]?.cells.c).toBe(300);
    expect('bogus' in (db.rows[1]?.cells ?? {})).toBe(false);
    expect(db.view.group).toBe('s');
    const broken = readDatabase({ columns: 'no', rows: [{ cells: 5 }], view: { kind: 'map' } });
    expect(broken.columns).toHaveLength(1);
    expect(broken.view.kind).toBe('table');
  });

  it('filters and sorts the rows a view shows', () => {
    const db = sample();
    expect(visibleRows(db).map((r) => r.id)).toEqual(['r1', 'r2']);
    const ascending = { ...db, view: { ...db.view, filters: [], sort: { column: 'c', desc: false } } };
    expect(visibleRows(ascending).map((r) => r.id)).toEqual(['r3', 'r2', 'r1']);
    const searched = { ...db, view: { ...db.view, filters: [], search: 'tele' } };
    expect(visibleRows(searched).map((r) => r.id)).toEqual(['r2']);
  });

  it('shows cells as text and sums number columns', () => {
    const db = sample();
    const cols = Object.fromEntries(db.columns.map((c) => [c.id, c]));
    expect(cellText(must(cols.s), 'o1')).toBe('Open');
    expect(cellText(must(cols.t), ['x'])).toBe('Physics');
    expect(cellText(must(cols.k), true)).toBe('✓');
    expect(columnSummary(db.rows, must(cols.c))?.sum).toBe(1550);
    expect(databaseCsv(db).split('\r\n')[1]).toBe('Pendulum,Open,"1,200",2026-12-01,Physics,TRUE');
  });

  it('starts new databases with a board column and a date column', () => {
    const db = newDatabase();
    expect(db.columns.map((c) => c.kind)).toEqual(['text', 'select', 'date']);
    expect(db.view.group).toBe(db.columns[1]?.id);
  });
});

describe('spreadsheet, slides and audio blocks', () => {
  it('keeps cells, styles and the values formulas showed', () => {
    const sheet = readSheet({ cells: { A1: { v: '2', s: { bold: true, format: 'currency' } }, A2: { v: '=A1*3' }, ZZ9: { v: 'x' } }, rows: 4, cols: 2, shown: { A2: '6' } });
    expect(sheet.cells.ZZ9).toBeUndefined();
    expect(sheet.cells.A1?.s).toEqual({ bold: true, format: 'currency' });
    expect(sheetShown(sheet, 'A1')).toBe('₹2.00');
    expect(sheetShown(sheet, 'A2')).toBe('6');
  });

  it('writes workbooks Excel and Benchtop can read back', () => {
    const cells = { A1: { v: 'Item' }, B1: { v: 'Cost' }, A2: { v: 'Bulb' }, B2: { v: '12.5' }, A3: { v: 'Total' }, B3: { v: '=SUM(B2:B2)*2' } };
    const { values } = evaluate(cells, formulajs as unknown as Record<string, unknown>);
    const bytes = writeXlsx([
      {
        name: 'Costs: 2026',
        rows: [
          [
            { value: 'Item', bold: true },
            { value: 'Cost', bold: true },
          ],
          [{ value: 'Bulb' }, { value: 12.5, format: 'currency' }],
          [{ value: 'Total' }, { value: values.get('B3') as number, formula: 'SUM(B2:B2)*2' }],
          [{ value: new Date(2026, 11, 21) }, null],
        ],
        widths: [20, 12],
      },
    ]);
    const files = unzipSync(bytes);
    expect(strFromU8(must(files['xl/workbook.xml']))).toContain('name="Costs  2026"');
    expect(strFromU8(must(files['xl/worksheets/sheet1.xml']))).toContain('<f>SUM(B2:B2)*2</f><v>25</v>');
    const [sheet] = readXlsx(bytes);
    expect(sheet?.rows[2]).toEqual(['Total', 25]);
    expect(sheet?.rows[3]?.[0]).toBe('2026-12-21');
  });

  it('reads slides and draws their text', () => {
    const deck = readSlides({
      theme: 'night',
      aspect: '4:3',
      slides: [
        { layout: 'two', title: 'T', body: '- a\n- **b**', image: PIC, notes: 'say hi' },
        { layout: 'nope', image: 'not-a-hash' },
      ],
    });
    expect(deck.theme).toBe('night');
    expect(deck.slides[1]?.layout).toBe('content');
    expect(deck.slides[1]?.image).toBeUndefined();
    expect(slideTextHtml('Intro\n- one\n- <two>')).toBe('<p>Intro</p><ul><li>one</li><li>&lt;two&gt;</li></ul>');
  });

  it('reads recordings with their marks in time order', () => {
    const a = readAudio({ file: SOUND, marks: [{ t: 9, text: 'b' }, { t: 2, text: 'a' }, { t: -1 }], transcript: 'hello', duration: 12 });
    expect(a.marks.map((m) => m.t)).toEqual([2, 9]);
    expect(a.duration).toBe(12);
  });
});

describe('notes with rich blocks', () => {
  const note = (): Note => ({
    ...emptyNote('Lab notebook'),
    blocks: [
      { id: '1', type: 'database', db: sample() },
      { id: '2', type: 'sheet', sheet: readSheet({ cells: { A1: { v: 'Total' }, B1: { v: '=2+2' } }, shown: { B1: '4' } }) },
      { id: '3', type: 'slides', deck: readSlides({ slides: [{ layout: 'image', title: 'Photo', image: PIC }] }) },
      { id: '4', type: 'audio', audio: readAudio({ file: SOUND, title: 'Interview', marks: [{ t: 65, text: 'the key point' }] }) },
    ],
    attachments: [
      { id: PIC, name: 'photo.png', type: 'image/png', size: 3 },
      { id: SOUND, name: 'talk.webm', type: 'audio/webm', size: 3 },
    ],
  });
  const files = new Map([
    [PIC, new Uint8Array([1, 2, 3])],
    [SOUND, new Uint8Array([4, 5, 6])],
  ]);

  it('counts the files rich blocks use and finds their words', () => {
    const n = note();
    expect([...referencedFiles(n.blocks)].sort()).toEqual([PIC, SOUND]);
    const text = noteText(n);
    expect(text).toContain('Telescope');
    expect(text).toContain('Total 4');
    expect(text).toContain('the key point');
  });

  it('round-trips through .bnote as version 2, and plain notes stay version 1', () => {
    const packed = packNote(note(), files);
    expect(JSON.parse(strFromU8(must(unzipSync(packed)['note.json']))).version).toBe(2);
    const { note: back } = unpackNote(packed);
    expect(back.blocks.map((b) => b.type)).toEqual(['database', 'sheet', 'slides', 'audio']);
    expect(back.attachments).toHaveLength(2);
    const plain = packNote(emptyNote('x'), new Map());
    expect(JSON.parse(strFromU8(must(unzipSync(plain)['note.json']))).version).toBe(1);
  });

  it('writes rich blocks into HTML and Markdown', () => {
    const html = noteHtml(note(), (a) => `files/${a.name}`);
    expect(html).toContain('<th>Status</th>');
    expect(html).toContain('<td style="text-align:right">4</td>');
    expect(html).toContain('src="files/photo.png"');
    expect(html).toContain('<code>1:05</code> the key point');
    const md = strFromU8(must(unzipSync(noteMarkdownZip(note(), files, (h) => h))['note.md']));
    expect(md).toContain('| Name | Status | Cost | Opened | Tags | Done |');
    expect(md).toContain('| Total | 4 |');
    expect(md).toContain('### Photo');
    expect(md).toContain('- `1:05` the key point');
  });
});
