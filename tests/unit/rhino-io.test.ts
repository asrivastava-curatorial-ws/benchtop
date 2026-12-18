import rhino3dm from 'rhino3dm';
import { beforeAll, describe, expect, it } from 'vitest';
import { circle, line, loft } from '../../src/lib/nurbs/core';
import { type Any, type RhinoItem, read3dmWith, write3dmWith } from '../../src/lib/nurbs/rhino-io';

let r: Any;
beforeAll(async () => {
  r = await (rhino3dm as unknown as () => Promise<Any>)();
});

const close = (a: readonly number[], b: readonly number[]) => {
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i] as number, 9);
  });
};

describe('Rhino .3dm files', () => {
  it('keeps curves, surfaces, points, meshes, names and layers through a round trip', () => {
    const ring = circle([1, 2, 3], [0, 0, 1], 5);
    const sheet = loft([line([0, 0, 0], [10, 0, 0]), line([0, 5, 2], [10, 5, 2]), line([0, 10, 0], [10, 10, 0])], 2);
    const items: RhinoItem[] = [
      {
        kind: 'curve',
        name: 'ring',
        layer: 'Curves',
        colour: null,
        curve: { degree: ring.degree, knots: [...ring.knots], points: ring.points.map((p) => [...p] as [number, number, number]), weights: [...ring.weights] },
      },
      {
        kind: 'surface',
        name: 'sheet',
        layer: 'Surfaces',
        colour: null,
        surface: {
          degreeU: sheet.degreeU,
          degreeV: sheet.degreeV,
          knotsU: [...sheet.knotsU],
          knotsV: [...sheet.knotsV],
          points: sheet.points.map((row) => row.map((p) => [...p] as [number, number, number])),
          weights: sheet.weights.map((w) => [...w]),
        },
      },
      { kind: 'point', name: '', layer: 'Default', colour: null, point: [4, 5, 6] },
      { kind: 'mesh', name: 'tri', layer: 'Default', colour: null, mesh: { vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], faces: [0, 1, 2] } },
    ];
    const layers = [
      { name: 'Default', colour: '#000000' },
      { name: 'Curves', colour: '#ff0000' },
      { name: 'Surfaces', colour: '#0000ff' },
    ];
    const bytes = write3dmWith(r, items, layers);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    const back = read3dmWith(r, bytes);
    expect(back.layers.map((l) => l.name)).toEqual(['Default', 'Curves', 'Surfaces']);
    expect(back.layers[1]?.colour).toBe('#ff0000');
    const curve = back.items.find((i) => i.kind === 'curve');
    expect(curve?.name).toBe('ring');
    expect(curve?.layer).toBe('Curves');
    expect(curve?.curve?.degree).toBe(ring.degree);
    close(curve?.curve?.knots ?? [], ring.knots);
    close(curve?.curve?.weights ?? [], ring.weights);
    close((curve?.curve?.points ?? []).flat(), ring.points.flat());
    const surface = back.items.find((i) => i.kind === 'surface');
    expect(surface?.layer).toBe('Surfaces');
    expect([surface?.surface?.degreeU, surface?.surface?.degreeV]).toEqual([sheet.degreeU, sheet.degreeV]);
    close((surface?.surface?.points ?? []).flat(2), sheet.points.flat(2));
    close(surface?.surface?.knotsU ?? [], sheet.knotsU);
    close(surface?.surface?.knotsV ?? [], sheet.knotsV);
    const point = back.items.find((i) => i.kind === 'point');
    expect(point?.point).toEqual([4, 5, 6]);
    const mesh = back.items.find((i) => i.kind === 'mesh');
    expect(mesh?.mesh?.faces).toEqual([0, 1, 2]);
    close(mesh?.mesh?.vertices ?? [], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });

  it('refuses something that is not a .3dm file', () => {
    expect(() => read3dmWith(r, new TextEncoder().encode('not a rhino file'))).toThrow();
  });
});
