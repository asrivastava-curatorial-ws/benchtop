/** Short videos for social media: the cover, the words as they are said, and the sound moving. */

import { type Peaks, peakRange } from '../audio/peaks';
import { frames, RATE } from '../audio/timeline';
import { fitText } from './cover';
import type { Caption } from './transcript';

export const SHAPES = [
  { id: 'square', name: 'Square, 1080 × 1080', width: 1080, height: 1080 },
  { id: 'tall', name: 'Upright, 1080 × 1920', width: 1080, height: 1920 },
  { id: 'wide', name: 'Wide, 1920 × 1080', width: 1920, height: 1080 },
] as const;
export type ShapeId = (typeof SHAPES)[number]['id'];

export interface GramScene {
  width: number;
  height: number;
  paper: string;
  ink: string;
  accent: string;
  title: string;
  show: string;
  cover: { image: CanvasImageSource; width: number; height: number } | null;
  /** The mix, and the stretch of it that is shown. */
  peaks: Peaks;
  from: number;
  to: number;
  /** Times inside the mix. */
  captions: readonly Caption[];
}

const FAMILY = '"Barlow Semi Condensed", "Barlow", "Noto Sans", "Noto Sans Devanagari", "Noto Sans Kannada", system-ui, sans-serif';

/** Draws one moment, `at` frames into the mix. */
export function drawGram(ctx: CanvasRenderingContext2D, g: GramScene, at: number): void {
  const { width: w, height: h } = g;
  const wide = w > h;
  const tall = h > w * 1.4;
  const pad = Math.min(w, h) * 0.06;
  ctx.fillStyle = g.paper;
  ctx.fillRect(0, 0, w, h);
  const font = (px: number, weight: number) => {
    ctx.font = `${weight} ${px}px ${FAMILY}`;
  };
  const art = wide ? h - pad * 2 : tall ? w - pad * 2 : w * 0.36;
  if (g.cover) {
    const k = Math.max(art / g.cover.width, art / g.cover.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, pad, art, art);
    ctx.clip();
    ctx.drawImage(g.cover.image, pad + (art - g.cover.width * k) / 2, pad + (art - g.cover.height * k) / 2, g.cover.width * k, g.cover.height * k);
    ctx.restore();
  }
  const box = wide
    ? { x: pad * 2 + art, y: pad, w: w - art - pad * 3, h: h - pad * 2 }
    : tall
      ? { x: pad, y: pad * 1.6 + art, w: w - pad * 2, h: h - art - pad * 2.6 }
      : { x: pad, y: pad + art, w: w - pad * 2, h: h - art - pad * 2 };
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = g.ink;
  // Whose words these are.
  const small = Math.min(w, h) * 0.034;
  const head = wide || tall ? { x: box.x, y: box.y, w: box.w } : { x: pad * 1.7 + art, y: pad, w: w - art - pad * 2.7 };
  const measure = (text: string, px: number, weight: number) => {
    font(px, weight);
    return ctx.measureText(text).width;
  };
  const title = fitText((t, px) => measure(t, px, 800), g.title, head.w, wide || tall ? small * 5 : art - small * 2, small * (wide || tall ? 1.7 : 2.3), small * 0.9);
  font(title.size, 800);
  title.lines.slice(0, wide || tall ? 2 : 5).forEach((line, i) => {
    ctx.fillText(line, head.x, head.y + title.size * (0.85 + i));
  });
  const titled = head.y + title.size * Math.min(title.lines.length, wide || tall ? 2 : 5);
  font(small, 500);
  ctx.fillText(g.show, head.x, titled + small * 1.35, head.w);

  // The sound around this moment, moving past.
  const waveH = Math.min(box.h * 0.2, h * 0.13);
  const bottom = box.y + box.h;
  const mid = bottom - waveH / 2 - small * 0.8;
  const bars = wide ? 48 : 44;
  const step = box.w / bars;
  const span = frames(3.2);
  for (let i = 0; i < bars; i++) {
    const t0 = at + ((i - bars / 2) / bars) * span;
    const t1 = t0 + span / bars;
    const v = t1 < g.from || t0 > g.to ? 0 : peakRange(g.peaks, Math.max(0, Math.floor(t0)), Math.max(1, Math.ceil(t1))).max;
    const size = Math.max(step * 0.34, Math.min(1, v * 2.2) * waveH);
    ctx.fillStyle = i < bars / 2 ? g.accent : g.ink;
    ctx.globalAlpha = i < bars / 2 ? 1 : 0.45;
    ctx.fillRect(box.x + i * step + step * 0.2, mid - size / 2, step * 0.6, size);
  }
  ctx.globalAlpha = 1;
  // How far the clip has gone.
  ctx.fillStyle = g.ink;
  ctx.globalAlpha = 0.25;
  ctx.fillRect(box.x, bottom - 6, box.w, 6);
  ctx.globalAlpha = 1;
  ctx.fillStyle = g.accent;
  ctx.fillRect(box.x, bottom - 6, box.w * Math.max(0, Math.min(1, (at - g.from) / Math.max(1, g.to - g.from))), 6);

  // The words.
  const now = g.captions.find((c) => at >= c.from - frames(0.08) && at < c.to + frames(0.25));
  if (now) {
    const top = wide || tall ? titled + small * 2.6 : box.y + small * 1.2;
    const room = mid - waveH / 2 - small - top;
    if (room > small * 1.5) {
      const fit = fitText((t, px) => measure(t, px, 700), now.text, box.w, room, Math.min(w, h) * 0.078, Math.min(w, h) * 0.034, 1.12);
      font(fit.size, 700);
      ctx.fillStyle = g.ink;
      const high = fit.lines.length * fit.size * 1.12;
      fit.lines.forEach((line, i) => {
        ctx.fillText(line, box.x, top + (room - high) / 2 + fit.size * (0.88 + i * 1.12));
      });
    }
  }
}

export const secondsOf = (g: Pick<GramScene, 'from' | 'to'>): number => (g.to - g.from) / RATE;
