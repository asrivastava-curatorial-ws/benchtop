/**
 * Self-contained SVG figures for the calculators' previews: XY plots (linear or
 * logarithmic axes), polar plots, heat maps and simple diagrams.  Each figure has
 * its own white background so it reads the same in light and dark themes and when
 * saved as SVG or PNG.
 */
import { CHART_COLORS, formatTick, niceScale } from '../svg-chart';

export const COLORS = CHART_COLORS;
export const INK = '#19222a';
export const MUTED = '#5f6b75';
export const GRID = '#dfe5ea';
const FONT = "font-family='Barlow, system-ui, sans-serif'";

export const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const r2 = (v: number): string => (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '0');

export interface XYSeries {
  readonly name?: string;
  readonly points: readonly (readonly [number, number])[];
  readonly color?: string;
  readonly dash?: boolean;
  readonly markers?: boolean;
  /** Draw markers only. */
  readonly scatter?: boolean;
  readonly width?: number;
  /** Fill down to zero. */
  readonly area?: boolean;
}

export interface XYOptions {
  readonly title?: string;
  readonly xLabel?: string;
  readonly yLabel?: string;
  readonly logX?: boolean;
  readonly logY?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly xMin?: number;
  readonly xMax?: number;
  readonly yMin?: number;
  readonly yMax?: number;
  readonly includeZero?: boolean;
  readonly vlines?: readonly { x: number; label?: string; color?: string }[];
  readonly hlines?: readonly { y: number; label?: string; color?: string }[];
  readonly notes?: readonly { x: number; y: number; text: string; color?: string }[];
  /** Same scale on both axes (drawings, trajectories). */
  readonly equal?: boolean;
}

function logTicks(lo: number, hi: number): number[] {
  const ticks: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) ticks.push(10 ** e);
  return ticks;
}

const logLabel = (v: number): string => {
  const e = Math.round(Math.log10(v));
  return e >= -2 && e <= 4 ? formatTick(v) : `1e${e}`;
};

/** An XY plot of one or more series. */
export function xyPlot(series: readonly XYSeries[], o: XYOptions = {}): string {
  const width = o.width ?? 640;
  const height = o.height ?? 360;
  const legend = series.some((s) => s.name) && series.length > 1;
  const left = 64;
  const right = 18;
  const top = o.title ? 34 : 16;
  const bottom = 46 + (legend ? 20 : 0);
  const all = series.flatMap((s) => s.points).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && (!o.logX || x > 0) && (!o.logY || y > 0));
  const xs = all.map(([x]) => x);
  const ys = all.map(([, y]) => y);
  let x0 = o.xMin ?? (xs.length ? Math.min(...xs) : 0);
  let x1 = o.xMax ?? (xs.length ? Math.max(...xs) : 1);
  let y0 = o.yMin ?? (ys.length ? Math.min(...ys) : 0);
  let y1 = o.yMax ?? (ys.length ? Math.max(...ys) : 1);
  for (const line of o.hlines ?? []) {
    if (o.yMin === undefined) y0 = Math.min(y0, line.y);
    if (o.yMax === undefined) y1 = Math.max(y1, line.y);
  }
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  if (o.equal && !o.logX && !o.logY) {
    const spanX = x1 - x0 || 1;
    const spanY = y1 - y0 || 1;
    const scale = Math.max(spanX / plotW, spanY / plotH);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    x0 = cx - (scale * plotW) / 2;
    x1 = cx + (scale * plotW) / 2;
    y0 = cy - (scale * plotH) / 2;
    y1 = cy + (scale * plotH) / 2;
  }
  const xScale = o.logX
    ? { lo: Math.max(x0, 1e-300), hi: Math.max(x1, x0 * 10), ticks: logTicks(Math.max(x0, 1e-300), Math.max(x1, x0 * 10)) }
    : o.equal
      ? { lo: x0, hi: x1, ticks: niceScale(x0, x1, false).ticks.filter((t) => t >= x0 && t <= x1) }
      : niceScale(x0, x1, o.includeZero ?? false);
  const yScale = o.logY
    ? { lo: Math.max(y0, 1e-300), hi: Math.max(y1, y0 * 10), ticks: logTicks(Math.max(y0, 1e-300), Math.max(y1, y0 * 10)) }
    : o.equal
      ? { lo: y0, hi: y1, ticks: niceScale(y0, y1, false).ticks.filter((t) => t >= y0 && t <= y1) }
      : niceScale(y0, y1, o.includeZero ?? false);
  if (o.logX) {
    xScale.lo = 10 ** Math.floor(Math.log10(xScale.lo));
    xScale.hi = 10 ** Math.ceil(Math.log10(xScale.hi));
  }
  if (o.logY) {
    yScale.lo = 10 ** Math.floor(Math.log10(yScale.lo));
    yScale.hi = 10 ** Math.ceil(Math.log10(yScale.hi));
  }
  const px = (x: number) => left + (o.logX ? (Math.log10(x) - Math.log10(xScale.lo)) / (Math.log10(xScale.hi) - Math.log10(xScale.lo) || 1) : (x - xScale.lo) / (xScale.hi - xScale.lo || 1)) * plotW;
  const py = (y: number) =>
    top + plotH - (o.logY ? (Math.log10(y) - Math.log10(yScale.lo)) / (Math.log10(yScale.hi) - Math.log10(yScale.lo) || 1) : (y - yScale.lo) / (yScale.hi - yScale.lo || 1)) * plotH;
  const parts: string[] = [`<rect width='${width}' height='${height}' fill='#fff'/>`];
  if (o.title) parts.push(`<text x='${width / 2}' y='21' text-anchor='middle' font-size='14' font-weight='600' fill='${INK}' ${FONT}>${esc(o.title)}</text>`);
  for (const t of xScale.ticks) {
    if (t < xScale.lo - 1e-12 || t > xScale.hi + 1e-12) continue;
    const x = px(t);
    parts.push(`<line x1='${r2(x)}' y1='${top}' x2='${r2(x)}' y2='${top + plotH}' stroke='${GRID}'/>`);
    parts.push(`<text x='${r2(x)}' y='${top + plotH + 15}' text-anchor='middle' font-size='11' fill='${MUTED}' ${FONT}>${esc(o.logX ? logLabel(t) : formatTick(t))}</text>`);
  }
  for (const t of yScale.ticks) {
    if (t < yScale.lo - 1e-12 || t > yScale.hi + 1e-12) continue;
    const y = py(t);
    parts.push(`<line x1='${left}' y1='${r2(y)}' x2='${left + plotW}' y2='${r2(y)}' stroke='${GRID}'/>`);
    parts.push(`<text x='${left - 6}' y='${r2(y + 4)}' text-anchor='end' font-size='11' fill='${MUTED}' ${FONT}>${esc(o.logY ? logLabel(t) : formatTick(t))}</text>`);
  }
  parts.push(`<rect x='${left}' y='${top}' width='${plotW}' height='${plotH}' fill='none' stroke='#b4bec6'/>`);
  if (!o.logY && yScale.lo < 0 && yScale.hi > 0) parts.push(`<line x1='${left}' y1='${r2(py(0))}' x2='${left + plotW}' y2='${r2(py(0))}' stroke='#8d99a3'/>`);
  if (o.xLabel) parts.push(`<text x='${left + plotW / 2}' y='${top + plotH + 33}' text-anchor='middle' font-size='12' fill='${INK}' ${FONT}>${esc(o.xLabel)}</text>`);
  if (o.yLabel) parts.push(`<text transform='translate(14 ${top + plotH / 2}) rotate(-90)' text-anchor='middle' font-size='12' fill='${INK}' ${FONT}>${esc(o.yLabel)}</text>`);
  parts.push(`<clipPath id='plot-clip'><rect x='${left}' y='${top}' width='${plotW}' height='${plotH}'/></clipPath><g clip-path='url(#plot-clip)'>`);
  series.forEach((s, index) => {
    const color = s.color ?? COLORS[index % COLORS.length];
    const pts = s.points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && (!o.logX || x > 0) && (!o.logY || y > 0));
    if (!pts.length) return;
    if (!s.scatter) {
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${r2(px(x))} ${r2(py(y))}`).join('');
      if (s.area && !o.logY) {
        const base = py(Math.max(yScale.lo, Math.min(yScale.hi, 0)));
        const first = pts[0] as readonly [number, number];
        const last = pts[pts.length - 1] as readonly [number, number];
        parts.push(`<path d='${d}L${r2(px(last[0]))} ${r2(base)}L${r2(px(first[0]))} ${r2(base)}Z' fill='${color}' fill-opacity='0.15'/>`);
      }
      parts.push(`<path d='${d}' fill='none' stroke='${color}' stroke-width='${s.width ?? 2}'${s.dash ? " stroke-dasharray='6 4'" : ''} stroke-linejoin='round'/>`);
    }
    if (s.markers || s.scatter) for (const [x, y] of pts.slice(0, 2000)) parts.push(`<circle cx='${r2(px(x))}' cy='${r2(py(y))}' r='3' fill='${color}'/>`);
  });
  for (const line of o.vlines ?? []) {
    if (!Number.isFinite(line.x)) continue;
    const x = px(line.x);
    parts.push(`<line x1='${r2(x)}' y1='${top}' x2='${r2(x)}' y2='${top + plotH}' stroke='${line.color ?? MUTED}' stroke-dasharray='4 3'/>`);
    if (line.label) parts.push(`<text x='${r2(x + 4)}' y='${top + 12}' font-size='11' fill='${line.color ?? MUTED}' ${FONT}>${esc(line.label)}</text>`);
  }
  for (const line of o.hlines ?? []) {
    if (!Number.isFinite(line.y)) continue;
    const y = py(line.y);
    parts.push(`<line x1='${left}' y1='${r2(y)}' x2='${left + plotW}' y2='${r2(y)}' stroke='${line.color ?? MUTED}' stroke-dasharray='4 3'/>`);
    if (line.label) parts.push(`<text x='${left + plotW - 4}' y='${r2(y - 4)}' text-anchor='end' font-size='11' fill='${line.color ?? MUTED}' ${FONT}>${esc(line.label)}</text>`);
  }
  for (const note of o.notes ?? []) parts.push(`<text x='${r2(px(note.x) + 5)}' y='${r2(py(note.y) - 5)}' font-size='11' fill='${note.color ?? INK}' ${FONT}>${esc(note.text)}</text>`);
  parts.push('</g>');
  if (legend) {
    let x = left;
    const y = height - 10;
    series.forEach((s, index) => {
      if (!s.name) return;
      const color = s.color ?? COLORS[index % COLORS.length];
      parts.push(`<line x1='${x}' y1='${y - 4}' x2='${x + 18}' y2='${y - 4}' stroke='${color}' stroke-width='3'${s.dash ? " stroke-dasharray='5 3'" : ''}/>`);
      parts.push(`<text x='${x + 23}' y='${y}' font-size='11' fill='${INK}' ${FONT}>${esc(s.name)}</text>`);
      x += 34 + s.name.length * 6.2;
    });
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' viewBox='0 0 ${width} ${height}'>${parts.join('')}</svg>`;
}

/** A polar plot: angles in radians (0 = up, clockwise), radius 0…rMax. */
export function polarPlot(
  series: readonly { name?: string; points: readonly (readonly [number, number])[]; color?: string }[],
  o: { title?: string; rMax?: number; rings?: readonly number[]; ringLabel?: (r: number) => string; size?: number } = {},
): string {
  const size = o.size ?? 420;
  const c = size / 2;
  const top = o.title ? 26 : 0;
  const radius = c - 34;
  const rMax = o.rMax ?? Math.max(1e-12, ...series.flatMap((s) => s.points.map(([, r]) => r)));
  const rings = o.rings ?? [0.25, 0.5, 0.75, 1].map((f) => f * rMax);
  const parts = [`<rect width='${size}' height='${size + top}' fill='#fff'/>`];
  if (o.title) parts.push(`<text x='${c}' y='19' text-anchor='middle' font-size='14' font-weight='600' fill='${INK}' ${FONT}>${esc(o.title)}</text>`);
  parts.push(`<g transform='translate(0 ${top})'>`);
  for (const ring of rings) {
    const r = (ring / rMax) * radius;
    parts.push(`<circle cx='${c}' cy='${c}' r='${r2(r)}' fill='none' stroke='${GRID}'/>`);
    parts.push(`<text x='${c + 3}' y='${r2(c - r - 2)}' font-size='10' fill='${MUTED}' ${FONT}>${esc(o.ringLabel ? o.ringLabel(ring) : formatTick(ring))}</text>`);
  }
  for (let a = 0; a < 360; a += 30) {
    const t = (a * Math.PI) / 180;
    parts.push(`<line x1='${c}' y1='${c}' x2='${r2(c + radius * Math.sin(t))}' y2='${r2(c - radius * Math.cos(t))}' stroke='${GRID}'/>`);
    parts.push(`<text x='${r2(c + (radius + 16) * Math.sin(t))}' y='${r2(c - (radius + 16) * Math.cos(t) + 4)}' text-anchor='middle' font-size='10' fill='${MUTED}' ${FONT}>${a}°</text>`);
  }
  series.forEach((s, index) => {
    const color = s.color ?? COLORS[index % COLORS.length];
    const d = s.points
      .filter(([, r]) => Number.isFinite(r))
      .map(([a, r], i) => {
        const rr = (Math.max(0, r) / rMax) * radius;
        return `${i ? 'L' : 'M'}${r2(c + rr * Math.sin(a))} ${r2(c - rr * Math.cos(a))}`;
      })
      .join('');
    parts.push(`<path d='${d}' fill='${color}' fill-opacity='0.08' stroke='${color}' stroke-width='2'/>`);
  });
  parts.push('</g>');
  const names = series.filter((s) => s.name);
  if (names.length > 1) {
    let x = 10;
    series.forEach((s, index) => {
      if (!s.name) return;
      parts.push(`<rect x='${x}' y='${size + top - 14}' width='12' height='4' fill='${s.color ?? COLORS[index % COLORS.length]}'/>`);
      parts.push(`<text x='${x + 16}' y='${size + top - 9}' font-size='11' fill='${INK}' ${FONT}>${esc(s.name)}</text>`);
      x += 30 + s.name.length * 6.2;
    });
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size + top}' viewBox='0 0 ${size} ${size + top}'>${parts.join('')}</svg>`;
}

/** Colour for a value 0…1 on a perceptually even blue-to-yellow scale. */
export function viridis(t: number): string {
  const stops: readonly (readonly [number, number, number])[] = [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ];
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i] as readonly [number, number, number];
  const b = stops[i + 1] as readonly [number, number, number];
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`;
}

/** Blue-white-red for signed values (t from -1 to 1). */
export function diverging(t: number): string {
  const x = Math.min(1, Math.max(-1, Number.isFinite(t) ? t : 0));
  const blend = (a: number, b: number, f: number) => Math.round(a + (b - a) * f);
  return x < 0 ? `rgb(${blend(255, 33, -x)},${blend(255, 102, -x)},${blend(255, 172, -x)})` : `rgb(${blend(255, 178, x)},${blend(255, 24, x)},${blend(255, 43, x)})`;
}

/** A heat map of grid[row][column] (row 0 at the top), with a colour scale. */
export function heatmap(
  grid: readonly (readonly number[])[],
  o: { title?: string; width?: number; min?: number; max?: number; unit?: string; signed?: boolean; xLabel?: string; yLabel?: string } = {},
): string {
  const rows = grid.length;
  const cols = (grid[0] ?? []).length;
  const width = o.width ?? 560;
  const left = o.yLabel ? 30 : 12;
  const top = o.title ? 30 : 10;
  const cell = Math.max(1, (width - left - 80) / Math.max(1, cols));
  const plotH = cell * rows;
  const height = top + plotH + (o.xLabel ? 34 : 14);
  const values = grid.flat().filter(Number.isFinite);
  const lo = o.min ?? Math.min(...values);
  const hi = o.max ?? Math.max(...values);
  const span = hi - lo || 1;
  const colour = (v: number) => (o.signed ? diverging(v / Math.max(Math.abs(lo), Math.abs(hi), 1e-300)) : viridis((v - lo) / span));
  const parts = [`<rect width='${width}' height='${height}' fill='#fff'/>`];
  if (o.title) parts.push(`<text x='${width / 2}' y='20' text-anchor='middle' font-size='14' font-weight='600' fill='${INK}' ${FONT}>${esc(o.title)}</text>`);
  grid.forEach((row, r) => {
    row.forEach((v, c) => {
      parts.push(`<rect x='${r2(left + c * cell)}' y='${r2(top + r * cell)}' width='${r2(cell + 0.5)}' height='${r2(cell + 0.5)}' fill='${colour(v)}'/>`);
    });
  });
  const scaleX = left + cols * cell + 14;
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    parts.push(
      `<rect x='${r2(scaleX)}' y='${r2(top + plotH * (1 - t) - plotH / 20)}' width='14' height='${r2(plotH / 20 + 0.5)}' fill='${o.signed ? diverging((lo + span * t) / Math.max(Math.abs(lo), Math.abs(hi), 1e-300) || 0) : viridis(t)}'/>`,
    );
  }
  parts.push(`<text x='${r2(scaleX + 18)}' y='${top + 10}' font-size='10' fill='${INK}' ${FONT}>${esc(formatTick(hi))}${o.unit ? ` ${esc(o.unit)}` : ''}</text>`);
  parts.push(`<text x='${r2(scaleX + 18)}' y='${r2(top + plotH)}' font-size='10' fill='${INK}' ${FONT}>${esc(formatTick(lo))}</text>`);
  if (o.xLabel) parts.push(`<text x='${r2(left + (cols * cell) / 2)}' y='${r2(top + plotH + 24)}' text-anchor='middle' font-size='12' fill='${INK}' ${FONT}>${esc(o.xLabel)}</text>`);
  if (o.yLabel) parts.push(`<text transform='translate(14 ${r2(top + plotH / 2)}) rotate(-90)' text-anchor='middle' font-size='12' fill='${INK}' ${FONT}>${esc(o.yLabel)}</text>`);
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${r2(height)}' viewBox='0 0 ${width} ${r2(height)}'>${parts.join('')}</svg>`;
}

/** An SVG document of the given size around ready-made parts (white background). */
export function figure(width: number, height: number, body: string, title?: string): string {
  const head = title ? `<text x='${width / 2}' y='20' text-anchor='middle' font-size='14' font-weight='600' fill='${INK}' ${FONT}>${esc(title)}</text>` : '';
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${r2(width)}' height='${r2(height)}' viewBox='0 0 ${r2(width)} ${r2(height)}'><rect width='${r2(width)}' height='${r2(height)}' fill='#fff'/>${head}${body}</svg>`;
}

/** A text label for figures. */
export const label = (x: number, y: number, text: string, o: { size?: number; anchor?: 'start' | 'middle' | 'end'; color?: string; weight?: number; rotate?: number } = {}): string =>
  `<text x='${r2(x)}' y='${r2(y)}'${o.rotate ? ` transform='rotate(${o.rotate} ${r2(x)} ${r2(y)})'` : ''} text-anchor='${o.anchor ?? 'start'}' font-size='${o.size ?? 11}'${o.weight ? ` font-weight='${o.weight}'` : ''} fill='${o.color ?? INK}' ${FONT}>${esc(text)}</text>`;

/** A data table in CSV form (quoted where needed). */
export function csv(rows: readonly (readonly (string | number)[])[]): string {
  return rows
    .map((row) =>
      row.map((cell) => (typeof cell === 'number' ? (Number.isFinite(cell) ? String(Number(cell.toPrecision(10))) : '') : /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(','),
    )
    .join('\n');
}

/** Stacks several figures (SVG strings from this module) vertically into one image. */
export function stackFigures(svgs: readonly string[]): string {
  if (svgs.length === 1) return svgs[0] ?? '';
  const sizes = svgs.map((svg) => {
    const m = /width=['"]([\d.]+)['"] height=['"]([\d.]+)['"]/.exec(svg);
    return [Number(m?.[1] ?? 600), Number(m?.[2] ?? 300)] as const;
  });
  const width = Math.max(...sizes.map((s) => s[0]));
  let y = 0;
  const parts = svgs.map((svg, i) => {
    const part = `<g transform='translate(0 ${r2(y)})'>${svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')}</g>`;
    y += sizes[i]?.[1] ?? 0;
    return part;
  });
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${r2(width)}' height='${r2(y)}' viewBox='0 0 ${r2(width)} ${r2(y)}'><rect width='${r2(width)}' height='${r2(y)}' fill='#fff'/>${parts.join('')}</svg>`;
}
