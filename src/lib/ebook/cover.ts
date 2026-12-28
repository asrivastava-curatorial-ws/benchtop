/** Covers for books: drawn upright, 1600 by 2560, as shops like them. */
import { fitText, PALETTES } from '../podcast/cover';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export const COVER_LAYOUTS = [
  { id: 'plain', name: 'Large words', picture: false },
  { id: 'band', name: 'Band', picture: false },
  { id: 'rings', name: 'Rings', picture: false },
  { id: 'weave', name: 'Weave', picture: false },
  { id: 'photo', name: 'Picture above', picture: true },
  { id: 'full', name: 'Whole picture', picture: true },
] as const;
export type CoverLayout = (typeof COVER_LAYOUTS)[number]['id'];
export interface BookCover {
  readonly layout: CoverLayout;
  readonly palette: number;
  readonly title: string;
  readonly subtitle: string;
  readonly author: string;
}
export const COVER: readonly [number, number] = [1600, 2560];
const FACE = '"Barlow Semi Condensed", "Barlow", "Benchtop Sans", "Noto Sans", "Noto Sans Kannada", system-ui, sans-serif';

/** The same title always gets the same drawing. */
function dice(text: string): () => number {
  let a = 2166136261;
  for (const c of text) a = Math.imul(a ^ (c.codePointAt(0) ?? 0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function drawBookCover(g: Ctx, c: BookCover, picture: { image: CanvasImageSource; width: number; height: number } | null, scale = 1): void {
  const [W, H] = COVER;
  const p = PALETTES[c.palette % PALETTES.length];
  const roll = dice(c.title);
  g.save();
  g.scale(scale, scale);
  g.fillStyle = p.paper;
  g.fillRect(0, 0, W, H);
  const words = (text: string, x: number, y: number, w: number, h: number, most: number, how: { weight?: number; colour?: string; from?: 'top' | 'bottom' } = {}): number => {
    if (!text.trim()) return 0;
    const weight = how.weight ?? 800;
    const fit = fitText(
      (t, px) => {
        g.font = `${weight} ${px}px ${FACE}`;
        return g.measureText(t).width;
      },
      text,
      w,
      h,
      most,
      44,
      1.04,
    );
    g.font = `${weight} ${fit.size}px ${FACE}`;
    g.fillStyle = how.colour ?? p.ink;
    g.textAlign = 'left';
    const step = fit.size * 1.04;
    const total = step * fit.lines.length;
    const top = how.from === 'bottom' ? y + h - total : y;
    fit.lines.forEach((line, i) => {
      g.fillText(line, x, top + step * i + fit.size * 0.82);
    });
    return total;
  };
  const paint = (x: number, y: number, w: number, h: number) => {
    if (!picture) return;
    const k = Math.max(w / picture.width, h / picture.height);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.drawImage(picture.image, x + (w - picture.width * k) / 2, y + (h - picture.height * k) / 2, picture.width * k, picture.height * k);
    g.restore();
  };
  const M = 130;
  const IN = W - 2 * M;
  if (c.layout === 'photo') {
    if (picture) paint(0, 0, W, 1480);
    else {
      g.fillStyle = p.accent;
      g.fillRect(0, 0, W, 1480);
    }
    const t = words(c.title, M, 1580, IN, 520, 260);
    words(c.subtitle, M, 1600 + t, IN, 220, 84, { weight: 500 });
    words(c.author, M, 2300, IN, 140, 92, { weight: 600, from: 'bottom' });
  } else if (c.layout === 'full') {
    if (picture) paint(0, 0, W, H);
    // Words need a quiet ground, whatever the picture is.
    g.fillStyle = p.paper;
    g.fillRect(0, 1720, W, H - 1720);
    const t = words(c.title, M, 1810, IN, 420, 220);
    words(c.subtitle, M, 1825 + t, IN, 130, 70, { weight: 500 });
    words(c.author, M, 2330, IN, 120, 84, { weight: 600, from: 'bottom' });
  } else {
    if (c.layout === 'band') {
      g.fillStyle = p.accent;
      g.fillRect(0, 1450, W, 420);
      g.fillStyle = p.ink;
      g.fillRect(0, 1870, W, 24);
    } else if (c.layout === 'rings') {
      g.lineWidth = 34;
      const [x, y] = [W * (0.3 + roll() * 0.6), 1750 + roll() * 260];
      for (let i = 0; i < 9; i++) {
        g.strokeStyle = i % 3 === 1 ? p.ink : p.accent;
        g.beginPath();
        g.arc(x, y, 90 + i * 118, 0, Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = p.paper;
      g.fillRect(0, 0, W, 1240);
      g.fillRect(0, 2290, W, 270);
    } else if (c.layout === 'weave') {
      const n = 10;
      const s = W / n;
      for (let j = 0; j < 7; j++)
        for (let i = 0; i < n; i++) {
          g.fillStyle = roll() < 0.24 ? p.ink : p.accent;
          const [x, y] = [i * s, 1240 + j * s];
          g.beginPath();
          if ((i + j) % 2 === Math.floor(roll() * 1.3)) {
            g.moveTo(x, y);
            g.lineTo(x + s, y);
            g.lineTo(x, y + s);
          } else g.arc(x + s / 2, y + s / 2, s * 0.34, 0, Math.PI * 2);
          g.fill();
        }
      g.fillStyle = p.paper;
      g.fillRect(0, 2330, W, 230);
    }
    const room = c.layout === 'plain' ? 1500 : c.layout === 'band' ? 1080 : 860;
    const t = words(c.title, M, 190, IN, room, c.layout === 'plain' ? 420 : 330);
    words(c.subtitle, M, 240 + t, IN, 200, 92, { weight: 500 });
    if (c.layout === 'plain') {
      g.fillStyle = p.accent;
      g.fillRect(M, 2190, 260, 26);
    }
    words(c.author, M, c.layout === 'band' ? 2230 : 2260, IN, c.layout === 'band' ? 190 : 170, 104, { weight: 600, from: 'bottom' });
  }
  g.restore();
}
