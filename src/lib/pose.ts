/**
 * Finds a person's 33 body landmarks in a picture with MediaPipe Pose
 * (Apache-2.0), run from the app's own copy in public/pose: no network.
 * It needs WebGL and runs in the window, one picture at a time.  The Heavy
 * model is not bundled: the desktop app downloads it once (AI models).
 */

/** A landmark in the picture: x and y from 0 to 1 across and down, visibility from 0 to 1. */
export interface Landmark2 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly v: number;
}

/** A landmark in metres around the middle of the hips: x right, y down, z away from the camera. */
export interface Landmark3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly v: number;
}

export interface PoseResult {
  readonly image: readonly Landmark2[];
  readonly world: readonly Landmark3[];
}

export interface PoseFinder {
  /** The landmarks of the person in this picture, or null when there is no one. */
  find(picture: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement): Promise<PoseResult | null>;
  /** Forget the last picture's person, before a different video. */
  reset(): void;
  close(): Promise<void>;
}

interface RawLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

interface RawResults {
  poseLandmarks?: RawLandmark[];
  poseWorldLandmarks?: RawLandmark[];
}

interface Solution {
  setOptions(options: Record<string, unknown>): void;
  onResults(listener: (results: RawResults) => void): void;
  initialize(): Promise<void>;
  send(input: { image: unknown }): Promise<void>;
  reset(): void;
  close(): Promise<void>;
}

type SolutionClass = new (config: { locateFile: (file: string) => string }) => Solution;

let script: Promise<SolutionClass> | null = null;

function loadScript(): Promise<SolutionClass> {
  if (script) return script;
  script = new Promise<SolutionClass>((resolve, reject) => {
    const g = globalThis as { Pose?: SolutionClass };
    if (g.Pose) return resolve(g.Pose);
    const el = document.createElement('script');
    el.src = new URL('pose/pose.js', document.baseURI).href;
    el.onload = () => (g.Pose ? resolve(g.Pose) : reject(new Error('MediaPipe Pose did not start.')));
    el.onerror = () => reject(new Error('MediaPipe Pose is missing from this copy of Benchtop (public/pose).'));
    document.head.append(el);
  });
  script.catch(() => {
    script = null;
  });
  return script;
}

export type PoseModel = 'lite' | 'full' | 'heavy';

/** The AI models item holding the Heavy model. */
export const HEAVY_MODEL = 'mediapipe-pose-heavy';

/**
 * A pose finder.  `smooth` follows the person from picture to picture (for
 * video); without it every picture is looked at afresh.
 */
export async function createPoseFinder(options: { model?: PoseModel; smooth?: boolean; minConfidence?: number } = {}): Promise<PoseFinder> {
  const canvas = document.createElement('canvas');
  if (!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))) throw new Error('Finding people in pictures needs WebGL, which this system web view does not offer.');
  const Pose = await loadScript();
  const base = new URL('pose/', document.baseURI).href;
  let heavy: string | null = null;
  if (options.model === 'heavy') {
    const { modelFile } = await import('../platform/ai');
    heavy = URL.createObjectURL(new Blob([(await modelFile(HEAVY_MODEL)) as BlobPart], { type: 'application/octet-stream' }));
  }
  const solution = new Pose({ locateFile: (file) => (heavy && file === 'pose_landmark_heavy.tflite' ? heavy : `${base}${file}`) });
  const box: { last: RawResults | null } = { last: null };
  solution.onResults((r) => {
    box.last = r;
  });
  solution.setOptions({
    modelComplexity: options.model === 'lite' ? 0 : options.model === 'heavy' ? 2 : 1,
    smoothLandmarks: options.smooth ?? true,
    enableSegmentation: false,
    minDetectionConfidence: options.minConfidence ?? 0.5,
    minTrackingConfidence: options.minConfidence ?? 0.5,
    selfieMode: false,
  });
  try {
    await solution.initialize();
  } catch (error) {
    if (heavy) URL.revokeObjectURL(heavy);
    throw error;
  }
  const read = (list: RawLandmark[] | undefined) => (list ?? []).map((p) => ({ x: p.x, y: p.y, z: p.z, v: p.visibility ?? 1 }));
  return {
    async find(picture) {
      box.last = null;
      await solution.send({ image: picture });
      const r = box.last as RawResults | null;
      if (!r?.poseLandmarks?.length) return null;
      return { image: read(r.poseLandmarks), world: read(r.poseWorldLandmarks) };
    },
    reset: () => solution.reset(),
    close: async () => {
      await solution.close();
      if (heavy) URL.revokeObjectURL(heavy);
    },
  };
}
