import { describe, expect, it } from 'vitest';
import { BORDERS, findCountries, loadCountries } from '../../src/lib/mapmaker/countries';
import {
  areaKm2,
  centroidOf,
  circleRadiusFor,
  clampPlace,
  densify,
  equalAreaCircles,
  formatArea,
  formatRatio,
  mercatorStretch,
  normaliseLon,
  placeShape,
  type Shape,
  shapeFromGeoJson,
} from '../../src/lib/mapmaker/truesize';

const near = (a: number, b: number, tolerance: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance);

describe('True size', () => {
  it('reads both editions of the borders, with India drawn as India draws it in one', async () => {
    const india = await loadCountries('india');
    const defacto = await loadCountries('defacto');
    expect(india.list.length).toBeGreaterThan(240);
    expect(defacto.list.length).toBeGreaterThan(240);
    const a = areaKm2((india.byCode.get('IND') as { shape: Shape }).shape);
    const b = areaKm2((defacto.byCode.get('IND') as { shape: Shape }).shape);
    // India's official figure is 3,287,263 km²; the de facto outline leaves out what others hold.
    near(a, 3_287_263, 60_000);
    expect(b).toBeLessThan(a - 50_000);
    expect(BORDERS.india.note).toMatch(/not an official Survey of India boundary/);
  });

  it('finds countries by English, long or Hindi name and by code', async () => {
    const c = await loadCountries('india');
    expect(findCountries(c, 'India')[0]?.code).toBe('IND');
    expect(findCountries(c, 'भारत')[0]?.code).toBe('IND');
    expect(findCountries(c, 'grl')[0]?.code).toBe('GRL');
    expect(findCountries(c, 'united')).not.toHaveLength(0);
    expect(findCountries(c, 'zzzz')).toHaveLength(0);
  });

  it('keeps a shape’s area and puts its centre where it was dragged', async () => {
    const c = await loadCountries('india');
    for (const code of ['GRL', 'RUS', 'ATA', 'FJI', 'IND']) {
      const shape = densify((c.byCode.get(code) as { shape: Shape }).shape, 1);
      const home = centroidOf(shape);
      const before = areaKm2(shape);
      for (const at of [
        [0, 0],
        [120, -30],
        [-179, 60],
      ] as const) {
        for (const spin of [0, 45, -120]) {
          const moved = placeShape(shape, home, at, spin);
          near(areaKm2(moved) / before, 1, 1e-6);
          const centre = centroidOf(moved);
          near(centre[1], at[1], 0.05);
          near(normaliseLon(centre[0] - at[0]), 0, 0.05);
        }
      }
    }
  });

  it('turns a shape about its own centre, clockwise for positive angles', () => {
    // A thin bar pointing north from the equator: turned 90° clockwise, it points east.
    const bar: Shape = [
      [
        [
          [-0.1, -5],
          [-0.1, 5],
          [0.1, 5],
          [0.1, -5],
          [-0.1, -5],
        ],
      ],
    ];
    const turned = placeShape(bar, [0, 0], null, 90);
    const ring = (turned[0] as number[][][])[0] as number[][];
    const top = ring[1] as number[];
    near(top[0] as number, 5, 1e-3);
    near(top[1] as number, 0.1, 1e-3);
  });

  it('knows how Mercator stretches areas', () => {
    expect(mercatorStretch(0)).toBe(1);
    near(mercatorStretch(60), 4, 1e-9);
    near(mercatorStretch(-60), 4, 1e-9);
    // Web Mercator ends at 85.05°, where it draws areas about 134 times too big.
    near(mercatorStretch(90), 134.4, 0.1);
  });

  it('draws equal-area circles of the area asked for', () => {
    const r = circleRadiusFor(1_000_000);
    near(r, 5.08, 0.01);
    const circles = equalAreaCircles(1_000_000);
    expect(circles.length).toBe(9 * 12);
    for (const circle of circles.slice(0, 5)) near(areaKm2([circle]) / 1_000_000, 1, 0.01);
  });

  it('reads your own outlines from GeoJSON, whichever way their rings run', () => {
    const square = [
      [77, 20],
      [78, 20],
      [78, 21],
      [77, 21],
      [77, 20],
    ];
    for (const ring of [square, [...square].reverse()]) {
      const { name, shape } = shapeFromGeoJson(
        { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Test block' }, geometry: { type: 'Polygon', coordinates: [ring] } }] },
        'fallback',
      );
      expect(name).toBe('Test block');
      // About 104 km by 111 km at 20° N.
      near(areaKm2(shape), 11_600, 200);
    }
    expect(shapeFromGeoJson({ type: 'Polygon', coordinates: [square] }, 'my file').name).toBe('my file');
    expect(() => shapeFromGeoJson({ type: 'Point', coordinates: [1, 2] }, 'x')).toThrow(/no areas/);
  });

  it('formats areas and ratios', () => {
    expect(formatArea(3_287_263, 'km')).toMatch(/km²$/);
    expect(formatArea(2_589.988110336, 'mi')).toMatch(/^1,?000 sq mi$/);
    expect(formatRatio(0.6523)).toBe('0.65×');
    expect(formatRatio(17.24)).toBe('17.2×');
    expect(clampPlace([190, 89])).toEqual([-170, 84]);
  });
});
