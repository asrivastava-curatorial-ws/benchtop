/** Font Studio's drawing board: one letter, its points and handles, between its neighbours. */
import getStroke from 'perfect-freehand';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { boxOf, joined, keyFor, keysIn, keysOfPath, kinded, moved, nearest, placeOf, startingAt, transformed, withNode, without } from '../../lib/font/edit';
import { fitted } from '../../lib/font/fit';
import { byCode, changeGlyph, drawn, type Font, type Glyph, kernOf, outlineOf, withRight } from '../../lib/font/model';
import { directed, rounded, spansAt, united } from '../../lib/font/shape';
import { ellipsePath, moveHandle, type PathNode, type Pt, pathData, rectPath, type SubPath } from '../../lib/vector';
import { charOf, type Desk } from './_ft-state';
import { isTyping, keyOf } from './_studio';

export type Tool = 'select' | 'pen' | 'brush' | 'rect' | 'oval' | 'anchor' | 'measure' | 'hand';
export const TOOLS: readonly { id: Tool; name: string; key: string; about: string }[] = [
  { id: 'select', name: 'Select', key: 'V', about: 'Choose and move points, handles, parts and sides. Double-click a point: corner or smooth. Alt-click a line: a new point.' },
  { id: 'pen', name: 'Points', key: 'P', about: 'Click for corners, drag for curves. Click the first point to close the line; Enter ends it.' },
  { id: 'brush', name: 'Brush', key: 'B', about: 'Draw with the pen or the mouse: every stroke becomes an outline.' },
  { id: 'rect', name: 'Rectangle', key: 'R', about: 'Drag. Shift makes a square, Alt draws from the middle.' },
  { id: 'oval', name: 'Oval', key: 'O', about: 'Drag. Shift makes a circle, Alt draws from the middle.' },
  { id: 'anchor', name: 'Anchor', key: 'A', about: 'Click where a mark belongs: “top” on a letter takes “_top” of an accent.' },
  { id: 'measure', name: 'Measure', key: 'M', about: 'Drag a line: its length, its angle, and how thick the ink is under it.' },
  { id: 'hand', name: 'Hand', key: 'H', about: 'Move the paper. The space bar does so with every tool.' },
];
export interface BoardChoice {
  readonly tool: Tool;
  readonly brush: number;
  readonly pressure: boolean;
  readonly solid: boolean;
  readonly beside: boolean;
  readonly ghost: string;
  readonly snap: boolean;
}
export const BOARD: BoardChoice = { tool: 'select', brush: 80, pressure: true, solid: false, beside: true, ghost: '', snap: true };

interface View {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}
type Hit =
  | { readonly t: 'node'; readonly key: string }
  | { readonly t: 'handle'; readonly key: string; readonly which: 'hin' | 'hout' }
  | { readonly t: 'part'; readonly index: number }
  | { readonly t: 'anchor'; readonly index: number }
  | { readonly t: 'line'; readonly path: number; readonly index: number; readonly at: number }
  | { readonly t: 'left' | 'right' }
  | null;
interface Drag {
  readonly kind: 'nodes' | 'handle' | 'box' | 'pan' | 'pen' | 'brush' | 'shape' | 'measure' | 'part' | 'anchor' | 'side';
  readonly from: Pt;
  readonly screen: Pt;
  readonly paths: readonly SubPath[];
  readonly glyph: Glyph;
  readonly font: Font;
  readonly hit?: Hit;
  readonly keys?: ReadonlySet<string>;
  moved: boolean;
  points?: [number, number, number][];
}
/** What is being drawn or measured right now, besides the letter itself. */
interface Now {
  box?: [Pt, Pt];
  measure?: [Pt, Pt];
  stroke?: Pt[];
  lines?: { x?: number; y?: number };
  /** Where the next point of the pen would go. */
  next?: Pt;
}
const R = 6.5;
const seen = (c: HTMLCanvasElement, name: string, other: string) => getComputedStyle(c).getPropertyValue(name).trim() || other;
const clipboard: { paths: readonly SubPath[] } = { paths: [] };
export const boardClipboard = clipboard;

/** The outline of a stroke of the brush, with few points. */
export function strokePath(points: readonly (readonly [number, number, number])[], size: number, pressure: boolean): SubPath | null {
  if (!points.length) return null;
  const line = getStroke(points as [number, number, number][], { size, thinning: pressure ? 0.55 : 0, smoothing: 0.55, streamline: 0.45, simulatePressure: false, last: true }) as Pt[];
  if (line.length < 3) return ellipsePath(points[0][0], points[0][1], size / 2, size / 2);
  const p = fitted(line, true, { off: Math.max(1.5, size * 0.022), reach: size * 0.18, corner: 70 });
  return p.nodes.length > 2 ? directed([{ ...p, nodes: p.nodes.map((n) => ({ ...n, x: Math.round(n.x), y: Math.round(n.y) })) }])[0] : null;
}

export function Board({ desk, choice, onChoice }: { desk: Desk; choice: BoardChoice; onChoice: (c: BoardChoice) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const view = useRef<View>({ k: 0.5, x: 0, y: 0 });
  const [, again] = useState(0);
  const drag = useRef<Drag | null>(null);
  const now = useRef<Now>({});
  const hover = useRef<Hit>(null);
  const space = useRef(false);
  /** The open line the pen goes on with. */
  const pen = useRef(-1);
  const g = desk.glyph;
  const f = desk.font;
  const u = f.upm / 1000;

  const whole = () => {
    const { ascender, descender } = f.lines;
    const b = drawn(f, desk.at).box;
    const [low, high] = [Math.min(descender, b?.y ?? 0), Math.max(ascender, b ? b.y + b.h : 0)];
    const wide = Math.max(g.width, (b?.w ?? 0) + Math.abs(Math.min(0, b?.x ?? 0)), 200 * u);
    const k = Math.min(size.h / ((high - low) * 1.16), size.w / (wide + 420 * u));
    view.current = { k, x: size.w / 2 - (g.width / 2) * k, y: size.h / 2 + ((high + low) / 2) * k };
    again((n) => n + 1);
  };
  const toUnits = (sx: number, sy: number): Pt => [(sx - view.current.x) / view.current.k, (view.current.y - sy) / view.current.k];
  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = (canvas.current as HTMLCanvasElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const zoom = (by: number, sx = size.w / 2, sy = size.h / 2) => {
    const v = view.current;
    const k = Math.max(0.03 / u, Math.min(12 / u, v.k * by));
    view.current = { k, x: sx - ((sx - v.x) / v.k) * k, y: sy + ((v.y - sy) / v.k) * k };
    again((n) => n + 1);
  };

  useLayoutEffect(() => {
    const el = canvas.current?.parentElement;
    if (!el) return;
    const o = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  // A letter comes up whole; the size stays while one is worked on.
  useLayoutEffect(() => {
    pen.current = -1;
    now.current = {};
    if (size.w) whole();
  }, [desk.at, f.id, size.w > 0]);

  /* ------------------------------------------------------------------- what is where -- */

  const hitAt = (sx: number, sy: number): Hit => {
    const v = view.current;
    const [x, y] = toUnits(sx, sy);
    const near = (p: Pt, r = R) => Math.hypot(p[0] - x, p[1] - y) * v.k <= r;
    // Handles are there for chosen points and for those beside them.
    for (const [key, which, p] of handlesOf(g, desk.nodes)) if (near(p)) return { t: 'handle', key, which };
    let best: { key: string; d: number } | null = null;
    g.paths.forEach((p, i) => {
      p.nodes.forEach((n, k) => {
        const d = Math.hypot(n.x - x, n.y - y) * v.k;
        if (d <= R + 1 && (!best || d < best.d)) best = { key: keyFor(i, k), d };
      });
    });
    if (best) return { t: 'node', key: (best as { key: string }).key };
    const a = g.anchors.findIndex((n) => near([n.x, n.y], R + 1));
    if (a >= 0) return { t: 'anchor', index: a };
    const line = nearest(g.paths, x, y);
    if (line && line.distance * v.k <= 5) return { t: 'line', path: line.path, index: line.index, at: line.t };
    for (let i = g.parts.length - 1; i >= 0; i--) {
      const shape = outlineOf(f, { ...g, paths: [], parts: [g.parts[i]] });
      if (spansAt(shape, y).some(([p, q]) => x >= p && x <= q)) return { t: 'part', index: i };
    }
    if (Math.abs(x - g.width) * v.k < 5) return { t: 'right' };
    if (Math.abs(x) * v.k < 5) return { t: 'left' };
    return null;
  };
  /** Whole numbers, and the heights and places of lines and other points when they are near. */
  const snapped = (p: Pt, but: ReadonlySet<string> = new Set()): Pt => {
    let [x, y] = p;
    now.current.lines = undefined;
    if (choice.snap) {
      const reach = 6 / view.current.k;
      const ys = [0, f.lines.small, f.lines.caps, f.lines.ascender, f.lines.descender];
      const xs: number[] = [0, g.width];
      g.paths.forEach((q, i) => {
        q.nodes.forEach((n, k) => {
          if (but.has(keyFor(i, k))) return;
          xs.push(n.x);
          ys.push(n.y);
        });
      });
      const pull = (v: number, list: number[]) => {
        let to = Number.NaN;
        for (const c of list) if (Math.abs(c - v) <= (Number.isNaN(to) ? reach : Math.abs(to - v))) to = c;
        return to;
      };
      const [px, py] = [pull(x, xs), pull(y, ys)];
      now.current.lines = { ...(Number.isNaN(px) ? {} : { x: px }), ...(Number.isNaN(py) ? {} : { y: py }) };
      if (!Number.isNaN(px)) x = px;
      if (!Number.isNaN(py)) y = py;
    }
    return [Math.round(x), Math.round(y)];
  };

  /* ------------------------------------------------------------------------- the hand -- */

  const down = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const [sx, sy] = at(e);
    if (e.button === 2) return;
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    desk.settle();
    const from = toUnits(sx, sy);
    const start = (kind: Drag['kind'], more: Partial<Drag> = {}) => {
      drag.current = { kind, from, screen: [sx, sy], paths: g.paths, glyph: g, font: f, moved: false, ...more };
    };
    if (e.button === 1 || space.current || choice.tool === 'hand') return start('pan');
    if (choice.tool === 'measure') {
      now.current.measure = [snapped(from), snapped(from)];
      return start('measure');
    }
    if (choice.tool === 'brush') return start('brush', { points: [[from[0], from[1], e.pressure || 0.5]] });
    if (choice.tool === 'rect' || choice.tool === 'oval') return start('shape', { points: [[...snapped(from), 0] as [number, number, number]] });
    if (choice.tool === 'anchor') {
      const [x, y] = snapped(from);
      const known = g.anchors.findIndex((n) => Math.hypot(n.x - from[0], n.y - from[1]) * view.current.k <= R + 2);
      if (known >= 0) return start('anchor', { hit: { t: 'anchor', index: known } });
      const mark = /comb/.test(g.name) || /^\p{M}/u.test(charOf(g));
      const free = ['top', 'bottom', 'ogonek', 'center'].map((n) => (mark ? `_${n}` : n)).find((n) => !g.anchors.some((a) => a.name === n)) ?? `anchor${g.anchors.length}`;
      desk.draw('New anchor', (q) => ({ ...q, anchors: [...q.anchors, { name: free, x, y }] }));
      return start('anchor', { hit: { t: 'anchor', index: g.anchors.length }, glyph: desk.glyph });
    }
    if (choice.tool === 'pen') return penDown(from, sx, sy, start);

    const hit = hitAt(sx, sy);
    if (!hit) {
      if (!e.shiftKey && desk.nodes.size) desk.pickNodes([]);
      return start('box', { keys: e.shiftKey ? desk.nodes : new Set() });
    }
    if (hit.t === 'handle') return start('handle', { hit });
    if (hit.t === 'node') {
      let keys = desk.nodes;
      if (e.shiftKey) {
        const next = new Set(keys);
        if (next.has(hit.key)) next.delete(hit.key);
        else next.add(hit.key);
        keys = next;
      } else if (!keys.has(hit.key)) keys = new Set([hit.key]);
      desk.pickNodes(keys);
      return start('nodes', { hit, keys });
    }
    if (hit.t === 'line') {
      if (e.altKey) {
        const put = withNode(g.paths, { path: hit.path, index: hit.index, t: hit.at });
        desk.drawPaths('New point', () => put.paths);
        desk.pickNodes([put.key]);
        return start('nodes', { hit: { t: 'node', key: put.key }, keys: new Set([put.key]), paths: put.paths, glyph: desk.glyph });
      }
      const n = g.paths[hit.path].nodes.length;
      const mine = [keyFor(hit.path, hit.index), keyFor(hit.path, (hit.index + 1) % n)];
      const keys = new Set(e.shiftKey ? [...desk.nodes, ...mine] : mine.every((k) => desk.nodes.has(k)) ? desk.nodes : mine);
      desk.pickNodes(keys);
      return start('nodes', { hit, keys });
    }
    if (hit.t === 'part') return start('part', { hit });
    if (hit.t === 'anchor') return start('anchor', { hit });
    return start('side', { hit });
  };
  /** The pen: a corner where it is clicked, a curve where it is dragged. */
  const penDown = (from: Pt, sx: number, sy: number, start: (kind: Drag['kind'], more?: Partial<Drag>) => void) => {
    const hit = hitAt(sx, sy);
    const open = g.paths[pen.current];
    if (hit?.t === 'node') {
      const [p, n] = placeOf(hit.key);
      const line = g.paths[p];
      const last = line.nodes.length - 1;
      if (open && !open.closed && p === pen.current && n === 0 && last > 0) {
        desk.drawPaths('Close the line', (all) => directed(joined(all, new Set([keyFor(p, 0)]))));
        pen.current = -1;
        now.current.next = undefined;
        return start('pan');
      }
      if (!line.closed && (n === 0 || n === last)) {
        // Going on with a line that was left open.
        if (n === 0 && last > 0)
          desk.drawPaths('Go on with the line', (all) =>
            all.map((q, i) =>
              i === p ? { ...q, nodes: [...q.nodes].reverse().map((x) => ({ x: x.x, y: x.y, smooth: x.smooth, ...(x.hout ? { hin: x.hout } : {}), ...(x.hin ? { hout: x.hin } : {}) })) } : q,
            ),
          );
        pen.current = p;
        desk.pickNodes([keyFor(p, last)]);
        return start('pen', { hit: { t: 'node', key: keyFor(p, last) }, paths: desk.glyph.paths });
      }
    }
    const [x, y] = snapped(from);
    const node: PathNode = { x, y, smooth: false };
    const going = open && !open.closed;
    desk.drawPaths('Draw a line', (all) => (going ? all.map((q, i) => (i === pen.current ? { ...q, nodes: [...q.nodes, node] } : q)) : [...all, { closed: false, nodes: [node] }]));
    if (!going) pen.current = desk.glyph.paths.length - 1;
    const key = keyFor(pen.current, desk.glyph.paths[pen.current].nodes.length - 1);
    desk.pickNodes([key]);
    start('pen', { hit: { t: 'node', key }, paths: desk.glyph.paths });
  };

  const move = (e: PointerEvent) => {
    const [sx, sy] = at(e);
    const d = drag.current;
    if (!d) {
      const p = toUnits(sx, sy);
      const before = JSON.stringify([hover.current, now.current.next]);
      hover.current = choice.tool === 'select' || choice.tool === 'pen' ? hitAt(sx, sy) : null;
      now.current.next = choice.tool === 'pen' && pen.current >= 0 ? snapped(p) : undefined;
      if (choice.tool !== 'pen') now.current.lines = undefined;
      if (JSON.stringify([hover.current, now.current.next]) !== before) again((n) => n + 1);
      return;
    }
    const [dx, dy] = [sx - d.screen[0], sy - d.screen[1]];
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === 'pan') {
      const v = view.current;
      view.current = { ...v, x: v.x + e.movementX, y: v.y + e.movementY };
      again((n) => n + 1);
      return;
    }
    const p = toUnits(sx, sy);
    const straight = (q: Pt, o: Pt): Pt => (e.shiftKey ? (Math.abs(q[0] - o[0]) > Math.abs(q[1] - o[1]) ? [q[0], o[1]] : [o[0], q[1]]) : q);
    if (d.kind === 'nodes' && d.keys) {
      // The point under the hand goes to a whole place; the others keep their distance from it.
      const lead = d.hit?.t === 'node' ? placeOf(d.hit.key) : null;
      const o: Pt = lead ? [d.paths[lead[0]].nodes[lead[1]].x, d.paths[lead[0]].nodes[lead[1]].y] : d.from;
      const to = snapped(straight([o[0] + p[0] - d.from[0], o[1] + p[1] - d.from[1]], o), d.keys);
      const [mx, my] = [Math.round(to[0] - o[0]), Math.round(to[1] - o[1])];
      desk.drawPaths('Move points', () => moved(d.paths, d.keys as ReadonlySet<string>, mx, my), 'drag');
    } else if (d.kind === 'handle' && d.hit?.t === 'handle') {
      const [i, n] = placeOf(d.hit.key);
      const which = d.hit.which;
      const o = d.paths[i].nodes[n];
      const to = straight([Math.round(p[0]), Math.round(p[1])], [o.x, o.y]);
      const free = e.altKey;
      desk.drawPaths(
        'Move a handle',
        () => d.paths.map((q, k) => (k === i ? moveHandle(free ? { ...q, nodes: q.nodes.map((x, j) => (j === n ? { ...x, smooth: false } : x)) } : q, n, which, to[0], to[1]) : q)),
        'drag',
      );
    } else if (d.kind === 'pen' && d.hit?.t === 'node') {
      const [i, n] = placeOf(d.hit.key);
      const o = d.paths[i].nodes[n];
      const to = straight([Math.round(p[0]), Math.round(p[1])], [o.x, o.y]);
      desk.drawPaths(
        'Draw a line',
        () =>
          d.paths.map((q, k) =>
            k === i
              ? {
                  ...q,
                  nodes: q.nodes.map((x, j) =>
                    j === n ? { x: x.x, y: x.y, smooth: !e.altKey, hout: to, ...(e.altKey ? (x.hin ? { hin: x.hin } : {}) : { hin: [2 * x.x - to[0], 2 * x.y - to[1]] as Pt }) } : x,
                  ),
                }
              : q,
          ),
        'drag',
      );
    } else if (d.kind === 'box') {
      now.current.box = [d.from, p];
      desk.pickNodes([...(d.keys ?? []), ...keysIn(g.paths, d.from[0], d.from[1], p[0], p[1])]);
    } else if (d.kind === 'measure') {
      const o = now.current.measure?.[0] ?? d.from;
      now.current.measure = [o, snapped(straight(p, o))];
      again((n) => n + 1);
    } else if (d.kind === 'brush' && d.points) {
      const more = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
      for (const m of more) d.points.push([...toUnits(...(at(m) as [number, number])), m.pressure || 0.5] as [number, number, number]);
      now.current.stroke = getStroke(d.points, { size: choice.brush * u, thinning: choice.pressure ? 0.55 : 0, smoothing: 0.55, streamline: 0.45, simulatePressure: false }) as Pt[];
      again((n) => n + 1);
    } else if (d.kind === 'shape' && d.points) {
      now.current.box = shapeBox([d.points[0][0], d.points[0][1]], snapped(p), e);
      again((n) => n + 1);
    } else if (d.kind === 'part' && d.hit?.t === 'part') {
      const index = d.hit.index;
      const m = d.glyph.parts[index].m;
      const to = straight([m[4] + p[0] - d.from[0], m[5] + p[1] - d.from[1]], [m[4], m[5]]);
      desk.draw('Move a part', (q) => ({ ...q, parts: q.parts.map((x, k) => (k === index ? { ...x, m: [m[0], m[1], m[2], m[3], Math.round(to[0]), Math.round(to[1])] } : x)) }), 'drag');
    } else if (d.kind === 'anchor' && d.hit?.t === 'anchor') {
      const index = d.hit.index;
      const [x, y] = snapped(p);
      desk.draw('Move an anchor', (q) => ({ ...q, anchors: q.anchors.map((a, k) => (k === index ? { ...a, x, y } : a)) }), 'drag');
    } else if (d.kind === 'side') {
      const by = Math.round(p[0] - d.from[0]);
      if (d.hit?.t === 'right') desk.edit('Width of the letter', () => changeGlyph(d.font, d.glyph.name, (q) => ({ ...q, width: Math.max(0, d.glyph.width + by) })), 'drag');
      else {
        const box = drawn(d.font, d.glyph.name).box;
        if (box) desk.edit('White at the left', () => sideMoved(d.font, d.glyph.name, by), 'drag');
      }
    }
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const n = now.current;
    if (d.kind === 'brush' && d.points) {
      const p = strokePath(d.points, choice.brush * u, choice.pressure);
      // Where a stroke crosses itself its outline does too: only the rim is kept.
      const name = desk.at;
      if (p) void united([p]).then((paths) => desk.edit('Brush stroke', (x) => changeGlyph(x, name, (q) => ({ ...q, paths: [...q.paths, ...paths.map((r) => rounded(r))] }))));
      n.stroke = undefined;
    } else if (d.kind === 'shape' && n.box) {
      const [[x0, y0], [x1, y1]] = n.box;
      const [x, y, w, h] = [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
      if (w > 1 && h > 1) {
        const p = choice.tool === 'oval' ? ellipsePath(x + w / 2, y + h / 2, w / 2, h / 2) : rectPath(x, y, w, h);
        desk.drawPaths(choice.tool === 'oval' ? 'Oval' : 'Rectangle', (all) => directed([...all, p]));
        const i = desk.glyph.paths.length - 1;
        desk.pickNodes(keysOfPath(desk.glyph.paths, i));
      }
    }
    if (d.kind !== 'measure') n.box = undefined;
    n.lines = undefined;
    desk.settle();
    again((k) => k + 1);
  };
  const twice = (e: MouseEvent) => {
    if (choice.tool !== 'select') return;
    const [sx, sy] = at(e);
    const hit = hitAt(sx, sy);
    if (hit?.t === 'node') {
      const [p, n] = placeOf(hit.key);
      const smooth = g.paths[p].nodes[n].smooth;
      desk.drawPaths(smooth ? 'Corner' : 'Smooth point', (all) => kinded(all, new Set([hit.key]), smooth ? 'corner' : 'smooth'));
    } else if (hit?.t === 'line') desk.pickNodes(keysOfPath(g.paths, hit.path));
    else if (hit?.t === 'part') desk.choose(g.parts[hit.index].glyph);
  };

  /* ------------------------------------------------------------------------- the keys -- */

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.defaultPrevented || isTyping(e) || !canvas.current?.isConnected) return;
    const el = e.target instanceof Element ? e.target : null;
    const inPanel = el?.closest('button, input, select, a, summary, [role="separator"], [role="tab"], [role="menubar"]');
    if (e.key === ' ' && !inPanel) {
      e.preventDefault();
      space.current = true;
      return;
    }
    const k = keyOf(e);
    const by = e.ctrlKey || e.metaKey ? 100 : e.shiftKey ? 10 : 1;
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key];
    if (arrow && !e.altKey && !inPanel) {
      e.preventDefault();
      if (desk.nodes.size) desk.drawPaths('Move points', (all) => moved(all, desk.nodes, arrow[0] * by, arrow[1] * by), 'nudge');
      else if (arrow[0]) desk.go(arrow[0]);
      return;
    }
    const tool = !e.ctrlKey && !e.metaKey && !e.altKey && TOOLS.find((t) => t.key === e.key.toUpperCase());
    const run: Record<string, () => unknown> = {
      'Ctrl+A': () => desk.pickNodes(g.paths.flatMap((_, i) => keysOfPath(g.paths, i))),
      Delete: () => remove(),
      Backspace: () => remove(),
      Escape: () => {
        pen.current = -1;
        now.current = {};
        desk.pickNodes([]);
        again((n) => n + 1);
      },
      Enter: () => {
        pen.current = -1;
        now.current.next = undefined;
        again((n) => n + 1);
      },
      'Ctrl+J': () => desk.drawPaths('Join lines', (all) => directed(joined(all, desk.nodes))),
      'Ctrl+D': () => {
        const [list, picked] = copied();
        desk.drawPaths('Duplicate', (all) => [...all, ...moved(list, new Set(list.flatMap((_, i) => keysOfPath(list, i))), 20 * u, 20 * u)]);
        if (picked) desk.pickNodes(list.flatMap((_, i) => keysOfPath(desk.glyph.paths, g.paths.length + i)));
      },
      PageDown: () => desk.go(1),
      PageUp: () => desk.go(-1),
      '+': () => zoom(1.25),
      '=': () => zoom(1.25),
      '-': () => zoom(0.8),
      '0': whole,
    };
    const f1 = run[k] ?? (tool ? () => onChoice({ ...choice, tool: tool.id }) : undefined);
    if (!f1 || (inPanel && (e.key === 'Enter' || e.key === 'Delete'))) return;
    e.preventDefault();
    f1();
  };
  const remove = () => {
    if (desk.nodes.size) {
      const gone = desk.nodes;
      desk.drawPaths('Delete points', (all) => without(all, gone));
      pen.current = -1;
    }
  };
  /** The lines that hold chosen points, or all. */
  const copied = (): [readonly SubPath[], boolean] => {
    const of = new Set([...desk.nodes].map((q) => placeOf(q)[0]));
    return of.size ? [g.paths.filter((_, i) => of.has(i)), true] : [g.paths, false];
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => keys.current(e);
    const off = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false;
    };
    addEventListener('keydown', d);
    addEventListener('keyup', off);
    return () => {
      removeEventListener('keydown', d);
      removeEventListener('keyup', off);
    };
  }, []);

  /* ---------------------------------------------------------------------- the picture -- */

  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dots = devicePixelRatio || 1;
    if (c.width !== Math.round(size.w * dots) || c.height !== Math.round(size.h * dots)) {
      c.width = Math.round(size.w * dots);
      c.height = Math.round(size.h * dots);
    }
    const q = c.getContext('2d');
    if (!q) return;
    q.setTransform(dots, 0, 0, dots, 0, 0);
    paint(q, c, desk, choice, view.current, size, now.current, hover.current, handlesOf(g, desk.nodes));
  });
  const cursor =
    choice.tool === 'hand' ? 'grab' : choice.tool !== 'select' ? 'crosshair' : hover.current?.t === 'left' || hover.current?.t === 'right' ? 'ew-resize' : hover.current ? 'pointer' : 'default';
  return (
    <div class="ft-paper">
      <div
        class="ft-surface"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the drawing board takes the keys
        tabIndex={0}
        role="application"
        aria-label={`Drawing board: ${g.name}. ${g.paths.length} lines, ${g.parts.length} parts, ${desk.nodes.size} points chosen.`}
        data-testid="ft-board"
        style={{ cursor }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => {
          hover.current = null;
          if (!drag.current) now.current.next = undefined;
          again((n) => n + 1);
        }}
        onDblClick={twice}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={(e) => {
          e.preventDefault();
          const [sx, sy] = at(e);
          if (e.shiftKey) {
            view.current = { ...view.current, x: view.current.x - (e.deltaX || e.deltaY) };
            again((n) => n + 1);
          } else zoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)), sx, sy);
        }}
      >
        <canvas ref={canvas} />
      </div>
      <div class="ft-zoom" role="toolbar" aria-label="Size of the drawing">
        <button type="button" class="button button-small button-quiet" aria-label="Smaller" onClick={() => zoom(0.8)}>
          −
        </button>
        <button type="button" class="button button-small button-quiet" title="The whole letter (0)" onClick={whole}>
          {Math.round(view.current.k * u * 100)} %
        </button>
        <button type="button" class="button button-small button-quiet" aria-label="Larger" onClick={() => zoom(1.25)}>
          +
        </button>
      </div>
    </div>
  );
}
/** Moves the shape within its width, or the white at its left. */
function sideMoved(f: Font, name: string, by: number): Font {
  const g = f.glyphs[name];
  return changeGlyph(f, name, {
    ...g,
    width: Math.max(0, g.width - by),
    paths: transformed(g.paths, new Set(), [1, 0, 0, 1, -by, 0]),
    parts: g.parts.map((p) => ({ ...p, m: [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4] - by, p.m[5]] })),
    anchors: g.anchors.map((a) => ({ ...a, x: a.x - by })),
  });
}
function shapeBox(a: Pt, b: Pt, e: { shiftKey: boolean; altKey: boolean }): [Pt, Pt] {
  let [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  if (e.shiftKey) {
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    [dx, dy] = [Math.sign(dx || 1) * s, Math.sign(dy || 1) * s];
  }
  return e.altKey
    ? [
        [a[0] - dx, a[1] - dy],
        [a[0] + dx, a[1] + dy],
      ]
    : [a, [a[0] + dx, a[1] + dy]];
}
/** Handles that are shown: those of the chosen points and of their neighbours. */
function handlesOf(g: Glyph, nodes: ReadonlySet<string>): [string, 'hin' | 'hout', Pt, Pt][] {
  const out: [string, 'hin' | 'hout', Pt, Pt][] = [];
  const want = new Set<string>();
  for (const key of nodes) {
    const [p, n] = placeOf(key);
    const count = g.paths[p]?.nodes.length ?? 0;
    for (const k of [n - 1, n, n + 1]) want.add(keyFor(p, (k + count) % Math.max(1, count)));
  }
  for (const key of want) {
    const [p, n] = placeOf(key);
    const node = g.paths[p]?.nodes[n];
    if (!node) continue;
    for (const which of ['hin', 'hout'] as const) if (node[which]) out.push([key, which, node[which] as Pt, [node.x, node.y]]);
  }
  return out;
}

const LINE_NAMES = [
  ['ascender', 'ascender'],
  ['caps', 'capitals'],
  ['small', 'small letters'],
  ['', 'baseline'],
  ['descender', 'descender'],
] as const;

function paint(
  q: CanvasRenderingContext2D,
  c: HTMLCanvasElement,
  desk: Desk,
  o: BoardChoice,
  v: View,
  size: { w: number; h: number },
  n: Now,
  hover: Hit,
  handles: ReturnType<typeof handlesOf>,
): void {
  const f = desk.font;
  const g = desk.glyph;
  const [text, muted, line, accent, panel, back, brass] = [
    seen(c, '--text', '#222'),
    seen(c, '--faint', '#777'),
    seen(c, '--line', '#ccc'),
    seen(c, '--accent', '#17694e'),
    seen(c, '--panel', '#fff'),
    seen(c, '--panel-2', '#f6f6f6'),
    seen(c, '--brass', '#b7861b'),
  ];
  const X = (x: number) => v.x + x * v.k;
  const Y = (y: number) => v.y - y * v.k;
  const snapLine = (p: number) => Math.round(p) + 0.5;
  q.fillStyle = back;
  q.fillRect(0, 0, size.w, size.h);
  q.fillStyle = panel;
  q.fillRect(X(0), 0, g.width * v.k, size.h);
  q.lineWidth = 1;
  q.font = `11px ${seen(c, '--font-label', 'sans-serif')}`;
  q.textBaseline = 'bottom';
  for (const [key, name] of LINE_NAMES) {
    const y = snapLine(Y(key ? f.lines[key] : 0));
    q.strokeStyle = key ? line : muted;
    q.beginPath();
    q.moveTo(0, y);
    q.lineTo(size.w, y);
    q.stroke();
    q.fillStyle = muted;
    q.fillText(`${name}${key ? ` ${Math.round(f.lines[key])}` : ''}`, 8, y - 2);
  }
  q.strokeStyle = muted;
  for (const [x, on] of [
    [0, hover?.t === 'left'],
    [g.width, hover?.t === 'right'],
  ] as const) {
    q.lineWidth = on ? 2.5 : 1;
    q.beginPath();
    q.moveTo(snapLine(X(x)), 0);
    q.lineTo(snapLine(X(x)), size.h);
    q.stroke();
  }
  q.lineWidth = 1;
  // Behind the letter: a picture, or a letter of another font.
  const p = desk.behind.get(g.name);
  if (p) {
    q.globalAlpha = p.seen;
    q.drawImage(p.image, X(p.x), Y(p.y + p.image.height * p.k), p.image.width * p.k * v.k, p.image.height * p.k * v.k);
    q.globalAlpha = 1;
  }
  const letter = charOf(g);
  if (o.ghost && letter) {
    q.save();
    q.globalAlpha = 0.16;
    q.fillStyle = text;
    q.textBaseline = 'alphabetic';
    q.font = `${(f.lines.caps / 0.7) * v.k}px "${o.ghost.replace(/["\\]/g, '')}", sans-serif`;
    q.fillText(letter, X(0), Y(0));
    q.restore();
  }
  const fill = (paths: readonly SubPath[], dx: number, style: string, alpha: number) => {
    q.save();
    q.transform(v.k, 0, 0, -v.k, X(dx), Y(0));
    q.globalAlpha = alpha;
    q.fillStyle = style;
    q.fill(
      new Path2D(
        pathData(
          paths.filter((x) => x.closed),
          2,
        ),
      ),
    );
    q.restore();
  };
  if (o.beside) {
    // Between two letters it knows, the eye sees whether the white is right.
    const plain = /\p{Lu}/u.test(letter) ? 'H' : /\p{L}/u.test(letter) || !letter ? 'n' : 'H';
    const near = byCode(f).get(plain.charCodeAt(0));
    if (near && near !== g.name && f.glyphs[near].paths.length) {
      const shape = drawn(f, near).paths;
      fill(shape, -f.glyphs[near].width - kernOf(f, near, g.name), muted, 0.28);
      fill(shape, g.width + kernOf(f, g.name, near), muted, 0.28);
    }
  }
  fill(g.paths, 0, text, o.solid ? 1 : 0.17);
  g.parts.forEach((part, i) => {
    const shape = outlineOf(f, { ...g, paths: [], parts: [part] });
    fill(shape, 0, hover?.t === 'part' && hover.index === i ? accent : text, o.solid ? 1 : 0.34);
  });
  if (n.stroke?.length) {
    q.fillStyle = accent;
    q.beginPath();
    for (const [x, y] of n.stroke) q.lineTo(X(x), Y(y));
    q.fill();
  }
  if (!o.solid) {
    q.save();
    q.transform(v.k, 0, 0, -v.k, v.x, v.y);
    const all = new Path2D(pathData(g.paths, 2));
    q.restore();
    q.save();
    q.strokeStyle = text;
    q.lineWidth = 1.3;
    const m = new DOMMatrix([v.k, 0, 0, -v.k, v.x, v.y]);
    const shown = new Path2D();
    shown.addPath(all, m);
    q.stroke(shown);
    if (hover?.t === 'line') {
      const node = g.paths[hover.path];
      const one = new Path2D();
      one.addPath(new Path2D(pathData([{ closed: false, nodes: [node.nodes[hover.index], node.nodes[(hover.index + 1) % node.nodes.length]] }], 2)), m);
      q.strokeStyle = accent;
      q.lineWidth = 2.5;
      q.stroke(one);
    }
    q.restore();
    q.strokeStyle = accent;
    q.fillStyle = panel;
    for (const [, , h, base] of handles) {
      q.beginPath();
      q.moveTo(X(base[0]), Y(base[1]));
      q.lineTo(X(h[0]), Y(h[1]));
      q.stroke();
      q.beginPath();
      q.arc(X(h[0]), Y(h[1]), 3.6, 0, Math.PI * 2);
      q.fill();
      q.stroke();
    }
    const small = g.paths.reduce((s, x) => s + x.nodes.length, 0) > 400 && v.k * f.upm < 500;
    g.paths.forEach((path, i) => {
      path.nodes.forEach((node, k) => {
        const key = keyFor(i, k);
        const on = desk.nodes.has(key);
        const near = hover?.t === 'node' && hover.key === key;
        const r = (small ? 2 : 3.6) + (on || near ? 1 : 0);
        const [x, y] = [X(node.x), Y(node.y)];
        q.fillStyle = on ? accent : panel;
        q.strokeStyle = on || near ? accent : text;
        q.lineWidth = 1.4;
        q.beginPath();
        if (node.smooth) q.arc(x, y, r, 0, Math.PI * 2);
        else q.rect(x - r, y - r, 2 * r, 2 * r);
        q.fill();
        q.stroke();
        // The first point of a line shows which way it goes.
        if (k === 0 && path.nodes.length > 1) {
          const next = node.hout ?? ([path.nodes[1].x, path.nodes[1].y] as Pt);
          const a = Math.atan2(Y(next[1]) - y, X(next[0]) - x);
          q.strokeStyle = path.closed ? muted : brass;
          q.beginPath();
          q.arc(x, y, r + 4, a - 0.8, a + 0.8);
          q.stroke();
        }
      });
    });
  }
  q.lineWidth = 1.4;
  q.textBaseline = 'middle';
  for (const [i, a] of g.anchors.entries()) {
    const [x, y] = [X(a.x), Y(a.y)];
    q.strokeStyle = q.fillStyle = hover?.t === 'anchor' && hover.index === i ? accent : brass;
    q.beginPath();
    q.moveTo(x - 6, y);
    q.lineTo(x + 6, y);
    q.moveTo(x, y - 6);
    q.lineTo(x, y + 6);
    q.stroke();
    q.fillText(a.name, x + 9, y);
  }
  q.setLineDash([4, 4]);
  q.strokeStyle = accent;
  q.lineWidth = 1;
  if (n.lines?.x !== undefined) {
    q.beginPath();
    q.moveTo(snapLine(X(n.lines.x)), 0);
    q.lineTo(snapLine(X(n.lines.x)), size.h);
    q.stroke();
  }
  if (n.lines?.y !== undefined) {
    q.beginPath();
    q.moveTo(0, snapLine(Y(n.lines.y)));
    q.lineTo(size.w, snapLine(Y(n.lines.y)));
    q.stroke();
  }
  if (n.box) {
    const [a, b] = n.box;
    const [x, y, w, h] = [X(Math.min(a[0], b[0])), Y(Math.max(a[1], b[1])), Math.abs(a[0] - b[0]) * v.k, Math.abs(a[1] - b[1]) * v.k];
    if (o.tool === 'oval') {
      q.beginPath();
      q.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      q.stroke();
    } else q.strokeRect(x, y, w, h);
  }
  if (n.next && desk.nodes.size === 1) {
    const [i, k] = placeOf([...desk.nodes][0]);
    const last = g.paths[i]?.nodes[k];
    if (last) {
      q.beginPath();
      q.moveTo(X(last.x), Y(last.y));
      if (last.hout) q.bezierCurveTo(X(last.hout[0]), Y(last.hout[1]), X(n.next[0]), Y(n.next[1]), X(n.next[0]), Y(n.next[1]));
      else q.lineTo(X(n.next[0]), Y(n.next[1]));
      q.stroke();
    }
  }
  q.setLineDash([]);
  if (n.measure) {
    const [a, b] = n.measure;
    q.lineWidth = 1.6;
    q.beginPath();
    q.moveTo(X(a[0]), Y(a[1]));
    q.lineTo(X(b[0]), Y(b[1]));
    q.stroke();
    // Ink under the line: turned level, it is what lies across.
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy);
    if (long > 0) {
      const [co, si] = [dx / long, dy / long];
      const level = transformed(drawn(f, g.name).paths, new Set(), [co, -si, si, co, -(a[0] * co + a[1] * si), -(-a[0] * si + a[1] * co)]);
      const spans = spansAt(level, 0.013)
        .map(([p0, p1]) => [Math.max(0, p0), Math.min(long, p1)])
        .filter(([p0, p1]) => p1 - p0 > 0.5);
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const words = [`${Math.round(long)}`, `${Math.round(angle * 10) / 10}°`, ...(spans.length ? [`ink ${spans.map(([p0, p1]) => Math.round(p1 - p0)).join(' + ')}`] : [])].join('   ');
      q.lineWidth = 5;
      q.globalAlpha = 0.45;
      for (const [p0, p1] of spans) {
        q.beginPath();
        q.moveTo(X(a[0] + co * p0), Y(a[1] + si * p0));
        q.lineTo(X(a[0] + co * p1), Y(a[1] + si * p1));
        q.stroke();
      }
      q.globalAlpha = 1;
      const w = q.measureText(words).width;
      const [mx, my] = [Math.min(size.w - w - 20, Math.max(8, X((a[0] + b[0]) / 2) + 10)), Math.max(16, Y((a[1] + b[1]) / 2) - 16)];
      q.fillStyle = panel;
      q.fillRect(mx - 6, my - 10, w + 12, 20);
      q.fillStyle = text;
      q.fillText(words, mx, my);
    }
  }
  const box = desk.nodes.size > 1 ? boxOf(g.paths, desk.nodes) : null;
  if (box && !drawnBusy(n)) {
    q.strokeStyle = accent;
    q.globalAlpha = 0.35;
    q.lineWidth = 1;
    q.strokeRect(X(box.x) - 9, Y(box.y + box.h) - 9, box.w * v.k + 18, box.h * v.k + 18);
    q.globalAlpha = 1;
  }
}
const drawnBusy = (n: Now) => !!(n.box || n.stroke || n.measure);

/** The lines of the letter as one outline. */
export const uniteLines = async (desk: Desk): Promise<number> => {
  const before = desk.glyph.paths;
  const after = await united(before);
  if (JSON.stringify(after) !== JSON.stringify(before)) desk.drawPaths('Merge lines', () => after);
  return before.length - after.length;
};
export { startingAt, withRight };
