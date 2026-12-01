/** Sketch-and-extrude CAD: draw rectangles, circles, slots and polygons on a plate, extrude or cut them, and export STL or an OpenSCAD script for printing. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type * as ThreeNS from 'three';
import { useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';
import { createViewport, toStl, type Viewport } from './_three';

export type FShape = 'rect' | 'circle' | 'slot' | 'polygon';
export interface Feature {
  id: string;
  shape: FShape;
  x: number;
  y: number;
  /** rect/slot: width and height; circle: diameter; polygon: radius and sides. */
  a: number;
  b: number;
  round: number;
  op: 'add' | 'cut';
  /** Bottom of the feature and its height, in mm. A cut "through" runs the full height. */
  z: number;
  height: number;
}

const f = (shape: FShape, x: number, y: number, a: number, b: number, op: 'add' | 'cut', z: number, height: number, round = 0): Feature => ({
  id: `f${Math.random().toString(36).slice(2, 8)}`,
  shape,
  x,
  y,
  a,
  b,
  round,
  op,
  z,
  height,
});

const STARTER: Feature[] = [
  f('rect', 0, 0, 80, 50, 'add', 0, 6, 4),
  f('rect', -20, 0, 24, 30, 'add', 6, 14, 2),
  f('circle', 22, 10, 12, 12, 'cut', 0, 6),
  f('circle', 22, -10, 12, 12, 'cut', 0, 6),
  f('slot', -20, 0, 8, 22, 'cut', 10, 10),
];

type Jscad = typeof import('@jscad/modeling');

export function profile(m: Jscad, ft: Feature) {
  const { primitives, transforms } = m;
  const c: [number, number] = [ft.x, ft.y];
  switch (ft.shape) {
    case 'circle':
      return primitives.circle({ radius: Math.max(0.05, ft.a / 2), center: c, segments: 72 });
    case 'polygon':
      return primitives.circle({ radius: Math.max(0.05, ft.a / 2), center: c, segments: Math.max(3, Math.round(ft.b)) });
    case 'slot': {
      const w = Math.max(0.1, Math.min(ft.a, ft.b));
      const h = Math.max(ft.a, ft.b);
      const s = primitives.roundedRectangle({ size: [w, h], roundRadius: w / 2 - 0.01, segments: 48, center: [0, 0] });
      return transforms.translate([ft.x, ft.y, 0], ft.a > ft.b ? transforms.rotateZ(Math.PI / 2, s) : s);
    }
    default:
      return ft.round > 0
        ? primitives.roundedRectangle({ size: [Math.max(0.1, ft.a), Math.max(0.1, ft.b)], roundRadius: Math.min(ft.round, Math.min(ft.a, ft.b) / 2 - 0.01), segments: 32, center: c })
        : primitives.rectangle({ size: [Math.max(0.1, ft.a), Math.max(0.1, ft.b)], center: c });
  }
}

export function buildSolid(m: Jscad, features: Feature[]) {
  const { extrusions, booleans, transforms } = m;
  const solid = (ft: Feature) => transforms.translate([0, 0, ft.z], extrusions.extrudeLinear({ height: Math.max(0.05, ft.height) }, profile(m, ft)));
  const adds = features.filter((x) => x.op === 'add').map(solid);
  if (!adds.length) return null;
  let body = adds.length > 1 ? booleans.union(...adds) : (adds[0] as ReturnType<typeof solid>);
  const cuts = features.filter((x) => x.op === 'cut').map((x) => transforms.translate([0, 0, -0.01], solid({ ...x, height: x.height + 0.02 })));
  if (cuts.length) body = booleans.subtract(body, ...cuts);
  return body;
}

export function toOpenScad(features: Feature[]): string {
  const shape = (ft: Feature): string => {
    const at = `translate([${ft.x}, ${ft.y}, ${ft.op === 'cut' ? ft.z - 0.01 : ft.z}])`;
    const h = ft.op === 'cut' ? ft.height + 0.02 : ft.height;
    switch (ft.shape) {
      case 'circle':
        return `${at} cylinder(h = ${h}, d = ${ft.a}, $fn = 72);`;
      case 'polygon':
        return `${at} cylinder(h = ${h}, d = ${ft.a}, $fn = ${Math.max(3, Math.round(ft.b))});`;
      case 'slot': {
        const w = Math.min(ft.a, ft.b);
        const l = Math.max(ft.a, ft.b) - w;
        return `${at} rotate([0, 0, ${ft.a > ft.b ? 90 : 0}]) hull() { translate([0, ${-l / 2}, 0]) cylinder(h = ${h}, d = ${w}, $fn = 48); translate([0, ${l / 2}, 0]) cylinder(h = ${h}, d = ${w}, $fn = 48); }`;
      }
      default:
        return ft.round > 0
          ? `${at} linear_extrude(${h}) offset(r = ${ft.round}, $fn = 32) square([${ft.a - 2 * ft.round}, ${ft.b - 2 * ft.round}], center = true);`
          : `${at} translate([${-ft.a / 2}, ${-ft.b / 2}, 0]) cube([${ft.a}, ${ft.b}, ${h}]);`;
    }
  };
  const adds = features.filter((x) => x.op === 'add').map((x) => `    ${shape(x)}`);
  const cuts = features.filter((x) => x.op === 'cut').map((x) => `  ${shape(x)}`);
  return `// Made with Benchtop's Sketch & Extrude (units: mm)\ndifference() {\n  union() {\n${adds.join('\n')}\n  }\n${cuts.join('\n')}\n}\n`;
}

function SketchCad() {
  const [features, setFeatures, ready] = useDocument<Feature[]>(
    'sketch-cad',
    () => STARTER,
    (v) => (Array.isArray(v) ? (v as Feature[]) : null),
  );
  const [selected, setSelected] = useState('');
  const [place, setPlace] = useState<FShape>('circle');
  const [jscad, setJscad] = useState<Jscad | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<Viewport | null>(null);
  const meshRef = useRef<ThreeNS.Mesh | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void import('@jscad/modeling').then((m) => setJscad((m as unknown as { default?: Jscad }).default ?? (m as unknown as Jscad)));
  }, []);
  const solid = useMemo(() => {
    if (!jscad) return null;
    try {
      setError('');
      return buildSolid(jscad, features);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [jscad, features]);
  // The 3D view is made once the saved sketch has loaded and its box is on the page.
  useEffect(() => {
    const element = host.current;
    if (!ready || !element) return;
    let live = true;
    void createViewport(element, { height: 380, grid: 20, camera: [90, 90, 120] }).then((v) => {
      if (!v || !live) return v?.dispose();
      v.scene.children.find((c) => c.type === 'GridHelper')?.scale.setScalar(10);
      view.current = v;
      setTick((n) => n + 1);
    });
    return () => {
      live = false;
      view.current?.dispose();
      view.current = null;
    };
  }, [ready]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const v = view.current;
    if (!v || !jscad) return;
    meshRef.current?.removeFromParent();
    meshRef.current?.geometry.dispose();
    if (!solid) return;
    const positions: number[] = [];
    for (const poly of jscad.geometries.geom3.toPolygons(solid)) {
      const vs = poly.vertices;
      for (let i = 1; i + 1 < vs.length; i++) for (const p of [vs[0], vs[i], vs[i + 1]]) positions.push((p as number[])[0] as number, (p as number[])[2] as number, -((p as number[])[1] as number));
    }
    const g = new v.THREE.BufferGeometry();
    g.setAttribute('position', new v.THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    const mesh = new v.THREE.Mesh(g, new v.THREE.MeshStandardMaterial({ color: '#f0883e', roughness: 0.6, flatShading: true }));
    v.scene.add(mesh);
    meshRef.current = mesh;
  }, [solid, tick]);

  if (!ready) return <p class="ws-muted">Opening…</p>;
  const ft = features.find((x) => x.id === selected);
  const set = (patch: Partial<Feature>) => setFeatures(features.map((x) => (x.id === selected ? { ...x, ...patch } : x)));
  const span = 140;
  const exportStl = () => {
    const v = view.current;
    const mesh = meshRef.current;
    if (!v || !mesh) return;
    // Back to Z-up millimetres for slicers.
    const copy = mesh.clone();
    copy.rotation.x = Math.PI / 2;
    const holder = new v.THREE.Group();
    holder.add(copy);
    void saveFile('part.stl', toStl(v.THREE, holder), 'model/stl');
  };
  return (
    <section class="ws-main" data-testid="sketch-cad">
      <div class="ws-toolbar">
        <Segmented
          value={place}
          onChange={setPlace}
          label="Shape to add"
          choices={[
            { value: 'rect', label: 'Rectangle' },
            { value: 'circle', label: 'Circle' },
            { value: 'slot', label: 'Slot' },
            { value: 'polygon', label: 'Polygon' },
          ]}
        />
        <span class="grow ws-muted">Click the sketch to add the shape; click a shape to edit it.</span>
        <button type="button" class="button button-small" data-testid="sc-stl" disabled={!solid} onClick={exportStl}>
          STL
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('part.scad', toOpenScad(features), 'text/plain')}>
          OpenSCAD
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('part.json', JSON.stringify(features, null, 2), 'application/json')}>
          Save
        </button>
      </div>
      {error && <p class="tool-note is-warning">{error}</p>}
      <div class="ws-grid2">
        <svg
          viewBox={`${-span / 2} ${-span / 2} ${span} ${span}`}
          class="scad-sketch"
          data-testid="scad-sketch"
          onClick={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const x = Math.round((((e.clientX - r.left) / r.width) * span - span / 2) * 2) / 2;
            const y = -Math.round((((e.clientY - r.top) / r.height) * span - span / 2) * 2) / 2;
            const hit = [...features].reverse().find((q) => Math.abs(q.x - x) <= Math.max(q.a, q.b) / 2 && Math.abs(q.y - y) <= (q.shape === 'rect' || q.shape === 'slot' ? q.b : q.a) / 2);
            if (hit && (e.target as Element).tagName !== 'svg') return setSelected(hit.id);
            const top = Math.max(0, ...features.filter((q) => q.op === 'add').map((q) => q.z + q.height));
            const n =
              place === 'rect'
                ? f('rect', x, y, 20, 14, 'add', top, 5)
                : place === 'circle'
                  ? f('circle', x, y, 6, 6, 'cut', 0, top || 5)
                  : place === 'slot'
                    ? f('slot', x, y, 6, 16, 'cut', 0, top || 5)
                    : f('polygon', x, y, 12, 6, 'cut', Math.max(0, top - 3), 3);
            setFeatures([...features, n]);
            setSelected(n.id);
          }}
        >
          <title>Sketch of the part, seen from above</title>
          <rect x={-span / 2} y={-span / 2} width={span} height={span} fill="#fff" />
          {Array.from({ length: 15 }, (_, i) => (
            <g key={i} stroke="#eaeef2" stroke-width="0.3">
              <line x1={-70 + i * 10} x2={-70 + i * 10} y1={-70} y2={70} />
              <line y1={-70 + i * 10} y2={-70 + i * 10} x1={-70} x2={70} />
            </g>
          ))}
          {features.map((q) => {
            const stroke = q.id === selected ? '#0969da' : q.op === 'cut' ? '#cf222e' : '#1f2328';
            const fill = q.op === 'cut' ? 'rgba(207,34,46,0.12)' : 'rgba(240,136,62,0.25)';
            const common = { stroke, fill, 'stroke-width': q.id === selected ? 0.9 : 0.5 } as const;
            if (q.shape === 'circle' || q.shape === 'polygon') {
              if (q.shape === 'circle') return <circle key={q.id} cx={q.x} cy={-q.y} r={q.a / 2} {...common} />;
              const n = Math.max(3, Math.round(q.b));
              return (
                <polygon
                  key={q.id}
                  points={Array.from({ length: n }, (_, k) => `${q.x + (q.a / 2) * Math.cos((2 * Math.PI * k) / n)},${-q.y - (q.a / 2) * Math.sin((2 * Math.PI * k) / n)}`).join(' ')}
                  {...common}
                />
              );
            }
            const r = q.shape === 'slot' ? Math.min(q.a, q.b) / 2 : q.round;
            return <rect key={q.id} x={q.x - q.a / 2} y={-q.y - q.b / 2} width={q.a} height={q.b} rx={r} {...common} />;
          })}
        </svg>
        <div ref={host} class="p3-view" style={{ minHeight: '380px' }} />
      </div>
      {ft && (
        <div class="ws-toolbar">
          <select value={ft.op} aria-label="Operation" onChange={(e) => set({ op: e.currentTarget.value as Feature['op'] })}>
            <option value="add">Extrude (add)</option>
            <option value="cut">Cut</option>
          </select>
          {(
            [
              ['x', 'x'],
              ['y', 'y'],
              ['a', ft.shape === 'circle' || ft.shape === 'polygon' ? 'diameter' : 'width'],
              ['b', ft.shape === 'polygon' ? 'sides' : ft.shape === 'circle' ? '' : 'length'],
              ['round', ft.shape === 'rect' ? 'corner r' : ''],
              ['z', 'from z'],
              ['height', 'height'],
            ] as const
          )
            .filter(([, label]) => label)
            .map(([k, label]) => (
              <label key={k} class="ws-toolbar">
                {label}
                <input class="mono" type="number" step="0.5" value={ft[k]} style={{ width: '5em' }} onInput={(e) => set({ [k]: Number(e.currentTarget.value) })} />
              </label>
            ))}
          mm
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => {
              setFeatures(features.filter((x) => x.id !== ft.id));
              setSelected('');
            }}
          >
            Remove
          </button>
        </div>
      )}
      <p class="ws-muted">Every shape is extruded straight up from its "from z". Cuts remove material wherever they overlap the added shapes. Units are millimetres, as slicers expect.</p>
    </section>
  );
}

export default defineWorkspaceTool(SketchCad);
