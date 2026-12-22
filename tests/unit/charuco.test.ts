import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { type BoardPose, type BoardSpec, boardCorners, boardProblem, DEFAULT_BOARD, type Detection, type LensFit, rigFromBoard, robustPose } from '../../src/lib/charuco';
import { boardTools, type CV, findCorners, fitLens } from '../../src/lib/charuco-cv';
import * as mc from '../../src/lib/mocap';

const deg = Math.PI / 180;
const rotX = (a: number): mc.Mat3 => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotY = (a: number): mc.Mat3 => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];

/** A seeded random number from 0 to 1. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Two cameras 0.6 m apart, the second turned 35° towards the first's view, both 1280 × 720 with a 70° lens. */
function rig(): mc.Camera[] {
  const lens = (name: string) => mc.cameraFor(name, 1280, 720, 70);
  return [lens('left'), { ...lens('right'), R: rotY(-35 * deg), t: [0.6, 0.05, 0.25] }];
}

/** Board poses in the first camera's frame, held 0.65 to 0.95 m away (filling a quarter of the picture or more) and turned this way and that. */
function boardPoses(count: number, seed = 3): BoardPose[] {
  const rnd = random(seed);
  return Array.from({ length: count }, () => ({
    R: mc.mul3(rotY((rnd() - 0.5) * 70 * deg + 12 * deg), rotX((rnd() - 0.5) * 70 * deg)),
    t: [-0.3 + (rnd() - 0.5) * 0.15, -0.1 + (rnd() - 0.5) * 0.08, 0.65 + rnd() * 0.3] as mc.Vec3,
  }));
}

const inCamera = (cam: mc.Camera, pose: BoardPose): BoardPose => ({ R: mc.mul3(cam.R, pose.R), t: mc.add(mc.apply3(cam.R, pose.t), cam.t) });
const angle = (a: mc.Mat3, b: mc.Mat3) => mc.length(mc.rotationVector(mc.mul3(a, mc.transpose3(b))));

describe('ChArUco boards', () => {
  it('lists the inner corners in OpenCV’s order and checks the board', () => {
    const c = boardCorners(DEFAULT_BOARD);
    expect(c).toHaveLength(24);
    expect(c[0]?.map((v) => +v.toFixed(4))).toEqual([0.035, 0.035, 0]);
    expect(c[5]?.map((v) => +v.toFixed(4))).toEqual([0.21, 0.035, 0]);
    expect(c[23]?.map((v) => +v.toFixed(4))).toEqual([0.21, 0.14, 0]);
    expect(boardProblem(DEFAULT_BOARD)).toBe(null);
    expect(boardProblem({ ...DEFAULT_BOARD, marker: 0.05 })).toMatch(/smaller/);
    expect(boardProblem({ ...DEFAULT_BOARD, columns: 12, rows: 10, dictionary: 'DICT_4X4_50' })).toMatch(/60 markers/);
  });

  it('combines noisy relative poses, ignoring the odd bad one', () => {
    const truth: BoardPose = { R: rotY(30 * deg), t: [0.5, 0, 0.1] };
    const rnd = random(9);
    const samples = Array.from({ length: 21 }, (_, k): BoardPose => {
      if (k === 4) return { R: rotY(80 * deg), t: [2, 2, 2] };
      return {
        R: mc.mul3(mc.rodrigues([(rnd() - 0.5) * 0.004, (rnd() - 0.5) * 0.004, (rnd() - 0.5) * 0.004]), truth.R),
        t: mc.add(truth.t, [(rnd() - 0.5) * 0.004, (rnd() - 0.5) * 0.004, (rnd() - 0.5) * 0.004]),
      };
    });
    const got = robustPose(samples);
    expect(angle(got.R, truth.R)).toBeLessThan(0.3 * deg);
    expect(mc.length(mc.sub(got.t, truth.t))).toBeLessThan(0.003);
  });

  it('puts cameras together from the board seen at the same moments, in metres', () => {
    const cams = rig();
    const corners = boardCorners(DEFAULT_BOARD);
    const rnd = random(5);
    const poses = boardPoses(30);
    const detections: Detection[][] = cams.map(() => []);
    const fits: LensFit[] = cams.map((cam, c) => {
      const map = new Map<number, BoardPose>();
      poses.forEach((pose, f) => {
        const p = inCamera(cam, pose);
        // The board's pose as solvePnP would give it: a little off.
        map.set(f, {
          R: mc.mul3(mc.rodrigues([(rnd() - 0.5) * 0.01, (rnd() - 0.5) * 0.01, (rnd() - 0.5) * 0.01]), p.R),
          t: mc.add(p.t, [(rnd() - 0.5) * 0.006, (rnd() - 0.5) * 0.006, (rnd() - 0.5) * 0.01]),
        });
        const ids: number[] = [];
        const points: number[] = [];
        corners.forEach((P, id) => {
          const q = mc.project(cam, mc.add(mc.apply3(pose.R, P), pose.t));
          if (!q || q[0] < 0 || q[1] < 0 || q[0] > 1280 || q[1] > 720) return;
          ids.push(id);
          points.push(q[0] + (rnd() - 0.5) * 0.6, q[1] + (rnd() - 0.5) * 0.6);
        });
        (detections[c] as Detection[]).push({ frame: f, ids: Int32Array.from(ids), points: Float32Array.from(points) });
      });
      return { camera: { ...cam, R: mc.identity3(), t: [0, 0, 0] }, rms: 0.2, views: 30, span: 0.3, poses: map };
    });
    const report = rigFromBoard(DEFAULT_BOARD, fits, detections, 30);
    const right = report.cameras[1] as mc.Camera;
    expect(angle(right.R, (cams[1] as mc.Camera).R)).toBeLessThan(0.2 * deg);
    expect(mc.length(mc.sub(mc.cameraCentre(right), mc.cameraCentre(cams[1] as mc.Camera)))).toBeLessThan(0.005);
    expect(report.error.every((e) => e < 0.5)).toBe(true);
    expect(report.seen).toEqual([30, 30]);
    expect(report.shared[0]?.[1]).toBe(30);
    expect(report.warnings).toEqual([]);
  });

  it('says which camera never saw the board with the others', () => {
    const lens = mc.cameraFor('x', 640, 480);
    const lensFit = (frames: number[]): LensFit => ({ camera: lens, rms: 0.3, views: 10, span: 0.3, poses: new Map(frames.map((f) => [f, { R: mc.identity3(), t: [0, 0, 1] as mc.Vec3 }])) });
    expect(() => rigFromBoard(DEFAULT_BOARD, [lensFit([1, 2, 3]), lensFit([1, 2]), lensFit([7, 8])], [[], [], []], 10)).toThrow(/Camera 3 never saw the board/);
  });
});

describe('ChArUco with OpenCV.js', () => {
  it('finds the board in pictures from two cameras, fits their lenses and puts them together', async () => {
    const cv: CV = await createRequire(import.meta.url)('@techstark/opencv-js');
    const spec: BoardSpec = DEFAULT_BOARD;
    const tools = boardTools(cv, spec);
    const PX = 120;
    const MARGIN = 40;
    const picture = new cv.Mat();
    tools.board.generateImage(new cv.Size(spec.columns * PX + 2 * MARGIN, spec.rows * PX + 2 * MARGIN), picture, MARGIN, 1);
    // Board pixels (pixel centres) to metres on the board.
    const s = spec.square / PX;
    const toBoard: mc.Mat3 = [s, 0, -(MARGIN - 0.5) * s, 0, s, -(MARGIN - 0.5) * s, 0, 0, 1];
    const cams = rig();
    const poses = boardPoses(26, 11);
    const detections: Detection[][] = cams.map(() => []);
    poses.forEach((pose, f) => {
      cams.forEach((cam, c) => {
        const p = inCamera(cam, pose);
        const K: mc.Mat3 = [cam.fx, 0, cam.cx, 0, cam.fy, cam.cy, 0, 0, 1];
        const H = mc.mul3(mc.mul3(K, [p.R[0], p.R[1], p.t[0], p.R[3], p.R[4], p.t[1], p.R[6], p.R[7], p.t[2]] as mc.Mat3), toBoard);
        const h = cv.matFromArray(3, 3, cv.CV_64F, H);
        const view = new cv.Mat();
        cv.warpPerspective(picture, view, h, new cv.Size(1280, 720), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(150, 150, 150, 255));
        const d = findCorners(cv, tools, f, { width: 1280, height: 720, data: view.data, channels: 1 });
        if (d.ids.length) (detections[c] as Detection[]).push(d);
        h.delete();
        view.delete();
      });
    });
    picture.delete();
    expect(detections.map((d) => d.length)).toEqual([26, 26]);
    const fits = cams.map((cam, c) => fitLens(cv, spec, cam.name, detections[c] as Detection[], 1280, 720, 65));
    tools.delete();
    for (const [c, fit] of fits.entries()) {
      expect(fit.rms).toBeLessThan(0.6);
      expect(Math.abs(fit.camera.fx / (cams[c] as mc.Camera).fx - 1)).toBeLessThan(0.005);
      expect(fit.poses.size).toBe(26);
      expect(fit.span).toBeGreaterThan(0.12);
    }
    const report = rigFromBoard(spec, fits, detections, poses.length);
    const right = report.cameras[1] as mc.Camera;
    expect(angle(right.R, (cams[1] as mc.Camera).R)).toBeLessThan(0.2 * deg);
    // The cameras are 0.65 m apart; found within 5 mm.
    expect(mc.length(mc.sub(mc.cameraCentre(right), mc.cameraCentre(cams[1] as mc.Camera)))).toBeLessThan(0.005);
    expect(report.error.every((e) => e < 0.5)).toBe(true);
    expect(report.warnings).toEqual([]);
  }, 120_000);
});
