/**
 * Projections onto the sphere, for Globe & 360 Studio: where on a source picture each point of an
 * equirectangular (360° by 180°) frame comes from, for flat and curved panels placed on the globe,
 * maps, fisheye and dual-fisheye lenses and cubemaps.  The same geometry is handed to FFmpeg's
 * v360 filter for videos in the desktop app, so pictures made here and videos made there agree.
 *
 * Directions: x east, y up, z towards longitude 0 on the equator.  Equirectangular frames run from
 * longitude −180° at the left edge to 180° at the right, and from latitude 90° at the top.
 */

export type Vec3 = readonly [number, number, number];

export type SourceKind = 'flat' | 'curved' | 'equirect' | 'mercator' | 'fisheye' | 'dfisheye' | 'c3x2' | 'c6x1' | 'eac';

export interface Placement {
  /** Longitude of the centre, degrees. */
  readonly yaw: number;
  /** Latitude of the centre, degrees. */
  readonly pitch: number;
  /** Turn about the centre, degrees clockwise as seen from outside the globe. */
  readonly roll: number;
}

export interface SourceSpec {
  readonly kind: SourceKind;
  /** Width across, degrees: the panel's size on the globe, or a lens's field of view. */
  readonly hfov: number;
  /** Height, degrees (panels). */
  readonly vfov: number;
  readonly place: Placement;
  /** Copies spaced evenly around the globe (panels), so a picture faces every side of a spherical display. */
  readonly repeat: number;
  /** Dual fisheye: degrees over which the two lenses are blended where they overlap. */
  readonly blend: number;
  /** Dual fisheye: the lens looking forward is in the left half of the frame (FFmpeg's default has it in the right). */
  readonly swap: boolean;
  /** Mercator maps: the latitude at the top edge (the bottom is the same southward). */
  readonly mercatorTop: number;
  /** Dual fisheye: small corrections to the back lens (it is taken to look exactly backwards). */
  readonly back: Placement;
}

export const DEFAULT_SOURCE: SourceSpec = {
  kind: 'flat',
  hfov: 90,
  vfov: 60,
  place: { yaw: 0, pitch: 0, roll: 0 },
  repeat: 1,
  blend: 10,
  swap: false,
  mercatorTop: 85.0511,
  back: { yaw: 0, pitch: 0, roll: 0 },
};

const RAD = Math.PI / 180;

/** The direction of a point of an equirectangular frame (u, v from 0 to 1). */
export function equirectDirection(u: number, v: number): Vec3 {
  const lon = (u - 0.5) * 2 * Math.PI;
  const lat = (0.5 - v) * Math.PI;
  const c = Math.cos(lat);
  return [c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon)];
}

/** The same for a half-equirectangular frame (VR180): longitude only from −90° to 90°. */
export function halfDirection(u: number, v: number): Vec3 {
  const lon = (u - 0.5) * Math.PI;
  const lat = (0.5 - v) * Math.PI;
  const c = Math.cos(lat);
  return [c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon)];
}

export function lonLatOf(d: Vec3): [number, number] {
  return [Math.atan2(d[0], d[2]) / RAD, Math.asin(Math.max(-1, Math.min(1, d[1]))) / RAD];
}

/**
 * A 3×3 rotation (rows) taking a direction on the globe into a source's own frame, where the
 * source looks along +z with +x to its right and +y up: R = Rz(roll) · Rx(−pitch) · Ry(−yaw).
 */
export function toSourceFrame(place: Placement): number[] {
  const y = place.yaw * RAD;
  const p = place.pitch * RAD;
  const r = place.roll * RAD;
  // Ry(−yaw)
  const a = [Math.cos(y), 0, -Math.sin(y), 0, 1, 0, Math.sin(y), 0, Math.cos(y)];
  // Rx(−pitch)
  const b = [1, 0, 0, 0, Math.cos(p), -Math.sin(p), 0, Math.sin(p), Math.cos(p)];
  // Rz(roll)
  const c = [Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0, 0, 0, 1];
  return mul(c, mul(b, a));
}

function mul(m: number[], n: number[]): number[] {
  const out = new Array<number>(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) out[i * 3 + j] = (m[i * 3] as number) * (n[j] as number) + (m[i * 3 + 1] as number) * (n[3 + j] as number) + (m[i * 3 + 2] as number) * (n[6 + j] as number);
  return out;
}

export function apply(m: readonly number[], d: Vec3): Vec3 {
  return [
    (m[0] as number) * d[0] + (m[1] as number) * d[1] + (m[2] as number) * d[2],
    (m[3] as number) * d[0] + (m[4] as number) * d[1] + (m[5] as number) * d[2],
    (m[6] as number) * d[0] + (m[7] as number) * d[1] + (m[8] as number) * d[2],
  ];
}

/** One sample of a source: where to read (u, v from 0 to 1) and how much of it to use. */
export interface Tap {
  readonly u: number;
  readonly v: number;
  readonly w: number;
}

const inside = (u: number, v: number) => u >= 0 && u <= 1 && v >= 0 && v <= 1;

/** Where a fisheye lens looking along +z sees direction s: u, v in the lens's own square, or null. */
function fisheyeTap(s: Vec3, fov: number): { u: number; v: number; theta: number } | null {
  const theta = Math.acos(Math.max(-1, Math.min(1, s[2])));
  const half = (fov / 2) * RAD;
  if (theta > half) return null;
  const r = theta / half;
  const phi = Math.atan2(s[1], s[0]);
  return { u: 0.5 + 0.5 * r * Math.cos(phi), v: 0.5 - 0.5 * r * Math.sin(phi), theta };
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/* Cube faces in FFmpeg's default order (right, left, up, down, front, back), each with the
 * direction it faces and its right and down directions as it lies in the picture. */
const FACES: readonly { readonly axis: Vec3; readonly right: Vec3; readonly down: Vec3 }[] = [
  { axis: [1, 0, 0], right: [0, 0, -1], down: [0, -1, 0] },
  { axis: [-1, 0, 0], right: [0, 0, 1], down: [0, -1, 0] },
  { axis: [0, 1, 0], right: [1, 0, 0], down: [0, 0, 1] },
  { axis: [0, -1, 0], right: [1, 0, 0], down: [0, 0, -1] },
  { axis: [0, 0, 1], right: [1, 0, 0], down: [0, -1, 0] },
  { axis: [0, 0, -1], right: [-1, 0, 0], down: [0, -1, 0] },
];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The face a direction falls on and where on it (u, v from 0 to 1 across the face). */
export function cubeFace(s: Vec3): { face: number; u: number; v: number } {
  const ax = Math.abs(s[0]);
  const ay = Math.abs(s[1]);
  const az = Math.abs(s[2]);
  const face = ax >= ay && ax >= az ? (s[0] > 0 ? 0 : 1) : ay >= az ? (s[1] > 0 ? 2 : 3) : s[2] > 0 ? 4 : 5;
  const f = FACES[face] as (typeof FACES)[number];
  const depth = dot(s, f.axis);
  return { face, u: 0.5 + (0.5 * dot(s, f.right)) / depth, v: 0.5 + (0.5 * dot(s, f.down)) / depth };
}

/** Equi-angular cubemap: equal angles get equal room on each face (YouTube's layout). */
const eacWarp = (t: number) => 0.5 + (2 / Math.PI) * Math.atan(2 * t - 1);

/** Where each face (right, left, up, down, front, back) lies in a cubemap picture: column, row, quarter turns. */
export const CUBE_LAYOUTS: Record<'c3x2' | 'c6x1' | 'eac', { cols: number; rows: number; faces: [number, number, number][] }> = {
  c3x2: {
    cols: 3,
    rows: 2,
    faces: [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [2, 1, 0],
    ],
  },
  c6x1: {
    cols: 6,
    rows: 1,
    faces: [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [3, 0, 0],
      [4, 0, 0],
      [5, 0, 0],
    ],
  },
  eac: {
    cols: 3,
    rows: 2,
    faces: [
      [2, 0, 0],
      [0, 0, 0],
      [2, 1, 3],
      [0, 1, 3],
      [1, 0, 0],
      [1, 1, 1],
    ],
  },
};

/** A point of a face turned by quarter turns (clockwise as it lies in the picture). */
function turnFace(u: number, v: number, quarters: number): [number, number] {
  switch (((quarters % 4) + 4) % 4) {
    case 1:
      return [1 - v, u];
    case 2:
      return [1 - u, 1 - v];
    case 3:
      return [v, 1 - u];
    default:
      return [u, v];
  }
}

/**
 * The samples of a source that make up direction d of the globe, or an empty list when the
 * source does not cover it.  Panels repeated around the globe give the first copy that covers d.
 */
export interface Prepared {
  readonly spec: SourceSpec;
  readonly rotation: readonly number[];
  /** Dual fisheye: from the front lens's frame into the back lens's. */
  readonly back: readonly number[];
}

export function prepare(spec: SourceSpec): Prepared {
  const b = spec.back ?? DEFAULT_SOURCE.back;
  return { spec, rotation: toSourceFrame(spec.place), back: toSourceFrame({ yaw: 180 + b.yaw, pitch: b.pitch, roll: b.roll }) };
}

export function tapsFor(p: Prepared, d: Vec3): Tap[] {
  const spec = p.spec;
  const copies = spec.kind === 'flat' || spec.kind === 'curved' ? Math.max(1, Math.min(8, Math.round(spec.repeat))) : 1;
  for (let k = 0; k < copies; k++) {
    const turned: Vec3 = k === 0 ? d : turnAboutPole(d, (-360 * k) / copies);
    const s = apply(p.rotation, turned);
    const tap = single(p, s);
    if (tap.length) return tap;
  }
  return [];
}

function turnAboutPole(d: Vec3, degrees: number): Vec3 {
  const a = degrees * RAD;
  return [d[0] * Math.cos(a) + d[2] * Math.sin(a), d[1], -d[0] * Math.sin(a) + d[2] * Math.cos(a)];
}

function single(p: Prepared, s: Vec3): Tap[] {
  const spec = p.spec;
  switch (spec.kind) {
    case 'flat': {
      if (s[2] <= 1e-9) return [];
      const x = s[0] / s[2] / Math.tan((spec.hfov / 2) * RAD);
      const y = s[1] / s[2] / Math.tan((spec.vfov / 2) * RAD);
      const u = (x + 1) / 2;
      const v = (1 - y) / 2;
      return inside(u, v) ? [{ u, v, w: 1 }] : [];
    }
    case 'curved': {
      const lon = Math.atan2(s[0], s[2]) / RAD;
      const lat = Math.asin(Math.max(-1, Math.min(1, s[1]))) / RAD;
      const u = 0.5 + lon / spec.hfov;
      const v = 0.5 - lat / spec.vfov;
      return inside(u, v) ? [{ u, v, w: 1 }] : [];
    }
    case 'equirect': {
      const [lon, lat] = lonLatOf(s);
      return [{ u: wrap01(0.5 + lon / 360), v: 0.5 - lat / 180, w: 1 }];
    }
    case 'mercator': {
      const [lon, lat] = lonLatOf(s);
      const top = Math.log(Math.tan(Math.PI / 4 + (Math.min(89.9, spec.mercatorTop) * RAD) / 2));
      const y = Math.log(Math.tan(Math.PI / 4 + (Math.max(-89.9, Math.min(89.9, lat)) * RAD) / 2));
      const v = 0.5 - y / (2 * top);
      return v >= 0 && v <= 1 ? [{ u: wrap01(0.5 + lon / 360), v, w: 1 }] : [];
    }
    case 'fisheye': {
      const t = fisheyeTap(s, spec.hfov);
      return t ? [{ u: t.u, v: t.v, w: 1 }] : [];
    }
    case 'dfisheye': {
      const front = fisheyeTap(s, spec.hfov);
      // The back lens looks the other way: turned half round about the vertical (and corrected).
      const back = fisheyeTap(apply(p.back, s), spec.hfov);
      const frontAt = spec.swap ? 0 : 0.5;
      const backAt = spec.swap ? 0.5 : 0;
      if (front && !back) return [{ u: frontAt + front.u / 2, v: front.v, w: 1 }];
      if (back && !front) return [{ u: backAt + back.u / 2, v: back.v, w: 1 }];
      if (!front || !back) return [];
      // Both lenses see it: blend across the seam, by how far it is from the lenses' common edge.
      const edge = Math.PI / 2;
      const band = Math.max(0.01, spec.blend * RAD);
      const wf = smooth((edge + band / 2 - front.theta) / band);
      return [
        { u: frontAt + front.u / 2, v: front.v, w: wf },
        { u: backAt + back.u / 2, v: back.v, w: 1 - wf },
      ].filter((t) => t.w > 0);
    }
    case 'c3x2':
    case 'c6x1':
    case 'eac': {
      const f = cubeFace(s);
      let { u, v } = f;
      if (spec.kind === 'eac') {
        u = eacWarp(u);
        v = eacWarp(v);
      }
      const layout = CUBE_LAYOUTS[spec.kind];
      const [col, row, quarters] = layout.faces[f.face] as [number, number, number];
      [u, v] = turnFace(Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v)), quarters);
      return [{ u: (col + u) / layout.cols, v: (row + v) / layout.rows, w: 1 }];
    }
  }
}

const wrap01 = (u: number) => u - Math.floor(u);

/* --------------------------------------------------------------- pixels -- */

export interface Raster {
  readonly width: number;
  readonly height: number;
  /** RGBA, 4 bytes a pixel. */
  readonly data: Uint8ClampedArray | Uint8Array;
}

/** Bilinear sample of a raster at u, v (0 to 1), added into out[0..3] with weight w. */
export function sampleInto(src: Raster, u: number, v: number, w: number, out: Float32Array, wrapX: boolean): void {
  const x = u * src.width - 0.5;
  const y = v * src.height - 0.5;
  let x0 = Math.floor(x);
  let y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  let x1 = x0 + 1;
  let y1 = y0 + 1;
  if (wrapX) {
    x0 = ((x0 % src.width) + src.width) % src.width;
    x1 = ((x1 % src.width) + src.width) % src.width;
  } else {
    x0 = Math.max(0, Math.min(src.width - 1, x0));
    x1 = Math.max(0, Math.min(src.width - 1, x1));
  }
  y0 = Math.max(0, Math.min(src.height - 1, y0));
  y1 = Math.max(0, Math.min(src.height - 1, y1));
  const d = src.data;
  const a = (y0 * src.width + x0) * 4;
  const b = (y0 * src.width + x1) * 4;
  const c = (y1 * src.width + x0) * 4;
  const e = (y1 * src.width + x1) * 4;
  const wa = (1 - fx) * (1 - fy) * w;
  const wb = fx * (1 - fy) * w;
  const wc = (1 - fx) * fy * w;
  const we = fx * fy * w;
  for (let k = 0; k < 4; k++) out[k] = (out[k] as number) + (d[a + k] as number) * wa + (d[b + k] as number) * wb + (d[c + k] as number) * wc + (d[e + k] as number) * we;
}

/**
 * A ready-made map from the pixels of an equirectangular frame to their samples, so that video
 * frames can be redrawn quickly: up to two taps a pixel (u, v, weight), a weight of 0 when unused.
 */
export interface TapMap {
  readonly width: number;
  readonly height: number;
  /** The first row the map covers (maps of a band of rows, for very large frames). */
  readonly top: number;
  readonly taps: Float32Array;
  readonly wrapX: boolean;
}

export function tapMap(spec: SourceSpec, width: number, height: number, half = false, from = 0, to = height): TapMap {
  const taps = new Float32Array(width * (to - from) * 6);
  const prepared = prepare(spec);
  const direction = half ? halfDirection : equirectDirection;
  for (let y = from; y < to; y++)
    for (let x = 0; x < width; x++) {
      const list = tapsFor(prepared, direction((x + 0.5) / width, (y + 0.5) / height));
      const at = ((y - from) * width + x) * 6;
      for (let k = 0; k < Math.min(2, list.length); k++) {
        const t = list[k] as Tap;
        taps[at + k * 3] = t.u;
        taps[at + k * 3 + 1] = t.v;
        taps[at + k * 3 + 2] = t.w;
      }
    }
  return { width, height, top: from, taps, wrapX: spec.kind === 'equirect' || spec.kind === 'mercator' };
}

/**
 * Draws a source through a tap map into an RGBA frame.  Where the source does not reach, the
 * background shows through (another RGBA frame of the same size, or transparent).
 */
export function drawThrough(map: TapMap, src: Raster, out: Uint8ClampedArray, background?: Raster | null, rows?: { from: number; to: number }): void {
  const acc = new Float32Array(4);
  const from = Math.max(map.top, rows?.from ?? map.top);
  const to = Math.min(map.top + map.taps.length / 6 / map.width, rows?.to ?? map.height);
  for (let y = from; y < to; y++)
    for (let x = 0; x < map.width; x++) {
      const i = y * map.width + x;
      const t = ((y - map.top) * map.width + x) * 6;
      const w0 = map.taps[t + 2] as number;
      const w1 = map.taps[t + 5] as number;
      const o = i * 4;
      acc.fill(0);
      if (w0 > 0) sampleInto(src, map.taps[t] as number, map.taps[t + 1] as number, w0, acc, map.wrapX);
      if (w1 > 0) sampleInto(src, map.taps[t + 3] as number, map.taps[t + 4] as number, w1, acc, map.wrapX);
      const cover = Math.min(1, w0 + w1) * ((acc[3] as number) / 255 / Math.max(1e-6, w0 + w1));
      if (background && cover < 1) {
        const b = background.data;
        for (let k = 0; k < 3; k++) out[o + k] = ((acc[k] as number) / Math.max(1e-6, w0 + w1)) * cover + (b[o + k] as number) * (1 - cover);
        out[o + 3] = Math.max(b[o + 3] as number, cover * 255);
      } else {
        const sum = Math.max(1e-6, w0 + w1);
        out[o] = (acc[0] as number) / sum;
        out[o + 1] = (acc[1] as number) / sum;
        out[o + 2] = (acc[2] as number) / sum;
        out[o + 3] = cover * 255;
      }
    }
}
