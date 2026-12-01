/**
 * Digital-twin dashboard builder: simulated or recorded signals flow through processing
 * nodes into gauges, trends, lamps and readouts, updated live.  Nothing is connected to
 * real equipment; recorded data is pasted in as CSV.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { type GNode, type GraphDoc, NodeEditor, type NodeKind, newId, topoOrder } from './_nodes';
import { Sure } from './_shared';

type Data = Record<string, string | number | boolean>;

interface Spec extends NodeKind<Data> {
  readonly defaults: Data;
  readonly widget?: boolean;
}

const KINDS: Record<string, Spec> = {
  sensor: { title: 'Simulated sensor', inputs: [], outputs: ['value'], color: '#0969da', defaults: { label: 'Temperature', unit: '°C', wave: 'sine', min: 18, max: 32, period: 30, noise: 0.3 } },
  csv: { title: 'Recorded data (CSV)', inputs: [], outputs: ['value'], color: '#0969da', defaults: { label: 'Recorded', unit: '', column: 1, csv: 'time,value\n0,10\n1,12\n2,15\n3,13\n4,11' } },
  constant: { title: 'Set point', inputs: [], outputs: ['value'], color: '#0969da', defaults: { label: 'Set point', unit: '', value: 25 } },
  formula: { title: 'Formula', inputs: ['a', 'b'], outputs: ['value'], color: '#8250df', defaults: { label: 'Formula', unit: '', expr: 'a - b' } },
  smooth: { title: 'Moving average', inputs: ['value'], outputs: ['value'], color: '#8250df', defaults: { label: 'Smoothed', unit: '', samples: 8 } },
  alarm: { title: 'Alarm', inputs: ['value'], outputs: ['active'], color: '#cf222e', defaults: { label: 'Alarm', unit: '', high: 30, low: 0, hysteresis: 0.5 } },
  gauge: { title: 'Gauge', inputs: ['value'], outputs: [], color: '#1a7f37', widget: true, defaults: { label: 'Gauge', unit: '', min: 0, max: 50 } },
  trend: { title: 'Trend chart', inputs: ['value'], outputs: [], color: '#1a7f37', widget: true, defaults: { label: 'Trend', unit: '', seconds: 60 } },
  readout: { title: 'Readout', inputs: ['value'], outputs: [], color: '#1a7f37', widget: true, defaults: { label: 'Value', unit: '', decimals: 1 } },
  lamp: { title: 'Indicator lamp', inputs: ['value'], outputs: [], color: '#1a7f37', widget: true, defaults: { label: 'Status', unit: '', on: 'Alarm', off: 'Normal' } },
};

const add = (type: string, x: number, y: number, data: Data = {}): GNode<Data> => ({ id: newId('n'), type, x, y, data: { ...(KINDS[type]?.defaults ?? {}), ...data } });

function starter(): GraphDoc<Data> {
  const s = add('sensor', 30, 40);
  const sp = add('constant', 30, 260);
  const avg = add('smooth', 300, 40);
  const al = add('alarm', 300, 220, { high: 29, label: 'Over temperature' });
  const g = add('gauge', 580, 20, { label: 'Gallery temperature', unit: '°C', min: 10, max: 40 });
  const t = add('trend', 580, 170, { label: 'Temperature trend', unit: '°C' });
  const l = add('lamp', 580, 330, { label: 'Over temperature' });
  const e = (a: GNode<Data>, ap: string, b: GNode<Data>, bp: string) => ({ id: newId('e'), from: { node: a.id, port: ap }, to: { node: b.id, port: bp } });
  return {
    nodes: [s, sp, avg, al, g, t, l],
    edges: [e(s, 'value', avg, 'value'), e(avg, 'value', g, 'value'), e(avg, 'value', t, 'value'), e(avg, 'value', al, 'value'), e(al, 'active', l, 'value')],
  };
}

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** A deterministic pseudo-random sequence, so the same time gives the same noise. */
const noiseAt = (seed: number): number => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

export function sensorValue(d: Data, t: number): number {
  const min = num(d.min);
  const max = num(d.max, 1);
  const period = Math.max(0.1, num(d.period, 10));
  const phase = (t % period) / period;
  const mid = (min + max) / 2;
  const amp = (max - min) / 2;
  let v: number;
  switch (d.wave) {
    case 'square':
      v = phase < 0.5 ? max : min;
      break;
    case 'ramp':
      v = min + (max - min) * phase;
      break;
    case 'step':
      v = t >= period ? max : min;
      break;
    case 'random walk':
      v = mid + amp * Math.sin(t / period) * 0.6 + amp * 0.4 * noiseAt(Math.floor(t / 2));
      break;
    default:
      v = mid + amp * Math.sin(2 * Math.PI * phase);
  }
  return v + num(d.noise) * noiseAt(t * 7.13);
}

export function csvSeries(text: string, column: number): number[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.split(/[,;\t]/)[column])
    .map((cell) => Number(cell))
    .filter((v) => Number.isFinite(v));
}

interface Frame {
  values: Map<string, number>;
  history: Map<string, number[]>;
  alarms: Map<string, boolean>;
  averages: Map<string, number[]>;
}

/** Works out one tick of the graph at time `t` seconds. */
export function step(doc: GraphDoc<Data>, t: number, frame: Frame, evaluate: (expr: string, scope: Record<string, number>) => number): void {
  const input = (node: GNode<Data>, port: string): number => {
    const edge = doc.edges.find((e) => e.to.node === node.id && e.to.port === port);
    return edge ? (frame.values.get(edge.from.node) ?? 0) : 0;
  };
  for (const node of topoOrder(doc)) {
    const d = node.data;
    let v = 0;
    switch (node.type) {
      case 'sensor':
        v = sensorValue(d, t);
        break;
      case 'csv': {
        const series = csvSeries(String(d.csv), num(d.column, 1));
        v = series.length ? (series[Math.floor(t) % series.length] ?? 0) : 0;
        break;
      }
      case 'constant':
        v = num(d.value);
        break;
      case 'formula':
        try {
          v = evaluate(String(d.expr), { a: input(node, 'a'), b: input(node, 'b'), t });
        } catch {
          v = Number.NaN;
        }
        break;
      case 'smooth': {
        const list = [...(frame.averages.get(node.id) ?? []), input(node, 'value')].slice(-Math.max(1, num(d.samples, 8)));
        frame.averages.set(node.id, list);
        v = list.reduce((a, b) => a + b, 0) / list.length;
        break;
      }
      case 'alarm': {
        const x = input(node, 'value');
        const was = frame.alarms.get(node.id) ?? false;
        const h = num(d.hysteresis);
        const active = was ? x > num(d.high) - h || x < num(d.low) + h : x > num(d.high) || x < num(d.low);
        frame.alarms.set(node.id, active);
        v = active ? 1 : 0;
        break;
      }
      default:
        v = input(node, 'value');
    }
    frame.values.set(node.id, v);
    if (node.type === 'trend') frame.history.set(node.id, [...(frame.history.get(node.id) ?? []), v].slice(-Math.max(10, num(d.seconds, 60) * 4)));
  }
}

function Gauge({ d, v }: { d: Data; v: number }) {
  const min = num(d.min);
  const max = num(d.max, 1);
  // No reading yet (or a broken formula) leaves the dial empty rather than drawing NaN.
  const f = Number.isFinite(v) ? Math.max(0, Math.min(1, (v - min) / (max - min || 1))) : 0;
  const a = Math.PI * (1 - f);
  return (
    <svg viewBox="0 0 200 120" width="200" height="120" role="img" aria-label={`${d.label}: ${v.toFixed(1)} ${d.unit}`}>
      <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="var(--border, #d0d7de)" stroke-width="14" />
      {f > 0 && <path d={`M20 100 A80 80 0 0 1 ${100 + 80 * Math.cos(a)} ${100 - 80 * Math.sin(a)}`} fill="none" stroke="#2f81f7" stroke-width="14" />}
      <text x="100" y="96" text-anchor="middle" font-size="22" fill="currentColor">
        {Number.isFinite(v) ? v.toFixed(1) : '—'}
      </text>
      <text x="100" y="116" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.7">
        {String(d.unit)} ({min}–{max})
      </text>
    </svg>
  );
}

function Trend({ values: all }: { values: number[] }) {
  const values = all.filter(Number.isFinite);
  if (values.length < 2) return <svg width="260" height="90" role="img" aria-label="Trend (waiting for data)" />;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 256 + 2},${86 - ((v - lo) / span) * 80}`).join(' ');
  return (
    <svg viewBox="0 0 260 90" width="260" height="90" role="img" aria-label={`Trend from ${lo.toFixed(1)} to ${hi.toFixed(1)}`}>
      <polyline points={pts} fill="none" stroke="#2f81f7" stroke-width="2" />
      <text x="2" y="10" font-size="10" fill="currentColor" opacity="0.7">
        {hi.toFixed(1)}
      </text>
      <text x="2" y="88" font-size="10" fill="currentColor" opacity="0.7">
        {lo.toFixed(1)}
      </text>
    </svg>
  );
}

function DigitalTwin() {
  const [doc, setDoc, ready] = useDocument<GraphDoc<Data>>('digital-twin', starter, (v) => (v && Array.isArray((v as GraphDoc<Data>).nodes) ? (v as GraphDoc<Data>) : null));
  const [selected, setSelected] = useState('');
  const [kind, setKind] = useState('sensor');
  const [running, setRunning] = useState(true);
  const [, setTick] = useState(0);
  const frame = useRef<Frame>({ values: new Map(), history: new Map(), alarms: new Map(), averages: new Map() });
  const clock = useRef(0);
  const evaluator = useRef<((expr: string, scope: Record<string, number>) => number) | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  useEffect(() => {
    void import('mathjs').then((m) => {
      evaluator.current = (expr, scope) => Number(m.evaluate(expr, { ...scope }));
    });
  }, []);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      clock.current += 0.25;
      step(docRef.current, clock.current, frame.current, evaluator.current ?? (() => Number.NaN));
      setTick((n) => n + 1);
    }, 250);
    return () => clearInterval(timer);
  }, [running]);
  const widgets = useMemo(() => doc.nodes.filter((n) => KINDS[n.type]?.widget), [doc]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const node = doc.nodes.find((n) => n.id === selected);
  const value = (id: string): number => frame.current.values.get(id) ?? Number.NaN;
  const fmt = (v: number, d: Data): string => (Number.isFinite(v) ? `${v.toFixed(num(d.decimals, 1))} ${d.unit ?? ''}` : '—');
  const set = (key: string, v: string | number | boolean): void => setDoc({ ...doc, nodes: doc.nodes.map((n) => (n.id === selected ? { ...n, data: { ...n.data, [key]: v } } : n)) });

  return (
    <section class="ws-main" data-testid="digital-twin">
      <div class="ws-toolbar">
        <select value={kind} aria-label="Block to add" onChange={(e) => setKind(e.currentTarget.value)}>
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="button button-small"
          data-testid="dt-add"
          onClick={() => {
            const n = add(kind, 80 + (doc.nodes.length % 4) * 50, 80 + (doc.nodes.length % 5) * 40);
            setDoc({ ...doc, nodes: [...doc.nodes, n] });
            setSelected(n.id);
          }}
        >
          Add block
        </button>
        <button type="button" class="button button-small" data-testid="dt-run" onClick={() => setRunning(!running)}>
          {running ? 'Pause' : 'Run'}
        </button>
        <span class="ws-muted grow">t = {clock.current.toFixed(1)} s</span>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            void pickFile('.json').then(async (f) => {
              if (!f) return;
              const next = JSON.parse(await f.text()) as GraphDoc<Data>;
              if (Array.isArray(next.nodes)) setDoc(next);
            })
          }
        >
          Open
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('digital-twin.json', JSON.stringify(doc, null, 2), 'application/json')}>
          Save
        </button>
      </div>
      <div class="dt-dashboard" data-testid="dt-dashboard">
        {widgets.map((w) => {
          const v = value(w.id);
          return (
            <div key={w.id} class="dt-widget">
              <strong>{String(w.data.label)}</strong>
              {w.type === 'gauge' && <Gauge d={w.data} v={v} />}
              {w.type === 'trend' && <Trend values={frame.current.history.get(w.id) ?? []} />}
              {w.type === 'readout' && <div class="dt-readout">{fmt(v, w.data)}</div>}
              {w.type === 'lamp' && (
                <div class="dt-lamp-row">
                  <span class={`dt-lamp${v > 0.5 ? ' is-on' : ''}`} aria-hidden="true" />
                  {v > 0.5 ? String(w.data.on) : String(w.data.off)}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <NodeEditor<Data>
        doc={doc}
        kinds={KINDS}
        onChange={setDoc}
        selected={selected}
        onSelect={setSelected}
        testId="dt-graph"
        height={420}
        body={(n) => (
          <div class="ne-body-text">
            {String(n.data.label)}
            <div class="mono">{fmt(value(n.id), n.data)}</div>
          </div>
        )}
      />
      {node && (
        <div class="ws-grid2">
          {Object.entries(node.data).map(([key, v]) =>
            key === 'csv' ? (
              <label key={key}>
                {key}
                <textarea class="mono" rows={5} value={String(v)} onInput={(e) => set(key, e.currentTarget.value)} />
              </label>
            ) : key === 'wave' ? (
              <label key={key}>
                {key}
                <select value={String(v)} onChange={(e) => set(key, e.currentTarget.value)}>
                  {['sine', 'square', 'ramp', 'step', 'random walk'].map((w) => (
                    <option key={w}>{w}</option>
                  ))}
                </select>
              </label>
            ) : (
              <label key={key}>
                {key}
                <input
                  class="mono"
                  value={String(v)}
                  onInput={(e) =>
                    set(key, typeof v === 'number' && e.currentTarget.value.trim() !== '' && Number.isFinite(Number(e.currentTarget.value)) ? Number(e.currentTarget.value) : e.currentTarget.value)
                  }
                />
              </label>
            ),
          )}
          <Sure
            class="button button-small button-quiet"
            sure="Remove this block?"
            onConfirm={() => {
              setDoc({ nodes: doc.nodes.filter((n) => n.id !== node.id), edges: doc.edges.filter((e) => e.from.node !== node.id && e.to.node !== node.id) });
              setSelected('');
            }}
          >
            Remove block
          </Sure>
        </div>
      )}
      <p class="ws-muted">Formula blocks use a and b (their inputs) and t (seconds), e.g. "a - b" or "a * 9/5 + 32". Recorded data plays one row per second and loops.</p>
    </section>
  );
}

export default defineWorkspaceTool(DigitalTwin);
