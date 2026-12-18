import { describe, expect, it } from 'vitest';
import { apply, cubeFace, DEFAULT_SOURCE, drawThrough, equirectDirection, halfDirection, lonLatOf, prepare, type SourceSpec, tapMap, tapsFor, toSourceFrame } from '../../src/lib/sphere/project';
import { composeStereo, stackEyes, stereoSize } from '../../src/lib/sphere/stereo';

const near = (a: number, b: number, t = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(t);

describe('Globe & 360 Studio geometry', () => {
  it('turns equirectangular points into directions and back', () => {
    for (const [u, v] of [
      [0.5, 0.5],
      [0.75, 0.25],
      [0.1, 0.9],
    ] as const) {
      const [lon, lat] = lonLatOf(equirectDirection(u, v));
      near(lon, (u - 0.5) * 360, 1e-9);
      near(lat, (0.5 - v) * 180, 1e-9);
    }
    const [lon] = lonLatOf(halfDirection(1, 0.5));
    near(lon, 90, 1e-9);
  });

  it('puts a placement’s centre straight ahead in the source’s own frame', () => {
    const place = { yaw: 40, pitch: 25, roll: 30 };
    const d = equirectDirection(0.5 + 40 / 360, 0.5 - 25 / 180);
    const s = apply(toSourceFrame(place), d);
    near(s[0], 0, 1e-9);
    near(s[1], 0, 1e-9);
    near(s[2], 1, 1e-9);
  });

  it('places a flat panel and its copies round the globe', () => {
    const spec: SourceSpec = { ...DEFAULT_SOURCE, kind: 'flat', hfov: 60, vfov: 40, repeat: 3, place: { yaw: 10, pitch: 0, roll: 0 } };
    const p = prepare(spec);
    for (const lon of [10, 130, -110]) {
      const taps = tapsFor(p, equirectDirection(0.5 + lon / 360, 0.5));
      expect(taps).toHaveLength(1);
      near(taps[0]?.u ?? 0, 0.5, 1e-9);
      near(taps[0]?.v ?? 0, 0.5, 1e-9);
    }
    expect(tapsFor(p, equirectDirection(0.5 + 70 / 360, 0.5))).toHaveLength(0);
  });

  it('blends the two lenses of a 360° camera across the seam', () => {
    const p = prepare({ ...DEFAULT_SOURCE, kind: 'dfisheye', hfov: 200, blend: 20 });
    // Straight ahead only the front lens (right half) sees; at the side both do, half each.
    const ahead = tapsFor(p, equirectDirection(0.5, 0.5));
    expect(ahead).toHaveLength(1);
    expect(ahead[0]?.u).toBeGreaterThan(0.5);
    const side = tapsFor(p, equirectDirection(0.75, 0.5));
    expect(side).toHaveLength(2);
    near((side[0]?.w ?? 0) + (side[1]?.w ?? 0), 1, 1e-9);
    near(side[0]?.w ?? 0, 0.5, 1e-6);
  });

  it('finds the cube face a direction falls on', () => {
    expect(cubeFace([1, 0, 0])).toMatchObject({ face: 0, u: 0.5, v: 0.5 });
    expect(cubeFace([0, 0, -1]).face).toBe(5);
    expect(cubeFace([0, 1, 0.2]).face).toBe(2);
  });

  it('draws a picture through a tap map, with the background where it does not reach', () => {
    const src = { width: 2, height: 2, data: new Uint8ClampedArray([200, 200, 200, 255, 200, 200, 200, 255, 200, 200, 200, 255, 200, 200, 200, 255]) };
    const bg = { width: 64, height: 32, data: new Uint8ClampedArray(64 * 32 * 4).fill(10) };
    const out = new Uint8ClampedArray(64 * 32 * 4);
    drawThrough(tapMap({ ...DEFAULT_SOURCE, kind: 'flat', hfov: 90, vfov: 90 }, 64, 32), src, out, bg);
    expect(out[(16 * 64 + 32) * 4]).toBe(200);
    expect(out[(2 * 64 + 2) * 4]).toBe(10);
    // A band of rows gives the same as the whole map.
    const banded = new Uint8ClampedArray(64 * 32 * 4);
    drawThrough(tapMap({ ...DEFAULT_SOURCE, kind: 'flat', hfov: 90, vfov: 90 }, 64, 32, false, 8, 24), src, banded, bg, { from: 8, to: 24 });
    expect(banded.slice(8 * 64 * 4, 24 * 64 * 4)).toEqual(out.slice(8 * 64 * 4, 24 * 64 * 4));
  });
});

describe('Stereo 3D', () => {
  const grey = (v: number) => ({ width: 4, height: 2, data: new Uint8ClampedArray(32).fill(v) });

  it('lays the two eyes out', () => {
    expect(stereoSize('sbs', 4, 2)).toEqual({ width: 8, height: 2 });
    expect(stereoSize('tb-half', 4, 2)).toEqual({ width: 4, height: 2 });
    const sbs = composeStereo(grey(10), grey(250), { layout: 'sbs', dx: 0, dy: 0, swap: false });
    expect(sbs.width).toBe(8);
    expect(sbs.data[0]).toBe(10);
    expect(sbs.data[4 * 4]).toBe(250);
    const swapped = composeStereo(grey(10), grey(250), { layout: 'sbs', dx: 0, dy: 0, swap: true });
    expect(swapped.data[0]).toBe(250);
    const tb = stackEyes(grey(10), grey(250), true);
    expect([tb.width, tb.height, tb.data[0], tb.data[tb.data.length - 4]]).toEqual([4, 4, 10, 250]);
  });

  it('keeps greys grey in a Dubois anaglyph when both eyes agree', () => {
    const a = composeStereo(grey(128), grey(128), { layout: 'anaglyph', dx: 0, dy: 0, swap: false });
    for (let k = 0; k < 3; k++) near(a.data[k] as number, 128, 2);
  });
});
