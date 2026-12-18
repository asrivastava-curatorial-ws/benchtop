/**
 * NURBS Studio's model: objects (points, curves, surfaces, B-rep solids from OpenCascade,
 * meshes and SubD cages) on layers, what each looks like on screen, where its snap points are,
 * how it moves, and how it goes to and from other files.
 */
import {
  add,
  applyMatrix,
  circleThrough,
  curveDomain,
  curvePoint,
  curvePolyline,
  isoCurveU,
  isoCurveV,
  type Matrix,
  type Mesh,
  type NurbsCurve,
  type NurbsSurface,
  surfaceDomainU,
  surfaceDomainV,
  surfacePoint,
  tessellate,
  transformCurve,
  transformSurface,
  type Vec3,
} from './core';
import type { OcShape, ShapeRef } from './occt';
import type { RhinoItem, RhinoLayer } from './rhino';
import { type Cage, cageMesh, smooth } from './subd';

export type ObjectKind = 'point' | 'curve' | 'surface' | 'brep' | 'mesh' | 'subd';

export interface Material {
  readonly colour: string;
  /** 0 to 1. */
  readonly metal: number;
  readonly rough: number;
}

export interface ModelObject {
  readonly id: string;
  readonly name: string;
  readonly layer: string;
  readonly kind: ObjectKind;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly material?: Material;
  readonly point?: Vec3;
  readonly curve?: NurbsCurve;
  readonly surface?: NurbsSurface;
  readonly brep?: OcShape;
  readonly mesh?: { readonly positions: number[]; readonly indices: number[] };
  readonly subd?: { readonly cage: Cage; readonly level: number };
}

export interface Layer {
  readonly name: string;
  readonly colour: string;
  readonly hidden?: boolean;
  readonly locked?: boolean;
}

export const LAYER_COLOURS = ['#000000', '#c92a2a', '#1971c2', '#2f9e44', '#e67700', '#7048e8', '#0c8599', '#868e96'];

export const DEFAULT_LAYERS: readonly Layer[] = [
  { name: 'Default', colour: '#000000' },
  { name: 'Curves', colour: '#1971c2' },
  { name: 'Surfaces', colour: '#2f9e44' },
  { name: 'Solids', colour: '#7048e8' },
];

export const DEFAULT_MATERIAL: Material = { colour: '#c9cfd6', metal: 0, rough: 0.55 };

let counter = 0;
export const newId = (): string => `o${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const KIND_NAMES: Readonly<Record<ObjectKind, string>> = { point: 'Point', curve: 'Curve', surface: 'Surface', brep: 'Polysurface', mesh: 'Mesh', subd: 'SubD' };

export function make(kind: ObjectKind, layer: string, data: Partial<ModelObject>, name = ''): ModelObject {
  return { id: newId(), name, layer, kind, ...data };
}

/* ------------------------------------------------------------- drawing -- */

/** What an object looks like: lines (polylines), triangles and points, in world coordinates. */
export interface Look {
  readonly lines: Vec3[][];
  readonly mesh: Mesh | null;
  readonly points: Vec3[];
  /** Control points and their net, shown when points are on. */
  readonly control?: { readonly points: Vec3[]; readonly net: Vec3[][] };
}

const looks = new WeakMap<ModelObject, Look>();

function meshOf(positions: ArrayLike<number>, indices: ArrayLike<number>, normals?: ArrayLike<number>): Mesh {
  return { positions: Float32Array.from(positions), normals: normals ? Float32Array.from(normals) : new Float32Array(positions.length), indices: Uint32Array.from(indices) };
}

/** What an object is called, in Rhino's words: a polysurface of one face is a trimmed surface. */
export function kindName(o: ModelObject): string {
  if (o.kind === 'brep' && o.brep) return o.brep.solid ? 'Closed polysurface' : o.brep.faces === 1 ? 'Trimmed surface' : 'Open polysurface';
  return KIND_NAMES[o.kind];
}

/** An object as the OpenCascade operations take it, or null for meshes, SubD and points. */
export function refOf(o: ModelObject): ShapeRef | null {
  if (o.brep) return { brep: o.brep.brep };
  if (o.surface) return { surface: o.surface };
  if (o.curve) return { curve: o.curve };
  return null;
}

/** A polysurface edge (by its number in the shape), drawn to show it is picked. */
export function edgeLook(o: ModelObject, edge: number): Look {
  const ids = o.brep?.mesh.edgeIds;
  const lines = lookOf(o).lines.filter((_, k) => (ids?.[k] ?? k) === edge);
  return { lines, mesh: null, points: [] };
}

/** A polysurface face (by its number in the shape), drawn to show it is picked. */
export function faceLook(o: ModelObject, face: number): Look {
  const m = o.brep?.mesh;
  const groups = m?.faceGroups ?? [];
  const indices: number[] = [];
  for (let k = 0; k + 2 < groups.length; k += 3) if (groups[k + 2] === face) indices.push(...(m?.triangles.slice(groups[k] as number, (groups[k] as number) + (groups[k + 1] as number)) ?? []));
  return { lines: [], mesh: m && indices.length ? meshOf(m.vertices, indices) : null, points: [] };
}

export function lookOf(o: ModelObject): Look {
  const known = looks.get(o);
  if (known) return known;
  let look: Look = { lines: [], mesh: null, points: [] };
  if (o.kind === 'point' && o.point) look = { lines: [], mesh: null, points: [o.point] };
  else if (o.kind === 'curve' && o.curve) {
    const c = o.curve;
    look = { lines: [curvePolyline(c)], mesh: null, points: [], control: { points: c.points.map((p) => [...p] as Vec3), net: [c.points.map((p) => [...p] as Vec3)] } };
  } else if (o.kind === 'surface' && o.surface) {
    const s = o.surface;
    const [u0, u1] = surfaceDomainU(s);
    const [v0, v1] = surfaceDomainV(s);
    const lines: Vec3[][] = [];
    const iso = 4;
    for (let k = 0; k <= iso; k++) {
      lines.push(curvePolyline(isoCurveU(s, v0 + ((v1 - v0) * k) / iso)));
      lines.push(curvePolyline(isoCurveV(s, u0 + ((u1 - u0) * k) / iso)));
    }
    const net: Vec3[][] = [...s.points.map((row) => row.map((p) => [...p] as Vec3)), ...((s.points[0] as Vec3[]) ?? []).map((_, j) => s.points.map((row) => [...(row[j] as Vec3)] as Vec3))];
    look = { lines, mesh: tessellate(s), points: [], control: { points: s.points.flat().map((p) => [...p] as Vec3), net } };
  } else if (o.kind === 'brep' && o.brep) {
    const m = o.brep.mesh;
    const lines = m.edges.map((e) => {
      const pts: Vec3[] = [];
      for (let i = 0; i + 2 < e.length; i += 3) pts.push([e[i] as number, e[i + 1] as number, e[i + 2] as number]);
      return pts;
    });
    look = { lines, mesh: meshOf(m.vertices, m.triangles, m.normals), points: [] };
  } else if (o.kind === 'mesh' && o.mesh) {
    look = { lines: [], mesh: meshOf(o.mesh.positions, o.mesh.indices), points: [] };
  } else if (o.kind === 'subd' && o.subd) {
    const fine = smooth(o.subd.cage, o.subd.level);
    const cage = o.subd.cage;
    const net = cage.faces.map((f) => [...f, f[0] as number].map((i) => [...(cage.vertices[i] as Vec3)] as Vec3));
    look = { lines: [], mesh: cageMesh(fine), points: [], control: { points: o.subd.cage.vertices.map((p) => [...p] as Vec3), net } };
  }
  looks.set(o, look);
  return look;
}

/* ------------------------------------------------------------- snaps -- */

export type SnapKind = 'end' | 'mid' | 'cen' | 'point' | 'quad' | 'knot' | 'vertex';

export interface SnapPoint {
  readonly at: Vec3;
  readonly kind: SnapKind;
}

const snaps = new WeakMap<ModelObject, SnapPoint[]>();

export function snapPointsOf(o: ModelObject): SnapPoint[] {
  const known = snaps.get(o);
  if (known) return known;
  const out: SnapPoint[] = [];
  if (o.point) out.push({ at: o.point, kind: 'point' });
  if (o.curve) {
    const c = o.curve;
    const [a, b] = curveDomain(c);
    const s = curvePoint(c, a);
    const e = curvePoint(c, b);
    out.push({ at: s, kind: 'end' }, { at: e, kind: 'end' }, { at: curvePoint(c, (a + b) / 2), kind: 'mid' });
    // Circles and arcs (rational, degree 2): their centre and quadrants.
    if (c.degree === 2 && c.weights.some((w) => Math.abs(w - 1) > 1e-9)) {
      const pts = [0, 0.25, 0.5, 0.75].map((t) => curvePoint(c, a + (b - a) * t));
      const circle = circleThrough(pts[0] as Vec3, pts[1] as Vec3, pts[2] as Vec3);
      if (circle) out.push({ at: circle.center, kind: 'cen' });
      out.push(...pts.map((p) => ({ at: p, kind: 'quad' as const })));
    }
    if (c.degree === 1) for (const p of c.points) out.push({ at: [...p] as Vec3, kind: 'end' });
  }
  if (o.surface) {
    const s = o.surface;
    const [u0, u1] = surfaceDomainU(s);
    const [v0, v1] = surfaceDomainV(s);
    for (const [u, v] of [
      [u0, v0],
      [u1, v0],
      [u0, v1],
      [u1, v1],
    ] as const)
      out.push({ at: surfacePoint(s, u, v), kind: 'end' });
  }
  if (o.brep) {
    for (const e of o.brep.mesh.edges) {
      if (e.length < 6) continue;
      out.push({ at: [e[0] as number, e[1] as number, e[2] as number], kind: 'vertex' }, { at: [e[e.length - 3] as number, e[e.length - 2] as number, e[e.length - 1] as number], kind: 'vertex' });
      const m = Math.floor(e.length / 6) * 3;
      out.push({ at: [e[m] as number, e[m + 1] as number, e[m + 2] as number], kind: 'mid' });
    }
  }
  if (o.subd) for (const v of o.subd.cage.vertices) out.push({ at: v, kind: 'vertex' });
  snaps.set(o, out);
  return out;
}

/* ------------------------------------------------------------- bounds -- */

export function boundsOf(objects: readonly ModelObject[]): { min: Vec3; max: Vec3 } | null {
  let min: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  let max: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const take = (p: ArrayLike<number>, i = 0) => {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k] as number, p[i + k] as number);
      max[k] = Math.max(max[k] as number, p[i + k] as number);
    }
  };
  for (const o of objects) {
    const look = lookOf(o);
    for (const l of look.lines) for (const p of l) take(p);
    for (const p of look.points) take(p);
    if (look.mesh) for (let i = 0; i < look.mesh.positions.length; i += 3) take(look.mesh.positions, i);
  }
  if (!Number.isFinite(min[0])) return null;
  min = min.map((v) => v) as Vec3;
  max = max.map((v) => v) as Vec3;
  return { min, max };
}

/* ---------------------------------------------------------- transforms -- */

/** The object moved by a matrix (B-rep solids are moved by OpenCascade; see transformBrep). */
export function transformObject(o: ModelObject, m: Matrix): ModelObject {
  if (o.point) return { ...o, point: applyMatrix(m, o.point) };
  if (o.curve) return { ...o, curve: transformCurve(o.curve, m) };
  if (o.surface) return { ...o, surface: transformSurface(o.surface, m) };
  if (o.mesh) {
    const positions = [...o.mesh.positions];
    for (let i = 0; i < positions.length; i += 3) positions.splice(i, 3, ...applyMatrix(m, [positions[i] as number, positions[i + 1] as number, positions[i + 2] as number]));
    return { ...o, mesh: { ...o.mesh, positions } };
  }
  if (o.subd) return { ...o, subd: { ...o.subd, cage: { ...o.subd.cage, vertices: o.subd.cage.vertices.map((v) => applyMatrix(m, v)) } } };
  return o;
}

/* --------------------------------------------------------------- files -- */

export function toRhinoItems(objects: readonly ModelObject[]): RhinoItem[] {
  const out: RhinoItem[] = [];
  for (const o of objects) {
    const base = { name: o.name, layer: o.layer, colour: o.material?.colour ?? null };
    if (o.curve) out.push({ ...base, kind: 'curve', curve: { degree: o.curve.degree, knots: [...o.curve.knots], points: o.curve.points.map((p) => [...p] as Vec3), weights: [...o.curve.weights] } });
    else if (o.surface)
      out.push({
        ...base,
        kind: 'surface',
        surface: {
          degreeU: o.surface.degreeU,
          degreeV: o.surface.degreeV,
          knotsU: [...o.surface.knotsU],
          knotsV: [...o.surface.knotsV],
          points: o.surface.points.map((r) => r.map((p) => [...p] as Vec3)),
          weights: o.surface.weights.map((r) => [...r]),
        },
      });
    else if (o.point) out.push({ ...base, kind: 'point', point: [...o.point] as Vec3 });
    else {
      const look = lookOf(o);
      if (look.mesh) out.push({ ...base, kind: 'mesh', mesh: { vertices: Array.from(look.mesh.positions), faces: Array.from(look.mesh.indices) } });
    }
  }
  return out;
}

export function fromRhinoItems(items: readonly RhinoItem[]): ModelObject[] {
  const out: ModelObject[] = [];
  for (const it of items) {
    const material = it.colour ? { ...DEFAULT_MATERIAL, colour: it.colour } : undefined;
    const base = { ...(material ? { material } : {}) };
    if (it.curve) out.push(make('curve', it.layer, { ...base, curve: it.curve }, it.name));
    else if (it.surface) out.push(make('surface', it.layer, { ...base, surface: it.surface }, it.name));
    else if (it.point) out.push(make('point', it.layer, { ...base, point: it.point }, it.name));
    else if (it.mesh) out.push(make('mesh', it.layer, { ...base, mesh: { positions: it.mesh.vertices, indices: it.mesh.faces } }, it.name));
  }
  return out;
}

export function layersFromRhino(layers: readonly RhinoLayer[]): Layer[] {
  return layers.map((l) => ({ name: l.name, colour: l.colour }));
}

/** Meshes of everything that has a surface, for OBJ, STL and DXF. */
export function meshItems(objects: readonly ModelObject[]): { name: string; mesh: Mesh }[] {
  const out: { name: string; mesh: Mesh }[] = [];
  objects.forEach((o, i) => {
    const look = lookOf(o);
    if (look.mesh) out.push({ name: o.name || `${KIND_NAMES[o.kind]} ${i + 1}`, mesh: look.mesh });
  });
  return out;
}

/** "x,y,z", "x,y", "@dx,dy[,dz]" from the last point, "@r<angle" polar from it. */
export function parsePoint(text: string, last: Vec3 | null): Vec3 | null {
  const t = text.trim();
  const rel = t.startsWith('@');
  const body = rel ? t.slice(1) : t;
  const base: Vec3 = rel && last ? last : [0, 0, 0];
  const polar = /^(-?[\d.]+)\s*<\s*(-?[\d.]+)$/.exec(body);
  if (polar) {
    const r = Number(polar[1]);
    const a = (Number(polar[2]) * Math.PI) / 180;
    return add(base, [r * Math.cos(a), r * Math.sin(a), 0]);
  }
  const parts = body
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 2 || parts.length > 3 || !parts.every(Number.isFinite)) return null;
  return add(base, [parts[0] as number, parts[1] as number, parts[2] ?? 0]);
}
