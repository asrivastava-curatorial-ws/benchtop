/** Rest-to-rest motion profiles: trapezoidal (limited acceleration) and S-curve (limited jerk). */

export interface Segment {
  /** Duration (s) and jerk (units/s³) held during it. */
  readonly t: number;
  readonly j: number;
}

export interface Profile {
  readonly segments: readonly Segment[];
  readonly duration: number;
  readonly peakVelocity: number;
  readonly peakAcceleration: number;
  /** Times of the phase boundaries. */
  readonly phases: readonly number[];
}

/**
 * The jerk-limited (7-segment) profile covering `distance` with limits on velocity,
 * acceleration and jerk.  With an infinite jerk it is the trapezoidal profile.
 */
export function sCurve(distance: number, vmax: number, amax: number, jmax: number): Profile {
  if (!(distance > 0 && vmax > 0 && amax > 0 && jmax > 0)) throw new Error('Distance and limits must be positive.');
  const trapezoid = !Number.isFinite(jmax);
  // Time to ramp acceleration and the acceleration phase length for a cruise speed v.
  const accelPhase = (v: number): { tj: number; ta: number; a: number } => {
    if (trapezoid) return { tj: 0, ta: v / amax, a: amax };
    if (v * jmax >= amax * amax) return { tj: amax / jmax, ta: amax / jmax + v / amax, a: amax };
    const tj = Math.sqrt(v / jmax);
    return { tj, ta: 2 * tj, a: jmax * tj };
  };
  let v = vmax;
  let phase = accelPhase(v);
  if (v * phase.ta > distance) {
    // The cruise speed is never reached: find the speed that just covers the distance.
    if (trapezoid) v = Math.sqrt(distance * amax);
    else {
      const withAmax = ((-amax / jmax + Math.sqrt((amax / jmax) ** 2 + (4 * distance) / amax)) * amax) / 2;
      v = withAmax * jmax >= amax * amax ? withAmax : ((distance * Math.sqrt(jmax)) / 2) ** (2 / 3);
    }
    phase = accelPhase(v);
  }
  const cruise = Math.max(0, (distance - v * phase.ta) / v);
  const { tj, ta } = phase;
  const segments: Segment[] = trapezoid
    ? []
    : [
        { t: tj, j: jmax },
        { t: Math.max(0, ta - 2 * tj), j: 0 },
        { t: tj, j: -jmax },
        { t: cruise, j: 0 },
        { t: tj, j: -jmax },
        { t: Math.max(0, ta - 2 * tj), j: 0 },
        { t: tj, j: jmax },
      ];
  const duration = 2 * ta + cruise;
  const phases = trapezoid ? [0, ta, ta + cruise, duration] : [0, tj, ta - tj, ta, ta + cruise, ta + cruise + tj, duration - tj, duration];
  return { segments, duration, peakVelocity: v, peakAcceleration: phase.a, phases };
}

/** Position, velocity and acceleration at time t. */
export function sample(profile: Profile, t: number, amax: number): [number, number, number] {
  if (profile.segments.length === 0) {
    // Trapezoid: accelerate, cruise, decelerate.
    const [, t1, t2, t3] = profile.phases as [number, number, number, number];
    const v = profile.peakVelocity;
    const a = amax;
    if (t <= 0) return [0, 0, 0];
    if (t < t1) return [0.5 * a * t * t, a * t, a];
    if (t < t2) return [0.5 * a * t1 * t1 + v * (t - t1), v, 0];
    if (t < t3) {
      const d = t - t2;
      return [0.5 * a * t1 * t1 + v * (t2 - t1) + v * d - 0.5 * a * d * d, v - a * d, -a];
    }
    return [0.5 * a * t1 * t1 + v * (t2 - t1) + v * (t3 - t2) - 0.5 * a * (t3 - t2) ** 2, 0, 0];
  }
  let s = 0;
  let v = 0;
  let a = 0;
  let left = t;
  for (const seg of profile.segments) {
    if (left <= 0) break;
    const d = Math.min(left, seg.t);
    if (d <= 0) continue;
    s += v * d + (a * d * d) / 2 + (seg.j * d ** 3) / 6;
    v += a * d + (seg.j * d * d) / 2;
    a += seg.j * d;
    left -= d;
  }
  return [s, Math.abs(v) < 1e-12 ? 0 : v, Math.abs(a) < 1e-9 ? 0 : a];
}
