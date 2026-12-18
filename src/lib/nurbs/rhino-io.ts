/**
 * Rhino .3dm reading and writing with rhino3dm (McNeel's openNURBS for the web): curves,
 * surfaces, polysurfaces and extrusions (as their faces), meshes and points, with layers,
 * names and colours.  Kept apart from the worker so it can be tested in Node.
 */
export interface RhinoItem {
  readonly kind: 'curve' | 'surface' | 'mesh' | 'point';
  readonly name: string;
  readonly layer: string;
  readonly colour: string | null;
  readonly curve?: { degree: number; knots: number[]; points: [number, number, number][]; weights: number[] };
  readonly surface?: { degreeU: number; degreeV: number; knotsU: number[]; knotsV: number[]; points: [number, number, number][][]; weights: number[][] };
  readonly mesh?: { vertices: number[]; faces: number[] };
  readonly point?: [number, number, number];
}

export interface RhinoLayer {
  readonly name: string;
  readonly colour: string;
}

// biome-ignore lint/suspicious/noExplicitAny: rhino3dm's bindings change shape between releases; they are read defensively.
export type Any = any;

/** A list or a value, whether the binding offers it as a method or as a property. */
const prop = (o: Any, name: string): Any => (typeof o?.[name] === 'function' ? o[name]() : o?.[name]);

/** A point as rhino3dm gives it: [x, y, z] or { X, Y, Z }. */
const xyz = (p: Any): [number, number, number] => (Array.isArray(p) ? [Number(p[0]), Number(p[1]), Number(p[2])] : [Number(p?.X ?? p?.x), Number(p?.Y ?? p?.y), Number(p?.Z ?? p?.z)]);

/** Everything in one of a file's tables, whether it is read by index or iterated (rhino3dm 9). */
function each(table: Any): Any[] {
  if (!table) return [];
  if (typeof table.get === 'function' && typeof table.count === 'number') return Array.from({ length: table.count }, (_, i) => table.get(i));
  if (typeof table[Symbol.iterator] === 'function') return [...table];
  if (typeof table.iterator === 'function') {
    const it = table.iterator();
    if (typeof it?.[Symbol.iterator] === 'function') return [...it];
  }
  return [];
}

const hex = (c: Any): string | null => {
  if (!c || typeof c.r !== 'number') return null;
  return `#${[c.r, c.g, c.b].map((v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
};

function readCurve(c: Any): RhinoItem['curve'] {
  const pts = prop(c, 'points');
  const kn = prop(c, 'knots');
  const n = pts.count as number;
  const points: [number, number, number][] = [];
  const weights: number[] = [];
  for (let i = 0; i < n; i++) {
    const got = pts.getPoint(i);
    points.push(xyz(Array.isArray(got) && typeof got[0] === 'boolean' ? got[1] : got));
    weights.push(pts.getWeight(i) as number);
  }
  const inner: number[] = [];
  for (let i = 0; i < kn.count; i++) inner.push(kn.get(i));
  // openNURBS leaves out the first and last knot.
  const knots = [inner[0] as number, ...inner, inner[inner.length - 1] as number];
  return { degree: prop(c, 'degree') as number, knots, points, weights };
}

function readSurface(s: Any): RhinoItem['surface'] {
  const pts = prop(s, 'points');
  const nu = pts.countU as number;
  const nv = pts.countV as number;
  const points: [number, number, number][][] = [];
  const weights: number[][] = [];
  for (let i = 0; i < nu; i++) {
    const row: [number, number, number][] = [];
    const wrow: number[] = [];
    for (let j = 0; j < nv; j++) {
      const got = pts.getPoint(i, j);
      row.push(xyz(Array.isArray(got) && typeof got[0] === 'boolean' ? got[1] : got));
      wrow.push(pts.getWeight(i, j) as number);
    }
    points.push(row);
    weights.push(wrow);
  }
  const knots = (list: Any) => {
    const inner: number[] = [];
    for (let i = 0; i < list.count; i++) inner.push(list.get(i));
    return [inner[0] as number, ...inner, inner[inner.length - 1] as number];
  };
  return { degreeU: s.degree(0), degreeV: s.degree(1), knotsU: knots(prop(s, 'knotsU')), knotsV: knots(prop(s, 'knotsV')), points, weights };
}

function readMesh(m: Any): RhinoItem['mesh'] {
  const vs = prop(m, 'vertices');
  const fs = prop(m, 'faces');
  const vertices: number[] = [];
  for (let i = 0; i < vs.count; i++) {
    vertices.push(...xyz(vs.get(i)));
  }
  const faces: number[] = [];
  for (let i = 0; i < fs.count; i++) {
    // A face is [a, b, c, d] or { A, B, C, D }; a triangle repeats its last corner.
    const g = fs.get(i);
    const f = (Array.isArray(g) ? g : [g?.A, g?.B, g?.C, g?.D]).map(Number);
    faces.push(f[0] as number, f[1] as number, f[2] as number);
    if (Number.isFinite(f[3]) && f[3] !== f[2]) faces.push(f[0] as number, f[2] as number, f[3] as number);
  }
  return { vertices, faces };
}

export function read3dmWith(r: Any, bytes: ArrayBuffer | Uint8Array): { items: RhinoItem[]; layers: RhinoLayer[] } {
  const doc = r.File3dm.fromByteArray(new Uint8Array(bytes));
  if (!doc) throw new Error('That is not a Rhino .3dm file this reader understands.');
  const layerTable = prop(doc, 'layers');
  const layers: RhinoLayer[] = each(layerTable).map((l: Any, i: number) => ({ name: prop(l, 'name') || `Layer ${i + 1}`, colour: hex(prop(l, 'color')) ?? '#000000' }));
  const items: RhinoItem[] = [];
  for (const o of each(prop(doc, 'objects'))) {
    const g = prop(o, 'geometry');
    const a = prop(o, 'attributes');
    const layer = layers[a?.layerIndex ?? 0]?.name ?? 'Default';
    const name = a?.name || '';
    const colour = a?.colorSource === r.ObjectColorSource?.ColorFromObject ? hex(a?.objectColor) : null;
    const base = { name, layer, colour };
    const type = g?.constructor?.name ?? '';
    try {
      if (/Curve$/.test(type)) items.push({ ...base, kind: 'curve', curve: readCurve(type === 'NurbsCurve' ? g : g.toNurbsCurve()) });
      else if (type === 'NurbsSurface' || type === 'PlaneSurface' || type === 'RevSurface' || type === 'SumSurface')
        items.push({ ...base, kind: 'surface', surface: readSurface(type === 'NurbsSurface' ? g : g.toNurbsSurface()) });
      else if (type === 'Brep' || type === 'Extrusion') {
        const brep = type === 'Extrusion' ? g.toBrep(true) : g;
        each(prop(brep, 'faces')).forEach((face: Any, f: number) => {
          items.push({ ...base, name: name || `${type} face ${f + 1}`, kind: 'surface', surface: readSurface(face.toNurbsSurface()) });
        });
      } else if (type === 'Mesh') items.push({ ...base, kind: 'mesh', mesh: readMesh(g) });
      else if (type === 'Point') {
        items.push({ ...base, kind: 'point', point: xyz(prop(g, 'location')) });
      }
    } catch {
      // Something this reader cannot turn into NURBS is left out.
    }
  }
  return { items, layers };
}

export function write3dmWith(r: Any, items: readonly RhinoItem[], layers: readonly RhinoLayer[]): ArrayBuffer {
  const doc = new r.File3dm();
  const settings = prop(doc, 'settings');
  if (settings && r.UnitSystem) settings.modelUnitSystem = r.UnitSystem.Millimeters;
  const layerTable = prop(doc, 'layers');
  const index = new Map<string, number>();
  for (const l of layers) {
    const layer = new r.Layer();
    layer.name = l.name;
    const c = Number.parseInt(l.colour.slice(1), 16);
    layer.color = { r: (c >> 16) & 255, g: (c >> 8) & 255, b: c & 255, a: 255 };
    const added = layerTable.add(layer);
    // rhino3dm 9 gives nothing back from add; the new layer is the last one.
    index.set(l.name, typeof added === 'number' && added >= 0 ? added : (layerTable.count as number) - 1);
  }
  const objects = prop(doc, 'objects');
  for (const it of items) {
    const attr = new r.ObjectAttributes();
    attr.layerIndex = index.get(it.layer) ?? 0;
    if (it.name) attr.name = it.name;
    if (it.curve) {
      const c = it.curve;
      const rational = c.weights.some((w) => Math.abs(w - 1) > 1e-12);
      const nc = new r.NurbsCurve(3, rational, c.degree + 1, c.points.length);
      const pts = prop(nc, 'points');
      // setPoint takes the weighted (homogeneous) point: x·w, y·w, z·w and w.
      c.points.forEach((p, i) => {
        const w = c.weights[i] ?? 1;
        pts.setPoint(i, p[0] * w, p[1] * w, p[2] * w, w);
      });
      const kn = prop(nc, 'knots');
      c.knots.slice(1, -1).forEach((k, i) => {
        kn.set(i, k);
      });
      objects.addCurve(nc, attr);
    } else if (it.surface) {
      const s = it.surface;
      const nu = s.points.length;
      const nv = (s.points[0] as unknown[]).length;
      const rational = s.weights.flat().some((w) => Math.abs(w - 1) > 1e-12);
      const ns = r.NurbsSurface.create(3, rational, s.degreeU + 1, s.degreeV + 1, nu, nv);
      const pts = prop(ns, 'points');
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const p = (s.points[i] as readonly (readonly number[])[])[j] as readonly number[];
          const w = (s.weights[i] as readonly number[])[j] ?? 1;
          pts.setPoint(i, j, (p[0] as number) * w, (p[1] as number) * w, (p[2] as number) * w, w);
        }
      const ku = prop(ns, 'knotsU');
      const kv = prop(ns, 'knotsV');
      s.knotsU.slice(1, -1).forEach((k, i) => {
        ku.set(i, k);
      });
      s.knotsV.slice(1, -1).forEach((k, i) => {
        kv.set(i, k);
      });
      objects.addSurface(ns, attr);
    } else if (it.mesh) {
      const m = new r.Mesh();
      const vs = prop(m, 'vertices');
      const fs = prop(m, 'faces');
      for (let i = 0; i < it.mesh.vertices.length; i += 3) vs.add(it.mesh.vertices[i], it.mesh.vertices[i + 1], it.mesh.vertices[i + 2]);
      for (let i = 0; i < it.mesh.faces.length; i += 3) fs.addFace(it.mesh.faces[i], it.mesh.faces[i + 1], it.mesh.faces[i + 2]);
      m.normals?.computeNormals?.();
      objects.addMesh(m, attr);
    } else if (it.point) {
      const [x, y, z] = it.point;
      try {
        objects.add(new r.Point({ X: x, Y: y, Z: z }), attr);
      } catch {
        objects.addPoint(x, y, z);
      }
    }
  }
  const bytes = doc.toByteArray() as Uint8Array;
  return bytes.slice().buffer;
}
