import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import {
  applySimilarity,
  BODY_LINES,
  butterworth,
  type Camera,
  calibrateFromPerson,
  cameraCentre,
  centreOfMass,
  depthFirst,
  eulerZXY,
  fillGaps,
  filtfilt,
  fromEulerZXY,
  fromOneCamera,
  heightFromLimbs,
  identity3,
  LANDMARKS,
  levelMotion,
  type Mat3,
  moveCamera,
  mul3,
  N,
  normalise,
  project,
  readCalibration,
  rodrigues,
  rotationVector,
  SKELETON,
  smooth,
  svd3,
  symmetricEigen,
  type Track,
  toBvh,
  toCsv,
  toGlb,
  toNpy,
  toTrc,
  transpose3,
  triangulate,
  type Vec3,
  writeCalibration,
} from '../../src/lib/mocap';

/* A made-up person walking in a small circle and swinging their arms and legs. */

const REST: Record<number, Vec3> = {
  0: [0, 1.62, 0.1],
  1: [0.02, 1.66, 0.08],
  2: [0.035, 1.66, 0.08],
  3: [0.05, 1.66, 0.07],
  4: [-0.02, 1.66, 0.08],
  5: [-0.035, 1.66, 0.08],
  6: [-0.05, 1.66, 0.07],
  7: [0.075, 1.63, 0],
  8: [-0.075, 1.63, 0],
  9: [0.025, 1.57, 0.09],
  10: [-0.025, 1.57, 0.09],
  11: [0.18, 1.45, 0],
  12: [-0.18, 1.45, 0],
  13: [0.21, 1.17, 0],
  14: [-0.21, 1.17, 0],
  15: [0.22, 0.92, 0.04],
  16: [-0.22, 0.92, 0.04],
  17: [0.24, 0.85, 0.02],
  18: [-0.24, 0.85, 0.02],
  19: [0.21, 0.84, 0.08],
  20: [-0.21, 0.84, 0.08],
  21: [0.19, 0.88, 0.08],
  22: [-0.19, 0.88, 0.08],
  23: [0.1, 0.95, 0],
  24: [-0.1, 0.95, 0],
  25: [0.11, 0.52, 0.02],
  26: [-0.11, 0.52, 0.02],
  27: [0.11, 0.09, 0],
  28: [-0.11, 0.09, 0],
  29: [0.11, 0.04, -0.06],
  30: [-0.11, 0.04, -0.06],
  31: [0.12, 0.02, 0.14],
  32: [-0.12, 0.02, 0.14],
};

const turnAbout = (p: Vec3, pivot: Vec3, R: Mat3): Vec3 => {
  const d: Vec3 = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
  const r = [R[0] * d[0] + R[1] * d[1] + R[2] * d[2], R[3] * d[0] + R[4] * d[1] + R[5] * d[2], R[6] * d[0] + R[7] * d[1] + R[8] * d[2]] as number[];
  return [(r[0] as number) + pivot[0], (r[1] as number) + pivot[1], (r[2] as number) + pivot[2]];
};

function person(frames: number, fps: number): Float32Array {
  const out = new Float32Array(frames * N * 3);
  for (let f = 0; f < frames; f++) {
    const t = f / fps;
    const swing = Math.sin(2 * Math.PI * 1.1 * t);
    const yaw = 0.6 * Math.sin(2 * Math.PI * 0.15 * t);
    const where: Vec3 = [0.4 * Math.sin(2 * Math.PI * 0.1 * t), 0.02 * Math.abs(swing), 0.3 * Math.cos(2 * Math.PI * 0.1 * t)];
    for (let j = 0; j < N; j++) {
      let p = REST[j] as Vec3;
      const left = [11, 13, 15, 17, 19, 21].includes(j);
      const right = [12, 14, 16, 18, 20, 22].includes(j);
      if ((left || right) && j > 12) p = turnAbout(p, REST[left ? 11 : 12] as Vec3, rodrigues([(left ? 0.6 : -0.6) * swing, 0, (left ? 0.3 : -0.3) * (1 + swing) * 0.5]));
      const leftLeg = [25, 27, 29, 31].includes(j);
      const rightLeg = [26, 28, 30, 32].includes(j);
      if (leftLeg || rightLeg) p = turnAbout(p, REST[leftLeg ? 23 : 24] as Vec3, rodrigues([(leftLeg ? -0.45 : 0.45) * swing, 0, 0]));
      p = turnAbout(p, [0, 0, 0], rodrigues([0, yaw, 0]));
      out.set([p[0] + where[0], p[1] + where[1], p[2] + where[2]], (f * N + j) * 3);
    }
  }
  return out;
}

function lookAt(name: string, centre: Vec3, target: Vec3, f = 900): Camera {
  const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const unit3 = (a: Vec3): Vec3 => {
    const l = Math.hypot(...a);
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const forward = unit3(sub3(target, centre));
  const right = unit3(cross3(forward, [0, 1, 0]));
  const down = cross3(forward, right);
  const R: Mat3 = [...right, ...down, ...forward];
  const t: Vec3 = [
    -(R[0] * centre[0] + R[1] * centre[1] + R[2] * centre[2]),
    -(R[3] * centre[0] + R[4] * centre[1] + R[5] * centre[2]),
    -(R[6] * centre[0] + R[7] * centre[1] + R[8] * centre[2]),
  ] as Vec3;
  return { name, width: 1280, height: 720, fx: f, fy: f, cx: 640, cy: 360, dist: [0, 0, 0, 0, 0], R, t };
}

function gaussian(seed: number) {
  let s = seed;
  const u = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

function film(points: Float32Array, frames: number, cam: Camera, noise: number, seed: number): Track {
  const g = gaussian(seed);
  const image = new Float32Array(frames * N * 3).fill(Number.NaN);
  const world = new Float32Array(frames * N * 3).fill(Number.NaN);
  for (let f = 0; f < frames; f++) {
    const o = f * N * 3;
    const hip: Vec3 = [0, 1, 2].map((k) => ((points[o + 23 * 3 + k] as number) + (points[o + 24 * 3 + k] as number)) / 2) as Vec3;
    for (let j = 0; j < N; j++) {
      const X: Vec3 = [points[o + j * 3] as number, points[o + j * 3 + 1] as number, points[o + j * 3 + 2] as number];
      const q = project(cam, X);
      if (!q) continue;
      image.set([q[0] + g() * noise, q[1] + g() * noise, 0.95], o + j * 3);
      const d: Vec3 = [X[0] - hip[0], X[1] - hip[1], X[2] - hip[2]];
      world.set([cam.R[0] * d[0] + cam.R[1] * d[1] + cam.R[2] * d[2], cam.R[3] * d[0] + cam.R[4] * d[1] + cam.R[5] * d[2], cam.R[6] * d[0] + cam.R[7] * d[1] + cam.R[8] * d[2]], o + j * 3);
    }
  }
  return { name: cam.name, width: cam.width, height: cam.height, frames, image, world };
}

const FPS = 30;
const FRAMES = 240;
const TRUTH = person(FRAMES, FPS);
const target: Vec3 = [0, 0.9, 0];
const ring = (deg: number, r = 3.5): Vec3 => [r * Math.sin((deg * Math.PI) / 180), 1.3, r * Math.cos((deg * Math.PI) / 180)];
const CAMS = [lookAt('front', ring(0), target), lookAt('left', ring(70), target), lookAt('right', ring(-60), target)];

describe('linear algebra', () => {
  it('turns rotation vectors into matrices and back', () => {
    for (const r of [
      [0.1, -0.2, 0.3],
      [0, 3, 0],
      [Math.PI, 0, 0],
      [1e-14, 0, 0],
    ] as Vec3[]) {
      const back = rodrigues(rotationVector(rodrigues(r)));
      const R = rodrigues(r);
      for (let i = 0; i < 9; i++) expect(back[i]).toBeCloseTo(R[i] as number, 9);
    }
  });

  it('finds eigenvalues and singular values', () => {
    const { values, vectors } = symmetricEigen([4, 1, 0, 1, 3, 0, 0, 0, 1], 3);
    expect(values[0]).toBeCloseTo(1, 10);
    expect(values[1]).toBeCloseTo((7 - Math.sqrt(5)) / 2, 10);
    expect(values[2]).toBeCloseTo((7 + Math.sqrt(5)) / 2, 10);
    expect(Math.abs(vectors[6] as number)).toBeCloseTo(1, 10);
    const m: Mat3 = [2, -1, 0.5, 0.3, 1.5, -2, 1, 0, 0.7];
    const { U, s, V } = svd3(m);
    const back = mul3(mul3(U, [s[0], 0, 0, 0, s[1], 0, 0, 0, s[2]]), transpose3(V));
    for (let i = 0; i < 9; i++) expect(back[i]).toBeCloseTo(m[i] as number, 9);
    expect(s[0]).toBeGreaterThanOrEqual(s[1]);
  });

  it('goes to BVH angles and back', () => {
    for (const [z, x, y] of [
      [10, 20, 30],
      [-170, 45, 80],
      [0, -89, 12],
    ]) {
      const m = fromEulerZXY(z as number, x as number, y as number);
      const [a, b, c] = eulerZXY(m);
      const again = fromEulerZXY(a, b, c);
      for (let i = 0; i < 9; i++) expect(again[i]).toBeCloseTo(m[i] as number, 9);
    }
  });
});

describe('cameras', () => {
  it('projects and triangulates exactly without noise', () => {
    const tracks = CAMS.map((c, i) => film(TRUTH, 10, c, 0, i + 1));
    const { points, error } = triangulate(CAMS, tracks);
    for (let i = 0; i < 10 * N * 3; i++) expect(points[i]).toBeCloseTo(TRUTH[i] as number, 4);
    expect(Math.max(...Array.from(error))).toBeLessThan(0.01);
  });

  it('undoes lens distortion', () => {
    const cam: Camera = { ...(CAMS[0] as Camera), dist: [-0.2, 0.05, 0.001, -0.001, 0] };
    const X: Vec3 = [0.5, 1.2, 0.3];
    const q = project(cam, X);
    expect(q).not.toBeNull();
    const [x, y] = normalise(cam, ...(q as [number, number]));
    const c = [
      cam.R[0] * X[0] + cam.R[1] * X[1] + cam.R[2] * X[2] + cam.t[0],
      cam.R[3] * X[0] + cam.R[4] * X[1] + cam.R[5] * X[2] + cam.t[1],
      cam.R[6] * X[0] + cam.R[7] * X[1] + cam.R[8] * X[2] + cam.t[2],
    ] as Vec3;
    expect(x).toBeCloseTo(c[0] / c[2], 8);
    expect(y).toBeCloseTo(c[1] / c[2], 8);
  });

  it('leaves out a camera that disagrees', () => {
    const tracks = CAMS.map((c, i) => film(TRUTH, 5, c, 0, i + 1));
    const bad = tracks[2] as Track;
    for (let f = 0; f < 5; f++) bad.image[(f * N + 15) * 3] = (bad.image[(f * N + 15) * 3] as number) + 200;
    const { points } = triangulate(CAMS, tracks);
    for (let f = 0; f < 5; f++) for (let k = 0; k < 3; k++) expect(points[(f * N + 15) * 3 + k]).toBeCloseTo(TRUTH[(f * N + 15) * 3 + k] as number, 3);
  });

  it('works out where three cameras are from the person moving', () => {
    const tracks = CAMS.map((c, i) => film(TRUTH, FRAMES, c, 0.6, i + 7));
    const report = calibrateFromPerson(tracks, { fov: 65 });
    expect(Math.max(...report.error)).toBeLessThan(1.5);
    for (const c of report.cameras) expect(Math.abs(c.fx - 900) / 900).toBeLessThan(0.05);
    const { points } = triangulate(report.cameras, tracks);
    const sim = levelMotion(points, FRAMES, { toward: cameraCentre(report.cameras[0] as Camera), world: tracks });
    const placed = report.cameras.map((c) => cameraCentre(moveCamera(c, sim)));
    const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const truthCentres = CAMS.map(cameraCentre);
    // Distances between cameras come out within 3 % of the truth.
    for (const [a, b] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const)
      expect(Math.abs(dist(placed[a] as Vec3, placed[b] as Vec3) - dist(truthCentres[a] as Vec3, truthCentres[b] as Vec3)) / dist(truthCentres[a] as Vec3, truthCentres[b] as Vec3)).toBeLessThan(0.03);
    // The cameras stand 1.3 m above the floor; the first is on the +Z side.
    for (const c of placed) expect(c[1]).toBeGreaterThan(1.15);
    for (const c of placed) expect(c[1]).toBeLessThan(1.45);
    expect((placed[0] as Vec3)[2]).toBeGreaterThan(3);
    // The motion matches the truth stood up the same way, to within 2 cm.
    const level = applySimilarity(points, sim);
    const truthLevel = applySimilarity(TRUTH, levelMotion(TRUTH, FRAMES, { toward: truthCentres[0] as Vec3 }));
    let sq = 0;
    let n = 0;
    for (let i = 0; i < level.length; i++)
      if (Number.isFinite(level[i] as number)) {
        sq += ((level[i] as number) - (truthLevel[i] as number)) ** 2;
        n++;
      }
    expect(Math.sqrt(sq / (n / 3))).toBeLessThan(0.02);
  });

  it('places the person from one camera', () => {
    const cam = lookAt('only', [0, 1.0, 3], [0, 1.0, 0], 1280 / 2 / Math.tan((65 * Math.PI) / 360));
    const track = film(TRUTH, 30, cam, 0, 3);
    const out = fromOneCamera(track, { follow: true, fov: 65 });
    // In the camera's own coordinates: the truth moved into the camera's frame.
    for (const f of [0, 15, 29])
      for (const j of [0, 15, 27]) {
        const X = [0, 1, 2].map((k) => TRUTH[(f * N + j) * 3 + k] as number) as Vec3;
        const c = [0, 1, 2].map((r) => (cam.R[r * 3] as number) * X[0] + (cam.R[r * 3 + 1] as number) * X[1] + (cam.R[r * 3 + 2] as number) * X[2] + cam.t[r]);
        for (let k = 0; k < 3; k++) expect(Math.abs((out[(f * N + j) * 3 + k] as number) - (c[k] as number))).toBeLessThan(0.01);
      }
    // Without following, the hips stay at the middle.
    const still = fromOneCamera(track, { follow: false });
    expect(Math.abs(((still[23 * 3] as number) + (still[24 * 3] as number)) / 2)).toBeLessThan(1e-6);
  });
});

describe('level, smooth and fill', () => {
  it('stands the person on the floor at their height', () => {
    const sim = levelMotion(TRUTH, FRAMES, { toward: [0, 1.3, 3.5], height: 1.8 });
    const level = applySimilarity(TRUTH, sim);
    let low = Number.POSITIVE_INFINITY;
    for (let f = 0; f < FRAMES; f++) for (const j of [29, 30, 31, 32]) low = Math.min(low, level[(f * N + j) * 3 + 1] as number);
    expect(Math.abs(low)).toBeLessThan(0.03);
    expect(heightFromLimbs(level, FRAMES)).toBeCloseTo(1.8, 2);
  });

  it('smooths without delay and keeps slow movement', () => {
    const rate = 60;
    const slow = Array.from({ length: 300 }, (_, i) => Math.sin((2 * Math.PI * 1 * i) / rate));
    const noisy = slow.map((v, i) => v + 0.3 * Math.sin((2 * Math.PI * 20 * i) / rate));
    const out = filtfilt(noisy, butterworth(6, rate, 4));
    for (let i = 30; i < 270; i++) expect(Math.abs((out[i] as number) - (slow[i] as number))).toBeLessThan(0.02);
    const flat = filtfilt(new Array(50).fill(3), butterworth(6, rate));
    for (const v of flat) expect(v).toBeCloseTo(3, 9);
  });

  it('fills short gaps and leaves long ones', () => {
    const p = Float32Array.from(TRUTH.subarray(0, 20 * N * 3));
    for (let f = 5; f < 8; f++) p.fill(Number.NaN, f * N * 3, (f + 1) * N * 3);
    for (let f = 10; f < 19; f++) p.fill(Number.NaN, f * N * 3, (f + 1) * N * 3);
    const out = fillGaps(p, 20, 4);
    expect(Number.isFinite(out[6 * N * 3] as number)).toBe(true);
    expect(Number.isFinite(out[12 * N * 3] as number)).toBe(false);
    const s = smooth(out, 20, 30);
    expect(Number.isFinite(s[0] as number)).toBe(true);
    expect(Number.isFinite(s[12 * N * 3] as number)).toBe(false);
  });

  it('finds the centre of mass near the hips', () => {
    const com = centreOfMass(TRUTH, 1);
    expect(com[1]).toBeGreaterThan(0.85);
    expect(com[1]).toBeLessThan(1.15);
  });
});

describe('files', () => {
  const motion = { fps: FPS, frames: 12, points: TRUTH.slice(0, 12 * N * 3) };

  it('reads and writes FreeMoCap calibration files in millimetres', () => {
    const text = writeCalibration(CAMS, 0.8);
    const back = readCalibration(parse(text) as Record<string, unknown>);
    expect(back.units).toBe('mm');
    expect(back.cameras).toHaveLength(3);
    back.cameras.forEach((c, i) => {
      const truth = CAMS[i] as Camera;
      expect(c.fx).toBeCloseTo(900, 6);
      for (let k = 0; k < 3; k++) expect(c.t[k]).toBeCloseTo(truth.t[k], 6);
      for (let k = 0; k < 9; k++) expect(c.R[k]).toBeCloseTo(truth.R[k] as number, 6);
    });
    expect(() => readCalibration({ metadata: {} })).toThrow(/cam_0/);
  });

  it('writes BVH whose skeleton points where the landmarks do', () => {
    const bvh = toBvh(motion);
    expect(bvh.startsWith('HIERARCHY\nROOT Hips')).toBe(true);
    expect(bvh).toContain('Frames: 12');
    // Read it back and pose the skeleton.
    const offsets: Vec3[] = [];
    for (const m of bvh.matchAll(/^\t*(ROOT|JOINT) \w+\n\t*\{\n\t*OFFSET ([-\d. ]+)/gm)) offsets.push((m[2] as string).split(' ').map(Number) as Vec3);
    expect(offsets).toHaveLength(SKELETON.length);
    const order = depthFirst();
    const frameLines = bvh.trim().split('\n').slice(-12);
    const values = (frameLines[5] as string).split(' ').map(Number);
    const local: Mat3[] = [];
    let k = 3;
    for (const i of order) {
      local[i] = fromEulerZXY(values[k] as number, values[k + 1] as number, values[k + 2] as number);
      k += 3;
    }
    const world: Mat3[] = [];
    const pos: Vec3[] = [];
    order.forEach((i) => {
      const j = SKELETON[i] as (typeof SKELETON)[number];
      const offset = offsets[order.indexOf(i)] as Vec3;
      if (j.parent < 0) {
        world[i] = local[i] as Mat3;
        pos[i] = [(values[0] as number) + offset[0], (values[1] as number) + offset[1], (values[2] as number) + offset[2]];
        return;
      }
      const g = world[j.parent] as Mat3;
      world[i] = mul3(g, local[i] as Mat3);
      const o = [0, 1, 2].map((r) => (g[r * 3] as number) * offset[0] + (g[r * 3 + 1] as number) * offset[1] + (g[r * 3 + 2] as number) * offset[2]);
      const p = pos[j.parent] as Vec3;
      pos[i] = [p[0] + (o[0] as number), p[1] + (o[1] as number), p[2] + (o[2] as number)];
    });
    const lm = (j: number): Vec3 => [0, 1, 2].map((a) => (TRUTH[(5 * N + j) * 3 + a] as number) * 100) as Vec3;
    const dir = (a: Vec3, b: Vec3) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(...d);
      return d.map((v) => v / l);
    };
    const name = (n: string) => SKELETON.findIndex((j) => j.name === n);
    for (const [from, to, a, b] of [
      ['LeftArm', 'LeftForeArm', 11, 13],
      ['LeftForeArm', 'LeftHand', 13, 15],
      ['RightUpLeg', 'RightLeg', 24, 26],
      ['RightLeg', 'RightFoot', 26, 28],
    ] as const) {
      const got = dir(pos[name(from)] as Vec3, pos[name(to)] as Vec3);
      const want = dir(lm(a), lm(b));
      expect(got[0] * (want[0] as number) + (got[1] as number) * (want[1] as number) + (got[2] as number) * (want[2] as number)).toBeGreaterThan(0.9999);
    }
    // The shoulders and hips land on their landmarks.
    for (const [joint, landmark] of [
      ['LeftArm', 11],
      ['RightUpLeg', 24],
    ] as const)
      for (let a = 0; a < 3; a++) expect((pos[name(joint)] as Vec3)[a]).toBeCloseTo(lm(landmark)[a], 0);
  });

  it('writes CSV, TRC and NPY as FreeMoCap and OpenSim read them', () => {
    const csv = toCsv(motion).split('\n');
    expect(csv[0]?.split(',')).toHaveLength(2 + N * 3);
    expect(csv[0]?.startsWith('frame,time_s,nose_x,nose_y,nose_z')).toBe(true);
    expect(Number(csv[1]?.split(',')[2])).toBeCloseTo((TRUTH[0] as number) * 1000, 1);
    const trc = toTrc(motion, 'walk.trc').split('\n');
    expect(trc[2]).toBe(`30.00\t30.00\t12\t${N}\tmm\t30.00\t1\t12`);
    expect(trc[3]?.split('\t')).toHaveLength(2 + N * 3);
    expect(trc[5]).toBe('');
    expect(trc[6]?.startsWith('1\t0.00000\t')).toBe(true);
    const npy = toNpy(motion);
    const headerLength = new DataView(npy.buffer).getUint16(8, true);
    expect((10 + headerLength) % 64).toBe(0);
    const header = new TextDecoder().decode(npy.subarray(10, 10 + headerLength));
    expect(header).toContain(`'shape': (12, ${N}, 3)`);
    expect(new DataView(npy.buffer, 10 + headerLength).getFloat64(8, true)).toBeCloseTo((TRUTH[1] as number) * 1000, 3);
    expect(npy.length).toBe(10 + headerLength + 12 * N * 3 * 8);
  });

  it('writes an animated glTF binary', () => {
    const glb = toGlb(motion, centreOfMass(motion.points, motion.frames));
    const view = new DataView(glb.buffer);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    expect(view.getUint32(8, true)).toBe(glb.length);
    const jsonLength = view.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
    expect(gltf.nodes).toHaveLength(1 + N + BODY_LINES.length + 1);
    expect(gltf.animations[0].channels).toHaveLength(N + BODY_LINES.length * 3 + 1);
    const binLength = view.getUint32(20 + jsonLength, true);
    expect(binLength).toBe(gltf.buffers[0].byteLength);
    for (const a of gltf.accessors) {
      const bv = gltf.bufferViews[a.bufferView];
      const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type as 'SCALAR'] * (a.componentType === 5123 ? 2 : 4);
      expect(bv.byteLength).toBe(a.count * size);
      expect(bv.byteOffset % 4).toBe(0);
    }
    expect(LANDMARKS).toHaveLength(N);
  });

  it('keeps an identity camera where it is', () => {
    const sim = { Q: identity3(), s: 1, b: [0, 0, 0] as Vec3 };
    const c = moveCamera(CAMS[1] as Camera, sim);
    expect(cameraCentre(c)[0]).toBeCloseTo(cameraCentre(CAMS[1] as Camera)[0], 9);
  });
});
