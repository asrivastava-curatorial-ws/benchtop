import { describe, expect, it } from 'vitest';
import { featureSize, fromGeoJson, type MapFeature, toGeoJson } from '../../src/lib/mapmaker/places';
import { autoLabels, cellToLonLat, landPath, lonLatToCell, realmPaths, worldSvg } from '../../src/lib/mapmaker/render';
import { brush, DEFAULT_TERRAIN, generateWorld, makeTerrain, packGrid, packHeights, placeName, rng, unpackGrid, unpackHeights } from '../../src/lib/mapmaker/world';
import { fitView, latOf, lonOf, scaleBar, worldX, worldY, zoomAbout } from '../../src/lib/slippy';

const small = { ...DEFAULT_TERRAIN, width: 120, height: 75 };

describe('worlds', () => {
  it('generate the same world from the same seed, with the land share asked for', () => {
    const a = makeTerrain(small);
    const b = makeTerrain(small);
    expect(a.heights).toEqual(b.heights);
    const land = a.heights.filter((h) => h >= 0).length / a.heights.length;
    expect(land).toBeGreaterThan(0.3);
    expect(land).toBeLessThan(0.46);
    // The edges are sea, so the map ends in water.
    expect(a.heights[0]).toBeLessThan(0);
    expect(makeTerrain({ ...small, seed: 2 }).heights).not.toEqual(a.heights);
  });
  it('make rivers that run to the sea and realms that share out the land', () => {
    const w = generateWorld(small, 4, 'nordic');
    expect(w.rivers.length).toBeGreaterThan(0);
    for (const r of w.rivers.slice(0, 5)) expect(r.points.length).toBeGreaterThan(1);
    expect(w.realms).toHaveLength(4);
    const owned = new Set(w.owner);
    expect([1, 2, 3, 4].every((id) => owned.has(id))).toBe(true);
    // Land belongs to a realm, apart from islands no realm reaches (sea cells to none).
    let landUnowned = 0;
    w.terrain.heights.forEach((h, i) => {
      if (h >= 0 && w.owner[i] === 0) landUnowned++;
    });
    expect(landUnowned / w.terrain.heights.length).toBeLessThan(0.1);
    expect(w.places.filter((p) => p.kind === 'capital')).toHaveLength(4);
  });
  it('raise land with a brush and keep maps in small text', () => {
    const t = makeTerrain(small);
    const before = t.heights[37 * 120 + 60] as number;
    brush(t, 60, 37, 6, 0.2);
    expect(t.heights[37 * 120 + 60]).toBeCloseTo(Math.min(1, before + 0.2), 5);
    const packed = unpackHeights(packHeights(t.heights), t.heights.length);
    expect(Math.abs((packed[100] as number) - (t.heights[100] as number))).toBeLessThan(0.01);
    const grid = new Uint8Array([0, 0, 0, 3, 3, 1, 0]);
    expect(packGrid(grid)).toBe('3x0,2x3,1x1,1x0');
    expect(unpackGrid(packGrid(grid), grid.length)).toEqual(grid);
  });
  it('names places in a culture', () => {
    const r = rng(7);
    const name = placeName(r, 'elvish');
    expect(name).toMatch(/^[A-Z][a-zë]+$/);
  });
  it('draws the map as SVG with coasts, realms, labels and furniture', () => {
    const w = generateWorld(small, 3, 'latin');
    const land = landPath(w.terrain.heights, 120, 75);
    expect(land.startsWith('M')).toBe(true);
    const shapes = realmPaths(
      w.owner,
      120,
      75,
      w.realms.map((r) => r.id),
    );
    expect(shapes.size).toBe(3);
    const labels = autoLabels(w.owner, w.terrain.heights, 120, 75, w.realms);
    expect(labels.filter((l) => l.kind === 'realm').length).toBeGreaterThan(0);
    const svg = worldSvg(
      {
        width: 120,
        height: 75,
        land,
        realmPaths: shapes,
        realms: w.realms,
        rivers: w.rivers,
        roads: [],
        places: w.places,
        labels,
        symbols: [],
        style: 'parchment',
        decor: { compass: true, scale: true, cartouche: true, frame: true, grid: false },
        title: 'Testland <&>',
        scaleUnit: { cells: 10, name: 'leagues' },
      },
      { standalone: true },
    );
    expect(svg).toMatch(/^<svg xmlns/);
    expect(svg).toContain('Testland &lt;&amp;&gt;');
    expect(svg).toContain('clip-path="url(#mm-land)"');
    expect(svg).toContain('4 leagues');
  });
  it('maps the Earth to half-degree cells and back', () => {
    const [x, y] = lonLatToCell(77.59, 12.97);
    expect(x).toBeCloseTo(515.18);
    expect(y).toBeCloseTo(154.06);
    const [lon, lat] = cellToLonLat(...lonLatToCell(-0.13, 51.5));
    expect(lon).toBeCloseTo(-0.13);
    expect(lat).toBeCloseTo(51.5);
  });
});

describe('real places', () => {
  const features: MapFeature[] = [
    { id: 'a', kind: 'marker', name: 'VITM', note: 'Museum', colour: '#d1242f', points: [[77.5964, 12.9752]], symbol: 'museum' },
    {
      id: 'b',
      kind: 'route',
      name: 'Walk',
      note: '',
      colour: '#0969da',
      points: [
        [77.59, 12.97],
        [77.6, 12.98],
      ],
    },
    {
      id: 'c',
      kind: 'area',
      name: 'Park',
      note: '',
      colour: '#1a7f37',
      points: [
        [77.59, 12.97],
        [77.6, 12.97],
        [77.6, 12.98],
        [77.59, 12.98],
      ],
    },
  ];
  it('measures routes and areas', () => {
    expect(featureSize(features[1] as MapFeature).km).toBeCloseTo(1.54, 1);
    expect(featureSize(features[2] as MapFeature).km2).toBeCloseTo(1.2, 1);
  });
  it('round-trip through GeoJSON with their styles', () => {
    const fc = toGeoJson(features);
    expect(fc.features.map((f) => f.geometry.type)).toEqual(['Point', 'LineString', 'Polygon']);
    let n = 0;
    const back = fromGeoJson(fc, () => `id${++n}`);
    expect(back.map((f) => [f.kind, f.name, f.colour, f.points.length])).toEqual([
      ['marker', 'VITM', '#d1242f', 1],
      ['route', 'Walk', '#0969da', 2],
      ['area', 'Park', '#1a7f37', 4],
    ]);
    expect(back[0]?.note).toBe('Museum');
  });
});

describe('slippy maps', () => {
  it('turn coordinates into world pixels and back', () => {
    expect(lonOf(worldX(77.6, 10), 10)).toBeCloseTo(77.6, 9);
    expect(latOf(worldY(12.97, 10), 10)).toBeCloseTo(12.97, 9);
  });
  it('fit points, zoom about a point and size a scale bar', () => {
    const v = fitView(
      [
        { lon: 77.5, lat: 12.9 },
        { lon: 77.7, lat: 13.1 },
      ],
      800,
      600,
      { lon: 0, lat: 0, zoom: 2 },
    );
    expect(v.zoom).toBeGreaterThan(9);
    const z = zoomAbout(v, 1, 400, 300, 800, 600);
    expect(z.zoom).toBe(v.zoom + 1);
    expect(z.lon).toBeCloseTo(v.lon, 9);
    const bar = scaleBar(13, 12);
    expect([1, 2, 5].some((k) => String(bar.metres).startsWith(String(k)))).toBe(true);
    expect(bar.pixels).toBeGreaterThan(60);
  });
});
