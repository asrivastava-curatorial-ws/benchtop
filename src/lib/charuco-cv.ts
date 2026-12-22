/**
 * The parts of ChArUco calibration that need OpenCV.js: drawing the board,
 * finding its corners in a picture, and fitting each camera's lens (OpenCV's
 * calibrateCamera, then the board's pose in every view with solvePnP).  The
 * OpenCV module is passed in, so the same code runs in the calibration worker
 * and in tests.
 */
import { type BoardPose, type BoardSpec, boardCorners, type Detection, type LensFit } from './charuco';
import * as mc from './mocap';

/** OpenCV.js's module object (untyped here; only the calls below are used). */
// biome-ignore lint/suspicious/noExplicitAny: OpenCV.js comes without types for the parts used here.
export type CV = any;

/** OpenCV throws C++ exceptions as numbers; this turns one into its message. */
export function cvError(cv: CV, error: unknown): Error {
  if (typeof error === 'number' && typeof cv?.exceptionFromPtr === 'function') return new Error(String(cv.exceptionFromPtr(error).msg ?? error));
  return error instanceof Error ? error : new Error(String(error));
}

export interface BoardTools {
  readonly board: CV;
  readonly detector: CV;
  delete(): void;
}

export function boardTools(cv: CV, spec: BoardSpec): BoardTools {
  const dictionary = cv.getPredefinedDictionary(cv[spec.dictionary]);
  const ids = new cv.Mat();
  const board = new cv.aruco_CharucoBoard(new cv.Size(spec.columns, spec.rows), spec.square, spec.marker, dictionary, ids);
  ids.delete();
  const charuco = new cv.aruco_CharucoParameters();
  const params = new cv.aruco_DetectorParameters();
  // Sub-pixel corners make the lens fit much better.
  params.cornerRefinementMethod = cv.CORNER_REFINE_SUBPIX ?? 1;
  const refine = new cv.aruco_RefineParameters(10, 3, true);
  const detector = new cv.aruco_CharucoDetector(board, charuco, params, refine);
  return {
    board,
    detector,
    delete() {
      for (const o of [detector, refine, params, charuco, board, dictionary]) o?.delete?.();
    },
  };
}

/** The board as a grey picture, `pixels` to a square, with a white margin. */
export function boardPicture(cv: CV, tools: BoardTools, spec: BoardSpec, pixels: number, margin: number): { width: number; height: number; gray: Uint8Array } {
  const width = spec.columns * pixels + 2 * margin;
  const height = spec.rows * pixels + 2 * margin;
  const img = new cv.Mat();
  try {
    tools.board.generateImage(new cv.Size(width, height), img, margin, 1);
    return { width: img.cols, height: img.rows, gray: Uint8Array.from(img.data) };
  } finally {
    img.delete();
  }
}

/**
 * The board's corners in a picture (RGBA or grey), in the picture's pixels
 * times `scale` (to give them at the video's full size).
 */
export function findCorners(cv: CV, tools: BoardTools, frame: number, picture: { width: number; height: number; data: Uint8Array | Uint8ClampedArray; channels: 1 | 4 }, scale = 1): Detection {
  const src = new cv.Mat(picture.height, picture.width, picture.channels === 4 ? cv.CV_8UC4 : cv.CV_8UC1);
  const gray = new cv.Mat();
  const corners = new cv.Mat();
  const ids = new cv.Mat();
  const markerCorners = new cv.MatVector();
  const markerIds = new cv.Mat();
  try {
    src.data.set(picture.data);
    if (picture.channels === 4) cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    else src.copyTo(gray);
    tools.detector.detectBoard(gray, corners, ids, markerCorners, markerIds);
    const n = ids.rows * ids.cols;
    const points = Float32Array.from(corners.data32F.subarray(0, n * 2), (v: number) => (v + 0.5) * scale - 0.5);
    return { frame, ids: Int32Array.from(ids.data32S.subarray(0, n)), points };
  } finally {
    for (const m of [src, gray, corners, ids, markerCorners, markerIds]) m.delete();
  }
}

/** Corners a view must show to be used. */
const MIN_CORNERS = 6;

/**
 * Fits one camera's lens to its views of the board (focal length and one
 * radial distortion term, the principal point at the picture's middle, as
 * webcams need), then finds the board's pose in every view.
 */
export function fitLens(cv: CV, spec: BoardSpec, name: string, detections: readonly Detection[], width: number, height: number, fovGuess = 65, maxViews = 40): LensFit {
  const corners = boardCorners(spec);
  const usable = detections.filter((d) => d.ids.length >= MIN_CORNERS + 2);
  if (usable.length < 4) throw new Error(`${name} found the board in only ${usable.length} frames; it needs at least 4, at different angles.`);
  const chosen = usable.length <= maxViews ? usable : Array.from({ length: maxViews }, (_, k) => usable[Math.floor((k * usable.length) / maxViews)] as Detection);
  const objectOf = (d: Detection) =>
    cv.matFromArray(
      d.ids.length,
      1,
      cv.CV_32FC3,
      Array.from(d.ids).flatMap((id) => corners[id] ?? [0, 0, 0]),
    );
  const imageOf = (d: Detection) => cv.matFromArray(d.ids.length, 1, cv.CV_32FC2, Array.from(d.points));
  const objects = new cv.MatVector();
  const images = new cv.MatVector();
  const f0 = width / 2 / Math.tan((fovGuess * Math.PI) / 360);
  const K = cv.matFromArray(3, 3, cv.CV_64F, [f0, 0, width / 2, 0, f0, height / 2, 0, 0, 1]);
  const D = cv.matFromArray(5, 1, cv.CV_64F, [0, 0, 0, 0, 0]);
  const rvecs = new cv.MatVector();
  const tvecs = new cv.MatVector();
  const stdIn = new cv.Mat();
  const stdOut = new cv.Mat();
  const perView = new cv.Mat();
  try {
    for (const d of chosen) {
      const o = objectOf(d);
      const i = imageOf(d);
      objects.push_back(o);
      images.push_back(i);
      o.delete();
      i.delete();
    }
    const flags = cv.CALIB_USE_INTRINSIC_GUESS | cv.CALIB_FIX_PRINCIPAL_POINT | cv.CALIB_FIX_ASPECT_RATIO | cv.CALIB_ZERO_TANGENT_DIST | cv.CALIB_FIX_K2 | cv.CALIB_FIX_K3;
    const criteria = new cv.TermCriteria(cv.TermCriteria_COUNT + cv.TermCriteria_EPS, 60, 1e-10);
    const rms = cv.calibrateCameraExtended(objects, images, new cv.Size(width, height), K, D, rvecs, tvecs, stdIn, stdOut, perView, flags, criteria) as number;
    const k = Array.from(K.data64F as Float64Array);
    const dist = Array.from(D.data64F as Float64Array).slice(0, 5);
    const camera: mc.Camera = { name, width, height, fx: k[0] as number, fy: k[4] as number, cx: k[2] as number, cy: k[5] as number, dist, R: mc.identity3(), t: [0, 0, 0] };
    // The board's pose in every view with enough corners; views that fit badly are left out.
    const poses = new Map<number, BoardPose>();
    for (const d of detections) {
      if (d.ids.length < MIN_CORNERS) continue;
      const o = objectOf(d);
      const i = imageOf(d);
      const rvec = new cv.Mat();
      const tvec = new cv.Mat();
      try {
        if (!cv.solvePnP(o, i, K, D, rvec, tvec, false, cv.SOLVEPNP_IPPE)) continue;
        const r = Array.from(rvec.data64F as Float64Array) as mc.Vec3;
        const pose: BoardPose = { R: mc.rodrigues(r), t: Array.from(tvec.data64F as Float64Array) as mc.Vec3 };
        if (pose.t[2] <= 0) continue;
        let sq = 0;
        d.ids.forEach((id, k2) => {
          const q = mc.project(camera, mc.add(mc.apply3(pose.R, corners[id] as mc.Vec3), pose.t));
          sq += q ? (q[0] - (d.points[k2 * 2] as number)) ** 2 + (q[1] - (d.points[k2 * 2 + 1] as number)) ** 2 : 1e6;
        });
        if (Math.sqrt(sq / d.ids.length) <= Math.max(3, rms * 4)) poses.set(d.frame, pose);
      } finally {
        for (const m of [o, i, rvec, tvec]) m.delete();
      }
    }
    const spans = usable.map((d) => {
      let lo = Number.POSITIVE_INFINITY;
      let hi = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < d.ids.length; k++) {
        lo = Math.min(lo, d.points[k * 2] as number);
        hi = Math.max(hi, d.points[k * 2] as number);
      }
      return (hi - lo) / width;
    });
    spans.sort((a, b) => a - b);
    return { camera, rms, views: chosen.length, span: spans[spans.length >> 1] ?? 0, poses };
  } finally {
    for (const m of [objects, images, K, D, rvecs, tvecs, stdIn, stdOut, perView]) m.delete();
  }
}
