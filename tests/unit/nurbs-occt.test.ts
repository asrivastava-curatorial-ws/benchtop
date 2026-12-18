/**
 * NURBS Studio's OpenCascade operations, run in Node on the same bindings the app uses:
 * splitting and trimming by curves and surfaces, joining, capping, intersections, projections
 * and edges as curves.
 */
import { setOC } from 'replicad';
import opencascade from 'replicad-opencascadejs';
import { beforeAll, describe, expect, it } from 'vitest';
import { circle, curveEnds, curveLength, line, planeSurface, polyline } from '../../src/lib/nurbs/core';
import { type OcShape, OPS } from '../../src/lib/nurbs/occt-ops';

beforeAll(async () => {
  const oc = await (opencascade as unknown as () => Promise<unknown>)();
  setOC(oc as Parameters<typeof setOC>[0]);
}, 60_000);

const box = () => OPS.box?.({ min: [0, 0, 0], max: [10, 10, 5] }) as OcShape;
type Cut = { curves: unknown[]; shapes: OcShape[] };

describe('trimming in OpenCascade', () => {
  it('splits a box along a curve seen from above into two open pieces', () => {
    const cutter = { curve: line([-1, 5, 0], [11, 5, 0]) };
    const out = OPS.split?.({ target: { brep: box().brep }, cutters: [cutter], direction: [0, 0, 1], size: 100 }) as Cut;
    expect(out.shapes).toHaveLength(2);
    expect(out.shapes.every((s) => !s.solid)).toBe(true);
    // The surfaces are divided, not added to: the pieces' area is the box's.
    expect(out.shapes.map((s) => s.area).reduce((x, y) => x + y)).toBeCloseTo(400, 3);
  });

  it('cuts a box into closed halves with BooleanSplit, then caps a trimmed half', () => {
    const halves = OPS.booleanSplit?.({ target: { brep: box().brep }, cutters: [{ curve: line([-1, 5, 0], [11, 5, 0]) }], direction: [0, 0, 1], size: 100 }) as OcShape[];
    expect(halves.map((h) => Math.round(h.volume))).toEqual([250, 250]);
    const trimmed = OPS.trim?.({ target: { brep: box().brep }, cutters: [{ curve: line([-1, 5, 0], [11, 5, 0]) }], pick: [5, 9, 2.5], direction: [0, 0, 1], size: 100 }) as Cut;
    expect(trimmed.shapes).toHaveLength(1);
    const half = trimmed.shapes[0] as OcShape;
    expect(half.solid).toBe(false);
    const capped = OPS.cap?.({ brep: half.brep }) as { shapes: OcShape[]; capped: number };
    expect(capped.capped).toBe(1);
    expect(capped.shapes[0]?.solid).toBe(true);
    expect(capped.shapes[0]?.volume).toBeCloseTo(250, 3);
  });

  it('trims a surface with a closed curve, keeping one trimmed face', () => {
    const sheet = planeSurface([0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]);
    const hole = circle([5, 5, 0], [0, 0, 1], 2);
    const out = OPS.trim?.({ target: { surface: sheet }, cutters: [{ curve: hole }], pick: [5, 5, 0], direction: [0, 0, 1], size: 100 }) as Cut;
    expect(out.shapes).toHaveLength(1);
    expect(out.shapes[0]?.faces).toBe(1);
    expect(out.shapes[0]?.area).toBeCloseTo(100 - Math.PI * 4, 2);
  });

  it('trims a curve where another crosses it', () => {
    const out = OPS.trim?.({ target: { curve: line([0, 0, 0], [10, 0, 0]) }, cutters: [{ curve: line([4, -2, 0], [4, 2, 0]) }], pick: [1, 0, 0], direction: [0, 0, 1], size: 100 }) as {
      curves: Parameters<typeof curveLength>[0][];
    };
    expect(out.curves).toHaveLength(1);
    expect(curveLength(out.curves[0] as Parameters<typeof curveLength>[0])).toBeCloseTo(6, 6);
  });

  it('joins the faces of an exploded box back into a closed solid', () => {
    const faces = OPS.explode?.({ brep: box().brep }) as OcShape[];
    expect(faces).toHaveLength(6);
    const joined = OPS.join?.({ items: faces.map((f) => ({ brep: f.brep })) }) as { shape: OcShape; naked: number }[];
    expect(joined).toHaveLength(1);
    expect(joined[0]?.naked).toBe(0);
    expect(joined[0]?.shape.solid).toBe(true);
    expect(joined[0]?.shape.volume).toBeCloseTo(500, 3);
    const open = OPS.join?.({ items: faces.slice(0, 5).map((f) => ({ brep: f.brep })) }) as { shape: OcShape; naked: number }[];
    expect(open[0]?.naked).toBe(4);
  });

  it('extracts a face and duplicates borders and edges as curves', () => {
    const b = box();
    const out = OPS.extract?.({ brep: b.brep, faces: [0] }) as { extracted: OcShape[]; rest: OcShape[] };
    expect(out.extracted).toHaveLength(1);
    expect(out.rest).toHaveLength(1);
    const borders = OPS.borders?.({ brep: out.rest[0]?.brep }) as Parameters<typeof curveLength>[0][];
    expect(borders).toHaveLength(1);
    const [s, e] = curveEnds(borders[0] as Parameters<typeof curveEnds>[0]);
    expect(Math.hypot(s[0] - e[0], s[1] - e[1], s[2] - e[2])).toBeLessThan(1e-6);
    const edges = OPS.edgeCurves?.({ brep: b.brep, edges: [0, 1, 2] }) as Parameters<typeof curveLength>[0][];
    expect(edges).toHaveLength(3);
    expect(b.mesh.edgeIds).toHaveLength(12);
    expect(b.mesh.faceGroups).toHaveLength(18);
  });

  it('intersects a box with a surface and projects a curve onto a surface', () => {
    const sheet = planeSurface([-5, -5, 2], [15, -5, 2], [15, 15, 2], [-5, 15, 2]);
    const cut = OPS.intersect?.({ items: [{ brep: box().brep }, { surface: sheet }] }) as { curves: Parameters<typeof curveLength>[0][] };
    expect(cut.curves).toHaveLength(1);
    expect(curveLength(cut.curves[0] as Parameters<typeof curveLength>[0])).toBeCloseTo(40, 4);
    const crossing = OPS.intersect?.({ items: [{ curve: line([0, 0, 0], [10, 10, 0]) }, { curve: line([0, 10, 0], [10, 0, 0]) }] }) as { points: number[][] };
    expect(crossing.points).toHaveLength(1);
    expect(crossing.points[0]?.[0]).toBeCloseTo(5, 6);
    const square = polyline([
      [2, 2, 0],
      [8, 2, 0],
      [8, 8, 0],
      [2, 8, 0],
      [2, 2, 0],
    ]);
    const projected = OPS.project?.({ curves: [square], targets: [{ surface: sheet }], direction: [0, 0, 1], size: 100 }) as Parameters<typeof curveLength>[0][];
    expect(projected).toHaveLength(1);
    // Section curves are fitted, well inside Rhino's usual 0.001 tolerance.
    expect(Math.abs(curveLength(projected[0] as Parameters<typeof curveLength>[0]) - 24)).toBeLessThan(1e-3);
    expect(curveEnds(projected[0] as Parameters<typeof curveEnds>[0])[0][2]).toBeCloseTo(2, 6);
  });
});

describe('STEP and drawings', () => {
  it('writes a STEP file and reads the same solid back', async () => {
    const bytes = (await OPS.exportStep?.({ items: [{ brep: box().brep, name: 'block', colour: '#c9cfd6' }] })) as ArrayBuffer;
    expect(new TextDecoder().decode(bytes.slice(0, 13))).toBe('ISO-10303-21;');
    const back = (await OPS.importStep?.({ bytes })) as OcShape[];
    expect(back).toHaveLength(1);
    expect(back[0]?.volume).toBeCloseTo(500, 3);
  });

  it('draws a top view with hidden lines (Make2D)', () => {
    const drawing = OPS.make2d?.({ breps: [box().brep], direction: [0, 0, 1] }) as { visible: string[]; hidden: string[] };
    expect(drawing.visible.length).toBeGreaterThan(0);
    expect(drawing.visible.join(' ')).toMatch(/^M/);
  });
});
