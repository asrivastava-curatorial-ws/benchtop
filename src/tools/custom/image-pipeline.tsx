/** Image processing as a graph of OpenCV-style operations, previewed at every step. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { adjust, blend, blobs, canny, equalise, fromGrey, gaussian, greyscale, type Img, morphology, resize, sobel, threshold } from '../../lib/imageops';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { type GNode, type GraphDoc, NodeEditor, type NodeKind, newId, topoOrder } from './_nodes';

type Data = Record<string, string | number | boolean>;

const KINDS: Record<string, NodeKind<Data> & { defaults: Data }> = {
  source: { title: 'Image', inputs: [], outputs: ['image'], color: '#2b8790', defaults: {} },
  grey: { title: 'Greyscale', inputs: ['image'], outputs: ['image'], defaults: {} },
  blur: { title: 'Gaussian blur', inputs: ['image'], outputs: ['image'], defaults: { sigma: 2 } },
  adjust: { title: 'Brightness / contrast', inputs: ['image'], outputs: ['image'], defaults: { brightness: 0, contrast: 0, invert: false } },
  equalise: { title: 'Equalise histogram', inputs: ['image'], outputs: ['image'], defaults: {} },
  threshold: { title: 'Threshold', inputs: ['image'], outputs: ['image'], defaults: { level: 'otsu', invert: false } },
  sobel: { title: 'Sobel edges', inputs: ['image'], outputs: ['image'], defaults: {} },
  canny: { title: 'Canny edges', inputs: ['image'], outputs: ['image'], defaults: { low: 30, high: 80 } },
  morph: { title: 'Morphology', inputs: ['image'], outputs: ['image'], defaults: { op: 'open', radius: 2 } },
  resize: { title: 'Resize', inputs: ['image'], outputs: ['image'], defaults: { scale: 0.5 } },
  blend: { title: 'Blend', inputs: ['base', 'top'], outputs: ['image'], defaults: { mode: 'multiply', amount: 1 } },
  blobs: { title: 'Find blobs', inputs: ['binary'], outputs: ['image'], defaults: { minArea: 30 } },
  output: { title: 'Output', inputs: ['image'], outputs: [], color: '#c46a1d', defaults: {} },
};

function starter(): GraphDoc<Data> {
  const nodes: GNode<Data>[] = [
    { id: 'src', type: 'source', x: 20, y: 30, data: {} },
    { id: 'g', type: 'grey', x: 240, y: 30, data: {} },
    { id: 'b', type: 'blur', x: 240, y: 230, data: { sigma: 1.5 } },
    { id: 'c', type: 'canny', x: 460, y: 30, data: { low: 30, high: 80 } },
    { id: 'o', type: 'output', x: 680, y: 30, data: {} },
  ];
  const e = (from: string, to: string, port = 'image') => ({ id: newId('e'), from: { node: from, port: 'image' }, to: { node: to, port } });
  return { nodes, edges: [e('src', 'g'), e('g', 'b'), e('b', 'c'), e('c', 'o')] };
}

/** A built-in test card, so the pipeline has something to show before a picture is opened. */
function testCard(): Img {
  const canvas = new OffscreenCanvas(320, 220);
  const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
  const grad = ctx.createLinearGradient(0, 0, 320, 220);
  grad.addColorStop(0, '#2b6cb0');
  grad.addColorStop(1, '#f6ad55');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 320, 220);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(90, 110, 55, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1a202c';
  ctx.fillRect(170, 50, 110, 70);
  ctx.fillRect(190, 140, 30, 50);
  ctx.fillRect(240, 140, 30, 50);
  ctx.font = 'bold 26px sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('VITM', 186, 95);
  const d = ctx.getImageData(0, 0, 320, 220);
  return { width: d.width, height: d.height, data: d.data };
}

export function runPipeline(doc: GraphDoc<Data>, source: Img): Map<string, { img: Img | null; note: string }> {
  const results = new Map<string, { img: Img | null; note: string }>();
  const input = (node: GNode<Data>, port: string): Img | null => {
    const edge = doc.edges.find((e) => e.to.node === node.id && e.to.port === port);
    return edge ? (results.get(edge.from.node)?.img ?? null) : null;
  };
  for (const node of topoOrder(doc)) {
    const d = node.data;
    const spec = KINDS[node.type]?.inputs;
    const a = input(node, Array.isArray(spec) ? ((spec as string[])[0] ?? 'image') : 'image');
    let img: Img | null = null;
    let note = '';
    try {
      switch (node.type) {
        case 'source':
          img = source;
          note = `${source.width}×${source.height}`;
          break;
        case 'grey':
          img = a && greyscale(a);
          break;
        case 'blur':
          img = a && gaussian(a, Number(d.sigma ?? 2));
          break;
        case 'adjust':
          img = a && adjust(a, Number(d.brightness ?? 0), Number(d.contrast ?? 0), Boolean(d.invert));
          break;
        case 'equalise':
          img = a && equalise(a);
          break;
        case 'threshold':
          if (a) {
            const r = threshold(a, d.level === 'otsu' ? 'otsu' : Number(d.level), Boolean(d.invert));
            img = r.img;
            note = `level ${Math.round(r.level)}`;
          }
          break;
        case 'sobel':
          if (a) {
            const { mag } = sobel(a);
            const max = Math.max(1, ...mag);
            img = fromGrey(
              mag.map((v) => (v / max) * 255),
              a.width,
              a.height,
            );
          }
          break;
        case 'canny':
          img = a && canny(a, Number(d.low ?? 30), Number(d.high ?? 80));
          break;
        case 'morph':
          img = a && morphology(a, (d.op as 'erode' | 'dilate' | 'open' | 'close') ?? 'open', Math.max(1, Math.round(Number(d.radius ?? 1))));
          break;
        case 'resize':
          img = a && resize(a, Math.max(0.05, Math.min(4, Number(d.scale ?? 0.5))));
          break;
        case 'blend': {
          const b = input(node, 'top');
          img = a && b ? blend(a, b, String(d.mode ?? 'multiply'), Number(d.amount ?? 1)) : a;
          break;
        }
        case 'blobs':
          if (a) {
            const r = blobs(a, Number(d.minArea ?? 30));
            img = r.overlay;
            note = `${r.count} blob(s)`;
          }
          break;
        case 'output':
          img = a;
          if (a) note = `${a.width}×${a.height}`;
          break;
        default:
          break;
      }
      if (!img && node.type !== 'source') note ||= 'Connect an input';
    } catch (error) {
      note = error instanceof Error ? error.message : String(error);
    }
    results.set(node.id, { img, note });
  }
  return results;
}

function Thumb({ img }: { img: Img | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !img) return;
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  }, [img]);
  return img ? <canvas ref={ref} style={{ width: '100%' }} /> : null;
}

function ImagePipeline() {
  const [doc, setDoc] = useState<GraphDoc<Data>>(starter);
  const [selected, setSelected] = useState('');
  const [source, setSource] = useState<Img>(() => testCard());
  const [full, setFull] = useState<Img | null>(null);
  const preview = useMemo(() => (source.width > 360 ? resize(source, 360 / source.width) : source), [source]);
  const [results, setResults] = useState(() => runPipeline(doc, preview));
  useEffect(() => {
    const timer = setTimeout(() => setResults(runPipeline(doc, preview)), 120);
    return () => clearTimeout(timer);
  }, [doc, preview]);
  const open = async (): Promise<void> => {
    const file = await pickFile('image/*');
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    ctx.drawImage(bitmap, 0, 0);
    const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const img = { width: d.width, height: d.height, data: d.data };
    setFull(img);
    setSource(img);
  };
  const save = async (): Promise<void> => {
    const outputNode = doc.nodes.find((n) => n.type === 'output');
    if (!outputNode) return;
    const result = runPipeline(doc, full ?? source).get(outputNode.id)?.img;
    if (!result) return;
    const canvas = new OffscreenCanvas(result.width, result.height);
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(result.data), result.width, result.height), 0, 0);
    await saveFile('pipeline.png', await canvas.convertToBlob({ type: 'image/png' }), 'image/png');
  };
  const add = (type: string): void => {
    const kind = KINDS[type];
    if (!kind) return;
    const node: GNode<Data> = { id: newId(), type, x: 40 + Math.random() * 200, y: 300 + Math.random() * 80, data: { ...kind.defaults } };
    setDoc({ ...doc, nodes: [...doc.nodes, node] });
    setSelected(node.id);
  };
  const set = (id: string, key: string, value: string | number | boolean): void => setDoc({ ...doc, nodes: doc.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, [key]: value } } : n)) });
  const num = (node: GNode<Data>, key: string, label: string, step = 1) => (
    <label>
      {label} <input type="number" step={step} value={Number(node.data[key] ?? 0)} onInput={(e) => set(node.id, key, Number(e.currentTarget.value))} />
    </label>
  );
  return (
    <section class="ws-main" data-testid="image-pipeline">
      <div class="ws-toolbar">
        <button type="button" class="button button-small" onClick={() => void open()}>
          Open picture
        </button>
        <select
          aria-label="Add an operation"
          onChange={(e) => {
            add(e.currentTarget.value);
            e.currentTarget.value = '';
          }}
          data-testid="ip-add"
        >
          <option value="">Add an operation…</option>
          {Object.entries(KINDS)
            .filter(([k]) => k !== 'source')
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v.title}
              </option>
            ))}
        </select>
        <span class="grow" />
        <button type="button" class="button button-small" onClick={() => void save()}>
          Save output at full size
        </button>
      </div>
      <NodeEditor<Data>
        doc={doc}
        kinds={KINDS}
        onChange={setDoc}
        selected={selected}
        onSelect={setSelected}
        testId="ip-graph"
        height={560}
        body={(node) => {
          const r = results.get(node.id);
          const d = node.data;
          return (
            <>
              {node.type === 'blur' && num(node, 'sigma', 'σ', 0.5)}
              {node.type === 'adjust' && (
                <>
                  {num(node, 'brightness', 'Brightness')}
                  {num(node, 'contrast', 'Contrast')}
                  <label>
                    <input type="checkbox" checked={Boolean(d.invert)} onChange={(e) => set(node.id, 'invert', e.currentTarget.checked)} /> Invert
                  </label>
                </>
              )}
              {node.type === 'threshold' && (
                <label>
                  Level <input value={String(d.level ?? 'otsu')} onInput={(e) => set(node.id, 'level', e.currentTarget.value)} placeholder="otsu or 0–255" />
                </label>
              )}
              {node.type === 'canny' && (
                <>
                  {num(node, 'low', 'Low')}
                  {num(node, 'high', 'High')}
                </>
              )}
              {node.type === 'morph' && (
                <>
                  <select value={String(d.op)} onChange={(e) => set(node.id, 'op', e.currentTarget.value)} aria-label="Operation">
                    {['erode', 'dilate', 'open', 'close'].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  {num(node, 'radius', 'Radius')}
                </>
              )}
              {node.type === 'resize' && num(node, 'scale', 'Scale', 0.1)}
              {node.type === 'blend' && (
                <>
                  <select value={String(d.mode)} onChange={(e) => set(node.id, 'mode', e.currentTarget.value)} aria-label="Blend mode">
                    {['multiply', 'screen', 'difference', 'add', 'mask', 'normal'].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  {num(node, 'amount', 'Amount', 0.1)}
                </>
              )}
              {node.type === 'blobs' && num(node, 'minArea', 'Smallest area (px)')}
              <Thumb img={r?.img ?? null} />
              {r?.note && (
                <span class="ws-muted" data-testid="ip-note">
                  {r.note}
                </span>
              )}
            </>
          );
        }}
      />
      <p class="ws-muted">
        Drag from an output dot to an input dot to connect. Select a node or link and press Delete to remove it. Previews use a reduced copy; saving runs the pipeline at full size.
      </p>
    </section>
  );
}

export default defineWorkspaceTool(ImagePipeline);
