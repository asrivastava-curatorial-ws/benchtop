import { fmt, normal, rng } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export interface Stage {
  name: string;
  length: number;
  speed: number;
  process: number;
  spread: number;
}

interface Item {
  id: number;
  pos: number;
  born: number;
}

/** Time-stepped simulation of conveyors feeding single-machine stations, with accumulation and blocking. */
export function simulateLine(stages: readonly Stage[], arrivalsPerMin: number, randomArrivals: boolean, pitch: number, minutes: number, seed: number) {
  const random = rng(seed);
  const dt = 0.1;
  const steps = Math.round((minutes * 60) / dt);
  const belts: Item[][] = stages.map(() => []);
  const station = stages.map(() => ({ item: null as Item | null, left: 0, busy: 0, blocked: 0 }));
  let nextArrival = 0;
  let nextId = 0;
  let done = 0;
  let lost = 0;
  let totalTime = 0;
  const queueTrace: [number, number][][] = stages.map(() => []);
  const gap = 60 / Math.max(arrivalsPerMin, 1e-9);
  for (let k = 0; k < steps; k++) {
    const now = k * dt;
    // Stations finish, then hand over to the next belt if its entrance is clear.
    for (let s = stages.length - 1; s >= 0; s--) {
      const st = station[s] as { item: Item | null; left: number; busy: number; blocked: number };
      if (st.item) {
        if (st.left > 0) {
          st.left -= dt;
          st.busy += dt;
        } else if (s === stages.length - 1) {
          done++;
          totalTime += now - st.item.born;
          st.item = null;
        } else {
          const next = belts[s + 1] as Item[];
          if (!next.length || (next[next.length - 1] as Item).pos >= pitch) {
            next.push({ ...st.item, pos: 0 });
            st.item = null;
          } else st.blocked += dt;
        }
      }
      // Take the item waiting at the end of the belt.
      const belt = belts[s] as Item[];
      const first = belt[0];
      if (!st.item && first && first.pos >= (stages[s] as Stage).length - 1e-9) {
        belt.shift();
        st.item = first;
        st.left = Math.max(0.1, normal(random, (stages[s] as Stage).process, (stages[s] as Stage).spread));
      }
    }
    // Belts move; an item stops behind the one ahead or at the end of the belt.
    stages.forEach((stage, s) => {
      const belt = belts[s] as Item[];
      belt.forEach((item, i) => {
        const limit = i === 0 ? stage.length : (belt[i - 1] as Item).pos - pitch;
        item.pos = Math.min(limit, item.pos + stage.speed * dt);
      });
      if (k % 10 === 0) (queueTrace[s] as [number, number][]).push([now / 60, belt.length]);
    });
    // Arrivals onto the first belt.
    if (now >= nextArrival) {
      const belt = belts[0] as Item[];
      if (!belt.length || (belt[belt.length - 1] as Item).pos >= pitch) belt.push({ id: nextId++, pos: 0, born: now });
      else lost++;
      nextArrival = now + (randomArrivals ? -Math.log(Math.max(1e-12, random())) * gap : gap);
    }
  }
  const seconds = minutes * 60;
  return {
    done,
    lost,
    throughput: (done / seconds) * 3600,
    cycle: done ? totalTime / done : Number.NaN,
    utilisation: station.map((st) => st.busy / seconds),
    blocked: station.map((st) => st.blocked / seconds),
    wip: belts.reduce((s, b) => s + b.length, 0) + station.filter((st) => st.item).length,
    queueTrace,
  };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'stages',
      label: 'Conveyors, each ending at a station',
      type: 'list',
      item: [
        { key: 'name', label: 'Station', type: 'text', default: 'Station' },
        { key: 'length', label: 'Conveyor length', type: 'number', default: 6, min: 0.1, step: 0.5, unit: 'm' },
        { key: 'speed', label: 'Conveyor speed', type: 'number', default: 0.3, min: 0.01, step: 0.05, unit: 'm/s' },
        { key: 'process', label: 'Processing time', type: 'number', default: 12, min: 0.1, step: 1, unit: 's' },
        { key: 'spread', label: 'Spread (σ)', type: 'number', default: 2, min: 0, step: 0.5, unit: 's' },
      ],
      default: [
        { name: 'Labelling', length: 6, speed: 0.3, process: 10, spread: 1 },
        { name: 'Inspection', length: 4, speed: 0.3, process: 13, spread: 3 },
        { name: 'Packing', length: 8, speed: 0.25, process: 11, spread: 2 },
      ],
      min: 1,
      max: 8,
      itemLabel: 'Stage',
    },
    { key: 'rate', label: 'Items arriving', type: 'number', default: 4.5, min: 0.01, step: 0.5, unit: 'per minute' },
    { key: 'random', label: 'Random (Poisson) arrivals', type: 'toggle', default: true },
    { key: 'pitch', label: 'Item spacing on a belt', type: 'number', default: 0.6, min: 0.05, step: 0.05, unit: 'm' },
    { key: 'minutes', label: 'Simulate for', type: 'number', default: 60, min: 1, max: 600, step: 10, unit: 'min' },
    { key: 'seed', label: 'Random seed', type: 'number', default: 1, min: 0, step: 1 },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const stages: Stage[] = o.stages.map((s) => ({
      name: String(s.name || 'Station'),
      length: Number(s.length) || 1,
      speed: Number(s.speed) || 0.1,
      process: Number(s.process) || 1,
      spread: Number(s.spread) || 0,
    }));
    const r = simulateLine(stages, o.rate, o.random, o.pitch, o.minutes, o.seed);
    const bottleneck = stages.reduce((best, s, i) => (s.process > (stages[best] as Stage).process ? i : best), 0);
    const fields: Field[] = [
      { label: 'Throughput', value: `${fmt(r.throughput, 4)} items per hour (offered ${fmt(o.rate * 60, 4)})`, mono: true, tone: r.throughput < o.rate * 60 * 0.95 ? 'warn' : 'ok' },
      { label: 'Average time through the line', value: `${fmt(r.cycle, 4)} s`, mono: true },
      { label: 'Items refused at the infeed', value: String(r.lost), mono: true, tone: r.lost ? 'bad' : 'ok' },
      { label: 'Work in progress at the end', value: String(r.wip), mono: true },
      ...stages.map((s, i) => ({
        label: `${s.name}`,
        value: `busy ${fmt((r.utilisation[i] as number) * 100, 3)} %, blocked ${fmt((r.blocked[i] as number) * 100, 3)} %`,
        mono: true,
        tone: (r.utilisation[i] as number) > 0.95 ? ('bad' as const) : (r.utilisation[i] as number) > 0.85 ? ('warn' as const) : undefined,
      })),
      { label: 'Bottleneck (longest process)', value: `${(stages[bottleneck] as Stage).name}: capacity ${fmt(3600 / (stages[bottleneck] as Stage).process, 4)} items per hour`, mono: true },
    ];
    const svg = xyPlot(
      r.queueTrace.map((points, i) => ({ name: `${(stages[i] as Stage).name} belt`, points })),
      { title: 'Items on each belt', xLabel: 'Time (min)', yLabel: 'Items', includeZero: true },
    );
    return { fields, preview: { kind: 'svg', svg } };
  },
});
