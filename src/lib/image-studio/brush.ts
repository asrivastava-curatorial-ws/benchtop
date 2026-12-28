/** Brushes: a stroke is many dabs of the tip along the way, gathered first and then laid on what was there. */
import { lum, mixer } from './mix';
import type { Blend } from './model';
import { rgb } from './params';
import { type Bitmap, intersect, isEmpty, Painting, type Patch, type Rect, rect, touch, union, whole } from './pixels';

export interface Tip {
  /** Across, in pixels. */
  size: number;
  /** 0 soft to 100 hard. */
  hardness: number;
  /** Of the whole stroke, 0 to 100. */
  opacity: number;
  /** Of each dab. */
  flow: number;
  /** Between dabs, as a part of the size. */
  spacing: number;
  angle: number;
  /** 100 round, less for flat. */
  roundness: number;
  form: 'round' | 'square' | 'spray' | 'chalk' | 'bristle' | 'own';
  /** A tip of one's own: opacity as a square picture. */
  own: { size: number; data: Uint8ClampedArray } | null;
  /** Dabs strewn beside the way, 0 to 200. */
  scatter: number;
  /** How much size, angle and colour vary, 0 to 100. */
  jitterSize: number;
  jitterAngle: number;
  jitterHue: number;
  /** The tip turns with the way. */
  follow: boolean;
  /** Steadies the hand, 0 to 100. */
  smooth: number;
  /** What a pen's pressure changes. */
  penSize: boolean;
  penOpacity: boolean;
  /** Thins out at the end of a mouse stroke. */
  taper: boolean;
}
export const TIP: Tip = {
  size: 24,
  hardness: 80,
  opacity: 100,
  flow: 100,
  spacing: 12,
  angle: 0,
  roundness: 100,
  form: 'round',
  own: null,
  scatter: 0,
  jitterSize: 0,
  jitterAngle: 0,
  jitterHue: 0,
  follow: false,
  smooth: 20,
  penSize: true,
  penOpacity: false,
  taper: false,
};

export type StrokeKind = 'paint' | 'pencil' | 'erase' | 'clone' | 'heal' | 'dodge' | 'burn' | 'saturate' | 'desaturate' | 'blur' | 'sharpen' | 'smudge' | 'restore' | 'recolour';

export interface StrokeOptions {
  tip: Tip;
  kind: StrokeKind;
  colour: string;
  blend: Blend;
  /** Which tones dodge and burn change. */
  range: 'shadows' | 'midtones' | 'highlights';
  /** Painting only here: a mask of the document. */
  selection: Bitmap | null;
  /** What is transparent stays so. */
  lockAlpha: boolean;
  /** For clone, heal and restore: pixels to take from, their place, and how far away. */
  source: { data: Uint8ClampedArray; width: number; height: number; x: number; y: number } | null;
  shift: { x: number; y: number };
  tolerance: number;
}

const TILE = 128;

/** How strong the tip is at a distance from its middle (1 at the rim). */
const falloff = (d: number, hardness: number): number => {
  const h = Math.min(0.99, hardness / 100);
  if (d >= 1) return 0;
  if (d <= h) return 1;
  const t = (d - h) / (1 - h);
  return 1 - t * t * (3 - 2 * t);
};

function hashed(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export class Stroke {
  private readonly painting: Painting;
  /** How far the stroke covers each pixel, by tile. */
  private readonly cover = new Map<number, Float32Array>();
  private readonly hues = new Map<number, Float32Array>();
  private readonly across: number;
  private last: { x: number; y: number; p: number } | null = null;
  private hand: { x: number; y: number } | null = null;
  private left = 0;
  private count = 0;
  private way = 0;
  private readonly colour: [number, number, number];
  private readonly mix: ReturnType<typeof mixer>;
  private smear: Float32Array | null = null;
  private smearSize = 0;
  private picked: [number, number, number] | null = null;
  private all: Rect | null = null;

  /** `x`, `y`: where the bitmap lies in the document. */
  constructor(
    readonly target: Bitmap,
    private readonly x: number,
    private readonly y: number,
    private readonly o: StrokeOptions,
  ) {
    this.painting = new Painting(target);
    this.across = Math.ceil(target.width / TILE);
    this.colour = rgb(o.colour);
    this.mix = mixer(o.blend);
  }

  /** Goes on to a place in the document; gives the part of the document that changed. */
  to(x: number, y: number, pressure = 1): Rect | null {
    const { tip } = this.o;
    if (this.hand && tip.smooth > 0) {
      const k = 1 - (tip.smooth / 100) * 0.85;
      this.hand = { x: this.hand.x + (x - this.hand.x) * k, y: this.hand.y + (y - this.hand.y) * k };
    } else this.hand = { x, y };
    const next = { x: this.hand.x - this.x, y: this.hand.y - this.y, p: pressure };
    let changed: Rect | null = null;
    if (!this.last) {
      this.last = next;
      changed = this.dab(next.x, next.y, pressure);
    } else {
      const from = this.last;
      const far = Math.hypot(next.x - from.x, next.y - from.y);
      const step = Math.max(0.5, (tip.size * Math.max(1, tip.spacing)) / 100);
      if (far > 0.01) this.way = Math.atan2(next.y - from.y, next.x - from.x);
      let at = this.left;
      while (at <= far && far > 0) {
        const t = at / far;
        changed = union(changed, this.dab(from.x + (next.x - from.x) * t, from.y + (next.y - from.y) * t, from.p + (next.p - from.p) * t));
        at += step;
      }
      this.left = at - far;
      this.last = next;
    }
    if (!changed) return null;
    const r = intersect(whole(changed), rect(0, 0, this.target.width, this.target.height));
    if (isEmpty(r)) return null;
    if (!['blur', 'sharpen', 'smudge'].includes(this.o.kind)) this.lay(r);
    touch(this.target.id, r);
    this.all = union(this.all, r);
    return { x: r.x + this.x, y: r.y + this.y, w: r.w, h: r.h };
  }

  /** The hand's last lag is made up, and the stroke becomes a step that can be undone. */
  finish(): { patches: Patch[]; changed: Rect | null } {
    if (this.o.kind === 'heal' && this.all && this.o.source) this.heal(this.all);
    const patches = this.painting.done();
    return { patches, changed: this.all && { ...this.all, x: this.all.x + this.x, y: this.all.y + this.y } };
  }
  cancel(): void {
    this.painting.undo();
  }
  /** What was painted on so far, in the document. */
  get box(): Rect | null {
    return this.all && { ...this.all, x: this.all.x + this.x, y: this.all.y + this.y };
  }

  private dab(cx: number, cy: number, pressure: number): Rect | null {
    const { tip, kind } = this.o;
    const n = this.count++;
    const vary = (k: number, salt: number) => 1 - (k / 100) * hashed(n, salt, 7);
    let size = tip.size * (tip.penSize ? Math.max(0.05, pressure) : 1) * vary(tip.jitterSize, 1);
    size = Math.max(kind === 'pencil' ? 1 : 0.6, size);
    if (tip.scatter) {
      const far = (tip.scatter / 100) * tip.size * (hashed(n, 2, 3) - 0.5) * 2;
      const a = this.way + Math.PI / 2;
      cx += Math.cos(a) * far;
      cy += Math.sin(a) * far;
    }
    const flow = (tip.flow / 100) * (tip.penOpacity ? pressure : 1);
    const turn = (tip.angle * Math.PI) / 180 + (tip.follow ? -this.way : 0) + (tip.jitterAngle / 100) * (hashed(n, 4, 1) - 0.5) * Math.PI * 2;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const r = size / 2;
    const flat = Math.max(0.05, tip.roundness / 100);
    const reach = tip.form === 'square' || tip.form === 'own' ? r * Math.SQRT2 : r;
    const box = intersect(whole({ x: cx - reach - 1, y: cy - reach - 1, w: reach * 2 + 2, h: reach * 2 + 2 }), rect(0, 0, this.target.width, this.target.height));
    if (isEmpty(box)) return null;
    const sel = this.o.selection;
    const small = r < 1.5;
    const at = (px: number, py: number): number => {
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      const u = (dx * cos - dy * sin) / r;
      const v = (dx * sin + dy * cos) / (r * flat);
      let a: number;
      if (tip.form === 'square') {
        const e = Math.max(Math.abs(u), Math.abs(v));
        a = tip.hardness >= 95 ? Math.max(0, Math.min(1, (1 - e) * r + 0.5)) : falloff(e, tip.hardness);
      } else if (tip.form === 'own' && tip.own) {
        const s = tip.own.size;
        const [sx, sy] = [((u + 1) / 2) * s - 0.5, ((v + 1) / 2) * s - 0.5];
        const [ix, iy] = [Math.floor(sx), Math.floor(sy)];
        const g = (i: number, j: number) => (i < 0 || j < 0 || i >= s || j >= s ? 0 : (tip.own as { data: Uint8ClampedArray }).data[j * s + i]);
        const [fx, fy] = [sx - ix, sy - iy];
        a = (g(ix, iy) * (1 - fx) * (1 - fy) + g(ix + 1, iy) * fx * (1 - fy) + g(ix, iy + 1) * (1 - fx) * fy + g(ix + 1, iy + 1) * fx * fy) / 255;
      } else {
        const d = Math.hypot(u, v);
        // A hard rim still gets one soft pixel; the smallest tips count what they cover.
        if (small) a = Math.max(0, Math.min(1, r + 0.5 - d * r));
        else if (tip.hardness >= 98) a = Math.max(0, Math.min(1, (1 - d) * r + 0.5));
        else a = falloff(d, tip.hardness);
        if (tip.form === 'spray') a *= hashed(px, py, n) < 0.12 ? 1 : 0;
        else if (tip.form === 'chalk') a *= Math.max(0, Math.min(1, (hashed(px, py, 11) * 0.7 + hashed(px >> 1, py >> 1, 5) * 0.6 - 0.35) * 2.2));
        else if (tip.form === 'bristle') a *= 0.25 + 0.75 * hashed(Math.round((u + 1) * r * 0.6), 3, 9);
      }
      if (kind === 'pencil') a = a >= 0.5 ? 1 : 0;
      if (sel && a > 0) {
        const [sx, sy] = [px + this.x, py + this.y];
        a *= sx < 0 || sy < 0 || sx >= sel.width || sy >= sel.height ? 0 : sel.data[sy * sel.width + sx] / 255;
      }
      return a * flow;
    };
    this.painting.about(box);
    if (kind === 'blur' || kind === 'sharpen') this.soften(box, at, kind === 'sharpen');
    else if (kind === 'smudge') this.smudge(box, at, cx, cy, Math.ceil(reach));
    else {
      const hue = tip.jitterHue ? (hashed(n, 6, 2) - 0.5) * (tip.jitterHue / 100) : 0;
      for (let y = box.y; y < box.y + box.h; y++) {
        const row = Math.floor(y / TILE) * this.across;
        for (let x = box.x; x < box.x + box.w; x++) {
          const a = at(x, y);
          if (a <= 0) continue;
          const key = row + Math.floor(x / TILE);
          let t = this.cover.get(key);
          if (!t) {
            t = new Float32Array(TILE * TILE);
            this.cover.set(key, t);
          }
          const i = (y % TILE) * TILE + (x % TILE);
          t[i] += (1 - t[i]) * a;
          if (hue) {
            let h = this.hues.get(key);
            if (!h) {
              h = new Float32Array(TILE * TILE);
              this.hues.set(key, h);
            }
            h[i] += (hue - h[i]) * a;
          }
        }
      }
    }
    return box;
  }

  /** Lays the stroke so far over what was there before it began. */
  private lay(r: Rect): void {
    const { target: b, o } = this;
    const opacity = o.tip.opacity / 100;
    const mask = b.channels === 1;
    const { width: w, data: d } = b;
    const s = o.source;
    const [cr, cg, cb] = this.colour;
    const grey = Math.round(lum(cr, cg, cb) * 255);
    for (let y = r.y; y < r.y + r.h; y++) {
      const row = Math.floor(y / TILE) * this.across;
      for (let x = r.x; x < r.x + r.w; x++) {
        const key = row + Math.floor(x / TILE);
        const i = (y % TILE) * TILE + (x % TILE);
        const c = this.cover.get(key)?.[i] ?? 0;
        if (c <= 0) continue;
        const old = this.painting.before(x, y);
        if (!old) continue;
        const [p, j] = old;
        const k = (y * w + x) * b.channels;
        const a = c * opacity;
        if (mask) {
          const to = o.kind === 'erase' ? 0 : o.kind === 'restore' && s ? s.data[(y + this.y - s.y) * s.width + (x + this.x - s.x)] : grey;
          d[k] = p[j] + (to - p[j]) * a;
          continue;
        }
        const pa = p[j + 3] / 255;
        if (o.kind === 'erase') {
          d[k] = p[j];
          d[k + 1] = p[j + 1];
          d[k + 2] = p[j + 2];
          d[k + 3] = p[j + 3] * (1 - a);
          continue;
        }
        let [sr, sg, sb] = [cr, cg, cb];
        let sa = a;
        switch (o.kind) {
          case 'clone':
          case 'heal':
          case 'restore': {
            if (!s) continue;
            const sx = x + this.x - s.x + (o.kind === 'restore' ? 0 : o.shift.x);
            const sy = y + this.y - s.y + (o.kind === 'restore' ? 0 : o.shift.y);
            if (o.kind === 'restore') {
              // The earlier state comes back, also where nothing was.
              const q = sx < 0 || sy < 0 || sx >= s.width || sy >= s.height ? -1 : (sy * s.width + sx) * 4;
              const qa = q < 0 ? 0 : s.data[q + 3] / 255;
              const na = pa + (qa - pa) * a;
              for (let z = 0; z < 3; z++) d[k + z] = na > 0 ? (p[j + z] * pa * (1 - a) + (q < 0 ? 0 : s.data[q + z]) * qa * a) / na : 0;
              d[k + 3] = na * 255;
              continue;
            }
            if (sx < 0 || sy < 0 || sx >= s.width || sy >= s.height) continue;
            const q = (sy * s.width + sx) * 4;
            [sr, sg, sb] = [s.data[q] / 255, s.data[q + 1] / 255, s.data[q + 2] / 255];
            sa = a * (s.data[q + 3] / 255);
            break;
          }
          case 'dodge':
          case 'burn':
          case 'saturate':
          case 'desaturate': {
            const [br, bg, bb] = [p[j] / 255, p[j + 1] / 255, p[j + 2] / 255];
            const l = lum(br, bg, bb);
            if (o.kind === 'dodge' || o.kind === 'burn') {
              const weight = o.range === 'shadows' ? (1 - l) ** 2 : o.range === 'highlights' ? l ** 2 : 1 - (2 * l - 1) ** 2;
              const f = a * weight * 0.5;
              const go = (v: number) => (o.kind === 'dodge' ? v + (1 - v) * f * (0.35 + v) : v * (1 - f));
              [sr, sg, sb] = [go(br), go(bg), go(bb)];
            } else {
              const f = o.kind === 'saturate' ? 1 + a * 0.8 : 1 - a;
              [sr, sg, sb] = [br, bg, bb].map((v) => Math.max(0, Math.min(1, l + (v - l) * f))) as [number, number, number];
            }
            d[k] = sr * 255;
            d[k + 1] = sg * 255;
            d[k + 2] = sb * 255;
            continue;
          }
          case 'recolour': {
            if (!this.picked) this.picked = [p[j], p[j + 1], p[j + 2]];
            const far = Math.max(Math.abs(p[j] - this.picked[0]), Math.abs(p[j + 1] - this.picked[1]), Math.abs(p[j + 2] - this.picked[2]));
            const like = Math.max(0, Math.min(1, (o.tolerance - far) / 12 + 1));
            if (like <= 0) continue;
            const made = mixer('colour')?.([p[j] / 255, p[j + 1] / 255, p[j + 2] / 255], [cr, cg, cb]) ?? [cr, cg, cb];
            for (let z = 0; z < 3; z++) d[k + z] = p[j + z] + (made[z] * 255 - p[j + z]) * a * like;
            continue;
          }
          default: {
            const h = this.hues.get(key)?.[i];
            if (h) [sr, sg, sb] = turnHue(cr, cg, cb, h);
          }
        }
        if (o.lockAlpha) {
          if (pa <= 0) continue;
          const m = this.mix ? this.mix([p[j] / 255, p[j + 1] / 255, p[j + 2] / 255], [sr, sg, sb]) : [sr, sg, sb];
          for (let z = 0; z < 3; z++) d[k + z] = p[j + z] + (m[z] * 255 - p[j + z]) * sa;
          continue;
        }
        const na = sa + pa - sa * pa;
        if (na <= 0) continue;
        const m = this.mix && pa > 0 ? this.mix([p[j] / 255, p[j + 1] / 255, p[j + 2] / 255], [sr, sg, sb]) : null;
        const up: readonly number[] = [sr, sg, sb];
        for (let z = 0; z < 3; z++) {
          const under = p[j + z] / 255;
          const over = m ? (1 - pa) * up[z] + pa * m[z] : up[z];
          d[k + z] = ((over * sa + under * pa * (1 - sa)) / na) * 255;
        }
        d[k + 3] = na * 255;
      }
    }
  }

  /** Each dab works on what the dabs before it left. */
  private soften(box: Rect, at: (x: number, y: number) => number, sharpen: boolean): void {
    const b = this.target;
    const c = b.channels;
    const { width: w, height: h, data: d } = b;
    const r = sharpen ? 1 : Math.max(1, Math.min(4, Math.round(this.o.tip.size / 24)));
    const copy = new Uint8ClampedArray(box.w * box.h * c);
    const k = this.o.tip.opacity / 100;
    for (let y = 0; y < box.h; y++)
      for (let x = 0; x < box.w; x++) {
        const i = ((box.y + y) * w + box.x + x) * c;
        const o = (y * box.w + x) * c;
        const a = at(box.x + x, box.y + y) * k * (sharpen ? 0.35 : 0.8);
        if (a <= 0) {
          for (let z = 0; z < c; z++) copy[o + z] = d[i + z];
          continue;
        }
        const sum = [0, 0, 0, 0];
        let all = 0;
        let n = 0;
        for (let v = -r; v <= r; v++)
          for (let u = -r; u <= r; u++) {
            const q = (Math.max(0, Math.min(h - 1, box.y + y + v)) * w + Math.max(0, Math.min(w - 1, box.x + x + u))) * c;
            const f = c === 4 ? d[q + 3] : 1;
            for (let z = 0; z < Math.min(3, c); z++) sum[z] += d[q + z] * f;
            sum[3] += c === 4 ? f : 0;
            all += f;
            n++;
          }
        for (let z = 0; z < Math.min(3, c); z++) {
          const soft = all > 0 ? sum[z] / all : d[i + z];
          copy[o + z] = sharpen ? d[i + z] + (d[i + z] - soft) * a * 2 : d[i + z] + (soft - d[i + z]) * a;
        }
        if (c === 4) copy[o + 3] = sharpen || this.o.lockAlpha ? d[i + 3] : d[i + 3] + (sum[3] / n - d[i + 3]) * a;
      }
    for (let y = 0; y < box.h; y++) d.set(copy.subarray(y * box.w * c, (y + 1) * box.w * c), ((box.y + y) * w + box.x) * c);
  }

  /** Carries colour along: the finger holds a picture of what it went over. */
  private smudge(box: Rect, at: (x: number, y: number) => number, cx: number, cy: number, reach: number): void {
    const b = this.target;
    const c = b.channels;
    const { width: w, height: h, data: d } = b;
    const size = reach * 2 + 3;
    const [ox, oy] = [Math.round(cx) - reach - 1, Math.round(cy) - reach - 1];
    const read = (x: number, y: number, z: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : d[(y * w + x) * c + z]);
    if (!this.smear || this.smearSize !== size) {
      this.smear = new Float32Array(size * size * c);
      this.smearSize = size;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let z = 0; z < c; z++) this.smear[(y * size + x) * c + z] = Math.max(0, read(ox + x, oy + y, z));
      return;
    }
    const k = this.o.tip.opacity / 100;
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++) {
        const [sx, sy] = [x - ox, y - oy];
        if (sx < 0 || sy < 0 || sx >= size || sy >= size) continue;
        const s = (sy * size + sx) * c;
        const i = (y * w + x) * c;
        const a = at(x, y) * k * 0.92;
        if (c === 4) {
          const [pa, qa] = [d[i + 3], this.smear[s + 3]];
          const na = this.o.lockAlpha ? pa : pa + (qa - pa) * a;
          for (let z = 0; z < 3; z++) {
            const v = pa * (1 - a) + qa * a > 0 ? (d[i + z] * pa * (1 - a) + this.smear[s + z] * qa * a) / (pa * (1 - a) + qa * a) : 0;
            this.smear[s + z] = this.smear[s + z] * 0.6 + v * 0.4;
            d[i + z] = v;
          }
          this.smear[s + 3] = this.smear[s + 3] * 0.6 + na * 0.4;
          d[i + 3] = na;
        } else {
          const v = d[i] + (this.smear[s] - d[i]) * a;
          this.smear[s] = this.smear[s] * 0.6 + v * 0.4;
          d[i] = v;
        }
      }
  }

  /**
   * Healing: the copied place keeps its texture and takes the colour and light around it. The
   * difference along the border is spread smoothly over the inside.
   */
  private heal(r: Rect): void {
    const b = this.target;
    if (b.channels !== 4) return;
    const box = intersect({ x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h + 4 }, rect(0, 0, b.width, b.height));
    const { w, h } = box;
    const cover = new Float32Array(w * h);
    const o = this.o.source as NonNullable<StrokeOptions['source']>;
    const src = new Float32Array(w * h * 3);
    const diff = new Float32Array(w * h * 3);
    const fixed = new Uint8Array(w * h);
    this.painting.about(box);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [px, py] = [box.x + x, box.y + y];
        const i = y * w + x;
        cover[i] = this.cover.get(Math.floor(py / TILE) * this.across + Math.floor(px / TILE))?.[(py % TILE) * TILE + (px % TILE)] ?? 0;
        const sx = Math.max(0, Math.min(o.width - 1, px + this.x - o.x + this.o.shift.x));
        const sy = Math.max(0, Math.min(o.height - 1, py + this.y - o.y + this.o.shift.y));
        const q = (sy * o.width + sx) * 4;
        const [p, j] = this.painting.before(px, py) as readonly [Uint8ClampedArray, number];
        fixed[i] = cover[i] < 0.02 || x === 0 || y === 0 || x === w - 1 || y === h - 1 ? 1 : 0;
        for (let z = 0; z < 3; z++) {
          src[i * 3 + z] = o.data[q + z];
          diff[i * 3 + z] = p[j + z] - o.data[q + z];
        }
      }
    membrane(diff, fixed, w, h);
    const k = this.o.tip.opacity / 100;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (fixed[i]) continue;
        const [px, py] = [box.x + x, box.y + y];
        const [p, j] = this.painting.before(px, py) as readonly [Uint8ClampedArray, number];
        const a = Math.min(1, cover[i] * 1.6) * k;
        const t = (py * b.width + px) * 4;
        for (let z = 0; z < 3; z++) b.data[t + z] = p[j + z] + (src[i * 3 + z] + diff[i * 3 + z] - p[j + z]) * a;
        b.data[t + 3] = p[j + 3];
      }
    touch(b.id, box);
  }
}

/** Smooth values inside from what is fixed around (Laplace's equation), coarse to fine. */
export function membrane(v: Float32Array, fixed: Uint8Array, w: number, h: number): void {
  if (w > 8 && h > 8) {
    const [hw, hh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    const small = new Float32Array(hw * hh * 3);
    const held = new Uint8Array(hw * hh);
    for (let y = 0; y < hh; y++)
      for (let x = 0; x < hw; x++) {
        let n = 0;
        const sum = [0, 0, 0];
        for (let b = 0; b < 2; b++)
          for (let a = 0; a < 2; a++) {
            const [px, py] = [x * 2 + a, y * 2 + b];
            if (px >= w || py >= h || !fixed[py * w + px]) continue;
            n++;
            for (let z = 0; z < 3; z++) sum[z] += v[(py * w + px) * 3 + z];
          }
        if (!n) continue;
        held[y * hw + x] = 1;
        for (let z = 0; z < 3; z++) small[(y * hw + x) * 3 + z] = sum[z] / n;
      }
    membrane(small, held, hw, hh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!fixed[y * w + x]) for (let z = 0; z < 3; z++) v[(y * w + x) * 3 + z] = small[((y >> 1) * hw + (x >> 1)) * 3 + z];
  } else {
    // A start for the smallest one.
    const mean = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < w * h; i++) {
      if (!fixed[i]) continue;
      n++;
      for (let z = 0; z < 3; z++) mean[z] += v[i * 3 + z];
    }
    for (let i = 0; i < w * h; i++) if (!fixed[i]) for (let z = 0; z < 3; z++) v[i * 3 + z] = n ? mean[z] / n : 0;
  }
  for (let turn = 0; turn < 24; turn++)
    for (let odd = 0; odd < 2; odd++)
      for (let y = 0; y < h; y++)
        for (let x = (y + odd) & 1; x < w; x += 2) {
          const i = y * w + x;
          if (fixed[i]) continue;
          for (let z = 0; z < 3; z++) {
            const c = i * 3 + z;
            const up = y > 0 ? v[c - w * 3] : v[c];
            const down = y < h - 1 ? v[c + w * 3] : v[c];
            const left = x > 0 ? v[c - 3] : v[c];
            const right = x < w - 1 ? v[c + 3] : v[c];
            v[c] += ((up + down + left + right) / 4 - v[c]) * 1.5;
          }
        }
}

function turnHue(r: number, g: number, b: number, by: number): [number, number, number] {
  const a = by * Math.PI * 2;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const y = lum(r, g, b);
  const i = 0.596 * r - 0.274 * g - 0.322 * b;
  const q = 0.211 * r - 0.523 * g + 0.312 * b;
  const [i2, q2] = [i * c - q * s, i * s + q * c];
  return [y + 0.956 * i2 + 0.621 * q2, y - 0.272 * i2 - 0.647 * q2, y - 1.106 * i2 + 1.703 * q2].map((v) => Math.max(0, Math.min(1, v))) as [number, number, number];
}

/**
 * For the spot healer: where near a place the picture looks like its surroundings. Tries rings of
 * places around it and takes the one whose border fits best.
 */
export function bestSource(p: { data: Uint8ClampedArray; width: number; height: number }, box: Rect): { x: number; y: number } {
  const { width: w, height: h, data: d } = p;
  const points: [number, number][] = [];
  const steps = 48;
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const [rx, ry] = [box.w / 2 + 3, box.h / 2 + 3];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    points.push([Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry)]);
  }
  let best = { x: Math.round(box.w * 1.2), y: 0 };
  let least = Infinity;
  const size = Math.max(box.w, box.h);
  for (let ring = 1; ring <= 4; ring++)
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + ring * 0.13;
      const [sx, sy] = [Math.round(Math.cos(a) * size * (0.75 + ring * 0.5)), Math.round(Math.sin(a) * size * (0.75 + ring * 0.5))];
      if (box.x + sx < 0 || box.y + sy < 0 || box.x + box.w + sx > w || box.y + box.h + sy > h) continue;
      let cost = ring * 40;
      for (const [x, y] of points) {
        if (x < 0 || y < 0 || x >= w || y >= h || x + sx < 0 || y + sy < 0 || x + sx >= w || y + sy >= h) continue;
        const j = (y * w + x) * 4;
        const k = ((y + sy) * w + x + sx) * 4;
        for (let z = 0; z < 3; z++) cost += (d[j + z] - d[k + z]) ** 2 / 100;
      }
      if (cost < least) {
        least = cost;
        best = { x: sx, y: sy };
      }
    }
  return best;
}
