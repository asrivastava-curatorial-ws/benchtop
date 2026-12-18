/**
 * NURBS Studio's commands, by Rhino's names: each asks for what it needs through the command
 * line and the viewports (points, objects, numbers, options) and then makes or changes objects.
 */
import {
  add,
  arc,
  circle,
  circleThrough,
  closestParam,
  cross,
  curvature,
  curveDomain,
  curveEnds,
  curveFillet,
  curveLength,
  curvePoint,
  curvePolyline,
  dist,
  divideByLength,
  dot,
  edgeSurface,
  extrude,
  helix,
  interpolate,
  joinCurves,
  line,
  loft,
  type Matrix,
  curve as makeCurve,
  mirror,
  type NurbsCurve,
  type NurbsSurface,
  planeSurface,
  polygon,
  polyline,
  rebuildCurve,
  rebuildSurface,
  rectangle,
  reverseCurve,
  revolve,
  rotation,
  scale,
  scaling,
  splitCurve,
  sub,
  sweep1,
  sweep2,
  translation,
  unit,
  type Vec3,
} from '../../lib/nurbs/core';
import { DEFAULT_MATERIAL, KIND_NAMES, kindName, type Look, lookOf, type Material, type ModelObject, make, type ObjectKind, refOf, transformObject } from '../../lib/nurbs/model';
import { type OcShape, occt, type ShapeRef, surfacesToBrep } from '../../lib/nurbs/occt';
import { boxCage, planeCage } from '../../lib/nurbs/subd';

export interface CommandUI {
  point(prompt: string, o?: { from?: Vec3 | null; preview?: (p: Vec3) => Look[]; optional?: boolean }): Promise<Vec3 | null>;
  number(prompt: string, value: number, o?: { min?: number; max?: number }): Promise<number>;
  choice<T extends string>(prompt: string, choices: readonly T[], value: T): Promise<T>;
  objects(prompt: string, kinds: readonly ObjectKind[], o?: { min?: number; max?: number }): Promise<ModelObject[]>;
  /** An object clicked and the point on it where it was clicked; null when Enter ends an optional pick. */
  pickOn(prompt: string, kinds: readonly ObjectKind[], o?: { optional?: boolean }): Promise<{ object: ModelObject; point: Vec3 } | null>;
  /** Edges of one polysurface or solid: clicked, typed by number, or "all" (an empty list). */
  edges(prompt: string): Promise<{ object: ModelObject; edges: number[] }>;
  /** Faces of a polysurface, clicked. */
  faces(prompt: string, object: ModelObject): Promise<number[]>;
  /** Which way the view last worked in looks: what Trim, Split and Project cut along. */
  viewDirection(): Vec3;
  /** About how big the model is, so cutters made from curves reach right through it. */
  modelSize(): number;
  text(prompt: string, value: string): Promise<string>;
  add(objects: readonly ModelObject[]): void;
  replace(old: readonly ModelObject[], next: readonly ModelObject[]): void;
  remove(objects: readonly ModelObject[]): void;
  message(text: string): void;
  layer(): string;
  busy<T>(label: string, job: Promise<T>): Promise<T>;
  /** Hand a picture or file to the person. */
  save(name: string, data: string | Uint8Array, mime: string): Promise<void>;
  setDisplay(mode: string): void;
  zoomExtents(): void;
  maximise(view: number | null): void;
  undo(): void;
  redo(): void;
  select(ids: readonly string[]): void;
  selection(): ModelObject[];
  all(): ModelObject[];
  setPoints(on: boolean): void;
  setMaterial(objects: readonly ModelObject[], m: Material): void;
  picture(): Promise<void>;
}

export interface Command {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly group: 'Curve' | 'Surface' | 'Solid' | 'Trim' | 'SubD' | 'Transform' | 'Edit' | 'View' | 'Analyze' | 'Render';
  readonly help: string;
  run(ui: CommandUI): Promise<void>;
}

const curveObj = (ui: CommandUI, c: NurbsCurve, name = '') => make('curve', ui.layer(), { curve: c }, name);
const surfObj = (ui: CommandUI, s: NurbsSurface, name = '') => make('surface', ui.layer(), { surface: s }, name);
const brepObj = (ui: CommandUI, b: OcShape, name = '') => make('brep', ui.layer(), { brep: b, material: DEFAULT_MATERIAL }, name);
const look = (c: NurbsCurve): Look => ({ lines: [curvePolyline(c)], mesh: null, points: [] });
const lineLook = (a: Vec3, b: Vec3): Look => ({ lines: [[a, b]], mesh: null, points: [] });

async function needPoint(ui: CommandUI, prompt: string, o?: Parameters<CommandUI['point']>[1]): Promise<Vec3> {
  const p = await ui.point(prompt, o);
  if (!p) throw new Error('A point is needed.');
  return p;
}

/** Points picked one after another until Enter. */
async function pickMany(ui: CommandUI, prompt: string, min: number, make: (pts: Vec3[]) => Look[]): Promise<Vec3[]> {
  const pts: Vec3[] = [];
  for (;;) {
    const p = await ui.point(`${prompt} (${pts.length} so far${pts.length >= min ? '; Enter to finish' : ''})`, {
      from: pts[pts.length - 1] ?? null,
      optional: pts.length >= min,
      preview: (h) => make([...pts, h]),
    });
    if (!p) break;
    pts.push(p);
  }
  return pts;
}

/** The objects as B-reps for OpenCascade: solids as they are, surfaces made into faces. */
async function toBrep(o: ModelObject): Promise<OcShape> {
  if (o.brep) return o.brep;
  if (o.surface) return surfacesToBrep([o.surface], false);
  throw new Error(`${KIND_NAMES[o.kind]}s cannot be used here; make a solid first.`);
}

function needRef(o: ModelObject): ShapeRef {
  const r = refOf(o);
  if (!r) throw new Error(`${kindName(o)}s cannot be cut or joined; use curves, surfaces and polysurfaces.`);
  return r;
}

type Cut = { curves: NurbsCurve[]; shapes: OcShape[] };

/** The objects a cut gave back, on the layer and with the look of the object cut. */
const fromCut = (from: ModelObject, out: Cut): ModelObject[] => [
  ...out.curves.map((c) => make('curve', from.layer, { curve: c, ...(from.material ? { material: from.material } : {}) }, from.name)),
  ...out.shapes.map((b) => make('brep', from.layer, { brep: b, material: from.material ?? DEFAULT_MATERIAL }, from.name)),
];

const cutArgs = (ui: CommandUI, target: ModelObject, cutters: readonly ModelObject[]) => ({
  target: needRef(target),
  cutters: cutters.filter((c) => c.id !== target.id).map(needRef),
  direction: ui.viewDirection(),
  size: ui.modelSize(),
});

let filletRadius = 1;

const box3 = (a: Vec3, b: Vec3): [Vec3, Vec3] => [
  [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
  [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
];

async function transform(ui: CommandUI, objects: readonly ModelObject[], m: Matrix, copy: boolean): Promise<ModelObject[]> {
  const out: ModelObject[] = [];
  for (const o of objects) {
    if (o.brep) {
      const moved = await ui.busy('Moving the solid…', occt<OcShape>('transform', { brep: o.brep.brep, matrix: [...m] }));
      out.push({ ...o, brep: moved });
    } else out.push(transformObject(o, m));
  }
  const made = copy ? out.map((o) => ({ ...o, id: make(o.kind, o.layer, {}).id })) : out;
  if (copy) ui.add(made);
  else ui.replace(objects, made);
  return made;
}

export const COMMANDS: readonly Command[] = [
  /* ------------------------------------------------------------- curves -- */
  {
    name: 'Point',
    group: 'Curve',
    help: 'Points, one after another; Enter stops.',
    async run(ui) {
      for (;;) {
        const p = await ui.point('Place a point (Enter when done)', { optional: true });
        if (!p) break;
        ui.add([make('point', ui.layer(), { point: p })]);
      }
    },
  },
  {
    name: 'Line',
    group: 'Curve',
    help: 'A straight line between two points.',
    async run(ui) {
      const a = await needPoint(ui, 'Start of line');
      const b = await needPoint(ui, 'End of line', { from: a, preview: (p) => [lineLook(a, p)] });
      ui.add([curveObj(ui, line(a, b))]);
    },
  },
  {
    name: 'Polyline',
    aliases: ['PLine'],
    group: 'Curve',
    help: 'Straight segments through points; Enter finishes, C closes.',
    async run(ui) {
      const pts = await pickMany(ui, 'Next point of polyline', 2, (p) => [{ lines: [p], mesh: null, points: [] }]);
      if (pts.length < 2) throw new Error('Two points at least.');
      ui.add([curveObj(ui, polyline(pts))]);
    },
  },
  {
    name: 'Curve',
    group: 'Curve',
    help: 'A smooth curve with its control points where you click (degree 3).',
    async run(ui) {
      const pts = await pickMany(ui, 'Next control point', 2, (p) => (p.length >= 2 ? [look(makeCurve(3, p)), { lines: [p], mesh: null, points: [] }] : []));
      if (pts.length < 2) throw new Error('Two points at least.');
      ui.add([curveObj(ui, makeCurve(3, pts))]);
    },
  },
  {
    name: 'InterpCrv',
    aliases: ['Interpolate'],
    group: 'Curve',
    help: 'A smooth curve through the points you click.',
    async run(ui) {
      const pts = await pickMany(ui, 'Next point to pass through', 2, (p) => (p.length >= 2 ? [look(interpolate(p, 3))] : []));
      if (pts.length < 2) throw new Error('Two points at least.');
      ui.add([curveObj(ui, interpolate(pts, 3))]);
    },
  },
  {
    name: 'Circle',
    group: 'Curve',
    help: 'A circle by centre and radius, flat on the view’s plane (z up).',
    async run(ui) {
      const c = await needPoint(ui, 'Centre of circle');
      const e = await needPoint(ui, 'Radius (or a point on the circle)', { from: c, preview: (p) => [look(circle(c, [0, 0, 1], Math.max(1e-6, dist(c, p))))] });
      ui.add([curveObj(ui, circle(c, [0, 0, 1], dist(c, e)))]);
    },
  },
  {
    name: 'Arc',
    group: 'Curve',
    help: 'An arc through three points: start, end, and a point on it.',
    async run(ui) {
      const a = await needPoint(ui, 'Start of arc');
      const b = await needPoint(ui, 'End of arc', { from: a, preview: (p) => [lineLook(a, p)] });
      const arcThrough = (m: Vec3) => {
        const c = circleThrough(a, m, b);
        if (!c) return null;
        const x = unit(sub(a, c.center));
        const y = unit(cross(c.normal, x));
        const ang = (p: Vec3) => Math.atan2(dot(sub(p, c.center), y), dot(sub(p, c.center), x));
        let end = ang(b);
        let mid = ang(m);
        if (end <= 0) end += 2 * Math.PI;
        if (mid <= 0) mid += 2 * Math.PI;
        return mid < end ? arc(c.center, x, y, c.radius, 0, end) : arc(c.center, scale(x, 1), scale(y, -1), c.radius, 0, 2 * Math.PI - end);
      };
      const m = await needPoint(ui, 'A point on the arc', { preview: (p) => (arcThrough(p) ? [look(arcThrough(p) as NurbsCurve)] : []) });
      const made = arcThrough(m);
      if (!made) throw new Error('The three points lie in a line.');
      ui.add([curveObj(ui, made)]);
    },
  },
  {
    name: 'Rectangle',
    aliases: ['Rect'],
    group: 'Curve',
    help: 'A rectangle by two corners.',
    async run(ui) {
      const a = await needPoint(ui, 'First corner');
      const b = await needPoint(ui, 'Other corner', { from: a, preview: (p) => [look(rectangle(a, p))] });
      ui.add([curveObj(ui, rectangle(a, b))]);
    },
  },
  {
    name: 'Polygon',
    group: 'Curve',
    help: 'A regular polygon by centre and corner.',
    async run(ui) {
      const n = Math.round(await ui.number('Number of sides', 6, { min: 3, max: 64 }));
      const c = await needPoint(ui, 'Centre of polygon');
      const e = await needPoint(ui, 'Corner of polygon', { from: c, preview: (p) => [look(polygon(c, dist(c, p), n))] });
      ui.add([curveObj(ui, polygon(c, dist(c, e), n))]);
    },
  },
  {
    name: 'Helix',
    group: 'Curve',
    help: 'A helix by base, radius, pitch and turns.',
    async run(ui) {
      const c = await needPoint(ui, 'Base of helix');
      const r = await ui.number('Radius', 5, { min: 0.001 });
      const pitch = await ui.number('Pitch (rise a turn)', 2, { min: 0.001 });
      const turns = await ui.number('Turns', 5, { min: 0.1, max: 500 });
      ui.add([curveObj(ui, helix(c, r, pitch, turns))]);
    },
  },
  {
    name: 'Offset',
    group: 'Curve',
    help: 'A copy of a flat curve at a distance (approximated through points).',
    async run(ui) {
      const [o] = await ui.objects('Curve to offset', ['curve'], { min: 1, max: 1 });
      const c = o?.curve as NurbsCurve;
      const d = await ui.number('Distance (minus for the other side)', 1);
      const us = divideByLength(c, Math.max(24, c.points.length * 6));
      const pts = us.map((u) => {
        const [p, t] = [curvePoint(c, u), unit(sub(curvePoint(c, Math.min(curveDomain(c)[1], u + 1e-4)), curvePoint(c, Math.max(curveDomain(c)[0], u - 1e-4))))];
        const n = unit(cross(t, [0, 0, 1]));
        return add(p, scale(n, d));
      });
      ui.add([curveObj(ui, c.degree === 1 && c.points.length <= 64 ? polyline(pts) : interpolate(pts, 3))]);
    },
  },
  {
    name: 'Rebuild',
    group: 'Curve',
    help: 'Rebuilds curves or surfaces with a set number of control points.',
    async run(ui) {
      const objs = await ui.objects('Curves or surfaces to rebuild', ['curve', 'surface'], { min: 1 });
      const n = Math.round(await ui.number('Control points', 10, { min: 4, max: 200 }));
      const degree = Math.round(await ui.number('Degree', 3, { min: 1, max: 5 }));
      ui.replace(
        objs,
        objs.map((o) => (o.curve ? { ...o, curve: rebuildCurve(o.curve, n, degree) } : o.surface ? { ...o, surface: rebuildSurface(o.surface, n, n, degree) } : o)),
      );
    },
  },
  {
    name: 'Split',
    group: 'Trim',
    help: 'Cuts objects into pieces with cutting curves, surfaces or polysurfaces and keeps every piece; with no cutters, splits curves at points.',
    async run(ui) {
      const targets = await ui.objects('Objects to split', ['curve', 'surface', 'brep'], { min: 1 });
      const cutters = await ui.objects('Cutting objects (Enter to split curves at points instead)', ['curve', 'surface', 'brep'], { min: 0 });
      if (!cutters.length) {
        for (const o of targets.filter((t) => t.curve)) {
          const c = o.curve as NurbsCurve;
          const p = await needPoint(ui, 'Point to split at');
          const [l, r] = splitCurve(c, closestParam(c, p));
          ui.replace([o], [{ ...o, curve: l }, curveObj(ui, r, o.name)]);
        }
        return;
      }
      for (const t of targets) {
        const out = await ui.busy('Splitting…', occt<Cut>('split', cutArgs(ui, t, cutters)));
        ui.replace([t], fromCut(t, out));
        ui.message(`Split into ${out.curves.length + out.shapes.length} pieces.`);
      }
    },
  },
  {
    name: 'Explode',
    group: 'Trim',
    help: 'Breaks polylines into their lines and polysurfaces into their surfaces.',
    async run(ui) {
      const objs = await ui.objects('Polylines or polysurfaces to break apart', ['curve', 'brep'], { min: 1 });
      for (const o of objs) {
        if (o.curve) {
          const c = o.curve;
          if (c.degree !== 1 || c.points.length < 3) continue;
          ui.replace(
            [o],
            c.points.slice(1).map((p, i) => curveObj(ui, line(c.points[i] as Vec3, p as Vec3))),
          );
        } else if (o.brep) {
          const faces = await ui.busy('Taking it apart…', occt<OcShape[]>('explode', { brep: o.brep.brep }));
          if (faces.length > 1) ui.replace([o], fromCut(o, { curves: [], shapes: faces }));
        }
      }
    },
  },
  {
    name: 'Dir',
    aliases: ['Flip', 'Reverse'],
    group: 'Curve',
    help: 'Turns curves round (start becomes end).',
    async run(ui) {
      const objs = await ui.objects('Curves to turn round', ['curve'], { min: 1 });
      ui.replace(
        objs,
        objs.map((o) => ({ ...o, curve: reverseCurve(o.curve as NurbsCurve) })),
      );
    },
  },

  /* ----------------------------------------------------------- surfaces -- */
  {
    name: 'Loft',
    group: 'Surface',
    help: 'A surface through curves, in the order picked.',
    async run(ui) {
      const objs = await ui.objects('Curves to loft through, in order', ['curve'], { min: 2 });
      const style = await ui.choice('Style', ['Smooth', 'Straight'] as const, 'Smooth');
      ui.add([
        surfObj(
          ui,
          loft(
            objs.map((o) => o.curve as NurbsCurve),
            3,
            style === 'Straight',
          ),
        ),
      ]);
    },
  },
  {
    name: 'Revolve',
    group: 'Surface',
    help: 'A curve turned round an axis.',
    async run(ui) {
      const [o] = await ui.objects('Curve to revolve', ['curve'], { min: 1, max: 1 });
      const a = await needPoint(ui, 'Start of axis');
      const b = await needPoint(ui, 'End of axis', { from: a, preview: (p) => [lineLook(a, p)] });
      const angle = await ui.number('Angle (degrees)', 360, { min: 1, max: 360 });
      ui.add([surfObj(ui, revolve(o?.curve as NurbsCurve, a, sub(b, a), (angle * Math.PI) / 180))]);
    },
  },
  {
    name: 'ExtrudeCrv',
    aliases: ['Extrude'],
    group: 'Surface',
    help: 'A curve pulled straight up (or along two points).',
    async run(ui) {
      const objs = await ui.objects('Curves to extrude', ['curve'], { min: 1 });
      const h = await ui.number('Height (along z)', 5);
      ui.add(objs.map((o) => surfObj(ui, extrude(o.curve as NurbsCurve, [0, 0, h]))));
    },
  },
  {
    name: 'Sweep1',
    group: 'Surface',
    help: 'A profile carried along one rail.',
    async run(ui) {
      const [rail] = await ui.objects('Rail', ['curve'], { min: 1, max: 1 });
      const [profile] = await ui.objects('Cross-section curve', ['curve'], { min: 1, max: 1 });
      ui.add([surfObj(ui, sweep1(profile?.curve as NurbsCurve, rail?.curve as NurbsCurve))]);
    },
  },
  {
    name: 'Sweep2',
    group: 'Surface',
    help: 'A profile carried along two rails, stretched to span them.',
    async run(ui) {
      const rails = await ui.objects('The two rails', ['curve'], { min: 2, max: 2 });
      const [profile] = await ui.objects('Cross-section curve (from one rail to the other)', ['curve'], { min: 1, max: 1 });
      ui.add([surfObj(ui, sweep2(profile?.curve as NurbsCurve, rails[0]?.curve as NurbsCurve, rails[1]?.curve as NurbsCurve))]);
    },
  },
  {
    name: 'EdgeSrf',
    group: 'Surface',
    help: 'A surface from two, three or four edge curves.',
    async run(ui) {
      const objs = await ui.objects('Two to four edge curves', ['curve'], { min: 2, max: 4 });
      ui.add([surfObj(ui, edgeSurface(objs.map((o) => o.curve as NurbsCurve)))]);
    },
  },
  {
    name: 'SrfPt',
    group: 'Surface',
    help: 'A surface from three or four corner points.',
    async run(ui) {
      const a = await needPoint(ui, 'First corner');
      const b = await needPoint(ui, 'Second corner', { from: a, preview: (p) => [lineLook(a, p)] });
      const c = await needPoint(ui, 'Third corner', { from: b, preview: (p) => [{ lines: [[a, b, p, a]], mesh: null, points: [] }] });
      const d = (await ui.point('Fourth corner (Enter for a triangle)', { from: c, optional: true })) ?? c;
      ui.add([surfObj(ui, planeSurface(a, b, c, d))]);
    },
  },
  {
    name: 'PlanarSrf',
    group: 'Surface',
    help: 'Fills flat closed curves with flat surfaces.',
    async run(ui) {
      const objs = await ui.objects('Flat closed curves', ['curve'], { min: 1 });
      for (const o of objs) {
        const pts = curvePolyline(o.curve as NurbsCurve, 24);
        const shape = await ui.busy('Filling the curve…', occt<OcShape>('planar', { points: pts.slice(0, -1) }));
        ui.add([brepObj(ui, shape)]);
      }
    },
  },

  /* ------------------------------------------------------------- solids -- */
  {
    name: 'Box',
    group: 'Solid',
    help: 'A box by two corners and a height.',
    async run(ui) {
      const a = await needPoint(ui, 'First corner of base');
      const b = await needPoint(ui, 'Other corner of base', { from: a, preview: (p) => [look(rectangle(a, p))] });
      const h = await ui.number('Height', Math.max(1, Math.abs(b[0] - a[0])));
      const [min, max] = box3(a, [b[0], b[1], a[2] + h]);
      ui.add([brepObj(ui, await ui.busy('Making the box…', occt<OcShape>('box', { min, max })))]);
    },
  },
  {
    name: 'Sphere',
    group: 'Solid',
    help: 'A sphere by centre and radius.',
    async run(ui) {
      const c = await needPoint(ui, 'Centre of sphere');
      const e = await needPoint(ui, 'Radius', { from: c, preview: (p) => [look(circle(c, [0, 0, 1], Math.max(1e-6, dist(c, p))))] });
      ui.add([brepObj(ui, await ui.busy('Making the sphere…', occt<OcShape>('sphere', { center: c, radius: dist(c, e) })))]);
    },
  },
  {
    name: 'Cylinder',
    group: 'Solid',
    help: 'A cylinder by base centre, radius and height.',
    async run(ui) {
      const c = await needPoint(ui, 'Centre of base');
      const e = await needPoint(ui, 'Radius', { from: c, preview: (p) => [look(circle(c, [0, 0, 1], Math.max(1e-6, dist(c, p))))] });
      const h = await ui.number('Height', dist(c, e) * 2);
      ui.add([brepObj(ui, await ui.busy('Making the cylinder…', occt<OcShape>('cylinder', { base: c, radius: dist(c, e), height: h, axis: [0, 0, 1] })))]);
    },
  },
  {
    name: 'Cone',
    group: 'Solid',
    help: 'A cone (or a cut cone) by base, radius and height.',
    async run(ui) {
      const c = await needPoint(ui, 'Centre of base');
      const e = await needPoint(ui, 'Base radius', { from: c, preview: (p) => [look(circle(c, [0, 0, 1], Math.max(1e-6, dist(c, p))))] });
      const h = await ui.number('Height', dist(c, e) * 2);
      const top = await ui.number('Top radius (0 for a point)', 0, { min: 0 });
      ui.add([brepObj(ui, await ui.busy('Making the cone…', occt<OcShape>('cone', { base: c, radius: dist(c, e), height: h, topRadius: top, axis: [0, 0, 1] })))]);
    },
  },
  {
    name: 'Torus',
    group: 'Solid',
    help: 'A torus by centre and two radii.',
    async run(ui) {
      const c = await needPoint(ui, 'Centre of torus');
      const e = await needPoint(ui, 'Radius to the middle of the tube', { from: c, preview: (p) => [look(circle(c, [0, 0, 1], Math.max(1e-6, dist(c, p))))] });
      const r = await ui.number('Tube radius', dist(c, e) / 4, { min: 0.001 });
      ui.add([brepObj(ui, await ui.busy('Making the torus…', occt<OcShape>('torus', { center: c, major: dist(c, e), minor: r })))]);
    },
  },
  ...(['Union', 'Difference', 'Intersection'] as const).map(
    (kind): Command => ({
      name: `Boolean${kind}`,
      group: 'Solid',
      help: kind === 'Union' ? 'Joins solids into one.' : kind === 'Difference' ? 'Cuts solids out of another.' : 'Keeps where solids overlap.',
      async run(ui) {
        const [first] = await ui.objects(kind === 'Difference' ? 'Solid to cut from' : 'First solid', ['brep', 'surface'], { min: 1, max: 1 });
        const others = await ui.objects(kind === 'Difference' ? 'Solids to cut away' : 'Other solids', ['brep', 'surface'], { min: 1 });
        const a = await toBrep(first as ModelObject);
        const bs = await Promise.all(others.map(toBrep));
        const out = await ui.busy(`Boolean ${kind.toLowerCase()}…`, occt<OcShape>('boolean', { a: a.brep, b: bs.map((b) => b.brep), kind: kind.toLowerCase() }));
        ui.replace([first as ModelObject, ...others], [brepObj(ui, out, first?.name)]);
      },
    }),
  ),
  {
    name: 'FilletEdge',
    group: 'Solid',
    help: 'Rounds edges of a solid or polysurface: click them, or type all.',
    async run(ui) {
      const { object, edges } = await ui.edges('Edges to round (click them, or type their numbers or all; Enter when done)');
      const r = await ui.number('Radius', 0.5, { min: 0.0001 });
      const out = await ui.busy('Rounding the edges…', occt<OcShape>('fillet', { brep: object.brep?.brep, radius: r, edges }));
      ui.replace([object], [{ ...object, brep: out }]);
    },
  },
  {
    name: 'ChamferEdge',
    group: 'Solid',
    help: 'Bevels edges of a solid or polysurface: click them, or type all.',
    async run(ui) {
      const { object, edges } = await ui.edges('Edges to bevel (click them, or type their numbers or all; Enter when done)');
      const d = await ui.number('Distance', 0.5, { min: 0.0001 });
      const out = await ui.busy('Bevelling the edges…', occt<OcShape>('chamfer', { brep: object.brep?.brep, distance: d, edges }));
      ui.replace([object], [{ ...object, brep: out }]);
    },
  },
  {
    name: 'Shell',
    group: 'Solid',
    help: 'Hollows a solid, leaving walls of a thickness and one face open.',
    async run(ui) {
      const [o] = await ui.objects('Solid to hollow', ['brep'], { min: 1, max: 1 });
      const t = await ui.number('Wall thickness (minus for outwards)', 0.2);
      const face = Math.round(await ui.number('Face to leave open (number)', 0, { min: 0 }));
      const out = await ui.busy('Hollowing…', occt<OcShape>('shell', { brep: o?.brep?.brep, thickness: t, faces: [face] }));
      ui.replace([o as ModelObject], [{ ...(o as ModelObject), brep: out }]);
    },
  },
  {
    name: 'MakeSolid',
    aliases: ['Join', 'Cap'],
    group: 'Solid',
    help: 'Joins surfaces into one polysurface, closed into a solid when they enclose a volume.',
    async run(ui) {
      const objs = await ui.objects('Surfaces to join', ['surface'], { min: 1 });
      const out = await ui.busy(
        'Joining…',
        surfacesToBrep(
          objs.map((o) => o.surface as NurbsSurface),
          true,
        ),
      );
      ui.replace(objs, [brepObj(ui, out)]);
      ui.message(out.solid ? `A closed solid, ${out.volume.toFixed(3)} cubic units.` : 'Joined, but they do not close a volume.');
    },
  },

  /* --------------------------------------------------------------- SubD -- */
  {
    name: 'SubDBox',
    group: 'SubD',
    help: 'A SubD box: a cage smoothed into a rounded shape.',
    async run(ui) {
      const a = await needPoint(ui, 'First corner of base');
      const b = await needPoint(ui, 'Other corner of base', { from: a, preview: (p) => [look(rectangle(a, p))] });
      const h = await ui.number('Height', Math.max(1, Math.abs(b[0] - a[0])));
      const n = Math.round(await ui.number('Divisions a side', 2, { min: 1, max: 8 }));
      const [min, max] = box3(a, [b[0], b[1], a[2] + h]);
      ui.add([make('subd', ui.layer(), { subd: { cage: boxCage(min, max, n), level: 3 }, material: DEFAULT_MATERIAL })]);
    },
  },
  {
    name: 'SubDPlane',
    group: 'SubD',
    help: 'A flat SubD sheet to pull into shape (with points on).',
    async run(ui) {
      const a = await needPoint(ui, 'First corner');
      const b = await needPoint(ui, 'Other corner', { from: a, preview: (p) => [look(rectangle(a, p))] });
      const [min, max] = box3(a, b);
      ui.add([make('subd', ui.layer(), { subd: { cage: planeCage(min, max, 4, 4), level: 3 }, material: DEFAULT_MATERIAL })]);
    },
  },
  {
    name: 'SubDSmooth',
    group: 'SubD',
    help: 'Sets how smooth SubDs are drawn and saved (levels of subdivision).',
    async run(ui) {
      const objs = await ui.objects('SubDs', ['subd'], { min: 1 });
      const level = Math.round(await ui.number('Level', 3, { min: 0, max: 5 }));
      ui.replace(
        objs,
        objs.map((o) => ({ ...o, subd: { ...(o.subd as NonNullable<ModelObject['subd']>), level } })),
      );
    },
  },
  {
    name: 'MoveCagePoint',
    aliases: ['EditPt'],
    group: 'SubD',
    help: 'Moves one point of a SubD cage (the nearest to where you click).',
    async run(ui) {
      const [o] = await ui.objects('SubD to edit', ['subd'], { min: 1, max: 1 });
      const sd = o?.subd as NonNullable<ModelObject['subd']>;
      const from = await needPoint(ui, 'Cage point to move');
      let best = 0;
      sd.cage.vertices.forEach((v, i) => {
        if (dist(v, from) < dist(sd.cage.vertices[best] as Vec3, from)) best = i;
      });
      const start = sd.cage.vertices[best] as Vec3;
      const to = await needPoint(ui, 'Where to', { from: start, preview: (p) => [lineLook(start, p)] });
      const vertices = sd.cage.vertices.map((v, i) => (i === best ? to : v));
      ui.replace([o as ModelObject], [{ ...(o as ModelObject), subd: { ...sd, cage: { ...sd.cage, vertices } } }]);
    },
  },
  {
    name: 'Mesh',
    group: 'SubD',
    help: 'Makes meshes of surfaces, solids and SubDs.',
    async run(ui) {
      const objs = await ui.objects('Objects to mesh', ['surface', 'brep', 'subd'], { min: 1 });
      ui.add(
        objs.flatMap((o) => {
          const m = lookOf(o).mesh;
          return m ? [make('mesh', ui.layer(), { mesh: { positions: Array.from(m.positions), indices: Array.from(m.indices) } }, o.name)] : [];
        }),
      );
    },
  },

  /* ---------------------------------------------------------- transform -- */
  {
    name: 'Move',
    aliases: ['M'],
    group: 'Transform',
    help: 'Moves objects from one point to another.',
    async run(ui) {
      const objs = await ui.objects('Objects to move', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const a = await needPoint(ui, 'Point to move from');
      const b = await needPoint(ui, 'Point to move to', { from: a, preview: (p) => [lineLook(a, p)] });
      await transform(ui, objs, translation(sub(b, a)), false);
    },
  },
  {
    name: 'Copy',
    aliases: ['Co'],
    group: 'Transform',
    help: 'Copies objects from one point to others (Enter stops).',
    async run(ui) {
      const objs = await ui.objects('Objects to copy', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const a = await needPoint(ui, 'Point to copy from');
      for (;;) {
        const b = await ui.point('Point to copy to (Enter when done)', { from: a, optional: true, preview: (p) => [lineLook(a, p)] });
        if (!b) break;
        await transform(ui, objs, translation(sub(b, a)), true);
      }
    },
  },
  {
    name: 'Rotate',
    aliases: ['Ro'],
    group: 'Transform',
    help: 'Turns objects about a point, round the z axis.',
    async run(ui) {
      const objs = await ui.objects('Objects to rotate', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const c = await needPoint(ui, 'Centre of rotation');
      const angle = await ui.number('Angle (degrees, anticlockwise)', 90);
      const copy = (await ui.choice('Copy?', ['No', 'Yes'] as const, 'No')) === 'Yes';
      await transform(ui, objs, rotation(c, [0, 0, 1], (angle * Math.PI) / 180), copy);
    },
  },
  {
    name: 'Scale',
    aliases: ['Sc'],
    group: 'Transform',
    help: 'Scales objects about a point.',
    async run(ui) {
      const objs = await ui.objects('Objects to scale', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const c = await needPoint(ui, 'Origin point');
      const k = await ui.number('Scale factor', 2, { min: 1e-6 });
      await transform(ui, objs, scaling(c, k), false);
    },
  },
  {
    name: 'Mirror',
    aliases: ['Mi'],
    group: 'Transform',
    help: 'Mirrors objects across a line in the view’s plane (a copy).',
    async run(ui) {
      const objs = await ui.objects('Objects to mirror', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const a = await needPoint(ui, 'Start of mirror line');
      const b = await needPoint(ui, 'End of mirror line', { from: a, preview: (p) => [lineLook(a, p)] });
      const n = unit(cross(sub(b, a), [0, 0, 1]));
      await transform(ui, objs, mirror(a, n), true);
    },
  },
  {
    name: 'ArrayLinear',
    group: 'Transform',
    help: 'Copies in a row: a number of them, spaced between two points.',
    async run(ui) {
      const objs = await ui.objects('Objects to array', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const n = Math.round(await ui.number('Number of items (with the original)', 4, { min: 2, max: 500 }));
      const a = await needPoint(ui, 'First reference point');
      const b = await needPoint(ui, 'Second reference point (the spacing)', { from: a, preview: (p) => [lineLook(a, p)] });
      for (let i = 1; i < n; i++) await transform(ui, objs, translation(scale(sub(b, a), i)), true);
    },
  },
  {
    name: 'ArrayPolar',
    group: 'Transform',
    help: 'Copies round a centre.',
    async run(ui) {
      const objs = await ui.objects('Objects to array', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const c = await needPoint(ui, 'Centre of the array');
      const n = Math.round(await ui.number('Number of items (with the original)', 6, { min: 2, max: 500 }));
      const total = await ui.number('Angle to fill (degrees)', 360, { min: 1, max: 360 });
      const step = (total >= 360 ? 360 / n : total / (n - 1)) * (Math.PI / 180);
      for (let i = 1; i < n; i++) await transform(ui, objs, rotation(c, [0, 0, 1], step * i), true);
    },
  },

  /* -------------------------------------------------------------- edit -- */
  { name: 'Undo', group: 'Edit', help: 'Undoes the last change.', run: async (ui) => ui.undo() },
  { name: 'Redo', group: 'Edit', help: 'Does the undone change again.', run: async (ui) => ui.redo() },
  {
    name: 'Delete',
    aliases: ['Del'],
    group: 'Edit',
    help: 'Removes objects.',
    async run(ui) {
      ui.remove(await ui.objects('Objects to delete', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 }));
    },
  },
  { name: 'SelAll', group: 'Edit', help: 'Selects everything.', run: async (ui) => ui.select(ui.all().map((o) => o.id)) },
  { name: 'SelNone', group: 'Edit', help: 'Selects nothing.', run: async (ui) => ui.select([]) },
  {
    name: 'Hide',
    group: 'Edit',
    help: 'Hides objects (Show brings them back).',
    async run(ui) {
      const objs = await ui.objects('Objects to hide', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      ui.replace(
        objs,
        objs.map((o) => ({ ...o, hidden: true })),
      );
    },
  },
  {
    name: 'Show',
    group: 'Edit',
    help: 'Shows hidden objects.',
    run: async (ui) =>
      ui.replace(
        ui.all().filter((o) => o.hidden),
        ui
          .all()
          .filter((o) => o.hidden)
          .map((o) => ({ ...o, hidden: false })),
      ),
  },
  {
    name: 'Lock',
    group: 'Edit',
    help: 'Locks objects so they cannot be picked.',
    async run(ui) {
      const objs = await ui.objects('Objects to lock', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      ui.replace(
        objs,
        objs.map((o) => ({ ...o, locked: true })),
      );
    },
  },
  {
    name: 'Unlock',
    group: 'Edit',
    help: 'Unlocks locked objects.',
    run: async (ui) =>
      ui.replace(
        ui.all().filter((o) => o.locked),
        ui
          .all()
          .filter((o) => o.locked)
          .map((o) => ({ ...o, locked: false })),
      ),
  },
  { name: 'PointsOn', aliases: ['F10'], group: 'Edit', help: 'Shows the control points of the selection.', run: async (ui) => ui.setPoints(true) },
  { name: 'PointsOff', aliases: ['F11'], group: 'Edit', help: 'Hides control points.', run: async (ui) => ui.setPoints(false) },

  /* -------------------------------------------------------------- view -- */
  { name: 'ZoomExtents', aliases: ['ZE', 'Zoom'], group: 'View', help: 'Fits everything in the views.', run: async (ui) => ui.zoomExtents() },
  { name: '4View', group: 'View', help: 'Shows all four views.', run: async (ui) => ui.maximise(null) },
  ...(['Top', 'Front', 'Right', 'Perspective'] as const).map((v, i): Command => ({ name: v, group: 'View', help: `Shows the ${v} view alone.`, run: async (ui) => ui.maximise(i) })),
  ...(['Wireframe', 'Shaded', 'Rendered', 'Ghosted', 'XRay'] as const).map((m): Command => ({ name: m, group: 'View', help: `${m} display.`, run: async (ui) => ui.setDisplay(m.toLowerCase()) })),

  /* ----------------------------------------------------------- analyze -- */
  {
    name: 'Distance',
    group: 'Analyze',
    help: 'The distance between two points.',
    async run(ui) {
      const a = await needPoint(ui, 'First point');
      const b = await needPoint(ui, 'Second point', { from: a, preview: (p) => [lineLook(a, p)] });
      const d = sub(b, a);
      ui.message(`Distance ${dist(a, b).toFixed(4)}  (Δx ${d[0].toFixed(4)}, Δy ${d[1].toFixed(4)}, Δz ${d[2].toFixed(4)})`);
    },
  },
  {
    name: 'Length',
    group: 'Analyze',
    help: 'The length of curves.',
    async run(ui) {
      const objs = await ui.objects('Curves to measure', ['curve'], { min: 1 });
      const total = objs.reduce((s, o) => s + curveLength(o.curve as NurbsCurve), 0);
      ui.message(`Length ${total.toFixed(4)}${objs.length > 1 ? ` (${objs.length} curves)` : ''}`);
    },
  },
  {
    name: 'Volume',
    aliases: ['Area'],
    group: 'Analyze',
    help: 'The volume and surface area of solids.',
    async run(ui) {
      const objs = await ui.objects('Solids or surfaces', ['brep', 'surface'], { min: 1 });
      let v = 0;
      let a = 0;
      for (const o of objs) {
        const b = await toBrep(o);
        v += b.volume;
        a += b.area;
      }
      ui.message(`Volume ${v.toFixed(4)}, area ${a.toFixed(4)}`);
    },
  },
  {
    name: 'CurvatureGraph',
    group: 'Analyze',
    help: 'Shows how a curve bends, as hairs along it (kept as lines).',
    async run(ui) {
      const [o] = await ui.objects('Curve', ['curve'], { min: 1, max: 1 });
      const c = o?.curve as NurbsCurve;
      const us = divideByLength(c, 80);
      const k = us.map((u) => curvature(c, u));
      const most = Math.max(...k.map((v) => Math.hypot(...v)), 1e-9);
      const lenScale = (curveLength(c) * 0.15) / most;
      const tips = us.map((u, i) => sub(curvePoint(c, u), scale(k[i] as Vec3, lenScale)));
      const hairs = us.filter((_, i) => i % 2 === 0).map((u, i) => curveObj(ui, line(curvePoint(c, u), tips[i * 2] as Vec3), 'Curvature'));
      ui.add([...hairs, curveObj(ui, polyline(tips), 'Curvature graph')]);
    },
  },
  {
    name: 'What',
    group: 'Analyze',
    help: 'Describes the selected objects.',
    async run(ui) {
      const objs = await ui.objects('Objects to describe', ['point', 'curve', 'surface', 'brep', 'mesh', 'subd'], { min: 1 });
      for (const o of objs) {
        const what = o.curve
          ? `degree ${o.curve.degree}, ${o.curve.points.length} control points, length ${curveLength(o.curve).toFixed(3)}${dist(...curveEnds(o.curve)) < 1e-9 ? ', closed' : ''}`
          : o.surface
            ? `degree ${o.surface.degreeU} × ${o.surface.degreeV}, ${o.surface.points.length} × ${(o.surface.points[0] as Vec3[]).length} control points`
            : o.brep
              ? `${o.brep.solid ? 'closed solid' : 'open polysurface'}, ${o.brep.mesh.edges.length} edges, volume ${o.brep.volume.toFixed(3)}`
              : o.subd
                ? `${o.subd.cage.faces.length} cage faces, level ${o.subd.level}`
                : o.mesh
                  ? `${o.mesh.indices.length / 3} triangles`
                  : o.point
                    ? `at ${o.point.map((v) => v.toFixed(3)).join(', ')}`
                    : '';
        ui.message(`${o.name || kindName(o)} on layer ${o.layer}: ${what}`);
      }
    },
  },

  /* ------------------------------------------------------------ render -- */
  {
    name: 'Material',
    group: 'Render',
    help: 'Colour, metal and roughness for rendering.',
    async run(ui) {
      const objs = await ui.objects('Objects', ['surface', 'brep', 'mesh', 'subd'], { min: 1 });
      const colour = await ui.text('Colour (#rrggbb)', objs[0]?.material?.colour ?? DEFAULT_MATERIAL.colour);
      const metal = await ui.number('Metal (0 to 1)', objs[0]?.material?.metal ?? 0, { min: 0, max: 1 });
      const rough = await ui.number('Roughness (0 shiny to 1 matt)', objs[0]?.material?.rough ?? 0.55, { min: 0, max: 1 });
      ui.setMaterial(objs, { colour: /^#[0-9a-f]{6}$/i.test(colour) ? colour : DEFAULT_MATERIAL.colour, metal, rough });
    },
  },
  { name: 'Render', group: 'Render', help: 'Saves a rendered picture of the Perspective view.', run: async (ui) => ui.picture() },
  {
    name: 'Trim',
    group: 'Trim',
    help: 'Cuts away the parts of objects you click, along cutting curves, surfaces or polysurfaces. Curves cut as seen in the view.',
    async run(ui) {
      const cutters = await ui.objects('Cutting objects (curves, surfaces, polysurfaces)', ['curve', 'surface', 'brep'], { min: 1 });
      for (;;) {
        const hit = await ui.pickOn('Click the part to cut away (Enter when done)', ['curve', 'surface', 'brep'], { optional: true });
        if (!hit) return;
        const { object, point } = hit;
        if (!cutters.some((c) => c.id !== object.id)) {
          ui.message('An object cannot cut itself; click another one.');
          continue;
        }
        let out: Cut;
        try {
          out = await ui.busy('Trimming…', occt<Cut>('trim', { ...cutArgs(ui, object, cutters), pick: point }));
        } catch (error) {
          ui.message(error instanceof Error ? error.message : String(error));
          continue;
        }
        const made = fromCut(object, out);
        ui.replace([object], made);
        // A trimmed cutter goes on cutting as what is left of it.
        const at = cutters.findIndex((c) => c.id === object.id);
        if (at >= 0) cutters.splice(at, 1, ...made);
      }
    },
  },
  {
    name: 'BooleanSplit',
    aliases: ['SplitSolid'],
    group: 'Trim',
    help: 'Cuts solids into closed pieces with cutting surfaces, polysurfaces or curves.',
    async run(ui) {
      const targets = await ui.objects('Solids to split', ['brep'], { min: 1 });
      const cutters = await ui.objects('Cutting objects', ['curve', 'surface', 'brep'], { min: 1 });
      for (const t of targets) {
        const out = await ui.busy('Splitting…', occt<OcShape[]>('booleanSplit', cutArgs(ui, t, cutters)));
        ui.replace([t], fromCut(t, { curves: [], shapes: out }));
        ui.message(`Split into ${out.length} pieces.`);
      }
    },
  },
  {
    name: 'Join',
    group: 'Trim',
    help: 'Joins curves end to end into one curve, and surfaces and polysurfaces edge to edge; closed ones become solids.',
    async run(ui) {
      const objs = await ui.objects('Objects to join', ['curve', 'surface', 'brep'], { min: 2 });
      const curves = objs.filter((o) => o.curve);
      const sheets = objs.filter((o) => o.surface || o.brep);
      if (curves.length) {
        const first = curves[0] as ModelObject;
        const joined = joinCurves(
          curves.map((o) => o.curve as NurbsCurve),
          1e-3,
        );
        ui.replace(
          curves,
          joined.map((c) => make('curve', first.layer, { curve: c }, first.name)),
        );
        ui.message(`Joined ${curves.length} curves into ${joined.length}.`);
      }
      if (sheets.length) {
        const first = sheets[0] as ModelObject;
        const out = await ui.busy('Joining…', occt<{ shape: OcShape; naked: number }[]>('join', { items: sheets.map(needRef) }));
        ui.replace(
          sheets,
          out.map((r) => make('brep', first.layer, { brep: r.shape, material: first.material ?? DEFAULT_MATERIAL }, first.name)),
        );
        ui.message(
          out
            .map((r) => (r.shape.solid ? 'a closed polysurface (a solid)' : r.shape.faces === 1 ? 'a surface' : `an open polysurface with ${r.naked} naked edge${r.naked === 1 ? '' : 's'}`))
            .join('; ')
            .replace(/^./, (c) => c.toUpperCase()),
        );
      }
    },
  },
  {
    name: 'ExtractSrf',
    group: 'Trim',
    help: 'Takes faces out of a polysurface as surfaces of their own.',
    async run(ui) {
      const [o] = await ui.objects('Polysurface to take faces from', ['brep'], { min: 1, max: 1 });
      const object = o as ModelObject;
      const faces = await ui.faces('Faces to take out (click them; Enter when done)', object);
      if (!faces.length) return;
      const out = await ui.busy('Taking the faces out…', occt<{ extracted: OcShape[]; rest: OcShape[] }>('extract', { brep: object.brep?.brep, faces }));
      ui.replace([object], fromCut(object, { curves: [], shapes: [...out.rest, ...out.extracted] }));
    },
  },
  {
    name: 'Intersect',
    group: 'Trim',
    help: 'Curves where surfaces and polysurfaces meet, and points where curves cross them or each other.',
    async run(ui) {
      const objs = await ui.objects('Objects to intersect', ['curve', 'surface', 'brep'], { min: 2 });
      const out = await ui.busy('Intersecting…', occt<{ curves: NurbsCurve[]; points: Vec3[] }>('intersect', { items: objs.map(needRef) }));
      ui.add([...out.curves.map((c) => curveObj(ui, c)), ...out.points.map((p) => make('point', ui.layer(), { point: p }))]);
      ui.message(
        out.curves.length || out.points.length
          ? `Found ${out.curves.length} curve${out.curves.length === 1 ? '' : 's'} and ${out.points.length} point${out.points.length === 1 ? '' : 's'}.`
          : 'They do not meet.',
      );
    },
  },
  {
    name: 'Project',
    group: 'Trim',
    help: 'Projects curves onto surfaces and polysurfaces, straight along the view you pick in.',
    async run(ui) {
      const curves = await ui.objects('Curves to project', ['curve'], { min: 1 });
      const targets = await ui.objects('Surfaces and polysurfaces to project onto', ['surface', 'brep'], { min: 1 });
      const out = await ui.busy(
        'Projecting…',
        occt<NurbsCurve[]>('project', { curves: curves.map((o) => o.curve), targets: targets.map(needRef), direction: ui.viewDirection(), size: ui.modelSize() }),
      );
      if (!out.length) ui.message('The curves miss those surfaces when seen from this view.');
      ui.add(out.map((c) => curveObj(ui, c)));
    },
  },
  {
    name: 'DupEdge',
    group: 'Trim',
    help: 'Copies edges of polysurfaces and solids as curves.',
    async run(ui) {
      const { object, edges } = await ui.edges('Edges to copy (click them, or type all; Enter when done)');
      const all = edges.length ? edges : (object.brep?.mesh.edgeIds ?? object.brep?.mesh.edges.map((_, i) => i) ?? []);
      const out = await ui.busy('Copying the edges…', occt<NurbsCurve[]>('edgeCurves', { brep: object.brep?.brep, edges: [...new Set(all)] }));
      ui.add(out.map((c) => curveObj(ui, c)));
    },
  },
  {
    name: 'DupBorder',
    group: 'Trim',
    help: 'Copies the open edges of surfaces and polysurfaces as curves.',
    async run(ui) {
      const objs = await ui.objects('Surfaces and polysurfaces', ['surface', 'brep'], { min: 1 });
      for (const o of objs) {
        const b = await ui.busy('Finding the border…', toBrep(o));
        const out = await occt<NurbsCurve[]>('borders', { brep: b.brep });
        if (!out.length) ui.message(`${kindName(o)} is closed: it has no border.`);
        ui.add(out.map((c) => curveObj(ui, c)));
      }
    },
  },
  {
    name: 'Cap',
    group: 'Trim',
    help: 'Fills the flat openings of polysurfaces, closing them into solids where it can.',
    async run(ui) {
      const objs = await ui.objects('Polysurfaces to cap', ['brep'], { min: 1 });
      for (const o of objs) {
        const out = await ui.busy('Capping…', occt<{ shapes: OcShape[]; capped: number; skipped: number }>('cap', { brep: o.brep?.brep }));
        ui.replace([o], fromCut(o, { curves: [], shapes: out.shapes }));
        ui.message(`Capped ${out.capped} opening${out.capped === 1 ? '' : 's'}${out.skipped ? `; ${out.skipped} were not flat` : ''}${out.shapes.some((s) => s.solid) ? ', making a solid' : ''}.`);
      }
    },
  },
  {
    name: 'Fillet',
    group: 'Curve',
    help: 'Rounds the corner between two curves with an arc, cutting them back (or lengthening lines) to meet it.',
    async run(ui) {
      filletRadius = await ui.number('Radius (0 for a sharp corner)', filletRadius, { min: 0 });
      const first = await ui.pickOn('First curve, clicked on the part to keep', ['curve']);
      const second = await ui.pickOn('Second curve, clicked on the part to keep', ['curve']);
      if (!first || !second) return;
      if (first.object.id === second.object.id) throw new Error('Pick two different curves.');
      const out = curveFillet(first.object.curve as NurbsCurve, first.point, second.object.curve as NurbsCurve, second.point, filletRadius);
      ui.replace([first.object, second.object], [{ ...first.object, curve: out.a }, ...(out.arc ? [curveObj(ui, out.arc)] : []), { ...second.object, curve: out.b }]);
    },
  },
];

export const COMMAND_BY_NAME: ReadonlyMap<string, Command> = new Map(COMMANDS.flatMap((c) => [[c.name.toLowerCase(), c] as const, ...(c.aliases ?? []).map((a) => [a.toLowerCase(), c] as const)]));

export function findCommands(text: string, limit = 8): Command[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const exact = COMMAND_BY_NAME.get(q);
  const starts = COMMANDS.filter((c) => c !== exact && (c.name.toLowerCase().startsWith(q) || (c.aliases ?? []).some((a) => a.toLowerCase().startsWith(q))));
  const has = COMMANDS.filter((c) => c !== exact && !starts.includes(c) && c.name.toLowerCase().includes(q));
  return [...(exact ? [exact] : []), ...starts, ...has].slice(0, limit);
}
