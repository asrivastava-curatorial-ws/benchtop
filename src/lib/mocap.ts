/**
 * Motion capture from body landmarks: camera calibration from a moving person
 * (or a FreeMoCap / Anipose calibration file), triangulation from several
 * cameras, depth from MediaPipe's body model for one camera, levelling to the
 * floor, gap filling, zero-phase Butterworth smoothing, centre of mass, and
 * export to BVH, CSV, TRC (OpenSim), NPY and GLB.  Written for Benchtop.
 *
 * Results are in metres, Y up, the floor at Y = 0, right-handed, with the
 * first camera on the +Z side, as three.js, BVH and glTF expect.
 */

export const LANDMARKS = [
  'nose',
  'left_eye_inner',
  'left_eye',
  'left_eye_outer',
  'right_eye_inner',
  'right_eye',
  'right_eye_outer',
  'left_ear',
  'right_ear',
  'mouth_left',
  'mouth_right',
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_pinky',
  'right_pinky',
  'left_index',
  'right_index',
  'left_thumb',
  'right_thumb',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
  'left_heel',
  'right_heel',
  'left_foot_index',
  'right_foot_index',
] as const;

/** Landmarks per person. */
export const N = 33;

/** Lines that draw the body. */
export const BODY_LINES: readonly (readonly [number, number])[] = [
  [11, 12],
  [11, 13],
  [13, 15],
  [15, 17],
  [15, 19],
  [15, 21],
  [17, 19],
  [12, 14],
  [14, 16],
  [16, 18],
  [16, 20],
  [16, 22],
  [18, 20],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [24, 26],
  [25, 27],
  [26, 28],
  [27, 29],
  [28, 30],
  [29, 31],
  [30, 32],
  [27, 31],
  [28, 32],
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 7],
  [0, 4],
  [4, 5],
  [5, 6],
  [6, 8],
  [9, 10],
];

/* --------------------------------------------------------- linear algebra -- */

export type Vec3 = [number, number, number];
/** A 3 × 3 matrix, row by row. */
export type Mat3 = number[];

export const identity3 = (): Mat3 => [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = (a[i * 3] as number) * (b[j] as number) + (a[i * 3 + 1] as number) * (b[3 + j] as number) + (a[i * 3 + 2] as number) * (b[6 + j] as number);
  return r;
}

export const apply3 = (m: Mat3, v: Vec3): Vec3 => [
  (m[0] as number) * v[0] + (m[1] as number) * v[1] + (m[2] as number) * v[2],
  (m[3] as number) * v[0] + (m[4] as number) * v[1] + (m[5] as number) * v[2],
  (m[6] as number) * v[0] + (m[7] as number) * v[1] + (m[8] as number) * v[2],
];

export const transpose3 = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]] as Mat3;

export const det3 = (m: Mat3) =>
  (m[0] as number) * ((m[4] as number) * (m[8] as number) - (m[5] as number) * (m[7] as number)) -
  (m[1] as number) * ((m[3] as number) * (m[8] as number) - (m[5] as number) * (m[6] as number)) +
  (m[2] as number) * ((m[3] as number) * (m[7] as number) - (m[4] as number) * (m[6] as number));

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** The rotation by a rotation vector (axis × angle in radians). */
export function rodrigues(r: Vec3): Mat3 {
  const th = length(r);
  if (th < 1e-12) return [1, -r[2], r[1], r[2], 1, -r[0], -r[1], r[0], 1];
  const [x, y, z] = scale(r, 1 / th);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}

/** The rotation vector of a rotation matrix. */
export function rotationVector(R: Mat3): Vec3 {
  const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = R as [number, number, number, number, number, number, number, number, number];
  const c = Math.max(-1, Math.min(1, (r00 + r11 + r22 - 1) / 2));
  const th = Math.acos(c);
  if (th < 1e-9) return [(r21 - r12) / 2, (r02 - r20) / 2, (r10 - r01) / 2];
  if (Math.PI - th < 1e-5) {
    // Half a turn: the axis is the column of R + I with the largest diagonal.
    const xx = Math.sqrt(Math.max(0, (r00 + 1) / 2));
    const yy = Math.sqrt(Math.max(0, (r11 + 1) / 2));
    const zz = Math.sqrt(Math.max(0, (r22 + 1) / 2));
    let axis: Vec3;
    if (xx >= yy && xx >= zz) axis = [xx, (r01 + r10) / (4 * xx), (r02 + r20) / (4 * xx)];
    else if (yy >= zz) axis = [(r01 + r10) / (4 * yy), yy, (r12 + r21) / (4 * yy)];
    else axis = [(r02 + r20) / (4 * zz), (r12 + r21) / (4 * zz), zz];
    return scale(unit(axis), th);
  }
  const s = 2 * Math.sin(th);
  return [((r21 - r12) / s) * th, ((r02 - r20) / s) * th, ((r10 - r01) / s) * th];
}

/** The shortest rotation that turns direction `from` to direction `to`. */
export function arc(from: Vec3, to: Vec3): Mat3 {
  const a = unit(from);
  const b = unit(to);
  const c = Math.max(-1, Math.min(1, dot(a, b)));
  const axis = cross(a, b);
  if (length(axis) < 1e-9) {
    if (c > 0) return identity3();
    const other: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    return rodrigues(scale(unit(cross(a, other)), Math.PI));
  }
  return rodrigues(scale(unit(axis), Math.acos(c)));
}

/** The rotation that turns `a` to `d` and, as nearly as it can, `b` to `e`. */
export function triad(a: Vec3, b: Vec3, d: Vec3, e: Vec3): Mat3 {
  const frame = (p: Vec3, q: Vec3) => {
    const x = unit(p);
    const z = unit(cross(x, q));
    const y = cross(z, x);
    return [x, y, z] as const;
  };
  const [a1, a2, a3] = frame(a, b);
  const [d1, d2, d3] = frame(d, e);
  if (!length(a3) || !length(d3)) return arc(a, d);
  // R = D · Aᵀ, with the frames as columns.
  const D: Mat3 = [d1[0], d2[0], d3[0], d1[1], d2[1], d3[1], d1[2], d2[2], d3[2]];
  const A: Mat3 = [a1[0], a2[0], a3[0], a1[1], a2[1], a3[1], a1[2], a2[2], a3[2]];
  return mul3(D, transpose3(A));
}

/**
 * Eigenvalues (smallest first) and eigenvectors of a symmetric n × n matrix,
 * by Jacobi rotations.  Vector k is column k of `vectors` (row by row).
 */
export function symmetricEigen(input: ArrayLike<number>, n: number): { values: number[]; vectors: Float64Array } {
  const a = Float64Array.from(input as ArrayLike<number>);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  let size = 0;
  for (let i = 0; i < n * n; i++) size += (a[i] as number) ** 2;
  for (let sweep = 0; sweep < 80; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += (a[p * n + q] as number) ** 2;
    if (off <= 1e-30 * size || off === 0) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q] as number;
        if (Math.abs(apq) < 1e-300) continue;
        const theta = ((a[q * n + q] as number) - (a[p * n + p] as number)) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p] as number;
          const akq = a[k * n + q] as number;
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k] as number;
          const aqk = a[q * n + k] as number;
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p] as number;
          const vkq = v[k * n + q] as number;
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((x, y) => (a[x * n + x] as number) - (a[y * n + y] as number));
  const vectors = new Float64Array(n * n);
  order.forEach((from, to) => {
    for (let k = 0; k < n; k++) vectors[k * n + to] = v[k * n + from] as number;
  });
  return { values: order.map((i) => a[i * n + i] as number), vectors };
}

/** Singular value decomposition of a 3 × 3 matrix: M = U · diag(s) · Vᵀ, both rotations, s largest first. */
export function svd3(m: Mat3): { U: Mat3; s: Vec3; V: Mat3 } {
  const mtm = mul3(transpose3(m), m);
  const { values, vectors } = symmetricEigen(mtm, 3);
  const col = (k: number): Vec3 => [vectors[k] as number, vectors[3 + k] as number, vectors[6 + k] as number];
  let v0 = col(2);
  let v1 = col(1);
  let v2 = col(0);
  const s: Vec3 = [Math.sqrt(Math.max(0, values[2] as number)), Math.sqrt(Math.max(0, values[1] as number)), Math.sqrt(Math.max(0, values[0] as number))];
  v1 = unit(sub(v1, scale(v0, dot(v0, v1))));
  if (dot(cross(v0, v1), v2) < 0) v2 = scale(v2, -1);
  v0 = unit(v0);
  let u0 = unit(apply3(m, v0));
  if (!length(u0)) u0 = [1, 0, 0];
  let u1 = apply3(m, v1);
  u1 = sub(u1, scale(u0, dot(u0, u1)));
  if (length(u1) < 1e-12) u1 = unit(cross(u0, Math.abs(u0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  else u1 = unit(u1);
  const u2 = cross(u0, u1);
  return { U: [u0[0], u1[0], u2[0], u0[1], u1[1], u2[1], u0[2], u1[2], u2[2]], s, V: [v0[0], v1[0], v2[0], v0[1], v1[1], v2[1], v0[2], v1[2], v2[2]] };
}

/** Solves A·x = b for a small square system (Gaussian elimination with pivoting). */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const m = Float64Array.from(A);
  const x = Float64Array.from(b);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r * n + c] as number) > Math.abs(m[pivot * n + c] as number)) pivot = r;
    if (Math.abs(m[pivot * n + c] as number) < 1e-15) return null;
    if (pivot !== c) {
      for (let k = 0; k < n; k++) [m[c * n + k], m[pivot * n + k]] = [m[pivot * n + k] as number, m[c * n + k] as number];
      [x[c], x[pivot]] = [x[pivot] as number, x[c] as number];
    }
    for (let r = c + 1; r < n; r++) {
      const f = (m[r * n + c] as number) / (m[c * n + c] as number);
      if (!f) continue;
      for (let k = c; k < n; k++) m[r * n + k] = (m[r * n + k] as number) - f * (m[c * n + k] as number);
      x[r] = (x[r] as number) - f * (x[c] as number);
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = x[r] as number;
    for (let k = r + 1; k < n; k++) s -= (m[r * n + k] as number) * (x[k] as number);
    x[r] = s / (m[r * n + r] as number);
  }
  return x;
}

/** A small repeatable random number generator. */
function random(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const median = (values: number[]) => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return Number.NaN;
  const m = v.length >> 1;
  return v.length % 2 ? (v[m] as number) : ((v[m - 1] as number) + (v[m] as number)) / 2;
};

const percentile = (values: number[], p: number) => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return Number.NaN;
  return v[Math.min(v.length - 1, Math.max(0, Math.round((p / 100) * (v.length - 1))))] as number;
};

/* --------------------------------------------------------------- cameras -- */

/**
 * A camera, as OpenCV and Anipose describe it: a point X in the world is at
 * R·X + t in front of the camera (x right, y down, z forward); pixels are
 * fx·x/z + cx and fy·y/z + cy after lens distortion (k1, k2, p1, p2, k3).
 */
export interface Camera {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly fx: number;
  readonly fy: number;
  readonly cx: number;
  readonly cy: number;
  readonly dist: readonly number[];
  readonly R: Mat3;
  readonly t: Vec3;
}

/** A camera at the world's origin looking along +z, with a lens of this horizontal field of view. */
export function cameraFor(name: string, width: number, height: number, fovDegrees = 65): Camera {
  const f = width / 2 / Math.tan((fovDegrees * Math.PI) / 180 / 2);
  return { name, width, height, fx: f, fy: f, cx: width / 2, cy: height / 2, dist: [0, 0, 0, 0, 0], R: identity3(), t: [0, 0, 0] };
}

/** The camera's position in the world. */
export const cameraCentre = (c: Camera): Vec3 => scale(apply3(transpose3(c.R), c.t), -1);

/** Pixel position to the camera's undistorted normalised coordinates (x/z, y/z). */
export function normalise(c: Camera, u: number, v: number): [number, number] {
  const x0 = (u - c.cx) / c.fx;
  const y0 = (v - c.cy) / c.fy;
  const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = c.dist;
  if (!k1 && !k2 && !p1 && !p2 && !k3) return [x0, y0];
  let x = x0;
  let y = y0;
  for (let i = 0; i < 20; i++) {
    const r2 = x * x + y * y;
    const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
    const dx = 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
    const dy = p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
    x = (x0 - dx) / radial;
    y = (y0 - dy) / radial;
  }
  return [x, y];
}

/** Where a world point appears in the camera's picture, in pixels; null behind the camera. */
export function project(c: Camera, X: Vec3): [number, number] | null {
  const p = add(apply3(c.R, X), c.t);
  if (p[2] <= 1e-9) return null;
  let x = p[0] / p[2];
  let y = p[1] / p[2];
  const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = c.dist;
  if (k1 || k2 || p1 || p2 || k3) {
    const r2 = x * x + y * y;
    const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
    const dx = 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
    const dy = p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
    x = x * radial + dx;
    y = y * radial + dy;
  }
  return [c.fx * x + c.cx, c.fy * y + c.cy];
}

interface Pose {
  readonly R: Mat3;
  readonly t: Vec3;
}

interface Sight {
  /** Which camera (index into the poses). */
  readonly cam: number;
  /** Normalised coordinates. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
}

/** The world point that best fits two or more sightings (weighted linear triangulation). */
export function triangulateSights(poses: readonly Pose[], sights: readonly Sight[]): Vec3 | null {
  const m = new Float64Array(16);
  for (const s of sights) {
    const p = poses[s.cam] as Pose;
    const P = [p.R[0], p.R[1], p.R[2], p.t[0], p.R[3], p.R[4], p.R[5], p.t[1], p.R[6], p.R[7], p.R[8], p.t[2]] as number[];
    const w2 = s.w * s.w;
    const r1 = [0, 1, 2, 3].map((k) => s.x * (P[8 + k] as number) - (P[k] as number));
    const r2 = [0, 1, 2, 3].map((k) => s.y * (P[8 + k] as number) - (P[4 + k] as number));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) m[i * 4 + j] = (m[i * 4 + j] as number) + w2 * ((r1[i] as number) * (r1[j] as number) + (r2[i] as number) * (r2[j] as number));
  }
  const { vectors } = symmetricEigen(m, 4);
  const h = vectors[12] as number;
  if (Math.abs(h) < 1e-12) return null;
  return [(vectors[0] as number) / h, (vectors[4] as number) / h, (vectors[8] as number) / h];
}

/* ------------------------------------------------------------- tracks -- */

/**
 * One camera's view of the person: for each frame and landmark the pixel
 * position and visibility (NaN where no one was found), and MediaPipe's
 * estimate in metres around the hips (x right, y down, z away from the camera).
 */
export interface Track {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  /** frames × 33 × (u, v, visibility) */
  readonly image: Float32Array;
  /** frames × 33 × (x, y, z) */
  readonly world: Float32Array;
}

export function emptyTrack(name: string, width: number, height: number, frames: number): Track {
  return { name, width, height, frames, image: new Float32Array(frames * N * 3).fill(Number.NaN), world: new Float32Array(frames * N * 3).fill(Number.NaN) };
}

/** A motion: every frame's 33 landmarks in metres (NaN where unknown). */
export interface Motion {
  readonly fps: number;
  readonly frames: number;
  /** frames × 33 × (x, y, z) */
  readonly points: Float32Array;
}

const at = (a: Float32Array, f: number, j: number): Vec3 => [a[(f * N + j) * 3] as number, a[(f * N + j) * 3 + 1] as number, a[(f * N + j) * 3 + 2] as number];
const known = (p: Vec3) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
export const pointAt = at;

/**
 * Triangulates every frame from calibrated cameras.  A camera that disagrees
 * with the others by more than `maxError` pixels is left out, while two remain.
 */
export function triangulate(cams: readonly Camera[], tracks: readonly Track[], options: { minVisibility?: number; maxError?: number } = {}): { points: Float32Array; error: Float32Array } {
  const minV = options.minVisibility ?? 0.5;
  const maxError = options.maxError ?? 25;
  const frames = Math.min(...tracks.map((t) => t.frames));
  const points = new Float32Array(frames * N * 3).fill(Number.NaN);
  const error = new Float32Array(frames * N).fill(Number.NaN);
  const poses = cams.map((c) => ({ R: c.R, t: c.t }));
  for (let f = 0; f < frames; f++)
    for (let j = 0; j < N; j++) {
      let sights: Sight[] = [];
      const pixels: [number, number][] = [];
      tracks.forEach((tr, ci) => {
        const o = (f * N + j) * 3;
        const u = tr.image[o] as number;
        const v = tr.image[o + 1] as number;
        const vis = tr.image[o + 2] as number;
        if (!Number.isFinite(u) || !(vis >= minV)) return;
        const [x, y] = normalise(cams[ci] as Camera, u, v);
        sights.push({ cam: ci, x, y, w: vis });
        pixels[ci] = [u, v];
      });
      const fitSights = (list: Sight[]) => {
        const X = triangulateSights(poses, list);
        if (!X) return null;
        const errs = list.map((s) => {
          const q = project(cams[s.cam] as Camera, X);
          const px = pixels[s.cam] as [number, number];
          return q ? Math.hypot(q[0] - px[0], q[1] - px[1]) : Number.POSITIVE_INFINITY;
        });
        return { X, errs, worst: Math.max(...errs) };
      };
      let best = sights.length >= 2 ? fitSights(sights) : null;
      // A camera that disagrees: try leaving each one out, keep the set that agrees best.
      while (best && best.worst > maxError && sights.length > 2) {
        let chosen: { X: Vec3; errs: number[]; worst: number } | null = null;
        let without: Sight[] = sights;
        for (let k = 0; k < sights.length; k++) {
          const list = sights.filter((_, i) => i !== k);
          const r = fitSights(list);
          if (r && (!chosen || r.worst < chosen.worst)) {
            chosen = r;
            without = list;
          }
        }
        if (!chosen) break;
        best = chosen;
        sights = without;
      }
      if (!best?.errs.every(Number.isFinite)) continue;
      const { X, errs } = best;
      const o = (f * N + j) * 3;
      points[o] = X[0];
      points[o + 1] = X[1];
      points[o + 2] = X[2];
      error[f * N + j] = errs.reduce((a, b) => a + b, 0) / errs.length;
    }
  return { points, error };
}

/* --------------------------------------------- calibration from the person -- */

interface Pairing {
  readonly keys: number[];
  readonly x0: Float64Array;
  readonly x1: Float64Array;
}

function pairing(c0: Camera, t0: Track, c1: Camera, t1: Track, frames: readonly number[], minV: number): Pairing {
  const keys: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  for (const f of frames)
    for (let j = 0; j < N; j++) {
      const o = (f * N + j) * 3;
      if (!((t0.image[o + 2] as number) >= minV) || !((t1.image[o + 2] as number) >= minV)) continue;
      const p = normalise(c0, t0.image[o] as number, t0.image[o + 1] as number);
      const q = normalise(c1, t1.image[o] as number, t1.image[o + 1] as number);
      if (!Number.isFinite(p[0]) || !Number.isFinite(q[0])) continue;
      keys.push(f * N + j);
      a.push(...p);
      b.push(...q);
    }
  return { keys, x0: Float64Array.from(a), x1: Float64Array.from(b) };
}

function essentialFrom(x0: Float64Array, x1: Float64Array, idx: ArrayLike<number>): Mat3 | null {
  const m = new Float64Array(81);
  const row = new Float64Array(9);
  for (let n = 0; n < idx.length; n++) {
    const i = idx[n] as number;
    const a = x0[2 * i] as number;
    const b = x0[2 * i + 1] as number;
    const c = x1[2 * i] as number;
    const d = x1[2 * i + 1] as number;
    row.set([c * a, c * b, c, d * a, d * b, d, a, b, 1]);
    for (let r = 0; r < 9; r++) for (let s = 0; s < 9; s++) m[r * 9 + s] = (m[r * 9 + s] as number) + (row[r] as number) * (row[s] as number);
  }
  const { vectors } = symmetricEigen(m, 9);
  const E: Mat3 = Array.from({ length: 9 }, (_, k) => vectors[k * 9] as number);
  if (!E.some((v) => Math.abs(v) > 1e-12)) return null;
  const { U, s, V } = svd3(E);
  const sv = (s[0] + s[1]) / 2;
  return mul3(mul3(U, [sv, 0, 0, 0, sv, 0, 0, 0, 0]), transpose3(V));
}

function sampson(E: Mat3, x0: Float64Array, x1: Float64Array, i: number): number {
  const a: Vec3 = [x0[2 * i] as number, x0[2 * i + 1] as number, 1];
  const b: Vec3 = [x1[2 * i] as number, x1[2 * i + 1] as number, 1];
  const Ea = apply3(E, a);
  const Etb = apply3(transpose3(E), b);
  const num = dot(b, Ea) ** 2;
  const den = Ea[0] ** 2 + Ea[1] ** 2 + Etb[0] ** 2 + Etb[1] ** 2;
  return den > 0 ? num / den : Number.POSITIVE_INFINITY;
}

/** The relative pose of the second camera from matched normalised points, with RANSAC. */
export function relativePose(x0: Float64Array, x1: Float64Array, options: { threshold: number; iterations?: number; seed?: number }): { R: Mat3; t: Vec3; inliers: number[] } | null {
  const count = x0.length / 2;
  if (count < 8) return null;
  const rand = random(options.seed ?? 1);
  const thr2 = options.threshold ** 2;
  let best: number[] = [];
  const iterations = options.iterations ?? 600;
  const sample = new Int32Array(8);
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < 8; k++) {
      let i: number;
      do i = Math.floor(rand() * count);
      while (sample.subarray(0, k).includes(i));
      sample[k] = i;
    }
    const E = essentialFrom(x0, x1, sample);
    if (!E) continue;
    const inliers: number[] = [];
    for (let i = 0; i < count; i++) if (sampson(E, x0, x1, i) < thr2) inliers.push(i);
    if (inliers.length > best.length) best = inliers;
    if (best.length > 0.9 * count && it > 50) break;
  }
  if (best.length < 8) return null;
  let E = essentialFrom(x0, x1, best);
  if (!E) return null;
  // Refit on the inliers of the refit, once.
  const again: number[] = [];
  for (let i = 0; i < count; i++) if (sampson(E, x0, x1, i) < thr2) again.push(i);
  if (again.length >= best.length) {
    best = again;
    E = essentialFrom(x0, x1, best) ?? E;
  }
  const { U, V } = svd3(E);
  const W: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];
  const fix = (R: Mat3) => (det3(R) < 0 ? R.map((v) => -v) : R);
  const Ra = fix(mul3(mul3(U, W), transpose3(V)));
  const Rb = fix(mul3(mul3(U, transpose3(W)), transpose3(V)));
  const u3: Vec3 = [U[2] as number, U[5] as number, U[8] as number];
  const candidates: Pose[] = [
    { R: Ra, t: u3 },
    { R: Ra, t: scale(u3, -1) },
    { R: Rb, t: u3 },
    { R: Rb, t: scale(u3, -1) },
  ];
  const first: Pose = { R: identity3(), t: [0, 0, 0] };
  const step = Math.max(1, Math.floor(best.length / 200));
  let chosen = candidates[0] as Pose;
  let most = -1;
  for (const c of candidates) {
    let front = 0;
    for (let k = 0; k < best.length; k += step) {
      const i = best[k] as number;
      const X = triangulateSights(
        [first, c],
        [
          { cam: 0, x: x0[2 * i] as number, y: x0[2 * i + 1] as number, w: 1 },
          { cam: 1, x: x1[2 * i] as number, y: x1[2 * i + 1] as number, w: 1 },
        ],
      );
      if (X && X[2] > 0 && add(apply3(c.R, X), c.t)[2] > 0) front++;
    }
    if (front > most) {
      most = front;
      chosen = c;
    }
  }
  return { R: chosen.R, t: chosen.t, inliers: best };
}

interface Seen {
  readonly X: Vec3;
  readonly u: number;
  readonly v: number;
  readonly w: number;
}

function reprojectionCost(c: Camera, seen: readonly Seen[], huber: number): { cost: number; rms: number } {
  let cost = 0;
  let sq = 0;
  let n = 0;
  for (const s of seen) {
    const q = project(c, s.X);
    if (!q) {
      cost += huber * huber * 4;
      continue;
    }
    const e = Math.hypot(q[0] - s.u, q[1] - s.v);
    cost += s.w * (e <= huber ? e * e : 2 * huber * e - huber * huber);
    sq += e * e;
    n++;
  }
  return { cost, rms: n ? Math.sqrt(sq / n) : Number.POSITIVE_INFINITY };
}

/** Refines a camera's pose and focal length to fit world points seen in its picture (Levenberg–Marquardt). */
export function refineCamera(c: Camera, seen: readonly Seen[], options: { fixPose?: boolean; fixFocal?: boolean; iterations?: number; huber?: number } = {}): Camera {
  const huber = options.huber ?? 4;
  const free = [...(options.fixPose ? [] : [0, 1, 2, 3, 4, 5]), ...(options.fixFocal ? [] : [6])];
  if (!free.length || seen.length < 6) return c;
  const make = (p: Float64Array): Camera => {
    const f = Math.exp(p[6] as number);
    return {
      ...c,
      R: mul3(rodrigues([p[0] as number, p[1] as number, p[2] as number]), c.R),
      t: [(c.t[0] + (p[3] as number)) as number, c.t[1] + (p[4] as number), c.t[2] + (p[5] as number)],
      fx: c.fx * f,
      fy: c.fy * f,
    };
  };
  const residuals = (cam: Camera, out: Float64Array) => {
    seen.forEach((s, i) => {
      const q = project(cam, s.X);
      const e = q ? Math.hypot(q[0] - s.u, q[1] - s.v) : huber * 2;
      const w = Math.sqrt(s.w * (e <= huber ? 1 : huber / e));
      out[2 * i] = q ? (q[0] - s.u) * w : huber * 2;
      out[2 * i + 1] = q ? (q[1] - s.v) * w : huber * 2;
    });
  };
  let p = new Float64Array(7);
  let lambda = 1e-3;
  const m = seen.length * 2;
  const r = new Float64Array(m);
  const r2 = new Float64Array(m);
  const J = new Float64Array(m * free.length);
  let current = reprojectionCost(make(p), seen, huber).cost;
  for (let it = 0; it < (options.iterations ?? 12); it++) {
    residuals(make(p), r);
    free.forEach((k, col) => {
      const h = k < 3 ? 1e-6 : k < 6 ? 1e-6 * (1 + length(c.t)) : 1e-6;
      const q = Float64Array.from(p);
      q[k] = (q[k] as number) + h;
      residuals(make(q), r2);
      for (let i = 0; i < m; i++) J[i * free.length + col] = ((r2[i] as number) - (r[i] as number)) / h;
    });
    const n = free.length;
    const JTJ = new Float64Array(n * n);
    const JTr = new Float64Array(n);
    for (let i = 0; i < m; i++)
      for (let a = 0; a < n; a++) {
        const ja = J[i * n + a] as number;
        if (!ja) continue;
        JTr[a] = (JTr[a] as number) + ja * (r[i] as number);
        for (let b = 0; b < n; b++) JTJ[a * n + b] = (JTJ[a * n + b] as number) + ja * (J[i * n + b] as number);
      }
    let improved = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const A = Float64Array.from(JTJ);
      for (let a = 0; a < n; a++) A[a * n + a] = (A[a * n + a] as number) * (1 + lambda) + 1e-12;
      const step = solve(
        A,
        JTr.map((v) => -v),
        n,
      );
      if (!step) break;
      const q = Float64Array.from(p);
      free.forEach((k, col) => {
        q[k] = (q[k] as number) + (step[col] as number);
      });
      const next = reprojectionCost(make(q), seen, huber).cost;
      if (next < current) {
        p = q;
        current = next;
        lambda = Math.max(1e-9, lambda / 3);
        improved = true;
        break;
      }
      lambda *= 8;
    }
    if (!improved) break;
  }
  return make(p);
}

/** A point (by index) seen by a camera at pixel (u, v), with a weight. */
export interface Observation {
  readonly cam: number;
  readonly point: number;
  readonly u: number;
  readonly v: number;
  readonly w: number;
}

const CAMERA_PARAMS = 7;

function withStep(c: Camera, p: ArrayLike<number>): Camera {
  const f = Math.exp(p[6] as number);
  return {
    ...c,
    R: mul3(rodrigues([p[0] as number, p[1] as number, p[2] as number]), c.R),
    t: [c.t[0] + (p[3] as number), c.t[1] + (p[4] as number), c.t[2] + (p[5] as number)],
    fx: c.fx * f,
    fy: c.fy * f,
  };
}

/**
 * Refines cameras (pose and focal length, unless `fixFocal`) and points
 * together to fit what the cameras saw: Levenberg–Marquardt with the points
 * eliminated (Schur complement) and a Huber loss.  The first camera keeps its
 * pose, and the second its largest translation component, which fixes position
 * and scale.
 */
export function bundleAdjust(
  cameras: readonly Camera[],
  points: Float64Array,
  observations: readonly Observation[],
  options: { iterations?: number; huber?: number; fixFocal?: boolean } = {},
): { cameras: Camera[]; points: Float64Array; rms: number } {
  const huber = options.huber ?? 3;
  let cams = cameras.slice();
  let X = Float64Array.from(points);
  const nc = cams.length;
  const np = X.length / 3;
  // Which camera parameters move, and where they sit in the reduced system.
  const fixedT = cams.length > 1 ? (cams[1] as Camera).t.map(Math.abs).indexOf(Math.max(...(cams[1] as Camera).t.map(Math.abs))) : -1;
  const focal = options.fixFocal ? [] : [6];
  const free: number[][] = cams.map((_, c) => (c === 0 ? [...focal] : c === 1 ? [0, 1, 2, 3, 4, 5, ...focal].filter((k) => k !== 3 + fixedT) : [0, 1, 2, 3, 4, 5, ...focal]));
  const offset: number[] = [];
  let size = 0;
  for (const f of free) {
    offset.push(size);
    size += f.length;
  }
  const byPoint: number[][] = Array.from({ length: np }, () => []);
  observations.forEach((o, k) => {
    byPoint[o.point]?.push(k);
  });
  const pointOf = (i: number): Vec3 => [X[i * 3] as number, X[i * 3 + 1] as number, X[i * 3 + 2] as number];
  const cost = (cs: readonly Camera[], P: Float64Array) => {
    let total = 0;
    for (const o of observations) {
      const q = project(cs[o.cam] as Camera, [P[o.point * 3] as number, P[o.point * 3 + 1] as number, P[o.point * 3 + 2] as number]);
      const e = q ? Math.hypot(q[0] - o.u, q[1] - o.v) : huber * 10;
      total += o.w * (e <= huber ? e * e : 2 * huber * e - huber * huber);
    }
    return total;
  };
  let current = cost(cams, X);
  let lambda = 1e-3;
  const m = observations.length;
  const r = new Float64Array(m * 2);
  const Jc = new Float64Array(m * 2 * CAMERA_PARAMS);
  const Jp = new Float64Array(m * 2 * 3);
  const scaleRow = new Float64Array(m);
  for (let it = 0; it < (options.iterations ?? 25); it++) {
    // Residuals, robust weights and numerical derivatives.
    observations.forEach((o, k) => {
      const q = project(cams[o.cam] as Camera, pointOf(o.point));
      const ex = q ? q[0] - o.u : 0;
      const ey = q ? q[1] - o.v : 0;
      const e = Math.hypot(ex, ey);
      const w = Math.sqrt(o.w * (e <= huber ? 1 : huber / e));
      scaleRow[k] = q ? w : 0;
      r[k * 2] = ex * w;
      r[k * 2 + 1] = ey * w;
    });
    for (let c = 0; c < nc; c++) {
      const base = cams[c] as Camera;
      for (const a of free[c] as number[]) {
        const step = new Float64Array(CAMERA_PARAMS);
        const h = a < 3 ? 1e-6 : a < 6 ? 1e-6 * (1 + length(base.t)) : 1e-6;
        step[a] = h;
        const moved = withStep(base, step);
        observations.forEach((o, k) => {
          if (o.cam !== c) return;
          const q0 = project(base, pointOf(o.point));
          const q1 = project(moved, pointOf(o.point));
          const w = scaleRow[k] as number;
          Jc[k * 2 * CAMERA_PARAMS + a] = q0 && q1 ? ((q1[0] - q0[0]) / h) * w : 0;
          Jc[(k * 2 + 1) * CAMERA_PARAMS + a] = q0 && q1 ? ((q1[1] - q0[1]) / h) * w : 0;
        });
      }
    }
    observations.forEach((o, k) => {
      const P = pointOf(o.point);
      const cam = cams[o.cam] as Camera;
      const q0 = project(cam, P);
      const w = scaleRow[k] as number;
      for (let a = 0; a < 3; a++) {
        const h = 1e-6 * (1 + Math.abs(P[a] as number));
        const Q: Vec3 = [P[0], P[1], P[2]];
        Q[a] += h;
        const q1 = project(cam, Q);
        Jp[k * 6 + a] = q0 && q1 ? ((q1[0] - q0[0]) / h) * w : 0;
        Jp[k * 6 + 3 + a] = q0 && q1 ? ((q1[1] - q0[1]) / h) * w : 0;
      }
    });
    // Normal equations by blocks.
    const U = new Float64Array(size * size);
    const ec = new Float64Array(size);
    const V = new Float64Array(np * 9);
    const ep = new Float64Array(np * 3);
    const W = new Float64Array(m * CAMERA_PARAMS * 3);
    observations.forEach((o, k) => {
      const fr = free[o.cam] as number[];
      const off = offset[o.cam] as number;
      for (let row = 0; row < 2; row++) {
        const res = r[k * 2 + row] as number;
        const jc = (a: number) => Jc[(k * 2 + row) * CAMERA_PARAMS + a] as number;
        const jp = (b: number) => Jp[k * 6 + row * 3 + b] as number;
        fr.forEach((a, ia) => {
          ec[off + ia] = (ec[off + ia] as number) - jc(a) * res;
          fr.forEach((b, ib) => {
            U[(off + ia) * size + off + ib] = (U[(off + ia) * size + off + ib] as number) + jc(a) * jc(b);
          });
          for (let b = 0; b < 3; b++) W[(k * CAMERA_PARAMS + a) * 3 + b] = (W[(k * CAMERA_PARAMS + a) * 3 + b] as number) + jc(a) * jp(b);
        });
        for (let a = 0; a < 3; a++) {
          ep[o.point * 3 + a] = (ep[o.point * 3 + a] as number) - jp(a) * res;
          for (let b = 0; b < 3; b++) V[o.point * 9 + a * 3 + b] = (V[o.point * 9 + a * 3 + b] as number) + jp(a) * jp(b);
        }
      }
    });
    let improved = false;
    for (let attempt = 0; attempt < 8 && !improved; attempt++) {
      // Damped blocks; the reduced camera system S·δc = g.
      const S = Float64Array.from(U);
      for (let i = 0; i < size; i++) S[i * size + i] = (S[i * size + i] as number) * (1 + lambda) + 1e-9;
      const g = Float64Array.from(ec);
      const Vinv = new Float64Array(np * 9);
      for (let p = 0; p < np; p++) {
        const block = V.slice(p * 9, p * 9 + 9);
        for (let a = 0; a < 3; a++) block[a * 3 + a] = (block[a * 3 + a] as number) * (1 + lambda) + 1e-12;
        const inv = invert3(Array.from(block));
        if (inv) Vinv.set(inv, p * 9);
        const ks = byPoint[p] as number[];
        // Y = W·V⁻¹ for each observation of the point.
        const Y = ks.map((k) => {
          const y = new Float64Array(CAMERA_PARAMS * 3);
          for (let a = 0; a < CAMERA_PARAMS; a++)
            for (let b = 0; b < 3; b++) {
              let sum = 0;
              for (let c = 0; c < 3; c++) sum += (W[(k * CAMERA_PARAMS + a) * 3 + c] as number) * (Vinv[p * 9 + c * 3 + b] as number);
              y[a * 3 + b] = sum;
            }
          return y;
        });
        ks.forEach((k1, i1) => {
          const o1 = observations[k1] as Observation;
          const f1 = free[o1.cam] as number[];
          const off1 = offset[o1.cam] as number;
          const y = Y[i1] as Float64Array;
          f1.forEach((a, ia) => {
            let dg = 0;
            for (let b = 0; b < 3; b++) dg += (y[a * 3 + b] as number) * (ep[p * 3 + b] as number);
            g[off1 + ia] = (g[off1 + ia] as number) - dg;
          });
          for (const k2 of ks) {
            const o2 = observations[k2] as Observation;
            const f2 = free[o2.cam] as number[];
            const off2 = offset[o2.cam] as number;
            f1.forEach((a, ia) => {
              f2.forEach((c, ic) => {
                let sum = 0;
                for (let b = 0; b < 3; b++) sum += (y[a * 3 + b] as number) * (W[(k2 * CAMERA_PARAMS + c) * 3 + b] as number);
                S[(off1 + ia) * size + off2 + ic] = (S[(off1 + ia) * size + off2 + ic] as number) - sum;
              });
            });
          }
        });
      }
      const dc = solve(S, g, size);
      if (!dc) {
        lambda *= 10;
        continue;
      }
      const next = cams.map((cam, c) => {
        const step = new Float64Array(CAMERA_PARAMS);
        (free[c] as number[]).forEach((a, ia) => {
          step[a] = dc[(offset[c] as number) + ia] as number;
        });
        return withStep(cam, step);
      });
      const P = Float64Array.from(X);
      for (let p = 0; p < np; p++) {
        const rhs = [ep[p * 3] as number, ep[p * 3 + 1] as number, ep[p * 3 + 2] as number];
        for (const k of byPoint[p] as number[]) {
          const o = observations[k] as Observation;
          (free[o.cam] as number[]).forEach((a, ia) => {
            const d = dc[(offset[o.cam] as number) + ia] as number;
            for (let b = 0; b < 3; b++) rhs[b] = (rhs[b] as number) - (W[(k * CAMERA_PARAMS + a) * 3 + b] as number) * d;
          });
        }
        for (let a = 0; a < 3; a++) {
          let sum = 0;
          for (let b = 0; b < 3; b++) sum += (Vinv[p * 9 + a * 3 + b] as number) * (rhs[b] as number);
          P[p * 3 + a] = (P[p * 3 + a] as number) + sum;
        }
      }
      const c2 = cost(next, P);
      if (c2 < current) {
        const gain = (current - c2) / current;
        cams = next;
        X = P;
        current = c2;
        lambda = Math.max(1e-12, lambda / 4);
        improved = true;
        if (gain < 1e-9) it = Number.POSITIVE_INFINITY;
      } else lambda *= 6;
    }
    if (!improved) break;
  }
  let sq = 0;
  let n = 0;
  for (const o of observations) {
    const q = project(cams[o.cam] as Camera, pointOf(o.point));
    if (!q) continue;
    sq += (q[0] - o.u) ** 2 + (q[1] - o.v) ** 2;
    n++;
  }
  return { cameras: cams, points: X, rms: n ? Math.sqrt(sq / n) : Number.NaN };
}

function invert3(m: number[]): number[] | null {
  const d = det3(m);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-300) return null;
  const [a, b, c, e, f, g, h, i, j] = m as [number, number, number, number, number, number, number, number, number];
  return [(f * j - g * i) / d, (c * i - b * j) / d, (b * g - c * f) / d, (g * h - e * j) / d, (a * j - c * h) / d, (c * e - a * g) / d, (e * i - f * h) / d, (b * h - a * i) / d, (a * f - b * e) / d];
}

export interface CalibrationReport {
  readonly cameras: Camera[];
  /** Root-mean-square reprojection error of each camera, in pixels. */
  readonly error: number[];
  readonly frames: number;
}

/**
 * Works out where several cameras are from the person moving in front of
 * them: the relative pose of each camera to the first from the body's
 * landmarks (essential matrix with RANSAC), then the poses and focal lengths
 * refined together.  The scale is arbitrary until `levelMotion` sets it.
 */
export function calibrateFromPerson(
  tracks: readonly Track[],
  options: { fov?: number | readonly number[]; minVisibility?: number; maxFrames?: number; rounds?: number; onProgress?: (fraction: number) => void } = {},
): CalibrationReport {
  if (tracks.length < 2) throw new Error('Working out where the cameras are needs at least two cameras.');
  const minV = options.minVisibility ?? 0.7;
  const fovOf = (i: number) => (Array.isArray(options.fov) ? ((options.fov as number[])[i] ?? 65) : ((options.fov as number | undefined) ?? 65));
  let cams = tracks.map((t, i) => cameraFor(t.name, t.width, t.height, fovOf(i)));
  const frames = Math.min(...tracks.map((t) => t.frames));
  // Frames where every camera sees someone, spread evenly.
  const seenBy = (f: number) => tracks.filter((t) => Number.isFinite(t.image[f * N * 3] as number)).length;
  const usable = Array.from({ length: frames }, (_, f) => f).filter((f) => seenBy(f) >= 2);
  const max = options.maxFrames ?? 300;
  const chosen = usable.length <= max ? usable : Array.from({ length: max }, (_, k) => usable[Math.floor((k * usable.length) / max)] as number);
  if (chosen.length < 5) throw new Error('Too few frames show the person in two or more cameras. Record again with the person in view of every camera.');

  const t0 = tracks[0] as Track;
  const c0 = cams[0] as Camera;
  const depthOf = new Map<number, number>();
  for (let j = 1; j < tracks.length; j++) {
    const pair = pairing(c0, t0, cams[j] as Camera, tracks[j] as Track, chosen, minV);
    const rel = relativePose(pair.x0, pair.x1, { threshold: 3 / c0.fx, seed: j });
    if (!rel || rel.inliers.length < 30)
      throw new Error(`Camera ${j + 1} and camera 1 do not see enough of the person at the same moments. Move the cameras so both see the whole body, and check the videos are in step.`);
    const poses: Pose[] = [{ R: identity3(), t: [0, 0, 0] }, rel];
    // Depths in camera 1 give this pair's scale; the first pair sets it for all.
    const ratios: number[] = [];
    const depths = new Map<number, number>();
    for (const i of rel.inliers) {
      const X = triangulateSights(poses, [
        { cam: 0, x: pair.x0[2 * i] as number, y: pair.x0[2 * i + 1] as number, w: 1 },
        { cam: 1, x: pair.x1[2 * i] as number, y: pair.x1[2 * i + 1] as number, w: 1 },
      ]);
      if (!X || X[2] <= 0) continue;
      const key = pair.keys[i] as number;
      depths.set(key, X[2]);
      const ref = depthOf.get(key);
      if (ref) ratios.push(ref / X[2]);
    }
    const s = j === 1 ? 1 : median(ratios);
    if (j === 1) for (const [k, d] of depths) depthOf.set(k, d);
    cams[j] = { ...(cams[j] as Camera), R: rel.R, t: scale(rel.t, Number.isFinite(s) ? s : 1) };
    options.onProgress?.((0.3 * j) / (tracks.length - 1));
  }

  // Settle roughly: triangulate the chosen frames, then fit each camera to them.
  const rounds = options.rounds ?? 3;
  for (let round = 0; round < rounds; round++) {
    const sub = chosen.filter((_, k) => k % Math.max(1, Math.floor(chosen.length / 150)) === 0);
    const slice = tracks.map((t) => {
      const image = new Float32Array(sub.length * N * 3);
      sub.forEach((f, k) => {
        image.set(t.image.subarray(f * N * 3, (f + 1) * N * 3), k * N * 3);
      });
      return { ...t, frames: sub.length, image };
    });
    const { points } = triangulate(cams, slice, { minVisibility: 0.5, maxError: round < 3 ? 60 : 20 });
    cams = cams.map((c, ci) => {
      const seen: Seen[] = [];
      const tr = slice[ci] as Track;
      for (let k = 0; k < sub.length; k++)
        for (let j = 0; j < N; j++) {
          const X = at(points, k, j);
          const o = (k * N + j) * 3;
          const vis = tr.image[o + 2] as number;
          if (!known(X) || !(vis >= 0.5)) continue;
          seen.push({ X, u: tr.image[o] as number, v: tr.image[o + 1] as number, w: vis });
        }
      return refineCamera(c, seen, { fixPose: ci === 0, iterations: 6, huber: 10 });
    });
    options.onProgress?.(0.3 + (0.2 * (round + 1)) / rounds);
  }
  // Then refine the cameras and the points together.
  {
    const sub = chosen.filter((_, k) => k % Math.max(1, Math.floor(chosen.length / 120)) === 0);
    const slice = tracks.map((t) => {
      const image = new Float32Array(sub.length * N * 3);
      sub.forEach((f, k) => {
        image.set(t.image.subarray(f * N * 3, (f + 1) * N * 3), k * N * 3);
      });
      return { ...t, frames: sub.length, image };
    });
    const { points } = triangulate(cams, slice, { minVisibility: 0.5, maxError: 20 });
    const index = new Map<number, number>();
    const P: number[] = [];
    const observations: Observation[] = [];
    for (let k = 0; k < sub.length; k++)
      for (let j = 0; j < N; j++) {
        const X = at(points, k, j);
        if (!known(X)) continue;
        const list: Observation[] = [];
        slice.forEach((tr, ci) => {
          const o = (k * N + j) * 3;
          const vis = tr.image[o + 2] as number;
          if (!(vis >= 0.5)) return;
          const q = project(cams[ci] as Camera, X);
          if (!q || Math.hypot(q[0] - (tr.image[o] as number), q[1] - (tr.image[o + 1] as number)) > 30) return;
          list.push({ cam: ci, point: P.length / 3, u: tr.image[o] as number, v: tr.image[o + 1] as number, w: vis });
        });
        if (list.length < 2) continue;
        index.set(k * N + j, P.length / 3);
        P.push(...X);
        observations.push(...list);
      }
    const adjusted = bundleAdjust(cams, Float64Array.from(P), observations, { iterations: 30, huber: 3 });
    cams = adjusted.cameras;
    options.onProgress?.(0.95);
  }
  const { points } = triangulate(cams, tracks, { minVisibility: 0.5 });
  const error = cams.map((c, ci) => {
    const seen: Seen[] = [];
    const tr = tracks[ci] as Track;
    for (let f = 0; f < frames; f++)
      for (let j = 0; j < N; j++) {
        const X = at(points, f, j);
        const o = (f * N + j) * 3;
        if (known(X) && (tr.image[o + 2] as number) >= 0.5) seen.push({ X, u: tr.image[o] as number, v: tr.image[o + 1] as number, w: 1 });
      }
    return reprojectionCost(c, seen, 1e9).rms;
  });
  return { cameras: cams, error, frames: chosen.length };
}

/* ---------------------------------------------------------- one camera -- */

/**
 * One camera: MediaPipe's body-model depth, in the camera's coordinates.
 * With `follow`, the person's place in the room is worked out from where they
 * are in the picture (a lens of `fov` degrees across); without, the hips stay
 * at the middle.
 */
export function fromOneCamera(track: Track, options: { follow?: boolean; fov?: number } = {}): Float32Array {
  const cam = cameraFor(track.name, track.width, track.height, options.fov ?? 65);
  const out = new Float32Array(track.frames * N * 3).fill(Number.NaN);
  for (let f = 0; f < track.frames; f++) {
    let t: Vec3 = [0, 0, 0];
    if (options.follow) {
      const A = new Float64Array(9);
      const b = new Float64Array(3);
      let used = 0;
      for (let j = 0; j < N; j++) {
        const W = at(track.world, f, j);
        const o = (f * N + j) * 3;
        const vis = track.image[o + 2] as number;
        if (!known(W) || !(vis >= 0.5)) continue;
        const [xn, yn] = normalise(cam, track.image[o] as number, track.image[o + 1] as number);
        // xn·(Z + tz) = X + tx  and  yn·(Z + tz) = Y + ty
        const rows: [number[], number][] = [
          [[-1, 0, xn], W[0] - xn * W[2]],
          [[0, -1, yn], W[1] - yn * W[2]],
        ];
        for (const [row, rhs] of rows)
          for (let i = 0; i < 3; i++) {
            b[i] = (b[i] as number) + vis * (row[i] as number) * rhs;
            for (let k = 0; k < 3; k++) A[i * 3 + k] = (A[i * 3 + k] as number) + vis * (row[i] as number) * (row[k] as number);
          }
        used++;
      }
      const sol = used >= 4 ? solve(A, b, 3) : null;
      if (sol && (sol[2] as number) > 0.2) t = [sol[0] as number, sol[1] as number, sol[2] as number];
      else if (used) continue;
    }
    for (let j = 0; j < N; j++) {
      const W = at(track.world, f, j);
      if (!known(W)) continue;
      out.set(add(W, t), (f * N + j) * 3);
    }
  }
  return out;
}

/* ------------------------------------------------------ level and scale -- */

/** X' = s·Q·X + b */
export interface Similarity {
  readonly Q: Mat3;
  readonly s: number;
  readonly b: Vec3;
}

export function applySimilarity(points: Float32Array, sim: Similarity): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const p: Vec3 = [points[i] as number, points[i + 1] as number, points[i + 2] as number];
    if (!known(p)) {
      out[i] = out[i + 1] = out[i + 2] = Number.NaN;
      continue;
    }
    out.set(add(scale(apply3(sim.Q, p), sim.s), sim.b), i);
  }
  return out;
}

/** The camera, unchanged in what it sees, after the world is moved by `sim`. */
export function moveCamera(c: Camera, sim: Similarity): Camera {
  const R = mul3(c.R, transpose3(sim.Q));
  return { ...c, R, t: sub(scale(c.t, sim.s), apply3(R, sim.b)) };
}

const mid = (p: Float32Array, f: number, a: number, b: number): Vec3 => scale(add(at(p, f, a), at(p, f, b)), 0.5);

/** Pairs of landmarks whose distance is the same from frame to frame (limbs, shoulders, hips). */
export const SEGMENTS: readonly (readonly [number, number])[] = [
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [11, 12],
  [23, 24],
];

/** Each segment's median length across the frames. */
export function segmentLengths(points: Float32Array, frames: number): number[] {
  return SEGMENTS.map(([a, b]) => {
    const l: number[] = [];
    for (let f = 0; f < frames; f++) {
      const p = at(points, f, a);
      const q = at(points, f, b);
      if (known(p) && known(q)) l.push(length(sub(p, q)));
    }
    return median(l);
  });
}

/** Typical limb lengths as a share of standing height (Winter, Biomechanics and Motor Control of Human Movement). */
const SHARE_OF_HEIGHT = [0.186, 0.146, 0.186, 0.146, 0.245, 0.246, 0.245, 0.246];

/** The person's standing height, from their limb lengths. */
export function heightFromLimbs(points: Float32Array, frames: number): number {
  const lengths = segmentLengths(points, frames);
  return median(SHARE_OF_HEIGHT.map((share, i) => (lengths[i] as number) / share));
}

/**
 * Stands the motion up: Y along the person's spine on average, the floor at
 * Y = 0 under their feet, the middle of their hips over the origin on average,
 * the camera at `toward` on the +Z side, and sizes from `size`: a number
 * (scale), or MediaPipe's metric estimates to match (`world` tracks).
 */
export function levelMotion(points: Float32Array, frames: number, options: { toward: Vec3; scale?: number; world?: readonly Track[]; height?: number }): Similarity {
  // Up: the median direction from the hips to the shoulders.
  const ups: Vec3[] = [];
  const centres: Vec3[] = [];
  for (let f = 0; f < frames; f++) {
    const hip = mid(points, f, 23, 24);
    const sh = mid(points, f, 11, 12);
    if (known(hip) && known(sh)) {
      ups.push(unit(sub(sh, hip)));
      centres.push(hip);
    }
  }
  if (!ups.length) throw new Error('No frame shows both the hips and the shoulders, so the floor cannot be found.');
  const up = unit([median(ups.map((u) => u[0])), median(ups.map((u) => u[1])), median(ups.map((u) => u[2]))]);
  const centre: Vec3 = [median(centres.map((c) => c[0])), median(centres.map((c) => c[1])), median(centres.map((c) => c[2]))];
  let toward = sub(options.toward, centre);
  toward = sub(toward, scale(up, dot(toward, up)));
  if (length(toward) < 1e-9) toward = Math.abs(up[2]) < 0.9 ? cross([1, 0, 0], up) : cross([0, 1, 0], up);
  const z = unit(toward);
  const x = cross(up, z);
  const Q: Mat3 = [...x, ...up, ...z];
  let s = options.scale ?? 1;
  if (options.world?.length) {
    const raw = segmentLengths(points, frames);
    const ref = SEGMENTS.map((_, k) => median(options.world?.flatMap((t) => segmentLengths(t.world, t.frames)[k] as number) ?? []));
    const ratio = median(ref.map((r, k) => r / (raw[k] as number)));
    if (Number.isFinite(ratio) && ratio > 0) s = ratio;
  }
  if (options.height && options.height > 0) {
    const h = heightFromLimbs(points, frames) * s;
    if (Number.isFinite(h) && h > 0) s *= options.height / h;
  }
  // Floor under the feet; hips over the origin.
  const turned = applySimilarity(points, { Q, s, b: [0, 0, 0] });
  const feet: number[] = [];
  for (let f = 0; f < frames; f++) for (const j of [27, 28, 29, 30, 31, 32]) feet.push(turned[(f * N + j) * 3 + 1] as number);
  const floor = percentile(feet, 2);
  const c = add(scale(apply3(Q, centre), s), [0, 0, 0]);
  return { Q, s, b: [-c[0], Number.isFinite(floor) ? -floor : -c[1], -c[2]] };
}

/* ------------------------------------------------- gaps and smoothing -- */

/** Fills gaps of up to `maxGap` frames by joining the known frames on either side with straight lines. */
export function fillGaps(points: Float32Array, frames: number, maxGap: number): Float32Array {
  const out = Float32Array.from(points);
  for (let j = 0; j < N; j++)
    for (let axis = 0; axis < 3; axis++) {
      const idx = (f: number) => (f * N + j) * 3 + axis;
      let last = -1;
      for (let f = 0; f < frames; f++) {
        if (!Number.isFinite(out[idx(f)] as number)) continue;
        if (last >= 0 && f - last > 1 && f - last - 1 <= maxGap) {
          const a = out[idx(last)] as number;
          const b = out[idx(f)] as number;
          for (let g = last + 1; g < f; g++) out[idx(g)] = a + ((b - a) * (g - last)) / (f - last);
        }
        last = f;
      }
    }
  return out;
}

interface Biquad {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

/** A Butterworth low-pass filter of even order as second-order sections. */
export function butterworth(cutoff: number, rate: number, order = 4): Biquad[] {
  const sections: Biquad[] = [];
  const w0 = (2 * Math.PI * cutoff) / rate;
  const cw = Math.cos(w0);
  for (let k = 0; k < order / 2; k++) {
    const q = 1 / (2 * Math.cos(((2 * k + 1) * Math.PI) / (2 * order)));
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    sections.push({ b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0 });
  }
  return sections;
}

function runSections(x: Float64Array, sections: readonly Biquad[]) {
  for (const s of sections) {
    const x0 = x[0] as number;
    // Start as if the signal had always been at its first value.
    let z2 = (s.b2 - s.a2) * x0;
    let z1 = (s.b1 + s.b2 - s.a1 - s.a2) * x0;
    for (let i = 0; i < x.length; i++) {
      const xi = x[i] as number;
      const y = s.b0 * xi + z1;
      z1 = s.b1 * xi - s.a1 * y + z2;
      z2 = s.b2 * xi - s.a2 * y;
      x[i] = y;
    }
  }
}

/** Filters forwards and backwards (no delay), with the ends extended by odd reflection. */
export function filtfilt(values: ArrayLike<number>, sections: readonly Biquad[]): Float64Array {
  const n = values.length;
  if (n < 2) return Float64Array.from(values);
  const pad = Math.min(n - 1, 3 * (2 * sections.length + 1));
  const x = new Float64Array(n + 2 * pad);
  const first = values[0] as number;
  const last = values[n - 1] as number;
  for (let i = 0; i < pad; i++) x[i] = 2 * first - (values[pad - i] as number);
  for (let i = 0; i < n; i++) x[pad + i] = values[i] as number;
  for (let i = 0; i < pad; i++) x[pad + n + i] = 2 * last - (values[n - 2 - i] as number);
  runSections(x, sections);
  x.reverse();
  runSections(x, sections);
  x.reverse();
  return x.slice(pad, pad + n);
}

/** Smooths each landmark's path with a zero-phase Butterworth low-pass filter, run by run of known frames. */
export function smooth(points: Float32Array, frames: number, rate: number, cutoff = 6, order = 4): Float32Array {
  const out = Float32Array.from(points);
  if (cutoff <= 0 || cutoff >= rate / 2) return out;
  const sections = butterworth(cutoff, rate, order);
  for (let j = 0; j < N; j++)
    for (let axis = 0; axis < 3; axis++) {
      const idx = (f: number) => (f * N + j) * 3 + axis;
      let start = -1;
      for (let f = 0; f <= frames; f++) {
        const ok = f < frames && Number.isFinite(out[idx(f)] as number);
        if (ok && start < 0) start = f;
        if (!ok && start >= 0) {
          const run = Array.from({ length: f - start }, (_, k) => out[idx(start + k)] as number);
          if (run.length > 3)
            filtfilt(run, sections).forEach((v, k) => {
              out[idx(start + k)] = v;
            });
          start = -1;
        }
      }
    }
  return out;
}

/* ------------------------------------------------------ centre of mass -- */

/**
 * Body segments with their share of body mass and where their centre lies
 * between the two ends (Winter): head, trunk, upper arms, forearms, hands,
 * thighs, shanks, feet.
 */
const MASS: readonly { from: (p: Float32Array, f: number) => Vec3; to: (p: Float32Array, f: number) => Vec3; mass: number; at: number }[] = (() => {
  const L = (i: number) => (p: Float32Array, f: number) => at(p, f, i);
  const M = (a: number, b: number) => (p: Float32Array, f: number) => mid(p, f, a, b);
  return [
    { from: M(11, 12), to: M(7, 8), mass: 0.081, at: 1 },
    { from: M(11, 12), to: M(23, 24), mass: 0.497, at: 0.5 },
    { from: L(11), to: L(13), mass: 0.028, at: 0.436 },
    { from: L(12), to: L(14), mass: 0.028, at: 0.436 },
    { from: L(13), to: L(15), mass: 0.016, at: 0.43 },
    { from: L(14), to: L(16), mass: 0.016, at: 0.43 },
    { from: L(15), to: M(17, 19), mass: 0.006, at: 0.506 },
    { from: L(16), to: M(18, 20), mass: 0.006, at: 0.506 },
    { from: L(23), to: L(25), mass: 0.1, at: 0.433 },
    { from: L(24), to: L(26), mass: 0.1, at: 0.433 },
    { from: L(25), to: L(27), mass: 0.0465, at: 0.433 },
    { from: L(26), to: L(28), mass: 0.0465, at: 0.433 },
    { from: L(29), to: L(31), mass: 0.0145, at: 0.5 },
    { from: L(30), to: L(32), mass: 0.0145, at: 0.5 },
  ];
})();

/** The whole body's centre of mass in each frame (NaN where a segment is unknown). */
export function centreOfMass(points: Float32Array, frames: number): Float32Array {
  const out = new Float32Array(frames * 3).fill(Number.NaN);
  for (let f = 0; f < frames; f++) {
    let sum: Vec3 = [0, 0, 0];
    let ok = true;
    for (const s of MASS) {
      const a = s.from(points, f);
      const b = s.to(points, f);
      if (!known(a) || !known(b)) {
        ok = false;
        break;
      }
      sum = add(sum, scale(add(a, scale(sub(b, a), s.at)), s.mass));
    }
    if (ok) out.set(sum, f * 3);
  }
  return out;
}

/* ----------------------------------------------------- calibration files -- */

/** Cameras from a FreeMoCap or Anipose calibration (TOML), in metres. */
export function readCalibration(data: Record<string, unknown>, units: 'auto' | 'mm' | 'm' = 'auto'): { cameras: Camera[]; units: 'mm' | 'm' } {
  const entries = Object.entries(data)
    .filter(([k, v]) => /^cam_?\d+$/i.test(k) && v && typeof v === 'object')
    .sort(([a], [b]) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));
  if (!entries.length) throw new Error('This calibration file has no [cam_0] sections, as FreeMoCap and Anipose write them.');
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : Number.NaN);
  const raw = entries.map(([key, value]) => {
    const c = value as Record<string, unknown>;
    const size = Array.isArray(c.size) ? c.size.map(num) : [];
    const m = Array.isArray(c.matrix) ? (c.matrix as unknown[]).flatMap((r) => (Array.isArray(r) ? r.map(num) : [])) : [];
    const rot = Array.isArray(c.rotation) ? c.rotation.map(num) : [];
    const tr = Array.isArray(c.translation) ? c.translation.map(num) : [];
    if (size.length < 2 || m.length !== 9 || rot.length !== 3 || tr.length !== 3 || [...size, ...m, ...rot, ...tr].some((v) => !Number.isFinite(v)))
      throw new Error(`The section [${key}] is missing its size, matrix, rotation or translation.`);
    const dist = Array.isArray(c.distortions) ? c.distortions.map(num).filter(Number.isFinite) : [];
    return { name: typeof c.name === 'string' ? c.name : key, size, m, rot: rot as Vec3, tr: tr as Vec3, dist };
  });
  const spread = median(raw.map((c) => length(c.tr)));
  const unitsUsed = units === 'auto' ? (spread > 50 ? 'mm' : 'm') : units;
  const k = unitsUsed === 'mm' ? 0.001 : 1;
  return {
    units: unitsUsed,
    cameras: raw.map((c) => ({
      name: c.name,
      width: c.size[0] as number,
      height: c.size[1] as number,
      fx: c.m[0] as number,
      fy: c.m[4] as number,
      cx: c.m[2] as number,
      cy: c.m[5] as number,
      dist: [0, 1, 2, 3, 4].map((i) => c.dist[i] ?? 0),
      R: rodrigues(c.rot),
      t: scale(c.tr, k),
    })),
  };
}

/** Cameras as a FreeMoCap / Anipose calibration file (TOML, millimetres). */
export function writeCalibration(cams: readonly Camera[], error?: number): string {
  const n = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(Number(v.toPrecision(12))));
  const list = (v: readonly number[]) => `[ ${v.map(n).join(', ')},]`;
  const out: string[] = [];
  cams.forEach((c, i) => {
    out.push(
      `[cam_${i}]`,
      `name = "${c.name.replace(/["\\]/g, '_')}"`,
      `size = [ ${Math.round(c.width)}, ${Math.round(c.height)},]`,
      `matrix = [ ${list([c.fx, 0, c.cx])}, ${list([0, c.fy, c.cy])}, ${list([0, 0, 1])},]`,
      `distortions = ${list([0, 1, 2, 3, 4].map((k) => c.dist[k] ?? 0))}`,
      `rotation = ${list(rotationVector(c.R))}`,
      `translation = ${list(scale(c.t, 1000))}`,
      '',
    );
  });
  out.push('[metadata]', 'adjusted = false', `error = ${Number.isFinite(error) ? n(error as number) : '0.0'}`, 'units = "mm"', 'made_by = "Benchtop Motion Capture"', '');
  return out.join('\n');
}

/* --------------------------------------------------------------- export -- */

/** A copy where unknown frames take the nearest known frame's value, per landmark. */
export function holdGaps(points: Float32Array, frames: number): Float32Array {
  const out = Float32Array.from(points);
  for (let j = 0; j < N; j++) {
    let last = -1;
    for (let f = 0; f < frames; f++) {
      const o = (f * N + j) * 3;
      if (Number.isFinite(out[o] as number)) {
        if (last < 0) for (let g = 0; g < f; g++) out.set(out.subarray(o, o + 3), (g * N + j) * 3);
        last = f;
      } else if (last >= 0) out.set(out.subarray((last * N + j) * 3, (last * N + j) * 3 + 3), o);
    }
  }
  return out;
}

const fixed = (v: number, digits: number) => (Number.isFinite(v) ? v.toFixed(digits) : '');

/** FreeMoCap-style table: frame, time, then each landmark's x, y and z in millimetres. */
export function toCsv(m: Motion, com?: Float32Array): string {
  const head = ['frame', 'time_s', ...LANDMARKS.flatMap((n) => [`${n}_x`, `${n}_y`, `${n}_z`]), ...(com ? ['com_x', 'com_y', 'com_z'] : [])];
  const rows = [head.join(',')];
  for (let f = 0; f < m.frames; f++) {
    const cells = [String(f), (f / m.fps).toFixed(4)];
    for (let i = 0; i < N * 3; i++) cells.push(fixed((m.points[f * N * 3 + i] as number) * 1000, 2));
    if (com) for (let i = 0; i < 3; i++) cells.push(fixed((com[f * 3 + i] as number) * 1000, 2));
    rows.push(cells.join(','));
  }
  return `${rows.join('\n')}\n`;
}

/** OpenSim's marker file (.trc), in millimetres with Y up. */
export function toTrc(m: Motion, fileName = 'motion.trc'): string {
  const rate = m.fps.toFixed(2);
  const lines = [
    `PathFileType\t4\t(X/Y/Z)\t${fileName}`,
    'DataRate\tCameraRate\tNumFrames\tNumMarkers\tUnits\tOrigDataRate\tOrigDataStartFrame\tOrigNumFrames',
    `${rate}\t${rate}\t${m.frames}\t${N}\tmm\t${rate}\t1\t${m.frames}`,
    ['Frame#', 'Time', ...LANDMARKS.flatMap((n) => [n, '', ''])].join('\t'),
    ['', '', ...LANDMARKS.flatMap((_, i) => [`X${i + 1}`, `Y${i + 1}`, `Z${i + 1}`])].join('\t'),
    '',
  ];
  for (let f = 0; f < m.frames; f++) {
    const cells = [String(f + 1), (f / m.fps).toFixed(5)];
    for (let i = 0; i < N * 3; i++) cells.push(fixed((m.points[f * N * 3 + i] as number) * 1000, 4));
    lines.push(cells.join('\t'));
  }
  return `${lines.join('\n')}\n`;
}

/** NumPy array file (.npy) of shape (frames, 33, 3), float64, millimetres, NaN where unknown, as FreeMoCap saves. */
export function toNpy(m: Motion): Uint8Array {
  let header = `{'descr': '<f8', 'fortran_order': False, 'shape': (${m.frames}, ${N}, 3), }`;
  const total = 10 + header.length + 1;
  header += ' '.repeat((64 - (total % 64)) % 64);
  header += '\n';
  const out = new Uint8Array(10 + header.length + m.frames * N * 3 * 8);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0]);
  new DataView(out.buffer).setUint16(8, header.length, true);
  for (let i = 0; i < header.length; i++) out[10 + i] = header.charCodeAt(i);
  const data = new DataView(out.buffer, 10 + header.length);
  for (let i = 0; i < m.frames * N * 3; i++) data.setFloat64(i * 8, (m.points[i] as number) * 1000, true);
  return out;
}

/* ------------------------------------------------------------------ BVH -- */

interface JointDef {
  readonly name: string;
  readonly parent: number;
  /** Where the joint is in a frame. */
  readonly at: (p: Float32Array, f: number) => Vec3;
  /** The direction of its child (or end) in the rest pose (person facing +Z, left along +X). */
  readonly rest: Vec3;
  /** The child's position, for the bone direction. */
  readonly child: (p: Float32Array, f: number) => Vec3;
  /** For joints set by two directions: the second, at rest and observed. */
  readonly second?: { readonly rest: Vec3; readonly observed: (p: Float32Array, f: number) => Vec3 };
  /** An end site's length, when the joint ends a chain. */
  readonly end?: boolean;
}

const L = (i: number) => (p: Float32Array, f: number) => at(p, f, i);
const M = (a: number, b: number) => (p: Float32Array, f: number) => mid(p, f, a, b);
const hips = M(23, 24);
const neck = M(11, 12);
const spine = (p: Float32Array, f: number) => scale(add(hips(p, f), neck(p, f)), 0.5);
const head = M(7, 8);
const FOOT: Vec3 = unit([0, -0.35, 1]);

export const SKELETON: readonly JointDef[] = [
  { name: 'Hips', parent: -1, at: hips, rest: [1, 0, 0], child: L(23), second: { rest: [0, 1, 0], observed: (p, f) => sub(neck(p, f), hips(p, f)) } },
  { name: 'Spine', parent: 0, at: spine, rest: [0, 1, 0], child: neck },
  { name: 'Neck', parent: 1, at: neck, rest: [1, 0, 0], child: L(11), second: { rest: [0, 1, 0], observed: (p, f) => sub(head(p, f), neck(p, f)) } },
  { name: 'Head', parent: 2, at: head, rest: [1, 0, 0], child: L(7), second: { rest: [0, 0, 1], observed: (p, f) => sub(at(p, f, 0), head(p, f)) }, end: true },
  { name: 'LeftArm', parent: 2, at: L(11), rest: [1, 0, 0], child: L(13) },
  { name: 'LeftForeArm', parent: 4, at: L(13), rest: [1, 0, 0], child: L(15) },
  { name: 'LeftHand', parent: 5, at: L(15), rest: [1, 0, 0], child: M(17, 19), second: { rest: [0, 0, 1], observed: (p, f) => sub(at(p, f, 19), at(p, f, 17)) }, end: true },
  { name: 'RightArm', parent: 2, at: L(12), rest: [-1, 0, 0], child: L(14) },
  { name: 'RightForeArm', parent: 7, at: L(14), rest: [-1, 0, 0], child: L(16) },
  { name: 'RightHand', parent: 8, at: L(16), rest: [-1, 0, 0], child: M(18, 20), second: { rest: [0, 0, 1], observed: (p, f) => sub(at(p, f, 20), at(p, f, 18)) }, end: true },
  { name: 'LeftUpLeg', parent: 0, at: L(23), rest: [0, -1, 0], child: L(25) },
  { name: 'LeftLeg', parent: 10, at: L(25), rest: [0, -1, 0], child: L(27) },
  { name: 'LeftFoot', parent: 11, at: L(27), rest: FOOT, child: L(31), end: true },
  { name: 'RightUpLeg', parent: 0, at: L(24), rest: [0, -1, 0], child: L(26) },
  { name: 'RightLeg', parent: 13, at: L(26), rest: [0, -1, 0], child: L(28) },
  { name: 'RightFoot', parent: 14, at: L(28), rest: FOOT, child: L(32), end: true },
];

/** Rotation matrix to BVH's Z, X, Y angles in degrees (M = Rz · Rx · Ry). */
export function eulerZXY(m: Mat3): Vec3 {
  const deg = 180 / Math.PI;
  const sx = Math.max(-1, Math.min(1, m[7] as number));
  const x = Math.asin(sx);
  if (Math.abs(sx) < 0.99999) return [Math.atan2(-(m[1] as number), m[4] as number) * deg, x * deg, Math.atan2(-(m[6] as number), m[8] as number) * deg];
  return [Math.atan2(m[3] as number, m[0] as number) * deg, x * deg, 0];
}

/** BVH's Z, X, Y angles in degrees to a rotation matrix. */
export function fromEulerZXY(z: number, x: number, y: number): Mat3 {
  const r = Math.PI / 180;
  return mul3(mul3(rodrigues([0, 0, z * r]), rodrigues([x * r, 0, 0])), rodrigues([0, y * r, 0]));
}

/**
 * Each joint's rotation in the world in each frame: two-direction joints
 * (hips, neck, head, hands) from their landmarks, the rest by the shortest
 * turn from their parent that points the bone at its child.
 */
export function jointRotations(points: Float32Array, frames: number): Mat3[][] {
  return Array.from({ length: frames }, (_, f) => {
    const g: Mat3[] = [];
    SKELETON.forEach((j, i) => {
      const parent = j.parent >= 0 ? (g[j.parent] as Mat3) : identity3();
      const bone = sub(j.child(points, f), j.at(points, f));
      if (!known(bone) || length(bone) < 1e-9) {
        g[i] = parent;
        return;
      }
      if (j.second) {
        const second = j.second.observed(points, f);
        g[i] = known(second) && length(cross(unit(bone), unit(second))) > 1e-3 ? triad(j.rest, j.second.rest, bone, second) : mul3(arc(apply3(parent, j.rest), bone), parent);
        return;
      }
      g[i] = mul3(arc(apply3(parent, j.rest), bone), parent);
    });
    return g;
  });
}

/** The motion as a BVH file: a 16-joint skeleton with the person's own bone lengths, in centimetres. */
export function toBvh(m: Motion): string {
  const units = 100;
  const pts = holdGaps(m.points, m.frames);
  const boneLength = (j: JointDef) => {
    const l: number[] = [];
    for (let f = 0; f < m.frames; f++) {
      const d = sub(j.child(pts, f), j.at(pts, f));
      if (known(d)) l.push(length(d));
    }
    return median(l) || 0.1;
  };
  // A child's offset: its distance from the parent along the parent's rest direction to it.
  const offsets = SKELETON.map((j) => {
    if (j.parent < 0) return [0, 0, 0] as Vec3;
    const parent = SKELETON[j.parent] as JointDef;
    const l: number[] = [];
    for (let f = 0; f < m.frames; f++) {
      const d = sub(j.at(pts, f), parent.at(pts, f));
      if (known(d)) l.push(length(d));
    }
    const len = median(l) || 0.1;
    // Children set by two directions sit where the rest pose puts them.
    if (j.name === 'LeftUpLeg') return [len, 0, 0] as Vec3;
    if (j.name === 'RightUpLeg') return [-len, 0, 0] as Vec3;
    if (j.name === 'Spine') return [0, len, 0] as Vec3;
    if (j.name === 'Head') return [0, len, 0] as Vec3;
    if (j.name === 'LeftArm') return [len, 0, 0] as Vec3;
    if (j.name === 'RightArm') return [-len, 0, 0] as Vec3;
    return scale(parent.rest, len);
  });
  const ends = SKELETON.map((j) => (j.end ? scale(j.name === 'Head' ? [0, 1, 0] : j.rest, j.name === 'Head' ? 0.18 : boneLength(j)) : null));
  const lines = ['HIERARCHY'];
  const n = (v: number) => (v * units).toFixed(4);
  const write = (i: number, depth: number) => {
    const j = SKELETON[i] as JointDef;
    const pad = '\t'.repeat(depth);
    const o = offsets[i] as Vec3;
    lines.push(`${pad}${j.parent < 0 ? 'ROOT' : 'JOINT'} ${j.name}`, `${pad}{`, `${pad}\tOFFSET ${n(o[0])} ${n(o[1])} ${n(o[2])}`);
    lines.push(j.parent < 0 ? `${pad}\tCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation` : `${pad}\tCHANNELS 3 Zrotation Xrotation Yrotation`);
    const children = SKELETON.map((c, k) => (c.parent === i ? k : -1)).filter((k) => k >= 0);
    for (const c of children) write(c, depth + 1);
    const end = ends[i];
    if (end) lines.push(`${pad}\tEnd Site`, `${pad}\t{`, `${pad}\t\tOFFSET ${n(end[0])} ${n(end[1])} ${n(end[2])}`, `${pad}\t}`);
    lines.push(`${pad}}`);
  };
  write(0, 0);
  lines.push('MOTION', `Frames: ${m.frames}`, `Frame Time: ${(1 / m.fps).toFixed(6)}`);
  const rotations = jointRotations(pts, m.frames);
  const order = depthFirst();
  for (let f = 0; f < m.frames; f++) {
    const g = rotations[f] as Mat3[];
    const values: string[] = [];
    const root = hips(pts, f);
    values.push(...(known(root) ? root : ([0, 0, 0] as Vec3)).map((v) => n(v)));
    for (const i of order) {
      const j = SKELETON[i] as JointDef;
      const local = j.parent < 0 ? (g[i] as Mat3) : mul3(transpose3(g[j.parent] as Mat3), g[i] as Mat3);
      values.push(...eulerZXY(local).map((v) => v.toFixed(4)));
    }
    lines.push(values.join(' '));
  }
  return `${lines.join('\n')}\n`;
}

/** Joints in the order the BVH hierarchy lists them. */
export function depthFirst(): number[] {
  const out: number[] = [];
  const visit = (i: number) => {
    out.push(i);
    SKELETON.forEach((c, k) => {
      if (c.parent === i) visit(k);
    });
  };
  visit(0);
  return out;
}

/* ------------------------------------------------------------------ GLB -- */

function sphereMesh(radius: number, rings = 8, segments = 12) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const th = (r / rings) * Math.PI;
    for (let s = 0; s <= segments; s++) {
      const ph = (s / segments) * Math.PI * 2;
      const n: Vec3 = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      nor.push(...n);
      pos.push(...scale(n, radius));
    }
  }
  for (let r = 0; r < rings; r++)
    for (let s = 0; s < segments; s++) {
      const a = r * (segments + 1) + s;
      const b = a + segments + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  return { pos, nor, idx };
}

function cylinderMesh(radius: number, segments = 10) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= segments; s++) {
    const ph = (s / segments) * Math.PI * 2;
    const n: Vec3 = [Math.cos(ph), 0, Math.sin(ph)];
    pos.push(n[0] * radius, 0, n[2] * radius, n[0] * radius, 1, n[2] * radius);
    nor.push(...n, ...n);
  }
  for (let s = 0; s < segments; s++) {
    const a = s * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  return { pos, nor, idx };
}

const quatOf = (m: Mat3): [number, number, number, number] => {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m as [number, number, number, number, number, number, number, number, number];
  const tr = m00 + m11 + m22;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = s / 4;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = s / 4;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = s / 4;
  }
  return [x, y, z, w];
};

/**
 * The motion as a glTF binary (.glb): a ball for every landmark and a rod for
 * every line of the body, animated, in metres; and the centre of mass when given.
 */
export function toGlb(m: Motion, com?: Float32Array): Uint8Array {
  const pts = holdGaps(m.points, m.frames);
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const addData = (array: Float32Array | Uint16Array, accessor: Record<string, unknown>, target?: number) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(padded);
    byteLength += padded.length;
    accessors.push({ bufferView: bufferViews.length - 1, ...accessor });
    return accessors.length - 1;
  };
  const meshOf = (g: { pos: number[]; nor: number[]; idx: number[] }, material: number) => {
    const pos = Float32Array.from(g.pos);
    const min = [0, 1, 2].map((k) => Math.min(...g.pos.filter((_, i) => i % 3 === k)));
    const max = [0, 1, 2].map((k) => Math.max(...g.pos.filter((_, i) => i % 3 === k)));
    const p = addData(pos, { componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max }, 34962);
    const nIdx = addData(Float32Array.from(g.nor), { componentType: 5126, count: g.nor.length / 3, type: 'VEC3' }, 34962);
    const i = addData(Uint16Array.from(g.idx), { componentType: 5123, count: g.idx.length, type: 'SCALAR' }, 34963);
    return { primitives: [{ attributes: { POSITION: p, NORMAL: nIdx }, indices: i, material }] };
  };
  const meshes = [meshOf(sphereMesh(0.025), 0), meshOf(cylinderMesh(0.01), 1), meshOf(sphereMesh(0.05), 2)];
  const times = Float32Array.from({ length: m.frames }, (_, f) => f / m.fps);
  const input = addData(times, { componentType: 5126, count: m.frames, type: 'SCALAR', min: [0], max: [times[m.frames - 1] ?? 0] });
  const rootChildren: number[] = [];
  const nodes: Record<string, unknown>[] = [{ name: 'Motion capture', children: rootChildren }];
  const samplers: Record<string, unknown>[] = [];
  const channels: Record<string, unknown>[] = [];
  const animate = (node: number, path: 'translation' | 'rotation' | 'scale', values: Float32Array) => {
    const output = addData(values, { componentType: 5126, count: m.frames, type: path === 'rotation' ? 'VEC4' : 'VEC3' });
    samplers.push({ input, output, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node, path } });
  };
  const child = (node: Record<string, unknown>) => {
    nodes.push(node);
    rootChildren.push(nodes.length - 1);
    return nodes.length - 1;
  };
  for (let j = 0; j < N; j++) {
    const ok = known(at(pts, 0, j));
    const node = child({ name: LANDMARKS[j], mesh: 0, ...(ok ? {} : { scale: [0, 0, 0] }) });
    if (!ok) continue;
    const tr = new Float32Array(m.frames * 3);
    for (let f = 0; f < m.frames; f++) tr.set(at(pts, f, j), f * 3);
    animate(node, 'translation', tr);
  }
  for (const [a, b] of BODY_LINES) {
    if (!known(at(pts, 0, a)) || !known(at(pts, 0, b))) continue;
    const node = child({ name: `${LANDMARKS[a]} to ${LANDMARKS[b]}`, mesh: 1 });
    const tr = new Float32Array(m.frames * 3);
    const rot = new Float32Array(m.frames * 4);
    const sc = new Float32Array(m.frames * 3);
    let prev: [number, number, number, number] = [0, 0, 0, 1];
    for (let f = 0; f < m.frames; f++) {
      const p = at(pts, f, a);
      const d = sub(at(pts, f, b), p);
      let q = quatOf(arc([0, 1, 0], d));
      if (q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
      prev = q;
      tr.set(p, f * 3);
      rot.set(q, f * 4);
      sc.set([1, length(d), 1], f * 3);
    }
    animate(node, 'translation', tr);
    animate(node, 'rotation', rot);
    animate(node, 'scale', sc);
  }
  if (com) {
    const filled = new Float32Array(m.frames * 3);
    let last: Vec3 = [0, 0, 0];
    for (let f = 0; f < m.frames; f++) {
      const c: Vec3 = [com[f * 3] as number, com[f * 3 + 1] as number, com[f * 3 + 2] as number];
      if (known(c)) last = c;
      filled.set(last, f * 3);
    }
    animate(child({ name: 'Centre of mass', mesh: 2 }), 'translation', filled);
  }
  const material = (name: string, colour: number[]) => ({ name, pbrMetallicRoughness: { baseColorFactor: colour, metallicFactor: 0, roughnessFactor: 0.7 } });
  const gltf = {
    asset: { version: '2.0', generator: 'Benchtop Motion Capture' },
    scene: 0,
    scenes: [{ name: 'Motion capture', nodes: [0] }],
    nodes,
    meshes,
    materials: [material('Landmarks', [0.85, 0.37, 0.05, 1]), material('Body', [0.0, 0.45, 0.7, 1]), material('Centre of mass', [0.8, 0.47, 0.65, 1])],
    animations: [{ name: 'Capture', samplers, channels }],
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPadded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20);
  jsonPadded.set(json);
  const total = 12 + 8 + jsonPadded.length + 8 + byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonPadded.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonPadded, 20);
  let o = 20 + jsonPadded.length;
  view.setUint32(o, byteLength, true);
  view.setUint32(o + 4, 0x004e4942, true);
  o += 8;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
