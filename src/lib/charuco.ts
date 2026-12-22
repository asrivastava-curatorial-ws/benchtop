/**
 * Camera calibration with a ChArUco board, the way FreeMoCap does it: each
 * camera's lens from the board seen at many angles (OpenCV, charuco-cv.ts),
 * then where the cameras are from the board seen by two or more of them at
 * the same moment, refined together (bundle adjustment, mocap.ts).  Distances
 * are in metres, from the size of the board's squares.
 */
import * as mc from './mocap';

/** ArUco dictionaries OpenCV knows, with how many markers each holds. */
export const DICTIONARIES = {
  DICT_4X4_50: 50,
  DICT_4X4_100: 100,
  DICT_4X4_250: 250,
  DICT_4X4_1000: 1000,
  DICT_5X5_50: 50,
  DICT_5X5_100: 100,
  DICT_5X5_250: 250,
  DICT_5X5_1000: 1000,
  DICT_6X6_50: 50,
  DICT_6X6_100: 100,
  DICT_6X6_250: 250,
  DICT_6X6_1000: 1000,
  DICT_7X7_250: 250,
} as const;
export type Dictionary = keyof typeof DICTIONARIES;

export interface BoardSpec {
  /** Squares across and down. */
  readonly columns: number;
  readonly rows: number;
  /** Side of a square and of a marker, in metres. */
  readonly square: number;
  readonly marker: number;
  readonly dictionary: Dictionary;
}

/** FreeMoCap's board: 7 by 5 squares of the 4×4 dictionary, markers 0.8 of a square; 35 mm squares fit A4 with room to spare. */
export const DEFAULT_BOARD: BoardSpec = { columns: 7, rows: 5, square: 0.035, marker: 0.028, dictionary: 'DICT_4X4_250' };

/** What is wrong with a board, or null. */
export function boardProblem(b: BoardSpec): string | null {
  if (!Number.isInteger(b.columns) || !Number.isInteger(b.rows) || b.columns < 3 || b.rows < 3 || b.columns > 30 || b.rows > 30) return 'A board has 3 to 30 squares each way.';
  if (!(b.square > 0.002 && b.square < 1)) return 'Give the square size in millimetres, between 2 and 1000.';
  if (!(b.marker > 0 && b.marker < b.square)) return 'The markers must be smaller than the squares.';
  const markers = Math.floor((b.columns * b.rows) / 2);
  if (!(b.dictionary in DICTIONARIES)) return 'Choose one of the listed dictionaries.';
  if (markers > DICTIONARIES[b.dictionary]) return `This board needs ${markers} markers; ${b.dictionary} has ${DICTIONARIES[b.dictionary]}.`;
  return null;
}

/** The board's inner corners in its own frame (metres; x along the columns, y down the rows, z 0), in OpenCV's order. */
export function boardCorners(b: BoardSpec): mc.Vec3[] {
  const across = b.columns - 1;
  return Array.from({ length: across * (b.rows - 1) }, (_, k) => [((k % across) + 1) * b.square, (Math.floor(k / across) + 1) * b.square, 0] as mc.Vec3);
}

/** The board as one camera saw it at one moment: corner ids and their pixel positions (x, y per id). */
export interface Detection {
  readonly frame: number;
  readonly ids: Int32Array;
  readonly points: Float32Array;
}

/** Where the board was in a camera's view: a board point P is at R·P + t from the camera. */
export interface BoardPose {
  readonly R: mc.Mat3;
  readonly t: mc.Vec3;
}

/** One camera's lens, from its views of the board, and the board's pose in each of its frames. */
export interface LensFit {
  /** The camera's lens (its pose is the origin until the rig is put together). */
  readonly camera: mc.Camera;
  /** How well the lens fits the corners, in pixels (root mean square). */
  readonly rms: number;
  /** Views used to fit the lens. */
  readonly views: number;
  /** How wide the board's corners spread across the picture, as a share of its width (the median view). */
  readonly span: number;
  readonly poses: ReadonlyMap<number, BoardPose>;
}

export interface BoardReport {
  readonly cameras: mc.Camera[];
  /** How well each camera fits the board's corners once the cameras are put together, in pixels. */
  readonly error: number[];
  /** How well each camera's lens fits on its own, in pixels. */
  readonly lens: number[];
  /** Frames in which each camera found the board. */
  readonly seen: number[];
  /** Frames in which both cameras of a pair found the board. */
  readonly shared: number[][];
  /** Frames looked at. */
  readonly frames: number;
  /** Things to put right before trusting the result. */
  readonly warnings: string[];
}

const angleBetween = (a: mc.Mat3, b: mc.Mat3) => {
  const m = mc.mul3(a, mc.transpose3(b));
  return Math.acos(Math.max(-1, Math.min(1, ((m[0] as number) + (m[4] as number) + (m[8] as number) - 1) / 2)));
};

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

/** One relative pose from many noisy ones: the rotation closest to all the others, and the median translation of those near it. */
export function robustPose(samples: readonly BoardPose[]): BoardPose {
  if (!samples.length) throw new Error('No poses to combine.');
  let best = 0;
  let bestCost = Number.POSITIVE_INFINITY;
  samples.forEach((a, i) => {
    let cost = 0;
    for (const b of samples) cost += angleBetween(a.R, b.R);
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  });
  const R = (samples[best] as BoardPose).R;
  const near = samples.filter((s) => angleBetween(s.R, R) < (3 * Math.PI) / 180);
  const use = near.length >= 3 ? near : samples;
  return { R, t: [0, 1, 2].map((k) => median(use.map((s) => s.t[k] as number))) as mc.Vec3 };
}

/**
 * Puts the cameras together: each camera's pose relative to the first from
 * frames where both saw the board, joined along the pairs that saw it most
 * together, then everything refined (bundle adjustment over the board's
 * corners).  The first camera is the world's origin; distances in metres.
 */
export function rigFromBoard(board: BoardSpec, fits: readonly LensFit[], detections: readonly (readonly Detection[])[], frames: number, options: { maxPoints?: number } = {}): BoardReport {
  const n = fits.length;
  if (n < 2) throw new Error('Putting cameras together needs at least two cameras.');
  const corners = boardCorners(board);
  const seen = fits.map((f) => f.poses.size);
  const shared = fits.map((a) => fits.map((b) => (a === b ? a.poses.size : [...a.poses.keys()].filter((k) => b.poses.has(k)).length)));

  // Relative pose of camera j to camera i: X_j = R·X_i + t.
  const relative = (i: number, j: number): BoardPose => {
    const samples: BoardPose[] = [];
    for (const [frame, pi] of (fits[i] as LensFit).poses) {
      const pj = (fits[j] as LensFit).poses.get(frame);
      if (!pj) continue;
      const R = mc.mul3(pj.R, mc.transpose3(pi.R));
      samples.push({ R, t: mc.sub(pj.t, mc.apply3(R, pi.t)) });
    }
    return robustPose(samples);
  };

  // Join the cameras along the pairs that saw the board together most (Prim's algorithm from the first).
  const placed: (BoardPose | null)[] = fits.map((_, i) => (i === 0 ? { R: mc.identity3(), t: [0, 0, 0] as mc.Vec3 } : null));
  const warnings: string[] = [];
  for (let added = 1; added < n; added++) {
    let edge: [number, number, number] | null = null;
    for (let i = 0; i < n; i++) {
      if (!placed[i]) continue;
      for (let j = 0; j < n; j++) {
        if (placed[j]) continue;
        const count = (shared[i] as number[])[j] as number;
        if (count > 0 && (!edge || count > edge[2])) edge = [i, j, count];
      }
    }
    if (!edge) {
      const lost = placed.flatMap((p, i) => (p ? [] : [i + 1]));
      throw new Error(
        `Camera ${lost.join(', ')} never saw the board at the same moment as the others, so ${lost.length > 1 ? 'they' : 'it'} cannot be placed. Show the board where the views overlap.`,
      );
    }
    const [i, j, count] = edge;
    if (count < 5) warnings.push(`Cameras ${i + 1} and ${j + 1} saw the board together only ${count} times; their relative position is rough.`);
    const rel = relative(i, j);
    const from = placed[i] as BoardPose;
    placed[j] = { R: mc.mul3(rel.R, from.R), t: mc.add(mc.apply3(rel.R, from.t), rel.t) };
  }
  const start = fits.map((f, i) => ({ ...f.camera, R: (placed[i] as BoardPose).R, t: (placed[i] as BoardPose).t }));

  // The board's corners seen by two or more cameras at once, placed by averaging the cameras' views.
  const byFrame = detections.map((list) => new Map(list.map((d) => [d.frame, d])));
  const frameList = [...new Set(detections.flatMap((list) => list.map((d) => d.frame)))].sort((a, b) => a - b);
  const together = frameList.filter((f) => fits.filter((fit, c) => fit.poses.has(f) && byFrame[c]?.has(f)).length >= 2);
  const maxPoints = options.maxPoints ?? 4000;
  const perFrame = Math.max(1, corners.length);
  const keep = together.length * perFrame <= maxPoints ? together : together.filter((_, k) => k % Math.ceil((together.length * perFrame) / maxPoints) === 0);
  const points: number[] = [];
  const observations: mc.Observation[] = [];
  for (const f of keep) {
    const views = fits.flatMap((fit, c) => {
      const pose = fit.poses.get(f);
      const d = byFrame[c]?.get(f);
      return pose && d ? [{ c, pose, d }] : [];
    });
    const where = new Map<number, { c: number; u: number; v: number }[]>();
    for (const { c, d } of views)
      d.ids.forEach((id, k) => {
        const list = where.get(id) ?? [];
        list.push({ c, u: d.points[k * 2] as number, v: d.points[k * 2 + 1] as number });
        where.set(id, list);
      });
    for (const [id, sights] of where) {
      if (sights.length < 2 || !corners[id]) continue;
      // The corner in the world, from each camera's view of the board, averaged.
      let sum: mc.Vec3 = [0, 0, 0];
      for (const s of sights) {
        const pose = (views.find((v) => v.c === s.c) as { pose: BoardPose }).pose;
        const inCamera = mc.add(mc.apply3(pose.R, corners[id] as mc.Vec3), pose.t);
        const cam = start[s.c] as mc.Camera;
        sum = mc.add(sum, mc.apply3(mc.transpose3(cam.R), mc.sub(inCamera, cam.t)));
      }
      const index = points.length / 3;
      points.push(...mc.scale(sum, 1 / sights.length));
      for (const s of sights) observations.push({ cam: s.c, point: index, u: s.u, v: s.v, w: 1 });
    }
  }
  if (!observations.length) throw new Error('No frame shows the board to two cameras at once.');
  const refined = mc.bundleAdjust(start, Float64Array.from(points), observations, { fixFocal: true, huber: 2, iterations: 40 });

  const sq = new Float64Array(n);
  const count = new Float64Array(n);
  for (const o of observations) {
    const q = mc.project(refined.cameras[o.cam] as mc.Camera, [refined.points[o.point * 3] as number, refined.points[o.point * 3 + 1] as number, refined.points[o.point * 3 + 2] as number]);
    if (!q) continue;
    sq[o.cam] = (sq[o.cam] as number) + (q[0] - o.u) ** 2 + (q[1] - o.v) ** 2;
    count[o.cam] = (count[o.cam] as number) + 1;
  }
  const error = Array.from({ length: n }, (_, c) => ((count[c] as number) ? Math.sqrt((sq[c] as number) / (count[c] as number)) : Number.NaN));
  fits.forEach((f, c) => {
    if (f.span < 0.12) warnings.push(`The board looks small to camera ${c + 1} (its corners span about ${Math.round(f.span * 100)} % of the picture’s width). Hold it nearer for a better lens fit.`);
    if ((seen[c] as number) < 10) warnings.push(`Camera ${c + 1} found the board in only ${seen[c]} frames. Show it the board longer, turned to different angles.`);
    if (f.rms > 1) warnings.push(`Camera ${c + 1}’s lens fits loosely (${f.rms.toFixed(2)} px): the board may be blurred, too small or too far away in its view.`);
    if ((error[c] as number) > 2) warnings.push(`Camera ${c + 1} fits the others loosely (${(error[c] as number).toFixed(2)} px). Check the videos are lined up in time.`);
  });
  return { cameras: refined.cameras, error, lens: fits.map((f) => f.rms), seen, shared, frames, warnings };
}
