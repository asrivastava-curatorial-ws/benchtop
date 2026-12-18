import { describe, expect, it } from 'vitest';
import { arc, circle, curveEnds, curveFillet, curveLength, curvePoint, elevateDegree, joinCurves, line, type Vec3 } from '../../src/lib/nurbs/core';

const near = (a: readonly number[], b: readonly number[], digits = 9) => {
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i] as number, digits);
  });
};

describe('curve joining', () => {
  it('raises a circle to degree 3 without changing it', () => {
    const c = circle([1, 2, 0], [0, 0, 1], 3);
    const up = elevateDegree(c, 3);
    expect(up.degree).toBe(3);
    for (const u of [0, 0.1, 0.37, 0.5, 0.82, 1]) near(curvePoint(up, u), curvePoint(c, u));
  });

  it('joins a line, an arc and a turned-round line into one exact curve', () => {
    const a = line([0, 0, 0], [5, 0, 0]);
    const bend = arc([5, 2, 0], [0, -1, 0], [1, 0, 0], 2, 0, Math.PI / 2);
    const b = line([9, 2, 0], [7, 2, 0]);
    const [joined, ...rest] = joinCurves([a, bend, b]);
    expect(rest).toHaveLength(0);
    expect(joined?.degree).toBe(2);
    expect(curveLength(joined as NonNullable<typeof joined>)).toBeCloseTo(5 + Math.PI + 2, 6);
    const [s, e] = curveEnds(joined as NonNullable<typeof joined>);
    near(s, [0, 0, 0]);
    near(e, [9, 2, 0]);
  });

  it('keeps curves that do not touch apart', () => {
    expect(joinCurves([line([0, 0, 0], [1, 0, 0]), line([2, 0, 0], [3, 0, 0])])).toHaveLength(2);
  });
});

describe('curve fillets', () => {
  const L = (a: Vec3, b: Vec3) => line(a, b);
  it('rounds the corner of two lines, keeping the picked parts', () => {
    const out = curveFillet(L([0, 0, 0], [10, 0, 0]), [8, 0, 0], L([0, 0, 0], [0, 10, 0]), [0, 8, 0], 2);
    near(curveEnds(out.a)[0], [2, 0, 0]);
    near(curveEnds(out.a)[1], [10, 0, 0]);
    near(curveEnds(out.b)[0], [0, 2, 0]);
    expect(out.arc).not.toBeNull();
    expect(curveLength(out.arc as NonNullable<typeof out.arc>)).toBeCloseTo(Math.PI, 6);
    near(curvePoint(out.arc as NonNullable<typeof out.arc>, 0.5), [2 - Math.SQRT2, 2 - Math.SQRT2, 0], 6);
  });

  it('lengthens lines that stop short of the fillet, and makes a sharp corner at radius 0', () => {
    const out = curveFillet(L([3, 0, 0], [10, 0, 0]), [8, 0, 0], L([0, 3, 0], [0, 10, 0]), [0, 8, 0], 1);
    near(curveEnds(out.a)[0], [1, 0, 0]);
    near(curveEnds(out.b)[0], [0, 1, 0]);
    const sharp = curveFillet(L([3, 0, 0], [10, 0, 0]), [8, 0, 0], L([0, 3, 0], [0, 10, 0]), [0, 8, 0], 0);
    expect(sharp.arc).toBeNull();
    near(curveEnds(sharp.a)[0], [0, 0, 0]);
    near(curveEnds(sharp.b)[0], [0, 0, 0]);
  });

  it('rounds between a line and a curve', () => {
    const ring = circle([0, 5, 0], [0, 0, 1], 3);
    const out = curveFillet(L([-10, 0, 0], [10, 0, 0]), [-8, 0, 0], ring, [-3, 5, 0], 1);
    const arcCurve = out.arc as NonNullable<typeof out.arc>;
    const [s, e] = curveEnds(arcCurve);
    // The arc starts on the line and ends on the circle.
    expect(s[1]).toBeCloseTo(0, 6);
    expect(Math.hypot(e[0], e[1] - 5)).toBeCloseTo(3, 5);
  });
});
