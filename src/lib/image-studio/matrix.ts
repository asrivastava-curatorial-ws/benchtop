/** Placing pictures: 3 × 3 matrices, row by row. */
import type { Matrix } from './model';

export interface XY {
  x: number;
  y: number;
}
export const ONE: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const times = (a: Matrix, b: Matrix): Matrix => {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]);
  return out as unknown as Matrix;
};
export const chain = (...list: Matrix[]): Matrix => list.reduce(times, ONE);
export const shift = (x: number, y: number): Matrix => [1, 0, x, 0, 1, y, 0, 0, 1];
export const zoom = (x: number, y = x): Matrix => [x, 0, 0, 0, y, 0, 0, 0, 1];
export const turned = (degrees: number): Matrix => {
  const a = (degrees * Math.PI) / 180;
  return [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
};
export const skewed = (x: number, y: number): Matrix => [1, Math.tan((x * Math.PI) / 180), 0, Math.tan((y * Math.PI) / 180), 1, 0, 0, 0, 1];
export function apply(m: Matrix, x: number, y: number): XY {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}
export function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
}
/** Takes a box of this size to four corners (top left, top right, bottom right, bottom left). */
export function toQuad(width: number, height: number, q: readonly XY[]): Matrix {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const sy = p0.y - p1.y + p2.y - p3.y;
  let g = 0;
  let h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1 || 1e-12;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  const unit: Matrix = [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
  return times(unit, zoom(1 / width, 1 / height));
}
export const corners = (m: Matrix, width: number, height: number): XY[] => [apply(m, 0, 0), apply(m, width, 0), apply(m, width, height), apply(m, 0, height)];
export function boundsOf(points: readonly XY[]): { x: number; y: number; w: number; h: number } {
  const x = Math.min(...points.map((p) => p.x));
  const y = Math.min(...points.map((p) => p.y));
  return { x, y, w: Math.max(...points.map((p) => p.x)) - x, h: Math.max(...points.map((p) => p.y)) - y };
}
/** How much larger things get, on the whole. */
export const scaleOf = (m: Matrix): number => Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3])) / Math.abs(m[8] || 1);
/** Whether it only moves by whole pixels. */
export const isShift = (m: Matrix): boolean => m[0] === 1 && m[1] === 0 && m[3] === 0 && m[4] === 1 && m[6] === 0 && m[7] === 0 && m[8] === 1 && Number.isInteger(m[2]) && Number.isInteger(m[5]);
