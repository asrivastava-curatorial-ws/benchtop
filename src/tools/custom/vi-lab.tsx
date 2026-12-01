/**
 * Virtual Instrument Lab: build instruments the way LabVIEW does, with a front panel of
 * knobs, switches, gauges and charts, and a block diagram of nodes wired by data flow
 * that runs as a timed loop.  Signals, analysis (FFT, statistics, filters, PID),
 * simulated plants, serial ports, the microphone, CSV logging and alarms.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { errorMessage } from '../../lib/errors';
import { useDocument } from '../../lib/kv-store';
import {
  arr,
  bool,
  compatible,
  type Diagram,
  defaultProps,
  FORMULA,
  formatNumber,
  type Io,
  NODES,
  type NodeDef,
  nodeDef,
  num,
  Runner,
  runOrder,
  type TickResult,
  text,
  type Value,
  type VNode,
  type Wire,
} from '../../lib/vi/engine';
import { EXAMPLES } from '../../lib/vi/examples';
import { isDesktop, pickFile, readTextFile, saveFile } from '../../platform';
import { LineSplitter, openSerialLink, type PortInfo, type SerialLink, serialPorts, serialSupport } from '../../platform/serial';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool, type Values } from '../types';
import { usePersistentState } from './_shared';

type ViewMode = 'panel' | 'diagram' | 'both';
interface Ui {
  readonly mode: ViewMode;
  readonly values: boolean;
}
const readUi = (stored: Values | undefined): Ui => ({ mode: stored?.mode === 'panel' || stored?.mode === 'diagram' ? stored.mode : 'both', values: stored?.values !== false });
const writeUi = (ui: Ui): Values => ({ ...ui });

const NODE_W = 156;
const HEAD = 24;
const ROW = 18;
const nodeHeight = (def: NodeDef) => HEAD + Math.max(def.inputs.length, def.outputs.length, 1) * ROW + 8;
const inPos = (node: VNode, port: number) => ({ x: node.x, y: node.y + HEAD + port * ROW + ROW / 2 });
const outPos = (node: VNode, port: number) => ({ x: node.x + NODE_W, y: node.y + HEAD + port * ROW + ROW / 2 });

let counter = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(++counter).toString(36)}`;

function validDiagram(stored: unknown): Diagram | null {
  if (!stored || typeof stored !== 'object') return null;
  const d = stored as Diagram;
  if (d.version !== 1 || !Array.isArray(d.nodes) || !Array.isArray(d.wires)) return null;
  return { ...d, nodes: d.nodes.filter((n) => nodeDef(n.type)), rate: Math.max(1, Math.min(100, num(d.rate, 10))) };
}

/* ------------------------------------------------------------------- the I/O -- */

/** Serial ports, the microphone, logs and tones for one run. */
class PageIo implements Io {
  private readonly links = new Map<string, { link: SerialLink | null; last: string; lines: string[]; error?: string }>();
  private mic: { analyser: AnalyserNode; context: AudioContext; stream: MediaStream; buffer: Float32Array<ArrayBuffer> } | null = null;
  private micAsked = false;
  private readonly logs = new Map<string, { header: readonly string[]; rows: (readonly Value[])[] }>();
  private audio: AudioContext | null = null;
  private readonly tones = new Map<string, { osc: OscillatorNode; gain: GainNode }>();
  problems: string[] = [];

  async open(diagram: Diagram): Promise<void> {
    const wanted = new Map<string, number>();
    for (const n of diagram.nodes) if (n.type === 'serial-read' || n.type === 'serial-write') wanted.set(String(n.props.port ?? ''), num(n.props.baud, 9600));
    for (const [port, baud] of wanted) {
      if (serialSupport() === 'none') {
        this.problems.push('Serial ports need the Benchtop desktop app (or Chrome).');
        break;
      }
      if (!port && isDesktop) {
        this.problems.push('Choose a port in each Serial node.');
        continue;
      }
      const entry: { link: SerialLink | null; last: string; lines: string[]; error?: string } = { link: null, last: '', lines: [] };
      this.links.set(port, entry);
      const splitter = new LineSplitter();
      try {
        entry.link = await openSerialLink({ port, baud }, { onData: (bytes) => entry.lines.push(...splitter.feed(bytes)), onClosed: (reason) => (entry.error = reason) });
      } catch (error) {
        this.problems.push(`${port || 'Serial port'}: ${errorMessage(error)}`);
      }
    }
  }

  serial(port: string): { last: string; lines: string[] } {
    const entry = this.links.get(port);
    if (!entry) return { last: '', lines: [] };
    const lines = entry.lines.splice(0);
    if (lines.length) entry.last = lines[lines.length - 1] as string;
    return { last: entry.last, lines };
  }

  serialWrite(port: string, _baud: number, value: string): void {
    void this.links.get(port)?.link?.write(new TextEncoder().encode(value));
  }

  microphone(size: number): number[] {
    if (!this.mic && !this.micAsked) {
      this.micAsked = true;
      void navigator.mediaDevices
        ?.getUserMedia({ audio: true })
        .then((stream) => {
          const context = new AudioContext();
          const analyser = context.createAnalyser();
          analyser.fftSize = 8192;
          context.createMediaStreamSource(stream).connect(analyser);
          this.mic = { analyser, context, stream, buffer: new Float32Array(8192) };
        })
        .catch((error: unknown) => this.problems.push(`Microphone: ${errorMessage(error)}`));
    }
    if (!this.mic) return new Array(size).fill(0);
    this.mic.analyser.getFloatTimeDomainData(this.mic.buffer);
    return Array.from(this.mic.buffer.subarray(this.mic.buffer.length - size));
  }

  log(name: string, header: readonly string[], row: readonly Value[]): void {
    const entry = this.logs.get(name) ?? { header, rows: [] };
    if (entry.rows.length < 1_000_000) entry.rows.push(row);
    this.logs.set(name, entry);
  }

  tone(id: string, on: boolean, frequency: number): void {
    let tone = this.tones.get(id);
    if (on && !tone) {
      this.audio ??= new AudioContext();
      const osc = this.audio.createOscillator();
      const gain = this.audio.createGain();
      gain.gain.value = 0.08;
      osc.frequency.value = frequency;
      osc.connect(gain).connect(this.audio.destination);
      osc.start();
      tone = { osc, gain };
      this.tones.set(id, tone);
    } else if (!on && tone) {
      tone.osc.stop();
      this.tones.delete(id);
    } else if (tone) tone.osc.frequency.value = frequency;
  }

  /** Closes everything and returns the logs as CSV files. */
  async close(): Promise<{ name: string; csv: string; rows: number }[]> {
    for (const entry of this.links.values()) await entry.link?.close().catch(() => undefined);
    this.links.clear();
    if (this.mic) {
      for (const track of this.mic.stream.getTracks()) track.stop();
      void this.mic.context.close();
      this.mic = null;
    }
    for (const tone of this.tones.values()) tone.osc.stop();
    this.tones.clear();
    void this.audio?.close();
    this.audio = null;
    const cell = (v: Value) => {
      const s = text(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [...this.logs]
      .filter(([, l]) => l.rows.length)
      .map(([name, l]) => ({ name, rows: l.rows.length, csv: [l.header.map(cell).join(','), ...l.rows.map((r) => r.map(cell).join(','))].join('\n') + '\n' }));
  }
}

/* ---------------------------------------------------------------------- tool -- */

export function ViLab({ toolId }: { toolId: string }) {
  const [diagram, setDiagram] = useDocument<Diagram>('vi-lab', () => (EXAMPLES[0] as (typeof EXAMPLES)[number]).make(), validDiagram);
  const [ui, setUi] = usePersistentState<Ui>(toolId, readUi, writeUi);
  const [selected, setSelected] = useState<{ kind: 'node' | 'wire'; id: string } | null>(null);
  const [controls, setControls] = useState<Map<string, Value>>(new Map());
  const [result, setResult] = useState<TickResult | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState('');
  const run = useRef<{ runner: Runner; io: PageIo; timer: ReturnType<typeof setInterval>; last: number } | null>(null);
  const controlsRef = useRef(controls);
  controlsRef.current = controls;

  // Controls start from their "start value".
  useEffect(() => {
    setControls((current) => {
      const next = new Map<string, Value>();
      for (const n of diagram.nodes) {
        const def = nodeDef(n.type);
        if (def?.panel === 'control') next.set(n.id, current.get(n.id) ?? n.props.value ?? defaultProps(def).value ?? 0);
      }
      return next;
    });
  }, [diagram.nodes]);

  const order = useMemo(() => {
    try {
      runOrder(diagram);
      return '';
    } catch (error) {
      return errorMessage(error);
    }
  }, [diagram]);

  const stop = async () => {
    const current = run.current;
    run.current = null;
    if (!current) return;
    clearInterval(current.timer);
    setRunning(false);
    const logs = await current.io.close();
    for (const log of logs) {
      const saved = await saveFile(`${log.name}.csv`, log.csv, 'text/csv');
      if (saved.saved) notify(`Saved ${log.rows.toLocaleString()} rows to ${log.name}.csv.`);
    }
  };

  const start = async () => {
    if (order) return notify(order, 'error');
    if (diagram.nodes.some((n) => n.type === 'formula') && !FORMULA.compile) {
      const { compile } = await import('mathjs');
      FORMULA.compile = (source) => {
        try {
          const code = compile(source);
          return (scope) => code.evaluate({ ...scope });
        } catch {
          return null;
        }
      };
    }
    const io = new PageIo();
    await io.open(diagram);
    if (io.problems.length) setProblem(io.problems.join(' '));
    else setProblem('');
    let runner: Runner;
    try {
      runner = new Runner(diagram, io);
    } catch (error) {
      return notify(errorMessage(error), 'error');
    }
    const period = 1000 / Math.max(1, Math.min(100, diagram.rate));
    const state = { runner, io, last: performance.now(), timer: 0 as unknown as ReturnType<typeof setInterval> };
    state.timer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(1, (now - state.last) / 1000);
      state.last = now;
      setResult(state.runner.tick(dt, controlsRef.current));
      if (io.problems.length) setProblem(io.problems.join(' '));
    }, period);
    run.current = state;
    setRunning(true);
  };

  useEffect(
    () => () => {
      void stop();
    },
    [],
  );

  const update = (next: Diagram | ((d: Diagram) => Diagram)) => {
    if (run.current) void stop();
    setDiagram(next);
  };

  const setControl = (id: string, value: Value) => setControls((c) => new Map(c).set(id, value));

  return (
    <div class="vi" data-testid="vi-lab" data-running={running ? 'true' : 'false'}>
      <div class="ws-toolbar vi-toolbar">
        <button type="button" class={`button ${running ? '' : 'button-primary'}`} onClick={() => void (running ? stop() : start())} data-testid="vi-run">
          {running ? '■ Stop' : '▶ Run'}
        </button>
        <label class="vi-inline">
          <span class="control-label">Loop rate</span>
          <input
            class="input"
            type="number"
            min={1}
            max={100}
            value={diagram.rate}
            onInput={(e) => update((d) => ({ ...d, rate: Math.max(1, Math.min(100, Number(e.currentTarget.value) || 10)) }))}
            aria-label="Loop rate in ticks per second"
          />
          <span class="ws-muted">per second</span>
        </label>
        <div class="segmented segmented-small" role="radiogroup" aria-label="Show">
          {(['panel', 'diagram', 'both'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={ui.mode === m}
              class={ui.mode === m ? 'is-active' : ''}
              onClick={() => setUi((u) => ({ ...u, mode: m }))}
              data-testid={`vi-mode-${m}`}
            >
              {{ panel: 'Front panel', diagram: 'Block diagram', both: 'Both' }[m]}
            </button>
          ))}
        </div>
        <label class="check">
          <input type="checkbox" checked={ui.values} onChange={(e) => setUi((u) => ({ ...u, values: e.currentTarget.checked }))} />
          <span>Show values on wires</span>
        </label>
        <span class="grow" />
        <select
          class="input"
          value=""
          aria-label="Open an example"
          onChange={(e) => {
            const example = EXAMPLES.find((x) => x.id === e.currentTarget.value);
            if (example) {
              update(example.make());
              setSelected(null);
              notify(example.about);
            }
          }}
          data-testid="vi-example"
        >
          <option value="">Examples…</option>
          {EXAMPLES.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="button button-small"
          onClick={() => {
            update({ version: 1, name: 'Untitled instrument', rate: 10, nodes: [], wires: [] });
            setSelected(null);
          }}
        >
          New
        </button>
        <button
          type="button"
          class="button button-small"
          onClick={() =>
            attempt(async () => {
              const file = await pickFile('.json,.bvi');
              if (!file) return;
              const loaded = validDiagram(JSON.parse(await readTextFile(file)));
              if (!loaded) throw new Error('That file is not a Virtual Instrument Lab diagram.');
              update(loaded);
            })
          }
        >
          Open…
        </button>
        <button
          type="button"
          class="button button-small"
          onClick={() => attempt(() => saveFile(`${diagram.name.replace(/[^\w.-]+/g, '_') || 'instrument'}.bvi.json`, JSON.stringify(diagram, null, 2), 'application/json').then(() => undefined))}
          data-testid="vi-save"
        >
          Save…
        </button>
      </div>
      {order && <p class="recipe-error">{order}</p>}
      {problem && <p class="recipe-error">{problem}</p>}
      {result && result.errors.size > 0 && <p class="recipe-error">{[...result.errors].map(([id, e]) => `${diagram.nodes.find((n) => n.id === id)?.label ?? id}: ${e}`).join(' · ')}</p>}
      <div class={`vi-views vi-${ui.mode}`}>
        {ui.mode !== 'diagram' && (
          <FrontPanel
            diagram={diagram}
            controls={controls}
            setControl={setControl}
            result={result}
            onMove={(id, panel) => setDiagram((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, panel } : n)) }))}
          />
        )}
        {ui.mode !== 'panel' && <BlockDiagram diagram={diagram} update={update} selected={selected} setSelected={setSelected} result={running && ui.values ? result : null} />}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- front panel -- */

const widgetSize = (def: NodeDef): { w: number; h: number } => {
  switch (def.widget) {
    case 'chart':
    case 'graph':
    case 'xy':
      return { w: 400, h: 200 };
    case 'gauge':
    case 'knob':
      return { w: 180, h: 170 };
    case 'meter':
      return { w: 110, h: 250 };
    case 'table':
      return { w: 220, h: 160 };
    case 'string':
    case 'text':
      return { w: 190, h: 70 };
    default:
      return { w: 180, h: 72 };
  }
};

function FrontPanel({
  diagram,
  controls,
  setControl,
  result,
  onMove,
}: {
  diagram: Diagram;
  controls: Map<string, Value>;
  setControl: (id: string, v: Value) => void;
  result: TickResult | null;
  onMove: (id: string, panel: { x: number; y: number }) => void;
}) {
  const items = diagram.nodes.filter((n) => nodeDef(n.type)?.panel);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  // Widgets without a place yet go in rows.
  let auto = 0;
  const place = (n: VNode) => {
    if (n.panel) return n.panel;
    const i = auto++;
    return { x: 20 + (i % 4) * 200, y: 20 + Math.floor(i / 4) * 190 };
  };
  const height = Math.max(420, ...items.map((n) => place(n).y + widgetSize(nodeDef(n.type) as NodeDef).h + 20));
  auto = 0;
  return (
    <div
      class="vi-panel"
      ref={host}
      style={{ height: `${height}px` }}
      data-testid="vi-panel"
      onPointerMove={(e) => {
        const d = drag.current;
        const box = host.current?.getBoundingClientRect();
        if (!d || !box) return;
        onMove(d.id, { x: Math.max(0, Math.round((e.clientX - box.left - d.dx) / 10) * 10), y: Math.max(0, Math.round((e.clientY - box.top - d.dy) / 10) * 10) });
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    >
      {items.length === 0 && <p class="ws-muted vi-hint">Controls and indicators you add to the block diagram appear here.</p>}
      {items.map((n) => {
        const def = nodeDef(n.type) as NodeDef;
        const p = place(n);
        const size = widgetSize(def);
        const props = { ...defaultProps(def), ...n.props };
        const shown = result?.displays.get(n.id);
        return (
          <div key={n.id} class={`vi-widget vi-w-${def.widget}`} style={{ left: `${p.x}px`, top: `${p.y}px`, width: `${size.w}px`, minHeight: `${size.h}px` }} data-testid="vi-widget">
            <div
              class="vi-widget-title"
              title="Drag to move"
              onPointerDown={(e) => {
                const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                drag.current = { id: n.id, dx: e.clientX - box.left, dy: e.clientY - box.top };
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
              }}
              onPointerUp={() => {
                drag.current = null;
              }}
            >
              {n.label || def.label}
            </div>
            <Widget def={def} node={n} props={props} value={def.panel === 'control' ? controls.get(n.id) : shown} onChange={(v) => setControl(n.id, v)} />
          </div>
        );
      })}
    </div>
  );
}

function Widget({ def, node, props, value, onChange }: { def: NodeDef; node: VNode; props: Record<string, Value>; value: Value | Value[] | undefined; onChange: (v: Value) => void }) {
  const label = node.label || def.label;
  const min = num(props.min);
  const max = num(props.max, 100);
  const step = num(props.step, 1) || 1;
  switch (def.widget) {
    case 'numeric':
      return (
        <input
          class="input mono vi-number"
          type="number"
          min={min}
          max={max}
          step={step}
          value={num(value as Value)}
          aria-label={label}
          onInput={(e) => onChange(Number(e.currentTarget.value))}
          data-testid="vi-numeric"
        />
      );
    case 'slider':
      return (
        <div class="vi-slider">
          <input type="range" min={min} max={max} step={step} value={num(value as Value)} aria-label={label} onInput={(e) => onChange(Number(e.currentTarget.value))} />
          <span class="mono">{formatNumber(num(value as Value))}</span>
        </div>
      );
    case 'knob':
      return <Knob value={num(value as Value)} min={min} max={max} step={step} label={label} onChange={onChange} />;
    case 'toggle':
      return (
        <button
          type="button"
          class={`vi-toggle${bool(value as Value) ? ' is-on' : ''}`}
          role="switch"
          aria-checked={bool(value as Value)}
          aria-label={label}
          onClick={() => onChange(!bool(value as Value))}
          data-testid="vi-toggle"
        >
          <span class="vi-toggle-knob" />
          <span>{bool(value as Value) ? 'On' : 'Off'}</span>
        </button>
      );
    case 'button':
      return (
        <button
          type="button"
          class={`button vi-push${bool(value as Value) ? ' is-on' : ''}`}
          aria-pressed={bool(value as Value)}
          onPointerDown={() => onChange(true)}
          onPointerUp={() => onChange(false)}
          onPointerLeave={() => bool(value as Value) && onChange(false)}
          onKeyDown={(e) => e.key === ' ' && onChange(true)}
          onKeyUp={() => onChange(false)}
        >
          {label}
        </button>
      );
    case 'text':
      return <input class="input" value={text(value as Value)} aria-label={label} onInput={(e) => onChange(e.currentTarget.value)} />;
    case 'select': {
      const choices = String(props.choices ?? '')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      return (
        <select class="input" value={String(Math.round(num(value as Value)))} aria-label={label} onChange={(e) => onChange(Number(e.currentTarget.value))}>
          {choices.map((c, i) => (
            <option key={c} value={String(i)}>
              {c}
            </option>
          ))}
        </select>
      );
    }
    case 'display': {
      const digits = num(props.digits, -1);
      return (
        <output class="vi-display mono" aria-label={label} data-testid="vi-display">
          {value === undefined ? '—' : formatNumber(num(value as Value), digits >= 0 ? digits : undefined)}
          {props.unit ? <span class="vi-unit"> {String(props.unit)}</span> : null}
        </output>
      );
    }
    case 'string':
      return (
        <output class="vi-string" aria-label={label}>
          {value === undefined ? '—' : text(value as Value)}
        </output>
      );
    case 'led':
      return (
        <span
          class={`vi-led${bool(value as Value) ? ' is-on' : ''}`}
          style={{ '--led': String(props.color || '#3fb950') }}
          role="img"
          aria-label={`${label}: ${bool(value as Value) ? 'on' : 'off'}`}
          data-testid="vi-led"
        >
          <span />
        </span>
      );
    case 'gauge':
      return <Gauge value={value === undefined ? undefined : num(value as Value)} min={min} max={max} unit={String(props.unit ?? '')} label={label} />;
    case 'meter': {
      const v = value === undefined ? min : num(value as Value);
      const f = Math.max(0, Math.min(1, (v - min) / (max - min || 1)));
      return (
        <div class="vi-meter" role="meter" aria-valuemin={min} aria-valuemax={max} aria-valuenow={v} aria-label={label}>
          <div class="vi-meter-bar">
            <div class="vi-meter-fill" style={{ height: `${f * 100}%` }} />
          </div>
          <span class="mono">
            {value === undefined ? '—' : formatNumber(v, 1)}
            {props.unit ? ` ${String(props.unit)}` : ''}
          </span>
        </div>
      );
    }
    case 'chart':
      return <Plot ys={(Array.isArray(value) ? value : []).map((v) => num(v as Value))} min={props.min} max={props.max} label={label} />;
    case 'graph':
      return <Plot ys={arr(value as Value)} min={props.min} max={props.max} label={label} />;
    case 'xy': {
      const [xs, ys] = Array.isArray(value) && Array.isArray(value[0]) ? (value as unknown as [number[], number[]]) : [[], []];
      return <Plot ys={ys} xs={xs} min="" max="" label={label} />;
    }
    case 'table': {
      const xs = arr(value as Value).slice(0, 200);
      return (
        <ol class="vi-table mono" start={0} aria-label={label}>
          {xs.map((x, i) => (
            <li key={i}>{formatNumber(x)}</li>
          ))}
        </ol>
      );
    }
    default:
      return null;
  }
}

function Knob({ value, min, max, step, label, onChange }: { value: number; min: number; max: number; step: number; label: string; onChange: (v: number) => void }) {
  const f = Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  const angle = -135 + f * 270;
  const drag = useRef<{ y: number; v: number } | null>(null);
  const set = (v: number) => onChange(Math.max(min, Math.min(max, Math.round(v / step) * step)));
  const arc = (from: number, to: number) => {
    const p = (a: number) => [60 + 44 * Math.sin((a * Math.PI) / 180), 60 - 44 * Math.cos((a * Math.PI) / 180)];
    const [x1, y1] = p(from);
    const [x2, y2] = p(to);
    return `M ${x1} ${y1} A 44 44 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  };
  return (
    <div class="vi-knob">
      <svg
        viewBox="0 0 120 112"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, v: value };
          (e.currentTarget as SVGSVGElement).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) set(drag.current.v + ((drag.current.y - e.clientY) / 150) * (max - min));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(value + step);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(value - step);
          else return;
          e.preventDefault();
        }}
        onWheel={(e) => {
          e.preventDefault();
          set(value + (e.deltaY < 0 ? step : -step));
        }}
      >
        <path d={arc(-135, 135)} class="vi-track" />
        {f > 0.001 && <path d={arc(-135, angle)} class="vi-fill" />}
        <circle cx="60" cy="60" r="30" class="vi-knob-face" />
        <line x1="60" y1="60" x2={60 + 26 * Math.sin((angle * Math.PI) / 180)} y2={60 - 26 * Math.cos((angle * Math.PI) / 180)} class="vi-knob-mark" />
      </svg>
      <input class="input mono vi-knob-value" type="number" min={min} max={max} step={step} value={value} aria-label={`${label} value`} onInput={(e) => set(Number(e.currentTarget.value))} />
    </div>
  );
}

function Gauge({ value, min, max, unit, label }: { value: number | undefined; min: number; max: number; unit: string; label: string }) {
  const f = value === undefined ? 0 : Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  const angle = -120 + f * 240;
  const p = (a: number, r: number) => [70 + r * Math.sin((a * Math.PI) / 180), 72 - r * Math.cos((a * Math.PI) / 180)];
  const arc = (from: number, to: number) => {
    const [x1, y1] = p(from, 54);
    const [x2, y2] = p(to, 54);
    return `M ${x1} ${y1} A 54 54 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  };
  const [nx, ny] = p(angle, 46);
  return (
    <svg class="vi-gauge" viewBox="0 0 140 120" role="meter" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value ?? min}>
      <path d={arc(-120, 120)} class="vi-track" />
      {f > 0.001 && <path d={arc(-120, angle)} class="vi-fill" />}
      <line x1="70" y1="72" x2={nx} y2={ny} class="vi-needle" />
      <circle cx="70" cy="72" r="4" class="vi-hub" />
      <text x="70" y="104" text-anchor="middle" class="vi-gauge-value">
        {value === undefined ? '—' : `${formatNumber(value, Math.abs(value) < 100 ? 1 : 0)}${unit ? ` ${unit}` : ''}`}
      </text>
      <text x="16" y="116" class="vi-gauge-scale">
        {formatNumber(min)}
      </text>
      <text x="124" y="116" text-anchor="end" class="vi-gauge-scale">
        {formatNumber(max)}
      </text>
    </svg>
  );
}

/** A line plot of ys (against xs, or their index), scaled to fit unless min/max are set. */
function Plot({ ys, xs, min, max, label }: { ys: readonly number[]; xs?: readonly number[]; min: Value | undefined; max: Value | undefined; label: string }) {
  const W = 380;
  const H = 160;
  const finite = ys.filter(Number.isFinite);
  let lo = min === '' || min === undefined ? Math.min(...finite) : num(min);
  let hi = max === '' || max === undefined ? Math.max(...finite) : num(max);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) [lo, hi] = [0, 1];
  if (hi - lo < 1e-9) [lo, hi] = [lo - 1, hi + 1];
  const xlo = xs?.length ? Math.min(...xs) : 0;
  const xhi = xs?.length ? Math.max(...xs) : Math.max(1, ys.length - 1);
  const points = ys
    .map((y, i) => {
      const x = xs ? (xs[i] ?? 0) : i;
      return `${((x - xlo) / (xhi - xlo || 1)) * W},${H - ((Math.max(lo, Math.min(hi, y)) - lo) / (hi - lo)) * H}`;
    })
    .join(' ');
  return (
    <svg class="vi-plot" viewBox={`-34 -6 ${W + 40} ${H + 18}`} role="img" aria-label={`${label}: ${ys.length} points`} data-testid="vi-plot">
      <rect x="0" y="0" width={W} height={H} class="vi-plot-bg" />
      {[0.25, 0.5, 0.75].map((g) => (
        <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} class="vi-grid" />
      ))}
      {ys.length > 1 && <polyline points={points} class="vi-line" />}
      <text x="-4" y="8" text-anchor="end" class="vi-axis">
        {formatNumber(hi)}
      </text>
      <text x="-4" y={H} text-anchor="end" class="vi-axis">
        {formatNumber(lo)}
      </text>
    </svg>
  );
}

/* ------------------------------------------------------------- block diagram -- */

const CATEGORIES = [...new Set(NODES.map((n) => n.category))];

function BlockDiagram({
  diagram,
  update,
  selected,
  setSelected,
  result,
}: {
  diagram: Diagram;
  update: (d: Diagram | ((d: Diagram) => Diagram)) => void;
  selected: { kind: 'node' | 'wire'; id: string } | null;
  setSelected: (s: { kind: 'node' | 'wire'; id: string } | null) => void;
  result: TickResult | null;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [wiring, setWiring] = useState<{ from: string; port: number; x: number; y: number } | null>(null);
  const [category, setCategory] = useState(CATEGORIES[0] as string);
  const width = Math.max(1100, ...diagram.nodes.map((n) => n.x + NODE_W + 80));
  const height = Math.max(560, ...diagram.nodes.map((n) => n.y + nodeHeight(nodeDef(n.type) as NodeDef) + 80));
  const point = (e: { clientX: number; clientY: number }) => {
    const box = svg.current?.getBoundingClientRect();
    return box ? { x: e.clientX - box.left, y: e.clientY - box.top } : { x: 0, y: 0 };
  };
  const add = (def: NodeDef) => {
    const host = svg.current?.parentElement;
    const x = Math.round(((host?.scrollLeft ?? 0) + 60 + Math.random() * 120) / 10) * 10;
    const y = Math.round(((host?.scrollTop ?? 0) + 40 + Math.random() * 120) / 10) * 10;
    const node: VNode = { id: newId('n'), type: def.type, x, y, props: defaultProps(def) };
    update((d) => ({ ...d, nodes: [...d.nodes, node] }));
    setSelected({ kind: 'node', id: node.id });
  };
  const remove = () => {
    if (!selected) return;
    if (selected.kind === 'node') update((d) => ({ ...d, nodes: d.nodes.filter((n) => n.id !== selected.id), wires: d.wires.filter((w) => w.from !== selected.id && w.to !== selected.id) }));
    else update((d) => ({ ...d, wires: d.wires.filter((w) => w.id !== selected.id) }));
    setSelected(null);
  };
  const selectedNode = selected?.kind === 'node' ? diagram.nodes.find((n) => n.id === selected.id) : undefined;
  const wireValue = (w: Wire) => result?.outputs.get(`${w.from}:${w.fromPort}`);
  return (
    <div class="vi-diagram-wrap">
      <div class="vi-palette" data-testid="vi-palette">
        <select class="input" value={category} aria-label="Kind of node" onChange={(e) => setCategory(e.currentTarget.value)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <ul>
          {NODES.filter((n) => n.category === category).map((def) => (
            <li key={def.type}>
              <button type="button" title={def.help} onClick={() => add(def)} data-testid={`vi-add-${def.type}`}>
                {def.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div
        class="vi-canvas"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the canvas takes the Delete key for the selected node or wire
        tabIndex={0}
        role="application"
        aria-label="Block diagram"
        onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !(e.target instanceof HTMLInputElement)) {
            e.preventDefault();
            remove();
          }
        }}
      >
        <svg
          ref={svg}
          width={width}
          height={height}
          class="vi-svg"
          data-testid="vi-diagram"
          onPointerMove={(e) => {
            const p = point(e);
            if (drag)
              update((d) => ({
                ...d,
                nodes: d.nodes.map((n) => (n.id === drag.id ? { ...n, x: Math.max(0, Math.round((p.x - drag.dx) / 10) * 10), y: Math.max(0, Math.round((p.y - drag.dy) / 10) * 10) } : n)),
              }));
            else if (wiring) setWiring({ ...wiring, x: p.x, y: p.y });
          }}
          onPointerUp={(e) => {
            if (wiring) {
              const p = point(e);
              // The nearest input port within reach takes the wire (replacing what fed it).
              let best: { node: VNode; port: number; d: number } | null = null;
              for (const n of diagram.nodes) {
                const def = nodeDef(n.type) as NodeDef;
                def.inputs.forEach((_, port) => {
                  const q = inPos(n, port);
                  const d = Math.hypot(q.x - p.x, q.y - p.y);
                  if (d < 16 && (!best || d < best.d)) best = { node: n, port, d };
                });
              }
              const target = best as { node: VNode; port: number; d: number } | null;
              if (target && target.node.id !== wiring.from) {
                const fromDef = nodeDef(diagram.nodes.find((n) => n.id === wiring.from)?.type ?? '') as NodeDef;
                const toDef = nodeDef(target.node.type) as NodeDef;
                const ft = fromDef.outputs[wiring.port]?.type ?? 'any';
                const tt = toDef.inputs[target.port]?.type ?? 'any';
                if (!compatible(ft, tt)) notify(`A ${ft} output cannot feed a ${tt} input.`, 'error');
                else {
                  const wire: Wire = { id: newId('w'), from: wiring.from, fromPort: wiring.port, to: target.node.id, toPort: target.port };
                  update((d) => ({ ...d, wires: [...d.wires.filter((w) => !(w.to === wire.to && w.toPort === wire.toPort)), wire] }));
                }
              }
            }
            setDrag(null);
            setWiring(null);
          }}
          onPointerDown={(e) => {
            if (e.target === svg.current) setSelected(null);
          }}
        >
          <title>Block diagram</title>
          <defs>
            <pattern id="vi-dots" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" class="vi-dot" />
            </pattern>
          </defs>
          <rect width={width} height={height} fill="url(#vi-dots)" pointer-events="none" />
          {diagram.wires.map((w) => {
            const a = diagram.nodes.find((n) => n.id === w.from);
            const b = diagram.nodes.find((n) => n.id === w.to);
            if (!a || !b) return null;
            const p = outPos(a, w.fromPort);
            const q = inPos(b, w.toPort);
            const bend = Math.max(40, Math.abs(q.x - p.x) / 2);
            const d = `M ${p.x} ${p.y} C ${p.x + bend} ${p.y}, ${q.x - bend} ${q.y}, ${q.x} ${q.y}`;
            const type = (nodeDef(a.type) as NodeDef).outputs[w.fromPort]?.type ?? 'any';
            const value = wireValue(w);
            return (
              <g key={w.id} class={`vi-wire vi-t-${type}${selected?.kind === 'wire' && selected.id === w.id ? ' is-selected' : ''}`}>
                <path d={d} class="vi-wire-hit" onPointerDown={() => setSelected({ kind: 'wire', id: w.id })} />
                <path d={d} class="vi-wire-line" />
                {value !== undefined && (
                  <text x={(p.x + q.x) / 2} y={(p.y + q.y) / 2 - 4} class="vi-probe" text-anchor="middle">
                    {Array.isArray(value) ? `[${value.length}]` : text(value).slice(0, 18)}
                  </text>
                )}
              </g>
            );
          })}
          {wiring &&
            (() => {
              const a = diagram.nodes.find((n) => n.id === wiring.from);
              if (!a) return null;
              const p = outPos(a, wiring.port);
              return <path d={`M ${p.x} ${p.y} L ${wiring.x} ${wiring.y}`} class="vi-wire-drag" />;
            })()}
          {diagram.nodes.map((n) => {
            const def = nodeDef(n.type) as NodeDef;
            const h = nodeHeight(def);
            const isSelected = selected?.kind === 'node' && selected.id === n.id;
            return (
              <g
                key={n.id}
                transform={`translate(${n.x} ${n.y})`}
                class={`vi-node vi-c-${def.category.replace(/\W+/g, '-').toLowerCase()}${isSelected ? ' is-selected' : ''}${result?.errors.has(n.id) ? ' is-error' : ''}`}
                data-testid="vi-node"
              >
                <rect width={NODE_W} height={h} rx="6" class="vi-node-body" />
                <rect
                  width={NODE_W}
                  height={HEAD}
                  rx="6"
                  class="vi-node-head"
                  onPointerDown={(e) => {
                    const p = point(e);
                    setSelected({ kind: 'node', id: n.id });
                    setDrag({ id: n.id, dx: p.x - n.x, dy: p.y - n.y });
                  }}
                />
                <text x="8" y="16" class="vi-node-title" pointer-events="none">
                  {(n.label || def.label).slice(0, 22)}
                </text>
                {def.inputs.map((port, i) => (
                  <g key={`i${i}`}>
                    <circle cx="0" cy={HEAD + i * ROW + ROW / 2} r="5" class={`vi-port vi-t-${port.type}`} />
                    <text x="9" y={HEAD + i * ROW + ROW / 2 + 4} class="vi-port-label" pointer-events="none">
                      {port.name}
                    </text>
                  </g>
                ))}
                {def.outputs.map((port, i) => (
                  <g key={`o${i}`}>
                    <text x={NODE_W - 9} y={HEAD + i * ROW + ROW / 2 + 4} class="vi-port-label" text-anchor="end" pointer-events="none">
                      {port.name}
                    </text>
                    <circle
                      cx={NODE_W}
                      cy={HEAD + i * ROW + ROW / 2}
                      r="6"
                      class={`vi-port vi-port-out vi-t-${port.type}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        const p = point(e);
                        setWiring({ from: n.id, port: i, x: p.x, y: p.y });
                      }}
                      data-testid="vi-out"
                    />
                  </g>
                ))}
                {def.panel && (
                  <text x={NODE_W - 8} y="16" text-anchor="end" class="vi-node-badge" pointer-events="none">
                    {def.panel === 'control' ? '◧' : '◨'}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <aside class="vi-props" data-testid="vi-props">
        {selectedNode ? (
          <NodeProps key={selectedNode.id} node={selectedNode} onChange={(next) => update((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === next.id ? next : n)) }))} onDelete={remove} />
        ) : selected?.kind === 'wire' ? (
          <div class="vi-props-body">
            <p>A wire is selected.</p>
            <button type="button" class="button button-small" onClick={remove}>
              Delete wire
            </button>
          </div>
        ) : (
          <div class="vi-props-body ws-muted">
            <p>Add nodes from the list on the left. Drag from an output (right side) to an input (left side) to wire them. Select a node to set it up; Delete removes it.</p>
            <p>The whole diagram runs as a loop, every node once per tick. A Feedback node carries a value to the next tick.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function NodeProps({ node, onChange, onDelete }: { node: VNode; onChange: (n: VNode) => void; onDelete: () => void }) {
  const def = nodeDef(node.type) as NodeDef;
  const props = { ...defaultProps(def), ...node.props };
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const serial = node.type === 'serial-read' || node.type === 'serial-write';
  useEffect(() => {
    if (serial && isDesktop) void serialPorts().then(setPorts, () => setPorts([]));
  }, [serial]);
  const set = (key: string, value: Value) => onChange({ ...node, props: { ...node.props, [key]: value } });
  return (
    <div class="vi-props-body">
      <h3 class="vi-props-title">{def.label}</h3>
      <p class="ws-muted">{def.help}</p>
      <label class="vi-field">
        <span class="control-label">Label</span>
        <input class="input" value={node.label ?? ''} placeholder={def.label} onInput={(e) => onChange({ ...node, label: e.currentTarget.value || undefined })} data-testid="vi-label" />
      </label>
      {(def.props ?? []).map((p) => (
        // biome-ignore lint/a11y/noLabelWithoutControl: every branch below puts its control inside the label
        <label key={p.key} class={p.kind === 'boolean' ? 'check' : 'vi-field'}>
          {p.kind === 'boolean' ? (
            <>
              <input type="checkbox" checked={bool(props[p.key])} onChange={(e) => set(p.key, e.currentTarget.checked)} />
              <span>{p.label}</span>
            </>
          ) : (
            <>
              <span class="control-label">{p.label}</span>
              {serial && p.key === 'port' && ports.length > 0 ? (
                <select class="input" value={String(props.port ?? '')} onChange={(e) => set('port', e.currentTarget.value)}>
                  <option value="">Choose a port…</option>
                  {ports.map((port) => (
                    <option key={port.name} value={port.name}>
                      {port.name} {port.detail ? `(${port.detail})` : ''}
                    </option>
                  ))}
                </select>
              ) : p.kind === 'select' ? (
                <select class="input" value={String(props[p.key])} onChange={(e) => set(p.key, e.currentTarget.value)}>
                  {(p.options ?? []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : p.kind === 'color' ? (
                <input class="input" type="color" value={String(props[p.key])} onInput={(e) => set(p.key, e.currentTarget.value)} />
              ) : p.kind === 'number' ? (
                <input class="input mono" type="number" value={num(props[p.key])} min={p.min} max={p.max} step={p.step ?? 'any'} onInput={(e) => set(p.key, Number(e.currentTarget.value))} />
              ) : (
                <input class="input mono" value={String(props[p.key] ?? '')} onInput={(e) => set(p.key, e.currentTarget.value)} />
              )}
            </>
          )}
        </label>
      ))}
      <p class="ws-muted">
        {def.inputs.length ? `Inputs: ${def.inputs.map((i) => `${i.name} (${i.type})`).join(', ')}. ` : ''}
        {def.outputs.length ? `Outputs: ${def.outputs.map((o) => `${o.name} (${o.type})`).join(', ')}.` : ''}
      </p>
      <button type="button" class="button button-small button-quiet" onClick={onDelete} data-testid="vi-delete">
        Delete node
      </button>
    </div>
  );
}

export default defineWorkspaceTool(ViLab);
