/** Floor planner: draw walls, add doors, windows and furniture on a metric grid, read room areas, and walk round it in 3D. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type * as ThreeNS from 'three';
import { useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';
import { createViewport, type Viewport } from './_three';

type Pt = [number, number];
export interface Opening {
  wall: number;
  /** Distance of the opening's centre along the wall, in metres. */
  at: number;
  width: number;
  kind: 'door' | 'window';
}
export interface Item {
  name: string;
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  angle: number;
}
export interface Plan {
  walls: [Pt, Pt][];
  openings: Opening[];
  items: Item[];
  height: number;
  thickness: number;
}

const SCALE = 40; // px per metre
const STARTER: Plan = {
  walls: [
    [
      [1, 1],
      [11, 1],
    ],
    [
      [11, 1],
      [11, 8],
    ],
    [
      [11, 8],
      [1, 8],
    ],
    [
      [1, 8],
      [1, 1],
    ],
    [
      [6, 1],
      [6, 5],
    ],
  ],
  openings: [
    { wall: 2, at: 2.5, width: 1.8, kind: 'door' },
    { wall: 0, at: 2.5, width: 2, kind: 'window' },
    { wall: 1, at: 3.5, width: 2.5, kind: 'window' },
    { wall: 4, at: 3.2, width: 1, kind: 'door' },
  ],
  items: [
    { name: 'Display case', x: 3, y: 3.5, w: 2, d: 0.8, h: 1.1, angle: 0 },
    { name: 'Plinth', x: 8.5, y: 4, w: 1, d: 1, h: 0.9, angle: 0 },
    { name: 'Bench', x: 8.5, y: 6.8, w: 1.8, d: 0.5, h: 0.45, angle: 0 },
  ],
  height: 3,
  thickness: 0.2,
};

const FURNITURE: readonly [string, number, number, number][] = [
  ['Display case', 2, 0.8, 1.1],
  ['Plinth', 1, 1, 0.9],
  ['Bench', 1.8, 0.5, 0.45],
  ['Table', 1.6, 0.9, 0.75],
  ['Desk', 1.4, 0.7, 0.75],
  ['Chair', 0.5, 0.5, 0.9],
  ['Sofa', 2, 0.9, 0.8],
  ['Bed', 2, 1.6, 0.5],
  ['Wardrobe', 1.2, 0.6, 2],
  ['Kiosk', 0.6, 0.6, 1.5],
];

const len = (w: [Pt, Pt]): number => Math.hypot(w[1][0] - w[0][0], w[1][1] - w[0][1]);
const snap = (v: number, step: number): number => Math.round(v / step) * step;
const same = (a: Pt, b: Pt): boolean => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

/** Closed loops of walls and their floor areas (shoelace formula). */
export function rooms(walls: [Pt, Pt][]): { area: number; centre: Pt; points: Pt[] }[] {
  const out: { area: number; centre: Pt; points: Pt[] }[] = [];
  const used = new Set<number>();
  for (let start = 0; start < walls.length; start++) {
    if (used.has(start)) continue;
    const chain = [start];
    let end = (walls[start] as [Pt, Pt])[1];
    const first = (walls[start] as [Pt, Pt])[0];
    let closed = false;
    for (let guard = 0; guard < walls.length; guard++) {
      const next = walls.findIndex((w, i) => !chain.includes(i) && !used.has(i) && same(w[0], end));
      if (next < 0) break;
      chain.push(next);
      end = (walls[next] as [Pt, Pt])[1];
      if (same(end, first)) {
        closed = true;
        break;
      }
    }
    if (!closed || chain.length < 3) continue;
    for (const i of chain) used.add(i);
    const pts = chain.map((i) => (walls[i] as [Pt, Pt])[0]);
    let a = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i] as Pt;
      const [x2, y2] = pts[(i + 1) % pts.length] as Pt;
      const cross = x1 * y2 - x2 * y1;
      a += cross;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    }
    out.push({ area: Math.abs(a / 2), centre: [cx / (3 * a), cy / (3 * a)], points: pts });
  }
  return out;
}

function build3d(v: Viewport, plan: Plan, root: ThreeNS.Group): void {
  const { THREE } = v;
  root.clear();
  const wallMat = new THREE.MeshStandardMaterial({ color: '#e6e1d6', roughness: 0.9 });
  const glass = new THREE.MeshStandardMaterial({ color: '#9ecbff', transparent: true, opacity: 0.35, roughness: 0.05 });
  const H = plan.height;
  const T = plan.thickness;
  const box = (x0: number, x1: number, y0: number, y1: number, wall: [Pt, Pt], mat: ThreeNS.Material) => {
    const L = len(wall);
    if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return;
    const dx = (wall[1][0] - wall[0][0]) / L;
    const dy = (wall[1][1] - wall[0][1]) / L;
    const mid = (x0 + x1) / 2;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, T), mat);
    mesh.position.set(wall[0][0] + dx * mid, (y0 + y1) / 2, wall[0][1] + dy * mid);
    mesh.rotation.y = -Math.atan2(dy, dx);
    root.add(mesh);
  };
  plan.walls.forEach((w, i) => {
    const L = len(w);
    const holes = plan.openings.filter((o) => o.wall === i).sort((a, b) => a.at - b.at);
    let x = 0;
    for (const o of holes) {
      const a = Math.max(0, o.at - o.width / 2);
      const b = Math.min(L, o.at + o.width / 2);
      box(x, a, 0, H, w, wallMat);
      if (o.kind === 'door') box(a, b, 2.1, H, w, wallMat);
      else {
        box(a, b, 0, 0.9, w, wallMat);
        box(a, b, 2.1, H, w, wallMat);
        box(a, b, 0.9, 2.1, w, glass);
      }
      x = b;
    }
    box(x, L, 0, H, w, wallMat);
  });
  const xs = plan.walls.flatMap((w) => [w[0][0], w[1][0]]);
  const ys = plan.walls.flatMap((w) => [w[0][1], w[1][1]]);
  if (xs.length) {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1),
      new THREE.MeshStandardMaterial({ color: '#b08d5f', roughness: 0.8 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((Math.max(...xs) + Math.min(...xs)) / 2, 0, (Math.max(...ys) + Math.min(...ys)) / 2);
    root.add(floor);
  }
  for (const it of plan.items) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(it.w, it.h, it.d), new THREE.MeshStandardMaterial({ color: '#57606a', roughness: 0.6 }));
    m.position.set(it.x, it.h / 2, it.y);
    m.rotation.y = (-it.angle * Math.PI) / 180;
    root.add(m);
  }
}

type Tool = 'wall' | 'door' | 'window' | 'item' | 'select';

function FloorPlanner() {
  const [plan, setPlan, ready] = useDocument<Plan>(
    'floor-planner',
    () => STARTER,
    (v) => (v && Array.isArray((v as Plan).walls) ? (v as Plan) : null),
  );
  const [tool, setTool] = useState<Tool>('wall');
  const [chainStart, setChainStart] = useState<Pt | null>(null);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [furniture, setFurniture] = useState(0);
  const [selected, setSelected] = useState<{ kind: 'wall' | 'item' | 'opening'; index: number } | null>(null);
  const [show3d, setShow3d] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<Viewport | null>(null);
  const root = useRef<ThreeNS.Group | null>(null);
  const areas = useMemo(() => rooms(plan.walls), [plan.walls]);

  useEffect(() => {
    const element = host.current;
    if (!show3d || !element) return;
    let live = true;
    void createViewport(element, { height: 420, background: '#cfd8e3', camera: [6, 12, 18] }).then((v) => {
      if (!v || !live) return v?.dispose();
      view.current = v;
      const g = new v.THREE.Group();
      v.scene.add(g);
      root.current = g;
      const xs = plan.walls.flatMap((w) => [w[0][0], w[1][0]]);
      const ys = plan.walls.flatMap((w) => [w[0][1], w[1][1]]);
      if (xs.length) v.controls.target.set((Math.max(...xs) + Math.min(...xs)) / 2, 0, (Math.max(...ys) + Math.min(...ys)) / 2);
      build3d(v, plan, g);
    });
    return () => {
      live = false;
      view.current?.dispose();
      view.current = null;
    };
  }, [show3d]);
  useEffect(() => {
    if (view.current && root.current) build3d(view.current, plan, root.current);
  }, [plan]);

  if (!ready) return <p class="ws-muted">Opening…</p>;
  const xs = plan.walls.flatMap((w) => [w[0][0], w[1][0]]).concat(plan.items.map((i) => i.x + 2));
  const ys = plan.walls.flatMap((w) => [w[0][1], w[1][1]]).concat(plan.items.map((i) => i.y + 2));
  const W = Math.max(16, ...xs) + 2;
  const H = Math.max(10, ...ys) + 2;
  const toPlan = (e: MouseEvent): Pt => {
    const r = (svg.current as SVGSVGElement).getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const nearestWall = (p: Pt): { wall: number; at: number; dist: number } | null => {
    let best: { wall: number; at: number; dist: number } | null = null;
    plan.walls.forEach((w, i) => {
      const L = len(w);
      const ux = (w[1][0] - w[0][0]) / L;
      const uy = (w[1][1] - w[0][1]) / L;
      const t = Math.max(0, Math.min(L, (p[0] - w[0][0]) * ux + (p[1] - w[0][1]) * uy));
      const d = Math.hypot(w[0][0] + ux * t - p[0], w[0][1] + uy * t - p[1]);
      if (!best || d < best.dist) best = { wall: i, at: t, dist: d };
    });
    return best;
  };
  const click = (e: MouseEvent) => {
    const raw = toPlan(e);
    const p: Pt = [snap(raw[0], 0.25), snap(raw[1], 0.25)];
    if (tool === 'wall') {
      if (chainStart && !same(chainStart, p)) setPlan({ ...plan, walls: [...plan.walls, [chainStart, p]] });
      setChainStart(p);
    } else if (tool === 'door' || tool === 'window') {
      const n = nearestWall(raw);
      if (n && n.dist < 0.6) setPlan({ ...plan, openings: [...plan.openings, { wall: n.wall, at: snap(n.at, 0.05), width: tool === 'door' ? 0.9 : 1.5, kind: tool }] });
    } else if (tool === 'item') {
      const [name, w, d, h] = FURNITURE[furniture] ?? FURNITURE[0];
      setPlan({ ...plan, items: [...plan.items, { name, x: p[0], y: p[1], w, d, h, angle: 0 }] });
    } else {
      const item = plan.items.findIndex((it) => Math.abs(it.x - raw[0]) < it.w / 2 + 0.1 && Math.abs(it.y - raw[1]) < it.d / 2 + 0.1);
      if (item >= 0) return setSelected({ kind: 'item', index: item });
      const n = nearestWall(raw);
      if (n && n.dist < 0.4) {
        const opening = plan.openings.findIndex((o) => o.wall === n.wall && Math.abs(o.at - n.at) < o.width / 2);
        return setSelected(opening >= 0 ? { kind: 'opening', index: opening } : { kind: 'wall', index: n.wall });
      }
      setSelected(null);
    }
  };
  const removeSelected = () => {
    if (!selected) return;
    if (selected.kind === 'item') setPlan({ ...plan, items: plan.items.filter((_, i) => i !== selected.index) });
    if (selected.kind === 'opening') setPlan({ ...plan, openings: plan.openings.filter((_, i) => i !== selected.index) });
    if (selected.kind === 'wall')
      setPlan({
        ...plan,
        walls: plan.walls.filter((_, i) => i !== selected.index),
        openings: plan.openings.filter((o) => o.wall !== selected.index).map((o) => ({ ...o, wall: o.wall > selected.index ? o.wall - 1 : o.wall })),
      });
    setSelected(null);
  };
  const item = selected?.kind === 'item' ? plan.items[selected.index] : undefined;
  const opening = selected?.kind === 'opening' ? plan.openings[selected.index] : undefined;
  const setItem = (patch: Partial<Item>) => selected && setPlan({ ...plan, items: plan.items.map((x, i) => (i === selected.index ? { ...x, ...patch } : x)) });
  const setOpening = (patch: Partial<Opening>) => selected && setPlan({ ...plan, openings: plan.openings.map((x, i) => (i === selected.index ? { ...x, ...patch } : x)) });

  return (
    <section class="ws-main" data-testid="floor-planner">
      <div class="ws-toolbar">
        <Segmented
          value={tool}
          onChange={(t) => {
            setTool(t);
            setChainStart(null);
          }}
          label="Tool"
          choices={[
            { value: 'wall', label: 'Walls' },
            { value: 'door', label: 'Door' },
            { value: 'window', label: 'Window' },
            { value: 'item', label: 'Furniture' },
            { value: 'select', label: 'Select' },
          ]}
        />
        {tool === 'item' && (
          <select value={furniture} aria-label="Furniture" onChange={(e) => setFurniture(Number(e.currentTarget.value))}>
            {FURNITURE.map(([n], i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        )}
        {tool === 'wall' && chainStart && (
          <button type="button" class="button button-small" onClick={() => setChainStart(null)}>
            Finish walls
          </button>
        )}
        <span class="grow ws-muted" data-testid="fp-area">
          {areas.length ? areas.map((r, i) => `Room ${i + 1}: ${r.area.toFixed(1)} m²`).join(' · ') : 'Close a loop of walls to measure a room.'}
        </span>
        <label class="ws-toolbar">
          Height
          <input class="mono" type="number" step="0.1" value={plan.height} style={{ width: '4.5em' }} onInput={(e) => setPlan({ ...plan, height: Math.max(2, Number(e.currentTarget.value) || 3) })} />m
        </label>
        <button type="button" class="button button-small" data-testid="fp-3d" onClick={() => setShow3d(!show3d)}>
          {show3d ? 'Hide 3D' : 'Show 3D'}
        </button>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() => svg.current && void saveFile('floor-plan.svg', new XMLSerializer().serializeToString(svg.current), 'image/svg+xml')}
        >
          SVG
        </button>
        <button
          type="button"
          class="button button-small button-quiet"
          disabled={!show3d}
          onClick={async () => {
            if (!root.current) return;
            const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
            const glb = (await new GLTFExporter().parseAsync(root.current, { binary: true })) as ArrayBuffer;
            await saveFile('floor-plan.glb', new Uint8Array(glb), 'model/gltf-binary');
          }}
        >
          GLB
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('floor-plan.json', JSON.stringify(plan, null, 2), 'application/json')}>
          Save
        </button>
      </div>
      <div style={{ overflow: 'auto', border: '1px solid var(--border)', borderRadius: '6px' }}>
        <svg
          ref={svg}
          xmlns="http://www.w3.org/2000/svg"
          width={W * SCALE}
          height={H * SCALE}
          viewBox={`0 0 ${W} ${H}`}
          style={{ background: '#fff', cursor: 'crosshair' }}
          data-testid="fp-plan"
          onClick={click}
          onMouseMove={(e) => setCursor(toPlan(e))}
        >
          <title>Floor plan</title>
          <defs>
            <pattern id="fp-grid" width="1" height="1" patternUnits="userSpaceOnUse">
              <path d="M1 0H0V1" fill="none" stroke="#d0d7de" stroke-width="0.02" />
            </pattern>
          </defs>
          <rect width={W} height={H} fill="url(#fp-grid)" />
          {areas.map((r, i) => (
            <g key={i}>
              <polygon points={r.points.map((p) => p.join(',')).join(' ')} fill="#ddf4ff" opacity="0.6" />
              <text x={r.centre[0]} y={r.centre[1]} font-size="0.35" text-anchor="middle" fill="#0969da">
                {r.area.toFixed(1)} m²
              </text>
            </g>
          ))}
          {plan.walls.map((w, i) => (
            <g key={i}>
              <line
                x1={w[0][0]}
                y1={w[0][1]}
                x2={w[1][0]}
                y2={w[1][1]}
                stroke={selected?.kind === 'wall' && selected.index === i ? '#0969da' : '#1f2328'}
                stroke-width={plan.thickness}
                stroke-linecap="square"
              />
              <text x={(w[0][0] + w[1][0]) / 2} y={(w[0][1] + w[1][1]) / 2 - 0.2} font-size="0.25" text-anchor="middle" fill="#57606a">
                {len(w).toFixed(2)} m
              </text>
            </g>
          ))}
          {plan.openings.map((o, i) => {
            const w = plan.walls[o.wall];
            if (!w) return null;
            const L = len(w);
            const ux = (w[1][0] - w[0][0]) / L;
            const uy = (w[1][1] - w[0][1]) / L;
            const a: Pt = [w[0][0] + ux * (o.at - o.width / 2), w[0][1] + uy * (o.at - o.width / 2)];
            const b: Pt = [w[0][0] + ux * (o.at + o.width / 2), w[0][1] + uy * (o.at + o.width / 2)];
            const isSel = selected?.kind === 'opening' && selected.index === i;
            return o.kind === 'door' ? (
              <g key={i}>
                <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#fff" stroke-width={plan.thickness + 0.02} />
                <path
                  d={`M${a[0]} ${a[1]} L${a[0] - uy * o.width} ${a[1] + ux * o.width} A${o.width} ${o.width} 0 0 0 ${b[0]} ${b[1]}`}
                  fill="none"
                  stroke={isSel ? '#0969da' : '#bc4c00'}
                  stroke-width="0.04"
                />
              </g>
            ) : (
              <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={isSel ? '#0969da' : '#54aeff'} stroke-width={plan.thickness * 0.6} />
            );
          })}
          {plan.items.map((it, i) => (
            <g key={i} transform={`translate(${it.x} ${it.y}) rotate(${it.angle})`}>
              <rect x={-it.w / 2} y={-it.d / 2} width={it.w} height={it.d} fill="#eaeef2" stroke={selected?.kind === 'item' && selected.index === i ? '#0969da' : '#8c959f'} stroke-width="0.03" />
              <text y="0.1" font-size="0.22" text-anchor="middle" fill="#57606a">
                {it.name}
              </text>
            </g>
          ))}
          {tool === 'wall' && chainStart && cursor && (
            <line x1={chainStart[0]} y1={chainStart[1]} x2={snap(cursor[0], 0.25)} y2={snap(cursor[1], 0.25)} stroke="#0969da" stroke-width="0.06" stroke-dasharray="0.2 0.1" />
          )}
        </svg>
      </div>
      {selected && (
        <div class="ws-toolbar">
          {item && (
            <>
              <input value={item.name} aria-label="Name" onInput={(e) => setItem({ name: e.currentTarget.value })} />
              {(['x', 'y', 'w', 'd', 'h', 'angle'] as const).map((k) => (
                <label key={k} class="ws-toolbar">
                  {k === 'w' ? 'width' : k === 'd' ? 'depth' : k === 'h' ? 'height' : k}
                  <input class="mono" type="number" step={k === 'angle' ? 15 : 0.05} value={item[k]} style={{ width: '5em' }} onInput={(e) => setItem({ [k]: Number(e.currentTarget.value) })} />
                </label>
              ))}
            </>
          )}
          {opening && (
            <>
              <strong>{opening.kind}</strong>
              <label class="ws-toolbar">
                width
                <input class="mono" type="number" step="0.05" value={opening.width} style={{ width: '5em' }} onInput={(e) => setOpening({ width: Math.max(0.3, Number(e.currentTarget.value)) })} />
              </label>
              <label class="ws-toolbar">
                position along wall
                <input class="mono" type="number" step="0.05" value={opening.at} style={{ width: '5em' }} onInput={(e) => setOpening({ at: Number(e.currentTarget.value) })} />
              </label>
            </>
          )}
          {selected.kind === 'wall' && (
            <strong>
              Wall {selected.index + 1}: {len(plan.walls[selected.index] as [Pt, Pt]).toFixed(2)} m
            </strong>
          )}
          <button type="button" class="button button-small button-quiet" onClick={removeSelected}>
            Remove
          </button>
        </div>
      )}
      {show3d && <div ref={host} class="p3-view" data-testid="fp-view" />}
      <p class="ws-muted">
        Walls snap to 25 cm: click to start, click each corner, and press Finish (a loop that returns to its start becomes a room). Doors and windows go on the nearest wall; Select picks things to
        change or remove.
      </p>
    </section>
  );
}

export default defineWorkspaceTool(FloorPlanner);
