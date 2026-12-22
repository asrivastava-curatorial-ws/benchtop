/**
 * Motion Capture: a person's movement in 3D from webcams or videos, in the
 * manner of FreeMoCap but written anew for Benchtop.  MediaPipe Pose finds
 * the body in each picture; one camera uses MediaPipe's body-model depth;
 * several cameras are calibrated from the person moving (or from a FreeMoCap
 * or Anipose calibration file) and triangulated.  The result is stood on the
 * floor, gap-filled, smoothed, and exported as BVH, CSV, TRC, NPY, GLB or JSON.
 */
import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from 'fflate';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { parse as parseToml } from 'smol-toml';
import type * as ThreeNS from 'three';
import { type CameraChoice, cameraError, findCamera, listCameras, type OpenedCamera, openCamera, repeatedCameras } from '../../lib/camera';
import { type BoardReport, type BoardSpec, boardProblem, DEFAULT_BOARD, DICTIONARIES, type Dictionary } from '../../lib/charuco';
import type { BoardMessage, BoardRequest } from '../../lib/charuco.worker';
import { errorMessage } from '../../lib/errors';
import * as mc from '../../lib/mocap';
import type { CalibrationMessage } from '../../lib/mocap.worker';
import { createPoseFinder, HEAVY_MODEL, type PoseModel } from '../../lib/pose';
import { isDesktop, pickFiles, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool, type Values } from '../types';
import { ModelRow, useModels } from './_ai';
import { Segmented, usePersistentState } from './_shared';
import { createViewport, type Viewport } from './_three';

/* ------------------------------------------------------------ settings -- */

interface Settings {
  readonly model: PoseModel;
  readonly fps: number;
  readonly fov: number;
  readonly follow: boolean;
  readonly fill: number;
  readonly cutoff: number;
  readonly height: number;
  readonly com: boolean;
  readonly cameras: boolean;
  /** The ChArUco board: squares across and down, square and marker sides in millimetres, and its dictionary. */
  readonly boardColumns: number;
  readonly boardRows: number;
  readonly boardSquare: number;
  readonly boardMarker: number;
  readonly boardDictionary: Dictionary;
}

const DEFAULTS: Settings = {
  model: 'full',
  fps: 30,
  fov: 65,
  follow: true,
  fill: 15,
  cutoff: 6,
  height: 0,
  com: true,
  cameras: true,
  boardColumns: DEFAULT_BOARD.columns,
  boardRows: DEFAULT_BOARD.rows,
  boardSquare: DEFAULT_BOARD.square * 1000,
  boardMarker: DEFAULT_BOARD.marker * 1000,
  boardDictionary: DEFAULT_BOARD.dictionary,
};

const boardOf = (st: Settings): BoardSpec => ({ columns: st.boardColumns, rows: st.boardRows, square: st.boardSquare / 1000, marker: st.boardMarker / 1000, dictionary: st.boardDictionary });

function readSettings(v: Values | undefined): Settings {
  const num = (k: keyof Settings, lo: number, hi: number) => {
    const x = v?.[k];
    return typeof x === 'number' && x >= lo && x <= hi ? x : (DEFAULTS[k] as number);
  };
  const bool = (k: keyof Settings) => (typeof v?.[k] === 'boolean' ? (v[k] as boolean) : (DEFAULTS[k] as boolean));
  return {
    model: v?.model === 'lite' || v?.model === 'heavy' ? v.model : 'full',
    fps: num('fps', 1, 120),
    fov: num('fov', 20, 150),
    follow: bool('follow'),
    fill: num('fill', 0, 600),
    cutoff: num('cutoff', 0, 60),
    height: num('height', 0, 3),
    com: bool('com'),
    cameras: bool('cameras'),
    boardColumns: num('boardColumns', 3, 30),
    boardRows: num('boardRows', 3, 30),
    boardSquare: num('boardSquare', 2, 1000),
    boardMarker: num('boardMarker', 1, 1000),
    boardDictionary: typeof v?.boardDictionary === 'string' && v.boardDictionary in DICTIONARIES ? (v.boardDictionary as Dictionary) : DEFAULTS.boardDictionary,
  };
}

/* ------------------------------------------------------------- videos -- */

interface Source {
  readonly id: string;
  readonly name: string;
  readonly blob: Blob;
  readonly url: string;
  /** Seconds to add to the shared timeline to get this video's own time. */
  readonly offset: number;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
}

function once(target: EventTarget, event: string, ms = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      target.removeEventListener(event, done);
      target.removeEventListener('error', fail);
    };
    const done = () => {
      clean();
      resolve();
    };
    const fail = () => {
      clean();
      reject(new Error('This video could not be read. Try converting it to MP4 (H.264) in Media Converter.'));
    };
    const timer = setTimeout(() => {
      clean();
      reject(new Error('The video took too long to answer.'));
    }, ms);
    target.addEventListener(event, done);
    target.addEventListener('error', fail);
  });
}

async function openVideo(url: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  const ready = once(v, 'loadeddata');
  v.src = url;
  await ready;
  if (!Number.isFinite(v.duration)) {
    // Recordings from the browser do not say how long they are until read to the end.
    const known = once(v, 'durationchange', 30_000).catch(() => undefined);
    v.currentTime = 1e7;
    await known;
    const back = once(v, 'seeked').catch(() => undefined);
    v.currentTime = 0;
    await back;
  }
  return v;
}

function closeVideo(v: HTMLVideoElement) {
  v.removeAttribute('src');
  v.load();
}

async function seek(v: HTMLVideoElement, t: number) {
  const target = Math.max(0, Math.min(t, Number.isFinite(v.duration) ? v.duration - 0.001 : t));
  if (Math.abs(v.currentTime - target) < 1e-4 && v.readyState >= 2) return;
  const done = once(v, 'seeked', 10_000);
  v.currentTime = target;
  await done;
}

async function makeSource(blob: Blob, name: string, offset = 0): Promise<Source> {
  const url = URL.createObjectURL(blob);
  try {
    const v = await openVideo(url);
    const info = { duration: v.duration, width: v.videoWidth, height: v.videoHeight };
    closeVideo(v);
    if (!info.width || !info.height) throw new Error(`${name} has no picture.`);
    return { id: Math.random().toString(36).slice(2, 10), name, blob, url, offset, ...info };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** The stretch of the shared timeline every video covers. */
function sharedSpan(sources: readonly Source[]): [number, number] {
  if (!sources.length) return [0, 0];
  const start = Math.max(0, ...sources.map((s) => -s.offset));
  const end = Math.min(...sources.map((s) => s.duration - s.offset));
  return [start, Math.max(start, end)];
}

/** How loud each hundredth of a second gets louder: claps and footsteps stand out. */
async function onsets(blob: Blob): Promise<Float32Array | null> {
  try {
    const ctx = new OfflineAudioContext(1, 1, 8000);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const step = Math.max(1, Math.round(buf.sampleRate / 100));
    const n = Math.floor(buf.length / step);
    const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const env = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let sum = 0;
      for (const ch of channels) for (let i = k * step; i < (k + 1) * step; i++) sum += (ch[i] as number) ** 2;
      env[k] = Math.sqrt(sum / (step * channels.length));
    }
    const out = new Float32Array(n);
    for (let k = 1; k < n; k++) out[k] = Math.max(0, (env[k] as number) - (env[k - 1] as number));
    return out;
  } catch {
    return null;
  }
}

/** The shift (in hundredths of a second) that lines `b` up with `a` best, within ten seconds. */
function bestShift(a: Float32Array, b: Float32Array, max = 1000): number | null {
  const score = (lag: number) => {
    let sum = 0;
    for (let k = Math.max(0, -lag); k < a.length && k + lag < b.length; k++) sum += (a[k] as number) * (b[k + lag] as number);
    return sum;
  };
  let best = 0;
  let at = 0;
  for (let lag = -max; lag <= max; lag++) {
    const s = score(lag);
    if (s > best) {
      best = s;
      at = lag;
    }
  }
  if (best <= 0) return null;
  // A parabola through the peak and its neighbours finds the shift between hundredths.
  const l = score(at - 1);
  const r = score(at + 1);
  const d = l - 2 * best + r;
  return d < 0 ? at + (0.5 * (l - r)) / d : at;
}

/* ---------------------------------------------------------- the result -- */

interface Tracked {
  readonly tracks: mc.Track[];
  readonly fps: number;
  /** Where frame 0 sits on the shared timeline, in seconds. */
  readonly start: number;
}

interface Calibration {
  readonly cameras: mc.Camera[];
  readonly error: readonly number[];
  readonly from: 'person' | 'file' | 'board';
  readonly units?: string;
  /** For a board calibration: how well each camera saw the board, and what to check. */
  readonly board?: BoardReport;
}

/** A board calibration's report as read back from a session file, checked. */
function boardReportFrom(v: unknown): BoardReport | null {
  const b = v as Partial<Record<keyof BoardReport, unknown>> | null;
  if (!b || !Array.isArray(b.seen) || !Array.isArray(b.lens) || !Array.isArray(b.shared) || !Array.isArray(b.error)) return null;
  const nums = (a: unknown[]) => a.map((x) => Number(x));
  return {
    cameras: [],
    error: nums(b.error),
    lens: nums(b.lens),
    seen: nums(b.seen),
    shared: b.shared.map((row) => (Array.isArray(row) ? nums(row) : [])),
    frames: Number(b.frames) || 0,
    warnings: Array.isArray(b.warnings) ? b.warnings.map(String) : [],
  };
}

/** The ChArUco worker (charuco.worker.ts), asked one thing at a time. */
function boardWorker() {
  const worker = new Worker(new URL('../../lib/charuco.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-charuco' });
  const waiting: { resolve: (m: BoardMessage) => void; reject: (e: Error) => void }[] = [];
  worker.onmessage = (e: MessageEvent<BoardMessage>) => {
    const next = waiting.shift();
    if (!next) return;
    if (e.data.kind === 'error') next.reject(new Error(e.data.error));
    else next.resolve(e.data);
  };
  worker.onerror = (e) => {
    for (const w of waiting.splice(0)) w.reject(new Error(e.message || 'The board calibration stopped.'));
  };
  return {
    ask: (request: BoardRequest, transfer: Transferable[] = []) =>
      new Promise<BoardMessage>((resolve, reject) => {
        waiting.push({ resolve, reject });
        worker.postMessage(request, transfer);
      }),
    start: (board: BoardSpec) => ({ kind: 'start', url: new URL('opencv/opencv.js', document.baseURI).href, board }) as const,
    close: () => worker.terminate(),
  };
}

/** Paper sizes (landscape, millimetres), smallest first. */
const PAPER: readonly (readonly [string, number, number])[] = [
  ['A4', 297, 210],
  ['A3', 420, 297],
  ['A2', 594, 420],
  ['A1', 841, 594],
  ['A0', 1189, 841],
];

/** The board as a PDF to print at actual size, on the smallest A-size paper it fits. */
async function boardPdf(board: BoardSpec, picture: { width: number; height: number; gray: Uint8Array }): Promise<{ bytes: Uint8Array; paper: string }> {
  const w = board.columns * board.square * 1000;
  const h = board.rows * board.square * 1000;
  const paper = PAPER.find(([, pw, ph]) => w + 20 <= pw && h + 26 <= ph);
  if (!paper) throw new Error('This board is larger than A0 paper. Use smaller squares.');
  const [name, pw, ph] = paper;
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This system web view cannot draw pictures.');
  const rgba = new ImageData(picture.width, picture.height);
  for (let i = 0; i < picture.gray.length; i++) rgba.data.set([picture.gray[i] as number, picture.gray[i] as number, picture.gray[i] as number, 255], i * 4);
  ctx.putImageData(rgba, 0, 0);
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The board picture could not be made.'))), 'image/png'));
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(`ChArUco board ${board.columns} x ${board.rows}`);
  doc.setCreator('Benchtop Motion Capture');
  const mm = 72 / 25.4;
  const page = doc.addPage([pw * mm, ph * mm]);
  const image = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
  const x = (pw - w) / 2;
  const y = (ph - h) / 2 + 4;
  page.drawImage(image, { x: x * mm, y: y * mm, width: w * mm, height: h * mm });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const square = +(board.square * 1000).toFixed(2);
  const marker = +(board.marker * 1000).toFixed(2);
  page.drawText(`ChArUco board for Benchtop Motion Capture: ${board.columns} x ${board.rows} squares of ${square} mm, markers of ${marker} mm, ${board.dictionary}.`, {
    x: x * mm,
    y: (y - 6) * mm,
    size: 8,
    font,
    color: rgb(0.25, 0.25, 0.25),
  });
  page.drawText(`Print on ${name} at actual size (100 %, not "fit to page"), keep it flat, and measure a square: enter what you measure in Benchtop.`, {
    x: x * mm,
    y: (y - 10) * mm,
    size: 8,
    font,
    color: rgb(0.25, 0.25, 0.25),
  });
  return { bytes: await doc.save(), paper: name };
}

interface Result {
  readonly motion: mc.Motion;
  readonly cameras: mc.Camera[] | null;
  readonly com: Float32Array;
  readonly error: Float32Array | null;
}

function makeMotion(t: Tracked, cal: Calibration | null, st: Settings): Result | null {
  const first = t.tracks[0];
  if (!first) return null;
  const frames = first.frames;
  let raw: Float32Array;
  let cams: mc.Camera[] | null = null;
  let toward: mc.Vec3;
  let world: mc.Track[] | undefined;
  let error: Float32Array | null = null;
  if (t.tracks.length === 1) {
    raw = mc.fromOneCamera(first, { follow: st.follow, fov: st.fov });
    toward = st.follow ? [0, 0, 0] : [0, 0, -3];
    if (st.follow) cams = [mc.cameraFor(first.name, first.width, first.height, st.fov)];
  } else {
    if (!cal) return null;
    const r = mc.triangulate(cal.cameras, t.tracks);
    raw = r.points;
    error = r.error;
    cams = cal.cameras;
    toward = mc.cameraCentre(cal.cameras[0] as mc.Camera);
    if (cal.from === 'person') world = t.tracks;
  }
  const sim = mc.levelMotion(raw, frames, { toward, ...(world ? { world } : {}), ...(st.height > 0 ? { height: st.height } : {}) });
  let points = mc.applySimilarity(raw, sim);
  if (st.fill > 0) points = mc.fillGaps(points, frames, st.fill);
  if (st.cutoff > 0) points = mc.smooth(points, frames, t.fps, st.cutoff);
  return { motion: { fps: t.fps, frames, points }, cameras: cams?.map((c) => mc.moveCamera(c, sim)) ?? null, com: mc.centreOfMass(points, frames), error };
}

const found = (t: mc.Track) => {
  let n = 0;
  for (let f = 0; f < t.frames; f++) if (Number.isFinite(t.image[f * mc.N * 3] as number)) n++;
  return t.frames ? n / t.frames : 0;
};

/* -------------------------------------------------------------- viewer -- */

interface Scene3 {
  readonly v: Viewport;
  readonly lines: ThreeNS.LineSegments;
  readonly joints: ThreeNS.InstancedMesh;
  readonly com: ThreeNS.Mesh;
  readonly comLine: ThreeNS.Line;
  readonly cams: ThreeNS.Group;
}

function Viewer({ result, frame, showCom, showCams }: { result: Result; frame: number; showCom: boolean; showCams: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3 | null>(null);
  const latest = useRef({ result, frame, showCom, showCams });
  latest.current = { result, frame, showCom, showCams };
  const camsFor = useRef<mc.Camera[] | null>(null);

  const draw = () => {
    const s = scene.current;
    if (!s) return;
    const { THREE } = s.v;
    const { result: r, frame: f, showCom: com, showCams: camsOn } = latest.current;
    const pts = r.motion.points;
    const at = (j: number): mc.Vec3 => mc.pointAt(pts, Math.min(f, r.motion.frames - 1), j);
    const ok = (p: mc.Vec3) => p.every(Number.isFinite);
    const pos = s.lines.geometry.getAttribute('position') as ThreeNS.BufferAttribute;
    mc.BODY_LINES.forEach(([a, b], i) => {
      const p = at(a);
      const q = at(b);
      const show = ok(p) && ok(q);
      pos.setXYZ(i * 2, ...(show ? p : ([0, -50, 0] as mc.Vec3)));
      pos.setXYZ(i * 2 + 1, ...(show ? q : ([0, -50, 0] as mc.Vec3)));
    });
    pos.needsUpdate = true;
    const m = new THREE.Matrix4();
    for (let j = 0; j < mc.N; j++) {
      const p = at(j);
      if (ok(p)) m.makeTranslation(p[0], p[1], p[2]);
      else m.makeScale(0, 0, 0);
      s.joints.setMatrixAt(j, m);
    }
    s.joints.instanceMatrix.needsUpdate = true;
    const c: mc.Vec3 = [r.com[f * 3] as number, r.com[f * 3 + 1] as number, r.com[f * 3 + 2] as number];
    s.com.visible = com && ok(c);
    s.comLine.visible = s.com.visible;
    if (s.com.visible) {
      s.com.position.set(...c);
      const lp = s.comLine.geometry.getAttribute('position') as ThreeNS.BufferAttribute;
      lp.setXYZ(0, c[0], c[1], c[2]);
      lp.setXYZ(1, c[0], 0, c[2]);
      lp.needsUpdate = true;
    }
    if (camsFor.current !== r.cameras) {
      camsFor.current = r.cameras;
      for (const child of [...s.cams.children]) {
        s.cams.remove(child);
        (child as ThreeNS.CameraHelper).dispose?.();
      }
      (r.cameras ?? []).forEach((cam) => {
        const centre = mc.cameraCentre(cam);
        const Rt = mc.transpose3(cam.R);
        const pc = new THREE.PerspectiveCamera((2 * Math.atan(cam.height / 2 / cam.fy) * 180) / Math.PI, cam.width / cam.height, 0.05, 0.4);
        pc.matrixAutoUpdate = false;
        pc.matrix.set(
          Rt[0] as number,
          -(Rt[1] as number),
          -(Rt[2] as number),
          centre[0],
          Rt[3] as number,
          -(Rt[4] as number),
          -(Rt[5] as number),
          centre[1],
          Rt[6] as number,
          -(Rt[7] as number),
          -(Rt[8] as number),
          centre[2],
          0,
          0,
          0,
          1,
        );
        pc.updateMatrixWorld(true);
        const helper = new THREE.CameraHelper(pc);
        s.cams.add(pc, helper);
      });
      // Step back far enough to see every camera as well as the person.
      const far = Math.max(0, ...(r.cameras ?? []).map((cam) => mc.length(mc.cameraCentre(cam))));
      const d = Math.max(4.5, far * 1.5);
      const dir = mc.unit([0.6, 0.5, 1]);
      s.v.camera.position.set(dir[0] * d, 0.9 + dir[1] * d, dir[2] * d);
      s.v.controls.target.set(0, 0.9, 0);
      s.v.controls.update();
    }
    s.cams.visible = camsOn;
  };

  useEffect(() => {
    let live = true;
    const el = host.current;
    if (!el) return;
    void createViewport(el, { height: 460, grid: 10, camera: [2.4, 1.9, 3.8] }).then((v) => {
      if (!v) return;
      if (!live) {
        v.dispose();
        return;
      }
      const { THREE } = v;
      v.controls.target.set(0, 0.9, 0);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mc.BODY_LINES.length * 6), 3));
      const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x58a6ff }));
      lines.frustumCulled = false;
      const joints = new THREE.InstancedMesh(new THREE.SphereGeometry(0.022, 12, 8), new THREE.MeshStandardMaterial({ color: 0xf0883e, roughness: 0.6 }), mc.N);
      joints.frustumCulled = false;
      const com = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), new THREE.MeshStandardMaterial({ color: 0xdb61a2, roughness: 0.5 }));
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const comLine = new THREE.Line(lg, new THREE.LineDashedMaterial({ color: 0xdb61a2, dashSize: 0.04, gapSize: 0.03 }));
      comLine.frustumCulled = false;
      const cams = new THREE.Group();
      v.scene.add(lines, joints, com, comLine, cams);
      scene.current = { v, lines, joints, com, comLine, cams };
      draw();
    });
    return () => {
      live = false;
      scene.current?.v.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(draw, [result, frame, showCom, showCams]);

  return <div ref={host} class="mc-viewer" role="group" data-testid="mc-viewer" aria-label="The motion in 3D: drag to turn, scroll to zoom" />;
}

/** Each video at the current frame, with what MediaPipe found (blue) and the 3D result seen from that camera (orange). */
function CameraViews({ sources, tracked, result, frame, still }: { sources: readonly Source[]; tracked: Tracked; result: Result | null; frame: number; still: boolean }) {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const videos = useRef(new Map<string, Promise<HTMLVideoElement>>());
  useEffect(
    () => () => {
      for (const v of videos.current.values()) void v.then(closeVideo, () => undefined);
      videos.current.clear();
    },
    [],
  );
  useEffect(() => {
    if (!still) return;
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        for (const [i, s] of sources.entries()) {
          const canvas = canvases.current[i];
          const track = tracked.tracks[i];
          if (!canvas || !track || !live) continue;
          let video = videos.current.get(s.id);
          if (!video) {
            video = openVideo(s.url);
            videos.current.set(s.id, video);
          }
          const v = await video.catch(() => null);
          if (!v || !live) continue;
          const t = tracked.start + frame / tracked.fps + s.offset;
          if (t < 0 || t > s.duration) continue;
          await seek(v, t).catch(() => undefined);
          if (!live) return;
          const k = canvas.width / s.width;
          canvas.height = Math.round(s.height * k);
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const lines = (pt: (j: number) => [number, number] | null, colour: string) => {
            ctx.strokeStyle = colour;
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (const [a, b] of mc.BODY_LINES) {
              const p = pt(a);
              const q = pt(b);
              if (!p || !q) continue;
              ctx.moveTo(p[0] * k, p[1] * k);
              ctx.lineTo(q[0] * k, q[1] * k);
            }
            ctx.stroke();
          };
          const f = Math.min(frame, track.frames - 1);
          lines((j) => {
            const o = (f * mc.N + j) * 3;
            return (track.image[o + 2] as number) >= 0.5 ? [track.image[o] as number, track.image[o + 1] as number] : null;
          }, '#58a6ff');
          const cam = result?.cameras?.[i];
          if (cam && sources.length > 1)
            lines((j) => {
              const p = mc.pointAt(result.motion.points, f, j);
              return p.every(Number.isFinite) ? mc.project(cam, p) : null;
            }, '#f0883e');
        }
      })();
    }, 80);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [frame, result, still, tracked, sources]);
  return (
    <div class="mc-views">
      {sources.map((s, i) => (
        <figure key={s.id} class="mc-view">
          <canvas
            ref={(el) => {
              canvases.current[i] = el;
            }}
            width={320}
            height={180}
          />
          <figcaption>
            {i + 1}. {s.name}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ recorder -- */

const SIZES = ['640x480', '1280x720', '1920x1080'] as const;

function Recorder({ onDone, onClose }: { onDone: (sources: Source[]) => void; onClose: () => void }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [chosen, setChosen] = useState<CameraChoice[]>([]);
  const [size, setSize] = useState<(typeof SIZES)[number]>('1280x720');
  const [rate, setRate] = useState(30);
  const [sound, setSound] = useState(true);
  const [live, setLive] = useState<{ id: string; label: string; stream: MediaStream }[]>([]);
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  const recs = useRef<{ rec: MediaRecorder; chunks: Blob[]; start: number }[]>([]);
  const audio = useRef<MediaStream | null>(null);
  const streams = useRef<MediaStream[]>([]);

  const stopAll = () => {
    for (const s of streams.current) for (const t of s.getTracks()) t.stop();
    for (const t of audio.current?.getTracks() ?? []) t.stop();
    streams.current = [];
    audio.current = null;
  };

  const look = () =>
    attempt(async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This system web view cannot use cameras.');
      if (!streams.current.length) {
        // Asking once lets the cameras' names show.
        const probe = await navigator.mediaDevices.getUserMedia({ video: true }).catch((error: unknown) => {
          throw cameraError(error);
        });
        for (const t of probe.getTracks()) t.stop();
      }
      const list = await listCameras(navigator.mediaDevices);
      setDevices(list);
      setChosen((old) => {
        const kept = old.filter((c) => findCamera(list, c));
        return kept.length ? kept : list.slice(0, 1).map((d) => ({ id: d.deviceId, label: d.label }));
      });
    });

  useEffect(() => {
    void look();
    return stopAll;
  }, []);

  // Ids can change under some web views (see lib/camera), so a choice is matched to the list by id, then by name.
  const chosenIds = chosen.map((c) => findCamera(devices, c)?.deviceId ?? c.id);

  useEffect(() => {
    if (since === null) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [since]);

  const start = () =>
    attempt(async () => {
      stopAll();
      setLive([]);
      const [w, h] = size.split('x').map(Number);
      const opened: (OpenedCamera & { asked: string })[] = [];
      const failed: Error[] = [];
      for (const choice of chosen) {
        try {
          const cam = await openCamera(navigator.mediaDevices, choice, { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: rate } });
          opened.push({ ...cam, asked: choice.label ?? '' });
        } catch (error) {
          failed.push(cameraError(error, choice.label));
        }
      }
      if (!opened.length) throw failed[0] ?? new Error('Choose a camera first.');
      const repeats = new Set(repeatedCameras(opened));
      for (const i of repeats) for (const t of opened[i].stream.getTracks()) t.stop();
      const kept = opened.filter((_, i) => !repeats.has(i));
      streams.current = kept.map((c) => c.stream);
      const notes = [
        ...failed.map((e) => e.message),
        ...kept.filter((c) => !c.same).map((c) => `Asked for “${c.asked}”, but the system opened “${c.label}”.`),
        ...[...repeats].map(
          (i) => `“${opened[i].label || opened[i].asked}” opened twice, so the repeat was closed: the system could not tell the cameras apart this time. Start the cameras again to retry.`,
        ),
      ];
      if (notes.length) notify(notes.join(' '), failed.length ? 'error' : 'info');
      if (sound) audio.current = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
      setLive(kept.map((c, i) => ({ id: `${i}:${c.id}`, label: c.label || `Camera ${i + 1}`, stream: c.stream })));
    });

  const record = () =>
    attempt(async () => {
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
      const started: Promise<void>[] = [];
      recs.current = live.map((l) => {
        // The same sound in every recording lets them be lined up exactly afterwards.
        const tracks = [...l.stream.getVideoTracks(), ...(audio.current?.getAudioTracks().map((t) => t.clone()) ?? [])];
        const rec = new MediaRecorder(new MediaStream(tracks), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 8_000_000 });
        const entry = { rec, chunks: [] as Blob[], start: 0 };
        rec.ondataavailable = (e) => {
          if (e.data.size) entry.chunks.push(e.data);
        };
        started.push(
          new Promise((resolve) => {
            rec.onstart = () => {
              entry.start = performance.now();
              resolve();
            };
          }),
        );
        rec.start(1000);
        return entry;
      });
      await Promise.all(started);
      setSince(performance.now());
    });

  const finish = () =>
    attempt(async () => {
      await Promise.all(
        recs.current.map(
          (e) =>
            new Promise<void>((resolve) => {
              e.rec.onstop = () => resolve();
              e.rec.stop();
            }),
        ),
      );
      const latest = Math.max(...recs.current.map((e) => e.start));
      const out: Source[] = [];
      for (const [i, e] of recs.current.entries()) {
        const type = e.rec.mimeType || 'video/webm';
        out.push(await makeSource(new Blob(e.chunks, { type }), `camera-${i + 1}.${type.includes('mp4') ? 'mp4' : 'webm'}`, (latest - e.start) / 1000));
      }
      stopAll();
      setLive([]);
      setSince(null);
      onDone(out);
    });

  return (
    <section class="mc-recorder" aria-label="Record from cameras" data-testid="mc-recorder">
      <div class="mc-row">
        <strong>Record from cameras</strong>
        <button
          type="button"
          class="icon-button"
          aria-label="Close the recorder"
          onClick={() => {
            stopAll();
            onClose();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      {!devices.length && <p class="tone-muted">Looking for cameras…</p>}
      <fieldset class="mc-cams" disabled={since !== null}>
        <legend>Cameras (up to four)</legend>
        {devices.map((d, i) => {
          const on = chosenIds.includes(d.deviceId);
          return (
            <label key={d.deviceId || i} class="mc-check">
              <input
                type="checkbox"
                checked={on}
                disabled={!on && chosen.length >= 4}
                onChange={(e) => setChosen(e.currentTarget.checked ? [...chosen, { id: d.deviceId, label: d.label }] : chosen.filter((_, k) => chosenIds[k] !== d.deviceId))}
              />{' '}
              {d.label || `Camera ${i + 1}`}
            </label>
          );
        })}
        <button type="button" class="button button-quiet" onClick={() => void look()} data-testid="mc-list-cams">
          List the cameras again
        </button>
      </fieldset>
      <div class="mc-row">
        <label class="mc-field">
          <span>Size</span>
          <select class="input" value={size} disabled={since !== null} onChange={(e) => setSize(e.currentTarget.value as (typeof SIZES)[number])}>
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s.replace('x', ' × ')}
              </option>
            ))}
          </select>
        </label>
        <label class="mc-field">
          <span>Frames a second</span>
          <select class="input" value={rate} disabled={since !== null} onChange={(e) => setRate(Number(e.currentTarget.value))}>
            {[24, 30, 60].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label class="mc-check">
          <input type="checkbox" checked={sound} disabled={since !== null} onChange={(e) => setSound(e.currentTarget.checked)} /> Record sound too, to line the cameras up exactly
        </label>
      </div>
      <div class="mc-row">
        {since === null ? (
          <>
            <button type="button" class="button" disabled={!chosen.length} onClick={start} data-testid="mc-start-cams">
              {live.length ? 'Restart the cameras' : 'Start the cameras'}
            </button>
            <button type="button" class="button button-primary" disabled={!live.length} onClick={record} data-testid="mc-record">
              Record
            </button>
          </>
        ) : (
          <>
            <button type="button" class="button button-primary" onClick={finish} data-testid="mc-stop">
              Stop and use the recordings
            </button>
            <span class="mc-recording" role="status">
              Recording · {Math.floor((performance.now() - since) / 1000)} s
            </span>
          </>
        )}
      </div>
      <div class="mc-live">
        {live.map((l) => (
          <figure key={l.id} class="mc-view">
            <video
              autoPlay
              muted
              playsInline
              ref={(el) => {
                if (el && el.srcObject !== l.stream) el.srcObject = l.stream;
              }}
            />
            <figcaption>{l.label}</figcaption>
          </figure>
        ))}
      </div>
      <p class="tone-muted">Stand where every camera sees all of you, from head to feet. Walk about, turn and move your arms for a few seconds: the cameras are worked out from that.</p>
    </section>
  );
}

/* ---------------------------------------------------------------- tool -- */

type Export = 'bvh' | 'csv' | 'trc' | 'npy' | 'glb' | 'json' | 'toml';

const EXPORTS: readonly (readonly [Export, string])[] = [
  ['bvh', 'BVH animation (Blender, MotionBuilder)'],
  ['glb', 'GLB 3D model with the animation'],
  ['csv', 'CSV of every landmark (millimetres, as FreeMoCap)'],
  ['npy', 'NumPy array (millimetres, as FreeMoCap)'],
  ['trc', 'TRC markers for OpenSim (millimetres)'],
  ['json', 'JSON (metres)'],
  ['toml', 'Camera calibration (FreeMoCap / Anipose .toml)'],
];

function MotionCapture({ toolId }: { toolId: string }) {
  const [st, setSt] = usePersistentState(toolId, readSettings, (s: Settings): Values => ({ ...s }));
  const set = (patch: Partial<Settings>) => setSt((s) => ({ ...s, ...patch }));
  const models = useModels();
  const heavyItem = models.status?.items.find((i) => i.id === HEAVY_MODEL);
  const heavyReady = !!heavyItem?.installed;
  const [sources, setSources] = useState<Source[]>([]);
  const [recorder, setRecorder] = useState(false);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const [cal, setCal] = useState<Calibration | null>(null);
  const [calMode, setCalMode] = useState<'person' | 'file' | 'board'>('person');
  const [boardRange, setBoardRange] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState<{ text: string; done: number; total: number } | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const stop = useRef(false);
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  useEffect(
    () => () => {
      for (const s of sourcesRef.current) URL.revokeObjectURL(s.url);
    },
    [],
  );

  const span = sharedSpan(sources);
  const [from, to] = range ?? span;

  const forget = () => {
    setTracked(null);
    setCal(null);
    setFrame(0);
    setPlaying(false);
  };

  const addVideos = () =>
    attempt(async () => {
      const files = await pickFiles('video/*,.mp4,.webm,.mov,.mkv,.avi,.m4v');
      if (!files.length) return;
      if (sources.length + files.length > 4) throw new Error('Up to four videos at a time.');
      const added: Source[] = [];
      for (const f of files) added.push(await makeSource(f, f.name));
      setSources([...sources, ...added]);
      setRange(null);
      forget();
    });

  const remove = (id: string) => {
    const s = sources.find((x) => x.id === id);
    if (s) URL.revokeObjectURL(s.url);
    setSources(sources.filter((x) => x.id !== id));
    setRange(null);
    forget();
  };

  const setOffset = (id: string, offset: number) => {
    setSources(sources.map((s) => (s.id === id ? { ...s, offset } : s)));
    setRange(null);
    forget();
  };

  const lineUpBySound = () =>
    attempt(async () => {
      setBusy({ text: 'Listening to the videos…', done: 0, total: sources.length });
      try {
        const envs: (Float32Array | null)[] = [];
        for (const s of sources) envs.push(await onsets(s.blob));
        const first = envs[0];
        if (!first) throw new Error('The first video has no sound to line the others up by.');
        const missing: string[] = [];
        const next = sources.map((s, i) => {
          if (i === 0) return s;
          const env = envs[i];
          const shift = env ? bestShift(first, env) : null;
          if (shift === null) {
            missing.push(s.name);
            return s;
          }
          return { ...s, offset: (sources[0] as Source).offset + shift / 100 };
        });
        setSources(next);
        setRange(null);
        forget();
        notify(missing.length ? `Lined up, except ${missing.join(', ')}, which has no sound to match.` : 'Lined up by their sound.');
      } finally {
        setBusy(null);
      }
    });

  const findPerson = () =>
    attempt(async () => {
      const fps = st.fps;
      const frames = Math.max(1, Math.floor((to - from) * fps + 1e-6) + 1);
      if (to <= from) throw new Error('The videos do not overlap in time. Check where each one starts.');
      if (frames > 18_000) throw new Error('That is more than ten minutes at this frame rate. Choose a shorter stretch.');
      if (st.model === 'heavy' && !heavyReady) throw new Error('Download the Heavy model first (below the choice of model), or choose Accurate.');
      stop.current = false;
      setBusy({ text: 'Starting MediaPipe…', done: 0, total: frames * sources.length });
      const finder = await createPoseFinder({ model: st.model, smooth: true });
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This system web view cannot draw pictures.');
      try {
        const out: mc.Track[] = [];
        for (const [ci, s] of sources.entries()) {
          finder.reset();
          const track = mc.emptyTrack(s.name, s.width, s.height, frames);
          const v = await openVideo(s.url);
          const k = Math.min(1, 1280 / Math.max(s.width, s.height));
          canvas.width = Math.round(s.width * k);
          canvas.height = Math.round(s.height * k);
          try {
            for (let f = 0; f < frames; f++) {
              if (stop.current) throw new Error('Stopped.');
              const t = from + f / fps + s.offset;
              if (t >= 0 && t <= s.duration) {
                await seek(v, t);
                ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                const r = await finder.find(canvas);
                if (r)
                  for (let j = 0; j < mc.N; j++) {
                    const p = r.image[j];
                    const w = r.world[j];
                    const o = (f * mc.N + j) * 3;
                    if (p) track.image.set([p.x * s.width, p.y * s.height, p.v], o);
                    if (w) track.world.set([w.x, w.y, w.z], o);
                  }
              }
              if (f % 3 === 0) setBusy({ text: `Finding the person in ${s.name}…`, done: ci * frames + f, total: frames * sources.length });
            }
          } finally {
            closeVideo(v);
          }
          out.push(track);
        }
        setTracked({ tracks: out, fps, start: from });
        setCal(null);
        setFrame(0);
        const missed = out.filter((t) => found(t) < 0.5).map((t) => t.name);
        notify(missed.length ? `The person was hard to find in ${missed.join(', ')}. Check the lighting and that the whole body is in view.` : 'Found the person in the videos.');
      } finally {
        await finder.close().catch(() => undefined);
        setBusy(null);
      }
    });

  const calibrate = () =>
    attempt(async () => {
      if (!tracked) return;
      setBusy({ text: 'Working out where the cameras are…', done: 0, total: 100 });
      const worker = new Worker(new URL('../../lib/mocap.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-mocap' });
      try {
        const report = await new Promise<mc.CalibrationReport>((resolve, reject) => {
          worker.onmessage = (e: MessageEvent<CalibrationMessage>) => {
            const m = e.data;
            if ('progress' in m) setBusy({ text: 'Working out where the cameras are…', done: Math.round(m.progress * 100), total: 100 });
            else if ('report' in m) resolve(m.report);
            else reject(new Error(m.error));
          };
          worker.onerror = (e) => reject(new Error(e.message || 'The calibration stopped.'));
          worker.postMessage({ tracks: tracked.tracks, fov: st.fov });
        });
        setCal({ cameras: report.cameras, error: report.error, from: 'person' });
        const worst = Math.max(...report.error);
        notify(worst > 8 ? `The cameras fit loosely (up to ${worst.toFixed(1)} pixels off). Check the videos are in step and the field of view is near.` : 'Found where the cameras are.');
      } finally {
        worker.terminate();
        setBusy(null);
      }
    });

  const loadCalibration = () =>
    attempt(async () => {
      const [file] = await pickFiles('.toml');
      if (!file) return;
      const { cameras, units } = mc.readCalibration(parseToml(await file.text()) as Record<string, unknown>, 'auto');
      if (cameras.length !== sources.length) throw new Error(`The file describes ${cameras.length} cameras but there are ${sources.length} videos. They are matched in order.`);
      // A calibration made at another picture size still fits once scaled.
      const fitted = cameras.map((c, i) => {
        const s = sources[i] as Source;
        if (!c.width || (c.width === s.width && c.height === s.height)) return c;
        const kx = s.width / c.width;
        const ky = s.height / c.height;
        return { ...c, width: s.width, height: s.height, fx: c.fx * kx, cx: c.cx * kx, fy: c.fy * ky, cy: c.cy * ky };
      });
      setCal({ cameras: fitted, error: [], from: 'file', units });
      notify(`Read ${cameras.length} cameras from ${file.name} (distances in ${units === 'mm' ? 'millimetres' : 'metres'}).`);
    });

  const board = boardOf(st);
  const [boardFrom, boardTo] = boardRange ?? [span[0], Math.min(span[1], span[0] + 20)];

  const printBoard = () =>
    attempt(async () => {
      const problem = boardProblem(board);
      if (problem) throw new Error(problem);
      setBusy({ text: 'Drawing the board…', done: 0, total: 1 });
      const w = boardWorker();
      try {
        await w.ask(w.start(board));
        // About 300 dots an inch, so the markers print sharp.
        const pixels = Math.max(60, Math.min(600, Math.round((board.square * 1000 * 300) / 25.4)));
        const picture = await w.ask({ kind: 'picture', pixels, margin: 0 });
        if (picture.kind !== 'picture') throw new Error('The board could not be drawn.');
        const { bytes, paper } = await boardPdf(board, picture);
        const out = await saveFile(`charuco-${board.columns}x${board.rows}-${+(board.square * 1000).toFixed(1)}mm.pdf`, bytes, 'application/pdf');
        if (out.saved) notify(`Saved the board (${paper}) to ${out.location}. Print it at actual size.`);
      } finally {
        w.close();
        setBusy(null);
      }
    });

  const calibrateWithBoard = () =>
    attempt(async () => {
      const problem = boardProblem(board);
      if (problem) throw new Error(problem);
      if (sources.length < 2) throw new Error('Putting cameras together needs at least two videos.');
      if (boardTo <= boardFrom) throw new Error('Give the time when the board is in view: “to” must come after “from”.');
      const count = Math.max(4, Math.min(120, Math.round((boardTo - boardFrom) * 4) + 1));
      const times = Array.from({ length: count }, (_, k) => boardFrom + ((boardTo - boardFrom) * k) / Math.max(1, count - 1));
      stop.current = false;
      setBusy({ text: 'Starting OpenCV…', done: 0, total: count * sources.length });
      const w = boardWorker();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('This system web view cannot draw pictures.');
      try {
        await w.ask(w.start(board));
        for (const [ci, s] of sources.entries()) {
          const v = await openVideo(s.url);
          const k = Math.min(1, 1280 / Math.max(s.width, s.height));
          canvas.width = Math.round(s.width * k);
          canvas.height = Math.round(s.height * k);
          try {
            for (const [f, time] of times.entries()) {
              if (stop.current) throw new Error('Stopped.');
              const t = time + s.offset;
              if (t < 0 || t > s.duration) continue;
              await seek(v, t);
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer;
              await w.ask({ kind: 'frame', cam: ci, frame: f, width: canvas.width, height: canvas.height, scale: 1 / k, rgba }, [rgba]);
              if (f % 4 === 0) setBusy({ text: `Finding the board in ${s.name}…`, done: ci * count + f, total: count * sources.length });
            }
          } finally {
            closeVideo(v);
          }
        }
        setBusy({ text: 'Fitting the lenses and putting the cameras together…', done: count * sources.length, total: count * sources.length });
        const reply = await w.ask({ kind: 'solve', cameras: sources.map((s) => ({ name: s.name, width: s.width, height: s.height })), fov: st.fov, frames: count });
        if (reply.kind !== 'report') throw new Error('The calibration did not finish.');
        const report = reply.report;
        setCal({ cameras: report.cameras, error: report.error, from: 'board', board: report });
        notify(
          report.warnings.length
            ? `Found where the cameras are; ${report.warnings.length === 1 ? 'one thing' : `${report.warnings.length} things`} to check below.`
            : 'Found where the cameras are, from the board.',
        );
      } finally {
        w.close();
        setBusy(null);
      }
    });

  const result = useMemo(() => {
    if (!tracked) return null;
    try {
      return makeMotion(tracked, cal, st);
    } catch (e) {
      return { failed: errorMessage(e) };
    }
  }, [tracked, cal, st.follow, st.fov, st.fill, st.cutoff, st.height]);
  const motion = result && 'motion' in result ? result : null;
  const frames = motion?.motion.frames ?? 0;

  useEffect(() => {
    if (!playing || !motion) return;
    let raf = 0;
    let last = performance.now();
    let at = frame;
    const step = (now: number) => {
      at = (at + ((now - last) / 1000) * motion.motion.fps * speed) % frames;
      last = now;
      setFrame(Math.floor(at));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, motion, speed]);

  const exportAs = (kind: Export) =>
    attempt(async () => {
      if (!motion) return;
      const base = (sources[0]?.name ?? 'motion').replace(/\.[^.]+$/, '') || 'motion';
      const save = async (name: string, data: string | Uint8Array, mime: string) => {
        const out = await saveFile(name, data, mime);
        if (out.saved) notify(`Saved to ${out.location}`);
      };
      const m = motion.motion;
      if (kind === 'bvh') await save(`${base}.bvh`, mc.toBvh(m), 'text/plain');
      else if (kind === 'csv') await save(`${base}_body_3d_xyz.csv`, mc.toCsv(m, motion.com), 'text/csv');
      else if (kind === 'npy') await save(`${base}_body_3d_xyz.npy`, mc.toNpy(m), 'application/octet-stream');
      else if (kind === 'trc') await save(`${base}.trc`, mc.toTrc(m, `${base}.trc`), 'text/plain');
      else if (kind === 'glb') await save(`${base}.glb`, mc.toGlb(m, st.com ? motion.com : undefined), 'model/gltf-binary');
      else if (kind === 'toml') {
        if (!motion.cameras || sources.length < 2) throw new Error('There is no calibration to save: it needs two or more cameras.');
        await save(`${base}_calibration.toml`, mc.writeCalibration(motion.cameras, cal?.error.length ? Math.max(...cal.error) : undefined), 'application/toml');
      } else {
        const r4 = (v: number) => (Number.isFinite(v) ? Math.round(v * 10_000) / 10_000 : null);
        const json = {
          format: 'benchtop-motion',
          version: 1,
          fps: m.fps,
          units: 'metres',
          axes: 'Y up, floor at Y = 0, first camera on the +Z side',
          landmarks: mc.LANDMARKS,
          frames: Array.from({ length: m.frames }, (_, f) => Array.from({ length: mc.N }, (_, j) => mc.pointAt(m.points, f, j).map(r4))),
          centreOfMass: Array.from({ length: m.frames }, (_, f) => [0, 1, 2].map((k) => r4(motion.com[f * 3 + k] as number))),
          cameras: motion.cameras,
        };
        await save(`${base}.json`, JSON.stringify(json), 'application/json');
      }
    });

  const saveSession = () =>
    attempt(async () => {
      if (!sources.length) return;
      setBusy({ text: 'Saving the session…', done: 0, total: 1 });
      try {
        const entries: Zippable = {};
        const meta = {
          format: 'benchtop-mocap',
          version: 1,
          settings: st,
          range: [from, to],
          sources: [] as Record<string, unknown>[],
          tracked: tracked ? { fps: tracked.fps, start: tracked.start, tracks: tracked.tracks.map((t) => ({ name: t.name, width: t.width, height: t.height, frames: t.frames })) } : null,
          calibration: cal,
        };
        for (const [i, s] of sources.entries()) {
          const file = `videos/${i}-${s.name.replace(/[^\w.-]+/g, '_')}`;
          entries[file] = [new Uint8Array(await s.blob.arrayBuffer()), { level: 0 }];
          meta.sources.push({ name: s.name, file, type: s.blob.type, offset: s.offset });
        }
        tracked?.tracks.forEach((t, i) => {
          entries[`tracks/${i}-image.f32`] = new Uint8Array(t.image.buffer.slice(0));
          entries[`tracks/${i}-world.f32`] = new Uint8Array(t.world.buffer.slice(0));
        });
        entries['session.json'] = strToU8(JSON.stringify(meta, null, 1));
        const out = await saveFile('motion-capture.bmocap', zipSync(entries), 'application/zip');
        if (out.saved) notify(`Saved to ${out.location}`);
      } finally {
        setBusy(null);
      }
    });

  const openSession = () =>
    attempt(async () => {
      const [file] = await pickFiles('.bmocap');
      if (!file) return;
      const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
      const json = zip['session.json'];
      if (!json) throw new Error('This is not a Motion Capture session.');
      const meta = JSON.parse(strFromU8(json));
      if (meta?.format !== 'benchtop-mocap') throw new Error('This is not a Motion Capture session.');
      const loaded: Source[] = [];
      for (const s of Array.isArray(meta.sources) ? meta.sources : []) {
        const bytes = typeof s?.file === 'string' ? zip[s.file] : undefined;
        if (!bytes) continue;
        loaded.push(await makeSource(new Blob([bytes], { type: typeof s.type === 'string' ? s.type : 'video/mp4' }), String(s.name ?? 'video'), Number(s.offset) || 0));
      }
      for (const s of sources) URL.revokeObjectURL(s.url);
      setSources(loaded);
      setRange(Array.isArray(meta.range) && meta.range.length === 2 ? [Number(meta.range[0]), Number(meta.range[1])] : null);
      setSt(readSettings(meta.settings));
      let t: Tracked | null = null;
      if (meta.tracked && Array.isArray(meta.tracked.tracks)) {
        const tracks = (meta.tracked.tracks as { name: string; width: number; height: number; frames: number }[]).map((x, i) => {
          const image = zip[`tracks/${i}-image.f32`];
          const world = zip[`tracks/${i}-world.f32`];
          const n = x.frames * mc.N * 3;
          if (!image || !world || image.length !== n * 4 || world.length !== n * 4) throw new Error('The session’s tracks are damaged.');
          return {
            name: String(x.name),
            width: Number(x.width),
            height: Number(x.height),
            frames: Number(x.frames),
            image: new Float32Array(image.slice().buffer),
            world: new Float32Array(world.slice().buffer),
          };
        });
        t = { tracks, fps: Number(meta.tracked.fps) || 30, start: Number(meta.tracked.start) || 0 };
      }
      setTracked(t);
      const c = meta.calibration;
      setCal(
        c && Array.isArray(c.cameras)
          ? {
              cameras: c.cameras.map((x: mc.Camera) => ({ ...x, R: Array.from(x.R), t: [x.t[0], x.t[1], x.t[2]], dist: Array.from(x.dist ?? []) })),
              error: Array.isArray(c.error) ? c.error.map(Number) : [],
              from: c.from === 'file' || c.from === 'board' ? c.from : 'person',
              ...(c.from === 'board' && boardReportFrom(c.board) ? { board: boardReportFrom(c.board) as BoardReport } : {}),
            }
          : null,
      );
      setFrame(0);
      notify(`Opened ${file.name}`);
    });

  const many = sources.length > 1;
  const canFind = sources.length > 0 && to > from && !busy;

  return (
    <div class="mc-studio" data-testid="motion-capture">
      <section class="mc-step" aria-labelledby="mc-s1">
        <h3 id="mc-s1">1. Videos</h3>
        <div class="mc-row">
          <button type="button" class="button" onClick={() => setRecorder(true)} disabled={recorder || !!busy} data-testid="mc-open-recorder">
            Record from cameras…
          </button>
          <button type="button" class="button" onClick={addVideos} disabled={!!busy || sources.length >= 4} data-testid="mc-add">
            <Icon name="plus" size={14} /> Add videos…
          </button>
          <button type="button" class="button" onClick={openSession} disabled={!!busy} data-testid="mc-open">
            <Icon name="open" size={14} /> Open session…
          </button>
          <button type="button" class="button" onClick={saveSession} disabled={!sources.length || !!busy} data-testid="mc-save">
            <Icon name="save" size={14} /> Save session…
          </button>
        </div>
        {recorder && (
          <Recorder
            onClose={() => setRecorder(false)}
            onDone={(list) => {
              setRecorder(false);
              setSources([...sources, ...list].slice(0, 4));
              setRange(null);
              forget();
            }}
          />
        )}
        {sources.length > 0 ? (
          <table class="mc-sources" data-testid="mc-sources">
            <thead>
              <tr>
                <th scope="col">Camera</th>
                <th scope="col">Video</th>
                <th scope="col">Length</th>
                <th scope="col">Starts at (s)</th>
                <th scope="col">
                  <span class="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s, i) => (
                <tr key={s.id}>
                  <td>{i + 1}</td>
                  <td>
                    {s.name}
                    <span class="tone-muted">
                      {' '}
                      · {s.width} × {s.height}
                    </span>
                  </td>
                  <td>{s.duration.toFixed(1)} s</td>
                  <td>
                    <input
                      class="input mc-offset"
                      type="number"
                      step={0.01}
                      value={(-s.offset).toFixed(2)}
                      aria-label={`Where ${s.name} starts on the shared timeline`}
                      onChange={(e) => setOffset(s.id, -Number(e.currentTarget.value) || 0)}
                    />
                  </td>
                  <td>
                    <button type="button" class="icon-button" aria-label={`Remove ${s.name}`} onClick={() => remove(s.id)}>
                      <Icon name="trash" size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          !recorder && <p class="tone-muted">Record with one to four webcams, or add videos of the same moment from different sides. One camera gives a good estimate; two or more give real depth.</p>
        )}
        {many && (
          <div class="mc-row">
            <button type="button" class="button button-small" onClick={lineUpBySound} disabled={!!busy} data-testid="mc-sync">
              Line up by sound
            </button>
            <span class="tone-muted">Clap once in view of every camera when you start; the videos are lined up by the clap.</span>
          </div>
        )}
      </section>

      {sources.length > 0 && (
        <section class="mc-step" aria-labelledby="mc-s2">
          <h3 id="mc-s2">2. Find the person</h3>
          <div class="mc-row">
            <Segmented
              label="Model"
              value={st.model}
              choices={[
                { value: 'lite', label: 'Fast' },
                { value: 'full', label: 'Accurate' },
                { value: 'heavy', label: 'Most accurate' },
              ]}
              onChange={(model) => set({ model })}
            />
            <label class="mc-field">
              <span>Frames a second</span>
              <select class="input" value={st.fps} onChange={(e) => set({ fps: Number(e.currentTarget.value) })}>
                {[10, 15, 24, 25, 30, 50, 60].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label class="mc-field">
              <span>From (s)</span>
              <input
                class="input mc-offset"
                type="number"
                step={0.1}
                min={span[0]}
                max={span[1]}
                value={from.toFixed(1)}
                onChange={(e) => setRange([Math.max(span[0], Number(e.currentTarget.value) || 0), to])}
              />
            </label>
            <label class="mc-field">
              <span>To (s)</span>
              <input
                class="input mc-offset"
                type="number"
                step={0.1}
                min={span[0]}
                max={span[1]}
                value={to.toFixed(1)}
                onChange={(e) => setRange([from, Math.min(span[1], Number(e.currentTarget.value) || 0)])}
              />
            </label>
            <button type="button" class="button button-primary" onClick={findPerson} disabled={!canFind} data-testid="mc-find">
              Find the person
            </button>
          </div>
          {st.model === 'heavy' &&
            (!isDesktop ? (
              <p class="tone-muted" data-testid="mc-heavy">
                Most accurate uses MediaPipe’s Heavy model, which the desktop app downloads once (28 MB). Here, choose Fast or Accurate.
              </p>
            ) : heavyItem && !heavyItem.installed ? (
              <ul class="ai-model-list mc-heavy" data-testid="mc-heavy">
                <ModelRow item={heavyItem} p={models.progress[HEAVY_MODEL]} />
              </ul>
            ) : null)}
          {tracked && (
            <p class="tone-muted" data-testid="mc-found">
              {tracked.tracks.map((t, i) => `Camera ${i + 1}: in ${Math.round(found(t) * 100)} % of ${t.frames} frames`).join(' · ')}
            </p>
          )}
        </section>
      )}

      {busy && (
        <div class="mc-busy" role="status" data-testid="mc-busy">
          <span>{busy.text}</span>
          <progress max={busy.total || 1} value={busy.done} />
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              stop.current = true;
            }}
          >
            Stop
          </button>
        </div>
      )}

      {tracked && (
        <section class="mc-step" aria-labelledby="mc-s3">
          <h3 id="mc-s3">3. Cameras</h3>
          {tracked.tracks.length === 1 ? (
            <div class="mc-row">
              <span class="tone-muted">One camera: depth comes from MediaPipe’s body model.</span>
              <label class="mc-check">
                <input type="checkbox" checked={st.follow} onChange={(e) => set({ follow: e.currentTarget.checked })} /> Follow the person around the room
              </label>
              <label class="mc-field">
                <span>Lens field of view (°)</span>
                <input class="input mc-offset" type="number" min={20} max={150} value={st.fov} onChange={(e) => set({ fov: Number(e.currentTarget.value) || 65 })} />
              </label>
            </div>
          ) : (
            <>
              <div class="mc-row">
                <Segmented
                  label="How to find the cameras"
                  value={calMode}
                  choices={[
                    { value: 'person', label: 'From the person moving' },
                    { value: 'board', label: 'From a ChArUco board' },
                    { value: 'file', label: 'From a calibration file' },
                  ]}
                  onChange={setCalMode}
                />
                {calMode === 'board' ? (
                  <button type="button" class="button" onClick={printBoard} disabled={!!busy} data-testid="mc-board-print">
                    Print the board…
                  </button>
                ) : calMode === 'person' ? (
                  <>
                    <label class="mc-field">
                      <span>Lens field of view, roughly (°)</span>
                      <input class="input mc-offset" type="number" min={20} max={150} value={st.fov} onChange={(e) => set({ fov: Number(e.currentTarget.value) || 65 })} />
                    </label>
                    <button type="button" class="button button-primary" onClick={calibrate} disabled={!!busy} data-testid="mc-calibrate">
                      Work out where the cameras are
                    </button>
                  </>
                ) : (
                  <button type="button" class="button button-primary" onClick={loadCalibration} disabled={!!busy} data-testid="mc-calibration-file">
                    Open a .toml calibration…
                  </button>
                )}
              </div>
              {calMode === 'board' && (
                <>
                  <div class="mc-row" data-testid="mc-board">
                    <label class="mc-field">
                      <span>Squares across</span>
                      <input class="input mc-offset" type="number" min={3} max={30} value={st.boardColumns} onChange={(e) => set({ boardColumns: Math.round(Number(e.currentTarget.value)) || 7 })} />
                    </label>
                    <label class="mc-field">
                      <span>Squares down</span>
                      <input class="input mc-offset" type="number" min={3} max={30} value={st.boardRows} onChange={(e) => set({ boardRows: Math.round(Number(e.currentTarget.value)) || 5 })} />
                    </label>
                    <label class="mc-field">
                      <span>Square (mm, as printed)</span>
                      <input
                        class="input mc-offset"
                        type="number"
                        min={2}
                        max={1000}
                        step={0.1}
                        value={st.boardSquare}
                        onChange={(e) => {
                          const square = Number(e.currentTarget.value) || 39;
                          // The markers keep their share of the square.
                          set({ boardSquare: square, boardMarker: +((st.boardMarker / st.boardSquare) * square).toFixed(2) });
                        }}
                        data-testid="mc-board-square"
                      />
                    </label>
                    <label class="mc-field">
                      <span>Marker (mm)</span>
                      <input class="input mc-offset" type="number" min={1} max={1000} step={0.1} value={st.boardMarker} onChange={(e) => set({ boardMarker: Number(e.currentTarget.value) || 31.2 })} />
                    </label>
                    <label class="mc-field">
                      <span>Dictionary</span>
                      <select class="input" value={st.boardDictionary} onChange={(e) => set({ boardDictionary: e.currentTarget.value as Dictionary })}>
                        {Object.keys(DICTIONARIES).map((d) => (
                          <option key={d} value={d}>
                            {d.replace('DICT_', '').replace('_', ', ')}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div class="mc-row">
                    <label class="mc-field">
                      <span>Board in view from (s)</span>
                      <input
                        class="input mc-offset"
                        type="number"
                        step={0.1}
                        min={span[0]}
                        max={span[1]}
                        value={boardFrom.toFixed(1)}
                        onChange={(e) => setBoardRange([Math.max(span[0], Number(e.currentTarget.value) || 0), boardTo])}
                        data-testid="mc-board-from"
                      />
                    </label>
                    <label class="mc-field">
                      <span>To (s)</span>
                      <input
                        class="input mc-offset"
                        type="number"
                        step={0.1}
                        min={span[0]}
                        max={span[1]}
                        value={boardTo.toFixed(1)}
                        onChange={(e) => setBoardRange([boardFrom, Math.min(span[1], Number(e.currentTarget.value) || 0)])}
                        data-testid="mc-board-to"
                      />
                    </label>
                    <button type="button" class="button button-primary" onClick={calibrateWithBoard} disabled={!!busy} data-testid="mc-board-go">
                      Find the board and the cameras
                    </button>
                  </div>
                  {boardProblem(board) && <p class="tone-bad">{boardProblem(board)}</p>}
                  <p class="tone-muted">
                    Print the board, keep it flat, and measure one square: enter what you measure. Before the person comes in, show the board to the cameras for half a minute or so, turned to
                    different angles and near enough to fill a good part of each picture, with every camera seeing it at the same time as another; give that stretch of time above.
                  </p>
                </>
              )}
              {cal && (
                <table class="mc-sources" data-testid="mc-cameras">
                  <thead>
                    <tr>
                      <th scope="col">Camera</th>
                      <th scope="col">Field of view</th>
                      <th scope="col">Distance from camera 1</th>
                      <th scope="col">Fit</th>
                      {cal.board && <th scope="col">Board seen</th>}
                      {cal.board && <th scope="col">Lens fit</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {(motion?.cameras ?? cal.cameras).map((c, i) => {
                      const first = mc.cameraCentre((motion?.cameras ?? cal.cameras)[0] as mc.Camera);
                      const here = mc.cameraCentre(c);
                      return (
                        <tr key={i}>
                          <td>
                            {i + 1}. {sources[i]?.name ?? c.name}
                          </td>
                          <td>{((2 * Math.atan(c.width / 2 / c.fx) * 180) / Math.PI).toFixed(1)}°</td>
                          <td>{i ? `${mc.length(mc.sub(here, first)).toFixed(2)} m` : '–'}</td>
                          <td>{cal.error[i] !== undefined ? `${(cal.error[i] as number).toFixed(cal.board ? 2 : 1)} px` : 'from file'}</td>
                          {cal.board && (
                            <td>
                              {cal.board.seen[i]} of {cal.board.frames} frames
                            </td>
                          )}
                          {cal.board && <td>{(cal.board.lens[i] as number).toFixed(2)} px</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {cal?.board && (
                <div class="mc-board-report" data-testid="mc-board-report">
                  <p class="tone-muted">
                    Seen together: {cal.board.shared.flatMap((row, i) => row.flatMap((n, j) => (j > i ? [`cameras ${i + 1} and ${j + 1}, ${n} frames`] : []))).join('; ')}. Distances are in metres,
                    from the board’s squares.
                  </p>
                  {cal.board.warnings.length > 0 && (
                    <ul class="mc-warnings">
                      {cal.board.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {!cal && calMode === 'person' && (
                <p class="tone-muted">
                  The cameras are worked out from where the body’s joints appear in each video at the same moments, so the person should move about and be seen whole by every camera.
                </p>
              )}
            </>
          )}
        </section>
      )}

      {tracked && result && 'failed' in result && (
        <p class="mc-error" role="alert">
          {result.failed}
        </p>
      )}

      {motion && (
        <section class="mc-step" aria-labelledby="mc-s4">
          <h3 id="mc-s4">4. Motion</h3>
          <div class="mc-motion">
            <div class="mc-stage">
              <Viewer result={motion} frame={Math.min(frame, frames - 1)} showCom={st.com} showCams={st.cameras} />
              <div class="mc-row mc-play">
                <button type="button" class="icon-button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)} data-testid="mc-play">
                  <Icon name={playing ? 'pause' : 'play'} size={16} />
                </button>
                <input
                  type="range"
                  class="mc-scrub"
                  min={0}
                  max={Math.max(0, frames - 1)}
                  value={Math.min(frame, frames - 1)}
                  aria-label="Frame"
                  onInput={(e) => {
                    setPlaying(false);
                    setFrame(Number(e.currentTarget.value));
                  }}
                  data-testid="mc-frame"
                />
                <span class="mc-time">
                  {(Math.min(frame, frames - 1) / motion.motion.fps).toFixed(2)} s · frame {Math.min(frame, frames - 1) + 1} of {frames}
                </span>
                <select class="input mc-speed" aria-label="Speed" value={speed} onChange={(e) => setSpeed(Number(e.currentTarget.value))}>
                  {[0.25, 0.5, 1, 2].map((x) => (
                    <option key={x} value={x}>
                      {x} ×
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <aside class="mc-options">
              <label class="mc-field">
                <span>Fill gaps up to (frames)</span>
                <input class="input" type="number" min={0} max={600} value={st.fill} onChange={(e) => set({ fill: Math.max(0, Number(e.currentTarget.value) || 0) })} />
              </label>
              <label class="mc-field">
                <span>Smooth above (Hz, 0 for none)</span>
                <input
                  class="input"
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  value={st.cutoff}
                  onChange={(e) => set({ cutoff: Math.max(0, Number(e.currentTarget.value) || 0) })}
                  data-testid="mc-cutoff"
                />
              </label>
              <label class="mc-field">
                <span>Person’s height (m, optional)</span>
                <input
                  class="input"
                  type="number"
                  min={0}
                  max={2.6}
                  step={0.01}
                  value={st.height || ''}
                  placeholder="From the body"
                  onChange={(e) => set({ height: Math.max(0, Number(e.currentTarget.value) || 0) })}
                />
              </label>
              <label class="mc-check">
                <input type="checkbox" checked={st.com} onChange={(e) => set({ com: e.currentTarget.checked })} /> Centre of mass
              </label>
              <label class="mc-check">
                <input type="checkbox" checked={st.cameras} onChange={(e) => set({ cameras: e.currentTarget.checked })} /> Cameras
              </label>
              <p class="tone-muted">
                Height: {mc.heightFromLimbs(motion.motion.points, frames).toFixed(2)} m, estimated from the limbs.
                {motion.error ? ` Cameras agree to ${median(Array.from(motion.error)).toFixed(1)} px on average.` : ''}
              </p>
              <select
                class="input"
                aria-label="Export"
                value=""
                onChange={(e) => {
                  const k = e.currentTarget.value as Export;
                  e.currentTarget.value = '';
                  if (k) void exportAs(k);
                }}
                data-testid="mc-export"
              >
                <option value="">Export…</option>
                {EXPORTS.filter(([k]) => k !== 'toml' || many).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </aside>
          </div>
          <CameraViews sources={sources} tracked={tracked as Tracked} result={motion} frame={Math.min(frame, frames - 1)} still={!playing} />
        </section>
      )}
    </div>
  );
}

function median(values: number[]): number {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? (v[v.length >> 1] as number) : Number.NaN;
}

export default defineWorkspaceTool(MotionCapture);
