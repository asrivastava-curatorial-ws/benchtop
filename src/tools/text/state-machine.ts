import { ToolError } from '../../lib/errors';
import { type GraphEdge, type GraphNode, graphSvg } from '../../lib/graph-svg';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Exhibit kiosk
machine Kiosk
initial idle
final off

idle -- TOUCH --> menu / startTimer
menu -- SELECT [hasVideo] --> playing / loadVideo
menu -- SELECT --> info
menu -- TIMEOUT --> idle
playing -- END --> menu
info -- BACK --> menu
* -- SHUTDOWN --> off

idle: entry dimScreen
playing: entry playVideo, exit stopVideo`;

export interface Transition {
  readonly from: string;
  readonly event: string;
  readonly to: string;
  readonly guard?: string;
  readonly actions: string[];
  readonly line: number;
}

export interface Machine {
  readonly name: string;
  readonly initial: string;
  readonly finals: Set<string>;
  readonly states: string[];
  readonly transitions: Transition[];
  readonly entry: Map<string, string[]>;
  readonly exit: Map<string, string[]>;
}

export function parseMachine(text: string): Machine {
  let name = 'Machine';
  let initial = '';
  const finals = new Set<string>();
  const states: string[] = [];
  const transitions: Transition[] = [];
  const entry = new Map<string, string[]>();
  const exit = new Map<string, string[]>();
  const note = (s: string): void => {
    if (s !== '*' && !states.includes(s)) states.push(s);
  };
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    let m = /^machine\s+(\w+)$/i.exec(line);
    if (m?.[1]) {
      name = m[1];
      return;
    }
    m = /^(initial|start)\s+(\w+)$/i.exec(line);
    if (m?.[2]) {
      initial = m[2];
      note(initial);
      return;
    }
    m = /^final\s+(.+)$/i.exec(line);
    if (m?.[1]) {
      for (const s of m[1].split(/[\s,]+/).filter(Boolean)) {
        finals.add(s);
        note(s);
      }
      return;
    }
    m = /^(\*|\w+)\s*--\s*(\w+)\s*(?:\[([^\]]+)\])?\s*-->\s*(\w+)\s*(?:\/\s*(.+))?$/.exec(line);
    if (m?.[1] && m[2] && m[4]) {
      note(m[1]);
      note(m[4]);
      transitions.push({
        from: m[1],
        event: m[2],
        to: m[4],
        ...(m[3] ? { guard: m[3].trim() } : {}),
        actions: (m[5] ?? '')
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean),
        line: index + 1,
      });
      return;
    }
    m = /^(\w+)\s*:\s*(.+)$/.exec(line);
    if (m?.[1] && m[2]) {
      note(m[1]);
      for (const part of m[2].split(/,(?=\s*(?:entry|exit)\b)/)) {
        const a = /^\s*(entry|exit)\s+(.+)$/.exec(part);
        if (!a?.[1] || !a[2]) throw new ToolError(`Line ${index + 1}: write "state: entry action, exit action".`);
        (a[1] === 'entry' ? entry : exit).set(m[1], [...((a[1] === 'entry' ? entry : exit).get(m[1]) ?? []), ...a[2].split(/\s*,\s*/).filter(Boolean)]);
      }
      return;
    }
    throw new ToolError(`Line ${index + 1}: "${line}" is not a transition ("a -- EVENT --> b"), "initial", "final" or "state: entry …".`);
  });
  if (!initial) initial = states[0] ?? '';
  if (!initial) throw new ToolError('The machine has no states.');
  return { name, initial, finals, states, transitions, entry, exit };
}

/** Transitions out of a state, with "*" (any state) transitions last. */
export const outgoing = (m: Machine, state: string): Transition[] => [...m.transitions.filter((t) => t.from === state), ...m.transitions.filter((t) => t.from === '*' && t.to !== state)];

export function simulate(m: Machine, events: string[], guards: Set<string>): { log: string[]; state: string } {
  let state = m.initial;
  const log = [`start in ${state}${m.entry.get(state)?.length ? `  (entry: ${m.entry.get(state)?.join(', ')})` : ''}`];
  for (const event of events) {
    if (m.finals.has(state)) {
      log.push(`${event}: ignored, ${state} is final`);
      continue;
    }
    const t = outgoing(m, state).find((x) => x.event === event && (!x.guard || guards.has(x.guard)));
    if (!t) {
      log.push(`${event}: no transition from ${state}`);
      continue;
    }
    const actions = [...(m.exit.get(state) ?? []).map((a) => `exit ${a}`), ...t.actions, ...(m.entry.get(t.to) ?? []).map((a) => `entry ${a}`)];
    log.push(`${event}${t.guard ? ` [${t.guard}]` : ''}: ${state} → ${t.to}${actions.length ? `  (${actions.join(', ')})` : ''}`);
    state = t.to;
  }
  return { log, state };
}

export function check(m: Machine): string[] {
  const problems: string[] = [];
  const reach = new Set([m.initial]);
  const queue = [m.initial];
  while (queue.length) {
    const s = queue.shift() ?? '';
    for (const t of outgoing(m, s))
      if (!reach.has(t.to)) {
        reach.add(t.to);
        queue.push(t.to);
      }
  }
  for (const s of m.states) {
    if (!reach.has(s)) problems.push(`${s} can never be reached from ${m.initial}.`);
    if (!m.finals.has(s) && outgoing(m, s).length === 0) problems.push(`${s} has no way out and is not final.`);
    const byEvent = new Map<string, Transition[]>();
    for (const t of m.transitions.filter((x) => x.from === s)) byEvent.set(t.event, [...(byEvent.get(t.event) ?? []), t]);
    for (const [event, list] of byEvent) if (list.filter((t) => !t.guard).length > 1) problems.push(`${s} has ${list.length} unguarded ${event} transitions; only the first will ever fire.`);
  }
  return problems;
}

export function toXState(m: Machine): string {
  const states: Record<string, unknown> = {};
  for (const s of m.states) {
    const on: Record<string, unknown[]> = {};
    for (const t of outgoing(m, s)) on[t.event] = [...(on[t.event] ?? []), { target: t.to, ...(t.guard ? { guard: t.guard } : {}), ...(t.actions.length ? { actions: t.actions } : {}) }];
    states[s] = {
      ...(m.finals.has(s) ? { type: 'final' } : {}),
      ...(m.entry.get(s)?.length ? { entry: m.entry.get(s) } : {}),
      ...(m.exit.get(s)?.length ? { exit: m.exit.get(s) } : {}),
      ...(Object.keys(on).length && !m.finals.has(s) ? { on: Object.fromEntries(Object.entries(on).map(([k, v]) => [k, v.length === 1 ? v[0] : v])) } : {}),
    };
  }
  return `import { createMachine } from 'xstate';\n\nexport const ${m.name.charAt(0).toLowerCase()}${m.name.slice(1)}Machine = createMachine(${JSON.stringify({ id: m.name, initial: m.initial, states }, null, 2)});\n`;
}

export function toC(m: Machine): string {
  const up = (s: string): string => s.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
  const events = [...new Set(m.transitions.map((t) => t.event))];
  const actions = [...new Set([...m.transitions.flatMap((t) => t.actions), ...[...m.entry.values()].flat(), ...[...m.exit.values()].flat()])];
  const guards = [...new Set(m.transitions.map((t) => t.guard).filter((g): g is string => Boolean(g)))];
  const lines = [
    `/* ${m.name} state machine, generated by Benchtop. Works in C, C++ and Arduino sketches. */`,
    `typedef enum { ${m.states.map((s) => `ST_${up(s)}`).join(', ')} } ${m.name}State;`,
    `typedef enum { ${events.map((e) => `EV_${up(e)}`).join(', ')} } ${m.name}Event;`,
    '',
    '/* Provide these in your program. */',
    ...actions.map((a) => `void ${a}(void);`),
    ...guards.map((g) => `int ${g}(void);`),
    '',
    `static ${m.name}State state = ST_${up(m.initial)};`,
    '',
    `void ${m.name.toLowerCase()}_dispatch(${m.name}Event event) {`,
    '  switch (state) {',
  ];
  for (const s of m.states) {
    lines.push(`  case ST_${up(s)}:`);
    const byEvent = new Map<string, Transition[]>();
    for (const t of m.finals.has(s) ? [] : outgoing(m, s)) byEvent.set(t.event, [...(byEvent.get(t.event) ?? []), t]);
    if (byEvent.size) {
      lines.push('    switch (event) {');
      for (const [event, list] of byEvent) {
        lines.push(`    case EV_${up(event)}:`);
        list.forEach((t, i) => {
          const cond = t.guard ? `${i ? '} else ' : ''}if (${t.guard}()) {` : i ? '} else {' : '{';
          lines.push(
            `      ${cond}`,
            ...(m.exit.get(s) ?? []).map((a) => `        ${a}();`),
            ...t.actions.map((a) => `        ${a}();`),
            `        state = ST_${up(t.to)};`,
            ...(m.entry.get(t.to) ?? []).map((a) => `        ${a}();`),
          );
          if (i === list.length - 1) lines.push('      }');
        });
        lines.push('      break;');
      }
      lines.push('    default:', '      break;', '    }');
    }
    lines.push('    break;');
  }
  lines.push('  }', '}');
  return `${lines.join('\n')}\n`;
}

export function toMermaid(m: Machine): string {
  return `stateDiagram-v2\n  [*] --> ${m.initial}\n${m.states
    .flatMap((s) =>
      outgoing(m, s)
        .filter(() => !m.finals.has(s))
        .map((t) => `  ${s} --> ${t.to}: ${t.event}${t.guard ? ` [${t.guard}]` : ''}`),
    )
    .join('\n')}\n${[...m.finals].map((f) => `  ${f} --> [*]`).join('\n')}\n`;
}

export default defineTextTool({
  input: { label: 'State machine', sample: SAMPLE },
  output: { label: 'Result' },
  options: [
    { key: 'events', label: 'Events to simulate', type: 'text', default: 'TOUCH SELECT END TIMEOUT SHUTDOWN', mono: true, wide: true },
    { key: 'guards', label: 'Guards that are true', type: 'text', default: 'hasVideo', mono: true },
    {
      key: 'output',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'sim', label: 'Simulation' },
        { value: 'c', label: 'C / Arduino' },
        { value: 'xstate', label: 'XState' },
        { value: 'mermaid', label: 'Mermaid' },
      ],
      default: 'sim',
    },
  ],
  run(input, o) {
    const m = parseMachine(input);
    const problems = check(m);
    const sim = simulate(m, o.events.split(/[\s,]+/).filter(Boolean), new Set(o.guards.split(/[\s,]+/).filter(Boolean)));
    const nodes: GraphNode[] = m.states.map((s) => ({
      id: s,
      label: s,
      shape: 'round',
      double: m.finals.has(s),
      entry: s === m.initial,
      highlight: s === sim.state,
      group: m.finals.has(s) ? 3 : 0,
      ...(m.entry.get(s)?.length ? { sub: `entry ${m.entry.get(s)?.join(', ')}` } : {}),
    }));
    const edges: GraphEdge[] = m.states.flatMap((s) =>
      (m.finals.has(s) ? [] : outgoing(m, s)).map((t) => ({ from: s, to: t.to, label: `${t.event}${t.guard ? ` [${t.guard}]` : ''}`, dashed: t.from === '*' })),
    );
    const fields: Field[] = [
      { label: 'States', value: String(m.states.length) },
      { label: 'Transitions', value: String(m.transitions.length) },
      { label: 'Events', value: [...new Set(m.transitions.map((t) => t.event))].join(', ') },
      { label: 'After the simulation', value: sim.state },
    ];
    const output = o.output === 'c' ? toC(m) : o.output === 'xstate' ? toXState(m) : o.output === 'mermaid' ? toMermaid(m) : sim.log.join('\n');
    return {
      output,
      fields,
      warnings: problems,
      preview: { kind: 'svg', svg: graphSvg(nodes, edges, { title: `${m.name} (the red outline is the state after the simulation)`, direction: 'right' }) },
    };
  },
});
