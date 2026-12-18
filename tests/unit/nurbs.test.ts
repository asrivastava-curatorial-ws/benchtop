import { describe, expect, it } from 'vitest';
import {
  arc,
  circle,
  circleThrough,
  closestParam,
  curvature,
  curveDomain,
  curveLength,
  curvePoint,
  dist,
  divideByLength,
  edgeSurface,
  extrude,
  insertKnot,
  interpolate,
  line,
  loft,
  polyline,
  rebuildCurve,
  revolve,
  rotation,
  splitCurve,
  surfaceDomainU,
  surfaceDomainV,
  surfaceNormal,
  surfacePoint,
  sweep1,
  tessellate,
  transformCurve,
  type Vec3,
} from '../../src/lib/nurbs/core';

const near = (a: number, b: number, t = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(t);

describe('NURBS curves', () => {
  it('makes exact circles and arcs', () => {
    const c = circle([1, 2, 0], [0, 0, 1], 3);
    const [a, b] = curveDomain(c);
    for (let i = 0; i <= 20; i++) near(dist(curvePoint(c, a + ((b - a) * i) / 20), [1, 2, 0]), 3, 1e-9);
    near(curveLength(c), 2 * Math.PI * 3, 1e-6);
    near(Math.hypot(...curvature(c, 0.3)), 1 / 3, 1e-6);
    const quarter = arc([0, 0, 0], [1, 0, 0], [0, 1, 0], 2, 0, Math.PI / 2);
    const end = curvePoint(quarter, 1);
    near(end[0], 0, 1e-9);
    near(end[1], 2, 1e-9);
    const through = circleThrough([1, 0, 0], [0, 1, 0], [-1, 0, 0]);
    expect(through?.radius).toBeCloseTo(1, 9);
  });

  it('passes through the points it is given', () => {
    const pts: Vec3[] = [
      [0, 0, 0],
      [1, 2, 0],
      [3, 3, 1],
      [5, 1, 0],
      [6, 0, -1],
    ];
    const c = interpolate(pts, 3);
    for (const p of pts) near(dist(curvePoint(c, closestParam(c, p)), p), 0, 1e-6);
  });

  it('keeps its shape when knots are inserted, and splits in two', () => {
    const c = interpolate(
      [
        [0, 0, 0],
        [1, 1, 0],
        [2, 0, 0],
        [3, 1, 0],
      ],
      3,
    );
    const k = insertKnot(c, 0.37, 2);
    expect(k.points.length).toBe(c.points.length + 2);
    for (const u of [0.1, 0.37, 0.8]) near(dist(curvePoint(c, u), curvePoint(k, u)), 0, 1e-9);
    const [l, r] = splitCurve(c, 0.5);
    near(dist(curvePoint(l, 0.5), curvePoint(c, 0.5)), 0, 1e-9);
    near(dist(curvePoint(r, 0.5), curvePoint(c, 0.5)), 0, 1e-9);
    near(dist(curvePoint(l, 0.25), curvePoint(c, 0.25)), 0, 1e-9);
    near(curveLength(l) + curveLength(r), curveLength(c), 1e-4);
  });

  it('divides by length, rebuilds and moves', () => {
    const l = polyline([
      [0, 0, 0],
      [10, 0, 0],
    ]);
    const us = divideByLength(l, 4);
    near(curvePoint(l, us[1] as number)[0], 2.5, 1e-6);
    const c = rebuildCurve(circle([0, 0, 0], [0, 0, 1], 5), 12, 3);
    near(dist(curvePoint(c, 0.3), [0, 0, 0]), 5, 0.05);
    const turned = transformCurve(line([1, 0, 0], [2, 0, 0]), rotation([0, 0, 0], [0, 0, 1], Math.PI / 2));
    near(curvePoint(turned, 0)[1], 1, 1e-12);
  });
});

describe('NURBS surfaces', () => {
  it('extrudes, revolves and lofts', () => {
    const e = extrude(line([0, 0, 0], [2, 0, 0]), [0, 0, 3]);
    near(surfacePoint(e, 0.5, 0.5)[2], 1.5, 1e-12);
    // A cylinder: a line turned about the z axis.
    const cyl = revolve(line([2, 0, 0], [2, 0, 4]), [0, 0, 0], [0, 0, 1]);
    const [u0, u1] = surfaceDomainU(cyl);
    const [v0, v1] = surfaceDomainV(cyl);
    for (let i = 0; i <= 6; i++) {
      const p = surfacePoint(cyl, u0 + ((u1 - u0) * i) / 6, v0 + ((v1 - v0) * i) / 7);
      near(Math.hypot(p[0], p[1]), 2, 1e-9);
    }
    const n = surfaceNormal(cyl, 0.5, 0.25);
    near(Math.abs(n[2]), 0, 1e-9);
    const sections = [0, 1, 2].map((z) => circle([0, 0, z * 2], [0, 0, 1], 1 + z));
    const l = loft(sections);
    near(dist(surfacePoint(l, 0.3, 0), [0, 0, 0]), 1, 0.01);
    near(surfacePoint(l, 0.3, 1)[2], 4, 1e-6);
  });

  it('makes a Coons patch whose edges are the curves', () => {
    const s = edgeSurface([line([0, 0, 0], [4, 0, 0]), line([4, 0, 0], [4, 3, 1]), line([4, 3, 1], [0, 3, 0]), line([0, 3, 0], [0, 0, 0])]);
    near(dist(surfacePoint(s, 0, 0), [0, 0, 0]), 0, 1e-9);
    near(dist(surfacePoint(s, 1, 1), [4, 3, 1]), 0, 1e-9);
  });

  it('sweeps a profile along a rail', () => {
    const rail = interpolate(
      [
        [0, 0, 0],
        [0, 0, 5],
        [3, 0, 8],
      ],
      2,
    );
    const s = sweep1(circle([0, 0, 0], [0, 0, 1], 0.5), rail);
    // Every point of the start is half a unit from the rail's start.
    for (const u of [0, 0.3, 0.6]) near(dist(surfacePoint(s, u, 0), [0, 0, 0]), 0.5, 0.02);
  });

  it('tessellates', () => {
    const m = tessellate(extrude(line([0, 0, 0], [1, 0, 0]), [0, 1, 0]));
    expect(m.indices.length % 3).toBe(0);
    expect(m.positions.length).toBe(m.normals.length);
  });
});
