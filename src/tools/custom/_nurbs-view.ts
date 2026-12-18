/**
 * NURBS Studio's viewports (three.js, z up, as in Rhino): Top, Front, Right and Perspective in
 * one canvas, or one of them alone; grids on each view's construction plane; wireframe, shaded,
 * rendered, ghosted and X-ray display; picking, object snaps, a move gumball and pictures.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Vec3 } from '../../lib/nurbs/core';
import { type Look, lookOf, type ModelObject, type SnapKind, snapPointsOf } from '../../lib/nurbs/model';

export type DisplayMode = 'wireframe' | 'shaded' | 'rendered' | 'ghosted' | 'xray';
export type ViewName = 'Top' | 'Front' | 'Right' | 'Perspective';
export const VIEW_NAMES: readonly ViewName[] = ['Top', 'Front', 'Right', 'Perspective'];

export interface Snapping {
  readonly on: boolean;
  readonly kinds: ReadonlySet<SnapKind | 'near' | 'grid'>;
  readonly grid: number;
  readonly ortho: boolean;
}

export interface WorldHit {
  readonly point: Vec3;
  readonly snap: string | null;
  readonly view: number;
}

export interface Scene3D {
  update(objects: readonly ModelObject[], colours: (o: ModelObject) => string, selected: ReadonlySet<string>, mode: DisplayMode, showPoints: boolean): void;
  preview(looks: readonly Look[], colour?: string): void;
  layout(single: number | null): void;
  /** Which view a canvas point is in, or −1. */
  viewAt(x: number, y: number): number;
  pick(x: number, y: number): string | null;
  /** What was clicked and where on it: the point, and for a polysurface the face's number. */
  pickHit(x: number, y: number): { id: string; point: Vec3; view: number; face: number | null } | null;
  /** The polysurface edge drawn nearest the click (within a few pixels): its object and line. */
  pickEdge(x: number, y: number, only?: string | null): { id: string; line: number } | null;
  /** Which way a view looks (the direction Trim and Project cut along). */
  viewDirection(view: number): Vec3;
  pickBox(x0: number, y0: number, x1: number, y1: number, crossing: boolean): string[];
  world(x: number, y: number, snapping: Snapping, from: Vec3 | null): WorldHit | null;
  /** Mouse controls for the views: true when the event was used. */
  pointer(e: PointerEvent, phase: 'down' | 'move' | 'up'): boolean;
  wheel(e: WheelEvent): void;
  zoomExtents(min: Vec3, max: Vec3, view?: number): void;
  gumball(at: Vec3 | null): void;
  /** A drag on a gumball arrow: the axis picked, or null. */
  gumballAxis(x: number, y: number): number | null;
  dragAlong(axis: number, start: Vec3, x: number, y: number): Vec3 | null;
  picture(view: number, width: number, height: number): Promise<Blob>;
  render(): void;
  dispose(): void;
}

const Z_UP = new THREE.Vector3(0, 0, 1);

interface View {
  readonly name: ViewName;
  camera: THREE.OrthographicCamera | THREE.PerspectiveCamera;
  rect: { x: number; y: number; w: number; h: number };
  /** Target the camera looks at, and for orthographic views the half height shown. */
  target: THREE.Vector3;
  half: number;
}

function makeGrid(size: number, step: number, plane: 'xy' | 'xz' | 'yz'): THREE.Group {
  const g = new THREE.Group();
  const minor: number[] = [];
  const major: number[] = [];
  const n = Math.round(size / step);
  for (let i = -n; i <= n; i++) {
    const v = i * step;
    const list = i % 10 === 0 ? major : minor;
    if (i === 0) continue;
    list.push(-size, v, 0, size, v, 0, v, -size, 0, v, size, 0);
  }
  const line = (pts: number[], colour: number, opacity: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity }));
  };
  g.add(line(minor, 0x8a96a3, 0.35), line(major, 0x6b7785, 0.7));
  g.add(line([-size, 0, 0, size, 0, 0], 0xc92a2a, 0.9), line([0, -size, 0, 0, size, 0], 0x2f9e44, 0.9));
  if (plane === 'xz') g.rotation.x = Math.PI / 2;
  if (plane === 'yz') {
    g.rotation.y = Math.PI / 2;
    g.rotation.z = Math.PI / 2;
  }
  return g;
}

export function createScene(canvas: HTMLCanvasElement, dark: boolean): Scene3D {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setScissorTest(true);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-30, -50, 80);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x667788, 1.3);
  hemi.position.set(0, 0, 1);
  const headlight = new THREE.DirectionalLight(0xffffff, 0.9);
  scene.add(sun, hemi);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.22 }));
  ground.receiveShadow = true;
  ground.visible = false;
  scene.add(ground);
  const grids = [makeGrid(100, 1, 'xy'), makeGrid(100, 1, 'xz'), makeGrid(100, 1, 'yz')];
  grids.forEach((g, i) => {
    g.traverse((o) => o.layers.set(i + 1));
    scene.add(g);
  });
  const content = new THREE.Group();
  const previewGroup = new THREE.Group();
  const gumballGroup = new THREE.Group();
  scene.add(content, previewGroup, gumballGroup);

  const views: View[] = VIEW_NAMES.map((name) => {
    const camera = name === 'Perspective' ? new THREE.PerspectiveCamera(40, 1, 0.01, 100000) : new THREE.OrthographicCamera(-1, 1, 1, -1, -100000, 100000);
    camera.up.copy(Z_UP);
    const v: View = { name, camera, rect: { x: 0, y: 0, w: 1, h: 1 }, target: new THREE.Vector3(), half: 12 };
    const dir =
      name === 'Top' ? new THREE.Vector3(0, 0, 1) : name === 'Front' ? new THREE.Vector3(0, -1, 0) : name === 'Right' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-1, -1.4, 1).normalize();
    if (name === 'Top') camera.up.set(0, 1, 0);
    camera.position.copy(dir.multiplyScalar(name === 'Perspective' ? 40 : 1000));
    camera.lookAt(0, 0, 0);
    camera.layers.enable(name === 'Front' ? 2 : name === 'Right' ? 3 : 1);
    return v;
  });
  let single: number | null = null;
  let mode: DisplayMode = 'shaded';
  let needs = true;
  let frame = 0;

  const size = () => ({ w: canvas.clientWidth || 800, h: canvas.clientHeight || 600 });
  const placeViews = () => {
    const { w, h } = size();
    renderer.setSize(w, h, false);
    views.forEach((v, i) => {
      if (single !== null) v.rect = i === single ? { x: 0, y: 0, w, h } : { x: 0, y: 0, w: 0, h: 0 };
      else v.rect = { x: (i % 2) * (w / 2), y: Math.floor(i / 2) * (h / 2), w: w / 2, h: h / 2 };
      fitCamera(v);
    });
    needs = true;
  };
  const fitCamera = (v: View) => {
    const aspect = v.rect.w / Math.max(1, v.rect.h);
    if (v.camera instanceof THREE.OrthographicCamera) {
      v.camera.left = -v.half * aspect;
      v.camera.right = v.half * aspect;
      v.camera.top = v.half;
      v.camera.bottom = -v.half;
    } else v.camera.aspect = aspect;
    v.camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(placeViews);
  observer.observe(canvas);
  placeViews();

  /* ----------------------------------------------------------- objects -- */

  const built = new Map<ModelObject, THREE.Group>();
  const materials = new Map<string, THREE.Material>();
  const lineMat = (colour: string, xray = false) => {
    const key = `line${colour}${xray}`;
    let m = materials.get(key);
    if (!m) {
      m = new THREE.LineBasicMaterial({ color: colour, depthTest: !xray, transparent: xray });
      materials.set(key, m);
    }
    return m;
  };

  const build = (o: ModelObject, colour: string, selected: boolean, showPoints: boolean): THREE.Group => {
    const look = lookOf(o);
    const g = new THREE.Group();
    g.userData.id = o.id;
    const ink = selected ? '#f2c200' : colour;
    for (const [k, line] of look.lines.entries()) {
      if (line.length < 2) continue;
      const geo = new THREE.BufferGeometry().setFromPoints(line.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
      const l = new THREE.Line(geo, lineMat(ink, mode === 'xray'));
      l.userData.id = o.id;
      // Which of the look's lines: for a polysurface, which edge.
      l.userData.line = k;
      l.renderOrder = 2;
      g.add(l);
    }
    if (look.points.length) {
      const geo = new THREE.BufferGeometry().setFromPoints(look.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: ink, size: 7, sizeAttenuation: false }));
      pts.userData.id = o.id;
      g.add(pts);
    }
    if (look.mesh && mode !== 'wireframe') {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(look.mesh.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(look.mesh.indices, 1));
      if (look.mesh.normals.some((n) => n !== 0)) geo.setAttribute('normal', new THREE.BufferAttribute(look.mesh.normals, 3));
      else geo.computeVertexNormals();
      const m = o.material;
      let mat: THREE.Material;
      if (mode === 'rendered')
        mat = new THREE.MeshStandardMaterial({ color: m?.colour ?? '#c9cfd6', metalness: m?.metal ?? 0, roughness: m?.rough ?? 0.55, side: THREE.DoubleSide, envMapIntensity: 1 });
      else
        mat = new THREE.MeshPhongMaterial({
          color: selected ? '#f7e08a' : (m?.colour ?? '#d7dde3'),
          side: THREE.DoubleSide,
          transparent: mode !== 'shaded',
          opacity: mode === 'ghosted' ? 0.38 : mode === 'xray' ? 0.25 : 1,
          depthWrite: mode === 'shaded',
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
          shininess: 30,
        });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.id = o.id;
      mesh.userData.faceGroups = o.brep?.mesh.faceGroups;
      mesh.castShadow = mode === 'rendered';
      mesh.receiveShadow = mode === 'rendered';
      g.add(mesh);
    } else if (look.mesh && mode === 'wireframe' && o.kind !== 'surface' && o.kind !== 'brep') {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(look.mesh.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(look.mesh.indices, 1));
      const wire = new THREE.LineSegments(new THREE.WireframeGeometry(geo), lineMat(ink));
      wire.userData.id = o.id;
      g.add(wire);
    }
    if (showPoints && look.control) {
      const geo = new THREE.BufferGeometry().setFromPoints(look.control.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
      g.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: '#c2255c', size: 6, sizeAttenuation: false, depthTest: false })));
      for (const row of look.control.net) {
        const lg = new THREE.BufferGeometry().setFromPoints(row.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
        g.add(new THREE.Line(lg, new THREE.LineDashedMaterial({ color: '#c2255c', dashSize: 0.2, gapSize: 0.15, depthTest: false })).computeLineDistances());
      }
    }
    return g;
  };

  const disposeGroup = (g: THREE.Object3D) =>
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !(mat instanceof THREE.LineBasicMaterial)) mat.dispose();
    });

  let lastKey = '';
  const update: Scene3D['update'] = (objects, colours, selected, nextMode, showPoints) => {
    const key = `${nextMode}|${showPoints}`;
    if (key !== lastKey) {
      for (const g of built.values()) {
        content.remove(g);
        disposeGroup(g);
      }
      built.clear();
      lastKey = key;
    }
    mode = nextMode;
    const keep = new Set<ModelObject>();
    for (const o of objects) {
      keep.add(o);
      const sel = selected.has(o.id);
      const colour = colours(o);
      const old = built.get(o);
      if (old && old.userData.sel === sel && old.userData.colour === colour) continue;
      if (old) {
        content.remove(old);
        disposeGroup(old);
      }
      const g = build(o, colour, sel, showPoints && sel);
      g.userData.sel = sel;
      g.userData.colour = colour;
      built.set(o, g);
      content.add(g);
    }
    for (const [o, g] of built)
      if (!keep.has(o)) {
        content.remove(g);
        disposeGroup(g);
        built.delete(o);
      }
    const rendered = mode === 'rendered';
    scene.environment = rendered ? environment : null;
    ground.visible = rendered;
    sun.intensity = rendered ? 2.2 : 1.1;
    if (rendered) {
      const box = new THREE.Box3().setFromObject(content);
      if (!box.isEmpty()) {
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const span = Math.max(s.x, s.y, s.z, 1) * 4;
        ground.scale.set(span, span, 1);
        ground.position.set(c.x, c.y, box.min.z - 0.001);
        sun.position.set(c.x - span / 3, c.y - span / 2, c.z + span);
        sun.target.position.copy(c);
        const cam = sun.shadow.camera as THREE.OrthographicCamera;
        cam.left = -span;
        cam.right = span;
        cam.top = span;
        cam.bottom = -span;
        cam.near = 0.1;
        cam.far = span * 4;
        cam.updateProjectionMatrix();
      }
    }
    for (const g of grids) g.visible = !rendered;
    scene.background = rendered ? new THREE.Color(dark ? 0x1d232b : 0xe9edf1) : null;
    needs = true;
  };

  const preview: Scene3D['preview'] = (looksList, colour = '#e8590c') => {
    for (const c of [...previewGroup.children]) {
      previewGroup.remove(c);
      disposeGroup(c);
    }
    for (const look of looksList) {
      for (const line of look.lines) {
        if (line.length < 2) continue;
        const geo = new THREE.BufferGeometry().setFromPoints(line.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
        previewGroup.add(new THREE.Line(geo, new THREE.LineDashedMaterial({ color: colour, dashSize: 0.25, gapSize: 0.12 })).computeLineDistances());
      }
      if (look.mesh) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(look.mesh.positions, 3));
        geo.setIndex(new THREE.BufferAttribute(look.mesh.indices, 1));
        geo.computeVertexNormals();
        previewGroup.add(new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color: colour, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false })));
      }
      if (look.points.length)
        previewGroup.add(
          new THREE.Points(
            new THREE.BufferGeometry().setFromPoints(look.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]))),
            new THREE.PointsMaterial({ color: colour, size: 8, sizeAttenuation: false }),
          ),
        );
    }
    needs = true;
  };

  /* -------------------------------------------------------- coordinates -- */

  const viewAt = (x: number, y: number) => views.findIndex((v) => v.rect.w > 0 && x >= v.rect.x && x < v.rect.x + v.rect.w && y >= v.rect.y && y < v.rect.y + v.rect.h);
  const ndc = (v: View, x: number, y: number) => new THREE.Vector2(((x - v.rect.x) / v.rect.w) * 2 - 1, -((y - v.rect.y) / v.rect.h) * 2 + 1);
  const toScreen = (v: View, p: THREE.Vector3): [number, number] => {
    const q = p.clone().project(v.camera);
    return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h];
  };
  const worldPerPixel = (v: View, at: THREE.Vector3) => {
    if (v.camera instanceof THREE.OrthographicCamera) return (2 * v.half) / v.rect.h;
    const d = v.camera.position.distanceTo(at);
    return (2 * d * Math.tan(((v.camera as THREE.PerspectiveCamera).fov * Math.PI) / 360)) / v.rect.h;
  };
  const planeOf = (v: View) =>
    v.name === 'Front' ? new THREE.Plane(new THREE.Vector3(0, 1, 0), 0) : v.name === 'Right' ? new THREE.Plane(new THREE.Vector3(1, 0, 0), 0) : new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const raycaster = new THREE.Raycaster();
  raycaster.layers.set(0);

  const pick: Scene3D['pick'] = (x, y) => {
    const i = viewAt(x, y);
    const v = views[i];
    if (!v) return null;
    raycaster.setFromCamera(ndc(v, x, y), v.camera);
    const wpp = worldPerPixel(v, v.target);
    raycaster.params.Line = { threshold: wpp * 6 };
    raycaster.params.Points = { threshold: wpp * 6 };
    const hits = raycaster.intersectObjects(content.children, true).filter((h) => h.object.userData.id);
    // Curves and points before surfaces, as in Rhino.
    const thin = hits.find((h) => h.object instanceof THREE.Line || h.object instanceof THREE.Points);
    return ((thin ?? hits[0])?.object.userData.id as string | undefined) ?? null;
  };

  const pickHit: Scene3D['pickHit'] = (x, y) => {
    const i = viewAt(x, y);
    const v = views[i];
    if (!v) return null;
    raycaster.setFromCamera(ndc(v, x, y), v.camera);
    const wpp = worldPerPixel(v, v.target);
    raycaster.params.Line = { threshold: wpp * 6 };
    raycaster.params.Points = { threshold: wpp * 6 };
    const hits = raycaster.intersectObjects(content.children, true).filter((h) => h.object.userData.id);
    const thin = hits.find((h) => h.object instanceof THREE.Line || h.object instanceof THREE.Points);
    const hit = thin ?? hits[0];
    if (!hit) return null;
    let face: number | null = null;
    const groups = hit.object.userData.faceGroups as number[] | undefined;
    if (groups && hit.faceIndex !== undefined && hit.faceIndex !== null) {
      const index = hit.faceIndex * 3;
      for (let k = 0; k + 2 < groups.length; k += 3)
        if (index >= (groups[k] as number) && index < (groups[k] as number) + (groups[k + 1] as number)) {
          face = groups[k + 2] as number;
          break;
        }
    }
    return { id: hit.object.userData.id as string, point: [hit.point.x, hit.point.y, hit.point.z], view: i, face };
  };

  const pickEdge: Scene3D['pickEdge'] = (x, y, only) => {
    const v = views[viewAt(x, y)];
    if (!v) return null;
    let best: { id: string; line: number } | null = null;
    let bestD = 8;
    for (const [o, g] of built) {
      if (o.kind !== 'brep' || (only && o.id !== only)) continue;
      for (const child of g.children) {
        if (!(child instanceof THREE.Line) || child.userData.line === undefined) continue;
        const pos = child.geometry.getAttribute('position');
        let prev: [number, number] | null = null;
        for (let k = 0; k < pos.count; k++) {
          const q = toScreen(v, new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)));
          if (prev) {
            const dx = q[0] - prev[0];
            const dy = q[1] - prev[1];
            const len2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((x - prev[0]) * dx + (y - prev[1]) * dy) / len2));
            const d = Math.hypot(prev[0] + t * dx - x, prev[1] + t * dy - y);
            if (d < bestD) {
              bestD = d;
              best = { id: o.id, line: child.userData.line as number };
            }
          }
          prev = q;
        }
      }
    }
    return best;
  };

  const viewDirection: Scene3D['viewDirection'] = (i) => {
    const v = views[i] ?? views[0];
    if (!v || v.name === 'Top') return [0, 0, 1];
    if (v.name === 'Front') return [0, 1, 0];
    if (v.name === 'Right') return [1, 0, 0];
    const d = new THREE.Vector3();
    v.camera.getWorldDirection(d);
    return [d.x, d.y, d.z];
  };

  const pickBox: Scene3D['pickBox'] = (x0, y0, x1, y1, crossing) => {
    const i = viewAt(x0, y0);
    const v = views[i];
    if (!v) return [];
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const out: string[] = [];
    for (const [o, g] of built) {
      const box = new THREE.Box3().setFromObject(g);
      if (box.isEmpty()) continue;
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => toScreen(v, new THREE.Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z)));
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      const inside = Math.min(...xs) >= ax && Math.max(...xs) <= bx && Math.min(...ys) >= ay && Math.max(...ys) <= by;
      const touches = Math.max(...xs) >= ax && Math.min(...xs) <= bx && Math.max(...ys) >= ay && Math.min(...ys) <= by;
      if (inside || (crossing && touches)) out.push(o.id);
    }
    return out;
  };

  const world: Scene3D['world'] = (x, y, snapping, from) => {
    const i = viewAt(x, y);
    const v = views[i];
    if (!v) return null;
    raycaster.setFromCamera(ndc(v, x, y), v.camera);
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(planeOf(v), hit)) return null;
    if (snapping.on) {
      let best: { at: Vec3; kind: string; d: number } | null = null;
      for (const [o] of built) {
        for (const s of snapPointsOf(o)) {
          if (!snapping.kinds.has(s.kind)) continue;
          const [sx, sy] = toScreen(v, new THREE.Vector3(...s.at));
          const d = Math.hypot(sx - x, sy - y);
          if (d < 12 && (!best || d < best.d)) best = { at: s.at, kind: s.kind, d };
        }
        if (!best && snapping.kinds.has('near')) {
          for (const line of lookOf(o).lines)
            for (let k = 0; k + 1 < line.length; k++) {
              const a = toScreen(v, new THREE.Vector3(...(line[k] as Vec3)));
              const b = toScreen(v, new THREE.Vector3(...(line[k + 1] as Vec3)));
              const dx = b[0] - a[0];
              const dy = b[1] - a[1];
              const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
              const d = Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y);
              if (d < 8 && (!best || d < best.d)) {
                const p = line[k] as Vec3;
                const q = line[k + 1] as Vec3;
                best = { at: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t], kind: 'near', d };
              }
            }
        }
      }
      if (best) return { point: best.at, snap: best.kind, view: i };
    }
    let p: Vec3 = [hit.x, hit.y, hit.z];
    if (snapping.kinds.has('grid') && snapping.grid > 0) p = p.map((c) => Math.round(c / snapping.grid) * snapping.grid) as Vec3;
    if (snapping.ortho && from) {
      const d = [p[0] - from[0], p[1] - from[1], p[2] - from[2]];
      const k = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)));
      p = from.map((c, j) => (j === k ? (p[j] as number) : c)) as Vec3;
    }
    return { point: p, snap: null, view: i };
  };

  /* ------------------------------------------------------- navigation -- */

  let drag: { view: View; x: number; y: number; button: number; shift: boolean } | null = null;
  const orbit = (v: View, dx: number, dy: number) => {
    const offset = v.camera.position.clone().sub(v.target);
    const spherical = new THREE.Spherical();
    // Spherical coordinates about z (three.js measures from y, so swap).
    const zUp = new THREE.Vector3(offset.x, offset.z, -offset.y);
    spherical.setFromVector3(zUp);
    spherical.theta -= dx * 0.008;
    spherical.phi = Math.max(0.05, Math.min(Math.PI - 0.05, spherical.phi - dy * 0.008));
    const back = new THREE.Vector3().setFromSpherical(spherical);
    v.camera.position.copy(v.target).add(new THREE.Vector3(back.x, -back.z, back.y));
    v.camera.lookAt(v.target);
  };
  const pan = (v: View, dx: number, dy: number) => {
    const wpp = worldPerPixel(v, v.target);
    const right = new THREE.Vector3().setFromMatrixColumn(v.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(v.camera.matrixWorld, 1);
    const move = right.multiplyScalar(-dx * wpp).add(up.multiplyScalar(dy * wpp));
    v.camera.position.add(move);
    v.target.add(move);
    v.camera.lookAt(v.target);
  };
  const pointer: Scene3D['pointer'] = (e, phase) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (phase === 'down') {
      if (e.button !== 2 && e.button !== 1) return false;
      const v = views[viewAt(x, y)];
      if (!v) return false;
      drag = { view: v, x, y, button: e.button, shift: e.shiftKey };
      return true;
    }
    if (!drag) return false;
    if (phase === 'up') {
      drag = null;
      return true;
    }
    const dx = x - drag.x;
    const dy = y - drag.y;
    drag.x = x;
    drag.y = y;
    const v = drag.view;
    if (drag.button === 2 && !drag.shift && v.camera instanceof THREE.PerspectiveCamera) orbit(v, dx, dy);
    else pan(v, dx, dy);
    needs = true;
    return true;
  };
  const wheel: Scene3D['wheel'] = (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const v = views[viewAt(x, y)];
    if (!v) return;
    const f = Math.exp(e.deltaY * 0.0012);
    // Zoom about the point under the pointer.
    raycaster.setFromCamera(ndc(v, x, y), v.camera);
    const at = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(planeOf(v), at)) at.copy(v.target);
    if (v.camera instanceof THREE.OrthographicCamera) {
      v.half = Math.max(1e-3, Math.min(1e6, v.half * f));
      fitCamera(v);
      const shift = at
        .clone()
        .sub(v.target)
        .multiplyScalar(1 - f);
      v.target.add(shift);
      v.camera.position.add(shift);
    } else {
      const toward = v.camera.position.clone().sub(at).multiplyScalar(f);
      const next = at.clone().add(toward);
      v.target.add(
        at
          .clone()
          .sub(v.target)
          .multiplyScalar(1 - f),
      );
      v.camera.position.copy(next);
    }
    v.camera.lookAt(v.target);
    needs = true;
  };
  const zoomExtents: Scene3D['zoomExtents'] = (min, max, only) => {
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const r = Math.max(1, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    views.forEach((v, i) => {
      if (only !== undefined && only !== i) return;
      const dir = v.camera.position.clone().sub(v.target).normalize();
      v.target.copy(c);
      if (v.camera instanceof THREE.OrthographicCamera) {
        v.half = r * 1.15;
        v.camera.position.copy(c.clone().add(dir.multiplyScalar(1000)));
        fitCamera(v);
      } else v.camera.position.copy(c.clone().add(dir.multiplyScalar(r * 3.2)));
      v.camera.lookAt(c);
    });
    needs = true;
  };

  /* ------------------------------------------------------------ gumball -- */

  let pivot: THREE.Vector3 | null = null;
  const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const gumball: Scene3D['gumball'] = (at) => {
    for (const c of [...gumballGroup.children]) {
      gumballGroup.remove(c);
      disposeGroup(c);
    }
    pivot = at ? new THREE.Vector3(...at) : null;
    if (pivot) {
      const colours = [0xd9480f, 0x2b8a3e, 0x1864ab];
      axes.forEach((a, k) => {
        const arrow = new THREE.ArrowHelper(a, pivot as THREE.Vector3, 1, colours[k], 0.25, 0.12);
        arrow.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material & { depthTest?: boolean };
          if (m) m.depthTest = false;
          o.renderOrder = 10;
        });
        gumballGroup.add(arrow);
      });
    }
    needs = true;
  };
  const gumballScale = (v: View) => (pivot ? worldPerPixel(v, pivot) * 70 : 1);
  const gumballAxis: Scene3D['gumballAxis'] = (x, y) => {
    if (!pivot) return null;
    const v = views[viewAt(x, y)];
    if (!v) return null;
    const s = gumballScale(v);
    const [px, py] = toScreen(v, pivot);
    let best: number | null = null;
    let bestD = 9;
    axes.forEach((a, k) => {
      const [ex, ey] = toScreen(v, pivot?.clone().add(a.clone().multiplyScalar(s)) as THREE.Vector3);
      const dx = ex - px;
      const dy = ey - py;
      const len2 = dx * dx + dy * dy;
      if (len2 < 25) return;
      const t = Math.max(0.15, Math.min(1, ((x - px) * dx + (y - py) * dy) / len2));
      const d = Math.hypot(px + dx * t - x, py + dy * t - y);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    return best;
  };
  const dragAlong: Scene3D['dragAlong'] = (axis, start, x, y) => {
    const v = views[viewAt(x, y)];
    if (!v) return null;
    raycaster.setFromCamera(ndc(v, x, y), v.camera);
    const o = new THREE.Vector3(...start);
    const a = axes[axis] as THREE.Vector3;
    // Closest point between the pointer's ray and the axis line.
    const r = raycaster.ray;
    const w0 = o.clone().sub(r.origin);
    const b = a.dot(r.direction);
    const d = a.dot(w0);
    const e = r.direction.dot(w0);
    const denom = 1 - b * b;
    if (Math.abs(denom) < 1e-9) return null;
    const t = (b * e - d) / denom;
    const p = o.clone().add(a.clone().multiplyScalar(t));
    return [p.x, p.y, p.z];
  };

  /* -------------------------------------------------------------- draw -- */

  const drawView = (v: View) => {
    if (v.rect.w <= 0) return;
    const { h } = size();
    const y = h - v.rect.y - v.rect.h;
    renderer.setViewport(v.rect.x, y, v.rect.w, v.rect.h);
    renderer.setScissor(v.rect.x, y, v.rect.w, v.rect.h);
    renderer.setClearColor(mode === 'rendered' ? (dark ? 0x1d232b : 0xe9edf1) : dark ? 0x232a33 : 0xbfc8d1);
    renderer.clear();
    // The gumball keeps the same size on screen.
    if (pivot) for (const c of gumballGroup.children) c.scale.setScalar(gumballScale(v));
    headlight.position.copy(v.camera.position);
    renderer.render(scene, v.camera);
  };
  scene.add(headlight);
  const render = () => {
    needs = false;
    for (const v of views) drawView(v);
  };
  const loop = () => {
    if (needs) render();
    frame = requestAnimationFrame(loop);
  };
  loop();

  const picture: Scene3D['picture'] = async (index, width, height) => {
    const v = views[index] as View;
    const keep = { ...v.rect };
    const savedSize = renderer.getSize(new THREE.Vector2());
    const ratio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    v.rect = { x: 0, y: 0, w: width, h: height };
    fitCamera(v);
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
    renderer.setClearColor(mode === 'rendered' ? (dark ? 0x1d232b : 0xe9edf1) : 0xffffff);
    renderer.clear();
    renderer.render(scene, v.camera);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be made.'))), 'image/png'));
    renderer.setPixelRatio(ratio);
    renderer.setSize(savedSize.x, savedSize.y, false);
    v.rect = keep;
    fitCamera(v);
    placeViews();
    return blob;
  };

  return {
    update,
    preview,
    layout(next) {
      single = next;
      placeViews();
    },
    viewAt,
    pick,
    pickBox,
    pickHit,
    pickEdge,
    viewDirection,
    world,
    pointer,
    wheel,
    zoomExtents,
    gumball,
    gumballAxis,
    dragAlong,
    picture,
    render() {
      needs = true;
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const g of built.values()) disposeGroup(g);
      for (const m of materials.values()) m.dispose();
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

/** Where the views sit in the canvas, for their labels. */
export function viewRects(width: number, height: number, single: number | null): { x: number; y: number; w: number; h: number }[] {
  return VIEW_NAMES.map((_, i) =>
    single !== null
      ? i === single
        ? { x: 0, y: 0, w: width, h: height }
        : { x: 0, y: 0, w: 0, h: 0 }
      : { x: (i % 2) * (width / 2), y: Math.floor(i / 2) * (height / 2), w: width / 2, h: height / 2 },
  );
}
