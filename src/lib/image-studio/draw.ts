/** Text and shapes as pixels: drawn with the canvas, at the size they are shown, so they stay sharp. */
import { boundsOf, times, zoom } from './matrix';
import type { Gradient, Matrix, ShapeLayer, ShapeStyle, SubPath, TextLayer, TextStyle } from './model';
import { type Bitmap, putBitmap } from './pixels';

type Ctx = CanvasRenderingContext2D;

function surface(width: number, height: number): { canvas: HTMLCanvasElement; ctx: Ctx } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('A drawing surface could not be made.');
  return { canvas, ctx };
}
let ruler: Ctx | null = null;
const measure = (): Ctx => {
  ruler ??= surface(8, 8).ctx;
  return ruler;
};

export const fontOf = (t: Pick<TextStyle, 'italic' | 'weight' | 'size' | 'font'>, size = t.size): string =>
  `${t.italic ? 'italic ' : ''}${t.weight} ${size}px "${t.font.replaceAll('"', '')}", "Noto Sans", "Noto Sans Kannada", "Noto Sans Devanagari", sans-serif`;

export interface Line {
  text: string;
  width: number;
  /** Extra space between words, for justified text. */
  extra: number;
}
const spaced = (ctx: Ctx, t: TextStyle, size: number): void => {
  ctx.font = fontOf(t, size);
  if ('letterSpacing' in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${(t.tracking / 1000) * size}px`;
};

/** The lines as they are broken, measured at the text's own size. */
export function linesOf(t: TextStyle): Line[] {
  const ctx = measure();
  spaced(ctx, t, t.size);
  const wide = (s: string) => ctx.measureText(s).width;
  const out: Line[] = [];
  for (const typed of t.text.split('\n')) {
    if (!t.width || t.vertical) {
      out.push({ text: typed, width: wide(typed), extra: 0 });
      continue;
    }
    let line = '';
    const words = typed.split(/(?<=\s)/);
    const end = (last: boolean) => {
      const s = line.trimEnd();
      const w = wide(s);
      const gaps = (s.match(/\s+/g) ?? []).length;
      out.push({ text: s, width: w, extra: t.align === 'justify' && !last && gaps ? (t.width - w) / gaps : 0 });
    };
    for (const word of words) {
      if (line && wide((line + word).trimEnd()) > t.width) {
        end(false);
        line = word;
      } else line += word;
    }
    end(true);
  }
  return out;
}

/** The box of a text: its corner is where the layer is, whatever hangs over it. */
export function textBox(t: TextStyle): { width: number; height: number; left: number } {
  if (t.vertical) {
    const columns = t.text.split('\n');
    const most = Math.max(1, ...columns.map((c) => [...c].length));
    return { width: columns.length * t.size * t.leading, height: most * t.size * (1 + t.tracking / 1000), left: 0 };
  }
  const lines = linesOf(t);
  const width = t.width || Math.max(1, ...lines.map((l) => l.width));
  const left = t.width ? 0 : t.align === 'center' ? -width / 2 : t.align === 'right' ? -width : 0;
  return { width, height: Math.max(1, lines.length) * t.size * t.leading, left };
}

export interface DrawnText {
  bitmap: Bitmap;
  /** From the layer's place to the picture's corner. */
  x: number;
  y: number;
  scale: number;
}

function drawText(t: TextStyle, k: number, id: string): DrawnText {
  const box = textBox(t);
  const pad = Math.ceil(t.size * 0.6 + t.outlineWidth + 2);
  const bend = t.arc ? Math.abs(t.arc / 100) * box.width * 0.5 : 0;
  const width = (box.width + pad * 2) * k;
  const height = (box.height + pad * 2 + bend * 2) * k;
  const { canvas, ctx } = surface(width, height);
  ctx.scale(k, k);
  ctx.translate(pad, pad + bend);
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  spaced(ctx, t, t.size);
  const put = (s: string, x: number, y: number) => {
    if (t.outlineWidth > 0) {
      ctx.strokeStyle = t.outline;
      ctx.lineWidth = t.outlineWidth * 2;
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = t.colour;
    ctx.fillText(s, x, y);
  };
  const metrics = ctx.measureText('Hg');
  const ascent = metrics.fontBoundingBoxAscent || t.size * 0.8;
  const descent = metrics.fontBoundingBoxDescent || t.size * 0.2;
  const line = t.size * t.leading;
  const base = (line - ascent - descent) / 2 + ascent;
  if (t.vertical) {
    ctx.textAlign = 'center';
    t.text.split('\n').forEach((column, c, all) => {
      [...column].forEach((letter, i) => {
        put(letter, (all.length - 1 - c) * line + line / 2, i * t.size * (1 + t.tracking / 1000) + ascent);
      });
    });
  } else {
    linesOf(t).forEach((l, n) => {
      const start = t.align === 'center' ? (box.width - l.width) / 2 : t.align === 'right' ? box.width - l.width : 0;
      const y = n * line + base;
      if (t.arc) {
        // Letters stand on a circle; joined letters stay together.
        const radius = box.width / 2 / Math.sin(Math.min(1.5, Math.abs(t.arc) / 64) || 0.01);
        const sign = Math.sign(t.arc);
        const parts = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(l.text)].map((s) => s.segment) : [...l.text];
        let at = '';
        for (const part of parts) {
          const from = ctx.measureText(at).width;
          at += part;
          const own = ctx.measureText(at).width - from;
          const a = (start + from + own / 2 - box.width / 2) / radius;
          ctx.save();
          ctx.translate(box.width / 2 + Math.sin(a) * radius, y + sign * (radius - Math.cos(a) * radius));
          ctx.rotate(sign * a);
          put(part, -own / 2, 0);
          ctx.restore();
        }
      } else if (l.extra) {
        let x = start;
        for (const word of l.text.split(/(\s+)/)) {
          if (!word) continue;
          put(word, x, y);
          x += ctx.measureText(word).width + (/^\s/.test(word) ? l.extra : 0);
        }
      } else put(l.text, start, y);
      ctx.fillStyle = t.colour;
      const w = l.extra ? box.width : l.width;
      if (t.underline && !t.arc) ctx.fillRect(start, y + t.size * 0.12, w, Math.max(1, t.size * 0.06));
      if (t.strike && !t.arc) ctx.fillRect(start, y - t.size * 0.28, w, Math.max(1, t.size * 0.06));
    });
  }
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { bitmap: putBitmap({ id, width: canvas.width, height: canvas.height, channels: 4, data }), x: box.left - pad, y: -pad - bend, scale: k };
}

/* ---------------------------------------------------------------------- shapes -- */

export function tracePath(ctx: Pick<Ctx, 'moveTo' | 'bezierCurveTo' | 'closePath'>, paths: readonly SubPath[]): void {
  for (const p of paths) {
    const a = p.anchors;
    if (!a.length) continue;
    ctx.moveTo(a[0].x, a[0].y);
    const n = p.closed ? a.length : a.length - 1;
    for (let i = 0; i < n; i++) {
      const [f, t] = [a[i], a[(i + 1) % a.length]];
      ctx.bezierCurveTo(f.x + f.outX, f.y + f.outY, t.x + t.inX, t.y + t.inY, t.x, t.y);
    }
    if (p.closed) ctx.closePath();
  }
}

/** Any form as a path in its own box. */
export function shapePath(ctx: Ctx, s: ShapeStyle): void {
  const { width: w, height: h } = s;
  switch (s.form) {
    case 'rect': {
      const r = Math.max(0, Math.min(s.radius, w / 2, h / 2));
      if (r && 'roundRect' in ctx) ctx.roundRect(0, 0, w, h, r);
      else ctx.rect(0, 0, w, h);
      break;
    }
    case 'ellipse':
      ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    case 'polygon':
    case 'star': {
      const n = Math.max(3, Math.round(s.sides)) * (s.form === 'star' ? 2 : 1);
      for (let i = 0; i < n; i++) {
        const r = s.form === 'star' && i % 2 ? s.inner : 1;
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        const [x, y] = [w / 2 + (Math.cos(a) * r * w) / 2, h / 2 + (Math.sin(a) * r * h) / 2];
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case 'line':
    case 'arrow': {
      // From one corner of the box to the other; a negative side turns it.
      const [x1, y1, x2, y2] = [w < 0 ? -w : 0, h < 0 ? -h : 0, Math.max(0, w), Math.max(0, h)];
      const a = Math.atan2(y2 - y1, x2 - x1);
      const head = s.form === 'arrow' ? Math.max(8, s.strokeWidth * 3.2) : 0;
      const long = Math.hypot(x2 - x1, y2 - y1);
      const t = Math.max(0.5, s.strokeWidth / 2);
      const at = (u: number, v: number): [number, number] => [x1 + Math.cos(a) * u - Math.sin(a) * v, y1 + Math.sin(a) * u + Math.cos(a) * v];
      const points = head
        ? [at(0, -t), at(long - head * 0.9, -t), at(long - head, -head / 2), at(long, 0), at(long - head, head / 2), at(long - head * 0.9, t), at(0, t)]
        : [at(0, -t), at(long, -t), at(long, t), at(0, t)];
      points.forEach(([x, y], i) => {
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
      break;
    }
    default:
      tracePath(ctx, s.paths);
  }
}

export function canvasGradient(ctx: Ctx, g: Gradient, angle: number, w: number, h: number): CanvasGradient {
  const [cx, cy] = [w / 2, h / 2];
  let out: CanvasGradient;
  if (g.kind === 'radial' || g.kind === 'diamond') out = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) / 2);
  else if (g.kind === 'angle') out = ctx.createConicGradient((-angle * Math.PI) / 180, cx, cy);
  else {
    const a = (angle * Math.PI) / 180;
    const [dx, dy] = [Math.cos(a), -Math.sin(a)];
    const far = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
    out = ctx.createLinearGradient(cx - dx * far, cy - dy * far, cx + dx * far, cy + dy * far);
  }
  const stops = [...g.stops].sort((a, b) => a.at - b.at);
  if (g.kind === 'reflected')
    for (const s of [...stops.map((x) => ({ at: 0.5 - x.at / 2, colour: x.colour })), ...stops.map((x) => ({ at: 0.5 + x.at / 2, colour: x.colour }))].sort((a, b) => a.at - b.at))
      out.addColorStop(s.at, s.colour);
  else for (const s of stops) out.addColorStop(Math.max(0, Math.min(1, s.at)), s.colour);
  return out;
}

export function shapeBox(s: ShapeStyle): { x: number; y: number; w: number; h: number } {
  if (s.form !== 'path') return { x: 0, y: 0, w: Math.abs(s.width), h: Math.abs(s.height) };
  const points = s.paths.flatMap((p) =>
    p.anchors.flatMap((a) => [
      { x: a.x, y: a.y },
      { x: a.x + a.inX, y: a.y + a.inY },
      { x: a.x + a.outX, y: a.y + a.outY },
    ]),
  );
  return points.length ? boundsOf(points) : { x: 0, y: 0, w: 1, h: 1 };
}

function drawShape(s: ShapeStyle, k: number, id: string): DrawnText {
  const box = shapeBox(s);
  const lines = s.form === 'line' || s.form === 'arrow';
  const pad = Math.ceil((s.stroke || lines ? s.strokeWidth * (lines ? 2 : 1) : 0) + 2);
  const { canvas, ctx } = surface((box.w + pad * 2) * k, (box.h + pad * 2) * k);
  ctx.scale(k, k);
  ctx.translate(pad - box.x, pad - box.y);
  ctx.beginPath();
  shapePath(ctx, s);
  if (s.gradient) {
    ctx.fillStyle = canvasGradient(ctx, s.gradient, s.angle, box.w, box.h);
    ctx.fill('evenodd');
  } else if (s.fill) {
    ctx.fillStyle = s.fill;
    ctx.fill('evenodd');
  }
  if (s.stroke && s.strokeWidth > 0 && !lines) {
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeWidth;
    ctx.lineCap = s.dash === 'dot' ? 'round' : s.cap;
    ctx.lineJoin = s.form === 'path' || s.form === 'ellipse' ? 'round' : 'miter';
    if (s.dash === 'dash') ctx.setLineDash([s.strokeWidth * 3, s.strokeWidth * 2]);
    if (s.dash === 'dot') ctx.setLineDash([0.01, s.strokeWidth * 2]);
    ctx.stroke();
  }
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { bitmap: putBitmap({ id, width: canvas.width, height: canvas.height, channels: 4, data }), x: box.x - pad, y: box.y - pad, scale: k };
}

/* ----------------------------------------------------------------------- cache -- */

interface Kept {
  of: TextStyle | ShapeStyle;
  scale: number;
  drawn: DrawnText;
  fonts: number;
}
/** Drawn text and shapes, one for each layer: made again when the style or the scale changes. */
export class DrawCache {
  private readonly kept = new Map<string, Kept>();
  /** Goes up when a font arrives: texts are drawn again. */
  fonts = 0;

  get(l: TextLayer | ShapeLayer): { bitmap: Bitmap; matrix: Matrix | null; x: number; y: number } {
    const of = l.kind === 'text' ? l.style : l.shape;
    // Larger on the page: drawn larger, in steps, so that dragging a corner does not draw anew each time.
    const wanted = l.matrix ? Math.sqrt(Math.abs(l.matrix[0] * l.matrix[4] - l.matrix[1] * l.matrix[3])) : 1;
    const k = l.matrix ? Math.max(0.25, Math.min(8, 2 ** (Math.ceil(Math.log2(Math.max(0.05, wanted)) * 2) / 2))) : 1;
    const old = this.kept.get(l.id);
    let d = old?.drawn;
    if (!old || old.of !== of || Math.abs(old.scale - k) > 1e-6 || (l.kind === 'text' && old.fonts !== this.fonts)) {
      const id = `${l.id}:drawn`;
      d = l.kind === 'text' ? drawText(l.style, k, id) : drawShape(l.shape, k, id);
      this.kept.set(l.id, { of, scale: k, drawn: d, fonts: this.fonts });
    }
    const got = d as DrawnText;
    if (!l.matrix) return { bitmap: got.bitmap, matrix: null, x: Math.round(l.x + got.x), y: Math.round(l.y + got.y) };
    return { bitmap: got.bitmap, matrix: times(times(l.matrix, [1, 0, got.x, 0, 1, got.y, 0, 0, 1]), zoom(1 / got.scale)), x: 0, y: 0 };
  }
  /** The box of the layer's own drawing, before its matrix. */
  static box(l: TextLayer | ShapeLayer): { x: number; y: number; w: number; h: number } {
    if (l.kind === 'shape') return shapeBox(l.shape);
    const b = textBox(l.style);
    return { x: b.left, y: 0, w: b.width, h: b.height };
  }
  ids(): string[] {
    return [...this.kept.values()].map((k) => k.drawn.bitmap.id);
  }
  forget(live: ReadonlySet<string>): void {
    for (const id of [...this.kept.keys()]) if (!live.has(id)) this.kept.delete(id);
  }
}
