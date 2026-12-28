import { describe, expect, it } from 'vitest';
import { madeOf, partsFor, withAccents } from '../../src/lib/font/accents';
import { checked } from '../../src/lib/font/check';
import { boxOf, fromSvg, joined, keysIn, kinded, lined, moved, nearest, openedAt, startingAt, toSvg, transformed, withNode, without } from '../../src/lib/font/edit';
import { evened, fitted, outlines } from '../../src/lib/font/fit';
import { handSheets, LINES, PER_SHEET, readHand, sheetsOfLetters } from '../../src/lib/font/hand';
import { addGlyphs, changeGlyph, drawn, type Font, kernOf, laidOut, namesIn, newFont, newGlyph, sidesOf, withLeft, withRight } from '../../src/lib/font/model';
import { fitting } from '../../src/lib/font/samples';
import { areaOf, directed, extremesOf, reversed, rounded, simpler, thicker, united, withExtremes } from '../../src/lib/font/shape';
import { airOf, groupsFor, kerned, kernFor, setKern, sidesFor, spaced } from '../../src/lib/font/spacing';
import { PAGE } from '../../src/lib/form/paper';
import type { Colour, Quad } from '../../src/lib/scan/pix';
import { through, viewOf } from '../../src/lib/scan/warp';
import { ellipsePath, type Pt, polyPath, rectPath, segmentsOf } from '../../src/lib/vector';

const codes = (t: string) => [...t].map((c) => c.codePointAt(0) as number);
/** A plain face of bars and rounds: enough to space, set and mend. */
function plain(): Font {
  let f = newFont('Plain', codes('nolHOATVLt.0123456789'));
  const put = (n: string, paths: ReturnType<typeof rectPath>[]) => {
    f = changeGlyph(f, n, { paths, width: 700 });
  };
  const ring = (cx: number, cy: number, r: number, t: number) => [ellipsePath(cx, cy, r, r), reversed(ellipsePath(cx, cy, r - t, r - t))];
  put('n', [
    polyPath(
      [
        [100, 0],
        [180, 0],
        [180, 420],
        [400, 420],
        [400, 0],
        [480, 0],
        [480, 500],
        [100, 500],
      ],
      true,
    ),
  ]);
  put('o', ring(350, 250, 250, 80));
  put('l', [rectPath(150, 0, 80, 720)]);
  put('t', [
    polyPath(
      [
        [150, 0],
        [230, 0],
        [230, 420],
        [320, 420],
        [320, 500],
        [230, 500],
        [230, 640],
        [150, 640],
        [150, 500],
        [60, 500],
        [60, 420],
        [150, 420],
      ],
      true,
    ),
  ]);
  put('H', [
    polyPath(
      [
        [100, 0],
        [190, 0],
        [190, 310],
        [500, 310],
        [500, 0],
        [590, 0],
        [590, 700],
        [500, 700],
        [500, 390],
        [190, 390],
        [190, 700],
        [100, 700],
      ],
      true,
    ),
  ]);
  put('O', ring(400, 350, 350, 90));
  put('A', [
    polyPath(
      [
        [20, 0],
        [110, 0],
        [320, 560],
        [530, 0],
        [620, 0],
        [370, 700],
        [270, 700],
      ],
      true,
    ),
  ]);
  put('V', [
    polyPath(
      [
        [20, 700],
        [270, 0],
        [370, 0],
        [620, 700],
        [530, 700],
        [320, 140],
        [110, 700],
      ],
      true,
    ),
  ]);
  put('T', [
    polyPath(
      [
        [280, 0],
        [370, 0],
        [370, 620],
        [600, 620],
        [600, 700],
        [50, 700],
        [50, 620],
        [280, 620],
      ],
      true,
    ),
  ]);
  put('L', [
    polyPath(
      [
        [100, 0],
        [520, 0],
        [520, 80],
        [190, 80],
        [190, 700],
        [100, 700],
      ],
      true,
    ),
  ]);
  put('period', [rectPath(100, 0, 100, 100)]);
  for (const n of 'zero one two three four five six seven eight nine'.split(' ')) put(n, [rectPath(100, 0, n === 'one' ? 90 : 380, 700)]);
  return f;
}

describe('spacing', () => {
  it('gives every letter the white that n and o have', () => {
    let f = plain();
    for (const [n, l, r] of [
      ['n', 90, 85],
      ['o', 45, 45],
      ['H', 95, 95],
      ['O', 45, 45],
    ] as const)
      f = withRight(withLeft(f, n, l), n, r);
    const air = airOf(f);
    expect(air.small).toBeGreaterThan(80);
    expect(air.small).toBeLessThan(110);
    f = spaced(f, f.order, air);
    // Uprights get more white at their sides than rounds, and rounds more than open sides.
    const [n, o, l, t] = ['n', 'o', 'l', 't'].map((x) => sidesOf(f, x));
    expect(n.left).toBeGreaterThan(o.left + 15);
    expect(l.left).toBeCloseTo(n.left, -1);
    expect(t.left).toBeLessThan(o.left);
    expect(sidesOf(f, 'A').left).toBeLessThan(sidesOf(f, 'H').left - 40);
    expect(sidesFor(f, '.notdef', air)).not.toBeNull();
    // Figures that had one width still have one.
    expect(new Set('zero one two three four five six seven eight nine'.split(' ').map((x) => f.glyphs[x].width)).size).toBe(1);
    const one = sidesOf(f, 'one');
    expect(Math.abs(one.left - one.right)).toBeLessThan(4);
  });

  it('finds the pairs that stand too far apart, and leaves the others', () => {
    let f = plain();
    f = spaced(f, f.order, airOf(f));
    const c = { strength: 0.9, least: 12 };
    expect(kernFor(f, 'H', 'H', c)).toBe(0);
    expect(kernFor(f, 'n', 'o', c)).toBe(0);
    for (const [a, b] of [
      ['A', 'V'],
      ['V', 'A'],
      ['A', 'T'],
      ['L', 'T'],
      ['T', 'o'],
    ])
      expect(kernFor(f, a, b, c), `${a}${b}`).toBeLessThan(-30);
    expect(kernFor(f, 'A', 'V', { ...c, strength: 0.4 })).toBeGreaterThan(kernFor(f, 'A', 'V', c));
    const { font, made } = kerned(f, f.order, c);
    expect(made).toBeGreaterThan(8);
    expect(kernOf(font, 'A', 'V')).toBeLessThan(-30);
    // Set by hand stays, and a pair in groups can be set for all of them.
    const mine = setKern(font, 'A', 'V', -77, false);
    expect(kernOf(kerned(mine, mine.order, c).font, 'A', 'V')).toBe(-77);
    expect(kernOf(setKern(mine, 'A', 'V', null, false), 'A', 'V')).toBe(0);
  });

  it('puts letters that end alike into groups', () => {
    let f = plain();
    f = addGlyphs(f, [
      newGlyph('Aacute', { codes: [0xc1], width: 700, parts: [{ glyph: 'A', m: [1, 0, 0, 1, 0, 0] }] }),
      newGlyph('d', { codes: [100], width: 700, paths: [ellipsePath(250, 250, 200, 250)] }),
    ]);
    f = changeGlyph(f, 'd', { paths: [...f.glyphs.o.paths, rectPath(520, 0, 80, 720)] });
    const g = groupsFor(f, f.order);
    expect(g.find((x) => x.side === 'left' && x.glyphs.includes('A'))?.glyphs).toEqual(['A', 'Aacute']);
    expect(g.find((x) => x.side === 'right' && x.glyphs.includes('o'))?.glyphs).toContain('d');
    expect(g.find((x) => x.side === 'left' && x.glyphs.includes('o'))?.glyphs ?? []).not.toContain('d');
    const k = setKern({ ...f, groups: g }, 'Aacute', 'V', -50, true);
    expect([kernOf(k, 'A', 'V'), kernOf(k, 'Aacute', 'V')]).toEqual([-50, -50]);
  });
});

describe('accents', () => {
  it('stand where the anchors say, or over the middle', () => {
    let f = newFont('X', codes('aHi'));
    f = changeGlyph(f, 'a', { width: 500, paths: [rectPath(50, 0, 400, 500)] });
    f = changeGlyph(f, 'H', { width: 700, paths: [rectPath(100, 0, 500, 700)] });
    f = addGlyphs(f, [
      newGlyph('acutecomb', { codes: [0x301], width: 0, paths: [rectPath(-30, 560, 60, 100)] }),
      newGlyph('dieresis', { codes: [0xa8], width: 400, paths: [rectPath(100, 560, 60, 80), rectPath(240, 560, 60, 80)] }),
      newGlyph('cedilla', { codes: [0xb8], width: 300, paths: [rectPath(120, -160, 60, 160)] }),
      newGlyph('dotlessi', { codes: [0x131], width: 200, paths: [rectPath(60, 0, 80, 500)] }),
    ]);
    expect(madeOf(0xe1)).toEqual([0x61, 0x301]);
    expect(madeOf(0x61)).toBeNull();
    expect(partsFor(f, 0xe1)).toEqual({
      width: 500,
      parts: [
        { glyph: 'a', m: [1, 0, 0, 1, 0, 0] },
        { glyph: 'acutecomb', m: [1, 0, 0, 1, 250, 0] },
      ],
    });
    // Over a capital it rises; i loses its dot.
    const { font, made, lacks } = withAccents(f, codes('áäçÁḦíñ'));
    expect(made).toEqual(['aacute', 'adieresis', 'Aacute', 'uni1E26', 'iacute'].filter((n) => font.glyphs[n]));
    expect(drawn(font, 'uni1E26').box?.y).toBe(0);
    expect(font.glyphs.uni1E26.parts[1].m[5]).toBeGreaterThan(150);
    expect(font.glyphs.iacute.parts[0].glyph).toBe('dotlessi');
    expect(lacks).toEqual(expect.arrayContaining([0x63, 0x41, 0x6e, 0x303]));
    // With anchors.
    f = { ...f, glyphs: { ...f.glyphs, a: { ...f.glyphs.a, anchors: [{ name: 'top', x: 300, y: 520 }] }, acutecomb: { ...f.glyphs.acutecomb, anchors: [{ name: '_top', x: 0, y: 560 }] } } };
    expect(partsFor(f, 0xe1)).toMatchObject({ parts: [{}, { m: [1, 0, 0, 1, 300, -40] }] });
  });
});

describe('outlines', () => {
  it('get their extremes, directions and thickness', async () => {
    const o = ellipsePath(300, 300, 200, 200);
    const tilted = {
      ...o,
      nodes: o.nodes.map((n) => {
        const t = (p: Pt): Pt => [300 + (p[0] - 300) * 0.8 - (p[1] - 300) * 0.6, 300 + (p[0] - 300) * 0.6 + (p[1] - 300) * 0.8];
        const [x, y] = t([n.x, n.y]);
        return { x, y, smooth: true, ...(n.hin ? { hin: t(n.hin) } : {}), ...(n.hout ? { hout: t(n.hout) } : {}) };
      }),
    };
    expect(segmentsOf(tilted).some((s) => extremesOf(s).length)).toBe(true);
    const good = withExtremes(tilted);
    expect(segmentsOf(good).every((s) => !extremesOf(s).length)).toBe(true);
    expect(Math.abs(areaOf(good) / areaOf(tilted) - 1)).toBeLessThan(0.003);
    const hole = ellipsePath(300, 300, 100, 100);
    const d = directed([reversed(o), hole]);
    expect(areaOf(d[0])).toBeGreaterThan(0);
    expect(areaOf(d[1])).toBeLessThan(0);
    const fat = thicker([rectPath(0, 0, 100, 400)], 10);
    expect(drawn({ glyphs: { x: newGlyph('x', { paths: fat }) } }, 'x').box).toEqual({ x: -10, y: -10, w: 120, h: 420 });
    const one = await united([rectPath(0, 0, 300, 100), rectPath(200, 0, 100, 400)]);
    expect(one).toHaveLength(1);
    expect(areaOf(one[0])).toBeCloseTo(60_000, -1);
    // Fewer points for the same shape.
    const many = { closed: true, nodes: Array.from({ length: 90 }, (_, i) => ({ x: 300 + 200 * Math.cos((i / 45) * Math.PI), y: 300 + 200 * Math.sin((i / 45) * Math.PI), smooth: true })) };
    const few = simpler(
      {
        ...many,
        nodes: many.nodes.map((n, i) => {
          const a = (i / 45) * Math.PI;
          const k = 4.65;
          return { ...n, hin: [n.x + k * Math.sin(a), n.y - k * Math.cos(a)] as Pt, hout: [n.x - k * Math.sin(a), n.y + k * Math.cos(a)] as Pt };
        }),
      },
      1,
    );
    expect(few.nodes.length).toBeLessThan(12);
    expect(Math.abs(areaOf(few) - Math.PI * 200 * 200)).toBeLessThan(800);
  });

  it('are found in a picture and drawn with few curves', () => {
    const [w, h] = [200, 160];
    const ink = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - 90, y - 80);
        ink[y * w + x] = Math.max(0, Math.min(1, 60.5 - d)) * Math.max(0, Math.min(1, d - 29.5));
      }
    const lines = outlines(ink, w, h);
    expect(lines).toHaveLength(2);
    const paths = directed(lines.map((l) => rounded(fitted(evened(l), true, { off: 0.6, reach: 8 }), 0.01)));
    expect(paths.map((p) => p.nodes.length).every((n) => n <= 8)).toBe(true);
    expect(areaOf(paths[0]) + areaOf(paths[1])).toBeCloseTo(Math.PI * (60 * 60 - 30 * 30), -2);
  });
});

describe('checks', () => {
  it('tell what is wrong, and with which letters', () => {
    let f = plain();
    f = { ...f, info: { ...f.info, licence: 'OFL 1.1' } };
    expect(checked(f).filter((x) => x.level === 'bad')).toEqual([]);
    f = changeGlyph(f, 'o', { paths: f.glyphs.o.paths.map((p, i) => (i ? ellipsePath(350, 250, 170, 170) : p)) });
    f = changeGlyph(f, 'l', { paths: [{ ...f.glyphs.l.paths[0], closed: false }] });
    f = changeGlyph(f, 'A', { codes: [65, 0x6e] });
    f = { ...f, info: { ...f.info, family: '', mono: true } };
    const bad = checked(f).filter((x) => x.level === 'bad');
    expect(bad.map((x) => x.text.slice(0, 24))).toEqual(
      ['The font has no name.', 'One letter has open line', 'One letter has a line th', 'Some characters belong t', 'The font says that all l'].map((t) => t.slice(0, 24)),
    );
    expect(bad[2]).toMatchObject({ glyphs: ['o'], mend: 'direction' });
  });
  it('know which texts a font can show', () => {
    const have = new Set(codes(' ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'));
    expect(fitting((c) => have.has(c)).map((s) => s.id)).toEqual(expect.arrayContaining(['en', 'caps']));
    expect(fitting((c) => have.has(c)).map((s) => s.id)).not.toContain('hi');
    const f = addGlyphs(newFont('T', codes('AB')), [newGlyph('A.sc', { width: 300 })]);
    expect(namesIn(f, 'A/A.sc B')).toEqual(['A', 'A.sc', 'B']);
    expect(laidOut(f, 'A/A.sc').map((x) => [x.name, x.x])).toEqual([
      ['A', 0],
      ['A.sc', 600],
    ]);
  });
});

/* ------------------------------------------------------------------------ handwriting -- */

const DOTS = 7;
/** A sheet as it is printed, with letters written in some boxes: `at` paints in millimetres from the box's top left. */
function filledIn(letters: readonly string[], sheet: number, write: (letter: string, ink: (x: number, y: number) => boolean) => ((x: number, y: number) => boolean) | null): Uint8Array {
  const s = handSheets(letters, 'Test')[sheet];
  const [w, h] = [PAGE.w * DOTS, PAGE.h * DOTS];
  const out = new Uint8Array(w * h).fill(250);
  const box = (x: number, y: number, bw: number, bh: number, v = 15) => {
    for (let j = Math.round(y * DOTS); j < Math.max(Math.round(y * DOTS) + 1, Math.round((y + bh) * DOTS)); j++)
      for (let i = Math.round(x * DOTS); i < Math.max(Math.round(x * DOTS) + 1, Math.round((x + bw) * DOTS)); i++) if (i >= 0 && j >= 0 && i < w && j < h) out[j * w + i] = v;
  };
  const cells: { x: number; y: number }[] = [];
  for (const m of s.marks)
    if (m.t === 'box' && m.full) box(m.x, m.y, m.w, m.h, m.w < 0.2 ? 120 : 15);
    else if (m.t === 'box') {
      cells.push(m);
      for (const [x, y, bw, bh] of [
        [m.x, m.y, m.w, 0.2],
        [m.x, m.y + m.h, m.w, 0.2],
        [m.x, m.y, 0.2, m.h],
        [m.x + m.w, m.y, 0.2, m.h],
      ])
        box(x, y, bw, bh);
    }
  sheetsOfLetters(letters)[sheet].forEach((letter, k) => {
    const paint = write(letter, () => false);
    if (!paint) return;
    const c = cells[k];
    for (let j = 0; j < 21.8 * DOTS; j++) for (let i = 0; i < 23.4 * DOTS; i++) if (paint((i + 0.5) / DOTS, (j + 0.5) / DOTS)) out[Math.round(c.y * DOTS + j) * w + Math.round(c.x * DOTS + i)] = 35;
  });
  return out;
}
function photo(page: Uint8Array, quad: Quad, w: number, h: number): Colour {
  let seed = 5;
  const d = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const data = new Uint8ClampedArray(w * h * 4);
  const [a, b, c, e, f, g, i, j, k] = viewOf(quad.map(([x, y]) => [x * w, y * h] as const));
  const back = [f * k - g * j, c * j - b * k, b * g - c * f, g * i - e * k, a * k - c * i, c * e - a * g, e * j - f * i, b * i - a * j, a * f - b * e];
  const [pw, ph] = [PAGE.w * DOTS, PAGE.h * DOTS];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // Four samples for a point: a camera sees no hard edges.
      let v = 0;
      for (const [p, q] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const [u, t] = through(back, x + p, y + q);
        v += u >= 0 && t >= 0 && u < 1 && t < 1 ? page[Math.floor(t * ph) * pw + Math.floor(u * pw)] : 100;
      }
      v = (v / 4) * (0.72 + 0.28 * (x / w)) + (d() - 0.5) * 14;
      data.set([v, v * 0.97, v * 0.9, 255], (y * w + x) * 4);
    }
  return { w, h, data };
}

describe('a font from handwriting', () => {
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,;:!?'];
  const pen = 0.55;
  const write = (letter: string) => {
    if (letter === 'o') return (x: number, y: number) => Math.abs(Math.hypot(x - 11, y - (LINES.base - 3.6)) - 3.4) < pen;
    if (letter === 'l') return (x: number, y: number) => Math.abs(x - 10) < pen && y > LINES.caps && y < LINES.base;
    if (letter === 'i') return (x: number, y: number) => (Math.abs(x - 10) < pen && y > LINES.small && y < LINES.base) || Math.hypot(x - 10, y - LINES.small + 2.4) < 0.7;
    if (letter === '5') return (x: number, y: number) => Math.abs(y - x) < pen * 1.3 && x > 5 && x < 14;
    return null;
  };
  it('has sheets that tell their number', () => {
    expect(sheetsOfLetters(letters).map((s) => s.length)).toEqual([PER_SHEET, letters.length - PER_SHEET]);
    expect(handSheets(letters, 'Mine')).toHaveLength(2);
  });
  it('is read from a photograph taken at an angle, and upside down', () => {
    const page = filledIn(letters, 0, write);
    const quad: Quad = [
      [0.1, 0.07],
      [0.93, 0.05],
      [0.96, 0.95],
      [0.05, 0.93],
    ];
    const turned: Quad = [quad[2], quad[3], quad[0], quad[1]];
    for (const q of [quad, turned]) {
      const r = readHand(photo(page, q, 1900, 2600), letters, 700);
      expect(r?.sheet).toBe(0);
      const got = new Map(r?.letters.map((l) => [l.letter, l.paths]));
      expect([...got].filter(([, p]) => p).map(([l]) => l)).toEqual(['i', 'l', 'o', '5'].sort((a, b) => letters.indexOf(a) - letters.indexOf(b)).filter((l) => letters.indexOf(l) < PER_SHEET));
      const unit = 700 / (LINES.base - LINES.caps);
      const box = (l: string) => drawn({ glyphs: { x: newGlyph('x', { paths: got.get(l) ?? [] }) } }, 'x').box as { x: number; y: number; w: number; h: number };
      const o = got.get('o') as ReturnType<typeof rectPath>[];
      expect(o).toHaveLength(2);
      expect(o.map((p) => Math.sign(areaOf(p))).sort()).toEqual([-1, 1]);
      expect(Math.max(...o.map((p) => p.nodes.length))).toBeLessThan(14);
      expect(Math.abs(box('o').w - 7.9 * unit)).toBeLessThan(20);
      expect(Math.abs(box('l').h - 700)).toBeLessThan(18);
      expect(Math.abs(box('l').y)).toBeLessThan(16);
      expect(got.get('i')).toHaveLength(2);
    }
  });
  it('is not taken from other sheets', () => {
    const page = filledIn(letters, 0, write);
    expect(
      readHand(
        photo(
          page,
          [
            [0.05, 0.05],
            [0.95, 0.05],
            [0.95, 0.95],
            [0.05, 0.95],
          ],
          1500,
          2100,
        ),
        [...'xyz'],
        700,
      ),
    ).toBeNull();
  });
});

describe('points', () => {
  const box = rectPath(0, 0, 100, 200);
  const round = ellipsePath(300, 100, 50, 50);
  it('move, turn, line up and go', () => {
    const p = [box, round];
    expect(moved(p, new Set(['0:2', '0:3']), 0, 50)[0].nodes.map((n) => n.y)).toEqual([0, 0, 250, 250]);
    const mirrored = transformed(p, new Set(), [-1, 0, 0, 1, 0, 0]);
    // Mirrored ink is still ink.
    expect(mirrored.map((q) => Math.sign(areaOf(q)))).toEqual([1, 1]);
    expect(without(p, new Set(['0:0']))[0].nodes).toHaveLength(3);
    expect(without(p, new Set(['0:0', '0:1', '0:2']))).toHaveLength(1);
    expect(lined(p, new Set(['0:0', '1:0']), 'y', 'high')[0].nodes[0].y).toBe(100);
    expect(keysIn(p, -10, -10, 110, 10)).toEqual(['0:0', '0:1']);
    expect(boxOf(p, new Set(['0:2', '1:1']))).toEqual({ x: 100, y: 150, w: 200, h: 50 });
  });
  it('are put in, joined and opened without changing the shape', () => {
    const at = nearest([box, round], 352, 100);
    expect(at).toMatchObject({ path: 1 });
    const put = withNode([box, round], { path: 0, index: 0, t: 0.25 });
    expect(put.key).toBe('0:1');
    expect(put.paths[0].nodes[1]).toMatchObject({ x: 25, y: 0 });
    const open = openedAt([round], '0:2');
    expect(open[0].closed).toBe(false);
    expect(open[0].nodes).toHaveLength(5);
    const again = joined(open, new Set(['0:0']));
    expect(again[0].closed).toBe(true);
    expect(areaOf(again[0])).toBeCloseTo(areaOf(round), 3);
    const [a, b] = [
      polyPath(
        [
          [0, 0],
          [100, 0],
        ],
        false,
      ),
      polyPath(
        [
          [200, 0],
          [101, 1],
        ],
        false,
      ),
    ];
    expect(joined([a, b], new Set(['0:1', '1:1']))[0].nodes.map((n) => n.x)).toEqual([0, 100, 200]);
    expect(startingAt([box], '0:2')[0].nodes[0]).toMatchObject({ x: 100, y: 200 });
  });
  it('are corners or smooth', () => {
    const p = kinded([round], new Set(['0:0']), 'corner');
    expect(p[0].nodes[0]).toMatchObject({ smooth: false, hin: round.nodes[0].hin });
    const bent = [
      {
        closed: false,
        nodes: [
          { x: 0, y: 0, smooth: false },
          { x: 100, y: 0, hout: [120, 40] as Pt, smooth: false },
          { x: 200, y: 50, hin: [160, 50] as Pt, smooth: false },
        ],
      },
    ];
    // After a straight stretch the curve goes on in its direction.
    const n = kinded(bent, new Set(['0:1']), 'smooth')[0].nodes[1];
    expect(n.smooth).toBe(true);
    expect((n.hout as Pt)[1]).toBeCloseTo(0, 6);
    expect(kinded(p, new Set(['0:0']), 'plain')[0].nodes[0].hin).toBeUndefined();
  });
  it('go to other programs and come back', () => {
    const svg = toSvg([box, round]);
    const back = fromSvg(svg, 700);
    for (const [i, q] of back.entries()) expect(Math.abs(areaOf(q) - areaOf([box, round][i]))).toBeLessThan(3);
    expect(boxOf(back, new Set())).toEqual(boxOf([box, round], new Set()));
    // A drawing from elsewhere stands on the line, as tall as a capital, the right way up.
    const tri = fromSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 10L5 0L10 10Z"/></svg>', 700);
    expect(drawn({ glyphs: { x: newGlyph('x', { paths: tri }) } }, 'x').box).toMatchObject({ y: 0, h: 700 });
    expect(Math.max(...tri[0].nodes.map((n) => n.y))).toBeCloseTo(700, 6);
    expect(tri[0].nodes.filter((n) => n.y > 699)).toHaveLength(1);
    expect(areaOf(tri[0])).toBeGreaterThan(0);
    expect(fromSvg('M0 0L10 0L10 10Z', 500)).toHaveLength(1);
    expect(fromSvg('hello', 500)).toEqual([]);
  });
});
