/** Scan Studio: finding pages, straightening, unbending, cleaning, fax compression and files, on pages made here. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import UTIF from 'utif2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isEmpty, LOOKS, type Look, looked } from '../../src/lib/scan/clean';
import { findPage } from '../../src/lib/scan/find';
import { encodeG4 } from '../../src/lib/scan/g4';
import { bending, gutter, leaning } from '../../src/lib/scan/level';
import { documentsOf, halves, millimetres, named, newPage, poseOf, rewritten, textOf, turned, type Word, withoutDirt } from '../../src/lib/scan/model';
import { pictureOf, writePdf, writeTiffPages, writeWord } from '../../src/lib/scan/out';
import { type Colour, greyOf, type Point, type Quad, WHOLE } from '../../src/lib/scan/pix';
import { flatSize, flatten, liftAt, paperRatio, through, viewOf } from '../../src/lib/scan/warp';

/** The same numbers every time. */
function dice(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A page of writing: lines of words, each letter a small stroke figure.  Gives ink as 0 (black) to 255. */
function writing(w: number, h: number, more: { size?: number; bend?: (x: number, y: number) => number } = {}): Uint8Array {
  const d = dice(7);
  const out = new Uint8Array(w * h).fill(255);
  const size = more.size ?? Math.round(h / 70);
  const dot = (x: number, y: number) => {
    const yy = Math.round(y + (more.bend?.(x / w, y / h) ?? 0) * h);
    const xx = Math.round(x);
    if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 20;
  };
  const stroke = Math.max(1, Math.round(size / 7));
  for (let y = h * 0.08; y < h * 0.92; y += size * 2) {
    const end = w * (d() < 0.15 ? 0.5 + d() * 0.3 : 0.9);
    let x = w * 0.1;
    while (x < end) {
      const letters = 2 + Math.floor(d() * 8);
      for (let k = 0; k < letters && x < end; k++) {
        const [wide, tall] = [size * (0.45 + d() * 0.25), size * (d() < 0.25 ? 1.35 : 1)];
        const kind = Math.floor(d() * 4);
        for (let i = 0; i < tall; i++)
          for (let s = 0; s < stroke; s++) {
            dot(x + s, y - i);
            if (kind % 2) dot(x + wide - s, y - i);
          }
        for (let i = 0; i < wide; i++)
          for (let s = 0; s < stroke; s++) {
            if (kind !== 1) dot(x + i, y - s);
            if (kind > 1) dot(x + i, y - size + s);
          }
        x += wide + size * 0.28;
      }
      x += size * 0.6;
    }
  }
  return out;
}
/** Lays a page on a table and takes its picture: seen at an angle, lit from one side, with noise. */
function photo(page: Uint8Array, pw: number, ph: number, quad: Quad, w: number, h: number, table: [number, number, number] = [96, 70, 48]): Colour {
  const d = dice(3);
  const data = new Uint8ClampedArray(w * h * 4);
  const v = viewOf(quad.map(([x, y]) => [x * w, y * h] as const));
  // The way back, by turning the matrix round.
  const [a, b, c, e, f, g, i, j, k] = v;
  const inv = [f * k - g * j, c * j - b * k, b * g - c * f, g * i - e * k, a * k - c * i, c * e - a * g, e * j - f * i, b * i - a * j, a * f - b * e];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [u, t] = through(inv, x + 0.5, y + 0.5);
      const o = (y * w + x) * 4;
      const light = 0.62 + 0.38 * (x / w) - 0.12 * (y / h);
      const noise = (d() - 0.5) * 9;
      const on = u >= 0 && t >= 0 && u < 1 && t < 1;
      const ink = on ? page[Math.floor(t * ph) * pw + Math.floor(u * pw)] : 0;
      const grain = 14 * Math.sin(x / 9 + Math.sin(y / 31) * 2);
      const own = on ? [ink * 0.95, ink * 0.93, ink * 0.88] : [table[0] + grain, table[1] + grain, table[2] + grain];
      for (let q = 0; q < 3; q++) data[o + q] = own[q] * light + noise;
      data[o + 3] = 255;
    }
  return { w, h, data };
}
const colourOf = (g: Uint8Array, w: number, h: number): Colour => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < g.length; i++) data.set([g[i], g[i], g[i], 255], i * 4);
  return { w, h, data };
};
const far = (a: Quad, b: Quad) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

describe('finding the page', () => {
  const page = writing(700, 990);
  it('finds its corners at an angle, on several tables', () => {
    for (const [name, quad, table] of [
      [
        'wood',
        [
          [0.2, 0.1],
          [0.82, 0.16],
          [0.9, 0.93],
          [0.1, 0.86],
        ],
        [96, 70, 48],
      ],
      [
        'dark',
        [
          [0.12, 0.2],
          [0.7, 0.06],
          [0.88, 0.84],
          [0.25, 0.95],
        ],
        [30, 32, 38],
      ],
      [
        'blue cloth',
        [
          [0.15, 0.12],
          [0.85, 0.1],
          [0.86, 0.9],
          [0.14, 0.92],
        ],
        [70, 90, 170],
      ],
    ] as [string, Quad, [number, number, number]][]) {
      const got = findPage(photo(page, 700, 990, quad, 900, 1200, table));
      expect(got, name).not.toBeNull();
      expect(far(got?.quad ?? WHOLE, quad), `${name} ${JSON.stringify(got)}`).toBeLessThan(0.02);
      expect(got?.sure ?? 0, name).toBeGreaterThan(0.3);
    }
  });
  it('does not make one up', () => {
    const d = dice(5);
    const data = new Uint8ClampedArray(600 * 800 * 4);
    for (let i = 0; i < 600 * 800; i++) data.set([120 + d() * 20, 110 + d() * 20, 100 + d() * 20, 255], i * 4);
    expect(findPage({ w: 600, h: 800, data })).toBeNull();
  });
});

describe('the flat page', () => {
  it('has the shape of the paper, however it was held', () => {
    // An A4 sheet seen by a lens of 1.1 times the picture's width, turned about two axes.
    const [w, h, f] = [1200, 1600, 1320];
    const see = (X: number, Y: number): Point => {
      const [a, b] = [0.5, -0.35];
      const [x, z0] = [X * Math.cos(b), X * Math.sin(b)];
      const [y, z] = [Y * Math.cos(a) - z0 * Math.sin(a), Y * Math.sin(a) + z0 * Math.cos(a)];
      const d = f / (4.4 + z);
      return [w / 2 + x * d, h / 2 + y * d];
    };
    const q = [see(-1.05, -1.485), see(1.05, -1.485), see(1.05, 1.485), see(-1.05, 1.485)];
    expect(paperRatio(q, w, h)).toBeCloseTo(210 / 297, 2);
    // Straight from above the sides tell.
    expect(
      paperRatio(
        [
          [100, 100],
          [310, 100],
          [310, 397],
          [100, 397],
        ],
        500,
        600,
      ),
    ).toBeCloseTo(210 / 297, 3);
  });
  it('gives back what lay on the table', () => {
    const page = writing(600, 849, { size: 16 });
    const quad: Quad = [
      [0.2, 0.1],
      [0.82, 0.16],
      [0.9, 0.93],
      [0.1, 0.86],
    ];
    const p = photo(page, 600, 849, quad, 1500, 2000);
    const flat = greyOf(flatten(p, { quad, turn: 0, fine: 0, bend: null, ratio: 600 / 849 }, 849));
    // Ink where there was ink: compared as a whole.  A hair is left off at every edge.
    const inner = (u: number) => 0.003 + u * 0.994;
    let [same, all] = [0, 0];
    const [W, H] = [flat.w, flat.h];
    for (let y = 0; y < H; y += 3)
      for (let x = 0; x < W; x += 3) {
        const was = page[Math.floor(inner((y + 0.5) / H) * 849) * 600 + Math.floor(inner((x + 0.5) / W) * 600)] < 128;
        const light = 0.62 + 0.38 * 0.5;
        const is = flat.data[y * W + x] < 235 * light * 0.62;
        if (was || is) all++;
        if (was && is) same++;
      }
    expect(same / all).toBeGreaterThan(0.55);
    // Turned a quarter to the right the top left corner lies top right.
    const mark = colourOf(new Uint8Array(40 * 60).fill(255), 40, 60);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) mark.data.set([0, 0, 0, 255], (y * 40 + x) * 4);
    const at = (c: Colour, x: number, y: number) => c.data[(y * c.w + x) * 4];
    const right = flatten(mark, { quad: WHOLE, turn: 1, fine: 0, bend: null, ratio: 40 / 60 });
    expect([right.w, right.h, at(right, 55, 5), at(right, 5, 5)]).toEqual([60, 40, 0, 255]);
    const under = flatten(mark, { quad: WHOLE, turn: 2, fine: 0, bend: null, ratio: 40 / 60 });
    expect([at(under, 35, 55), at(under, 5, 5)]).toEqual([0, 255]);
    const left = flatten(mark, { quad: WHOLE, turn: 3, fine: 0, bend: null, ratio: 40 / 60 });
    expect([left.w, at(left, 5, 35), at(left, 55, 5)]).toEqual([60, 0, 255]);
    expect(flatSize({ quad: WHOLE, turn: 0, fine: 0, bend: null, ratio: 0 }, 2480, 3508)).toEqual([2480, 3508]);
  });
  it('is straightened by what its lines tell', () => {
    const page = colourOf(writing(1000, 1414), 1000, 1414);
    for (const by of [-7.3, -1.2, 0, 2.5, 11]) {
      const leant = flatten(page, { quad: WHOLE, turn: 0, fine: by, bend: null, ratio: 1000 / 1414 });
      const got = leaning(greyOf(leant));
      expect(got.sure, `${by}`).toBeGreaterThan(0.3);
      expect(Math.abs(got.degrees + by), `${by}: ${got.degrees}`).toBeLessThan(0.12);
    }
    expect(leaning(greyOf(colourOf(new Uint8Array(400 * 500).fill(250), 400, 500))).sure).toBe(0);
  });
  it('is unbent', () => {
    // A page of a thick book: the lines bow, at the top more than at the foot.
    const bow = (x: number, y: number) => (0.03 - 0.025 * y) * Math.sin(x * Math.PI) + 0.012 * x * x;
    const g = greyOf(colourOf(writing(1000, 1414, { bend: bow }), 1000, 1414));
    const got = bending(g);
    expect(got).not.toBeNull();
    expect(got?.after ?? 9).toBeLessThan((got?.before ?? 0) * 0.35);
    // What is taken out is the bow itself, apart from what moves a whole line.
    const b = got?.bend ?? { c: [] };
    for (const y of [0.25, 0.5, 0.75]) {
      const off = [0.15, 0.35, 0.55, 0.75, 0.88].map((x) => bow(x, y) + liftAt(b, x, y));
      expect(Math.max(...off) - Math.min(...off), `at ${y}: ${off.map((v) => v.toFixed(4))}`).toBeLessThan(0.006);
    }
    expect(bending(greyOf(colourOf(writing(1000, 1414), 1000, 1414)))).toBeNull();
  });
  it('knows an open book', () => {
    const [w, h] = [1400, 1000];
    const g = new Uint8Array(w * h).fill(240);
    const half = writing(640, 940);
    for (let y = 0; y < 940; y++)
      for (let x = 0; x < 640; x++) {
        g[(y + 30) * w + x + 40] = Math.min(240, half[y * 640 + x]);
        g[(y + 30) * w + x + 735] = Math.min(240, half[y * 640 + x]);
      }
    for (let y = 0; y < h; y++) for (let x = 660; x < 750; x++) g[y * w + x] = Math.min(g[y * w + x], 120 + Math.abs(x - 706) * 2.4);
    expect(gutter({ w, h, data: g })).toBeCloseTo(706 / 1400, 1);
    expect(gutter({ w: 700, h: 1000, data: g.subarray(0, 700_000) })).toBeNull();
  });
});

describe('looks', () => {
  const page = writing(800, 1131);
  const lit = colourOf(page, 800, 1131);
  for (let y = 0; y < 1131; y++)
    for (let x = 0; x < 800; x++) {
      // Yellowish paper in a shadow that falls to the left.
      const l = 0.45 + 0.5 * (x / 800);
      const i = (y * 800 + x) * 4;
      lit.data[i] *= l * 0.97;
      lit.data[i + 1] *= l * 0.93;
      lit.data[i + 2] *= l * 0.8;
    }
  const mean = (c: Colour, test: (i: number) => boolean) => {
    const s = [0, 0, 0, 0];
    for (let i = 0; i < c.w * c.h; i++)
      if (test(i)) {
        for (let k = 0; k < 3; k++) s[k] += c.data[i * 4 + k];
        s[3]++;
      }
    return s.slice(0, 3).map((v) => v / s[3]);
  };
  const by = (id: string): Look => LOOKS.find((l) => l.id === id)?.look ?? LOOKS[0].look;
  it('make the paper white and leave the ink dark', () => {
    for (const id of ['colour', 'grey']) {
      const { picture } = looked(lit, by(id));
      const paper = mean(picture, (i) => page[i] > 200);
      const ink = mean(picture, (i) => page[i] < 100);
      expect(Math.min(...paper), id).toBeGreaterThan(243);
      expect(Math.max(...ink), id).toBeLessThan(70);
    }
    expect(looked(lit, by('photo')).picture.data.slice(4000, 4100)).toEqual(lit.data.slice(4000, 4100));
  });
  it('tell ink from paper in black and white', () => {
    const { ink } = looked(lit, by('ink'));
    let [same, all] = [0, 0];
    for (let i = 0; i < page.length; i++) {
      const was = page[i] < 128;
      if (was || ink?.[i]) all++;
      if (was && ink?.[i]) same++;
    }
    expect(same / all).toBeGreaterThan(0.85);
  });
  it('fill the dark edge of the table, and take dust out', () => {
    const c = { ...lit, data: new Uint8ClampedArray(lit.data) };
    for (let y = 0; y < 1131; y++) for (let x = 780; x < 800; x++) c.data.set([25, 25, 25, 255], (y * 800 + x) * 4);
    const d = dice(11);
    const specks: number[] = [];
    for (let k = 0; k < 60; k++) {
      const i = Math.floor(30 + d() * 30) * 800 + Math.floor(100 + d() * 600);
      specks.push(i);
      c.data.set([40, 40, 40, 255], i * 4);
    }
    const { ink } = looked(c, { ...by('ink'), dust: 60 });
    let edge = 0;
    for (let y = 0; y < 1131; y++) for (let x = 782; x < 800; x++) edge += ink?.[y * 800 + x] ?? 0;
    expect(edge).toBe(0);
    expect(specks.filter((i) => ink?.[i]).length).toBe(0);
  });
  it('know an empty page', () => {
    const d = dice(2);
    const none = new Uint8Array(400 * 560).map(() => 225 + d() * 18);
    expect(isEmpty({ w: 400, h: 560, data: none })).toBe(true);
    expect(isEmpty(greyOf(lit))).toBe(false);
  });
});

describe('fax compression', () => {
  it('comes back bit by bit', () => {
    const d = dice(9);
    for (const [w, h, make] of [
      [64, 40, () => 0],
      [64, 40, () => 1],
      [1, 5, (x: number, y: number) => (x + y) % 2],
      [203, 90, (x: number, y: number) => (d() < 0.5 && x > y ? 1 : 0)],
      [2700, 60, (x: number, y: number) => (x > 5 && x < 2690 && y > 10 ? 1 : 0)],
      [5300, 12, (x: number) => (x > 2650 ? 1 : 0)],
      [800, 1131, (x: number, y: number) => (writing800[y * 800 + x] < 128 ? 1 : 0)],
    ] as [number, number, (x: number, y: number) => number][]) {
      const ink = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) ink[y * w + x] = make(x, y);
      const tiff = writeTiffPages([{ w, h, dpi: 300, ink, rgba: null, grey: false }]);
      const [ifd] = UTIF.decode(tiff.buffer as ArrayBuffer);
      UTIF.decodeImage(tiff.buffer as ArrayBuffer, ifd);
      const rgba = UTIF.toRGBA8(ifd);
      let wrong = 0;
      for (let i = 0; i < ink.length; i++) if (rgba[i * 4] < 128 !== (ink[i] === 1)) wrong++;
      expect(wrong, `${w} × ${h}`).toBe(0);
    }
    // Writing gets small.
    const page = new Uint8Array(800 * 1131).map((_, i) => (writing800[i] < 128 ? 1 : 0));
    expect(encodeG4(page, 800, 1131).length).toBeLessThan((800 * 1131) / 8 / 3);
  });
});
const writing800 = writing(800, 1131);

describe('files', () => {
  let folder = '';
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'benchtop-scan-'));
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const ink = new Uint8Array(800 * 1131).map((_, i) => (writing800[i] < 128 ? 1 : 0));
  const words: Word[] = [
    { text: 'Hello', x: 0.1, y: 0.1, w: 0.1, h: 0.02, sure: 96, line: 0, paragraph: 0 },
    { text: 'museum', x: 0.22, y: 0.1, w: 0.15, h: 0.02, sure: 90, line: 0, paragraph: 0 },
  ];
  it('PDF holds black and white as fax, with words to find', async () => {
    const page = { w: 800, h: 1131, mm: [210, 296.9] as const, jpeg: null, ink, words };
    const bytes = await writePdf([page, page], { title: 'Two pages', author: 'Asha', text: true, archive: false, language: 'en' });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(pictureOf(doc, 0)?.filter).toBe('/CCITTFaxDecode');
    expect(Math.round(doc.getPage(0).getWidth())).toBe(595);
    if (!existsSync('/usr/bin/pdftoppm')) return;
    const file = join(folder, 'a.pdf');
    writeFileSync(file, bytes);
    expect(execFileSync('/usr/bin/pdftotext', [file, '-']).toString()).toContain('Hello museum');
    execFileSync('/usr/bin/pdftoppm', ['-r', '96.76', '-gray', '-f', '1', '-l', '1', file, join(folder, 'a')]);
    const pgm = readFileSync(join(folder, 'a-1.pgm'));
    const head = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(pgm.toString('latin1', 0, 40));
    const [w, h, off] = [Number(head?.[1]), Number(head?.[2]), head?.[0].length ?? 0];
    expect(Math.abs(w - 800)).toBeLessThan(3);
    // The page is not upside down, nor black where it should be white.
    let [same, all] = [0, 0];
    for (let y = 0; y < h; y += 2)
      for (let x = 0; x < w; x += 2) {
        const was = ink[Math.min(1130, Math.round((y / h) * 1131)) * 800 + Math.min(799, Math.round((x / w) * 800))] === 1;
        const is = pgm[off + y * w + x] < 150;
        if (was || is) all++;
        if (was && is) same++;
      }
    expect(same / all).toBeGreaterThan(0.6);
  });
  it('both sides of a card lie on one sheet in their true size', async () => {
    const card = { w: 856, h: 540, mm: [85.6, 54] as const, jpeg: null, ink: new Uint8Array(856 * 540), words: null };
    const doc = await PDFDocument.load(await writePdf([card, card, card], { title: '', author: '', text: false, archive: false, language: 'en', cards: true }));
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getSize()).toEqual({ width: 595.276, height: 841.89 });
  });
  it('TIFF keeps all pages, colours and dots', () => {
    const rgba = new Uint8ClampedArray(50 * 30 * 4);
    for (let i = 0; i < 1500; i++) rgba.set([i % 256, (i * 3) % 256, 200, 255], i * 4);
    const tiff = writeTiffPages([
      { w: 800, h: 1131, dpi: 300, ink, rgba: null, grey: false },
      { w: 50, h: 30, dpi: 150, ink: null, rgba, grey: false },
      { w: 50, h: 30, dpi: 150, ink: null, rgba, grey: true },
    ]);
    const ifds = UTIF.decode(tiff.buffer as ArrayBuffer);
    expect(ifds).toHaveLength(3);
    UTIF.decodeImage(tiff.buffer as ArrayBuffer, ifds[1]);
    expect([...UTIF.toRGBA8(ifds[1]).slice(40, 48)]).toEqual([...rgba.slice(40, 48)]);
    if (!existsSync('/usr/bin/identify')) return;
    const file = join(folder, 'a.tif');
    writeFileSync(file, tiff);
    expect(execFileSync('/usr/bin/identify', ['-units', 'PixelsPerInch', '-format', '%w %h %x %[compression]\n', file]).toString()).toMatch(/800 1131 300 Group4\n50 30 150 Zip/);
  });
  it('Word holds the text', async () => {
    const bytes = await writeWord('Notes', ['First paragraph.\n\nSecond one.', 'Next page.']);
    const { documentText } = await import('../../src/lib/documents');
    const text = await documentText('a.docx', bytes);
    expect(text).toContain('First paragraph.');
    expect(text).toContain('Next page.');
  });
});

describe('pages', () => {
  const p = newPage({ file: 'f', width: 1000, height: 1400 });
  it('turn with all that lies on them', () => {
    const w = { ...p, wipes: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.1 }] };
    let t: typeof p = w;
    for (let i = 0; i < 4; i++) t = turned(t, 1);
    expect(t.turn).toBe(0);
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(t.wipes[0][k]).toBeCloseTo(w.wipes[0][k]);
    expect(turned(turned(w, 1), -1).wipes[0].x).toBeCloseTo(0.1);
    expect(turned(w, 2).wipes[0]).toMatchObject({ x: expect.closeTo(0.6), y: expect.closeTo(0.7) });
  });
  it('split into halves', () => {
    const [a, b] = halves(p, 0.4);
    expect(a.quad[1]).toEqual([0.4, 0]);
    expect(b.quad[0]).toEqual([0.4, 0]);
    expect(a.id).not.toBe(b.id);
  });
  it('have a size on paper', () => {
    expect(millimetres({ ...p, paper: 'a4' }, 1000, 1414, 'a4')[0]).toBeCloseTo(210, 0);
    expect(millimetres({ ...p, dpi: 300 }, 1200, 600, 'a4')).toEqual([101.6, 50.8]);
    // A long receipt keeps its shape and fits into the paper.
    const [w, h] = millimetres(p, 500, 2000, 'a4');
    expect([w, h].map(Math.round)).toEqual([74, 297]);
    expect(poseOf({ ...p, paper: 'a4' }).ratio).toBeCloseTo(210 / 297);
    expect(poseOf({ ...p, width: 1400, height: 1000, paper: 'a4' }).ratio).toBeCloseTo(297 / 210);
  });
  it('give their text, with broken words joined', () => {
    const w = (text: string, line: number, paragraph: number, x = 0): Word => ({ text, x, y: line * 0.1 + paragraph * 0.08, w: 0.1, h: 0.05, sure: 90, line, paragraph });
    const words = [w('The', 0, 0), w('muse-', 0, 0, 0.2), w('um', 1, 0), w('opens.', 1, 0, 0.2), w('Free', 2, 1)];
    expect(textOf(words)).toBe('The museum opens.\n\nFree');
    const now = rewritten(words, 1, 'um is open.');
    expect(textOf(now)).toBe('The museum is open.\n\nFree');
    expect(rewritten(words, 1, 'um closes.')[3]).toMatchObject({ text: 'closes.', x: 0.2, sure: 100 });
    // A line that is full goes on in the next, whatever the reader takes for a paragraph; a short one ends it.
    const l = (text: string, line: number, wide: number): Word[] => {
      const parts = text.split(' ');
      return parts.map((t, i) => ({ text: t, x: 0.1 + (wide * i) / parts.length, y: 0.1 + line * 0.03, w: wide / parts.length - 0.01, h: 0.02, sure: 90, line, paragraph: line }));
    };
    expect(textOf([l('It was built', 0, 0.8), l('in 1712.', 1, 0.2), l('Nobody knows it', 2, 0.79), l('by whom.', 3, 0.2)].flat())).toBe('It was built in 1712.\n\nNobody knows it by whom.');
  });
  it('lose what is no writing', () => {
    const w = (text: string, x: number, line: number, sure = 90, wide = 0.05): Word => ({ text, x, y: line * 0.03, w: wide, h: 0.02, sure, line, paragraph: line });
    const words = [w('|', 0, 0, 92, 0.001), w('how', 0.1, 0), w('–', 0.2, 0), w('much', 0.3, 0), w('|', 0.5, 0, 40), w('|', 0, 1), w('_', 0.4, 1)];
    expect(withoutDirt(words).map((x) => x.text)).toEqual(['how', '–', 'much']);
  });
  it('are named and parted into documents', () => {
    const now = new Date(2026, 11, 27, 4, 5);
    expect(named('{date} {name} {n:3}', 'Letters: A/B', 7, now)).toBe('2026-12-27 Letters A B 007');
    const pages = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...p, id }));
    expect(documentsOf(pages, 'empty', 1, new Set(['c'])).map((x) => x.map((y) => y.id).join(''))).toEqual(['ab', 'de']);
    expect(documentsOf(pages, 'every', 2, new Set()).map((x) => x.length)).toEqual([2, 2, 1]);
  });
});
