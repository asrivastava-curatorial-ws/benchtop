/**
 * ChArUco calibration away from the window: loads OpenCV.js (from the app's
 * own files) once, finds the board in the frames sent to it, then fits each
 * camera's lens and puts the cameras together (charuco.ts, charuco-cv.ts).
 */
import { type BoardReport, type BoardSpec, type Detection, type LensFit, rigFromBoard } from './charuco';
import { type BoardTools, boardPicture, boardTools, type CV, cvError, findCorners, fitLens } from './charuco-cv';

export type BoardRequest =
  | { readonly kind: 'start'; readonly url: string; readonly board: BoardSpec }
  | { readonly kind: 'frame'; readonly cam: number; readonly frame: number; readonly width: number; readonly height: number; readonly scale: number; readonly rgba: ArrayBuffer }
  | { readonly kind: 'solve'; readonly cameras: readonly { readonly name: string; readonly width: number; readonly height: number }[]; readonly fov: number; readonly frames: number }
  | { readonly kind: 'picture'; readonly pixels: number; readonly margin: number };

export type BoardMessage =
  | { readonly kind: 'ready' }
  | { readonly kind: 'found'; readonly corners: number }
  | { readonly kind: 'report'; readonly report: BoardReport }
  | { readonly kind: 'picture'; readonly width: number; readonly height: number; readonly gray: Uint8Array }
  | { readonly kind: 'error'; readonly error: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<BoardRequest>) => void) | null; postMessage(message: BoardMessage, transfer?: Transferable[]): void };

let opencv: Promise<CV> | null = null;
let tools: BoardTools | null = null;
let board: BoardSpec | null = null;
const found: Detection[][] = [];

/** OpenCV.js is one classic script with its WebAssembly inside; a module worker cannot importScripts it, so it is run as a function. */
function load(url: string): Promise<CV> {
  opencv ??= (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('OpenCV.js is missing from this copy of Benchtop (public/opencv).');
    new Function(await response.text())();
    return await (globalThis as unknown as { cv: Promise<CV> }).cv;
  })();
  return opencv;
}

let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e) => {
  const request = e.data;
  // One request at a time, in order, so replies match requests.
  queue = queue.then(async () => {
    let cv: CV = null;
    try {
      if (request.kind === 'start') {
        cv = await load(request.url);
        tools?.delete();
        board = request.board;
        tools = boardTools(cv, request.board);
        found.length = 0;
        scope.postMessage({ kind: 'ready' });
        return;
      }
      cv = opencv ? await opencv : null;
      if (!cv || !tools || !board) throw new Error('The calibration has not started.');
      if (request.kind === 'frame') {
        const d = findCorners(cv, tools, request.frame, { width: request.width, height: request.height, data: new Uint8Array(request.rgba), channels: 4 }, request.scale);
        const list = found[request.cam] ?? [];
        if (d.ids.length) list.push(d);
        found[request.cam] = list;
        scope.postMessage({ kind: 'found', corners: d.ids.length });
      } else if (request.kind === 'picture') {
        const picture = boardPicture(cv, tools, board, request.pixels, request.margin);
        scope.postMessage({ kind: 'picture', ...picture }, [picture.gray.buffer]);
      } else {
        const spec = board;
        const fits: LensFit[] = request.cameras.map((c, i) => fitLens(cv, spec, c.name, found[i] ?? [], c.width, c.height, request.fov));
        scope.postMessage({
          kind: 'report',
          report: rigFromBoard(
            spec,
            fits,
            request.cameras.map((_, i) => found[i] ?? []),
            request.frames,
          ),
        });
      }
    } catch (error) {
      scope.postMessage({ kind: 'error', error: cvError(cv, error).message });
    }
  });
};
