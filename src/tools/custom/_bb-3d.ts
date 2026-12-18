/**
 * The Breadboard Router's 3D view: the board, its parts and the jumpers in three.js, with LEDs that
 * light up as the simulation runs.  One grid unit (2.54 mm) is one scene unit; y is up.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BOARD_BOTTOM, BOARD_TOP, type BoardSpec, holes, type Point } from '../../lib/bbrouter/board';
import { LED_HEX } from '../../lib/bbrouter/catalog';
import { type BbDoc, placedPins, specOf } from '../../lib/bbrouter/layout';
import { wirePoints } from '../../lib/bbrouter/sheet';
import type { PartView } from '../../lib/bbrouter/sim';
import { glow, resistorBands } from './_bb-draw';

const BOARD_THICK = 3.4;

export interface BoardScene {
  update(views: (partId: string) => PartView): void;
  dispose(): void;
}

const v = (p: Point, h = 0) => new THREE.Vector3(p.x, h, p.y);

export function makeBoardScene(canvas: HTMLCanvasElement, doc: BbDoc, board: BoardSpec, dark: boolean): BoardScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  // The same cutting mat as the top view.
  scene.background = new THREE.Color(dark ? 0x0e3529 : 0x175c46);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 2000);
  const cx = board.cols / 2;
  const cz = (BOARD_TOP + BOARD_BOTTOM) / 2;
  camera.position.set(cx, 62, cz + 66);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(cx, 0, cz);
  controls.update();
  // Until the view is turned by hand, the camera backs off far enough to show the whole board.
  let turned = false;
  controls.addEventListener('start', () => {
    turned = true;
  });
  const towards = new THREE.Vector3(0, 62, 66).normalize();
  const frameBoard = () => {
    const halfWidth = (board.cols + 8) / 2;
    const halfDepth = (BOARD_BOTTOM - BOARD_TOP + 8) / 2;
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    const distance = Math.max(halfWidth / Math.tan(horizontal), halfDepth / Math.tan(vertical)) * 1.05;
    camera.position.copy(controls.target).addScaledVector(towards, distance);
  };
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(cx - 30, 60, cz - 20);
  scene.add(sun);

  const disposables: { dispose(): void }[] = [];
  const mat = (color: number | string, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...extra });
    disposables.push(m);
    return m;
  };
  const geo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  // The board, with its holes as dark squares just above the top face.
  const width = board.cols + 2;
  const depth = BOARD_BOTTOM - BOARD_TOP;
  const slab = new THREE.Mesh(geo(new THREE.BoxGeometry(width, BOARD_THICK, depth)), mat(0xf4f1ea, { roughness: 0.8 }));
  slab.position.set(board.cols / 2 - 0.5, -BOARD_THICK / 2, cz);
  scene.add(slab);
  const channel = new THREE.Mesh(geo(new THREE.BoxGeometry(width, 0.2, 1.6)), mat(0xd9d3c7));
  channel.position.set(board.cols / 2 - 0.5, 0.01, 5.5);
  scene.add(channel);
  const all = holes(board);
  const holeMesh = new THREE.InstancedMesh(geo(new THREE.BoxGeometry(0.45, 0.05, 0.45)), mat(0x2b2b2b), all.length);
  const m = new THREE.Matrix4();
  all.forEach((h, i) => {
    holeMesh.setMatrixAt(i, m.makeTranslation(h.c, 0.03, h.y));
  });
  scene.add(holeMesh);
  for (const [z, color] of [
    [-4.75, 0xd1242f],
    [-2.25, 0x0969da],
    [13.25, 0x0969da],
    [15.75, 0xd1242f],
  ] as const) {
    const line = new THREE.Mesh(geo(new THREE.BoxGeometry(board.railTo - board.railFrom + 2, 0.02, 0.12)), mat(color));
    line.position.set((board.railFrom + board.railTo) / 2, 0.02, z);
    scene.add(line);
  }

  const leds: { id: string; index: number; material: THREE.MeshStandardMaterial; light?: THREE.PointLight }[] = [];

  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec) continue;
    const pins = placedPins(part, spec);
    if (!pins.length) continue;
    const xs = pins.map((p) => p.point.x);
    const zs = pins.map((p) => p.point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    const a = (pins[0] as (typeof pins)[number]).point;
    const b = (pins.at(-1) as (typeof pins)[number]).point;
    const mid = new THREE.Vector3((a.x + b.x) / 2, 0, (a.y + b.y) / 2);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const group = new THREE.Group();
    scene.add(group);
    // Legs into the holes.
    if (spec.shape !== 'offboard' && spec.shape !== 'module') {
      for (const p of pins) {
        const leg = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.08, 0.08, 1.2, 6)), mat(0xb8b8b8, { metalness: 0.8, roughness: 0.3 }));
        leg.position.copy(v(p.point, 0.6));
        group.add(leg);
      }
    }
    switch (spec.shape) {
      case 'resistor': {
        const len = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) - 1.2);
        const body = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.42, 0.42, Math.min(2.6, len), 16)), mat(0xd9c39a));
        body.rotation.z = Math.PI / 2;
        body.rotation.y = -angle;
        body.position.copy(mid).setY(1.2);
        group.add(body);
        resistorBands(Number(part.props.ohms ?? 330)).forEach((c, i) => {
          const band = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.44, 0.44, 0.18, 16)), mat(c));
          band.rotation.copy(body.rotation);
          const t = (i - 1.5) * 0.45;
          band.position.set(mid.x + Math.cos(angle) * t, 1.2, mid.z + Math.sin(angle) * t);
          group.add(band);
        });
        break;
      }
      case 'led': {
        const colour = new THREE.Color(LED_HEX[String(part.props.colour ?? 'red')] ?? '#ff3b30');
        const material = mat(colour.getHex(), { transparent: true, opacity: 0.85, emissive: colour, emissiveIntensity: 0 });
        const dome = new THREE.Mesh(geo(new THREE.CylinderGeometry(1, 1, 2, 20)), material);
        dome.position.copy(mid).setY(2.2);
        const cap = new THREE.Mesh(geo(new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2)), material);
        cap.position.copy(mid).setY(3.2);
        group.add(dome, cap);
        const light = new THREE.PointLight(colour, 0, 12);
        light.position.copy(mid).setY(4);
        group.add(light);
        leds.push({ id: part.id, index: 0, material, light });
        break;
      }
      case 'capacitor':
      case 'electrolytic':
      case 'diode':
      case 'transistor':
      case 'pot':
      case 'button':
      case 'slide': {
        const size = {
          capacitor: [1.4, 1.2, 0.6, 0xd8a14a],
          electrolytic: [2, 4, 2, 0x223a8c],
          diode: [2.6, 0.8, 0.8, 0x222222],
          transistor: [2.6, 1.8, 1.2, 0x1f1f1f],
          pot: [3.6, 1.6, 3.6, 0x2b65b8],
          button: [5.2, 1.4, 4.6, 0x2a2a2a],
          slide: [3.6, 1.6, 1.6, 0x333333],
        }[spec.shape] as [number, number, number, number];
        const box = new THREE.Mesh(geo(spec.shape === 'electrolytic' ? new THREE.CylinderGeometry(1, 1, 4, 20) : new THREE.BoxGeometry(size[0], size[1], size[2])), mat(size[3]));
        box.position.set((minX + maxX) / 2, 1.2 + size[1] / 2, (minZ + maxZ) / 2);
        if (spec.shape !== 'button' && spec.shape !== 'electrolytic') box.rotation.y = -angle;
        group.add(box);
        break;
      }
      case 'dip':
      case 'module':
      case 'offboard': {
        const colour = spec.id === 'nano' || spec.id === 'uno' ? 0x1f5f9e : spec.shape === 'module' ? 0x2f6f3a : spec.id === 'dipswitch' ? 0xc62828 : 0x1a1a1a;
        const w = spec.shape === 'offboard' ? maxX - minX + 6 : maxX - minX + (spec.id === 'nano' ? 1.4 : 0.8);
        const d = spec.shape === 'offboard' ? maxZ - minZ + 2 : spec.shape === 'module' ? Math.max(2, maxZ - minZ + 2) : maxZ - minZ - 0.9;
        const h = spec.shape === 'dip' && spec.id !== 'nano' ? 1.4 : 0.6;
        const body = new THREE.Mesh(geo(new THREE.BoxGeometry(w, h, d)), mat(colour, { roughness: 0.5 }));
        body.position.set((minX + maxX) / 2 + (spec.shape === 'offboard' ? 2.5 : 0), spec.shape === 'offboard' ? 0.3 - BOARD_THICK : 1.4 + h / 2, (minZ + maxZ) / 2);
        group.add(body);
        if (spec.id === 'seg7' || spec.id === 'bargraph') {
          const colour3 = new THREE.Color(LED_HEX[String(part.props.colour ?? 'red')] ?? '#ff3b30');
          const count = spec.id === 'seg7' ? 8 : 10;
          for (let i = 0; i < count; i++) {
            const material = mat(colour3.getHex(), { emissive: colour3, emissiveIntensity: 0, transparent: true, opacity: 0.35 });
            const seg = new THREE.Mesh(geo(new THREE.BoxGeometry(spec.id === 'seg7' ? 0.9 : (w - 1) / 10 - 0.15, 0.05, spec.id === 'seg7' ? 0.3 : d - 0.6)), material);
            const sx = spec.id === 'seg7' ? body.position.x + ((i % 3) - 1) * 0.9 : minX + 0.2 + (i + 0.5) * ((w - 1) / 10);
            const sz = spec.id === 'seg7' ? body.position.z + (Math.floor(i / 3) - 1) * 0.9 : body.position.z;
            seg.position.set(sx, 1.4 + h + 0.03, sz);
            group.add(seg);
            leds.push({ id: part.id, index: i, material });
          }
        }
        break;
      }
    }
  }

  // Jumpers: flat wires lie on the board and dip into their holes; flying wires arch over it.
  for (const w of doc.wires) {
    const pts = wirePoints(doc, w);
    if (!pts || pts.length < 2) continue;
    const flying = w.route === 'direct' || pts.length === 2 ? Math.hypot((pts[1] as Point).x - (pts[0] as Point).x, (pts[1] as Point).y - (pts[0] as Point).y) > 3 : false;
    let path: THREE.Vector3[];
    if (flying && pts.length === 2) {
      const [p0, p1] = pts as [Point, Point];
      const curve = new THREE.QuadraticBezierCurve3(v(p0, 0.2), new THREE.Vector3((p0.x + p1.x) / 2, 3 + Math.hypot(p1.x - p0.x, p1.y - p0.y) / 6, (p0.y + p1.y) / 2), v(p1, 0.2));
      path = curve.getPoints(24);
    } else {
      path = [v(pts[0] as Point, -0.3), ...pts.map((p) => v(p, 0.25)), v(pts.at(-1) as Point, -0.3)];
    }
    const tube = new THREE.Mesh(
      geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path, false, 'catmullrom', 0.05), Math.max(8, path.length * 6), 0.2, 8, false)),
      mat(w.colour, { roughness: 0.4 }),
    );
    scene.add(tube);
  }

  let frame = 0;
  const resize = () => {
    const width2 = canvas.clientWidth || 600;
    const height2 = canvas.clientHeight || 400;
    renderer.setSize(width2, height2, false);
    camera.aspect = width2 / height2;
    camera.updateProjectionMatrix();
    if (!turned) frameBoard();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  const loop = () => {
    controls.update();
    renderer.render(scene, camera);
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);

  return {
    update(views) {
      for (const led of leds) {
        const amps = views(led.id).leds?.[led.index] ?? 0;
        const g = glow(amps);
        led.material.emissiveIntensity = 2.5 * g;
        led.material.opacity = Math.min(1, 0.35 + g);
        if (led.light) led.light.intensity = 6 * g;
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      for (const d of disposables) d.dispose();
      holeMesh.dispose();
      renderer.dispose();
    },
  };
}
