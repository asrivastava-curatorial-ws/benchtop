/**
 * Drawing fantasy and history maps as SVG, in the map's own cell coordinates: coastlines traced from the
 * height field (or the real Earth's land), realms tinted and bordered, rivers, roads, mountains, forests,
 * places, labels and the old-map furniture (compass rose, scale bar, cartouche, frame).
 */
import { contours } from 'd3-contour';
import { geoEquirectangular, geoPath } from 'd3-geo';
import type { Feature, MultiPolygon } from 'geojson';
import type { Symbol as MapSymbol, Place, Polyline, Realm } from './world';

export type MapStyle = 'parchment' | 'atlas' | 'ink';

export interface Label {
  readonly id: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /** Text height in cells. */
  readonly size: number;
  /** Degrees. */
  readonly angle: number;
  readonly kind: 'realm' | 'sea' | 'region' | 'place';
}

export interface Road {
  readonly id: string;
  readonly points: readonly (readonly [number, number])[];
  readonly kind: 'road' | 'track' | 'sea-route';
}

export interface Decor {
  readonly compass: boolean;
  readonly scale: boolean;
  readonly cartouche: boolean;
  readonly frame: boolean;
  readonly grid: boolean;
}

export interface WorldPicture {
  readonly width: number;
  readonly height: number;
  /** Land outline in cell coordinates (path data). */
  readonly land: string;
  /** Realm outlines by realm id (path data). */
  readonly realmPaths: ReadonlyMap<number, string>;
  readonly realms: readonly Realm[];
  readonly rivers: readonly Polyline[];
  readonly roads: readonly Road[];
  readonly places: readonly Place[];
  readonly labels: readonly Label[];
  readonly symbols: readonly MapSymbol[];
  readonly style: MapStyle;
  readonly decor: Decor;
  readonly title: string;
  /** Cells per scale-bar unit and the unit's name (leagues, miles). */
  readonly scaleUnit: { readonly cells: number; readonly name: string };
}

/** Path data of the land in a height field (cells above sea level). */
export function landPath(heights: ArrayLike<number>, width: number, height: number): string {
  const values = Array.from(heights, (v) => v);
  const [land] = contours().size([width, height]).thresholds([0])(values);
  return land ? (geoPath(null)(land as MultiPolygon) ?? '') : '';
}

/** Path data of each realm (cells owned by it, softened a little so borders are not stair-stepped). */
export function realmPaths(owner: Uint8Array, width: number, height: number, ids: readonly number[]): Map<number, string> {
  const out = new Map<number, string>();
  const mask = new Float64Array(width * height);
  for (const id of ids) {
    let any = false;
    for (let i = 0; i < owner.length; i++) {
      const on = owner[i] === id;
      mask[i] = on ? 1 : 0;
      any ||= on;
    }
    if (!any) continue;
    const soft = blur(mask, width, height);
    const [shape] = contours().size([width, height]).thresholds([0.5])(Array.from(soft));
    const d = shape ? geoPath(null)(shape as MultiPolygon) : null;
    if (d) out.set(id, d);
  }
  return out;
}

function blur(src: Float64Array, w: number, h: number): Float64Array {
  const out = new Float64Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          sum += src[yy * w + xx] as number;
          n++;
        }
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

/** The real Earth's land in history-map cells (half a degree each, x from −180°, y from 90° N). */
export function earthPath(land: Feature | MultiPolygon): string {
  const projection = geoEquirectangular()
    .scale(720 / (2 * Math.PI))
    .translate([360, 180]);
  return geoPath(projection)(land as Feature) ?? '';
}

export const lonLatToCell = (lon: number, lat: number): [number, number] => [(lon + 180) * 2, (90 - lat) * 2];
export const cellToLonLat = (x: number, y: number): [number, number] => [x / 2 - 180, 90 - y / 2];

interface Palette {
  readonly paper: string;
  readonly sea: string;
  readonly land: string;
  readonly ink: string;
  readonly water: string;
  readonly river: string;
  readonly road: string;
  readonly realmOpacity: number;
  readonly font: string;
  readonly labelFont: string;
}

const PALETTES: Readonly<Record<MapStyle, Palette>> = {
  parchment: {
    paper: '#efe2c2',
    sea: '#e4d6b3',
    land: '#f4ead2',
    ink: '#4a3a25',
    water: '#8a7d5f',
    river: '#4f6f84',
    road: '#8a5a32',
    realmOpacity: 0.32,
    font: "'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif",
    labelFont: "'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif",
  },
  atlas: {
    paper: '#fbfaf6',
    sea: '#a9cbe3',
    land: '#f3efe2',
    ink: '#3d4f61',
    water: '#6f9ec2',
    river: '#3f7fb5',
    road: '#b0472b',
    realmOpacity: 0.55,
    font: "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    labelFont: "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  },
  ink: {
    paper: '#ffffff',
    sea: '#ffffff',
    land: '#ffffff',
    ink: '#111111',
    water: '#555555',
    river: '#111111',
    road: '#111111',
    realmOpacity: 0,
    font: "Georgia, 'Times New Roman', serif",
    labelFont: "Georgia, 'Times New Roman', serif",
  },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (n: number) => (Math.round(n * 100) / 100).toString();
const polyline = (pts: readonly (readonly [number, number])[]) => {
  if (pts.length < 2) return '';
  // A smooth path through the points (Catmull-Rom as cubic Béziers).
  let d = `M${f(pts[0]?.[0] as number)} ${f(pts[0]?.[1] as number)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)] as readonly [number, number];
    const p1 = pts[i] as readonly [number, number];
    const p2 = pts[i + 1] as readonly [number, number];
    const p3 = pts[Math.min(pts.length - 1, i + 2)] as readonly [number, number];
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
};

function symbolSvg(s: MapSymbol, p: Palette, style: MapStyle): string {
  const k = s.size;
  const { x, y } = s;
  switch (s.kind) {
    case 'mountain':
      return `<path d="M${f(x - 1.3 * k)} ${f(y + 0.7 * k)} L${f(x)} ${f(y - 1.1 * k)} L${f(x + 1.3 * k)} ${f(y + 0.7 * k)}" fill="${p.land}" stroke="${p.ink}" stroke-width="${f(0.16)}" stroke-linejoin="round"/><path d="M${f(x)} ${f(y - 1.1 * k)} L${f(x + 0.35 * k)} ${f(y + 0.7 * k)} L${f(x + 1.3 * k)} ${f(y + 0.7 * k)} Z" fill="${p.ink}" opacity="${style === 'atlas' ? 0.25 : 0.35}"/>`;
    case 'hill':
      return `<path d="M${f(x - 1 * k)} ${f(y + 0.3)} Q${f(x)} ${f(y - 0.9 * k)} ${f(x + 1 * k)} ${f(y + 0.3)}" fill="none" stroke="${p.ink}" stroke-width="0.14"/>`;
    case 'forest':
      return `<circle cx="${f(x)}" cy="${f(y - 0.35)}" r="0.55" fill="${style === 'atlas' ? '#7fa36a' : p.land}" stroke="${p.ink}" stroke-width="0.11"/><line x1="${f(x)}" y1="${f(y + 0.15)}" x2="${f(x)}" y2="${f(y + 0.55)}" stroke="${p.ink}" stroke-width="0.11"/>`;
    case 'marsh':
      return `<path d="M${f(x - 0.8)} ${f(y)} h1.6 M${f(x - 0.5)} ${f(y + 0.35)} h1 M${f(x - 0.2)} ${f(y - 0.4)} v0.4 M${f(x + 0.3)} ${f(y - 0.3)} v0.3" stroke="${p.water}" stroke-width="0.1"/>`;
    case 'dunes':
      return `<path d="M${f(x - 1)} ${f(y + 0.2)} q0.5 -0.6 1 0 q0.5 -0.6 1 0" fill="none" stroke="${p.ink}" stroke-width="0.1" opacity="0.7"/>`;
  }
}

function placeSvg(pl: Place, p: Palette, scale: number): string {
  const { x, y } = pl;
  const s = scale;
  let mark: string;
  switch (pl.kind) {
    case 'capital':
      mark = `<rect x="${f(x - 0.7 * s)}" y="${f(y - 0.7 * s)}" width="${f(1.4 * s)}" height="${f(1.4 * s)}" fill="${p.ink}" transform="rotate(45 ${f(x)} ${f(y)})"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(0.35 * s)}" fill="${p.paper}"/>`;
      break;
    case 'city':
      mark = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.6 * s)}" fill="${p.paper}" stroke="${p.ink}" stroke-width="${f(0.18 * s)}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(0.22 * s)}" fill="${p.ink}"/>`;
      break;
    case 'castle':
      mark = `<path d="M${f(x - 0.7 * s)} ${f(y + 0.6 * s)} v${f(-1.2 * s)} h${f(0.35 * s)} v${f(0.3 * s)} h${f(0.35 * s)} v${f(-0.3 * s)} h${f(0.35 * s)} v${f(0.3 * s)} h${f(0.35 * s)} v${f(-0.3 * s)} v${f(1.2 * s)} z" fill="${p.ink}"/>`;
      break;
    case 'port':
      mark = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.45 * s)}" fill="${p.paper}" stroke="${p.ink}" stroke-width="${f(0.16 * s)}"/><path d="M${f(x)} ${f(y - 0.45 * s)} v${f(0.9 * s)} M${f(x - 0.4 * s)} ${f(y + 0.25 * s)} q${f(0.4 * s)} ${f(0.4 * s)} ${f(0.8 * s)} 0" fill="none" stroke="${p.ink}" stroke-width="${f(0.12 * s)}"/>`;
      break;
    case 'ruin':
      mark = `<path d="M${f(x - 0.6 * s)} ${f(y + 0.5 * s)} v${f(-0.9 * s)} M${f(x)} ${f(y + 0.5 * s)} v${f(-0.6 * s)} M${f(x + 0.6 * s)} ${f(y + 0.5 * s)} v${f(-1 * s)} M${f(x - 0.8 * s)} ${f(y + 0.5 * s)} h${f(1.6 * s)}" stroke="${p.ink}" stroke-width="${f(0.16 * s)}"/>`;
      break;
    case 'temple':
      mark = `<path d="M${f(x - 0.7 * s)} ${f(y - 0.2 * s)} L${f(x)} ${f(y - 0.8 * s)} L${f(x + 0.7 * s)} ${f(y - 0.2 * s)} Z M${f(x - 0.5 * s)} ${f(y - 0.2 * s)} v${f(0.8 * s)} M${f(x + 0.5 * s)} ${f(y - 0.2 * s)} v${f(0.8 * s)} M${f(x - 0.7 * s)} ${f(y + 0.6 * s)} h${f(1.4 * s)}" fill="none" stroke="${p.ink}" stroke-width="${f(0.14 * s)}"/>`;
      break;
    default:
      mark = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.4 * s)}" fill="${p.ink}"/>`;
  }
  const size = (pl.kind === 'capital' ? 1.7 : pl.kind === 'city' ? 1.4 : 1.15) * s;
  return `${mark}<text x="${f(x + 0.9 * s)}" y="${f(y - 0.6 * s)}" font-size="${f(size)}" fill="${p.ink}" stroke="${p.paper}" stroke-width="${f(size * 0.18)}" paint-order="stroke"${pl.kind === 'capital' ? ' font-weight="700"' : ''}>${esc(pl.name)}</text>`;
}

/** The compass rose: an eight-pointed star with N marked. */
function compassSvg(cx: number, cy: number, r: number, p: Palette): string {
  const pts: string[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2;
    const rr = i % 4 === 0 ? r : i % 2 === 0 ? r * 0.6 : r * 0.22;
    pts.push(`${f(cx + rr * Math.cos(a))},${f(cy + rr * Math.sin(a))}`);
  }
  return `<g><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.72)}" fill="none" stroke="${p.ink}" stroke-width="${f(r * 0.02)}"/><polygon points="${pts.join(' ')}" fill="${p.paper}" stroke="${p.ink}" stroke-width="${f(r * 0.025)}"/><path d="M${f(cx)} ${f(cy - r)} L${f(cx + r * 0.1)} ${f(cy)} L${f(cx - r * 0.1)} ${f(cy)} Z" fill="${p.ink}"/><text x="${f(cx)}" y="${f(cy - r * 1.08)}" font-size="${f(r * 0.32)}" text-anchor="middle" fill="${p.ink}" font-weight="700">N</text></g>`;
}

/** The whole map as an SVG document (or just its inner layers). */
export function worldSvg(pic: WorldPicture, options: { readonly standalone?: boolean; readonly view?: { x: number; y: number; w: number; h: number } } = {}): string {
  const p = PALETTES[pic.style];
  const { width: W, height: H } = pic;
  const v = options.view ?? { x: 0, y: 0, w: W, h: H };
  const unit = Math.max(W, H) / 240;
  const parts: string[] = [];
  parts.push(
    `<defs><clipPath id="mm-land"><path d="${pic.land}"/></clipPath>${
      pic.style === 'parchment'
        ? `<radialGradient id="mm-vignette" cx="50%" cy="50%" r="75%"><stop offset="60%" stop-color="${p.paper}" stop-opacity="0"/><stop offset="100%" stop-color="#7a5a2a" stop-opacity="0.35"/></radialGradient>`
        : ''
    }</defs>`,
  );
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${p.sea}"/>`);
  // Water lines round the coasts: the land stroked wide and faint, under the land itself.
  if (pic.style !== 'atlas') {
    for (const [w2, o] of [
      [4.2, 0.12],
      [2.8, 0.16],
      [1.4, 0.22],
    ] as const)
      parts.push(`<path d="${pic.land}" fill="none" stroke="${p.water}" stroke-width="${f(w2 * unit)}" stroke-opacity="${o}" stroke-linejoin="round"/>`);
  } else parts.push(`<path d="${pic.land}" fill="none" stroke="${p.water}" stroke-width="${f(1.6 * unit)}" stroke-opacity="0.35" stroke-linejoin="round"/>`);
  parts.push(`<path d="${pic.land}" fill="${p.land}" stroke="${p.ink}" stroke-width="${f(0.32 * unit)}" stroke-linejoin="round"/>`);
  if (pic.decor.grid) {
    const grid: string[] = [];
    for (let x = 0; x <= W; x += W / 12) grid.push(`M${f(x)} 0 V${H}`);
    for (let y = 0; y <= H; y += H / 6) grid.push(`M0 ${f(y)} H${W}`);
    parts.push(`<path d="${grid.join(' ')}" stroke="${p.ink}" stroke-width="${f(0.08 * unit)}" stroke-opacity="0.35" fill="none"/>`);
  }
  // Realms: tinted inside the land, with borders.
  const realmFill: string[] = [];
  const realmLine: string[] = [];
  for (const realm of pic.realms) {
    const d = pic.realmPaths.get(realm.id);
    if (!d) continue;
    if (p.realmOpacity > 0) realmFill.push(`<path d="${d}" fill="${realm.colour}" fill-opacity="${p.realmOpacity}"/>`);
    realmLine.push(
      `<path d="${d}" fill="none" stroke="${pic.style === 'atlas' ? '#7a5c8a' : p.ink}" stroke-width="${f(0.28 * unit)}" stroke-dasharray="${pic.style === 'atlas' ? '' : f(1.2 * unit)} ${pic.style === 'atlas' ? '' : f(0.6 * unit)}" stroke-opacity="0.7"/>`,
    );
  }
  parts.push(`<g clip-path="url(#mm-land)">${realmFill.join('')}${realmLine.join('')}</g>`);
  for (const s of pic.symbols) parts.push(symbolSvg({ ...s, size: s.size * unit, x: s.x, y: s.y }, p, pic.style));
  for (const r of pic.rivers) parts.push(`<path d="${polyline(r.points)}" fill="none" stroke="${p.river}" stroke-width="${f(r.width * 0.32 * unit)}" stroke-linecap="round" stroke-linejoin="round"/>`);
  for (const r of pic.roads)
    parts.push(
      `<path d="${polyline(r.points)}" fill="none" stroke="${r.kind === 'sea-route' ? p.water : p.road}" stroke-width="${f((r.kind === 'road' ? 0.3 : 0.22) * unit)}" stroke-dasharray="${f((r.kind === 'road' ? 1.1 : 0.6) * unit)} ${f(0.5 * unit)}" stroke-linecap="round"/>`,
    );
  for (const pl of pic.places) parts.push(placeSvg(pl, p, unit));
  for (const l of pic.labels) {
    const italic = l.kind === 'sea' || l.kind === 'region';
    const spacing = l.kind === 'realm' ? l.size * 0.12 : l.kind === 'sea' ? l.size * 0.15 : 0;
    parts.push(
      `<text x="${f(l.x)}" y="${f(l.y)}" transform="rotate(${f(l.angle)} ${f(l.x)} ${f(l.y)})" font-size="${f(l.size)}" text-anchor="middle" fill="${l.kind === 'sea' ? p.water : p.ink}" font-family="${p.labelFont.replace(/"/g, "'")}"${italic ? ' font-style="italic"' : ''}${l.kind === 'realm' ? ' font-variant="small-caps"' : ''} letter-spacing="${f(spacing)}" stroke="${p.paper}" stroke-width="${f(l.size * 0.12)}" stroke-opacity="0.8" paint-order="stroke">${esc(l.kind === 'realm' ? l.text.toUpperCase() : l.text)}</text>`,
    );
  }
  // Furniture, placed in the corners of the view.
  if (pic.decor.compass) parts.push(compassSvg(v.x + v.w - 12 * unit, v.y + v.h - 13 * unit, 8 * unit, p));
  if (pic.decor.scale) {
    const cells = pic.scaleUnit.cells;
    const steps = 4;
    const x0 = v.x + 8 * unit;
    const y0 = v.y + v.h - 7 * unit;
    const seg: string[] = [];
    for (let i = 0; i < steps; i++)
      seg.push(`<rect x="${f(x0 + i * cells)}" y="${f(y0)}" width="${f(cells)}" height="${f(0.8 * unit)}" fill="${i % 2 ? p.paper : p.ink}" stroke="${p.ink}" stroke-width="${f(0.12 * unit)}"/>`);
    parts.push(
      `${seg.join('')}<text x="${f(x0)}" y="${f(y0 - 0.8 * unit)}" font-size="${f(1.6 * unit)}" fill="${p.ink}">0</text><text x="${f(x0 + steps * cells)}" y="${f(y0 - 0.8 * unit)}" font-size="${f(1.6 * unit)}" text-anchor="middle" fill="${p.ink}">${steps} ${esc(pic.scaleUnit.name)}</text>`,
    );
  }
  if (pic.decor.cartouche && pic.title) {
    const size = 4.2 * unit;
    const w = Math.max(30 * unit, pic.title.length * size * 0.6 + 8 * unit);
    const x0 = v.x + 6 * unit;
    const y0 = v.y + 5 * unit;
    parts.push(
      `<g><rect x="${f(x0)}" y="${f(y0)}" width="${f(w)}" height="${f(size * 2.2)}" rx="${f(1.2 * unit)}" fill="${p.paper}" stroke="${p.ink}" stroke-width="${f(0.3 * unit)}"/><rect x="${f(x0 + 0.8 * unit)}" y="${f(y0 + 0.8 * unit)}" width="${f(w - 1.6 * unit)}" height="${f(size * 2.2 - 1.6 * unit)}" rx="${f(0.8 * unit)}" fill="none" stroke="${p.ink}" stroke-width="${f(0.12 * unit)}"/><text x="${f(x0 + w / 2)}" y="${f(y0 + size * 1.45)}" font-size="${f(size)}" text-anchor="middle" fill="${p.ink}" font-family="${p.labelFont.replace(/"/g, "'")}" font-style="italic">${esc(pic.title)}</text></g>`,
    );
  }
  if (pic.decor.frame)
    parts.push(
      `<rect x="${f(v.x + 1.5 * unit)}" y="${f(v.y + 1.5 * unit)}" width="${f(v.w - 3 * unit)}" height="${f(v.h - 3 * unit)}" fill="none" stroke="${p.ink}" stroke-width="${f(0.6 * unit)}"/><rect x="${f(v.x + 2.6 * unit)}" y="${f(v.y + 2.6 * unit)}" width="${f(v.w - 5.2 * unit)}" height="${f(v.h - 5.2 * unit)}" fill="none" stroke="${p.ink}" stroke-width="${f(0.18 * unit)}"/>`,
    );
  if (pic.style === 'parchment') parts.push(`<rect x="${f(v.x)}" y="${f(v.y)}" width="${f(v.w)}" height="${f(v.h)}" fill="url(#mm-vignette)" pointer-events="none"/>`);
  const inner = `<g font-family="${p.font.replace(/"/g, "'")}">${parts.join('')}</g>`;
  if (!options.standalone) return inner;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(v.x)} ${f(v.y)} ${f(v.w)} ${f(v.h)}" width="${Math.round(v.w * 6)}" height="${Math.round(v.h * 6)}"><rect x="${f(v.x)}" y="${f(v.y)}" width="${f(v.w)}" height="${f(v.h)}" fill="${p.paper}"/>${inner}</svg>`;
}

/** Labels for the realms at the middle of their land, and for the largest seas. */
export function autoLabels(owner: Uint8Array, heights: ArrayLike<number> | null, width: number, height: number, realms: readonly Realm[]): Label[] {
  const out: Label[] = [];
  const unit = Math.max(width, height) / 240;
  for (const realm of realms) {
    let sx = 0;
    let sy = 0;
    let n = 0;
    let minX = width;
    let maxX = 0;
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] !== realm.id) continue;
      const x = i % width;
      sx += x;
      sy += Math.floor(i / width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      n++;
    }
    if (n < 20) continue;
    // As large as the realm allows, but no wider than most of it.
    const fit = (0.85 * (maxX - minX + 1)) / Math.max(4, realm.name.length * 0.78);
    const size = Math.min(4 * unit, Math.max(1.4 * unit, Math.min(fit, (Math.sqrt(n) / 9) * unit)));
    out.push({ id: `realm-${realm.id}`, text: realm.name, x: sx / n, y: sy / n, size, angle: 0, kind: 'realm' });
  }
  if (heights) {
    // The emptiest stretch of sea in each quarter of the map.
    const quarters = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    const names = ['The Sundering Sea', 'Gulf of Storms', 'The Quiet Deep', 'Sea of Lanterns'];
    quarters.forEach(([qx, qy], k) => {
      let best = -1;
      let bx = 0;
      let by = 0;
      for (let y = Math.floor((qy as number) * (height / 2)) + 4; y < ((qy as number) + 1) * (height / 2) - 4; y += 3) {
        for (let x = Math.floor((qx as number) * (width / 2)) + 4; x < ((qx as number) + 1) * (width / 2) - 4; x += 3) {
          let water = 0;
          for (let dy = -6; dy <= 6; dy += 3) for (let dx = -10; dx <= 10; dx += 5) if ((heights[(y + dy) * width + x + dx] ?? 1) < 0) water++;
          if (water > best) {
            best = water;
            bx = x;
            by = y;
          }
        }
      }
      if (best >= 20) out.push({ id: `sea-${k}`, text: names[k] as string, x: bx, y: by, size: 2.6 * unit, angle: 0, kind: 'sea' });
    });
  }
  return out;
}
