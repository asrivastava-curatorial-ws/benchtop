/** JSON graph: a JSON Crack-style map of a JSON or YAML document — objects and arrays as cards joined by their keys, with collapsing, search, pan and zoom. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { usePersistentState } from './_shared';

export interface JNode {
  id: number;
  label: string;
  kind: 'object' | 'array';
  rows: [string, string, string][];
  children: { key: string; node: JNode }[];
  path: string;
  x: number;
  y: number;
  h: number;
  depth: number;
}

const ROW = 18;
const HEAD = 24;
const WIDTH = 240;
const GAP_X = 90;
const GAP_Y = 16;
const MAX_NODES = 3000;

const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const short = (v: unknown): string => {
  const s = typeof v === 'string' ? JSON.stringify(v) : String(v);
  return s.length > 34 ? `${s.slice(0, 33)}…` : s;
};

/** Builds the card tree; nested objects and arrays become child cards. */
export function buildGraph(value: unknown): { root: JNode; count: number; truncated: boolean } {
  let count = 0;
  let truncated = false;
  const make = (v: unknown, label: string, path: string, depth: number): JNode => {
    count += 1;
    const node: JNode = { id: count, label, kind: Array.isArray(v) ? 'array' : 'object', rows: [], children: [], path, x: 0, y: 0, h: 0, depth };
    const entries: [string, unknown][] = Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v as Record<string, unknown>);
    for (const [k, x] of entries) {
      if (x !== null && typeof x === 'object') {
        if (count >= MAX_NODES) {
          truncated = true;
          node.rows.push([k, Array.isArray(x) ? `[${x.length} items]` : `{${Object.keys(x).length} keys}`, 'more']);
          continue;
        }
        const childPath = Array.isArray(v) ? `${path}[${k}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`;
        node.children.push({ key: k, node: make(x, Array.isArray(x) ? `${k} [${x.length}]` : k, childPath, depth + 1) });
      } else node.rows.push([k, short(x), typeOf(x)]);
    }
    node.h = HEAD + Math.max(1, node.rows.length) * ROW + 6;
    return node;
  };
  const root = value !== null && typeof value === 'object' ? make(value, Array.isArray(value) ? `root [${(value as unknown[]).length}]` : 'root', '$', 0) : make({ value }, 'root', '$', 0);
  return { root, count, truncated };
}

/** Left-to-right tidy layout: each subtree gets the height it needs; collapsed nodes hide their children. */
export function layoutGraph(root: JNode, collapsed: Set<number>): JNode[] {
  const out: JNode[] = [];
  const place = (n: JNode, top: number): number => {
    n.x = 20 + n.depth * (WIDTH + GAP_X);
    out.push(n);
    const kids = collapsed.has(n.id) ? [] : n.children;
    if (!kids.length) {
      n.y = top;
      return n.h;
    }
    let y = top;
    for (const c of kids) y += place(c.node, y) + GAP_Y;
    const span = y - GAP_Y - top;
    n.y = top + Math.max(0, (span - n.h) / 2);
    return Math.max(span, n.h);
  };
  place(root, 20);
  return out;
}

const COLOURS: Record<string, string> = { string: '#0a3069', number: '#953800', boolean: '#8250df', null: '#6e7781', more: '#6e7781' };

function JsonGraph() {
  const [text, setText] = usePersistentState<string>(
    'json-graph',
    (v) =>
      typeof v?.text === 'string'
        ? v.text
        : JSON.stringify(
            {
              museum: 'VITM',
              city: 'Bengaluru',
              founded: 1962,
              galleries: [
                {
                  name: 'Engine Hall',
                  floor: 0,
                  exhibits: [
                    { id: 'EX-0001', title: 'Steam engine', working: true },
                    { id: 'EX-0002', title: 'Diesel cutaway', working: false },
                  ],
                },
                { name: 'Space', floor: 2, exhibits: [] },
              ],
              contact: { phone: null, email: 'info@example.org' },
            },
            null,
            2,
          ),
    (v) => ({ text: v }),
  );
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [picked, setPicked] = useState<JNode | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [yaml, setYaml] = useState<((t: string) => unknown) | null>(null);
  useEffect(() => {
    void import('yaml').then((m) => setYaml(() => m.parse));
  }, []);
  const parsed = useMemo((): { value: unknown } | { error: string } => {
    try {
      return { value: JSON.parse(text) as unknown };
    } catch (jsonError) {
      // YAML (a superset of JSON) second, once its parser has loaded.
      if (!yaml) return { error: jsonError instanceof Error ? jsonError.message : String(jsonError) };
      try {
        return { value: yaml(text) };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    }
  }, [text, yaml]);
  const graph = useMemo(() => ('value' in parsed ? buildGraph(parsed.value) : null), [parsed]);
  const nodes = useMemo(() => (graph ? layoutGraph(graph.root, collapsed) : []), [graph, collapsed]);
  const q = query.trim().toLowerCase();
  const matches = (n: JNode) => !!q && (n.label.toLowerCase().includes(q) || n.rows.some(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q)));
  const width = Math.max(600, ...nodes.map((n) => n.x + WIDTH + 20));
  const height = Math.max(400, ...nodes.map((n) => n.y + n.h + 20));
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const svgText = () => (svgRef.current ? new XMLSerializer().serializeToString(svgRef.current) : '');

  return (
    <section class="ws" data-testid="json-graph">
      <aside class="ws-side" style={{ minWidth: '280px' }}>
        <div class="ws-toolbar">
          <button type="button" class="button button-small button-quiet" disabled={!('value' in parsed)} onClick={() => 'value' in parsed && setText(JSON.stringify(parsed.value, null, 2))}>
            To formatted JSON
          </button>
        </div>
        <textarea
          class="mono"
          style={{ flex: 1, minHeight: '420px' }}
          value={text}
          spellcheck={false}
          aria-label="JSON document"
          onInput={(e) => setText(e.currentTarget.value)}
          data-testid="jg-input"
        />
        {'error' in parsed && <p class="tool-note is-warning">{parsed.error}</p>}
        {graph && (
          <p class="ws-muted" data-testid="jg-count">
            {graph.count} cards{graph.truncated ? ` (stopped at ${MAX_NODES}; the rest show as summaries)` : ''}
          </p>
        )}
      </aside>
      <div class="ws-main">
        <div class="ws-toolbar">
          <input type="search" value={query} placeholder="Highlight keys or values" aria-label="Search" onInput={(e) => setQuery(e.currentTarget.value)} />
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ x: 0, y: 0, k: 1 })}>
            Fit
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ ...view, k: Math.min(3, view.k * 1.25) })}>
            +
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ ...view, k: Math.max(0.2, view.k / 1.25) })}>
            −
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => setCollapsed(new Set())}>
            Expand all
          </button>
          <span class="grow ws-muted">{picked ? picked.path : 'Click a card for its path; double-click to fold it.'}</span>
          <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('json-graph.svg', svgText(), 'image/svg+xml')}>
            SVG
          </button>
        </div>
        <svg
          ref={svgRef}
          xmlns="http://www.w3.org/2000/svg"
          class="jg-canvas"
          viewBox={`${-view.x / view.k} ${-view.y / view.k} ${width / view.k} ${height / view.k}`}
          data-testid="jg-canvas"
          role="img"
          aria-label="Graph of the document"
          onWheel={(e) => {
            e.preventDefault();
            setView({ ...view, k: Math.max(0.2, Math.min(3, view.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1))) });
          }}
          onPointerDown={(e) => {
            if ((e.target as Element).closest('g[data-card]')) return;
            drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
            (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) setView({ ...view, x: d.vx + (e.clientX - d.x), y: d.vy + (e.clientY - d.y) });
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          style={{ fontFamily: 'JetBrains Mono, monospace' }}
        >
          <rect x={-5000} y={-5000} width={width + 10000} height={height + 10000} fill="#0d1117" />
          {nodes.flatMap((n) =>
            collapsed.has(n.id)
              ? []
              : n.children.map((c) => {
                  const x1 = n.x + WIDTH;
                  const y1 = n.y + n.h / 2;
                  const x2 = c.node.x;
                  const y2 = c.node.y + HEAD / 2;
                  return (
                    <g key={`${n.id}-${c.node.id}`}>
                      <path d={`M${x1} ${y1} C${x1 + GAP_X / 2} ${y1} ${x2 - GAP_X / 2} ${y2} ${x2} ${y2}`} fill="none" stroke="#30363d" stroke-width="1.5" />
                      <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 4} font-size="10" fill="#8b949e" text-anchor="middle">
                        {c.key.length > 14 ? `${c.key.slice(0, 13)}…` : c.key}
                      </text>
                    </g>
                  );
                }),
          )}
          {nodes.map((n) => (
            <g
              key={n.id}
              data-card=""
              transform={`translate(${n.x} ${n.y})`}
              style={{ cursor: 'pointer' }}
              onClick={() => setPicked(n)}
              onDblClick={() => {
                const next = new Set(collapsed);
                if (next.has(n.id)) next.delete(n.id);
                else next.add(n.id);
                setCollapsed(next);
              }}
            >
              <rect
                width={WIDTH}
                height={n.h}
                rx="6"
                fill="#161b22"
                stroke={matches(n) ? '#d29922' : picked?.id === n.id ? '#2f81f7' : '#30363d'}
                stroke-width={matches(n) || picked?.id === n.id ? 2 : 1}
              />
              <text x="8" y="16" font-size="12" font-weight="700" fill={n.kind === 'array' ? '#d2a8ff' : '#79c0ff'}>
                {n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label}
                {collapsed.has(n.id) && n.children.length ? `  ▸ ${n.children.length}` : ''}
              </text>
              {n.rows.map(([k, v, t], i) => (
                <text key={k} x="8" y={HEAD + 12 + i * ROW} font-size="11">
                  <tspan fill="#8b949e">{k.length > 12 ? `${k.slice(0, 11)}…` : k}: </tspan>
                  <tspan fill={t === 'string' ? '#a5d6ff' : t === 'number' ? '#ffa657' : t === 'boolean' ? '#d2a8ff' : (COLOURS[t] ?? '#8b949e')}>{v}</tspan>
                </text>
              ))}
            </g>
          ))}
        </svg>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(JsonGraph);
