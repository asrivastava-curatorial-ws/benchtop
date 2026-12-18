/**
 * Tree Generator: the ThreeJSTreeGen library (ProcThreeTree, MIT) inside Benchtop.  Pick one of its
 * 1,800-odd plants, grow it from a seed at the height you want, let the wind move it, plant a grove,
 * and save GLB or OBJ models, a picture or the recipe; the library itself is offered for your own
 * three.js projects.  TreeGen Studio, the full editor, is a separate bundled tool.
 */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type * as ThreeNS from 'three';
import { navigate, toolHref } from '../../app/router';
import { copyText, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { usePersistentState } from './_shared';

type TreeLib = typeof import('threejs-tree-gen');
type Species = { readonly name: string; readonly botanicalName?: string; readonly kind: string; readonly height?: number; readonly regions?: readonly string[] };

interface Settings {
  readonly species: string;
  readonly seed: number;
  readonly height: number;
  readonly wind: number;
  readonly grove: number;
}

const DEFAULTS: Settings = { species: 'English Oak', seed: 334, height: 10, wind: 0.4, grove: 1 };
const KINDS = ['tree', 'shrub', 'flower', 'grass', 'fern', 'crop', 'fungus', 'cactus'];
const LIBRARY_URL = 'https://github.com/SamG-Coder/ProcThreeTree/releases/download/v2.19.0/threejs-tree-gen-2.19.0.tgz';

/**
 * The plants' textures are raw pixel data, which three's glTF exporter cannot draw; an export copy
 * gets the same pixels as canvases (same orientation, so the leaves keep their cut-outs).
 */
function readableCopy(THREE: typeof ThreeNS, group: ThreeNS.Object3D): ThreeNS.Object3D {
  const done = new Map<ThreeNS.Texture, ThreeNS.Texture | null>();
  const readable = (t: ThreeNS.Texture | null): ThreeNS.Texture | null => {
    if (!t || !(t as ThreeNS.DataTexture).isDataTexture) return t;
    const known = done.get(t);
    if (known !== undefined) return known;
    const img = t.image as { data?: ArrayLike<number>; width: number; height: number };
    let out: ThreeNS.Texture | null = null;
    const data = img.data;
    if ((data instanceof Uint8Array || data instanceof Uint8ClampedArray) && data.length === img.width * img.height * 4) {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data), img.width, img.height), 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.flipY = t.flipY;
      tex.colorSpace = t.colorSpace;
      tex.wrapS = t.wrapS;
      tex.wrapT = t.wrapT;
      tex.repeat.copy(t.repeat);
      tex.offset.copy(t.offset);
      tex.name = t.name;
      out = tex;
    }
    done.set(t, out);
    return out;
  };
  const keys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap'] as const;
  const copy = group.clone(true);
  copy.traverse((o) => {
    const mesh = o as ThreeNS.Mesh;
    if (!mesh.isMesh) return;
    const swap = (m: ThreeNS.Material): ThreeNS.Material => {
      const c = m.clone() as ThreeNS.MeshStandardMaterial;
      for (const key of keys) if (c[key]) c[key] = readable(c[key]);
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
  });
  return copy;
}

const SNIPPET = `import { ThreeJSTreeGen } from 'threejs-tree-gen'

const tree = new ThreeJSTreeGen({ species: 'English Oak', seed: 334, height: 10 })
scene.add(tree)
// In your animation loop:
tree.updateWind(elapsedSeconds, 0.5)`;

interface Stage {
  readonly THREE: typeof ThreeNS;
  readonly renderer: ThreeNS.WebGLRenderer;
  readonly scene: ThreeNS.Scene;
  readonly camera: ThreeNS.PerspectiveCamera;
  readonly controls: { update(): void; target: ThreeNS.Vector3; dispose(): void };
  readonly group: ThreeNS.Group;
  dispose(): void;
}

function TreeGenerator({ toolId }: { toolId: string }) {
  const [settings, setSettings] = usePersistentState<Settings>(
    toolId,
    (stored) => ({ ...DEFAULTS, ...(stored as Partial<Settings> | undefined) }),
    (s) => ({ ...s }),
  );
  const [lib, setLib] = useState<TreeLib | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('tree');
  const [stats, setStats] = useState<{ triangles: number; leaves: number } | null>(null);
  const [error, setError] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const trees = useRef<{ dispose(): void; updateWind(s: number, a: number): void; recipe?: unknown }[]>([]);

  useEffect(() => {
    void import('threejs-tree-gen').then(
      (m) => setLib(m),
      (e: unknown) => setError(`The tree library could not be loaded: ${e instanceof Error ? e.message : String(e)}`),
    );
  }, []);

  // The 3D stage: renderer, lights, ground and orbit controls.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let live = true;
    let frame = 0;
    void Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]).then(([THREE, { OrbitControls }]) => {
      if (!live) return;
      let renderer: ThreeNS.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      } catch {
        setError('The 3D view needs WebGL, which this system does not offer.');
        return;
      }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.shadowMap.enabled = true;
      el.append(renderer.domElement);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xcfe3f1);
      scene.fog = new THREE.Fog(0xcfe3f1, 60, 160);
      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
      camera.position.set(14, 7, 16);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 4, 0);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6b3a, 1.6));
      const sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
      sun.position.set(18, 30, 12);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25 });
      scene.add(sun);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 64), new THREE.MeshStandardMaterial({ color: 0x7c9a52, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);
      const group = new THREE.Group();
      scene.add(group);
      const resize = () => {
        const w = el.clientWidth || 640;
        const h = Math.max(320, Math.round(Math.min(window.innerHeight * 0.66, w * 0.62)));
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(el);
      resize();
      const clock = new THREE.Clock();
      const loop = () => {
        const t = clock.getElapsedTime();
        for (const tree of trees.current) tree.updateWind(t, stage.current ? currentWind.current : 0);
        controls.update();
        renderer.render(scene, camera);
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
      stage.current = {
        THREE,
        renderer,
        scene,
        camera,
        controls,
        group,
        dispose() {
          cancelAnimationFrame(frame);
          observer.disconnect();
          controls.dispose();
          ground.geometry.dispose();
          (ground.material as ThreeNS.Material).dispose();
          renderer.dispose();
          renderer.domElement.remove();
        },
      };
      setVersion((n) => n + 1);
    });
    return () => {
      live = false;
      for (const tree of trees.current) tree.dispose();
      trees.current = [];
      stage.current?.dispose();
      stage.current = null;
    };
  }, []);

  const currentWind = useRef(settings.wind);
  currentWind.current = settings.wind;
  const [version, setVersion] = useState(0);

  // Grow the tree (or the grove) whenever the settings change.
  useEffect(() => {
    const s = stage.current;
    if (!lib || !s) return;
    try {
      for (const tree of trees.current) tree.dispose();
      s.group.clear();
      trees.current = [];
      let triangles = 0;
      let leaves = 0;
      const count = Math.max(1, Math.min(25, Math.round(settings.grove)));
      for (let i = 0; i < count; i++) {
        const tree = new lib.ThreeJSTreeGen({ species: settings.species, seed: settings.seed + i * 7919, height: settings.height * (i === 0 ? 1 : 0.8 + ((i * 37) % 40) / 100) });
        const angle = i * 2.39996;
        const r = i === 0 ? 0 : Math.sqrt(i) * settings.height * 0.75;
        tree.position.set(Math.cos(angle) * r, 0, Math.sin(angle) * r);
        tree.traverse((o) => {
          if ((o as ThreeNS.Mesh).isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        s.group.add(tree);
        trees.current.push(tree as never);
        triangles += tree.stats?.triangles ?? 0;
        leaves += tree.stats?.leaves ?? 0;
      }
      setStats({ triangles, leaves });
      setError('');
      const reach = Math.max(settings.height, count > 1 ? Math.sqrt(count) * settings.height * 0.9 : 0);
      s.camera.position.set(reach * 1.3 + 3, settings.height * 0.7 + 1, reach * 1.5 + 4);
      s.controls.target.set(0, settings.height * 0.45, 0);
    } catch (e) {
      setError(`This plant could not be grown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [lib, version, settings.species, settings.seed, settings.height, settings.grove]);

  const species = useMemo<Species[]>(() => {
    if (!lib) return [];
    const list = lib.findSpecies({ search: query.trim(), kind }) as unknown as Species[];
    return list.slice(0, 200);
  }, [lib, query, kind]);
  const current = useMemo(() => (lib ? ((lib.speciesCatalog as unknown as Species[]).find((x) => x.name === settings.species) ?? null) : null), [lib, settings.species]);

  const exportModel = (format: 'glb' | 'obj') =>
    attempt(async () => {
      const s = stage.current;
      if (!s) return;
      if (format === 'glb') {
        const [{ GLTFExporter }, THREE] = await Promise.all([import('three/examples/jsm/exporters/GLTFExporter.js'), import('three')]);
        const result = await new GLTFExporter().parseAsync(readableCopy(THREE, s.group), { binary: true });
        await saveFile(`${settings.species.replace(/\s+/g, '-')}-${settings.seed}.glb`, new Uint8Array(result as ArrayBuffer), 'model/gltf-binary');
      } else {
        const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
        await saveFile(`${settings.species.replace(/\s+/g, '-')}-${settings.seed}.obj`, new OBJExporter().parse(s.group), 'text/plain');
      }
    });

  const picture = () =>
    attempt(async () => {
      const s = stage.current;
      if (!s) return;
      s.renderer.render(s.scene, s.camera);
      const blob = await new Promise<Blob | null>((resolve) => s.renderer.domElement.toBlob(resolve, 'image/png'));
      if (blob) await saveFile(`${settings.species.replace(/\s+/g, '-')}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
    });

  const set = (change: Partial<Settings>) => setSettings((s) => ({ ...s, ...change }));

  return (
    <div class="tool tgn-tool" data-testid="tool" data-state={lib ? 'done' : 'idle'}>
      <div class="tgn-layout">
        <aside class="tgn-side">
          <input
            class="input input-small"
            type="search"
            placeholder="Search 1,800 plants (oak, banyan, neem…)"
            aria-label="Search plants"
            value={query}
            data-testid="tgn-search"
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <select class="select select-small" aria-label="Kind of plant" value={kind} onChange={(e) => setKind(e.currentTarget.value)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k.charAt(0).toUpperCase() + k.slice(1)}s
              </option>
            ))}
          </select>
          <ul class="tgn-list" data-testid="tgn-species">
            {!lib && <li class="tone-muted">Loading the library…</li>}
            {species.map((sp) => (
              <li key={sp.name}>
                <button type="button" class={`tgn-item${sp.name === settings.species ? ' is-active' : ''}`} onClick={() => set({ species: sp.name, height: sp.height ?? settings.height })}>
                  <span>{sp.name}</span>
                  {sp.botanicalName && <span class="tone-muted tgn-latin">{sp.botanicalName}</span>}
                </button>
              </li>
            ))}
            {lib && !species.length && <li class="tone-muted">No plant matches.</li>}
          </ul>
        </aside>
        <div class="tgn-main">
          <div class="tgn-bar">
            <strong data-testid="tgn-name">{settings.species}</strong>
            {current?.botanicalName && <em class="tone-muted">{current.botanicalName}</em>}
            <span class="tgn-grow" />
            {stats && (
              <span class="tone-muted tgn-stats" data-testid="tgn-stats">
                {stats.triangles.toLocaleString('en-IN')} triangles, {stats.leaves.toLocaleString('en-IN')} leaves
              </span>
            )}
          </div>
          <div ref={host} class="tgn-view" data-testid="tgn-view" aria-label="The plant in 3D: drag to turn, scroll to zoom" role="img" />
          {error && <p class="tone-bad">{error}</p>}
          <div class="tgn-controls">
            <label class="tgn-field">
              <span class="control-label">Seed</span>
              <span class="tgn-row">
                <input class="input input-small" type="number" value={settings.seed} data-testid="tgn-seed" onChange={(e) => set({ seed: Math.floor(Number(e.currentTarget.value) || 0) })} />
                <button type="button" class="button button-small button-quiet" onClick={() => set({ seed: Math.floor(Math.random() * 100_000) })}>
                  Another
                </button>
              </span>
            </label>
            <label class="tgn-field">
              <span class="control-label">Height ({settings.height.toFixed(1)} m)</span>
              <input type="range" min={0.3} max={60} step={0.1} value={settings.height} onChange={(e) => set({ height: Number(e.currentTarget.value) })} />
            </label>
            <label class="tgn-field">
              <span class="control-label">Wind</span>
              <input type="range" min={0} max={1.5} step={0.05} value={settings.wind} onInput={(e) => set({ wind: Number(e.currentTarget.value) })} />
            </label>
            <label class="tgn-field">
              <span class="control-label">
                Grove ({settings.grove} plant{settings.grove === 1 ? '' : 's'})
              </span>
              <input type="range" min={1} max={25} step={1} value={settings.grove} onChange={(e) => set({ grove: Number(e.currentTarget.value) })} />
            </label>
          </div>
          <div class="button-row">
            <button type="button" class="button button-small" data-testid="tgn-glb" onClick={() => void exportModel('glb')}>
              Save GLB
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => void exportModel('obj')}>
              Save OBJ
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => void picture()}>
              Save picture
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() =>
                void saveFile(
                  `${settings.species.replace(/\s+/g, '-')}-recipe.json`,
                  JSON.stringify({ species: settings.species, seed: settings.seed, height: settings.height }, null, 2),
                  'application/json',
                )
              }
            >
              Save recipe
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => navigate(toolHref('treegen-studio'))}>
              Open TreeGen Studio
            </button>
          </div>
          <details class="tgn-library">
            <summary>Use the library in your own three.js project</summary>
            <p class="tone-muted">ThreeJSTreeGen 2.19.0 (MIT, by SamG-Coder) needs three.js 0.187. Download it, then install it beside three.js:</p>
            {[`curl -L -O ${LIBRARY_URL}`, 'npm install three@0.187.0 ./threejs-tree-gen-2.19.0.tgz'].map((c) => (
              <div key={c} class="tgn-row tgn-command">
                <code class="mono">{c}</code>
                <button type="button" class="button button-small button-quiet" onClick={() => void attempt(async () => copyText(c).then(() => notify('Copied.')))}>
                  Copy
                </button>
              </div>
            ))}
            <pre class="tgn-code mono">{SNIPPET}</pre>
          </details>
        </div>
      </div>
    </div>
  );
}

export default defineCustomTool(TreeGenerator);
