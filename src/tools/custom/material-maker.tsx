/** Procedural PBR materials from a node graph: noise, cells, bricks and blends into colour, roughness, height and normal maps. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { type GNode, type GraphDoc, NodeEditor, type NodeKind, newId, topoOrder } from './_nodes';

type Data = Record<string, string | number>;
/** A texture: grey values (one channel) or RGB, 0…1, size × size. */
export interface Tex {
  readonly size: number;
  readonly channels: 1 | 3;
  readonly data: Float32Array;
}

const SIZE = 192;

const KINDS: Record<string, NodeKind<Data> & { defaults: Data }> = {
  noise: { title: 'Noise (fBm)', inputs: [], outputs: ['grey'], color: '#2b8790', defaults: { scale: 6, octaves: 5, seed: 1 } },
  cells: { title: 'Cells (Voronoi)', inputs: [], outputs: ['grey'], color: '#2b8790', defaults: { scale: 8, seed: 3 } },
  bricks: { title: 'Bricks', inputs: [], outputs: ['grey'], color: '#2b8790', defaults: { rows: 8, columns: 4, mortar: 0.06 } },
  gradient: { title: 'Gradient', inputs: [], outputs: ['grey'], color: '#2b8790', defaults: { kind: 'linear', angle: 0 } },
  levels: { title: 'Levels', inputs: ['in'], outputs: ['grey'], defaults: { low: 0.2, high: 0.8, gamma: 1 } },
  blend: { title: 'Blend', inputs: ['a', 'b'], outputs: ['out'], defaults: { mode: 'multiply', amount: 1 } },
  colorize: { title: 'Colourise', inputs: ['grey'], outputs: ['rgb'], defaults: { dark: '#3b2414', light: '#c98a4b' } },
  normal: { title: 'Normal map', inputs: ['height'], outputs: ['rgb'], defaults: { strength: 4 } },
  output: { title: 'Material output', inputs: ['albedo', 'roughness', 'height', 'normal'], outputs: [], color: '#c46a1d', width: 200, defaults: {} },
};

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Tileable value noise. */
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const s = (t: number) => t * t * (3 - 2 * t);
  const h = (i: number, j: number) => hash(((i % period) + period) % period, ((j % period) + period) % period, seed);
  const a = h(x0, y0) + (h(x0 + 1, y0) - h(x0, y0)) * s(fx);
  const b = h(x0, y0 + 1) + (h(x0 + 1, y0 + 1) - h(x0, y0 + 1)) * s(fx);
  return a + (b - a) * s(fy);
}

const grey = (size: number, f: (u: number, v: number) => number): Tex => {
  const data = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data[y * size + x] = Math.min(1, Math.max(0, f(x / size, y / size)));
  return { size, channels: 1, data };
};

const hex = (c: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const n = Number.parseInt(m?.[1] ?? '808080', 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const sampleGrey = (t: Tex, i: number): number => (t.channels === 1 ? (t.data[i] ?? 0) : ((t.data[i * 3] ?? 0) + (t.data[i * 3 + 1] ?? 0) + (t.data[i * 3 + 2] ?? 0)) / 3);

export function evaluate(doc: GraphDoc<Data>, size = SIZE): Map<string, Tex> {
  const out = new Map<string, Tex>();
  const input = (node: GNode<Data>, port: string): Tex | undefined => {
    const e = doc.edges.find((x) => x.to.node === node.id && x.to.port === port);
    return e ? out.get(e.from.node) : undefined;
  };
  for (const node of topoOrder(doc)) {
    const d = node.data;
    let t: Tex | undefined;
    switch (node.type) {
      case 'noise': {
        const scale = Math.max(1, Math.round(Number(d.scale ?? 6)));
        const oct = Math.max(1, Math.min(8, Math.round(Number(d.octaves ?? 5))));
        t = grey(size, (u, v) => {
          let sum = 0;
          let amp = 0.5;
          let norm = 0;
          for (let o = 0; o < oct; o++) {
            const p = scale * 2 ** o;
            sum += amp * valueNoise(u * p, v * p, p, Number(d.seed ?? 1) + o);
            norm += amp;
            amp /= 2;
          }
          return sum / norm;
        });
        break;
      }
      case 'cells': {
        const n = Math.max(1, Math.round(Number(d.scale ?? 8)));
        const seed = Number(d.seed ?? 3);
        t = grey(size, (u, v) => {
          const cx = Math.floor(u * n);
          const cy = Math.floor(v * n);
          let best = 9;
          for (let j = -1; j <= 1; j++)
            for (let i = -1; i <= 1; i++) {
              const gx = cx + i;
              const gy = cy + j;
              const px = (gx + hash(((gx % n) + n) % n, ((gy % n) + n) % n, seed)) / n;
              const py = (gy + hash(((gx % n) + n) % n, ((gy % n) + n) % n, seed + 7)) / n;
              best = Math.min(best, Math.hypot(u - px, v - py) * n);
            }
          return best;
        });
        break;
      }
      case 'bricks': {
        const rows = Math.max(1, Math.round(Number(d.rows ?? 8)));
        const cols = Math.max(1, Math.round(Number(d.columns ?? 4)));
        const m = Number(d.mortar ?? 0.06);
        t = grey(size, (u, v) => {
          const row = Math.floor(v * rows);
          const shift = row % 2 ? 0.5 / cols : 0;
          const fu = ((u + shift) * cols) % 1;
          const fv = (v * rows) % 1;
          const edge = Math.min(fu, 1 - fu, (fv * cols) / rows, ((1 - fv) * cols) / rows);
          return edge < m ? 0 : Math.min(1, 0.75 + 0.25 * hash(Math.floor((u + shift) * cols), row, 5));
        });
        break;
      }
      case 'gradient': {
        const a = (Number(d.angle ?? 0) * Math.PI) / 180;
        t = d.kind === 'radial' ? grey(size, (u, v) => 1 - Math.hypot(u - 0.5, v - 0.5) * 2) : grey(size, (u, v) => 0.5 + ((u - 0.5) * Math.cos(a) + (v - 0.5) * Math.sin(a)));
        break;
      }
      case 'levels': {
        const src = input(node, 'in');
        if (!src) break;
        const lo = Number(d.low ?? 0);
        const hi = Number(d.high ?? 1);
        const g = Number(d.gamma ?? 1);
        const data = new Float32Array(src.size * src.size);
        for (let i = 0; i < data.length; i++) data[i] = Math.min(1, Math.max(0, (sampleGrey(src, i) - lo) / (hi - lo || 1))) ** (1 / (g || 1));
        t = { size: src.size, channels: 1, data };
        break;
      }
      case 'blend': {
        const a = input(node, 'a');
        const b = input(node, 'b');
        if (!a) break;
        if (!b) {
          t = a;
          break;
        }
        const ch = Math.max(a.channels, b.channels) as 1 | 3;
        const data = new Float32Array(a.size * a.size * ch);
        const amount = Number(d.amount ?? 1);
        for (let i = 0; i < a.size * a.size; i++)
          for (let c = 0; c < ch; c++) {
            const x = a.channels === 3 ? (a.data[i * 3 + c] ?? 0) : (a.data[i] ?? 0);
            const y = b.channels === 3 ? (b.data[i * 3 + c] ?? 0) : (b.data[i] ?? 0);
            const m =
              d.mode === 'add'
                ? Math.min(1, x + y)
                : d.mode === 'screen'
                  ? 1 - (1 - x) * (1 - y)
                  : d.mode === 'max'
                    ? Math.max(x, y)
                    : d.mode === 'min'
                      ? Math.min(x, y)
                      : d.mode === 'mix'
                        ? y
                        : x * y;
            data[i * ch + c] = x + (m - x) * amount;
          }
        t = { size: a.size, channels: ch, data };
        break;
      }
      case 'colorize': {
        const src = input(node, 'grey');
        if (!src) break;
        const c0 = hex(String(d.dark ?? '#000000'));
        const c1 = hex(String(d.light ?? '#ffffff'));
        const data = new Float32Array(src.size * src.size * 3);
        for (let i = 0; i < src.size * src.size; i++) {
          const g = sampleGrey(src, i);
          for (let c = 0; c < 3; c++) data[i * 3 + c] = (c0[c] ?? 0) + ((c1[c] ?? 0) - (c0[c] ?? 0)) * g;
        }
        t = { size: src.size, channels: 3, data };
        break;
      }
      case 'normal': {
        const src = input(node, 'height');
        if (!src) break;
        const s = src.size;
        const k = Number(d.strength ?? 4);
        const h = (x: number, y: number) => sampleGrey(src, (((y % s) + s) % s) * s + (((x % s) + s) % s));
        const data = new Float32Array(s * s * 3);
        for (let y = 0; y < s; y++)
          for (let x = 0; x < s; x++) {
            const dx = (h(x + 1, y) - h(x - 1, y)) * k;
            const dy = (h(x, y + 1) - h(x, y - 1)) * k;
            const len = Math.hypot(dx, dy, 1);
            const i = (y * s + x) * 3;
            data[i] = (-dx / len) * 0.5 + 0.5;
            data[i + 1] = (-dy / len) * 0.5 + 0.5;
            data[i + 2] = (1 / len) * 0.5 + 0.5;
          }
        t = { size: s, channels: 3, data };
        break;
      }
      default:
        break;
    }
    if (t) out.set(node.id, t);
  }
  return out;
}

export function toImageData(t: Tex): ImageData {
  const img = new ImageData(t.size, t.size);
  for (let i = 0; i < t.size * t.size; i++) {
    for (let c = 0; c < 3; c++) img.data[i * 4 + c] = Math.round((t.channels === 3 ? (t.data[i * 3 + c] ?? 0) : (t.data[i] ?? 0)) * 255);
    img.data[i * 4 + 3] = 255;
  }
  return img;
}

function Swatch({ tex, label }: { tex?: Tex | undefined; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!tex || !ref.current) return;
    ref.current.width = tex.size;
    ref.current.height = tex.size;
    ref.current.getContext('2d')?.putImageData(toImageData(tex), 0, 0);
  }, [tex]);
  return tex ? <canvas ref={ref} title={label} style={{ width: '100%' }} /> : <span class="ws-muted">Connect an input</span>;
}

/** A shaded sphere using the albedo, normal and roughness maps, drawn in 2-D. */
function Sphere({ maps }: { maps: { albedo?: Tex | undefined; normal?: Tex | undefined; roughness?: Tex | undefined } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const n = 220;
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(n, n);
    const light = [-0.5, -0.6, 0.62];
    const ll = Math.hypot(light[0] ?? 0, light[1] ?? 0, light[2] ?? 0);
    const L = light.map((v) => v / ll) as [number, number, number];
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const px = (x / n) * 2 - 1;
        const py = (y / n) * 2 - 1;
        const r2 = px * px + py * py;
        const k = (y * n + x) * 4;
        if (r2 > 1) {
          img.data[k + 3] = 0;
          continue;
        }
        const pz = Math.sqrt(1 - r2);
        const u = 0.5 + Math.atan2(px, pz) / (2 * Math.PI);
        const v = 0.5 + Math.asin(py) / Math.PI;
        const idx = (t?: Tex) => (t ? (Math.floor(v * t.size) % t.size) * t.size + (Math.floor(u * t.size * 2) % t.size) : 0);
        let nx = px;
        let ny = py;
        let nz = pz;
        if (maps.normal) {
          const i = idx(maps.normal) * 3;
          const tx = (maps.normal.data[i] ?? 0.5) * 2 - 1;
          const ty = (maps.normal.data[i + 1] ?? 0.5) * 2 - 1;
          nx += tx * 0.6;
          ny += ty * 0.6;
          const len = Math.hypot(nx, ny, nz);
          nx /= len;
          ny /= len;
          nz /= len;
        }
        const diffuse = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
        const rough = maps.roughness ? sampleGrey(maps.roughness, idx(maps.roughness)) : 0.6;
        const hz = L[2] + 1;
        const hl = Math.hypot(L[0], L[1], hz);
        const spec = Math.max(0, (nx * L[0] + ny * L[1] + nz * hz) / hl) ** (2 + (1 - rough) * 120) * (1 - rough);
        const ai = idx(maps.albedo);
        for (let c = 0; c < 3; c++) {
          const base = maps.albedo ? (maps.albedo.channels === 3 ? (maps.albedo.data[ai * 3 + c] ?? 0.5) : (maps.albedo.data[ai] ?? 0.5)) : 0.7;
          img.data[k + c] = Math.min(255, (base * (0.15 + 0.85 * diffuse) + spec) * 255);
        }
        img.data[k + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  }, [maps.albedo, maps.normal, maps.roughness]);
  return <canvas ref={ref} style={{ width: '220px', height: '220px' }} data-testid="mm-sphere" />;
}

function starter(): GraphDoc<Data> {
  const n = (id: string, type: string, x: number, y: number, data: Data = {}): GNode<Data> => ({ id, type, x, y, data: { ...(KINDS[type]?.defaults ?? {}), ...data } });
  const e = (from: string, fport: string, to: string, tport: string) => ({ id: newId('e'), from: { node: from, port: fport }, to: { node: to, port: tport } });
  return {
    nodes: [
      n('b', 'bricks', 20, 20),
      n('nz', 'noise', 20, 300, { scale: 8 }),
      n('mix', 'blend', 260, 160),
      n('col', 'colorize', 500, 20),
      n('nm', 'normal', 500, 300),
      n('lv', 'levels', 260, 420, { low: 0.1, high: 0.9 }),
      n('out', 'output', 740, 120),
    ],
    edges: [
      e('b', 'grey', 'mix', 'a'),
      e('nz', 'grey', 'mix', 'b'),
      e('mix', 'out', 'col', 'grey'),
      e('mix', 'out', 'nm', 'height'),
      e('col', 'rgb', 'out', 'albedo'),
      e('nm', 'rgb', 'out', 'normal'),
      e('nz', 'grey', 'lv', 'in'),
      e('lv', 'grey', 'out', 'roughness'),
      e('mix', 'out', 'out', 'height'),
    ],
  };
}

function MaterialMaker() {
  const [doc, setDoc] = useState<GraphDoc<Data>>(starter);
  const [selected, setSelected] = useState('');
  const [texs, setTexs] = useState(() => evaluate(doc));
  useEffect(() => {
    const timer = setTimeout(() => setTexs(evaluate(doc)), 150);
    return () => clearTimeout(timer);
  }, [doc]);
  const output = doc.nodes.find((n) => n.type === 'output');
  const mapOf = (port: string): Tex | undefined => {
    const e = doc.edges.find((x) => x.to.node === output?.id && x.to.port === port);
    return e ? texs.get(e.from.node) : undefined;
  };
  const set = (id: string, key: string, value: string | number): void => setDoc({ ...doc, nodes: doc.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, [key]: value } } : n)) });
  const exportMaps = async (size: number): Promise<void> => {
    const full = evaluate(doc, size);
    for (const port of ['albedo', 'roughness', 'height', 'normal']) {
      const e = doc.edges.find((x) => x.to.node === output?.id && x.to.port === port);
      const t = e ? full.get(e.from.node) : undefined;
      if (!t) continue;
      const canvas = new OffscreenCanvas(t.size, t.size);
      canvas.getContext('2d')?.putImageData(toImageData(t), 0, 0);
      await saveFile(`material_${port}.png`, await canvas.convertToBlob({ type: 'image/png' }), 'image/png');
    }
  };
  return (
    <section class="ws-main" data-testid="material-maker">
      <div class="ws-toolbar">
        <select
          aria-label="Add a node"
          onChange={(e) => {
            const type = e.currentTarget.value;
            e.currentTarget.value = '';
            const kind = KINDS[type];
            if (!kind) return;
            setDoc({ ...doc, nodes: [...doc.nodes, { id: newId(), type, x: 60, y: 520, data: { ...kind.defaults } }] });
          }}
        >
          <option value="">Add a node…</option>
          {Object.entries(KINDS)
            .filter(([k]) => k !== 'output')
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v.title}
              </option>
            ))}
        </select>
        <span class="grow" />
        <button type="button" class="button button-small" onClick={() => void exportMaps(1024)}>
          Export maps (1024 px PNG)
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 240px', gap: '10px' }}>
        <NodeEditor<Data>
          doc={doc}
          kinds={KINDS}
          onChange={setDoc}
          selected={selected}
          onSelect={setSelected}
          height={620}
          multiInput
          body={(node) => (
            <>
              {Object.entries(node.data).map(([key, value]) => {
                const update = (v: string | number) => set(node.id, key, v);
                if (key === 'mode')
                  return (
                    <label key={key}>
                      {key}{' '}
                      <select value={String(value)} onChange={(e) => update(e.currentTarget.value)}>
                        {['multiply', 'add', 'screen', 'max', 'min', 'mix'].map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                  );
                if (key === 'kind')
                  return (
                    <label key={key}>
                      {key}{' '}
                      <select value={String(value)} onChange={(e) => update(e.currentTarget.value)}>
                        <option>linear</option>
                        <option>radial</option>
                      </select>
                    </label>
                  );
                if (typeof value === 'number')
                  return (
                    <label key={key}>
                      {key} <input type="number" step={value < 2 ? 0.05 : 1} value={value} onInput={(e) => update(Number(e.currentTarget.value))} />
                    </label>
                  );
                if (String(value).startsWith('#'))
                  return (
                    <label key={key}>
                      {key} <input type="color" value={String(value)} onInput={(e) => update(e.currentTarget.value)} />
                    </label>
                  );
                return (
                  <label key={key}>
                    {key} <input type="text" value={String(value)} onInput={(e) => update(e.currentTarget.value)} />
                  </label>
                );
              })}
              {node.type !== 'output' && <Swatch tex={texs.get(node.id)} />}
            </>
          )}
        />
        <div class="ws-side">
          <strong>Preview</strong>
          <Sphere maps={{ albedo: mapOf('albedo'), normal: mapOf('normal'), roughness: mapOf('roughness') }} />
          <span class="ws-muted">Albedo, normal and roughness from the output node, lit from the upper left. Textures tile seamlessly.</span>
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(MaterialMaker);
