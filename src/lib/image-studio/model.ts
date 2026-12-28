/** Image Studio's documents: layers, masks, adjustments, text and shapes. Pixels are kept apart (pixels.ts). */
import type { Values } from './params';

export type Blend =
  | 'pass'
  | 'normal'
  | 'dissolve'
  | 'darken'
  | 'multiply'
  | 'colour-burn'
  | 'linear-burn'
  | 'darker-colour'
  | 'lighten'
  | 'screen'
  | 'colour-dodge'
  | 'add'
  | 'lighter-colour'
  | 'overlay'
  | 'soft-light'
  | 'hard-light'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'difference'
  | 'exclusion'
  | 'subtract'
  | 'divide'
  | 'hue'
  | 'saturation'
  | 'colour'
  | 'luminosity';

/** Names as other editors have them, in their usual order; null stands for a line between groups. */
export const BLENDS: readonly ({ id: Blend; name: string } | null)[] = [
  { id: 'normal', name: 'Normal' },
  { id: 'dissolve', name: 'Dissolve' },
  null,
  { id: 'darken', name: 'Darken' },
  { id: 'multiply', name: 'Multiply' },
  { id: 'colour-burn', name: 'Colour burn' },
  { id: 'linear-burn', name: 'Linear burn' },
  { id: 'darker-colour', name: 'Darker colour' },
  null,
  { id: 'lighten', name: 'Lighten' },
  { id: 'screen', name: 'Screen' },
  { id: 'colour-dodge', name: 'Colour dodge' },
  { id: 'add', name: 'Linear dodge (add)' },
  { id: 'lighter-colour', name: 'Lighter colour' },
  null,
  { id: 'overlay', name: 'Overlay' },
  { id: 'soft-light', name: 'Soft light' },
  { id: 'hard-light', name: 'Hard light' },
  { id: 'vivid-light', name: 'Vivid light' },
  { id: 'linear-light', name: 'Linear light' },
  { id: 'pin-light', name: 'Pin light' },
  { id: 'hard-mix', name: 'Hard mix' },
  null,
  { id: 'difference', name: 'Difference' },
  { id: 'exclusion', name: 'Exclusion' },
  { id: 'subtract', name: 'Subtract' },
  { id: 'divide', name: 'Divide' },
  null,
  { id: 'hue', name: 'Hue' },
  { id: 'saturation', name: 'Saturation' },
  { id: 'colour', name: 'Colour' },
  { id: 'luminosity', name: 'Luminosity' },
];

/** Row by row: x' = (a x + b y + c) / (g x + h y + i) */
export type Matrix = readonly [number, number, number, number, number, number, number, number, number];

export interface Mask {
  /** A bitmap of one channel, as large as the document. */
  bitmap: string;
  on: boolean;
  /** Moves with the layer. */
  linked: boolean;
}

export interface Stop {
  /** 0 to 1. */
  at: number;
  colour: string;
}
export type GradientKindOnly = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
export interface Gradient {
  kind: GradientKindOnly;
  stops: Stop[];
}

export interface TextStyle {
  text: string;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  colour: string;
  align: 'left' | 'center' | 'right' | 'justify';
  /** Times the size. */
  leading: number;
  /** Thousandths of the size between letters. */
  tracking: number;
  /** Wrapped to this width; 0 for lines as typed. */
  width: number;
  outline: string;
  outlineWidth: number;
  /** Bends the line: -100 to 100. */
  arc: number;
  vertical: boolean;
}

export interface Anchor {
  x: number;
  y: number;
  /** Handles, from the point. */
  inX: number;
  inY: number;
  outX: number;
  outY: number;
}
export interface SubPath {
  anchors: Anchor[];
  closed: boolean;
}

export interface ShapeStyle {
  form: 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'path';
  /** The box it is drawn in, before the layer's own place. */
  width: number;
  height: number;
  radius: number;
  sides: number;
  /** For stars: the inner radius as a part of the outer. */
  inner: number;
  paths: SubPath[];
  fill: string | null;
  gradient: Gradient | null;
  angle: number;
  stroke: string | null;
  strokeWidth: number;
  dash: 'solid' | 'dash' | 'dot';
  cap: 'butt' | 'round' | 'square';
}

/** Shadows, glows and the like, drawn from the layer's outline. */
export type Effect =
  | { kind: 'shadow'; on: boolean; blend: Blend; colour: string; opacity: number; angle: number; distance: number; spread: number; size: number }
  | { kind: 'inner-shadow'; on: boolean; blend: Blend; colour: string; opacity: number; angle: number; distance: number; spread: number; size: number }
  | { kind: 'glow'; on: boolean; blend: Blend; colour: string; opacity: number; spread: number; size: number }
  | { kind: 'inner-glow'; on: boolean; blend: Blend; colour: string; opacity: number; spread: number; size: number }
  | {
      kind: 'bevel';
      on: boolean;
      angle: number;
      altitude: number;
      depth: number;
      size: number;
      soften: number;
      light: string;
      dark: string;
      lightOpacity: number;
      darkOpacity: number;
      form: 'inner' | 'outer' | 'emboss';
    }
  | { kind: 'overlay'; on: boolean; blend: Blend; colour: string; opacity: number }
  | { kind: 'gradient'; on: boolean; blend: Blend; gradient: Gradient; angle: number; scale: number; opacity: number }
  | { kind: 'stroke'; on: boolean; blend: Blend; colour: string; opacity: number; size: number; place: 'outside' | 'inside' | 'centre' };

/** An adjustment or filter on one layer alone, still changeable. */
export interface LayerFilter {
  id: string;
  effect: string;
  values: Values;
  on: boolean;
  /** Where it works: a bitmap of one channel, as large as the document. */
  mask: string | null;
}

interface Base {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** Painting keeps what is transparent. */
  lockAlpha: boolean;
  /** 0 to 1. */
  opacity: number;
  blend: Blend;
  /** Shown only where the layer below it is. */
  clip: boolean;
  mask: Mask | null;
  filters: LayerFilter[];
  effects: Effect[];
  /** The place of its top left corner. */
  x: number;
  y: number;
  /** A colour to find it by. */
  tag: string;
}
export interface RasterLayer extends Base {
  kind: 'raster';
  bitmap: string;
  /** Set for a smart layer: its pixels stay as they came, and this places them (x and y are then 0). */
  matrix: Matrix | null;
}
export interface TextLayer extends Base {
  kind: 'text';
  style: TextStyle;
  matrix: Matrix | null;
}
export interface ShapeLayer extends Base {
  kind: 'shape';
  shape: ShapeStyle;
  matrix: Matrix | null;
}
export interface FillLayer extends Base {
  kind: 'fill';
  colour: string;
  gradient: Gradient | null;
  angle: number;
  scale: number;
}
/** Changes everything below it: an adjustment (levels, curves…) or a filter (blur, sharpen…). */
export interface AdjustLayer extends Base {
  kind: 'adjust';
  effect: string;
  values: Values;
}
export interface GroupLayer extends Base {
  kind: 'group';
  open: boolean;
  /** Bottom first, as everywhere here. */
  layers: Layer[];
}
export type Layer = RasterLayer | TextLayer | ShapeLayer | FillLayer | AdjustLayer | GroupLayer;

export interface Guide {
  axis: 'x' | 'y';
  at: number;
}

export interface Doc {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Pixels in an inch, for printing. */
  dpi: number;
  /** Bottom first. */
  layers: Layer[];
  /** The layers worked on, the main one last. */
  active: string[];
  guides: Guide[];
  /** Kept selections, as bitmaps of one channel. */
  channels: { id: string; name: string; bitmap: string }[];
  paths: { id: string; name: string; path: SubPath[] }[];
  /** A film of frames: how long each layer of the top level is shown, in ms (for GIF and WebP). */
  frames: { layer: string; ms: number }[];
}

let counter = 0;
export const newId = (): string => `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const base = (name: string): Base => ({
  id: newId(),
  name,
  visible: true,
  locked: false,
  lockAlpha: false,
  opacity: 1,
  blend: 'normal',
  clip: false,
  mask: null,
  filters: [],
  effects: [],
  x: 0,
  y: 0,
  tag: '',
});

export const rasterLayer = (name: string, bitmap: string, more: Partial<RasterLayer> = {}): RasterLayer => ({ ...base(name), kind: 'raster', bitmap, matrix: null, ...more });
export const groupLayer = (name: string, layers: Layer[] = [], more: Partial<GroupLayer> = {}): GroupLayer => ({ ...base(name), kind: 'group', blend: 'pass', open: true, layers, ...more });
export const fillLayer = (name: string, colour: string, more: Partial<FillLayer> = {}): FillLayer => ({ ...base(name), kind: 'fill', colour, gradient: null, angle: 90, scale: 100, ...more });
export const adjustLayer = (name: string, effect: string, values: Values, more: Partial<AdjustLayer> = {}): AdjustLayer => ({ ...base(name), kind: 'adjust', effect, values, ...more });

export const TEXT: TextStyle = {
  text: '',
  font: 'Barlow',
  size: 64,
  weight: 400,
  italic: false,
  underline: false,
  strike: false,
  colour: '#000000',
  align: 'left',
  leading: 1.2,
  tracking: 0,
  width: 0,
  outline: '#ffffff',
  outlineWidth: 0,
  arc: 0,
  vertical: false,
};
export const textLayer = (style: Partial<TextStyle>, more: Partial<TextLayer> = {}): TextLayer => ({ ...base('Text'), kind: 'text', style: { ...TEXT, ...style }, matrix: null, ...more });

export const SHAPE: ShapeStyle = {
  form: 'rect',
  width: 200,
  height: 120,
  radius: 0,
  sides: 5,
  inner: 0.5,
  paths: [],
  fill: '#2f81f7',
  gradient: null,
  angle: 90,
  stroke: null,
  strokeWidth: 4,
  dash: 'solid',
  cap: 'butt',
};
export const shapeLayer = (shape: Partial<ShapeStyle>, more: Partial<ShapeLayer> = {}): ShapeLayer => ({ ...base('Shape'), kind: 'shape', shape: { ...SHAPE, ...shape }, matrix: null, ...more });

/* ------------------------------------------------------------- the tree of layers -- */

/** Every layer, a group before what is in it. */
export function walk(layers: readonly Layer[], see: (l: Layer, parent: GroupLayer | null) => void, parent: GroupLayer | null = null): void {
  for (const l of layers) {
    see(l, parent);
    if (l.kind === 'group') walk(l.layers, see, l);
  }
}
export function findLayer(layers: readonly Layer[], id: string): Layer | null {
  for (const l of layers) {
    if (l.id === id) return l;
    const inside = l.kind === 'group' ? findLayer(l.layers, id) : null;
    if (inside) return inside;
  }
  return null;
}
/** The list a layer stands in, and its place there. */
export function placeOf(layers: readonly Layer[], id: string, parent: GroupLayer | null = null): { list: readonly Layer[]; at: number; parent: GroupLayer | null } | null {
  const at = layers.findIndex((l) => l.id === id);
  if (at >= 0) return { list: layers, at, parent };
  for (const l of layers) {
    const inside = l.kind === 'group' ? placeOf(l.layers, id, l) : null;
    if (inside) return inside;
  }
  return null;
}
/** The same tree with some layers changed; null takes one out, a list puts several in its place. */
export function mapLayers(layers: readonly Layer[], change: (l: Layer) => Layer | Layer[] | null): Layer[] {
  const out: Layer[] = [];
  for (const l of layers) {
    const made = change(l);
    for (const m of made === null ? [] : Array.isArray(made) ? made : [made]) {
      if (m.kind !== 'group' || m !== l) {
        out.push(m);
        continue;
      }
      const inside = mapLayers(m.layers, change);
      out.push(inside.length === m.layers.length && inside.every((x, i) => x === m.layers[i]) ? m : { ...m, layers: inside });
    }
  }
  return out;
}
export const changeLayer = (doc: Doc, id: string, change: (l: Layer) => Layer): Doc => ({ ...doc, layers: mapLayers(doc.layers, (l) => (l.id === id ? change(l) : l)) });
export const removeLayers = (doc: Doc, ids: ReadonlySet<string>): Doc => ({ ...doc, layers: mapLayers(doc.layers, (l) => (ids.has(l.id) ? null : l)) });
/** Puts a layer above another (or on top of everything). */
export function insertAbove(doc: Doc, layer: Layer, above: string | null): Doc {
  if (!above || !findLayer(doc.layers, above)) return { ...doc, layers: [...doc.layers, layer] };
  return { ...doc, layers: mapLayers(doc.layers, (l) => (l.id === above ? [l, layer] : l)) };
}
/** Moves layers next to another: 'above', 'below', or 'into' a group (on top). */
export function moveLayers(doc: Doc, ids: readonly string[], to: string, where: 'above' | 'below' | 'into'): Doc {
  const moving = new Set(ids);
  if (moving.has(to)) return doc;
  const taken: Layer[] = [];
  walk(doc.layers, (l) => {
    if (moving.has(l.id)) taken.push(l);
  });
  // A group cannot go into itself.
  if (taken.some((l) => l.kind === 'group' && findLayer(l.layers, to))) return doc;
  const tops = taken.filter((l) => !taken.some((g) => g !== l && g.kind === 'group' && findLayer(g.layers, l.id)));
  const rest = removeLayers(doc, new Set(tops.map((l) => l.id)));
  return {
    ...rest,
    layers: mapLayers(rest.layers, (l) => {
      if (l.id !== to) return l;
      if (where === 'into') return l.kind === 'group' ? { ...l, open: true, layers: [...l.layers, ...tops] } : [l, ...tops];
      return where === 'above' ? [l, ...tops] : [...tops, l];
    }),
  };
}

/** The bitmaps a document uses. */
export function bitmapsOf(doc: Doc): Set<string> {
  const out = new Set<string>();
  walk(doc.layers, (l) => {
    if (l.kind === 'raster') out.add(l.bitmap);
    if (l.mask) out.add(l.mask.bitmap);
    for (const f of l.filters) if (f.mask) out.add(f.mask);
  });
  for (const c of doc.channels) out.add(c.bitmap);
  return out;
}
