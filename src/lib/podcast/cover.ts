/** Covers: a few layouts drawn for a square of 3000 pixels, legible as a thumbnail, in the colours chosen. */
import type { CoverDesign } from './model';

export const LAYOUTS: readonly { id: string; name: string; picture: boolean }[] = [
  { id: 'type', name: 'Words', picture: false },
  { id: 'wave', name: 'Sound wave', picture: false },
  { id: 'rings', name: 'Rings', picture: false },
  { id: 'photo', name: 'Picture', picture: true },
  { id: 'window', name: 'Window', picture: true },
  { id: 'spine', name: 'Spine', picture: true },
];

export const PALETTES: readonly { name: string; paper: string; ink: string; accent: string }[] = [
  { name: 'Signal', paper: '#ffd400', ink: '#111111', accent: '#e4002b' },
  { name: 'Night', paper: '#101840', ink: '#f4f1ff', accent: '#ff6f59' },
  { name: 'Leaf', paper: '#0f5132', ink: '#f2ffe9', accent: '#f7b801' },
  { name: 'Clay', paper: '#b23a48', ink: '#fff6ec', accent: '#fcb97d' },
  { name: 'Sky', paper: '#cfe8ff', ink: '#0b2545', accent: '#0077b6' },
  { name: 'Violet', paper: '#5a189a', ink: '#ffffff', accent: '#80ffdb' },
  { name: 'Paper', paper: '#ffffff', ink: '#141414', accent: '#0a7d5c' },
  { name: 'Ink', paper: '#141414', ink: '#ffffff', accent: '#58a6ff' },
];

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FAMILY = '"Barlow Semi Condensed", "Barlow", "Noto Sans", "Noto Sans Devanagari", "Noto Sans Kannada", system-ui, sans-serif';

/** Breaks text into lines that fit, at the largest size that keeps it inside the box. */
export function fitText(measure: (text: string, size: number) => number, text: string, width: number, height: number, most: number, least: number, leading = 0.98): { size: number; lines: string[] } {
  const all = text.trim().split(/\s+/).filter(Boolean);
  const wrap = (size: number): string[] | null => {
    const lines: string[] = [];
    let line = '';
    for (const w of all) {
      if (measure(w, size) > width) return null;
      const next = line ? `${line} ${w}` : w;
      if (measure(next, size) <= width) line = next;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  for (let size = most; size >= least; size *= 0.94) {
    const lines = wrap(size);
    if (lines && lines.length * size * leading <= height) return { size, lines };
  }
  // Words too long for the box are cut.
  const lines = wrap(least) ?? all.flatMap((w) => w.match(new RegExp(`.{1,${Math.max(4, Math.floor(width / (least * 0.6)))}}`, 'gu')) ?? []);
  return { size: least, lines: lines.slice(0, Math.max(1, Math.floor(height / (least * leading)))) };
}

export interface CoverParts {
  picture: { image: CanvasImageSource; width: number; height: number } | null;
  /** Levels from 0 to 1 of the real sound, for the wave. */
  levels: readonly number[];
}

export function drawCover(ctx: Ctx, size: number, d: CoverDesign, parts: CoverParts): void {
  const s = size / 1000;
  const set = (px: number, weight: number) => {
    ctx.font = `${weight} ${px}px ${FAMILY}`;
  };
  const words = (
    text: string,
    x: number,
    y: number,
    w: number,
    h: number,
    most: number,
    options: { weight?: number; align?: 'left' | 'center'; colour?: string; from?: 'top' | 'bottom'; least?: number; clear?: boolean } = {},
  ) => {
    const weight = options.weight ?? 800;
    const fit = fitText(
      (t, px) => {
        set(px, weight);
        return ctx.measureText(t).width;
      },
      text,
      w * s,
      h * s,
      most * s,
      (options.least ?? 26) * s,
    );
    set(fit.size, weight);
    ctx.fillStyle = options.colour ?? d.ink;
    ctx.textAlign = options.align ?? 'left';
    ctx.textBaseline = 'alphabetic';
    const step = fit.size * 0.98;
    const total = step * fit.lines.length;
    const top = options.from === 'bottom' ? (y + h) * s - total : y * s;
    const left = (options.align === 'center' ? x + w / 2 : x) * s;
    if (options.clear) {
      // What is behind the words stops short of them.
      ctx.strokeStyle = d.paper;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 34 * s;
      fit.lines.forEach((line, i) => {
        ctx.strokeText(line, left, top + step * i + fit.size * 0.8);
      });
    }
    fit.lines.forEach((line, i) => {
      ctx.fillText(line, left, top + step * i + fit.size * 0.8);
    });
    return total / s;
  };
  const paint = (image: NonNullable<CoverParts['picture']>, x: number, y: number, w: number, h: number) => {
    const k = Math.max((w * s) / image.width, (h * s) / image.height);
    const iw = image.width * k;
    const ih = image.height * k;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x * s, y * s, w * s, h * s);
    ctx.clip();
    ctx.drawImage(image.image, x * s + (w * s - iw) / 2, y * s + (h * s - ih) / 2, iw, ih);
    ctx.restore();
  };
  ctx.save();
  ctx.fillStyle = d.paper;
  ctx.fillRect(0, 0, size, size);
  const title = d.title.trim() || 'Untitled';
  const below = d.subtitle.trim();
  const line = d.line.trim();

  switch (d.layout) {
    case 'wave': {
      const n = 41;
      const list = parts.levels.length ? parts.levels : Array.from({ length: n }, (_, i) => 0.25 + 0.7 * Math.abs(Math.sin(i * 1.3) * Math.sin((i + 1) * 0.37)));
      const gap = 1000 / n;
      ctx.fillStyle = d.accent;
      for (let i = 0; i < n; i++) {
        const v = list[Math.floor((i / n) * list.length)] ?? 0;
        const h = 40 + 380 * Math.min(1, v);
        ctx.fillRect((i * gap + gap * 0.18) * s, (290 - h / 2) * s, gap * 0.64 * s, h * s);
      }
      const used = words(title, 60, 545, 880, 270, 230);
      words(below, 60, 560 + used, 880, 120, 54, { weight: 500 });
      words(line, 60, 900, 880, 50, 44, { weight: 600, from: 'bottom' });
      break;
    }
    case 'rings': {
      ctx.strokeStyle = d.accent;
      for (let i = 0; i < 9; i++) {
        ctx.lineWidth = (26 - i * 2.4) * s;
        ctx.beginPath();
        ctx.arc(1000 * s, 0, (150 + i * 95) * s, 0, Math.PI * 2);
        ctx.stroke();
      }
      words(title, 60, 470, 820, 330, 220, { from: 'bottom', clear: true });
      words(below, 60, 825, 820, 70, 50, { weight: 500, clear: true });
      words(line, 60, 900, 880, 50, 44, { weight: 600, from: 'bottom', clear: true });
      break;
    }
    case 'photo': {
      if (parts.picture) paint(parts.picture, 0, 0, 1000, 1000);
      ctx.fillStyle = d.accent;
      ctx.fillRect(0, 610 * s, size, 390 * s);
      const ink = d.ink;
      const used = words(title, 50, 650, 900, 220, 180, { colour: ink });
      words(below || line, 50, 665 + used, 900, 960 - 665 - used, 50, { weight: 500, colour: ink });
      break;
    }
    case 'window': {
      if (parts.picture) paint(parts.picture, 60, 60, 880, 520);
      else {
        ctx.fillStyle = d.accent;
        ctx.fillRect(60 * s, 60 * s, 880 * s, 520 * s);
      }
      const used = words(title, 60, 625, 880, 210, 170);
      words(below, 60, 640 + used, 880, 60, 46, { weight: 500 });
      words(line, 60, 895, 880, 50, 42, { weight: 600, from: 'bottom', colour: d.ink });
      break;
    }
    case 'spine': {
      if (parts.picture) paint(parts.picture, 330, 0, 670, 1000);
      else {
        ctx.fillStyle = d.accent;
        ctx.fillRect(330 * s, 0, 670 * s, size);
      }
      ctx.save();
      ctx.translate(0, size);
      ctx.rotate(-Math.PI / 2);
      words(title, 50, 45, 900, 190, 190);
      words(line || below, 50, 250, 900, 50, 42, { weight: 600 });
      ctx.restore();
      break;
    }
    default: {
      const used = words(title, 60, 60, 880, 700, 400);
      ctx.fillStyle = d.accent;
      ctx.fillRect(60 * s, (85 + used) * s, 160 * s, 18 * s);
      words(below, 60, Math.min(840, 130 + used), 880, 110, 60, { weight: 500 });
      words(line, 60, 895, 880, 50, 44, { weight: 600, from: 'bottom' });
    }
  }
  ctx.restore();
}
