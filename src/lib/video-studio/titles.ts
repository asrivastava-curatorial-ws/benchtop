/** Titles and captions as pictures: drawn once for each text, look and size, then laid on the film. */
import type { TitleLook } from './model';

export interface Drawn {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}
export interface Extra {
  /** So many letters are there already. */
  letters?: number;
  /** The word in another colour, counted from 0. */
  word?: number;
  colour?: string;
}
type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const fontOf = (l: TitleLook, px: number): string => `${l.italic ? 'italic ' : ''}${l.weight} ${px}px "${l.font.replace(/["\\]/g, '')}", "Barlow", "Noto Sans", sans-serif`;

interface Row {
  text: string;
  width: number;
  /** Numbers of its first word and first letter in the whole text. */
  word: number;
  letter: number;
}
const wide = (pen: Pen, text: string, space: number): number => pen.measureText(text).width + space * Math.max(0, [...text].length);

/** Breaks a text into rows that are no wider than allowed. */
export function wrap(pen: Pen, text: string, most: number, space: number): Row[] {
  const rows: Row[] = [];
  let word = 0;
  let letter = 0;
  for (const line of text.split('\n')) {
    const words = line.split(/ +/).filter(Boolean);
    let now = '';
    let first = word;
    let begin = letter;
    const end = () => {
      rows.push({ text: now, width: wide(pen, now, space), word: first, letter: begin });
      first = word;
      begin = letter;
      now = '';
    };
    for (const w of words) {
      const longer = now ? `${now} ${w}` : w;
      if (now && wide(pen, longer, space) > most) end();
      now = now ? `${now} ${w}` : w;
      word++;
      letter += [...w].length + 1;
    }
    end();
  }
  return rows;
}

/** Draws a text for a frame of this size.  The picture is just as large as it has to be. */
export function drawTitle(text: string, l: TitleLook, frameW: number, frameH: number, extra: Extra = {}): Drawn {
  const px = Math.max(4, l.size * frameH);
  const space = l.spacing * px;
  const said = l.caps ? text.toLocaleUpperCase() : text;
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(8, 8) : document.createElement('canvas');
  let pen = canvas.getContext('2d') as Pen;
  pen.font = fontOf(l, px);
  const rows = wrap(pen, said, l.width * frameW, space);
  const step = l.leading * px;
  const widest = Math.max(1, ...rows.map((r) => r.width));
  const box = l.box ? l.boxPad * px : 0;
  const bar = l.bar ? Math.max(2, px * 0.09) : 0;
  const line = l.outline * px * 0.12;
  // Room for the shadow, the outline, letters that lean out, and the box.
  const edge = Math.ceil(Math.max(line, l.shadow > 0 ? px * 0.35 : 0, px * 0.22) + 2);
  const w = Math.ceil(widest + 2 * (box * 1.3 + edge) + (l.bar && l.barSide === 'left' ? bar * 3 : 0));
  const h = Math.ceil(rows.length * step + 2 * (box * 0.75 + edge) + (l.bar && l.barSide !== 'left' ? bar * 3 : 0));
  canvas.width = Math.min(8192, w);
  canvas.height = Math.min(8192, h);
  pen = canvas.getContext('2d', { willReadFrequently: true }) as Pen;
  pen.font = fontOf(l, px);
  pen.textBaseline = 'alphabetic';
  pen.lineJoin = 'round';
  const left = edge + box * 1.3 + (l.bar && l.barSide === 'left' ? bar * 3 : 0);
  const top = edge + box * 0.75 + (l.bar && l.barSide === 'above' ? bar * 3 : 0);
  const high = rows.length * step;
  if (l.box) {
    pen.fillStyle = l.box;
    const r = Math.min(l.boxRound * px, (high + box * 1.5) / 2);
    pen.beginPath();
    pen.roundRect(left - box * 1.3, top - box * 0.75, widest + box * 2.6, high + box * 1.5, r);
    pen.fill();
  }
  if (l.bar) {
    pen.fillStyle = l.bar;
    if (l.barSide === 'left') pen.fillRect(edge, top, bar, high);
    else pen.fillRect(l.align === 'left' ? left : l.align === 'right' ? left + widest * 0.65 : left + widest * 0.325, l.barSide === 'above' ? edge : h - edge - bar, widest * 0.35, bar);
  }
  const m = pen.measureText('Hg');
  const [up, low] = [m.fontBoundingBoxAscent || px * 0.95, m.fontBoundingBoxDescent || px * 0.25];
  const drop = (step - up - low) / 2 + up;
  const letters = extra.letters ?? Infinity;
  const write = (how: (t: string, x: number, y: number) => void, colour: (word: number) => string | null) => {
    rows.forEach((r, i) => {
      let x = left + (l.align === 'left' ? 0 : l.align === 'right' ? widest - r.width : (widest - r.width) / 2) + space / 2;
      const y = top + i * step + drop;
      let shown = letters - r.letter;
      if (shown <= 0) return;
      const single = extra.word !== undefined && extra.word >= 0;
      if (!space && !single) {
        const t = shown >= r.text.length ? r.text : [...r.text].slice(0, shown).join('');
        pen.fillStyle = colour(0) ?? pen.fillStyle;
        how(t, x, y);
        return;
      }
      r.text.split(' ').forEach((t, k) => {
        pen.fillStyle = colour(r.word + k) ?? pen.fillStyle;
        const part = shown >= t.length ? t : [...t].slice(0, Math.max(0, shown)).join('');
        shown -= [...t].length + 1;
        if (!space) how(part, x, y);
        else {
          let at = x;
          for (const c of part) {
            how(c, at, y);
            at += pen.measureText(c).width + space;
          }
        }
        x += wide(pen, `${t} `, space);
      });
    });
  };
  if (l.shadow > 0) {
    pen.save();
    pen.shadowColor = `rgb(0 0 0 / ${Math.round(l.shadow * 100)}%)`;
    pen.shadowBlur = px * 0.16;
    pen.shadowOffsetY = px * 0.045;
    write(
      (t, x, y) => pen.fillText(t, x, y),
      () => l.colour,
    );
    pen.restore();
  }
  if (line > 0) {
    pen.strokeStyle = l.outlineColour;
    pen.lineWidth = line * 2;
    write(
      (t, x, y) => pen.strokeText(t, x, y),
      () => null,
    );
  }
  write(
    (t, x, y) => pen.fillText(t, x, y),
    (k) => (extra.word !== undefined && k === extra.word ? (extra.colour ?? l.colour) : l.colour),
  );
  const image = pen.getImageData(0, 0, canvas.width, canvas.height);
  return { w: canvas.width, h: canvas.height, data: image.data };
}

/** Texts may count: {count} what is left of the clip in seconds, {clock} what has passed, {frame}, {date}. */
export function spoken(text: string, at: number, length: number, fps: number): string {
  if (!text.includes('{')) return text;
  const s = at / fps;
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return text
    .replaceAll('{count}', String(Math.max(1, Math.ceil((length - at) / fps))))
    .replaceAll('{clock}', `${Math.floor(s / 60)}:${two(s % 60)}`)
    .replaceAll('{frame}', String(at))
    .replaceAll('{date}', new Date().toLocaleDateString());
}
export const lettersIn = (text: string): number => [...text.replace(/ +/g, ' ')].length;
