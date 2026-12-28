/** From the picture to the flat page: perspective, turning, straightening and unbending in one step. */
import { type Colour, clamp, type Point, type Quad } from './pix';

/** Nine numbers, row by row: a place of the page goes to a place of the picture. */
export type View = readonly number[];

/** The view that puts the unit square into a quad (in pixels). */
export function viewOf(q: readonly Point[]): View {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const [dx1, dx2, dx3] = [x1 - x2, x3 - x2, x0 - x1 + x2 - x3];
  const [dy1, dy2, dy3] = [y1 - y2, y3 - y2, y0 - y1 + y2 - y3];
  const d = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (dx3 * dy2 - dx2 * dy3) / d;
  const h = (dx1 * dy3 - dx3 * dy1) / d;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
export const through = (v: View, x: number, y: number): [number, number] => {
  const d = v[6] * x + v[7] * y + v[8] || 1e-9;
  return [(v[0] * x + v[1] * y + v[2]) / d, (v[3] * x + v[4] * y + v[5]) / d];
};

/**
 * Width by height of the paper itself.  A sheet seen at an angle looks shorter than it is; from the four
 * corners the angle can be worked out, taking the middle of the picture for the middle of the lens
 * (Zhang and He, "Whiteboard scanning and image enhancement").
 */
export function paperRatio(q: readonly Point[], w: number, h: number): number {
  const [a, b, c, d] = q;
  const len = (p: Point, o: Point) => Math.hypot(p[0] - o[0], p[1] - o[1]);
  const plain = (len(a, b) + len(d, c)) / Math.max(1, len(a, d) + len(b, c));
  type V = [number, number, number];
  const at = (p: Point): V => [p[0] - w / 2, p[1] - h / 2, 1];
  const times = (u: V, v: V): V => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u: V, v: V) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  // In the paper's order: top left, top right, bottom left, bottom right.
  const [m1, m2, m3, m4] = [at(a), at(b), at(d), at(c)];
  const k2 = dot(times(m1, m4), m3) / (dot(times(m2, m4), m3) || 1e-9);
  const k3 = dot(times(m1, m4), m2) / (dot(times(m3, m4), m2) || 1e-9);
  const n2 = m2.map((v, i) => k2 * v - m1[i]) as V;
  const n3 = m3.map((v, i) => k3 * v - m1[i]) as V;
  const steep = Math.abs(n2[2] * n3[2]);
  if (steep < 1e-3) return Math.abs(k2 - 1) < 0.02 && Math.abs(k3 - 1) < 0.02 ? Math.sqrt((n2[0] ** 2 + n2[1] ** 2) / Math.max(1e-9, n3[0] ** 2 + n3[1] ** 2)) : plain;
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  // A lens that is far too long or too short means that the corners do not tell enough.
  const long = Math.max(w, h);
  if (!(f2 > (long * 0.4) ** 2 && f2 < (long * 8) ** 2)) return plain;
  const size = (n: V) => (n[0] ** 2 + n[1] ** 2) / f2 + n[2] ** 2;
  const r = Math.sqrt(size(n2) / Math.max(1e-9, size(n3)));
  return r > plain * 0.6 && r < plain * 1.7 ? r : plain;
}
/** Common papers, width by height, upright. */
export const PAPERS: readonly { id: string; name: string; mm: readonly [number, number] }[] = [
  { id: 'a4', name: 'A4', mm: [210, 297] },
  { id: 'a3', name: 'A3', mm: [297, 420] },
  { id: 'a5', name: 'A5', mm: [148, 210] },
  { id: 'a6', name: 'A6', mm: [105, 148] },
  { id: 'letter', name: 'Letter', mm: [215.9, 279.4] },
  { id: 'legal', name: 'Legal', mm: [215.9, 355.6] },
  { id: 'foolscap', name: 'Foolscap (FS)', mm: [215.9, 342.9] },
  { id: 'card', name: 'Card (Aadhaar, PAN, bank)', mm: [85.6, 54] },
];
/** Very near to a paper's shape means that shape. */
export function snapped(ratio: number): number {
  for (const r of [210 / 297, 215.9 / 279.4, 85.6 / 53.98]) for (const x of [r, 1 / r]) if (Math.abs(ratio / x - 1) < 0.025) return x;
  return ratio;
}

/** How a bent page was: what has to be added to a place's height, in parts of the page, by powers of the place. */
export interface Bend {
  /** Rows of three (1, y, y²) for x, x², x³, x⁴; places run from −1 to 1. */
  readonly c: readonly number[];
}
export function liftAt(b: Bend, u: number, v: number): number {
  const [x, y] = [u * 2 - 1, v * 2 - 1];
  let sum = 0;
  let px = 1;
  for (let j = 0; j < 4; j++) {
    px *= x;
    sum += px * (b.c[j * 3] + (b.c[j * 3 + 1] + b.c[j * 3 + 2] * y) * y);
  }
  return sum;
}

export interface Pose {
  /** Corners in parts of the picture. */
  readonly quad: Quad;
  /** Quarter turns to the right that the page gets at last. */
  readonly turn: 0 | 1 | 2 | 3;
  /** Degrees by which it is straightened, to the right. */
  readonly fine: number;
  readonly bend: Bend | null;
  /** Width by height; 0 to work it out. */
  readonly ratio: number;
}

/** The size of the flat page in pixels, before the quarter turns. */
export function flatSize(p: Pose, w: number, h: number, most = Infinity): [number, number] {
  const q = p.quad.map(([x, y]) => [x * w, y * h] as const);
  const len = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const ratio = p.ratio || snapped(paperRatio(q, w, h));
  // No side gets fewer pixels than its longer edge has in the picture.
  const [across, down] = [Math.max(len(q[0], q[1]), len(q[3], q[2])), Math.max(len(q[0], q[3]), len(q[1], q[2]))];
  let width = Math.max(across, down * ratio);
  let height = width / ratio;
  const s = Math.min(1, most / Math.max(width, height));
  width *= s;
  height *= s;
  return [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
}

/** A hair is left off where the paper ends inside the picture, or the table would show as a dark line there: left, top, right, bottom. */
function hairs(q: Quad): readonly [number, number, number, number] {
  const hair = (a: Point, b: Point, c: 0 | 1) => (Math.min(a[c], b[c], 1 - a[c], 1 - b[c]) > 0.002 ? 0.003 : 0);
  return [hair(q[0], q[3], 0), hair(q[0], q[1], 1), hair(q[1], q[2], 0), hair(q[3], q[2], 1)];
}

/** Takes the page out of the picture.  The colour outside of the picture is white. */
export function flatten(picture: Colour, pose: Pose, most = Infinity): Colour {
  const [W, H] = flatSize(pose, picture.w, picture.h, most);
  const { w, h, data } = picture;
  const view = viewOf(pose.quad.map(([x, y]) => [x * w, y * h] as const));
  const [left, top, side, foot] = hairs(pose.quad);
  const odd = pose.turn % 2 === 1;
  const [ow, oh] = odd ? [H, W] : [W, H];
  const out = new Uint8ClampedArray(ow * oh * 4);
  const angle = (-pose.fine * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      // Back through the quarter turns, the bend and the straightening, then into the picture.
      let [px, py] = [x + 0.5, y + 0.5];
      if (pose.turn === 1) [px, py] = [py, H - px];
      else if (pose.turn === 2) [px, py] = [W - px, H - py];
      else if (pose.turn === 3) [px, py] = [W - py, px];
      if (pose.bend) {
        const u = clamp(px / W, 0, 1);
        const flat = py / H;
        let v = flat;
        for (let i = 0; i < 3; i++) v = flat - liftAt(pose.bend, u, clamp(v, 0, 1));
        py = v * H;
      }
      if (pose.fine) {
        const [dx, dy] = [px - W / 2, py - H / 2];
        px = W / 2 + dx * cos - dy * sin;
        py = H / 2 + dx * sin + dy * cos;
      }
      const [sx, sy] = through(view, left + (px / W) * (1 - left - side), top + (py / H) * (1 - top - foot));
      const k = (y * ow + x) * 4;
      out[k + 3] = 255;
      if (sx < 0 || sy < 0 || sx > w || sy > h) {
        out[k] = out[k + 1] = out[k + 2] = 255;
        continue;
      }
      const [fx, fy] = [clamp(sx - 0.5, 0, w - 1), clamp(sy - 0.5, 0, h - 1)];
      const [i, j] = [Math.floor(fx), Math.floor(fy)];
      const [a, b] = [fx - i, fy - j];
      const p0 = (j * w + i) * 4;
      const right = i + 1 < w ? 4 : 0;
      const below = j + 1 < h ? w * 4 : 0;
      for (let c = 0; c < 3; c++) out[k + c] = (data[p0 + c] * (1 - a) + data[p0 + right + c] * a) * (1 - b) + (data[p0 + below + c] * (1 - a) + data[p0 + below + right + c] * a) * b + 0.5;
    }
  return { w: ow, h: oh, data: out };
}
