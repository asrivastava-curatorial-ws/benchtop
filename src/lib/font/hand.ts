/** A font from one's own handwriting: sheets to print and fill in, and the letters read back from a scan or a photograph. */
import { codeOf, cut, lying, type Mark, PAGE, type Sheet, squaresOf } from '../form/paper';
import { type Colour, greyOf } from '../scan/pix';
import type { Pt, SubPath } from '../vector';
import { evened, fitted, outlines } from './fit';
import { areaOf, directed, rounded } from './shape';

const COLUMNS = 7;
const ROWS = 9;
export const PER_SHEET = COLUMNS * ROWS;
const AREA = { x: 16, y: 25, w: 178, h: 252 } as const;
const CELL = { w: AREA.w / COLUMNS, h: AREA.h / ROWS } as const;
/** The box to write in, within a cell. */
const BOX = { x: 1, y: 5, w: CELL.w - 2, h: CELL.h - 6 } as const;
/** Heights in the box, from its top, in millimetres. */
export const LINES = { caps: 3.6, small: 8.2, base: 15.4, foot: 20 } as const;

/** Which letters stand on which sheet. */
export function sheetsOfLetters(letters: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < letters.length; i += PER_SHEET) out.push(letters.slice(i, i + PER_SHEET));
  // A sheet tells its number in four bits.
  return out.slice(0, 16);
}
const nameOf = (letters: readonly string[]) => `hand ${letters.join('')}`;
const dotted = (x: number, y: number, w: number): Mark[] =>
  Array.from({ length: Math.floor(w / 1.3) }, (_, i): Mark => ({ t: 'box', x: x + 0.6 + i * 1.3, y: y - 0.06, w: 0.13, h: 0.13, full: true }));

/** The sheets to print, in the form the Form Studio draws. */
export function handSheets(letters: readonly string[], title: string): Sheet[] {
  const pages = sheetsOfLetters(letters);
  return pages.map((list, i) => ({
    page: i,
    bubbles: [],
    areas: [],
    marks: [
      ...squaresOf(nameOf(list), i),
      {
        t: 'text',
        x: 105,
        y: 21,
        size: 3.2,
        bold: false,
        middle: true,
        text: 'Write each letter in its box with a dark pen: feet on the third line, capitals up to the first, small letters up to the second.',
      },
      { t: 'text', x: 105, y: 285, size: 3.2, bold: false, middle: true, text: `${title ? `${title}, ` : ''}sheet ${i + 1} of ${pages.length}` },
      ...list.flatMap((letter, k): Mark[] => {
        const [x, y] = [AREA.x + (k % COLUMNS) * CELL.w, AREA.y + Math.floor(k / COLUMNS) * CELL.h];
        const [bx, by] = [x + BOX.x, y + BOX.y];
        return [
          { t: 'text', x: x + CELL.w / 2, y: y + 3.9, size: 3.6, bold: false, middle: true, text: shownLetter(letter) },
          { t: 'box', x: bx, y: by, w: BOX.w, h: BOX.h, full: false },
          ...[LINES.caps, LINES.small, LINES.base].flatMap((l) => dotted(bx, by + l, BOX.w)),
          // The line the letters stand on is told apart by strokes at its ends.
          { t: 'box', x: bx - 0.9, y: by + LINES.base - 0.15, w: 0.9, h: 0.3, full: true },
          { t: 'box', x: bx + BOX.w, y: by + LINES.base - 0.15, w: 0.9, h: 0.3, full: true },
        ];
      }),
    ],
  }));
}
/** A mark needs something to stand on. */
export const shownLetter = (t: string): string => (/^\p{M}/u.test(t) ? `◌${t}` : t);

export interface ReadLetter {
  readonly letter: string;
  /** In the font's units, from the line the letters stand on; null where the box is empty. */
  readonly paths: SubPath[] | null;
}
export interface ReadHand {
  readonly sheet: number;
  readonly letters: readonly ReadLetter[];
}

/** The written lines in a picture of one box, as outlines in font units.  `unit` is how many units a millimetre has. */
export function inkIn(box: Colour, mm: { readonly w: number; readonly h: number }, base: number, unit: number, smooth = 1): SubPath[] | null {
  const g = greyOf(box);
  const sorted = Uint8Array.from(g.data).sort();
  const paper = sorted[Math.floor(sorted.length * 0.8)];
  const ink = sorted[Math.floor(sorted.length * 0.004)];
  if (paper - ink < 46) return null;
  const dots = g.w / mm.w;
  const level = new Float32Array(g.data.length);
  for (let i = 0; i < level.length; i++) level[i] = Math.max(0, Math.min(1, (paper - g.data[i]) / (paper - ink)));
  const out: SubPath[] = [];
  // Nothing smaller than a full stop counts: dust, and the dots of the printed lines.
  const least = (0.3 * dots) ** 2;
  for (const line of outlines(level, g.w, g.h, 0.45)) {
    let a = 0;
    for (let i = 0, k = line.length - 1; i < line.length; k = i++) a += line[k][0] * line[i][1] - line[i][0] * line[k][1];
    if (Math.abs(a / 2) < least) continue;
    const even = evened(line, 1 + Math.round(smooth * 2));
    const at = even.map(([x, y]): Pt => [(x / dots) * unit, (base - y / dots) * unit]);
    const path = fitted(at, true, { off: (0.045 + 0.05 * smooth) * unit, reach: 0.55 * unit, corner: 50 });
    if (path.nodes.length > 2 || path.nodes.some((n) => n.hin || n.hout)) out.push(path);
  }
  return out.length ? out : null;
}

/** Reads one filled-in sheet, whichever way it lies.  Null when it is none of these. */
export function readHand(picture: Colour, letters: readonly string[], caps: number, smooth = 1): ReadHand | null {
  const pages = sheetsOfLetters(letters);
  const found = lying(
    picture,
    pages.map((p, i) => codeOf(nameOf(p), i)),
  );
  if (!found) return null;
  const unit = caps / (LINES.base - LINES.caps);
  // The printed frame stays outside.
  const rim = 0.7;
  return {
    sheet: found.index,
    letters: pages[found.index].map((letter, k): ReadLetter => {
      const [x, y] = [AREA.x + (k % COLUMNS) * CELL.w + BOX.x + rim, AREA.y + Math.floor(k / COLUMNS) * CELL.h + BOX.y + rim];
      const mm = { w: BOX.w - 2 * rim, h: BOX.h - 2 * rim };
      const box = cut(picture, found.grey, found.view, { x, y, ...mm }, Math.round(mm.w * 22));
      const paths = inkIn(box, mm, LINES.base - rim, unit, smooth);
      return { letter, paths: paths && directed(paths.map((p) => rounded(p))).filter((p) => Math.abs(areaOf(p)) > 1) };
    }),
  };
}
export const SHEET_MM = PAGE;
