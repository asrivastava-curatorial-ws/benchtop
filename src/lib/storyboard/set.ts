/** Figures and simple things in space, for people who would rather place a camera than draw one: poses, props, lens. */
import type * as ThreeNS from 'three';

export type Joint = 'whole' | 'waist' | 'chest' | 'neck' | 'armL' | 'armR' | 'elbowL' | 'elbowR' | 'legL' | 'legR' | 'kneeL' | 'kneeR' | 'footL' | 'footR';
export type Turn = readonly [number, number, number];
/** Degrees about x (forwards), y (sideways round) and z (sideways down). */
export type Pose = Partial<Record<Joint, Turn>>;
export interface Figure {
  readonly id: string;
  readonly kind: 'woman' | 'man' | 'child';
  readonly name: string;
  /** Metres. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly turn: number;
  readonly tall: number;
  readonly colour: string;
  readonly pose: Pose;
}
export type Shape = 'box' | 'ball' | 'cylinder' | 'cone' | 'wall' | 'table' | 'chair' | 'bench' | 'door' | 'stairs' | 'plinth' | 'case' | 'screen' | 'tree' | 'car';
export interface Thing {
  readonly id: string;
  readonly shape: Shape;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly turn: number;
  readonly colour: string;
}
export type SetLook = 'toned' | 'lines' | 'plain';
export interface SetScene {
  readonly figures: readonly Figure[];
  readonly things: readonly Thing[];
  readonly camera: { readonly x: number; readonly y: number; readonly z: number; readonly tx: number; readonly ty: number; readonly tz: number; readonly lens: number; readonly roll: number };
  /** Where the light comes from, in degrees round and up. */
  readonly sun: { readonly turn: number; readonly high: number };
  readonly look: SetLook;
  readonly ground: boolean;
}
let count = 0;
const id = (): string => `o${Date.now().toString(36)}${(count++).toString(36)}`;
export const SHAPES: readonly (readonly [Shape, string, readonly [number, number, number]])[] = [
  ['box', 'Box', [1, 1, 1]],
  ['ball', 'Ball', [0.6, 0.6, 0.6]],
  ['cylinder', 'Cylinder', [0.6, 1, 0.6]],
  ['cone', 'Cone', [0.8, 1.2, 0.8]],
  ['wall', 'Wall', [4, 2.8, 0.15]],
  ['door', 'Door', [1, 2.1, 0.12]],
  ['stairs', 'Stairs', [1.4, 1, 1.6]],
  ['table', 'Table', [1.4, 0.75, 0.8]],
  ['chair', 'Chair', [0.45, 0.9, 0.48]],
  ['bench', 'Bench', [1.6, 0.45, 0.42]],
  ['plinth', 'Plinth', [0.5, 1, 0.5]],
  ['case', 'Showcase', [1.2, 1.8, 0.6]],
  ['screen', 'Screen', [1.6, 1.6, 0.1]],
  ['tree', 'Tree', [2.4, 4, 2.4]],
  ['car', 'Car', [1.8, 1.45, 4.2]],
];
export const newThing = (shape: Shape, more: Partial<Thing> = {}): Thing => {
  const [w, h, d] = SHAPES.find(([s]) => s === shape)?.[2] ?? [1, 1, 1];
  return { id: id(), shape, x: 0, y: 0, z: 0, w, h, d, turn: 0, colour: '#c9ced3', ...more };
};
export const newFigure = (kind: Figure['kind'], more: Partial<Figure> = {}): Figure => ({
  id: id(),
  kind,
  name: '',
  x: 0,
  y: 0,
  z: 0,
  turn: 0,
  tall: kind === 'man' ? 1.75 : kind === 'woman' ? 1.62 : 1.2,
  colour: kind === 'man' ? '#a9b7c6' : kind === 'woman' ? '#d3b7a4' : '#bcd0ad',
  pose: POSES[0][1],
  ...more,
});
const relaxed: Pose = { armL: [4, 0, 9], armR: [4, 0, -9], elbowL: [-12, 0, 0], elbowR: [-12, 0, 0] };
export const POSES: readonly (readonly [string, Pose])[] = [
  ['Standing', relaxed],
  [
    'Walking',
    { waist: [4, 0, 0], legL: [-26, 0, 0], legR: [22, 0, 0], kneeL: [8, 0, 0], kneeR: [22, 0, 0], armL: [24, 0, 7], armR: [-24, 0, -7], elbowL: [-14, 0, 0], elbowR: [-28, 0, 0], footL: [10, 0, 0] },
  ],
  [
    'Running',
    { waist: [16, 0, 0], legL: [-62, 0, 0], legR: [28, 0, 0], kneeL: [64, 0, 0], kneeR: [66, 0, 0], armL: [44, 0, 8], armR: [-46, 0, -8], elbowL: [-88, 0, 0], elbowR: [-92, 0, 0], neck: [-10, 0, 0] },
  ],
  ['Sitting', { legL: [-88, 0, 4], legR: [-88, 0, -4], kneeL: [88, 0, 0], kneeR: [88, 0, 0], armL: [-30, 0, 8], armR: [-30, 0, -8], elbowL: [-44, 0, 0], elbowR: [-44, 0, 0] }],
  ['Pointing', { ...relaxed, armR: [-86, 0, -14], elbowR: [-2, 0, 0], neck: [0, -16, 0] }],
  ['Showing something', { ...relaxed, armR: [-34, 0, -48], elbowR: [-46, 0, 0], neck: [4, -14, 0] }],
  ['Waving', { ...relaxed, armR: [-20, 0, -138], elbowR: [-26, 0, -24] }],
  ['Talking', { armL: [-24, 0, 14], armR: [-30, 0, -14], elbowL: [-76, 0, 0], elbowR: [-88, 0, 0] }],
  ['Arms crossed', { armL: [-34, 0, -12], armR: [-34, 0, 12], elbowL: [-92, -40, 0], elbowR: [-92, 40, 0] }],
  ['Looking up', { ...relaxed, neck: [-38, 0, 0], chest: [-8, 0, 0] }],
  ['Looking down', { ...relaxed, neck: [36, 0, 0], waist: [8, 0, 0] }],
  ['Bending over', { waist: [48, 0, 0], neck: [-18, 0, 0], armL: [-58, 0, 8], armR: [-58, 0, -8], elbowL: [-18, 0, 0], elbowR: [-18, 0, 0], legL: [4, 0, 4], legR: [4, 0, -4] }],
  ['Kneeling', { legL: [-88, 0, 4], kneeL: [90, 0, 0], legR: [4, 0, -4], kneeR: [92, 0, 0], footR: [44, 0, 0], armL: [-26, 0, 8], armR: [-14, 0, -8], elbowL: [-50, 0, 0], elbowR: [-40, 0, 0] }],
  [
    'Crouching',
    {
      waist: [28, 0, 0],
      legL: [-112, 0, 12],
      legR: [-112, 0, -12],
      kneeL: [134, 0, 0],
      kneeR: [134, 0, 0],
      footL: [-24, 0, 0],
      footR: [-24, 0, 0],
      armL: [-52, 0, 8],
      armR: [-52, 0, -8],
      elbowL: [-34, 0, 0],
      elbowR: [-34, 0, 0],
    },
  ],
  ['Reaching up', { ...relaxed, armR: [-168, 0, -8], elbowR: [-4, 0, 0], neck: [-30, 0, 0] }],
  ['Carrying', { armL: [-34, 0, 10], armR: [-34, 0, -10], elbowL: [-62, 0, 0], elbowR: [-62, 0, 0] }],
  ['Lying', { whole: [-90, 0, 0], armL: [0, 0, 12], armR: [0, 0, -12], legL: [0, 0, 4], legR: [0, 0, -4] }],
];
export const JOINTS: readonly (readonly [Joint, string])[] = [
  ['whole', 'Whole body'],
  ['waist', 'Waist'],
  ['chest', 'Chest'],
  ['neck', 'Head'],
  ['armR', 'Right arm'],
  ['elbowR', 'Right elbow'],
  ['armL', 'Left arm'],
  ['elbowL', 'Left elbow'],
  ['legR', 'Right leg'],
  ['kneeR', 'Right knee'],
  ['footR', 'Right foot'],
  ['legL', 'Left leg'],
  ['kneeL', 'Left knee'],
  ['footL', 'Left foot'],
];
export const newSet = (): SetScene => ({
  figures: [newFigure('woman', { x: -0.45, turn: 25, pose: POSES[7][1] }), newFigure('man', { x: 0.5, z: -0.2, turn: -35 })],
  things: [],
  camera: { x: 0, y: 1.5, z: 3.6, tx: 0, ty: 1.05, tz: 0, lens: 35, roll: 0 },
  sun: { turn: 40, high: 50 },
  look: 'toned',
  ground: true,
});
/** The upright angle of a lens on a full-size sensor, 36 mm wide, for a frame of this shape. */
export const angleOf = (lens: number, aspect: number): number => (2 * Math.atan(36 / aspect / (2 * lens)) * 180) / Math.PI;

const RAD = Math.PI / 180;
type Three = typeof ThreeNS;
export interface Built {
  readonly scene: ThreeNS.Scene;
  readonly camera: ThreeNS.PerspectiveCamera;
  /** What belongs to which figure or thing. */
  readonly parts: Map<string, ThreeNS.Object3D>;
  dispose(): void;
}
/** Builds everything anew: a set has a few hundred small parts at most. */
export function build(THREE: Three, set: SetScene, aspect: number, chosen = '', joint: Joint | '' = ''): Built {
  const scene = new THREE.Scene();
  const parts = new Map<string, ThreeNS.Object3D>();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T): T => {
    trash.push(x);
    return x;
  };
  const steps = keep(new THREE.DataTexture(new Uint8Array([120, 190, 255, 255]), 4, 1, THREE.RedFormat));
  steps.minFilter = THREE.NearestFilter;
  steps.magFilter = THREE.NearestFilter;
  steps.needsUpdate = true;
  const lined = set.look !== 'plain';
  const paint = (colour: string): ThreeNS.Material =>
    keep(
      set.look === 'lines'
        ? new THREE.MeshBasicMaterial({ color: 0xffffff })
        : set.look === 'toned'
          ? new THREE.MeshToonMaterial({ color: colour, gradientMap: steps })
          : new THREE.MeshLambertMaterial({ color: colour }),
    );
  const ink = keep(new THREE.MeshBasicMaterial({ color: 0x15181b, side: THREE.BackSide }));
  const mark = keep(new THREE.MeshBasicMaterial({ color: 0x0a8f63, side: THREE.BackSide }));
  const thread = keep(new THREE.LineBasicMaterial({ color: 0x15181b }));
  const far = Math.max(1, Math.hypot(set.camera.x - set.camera.tx, set.camera.y - set.camera.ty, set.camera.z - set.camera.tz));
  // As thick on the paper whatever the lens and the distance.
  const line = ((far * 36) / set.camera.lens) * 0.0016;

  /** A solid with its outline: a larger, dark one behind it that shows only its inner side. */
  const solid = (into: ThreeNS.Object3D, geometry: ThreeNS.BufferGeometry, material: ThreeNS.Material, at: Turn, own: boolean, edges: boolean, turned?: Turn): ThreeNS.Mesh => {
    keep(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...at);
    if (turned) mesh.rotation.set(...turned);
    into.add(mesh);
    if (lined || own) {
      geometry.computeBoundingBox();
      const size = geometry.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3(1, 1, 1);
      const middle = geometry.boundingBox?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
      const t = own ? line * 2.4 : line;
      const hull = new THREE.Mesh(geometry, own ? mark : ink);
      const s = [size.x, size.y, size.z].map((v) => (v + 2 * t) / Math.max(1e-6, v));
      hull.scale.set(s[0], s[1], s[2]);
      hull.position.set(middle.x * (1 - s[0]), middle.y * (1 - s[1]), middle.z * (1 - s[2]));
      hull.raycast = () => {};
      mesh.add(hull);
      if (edges && lined) {
        const lines = new THREE.LineSegments(keep(new THREE.EdgesGeometry(geometry, 25)), thread);
        lines.raycast = () => {};
        mesh.add(lines);
      }
    }
    return mesh;
  };

  for (const f of set.figures) {
    const root = new THREE.Group();
    root.userData = { id: f.id };
    const H = f.tall;
    const child = f.kind === 'child';
    const slim = f.kind === 'woman' ? 0.92 : child ? 0.95 : 1;
    const head = H * (child ? 0.088 : 0.068);
    const skin = paint(f.colour);
    const own = chosen === f.id;
    const turn = (j: Joint, o: ThreeNS.Object3D) => {
      const [x, y, z] = f.pose[j] ?? [0, 0, 0];
      o.rotation.set(x * RAD, y * RAD, z * RAD, 'YXZ');
    };
    const joined = (j: Joint, parent: ThreeNS.Object3D, at: Turn): ThreeNS.Group => {
      const g = new THREE.Group();
      g.position.set(...at);
      turn(j, g);
      parent.add(g);
      return g;
    };
    /** A limb that hangs down from its joint. */
    const limb = (j: Joint, into: ThreeNS.Object3D, long: number, thick: number): void => {
      const m = solid(into, new THREE.CapsuleGeometry(thick, Math.max(0.01, long - thick), 6, 14), skin, [0, -long / 2, 0], own && (joint === '' || joint === j), false);
      m.userData = { id: f.id, joint: j };
    };
    const body = joined('whole', root, [0, H * 0.53, 0]);
    const legs = H * 0.245;
    const wide = H * 0.052;
    const hips = solid(body, new THREE.SphereGeometry(H * 0.082 * slim, 16, 12), skin, [0, H * 0.012, 0], own && joint === '', false);
    hips.scale.set(1.12, 0.92, 0.86);
    hips.userData = { id: f.id, joint: 'whole' };
    const waist = joined('waist', body, [0, H * 0.035, 0]);
    const belly = solid(waist, new THREE.CapsuleGeometry(H * 0.068 * slim, H * 0.07, 6, 16), skin, [0, H * 0.055, 0], own && joint === 'waist', false);
    belly.userData = { id: f.id, joint: 'waist' };
    const chest = joined('chest', waist, [0, H * 0.115, 0]);
    const ribs = solid(chest, new THREE.CapsuleGeometry(H * 0.085 * slim, H * 0.06, 8, 18), skin, [0, H * 0.075, 0], own && joint === 'chest', false);
    ribs.scale.set(1.18, 1, 0.8);
    ribs.userData = { id: f.id, joint: 'chest' };
    const neck = joined('neck', chest, [0, H * 0.158, 0]);
    solid(neck, new THREE.CapsuleGeometry(H * 0.027, H * 0.03, 4, 10), skin, [0, H * 0.018, 0], false, false).userData = { id: f.id, joint: 'neck' };
    const skull = solid(neck, new THREE.SphereGeometry(head, 20, 16), skin, [0, H * 0.04 + head * 1.02, H * 0.008], own && joint === 'neck', false);
    skull.scale.set(0.82, 1.1, 0.94);
    skull.userData = { id: f.id, joint: 'neck' };
    // The nose says where somebody looks.
    solid(neck, new THREE.ConeGeometry(head * 0.17, head * 0.42, 8), skin, [0, H * 0.04 + head * 0.95, H * 0.008 + head * 0.98], false, false, [Math.PI / 2, 0, 0]).userData = {
      id: f.id,
      joint: 'neck',
    };
    if (f.kind === 'woman') {
      const hair = solid(neck, new THREE.SphereGeometry(head * 0.5, 14, 10), skin, [0, H * 0.04 + head * 1.15, -head * 0.95], false, false);
      hair.userData = { id: f.id, joint: 'neck' };
    }
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const arm = joined(`arm${side}`, chest, [s * H * (f.kind === 'man' ? 0.122 : 0.108), H * 0.125, 0]);
      limb(`arm${side}`, arm, H * 0.172, H * 0.024);
      const elbow = joined(`elbow${side}`, arm, [0, -H * 0.172, 0]);
      limb(`elbow${side}`, elbow, H * 0.15, H * 0.02);
      const hand = solid(elbow, new THREE.SphereGeometry(H * 0.026, 12, 10), skin, [0, -H * 0.185, 0], false, false);
      hand.scale.set(0.62, 1.5, 0.95);
      hand.userData = { id: f.id, joint: `elbow${side}` };
      const leg = joined(`leg${side}`, body, [s * wide, 0, 0]);
      limb(`leg${side}`, leg, legs, H * 0.041 * slim);
      const knee = joined(`knee${side}`, leg, [0, -legs, 0]);
      limb(`knee${side}`, knee, H * 0.245, H * 0.031 * slim);
      const foot = joined(`foot${side}`, knee, [0, -H * 0.25, 0]);
      const shoe = solid(foot, new THREE.CapsuleGeometry(H * 0.024, H * 0.09, 5, 12), skin, [0, -H * 0.012, H * 0.034], own && joint === `foot${side}`, false, [Math.PI / 2, 0, 0]);
      shoe.userData = { id: f.id, joint: `foot${side}` };
    }
    root.rotation.y = f.turn * RAD;
    root.updateMatrixWorld(true);
    // The lowest part stands on the ground, whatever the pose.
    let low = Infinity;
    const at = new THREE.Vector3();
    root.traverse((o) => {
      const m = o as ThreeNS.Mesh;
      if (!m.isMesh || !m.userData.joint) return;
      const p = m.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) low = Math.min(low, at.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).y);
    });
    root.position.set(f.x, f.y - (Number.isFinite(low) ? low : 0), f.z);
    scene.add(root);
    parts.set(f.id, root);
  }

  for (const t of set.things) {
    const g = new THREE.Group();
    const m = paint(t.colour);
    const own = chosen === t.id;
    const { w, h, d } = t;
    const box = (bw: number, bh: number, bd: number, x: number, y: number, z: number, material = m) => solid(g, new THREE.BoxGeometry(bw, bh, bd), material, [x, y, z], own, true);
    switch (t.shape) {
      case 'ball': {
        const b = solid(g, new THREE.SphereGeometry(0.5, 28, 20), m, [0, h / 2, 0], own, false);
        b.scale.set(w, h, d);
        break;
      }
      case 'cylinder': {
        const b = solid(g, new THREE.CylinderGeometry(0.5, 0.5, 1, 32), m, [0, h / 2, 0], own, true);
        b.scale.set(w, h, d);
        break;
      }
      case 'cone': {
        const b = solid(g, new THREE.ConeGeometry(0.5, 1, 32), m, [0, h / 2, 0], own, true);
        b.scale.set(w, h, d);
        break;
      }
      case 'table':
      case 'bench': {
        const top = Math.min(0.05, h * 0.15);
        const leg = Math.min(0.06, w * 0.08);
        box(w, top, d, 0, h - top / 2, 0);
        for (const x of [-1, 1]) for (const z of [-1, 1]) box(leg, h - top, leg, x * (w / 2 - leg), (h - top) / 2, z * (d / 2 - leg));
        break;
      }
      case 'chair': {
        const seat = h * 0.5;
        const leg = 0.04;
        box(w, 0.045, d, 0, seat - 0.022, 0);
        box(w, h - seat - 0.08, 0.04, 0, seat + 0.08 + (h - seat - 0.08) / 2, -d / 2 + 0.02);
        for (const x of [-1, 1]) for (const z of [-1, 1]) box(leg, seat - 0.045, leg, x * (w / 2 - leg / 2), (seat - 0.045) / 2, z * (d / 2 - leg / 2));
        for (const x of [-1, 1]) box(leg, 0.1, leg, x * (w / 2 - leg / 2), seat + 0.05, -d / 2 + 0.02);
        break;
      }
      case 'door': {
        const f = 0.08;
        box(f, h, d, -w / 2 + f / 2, h / 2, 0);
        box(f, h, d, w / 2 - f / 2, h / 2, 0);
        box(w - 2 * f, f, d, 0, h - f / 2, 0);
        box(w - 2 * f, h - f, d * 0.4, 0, (h - f) / 2, 0);
        solid(g, new THREE.SphereGeometry(0.035, 12, 10), m, [w / 2 - 0.16, h * 0.47, d * 0.35], false, false);
        break;
      }
      case 'stairs': {
        const n = Math.max(2, Math.round(h / 0.17));
        for (let i = 0; i < n; i++) box(w, (h * (i + 1)) / n, d / n, 0, (h * (i + 1)) / n / 2, d / 2 - (d / n) * (i + 0.5));
        break;
      }
      case 'plinth':
        box(w * 1.12, h * 0.06, d * 1.12, 0, h * 0.03, 0);
        box(w, h * 0.88, d, 0, h * 0.5, 0);
        box(w * 1.12, h * 0.06, d * 1.12, 0, h * 0.97, 0);
        break;
      case 'case': {
        const base = h * 0.45;
        box(w, base, d, 0, base / 2, 0);
        const glass = keep(new THREE.MeshBasicMaterial({ color: 0xdfeef5, transparent: true, opacity: 0.35, depthWrite: false }));
        const hood = new THREE.Mesh(keep(new THREE.BoxGeometry(w * 0.96, h - base, d * 0.96)), glass);
        hood.position.set(0, base + (h - base) / 2, 0);
        hood.add(new THREE.LineSegments(keep(new THREE.EdgesGeometry(hood.geometry)), thread));
        g.add(hood);
        break;
      }
      case 'screen': {
        const high = Math.min(h * 0.75, (w * 9) / 16);
        box(w, high, d, 0, h - high / 2, 0);
        const face = new THREE.Mesh(keep(new THREE.PlaneGeometry(w * 0.94, high * 0.9)), keep(new THREE.MeshBasicMaterial({ color: set.look === 'lines' ? 0xf1f3f4 : 0x2b3238 })));
        face.position.set(0, h - high / 2, d / 2 + 0.004);
        g.add(face);
        if (h - high > 0.05) {
          box(0.07, h - high, 0.07, 0, (h - high) / 2, 0);
          box(w * 0.4, 0.03, Math.max(0.35, d), 0, 0.015, 0);
        }
        break;
      }
      case 'tree': {
        const trunk = solid(g, new THREE.CylinderGeometry(0.06, 0.1, 1, 12), m, [0, h * 0.22, 0], own, false);
        trunk.scale.set(w * 0.6, h * 0.44, w * 0.6);
        for (const [x, y, z, r] of [
          [0, 0.72, 0, 0.36],
          [-0.24, 0.58, 0.06, 0.25],
          [0.24, 0.6, -0.05, 0.26],
          [0.04, 0.56, 0.22, 0.22],
        ]) {
          const crown = solid(g, new THREE.IcosahedronGeometry(1, 2), m, [x * w, y * h, z * d], own, false);
          crown.scale.set(r * w, r * h * 0.72, r * d);
        }
        break;
      }
      case 'car': {
        const dark = paint('#4a5158');
        box(w, h * 0.42, d, 0, h * 0.4, 0);
        const cab = solid(g, new THREE.CylinderGeometry(0.5, 0.72, 1, 4, 1), m, [0, h * 0.79, -d * 0.04], own, true, [0, Math.PI / 4, 0]);
        cab.geometry.rotateY(Math.PI / 4);
        cab.rotation.set(0, 0, 0);
        cab.scale.set(w * 0.86, h * 0.38, d * 0.42);
        for (const x of [-1, 1])
          for (const z of [-1, 1]) {
            const wheel = solid(g, new THREE.CylinderGeometry(h * 0.23, h * 0.23, w * 0.13, 24), dark, [x * w * 0.46, h * 0.23, z * d * 0.31], own, true, [0, 0, Math.PI / 2]);
            wheel.userData.wheel = true;
          }
        break;
      }
      default:
        box(w, h, d, 0, h / 2, 0);
    }
    g.traverse((o) => {
      o.userData = { ...o.userData, id: t.id };
    });
    g.rotation.y = t.turn * RAD;
    g.position.set(t.x, t.y, t.z);
    scene.add(g);
    parts.set(t.id, g);
  }

  const [round, high] = [set.sun.turn * RAD, set.sun.high * RAD];
  const sun = new THREE.DirectionalLight(0xffffff, set.look === 'plain' ? 2.2 : 2.6);
  sun.position.set(Math.sin(round) * Math.cos(high) * 10, Math.sin(high) * 10, Math.cos(round) * Math.cos(high) * 10);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x9aa3ab, set.look === 'plain' ? 1.4 : 1.1));
  if (set.ground) {
    const lines = new THREE.GridHelper(40, 40, 0x9aa3ab, 0xc3cad0);
    trash.push(lines.geometry);
    lines.raycast = () => {};
    scene.add(lines);
  }
  const c = set.camera;
  const camera = new THREE.PerspectiveCamera(angleOf(c.lens, aspect), aspect, 0.05, 200);
  camera.position.set(c.x, c.y, c.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(c.tx, c.ty, c.tz);
  camera.rotateZ(c.roll * RAD);
  camera.updateMatrixWorld(true);
  return {
    scene,
    camera,
    parts,
    dispose() {
      for (const t of trash) t.dispose();
    },
  };
}
/** Whatever came in a file: only what is a set. */
export const isSet = (v: unknown): v is SetScene => {
  const s = v as SetScene | null;
  return !!s && Array.isArray(s.figures) && Array.isArray(s.things) && typeof s.camera?.lens === 'number' && typeof s.sun?.turn === 'number';
};
