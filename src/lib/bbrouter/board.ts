/**
 * Breadboard geometry for the Breadboard Router: holes on a 0.1-inch grid, the strips the board
 * joins, and jumper-wire paths with their cut lengths.
 *
 * Coordinates are in grid units (2.54 mm).  Column c runs left to right from 0; y is the row:
 * the top rails at -4 (+) and -3 (−), terminal rows a–e at 0–4, the centre channel, f–j at 7–11,
 * and the bottom rails at 14 (−) and 15 (+).  A 0.3-inch DIP chip straddles the channel with its
 * pins in rows e and f.
 */

export const PITCH_MM = 2.54;

export type BoardSize = 'full' | 'half';

export interface BoardSpec {
  readonly size: BoardSize;
  readonly name: string;
  readonly cols: number;
  /** First and last columns of the rail holes (in groups of five with a gap between groups). */
  readonly railFrom: number;
  readonly railTo: number;
}

export const BOARDS: Readonly<Record<BoardSize, BoardSpec>> = {
  full: { size: 'full', name: 'Full size, 830 points', cols: 63, railFrom: 2, railTo: 60 },
  half: { size: 'half', name: 'Half size, 400 points', cols: 30, railFrom: 1, railTo: 29 },
};

export interface RowSpec {
  readonly name: string;
  readonly y: number;
  readonly rail?: '+' | '-';
}

export const ROWS: readonly RowSpec[] = [
  { name: 'T+', y: -4, rail: '+' },
  { name: 'T-', y: -3, rail: '-' },
  ...['a', 'b', 'c', 'd', 'e'].map((name, i) => ({ name, y: i })),
  ...['f', 'g', 'h', 'i', 'j'].map((name, i) => ({ name, y: 7 + i })),
  { name: 'B-', y: 14, rail: '-' },
  { name: 'B+', y: 15, rail: '+' },
];

const ROW_AT = new Map(ROWS.map((r) => [r.y, r]));

export const rowAt = (y: number): RowSpec | undefined => ROW_AT.get(y);
export const isRailRow = (y: number): boolean => ROW_AT.get(y)?.rail !== undefined;
/** The top and bottom of the board's drawing, in grid units. */
export const BOARD_TOP = -5.2;
export const BOARD_BOTTOM = 16.2;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A hole on the board: column c, row y. */
export interface Hole {
  readonly c: number;
  readonly y: number;
}

/** Whether there is a hole here on this board. */
export function isHole(board: BoardSpec, h: Hole): boolean {
  if (!Number.isInteger(h.c) || !Number.isInteger(h.y)) return false;
  const row = ROW_AT.get(h.y);
  if (!row) return false;
  if (row.rail) return h.c >= board.railFrom && h.c <= board.railTo && (h.c - board.railFrom) % 6 !== 5;
  return h.c >= 0 && h.c < board.cols;
}

/** Every hole of the board, rails first. */
export function holes(board: BoardSpec): Hole[] {
  const out: Hole[] = [];
  for (const row of ROWS) for (let c = 0; c < board.cols + 2; c++) if (isHole(board, { c, y: row.y })) out.push({ c, y: row.y });
  return out;
}

export const holeKey = (h: Hole): string => `${h.c},${h.y}`;

/** The name printed on the board: "e12", or "top + rail 12". */
export function holeName(h: Hole): string {
  const row = ROW_AT.get(h.y);
  if (!row) return `(${h.c + 1}, ${h.y})`;
  if (row.rail) return `${row.y < 0 ? 'top' : 'bottom'} ${row.rail === '+' ? '+' : '−'} rail ${h.c + 1}`;
  return `${row.name}${h.c + 1}`;
}

/** The strip a hole belongs to: holes in one strip are joined inside the board. */
export function stripOf(board: BoardSpec, h: Hole, splitRails: boolean): string {
  const row = ROW_AT.get(h.y);
  if (row?.rail) {
    const half = splitRails && h.c > (board.railFrom + board.railTo) / 2 ? ':R' : '';
    return `${row.name}${half}`;
  }
  return `${h.y <= 4 ? 'top' : 'bottom'}:${h.c}`;
}

/** The holes joined to this one by the board itself. */
export function stripHoles(board: BoardSpec, h: Hole, splitRails: boolean): Hole[] {
  const strip = stripOf(board, h, splitRails);
  const row = ROW_AT.get(h.y);
  if (row?.rail) {
    const out: Hole[] = [];
    for (let c = board.railFrom; c <= board.railTo; c++) {
      const other = { c, y: h.y };
      if (isHole(board, other) && stripOf(board, other, splitRails) === strip) out.push(other);
    }
    return out;
  }
  const first = h.y <= 4 ? 0 : 7;
  return [0, 1, 2, 3, 4].map((i) => ({ c: h.c, y: first + i }));
}

/** Turns an offset by quarter turns clockwise (y points down). */
export function turn(dx: number, dy: number, rot: number): [number, number] {
  let x = dx;
  let y = dy;
  for (let i = 0; i < ((rot % 4) + 4) % 4; i++) [x, y] = [-y, x];
  return [x + 0, y + 0];
}

/* ------------------------------------------------------------------ wires -- */

/** How a jumper runs: flat along the board, across first ('h') or down first ('v'), or a flying wire straight over. */
export type Route = 'h' | 'v' | 'direct';

/** The corners of a wire from a to b. */
export function wirePath(a: Point, b: Point, route: Route): Point[] {
  if (route === 'direct' || a.x === b.x || a.y === b.y) return [a, b];
  return route === 'h' ? [a, { x: b.x, y: a.y }, b] : [a, { x: a.x, y: b.y }, b];
}

/** Length of a path, in grid units. */
export function pathLength(points: readonly Point[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += Math.hypot((points[i] as Point).x - (points[i - 1] as Point).x, (points[i] as Point).y - (points[i - 1] as Point).y);
  return n;
}

export interface CutSettings {
  /** Bare wire pushed into the hole at each end, mm. */
  readonly strip: number;
  /** Allowance for each bend down into a hole, mm. */
  readonly bend: number;
}

export const DEFAULT_CUT: CutSettings = { strip: 6, bend: 1 };

/**
 * What to cut for a solid-core jumper: the span along the board plus, at each end, the bend and
 * the bare end; a flying wire gets an arch a quarter longer than the gap.  Rounded up to the mm.
 */
export function cutLength(points: readonly Point[], route: Route, settings: CutSettings = DEFAULT_CUT): { readonly span: number; readonly cut: number } {
  const span = pathLength(points) * PITCH_MM;
  const run = route === 'direct' && points.length === 2 ? span * 1.25 + 4 : span;
  return { span, cut: Math.ceil(run + 2 * (settings.strip + settings.bend)) };
}
