import { fmt } from '../../lib/eng/num';
import { ToolError } from '../../lib/errors';
import { type GraphEdge, type GraphNode, graphSvg } from '../../lib/graph-svg';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Gates: AND(...), OR(...), VOTE(k, ...) — basic events get a probability
TOP = OR(PowerLoss, ControllerFault)
PowerLoss = AND(MainsFail, UpsFail)
ControllerFault = VOTE(2, Sensor1, Sensor2, Sensor3)
MainsFail = 0.02
UpsFail = 0.05
Sensor1 = 0.01
Sensor2 = 0.01
Sensor3 = 0.01`;

type Node = { kind: 'basic'; p: number } | { kind: 'and'; inputs: string[] } | { kind: 'or'; inputs: string[] } | { kind: 'vote'; k: number; inputs: string[] };

export function parseTree(text: string): { nodes: Map<string, Node>; top: string } {
  const nodes = new Map<string, Node>();
  let top = '';
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z_][\w.-]*)\s*=\s*(.+)$/.exec(line);
    if (!m?.[1] || !m[2]) throw new ToolError(`"${line}" should be "Name = GATE(...)" or "Name = probability".`);
    top ||= m[1];
    const body = m[2].trim();
    const gate = /^(AND|OR|VOTE|KOFN|ATLEAST)\s*\((.*)\)$/i.exec(body);
    if (gate?.[1] && gate[2] !== undefined) {
      const args = gate[2]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const kind = gate[1].toUpperCase();
      if (kind === 'AND' || kind === 'OR') nodes.set(m[1], { kind: kind === 'AND' ? 'and' : 'or', inputs: args });
      else {
        const k = Number(args.shift());
        if (!Number.isInteger(k) || k < 1 || k > args.length) throw new ToolError(`${m[1]}: VOTE needs a whole number k between 1 and the number of inputs.`);
        nodes.set(m[1], { kind: 'vote', k, inputs: args });
      }
      continue;
    }
    const p = Number(body.replace(/%$/, '')) / (body.endsWith('%') ? 100 : 1);
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new ToolError(`${m[1]}: a probability must be between 0 and 1 (or a percentage).`);
    nodes.set(m[1], { kind: 'basic', p });
  }
  for (const [name, node] of nodes) if (node.kind !== 'basic') for (const input of node.inputs) if (!nodes.has(input)) throw new ToolError(`${name} uses ${input}, which is not defined.`);
  const seen = new Set<string>();
  const visit = (name: string, stack: Set<string>): void => {
    if (stack.has(name)) throw new ToolError(`The tree loops back to ${name}.`);
    if (seen.has(name)) return;
    seen.add(name);
    const node = nodes.get(name);
    if (node && node.kind !== 'basic') for (const i of node.inputs) visit(i, new Set([...stack, name]));
  };
  visit(top, new Set());
  return { nodes, top };
}

/** Minimal cut sets by top-down expansion (MOCUS) with absorption. */
export function cutSets(nodes: Map<string, Node>, top: string, limit = 20000): string[][] {
  const combos = (items: string[], k: number): string[][] => {
    if (k === 0) return [[]];
    if (items.length < k) return [];
    const [first, ...rest] = items;
    return [...combos(rest, k - 1).map((c) => [first ?? '', ...c]), ...combos(rest, k)];
  };
  const expand = (name: string): string[][] => {
    const node = nodes.get(name);
    if (!node || node.kind === 'basic') return [[name]];
    if (node.kind === 'or') return node.inputs.flatMap(expand);
    const product = (groups: string[][][]): string[][] =>
      groups.reduce<string[][]>(
        (acc, g) => {
          const out: string[][] = [];
          for (const a of acc) for (const b of g) out.push([...new Set([...a, ...b])]);
          if (out.length > limit) throw new ToolError('The tree has too many cut sets to list.');
          return out;
        },
        [[]],
      );
    if (node.kind === 'and') return product(node.inputs.map(expand));
    return combos(node.inputs, node.k).flatMap((c) => product(c.map(expand)));
  };
  const sets = expand(top).map((s) => [...new Set(s)].sort());
  sets.sort((a, b) => a.length - b.length);
  const minimal: string[][] = [];
  for (const s of sets) if (!minimal.some((m) => m.every((e) => s.includes(e)))) minimal.push(s);
  return minimal;
}

/** Exact top-event probability for independent basic events (Shannon expansion on shared events). */
export function probability(nodes: Map<string, Node>, top: string, override: Map<string, number> = new Map()): number {
  const count = new Map<string, number>();
  const walk = (name: string): void => {
    const node = nodes.get(name);
    if (node?.kind === 'basic') count.set(name, (count.get(name) ?? 0) + 1);
    else if (node) node.inputs.forEach(walk);
  };
  walk(top);
  const shared = [...count].filter(([, c]) => c > 1).map(([n]) => n);
  if (shared.length > 16) throw new ToolError('Too many shared basic events for an exact calculation.');
  const evaluate = (name: string, fixed: Map<string, number>): number => {
    const node = nodes.get(name);
    if (!node) return 0;
    if (node.kind === 'basic') return fixed.get(name) ?? override.get(name) ?? node.p;
    const ps = node.inputs.map((i) => evaluate(i, fixed));
    if (node.kind === 'and') return ps.reduce((a, b) => a * b, 1);
    if (node.kind === 'or') return 1 - ps.reduce((a, b) => a * (1 - b), 1);
    // k-out-of-n by dynamic programming over the number of failed inputs.
    let dist = [1];
    for (const p of ps) {
      const next = new Array<number>(dist.length + 1).fill(0);
      dist.forEach((v, j) => {
        next[j] = (next[j] ?? 0) + v * (1 - p);
        next[j + 1] = (next[j + 1] ?? 0) + v * p;
      });
      dist = next;
    }
    return dist.slice(node.k).reduce((a, b) => a + b, 0);
  };
  let total = 0;
  for (let mask = 0; mask < 2 ** shared.length; mask++) {
    const fixed = new Map<string, number>();
    let weight = 1;
    shared.forEach((name, j) => {
      const node = nodes.get(name);
      const p = override.get(name) ?? (node?.kind === 'basic' ? node.p : 0);
      const on = (mask >> j) & 1;
      fixed.set(name, on);
      weight *= on ? p : 1 - p;
    });
    if (weight > 0) total += weight * evaluate(top, fixed);
  }
  return total;
}

export default defineTextTool({
  input: { label: 'Fault tree', sample: SAMPLE },
  output: { label: 'Analysis' },
  options: [{ key: 'hours', label: 'Treat basic values as failure rates (per hour) over a mission of', type: 'number', default: 0, min: 0, step: 100, unit: 'h' }],
  run(input, o) {
    if (!input.trim()) return '';
    const parsed = parseTree(input);
    const { top } = parsed;
    let nodes = parsed.nodes;
    if (o.hours > 0) nodes = new Map([...nodes].map(([k, n]) => [k, n.kind === 'basic' ? { kind: 'basic', p: 1 - Math.exp(-n.p * o.hours) } : n]));
    const pTop = probability(nodes, top);
    const cuts = cutSets(nodes, top);
    const basics = [...nodes].filter(([, n]) => n.kind === 'basic').map(([k]) => k);
    const pOf = (name: string): number => {
      const n = nodes.get(name);
      return n?.kind === 'basic' ? n.p : 0;
    };
    const cutP = cuts.map((c) => c.reduce((a, e) => a * pOf(e), 1));
    const rare = cutP.reduce((a, b) => a + b, 0);
    const lines = [
      `Top event: ${top}`,
      `P(${top}) = ${pTop.toExponential(4)}`,
      `Rare-event approximation (sum of cut sets) = ${rare.toExponential(4)}`,
      '',
      `Minimal cut sets (${cuts.length}):`,
      ...cuts.map((c, i) => `  ${String(i + 1).padStart(3)}. {${c.join(', ')}}  P = ${(cutP[i] ?? 0).toExponential(3)}`),
      '',
      'Importance of each basic event:',
      '  event               Birnbaum    Fussell–Vesely   risk achievement',
    ];
    for (const b of basics) {
      const p1 = probability(nodes, top, new Map([[b, 1]]));
      const p0 = probability(nodes, top, new Map([[b, 0]]));
      const fv = pTop > 0 ? (pTop - p0) / pTop : 0;
      const raw = pTop > 0 ? p1 / pTop : 0;
      lines.push(`  ${b.padEnd(18)} ${fmt(p1 - p0, 4).padStart(10)}  ${fmt(fv, 4).padStart(15)}  ${fmt(raw, 4).padStart(17)}`);
    }
    const graphNodes: GraphNode[] = [...nodes].map(([name, n]) => ({
      id: name,
      label: name,
      sub: n.kind === 'basic' ? `p = ${n.p.toExponential(2)}` : n.kind === 'vote' ? `${n.k} of ${n.inputs.length}` : n.kind.toUpperCase(),
      shape: n.kind === 'basic' ? 'ellipse' : n.kind === 'or' ? 'round' : 'box',
      group: n.kind === 'basic' ? 2 : n.kind === 'and' ? 0 : n.kind === 'or' ? 1 : 4,
      highlight: name === top,
    }));
    const edges: GraphEdge[] = [...nodes].flatMap(([name, n]) => (n.kind === 'basic' ? [] : n.inputs.map((i) => ({ from: name, to: i }))));
    const fields: Field[] = [
      { label: `P(${top})`, value: pTop.toExponential(4) },
      { label: 'Minimal cut sets', value: String(cuts.length) },
      { label: 'Smallest cut set', value: `${cuts[0]?.length ?? 0} event(s)` },
      { label: 'Basic events', value: String(basics.length) },
    ];
    const singles = cuts.filter((c) => c.length === 1).map((c) => c[0]);
    return {
      output: lines.join('\n'),
      fields,
      warnings: singles.length ? [`Single points of failure: ${singles.join(', ')}.`] : [],
      preview: { kind: 'svg', svg: graphSvg(graphNodes, edges, { title: 'Fault tree', legend: ['AND gate', 'OR gate', 'basic event', '', 'VOTE gate'] }) },
    };
  },
});
