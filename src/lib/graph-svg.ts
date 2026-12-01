/**
 * Layered drawing of a directed graph (a light Sugiyama layout): cycles are
 * broken, nodes are put in layers by longest path, layers are ordered by the
 * barycentre of their neighbours, and edges are drawn as curves.
 */
import { esc, figure, INK, MUTED } from './eng/plot';

export interface GraphNode {
  readonly id: string;
  readonly label: string;
  /** Second line under the label. */
  readonly sub?: string;
  /** Index into the group colours. */
  readonly group?: number;
  readonly shape?: 'box' | 'round' | 'diamond' | 'ellipse';
  readonly highlight?: boolean;
  /** A second outline, as for accepting states. */
  readonly double?: boolean;
  /** A small entry arrow, as for a start state. */
  readonly entry?: boolean;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly highlight?: boolean;
  readonly dashed?: boolean;
}

const FILLS = ['#e3edf8', '#fde6d2', '#dff1e5', '#f5dfe3', '#ebe2f5', '#f4eed6', '#dceff1', '#ece4dc'];
const STROKES = ['#3c6fb0', '#c46a1d', '#2e8a53', '#b2475a', '#7553a8', '#9a7d1e', '#2b8790', '#86634a'];

/** Strongly connected components with more than one node (or a self-loop): the cycles. */
export function cycles(ids: readonly string[], edges: readonly GraphEdge[]): string[][] {
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  let index = 0;
  const stack: string[] = [];
  const onStack = new Set<string>();
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const result: string[][] = [];
  const strong = (v: string): void => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of out.get(v) ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v) ?? 0, idx.get(w) ?? 0));
    }
    if (low.get(v) === idx.get(v)) {
      const component: string[] = [];
      let w: string | undefined;
      do {
        w = stack.pop();
        if (w === undefined) break;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1 || (out.get(v) ?? []).includes(v)) result.push(component.reverse());
    }
  };
  for (const id of ids) if (!idx.has(id)) strong(id);
  return result;
}

export interface Layout {
  readonly x: Map<string, number>;
  readonly y: Map<string, number>;
  readonly w: Map<string, number>;
  readonly width: number;
  readonly height: number;
}

export function layout(nodes: readonly GraphNode[], edges: readonly GraphEdge[], direction: 'down' | 'right' = 'down'): Layout {
  const ids = nodes.map((n) => n.id);
  const known = new Set(ids);
  const usable = edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to);
  // Break cycles with a DFS: edges to a node still on the stack are reversed.
  const out = new Map<string, string[]>();
  for (const e of usable) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const state = new Map<string, 1 | 2>();
  const reversed = new Set<string>();
  const visit = (v: string): void => {
    state.set(v, 1);
    for (const w of out.get(v) ?? []) {
      if (state.get(w) === 1) reversed.add(JSON.stringify([v, w]));
      else if (!state.has(w)) visit(w);
    }
    state.set(v, 2);
  };
  for (const id of ids) if (!state.has(id)) visit(id);
  const dag = usable.map((e) => (reversed.has(JSON.stringify([e.from, e.to])) ? { from: e.to, to: e.from } : { from: e.from, to: e.to }));
  // Longest-path layering.
  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let changed = false;
    for (const e of dag) {
      const want = (layer.get(e.from) ?? 0) + 1;
      if ((layer.get(e.to) ?? 0) < want) {
        layer.set(e.to, want);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const layers: string[][] = [];
  for (const id of ids) {
    const l = layer.get(id) ?? 0;
    const row = layers[l] ?? [];
    row.push(id);
    layers[l] = row;
  }
  // Barycentre ordering, sweeping down and up.
  const position = new Map<string, number>();
  const renumber = (): void => {
    for (const row of layers)
      row?.forEach((id, i) => {
        position.set(id, i);
      });
  };
  renumber();
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const e of dag) {
    preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
    succs.set(e.from, [...(succs.get(e.from) ?? []), e.to]);
  }
  const bary = (id: string, neighbours: Map<string, string[]>): number => {
    const list = neighbours.get(id) ?? [];
    return list.length ? list.reduce((s, n) => s + (position.get(n) ?? 0), 0) / list.length : (position.get(id) ?? 0);
  };
  for (let sweep = 0; sweep < 8; sweep++) {
    const down = sweep % 2 === 0;
    const order = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const row of order) {
      if (!row) continue;
      row.sort((a, b) => bary(a, down ? preds : succs) - bary(b, down ? preds : succs));
      row.forEach((id, i) => {
        position.set(id, i);
      });
    }
  }
  const width = new Map<string, number>();
  for (const node of nodes) width.set(node.id, Math.max(70, Math.min(260, Math.max(node.label.length, (node.sub ?? '').length * 0.85) * 7.2 + 24)));
  const x = new Map<string, number>();
  const y = new Map<string, number>();
  const gapAcross = 26;
  const gapAlong = direction === 'down' ? 74 : 70;
  let extent = 0;
  const along: number[] = [];
  if (direction === 'right') {
    let at = 44;
    for (const row of layers) {
      along.push(at);
      at += Math.max(70, ...(row ?? []).map((id) => width.get(id) ?? 70)) + gapAlong;
    }
  }
  layers.forEach((row, l) => {
    if (!row) return;
    let across = 20;
    for (const id of row) {
      const w = width.get(id) ?? 70;
      if (direction === 'down') {
        x.set(id, across + w / 2);
        y.set(id, 40 + l * gapAlong);
        across += w + gapAcross;
      } else {
        x.set(id, (along[l] ?? 20) + w / 2);
        y.set(id, 40 + across);
        across += 46 + 10;
      }
    }
    extent = Math.max(extent, across);
  });
  // Centre each layer across the widest one.
  for (const row of layers) {
    if (!row?.length) continue;
    const first = row[0] ?? '';
    const last = row[row.length - 1] ?? '';
    if (direction === 'down') {
      const span = (x.get(last) ?? 0) + (width.get(last) ?? 0) / 2 - ((x.get(first) ?? 0) - (width.get(first) ?? 0) / 2);
      const shift = (extent - gapAcross - span) / 2 - ((x.get(first) ?? 0) - (width.get(first) ?? 0) / 2) + 20;
      for (const id of row) x.set(id, (x.get(id) ?? 0) + shift);
    } else {
      const span = (y.get(last) ?? 0) - (y.get(first) ?? 0);
      const shift = (extent - 56 - span) / 2 - (y.get(first) ?? 0) + 40;
      for (const id of row) y.set(id, (y.get(id) ?? 0) + shift);
    }
  }
  const maxX = Math.max(200, ...nodes.map((n) => (x.get(n.id) ?? 0) + (width.get(n.id) ?? 0) / 2));
  const maxY = Math.max(80, ...nodes.map((n) => y.get(n.id) ?? 0));
  return { x, y, w: width, width: maxX + 24, height: maxY + 50 };
}

export function graphSvg(nodes: readonly GraphNode[], edges: readonly GraphEdge[], options: { title?: string; direction?: 'down' | 'right'; legend?: readonly string[] } = {}): string {
  const direction = options.direction ?? 'down';
  const top = options.title ? 30 : 6;
  const at = layout(nodes, edges, direction);
  const pos = (id: string): [number, number] => [at.x.get(id) ?? 0, (at.y.get(id) ?? 0) + top];
  const h = 34;
  let body = `<defs><marker id='arrow' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto-start-reverse'><path d='M0 0L10 5L0 10z' fill='${MUTED}'/></marker><marker id='arrow-hot' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto-start-reverse'><path d='M0 0L10 5L0 10z' fill='#c0392b'/></marker></defs>`;
  const known = new Set(nodes.map((n) => n.id));
  for (const e of edges) {
    if (!known.has(e.from) || !known.has(e.to)) continue;
    const [x1, y1] = pos(e.from);
    const [x2, y2] = pos(e.to);
    const color = e.highlight ? '#c0392b' : MUTED;
    const marker = e.highlight ? 'arrow-hot' : 'arrow';
    const dash = e.dashed ? " stroke-dasharray='5 4'" : '';
    let d: string;
    if (e.from === e.to) {
      const w = (at.w.get(e.from) ?? 70) / 2;
      d = `M${x1 + w - 10} ${y1 - h / 2}C${x1 + w + 30} ${y1 - h - 10} ${x1 + w + 30} ${y1 + h} ${x1 + w} ${y1 + 4}`;
    } else if (direction === 'down') {
      const sy = y1 + (y2 >= y1 ? h / 2 : -h / 2);
      const ty = y2 + (y2 >= y1 ? -h / 2 : h / 2);
      const mid = (sy + ty) / 2;
      d = `M${x1} ${sy}C${x1} ${mid} ${x2} ${mid} ${x2} ${ty}`;
    } else {
      const sx = x1 + ((at.w.get(e.from) ?? 70) / 2) * (x2 >= x1 ? 1 : -1);
      const tx = x2 - ((at.w.get(e.to) ?? 70) / 2) * (x2 >= x1 ? 1 : -1);
      const mid = (sx + tx) / 2;
      d = `M${sx} ${y1}C${mid} ${y1} ${mid} ${y2} ${tx} ${y2}`;
    }
    body += `<path d='${d}' fill='none' stroke='${color}' stroke-width='${e.highlight ? 1.8 : 1.2}'${dash} marker-end='url(#${marker})'/>`;
    if (e.label) {
      const lx = (x1 + x2) / 2;
      const ly = (y1 + y2) / 2;
      body += `<text x='${lx}' y='${ly - 3}' text-anchor='middle' font-size='10' fill='${INK}' font-family='Barlow, system-ui, sans-serif' paint-order='stroke' stroke='#fff' stroke-width='3'>${esc(e.label.length > 28 ? `${e.label.slice(0, 27)}…` : e.label)}</text>`;
    }
  }
  for (const node of nodes) {
    const [cx, cy] = pos(node.id);
    const w = at.w.get(node.id) ?? 70;
    const g = (node.group ?? 0) % FILLS.length;
    const stroke = node.highlight ? '#c0392b' : (STROKES[g] ?? INK);
    const fill = FILLS[g] ?? '#eee';
    const sw = node.highlight ? 2.2 : 1.2;
    if (node.shape === 'diamond')
      body += `<path d='M${cx} ${cy - h / 2 - 4}L${cx + w / 2} ${cy}L${cx} ${cy + h / 2 + 4}L${cx - w / 2} ${cy}Z' fill='${fill}' stroke='${stroke}' stroke-width='${sw}'/>`;
    else if (node.shape === 'ellipse') body += `<ellipse cx='${cx}' cy='${cy}' rx='${w / 2}' ry='${h / 2}' fill='${fill}' stroke='${stroke}' stroke-width='${sw}'/>`;
    else body += `<rect x='${cx - w / 2}' y='${cy - h / 2}' width='${w}' height='${h}' rx='${node.shape === 'round' ? h / 2 : 5}' fill='${fill}' stroke='${stroke}' stroke-width='${sw}'/>`;
    if (node.double) {
      if (node.shape === 'ellipse') body += `<ellipse cx='${cx}' cy='${cy}' rx='${w / 2 - 4}' ry='${h / 2 - 4}' fill='none' stroke='${stroke}' stroke-width='1'/>`;
      else
        body += `<rect x='${cx - w / 2 + 4}' y='${cy - h / 2 + 4}' width='${w - 8}' height='${h - 8}' rx='${node.shape === 'round' ? h / 2 - 4 : 3}' fill='none' stroke='${stroke}' stroke-width='1'/>`;
    }
    if (node.entry)
      body +=
        direction === 'down'
          ? `<path d='M${cx} ${cy - h / 2 - 22}V${cy - h / 2 - 1}' stroke='${INK}' stroke-width='1.5' marker-end='url(#arrow)'/>`
          : `<path d='M${cx - w / 2 - 24} ${cy}H${cx - w / 2 - 1}' stroke='${INK}' stroke-width='1.5' marker-end='url(#arrow)'/>`;
    const label = node.label.length > 34 ? `${node.label.slice(0, 33)}…` : node.label;
    if (node.sub) {
      body += `<text x='${cx}' y='${cy - 2}' text-anchor='middle' font-size='12' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(label)}</text><text x='${cx}' y='${cy + 11}' text-anchor='middle' font-size='10' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${esc(node.sub.length > 40 ? `${node.sub.slice(0, 39)}…` : node.sub)}</text>`;
    } else body += `<text x='${cx}' y='${cy + 4}' text-anchor='middle' font-size='12' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(label)}</text>`;
  }
  let height = at.height + top;
  if (options.legend?.length) {
    body += options.legend
      .map(
        (name, i) =>
          `<rect x='${14 + i * 150}' y='${height}' width='12' height='12' fill='${FILLS[i % FILLS.length]}' stroke='${STROKES[i % STROKES.length]}'/><text x='${32 + i * 150}' y='${height + 10}' font-size='11' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(name)}</text>`,
      )
      .join('');
    height += 24;
  }
  return figure(Math.max(at.width, (options.legend?.length ?? 0) * 150 + 20), height, body, options.title);
}

/** Graphviz DOT text for the same graph. */
export function toDot(nodes: readonly GraphNode[], edges: readonly GraphEdge[], name = 'G'): string {
  const q = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return `digraph ${q(name)} {\n  rankdir=TB;\n  node [shape=box, style="rounded,filled", fillcolor="#e3edf8", fontname="Helvetica"];\n${nodes.map((n) => `  ${q(n.id)} [label=${q(n.sub ? `${n.label}\n${n.sub}` : n.label)}${n.highlight ? ', color="#c0392b", penwidth=2' : ''}];`).join('\n')}\n${edges.map((e) => `  ${q(e.from)} -> ${q(e.to)}${e.label || e.highlight ? ` [${[e.label ? `label=${q(e.label)}` : '', e.highlight ? 'color="#c0392b"' : ''].filter(Boolean).join(', ')}]` : ''};`).join('\n')}\n}\n`;
}

/** Mermaid flowchart text for the same graph. */
export function toMermaid(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): string {
  const ids = new Map(nodes.map((n, i) => [n.id, `n${i}`]));
  const clean = (text: string): string => text.replace(/["\n]/g, ' ');
  return `flowchart TD\n${nodes.map((n) => `  ${ids.get(n.id)}["${clean(n.label)}"]`).join('\n')}\n${edges
    .filter((e) => ids.has(e.from) && ids.has(e.to))
    .map((e) => `  ${ids.get(e.from)} -->${e.label ? `|${clean(e.label)}|` : ''} ${ids.get(e.to)}`)
    .join('\n')}\n`;
}
