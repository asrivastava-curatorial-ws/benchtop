/** Image Studio's own arithmetic: selections, sizes, filling holes, films, camera-free files. */
import { describe, expect, it } from 'vitest';
import { bestSource, membrane, Stroke, TIP } from '../../src/lib/image-studio/brush';
import { blend, fuse, stack } from '../../src/lib/image-studio/combine';
import { dpiOf, newDoc, readGif, readOwn, writeOwn, writePng } from '../../src/lib/image-studio/files';
import { inpaint } from '../../src/lib/image-studio/inpaint';
import { Warp } from '../../src/lib/image-studio/liquify';
import { apply, chain, invert, shift, toQuad, turned, zoom } from '../../src/lib/image-studio/matrix';
import { changeLayer, fillLayer, findLayer, groupLayer, insertAbove, moveLayers, rasterLayer, walk } from '../../src/lib/image-studio/model';
import { CURVES, curveTable, FLAT, gradientTable, levelTable, readCube } from '../../src/lib/image-studio/params';
import { applyPatches, bitmap, contentBox, newBitmap, Painting, putBitmap, rect, reframe } from '../../src/lib/image-studio/pixels';
import { resize, turn, warpMask } from '../../src/lib/image-studio/resample';
import { joinPng, onColour } from '../../src/lib/image-studio/save';
import { borderMask, colourRange, combine, distances, feather, outline, quickSelect, resizeMask, wand } from '../../src/lib/image-studio/select';
import { wire } from '../../src/lib/image-studio/wire';
import { readNumber } from '../../src/tools/custom/_studio';

const picture = (w: number, h: number, at: (x: number, y: number) => readonly number[]) => {
  const b = newBitmap(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b.data.set(at(x, y), (y * w + x) * 4);
  return b;
};
const box = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) => {
  const m = new Uint8ClampedArray(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 255;
  return m;
};
const area = (m: ArrayLike<number>) => Array.from(m).reduce((n, v) => n + v, 0) / 255;

describe('selections', () => {
  it('joins, takes away and overlaps', () => {
    const a = combine(null, box(20, 20, 2, 2, 10, 10), 'new', 20, 20);
    expect(area(combine(a, box(20, 20, 6, 6, 14, 14), 'add', 20, 20)?.data ?? [])).toBe(64 + 64 - 16);
    expect(area(combine(a, box(20, 20, 6, 6, 14, 14), 'subtract', 20, 20)?.data ?? [])).toBe(64 - 16);
    expect(area(combine(a, box(20, 20, 6, 6, 14, 14), 'intersect', 20, 20)?.data ?? [])).toBe(16);
    expect(combine(a, box(20, 20, 12, 12, 14, 14), 'intersect', 20, 20)).toBeNull();
  });
  it('measures distances exactly', () => {
    const d = distances(box(30, 30, 15, 15, 16, 16), 30, 30, true);
    expect(d[15 * 30 + 10]).toBeCloseTo(5, 1);
    expect(d[12 * 30 + 11]).toBeCloseTo(5, 1);
  });
  it('grows and shrinks by whole pixels, feathers without loss, and draws a border', () => {
    const m = box(60, 60, 20, 20, 40, 40);
    expect(area(resizeMask(m, 60, 60, 4))).toBeGreaterThan(28 * 28 - 20);
    expect(area(resizeMask(m, 60, 60, 4))).toBeLessThan(28 * 28 + 1);
    expect(Math.abs(area(resizeMask(m, 60, 60, -4)) - 144)).toBeLessThan(13);
    expect(Math.abs(area(feather(m, 60, 60, 4)) - 400)).toBeLessThan(6);
    const b = borderMask(m, 60, 60, 4);
    expect(b[30 * 60 + 30]).toBe(0);
    expect(b[30 * 60 + 20]).toBe(255);
  });
  it('finds areas of one colour, joined or anywhere', () => {
    const p = picture(30, 20, (x) => (x < 10 || x >= 20 ? [200, 0, 0, 255] : [0, 0, 200, 255]));
    expect(area(wand(p, 3, 3, 20, true, false))).toBe(200);
    expect(area(wand(p, 3, 3, 20, false, false))).toBe(400);
    expect(area(colourRange(p, [200, 0, 0], 20))).toBeGreaterThan(399);
  });
  it('grows a brushed selection to the edges of a thing', () => {
    const p = picture(80, 80, (x, y) => (Math.hypot(x - 40, y - 40) < 25 ? [210 + (x % 3), 120, 40, 255] : [40, 60, 90 + (y % 4), 255]));
    const got = area(quickSelect(p, [{ x: 40, y: 40 }], 16, null));
    expect(Math.abs(got / (Math.PI * 625) - 1)).toBeLessThan(0.06);
  });
  it('draws the outline of a hole as a line of its own', () => {
    const m = box(20, 20, 2, 2, 18, 18);
    for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) m[y * 20 + x] = 0;
    const lines = outline({ width: 20, height: 20, data: m });
    expect(lines).toHaveLength(2);
    const size = (l: readonly (readonly [number, number])[]) => Math.abs(l.reduce((n, [x, y], i) => n + x * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * y, 0)) / 2;
    expect(lines.map(size).sort((a, b) => a - b)).toEqual([16, 256]);
  });
  it('keeps the magnetic lasso on an edge', () => {
    const p = picture(100, 60, (_, y) => (y < 30 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const way = wire(p, { x: 5, y: 26 }, { x: 95, y: 33 });
    const middle = way.filter((q) => q.x > 20 && q.x < 80);
    expect(middle.length).toBeGreaterThan(50);
    for (const q of middle) expect(Math.abs(q.y - 30)).toBeLessThanOrEqual(1.5);
  });
});

describe('sizes and places', () => {
  it('changes the size without changing light, and never beyond black and white by much', () => {
    const p = picture(64, 48, (x, y) => [x * 4, y * 5, 100, 255]);
    const small = resize(p, 32, 24);
    expect(small.data[(12 * 32 + 16) * 4]).toBeCloseTo(16.5 * 2 * 4 - 2, -1);
    const flat = resize(
      picture(10, 10, () => [120, 130, 140, 255]),
      37,
      23,
      'sharp',
    );
    for (let i = 0; i < flat.data.length; i += 4) expect([...flat.data.slice(i, i + 4)]).toEqual([120, 130, 140, 255]);
    const hard = resize(
      picture(2, 1, (x) => [x * 255, 0, 0, 255]),
      4,
      2,
      'nearest',
    );
    expect([...hard.data].filter((_, i) => i % 4 === 0)).toEqual([0, 0, 255, 255, 0, 0, 255, 255]);
  });
  it('does not let invisible colours bleed when sizing', () => {
    const p = picture(20, 20, (x) => (x < 10 ? [255, 0, 0, 255] : [0, 255, 0, 0]));
    const s = resize(p, 7, 7);
    for (let i = 0; i < s.data.length; i += 4) if (s.data[i + 3] > 3) expect(s.data[i + 1]).toBeLessThan(3);
  });
  it('turns four times to where it was', () => {
    const p = picture(5, 3, (x, y) => [x * 40, y * 80, 9, 255]);
    let q = p;
    for (let i = 0; i < 4; i++) q = turn(q, 'right');
    expect([...q.data]).toEqual([...p.data]);
    const r = turn(p, 'right');
    expect([r.width, r.height, r.data[2 * 4], r.data[2 * 4 + 1]]).toEqual([3, 5, 0, 0]);
  });
  it('finds the matrix that lays a box on four corners', () => {
    const q = [
      { x: 10, y: 5 },
      { x: 90, y: 20 },
      { x: 80, y: 70 },
      { x: 5, y: 60 },
    ];
    const m = toQuad(40, 30, q);
    for (const [i, [x, y]] of (
      [
        [0, 0],
        [40, 0],
        [40, 30],
        [0, 30],
      ] as const
    ).entries()) {
      const p = apply(m, x, y);
      expect(p.x).toBeCloseTo(q[i].x, 6);
      expect(p.y).toBeCloseTo(q[i].y, 6);
    }
    const back = apply(invert(m), 80, 70);
    expect([back.x, back.y].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([40, 30]);
    const t = chain(shift(3, 4), turned(90), zoom(2));
    const p = apply(t, 1, 0);
    expect([p.x, p.y].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([3, 6]);
  });
  it('moves a mask by a matrix', () => {
    const m = putBitmap({ width: 20, height: 20, channels: 1, data: box(20, 20, 2, 2, 6, 6) });
    const moved = warpMask(m, invert(shift(10, 5)), 20, 20);
    expect(contentBox(moved)).toEqual({ x: 12, y: 7, w: 4, h: 4 });
  });
});

describe('painting', () => {
  it('keeps what was there and brings it back', () => {
    const b = picture(300, 200, () => [255, 255, 255, 255]);
    const s = new Stroke(b, 0, 0, {
      tip: { ...TIP, size: 20, hardness: 100, smooth: 0 },
      kind: 'paint',
      colour: '#ff0000',
      blend: 'normal',
      range: 'midtones',
      selection: null,
      lockAlpha: false,
      source: null,
      shift: { x: 0, y: 0 },
      tolerance: 32,
    });
    s.to(50, 100);
    s.to(250, 100);
    const { patches, changed } = s.finish();
    expect([...b.data.slice((100 * 300 + 150) * 4, (100 * 300 + 150) * 4 + 4)]).toEqual([255, 0, 0, 255]);
    expect(changed?.w).toBeGreaterThan(218);
    applyPatches(patches, 'before');
    expect(b.data.every((v) => v === 255)).toBe(true);
    applyPatches(patches, 'after');
    expect(b.data[(100 * 300 + 150) * 4 + 1]).toBe(0);
  });
  it('remembers only the tiles that changed', () => {
    const b = newBitmap(1000, 1000);
    const p = new Painting(b);
    p.about(rect(10, 10, 5, 5));
    b.data[(12 * 1000 + 12) * 4] = 9;
    expect(p.done()).toHaveLength(1);
  });
  it('spreads a border smoothly over the inside', () => {
    const [w, h] = [24, 24];
    const v = new Float32Array(w * h * 3);
    const fixed = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        fixed[i] = x === 0 || y === 0 || x === w - 1 || y === h - 1 ? 1 : 0;
        if (fixed[i]) for (let z = 0; z < 3; z++) v[i * 3 + z] = x * 10;
      }
    membrane(v, fixed, w, h);
    expect(v[(12 * w + 12) * 3]).toBeGreaterThan(108);
    expect(v[(12 * w + 12) * 3]).toBeLessThan(132);
  });
  it('finds a place like the surroundings for the spot healer', () => {
    // Stripes: a good source is a whole number of stripes away.
    const p = picture(200, 200, (x) => (x % 20 < 10 ? [200, 200, 200, 255] : [60, 60, 60, 255]));
    const s = bestSource(p, rect(90, 90, 20, 20));
    const off = Math.abs(((s.x % 20) + 20) % 20);
    expect(Math.min(off, 20 - off)).toBeLessThanOrEqual(3);
  });
  it('pushes an edge and puts it back', () => {
    const b = picture(200, 100, (x) => (x < 100 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const before = b.data.slice();
    const w = new Warp(b, 0, 0);
    w.begin();
    for (let x = 100; x < 120; x += 2) w.dab('push', x, 50, 2, 0, 80, 1, null);
    const { patches } = w.end();
    expect(b.data[(50 * 200 + 108) * 4]).toBeLessThan(40);
    expect(b.data[(5 * 200 + 108) * 4]).toBe(255);
    applyPatches(patches, 'before');
    expect(b.data).toEqual(before);
  });
});

describe('filling holes', () => {
  it('goes on with a pattern', () => {
    const [w, h] = [96, 96];
    const at = (x: number, y: number) => ((x >> 3) + (y >> 3)) % 2;
    const p = picture(w, h, (x, y) => (at(x, y) ? [220, 200, 60, 255] : [40, 60, 120, 255]));
    const mask = box(w, h, 36, 36, 60, 60);
    const holed = p.data.slice();
    for (let i = 0; i < mask.length; i++) if (mask[i]) holed.set([255, 0, 255, 255], i * 4);
    const out = inpaint(holed, mask, w, h);
    let right = 0;
    for (let y = 36; y < 60; y++) for (let x = 36; x < 60; x++) if (out[(y * w + x) * 4] > 130 === (at(x, y) === 1)) right++;
    expect(right / 576).toBeGreaterThan(0.8);
    // Outside the hole nothing changed.
    expect([...out.slice(0, 4)]).toEqual([...p.data.slice(0, 4)]);
  });
});

describe('several pictures into one', () => {
  const frame = (v: number, w = 16, h = 16) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : v)) });
  it('takes the middle, the mean, the lightest', () => {
    const list = [frame(10), frame(200), frame(60)];
    expect(stack(list, 16, 16, 'median')[0]).toBe(60);
    expect(stack(list, 16, 16, 'mean')[0]).toBe(90);
    expect(stack(list, 16, 16, 'lightest')[0]).toBe(200);
    expect(stack(list, 16, 16, 'darkest')[0]).toBe(10);
  });
  it('joins by weights without changing a picture that is the same in all', () => {
    const p = picture(64, 64, (x, y) => [x * 3, y * 3, 90, 255]);
    const half = () => new Float32Array(64 * 64).fill(0.5);
    const out = blend([{ data: p.data }, { data: p.data }], [half(), half()], 64, 64);
    for (let i = 0; i < out.length; i++) expect(Math.abs(out[i] - p.data[i])).toBeLessThanOrEqual(1);
    const dark = picture(64, 64, (x) => (x < 32 ? [20, 20, 20, 255] : [128, 120, 130, 255]));
    const light = picture(64, 64, (x) => (x < 32 ? [128, 130, 120, 255] : [250, 250, 250, 255]));
    const both = fuse([{ data: dark.data }, { data: light.data }], 64, 64);
    expect(both[(32 * 64 + 5) * 4]).toBeGreaterThan(90);
    expect(both[(32 * 64 + 58) * 4]).toBeLessThan(180);
  });
});

describe('layers', () => {
  const doc = () => {
    const a = fillLayer('A', '#ff0000', { id: 'a' });
    const b = fillLayer('B', '#00ff00', { id: 'b' });
    const c = fillLayer('C', '#0000ff', { id: 'c' });
    return newDoc('x', 10, 10, [a, groupLayer('G', [b], { id: 'g' }), c]);
  };
  const order = (d: ReturnType<typeof doc>) => {
    const out: string[] = [];
    walk(d.layers, (l, p) => out.push(`${p?.name ?? ''}/${l.name}`));
    return out;
  };
  it('moves layers in and out of groups, never into themselves', () => {
    expect(order(moveLayers(doc(), ['a'], 'g', 'into'))).toEqual(['/G', 'G/B', 'G/A', '/C']);
    expect(order(moveLayers(doc(), ['b'], 'c', 'above'))).toEqual(['/A', '/G', '/C', '/B']);
    const d = doc();
    expect(moveLayers(d, ['g'], 'b', 'below')).toBe(d);
  });
  it('changes one layer and leaves the others as they were', () => {
    const d = doc();
    const e = changeLayer(d, 'b', (l) => ({ ...l, opacity: 0.5 }));
    expect(findLayer(e.layers, 'b')?.opacity).toBe(0.5);
    expect(e.layers[0]).toBe(d.layers[0]);
    expect(order(insertAbove(d, fillLayer('N', '#fff'), 'b'))).toEqual(['/A', '/G', 'G/B', 'G/N', '/C']);
  });
});

describe('tables', () => {
  it('draws curves through their points and never back', () => {
    const t = curveTable([
      { x: 0, y: 0 },
      { x: 64, y: 20 },
      { x: 128, y: 200 },
      { x: 255, y: 255 },
    ]);
    const at = (x: number) => t[Math.round((x / 255) * (t.length - 1))] * 255;
    expect(at(64)).toBeCloseTo(20, -0.5);
    expect(at(128)).toBeCloseTo(200, -0.5);
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThanOrEqual(t[i - 1] - 1e-6);
    expect(curveTable(CURVES.all)[128] * 255).toBeCloseTo(128, 0);
  });
  it('makes levels and gradients', () => {
    const l = levelTable({ ...FLAT, black: 50, white: 200, gamma: 2 });
    expect(l[125]).toBeCloseTo(Math.sqrt(0.5), 2);
    const g = gradientTable([
      { at: 0, colour: '#ff0000' },
      { at: 1, colour: '#0000ff00' },
    ]);
    expect(g[127 * 4 + 3]).toBeCloseTo(0.5, 1);
  });
  it('reads a colour table and says what is wrong with a bad one', () => {
    const lines = ['TITLE "x"', 'LUT_3D_SIZE 2', ...Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${i >> 2}`)];
    expect(readCube('x', lines.join('\n')).size).toBe(2);
    expect(() => readCube('x', 'LUT_3D_SIZE 2\n0 0 0')).toThrow();
  });
});

describe('files', () => {
  it('packs everything and gives it back', () => {
    const b = picture(12, 8, (x, y) => [x, y, x + y, 200]);
    const m = putBitmap({ width: 12, height: 8, channels: 1, data: box(12, 8, 1, 1, 5, 5) });
    const l = rasterLayer('Photo', b.id, { x: -3, mask: { bitmap: m.id, on: true, linked: true } });
    const doc = { ...newDoc('Test', 12, 8, [l], 300), channels: [{ id: 'c', name: 'Kept', bitmap: m.id }] };
    const back = readOwn('Again.bimg', writeOwn(doc)).doc;
    const own = back.layers[0];
    expect(back.name).toBe('Again');
    expect(back.dpi).toBe(300);
    expect(own.kind === 'raster' && own.bitmap).not.toBe(b.id);
    expect(own.x).toBe(-3);
    if (own.kind === 'raster') expect(bitmap(own.bitmap).data).toEqual(b.data);
    expect(bitmap(back.channels[0].bitmap).data).toEqual(m.data);
    expect(() => readOwn('x', new Uint8Array([1, 2, 3]))).toThrow('damaged');
  });
  it('writes PNG with its resolution, and films of PNG', async () => {
    const b = picture(9, 7, (x, y) => [x * 20, y * 30, 7, 255]);
    const png = await writePng(9, 7, b.data, 150);
    expect(dpiOf(png)).toBe(150);
    const film = joinPng(
      [
        { png, ms: 100 },
        { png, ms: 250 },
      ],
      9,
      7,
      true,
    );
    const text = new TextDecoder('latin1').decode(film);
    expect([text.match(/fcTL/g)?.length, text.match(/fdAT/g)?.length, text.match(/acTL/g)?.length]).toEqual([2, 1, 1]);
  });
  it('reads the frames of a GIF as they are seen', async () => {
    const { GIFEncoder } = await import('gifenc');
    const g = GIFEncoder();
    const palette = [
      [255, 0, 0],
      [0, 0, 255],
      [0, 255, 0],
      [0, 0, 0],
    ];
    g.writeFrame(new Uint8Array(64).fill(0), 8, 8, { palette, delay: 120 });
    g.writeFrame(
      new Uint8Array(64).map((_, i) => (i < 32 ? 1 : 2)),
      8,
      8,
      { palette, delay: 80, transparent: true, transparentIndex: 2 },
    );
    g.finish();
    const film = readGif(g.bytes());
    expect(film.frames.map((f) => f.ms)).toEqual([120, 80]);
    expect([...film.frames[1].data.slice(0, 4)]).toEqual([0, 0, 255, 255]);
    // Where the second frame is clear, the first one is still seen.
    expect([...film.frames[1].data.slice(40 * 4, 40 * 4 + 4)]).toEqual([255, 0, 0, 255]);
    expect(() => readGif(new Uint8Array(20))).toThrow('GIF');
  });
  it('lays a picture on a colour, and puts it into a larger frame', () => {
    expect([...onColour(new Uint8ClampedArray([255, 0, 0, 128]), '#ffffff')]).toEqual([255, 127, 127, 255]);
    const b = reframe(
      picture(2, 2, () => [9, 9, 9, 255]),
      3,
      1,
      6,
      4,
    );
    expect(contentBox(b)).toEqual({ x: 3, y: 1, w: 2, h: 2 });
  });
});

it('reads numbers as they are typed, sums too', () => {
  expect(['12', ' 1920/2 ', '50+12*2', '-(3+4)', '2,5', 'abc', '', '1/0', '12 px'].map(readNumber)).toEqual([12, 960, 74, -7, 2.5, null, null, null, 12]);
});
