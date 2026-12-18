/**
 * Globe & 360 Studio: pictures and videos made into equirectangular (360° by 180°) frames for
 * spherical displays, globes and 360° players — flat or curved panels placed on the globe and
 * repeated round it, world maps, fisheye lenses and cubemaps — previewed on a 3D globe or from
 * inside; dual-fisheye 360° camera footage stitched; and stereo 3D made from two pictures or
 * videos: side by side, top and bottom or anaglyph, 3D 360° and VR180.  Pictures are made here;
 * videos are made by FFmpeg in the desktop app (sphere.rs draws the same geometry), or recorded
 * as they play in the browser.
 */
import { geoEquirectangular, geoPath } from 'd3-geo';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatBytes } from '../../lib/bytes';
import { loadCountries } from '../../lib/mapmaker/countries';
import { DEFAULT_SOURCE, drawThrough, type Raster, type SourceKind, type SourceSpec, type TapMap, tapMap } from '../../lib/sphere/project';
import { composeStereo, STEREO_LAYOUTS, type StereoLayout, stackEyes } from '../../lib/sphere/stereo';
import { isDesktop, pickFile, readLocalFile, saveFile } from '../../platform';
import type { PickedFile } from '../../platform/ai';
import { mediaReport, onConvertProgress, revealResult, runConversion, stopConversion, videoFrame } from '../../platform/convert';
import { encodeCanvas } from '../../ui/canvas';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool, type Values } from '../types';
import { chooseFiles, has, usePrograms } from './_convert';
import type { GlobeMode, GlobeView } from './_globe-view';
import { clamp, Segmented, usePersistentState } from './_shared';

type Mode = 'globe' | 'camera' | 'stereo';
type GlobeKind = Exclude<SourceKind, 'dfisheye'>;
type Backdrop = 'colour' | 'earth' | 'picture' | 'transparent';
type View = GlobeMode | 'flat';
type StereoKind = 'pair' | '360' | 'vr180';
type StereoView = 'anaglyph' | 'layout' | 'blend' | 'wiggle';

interface Settings {
  readonly mode: Mode;
  readonly kind: GlobeKind;
  readonly hfov: number;
  readonly vfov: number;
  readonly keepShape: boolean;
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly repeat: number;
  readonly lens: number;
  readonly mercatorTop: number;
  readonly backdrop: Backdrop;
  readonly colour: string;
  readonly width: number;
  readonly view: View;
  readonly lensFov: number;
  readonly blend: number;
  readonly swap: boolean;
  readonly twoFiles: boolean;
  readonly backYaw: number;
  readonly backPitch: number;
  readonly backRoll: number;
  readonly camYaw: number;
  readonly camPitch: number;
  readonly camRoll: number;
  readonly stereoKind: StereoKind;
  readonly layout: StereoLayout;
  readonly dx: number;
  readonly dy: number;
  readonly swapEyes: boolean;
  readonly offset: number;
  readonly sound: 'left' | 'right' | 'none';
  readonly source360: 'equirect' | 'dfisheye';
  readonly topBottom: boolean;
  readonly rightYaw: number;
  readonly rightPitch: number;
  readonly rightRoll: number;
  readonly stereoView: StereoView;
  readonly codec: 'h264' | 'h265';
  readonly crf: number;
}

const GLOBE_KINDS: readonly { value: GlobeKind; label: string; hint: string }[] = [
  { value: 'flat', label: 'Flat picture or video (panel)', hint: 'Shown on a flat panel touching the globe, as if projected from its centre.' },
  { value: 'curved', label: 'Picture bent round the globe', hint: 'Its width and height are spans of longitude and latitude.' },
  { value: 'equirect', label: '360° or world map (equirectangular)', hint: 'Already wraps the whole globe: turn it to put a place in front.' },
  { value: 'mercator', label: 'World map in Mercator (pictures)', hint: 'Web maps and many wall maps: give the latitude at its top edge.' },
  { value: 'fisheye', label: 'Fisheye lens', hint: 'One round fisheye picture: give the lens’s field of view.' },
  { value: 'c3x2', label: 'Cubemap, 3 × 2', hint: 'Faces right, left, up / down, front, back (FFmpeg and Facebook order).' },
  { value: 'c6x1', label: 'Cubemap, 6 in a row', hint: 'Faces right, left, up, down, front, back.' },
  { value: 'eac', label: 'YouTube cubemap (EAC)', hint: 'Equi-angular cubemap, as YouTube stores 360° video.' },
];

const SIZES: readonly { value: number; label: string }[] = [
  { value: 2048, label: '2048 × 1024 (Science On a Sphere)' },
  { value: 4096, label: '4096 × 2048 (4K globe, 360° video)' },
  { value: 3840, label: '3840 × 1920 (UHD 360°)' },
  { value: 5760, label: '5760 × 2880 (6K 360°)' },
  { value: 7680, label: '7680 × 3840 (8K 360°, HEVC)' },
  { value: 1024, label: '1024 × 512 (quick look)' },
];

const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff'];
const VIDEOS = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'insv', 'mts', 'm2ts', '360'];
const PREVIEW_W = 1024;

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);

const read = (v: Values | undefined): Settings => ({
  mode: pick(v?.mode, ['globe', 'camera', 'stereo'], 'globe'),
  kind: pick(v?.kind, ['flat', 'curved', 'equirect', 'mercator', 'fisheye', 'c3x2', 'c6x1', 'eac'], 'flat'),
  hfov: num(v?.hfov, 70, 1, 360),
  vfov: num(v?.vfov, 45, 1, 180),
  keepShape: v?.keepShape !== false,
  yaw: num(v?.yaw, 0, -180, 180),
  pitch: num(v?.pitch, 0, -90, 90),
  roll: num(v?.roll, 0, -180, 180),
  repeat: num(v?.repeat, 1, 1, 6),
  lens: num(v?.lens, 190, 60, 360),
  mercatorTop: num(v?.mercatorTop, 85.0511, 30, 89.9),
  backdrop: pick(v?.backdrop, ['colour', 'earth', 'picture', 'transparent'], 'earth'),
  colour: typeof v?.colour === 'string' && /^#[0-9a-f]{6}$/i.test(v.colour) ? v.colour : '#000000',
  width: num(v?.width, 2048, 512, 8192),
  view: pick(v?.view, ['globe', 'inside', 'flat'], 'globe'),
  lensFov: num(v?.lensFov, 195, 180, 240),
  blend: num(v?.blend, 10, 0, 60),
  swap: v?.swap === true,
  twoFiles: v?.twoFiles === true,
  backYaw: num(v?.backYaw, 0, -20, 20),
  backPitch: num(v?.backPitch, 0, -20, 20),
  backRoll: num(v?.backRoll, 0, -20, 20),
  camYaw: num(v?.camYaw, 0, -180, 180),
  camPitch: num(v?.camPitch, 0, -90, 90),
  camRoll: num(v?.camRoll, 0, -180, 180),
  stereoKind: pick(v?.stereoKind, ['pair', '360', 'vr180'], 'pair'),
  layout: pick(v?.layout, ['sbs', 'sbs-half', 'tb', 'tb-half', 'anaglyph'], 'sbs'),
  dx: num(v?.dx, 0, -500, 500),
  dy: num(v?.dy, 0, -500, 500),
  swapEyes: v?.swapEyes === true,
  offset: num(v?.offset, 0, -600, 600),
  sound: pick(v?.sound, ['left', 'right', 'none'], 'left'),
  source360: pick(v?.source360, ['equirect', 'dfisheye'], 'equirect'),
  topBottom: v?.topBottom !== false,
  rightYaw: num(v?.rightYaw, 0, -30, 30),
  rightPitch: num(v?.rightPitch, 0, -30, 30),
  rightRoll: num(v?.rightRoll, 0, -30, 30),
  stereoView: pick(v?.stereoView, ['anaglyph', 'layout', 'blend', 'wiggle'], 'anaglyph'),
  codec: pick(v?.codec, ['h264', 'h265'], 'h264'),
  crf: num(v?.crf, 20, 12, 36),
});
const write = (s: Settings): Values => ({ ...s });

/* ------------------------------------------------------------------ media -- */

/** A picture or a video: drawn from in the page, and in the desktop app also handed to FFmpeg. */
interface Media {
  readonly kind: 'image' | 'video';
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly element?: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
  readonly token?: string;
  /** A desktop video's frame at the moment shown. */
  still?: HTMLImageElement;
  stillAt?: number;
  readonly url?: string;
}

type Slot = 'source' | 'back' | 'backdrop' | 'left' | 'right';

const extension = (name: string) => name.toLowerCase().split('.').pop() ?? '';

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That picture could not be opened.'));
    img.src = url;
  });
}

function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new Error('This browser cannot play that video; use the desktop app, where FFmpeg opens it.'));
    video.src = url;
  });
}

async function fromFile(file: File): Promise<Media> {
  const url = URL.createObjectURL(file);
  if (file.type.startsWith('video/') || VIDEOS.includes(extension(file.name))) {
    const video = await loadVideo(url);
    return { kind: 'video', name: file.name, width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : 0, element: video, url };
  }
  const img = await loadImage(url);
  return { kind: 'image', name: file.name, width: img.naturalWidth, height: img.naturalHeight, duration: 0, element: img, url };
}

async function fromPicked(file: PickedFile): Promise<Media> {
  if (PICTURES.includes(extension(file.name))) {
    const separator = file.folder.includes('\\') ? '\\' : '/';
    const { bytes } = await readLocalFile(`${file.folder}${file.folder.endsWith(separator) ? '' : separator}${file.name}`);
    const media = await fromFile(new File([bytes as BlobPart], file.name));
    return { ...media, token: file.token };
  }
  const report = await mediaReport(file.token);
  const streams = Array.isArray(report.streams) ? (report.streams as Record<string, unknown>[]) : [];
  const stream = streams.find((s) => s.codec_type === 'video');
  const width = Number(stream?.width);
  const height = Number(stream?.height);
  if (!stream || !(width > 0 && height > 0)) throw new Error(`${file.name} has no picture.`);
  const duration = Number((report.format as Record<string, unknown> | undefined)?.duration) || Number(stream.duration) || 0;
  const still = await loadImage(await videoFrame(file.token, 0, 1600));
  return { kind: 'video', name: file.name, width, height, duration, token: file.token, still, stillAt: 0 };
}

/** A made-up test card to try the studio on: a grid, the four directions and a circle that should stay round. */
function testCard(): Media {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, 1280, 720);
  g.addColorStop(0, '#0b7285');
  g.addColorStop(1, '#5f3dc4');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1280, 720);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= 1280; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 720);
    ctx.stroke();
  }
  for (let y = 0; y <= 720; y += 80) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1280, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#ffd43b';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(640, 360, 220, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 120px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VITM', 640, 360);
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.fillText('N', 640, 60);
  ctx.fillText('S', 640, 660);
  ctx.fillText('W', 60, 360);
  ctx.fillText('E', 1220, 360);
  return { kind: 'image', name: 'test card', width: 1280, height: 720, duration: 0, element: canvas };
}

/** The picture of a media at a moment, drawn at most `maxWidth` wide, as RGBA. */
function rasterOf(media: Media, maxWidth: number): Raster {
  const source = media.kind === 'video' && media.token ? media.still : media.element;
  const sw = media.width;
  const sh = media.height;
  const scale = Math.min(1, maxWidth / sw);
  const w = Math.max(2, Math.round(sw * scale));
  const h = Math.max(2, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  if (source) ctx.drawImage(source, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** Two lens pictures side by side as one dual-fisheye frame (back lens left, front right). */
function sideBySide(back: Raster, front: Raster): Raster {
  const h = Math.min(back.height, front.height);
  const w = Math.min(back.width, front.width);
  const out = new Uint8ClampedArray(w * 2 * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let k = 0; k < 4; k++) {
        const bx = Math.floor((x * back.width) / w);
        const by = Math.floor((y * back.height) / h);
        const fx = Math.floor((x * front.width) / w);
        const fy = Math.floor((y * front.height) / h);
        out[(y * w * 2 + x) * 4 + k] = back.data[(by * back.width + bx) * 4 + k] as number;
        out[(y * w * 2 + w + x) * 4 + k] = front.data[(fy * front.width + fx) * 4 + k] as number;
      }
  return { width: w * 2, height: h, data: out };
}

/* ------------------------------------------------------------- geometry -- */

function globeSpec(s: Settings, media: Media | null): SourceSpec {
  const aspect = media ? media.width / media.height : 16 / 9;
  let vfov = s.vfov;
  if (s.keepShape && (s.kind === 'flat' || s.kind === 'curved')) {
    vfov = s.kind === 'flat' ? (2 * Math.atan(Math.tan((Math.min(170, s.hfov) * Math.PI) / 360) / aspect) * 180) / Math.PI : Math.min(180, s.hfov / aspect);
  }
  return {
    ...DEFAULT_SOURCE,
    kind: s.kind,
    hfov: s.kind === 'fisheye' ? s.lens : s.hfov,
    vfov,
    place: { yaw: s.yaw, pitch: s.pitch, roll: s.roll },
    repeat: s.repeat,
    mercatorTop: s.mercatorTop,
  };
}

function cameraSpec(s: Settings, place = { yaw: s.camYaw, pitch: s.camPitch, roll: s.camRoll }): SourceSpec {
  return { ...DEFAULT_SOURCE, kind: 'dfisheye', hfov: s.lensFov, vfov: s.lensFov, blend: s.blend, swap: s.swap, back: { yaw: s.backYaw, pitch: s.backPitch, roll: s.backRoll }, place };
}

/** Renders a whole equirectangular frame a band of rows at a time, giving the page room to breathe. */
async function renderEquirect(spec: SourceSpec, src: Raster, width: number, height: number, background: Raster | null, onProgress: (f: number) => void, half = false): Promise<Raster> {
  const out = new Uint8ClampedArray(width * height * 4);
  const band = Math.max(4, Math.floor(524288 / width));
  for (let y = 0; y < height; y += band) {
    const to = Math.min(height, y + band);
    drawThrough(tapMap(spec, width, height, half, y, to), src, out, background, { from: y, to });
    onProgress(to / height);
    await new Promise((r) => setTimeout(r, 0));
  }
  return { width, height, data: out };
}

/** The Earth as a backdrop: land and sea from Natural Earth (India's view of its borders). */
async function earthBackdrop(width: number, height: number): Promise<Raster> {
  const countries = await loadCountries('india');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.fillStyle = '#1c4e80';
  ctx.fillRect(0, 0, width, height);
  const projection = geoEquirectangular()
    .scale(width / (2 * Math.PI))
    .translate([width / 2, height / 2]);
  const path = geoPath(projection, ctx);
  ctx.beginPath();
  path(countries.land);
  ctx.fillStyle = '#7ca86a';
  ctx.fill();
  ctx.beginPath();
  path(countries.borders);
  ctx.strokeStyle = 'rgba(30,40,20,0.45)';
  ctx.lineWidth = Math.max(0.5, width / 2048);
  ctx.stroke();
  return ctx.getImageData(0, 0, width, height);
}

function solid(width: number, height: number, hex: string, alpha = 255): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = alpha;
  }
  return { width, height, data };
}

function fitRaster(r: Raster, width: number, height: number): Raster {
  const src = document.createElement('canvas');
  src.width = r.width;
  src.height = r.height;
  (src.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.drawImage(src, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

function paint(canvas: HTMLCanvasElement | null, r: Raster) {
  if (!canvas) return;
  if (canvas.width !== r.width || canvas.height !== r.height) {
    canvas.width = r.width;
    canvas.height = r.height;
  }
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
}

async function rasterBytes(r: Raster, type: 'png' | 'jpeg'): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  paint(canvas, r);
  const blob = await encodeCanvas(canvas, { format: type, quality: 92 });
  return new Uint8Array(await blob.arrayBuffer());
}

/* --------------------------------------------------------------- the tool -- */

function GlobeStudio({ toolId }: { toolId: string }) {
  const [s, setSettings] = usePersistentState(toolId, read, write);
  const set = (change: Partial<Settings>) => setSettings((p) => ({ ...p, ...change }));
  const { programs } = usePrograms();
  const ffmpeg = isDesktop && has(programs, 'ffmpeg');
  const [media, setMedia] = useState<Partial<Record<Slot, Media>>>(() => ({ source: testCard() }));
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<{ label: string; fraction: number | null; id?: string } | null>(null);
  const [result, setResult] = useState<{ text: string; token?: string } | null>(null);
  const [earth, setEarth] = useState<Raster | null>(null);
  const [wiggle, setWiggle] = useState(false);
  const frame = useRef<HTMLCanvasElement>(null);
  const flatView = useRef<HTMLCanvasElement>(null);
  const view3d = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<GlobeView | null>(null);
  const stopRecording = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | null = null;
    void onConvertProgress((p) => setBusy((b) => (b?.id === p.id ? { ...b, fraction: p.fraction } : b))).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    if (s.backdrop !== 'earth' || earth) return;
    void earthBackdrop(PREVIEW_W, PREVIEW_W / 2).then(setEarth, () => notify('The Earth backdrop could not be drawn.', 'error'));
  }, [s.backdrop, earth]);

  const main: Slot = s.mode === 'stereo' ? 'left' : 'source';
  const videos = (Object.values(media) as Media[]).filter((m) => m.kind === 'video');
  const duration = videos.length ? Math.max(...videos.map((m) => m.duration)) : 0;

  /* ---------------------------------------------------- choosing files -- */

  const choose = (slot: Slot, accept: 'any' | 'picture' = 'any') =>
    attempt(async () => {
      let m: Media;
      if (isDesktop) {
        const picked = await chooseFiles(false, accept === 'picture' ? 'Pictures' : 'Pictures and videos', accept === 'picture' ? PICTURES : [...PICTURES, ...VIDEOS]);
        const file = picked[0];
        if (!file) return;
        m = await fromPicked(file);
      } else {
        const file = await pickFile(accept === 'picture' ? 'image/*' : 'image/*,video/*');
        if (!file) return;
        m = await fromFile(file);
      }
      setPlaying(false);
      setResult(null);
      setMedia((old) => ({ ...old, [slot]: m }));
      if (slot === 'backdrop') set({ backdrop: 'picture' });
    });

  // Desktop videos show FFmpeg's frame at the moment chosen.
  useEffect(() => {
    const wanted = (Object.entries(media) as [Slot, Media][]).filter(([, m]) => m.kind === 'video' && m.token);
    if (!wanted.length) return;
    let live = true;
    const timer = setTimeout(() => {
      for (const [slot, m] of wanted) {
        const at = clamp(time + startOf(slot), 0, Math.max(0, m.duration - 0.05));
        if (m.stillAt !== undefined && Math.abs(m.stillAt - at) < 0.02) continue;
        void videoFrame(m.token as string, at, 1600)
          .then(loadImage)
          .then((img) => {
            if (!live) return;
            m.still = img;
            m.stillAt = at;
            setTick((n) => n + 1);
          })
          .catch(() => undefined);
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [time, media, s.offset]);

  /** Seconds skipped at the start of a slot's video (stereo: the later camera's head start). */
  function startOf(slot: Slot): number {
    if (s.mode !== 'stereo') return 0;
    if (slot === 'left') return Math.max(0, s.offset);
    if (slot === 'right') return Math.max(0, -s.offset);
    return 0;
  }

  // Page videos follow the time line, or play.
  useEffect(() => {
    for (const [slot, m] of Object.entries(media) as [Slot, Media][]) {
      const v = m.element;
      if (!(v instanceof HTMLVideoElement)) continue;
      if (playing) {
        v.currentTime = clamp(time + startOf(slot), 0, v.duration || 0);
        void v.play().catch(() => undefined);
      } else {
        v.pause();
        const at = clamp(time + startOf(slot), 0, Math.max(0, (v.duration || 0) - 0.05));
        if (Math.abs(v.currentTime - at) > 0.04) v.currentTime = at;
      }
    }
  }, [playing, media]);
  useEffect(() => {
    if (playing) return;
    for (const [slot, m] of Object.entries(media) as [Slot, Media][]) {
      const v = m.element;
      if (v instanceof HTMLVideoElement) v.currentTime = clamp(time + startOf(slot), 0, Math.max(0, (v.duration || 0) - 0.05));
    }
    const t = setTimeout(() => setTick((n) => n + 1), 90);
    return () => clearTimeout(t);
  }, [time]);

  /* ------------------------------------------------------- the preview -- */

  const globe = s.mode === 'globe';
  const spec = useMemo(() => (globe ? globeSpec(s, media.source ?? null) : cameraSpec(s)), [s, media.source, globe]);
  const previewMap = useMemo<TapMap | null>(() => (s.mode === 'stereo' ? null : tapMap(spec, PREVIEW_W, PREVIEW_W / 2)), [spec, s.mode]);
  const fullSphere = !globe || ['equirect', 'mercator', 'c3x2', 'c6x1', 'eac'].includes(s.kind);
  const backdropRaster = (w: number, h: number): Raster | null => {
    if (fullSphere || s.backdrop === 'transparent') return null;
    if (s.backdrop === 'earth') return earth ? (earth.width === w ? earth : fitRaster(earth, w, h)) : solid(w, h, '#1c4e80');
    if (s.backdrop === 'picture' && media.backdrop) return rasterOf(media.backdrop, w) as Raster;
    return solid(w, h, s.colour);
  };

  /** The source as one raster (two lens files are put side by side). */
  const sourceRaster = (maxWidth: number): Raster | null => {
    const src = media.source;
    if (!src) return null;
    if (s.mode === 'camera' && s.twoFiles) {
      const back = media.back;
      if (!back) return null;
      return sideBySide(rasterOf(back, maxWidth / 2), rasterOf(src, maxWidth / 2));
    }
    return rasterOf(src, maxWidth);
  };

  const eyeFrame = (slot: 'left' | 'right', width: number): Raster | null => {
    const m = media[slot];
    if (!m) return null;
    const raw = rasterOf(m, s.stereoKind === 'pair' ? width : Math.max(width, 1600));
    if (s.stereoKind === 'pair') return raw;
    const right = slot === 'right' ? { yaw: s.rightYaw, pitch: s.rightPitch, roll: s.rightRoll } : { yaw: 0, pitch: 0, roll: 0 };
    if (s.stereoKind === 'vr180') return drawSync(tapMap({ ...DEFAULT_SOURCE, kind: 'fisheye', hfov: s.lensFov, place: right }, width / 2, width / 2, true), raw);
    if (s.source360 === 'dfisheye') return drawSync(tapMap(cameraSpec(s, right), width, width / 2), raw);
    return drawSync(tapMap({ ...DEFAULT_SOURCE, kind: 'equirect', place: right }, width, width / 2), raw);
  };

  const redraw = () => {
    if (s.mode === 'stereo') {
      const width = s.stereoKind === 'pair' ? 900 : PREVIEW_W;
      const l = eyeFrame('left', width);
      const r = eyeFrame('right', width);
      if (!l || !r) return;
      const rr = r.width === l.width && r.height === l.height ? r : fitRaster(r, l.width, l.height);
      let shown: Raster;
      if (s.stereoView === 'wiggle') shown = wiggle ? rr : l;
      else if (s.stereoView === 'blend')
        shown = blendRasters(l, rr, s.stereoKind === 'pair' ? s.dx * (width / (media.left?.width ?? width)) : 0, s.stereoKind === 'pair' ? s.dy * (width / (media.left?.width ?? width)) : 0);
      else if (s.stereoView === 'anaglyph')
        shown = composeStereo(l, rr, {
          layout: 'anaglyph',
          dx: s.stereoKind === 'pair' ? s.dx * (l.width / (media.left?.width ?? l.width)) : 0,
          dy: s.stereoKind === 'pair' ? s.dy * (l.width / (media.left?.width ?? l.width)) : 0,
          swap: s.swapEyes,
        });
      else if (s.stereoKind === 'pair')
        shown = composeStereo(l, rr, { layout: s.layout, dx: s.dx * (l.width / (media.left?.width ?? l.width)), dy: s.dy * (l.width / (media.left?.width ?? l.width)), swap: s.swapEyes });
      else shown = stackEyes(l, rr, s.stereoKind === '360' ? s.topBottom : false);
      paint(flatView.current, shown);
      return;
    }
    const src = sourceRaster(1600);
    if (!src || !previewMap) return;
    const out = new Uint8ClampedArray(PREVIEW_W * (PREVIEW_W / 2) * 4);
    drawThrough(previewMap, src, out, backdropRaster(PREVIEW_W, PREVIEW_W / 2));
    const r = { width: PREVIEW_W, height: PREVIEW_W / 2, data: out };
    paint(frame.current, r);
    if (s.view === 'flat') paint(flatView.current, r);
    viewer.current?.refresh();
  };

  // Redraw when anything changes, and every frame while page videos play.
  useEffect(() => {
    redraw();
  }, [s, media, tick, earth, previewMap, wiggle]);
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    let last = 0;
    const loop = (now: number) => {
      if (now - last > 40) {
        last = now;
        redraw();
        const v = media[main]?.element;
        if (v instanceof HTMLVideoElement) {
          setTime(Math.max(0, v.currentTime - startOf(main)));
          if (v.ended) setPlaying(false);
        }
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [playing, s, media, previewMap]);
  useEffect(() => {
    if (!(s.mode === 'stereo' && s.stereoView === 'wiggle')) return;
    const t = setInterval(() => setWiggle((w) => !w), 160);
    return () => clearInterval(t);
  }, [s.mode, s.stereoView]);

  // The 3D view, made again when the kind of view changes.
  const show3d = s.mode !== 'stereo' && s.view !== 'flat';
  useEffect(() => {
    if (!show3d || !view3d.current || !frame.current) return;
    let live = true;
    const canvas = view3d.current;
    const source = frame.current;
    void import('./_globe-view')
      .then(({ makeGlobeView }) => {
        if (!live) return;
        try {
          viewer.current = makeGlobeView(canvas, source, s.view as GlobeMode);
          viewer.current.refresh();
        } catch {
          notify('The 3D view needs WebGL, which this system does not offer; the flat view still works.', 'error');
        }
      })
      .catch(() => notify('The 3D view could not be loaded.', 'error'));
    return () => {
      live = false;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [show3d, s.view, s.mode]);

  /* ------------------------------------------------------------ saving -- */

  const baseName = () =>
    (media[main]?.name ?? 'globe')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'globe';

  const savePicture = (type: 'png' | 'jpeg') =>
    attempt(async () => {
      setBusy({ label: 'Making the picture…', fraction: 0 });
      try {
        let r: Raster;
        let suffix: string;
        if (s.mode === 'stereo') {
          const w = s.stereoKind === 'pair' ? (media.left?.width ?? 1920) : s.width;
          const l = eyeFrame('left', w);
          const rr = eyeFrame('right', w);
          if (!l || !rr) throw new Error('Open both eyes’ pictures first.');
          const right = rr.width === l.width && rr.height === l.height ? rr : fitRaster(rr, l.width, l.height);
          if (s.stereoKind === 'pair') {
            r = composeStereo(l, right, { layout: s.layout, dx: s.dx, dy: s.dy, swap: s.swapEyes });
            suffix = STEREO_LAYOUTS[s.layout].suffix;
          } else {
            r = stackEyes(l, right, s.stereoKind === '360' ? s.topBottom : false);
            suffix = s.stereoKind === 'vr180' ? '_180_LR' : s.topBottom ? '_360_TB' : '_360_LR';
          }
        } else {
          const src = sourceRaster(Math.min(8192, Math.max(s.width, 2048)));
          if (!src) throw new Error(s.mode === 'camera' && s.twoFiles ? 'Open both lenses’ pictures first.' : 'Open a picture first.');
          const w = s.width;
          const h = w / 2;
          const backdrop = backdropRaster(w, h);
          const bg = backdrop && s.backdrop === 'earth' ? await earthBackdrop(w, h) : backdrop;
          r = await renderEquirect(spec, src, w, h, bg, (f) => setBusy({ label: 'Making the picture…', fraction: f }));
          suffix = '_360';
        }
        const bytes = await rasterBytes(r, type);
        await saveFile(`${baseName()}${suffix}.${type === 'png' ? 'png' : 'jpg'}`, bytes, type === 'png' ? 'image/png' : 'image/jpeg');
        setResult({ text: `Made a ${r.width} × ${r.height} picture (${formatBytes(bytes.length)}).` });
      } finally {
        setBusy(null);
      }
    });

  const desktopVideo = () =>
    attempt(async () => {
      const id = `globe-${Date.now()}`;
      const tokenOf = (slot: Slot) => {
        const t = media[slot]?.token;
        if (!t) throw new Error('Open the videos with Open… in the desktop app, so FFmpeg can read them.');
        return t;
      };
      let recipe: string;
      let inputs: string[];
      let options: Record<string, unknown>;
      const codec = { codec: s.codec, crf: s.crf };
      if (s.mode === 'stereo') {
        inputs = [tokenOf('left'), tokenOf('right')];
        if (s.stereoKind === 'pair') {
          recipe = 'stereo-pair';
          options = { layout: s.layout, offset: s.offset, dx: s.dx, dy: s.dy, swap: s.swapEyes, sound: s.sound, ...codec };
        } else {
          recipe = 'stereo-360';
          options = {
            source: s.stereoKind === 'vr180' ? 'vr180' : s.source360,
            layout: s.stereoKind === '360' && s.topBottom ? 'tb' : 'sbs',
            width: s.stereoKind === 'vr180' ? s.width / 2 : s.width,
            offset: s.offset,
            sound: s.sound,
            lensFov: s.lensFov,
            blend: s.blend,
            swap: s.swap,
            backYaw: s.backYaw,
            backPitch: s.backPitch,
            backRoll: s.backRoll,
            rightYaw: s.rightYaw,
            rightPitch: s.rightPitch,
            rightRoll: s.rightRoll,
            ...codec,
          };
        }
      } else if (s.mode === 'camera') {
        recipe = 'sphere-equirect';
        inputs = s.twoFiles ? [tokenOf('source'), tokenOf('back')] : [tokenOf('source')];
        options = {
          kind: 'dfisheye',
          twoFiles: s.twoFiles,
          width: s.width,
          lensFov: s.lensFov,
          blend: s.blend,
          swap: s.swap,
          backYaw: s.backYaw,
          backPitch: s.backPitch,
          backRoll: s.backRoll,
          yaw: s.camYaw,
          pitch: s.camPitch,
          roll: s.camRoll,
          ...codec,
        };
      } else {
        if (s.kind === 'mercator') throw new Error('Mercator maps are made as pictures; FFmpeg does not read Mercator video.');
        recipe = 'sphere-equirect';
        const g = globeSpec(s, media.source ?? null);
        const picture = !fullSphere && (s.backdrop === 'picture' || s.backdrop === 'earth');
        inputs = [tokenOf('source')];
        if (picture && s.backdrop === 'picture') inputs.push(tokenOf('backdrop'));
        if (picture && s.backdrop === 'earth') throw new Error('For videos, put a colour or a picture behind: save the Earth with “Save the Earth picture”, then choose it as a picture of your own.');
        options = {
          kind: s.kind,
          width: s.width,
          hfov: g.hfov,
          vfov: g.vfov,
          yaw: s.yaw,
          pitch: s.pitch,
          roll: s.roll,
          repeat: s.repeat,
          background: picture ? 'picture' : 'colour',
          colour: s.colour,
          ...codec,
        };
      }
      setBusy({ label: 'Making the video with FFmpeg…', fraction: 0, id });
      try {
        const made = await runConversion({ id, recipe, inputs, options, destination: 'ask' });
        if (made) {
          setResult({ text: `Saved ${made.name} (${formatBytes(made.size)}) to ${made.path}`, token: made.token });
          notify(`Saved to ${made.path}`);
        }
      } finally {
        setBusy(null);
      }
    });

  /** Without FFmpeg: the videos play once and the browser records the preview as it goes. */
  const recordVideo = () =>
    attempt(async () => {
      const lead = media[main];
      const v = lead?.element;
      if (!(v instanceof HTMLVideoElement)) throw new Error('Open a video first.');
      if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video; use the desktop app with FFmpeg.');
      const canvas = s.mode === 'stereo' ? flatView.current : frame.current;
      if (!canvas) return;
      const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
      if (!type) throw new Error('This browser cannot record video.');
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      const done = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      setTime(0);
      setBusy({ label: 'Recording as it plays…', fraction: 0 });
      recorder.start(500);
      setPlaying(true);
      const stop = () => {
        if (recorder.state !== 'inactive') recorder.stop();
      };
      stopRecording.current = stop;
      v.onended = stop;
      const poll = setInterval(() => setBusy((b) => (b ? { ...b, fraction: v.duration ? v.currentTime / v.duration : null } : b)), 300);
      await done;
      clearInterval(poll);
      setPlaying(false);
      stopRecording.current = null;
      setBusy(null);
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type });
      await saveFile(`${baseName()}${s.mode === 'stereo' ? '_3d' : '_360'}.${ext}`, new Uint8Array(await blob.arrayBuffer()), type.split(';')[0] as string);
      setResult({ text: `Recorded ${formatBytes(blob.size)} at ${canvas.width} × ${canvas.height}. The desktop app makes full-size videos with FFmpeg.` });
    });

  /* ---------------------------------------------------------------- UI -- */

  const slotCard = (slot: Slot, title: string, accept: 'any' | 'picture' = 'any') => {
    const m = media[slot];
    return (
      <div class="glb-slot" data-testid={`glb-slot-${slot}`}>
        <span class="control-label">{title}</span>
        <div class="glb-slot-row">
          <span class="glb-slot-name" title={m?.name}>
            {m ? `${m.name} · ${m.width} × ${m.height}${m.kind === 'video' ? ` · ${m.duration.toFixed(1)} s` : ''}` : 'Nothing yet'}
          </span>
          <button type="button" class="button button-small" onClick={() => void choose(slot, accept)}>
            Open…
          </button>
        </div>
      </div>
    );
  };

  const slider = (label: string, key: keyof Settings, min: number, max: number, step = 1, unit = '°') => (
    <label class="glb-slider">
      <span class="control-label">
        {label} <span class="glb-value">{`${Number(s[key]).toFixed(step < 1 ? 1 : 0)}${unit}`}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number(s[key])}
        aria-label={label}
        data-testid={`glb-${String(key)}`}
        onInput={(e) => set({ [key]: Number(e.currentTarget.value) } as Partial<Settings>)}
      />
    </label>
  );

  const kindInfo = GLOBE_KINDS.find((k) => k.value === s.kind);
  const isVideo = Boolean(media[main] && media[main]?.kind === 'video');
  const panel = s.kind === 'flat' || s.kind === 'curved';

  return (
    <div class="tool glb-tool" data-testid="tool" data-state={busy ? 'busy' : 'done'}>
      <Segmented
        label="What to make"
        value={s.mode}
        small={false}
        choices={[
          { value: 'globe', label: 'Onto the globe' },
          { value: 'camera', label: '360° camera' },
          { value: 'stereo', label: '3D from two' },
        ]}
        onChange={(mode) => {
          setPlaying(false);
          set({ mode });
          if (mode === 'stereo' && !media.left) setMedia((m) => ({ ...m, left: testCard(), right: testCard() }));
        }}
      />
      <div class="glb-layout">
        <div class="glb-stage">
          {s.mode !== 'stereo' && (
            <div class="glb-bar">
              <Segmented
                label="Preview"
                value={s.view}
                choices={[
                  { value: 'globe', label: 'Globe' },
                  { value: 'inside', label: 'From inside (360°)' },
                  { value: 'flat', label: 'Flat frame' },
                ]}
                onChange={(view) => set({ view })}
              />
              <span class="tone-muted glb-hint">
                {s.view === 'globe' ? 'Drag to turn the globe, scroll to zoom.' : s.view === 'inside' ? 'Drag to look round, scroll to zoom.' : 'The equirectangular frame as it is saved.'}
              </span>
            </div>
          )}
          {s.mode === 'stereo' && (
            <div class="glb-bar">
              <Segmented
                label="Preview"
                value={s.stereoView}
                choices={[
                  { value: 'anaglyph', label: 'Red-cyan' },
                  { value: 'layout', label: 'As saved' },
                  { value: 'blend', label: 'Overlay' },
                  { value: 'wiggle', label: 'Wiggle' },
                ]}
                onChange={(stereoView) => set({ stereoView })}
              />
              <span class="tone-muted glb-hint">Overlay and Wiggle show how well the two eyes line up.</span>
            </div>
          )}
          <canvas ref={frame} class="glb-hidden" width={PREVIEW_W} height={PREVIEW_W / 2} />
          {show3d ? (
            <canvas
              key={`3d-${s.view}`}
              ref={view3d}
              class="glb-3d"
              data-testid="glb-3d"
              aria-label={s.view === 'globe' ? 'The frame on a globe: drag to turn' : 'The frame seen from inside: drag to look round'}
            />
          ) : (
            <canvas key="flat" ref={flatView} class="glb-flat" data-testid="glb-flat" />
          )}
          {duration > 0 && (
            <div class="glb-time">
              <button
                type="button"
                class="button button-small"
                onClick={() => setPlaying((p) => !p)}
                disabled={Boolean(media[main]?.token)}
                title={media[main]?.token ? 'In the desktop app the preview shows FFmpeg’s frame at the moment chosen' : undefined}
              >
                {playing ? 'Pause' : 'Play'}
              </button>
              <input type="range" min={0} max={duration} step={0.04} value={time} aria-label="Moment shown" onInput={(e) => setTime(Number(e.currentTarget.value))} />
              <span class="glb-value">{time.toFixed(2)} s</span>
            </div>
          )}
        </div>

        <aside class="glb-side">
          {s.mode === 'globe' && (
            <>
              {slotCard('source', 'Picture or video')}
              <label class="glb-field">
                <span class="control-label">It is</span>
                <select class="select select-small" value={s.kind} data-testid="glb-kind" onChange={(e) => set({ kind: e.currentTarget.value as GlobeKind })}>
                  {GLOBE_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              {kindInfo && <p class="tone-muted glb-note">{kindInfo.hint}</p>}
              {panel && (
                <>
                  {slider('Centre longitude', 'yaw', -180, 180)}
                  {slider('Centre latitude', 'pitch', -85, 85)}
                  {slider('Width on the globe', 'hfov', 5, s.kind === 'flat' ? 170 : 360)}
                  {!s.keepShape && slider('Height on the globe', 'vfov', 5, s.kind === 'flat' ? 170 : 180)}
                  <label class="glb-check">
                    <input type="checkbox" checked={s.keepShape} onChange={(e) => set({ keepShape: e.currentTarget.checked })} /> Keep the picture’s shape
                  </label>
                  {slider('Turn', 'roll', -180, 180)}
                  {slider('Copies round the globe', 'repeat', 1, 6, 1, '')}
                </>
              )}
              {!panel && (
                <>
                  {s.kind === 'fisheye' && slider('Lens field of view', 'lens', 60, 280)}
                  {s.kind === 'mercator' && slider('Latitude at the top edge', 'mercatorTop', 30, 89.9, 0.1)}
                  {slider('Turn east–west', 'yaw', -180, 180)}
                  {slider('Tilt', 'pitch', -90, 90)}
                  {slider('Roll', 'roll', -180, 180)}
                </>
              )}
              {!fullSphere && (
                <label class="glb-field">
                  <span class="control-label">Behind it</span>
                  <select class="select select-small" value={s.backdrop} onChange={(e) => set({ backdrop: e.currentTarget.value as Backdrop })}>
                    <option value="earth">The Earth (pictures)</option>
                    <option value="colour">A colour</option>
                    <option value="picture">A picture of your own</option>
                    <option value="transparent">Nothing (transparent PNG)</option>
                  </select>
                </label>
              )}
              {!fullSphere && s.backdrop === 'colour' && <input type="color" class="glb-colour" aria-label="Colour behind" value={s.colour} onInput={(e) => set({ colour: e.currentTarget.value })} />}
              {!fullSphere && s.backdrop === 'picture' && slotCard('backdrop', 'Picture behind (equirectangular)', 'picture')}
              {!fullSphere && s.backdrop === 'earth' && (
                <button
                  type="button"
                  class="button button-small button-quiet"
                  onClick={() =>
                    void attempt(async () => {
                      const r = await earthBackdrop(s.width, s.width / 2);
                      await saveFile(`earth_${s.width}x${s.width / 2}_360.png`, await rasterBytes(r, 'png'), 'image/png');
                    })
                  }
                >
                  Save the Earth picture
                </button>
              )}
            </>
          )}

          {s.mode === 'camera' && (
            <>
              <label class="glb-check">
                <input type="checkbox" checked={s.twoFiles} onChange={(e) => set({ twoFiles: e.currentTarget.checked })} /> Each lens in a file of its own
              </label>
              {slotCard('source', s.twoFiles ? 'Front lens' : 'Dual-fisheye picture or video')}
              {s.twoFiles && slotCard('back', 'Back lens')}
              {slider('Lens field of view', 'lensFov', 180, 240, 0.5)}
              {slider('Blend at the seam', 'blend', 0, 30, 0.5)}
              <label class="glb-check">
                <input type="checkbox" checked={s.swap} onChange={(e) => set({ swap: e.currentTarget.checked })} /> Front lens on the left
              </label>
              <details class="glb-details">
                <summary>Line up the back lens</summary>
                {slider('Back lens: turn', 'backYaw', -20, 20, 0.1)}
                {slider('Back lens: tilt', 'backPitch', -20, 20, 0.1)}
                {slider('Back lens: roll', 'backRoll', -20, 20, 0.1)}
              </details>
              <details class="glb-details">
                <summary>Level and heading</summary>
                {slider('Heading', 'camYaw', -180, 180)}
                {slider('Tilt', 'camPitch', -90, 90)}
                {slider('Roll', 'camRoll', -180, 180)}
              </details>
              <p class="tone-muted glb-note">Insta360, Ricoh Theta and Samsung Gear 360 save two round pictures side by side; look at the Flat frame while you set the lens and the seam.</p>
            </>
          )}

          {s.mode === 'stereo' && (
            <>
              <label class="glb-field">
                <span class="control-label">Kind of 3D</span>
                <select class="select select-small" value={s.stereoKind} data-testid="glb-stereo-kind" onChange={(e) => set({ stereoKind: e.currentTarget.value as StereoKind })}>
                  <option value="pair">Two cameras side by side (3D film, 3D photo)</option>
                  <option value="360">Two 360° cameras (3D 360°)</option>
                  <option value="vr180">Two fisheye lenses (VR180)</option>
                </select>
              </label>
              {slotCard('left', 'Left eye')}
              {slotCard('right', 'Right eye')}
              {s.stereoKind === 'pair' && (
                <>
                  <label class="glb-field">
                    <span class="control-label">Save as</span>
                    <select class="select select-small" value={s.layout} data-testid="glb-layout" onChange={(e) => set({ layout: e.currentTarget.value as StereoLayout })}>
                      {Object.entries(STEREO_LAYOUTS).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p class="tone-muted glb-note">{STEREO_LAYOUTS[s.layout].note}</p>
                  {slider('Depth (move the right eye across)', 'dx', -200, 200, 1, ' px')}
                  {slider('Line up (move the right eye down)', 'dy', -100, 100, 1, ' px')}
                </>
              )}
              {s.stereoKind === '360' && (
                <>
                  <label class="glb-field">
                    <span class="control-label">Each eye is</span>
                    <select class="select select-small" value={s.source360} onChange={(e) => set({ source360: e.currentTarget.value as 'equirect' | 'dfisheye' })}>
                      <option value="equirect">A 360° video already (equirectangular)</option>
                      <option value="dfisheye">Straight from a dual-fisheye camera</option>
                    </select>
                  </label>
                  {s.source360 === 'dfisheye' && (
                    <>
                      {slider('Lens field of view', 'lensFov', 180, 240, 0.5)}
                      {slider('Blend at the seam', 'blend', 0, 30, 0.5)}
                    </>
                  )}
                  <label class="glb-check">
                    <input type="checkbox" checked={s.topBottom} onChange={(e) => set({ topBottom: e.currentTarget.checked })} /> Top and bottom (left eye on top), as YouTube and most players want
                  </label>
                </>
              )}
              {s.stereoKind === 'vr180' && slider('Lens field of view', 'lensFov', 180, 240, 0.5)}
              {s.stereoKind !== 'pair' && (
                <details class="glb-details">
                  <summary>Line up the right eye</summary>
                  {slider('Right eye: turn', 'rightYaw', -30, 30, 0.1)}
                  {slider('Right eye: tilt', 'rightPitch', -30, 30, 0.1)}
                  {slider('Right eye: roll', 'rightRoll', -30, 30, 0.1)}
                </details>
              )}
              <label class="glb-check">
                <input type="checkbox" checked={s.swapEyes} onChange={(e) => set({ swapEyes: e.currentTarget.checked })} /> Swap the eyes
              </label>
              {slider('Right camera started later by', 'offset', -10, 10, 0.02, ' s')}
              <p class="tone-muted glb-note">Clap once in front of both cameras: set the time so the clap shows in both, then the eyes stay in step.</p>
              <label class="glb-field">
                <span class="control-label">Sound from</span>
                <select class="select select-small" value={s.sound} onChange={(e) => set({ sound: e.currentTarget.value as Settings['sound'] })}>
                  <option value="left">The left video</option>
                  <option value="right">The right video</option>
                  <option value="none">Neither</option>
                </select>
              </label>
            </>
          )}

          <h4 class="glb-h">Save</h4>
          {(s.mode !== 'stereo' || s.stereoKind !== 'pair') && (
            <label class="glb-field">
              <span class="control-label">Size</span>
              <select class="select select-small" value={String(s.width)} data-testid="glb-size" onChange={(e) => set({ width: Number(e.currentTarget.value) })}>
                {SIZES.map((z) => (
                  <option key={z.value} value={String(z.value)}>
                    {s.stereoKind === 'vr180' && s.mode === 'stereo' ? `${z.value / 2} × ${z.value / 2} each eye` : z.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isVideo && ffmpeg && (
            <div class="glb-row">
              <select class="select select-small" aria-label="Video encoder" value={s.codec} onChange={(e) => set({ codec: e.currentTarget.value as 'h264' | 'h265' })}>
                <option value="h264">H.264 (plays everywhere)</option>
                <option value="h265">HEVC (smaller; 8K)</option>
              </select>
              {slider('Quality (CRF, lower is better)', 'crf', 12, 36, 1, '')}
            </div>
          )}
          <div class="button-row">
            <button type="button" class="button button-small" data-testid="glb-save-png" disabled={Boolean(busy)} onClick={() => void savePicture('png')}>
              {isVideo ? 'Save this frame (PNG)' : 'Save picture (PNG)'}
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              disabled={Boolean(busy) || (s.mode === 'globe' && s.backdrop === 'transparent' && !fullSphere)}
              onClick={() => void savePicture('jpeg')}
            >
              JPEG
            </button>
            {isVideo && ffmpeg && (
              <button type="button" class="button button-small button-primary" disabled={Boolean(busy)} onClick={() => void desktopVideo()}>
                Make the video…
              </button>
            )}
            {isVideo && !ffmpeg && (
              <button
                type="button"
                class="button button-small"
                disabled={Boolean(busy)}
                onClick={() => void recordVideo()}
                title="Records the preview as it plays; the desktop app makes full-size videos with FFmpeg"
              >
                Record the video
              </button>
            )}
          </div>
          {s.mode === 'stereo' && s.stereoKind === 'pair' && <p class="tone-muted glb-note">Files end in {STEREO_LAYOUTS[s.layout].suffix} so 3D players (DeoVR, Skybox, VLC) recognise them.</p>}
          {busy && (
            <div class="glb-busy" role="status">
              <span>{busy.label}</span>
              {busy.fraction !== null && <progress max={1} value={busy.fraction} />}
              {busy.id && (
                <button type="button" class="button button-small button-quiet" onClick={() => void stopConversion(busy.id as string)}>
                  Stop
                </button>
              )}
              {stopRecording.current && (
                <button type="button" class="button button-small button-quiet" onClick={() => stopRecording.current?.()}>
                  Stop
                </button>
              )}
            </div>
          )}
          {result && (
            <p class="glb-result" data-testid="glb-result">
              {result.text}{' '}
              {result.token && (
                <button type="button" class="button button-small button-quiet" onClick={() => void revealResult(result.token as string)}>
                  Show in folder
                </button>
              )}
            </p>
          )}
          {isVideo && !isDesktop && <p class="tone-muted glb-note">In the browser, videos are recorded as they play at preview size; the desktop app makes them at full size with FFmpeg.</p>}
        </aside>
      </div>
    </div>
  );
}

function drawSync(map: TapMap, src: Raster): Raster {
  const out = new Uint8ClampedArray(map.width * map.height * 4);
  drawThrough(map, src, out, null);
  return { width: map.width, height: map.height, data: out };
}

/** Half of each eye, to see how the two line up. */
function blendRasters(a: Raster, b: Raster, dx: number, dy: number): Raster {
  const out = new Uint8ClampedArray(a.width * a.height * 4);
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      const o = (y * a.width + x) * 4;
      const bx = Math.round(x - dx);
      const by = Math.round(y - dy);
      const inside = bx >= 0 && by >= 0 && bx < b.width && by < b.height;
      const p = (by * b.width + bx) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = ((a.data[o + k] as number) + (inside ? (b.data[p + k] as number) : 0)) / 2;
      out[o + 3] = 255;
    }
  return { width: a.width, height: a.height, data: out };
}

export default defineCustomTool(GlobeStudio);
