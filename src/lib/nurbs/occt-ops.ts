/**
 * OpenCascade work for NURBS Studio (replicad over replicad-opencascadejs): solids, booleans,
 * fillets, chamfers, shells, NURBS surfaces made into B-rep faces and solids, splitting and
 * trimming by curves and surfaces, joining, capping, intersections, projections, edges as NURBS
 * curves, hidden-line drawings (Make2D), STEP in and out, volumes and areas.  It runs in a worker
 * (occt.worker.ts) in the app and directly in the tests; setOC must have been called first.
 */
import {
  type AnyShape,
  assembleWire,
  Compound,
  CompSolid,
  cast,
  deserializeShape,
  drawProjection,
  type Edge,
  exportSTEP,
  type Face,
  getOC,
  importSTEP,
  loft,
  makeBox,
  makeCircle,
  makeCompound,
  makeCylinder,
  makePolygon,
  makeSolid,
  makeSphere,
  makeVertex,
  measureArea,
  measureDistanceBetween,
  measureVolume,
  type Shape3D,
  Shell,
  Solid,
  weldShellsAndFaces,
} from 'replicad';
import { arc, closestParam, curveDomain, curveEnds, curvePoint, interpolate, joinCurves, line, type NurbsCurve, type NurbsSurface, splitCurve, transformCurve, translation, type Vec3 } from './core';

export interface OcMesh {
  readonly vertices: number[];
  readonly normals: number[];
  readonly triangles: number[];
  /** Polylines of the edges, xyz after xyz, one list per edge. */
  readonly edges: number[][];
  /** For each polyline in edges, the edge's number in the shape (as FilletEdge counts them). */
  readonly edgeIds?: number[];
  /** Runs of the triangle list by face: start, count (both in indices) and the face's number, repeated. */
  readonly faceGroups?: number[];
}

export interface OcShape {
  readonly brep: string;
  readonly mesh: OcMesh;
  readonly volume: number;
  readonly area: number;
  readonly solid: boolean;
  /** How many faces: one is a (trimmed) surface, more a polysurface. */
  readonly faces?: number;
}

// biome-ignore lint/suspicious/noExplicitAny: the OpenCascade bindings are typed but far too large to follow here.
type Any = any;
const oc = (): Any => getOC();

function meshOf(shape: AnyShape, tolerance: number): OcMesh {
  const s = shape as Shape3D;
  const m = s.mesh({ tolerance, angularTolerance: 0.3 });
  const e = s.meshEdges({ tolerance, angularTolerance: 0.3 });
  const edges: number[][] = e.edgeGroups.map((g) => e.lines.slice(g.start * 3, (g.start + g.count) * 3));
  // Mesh groups name faces and edges by hash; picking needs their numbers in the shape.
  const edgeNumber = new Map<number, number>();
  s.edges.forEach((edge, i) => {
    if (!edgeNumber.has(edge.hashCode)) edgeNumber.set(edge.hashCode, i);
  });
  const faceNumber = new Map<number, number>();
  s.faces.forEach((face, i) => {
    if (!faceNumber.has(face.hashCode)) faceNumber.set(face.hashCode, i);
  });
  const edgeIds = e.edgeGroups.map((g, i) => edgeNumber.get(g.edgeId) ?? i);
  const faceGroups = m.faceGroups.flatMap((g, i) => [g.start, g.count, faceNumber.get(g.faceId) ?? i]);
  return { vertices: m.vertices, normals: m.normals, triangles: m.triangles, edges, edgeIds, faceGroups };
}

function pack(shape: AnyShape, tolerance = 0.05): OcShape {
  let volume = 0;
  let area = 0;
  try {
    volume = measureVolume(shape as Shape3D);
  } catch {
    volume = 0;
  }
  try {
    area = measureArea(shape as Shape3D);
  } catch {
    area = 0;
  }
  // Class names do not survive minifying, so the shape's kind is asked with instanceof.
  const solid = shape instanceof Solid || shape instanceof CompSolid || (shape instanceof Compound && volume > 1e-12);
  let faces = 0;
  try {
    faces = (shape as Shape3D).faces.length;
  } catch {
    faces = 0;
  }
  return { brep: shape.serialize(), mesh: meshOf(shape, tolerance), volume, area, solid, faces };
}

const load = (brep: unknown): AnyShape => deserializeShape(String(brep));

/** One of NURBS Studio's surfaces as an OpenCascade face. */
function faceOf(s: NurbsSurface): Face {
  const o = oc();
  const nu = s.points.length;
  const nv = (s.points[0] as unknown[]).length;
  const poles = new o.NCollection_Array2_gp_Pnt(1, nu, 1, nv);
  const weights = new o.NCollection_Array2_double(1, nu, 1, nv);
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const p = (s.points[i] as readonly (readonly number[])[])[j] as readonly number[];
      poles.SetValue(i + 1, j + 1, new o.gp_Pnt(p[0], p[1], p[2]));
      weights.SetValue(i + 1, j + 1, (s.weights[i] as readonly number[])[j]);
    }
  const knots = (k: readonly number[]) => {
    const values: number[] = [];
    const mults: number[] = [];
    for (const x of k) {
      const last = values.length - 1;
      if (last >= 0 && Math.abs(x - (values[last] as number)) < 1e-12) mults[last] = (mults[last] as number) + 1;
      else {
        values.push(x);
        mults.push(1);
      }
    }
    const kv = new o.NCollection_Array1_double(1, values.length);
    const km = new o.NCollection_Array1_int(1, values.length);
    values.forEach((v, i) => {
      kv.SetValue(i + 1, v);
      km.SetValue(i + 1, mults[i]);
    });
    return [kv, km];
  };
  const [uk, um] = knots(s.knotsU);
  const [vk, vm] = knots(s.knotsV);
  const surface = new o.Geom_BSplineSurface(poles, weights, uk, vk, um, vm, s.degreeU, s.degreeV, false, false);
  const face = new o.BRepBuilderAPI_MakeFace(surface, 1e-6);
  if (!face.IsDone()) throw new Error('OpenCascade could not make a face of that surface.');
  return cast(face.Face()) as Face;
}

/* ------------------------------------------------------ trimming tools -- */

type Vec = [number, number, number];

/** A shape to work on: a stored B-rep, one of the studio's surfaces, or one of its curves. */
export type ShapeRef = { readonly brep: string } | { readonly surface: NurbsSurface } | { readonly curve: NurbsCurve };

const kindOf = (x: Any): unknown => x?.value ?? x;

/** Knot values and multiplicities, as OpenCascade wants them. */
function knotArrays(k: readonly number[]): [Any, Any] {
  const o = oc();
  const values: number[] = [];
  const mults: number[] = [];
  for (const x of k) {
    const last = values.length - 1;
    if (last >= 0 && Math.abs(x - (values[last] as number)) < 1e-12) mults[last] = (mults[last] as number) + 1;
    else {
      values.push(x);
      mults.push(1);
    }
  }
  const kv = new o.NCollection_Array1_double(1, values.length);
  const km = new o.NCollection_Array1_int(1, values.length);
  values.forEach((v, i) => {
    kv.SetValue(i + 1, v);
    km.SetValue(i + 1, mults[i]);
  });
  return [kv, km];
}

/** One of the studio's curves as an OpenCascade edge. */
export function edgeOf(c: NurbsCurve): Edge {
  const o = oc();
  const n = c.points.length;
  const poles = new o.NCollection_Array1_gp_Pnt(1, n);
  const weights = new o.NCollection_Array1_double(1, n);
  c.points.forEach((p, i) => {
    poles.SetValue(i + 1, new o.gp_Pnt(p[0], p[1], p[2]));
    weights.SetValue(i + 1, c.weights[i] ?? 1);
  });
  const [kv, km] = knotArrays(c.knots);
  const maker = new o.BRepBuilderAPI_MakeEdge(new o.Geom_BSplineCurve(poles, weights, kv, km, c.degree, false, true));
  if (!maker.IsDone()) throw new Error('OpenCascade could not make an edge of that curve.');
  return cast(maker.Edge()) as Edge;
}

/** A curve pulled both ways along a direction into a sheet that cuts whatever it passes through. */
function sheetOf(c: NurbsCurve, dir: readonly number[], size: number): AnyShape {
  const o = oc();
  const len = Math.hypot(dir[0] ?? 0, dir[1] ?? 0, dir[2] ?? 0) || 1;
  const d: Vec = [((dir[0] ?? 0) / len) * size, ((dir[1] ?? 0) / len) * size, ((dir[2] ?? 1) / len) * size];
  const moved = transformCurve(c, translation([-d[0] / 2, -d[1] / 2, -d[2] / 2]));
  const prism = new o.BRepPrimAPI_MakePrism(edgeOf(moved).wrapped, new o.gp_Vec(d[0], d[1], d[2]), false, true);
  return cast(prism.Shape());
}

/** A shape from a reference; curves become edges, or cutting sheets when a direction is given. */
function shapeOf(r: ShapeRef, dir?: readonly number[], size = 1000): AnyShape {
  if ('brep' in r) return load(r.brep);
  if ('surface' in r) return faceOf(r.surface);
  return dir ? sheetOf(r.curve, dir, size) : edgeOf(r.curve);
}

/** An edge as one of the studio's curves: exact for lines, arcs and B-splines, fitted otherwise. */
export function curveOfEdge(edge: AnyShape): NurbsCurve {
  const o = oc();
  const ad = new o.BRepAdaptor_Curve(edge.wrapped);
  const t0 = ad.FirstParameter() as number;
  const t1 = ad.LastParameter() as number;
  const at = (t: number): Vec3 => {
    const p = ad.Value(t);
    return [p.X(), p.Y(), p.Z()];
  };
  const T = o.GeomAbs_CurveType;
  const type = kindOf(ad.GetType());
  if (type === kindOf(T.GeomAbs_Line)) return line(at(t0), at(t1));
  if (type === kindOf(T.GeomAbs_Circle)) {
    const c = ad.Circle();
    const pos = c.Position();
    const centre = c.Location();
    const x = pos.XDirection();
    const y = pos.YDirection();
    return arc([centre.X(), centre.Y(), centre.Z()], [x.X(), x.Y(), x.Z()], [y.X(), y.Y(), y.Z()], c.Radius(), t0, t1);
  }
  if (type === kindOf(T.GeomAbs_BSplineCurve)) {
    try {
      const bs = ad.BSpline();
      if (!bs.IsPeriodic()) {
        const points: Vec3[] = [];
        const weights: number[] = [];
        for (let i = 1; i <= bs.NbPoles(); i++) {
          const p = bs.Pole(i);
          points.push([p.X(), p.Y(), p.Z()]);
          weights.push(bs.Weight(i));
        }
        const knots: number[] = [];
        for (let i = 1; i <= bs.NbKnots(); i++) for (let m = 0; m < bs.Multiplicity(i); m++) knots.push(bs.Knot(i));
        let full: NurbsCurve = { degree: bs.Degree(), knots, points, weights };
        // The edge may use only part of its curve.
        const [a, b] = curveDomain(full);
        if (t1 < b - 1e-9 && t1 > a + 1e-9) full = splitCurve(full, t1)[0];
        if (t0 > a + 1e-9 && t0 < b - 1e-9) full = splitCurve(full, t0)[1];
        return full;
      }
    } catch {
      // Fitted below.
    }
  }
  // Ellipses, Béziers, offsets and periodic splines are fitted through points along them.
  const count = 32;
  return interpolate(
    Array.from({ length: count + 1 }, (_, i) => at(t0 + ((t1 - t0) * i) / count)),
    3,
  );
}

const shapeKind = (name: string): Any => oc().TopAbs_ShapeEnum[`TopAbs_${name}`];

/** Sub-shapes of a kind, every time they are met (a seam edge comes twice), optionally not inside another kind. */
function explore(shape: AnyShape, kind: string, avoid?: string): AnyShape[] {
  const o = oc();
  const ex = new o.TopExp_Explorer(shape.wrapped, shapeKind(kind), avoid ? shapeKind(avoid) : o.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const out: AnyShape[] = [];
  for (; ex.More(); ex.Next()) out.push(cast(ex.Current()));
  ex.delete();
  return out;
}

function listOf(shapes: readonly AnyShape[]): Any {
  const list = new (oc().NCollection_List_TopoDS_Shape)();
  for (const s of shapes) list.Append(s.wrapped);
  return list;
}

function drain(list: Any): AnyShape[] {
  const out: AnyShape[] = [];
  while (list.Size() > 0) {
    out.push(cast(list.First()));
    list.RemoveFirst();
  }
  return out;
}

/** Faces sewn together where their edges meet. */
function sew(faces: readonly AnyShape[], tolerance = 1e-6): { shape: AnyShape; free: number } {
  const o = oc();
  const sewing = new o.BRepBuilderAPI_Sewing(tolerance, true, true, true, false);
  for (const f of faces) sewing.Add(f.wrapped);
  sewing.Perform();
  const free = sewing.NbFreeEdges() as number;
  const shape = cast(sewing.SewedShape());
  sewing.delete();
  return { shape, free };
}

/** Faces of one surface that a cut divided, merged back into one face. */
function unify(shape: AnyShape): AnyShape {
  try {
    const u = new (oc().ShapeUpgrade_UnifySameDomain)(shape.wrapped, true, true, false);
    u.Build();
    const out = cast(u.Shape());
    u.delete();
    return out;
  } catch {
    return shape;
  }
}

/** The separate objects in a sewing result: shells and lone faces (solids when asked and closed). */
function partsOf(shape: AnyShape): AnyShape[] {
  const solids = explore(shape, 'SOLID');
  if (solids.length) return solids;
  const shells = explore(shape, 'SHELL');
  const faces = explore(shape, 'FACE', 'SHELL');
  const parts = [...shells, ...faces];
  return parts.length ? parts.map((p) => (p instanceof Shell && p.faces.length === 1 ? (p.faces[0] as AnyShape) : p)) : [shape];
}

/** Edges used by one face only (not seams, not collapsed poles): the open boundary. */
function nakedEdges(shape: AnyShape): Edge[] {
  const o = oc();
  const uses: { edge: Edge; count: number }[] = [];
  const byHash = new Map<number, { edge: Edge; count: number }[]>();
  for (const face of explore(shape, 'FACE')) {
    for (const e of explore(face, 'EDGE') as Edge[]) {
      if (o.BRep_Tool.Degenerated(e.wrapped)) continue;
      const bucket = byHash.get(e.hashCode) ?? [];
      const known = bucket.find((u) => u.edge.isSame(e));
      if (known) known.count++;
      else {
        const use = { edge: e, count: 1 };
        bucket.push(use);
        uses.push(use);
        byHash.set(e.hashCode, bucket);
      }
    }
  }
  return uses.filter((u) => u.count === 1).map((u) => u.edge);
}

/** Edges put end to end into closed loops (for capping), as far as they go. */
function loopsOf(edges: readonly Edge[], tol: number): Edge[][] {
  const left = [...edges];
  const loops: Edge[][] = [];
  const near = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tol;
  const ends = (e: Edge): [Vec3, Vec3] => {
    const s = e.startPoint;
    const t = e.endPoint;
    return [
      [s.x, s.y, s.z],
      [t.x, t.y, t.z],
    ];
  };
  while (left.length) {
    const first = left.shift() as Edge;
    const loop = [first];
    const [start] = ends(first);
    let [, tip] = ends(first);
    for (;;) {
      if (near(tip, start) && loop.length > 1) break;
      const i = left.findIndex((e) => {
        const [a, b] = ends(e);
        return near(a, tip) || near(b, tip);
      });
      if (i < 0) break;
      const e = left.splice(i, 1)[0] as Edge;
      const [a, b] = ends(e);
      tip = near(a, tip) ? b : a;
      loop.push(e);
    }
    if (near(tip, start)) loops.push(loop);
  }
  return loops;
}

/** The target's faces split by the tools, with the edges the cuts made. */
function splitFaces(target: AnyShape, tools: readonly AnyShape[]): { faces: Face[]; cuts: Edge[] } {
  const o = oc();
  const splitter = new o.BRepAlgoAPI_Splitter();
  splitter.SetArguments(listOf(explore(target, 'FACE')));
  splitter.SetTools(listOf(tools));
  splitter.Build();
  if (splitter.HasErrors() || !splitter.IsDone()) {
    splitter.delete();
    throw new Error('OpenCascade could not cut that object with those cutters.');
  }
  const result = cast(splitter.Shape());
  const cuts = drain(splitter.SectionEdges()) as Edge[];
  splitter.delete();
  return { faces: explore(result, 'FACE') as Face[], cuts };
}

/** Faces grouped into the pieces a cut left: joined across their own edges, not across the cut. */
function piecesOf(faces: readonly Face[], cuts: readonly Edge[]): Face[][] {
  const parent = faces.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i] as number] as number;
    return i;
  };
  const isCut = (e: Edge) => cuts.some((c) => c.hashCode === e.hashCode && c.isSame(e));
  const byHash = new Map<number, { face: number; edge: Edge }[]>();
  faces.forEach((f, i) => {
    for (const e of f.edges) {
      const bucket = byHash.get(e.hashCode) ?? [];
      for (const other of bucket) if (other.face !== i && other.edge.isSame(e) && !isCut(e)) parent[find(i)] = find(other.face);
      bucket.push({ face: i, edge: e });
      byHash.set(e.hashCode, bucket);
    }
  });
  const groups = new Map<number, Face[]>();
  faces.forEach((f, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), f]);
  });
  return [...groups.values()];
}

/** How far a point is from a piece. */
function distanceTo(point: Vec3, shapes: readonly AnyShape[]): number {
  const v = makeVertex(point);
  return Math.min(...shapes.map((s) => measureDistanceBetween(v, s)));
}

/** Curves cut from a curve by other curves or by surfaces, where they meet (or, failing that, as seen along dir). */
function splitCurveShape(curve: NurbsCurve, cutters: readonly ShapeRef[], dir: readonly number[], size: number): NurbsCurve[] {
  const o = oc();
  const attempt = (tools: AnyShape[]): AnyShape[] => {
    const splitter = new o.BRepAlgoAPI_Splitter();
    splitter.SetArguments(listOf([edgeOf(curve)]));
    splitter.SetTools(listOf(tools));
    splitter.Build();
    const ok = !splitter.HasErrors() && splitter.IsDone();
    const edges = ok ? explore(cast(splitter.Shape()), 'EDGE') : [];
    splitter.delete();
    return edges;
  };
  let edges = attempt(cutters.map((c) => shapeOf(c)));
  // Curves that only cross as seen in the view are cut where they appear to cross.
  if (edges.length < 2 && cutters.some((c) => 'curve' in c)) edges = attempt(cutters.map((c) => shapeOf(c, 'curve' in c ? dir : undefined, size)));
  return edges.map(curveOfEdge);
}

/** Where two shapes meet: curves along surfaces, points where curves cross. */
function sectionOf(a: AnyShape, b: AnyShape): { curves: NurbsCurve[]; points: Vec3[] } {
  const o = oc();
  const section = new o.BRepAlgoAPI_Section(a.wrapped, b.wrapped, false);
  section.Approximation(true);
  section.Build();
  if (!section.IsDone()) {
    section.delete();
    throw new Error('OpenCascade could not intersect those objects.');
  }
  const result = cast(section.Shape());
  section.delete();
  const curves = joinCurves(explore(result, 'EDGE').map(curveOfEdge));
  const ends = curves.flatMap((c) => curveEnds(c));
  const points: Vec3[] = [];
  for (const v of explore(result, 'VERTEX', 'EDGE')) {
    const p = o.BRep_Tool.Pnt(v.wrapped);
    const q: Vec3 = [p.X(), p.Y(), p.Z()];
    if (!ends.some((e) => Math.hypot(e[0] - q[0], e[1] - q[1], e[2] - q[2]) < 1e-6) && !points.some((e) => Math.hypot(e[0] - q[0], e[1] - q[1], e[2] - q[2]) < 1e-9)) points.push(q);
  }
  return { curves, points };
}

/** A piece made into one object: its faces sewn, a divided surface merged back. */
function finish(faces: readonly AnyShape[]): AnyShape[] {
  if (faces.length === 1) return [faces[0] as AnyShape];
  return partsOf(unify(sew(faces).shape));
}

export const OPS: Record<string, (a: Record<string, unknown>) => unknown> = {
  init: () => true,
  box: (a) => pack(makeBox(a.min as [number, number, number], a.max as [number, number, number])),
  sphere: (a) => pack((makeSphere(Number(a.radius)) as Shape3D).translate(a.center as [number, number, number])),
  cylinder: (a) => pack(makeCylinder(Number(a.radius), Number(a.height), a.base as [number, number, number], (a.axis as [number, number, number]) ?? [0, 0, 1])),
  cone: (a) => {
    const base = a.base as [number, number, number];
    const axis = (a.axis as [number, number, number]) ?? [0, 0, 1];
    const h = Number(a.height);
    const len = Math.hypot(...axis) || 1;
    const top: [number, number, number] = [base[0] + (axis[0] / len) * h, base[1] + (axis[1] / len) * h, base[2] + (axis[2] / len) * h];
    const bottom = assembleWire([makeCircle(Number(a.radius), base, axis)]);
    const topRadius = Number(a.topRadius ?? 0);
    if (topRadius > 1e-9) return pack(loft([bottom, assembleWire([makeCircle(topRadius, top, axis)])], { ruled: true }));
    return pack(loft([bottom], { endPoint: top }));
  },
  torus: (a) => {
    const o = oc();
    const c = a.center as [number, number, number];
    const shape = cast(new o.BRepPrimAPI_MakeTorus(Number(a.major), Number(a.minor)).Shape()) as Shape3D;
    return pack(shape.translate(c));
  },
  boolean: (a) => {
    const base = load(a.a) as Shape3D;
    const tools = (a.b as string[]).map((b) => load(b) as Shape3D);
    let out = base;
    for (const t of tools) out = a.kind === 'union' ? out.fuse(t) : a.kind === 'difference' ? out.cut(t) : out.intersect(t);
    return pack(out);
  },
  fillet: (a) => {
    const shape = load(a.brep) as Shape3D;
    const edges = shape.edges;
    const chosen = new Set(((a.edges as number[]) ?? []).map((i) => edges[i]?.hashCode));
    const r = Number(a.radius);
    return pack(chosen.size ? shape.fillet((e) => (chosen.has(e.hashCode) ? r : null)) : shape.fillet(r));
  },
  chamfer: (a) => {
    const shape = load(a.brep) as Shape3D;
    const edges = shape.edges;
    const chosen = new Set(((a.edges as number[]) ?? []).map((i) => edges[i]?.hashCode));
    const d = Number(a.distance);
    return pack(chosen.size ? shape.chamfer((e) => (chosen.has(e.hashCode) ? d : null)) : shape.chamfer(d));
  },
  shell: (a) => {
    const shape = load(a.brep) as Shape3D;
    const faces = shape.faces;
    const open = ((a.faces as number[]) ?? [0]).map((i) => faces[i]).filter((f): f is Face => Boolean(f));
    return pack(shape.shell(Number(a.thickness), (f) => f.inList(open)));
  },
  /** NURBS surfaces made into faces, sewn, and closed into a solid when they enclose a volume. */
  fromSurfaces: (a) => {
    const faces = (a.surfaces as NurbsSurface[]).map(faceOf);
    if (faces.length === 1 && !a.solid) return pack(faces[0] as Face);
    const shell = weldShellsAndFaces(faces);
    if (!a.solid) return pack(shell);
    try {
      return pack(makeSolid([shell]));
    } catch {
      return pack(shell);
    }
  },
  /** A closed planar curve, given as points along it, filled with a flat face (PlanarSrf). */
  planar: (a) => pack(makePolygon(a.points as [number, number, number][])),
  /** Moves, turns, scales or mirrors a shape by a 4×4 matrix (row by row). */
  transform: (a) => {
    const o = oc();
    const m = a.matrix as number[];
    const t = new o.gp_Trsf();
    t.SetValues(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11]);
    const moved = new o.BRepBuilderAPI_Transform(load(a.brep).wrapped, t, true, false);
    return pack(cast(moved.Shape()));
  },
  measure: (a) => {
    const shape = load(a.brep);
    return { volume: measureVolume(shape as Shape3D), area: measureArea(shape as Shape3D) };
  },
  mesh: (a) => pack(load(a.brep), Number(a.tolerance ?? 0.05)),
  make2d: (a) => {
    const shapes = (a.breps as string[]).map(load);
    const dir = a.direction as [number, number, number];
    const out = { visible: [] as string[], hidden: [] as string[] };
    for (const s of shapes) {
      const p = drawProjection(s, dir[1] < -0.9 ? 'front' : dir[0] > 0.9 ? 'right' : 'top');
      out.visible.push(...(p.visible.toSVGPaths() as string[]).flat());
      out.hidden.push(...(p.hidden.toSVGPaths() as string[]).flat());
    }
    return out;
  },
  exportStep: (a) => {
    const shapes = (a.items as { brep: string; name: string; colour?: string }[]).map((i) => ({ shape: load(i.brep) as Shape3D, name: i.name, color: i.colour }));
    return exportSTEP(shapes).arrayBuffer();
  },
  importStep: async (a) => [pack(await importSTEP(new Blob([a.bytes as ArrayBuffer])), 0.1)],
  /** Cuts an object with cutters and keeps every piece (Split). Curves cut as seen along direction. */
  split: (a) => {
    const dir = (a.direction as Vec | undefined) ?? [0, 0, 1];
    const size = Number(a.size ?? 1000);
    const target = a.target as ShapeRef;
    const cutters = a.cutters as ShapeRef[];
    if ('curve' in target) {
      const curves = splitCurveShape(target.curve, cutters, dir, size);
      if (curves.length < 2) throw new Error('The cutters do not cross that curve.');
      return { curves, shapes: [] };
    }
    const { faces, cuts } = splitFaces(
      shapeOf(target),
      cutters.map((c) => shapeOf(c, 'curve' in c ? dir : undefined, size)),
    );
    const pieces = piecesOf(faces, cuts);
    if (pieces.length < 2) throw new Error('The cutters do not divide that object.');
    return { curves: [], shapes: pieces.flatMap(finish).map((p) => pack(p)) };
  },
  /** Cuts an object with cutters and takes away the piece nearest the point picked (Trim). */
  trim: (a) => {
    const dir = (a.direction as Vec | undefined) ?? [0, 0, 1];
    const size = Number(a.size ?? 1000);
    const pick = a.pick as Vec;
    const target = a.target as ShapeRef;
    const cutters = a.cutters as ShapeRef[];
    if ('curve' in target) {
      const curves = splitCurveShape(target.curve, cutters, dir, size);
      if (curves.length < 2) throw new Error('The cutters do not cross that curve.');
      const away = curves.map((c) => {
        const q = curvePoint(c, closestParam(c, pick));
        return Math.hypot(q[0] - pick[0], q[1] - pick[1], q[2] - pick[2]);
      });
      const drop = away.indexOf(Math.min(...away));
      return { curves: joinCurves(curves.filter((_, i) => i !== drop)), shapes: [] };
    }
    const { faces, cuts } = splitFaces(
      shapeOf(target),
      cutters.map((c) => shapeOf(c, 'curve' in c ? dir : undefined, size)),
    );
    const pieces = piecesOf(faces, cuts);
    if (pieces.length < 2) throw new Error('The cutters do not divide that object.');
    const away = pieces.map((piece) => distanceTo(pick, piece));
    const drop = away.indexOf(Math.min(...away));
    return { curves: [], shapes: finish(pieces.filter((_, i) => i !== drop).flat()).map((p) => pack(p)) };
  },
  /** Cuts a solid with cutters into closed solids (BooleanSplit). */
  booleanSplit: (a) => {
    const o = oc();
    const dir = (a.direction as Vec | undefined) ?? [0, 0, 1];
    const size = Number(a.size ?? 1000);
    const splitter = new o.BRepAlgoAPI_Splitter();
    splitter.SetArguments(listOf([shapeOf(a.target as ShapeRef)]));
    splitter.SetTools(listOf((a.cutters as ShapeRef[]).map((c) => shapeOf(c, 'curve' in c ? dir : undefined, size))));
    splitter.Build();
    if (splitter.HasErrors() || !splitter.IsDone()) {
      splitter.delete();
      throw new Error('OpenCascade could not cut that object with those cutters.');
    }
    const result = cast(splitter.Shape());
    splitter.delete();
    const solids = explore(result, 'SOLID');
    const parts = solids.length ? solids : partsOf(result);
    if (parts.length < 2) throw new Error('The cutters do not divide that object.');
    return parts.map((p) => pack(p));
  },
  /** Surfaces and polysurfaces sewn where their edges meet; closed ones become solids (Join). */
  join: (a) => {
    const faces = (a.items as ShapeRef[]).flatMap((r) => explore(shapeOf(r), 'FACE'));
    const { shape } = sew(faces, Number(a.tolerance ?? 1e-3));
    return partsOf(shape).map((part) => {
      const naked = part instanceof Solid ? 0 : nakedEdges(part).length;
      if (naked === 0 && part instanceof Shell) {
        try {
          return { shape: pack(makeSolid([part])), naked };
        } catch {
          return { shape: pack(part), naked };
        }
      }
      return { shape: pack(part), naked };
    });
  },
  /** A polysurface taken apart into its faces (Explode). */
  explode: (a) => explore(load(a.brep), 'FACE').map((f) => pack(f)),
  /** Faces taken out of a polysurface, and what is left (ExtractSrf). */
  extract: (a) => {
    const faces = (load(a.brep) as Shape3D).faces;
    const chosen = new Set(a.faces as number[]);
    const rest = faces.filter((_, i) => !chosen.has(i));
    return {
      extracted: faces.filter((_, i) => chosen.has(i)).map((f) => pack(f)),
      rest: rest.length ? partsOf(rest.length === 1 ? (rest[0] as AnyShape) : sew(rest).shape).map((p) => pack(p)) : [],
    };
  },
  /** Flat openings of a polysurface filled, closing it into a solid when it can (Cap). */
  cap: (a) => {
    const o = oc();
    const shape = load(a.brep);
    const naked = nakedEdges(shape);
    if (!naked.length) throw new Error('It has no open edges to cap.');
    const caps: AnyShape[] = [];
    let skipped = 0;
    for (const loop of loopsOf(naked, Number(a.tolerance ?? 1e-5))) {
      try {
        const wire = new o.BRepBuilderAPI_MakeWire();
        for (const e of loop) wire.Add(e.wrapped);
        const face = wire.IsDone() ? new o.BRepBuilderAPI_MakeFace(wire.Wire(), true) : null;
        if (face?.IsDone()) caps.push(cast(face.Face()));
        else skipped++;
      } catch {
        skipped++;
      }
    }
    if (!caps.length) throw new Error('None of its openings is flat, so none could be capped.');
    const { shape: sewn } = sew([...explore(shape, 'FACE'), ...caps], 1e-4);
    const shapes = partsOf(sewn).map((p) => {
      if (p instanceof Shell && nakedEdges(p).length === 0) {
        try {
          return pack(makeSolid([p]));
        } catch {
          return pack(p);
        }
      }
      return pack(p);
    });
    return { shapes, capped: caps.length, skipped };
  },
  /** Curves where objects meet and points where curves cross them, for every pair (Intersect). */
  intersect: (a) => {
    const items = (a.items as ShapeRef[]).map((r) => shapeOf(r));
    const curves: NurbsCurve[] = [];
    const points: Vec3[] = [];
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const found = sectionOf(items[i] as AnyShape, items[j] as AnyShape);
        curves.push(...found.curves);
        points.push(...found.points);
      }
    return { curves, points };
  },
  /** Curves projected onto surfaces and polysurfaces along a direction (Project). */
  project: (a) => {
    const dir = (a.direction as Vec | undefined) ?? [0, 0, 1];
    const size = Number(a.size ?? 1000);
    const targets = (a.targets as ShapeRef[]).map((r) => shapeOf(r));
    const target = targets.length === 1 ? (targets[0] as AnyShape) : makeCompound(targets);
    const out: NurbsCurve[] = [];
    for (const c of a.curves as NurbsCurve[]) out.push(...sectionOf(sheetOf(c, dir, size), target).curves);
    return joinCurves(out);
  },
  /** Edges of a shape, by number, as curves (DupEdge). */
  edgeCurves: (a) => {
    const edges = (load(a.brep) as Shape3D).edges;
    return (a.edges as number[])
      .map((i) => edges[i])
      .filter((e): e is Edge => Boolean(e))
      .map(curveOfEdge);
  },
  /** The open boundary of a surface or polysurface as curves (DupBorder). */
  borders: (a) => joinCurves(nakedEdges(load(a.brep)).map(curveOfEdge)),
};
