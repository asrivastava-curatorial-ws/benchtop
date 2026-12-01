import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# name, priority (0 is the most urgent), duration µs, request times µs (space separated)
SysTick, 3, 20, 0 1000 2000
UART RX, 1, 15, 150 900 1700
Timer2, 2, 120, 100 1600
DMA done, 0, 10, 180 1680
EXTI button, 4, 300, 50`;

export interface Irq {
  name: string;
  priority: number;
  duration: number;
  requests: number[];
}

export function parseIrqs(text: string): Irq[] {
  const out: Irq[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [name, priority, duration, times] = line.split(/\s*,\s*/);
    const p = Number(priority);
    const d = Number(duration);
    if (!name || !Number.isFinite(p) || !(d > 0)) throw new Error(`Each line needs a name, a priority and a duration: “${line}”`);
    out.push({ name, priority: p, duration: d, requests: (times ?? '').split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite) });
  }
  return out;
}

export interface Slice {
  irq: number;
  start: number;
  end: number;
}

/**
 * Simulates nested interrupts: a pending request preempts the running handler only when
 * its preemption priority (the priority's group bits) is more urgent; otherwise it waits.
 */
export function simulate(irqs: readonly Irq[], groupShift: number): { slices: Slice[]; latency: Map<number, number[]> } {
  const events = irqs.flatMap((irq, i) => irq.requests.map((t) => ({ t, i }))).sort((a, b) => a.t - b.t);
  const preempt = (i: number) => (irqs[i] as Irq).priority >> groupShift;
  const pending: { i: number; t: number }[] = [];
  const stack: { i: number; remaining: number; arrived: number; started: number }[] = [];
  const slices: Slice[] = [];
  const latency = new Map<number, number[]>();
  let now = 0;
  let next = 0;
  const end = Math.max(0, ...events.map((e) => e.t)) + irqs.reduce((s, q) => s + q.duration * q.requests.length, 0) + 1;
  while (now < end && (next < events.length || pending.length || stack.length)) {
    while (next < events.length && (events[next] as { t: number }).t <= now) pending.push(events[next++] as { i: number; t: number });
    // Highest urgency pending: lowest priority number, then lowest index (as the NVIC does).
    pending.sort((a, b) => (irqs[a.i] as Irq).priority - (irqs[b.i] as Irq).priority || a.i - b.i);
    const top = stack[stack.length - 1];
    const candidate = pending[0];
    if (candidate && (!top || preempt(candidate.i) < preempt(top.i))) {
      pending.shift();
      stack.push({ i: candidate.i, remaining: (irqs[candidate.i] as Irq).duration, arrived: candidate.t, started: now });
      latency.set(candidate.i, [...(latency.get(candidate.i) ?? []), now - candidate.t]);
      continue;
    }
    const running = stack[stack.length - 1];
    const nextEvent = next < events.length ? (events[next] as { t: number }).t : Number.POSITIVE_INFINITY;
    if (!running) {
      now = nextEvent;
      continue;
    }
    const until = Math.min(now + running.remaining, nextEvent);
    if (until > now) slices.push({ irq: running.i, start: now, end: until });
    running.remaining -= until - now;
    now = until;
    if (running.remaining <= 1e-9) stack.pop();
  }
  return { slices, latency };
}

export default defineTextTool({
  input: { label: 'Interrupts', sample: SAMPLE, placeholder: SAMPLE },
  output: false,
  options: [
    { key: 'bits', label: 'Priority bits implemented', type: 'number', default: 4, min: 1, max: 8, step: 1, help: 'Cortex-M3/M4 parts usually have 3 or 4; Cortex-M0 has 2.' },
    { key: 'group', label: 'Preemption bits (the rest are sub-priority)', type: 'number', default: 4, min: 0, max: 8, step: 1 },
  ],
  run(input, o) {
    const irqs = parseIrqs(input);
    const warnings: string[] = [];
    const max = 2 ** o.bits - 1;
    for (const irq of irqs) if (irq.priority > max || irq.priority < 0) warnings.push(`${irq.name}: priority ${irq.priority} needs more than ${o.bits} bits (0–${max}).`);
    const group = Math.min(o.group, o.bits);
    const shift = o.bits - group;
    const { slices, latency } = simulate(irqs, shift);
    const fields: Field[] = irqs.map((irq, i) => {
      const l = latency.get(i) ?? [];
      return {
        label: `${irq.name} (preempt ${irq.priority >> shift}, sub ${irq.priority & ((1 << shift) - 1)})`,
        value: l.length ? `worst wait ${Math.max(...l)} µs, average ${(l.reduce((s, x) => s + x, 0) / l.length).toFixed(1)} µs` : 'never requested',
        mono: true,
        tone: l.length && Math.max(...l) > irq.duration * 5 ? 'warn' : undefined,
      };
    });
    const sameLevel = irqs.filter((a, i) => irqs.some((b, j) => j !== i && a.priority >> shift === b.priority >> shift));
    if (sameLevel.length) fields.push({ label: 'Cannot preempt each other', value: [...new Set(sameLevel.map((x) => x.name))].join(', ') });
    // Timeline.
    const tEnd = Math.max(1, ...slices.map((s) => s.end), ...irqs.flatMap((q) => q.requests));
    const width = 760;
    const s = (width - 150) / tEnd;
    const rowH = 26;
    const parts: string[] = [];
    irqs.forEach((irq, i) => {
      const y = 30 + i * rowH;
      parts.push(label(10, y + 14, `${irq.name} (${irq.priority})`, { size: 11 }));
      parts.push(`<line x1='140' y1='${y + 20}' x2='${width - 10}' y2='${y + 20}' stroke='#dfe5ea'/>`);
      for (const t of irq.requests) parts.push(`<path d='M${r2(140 + t * s)} ${y + 2}l-4 -6h8z' fill='#b3261e'/>`);
    });
    for (const slice of slices) {
      const y = 30 + slice.irq * rowH;
      parts.push(`<rect x='${r2(140 + slice.start * s)}' y='${y + 4}' width='${r2(Math.max(1, (slice.end - slice.start) * s))}' height='16' fill='#0072B2' fill-opacity='0.75'/>`);
    }
    parts.push(label(140, 30 + irqs.length * rowH + 16, `0 to ${tEnd} µs; red marks are requests, bars are the handler running`, { size: 10 }));
    return { fields, warnings, preview: { kind: 'svg', svg: figure(width, 50 + irqs.length * rowH, parts.join('')) } };
  },
});
