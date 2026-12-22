/**
 * The charts of Data Dashboards, drawn as SVG: columns and bars (grouped or
 * stacked), lines, areas, pie and donut, scatter, histogram, heat map and maps
 * (countries shaded, or points).  Every mark carries its category in
 * data-x (and series in data-s), so a click can filter the rest of the page.
 * Text and axes use currentColor, so the charts follow the app's theme; the
 * series colours are the Okabe–Ito palette, distinct for colour-blind eyes.
 */
import { escapeXml } from './text';

export const PALETTE = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442', '#7F7F7F'];

export interface Row {
  readonly x: unknown;
  readonly s?: string;
  readonly v: readonly (number | null)[];
}

export interface ChartSpec {
  readonly kind: 'column' | 'bar' | 'stacked' | 'line' | 'area' | 'pie' | 'scatter' | 'histogram' | 'heatmap';
  readonly width: number;
  readonly height: number;
  /** Names of the values (v0, v1…), used when there is no series column. */
  readonly valueNames: readonly string[];
  readonly format?: 'number' | 'currency' | 'percent';
  /** Categories picked on the page, drawn strong; the others are drawn faint. */
  readonly selected?: ReadonlySet<string>;
  /** What the chart shows, for screen readers. */
  readonly label?: string;
}

/* ------------------------------------------------------------- numbers -- */

export function formatValue(v: number | null | undefined, format: ChartSpec['format'] = 'number', compact = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  if (format === 'percent') return `${(v * 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
  const opts: Intl.NumberFormatOptions = compact ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 };
  const text = v.toLocaleString('en-IN', opts);
  return format === 'currency' ? `₹${text}` : text;
}

export function categoryText(x: unknown): string {
  if (x === null || x === undefined) return '(blank)';
  if (x instanceof Date) {
    const iso = x.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
  }
  if (typeof x === 'number') return Number.isInteger(x) ? String(x) : String(+x.toPrecision(10));
  return String(x);
}

function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (lo === hi) {
    hi = lo === 0 ? 1 : lo + Math.abs(lo) * 0.1;
    lo = Math.min(lo, 0);
  }
  const span = hi - lo;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? mag * 10;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let t = start; t <= hi + step * 0.5; t += step) ticks.push(+t.toPrecision(12));
  return ticks;
}

const faint = (sel: ReadonlySet<string> | undefined, key: string) => (sel?.size && !sel.has(key) ? ' opacity="0.3"' : '');
const title = (text: string) => `<title>${escapeXml(text)}</title>`;
const label = (x: number, y: number, text: string, anchor = 'middle', extra = '') =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" fill="currentColor" font-size="11"${extra}>${escapeXml(text)}</text>`;
const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function legend(names: readonly string[], width: number): string {
  if (names.length < 2) return '';
  let x = 8;
  let y = 12;
  const parts: string[] = [];
  names.slice(0, 12).forEach((name, i) => {
    const w = Math.min(160, 18 + shorten(name, 22).length * 6.4);
    if (x + w > width - 8) {
      x = 8;
      y += 16;
    }
    parts.push(`<rect x="${x}" y="${y - 8}" width="10" height="10" rx="2" fill="${PALETTE[i % PALETTE.length]}"/>${label(x + 14, y + 1, shorten(name, 22), 'start')}`);
    x += w;
  });
  return `<g class="dc-legend">${parts.join('')}</g>`;
}

const legendHeight = (names: readonly string[], width: number) => {
  if (names.length < 2) return 0;
  let x = 8;
  let lines = 1;
  for (const name of names.slice(0, 12)) {
    const w = Math.min(160, 18 + shorten(name, 22).length * 6.4);
    if (x + w > width - 8) {
      x = 8;
      lines++;
    }
    x += w;
  }
  return lines * 16 + 6;
};

/* -------------------------------------------------------------- charts -- */

interface Grid {
  readonly cats: string[];
  readonly raw: unknown[];
  readonly series: string[];
  readonly value: (cat: number, series: number) => number | null;
}

/** Categories and series from the rows: a series column, or one series per value. */
function grid(rows: readonly Row[], valueNames: readonly string[]): Grid {
  const cats: string[] = [];
  const raw: unknown[] = [];
  const index = new Map<string, number>();
  for (const r of rows) {
    const key = categoryText(r.x);
    if (!index.has(key)) {
      index.set(key, cats.length);
      cats.push(key);
      raw.push(r.x);
    }
  }
  if (rows.some((r) => r.s !== undefined)) {
    const series = [...new Set(rows.map((r) => r.s ?? '(blank)'))].slice(0, 12);
    const table = new Map<string, number | null>();
    for (const r of rows) table.set(`${index.get(categoryText(r.x))}\u0000${r.s ?? '(blank)'}`, r.v[0] ?? null);
    return { cats, raw, series, value: (c, s) => table.get(`${c}\u0000${series[s]}`) ?? null };
  }
  const byCat = new Map<number, readonly (number | null)[]>();
  for (const r of rows) byCat.set(index.get(categoryText(r.x)) as number, r.v);
  return { cats, raw, series: valueNames.length ? [...valueNames] : ['Value'], value: (c, s) => byCat.get(c)?.[s] ?? null };
}

export function chartSvg(rows: readonly Row[], spec: ChartSpec): string {
  const { width: W, height: H } = spec;
  if (!rows.length)
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${label(W / 2, H / 2, 'No data for these choices', 'middle', ' opacity="0.6"')}</svg>`;
  const svg = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif" role="img" aria-label="${escapeXml(spec.label || 'Chart')}">${body}</svg>`;
  if (spec.kind === 'pie') return svg(pie(rows, spec));
  if (spec.kind === 'scatter') return svg(scatter(rows, spec));
  if (spec.kind === 'histogram') return svg(histogramChart(rows, spec));
  const g = grid(rows, spec.valueNames);
  if (spec.kind === 'heatmap') return svg(heatmap(g, spec));
  const top = legendHeight(g.series, W) + 6;
  const horizontal = spec.kind === 'bar';
  const stacked = spec.kind === 'stacked';
  const values: number[] = [];
  g.cats.forEach((_, c) => {
    if (stacked) {
      let pos = 0;
      let neg = 0;
      g.series.forEach((_, s) => {
        const v = g.value(c, s) ?? 0;
        if (v >= 0) pos += v;
        else neg += v;
      });
      values.push(pos, neg);
    } else for (let s = 0; s < g.series.length; s++) values.push(g.value(c, s) ?? 0);
  });
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const lo = ticks[0] as number;
  const hi = ticks[ticks.length - 1] as number;
  const longest = Math.min(140, Math.max(...g.cats.map((c) => c.length)) * 6.4 + 10);
  const left = horizontal ? longest : Math.max(36, Math.max(...ticks.map((t) => formatValue(t, spec.format, true).length)) * 7 + 8);
  const bottom = horizontal ? 22 : g.cats.length > 8 ? 56 : 26;
  const plotW = W - left - 12;
  const plotH = H - top - bottom;
  const out: string[] = [legend(g.series, W)];
  const scale = (v: number) => ((v - lo) / (hi - lo || 1)) * (horizontal ? plotW : plotH);
  // Grid lines and value axis.
  for (const t of ticks) {
    if (horizontal) {
      const x = left + scale(t);
      out.push(`<line x1="${x}" y1="${top}" x2="${x}" y2="${top + plotH}" stroke="currentColor" stroke-opacity="0.12"/>`, label(x, H - 6, formatValue(t, spec.format, true)));
    } else {
      const y = top + plotH - scale(t);
      out.push(`<line x1="${left}" y1="${y}" x2="${left + plotW}" y2="${y}" stroke="currentColor" stroke-opacity="0.12"/>`, label(left - 6, y + 4, formatValue(t, spec.format, true), 'end'));
    }
  }
  const band = (horizontal ? plotH : plotW) / Math.max(1, g.cats.length);
  const zero = scale(0);
  if (spec.kind === 'line' || spec.kind === 'area') {
    g.series.forEach((name, s) => {
      const pts = g.cats.map((_, c) => {
        const v = g.value(c, s);
        return v === null ? null : [left + band * (c + 0.5), top + plotH - scale(v)];
      });
      const color = PALETTE[s % PALETTE.length];
      const segs: string[] = [];
      let path = '';
      pts.forEach((p) => {
        if (!p) {
          if (path) segs.push(path);
          path = '';
          return;
        }
        path += `${path ? 'L' : 'M'}${(p[0] as number).toFixed(1)},${(p[1] as number).toFixed(1)}`;
      });
      if (path) segs.push(path);
      if (spec.kind === 'area')
        for (const seg of segs) {
          const xs = [...seg.matchAll(/[ML]([\d.]+),/g)].map((m) => m[1]);
          out.push(`<path d="${seg}L${xs[xs.length - 1]},${(top + plotH - zero).toFixed(1)}L${xs[0]},${(top + plotH - zero).toFixed(1)}Z" fill="${color}" fill-opacity="0.22"/>`);
        }
      for (const seg of segs) out.push(`<path d="${seg}" fill="none" stroke="${color}" stroke-width="2"/>`);
      pts.forEach((p, c) => {
        if (!p) return;
        const cat = g.cats[c] as string;
        out.push(
          `<circle cx="${(p[0] as number).toFixed(1)}" cy="${(p[1] as number).toFixed(1)}" r="${g.cats.length > 60 ? 2 : 4}" fill="${color}" data-x="${escapeXml(cat)}"${faint(spec.selected, cat)} style="cursor:pointer">${title(`${cat} · ${name}: ${formatValue(g.value(c, s), spec.format)}`)}</circle>`,
        );
      });
    });
  } else {
    const groups = stacked ? 1 : g.series.length;
    const inner = band * 0.8;
    const each = inner / groups;
    g.cats.forEach((cat, c) => {
      let pos = 0;
      let neg = 0;
      g.series.forEach((name, s) => {
        const v = g.value(c, s);
        if (v === null) return;
        let from: number;
        let to: number;
        if (stacked) {
          from = v >= 0 ? pos : neg + v;
          to = v >= 0 ? pos + v : neg;
          if (v >= 0) pos += v;
          else neg += v;
        } else {
          from = Math.min(0, v);
          to = Math.max(0, v);
        }
        const a = scale(from);
        const b = scale(to);
        const offset = band * c + band * 0.1 + (stacked ? 0 : each * s);
        const size = stacked ? inner : each - (groups > 1 ? 1 : 0);
        const rect = horizontal
          ? `x="${(left + a).toFixed(1)}" y="${(top + offset).toFixed(1)}" width="${Math.max(0.5, b - a).toFixed(1)}" height="${size.toFixed(1)}"`
          : `x="${(left + offset).toFixed(1)}" y="${(top + plotH - b).toFixed(1)}" width="${size.toFixed(1)}" height="${Math.max(0.5, b - a).toFixed(1)}"`;
        out.push(
          `<rect ${rect} rx="2" fill="${PALETTE[s % PALETTE.length]}" data-x="${escapeXml(cat)}"${g.series.length > 1 && spec.valueNames.length <= 1 ? ` data-s="${escapeXml(name)}"` : ''}${faint(spec.selected, cat)} style="cursor:pointer">${title(`${cat}${g.series.length > 1 ? ` · ${name}` : ''}: ${formatValue(v, spec.format)}`)}</rect>`,
        );
      });
    });
  }
  // Category axis.
  const step = Math.max(1, Math.ceil(g.cats.length / Math.max(1, Math.floor((horizontal ? plotH : plotW) / (horizontal ? 16 : 44)))));
  g.cats.forEach((cat, c) => {
    if (c % step) return;
    if (horizontal) out.push(label(left - 6, top + band * (c + 0.5) + 4, shorten(cat, 22), 'end'));
    else if (g.cats.length > 8)
      out.push(
        `<text transform="translate(${(left + band * (c + 0.5)).toFixed(1)},${top + plotH + 10}) rotate(-35)" text-anchor="end" fill="currentColor" font-size="11">${escapeXml(shorten(cat, 14))}</text>`,
      );
    else out.push(label(left + band * (c + 0.5), top + plotH + 16, shorten(cat, Math.max(6, Math.floor(band / 6.5)))));
  });
  out.push(
    horizontal
      ? `<line x1="${left + zero}" y1="${top}" x2="${left + zero}" y2="${top + plotH}" stroke="currentColor" stroke-opacity="0.5"/>`
      : `<line x1="${left}" y1="${top + plotH - zero}" x2="${left + plotW}" y2="${top + plotH - zero}" stroke="currentColor" stroke-opacity="0.5"/>`,
  );
  return svg(out.join(''));
}

function pie(rows: readonly Row[], spec: ChartSpec): string {
  const items = rows.map((r) => ({ key: categoryText(r.x), v: Math.max(0, r.v[0] ?? 0) })).filter((i) => i.v > 0);
  items.sort((a, b) => b.v - a.v);
  const shown = items.slice(0, 7);
  const rest = items.slice(7).reduce((s, i) => s + i.v, 0);
  if (rest > 0) shown.push({ key: 'Other', v: rest });
  const total = shown.reduce((s, i) => s + i.v, 0) || 1;
  const r = Math.min(spec.width * 0.55, spec.height) / 2 - 10;
  const cx = r + 12;
  const cy = spec.height / 2;
  const out: string[] = [];
  let angle = -Math.PI / 2;
  shown.forEach((item, i) => {
    const a = (item.v / total) * Math.PI * 2;
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(angle + a);
    const y2 = cy + r * Math.sin(angle + a);
    const d =
      a >= Math.PI * 2 - 1e-6
        ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${r * 2},0a${r},${r} 0 1,0 ${-r * 2},0`
        : `M${cx},${cy}L${x1.toFixed(1)},${y1.toFixed(1)}A${r},${r} 0 ${a > Math.PI ? 1 : 0},1 ${x2.toFixed(1)},${y2.toFixed(1)}Z`;
    out.push(
      `<path d="${d}" fill="${PALETTE[i % PALETTE.length]}" stroke="var(--panel, #fff)" stroke-width="1.5" data-x="${escapeXml(item.key === 'Other' ? '' : item.key)}"${faint(spec.selected, item.key)} style="cursor:pointer">${title(`${item.key}: ${formatValue(item.v, spec.format)} (${((item.v / total) * 100).toFixed(1)}%)`)}</path>`,
    );
    angle += a;
  });
  out.push(
    `<circle cx="${cx}" cy="${cy}" r="${(r * 0.55).toFixed(1)}" fill="var(--panel, #fff)"/>`,
    label(cx, cy + 5, formatValue(total, spec.format, true), 'middle', ' font-size="15" font-weight="600"'),
  );
  const lx = cx + r + 18;
  shown.forEach((item, i) => {
    const y = cy - (shown.length * 18) / 2 + i * 18 + 10;
    out.push(
      `<rect x="${lx}" y="${y - 9}" width="10" height="10" rx="2" fill="${PALETTE[i % PALETTE.length]}"/>`,
      label(lx + 15, y, `${shorten(item.key, 20)} · ${((item.v / total) * 100).toFixed(0)}%`, 'start'),
    );
  });
  return out.join('');
}

function scatter(rows: readonly Row[], spec: ChartSpec): string {
  const pts = rows.flatMap((r) => {
    const x = typeof r.x === 'number' ? r.x : r.x instanceof Date ? r.x.getTime() : Number(r.x);
    const y = r.v[0];
    return Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) ? [{ x, y, s: r.s ?? '' }] : [];
  });
  if (!pts.length) return label(spec.width / 2, spec.height / 2, 'The x column needs numbers for a scatter plot');
  const series = [...new Set(pts.map((p) => p.s))];
  const top = legendHeight(series.filter(Boolean), spec.width) + 6;
  const xt = niceTicks(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)));
  const yt = niceTicks(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)));
  const left = 48;
  const plotW = spec.width - left - 12;
  const plotH = spec.height - top - 24;
  const sx = (x: number) => left + ((x - (xt[0] as number)) / ((xt[xt.length - 1] as number) - (xt[0] as number) || 1)) * plotW;
  const sy = (y: number) => top + plotH - ((y - (yt[0] as number)) / ((yt[yt.length - 1] as number) - (yt[0] as number) || 1)) * plotH;
  const out: string[] = [legend(series.filter(Boolean), spec.width)];
  for (const t of yt)
    out.push(`<line x1="${left}" y1="${sy(t)}" x2="${left + plotW}" y2="${sy(t)}" stroke="currentColor" stroke-opacity="0.12"/>`, label(left - 6, sy(t) + 4, formatValue(t, spec.format, true), 'end'));
  for (const t of xt) out.push(label(sx(t), spec.height - 6, formatValue(t, 'number', true)));
  for (const p of pts.slice(0, 5000))
    out.push(
      `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="3.5" fill="${PALETTE[series.indexOf(p.s) % PALETTE.length]}" fill-opacity="0.75">${title(`${p.s ? `${p.s}: ` : ''}${formatValue(p.x)}, ${formatValue(p.y, spec.format)}`)}</circle>`,
    );
  return out.join('');
}

function histogramChart(rows: readonly Row[], spec: ChartSpec): string {
  const values = rows.map((r) => (typeof r.x === 'number' ? r.x : Number(r.x))).filter((v) => Number.isFinite(v));
  if (!values.length) return label(spec.width / 2, spec.height / 2, 'A histogram needs a column of numbers');
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const bins = Math.max(5, Math.min(40, Math.round(Math.sqrt(values.length))));
  const width = (hi - lo) / bins || 1;
  const counts = new Array<number>(bins).fill(0);
  for (const v of values) counts[Math.min(bins - 1, Math.floor((v - lo) / width))]++;
  const binRows: Row[] = counts.map((c, i) => ({ x: `${formatValue(lo + i * width, 'number', true)}–${formatValue(lo + (i + 1) * width, 'number', true)}`, v: [c] }));
  return chartSvg(binRows, { ...spec, kind: 'column', valueNames: ['Count'], format: 'number', selected: undefined }).replace(/^<svg[^>]*>|<\/svg>$/g, '');
}

function heatmap(g: Grid, spec: ChartSpec): string {
  const rowsN = Math.min(12, g.series.length);
  const colsN = Math.min(200, g.cats.length);
  const left = Math.min(140, Math.max(...g.series.map((s) => s.length)) * 6.4 + 10);
  const plotW = spec.width - left - 10;
  const plotH = spec.height - 40;
  const cw = plotW / Math.max(1, colsN);
  const ch = plotH / Math.max(1, rowsN);
  const all: number[] = [];
  for (let c = 0; c < colsN; c++) for (let s = 0; s < rowsN; s++) all.push(g.value(c, s) ?? 0);
  const max = Math.max(...all, 0);
  const min = Math.min(...all, 0);
  const out: string[] = [];
  for (let s = 0; s < rowsN; s++) {
    out.push(label(left - 6, 8 + ch * (s + 0.5) + 4, shorten(g.series[s] as string, 22), 'end'));
    for (let c = 0; c < colsN; c++) {
      const v = g.value(c, s);
      const t = v === null ? 0 : (v - min) / (max - min || 1);
      out.push(
        `<rect x="${(left + c * cw).toFixed(1)}" y="${(8 + s * ch).toFixed(1)}" width="${Math.max(0.5, cw - 1).toFixed(1)}" height="${Math.max(0.5, ch - 1).toFixed(1)}" fill="#0072B2" fill-opacity="${v === null ? 0.04 : (0.08 + t * 0.92).toFixed(2)}" data-x="${escapeXml(g.cats[c] as string)}" style="cursor:pointer">${title(`${g.cats[c]} · ${g.series[s]}: ${formatValue(v, spec.format)}`)}</rect>`,
      );
    }
  }
  const step = Math.max(1, Math.ceil(colsN / Math.max(1, Math.floor(plotW / 60))));
  for (let c = 0; c < colsN; c += step) out.push(label(left + cw * (c + 0.5), spec.height - 12, shorten(g.cats[c] as string, 10)));
  return out.join('');
}

/* ----------------------------------------------------------------- maps -- */

export interface MapPoint {
  readonly lat: number;
  readonly lon: number;
  readonly label?: string;
  readonly value?: number | null;
}

let world: Promise<{ features: { id?: string | number; properties: { name: string }; geometry: unknown }[] }> | null = null;

async function countries() {
  world ??= (async () => {
    const [{ feature }, topology] = await Promise.all([import('topojson-client'), import('world-atlas/countries-110m.json')]);
    const topo = (topology as { default?: unknown }).default ?? topology;
    return feature(topo as never, (topo as { objects: { countries: unknown } }).objects.countries as never) as unknown as {
      features: { id?: string | number; properties: { name: string }; geometry: unknown }[];
    };
  })();
  return world;
}

const ALIASES: Record<string, string> = {
  usa: 'united states of america',
  us: 'united states of america',
  'united states': 'united states of america',
  uk: 'united kingdom',
  'great britain': 'united kingdom',
  russia: 'russia',
  'south korea': 'south korea',
  'north korea': 'north korea',
  uae: 'united arab emirates',
  czechia: 'czechia',
  'ivory coast': "côte d'ivoire",
  'democratic republic of the congo': 'dem. rep. congo',
  drc: 'dem. rep. congo',
  'bosnia and herzegovina': 'bosnia and herz.',
  'dominican republic': 'dominican rep.',
  'central african republic': 'central african rep.',
  'south sudan': 's. sudan',
  'equatorial guinea': 'eq. guinea',
  eswatini: 'eswatini',
  bharat: 'india',
  ind: 'india',
  in: 'india',
};

/** A world map: countries shaded by value (rows of country name and value), or points. */
export async function mapSvg(
  input: { regions?: readonly Row[]; points?: readonly MapPoint[] },
  spec: { width: number; height: number; format?: ChartSpec['format']; selected?: ReadonlySet<string>; label?: string },
): Promise<string> {
  const [{ geoEqualEarth, geoPath }, geo] = await Promise.all([import('d3-geo'), countries()]);
  const pts = (input.points ?? []).slice(0, 20_000);
  // Points alone: the map shows their part of the world. Shaded countries: the whole world.
  const lons = pts.map((p) => p.lon);
  const lats = pts.map((p) => p.lat);
  const span = pts.length && !input.regions?.length ? Math.max(Math.max(...lons) - Math.min(...lons), Math.max(...lats) - Math.min(...lats)) : 360;
  const pad = Math.max(3, span * 0.3);
  const area =
    span < 120
      ? {
          type: 'MultiPoint',
          coordinates: [
            [Math.max(-180, Math.min(...lons) - pad), Math.max(-80, Math.min(...lats) - pad)],
            [Math.min(180, Math.max(...lons) + pad), Math.min(80, Math.max(...lats) + pad)],
          ],
        }
      : { type: 'Sphere' };
  const projection = geoEqualEarth().fitSize([spec.width - 8, spec.height - 8], area as never);
  const path = geoPath(projection);
  const values = new Map<string, number>();
  for (const r of input.regions ?? []) {
    const key = categoryText(r.x).trim().toLowerCase();
    values.set(ALIASES[key] ?? key, r.v[0] ?? 0);
  }
  const max = Math.max(0, ...values.values());
  const out: string[] = [`<path d="${path({ type: 'Sphere' } as never) ?? ''}" fill="none" stroke="currentColor" stroke-opacity="0.2"/>`];
  for (const f of geo.features) {
    const name = f.properties.name;
    const v = values.get(name.toLowerCase());
    const fill = v === undefined ? 'currentColor" fill-opacity="0.08' : `#0072B2" fill-opacity="${(0.15 + (max ? v / max : 0) * 0.85).toFixed(2)}`;
    out.push(
      `<path d="${path(f as never) ?? ''}" fill="${fill}" stroke="currentColor" stroke-opacity="0.25" stroke-width="0.5" data-x="${escapeXml(name)}"${faint(spec.selected, name)} style="cursor:pointer">${title(v === undefined ? name : `${name}: ${formatValue(v, spec.format)}`)}</path>`,
    );
  }
  const vmax = Math.max(0, ...pts.map((p) => p.value ?? 0));
  for (const p of pts) {
    const xy = projection([p.lon, p.lat]);
    if (!xy) continue;
    const r = p.value && vmax ? 2 + Math.sqrt(p.value / vmax) * 10 : 3;
    out.push(
      `<circle cx="${xy[0].toFixed(1)}" cy="${xy[1].toFixed(1)}" r="${r.toFixed(1)}" fill="#D55E00" fill-opacity="0.6" stroke="#fff" stroke-width="0.5"${p.label ? ` data-x="${escapeXml(p.label)}" style="cursor:pointer"${faint(spec.selected, p.label)}` : ''}>${title(`${p.label ?? ''}${p.value !== undefined && p.value !== null ? ` ${formatValue(p.value, spec.format)}` : ''} (${p.lat.toFixed(3)}, ${p.lon.toFixed(3)})`)}</circle>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${spec.width} ${spec.height}" width="${spec.width}" height="${spec.height}" role="img" aria-label="${escapeXml(spec.label || 'Map')}"><g transform="translate(4,4)">${out.join('')}</g></svg>`;
}
