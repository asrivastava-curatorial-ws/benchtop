/** Works out where the cameras are (src/lib/mocap.ts) away from the window, so the page stays responsive. */
import { type CalibrationReport, calibrateFromPerson, type Track } from './mocap';

interface Request {
  readonly tracks: Track[];
  readonly fov: number;
}

export type CalibrationMessage = { readonly progress: number } | { readonly report: CalibrationReport } | { readonly error: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<Request>) => void) | null; postMessage(message: CalibrationMessage): void };

scope.onmessage = (e) => {
  try {
    const report = calibrateFromPerson(e.data.tracks, { fov: e.data.fov, onProgress: (progress) => scope.postMessage({ progress }) });
    scope.postMessage({ report });
  } catch (err) {
    scope.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
