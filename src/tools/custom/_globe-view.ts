/**
 * The 3D views of Globe & 360 Studio (three.js, loaded when first shown): the equirectangular
 * frame wrapped on a globe to turn and zoom, or seen from the inside as a 360° player shows it.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type GlobeMode = 'globe' | 'inside';

export interface GlobeView {
  /** The frame has been redrawn. */
  refresh(): void;
  dispose(): void;
}

export function makeGlobeView(canvas: HTMLCanvasElement, frame: HTMLCanvasElement, mode: GlobeMode): GlobeView {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1220);
  const texture = new THREE.CanvasTexture(frame);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const geometry = new THREE.SphereGeometry(1, 160, 80);
  // Seen from inside, a sphere shows its picture mirrored: turn it inside out instead.
  if (mode === 'inside') geometry.scale(-1, 1, 1);
  const globe = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture }));
  // three.js puts longitude 0 of the picture on +x: turn it to face the camera, which looks along −z.
  globe.rotation.y = -Math.PI / 2;
  scene.add(globe);

  const camera = new THREE.PerspectiveCamera(mode === 'inside' ? 75 : 35, 1, 0.01, 100);
  let controls: OrbitControls | null = null;
  const look = { lon: 0, lat: 0 };
  let drag: { x: number; y: number; lon: number; lat: number } | null = null;
  const aim = () => {
    const lon = (look.lon * Math.PI) / 180;
    const lat = (look.lat * Math.PI) / 180;
    camera.lookAt(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
  };
  const down = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, lon: look.lon, lat: look.lat };
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const degreesPerPixel = camera.fov / Math.max(1, canvas.clientHeight);
    look.lon = drag.lon - (e.clientX - drag.x) * degreesPerPixel;
    look.lat = Math.max(-89, Math.min(89, drag.lat + (e.clientY - drag.y) * degreesPerPixel));
    aim();
  };
  const up = () => {
    drag = null;
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    camera.fov = Math.max(25, Math.min(110, camera.fov + e.deltaY * 0.04));
    camera.updateProjectionMatrix();
  };
  if (mode === 'inside') {
    camera.position.set(0, 0, 0);
    // Looking at longitude 0 means looking along +z here (the globe is turned).
    look.lon = 180;
    aim();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
  } else {
    camera.position.set(0, 0.35, 3.6);
    controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.minDistance = 1.4;
    controls.maxDistance = 8;
    controls.enableDamping = true;
  }

  const resize = () => {
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  let frameId = 0;
  const loop = () => {
    controls?.update();
    renderer.render(scene, camera);
    frameId = requestAnimationFrame(loop);
  };
  loop();

  return {
    refresh() {
      texture.needsUpdate = true;
    },
    dispose() {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('wheel', wheel);
      controls?.dispose();
      geometry.dispose();
      texture.dispose();
      (globe.material as THREE.Material).dispose();
      renderer.dispose();
    },
  };
}
