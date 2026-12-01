/** A three.js viewport for the 3D tools: renderer, camera, orbit controls and lights, or a note when WebGL is missing. */
import type * as ThreeNS from 'three';

export type Three = typeof ThreeNS;

export interface Viewport {
  readonly THREE: Three;
  readonly scene: ThreeNS.Scene;
  readonly camera: ThreeNS.PerspectiveCamera;
  readonly renderer: ThreeNS.WebGLRenderer;
  readonly controls: import('three/examples/jsm/controls/OrbitControls.js').OrbitControls;
  /** Called every frame before rendering. */
  onFrame: (() => void) | null;
  dispose(): void;
}

export async function createViewport(host: HTMLElement, options: { height?: number; background?: string; grid?: number; camera?: [number, number, number] } = {}): Promise<Viewport | null> {
  const [THREE, { OrbitControls }] = await Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]);
  const height = options.height ?? 460;
  let renderer: ThreeNS.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch {
    host.textContent = 'The 3D view needs WebGL, which this system web view does not offer.';
    return null;
  }
  const width = () => host.clientWidth || 640;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(width(), height);
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(options.background ?? '#161b22');
  const camera = new THREE.PerspectiveCamera(45, width() / height, 0.01, 2000);
  camera.position.set(...(options.camera ?? [6, 5, 8]));
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f47, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(5, 10, 6);
  scene.add(sun);
  if (options.grid) scene.add(new THREE.GridHelper(options.grid, options.grid, 0x3d444d, 0x2a3038));
  const resize = new ResizeObserver(() => {
    renderer.setSize(width(), height);
    camera.aspect = width() / height;
    camera.updateProjectionMatrix();
  });
  resize.observe(host);
  let raf = 0;
  const view: Viewport = {
    THREE,
    scene,
    camera,
    renderer,
    controls,
    onFrame: null,
    dispose() {
      cancelAnimationFrame(raf);
      resize.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  const loop = () => {
    controls.update();
    view.onFrame?.();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(loop);
  };
  loop();
  return view;
}

/** Binary STL from every mesh under `root`, in world coordinates. */
export function toStl(THREE: Three, root: ThreeNS.Object3D): Uint8Array {
  const tris: number[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as ThreeNS.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = g.getAttribute('position');
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      tris.push(v.x, v.y, v.z);
    }
  });
  const count = tris.length / 9;
  const out = new DataView(new ArrayBuffer(84 + count * 50));
  out.setUint32(80, count, true);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < count; t++) {
    a.fromArray(tris, t * 9);
    b.fromArray(tris, t * 9 + 3);
    c.fromArray(tris, t * 9 + 6);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const at = 84 + t * 50;
    [n, a, b, c].forEach((vec, k) => {
      out.setFloat32(at + k * 12, vec.x, true);
      out.setFloat32(at + k * 12 + 4, vec.y, true);
      out.setFloat32(at + k * 12 + 8, vec.z, true);
    });
  }
  return new Uint8Array(out.buffer);
}
