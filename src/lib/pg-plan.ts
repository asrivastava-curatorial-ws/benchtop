/** Reads PostgreSQL EXPLAIN output (JSON or text format) into one tree. */
import { ToolError } from './errors';

export interface PlanNode {
  readonly type: string;
  readonly relation?: string;
  readonly detail: string[];
  readonly startupCost?: number;
  readonly totalCost?: number;
  readonly planRows?: number;
  readonly actualRows?: number;
  readonly actualTime?: number;
  readonly loops?: number;
  readonly extra: Record<string, unknown>;
  readonly children: PlanNode[];
}

type Json = Record<string, unknown>;

function fromJson(plan: Json): PlanNode {
  const num = (key: string): number | undefined => (typeof plan[key] === 'number' ? (plan[key] as number) : undefined);
  const detail: string[] = [];
  for (const key of [
    'Index Name',
    'Join Type',
    'Strategy',
    'Hash Cond',
    'Index Cond',
    'Merge Cond',
    'Filter',
    'Join Filter',
    'Recheck Cond',
    'Sort Key',
    'Group Key',
    'Sort Method',
    'Sort Space Type',
    'Rows Removed by Filter',
    'Heap Fetches',
  ]) {
    const value = plan[key];
    if (value === undefined) continue;
    detail.push(`${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`);
  }
  const children = Array.isArray(plan.Plans) ? (plan.Plans as Json[]).map(fromJson) : [];
  const relation = typeof plan['Relation Name'] === 'string' ? `${plan['Relation Name']}${plan.Alias && plan.Alias !== plan['Relation Name'] ? ` ${String(plan.Alias)}` : ''}` : undefined;
  return {
    type: String(plan['Node Type'] ?? 'Node'),
    ...(relation ? { relation } : {}),
    detail,
    startupCost: num('Startup Cost'),
    totalCost: num('Total Cost'),
    planRows: num('Plan Rows'),
    actualRows: num('Actual Rows'),
    actualTime: num('Actual Total Time'),
    loops: num('Actual Loops'),
    extra: plan,
    children,
  } as PlanNode;
}

const NODE = /^(\s*)(?:->\s+)?(.+?)\s+\(cost=([\d.]+)\.\.([\d.]+) rows=(\d+) width=\d+\)(?:\s+\(actual time=([\d.]+)\.\.([\d.]+) rows=(\d+) loops=(\d+)\))?/;

function fromText(text: string): PlanNode {
  const roots: { indent: number; node: PlanNode }[] = [];
  let top: PlanNode | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^\s*QUERY PLAN\s*$/, '').replace(/^-+$/, '');
    if (!line.trim() || /^\(\d+ rows?\)$/.test(line.trim())) continue;
    const match = NODE.exec(line);
    if (match) {
      const indent = (match[1] ?? '').length;
      const title = match[2] ?? 'Node';
      const on = / on (\S+(?: \S+)?)$/.exec(title);
      const node: PlanNode = {
        type: on ? title.slice(0, on.index) : title,
        ...(on?.[1] ? { relation: on[1] } : {}),
        detail: [],
        startupCost: Number(match[3]),
        totalCost: Number(match[4]),
        planRows: Number(match[5]),
        ...(match[6] !== undefined ? { actualTime: Number(match[7]), actualRows: Number(match[8]), loops: Number(match[9]) } : {}),
        extra: {},
        children: [],
      };
      while (roots.length > 0 && (roots[roots.length - 1]?.indent ?? -1) >= indent) roots.pop();
      const parent = roots[roots.length - 1];
      if (parent) parent.node.children.push(node);
      else if (!top) top = node;
      roots.push({ indent, node });
    } else {
      const holder = roots[roots.length - 1];
      if (holder) holder.node.detail.push(line.trim());
    }
  }
  if (!top) throw new ToolError('No plan nodes were found. Paste the output of EXPLAIN or EXPLAIN (ANALYZE, FORMAT JSON).');
  return top;
}

export function parsePgPlan(input: string): { root: PlanNode; planning?: number; execution?: number } {
  const trimmed = input.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch (error) {
      throw new ToolError(`The plan is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const first = (Array.isArray(data) ? data[0] : data) as Json | undefined;
    const plan = (first?.Plan ?? first) as Json | undefined;
    if (!plan || typeof plan !== 'object' || !('Node Type' in plan)) throw new ToolError('The JSON does not look like EXPLAIN (FORMAT JSON) output.');
    return {
      root: fromJson(plan),
      ...(typeof first?.['Planning Time'] === 'number' ? { planning: first['Planning Time'] as number } : {}),
      ...(typeof first?.['Execution Time'] === 'number' ? { execution: first['Execution Time'] as number } : {}),
    };
  }
  const planning = /Planning (?:T|t)ime: ([\d.]+) ms/.exec(trimmed);
  const execution = /Execution (?:T|t)ime: ([\d.]+) ms/.exec(trimmed);
  return {
    root: fromText(trimmed.replace(/^\s*(Planning|Execution) (?:T|t)ime:.*$/gm, '').replace(/^\s*Planning:\s*$/gm, '')),
    ...(planning?.[1] ? { planning: Number(planning[1]) } : {}),
    ...(execution?.[1] ? { execution: Number(execution[1]) } : {}),
  };
}

/** Time spent in a node itself, not in its children (EXPLAIN ANALYZE only). */
export function exclusiveTime(node: PlanNode): number | undefined {
  if (node.actualTime === undefined) return undefined;
  const own = node.actualTime * (node.loops ?? 1);
  const children = node.children.reduce((sum, child) => sum + (child.actualTime ?? 0) * (child.loops ?? 1), 0);
  return Math.max(0, own - children);
}

export function planWarnings(root: PlanNode): string[] {
  const warnings: string[] = [];
  const walk = (node: PlanNode): void => {
    const name = `${node.type}${node.relation ? ` on ${node.relation}` : ''}`;
    if (node.type === 'Seq Scan' && (node.actualRows ?? node.planRows ?? 0) > 10_000)
      warnings.push(`${name} reads every row (${(node.actualRows ?? node.planRows ?? 0).toLocaleString('en')} rows). An index on the filtered columns may help.`);
    if (node.actualRows !== undefined && node.planRows !== undefined) {
      const ratio = (node.actualRows + 1) / (node.planRows + 1);
      if (ratio > 10 || ratio < 0.1)
        warnings.push(
          `${name}: the planner expected ${node.planRows.toLocaleString('en')} rows but got ${node.actualRows.toLocaleString('en')}. Run ANALYZE, or raise the statistics target for those columns.`,
        );
    }
    if (node.detail.some((line) => /external (merge|sort)|Disk:/i.test(line)) || node.extra['Sort Space Type'] === 'Disk')
      warnings.push(`${name} spilled to disk. Raising work_mem for this query may help.`);
    if (node.type === 'Nested Loop' && (node.children[1]?.loops ?? 0) > 10_000)
      warnings.push(`${name} repeats its inner side ${(node.children[1]?.loops ?? 0).toLocaleString('en')} times; a hash or merge join may be cheaper.`);
    node.children.forEach(walk);
  };
  walk(root);
  return warnings;
}
