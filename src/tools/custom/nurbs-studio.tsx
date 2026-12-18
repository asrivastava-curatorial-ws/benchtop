/**
 * NURBS Studio: a modeller in the manner of Rhino and Grasshopper, Benchtop's own.  Commands by
 * Rhino's names typed or clicked (Line, Curve, Loft, Revolve, Sweep, Box, BooleanUnion,
 * FilletEdge, SubDBox…), four viewports with object snaps, layers, wireframe to rendered display;
 * NURBS of its own, solids from OpenCascade, SubD by Catmull–Clark; and a graph of components
 * with data trees, sliders, panels and scripts whose results can be baked into the model.
 * Files: its own .nurbs.json, Rhino .3dm, STEP, IGES, OBJ, STL, DXF and SVG.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { add, type NurbsCurve, type NurbsSurface, sub, type Vec3 } from '../../lib/nurbs/core';
import { readIges, writeDxf, writeIges, writeObj, writeStl } from '../../lib/nurbs/export';
import { type Category, COMPONENT_BY_ID, COMPONENTS, describe, geometryOf, type NodeData, type Solution, solveGraph, type Value } from '../../lib/nurbs/graph';
import {
  boundsOf,
  DEFAULT_LAYERS,
  edgeLook,
  faceLook,
  fromRhinoItems,
  kindName,
  LAYER_COLOURS,
  type Layer,
  type Look,
  layersFromRhino,
  lookOf,
  type Material,
  type ModelObject,
  make,
  meshItems,
  type ObjectKind,
  parsePoint,
  toRhinoItems,
} from '../../lib/nurbs/model';
import { type OcShape, occt } from '../../lib/nurbs/occt';
import { isDesktop, pickFile, readTextFile, saveFile } from '../../platform';
import { openToolWindow } from '../../platform/apps';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { type GNode, type GraphDoc, NodeEditor, type NodeKind, topoOrder } from './_nodes';
import { COMMAND_BY_NAME, COMMANDS, type Command, type CommandUI, findCommands } from './_nurbs-commands';
import type { DisplayMode, Scene3D, Snapping } from './_nurbs-view';
import { Segmented } from './_shared';

interface NurbsDoc {
  readonly version: 1;
  readonly title: string;
  readonly objects: readonly ModelObject[];
  readonly layers: readonly Layer[];
  readonly layer: string;
  readonly graph: GraphDoc<NodeData>;
}

const starter = (): NurbsDoc => ({ version: 1, title: 'Untitled', objects: [], layers: DEFAULT_LAYERS, layer: 'Default', graph: exampleGraph() });

function exampleGraph(): GraphDoc<NodeData> {
  const node = (id: string, type: string, x: number, y: number, extra: Partial<NodeData> = {}): GNode<NodeData> => ({ id, type, x, y, data: { type, ...extra } });
  return {
    nodes: [
      node('n1', 'slider', 12, 16, { value: 6, min: 3, max: 24, step: 1 }),
      node('n2', 'slider', 12, 130, { value: 4, min: 1, max: 20, step: 0.5 }),
      node('n3', 'polygon', 222, 40),
      node('n4', 'slider', 12, 244, { value: 8, min: 1, max: 40, step: 0.5 }),
      node('n5', 'unitz', 222, 230),
      node('n6', 'extrude', 412, 130),
    ],
    edges: [
      { id: 'e1', from: { node: 'n1', port: 'N' }, to: { node: 'n3', port: 'S' } },
      { id: 'e2', from: { node: 'n2', port: 'N' }, to: { node: 'n3', port: 'R' } },
      { id: 'e3', from: { node: 'n4', port: 'N' }, to: { node: 'n5', port: 'F' } },
      { id: 'e4', from: { node: 'n3', port: 'P' }, to: { node: 'n6', port: 'B' } },
      { id: 'e5', from: { node: 'n5', port: 'V' }, to: { node: 'n6', port: 'D' } },
    ],
  };
}

function validDoc(stored: unknown): NurbsDoc | null {
  const d = stored as Partial<NurbsDoc> | null;
  if (d?.version !== 1 || !Array.isArray(d.objects)) return null;
  return { ...starter(), ...d, layers: d.layers?.length ? d.layers : DEFAULT_LAYERS, graph: d.graph ?? exampleGraph() } as NurbsDoc;
}

type Ask =
  | { kind: 'point'; prompt: string; from: Vec3 | null; optional: boolean; preview?: (p: Vec3) => Look[]; resolve: (p: Vec3 | null) => void }
  | { kind: 'number'; prompt: string; value: number; min?: number; max?: number; resolve: (n: number) => void }
  | { kind: 'choice'; prompt: string; choices: readonly string[]; value: string; resolve: (c: string) => void }
  | { kind: 'text'; prompt: string; value: string; resolve: (t: string) => void }
  | { kind: 'objects'; prompt: string; kinds: readonly ObjectKind[]; min: number; max: number; picked: string[]; resolve: (o: ModelObject[]) => void }
  | { kind: 'pick'; prompt: string; kinds: readonly ObjectKind[]; optional: boolean; resolve: (r: { object: ModelObject; point: Vec3 } | null) => void }
  | { kind: 'edges'; prompt: string; target: string | null; picked: number[]; resolve: (r: { object: ModelObject; edges: number[] }) => void }
  | { kind: 'faces'; prompt: string; target: string; picked: number[]; resolve: (faces: number[]) => void };

class Cancelled extends Error {}

const GROUPS: readonly Command['group'][] = ['Curve', 'Surface', 'Solid', 'Trim', 'SubD', 'Transform', 'Edit', 'View', 'Analyze', 'Render'];
const SNAPS = ['end', 'mid', 'cen', 'point', 'quad', 'vertex', 'near', 'grid'] as const;
const SNAP_NAMES: Readonly<Record<(typeof SNAPS)[number], string>> = { end: 'End', mid: 'Mid', cen: 'Cen', point: 'Point', quad: 'Quad', vertex: 'Vertex', near: 'Near', grid: 'Grid' };
const CATEGORIES: readonly Category[] = ['Params', 'Maths', 'Sets', 'Vector', 'Curve', 'Surface', 'Solid', 'Transform', 'Script'];
const CATEGORY_COLOURS: Readonly<Record<Category, string>> = {
  Params: '#868e96',
  Maths: '#1971c2',
  Sets: '#0c8599',
  Vector: '#2f9e44',
  Curve: '#e67700',
  Surface: '#7048e8',
  Solid: '#c2255c',
  Transform: '#5c940d',
  Script: '#495057',
};

const fmt = (p: Vec3) => p.map((v) => Number(v.toFixed(3))).join(', ');

/** Runs a script component's code in a worker of its own, cut off from the network. */
function runScript(code: string, inputs: Record<string, unknown>): Promise<unknown> {
  const blocked = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'indexedDB', 'caches', 'BroadcastChannel', 'importScripts', 'Worker', 'SharedWorker'];
  const source = `for (const n of ${JSON.stringify(blocked)}) { try { delete self[n]; self[n] = undefined; } catch {} }
const run = (x, y, z) => { let a; ${code}
; return a; };
self.onmessage = (e) => { try { self.postMessage({ ok: true, a: JSON.parse(JSON.stringify(run(e.data.x, e.data.y, e.data.z) ?? null)) }); } catch (err) { self.postMessage({ ok: false, error: String(err && err.message || err) }); } };`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  return new Promise((resolve, reject) => {
    const w = new Worker(url, { name: 'benchtop-nurbs-script' });
    const done = () => {
      clearTimeout(timer);
      w.terminate();
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error('The script ran for more than 5 seconds and was stopped.'));
    }, 5000);
    w.onmessage = (e: MessageEvent<{ ok: boolean; a?: unknown; error?: string }>) => {
      done();
      if (e.data.ok) resolve(e.data.a);
      else reject(new Error(e.data.error));
    };
    w.onerror = (e) => {
      done();
      reject(new Error(e.message || 'The script has a mistake.'));
    };
    w.postMessage(inputs);
  });
}

/** What a graph value looks like in the viewports. */
function lookOfValue(v: Value): Look | null {
  if (typeof v !== 'object') return null;
  if (v.t === 'pt') return { lines: [], mesh: null, points: [v.p] };
  if (v.t === 'crv') return lookOf(make('curve', '', { curve: v.c }));
  if (v.t === 'srf') return lookOf(make('surface', '', { surface: v.s }));
  if (v.t === 'brep') return lookOf(make('brep', '', { brep: v.b }));
  if (v.t === 'line') return { lines: [[v.a, v.b]], mesh: null, points: [] };
  return null;
}

function valueToObject(v: Value, layer: string): ModelObject | null {
  if (typeof v !== 'object') return null;
  if (v.t === 'pt') return make('point', layer, { point: v.p });
  if (v.t === 'crv') return make('curve', layer, { curve: v.c });
  if (v.t === 'srf') return make('surface', layer, { surface: v.s });
  if (v.t === 'brep') return make('brep', layer, { brep: v.b });
  if (v.t === 'line') return make('curve', layer, { curve: { degree: 1, knots: [0, 0, 1, 1], points: [v.a, v.b], weights: [1, 1] } });
  return null;
}

function NurbsStudioWorkspace() {
  const [doc, setDocRaw, ready] = useDocument<NurbsDoc>('nurbs-studio', starter, validDoc);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<DisplayMode>('shaded');
  const [single, setSingle] = useState<number | null>(null);
  const [points, setPoints] = useState(false);
  const [tab, setTab] = useState<'model' | 'graph'>('model');
  const [side, setSide] = useState<'properties' | 'layers' | 'help'>('properties');
  const [group, setGroup] = useState<Command['group']>('Curve');
  const [snapping, setSnapping] = useState<Snapping>({ on: true, kinds: new Set(['end', 'mid', 'cen', 'point', 'quad', 'vertex', 'grid']), grid: 1, ortho: false });
  const [history, setHistory] = useState<string[]>([
    'Type a command (Line, Curve, Loft, Box, BooleanUnion…) or pick one above. Right-drag turns the Perspective view, Shift+right-drag pans, the wheel zooms.',
  ]);
  const [input, setInput] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ p: Vec3; snap: string | null } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [solution, setSolution] = useState<Solution | null>(null);
  const [graphSel, setGraphSel] = useState('');
  const [palette, setPalette] = useState<Category>('Params');
  const [paletteSearch, setPaletteSearch] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene3D | null>(null);
  const askRef = useRef<Ask | null>(null);
  const rejectRef = useRef<((e: Error) => void) | null>(null);
  const lastPoint = useRef<Vec3 | null>(null);
  const lastCommand = useRef<string | null>(null);
  const history3 = useRef<{ undo: NurbsDoc[]; redo: NurbsDoc[] }>({ undo: [], redo: [] });
  const docRef = useRef(doc);
  docRef.current = doc;
  const selRef = useRef(selected);
  selRef.current = selected;
  const dragState = useRef<{ x: number; y: number; nav: boolean; gumball?: { axis: number; start: Vec3; pivot: Vec3; ids: string[] } } | null>(null);
  const commandLine = useRef<HTMLInputElement>(null);
  const lastMade = useRef<string[]>([]);
  // The view clicked in last: Trim, Split and Project cut along it.
  const lastView = useRef(0);

  const setDoc = (next: NurbsDoc | ((d: NurbsDoc) => NurbsDoc), remember = true) => {
    const value = typeof next === 'function' ? next(docRef.current) : next;
    if (remember) {
      history3.current.undo.push(docRef.current);
      if (history3.current.undo.length > 60) history3.current.undo.shift();
      history3.current.redo = [];
    }
    docRef.current = value;
    setDocRaw(value);
  };
  const say = (text: string) => setHistory((h) => [...h.slice(-80), text]);

  /* ------------------------------------------------------------ scene -- */

  useEffect(() => {
    if (!ready || !canvas.current) return;
    let live = true;
    const el = canvas.current;
    void import('./_nurbs-view')
      .then(({ createScene }) => {
        if (!live) return;
        try {
          scene.current = createScene(el, document.documentElement.dataset.theme === 'dark');
          const b = boundsOf(docRef.current.objects);
          if (b) scene.current.zoomExtents(b.min, b.max);
          setTick((n) => n + 1);
        } catch {
          notify('The viewports need WebGL, which this system does not offer.', 'error');
        }
      })
      .catch(() => notify('The viewports could not be loaded.', 'error'));
    return () => {
      live = false;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [ready]);
  const [tick, setTick] = useState(0);

  const layerOf = useMemo(() => new Map(doc.layers.map((l) => [l.name, l])), [doc.layers]);
  const visible = useMemo(() => doc.objects.filter((o) => !o.hidden && !layerOf.get(o.layer)?.hidden), [doc.objects, layerOf]);
  const layerHidden = (name: string) => Boolean(docRef.current.layers.find((l) => l.name === name)?.hidden);

  useEffect(() => {
    scene.current?.update(visible, (o) => (o.material && mode !== 'wireframe' && o.kind === 'curve' ? o.material.colour : (layerOf.get(o.layer)?.colour ?? '#000000')), selected, mode, points);
  }, [visible, selected, mode, points, tick, layerOf]);
  useEffect(() => {
    scene.current?.layout(tab === 'graph' ? 3 : single);
  }, [single, tab, tick]);

  // The gumball sits on the middle of the selection when no command runs.
  useEffect(() => {
    const sel = visible.filter((o) => selected.has(o.id));
    const b = !active && sel.length ? boundsOf(sel) : null;
    scene.current?.gumball(b ? [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] : null);
  }, [selected, visible, active, tick]);

  /* ------------------------------------------------------------ graph -- */

  const graph = doc.graph;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      const order = topoOrder(graph).map((n) => n.id);
      const lookup = (id: string): Value | null => {
        const o = docRef.current.objects.find((x) => x.id === id);
        if (!o) return null;
        if (o.point) return { t: 'pt', p: o.point };
        if (o.curve) return { t: 'crv', c: o.curve };
        if (o.surface) return { t: 'srf', s: o.surface };
        if (o.brep) return { t: 'brep', b: o.brep };
        return null;
      };
      void solveGraph(
        graph.nodes.map((n) => ({ id: n.id, data: { ...n.data, type: n.type } })),
        graph.edges,
        { lookup, occt: (op, args) => occt(op, args), script: runScript },
        order,
      ).then((s) => live && setSolution(s));
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [graph, doc.objects]);

  const graphLooks = useMemo(() => {
    if (!solution) return [];
    const out: Look[] = [];
    for (const n of graph.nodes) {
      if (n.data.preview === false || n.type === 'ref') continue;
      for (const v of geometryOf(solution.outputs.get(n.id))) {
        const l = lookOfValue(v);
        if (l) out.push(l);
      }
    }
    return out;
  }, [solution, graph.nodes]);

  /* ---------------------------------------------------------- preview -- */

  useEffect(() => {
    const a = askRef.current;
    const extra: Look[] = [];
    if (a?.kind === 'point' && a.preview && cursor) extra.push(...a.preview(cursor.p));
    if (cursor?.snap) extra.push({ lines: [], mesh: null, points: [cursor.p] });
    // Picked edges and faces show in the pick colour.
    const target = a && (a.kind === 'edges' || a.kind === 'faces') && a.target ? docRef.current.objects.find((o) => o.id === a.target) : null;
    if (target && a?.kind === 'edges') for (const edge of a.picked) extra.push(edgeLook(target, edge));
    if (target && a?.kind === 'faces') for (const face of a.picked) extra.push(faceLook(target, face));
    // The graph's results show while the graph is open, as Grasshopper's preview does.
    scene.current?.preview([...(tab === 'graph' ? graphLooks : []), ...extra], tab === 'graph' ? '#2f9e44' : '#e8590c');
  }, [cursor, ask, graphLooks, tab, tick]);

  /* --------------------------------------------------------- commands -- */

  const finishAsk = () => {
    askRef.current = null;
    rejectRef.current = null;
    setAsk(null);
    setInput('');
  };
  const request = <T,>(a: Omit<Ask, 'resolve'> & { resolve?: never }): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const full = {
        ...a,
        resolve: (v: T) => {
          finishAsk();
          resolve(v);
        },
      } as unknown as Ask;
      askRef.current = full;
      rejectRef.current = reject;
      setAsk(full);
      setInput('');
    });

  const ui: CommandUI = {
    point: (prompt, o) =>
      request({ kind: 'point', prompt, from: o?.from ?? lastPoint.current, optional: Boolean(o?.optional), ...(o?.preview ? { preview: o.preview } : {}) } as Omit<Ask, 'resolve'>).then((p) => {
        if (p) lastPoint.current = p as Vec3;
        return p as Vec3 | null;
      }),
    number: (prompt, value, o) => request({ kind: 'number', prompt, value, ...(o?.min !== undefined ? { min: o.min } : {}), ...(o?.max !== undefined ? { max: o.max } : {}) } as Omit<Ask, 'resolve'>),
    choice: (prompt, choices, value) => request({ kind: 'choice', prompt, choices, value } as Omit<Ask, 'resolve'>),
    text: (prompt, value) => request({ kind: 'text', prompt, value } as Omit<Ask, 'resolve'>),
    objects: async (prompt, kinds, o) => {
      const min = o?.min ?? 1;
      const max = o?.max ?? Number.POSITIVE_INFINITY;
      const pre = docRef.current.objects.filter((x) => selRef.current.has(x.id) && kinds.includes(x.kind) && !x.locked);
      // What was selected is used once: the next question starts with nothing picked.
      const clear = () => {
        selRef.current = new Set();
        setSelected(new Set());
      };
      clear();
      // A selection made beforehand answers the question; an empty one does not, even when none is needed.
      if (pre.length > 0 && pre.length >= min && pre.length <= max) return pre;
      const picked = await request<ModelObject[]>({ kind: 'objects', prompt, kinds, min, max, picked: [] } as Omit<Ask, 'resolve'>);
      clear();
      return picked;
    },
    pickOn: (prompt, kinds, o) => request({ kind: 'pick', prompt, kinds, optional: Boolean(o?.optional) } as Omit<Ask, 'resolve'>),
    edges: async (prompt) => {
      // A single solid or polysurface already selected is the one whose edges are clicked.
      const pre = docRef.current.objects.filter((x) => selRef.current.has(x.id) && x.kind === 'brep');
      selRef.current = new Set();
      setSelected(new Set());
      return request({ kind: 'edges', prompt, target: pre.length === 1 ? (pre[0] as ModelObject).id : null, picked: [] } as Omit<Ask, 'resolve'>);
    },
    faces: (prompt, object) => request({ kind: 'faces', prompt, target: object.id, picked: [] } as Omit<Ask, 'resolve'>),
    viewDirection: () => scene.current?.viewDirection(lastView.current) ?? [0, 0, 1],
    modelSize: () => {
      const b = boundsOf(docRef.current.objects);
      return b ? Math.max(100, 4 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])) : 100;
    },
    add: (objects) => {
      if (!objects.length) return;
      setDoc((d) => ({ ...d, objects: [...d.objects, ...objects.map((o) => (o.layer ? o : { ...o, layer: d.layer }))] }));
      lastMade.current = objects.map((o) => o.id);
      setSelected(new Set(objects.map((o) => o.id)));
    },
    replace: (old, next) => {
      const ids = new Set(old.map((o) => o.id));
      setDoc((d) => {
        const kept = d.objects.filter((o) => !ids.has(o.id));
        // Replacements take the place of the first object replaced.
        const at = d.objects.findIndex((o) => ids.has(o.id));
        const objects = [...kept];
        objects.splice(at < 0 ? objects.length : Math.min(at, objects.length), 0, ...next);
        return { ...d, objects };
      });
      lastMade.current = next.map((o) => o.id);
      setSelected(new Set(next.map((o) => o.id)));
    },
    remove: (objects) => {
      const ids = new Set(objects.map((o) => o.id));
      setDoc((d) => ({ ...d, objects: d.objects.filter((o) => !ids.has(o.id)) }));
      setSelected(new Set());
    },
    message: say,
    layer: () => docRef.current.layer,
    busy: async (label, job) => {
      setBusy(label);
      try {
        return await job;
      } finally {
        setBusy(null);
      }
    },
    save: async (name, data, mime) => {
      await saveFile(name, data, mime);
    },
    setDisplay: (m) => setMode(m as DisplayMode),
    zoomExtents: () => {
      const b = boundsOf(visible);
      if (b) scene.current?.zoomExtents(b.min, b.max);
    },
    maximise: (v) => setSingle(v),
    undo: () => {
      const prev = history3.current.undo.pop();
      if (!prev) return say('Nothing to undo.');
      history3.current.redo.push(docRef.current);
      docRef.current = prev;
      setDocRaw(prev);
    },
    redo: () => {
      const next = history3.current.redo.pop();
      if (!next) return say('Nothing to redo.');
      history3.current.undo.push(docRef.current);
      docRef.current = next;
      setDocRaw(next);
    },
    select: (ids) => setSelected(new Set(ids)),
    selection: () => docRef.current.objects.filter((o) => selRef.current.has(o.id)),
    all: () => [...docRef.current.objects],
    setPoints,
    setMaterial: (objs, m: Material) => {
      const ids = new Set(objs.map((o) => o.id));
      setDoc((d) => ({ ...d, objects: d.objects.map((o) => (ids.has(o.id) ? { ...o, material: m } : o)) }));
    },
    picture: async () => {
      const s = scene.current;
      if (!s) return;
      const before = mode;
      setMode('rendered');
      await new Promise((r) => setTimeout(r, 120));
      const blob = await s.picture(3, 1920, 1080);
      setMode(before);
      await saveFile(`${docRef.current.title || 'render'}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
      say('Saved a 1920 × 1080 rendering of the Perspective view.');
    },
  };

  const cancel = () => {
    const reject = rejectRef.current;
    finishAsk();
    if (reject) reject(new Cancelled('Cancelled.'));
  };

  const run = async (name: string) => {
    const cmd = COMMAND_BY_NAME.get(name.toLowerCase());
    if (!cmd) {
      say(`Unknown command: ${name}`);
      return;
    }
    if (active) cancel();
    setActive(cmd.name);
    lastCommand.current = cmd.name;
    say(`Command: ${cmd.name}`);
    try {
      await cmd.run(ui);
    } catch (error) {
      if (!(error instanceof Cancelled)) {
        say(`${cmd.name}: ${error instanceof Error ? error.message : String(error)}`);
        notify(`${cmd.name}: ${error instanceof Error ? error.message : String(error)}`, 'error');
      } else say(`${cmd.name} cancelled.`);
    } finally {
      setActive(null);
      finishAsk();
      setCursor(null);
    }
  };

  /** Enter in the command line, or a typed value. */
  const submit = (text: string) => {
    const a = askRef.current;
    const t = text.trim();
    if (!a) {
      if (t) void run(findCommands(t)[0]?.name ?? t);
      else if (lastCommand.current) void run(lastCommand.current);
      return;
    }
    if (a.kind === 'point') {
      if (!t) {
        if (a.optional) a.resolve(null);
        return;
      }
      const p = parsePoint(t, lastPoint.current);
      if (!p) return say('Type a point as x,y,z (or @dx,dy from the last point, or @r<angle).');
      a.resolve(p);
    } else if (a.kind === 'number') {
      const n = t ? Number(t) : a.value;
      if (!Number.isFinite(n)) return say('Type a number.');
      if ((a.min !== undefined && n < a.min) || (a.max !== undefined && n > a.max)) return say(`Between ${a.min ?? '−∞'} and ${a.max ?? '∞'}, please.`);
      a.resolve(n);
    } else if (a.kind === 'choice') {
      const c = t ? a.choices.find((x) => x.toLowerCase().startsWith(t.toLowerCase())) : a.value;
      if (!c) return say(`One of: ${a.choices.join(', ')}.`);
      a.resolve(c);
    } else if (a.kind === 'text') a.resolve(t || (text === '' ? a.value : t));
    else if (a.kind === 'pick') {
      if (a.optional && !t) a.resolve(null);
      else say('Click the object.');
    } else if (a.kind === 'edges') {
      const target = a.target ? docRef.current.objects.find((o) => o.id === a.target) : null;
      if (t.toLowerCase() === 'all') {
        if (!target) return say('Click an edge of the object first, then type all.');
        return a.resolve({ object: target, edges: [] });
      }
      if (t) {
        const typed = t
          .split(/[\s,]+/)
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 0);
        if (!target) return say('Click an edge of the object first.');
        if (typed.length) return a.resolve({ object: target, edges: [...new Set([...a.picked, ...typed])] });
        return say('Type edge numbers such as 0,3,5, or all.');
      }
      if (!target || !a.picked.length) return say('Click the edges first (or type all).');
      a.resolve({ object: target, edges: a.picked });
    } else if (a.kind === 'faces') {
      a.resolve(a.picked);
    } else if (a.kind === 'objects') {
      if (t) {
        // Picking by typing: an object's name, "last" (the newest) or "all".
        const pool = docRef.current.objects.filter((o) => a.kinds.includes(o.kind) && !o.locked && !o.hidden && !layerHidden(o.layer));
        const word = t.toLowerCase();
        const found = word === 'all' ? pool : word === 'last' ? pool.filter((o) => lastMade.current.includes(o.id)) : pool.filter((o) => o.name.toLowerCase() === word);
        if (!found.length) return say(`Nothing to pick called "${t}". Click objects, or type a name, "last" or "all".`);
        const picked = [...new Set([...a.picked, ...found.map((o) => o.id)])].slice(0, Number.isFinite(a.max) ? a.max : undefined);
        const next = { ...a, picked };
        askRef.current = next;
        setAsk(next);
        setInput('');
        setSelected(new Set(picked));
        if (picked.length >= a.max) a.resolve(docRef.current.objects.filter((o) => picked.includes(o.id)));
        return;
      }
      if (a.picked.length < a.min) return say(`Pick ${a.min - a.picked.length} more.`);
      a.resolve(docRef.current.objects.filter((o) => a.picked.includes(o.id)));
    }
  };

  /* ----------------------------------------------------------- pointer -- */

  const local = (e: { clientX: number; clientY: number }) => {
    const r = (canvas.current as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e: PointerEvent) => {
    const s = scene.current;
    if (!s) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (s.pointer(e, 'down')) {
      dragState.current = { x: e.clientX, y: e.clientY, nav: true };
      return;
    }
    if (e.button !== 0) return;
    const { x, y } = local(e);
    const a = askRef.current;
    if (!a) {
      const axis = s.gumballAxis(x, y);
      const sel = docRef.current.objects.filter((o) => selRef.current.has(o.id));
      const b = boundsOf(sel);
      if (axis !== null && b) {
        const pivot: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
        const start = s.dragAlong(axis, pivot, x, y) ?? pivot;
        dragState.current = { x: e.clientX, y: e.clientY, nav: false, gumball: { axis, start, pivot, ids: sel.map((o) => o.id) } };
        return;
      }
    }
    dragState.current = { x: e.clientX, y: e.clientY, nav: false };
  };

  const onMove = (e: PointerEvent) => {
    const s = scene.current;
    if (!s) return;
    if (dragState.current?.nav) {
      s.pointer(e, 'move');
      return;
    }
    const { x, y } = local(e);
    const d = dragState.current;
    if (d?.gumball) {
      const p = s.dragAlong(d.gumball.axis, d.gumball.pivot, x, y);
      if (p) {
        const delta = sub(p, d.gumball.start);
        const ids = new Set(d.gumball.ids);
        const moved = docRef.current.objects.filter((o) => ids.has(o.id)).map((o) => lookOf(o));
        const shift = (look: Look): Look => ({ lines: look.lines.map((l) => l.map((q) => add(q, delta))), mesh: null, points: look.points.map((q) => add(q, delta)) });
        s.preview(moved.map(shift), '#f2c200');
      }
      return;
    }
    if (d && !askRef.current && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) {
      const start = local({ clientX: d.x, clientY: d.y });
      setBox({ x0: start.x, y0: start.y, x1: x, y1: y });
      return;
    }
    const hit = s.world(x, y, snapping, askRef.current?.kind === 'point' ? askRef.current.from : null);
    setCursor(hit ? { p: hit.point, snap: hit.snap } : null);
  };

  const onUp = (e: PointerEvent) => {
    const s = scene.current;
    const d = dragState.current;
    dragState.current = null;
    if (!s || !d) return;
    if (d.nav) {
      s.pointer(e, 'up');
      return;
    }
    const { x, y } = local(e);
    if (d.gumball) {
      const p = s.dragAlong(d.gumball.axis, d.gumball.pivot, x, y);
      s.preview([]);
      if (p) {
        const delta = sub(p, d.gumball.start);
        const ids = new Set(d.gumball.ids);
        const objs = docRef.current.objects.filter((o) => ids.has(o.id));
        void (async () => {
          const { translation } = await import('../../lib/nurbs/core');
          const { transformObject } = await import('../../lib/nurbs/model');
          const m = translation(delta);
          const next: ModelObject[] = [];
          for (const o of objs) next.push(o.brep ? { ...o, brep: await occt<OcShape>('transform', { brep: o.brep.brep, matrix: [...m] }) } : transformObject(o, m));
          ui.replace(objs, next);
        })();
      }
      return;
    }
    if (box) {
      const ids = s.pickBox(box.x0, box.y0, box.x1, box.y1, box.x1 < box.x0);
      setBox(null);
      const usable = ids.filter((id) => !docRef.current.objects.find((o) => o.id === id)?.locked);
      setSelected((old) => new Set(e.shiftKey ? [...old, ...usable] : usable));
      return;
    }
    const a = askRef.current;
    const view = s.viewAt(x, y);
    if (view >= 0) lastView.current = view;
    if (a?.kind === 'point') {
      const hit = s.world(x, y, snapping, a.from);
      if (hit) a.resolve(hit.point);
      return;
    }
    if (a?.kind === 'pick') {
      const hit = s.pickHit(x, y);
      const object = hit ? docRef.current.objects.find((o) => o.id === hit.id) : null;
      if (hit && object && !object.locked && a.kinds.includes(object.kind)) a.resolve({ object, point: hit.point });
      return;
    }
    if (a?.kind === 'edges') {
      const hit = s.pickEdge(x, y, a.target);
      const object = hit ? docRef.current.objects.find((o) => o.id === hit.id) : null;
      if (!hit || !object?.brep || object.locked) return;
      const edge = object.brep.mesh.edgeIds?.[hit.line] ?? hit.line;
      const picked = a.picked.includes(edge) ? a.picked.filter((n) => n !== edge) : [...a.picked, edge];
      const next = { ...a, target: object.id, picked };
      askRef.current = next;
      setAsk(next);
      return;
    }
    if (a?.kind === 'faces') {
      const hit = s.pickHit(x, y);
      if (!hit || hit.id !== a.target || hit.face === null) return;
      const face = hit.face;
      const picked = a.picked.includes(face) ? a.picked.filter((n) => n !== face) : [...a.picked, face];
      const next = { ...a, picked };
      askRef.current = next;
      setAsk(next);
      return;
    }
    const id = s.pick(x, y);
    const obj = id ? docRef.current.objects.find((o) => o.id === id) : null;
    if (a?.kind === 'objects') {
      if (!obj || obj.locked || !a.kinds.includes(obj.kind)) return;
      const picked = a.picked.includes(obj.id) ? a.picked.filter((p) => p !== obj.id) : [...a.picked, obj.id];
      const next = { ...a, picked };
      askRef.current = next;
      setAsk(next);
      setSelected(new Set(picked));
      if (picked.length >= a.max) a.resolve(docRef.current.objects.filter((o) => picked.includes(o.id)));
      return;
    }
    if (!obj || obj.locked) {
      if (!e.shiftKey) setSelected(new Set());
      return;
    }
    setSelected((old) => {
      const next = new Set(e.shiftKey || e.ctrlKey ? old : []);
      if (e.ctrlKey && next.has(obj.id)) next.delete(obj.id);
      else next.add(obj.id);
      return next;
    });
  };

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      scene.current?.wheel(e);
    };
    const noMenu = (e: Event) => e.preventDefault();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', noMenu);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', noMenu);
    };
  }, [ready]);

  // Typing anywhere goes to the command line; Esc cancels; Delete removes the selection.
  useEffect(() => {
    if (tab !== 'model') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const inField = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key === 'Escape') {
        if (askRef.current || active) cancel();
        else setSelected(new Set());
        return;
      }
      if (inField && t !== commandLine.current) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        ui.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        ui.redo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !askRef.current && !active && selRef.current.size && t !== commandLine.current) {
        e.preventDefault();
        ui.remove(docRef.current.objects.filter((o) => selRef.current.has(o.id)));
        return;
      }
      if (t !== commandLine.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) commandLine.current?.focus();
      if (t !== commandLine.current && e.key === 'Enter') {
        e.preventDefault();
        submit('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* -------------------------------------------------------------- files -- */

  const fileBase = () => (doc.title || 'model').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'model';

  const openFile = (merge: boolean) =>
    attempt(async () => {
      const file = await pickFile('.nurbs.json,.json,.3dm,.step,.stp,.igs,.iges');
      if (!file) return;
      const ext = file.name.toLowerCase().split('.').pop() ?? '';
      let objects: ModelObject[] = [];
      let layers: Layer[] = [];
      let title = file.name.replace(/\.[^.]+$/, '');
      if (ext === '3dm') {
        setBusy('Reading the Rhino file…');
        try {
          const { read3dm } = await import('../../lib/nurbs/rhino');
          const r = await read3dm(await file.arrayBuffer());
          objects = fromRhinoItems(r.items);
          layers = layersFromRhino(r.layers);
        } finally {
          setBusy(null);
        }
      } else if (ext === 'step' || ext === 'stp') {
        setBusy('Reading the STEP file with OpenCascade…');
        try {
          const shapes = await occt<OcShape[]>('importStep', { bytes: await file.arrayBuffer() });
          objects = shapes.map((b, i) => make('brep', 'Solids', { brep: b }, `${title} ${i + 1}`));
        } finally {
          setBusy(null);
        }
      } else if (ext === 'igs' || ext === 'iges') {
        const r = readIges(await readTextFile(file));
        objects = [
          ...r.points.map((p) => make('point', 'Default', { point: p })),
          ...r.curves.map((c) => make('curve', 'Curves', { curve: c })),
          ...r.surfaces.map((s) => make('surface', 'Surfaces', { surface: s })),
        ];
      } else {
        const parsed = validDoc(JSON.parse(await readTextFile(file)));
        if (!parsed) throw new Error('That is not a NURBS Studio model.');
        if (!merge) {
          setDoc(parsed);
          setSelected(new Set());
          setTimeout(() => ui.zoomExtents(), 50);
          return;
        }
        objects = [...parsed.objects];
        layers = [...parsed.layers];
        title = parsed.title;
      }
      const known = new Set(docRef.current.layers.map((l) => l.name));
      const extraLayers = [...layers, ...objects.map((o) => ({ name: o.layer, colour: '#000000' }))].filter((l, i, all) => !known.has(l.name) && all.findIndex((x) => x.name === l.name) === i);
      if (merge) setDoc((d) => ({ ...d, objects: [...d.objects, ...objects], layers: [...d.layers, ...extraLayers] }));
      else
        setDoc({
          ...starter(),
          title,
          objects,
          layers: [
            ...DEFAULT_LAYERS.filter((l) => !layers.some((x) => x.name === l.name)),
            ...layers,
            ...extraLayers.filter((l) => !DEFAULT_LAYERS.some((x) => x.name === l.name) && !layers.some((x) => x.name === l.name)),
          ],
        });
      say(`Read ${objects.length} object${objects.length === 1 ? '' : 's'} from ${file.name}.`);
      setTimeout(() => ui.zoomExtents(), 50);
    });

  const exportAs = (format: string) =>
    attempt(async () => {
      const objs = selected.size ? doc.objects.filter((o) => selected.has(o.id)) : visible;
      if (!objs.length) throw new Error('There is nothing to export.');
      const base = fileBase();
      const curves = objs.filter((o) => o.curve).map((o) => ({ name: o.name || 'curve', curve: o.curve as NurbsCurve, layer: o.layer }));
      if (format === '3dm') {
        setBusy('Writing the Rhino file…');
        try {
          const { write3dm } = await import('../../lib/nurbs/rhino');
          const bytes = await write3dm(
            toRhinoItems(objs),
            doc.layers.map((l) => ({ name: l.name, colour: l.colour })),
          );
          await saveFile(`${base}.3dm`, new Uint8Array(bytes), 'application/octet-stream');
        } finally {
          setBusy(null);
        }
      } else if (format === 'step') {
        setBusy('Writing STEP with OpenCascade…');
        try {
          const items: { brep: string; name: string; colour?: string }[] = [];
          for (const o of objs) {
            if (o.brep) items.push({ brep: o.brep.brep, name: o.name || 'solid', ...(o.material ? { colour: o.material.colour } : {}) });
            else if (o.surface) items.push({ brep: (await occt<OcShape>('fromSurfaces', { surfaces: [o.surface], solid: false })).brep, name: o.name || 'surface' });
          }
          if (!items.length) throw new Error('STEP holds surfaces and solids; there are none here.');
          const bytes = await occt<ArrayBuffer>('exportStep', { items });
          await saveFile(`${base}.step`, new Uint8Array(bytes), 'application/step');
        } finally {
          setBusy(null);
        }
      } else if (format === 'iges') {
        const text = writeIges(
          {
            curves: curves.map((c) => ({ curve: c.curve, name: c.name })),
            surfaces: objs.filter((o) => o.surface).map((o) => ({ surface: o.surface as NurbsSurface, name: o.name })),
            points: objs.filter((o) => o.point).map((o) => ({ point: o.point as Vec3 })),
          },
          `${base}.igs`,
        );
        await saveFile(`${base}.igs`, text, 'model/iges');
      } else if (format === 'obj') await saveFile(`${base}.obj`, writeObj(meshItems(objs), curves), 'text/plain');
      else if (format === 'stl') await saveFile(`${base}.stl`, writeStl(meshItems(objs)), 'model/stl');
      else if (format === 'dxf') await saveFile(`${base}.dxf`, writeDxf(meshItems(objs), curves), 'application/dxf');
      else if (format === 'svg') {
        // Make2D: a top view drawn with hidden lines removed (solids by OpenCascade; curves as they are).
        const breps = objs.filter((o) => o.brep).map((o) => (o.brep as OcShape).brep);
        const hlr = breps.length ? await occt<{ visible: string[]; hidden: string[] }>('make2d', { breps, direction: [0, 0, 1] }) : { visible: [], hidden: [] };
        const curvePaths = curves.map((c) =>
          lookOf(make('curve', '', { curve: c.curve }))
            .lines.map((l) => `M${l.map((p) => `${p[0].toFixed(4)} ${(-p[1]).toFixed(4)}`).join(' L')}`)
            .join(' '),
        );
        const b = boundsOf(objs) ?? { min: [0, 0, 0] as Vec3, max: [1, 1, 0] as Vec3 };
        const w = b.max[0] - b.min[0] || 1;
        const h = b.max[1] - b.min[1] || 1;
        const pad = Math.max(w, h) * 0.05;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.min[0] - pad} ${-b.max[1] - pad} ${w + 2 * pad} ${h + 2 * pad}" width="${(w + 2 * pad).toFixed(2)}mm" height="${(h + 2 * pad).toFixed(2)}mm"><g fill="none" stroke="#000" stroke-width="${(Math.max(w, h) / 400).toFixed(4)}" stroke-linecap="round">${[...hlr.visible.map((d) => `<path d="${d}" transform="scale(1,-1)"/>`), ...curvePaths.map((d) => `<path d="${d}"/>`)].join('')}</g><g fill="none" stroke="#888" stroke-dasharray="1 1" stroke-width="${(Math.max(w, h) / 800).toFixed(4)}">${hlr.hidden.map((d) => `<path d="${d}" transform="scale(1,-1)"/>`).join('')}</g></svg>`;
        await saveFile(`${base}-top.svg`, svg, 'image/svg+xml');
      }
      say(`Exported ${objs.length} object${objs.length === 1 ? '' : 's'} as ${format.toUpperCase()}.`);
    });

  /* --------------------------------------------------------- graph UI -- */

  const kinds = useMemo<Record<string, NodeKind<NodeData>>>(
    () =>
      Object.fromEntries(
        COMPONENTS.map((c) => [
          c.id,
          {
            title: c.name,
            inputs: c.inputs.map((p) => p.nick),
            outputs: c.outputs.map((p) => p.nick),
            color: CATEGORY_COLOURS[c.category],
            width: c.id === 'panel' || c.id === 'script' ? 210 : c.id === 'slider' ? 190 : 170,
          },
        ]),
      ),
    [],
  );
  const setGraph = (g: GraphDoc<NodeData>) => setDoc((d) => ({ ...d, graph: g }), false);
  const setNodeData = (id: string, change: Partial<NodeData>) => setGraph({ ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...change } } : n)) });
  const addComponent = (type: string) => {
    const at = graph.nodes.length;
    const def = COMPONENT_BY_ID.get(type);
    const data: NodeData = {
      type,
      ...(type === 'slider' ? { value: 1, min: 0, max: 10, step: 0.1 } : {}),
      ...(type === 'panel' ? { text: '' } : {}),
      ...(type === 'expr' ? { text: 'x*y+z' } : {}),
      ...(type === 'script' ? { code: '// x, y and z are lists; put the result in a.\na = x.map((v) => v * 2);' } : {}),
      ...(type === 'valuelist' ? { choices: 'One\nTwo\nThree', value: 0 } : {}),
    };
    const id = uid();
    setGraph({ ...graph, nodes: [...graph.nodes, { id, type, x: 40 + (at % 5) * 40, y: 40 + (at % 7) * 30, data }] });
    setGraphSel(id);
    if (def) say(`Added ${def.name}.`);
  };
  const bake = (only?: string) => {
    if (!solution) return;
    const made: ModelObject[] = [];
    for (const n of graph.nodes) {
      if (only && n.id !== only) continue;
      if (n.data.preview === false || n.type === 'ref') continue;
      for (const v of geometryOf(solution.outputs.get(n.id))) {
        const o = valueToObject(v, doc.layer);
        if (o) made.push(o);
      }
    }
    if (!made.length) return say('There is nothing to bake.');
    ui.add(made);
    say(`Baked ${made.length} object${made.length === 1 ? '' : 's'} onto layer ${doc.layer}.`);
  };

  const nodeBody = (node: GNode<NodeData>) => {
    const err = solution?.errors.get(node.id);
    const outs = solution?.outputs.get(node.id);
    const stop = (e: Event) => e.stopPropagation();
    const items = outs?.[0]?.flatMap((b) => b.items) ?? [];
    const wired = graph.edges.some((e) => e.to.node === node.id);
    return (
      <div class="nbs-node-body">
        {node.type === 'slider' && (
          <div class="nbs-slider" onPointerDown={stop}>
            <input
              type="range"
              min={node.data.min ?? 0}
              max={node.data.max ?? 10}
              step={node.data.step ?? 0.1}
              value={node.data.value ?? 1}
              aria-label="Value"
              onInput={(e) => setNodeData(node.id, { value: Number(e.currentTarget.value) })}
            />
            <span class="nbs-num">{Number(node.data.value ?? 1).toFixed((node.data.step ?? 0.1) >= 1 ? 0 : 2)}</span>
          </div>
        )}
        {node.type === 'toggle' && (
          <button type="button" class={`button button-small${node.data.on ? ' is-on' : ''}`} onPointerDown={stop} onClick={() => setNodeData(node.id, { on: !node.data.on })}>
            {node.data.on ? 'True' : 'False'}
          </button>
        )}
        {node.type === 'panel' && !wired && (
          <textarea class="input nbs-panel" rows={3} value={node.data.text ?? ''} aria-label="Panel text" onPointerDown={stop} onInput={(e) => setNodeData(node.id, { text: e.currentTarget.value })} />
        )}
        {node.type === 'panel' && wired && (
          <pre class="nbs-panel-out">
            {(outs?.[0] ?? [])
              .map((b) => `${b.path.length > 1 || (outs?.[0]?.length ?? 0) > 1 ? `{${b.path.join(';')}}\n` : ''}${b.items.map((v, i) => `${i} ${describe(v)}`).join('\n')}`)
              .join('\n')
              .slice(0, 2000) || 'Nothing'}
          </pre>
        )}
        {node.type === 'valuelist' && (
          <select class="select select-small" value={String(node.data.value ?? 0)} onPointerDown={stop} onChange={(e) => setNodeData(node.id, { value: Number(e.currentTarget.value) })}>
            {(node.data.choices ?? '')
              .split('\n')
              .filter(Boolean)
              .map((c, i) => (
                <option key={c} value={String(i)}>
                  {c}
                </option>
              ))}
          </select>
        )}
        {node.type === 'ref' && (
          <button type="button" class="button button-small" onPointerDown={stop} onClick={() => setNodeData(node.id, { refs: [...selected] })}>
            Set from selection ({node.data.refs?.length ?? 0})
          </button>
        )}
        {node.type === 'expr' && (
          <input class="input input-small" value={node.data.text ?? 'x'} aria-label="Expression" onPointerDown={stop} onInput={(e) => setNodeData(node.id, { text: e.currentTarget.value })} />
        )}
        {err ? (
          <p class="nbs-error">{err}</p>
        ) : node.type !== 'panel' && items.length > 0 && node.type !== 'slider' ? (
          <p class="nbs-summary">{items.length === 1 ? describe(items[0]) : `${items.length} items`}</p>
        ) : null}
      </div>
    );
  };

  /* ---------------------------------------------------------------- UI -- */

  if (!ready) return <p class="tone-muted">Opening…</p>;

  const suggestions = !ask && input.trim() ? findCommands(input) : [];
  const selectedObjects = doc.objects.filter((o) => selected.has(o.id));
  const sel1 = selectedObjects.length === 1 ? selectedObjects[0] : null;
  const graphNode = graph.nodes.find((n) => n.id === graphSel) ?? null;
  const paletteList = paletteSearch.trim()
    ? COMPONENTS.filter((c) => `${c.name} ${c.help}`.toLowerCase().includes(paletteSearch.trim().toLowerCase()))
    : COMPONENTS.filter((c) => c.category === palette);
  const prompt = ask
    ? `${ask.prompt}${ask.kind === 'number' ? ` <${ask.value}>` : ask.kind === 'choice' ? ` <${ask.value}>` : ask.kind === 'objects' ? ` (click, or type a name, last or all; ${ask.picked.length} picked${ask.picked.length >= ask.min ? ', Enter when done' : ''})` : ask.kind === 'edges' || ask.kind === 'faces' ? ` (${ask.picked.length} picked)` : ''}`
    : 'Command';

  return (
    <div class="tool nbs-tool" data-testid="tool" data-state={busy ? 'busy' : 'done'}>
      <div class="nbs-top">
        <Segmented
          label="Workspace"
          value={tab}
          small={false}
          choices={[
            { value: 'model', label: 'Model' },
            { value: 'graph', label: 'Graph' },
          ]}
          onChange={setTab}
        />
        <input class="input input-small nbs-title" aria-label="Model name" value={doc.title} onChange={(e) => setDoc((d) => ({ ...d, title: e.currentTarget.value }), false)} />
        <span class="nbs-grow" />
        <button type="button" class="button button-small button-quiet" onClick={() => setDoc(starter())}>
          New
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void openFile(false)} title="NURBS Studio (.nurbs.json), Rhino (.3dm), STEP or IGES">
          Open…
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void openFile(true)}>
          Import…
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${fileBase()}.nurbs.json`, JSON.stringify(doc), 'application/json')}>
          Save
        </button>
        <select
          class="select select-small"
          aria-label="Export"
          value=""
          data-testid="nbs-export"
          onChange={(e) => {
            const f = e.currentTarget.value;
            e.currentTarget.value = '';
            if (f) void exportAs(f);
          }}
        >
          <option value="">Export…</option>
          <option value="3dm">Rhino (.3dm)</option>
          <option value="step">STEP (.step)</option>
          <option value="iges">IGES (.igs)</option>
          <option value="obj">OBJ (.obj)</option>
          <option value="stl">STL (.stl)</option>
          <option value="dxf">DXF (.dxf)</option>
          <option value="svg">Make2D top view (.svg)</option>
        </select>
      </div>

      {tab === 'model' && (
        <>
          <div class="nbs-tabs" role="tablist" aria-label="Command groups">
            {GROUPS.map((g) => (
              <button key={g} type="button" role="tab" aria-selected={group === g} class={`nbs-tab${group === g ? ' is-on' : ''}`} onClick={() => setGroup(g)}>
                {g}
              </button>
            ))}
          </div>
          <div class="nbs-commands" data-testid="nbs-commands">
            {COMMANDS.filter((c) => c.group === group).map((c) => (
              <button key={c.name} type="button" class={`nbs-cmd${active === c.name ? ' is-on' : ''}`} title={c.help} onClick={() => void run(c.name)} data-testid={`nbs-cmd-${c.name}`}>
                {c.name}
              </button>
            ))}
          </div>
          <div class="nbs-cli">
            <div class="nbs-history" aria-live="polite">
              {history.slice(-3).map((h, i) => (
                <div key={`${history.length}-${i}`}>{h}</div>
              ))}
            </div>
            <form
              class="nbs-prompt"
              onSubmit={(e) => {
                e.preventDefault();
                submit(input);
              }}
            >
              <label class="nbs-prompt-label" for="nbs-command-line">
                {prompt}:
              </label>
              <input
                id="nbs-command-line"
                ref={commandLine}
                class="input input-small nbs-command-line"
                autoComplete="off"
                spellcheck={false}
                value={input}
                data-testid="nbs-command-line"
                onInput={(e) => setInput(e.currentTarget.value)}
              />
              {ask?.kind === 'choice' &&
                ask.choices.map((c) => (
                  <button key={c} type="button" class={`button button-small${c === ask.value ? '' : ' button-quiet'}`} onClick={() => ask.resolve(c)}>
                    {c}
                  </button>
                ))}
              {ask && (
                <button type="button" class="button button-small button-quiet" onClick={cancel}>
                  Cancel (Esc)
                </button>
              )}
              {busy && <span class="nbs-busy">{busy}</span>}
            </form>
            {suggestions.length > 0 && (
              <ul class="nbs-suggest" role="listbox" aria-label="Commands">
                {suggestions.map((c) => (
                  <li key={c.name}>
                    <button
                      type="button"
                      onClick={() => {
                        setInput('');
                        void run(c.name);
                      }}
                    >
                      <strong>{c.name}</strong> <span class="tone-muted">{c.help}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <div class={`nbs-main${tab === 'graph' ? ' is-graph' : ''}`}>
        {tab === 'graph' && (
          <div class="nbs-graph">
            <div class="nbs-palette">
              <input
                class="input input-small"
                type="search"
                placeholder="Find a component"
                aria-label="Find a component"
                value={paletteSearch}
                onInput={(e) => setPaletteSearch(e.currentTarget.value)}
              />
              {!paletteSearch.trim() && (
                <div class="nbs-cats" role="tablist" aria-label="Component groups">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="tab"
                      aria-selected={palette === c}
                      class={`nbs-cat${palette === c ? ' is-on' : ''}`}
                      style={{ borderColor: CATEGORY_COLOURS[c] }}
                      onClick={() => setPalette(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
              <div class="nbs-components" data-testid="nbs-components">
                {paletteList.map((c) => (
                  <button key={c.id} type="button" class="nbs-component" title={c.help} onClick={() => addComponent(c.id)} style={{ borderLeftColor: CATEGORY_COLOURS[c.category] }}>
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
            <div class="nbs-canvas">
              <NodeEditor<NodeData> doc={graph} kinds={kinds} onChange={setGraph} selected={graphSel} onSelect={setGraphSel} body={nodeBody} height="fill" multiInput testId="nbs-graph" />
              <div class="nbs-graph-bar" data-testid="nbs-graph-bar">
                <button type="button" class="button button-small" onClick={() => bake()} data-testid="nbs-bake">
                  Bake all
                </button>
                {graphNode && (
                  <button type="button" class="button button-small button-quiet" onClick={() => bake(graphNode.id)}>
                    Bake {COMPONENT_BY_ID.get(graphNode.type)?.name}
                  </button>
                )}
                <span class="tone-muted">{solution ? `${graph.nodes.length} components, ${solution.errors.size} with problems` : 'Working it out…'}</span>
              </div>
              {graphNode && (
                <div class="nbs-inspector">
                  <strong>{COMPONENT_BY_ID.get(graphNode.type)?.name}</strong> <span class="tone-muted">{COMPONENT_BY_ID.get(graphNode.type)?.help}</span>
                  {graphNode.type === 'slider' && (
                    <div class="nbs-row">
                      {(['min', 'max', 'step'] as const).map((k) => (
                        <label key={k} class="nbs-field">
                          <span class="control-label">{k === 'min' ? 'Smallest' : k === 'max' ? 'Largest' : 'Step'}</span>
                          <input
                            class="input input-small"
                            type="number"
                            value={graphNode.data[k] ?? (k === 'step' ? 0.1 : k === 'min' ? 0 : 10)}
                            onChange={(e) => setNodeData(graphNode.id, { [k]: Number(e.currentTarget.value) })}
                          />
                        </label>
                      ))}
                    </div>
                  )}
                  {graphNode.type === 'valuelist' && (
                    <textarea
                      class="input"
                      rows={4}
                      aria-label="Values, one a line"
                      value={graphNode.data.choices ?? ''}
                      onInput={(e) => setNodeData(graphNode.id, { choices: e.currentTarget.value })}
                    />
                  )}
                  {graphNode.type === 'script' && (
                    <textarea
                      class="input nbs-code"
                      rows={8}
                      aria-label="Script"
                      spellcheck={false}
                      value={graphNode.data.code ?? ''}
                      onInput={(e) => setNodeData(graphNode.id, { code: e.currentTarget.value })}
                    />
                  )}
                  <label class="nbs-check">
                    <input type="checkbox" checked={graphNode.data.preview !== false} onChange={(e) => setNodeData(graphNode.id, { preview: e.currentTarget.checked })} /> Preview in the viewport
                  </label>
                </div>
              )}
            </div>
          </div>
        )}
        <div class="nbs-views">
          <canvas
            ref={canvas}
            class="nbs-canvas3d"
            data-testid="nbs-viewports"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerLeave={() => setCursor(null)}
            onDblClick={(e) => {
              const i = scene.current?.viewAt(local(e).x, local(e).y) ?? -1;
              if (i >= 0 && tab === 'model') setSingle((s) => (s === null ? i : null));
            }}
          />
          {tab === 'model' &&
            (single === null ? [0, 1, 2, 3] : [single]).map((i) => (
              <button
                key={i}
                type="button"
                class="nbs-view-label"
                style={single === null ? { left: `calc(${(i % 2) * 50}% + 6px)`, top: `calc(${Math.floor(i / 2) * 50}% + 6px)` } : { left: '6px', top: '6px' }}
                onClick={() => setSingle((s) => (s === null ? i : null))}
                title={single === null ? 'Show this view alone' : 'Show all four views'}
              >
                {['Top', 'Front', 'Right', 'Perspective'][i]}
              </button>
            ))}
          {box && (
            <div
              class={`nbs-box${box.x1 < box.x0 ? ' is-crossing' : ''}`}
              style={{ left: `${Math.min(box.x0, box.x1)}px`, top: `${Math.min(box.y0, box.y1)}px`, width: `${Math.abs(box.x1 - box.x0)}px`, height: `${Math.abs(box.y1 - box.y0)}px` }}
            />
          )}
        </div>
        {tab === 'model' && (
          <aside class="nbs-side">
            <Segmented
              label="Panel"
              value={side}
              choices={[
                { value: 'properties', label: 'Properties' },
                { value: 'layers', label: 'Layers' },
                { value: 'help', label: 'Commands' },
              ]}
              onChange={setSide}
            />
            {side === 'properties' && (
              <div class="nbs-panel-body" data-testid="nbs-properties">
                {selectedObjects.length === 0 && (
                  <p class="tone-muted">Nothing selected. Click an object, drag a window (left to right: inside it; right to left: touching it), Shift adds, Ctrl removes.</p>
                )}
                {selectedObjects.length > 1 && <p>{selectedObjects.length} objects selected.</p>}
                {sel1 && (
                  <>
                    <p>
                      <strong>{kindName(sel1)}</strong>
                      {sel1.curve
                        ? `, degree ${sel1.curve.degree}, ${sel1.curve.points.length} control points`
                        : sel1.surface
                          ? `, ${sel1.surface.points.length} × ${(sel1.surface.points[0] as Vec3[]).length} control points`
                          : sel1.brep
                            ? sel1.brep.solid
                              ? `, volume ${sel1.brep.volume.toFixed(3)}`
                              : `, area ${sel1.brep.area.toFixed(3)}`
                            : sel1.point
                              ? ` at ${fmt(sel1.point)}`
                              : ''}
                    </p>
                    <label class="nbs-field">
                      <span class="control-label">Name</span>
                      <input class="input input-small" value={sel1.name} onChange={(e) => ui.replace([sel1], [{ ...sel1, name: e.currentTarget.value }])} />
                    </label>
                  </>
                )}
                {selectedObjects.length > 0 && (
                  <>
                    <label class="nbs-field">
                      <span class="control-label">Layer</span>
                      <select
                        class="select select-small"
                        value={selectedObjects[0]?.layer}
                        onChange={(e) =>
                          ui.replace(
                            selectedObjects,
                            selectedObjects.map((o) => ({ ...o, layer: e.currentTarget.value })),
                          )
                        }
                      >
                        {doc.layers.map((l) => (
                          <option key={l.name} value={l.name}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label class="nbs-field">
                      <span class="control-label">Render colour</span>
                      <input
                        type="color"
                        class="nbs-colour"
                        value={selectedObjects[0]?.material?.colour ?? '#c9cfd6'}
                        onInput={(e) => ui.setMaterial(selectedObjects, { ...(selectedObjects[0]?.material ?? { colour: '#c9cfd6', metal: 0, rough: 0.55 }), colour: e.currentTarget.value })}
                      />
                    </label>
                    <label class="nbs-field">
                      <span class="control-label">Metal and roughness</span>
                      <span class="nbs-row">
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          aria-label="Metal"
                          value={selectedObjects[0]?.material?.metal ?? 0}
                          onInput={(e) => ui.setMaterial(selectedObjects, { ...(selectedObjects[0]?.material ?? { colour: '#c9cfd6', metal: 0, rough: 0.55 }), metal: Number(e.currentTarget.value) })}
                        />
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          aria-label="Roughness"
                          value={selectedObjects[0]?.material?.rough ?? 0.55}
                          onInput={(e) => ui.setMaterial(selectedObjects, { ...(selectedObjects[0]?.material ?? { colour: '#c9cfd6', metal: 0, rough: 0.55 }), rough: Number(e.currentTarget.value) })}
                        />
                      </span>
                    </label>
                  </>
                )}
              </div>
            )}
            {side === 'layers' && (
              <div class="nbs-panel-body" data-testid="nbs-layers">
                <ul class="nbs-layers">
                  {doc.layers.map((l) => (
                    <li key={l.name} class={l.name === doc.layer ? 'is-current' : ''}>
                      <button type="button" class="nbs-layer-name" title="Make this the current layer" onClick={() => setDoc((d) => ({ ...d, layer: l.name }), false)}>
                        {l.name === doc.layer ? '✓ ' : ''}
                        {l.name}
                      </button>
                      <input
                        type="color"
                        class="nbs-colour"
                        aria-label={`Colour of ${l.name}`}
                        value={l.colour}
                        onInput={(e) => setDoc((d) => ({ ...d, layers: d.layers.map((x) => (x.name === l.name ? { ...x, colour: e.currentTarget.value } : x)) }), false)}
                      />
                      <label class="nbs-check" title="Shown">
                        <input
                          type="checkbox"
                          checked={!l.hidden}
                          onChange={(e) => setDoc((d) => ({ ...d, layers: d.layers.map((x) => (x.name === l.name ? { ...x, hidden: !e.currentTarget.checked } : x)) }), false)}
                        />{' '}
                        On
                      </label>
                      <span class="tone-muted nbs-count">{doc.objects.filter((o) => o.layer === l.name).length}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  onClick={() => {
                    const name = `Layer ${doc.layers.length + 1}`;
                    setDoc((d) => ({ ...d, layers: [...d.layers, { name, colour: LAYER_COLOURS[d.layers.length % LAYER_COLOURS.length] as string }], layer: name }), false);
                  }}
                >
                  New layer
                </button>
              </div>
            )}
            {side === 'help' && (
              <div class="nbs-panel-body nbs-help">
                {GROUPS.map((g) => (
                  <details key={g}>
                    <summary>{g}</summary>
                    <dl>
                      {COMMANDS.filter((c) => c.group === g).map((c) => (
                        <div key={c.name}>
                          <dt>
                            {c.name}
                            {c.aliases?.length ? <span class="tone-muted"> ({c.aliases.join(', ')})</span> : null}
                          </dt>
                          <dd>{c.help}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      <div class="nbs-status" data-testid="nbs-status">
        <span class="nbs-coords" data-testid="nbs-coords">
          {cursor ? `${cursor.snap ? `${SNAP_NAMES[cursor.snap as keyof typeof SNAP_NAMES] ?? cursor.snap}: ` : ''}${fmt(cursor.p)}` : 'x, y, z'}
        </span>
        <label class="nbs-check">
          Layer
          <select class="select select-small" value={doc.layer} onChange={(e) => setDoc((d) => ({ ...d, layer: e.currentTarget.value }), false)}>
            {doc.layers.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <span class="nbs-snaps" role="group" aria-label="Object snaps">
          <label class="nbs-check">
            <input type="checkbox" checked={snapping.on} onChange={(e) => setSnapping((s) => ({ ...s, on: e.currentTarget.checked }))} /> Osnap
          </label>
          {SNAPS.map((k) => (
            <button
              key={k}
              type="button"
              class={`nbs-snap${snapping.kinds.has(k) ? ' is-on' : ''}`}
              aria-pressed={snapping.kinds.has(k)}
              onClick={() =>
                setSnapping((s) => {
                  const next = new Set(s.kinds);
                  if (next.has(k)) next.delete(k);
                  else next.add(k);
                  return { ...s, kinds: next };
                })
              }
            >
              {SNAP_NAMES[k]}
            </button>
          ))}
          <button type="button" class={`nbs-snap${snapping.ortho ? ' is-on' : ''}`} aria-pressed={snapping.ortho} onClick={() => setSnapping((s) => ({ ...s, ortho: !s.ortho }))}>
            Ortho
          </button>
        </span>
        <label class="nbs-check">
          Grid
          <input
            class="input input-small nbs-num-input"
            type="number"
            min={0.001}
            step={0.5}
            value={snapping.grid}
            onChange={(e) => setSnapping((s) => ({ ...s, grid: Math.max(0.001, Number(e.currentTarget.value) || 1) }))}
          />
        </label>
        <span class="nbs-grow" />
        <label class="nbs-check">
          <input type="checkbox" checked={points} onChange={(e) => setPoints(e.currentTarget.checked)} /> Points
        </label>
        <select class="select select-small" aria-label="Display" value={mode} data-testid="nbs-display" onChange={(e) => setMode(e.currentTarget.value as DisplayMode)}>
          <option value="wireframe">Wireframe</option>
          <option value="shaded">Shaded</option>
          <option value="rendered">Rendered</option>
          <option value="ghosted">Ghosted</option>
          <option value="xray">X-Ray</option>
        </select>
        <span class="tone-muted">{doc.objects.length} objects</span>
      </div>
    </div>
  );
}

/**
 * NURBS Studio works in a window of its own (a tab in the browser), so its viewports,
 * command line and graph get the whole screen; the main window keeps a way back to it.
 */
function NurbsStudio() {
  const standalone = location.hash.startsWith('#/window/');
  const [here, setHere] = useState(false);
  const opened = useRef(false);
  const open = () => attempt(() => openToolWindow('nurbs-studio', 'NURBS Studio', { maximized: true }));
  useEffect(() => {
    // On the desktop the window opens straight away; a browser would block an unasked tab.
    if (standalone || !isDesktop || opened.current) return;
    opened.current = true;
    void open();
  }, [standalone]);
  if (standalone || here) return <NurbsStudioWorkspace />;
  return (
    <div class="tool nbs-launch" data-testid="tool" data-state="done">
      <div class="nbs-launch-card">
        <p>
          {isDesktop
            ? 'NURBS Studio opens in a window of its own, so its viewports, command line and graph have the whole screen.'
            : 'NURBS Studio works in a tab of its own, so its viewports, command line and graph have the whole screen.'}
        </p>
        <div class="nbs-launch-actions">
          <button type="button" class="button" onClick={() => void open()} data-testid="nbs-open-window">
            {isDesktop ? 'Show NURBS Studio' : 'Open NURBS Studio in a new tab'}
          </button>
          <button type="button" class="button button-quiet" onClick={() => setHere(true)} data-testid="nbs-use-here">
            Use it in this window
          </button>
        </div>
        <p class="tone-muted">Both places open the same model, so work in one at a time.</p>
      </div>
    </div>
  );
}

export default defineCustomTool(NurbsStudio);
