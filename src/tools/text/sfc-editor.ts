import { ToolError } from '../../lib/errors';
import { type GraphEdge, type GraphNode, graphSvg } from '../../lib/graph-svg';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# A tank: fill, heat while stirring, then drain (IEC 61131-3 SFC)
step Idle initial
  action N lampReady
step Fill
  action N valveIn
step Heat
  action N heater
step Stir
  action L 4 mixer
step Drain
  action N valveOut
  action P counter

transition Idle -> Fill when start AND NOT levelHigh
transition Fill -> Heat, Stir when levelHigh
transition Heat, Stir -> Drain when temp >= 60 AND Stir.T >= 4
transition Drain -> Idle when levelLow`;

const INPUTS = `0 start=1 levelLow=1
1 start=0 levelLow=0
3 levelHigh=1
4 temp=40
7 temp=65
9 levelHigh=0
11 levelLow=1`;

export interface Action {
  readonly qualifier: string;
  readonly time: number;
  readonly name: string;
}
export interface Step {
  readonly name: string;
  readonly initial: boolean;
  readonly actions: Action[];
}
export interface Transition {
  readonly from: string[];
  readonly to: string[];
  readonly condition: string;
  readonly line: number;
}

export function parseSfc(text: string): { steps: Step[]; transitions: Transition[] } {
  const steps: Step[] = [];
  const transitions: Transition[] = [];
  let current: Step | null = null;
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    let m = /^step\s+(\w+)(\s+initial)?$/i.exec(line);
    if (m?.[1]) {
      current = { name: m[1], initial: Boolean(m[2]), actions: [] };
      steps.push(current);
      return;
    }
    m = /^action\s+(N|S|R|P|L|D|SD|DS|SL)?\s*([\d.]+)?\s*(\w+)$/i.exec(line);
    if (m?.[3]) {
      if (!current) throw new ToolError(`Line ${index + 1}: an action must follow a step.`);
      (current as Step).actions.push({ qualifier: (m[1] ?? 'N').toUpperCase(), time: Number(m[2] ?? 0), name: m[3] });
      return;
    }
    m = /^transition\s+([\w,\s]+?)\s*->\s*([\w,\s]+?)\s+when\s+(.+)$/i.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      transitions.push({ from: m[1].split(/[\s,]+/).filter(Boolean), to: m[2].split(/[\s,]+/).filter(Boolean), condition: m[3].trim(), line: index + 1 });
      current = null;
      return;
    }
    throw new ToolError(`Line ${index + 1}: "${line}" is not a step, action or transition.`);
  });
  const names = new Set(steps.map((s) => s.name));
  for (const t of transitions) for (const s of [...t.from, ...t.to]) if (!names.has(s)) throw new ToolError(`Line ${t.line}: there is no step called ${s}.`);
  if (!steps.some((s) => s.initial) && steps[0]) (steps[0] as { initial: boolean }).initial = true;
  return { steps, transitions };
}

/** Evaluates a condition: AND, OR, NOT, comparisons, TRUE/FALSE, variables and Step.X / Step.T. */
export function condition(text: string, vars: Map<string, number>): boolean {
  const tokens = text.match(/\d+(?:\.\d+)?|[A-Za-z_][\w.]*|>=|<=|<>|!=|==|[()<>=!&|]/g) ?? [];
  let p = 0;
  const peek = (): string => (tokens[p] ?? '').toUpperCase();
  const value = (): number => {
    const t = tokens[p++] ?? '';
    if (t === '(') {
      const v = or();
      p++;
      return v;
    }
    if (/^NOT$/i.test(t) || t === '!') return value() ? 0 : 1;
    if (/^TRUE$/i.test(t)) return 1;
    if (/^FALSE$/i.test(t)) return 0;
    if (/^\d/.test(t)) return Number(t);
    return vars.get(t) ?? 0;
  };
  const compare = (): number => {
    const a = value();
    const op = tokens[p];
    if (op && ['>', '<', '>=', '<=', '=', '==', '<>', '!='].includes(op)) {
      p++;
      const b = value();
      return Number(op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : op === '<=' ? a <= b : op === '<>' || op === '!=' ? a !== b : a === b);
    }
    return a;
  };
  const and = (): number => {
    let v = compare();
    while (peek() === 'AND' || peek() === '&') {
      p++;
      const r = compare();
      v = v && r ? 1 : 0;
    }
    return v;
  };
  function or(): number {
    let v = and();
    while (peek() === 'OR' || peek() === '|') {
      p++;
      const r = and();
      v = v || r ? 1 : 0;
    }
    return v;
  }
  return Boolean(or());
}

export interface Snapshot {
  readonly t: number;
  readonly active: string[];
  readonly outputs: string[];
}

/** Scans the chart every `dt` seconds with inputs changing at the listed times. */
export function simulateSfc(chart: ReturnType<typeof parseSfc>, schedule: [number, string, number][], until: number, dt = 0.1): Snapshot[] {
  const active = new Map<string, number>(chart.steps.filter((s) => s.initial).map((s) => [s.name, 0]));
  const vars = new Map<string, number>();
  const stored = new Set<string>();
  const pulsed = new Set<string>();
  const snapshots: Snapshot[] = [];
  let last = '';
  for (let k = 0; k * dt <= until + 1e-9; k++) {
    const t = k * dt;
    for (const [at, name, v] of schedule) if (Math.abs(at - t) < dt / 2) vars.set(name, v);
    for (const s of chart.steps) {
      vars.set(`${s.name}.X`, active.has(s.name) ? 1 : 0);
      vars.set(`${s.name}.T`, active.has(s.name) ? t - (active.get(s.name) ?? t) : 0);
    }
    // Fire every enabled transition whose condition holds (all at once, as IEC 61131-3 requires).
    const fire = chart.transitions.filter((tr) => tr.from.every((s) => active.has(s)) && condition(tr.condition, vars));
    for (const tr of fire) for (const s of tr.from) active.delete(s);
    for (const tr of fire)
      for (const s of tr.to) {
        active.set(s, t);
        for (const a of chart.steps.find((x) => x.name === s)?.actions ?? []) if (a.qualifier === 'P') pulsed.delete(`${s}.${a.name}`);
      }
    const outputs = new Set<string>();
    for (const [name, since] of active) {
      const step = chart.steps.find((s) => s.name === name);
      for (const a of step?.actions ?? []) {
        const age = t - since;
        if (a.qualifier === 'S') stored.add(a.name);
        else if (a.qualifier === 'R') stored.delete(a.name);
        else if (a.qualifier === 'N' || (a.qualifier === 'L' && age < a.time) || (a.qualifier === 'D' && age >= a.time)) outputs.add(a.name);
        else if (a.qualifier === 'P' && !pulsed.has(`${name}.${a.name}`)) {
          outputs.add(a.name);
          pulsed.add(`${name}.${a.name}`);
        }
      }
    }
    for (const s of stored) outputs.add(s);
    const key = `${[...active.keys()].sort().join(',')}|${[...outputs].sort().join(',')}`;
    if (key !== last) {
      snapshots.push({ t: Math.round(t * 1000) / 1000, active: [...active.keys()], outputs: [...outputs] });
      last = key;
    }
  }
  return snapshots;
}

export function toStructuredText(chart: ReturnType<typeof parseSfc>): string {
  const outputs = [...new Set(chart.steps.flatMap((s) => s.actions.map((a) => a.name)))];
  const lines = [
    '(* Generated by Benchtop from a sequential function chart: one BOOL per step. *)',
    'VAR',
    ...chart.steps.map((s) => `  ${s.name}_X : BOOL := ${s.initial ? 'TRUE' : 'FALSE'};`),
    ...chart.steps.map((s) => `  ${s.name}_T : TON;`),
    ...outputs.map((o) => `  ${o} : BOOL;`),
    'END_VAR',
    '',
    '(* Transitions *)',
  ];
  chart.transitions.forEach((tr, i) => {
    const cond = tr.condition
      .replace(/(\w+)\.X\b/g, '$1_X')
      .replace(/(\w+)\.T\s*(>=|>|<=|<)\s*([\d.]+)/g, (_, s: string, op: string, v: string) => `${s}_T.ET ${op} T#${v}S`)
      .replace(/\b(?<![<>])=(?!=)/g, '=');
    lines.push(`IF ${tr.from.map((s) => `${s}_X`).join(' AND ')} AND (${cond}) THEN (* T${i + 1} *)`, ...tr.from.map((s) => `  ${s}_X := FALSE;`), ...tr.to.map((s) => `  ${s}_X := TRUE;`), 'END_IF;');
  });
  lines.push('', '(* Step timers and actions *)');
  for (const s of chart.steps) lines.push(`${s.name}_T(IN := ${s.name}_X, PT := T#1H);`);
  for (const o of outputs) {
    const terms = chart.steps.flatMap((s) =>
      s.actions
        .filter((a) => a.name === o)
        .map((a) => (a.qualifier === 'L' ? `(${s.name}_X AND ${s.name}_T.ET < T#${a.time}S)` : a.qualifier === 'D' ? `(${s.name}_X AND ${s.name}_T.ET >= T#${a.time}S)` : `${s.name}_X`)),
    );
    lines.push(`${o} := ${terms.join(' OR ')};`);
  }
  return `${lines.join('\n')}\n`;
}

export default defineTextTool({
  input: { label: 'Chart: steps, actions and transitions', sample: SAMPLE },
  input2: { label: 'Input changes: time (s) then name=value pairs', sample: INPUTS },
  output: { label: 'Simulation' },
  options: [
    { key: 'until', label: 'Simulate for', type: 'number', default: 14, min: 0.1, max: 3600, step: 1, unit: 's' },
    {
      key: 'output',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'sim', label: 'Timeline' },
        { value: 'st', label: 'Structured Text' },
      ],
      default: 'sim',
    },
  ],
  run(input, o, ctx) {
    const chart = parseSfc(input);
    const schedule: [number, string, number][] = [];
    for (const line of ctx.input2.split('\n')) {
      const m = /^\s*([\d.]+)\s+(.+)$/.exec(line.replace(/#.*$/, ''));
      if (!m?.[1] || !m[2]) continue;
      for (const pair of m[2].split(/[\s,;]+/).filter(Boolean)) {
        const [name, value] = pair.split('=');
        if (name) schedule.push([Number(m[1]), name, Number(value ?? 1)]);
      }
    }
    const snaps = simulateSfc(chart, schedule, o.until);
    const warnings: string[] = [];
    const reached = new Set(snaps.flatMap((s) => s.active));
    for (const s of chart.steps) if (!reached.has(s.name)) warnings.push(`Step ${s.name} never became active in this simulation.`);
    for (const s of chart.steps) if (!chart.transitions.some((t) => t.from.includes(s.name))) warnings.push(`Step ${s.name} has no transition out of it.`);
    const nodes: GraphNode[] = [
      ...chart.steps.map((s): GraphNode => {
        const sub = s.actions.map((a) => `${a.qualifier}${a.time ? ` ${a.time}s` : ''} ${a.name}`).join(', ');
        return { id: `S:${s.name}`, label: s.name, ...(sub ? { sub } : {}), double: s.initial, shape: 'box', group: 0 };
      }),
      ...chart.transitions.map((t, i): GraphNode => ({ id: `T:${i}`, label: t.condition, shape: 'diamond', group: 1 })),
    ];
    const edges: GraphEdge[] = chart.transitions.flatMap((t, i) => [...t.from.map((s) => ({ from: `S:${s}`, to: `T:${i}` })), ...t.to.map((s) => ({ from: `T:${i}`, to: `S:${s}` }))]);
    const fields: Field[] = [
      { label: 'Steps', value: String(chart.steps.length) },
      { label: 'Transitions', value: String(chart.transitions.length) },
      { label: 'Active at the end', value: snaps[snaps.length - 1]?.active.join(', ') ?? '—' },
    ];
    const output =
      o.output === 'st'
        ? toStructuredText(chart)
        : ['time s   active steps            outputs', ...snaps.map((s) => `${s.t.toFixed(1).padStart(6)}   ${s.active.join(', ').padEnd(22)}  ${s.outputs.join(', ') || '—'}`)].join('\n');
    return { output, fields, warnings, preview: { kind: 'svg', svg: graphSvg(nodes, edges, { title: 'Sequential function chart', legend: ['step', 'transition'] }) } };
  },
});
