/** Serial-chain kinematics with Denavit-Hartenberg parameters (classic convention). */
import { type Mat, matmul, solve, type Vec } from './num';

export interface Joint {
  /** Revolute (θ varies) or prismatic (d varies). */
  readonly type: 'R' | 'P';
  /** Fixed θ offset (radians) and fixed d (length units). */
  readonly theta: number;
  readonly d: number;
  readonly a: number;
  /** Twist α (radians). */
  readonly alpha: number;
  readonly min?: number;
  readonly max?: number;
}

/** The 4×4 transform of one link for joint value q. */
export function dh(joint: Joint, q: number): Mat {
  const theta = joint.theta + (joint.type === 'R' ? q : 0);
  const d = joint.d + (joint.type === 'P' ? q : 0);
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const ca = Math.cos(joint.alpha);
  const sa = Math.sin(joint.alpha);
  return [
    [ct, -st * ca, st * sa, joint.a * ct],
    [st, ct * ca, -ct * sa, joint.a * st],
    [0, sa, ca, d],
    [0, 0, 0, 1],
  ];
}

/** Every frame from the base (identity) to the tool. */
export function frames(chain: readonly Joint[], q: readonly number[]): Mat[] {
  const out: Mat[] = [
    [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ],
  ];
  chain.forEach((joint, i) => {
    out.push(matmul(out[out.length - 1] as Mat, dh(joint, q[i] ?? 0)));
  });
  return out;
}

export const position = (t: Mat): Vec => [t[0][3], t[1][3], t[2][3]];

/** Roll, pitch and yaw (radians, ZYX convention) of a rotation. */
export function rpy(t: Mat): Vec {
  const pitch = Math.atan2(-t[2][0], Math.hypot(t[0][0], t[1][0]));
  const yaw = Math.atan2(t[1][0], t[0][0]);
  const roll = Math.atan2(t[2][1], t[2][2]);
  return [roll, pitch, yaw];
}

/** The 6×n geometric Jacobian (linear velocity rows, then angular). */
export function jacobian(chain: readonly Joint[], q: readonly number[]): Mat {
  const all = frames(chain, q);
  const tip = position(all[all.length - 1] as Mat);
  const columns = chain.map((joint, i) => {
    const f = all[i] as Mat;
    const z = [f[0][2], f[1][2], f[2][2]];
    if (joint.type === 'P') return [z[0], z[1], z[2], 0, 0, 0];
    const p = position(f);
    const r = [tip[0] - p[0], tip[1] - p[1], tip[2] - p[2]];
    return [z[1] * r[2] - z[2] * r[1], z[2] * r[0] - z[0] * r[2], z[0] * r[1] - z[1] * r[0], z[0], z[1], z[2]];
  });
  return [0, 1, 2, 3, 4, 5].map((row) => columns.map((column) => column[row] as number));
}

/** Position-only inverse kinematics by damped least squares; returns joint values and the remaining error. */
export function solveIk(chain: readonly Joint[], target: Vec, start: readonly number[], iterations = 300): { q: Vec; error: number; converged: boolean } {
  const q = [...start];
  let error = Number.POSITIVE_INFINITY;
  for (let it = 0; it < iterations; it++) {
    const all = frames(chain, q);
    const tip = position(all[all.length - 1] as Mat);
    const e = [target[0] - tip[0], target[1] - tip[1], target[2] - tip[2]];
    error = Math.hypot(e[0], e[1], e[2]);
    if (error < 1e-9) return { q, error, converged: true };
    const j = jacobian(chain, q).slice(0, 3);
    const lambda = 0.05;
    // Δq = Jᵀ (J Jᵀ + λ² I)⁻¹ e
    const jjt = j.map((row, r) => j.map((other, c) => row.reduce((s, x, k) => s + x * (other[k] as number), 0) + (r === c ? lambda * lambda : 0)));
    const y = solve(jjt, e);
    for (let k = 0; k < q.length; k++) {
      q[k] = (q[k] as number) + j.reduce((s, row, r) => s + (row[k] as number) * (y[r] as number), 0);
      const joint = chain[k] as Joint;
      if (joint.min !== undefined) q[k] = Math.max(joint.min, q[k] as number);
      if (joint.max !== undefined) q[k] = Math.min(joint.max, q[k] as number);
    }
  }
  return { q, error, converged: error < 1e-6 };
}

/** Parses DH rows: "R|P theta d a alpha [min max]" (angles in degrees). */
export function parseChain(text: string): Joint[] {
  const out: Joint[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const parts = line.split(/[\s,]+/);
    const type = (parts[0] ?? '').toUpperCase();
    if (type !== 'R' && type !== 'P') throw new Error(`Each joint line starts with R (revolute) or P (prismatic): “${line}”`);
    const [theta, d, a, alpha, min, max] = parts.slice(1).map(Number);
    if ([theta, d, a, alpha].some((x) => x === undefined || !Number.isFinite(x))) throw new Error(`A joint needs θ, d, a and α: “${line}”`);
    const deg = Math.PI / 180;
    out.push({
      type,
      theta: (theta as number) * deg,
      d: d as number,
      a: a as number,
      alpha: (alpha as number) * deg,
      min: min === undefined || !Number.isFinite(min) ? undefined : type === 'R' ? min * deg : min,
      max: max === undefined || !Number.isFinite(max) ? undefined : type === 'R' ? max * deg : max,
    });
  }
  if (!out.length) throw new Error('Describe at least one joint.');
  return out;
}

/** Projections of the chain's joints for drawing (top: x-y, side: x-z). */
export function jointPoints(chain: readonly Joint[], q: readonly number[]): Vec[] {
  return frames(chain, q).map(position);
}
