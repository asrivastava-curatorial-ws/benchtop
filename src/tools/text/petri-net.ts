import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Producer and consumer with a buffer of 2.
place ready 1
place produced 0
place buffer 0
place free 2
place consumed 0
place idle 1
transition produce: ready -> produced
transition deposit: produced, free -> buffer, ready
transition take: buffer, idle -> consumed, free
transition consume: consumed -> idle`;

export interface Net {
  places: string[];
  initial: number[];
  transitions: { name: string; input: Map<number, number>; output: Map<number, number> }[];
}

export function parseNet(text: string): Net {
  const places: string[] = [];
  const initial: number[] = [];
  const pending: { name: string; inputs: string[]; outputs: string[] }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const place = /^place\s+(\S+)(?:\s+(\d+))?$/.exec(line);
    if (place) {
      places.push(place[1] as string);
      initial.push(Number(place[2] ?? 0));
      continue;
    }
    const t = /^transition\s+([^:]+):\s*(.*?)\s*->\s*(.*)$/.exec(line);
    if (t) {
      pending.push({
        name: (t[1] as string).trim(),
        inputs: (t[2] as string)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        outputs: (t[3] as string)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      continue;
    }
    throw new Error(`Lines are “place NAME TOKENS” or “transition NAME: in, in -> out, out” (“2*p” for weight 2): “${line}”`);
  }
  const arcs = (list: string[]) => {
    const map = new Map<number, number>();
    for (const item of list) {
      const m = /^(?:(\d+)\s*\*\s*)?(\S+)$/.exec(item);
      const index = places.indexOf((m?.[2] ?? '') as string);
      if (index < 0) throw new Error(`Unknown place “${item}”.`);
      map.set(index, (map.get(index) ?? 0) + Number(m?.[1] ?? 1));
    }
    return map;
  };
  return { places, initial, transitions: pending.map((p) => ({ name: p.name, input: arcs(p.inputs), output: arcs(p.outputs) })) };
}

export const enabled = (net: Net, marking: readonly number[]) => net.transitions.map((t) => [...t.input].every(([p, w]) => (marking[p] as number) >= w));

export function fire(net: Net, marking: readonly number[], index: number): number[] {
  const t = net.transitions[index];
  if (!t) return [...marking];
  const next = [...marking];
  for (const [p, w] of t.input) next[p] = (next[p] as number) - w;
  for (const [p, w] of t.output) next[p] = (next[p] as number) + w;
  return next;
}

/** Explores reachable markings (breadth first, up to a limit). */
export function reachability(net: Net, limit = 2000) {
  const key = (m: readonly number[]) => m.join(',');
  const seen = new Map<string, number[]>([[key(net.initial), [...net.initial]]]);
  const edges: [string, string, number][] = [];
  const queue = [[...net.initial]];
  const deadlocks: number[][] = [];
  let unbounded = false;
  while (queue.length && seen.size < limit) {
    const m = queue.shift() as number[];
    const on = enabled(net, m);
    if (!on.some(Boolean)) deadlocks.push(m);
    on.forEach((ok, i) => {
      if (!ok) return;
      const next = fire(net, m, i);
      if (next.some((v) => v > 1000)) unbounded = true;
      const k = key(next);
      edges.push([key(m), k, i]);
      if (!seen.has(k)) {
        seen.set(k, next);
        queue.push(next);
      }
    });
  }
  const bound = net.places.map((_, p) => Math.max(...[...seen.values()].map((m) => m[p] as number)));
  return { states: seen.size, edges, deadlocks, complete: queue.length === 0, bound, unbounded: unbounded || queue.length > 0 };
}

export default defineTextTool({
  input: { label: 'Net', sample: SAMPLE, placeholder: SAMPLE },
  output: { label: 'Firing sequence' },
  options: [{ key: 'sequence', label: 'Fire these transitions in order', type: 'text', default: 'produce, deposit, produce, deposit, take', placeholder: 'names separated by commas' }],
  run(input, o) {
    const net = parseNet(input);
    if (!net.places.length) throw new Error('Add at least one place.');
    let marking = [...net.initial];
    const log = [`start: ${net.places.map((p, i) => `${p}=${marking[i]}`).join(' ')}`];
    const warnings: string[] = [];
    for (const name of o.sequence
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const index = net.transitions.findIndex((t) => t.name === name);
      if (index < 0) {
        warnings.push(`There is no transition called “${name}”.`);
        break;
      }
      if (!enabled(net, marking)[index]) {
        warnings.push(`“${name}” is not enabled after ${log.length - 1} firings; the sequence stops there.`);
        break;
      }
      marking = fire(net, marking, index);
      log.push(`${name}: ${net.places.map((p, i) => `${p}=${marking[i]}`).join(' ')}`);
    }
    const r = reachability(net);
    const fields: Field[] = [
      { label: 'Reachable markings', value: `${r.states}${r.complete ? '' : ' (stopped exploring; the net may be unbounded)'}`, mono: true },
      {
        label: 'Bounded',
        value: r.unbounded ? 'no (tokens grow without limit)' : `yes; most tokens per place: ${net.places.map((p, i) => `${p} ${r.bound[i]}`).join(', ')}`,
        tone: r.unbounded ? 'warn' : 'ok',
      },
      {
        label: 'Deadlocks',
        value: r.deadlocks.length
          ? r.deadlocks
              .slice(0, 5)
              .map((m) => m.join(','))
              .join('; ')
          : 'none (some transition can always fire)',
        mono: true,
        tone: r.deadlocks.length ? 'bad' : 'ok',
      },
      {
        label: 'Enabled now',
        value:
          net.transitions
            .filter((_, i) => enabled(net, marking)[i])
            .map((t) => t.name)
            .join(', ') || 'nothing',
        mono: true,
      },
    ];
    const dead = net.transitions.filter((_, i) => !r.edges.some((e) => e[2] === i));
    if (dead.length && r.complete) fields.push({ label: 'Never fire', value: dead.map((t) => t.name).join(', '), tone: 'warn' });
    // Drawing: places on a circle, transitions between them.
    const cx = 300;
    const cy = 230;
    const R = 170;
    const pos = net.places.map(
      (_, i) => [cx + R * Math.cos((2 * Math.PI * i) / net.places.length - Math.PI / 2), cy + R * Math.sin((2 * Math.PI * i) / net.places.length - Math.PI / 2)] as [number, number],
    );
    const parts: string[] = [];
    net.transitions.forEach((t, i) => {
      const ends = [...t.input.keys(), ...t.output.keys()].map((p) => pos[p] as [number, number]);
      const tx = ends.reduce((s, p) => s + p[0], 0) / Math.max(1, ends.length) + (i % 2 ? 12 : -12);
      const ty = ends.reduce((s, p) => s + p[1], 0) / Math.max(1, ends.length) + (i % 3) * 8;
      const on = enabled(net, marking)[i];
      for (const [p, w] of t.input)
        parts.push(
          `<line x1='${r2((pos[p] as [number, number])[0])}' y1='${r2((pos[p] as [number, number])[1])}' x2='${r2(tx)}' y2='${r2(ty)}' stroke='#8d99a3' marker-end='url(#a)'/>${w > 1 ? label(((pos[p] as [number, number])[0] + tx) / 2, ((pos[p] as [number, number])[1] + ty) / 2, String(w), { size: 10 }) : ''}`,
        );
      for (const [p, w] of t.output)
        parts.push(
          `<line x1='${r2(tx)}' y1='${r2(ty)}' x2='${r2((pos[p] as [number, number])[0])}' y2='${r2((pos[p] as [number, number])[1])}' stroke='#5f6b75' marker-end='url(#a)'/>${w > 1 ? label(((pos[p] as [number, number])[0] + tx) / 2, ((pos[p] as [number, number])[1] + ty) / 2, String(w), { size: 10 }) : ''}`,
        );
      parts.push(
        `<rect x='${r2(tx - 5)}' y='${r2(ty - 14)}' width='10' height='28' fill='${on ? '#009E73' : '#19222a'}'/>`,
        label(tx + 8, ty - 16, t.name, { size: 10, color: on ? '#009E73' : '#19222a' }),
      );
    });
    net.places.forEach((p, i) => {
      const [x, y] = pos[i] as [number, number];
      parts.push(
        `<circle cx='${r2(x)}' cy='${r2(y)}' r='20' fill='#fff' stroke='#19222a' stroke-width='1.5'/>`,
        label(x, y + 5, String(marking[i]), { anchor: 'middle', size: 13, weight: 600 }),
        label(x, y + 36, p, { anchor: 'middle', size: 11 }),
      );
    });
    const defs = "<defs><marker id='a' viewBox='0 0 10 10' refX='22' refY='5' markerWidth='7' markerHeight='7' orient='auto'><path d='M0 0L10 5L0 10z' fill='#5f6b75'/></marker></defs>";
    return { fields, warnings, output: log.join('\n'), preview: { kind: 'svg', svg: figure(600, 460, defs + parts.join(''), 'Marking after the sequence (green transitions can fire)') } };
  },
});
