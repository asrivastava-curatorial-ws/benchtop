/** Pushes pixels about: a field says for each place where its colour comes from, so many strokes blur nothing. */
import { type Bitmap, intersect, isEmpty, Painting, type Patch, type Rect, rect, touch, union, whole } from './pixels';

export type WarpHow = 'push' | 'grow' | 'shrink' | 'twist' | 'untwist' | 'restore';
/** The field has one entry for so many pixels. */
const STEP = 4;

export class Warp {
  private readonly original: Uint8ClampedArray;
  private readonly fw: number;
  private readonly fh: number;
  private readonly fx: Float32Array;
  private readonly fy: Float32Array;
  private painting: Painting | null = null;
  private all: Rect | null = null;

  constructor(
    readonly target: Bitmap,
    readonly x: number,
    readonly y: number,
  ) {
    this.original = target.data.slice();
    this.fw = Math.ceil(target.width / STEP) + 2;
    this.fh = Math.ceil(target.height / STEP) + 2;
    this.fx = new Float32Array(this.fw * this.fh);
    this.fy = new Float32Array(this.fw * this.fh);
  }
  begin(): void {
    this.painting = new Painting(this.target);
    this.all = null;
  }
  /** One dab at a place of the document; dx, dy: how far the hand moved since the last. */
  dab(how: WarpHow, px: number, py: number, dx: number, dy: number, size: number, strength: number, keep: Bitmap | null): Rect | null {
    const cx = px - this.x;
    const cy = py - this.y;
    const r = Math.max(4, size / 2);
    const [x0, x1] = [Math.max(0, Math.floor((cx - r) / STEP)), Math.min(this.fw - 1, Math.ceil((cx + r) / STEP))];
    const [y0, y1] = [Math.max(0, Math.floor((cy - r) / STEP)), Math.min(this.fh - 1, Math.ceil((cy + r) / STEP))];
    if (x1 < x0 || y1 < y0) return null;
    const w = x1 - x0 + 1;
    const nx = new Float32Array(w * (y1 - y0 + 1));
    const ny = new Float32Array(nx.length);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const [ax, ay] = [x * STEP, y * STEP];
        const o = (y - y0) * w + x - x0;
        const i = y * this.fw + x;
        const d = Math.hypot(ax - cx, ay - cy) / r;
        let k = d >= 1 ? 0 : (1 - d * d) ** 2 * strength;
        if (keep && k > 0) {
          const [sx, sy] = [Math.round(ax + this.x), Math.round(ay + this.y)];
          k *= sx < 0 || sy < 0 || sx >= keep.width || sy >= keep.height ? 0 : keep.data[sy * keep.width + sx] / 255;
        }
        if (k === 0) {
          nx[o] = this.fx[i];
          ny[o] = this.fy[i];
          continue;
        }
        if (how === 'restore') {
          nx[o] = this.fx[i] * (1 - k * 0.3);
          ny[o] = this.fy[i] * (1 - k * 0.3);
          continue;
        }
        // Where this place looks now, one small step on.
        let [mx, my] = [0, 0];
        if (how === 'push') [mx, my] = [-dx * k, -dy * k];
        else if (how === 'grow' || how === 'shrink') {
          const s = (how === 'grow' ? -1 : 1) * k * 0.05;
          [mx, my] = [(ax - cx) * s, (ay - cy) * s];
        } else {
          const a = (how === 'twist' ? -1 : 1) * k * 0.06;
          const [ux, uy] = [ax - cx, ay - cy];
          [mx, my] = [ux * Math.cos(a) - uy * Math.sin(a) - ux, ux * Math.sin(a) + uy * Math.cos(a) - uy];
        }
        const [vx, vy] = this.field(ax + mx, ay + my);
        nx[o] = mx + vx;
        ny[o] = my + vy;
      }
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const o = (y - y0) * w + x - x0;
        this.fx[y * this.fw + x] = nx[o];
        this.fy[y * this.fw + x] = ny[o];
      }
    return this.draw(rect(cx - r - STEP, cy - r - STEP, r * 2 + STEP * 2, r * 2 + STEP * 2));
  }
  private field(x: number, y: number): [number, number] {
    const [u, v] = [Math.max(0, Math.min(this.fw - 1.001, x / STEP)), Math.max(0, Math.min(this.fh - 1.001, y / STEP))];
    const [ix, iy] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [u - ix, v - iy];
    const i = iy * this.fw + ix;
    const mix = (f: Float32Array) => (f[i] * (1 - a) + f[i + 1] * a) * (1 - b) + (f[i + this.fw] * (1 - a) + f[i + this.fw + 1] * a) * b;
    return [mix(this.fx), mix(this.fy)];
  }
  private draw(where: Rect): Rect | null {
    const b = this.target;
    const { width: w, height: h, data: d } = b;
    const r = intersect(whole(where), rect(0, 0, w, h));
    if (isEmpty(r)) return null;
    this.painting?.about(r);
    const s = this.original;
    const c = b.channels;
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        const [vx, vy] = this.field(x, y);
        const o = (y * w + x) * c;
        if (Math.abs(vx) < 0.02 && Math.abs(vy) < 0.02) {
          for (let z = 0; z < c; z++) d[o + z] = s[o + z];
          continue;
        }
        const sx = Math.max(0, Math.min(w - 1, x + vx));
        const sy = Math.max(0, Math.min(h - 1, y + vy));
        const [ix, iy] = [Math.min(w - 2, Math.floor(sx)), Math.min(h - 2, Math.floor(sy))];
        if (ix < 0 || iy < 0) continue;
        const [fx, fy] = [sx - ix, sy - iy];
        const i = (iy * w + ix) * c;
        const [w0, w1, w2, w3] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
        if (c === 1) {
          d[o] = s[i] * w0 + s[i + 1] * w1 + s[i + w] * w2 + s[i + w + 1] * w3;
          continue;
        }
        const j = i + w * 4;
        const [a0, a1, a2, a3] = [s[i + 3] * w0, s[i + 7] * w1, s[j + 3] * w2, s[j + 7] * w3];
        const a = a0 + a1 + a2 + a3;
        if (a > 0) for (let z = 0; z < 3; z++) d[o + z] = (s[i + z] * a0 + s[i + 4 + z] * a1 + s[j + z] * a2 + s[j + 4 + z] * a3) / a;
        d[o + 3] = a;
      }
    touch(b.id, r);
    const seen = { x: r.x + this.x, y: r.y + this.y, w: r.w, h: r.h };
    this.all = union(this.all, seen);
    return seen;
  }
  end(): { patches: Patch[]; changed: Rect | null } {
    const patches = this.painting?.done() ?? [];
    this.painting = null;
    return { patches, changed: this.all };
  }
}
