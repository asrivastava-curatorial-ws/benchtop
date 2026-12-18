/**
 * Benchtop's node-graph editor: draggable nodes with input and output ports,
 * curved connections, panning and zooming.  Shared by the image pipeline,
 * material, digital-twin, network-topology and state-machine tools, as
 * React Flow and Rete.js are in their ecosystems.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export interface GNode<D = Record<string, unknown>> {
  readonly id: string;
  type: string;
  x: number;
  y: number;
  data: D;
}

export interface GEdge {
  readonly id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
  label?: string;
}

export interface GraphDoc<D = Record<string, unknown>> {
  nodes: GNode<D>[];
  edges: GEdge[];
}

export interface NodeKind<D = Record<string, unknown>> {
  readonly title: string;
  readonly inputs: readonly string[] | ((node: GNode<D>) => readonly string[]);
  readonly outputs: readonly string[] | ((node: GNode<D>) => readonly string[]);
  readonly color?: string;
  readonly width?: number;
}

const portsOf = <D,>(spec: NodeKind<D>['inputs'], node: GNode<D>): readonly string[] => (typeof spec === 'function' ? spec(node) : spec);

export function newId(prefix = 'n'): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

interface Props<D> {
  readonly doc: GraphDoc<D>;
  readonly kinds: Readonly<Record<string, NodeKind<D>>>;
  readonly onChange: (doc: GraphDoc<D>) => void;
  readonly selected: string;
  readonly onSelect: (id: string) => void;
  /** The node body: settings, previews or status. */
  readonly body?: (node: GNode<D>) => ComponentChildren;
  /** In pixels, or 'fill' to take the height the page's layout gives it. */
  readonly height?: number | 'fill';
  /** Any port may join any other (topology diagrams) instead of outputs to inputs. */
  readonly undirected?: boolean;
  /** Whether an input may take several connections. */
  readonly multiInput?: boolean;
  readonly onEdgeClick?: (edge: GEdge) => void;
  readonly testId?: string;
}

export function NodeEditor<D>({ doc, kinds, onChange, selected, onSelect, body, height = 520, undirected = false, multiInput = false, onEdgeClick, testId }: Props<D>) {
  const surface = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [wire, setWire] = useState<{ node: string; port: string; side: 'in' | 'out'; x: number; y: number } | null>(null);
  const [, force] = useState(0);
  const portEls = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    // Port positions are measured after layout; redraw once they are known.
    const id = requestAnimationFrame(() => force((n) => n + 1));
    return () => cancelAnimationFrame(id);
  }, [doc]);

  const toLocal = (clientX: number, clientY: number): [number, number] => {
    const rect = surface.current?.getBoundingClientRect();
    return [(clientX - (rect?.left ?? 0) - view.x) / view.k, (clientY - (rect?.top ?? 0) - view.y) / view.k];
  };
  const portPoint = (node: string, port: string, side: 'in' | 'out'): [number, number] | null => {
    const el = portEls.current.get(`${node}|${side}|${port}`);
    const rect = surface.current?.getBoundingClientRect();
    if (!el || !rect) return null;
    const r = el.getBoundingClientRect();
    return [(r.left + r.width / 2 - rect.left - view.x) / view.k, (r.top + r.height / 2 - rect.top - view.y) / view.k];
  };
  const dragNode = (event: PointerEvent, node: GNode<D>): void => {
    if ((event.target as HTMLElement).closest('input,select,textarea,button,.ne-port')) return;
    event.preventDefault();
    onSelect(node.id);
    const start = toLocal(event.clientX, event.clientY);
    const origin = { x: node.x, y: node.y };
    const move = (e: PointerEvent): void => {
      const [x, y] = toLocal(e.clientX, e.clientY);
      onChange({ ...doc, nodes: doc.nodes.map((n) => (n.id === node.id ? { ...n, x: Math.round(origin.x + x - start[0]), y: Math.round(origin.y + y - start[1]) } : n)) });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const startWire = (event: PointerEvent, node: string, port: string, side: 'in' | 'out'): void => {
    event.stopPropagation();
    event.preventDefault();
    const [x, y] = toLocal(event.clientX, event.clientY);
    setWire({ node, port, side, x, y });
    const move = (e: PointerEvent): void => {
      const [mx, my] = toLocal(e.clientX, e.clientY);
      setWire((w) => (w ? { ...w, x: mx, y: my } : w));
    };
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setWire(null);
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('.ne-port') as HTMLElement | null;
      if (!target) return;
      const [tNode = '', tSide = '', tPort = ''] = (target.dataset.port ?? '').split('|');
      if (tNode === node) return;
      let from = { node, port };
      let to = { node: tNode, port: tPort };
      if (!undirected) {
        if (tSide === side) return;
        if (side === 'in') [from, to] = [to, from];
      }
      const exists = doc.edges.some((ed) => ed.from.node === from.node && ed.from.port === from.port && ed.to.node === to.node && ed.to.port === to.port);
      if (exists) return;
      const edges = !undirected && !multiInput ? doc.edges.filter((ed) => !(ed.to.node === to.node && ed.to.port === to.port)) : doc.edges;
      onChange({ ...doc, edges: [...edges, { id: newId('e'), from, to }] });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const pan = (event: PointerEvent): void => {
    if (event.target !== surface.current && !(event.target as HTMLElement).classList.contains('ne-world')) return;
    onSelect('');
    const start = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
    const move = (e: PointerEvent): void => setView((v) => ({ ...v, x: start.vx + e.clientX - start.x, y: start.vy + e.clientY - start.y }));
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const zoom = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = surface.current?.getBoundingClientRect();
    const mx = event.clientX - (rect?.left ?? 0);
    const my = event.clientY - (rect?.top ?? 0);
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.3, v.k * (event.deltaY < 0 ? 1.1 : 1 / 1.1)));
      return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k };
    });
  };
  const curve = (a: [number, number], b: [number, number]): string => {
    const dx = Math.max(40, Math.abs(b[0] - a[0]) / 2);
    return undirected ? `M${a[0]} ${a[1]}L${b[0]} ${b[1]}` : `M${a[0]} ${a[1]}C${a[0] + dx} ${a[1]} ${b[0] - dx} ${b[1]} ${b[0]} ${b[1]}`;
  };
  return (
    <div
      ref={surface}
      class="ne-surface"
      style={height === 'fill' ? undefined : { height: `${height}px` }}
      onPointerDown={pan}
      onWheel={zoom}
      tabIndex={-1}
      data-testid={testId}
      onKeyDown={(e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !(e.target as HTMLElement).closest('input,textarea,select')) {
          onChange({ nodes: doc.nodes.filter((n) => n.id !== selected), edges: doc.edges.filter((ed) => ed.id !== selected && ed.from.node !== selected && ed.to.node !== selected) });
          onSelect('');
        }
      }}
    >
      <div class="ne-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <svg class="ne-wires" width="4000" height="4000" aria-hidden="true">
          <title>Connections</title>
          {doc.edges.map((edge) => {
            const a = portPoint(edge.from.node, edge.from.port, undirected ? 'out' : 'out') ?? portPoint(edge.from.node, edge.from.port, 'in');
            const b = portPoint(edge.to.node, edge.to.port, undirected ? 'in' : 'in') ?? portPoint(edge.to.node, edge.to.port, 'out');
            if (!a || !b) return null;
            const d = curve(a, b);
            return (
              <g key={edge.id} class={`ne-edge${selected === edge.id ? ' is-selected' : ''}`}>
                <path
                  d={d}
                  class="ne-edge-hit"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelect(edge.id);
                    onEdgeClick?.(edge);
                  }}
                />
                <path d={d} class="ne-edge-line" marker-end={undirected ? undefined : 'url(#ne-arrow)'} />
                {edge.label && (
                  <text x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - 6} class="ne-edge-label">
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
          {wire &&
            (() => {
              const p = portPoint(wire.node, wire.port, wire.side);
              return p ? <path d={wire.side === 'out' || undirected ? curve(p, [wire.x, wire.y]) : curve([wire.x, wire.y], p)} class="ne-edge-line is-drawing" /> : null;
            })()}
          <defs>
            <marker id="ne-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0L10 5L0 10z" fill="currentColor" />
            </marker>
          </defs>
        </svg>
        {doc.nodes.map((node) => {
          const kind = kinds[node.type];
          if (!kind) return null;
          const inputs = portsOf(kind.inputs, node);
          const outputs = portsOf(kind.outputs, node);
          return (
            <div
              key={node.id}
              class={`ne-node${selected === node.id ? ' is-selected' : ''}`}
              style={{ left: `${node.x}px`, top: `${node.y}px`, width: `${kind.width ?? 180}px`, borderTopColor: kind.color ?? 'var(--accent)' }}
              onPointerDown={(e) => dragNode(e as unknown as PointerEvent, node)}
              data-testid="ne-node"
            >
              <div class="ne-head">{kind.title}</div>
              <div class="ne-ports">
                <div class="ne-col">
                  {inputs.map((port) => (
                    <span key={port} class="ne-port-row">
                      <span
                        class="ne-port is-in"
                        data-port={`${node.id}|in|${port}`}
                        ref={(el) => {
                          if (el) portEls.current.set(`${node.id}|in|${port}`, el);
                        }}
                        onPointerDown={(e) => startWire(e as unknown as PointerEvent, node.id, port, 'in')}
                        title={port}
                      />
                      {port}
                    </span>
                  ))}
                </div>
                <div class="ne-col is-out">
                  {outputs.map((port) => (
                    <span key={port} class="ne-port-row">
                      {port}
                      <span
                        class="ne-port is-out"
                        data-port={`${node.id}|out|${port}`}
                        ref={(el) => {
                          if (el) portEls.current.set(`${node.id}|out|${port}`, el);
                        }}
                        onPointerDown={(e) => startWire(e as unknown as PointerEvent, node.id, port, 'out')}
                        title={port}
                      />
                    </span>
                  ))}
                </div>
              </div>
              {body && <div class="ne-body">{body(node)}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Nodes in an order where every node comes after the nodes that feed it (cycles are cut). */
export function topoOrder<D>(doc: GraphDoc<D>): GNode<D>[] {
  const done = new Set<string>();
  const out: GNode<D>[] = [];
  const visit = (id: string, stack: Set<string>): void => {
    if (done.has(id) || stack.has(id)) return;
    stack.add(id);
    for (const e of doc.edges) if (e.to.node === id) visit(e.from.node, stack);
    stack.delete(id);
    done.add(id);
    const node = doc.nodes.find((n) => n.id === id);
    if (node) out.push(node);
  };
  for (const n of doc.nodes) visit(n.id, new Set());
  return out;
}
