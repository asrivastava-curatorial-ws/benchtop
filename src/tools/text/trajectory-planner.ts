import { fmt, numberRows } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# time s, then one value per axis or joint (waypoints)
0,    0,    0,   90
1.5,  45,  30,   60
3,    90,  10,   45
4,    60, -20,   30
5.5,   0,   0,   90`;

/** Quintic segment from (p0, v0, a0) to (p1, v1, a1) over T. */
export function quintic(p0: number, v0: number, a0: number, p1: number, v1: number, a1: number, T: number): number[] {
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  const T5 = T4 * T;
  const c3 = (20 * (p1 - p0) - (8 * v1 + 12 * v0) * T - (3 * a0 - a1) * T2) / (2 * T3);
  const c4 = (30 * (p0 - p1) + (14 * v1 + 16 * v0) * T + (3 * a0 - 2 * a1) * T2) / (2 * T4);
  const c5 = (12 * (p1 - p0) - 6 * (v1 + v0) * T - (a0 - a1) * T2) / (2 * T5);
  return [p0, v0, a0 / 2, c3, c4, c5];
}

const evalPoly = (c: readonly number[], t: number) => c.reduce((s, x, i) => s + x * t ** i, 0);
const derive = (c: readonly number[]) => c.slice(1).map((x, i) => x * (i + 1));

/** Velocities at interior waypoints: the average of neighbouring slopes (zero where the motion reverses). */
export function waypointVelocities(t: readonly number[], p: readonly number[]): number[] {
  return p.map((_, i) => {
    if (i === 0 || i === p.length - 1) return 0;
    const before = ((p[i] as number) - (p[i - 1] as number)) / ((t[i] as number) - (t[i - 1] as number));
    const after = ((p[i + 1] as number) - (p[i] as number)) / ((t[i + 1] as number) - (t[i] as number));
    return before * after <= 0 ? 0 : (before + after) / 2;
  });
}

export default defineTextTool({
  input: { label: 'Waypoints', sample: SAMPLE, placeholder: SAMPLE },
  output: { label: 'Trajectory (CSV)' },
  options: [
    {
      key: 'kind',
      label: 'Between waypoints',
      type: 'segmented',
      choices: [
        { value: 'quintic', label: 'Quintic (smooth acceleration)' },
        { value: 'cubic', label: 'Cubic' },
        { value: 'linear', label: 'Straight lines' },
      ],
      default: 'quintic',
    },
    { key: 'rate', label: 'Output rate', type: 'number', default: 50, min: 1, max: 2000, step: 10, unit: 'Hz' },
    { key: 'vmax', label: 'Speed limit to check', type: 'number', default: 60, min: 0, step: 5, unit: 'units/s' },
    { key: 'amax', label: 'Acceleration limit to check', type: 'number', default: 120, min: 0, step: 10, unit: 'units/s²' },
  ],
  run(input, o) {
    const rows = numberRows(input);
    if (rows.length < 2) throw new Error('Give at least two waypoints.');
    const t = rows.map((r) => r[0] as number);
    if (t.some((x, i) => i > 0 && x <= (t[i - 1] as number))) throw new Error('Waypoint times must increase.');
    const axes = Math.min(...rows.map((r) => r.length)) - 1;
    if (axes < 1) throw new Error('Each waypoint needs a time and at least one value.');
    const samples: number[][] = [];
    const velocity: number[][] = [];
    const acceleration: number[][] = [];
    const dt = 1 / o.rate;
    const times: number[] = [];
    for (let s = t[0] as number; s <= (t[t.length - 1] as number) + 1e-9; s += dt) times.push(Math.min(s, t[t.length - 1] as number));
    for (let axis = 0; axis < axes; axis++) {
      const p = rows.map((r) => r[axis + 1] as number);
      const v = o.kind === 'linear' ? p.map(() => 0) : waypointVelocities(t, p);
      const pos: number[] = [];
      const vel: number[] = [];
      const acc: number[] = [];
      for (const time of times) {
        let k = t.findIndex((x, i) => i < t.length - 1 && time >= x && time <= (t[i + 1] as number));
        if (k < 0) k = t.length - 2;
        const T = (t[k + 1] as number) - (t[k] as number);
        const local = time - (t[k] as number);
        let c: number[];
        if (o.kind === 'linear') c = [p[k] as number, ((p[k + 1] as number) - (p[k] as number)) / T];
        else if (o.kind === 'cubic') {
          const p0 = p[k] as number;
          const p1 = p[k + 1] as number;
          const v0 = v[k] as number;
          const v1 = v[k + 1] as number;
          c = [p0, v0, (3 * (p1 - p0)) / T ** 2 - (2 * v0 + v1) / T, (-2 * (p1 - p0)) / T ** 3 + (v0 + v1) / T ** 2];
        } else c = quintic(p[k] as number, v[k] as number, 0, p[k + 1] as number, v[k + 1] as number, 0, T);
        pos.push(evalPoly(c, local));
        vel.push(evalPoly(derive(c), local));
        acc.push(evalPoly(derive(derive(c)), local));
      }
      samples.push(pos);
      velocity.push(vel);
      acceleration.push(acc);
    }
    const fields: Field[] = [];
    const warnings: string[] = [];
    for (let axis = 0; axis < axes; axis++) {
      const vPeak = Math.max(...(velocity[axis] as number[]).map(Math.abs));
      const aPeak = Math.max(...(acceleration[axis] as number[]).map(Math.abs));
      fields.push({
        label: `Axis ${axis + 1}`,
        value: `peak speed ${fmt(vPeak, 4)}, peak acceleration ${fmt(aPeak, 4)}`,
        mono: true,
        tone: (o.vmax > 0 && vPeak > o.vmax) || (o.amax > 0 && aPeak > o.amax) ? 'bad' : 'ok',
      });
      if (o.vmax > 0 && vPeak > o.vmax) warnings.push(`Axis ${axis + 1} exceeds the speed limit; space its waypoints further apart in time.`);
      if (o.amax > 0 && aPeak > o.amax) warnings.push(`Axis ${axis + 1} exceeds the acceleration limit.`);
    }
    const csv = [
      ['time', ...Array.from({ length: axes }, (_, a) => `axis${a + 1}`)].join(','),
      ...times.map((time, i) => [fmt(time, 6), ...samples.map((s) => fmt(s[i] as number, 7))].join(',')),
    ].join('\n');
    const svg = xyPlot(
      samples.map((s, a) => ({ name: `axis ${a + 1}`, points: times.map((time, i) => [time, s[i] as number] as [number, number]) })),
      { title: 'Position', xLabel: 'Time (s)', yLabel: 'Position', notes: rows.flatMap((r) => r.slice(1).map((v) => ({ x: r[0] as number, y: v, text: '•' }))) },
    );
    return { fields, warnings, output: csv, filename: 'trajectory.csv', preview: { kind: 'svg', svg } };
  },
});
