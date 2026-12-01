/** A Paint 3D-style editor: drop in shapes and text, move, turn and stretch them, paint them, and export GLB, STL, OBJ or a picture. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type * as ThreeNS from 'three';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';
import { createViewport, toStl, type Viewport } from './_three';

type Mode = 'translate' | 'rotate' | 'scale';
const SHAPES = ['cube', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'plane', 'text'] as const;
type ShapeName = (typeof SHAPES)[number];
const SWATCHES = ['#e6edf3', '#f85149', '#f0883e', '#d29922', '#3fb950', '#2f81f7', '#a371f7', '#db61a2', '#6e7781', '#1f2328'];

interface Look {
  colour: string;
  finish: 'matte' | 'gloss' | 'metal';
}

function makeMesh(THREE: Viewport['THREE'], shape: ShapeName, look: Look, text = 'Hello'): ThreeNS.Mesh {
  let geometry: ThreeNS.BufferGeometry;
  let material: ThreeNS.Material | null = null;
  switch (shape) {
    case 'sphere':
      geometry = new THREE.SphereGeometry(0.75, 48, 24);
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(0.6, 0.6, 1.5, 48);
      break;
    case 'cone':
      geometry = new THREE.ConeGeometry(0.7, 1.5, 48);
      break;
    case 'torus':
      geometry = new THREE.TorusGeometry(0.6, 0.22, 24, 64);
      break;
    case 'capsule':
      geometry = new THREE.CapsuleGeometry(0.45, 0.8, 8, 24);
      break;
    case 'plane':
      geometry = new THREE.PlaneGeometry(2, 2);
      break;
    case 'text': {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = 'bold 150px sans-serif';
        ctx.fillStyle = look.colour;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 512, 128, 1000);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      geometry = new THREE.PlaneGeometry(3, 0.75);
      material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
      break;
    }
    default:
      geometry = new THREE.BoxGeometry(1.2, 1.2, 1.2);
  }
  const mesh = new THREE.Mesh(geometry, material ?? new THREE.MeshStandardMaterial());
  if (!material) applyLook(mesh, look);
  mesh.name = shape === 'text' ? `text: ${text}` : shape;
  mesh.userData.shape = shape;
  return mesh;
}

function applyLook(mesh: ThreeNS.Mesh, look: Look): void {
  const m = mesh.material as ThreeNS.MeshStandardMaterial;
  if (!m.isMeshStandardMaterial) return;
  m.color.set(look.colour);
  m.roughness = look.finish === 'gloss' ? 0.15 : look.finish === 'metal' ? 0.3 : 0.85;
  m.metalness = look.finish === 'metal' ? 0.9 : 0;
  m.side = mesh.userData.shape === 'plane' ? 2 : 0;
  m.needsUpdate = true;
}

function Paint3d() {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<Viewport | null>(null);
  const gizmo = useRef<import('three/examples/jsm/controls/TransformControls.js').TransformControls | null>(null);
  const world = useRef<ThreeNS.Group | null>(null);
  const [selected, setSelected] = useState<ThreeNS.Mesh | null>(null);
  const [mode, setMode] = useState<Mode>('translate');
  const [look, setLook] = useState<Look>({ colour: '#2f81f7', finish: 'matte' });
  const [text, setText] = useState('VITM');
  const [count, setCount] = useState(0);
  const [ready, setReady] = useState(false);

  const save = () => {
    const w = world.current;
    if (w) void saveDocument('paint3d-scene', w.toJSON());
    setCount(w?.children.length ?? 0);
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      const el = host.current;
      if (!el) return;
      const v = await createViewport(el, { grid: 20, background: '#e9edf1' });
      if (!v || !live) return v?.dispose();
      view.current = v;
      const { THREE } = v;
      v.scene.children.find((c) => c.type === 'GridHelper')?.position.setY(-0.001);
      const { TransformControls } = await import('three/examples/jsm/controls/TransformControls.js');
      const t = new TransformControls(v.camera, v.renderer.domElement);
      t.addEventListener('dragging-changed', (e) => {
        v.controls.enabled = !(e as unknown as { value: boolean }).value;
        if (!(e as unknown as { value: boolean }).value) save();
      });
      v.scene.add(t.getHelper());
      gizmo.current = t;
      let group = new THREE.Group();
      const stored = await loadDocument<unknown>('paint3d-scene');
      if (stored) {
        try {
          const loaded = new THREE.ObjectLoader().parse(stored);
          if ((loaded as ThreeNS.Group).isGroup) group = loaded as ThreeNS.Group;
        } catch {
          /* start empty */
        }
      }
      if (!group.children.length) {
        const cube = makeMesh(THREE, 'cube', { colour: '#2f81f7', finish: 'matte' });
        cube.position.set(0, 0.6, 0);
        const ball = makeMesh(THREE, 'sphere', { colour: '#f0883e', finish: 'gloss' });
        ball.position.set(2, 0.75, 0.5);
        group.add(cube, ball);
      }
      v.scene.add(group);
      world.current = group;
      setCount(group.children.length);
      const ray = new THREE.Raycaster();
      let down = { x: 0, y: 0 };
      v.renderer.domElement.addEventListener('pointerdown', (e) => {
        down = { x: e.clientX, y: e.clientY };
      });
      v.renderer.domElement.addEventListener('pointerup', (e) => {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || t.dragging) return;
        const r = v.renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), v.camera);
        const hit = ray.intersectObjects(group.children, false)[0];
        if (hit) {
          t.attach(hit.object);
          setSelected(hit.object as ThreeNS.Mesh);
        } else {
          t.detach();
          setSelected(null);
        }
      });
      setReady(true);
    })();
    return () => {
      live = false;
      gizmo.current?.dispose();
      view.current?.dispose();
    };
  }, []);

  useEffect(() => gizmo.current?.setMode(mode), [mode]);

  const add = (shape: ShapeName) => {
    const v = view.current;
    const w = world.current;
    if (!v || !w) return;
    const mesh = makeMesh(v.THREE, shape, look, text);
    mesh.position.set((Math.random() - 0.5) * 3, shape === 'plane' ? 0.01 : 0.8, (Math.random() - 0.5) * 3);
    if (shape === 'plane') mesh.rotation.x = -Math.PI / 2;
    w.add(mesh);
    gizmo.current?.attach(mesh);
    setSelected(mesh);
    save();
  };
  const paint = (patch: Partial<Look>) => {
    const next = { ...look, ...patch };
    setLook(next);
    if (selected && selected.userData.shape !== 'text') {
      applyLook(selected, next);
      save();
    }
  };
  const remove = () => {
    if (!selected) return;
    gizmo.current?.detach();
    selected.removeFromParent();
    selected.geometry.dispose();
    setSelected(null);
    save();
  };
  const duplicate = () => {
    if (!selected || !world.current) return;
    const copy = selected.clone();
    copy.material = (selected.material as ThreeNS.Material).clone();
    copy.position.x += 0.5;
    world.current.add(copy);
    gizmo.current?.attach(copy);
    setSelected(copy);
    save();
  };
  const exportAs = async (kind: 'glb' | 'stl' | 'obj' | 'png') => {
    const v = view.current;
    const w = world.current;
    if (!v || !w) return;
    if (kind === 'stl') return saveFile('model.stl', toStl(v.THREE, w), 'model/stl');
    if (kind === 'png') {
      gizmo.current?.getHelper().removeFromParent();
      v.renderer.render(v.scene, v.camera);
      const url = v.renderer.domElement.toDataURL('image/png');
      if (gizmo.current) v.scene.add(gizmo.current.getHelper());
      const bytes = Uint8Array.from(atob(url.split(',')[1] ?? ''), (c) => c.charCodeAt(0));
      return saveFile('scene.png', bytes, 'image/png');
    }
    if (kind === 'obj') {
      const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
      return saveFile('model.obj', new OBJExporter().parse(w), 'text/plain');
    }
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    const glb = (await new GLTFExporter().parseAsync(w, { binary: true })) as ArrayBuffer;
    return saveFile('model.glb', new Uint8Array(glb), 'model/gltf-binary');
  };
  const importModel = async () => {
    const f = await pickFile('.glb,.gltf,.stl,.obj');
    const v = view.current;
    const w = world.current;
    if (!f || !v || !w) return;
    const name = f.name.toLowerCase();
    let object: ThreeNS.Object3D;
    if (name.endsWith('.stl')) {
      const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
      const g = new STLLoader().parse(await f.arrayBuffer());
      g.computeVertexNormals();
      object = new v.THREE.Mesh(g, new v.THREE.MeshStandardMaterial({ color: look.colour }));
    } else if (name.endsWith('.obj')) {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
      object = new OBJLoader().parse(await f.text());
    } else {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      object = (await new GLTFLoader().parseAsync(await f.arrayBuffer(), '')).scene;
    }
    // Fit into a 2-unit box on the ground, and add the meshes as separate pieces.
    const box = new v.THREE.Box3().setFromObject(object);
    const size = box.getSize(new v.THREE.Vector3());
    const scale = 2 / Math.max(size.x, size.y, size.z, 1e-6);
    object.scale.multiplyScalar(scale);
    object.updateMatrixWorld(true);
    const fitted = new v.THREE.Box3().setFromObject(object);
    object.position.y -= fitted.min.y;
    object.updateMatrixWorld(true);
    const meshes: ThreeNS.Mesh[] = [];
    object.traverse((o) => {
      if ((o as ThreeNS.Mesh).isMesh) meshes.push(o as ThreeNS.Mesh);
    });
    for (const m of meshes) {
      m.updateMatrixWorld(true);
      m.matrixWorld.decompose(m.position, m.quaternion, m.scale);
      m.userData.shape = 'imported';
      m.name ||= f.name;
      w.add(m);
    }
    save();
  };

  return (
    <section class="ws-main" data-testid="paint3d">
      <div class="ws-toolbar">
        {SHAPES.map((s) => (
          <button key={s} type="button" class="button button-small" disabled={!ready} onClick={() => add(s)} data-testid={`p3-add-${s}`}>
            {s === 'text' ? 'Text' : s[0]?.toUpperCase() + s.slice(1)}
          </button>
        ))}
        <input value={text} size={10} aria-label="Text for the text shape" onInput={(e) => setText(e.currentTarget.value)} />
        <button type="button" class="button button-small button-quiet" disabled={!ready} onClick={() => void importModel()}>
          Import model…
        </button>
      </div>
      <div class="ws-toolbar">
        <Segmented
          value={mode}
          onChange={setMode}
          label="Handle"
          choices={[
            { value: 'translate', label: 'Move' },
            { value: 'rotate', label: 'Turn' },
            { value: 'scale', label: 'Stretch' },
          ]}
        />
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            class="bb-swatch"
            style={{ background: c, outline: c === look.colour ? '2px solid var(--accent, #2f81f7)' : 'none' }}
            aria-label={`Paint ${c}`}
            onClick={() => paint({ colour: c })}
          />
        ))}
        <input type="color" value={look.colour} aria-label="Custom colour" onInput={(e) => paint({ colour: e.currentTarget.value })} />
        <Segmented
          value={look.finish}
          onChange={(finish) => paint({ finish })}
          label="Finish"
          choices={[
            { value: 'matte', label: 'Matte' },
            { value: 'gloss', label: 'Gloss' },
            { value: 'metal', label: 'Metal' },
          ]}
        />
        <button type="button" class="button button-small button-quiet" disabled={!selected} onClick={duplicate}>
          Duplicate
        </button>
        <button type="button" class="button button-small button-quiet" disabled={!selected} onClick={remove}>
          Delete
        </button>
        <span class="grow ws-muted" data-testid="p3-count">
          {count} object{count === 1 ? '' : 's'}
          {selected ? ` · ${selected.name} selected` : ''}
        </span>
        {(['glb', 'stl', 'obj', 'png'] as const).map((k) => (
          <button key={k} type="button" class="button button-small button-quiet" disabled={!ready} onClick={() => void exportAs(k)}>
            {k.toUpperCase()}
          </button>
        ))}
      </div>
      <div ref={host} class="p3-view" />
      <p class="ws-muted">Click an object to pick it up, then drag the arrows, rings or boxes. Drag empty space to orbit, scroll to zoom, right-drag to pan. The scene is kept on this computer.</p>
    </section>
  );
}

export default defineWorkspaceTool(Paint3d);
