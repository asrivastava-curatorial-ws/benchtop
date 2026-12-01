import { fmt } from '../../lib/eng/num';
import { COLORS, heatmap, stackFigures, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Wall layers from inside to outside: name, thickness (mm), conductivity (W/m·K)
Gypsum board, 12.5, 0.25
Mineral wool, 100, 0.035
Brick, 230, 0.72`;

/** Steady 1-D conduction through layers with convection on both faces. */
export function wall(layers: { name: string; t: number; k: number }[], hIn: number, hOut: number, tIn: number, tOut: number, area: number) {
  const resistances = [{ name: 'inside surface', r: 1 / hIn }, ...layers.map((l) => ({ name: l.name, r: l.t / 1000 / l.k })), { name: 'outside surface', r: 1 / hOut }];
  const total = resistances.reduce((s, r) => s + r.r, 0);
  const q = (tIn - tOut) / total;
  let t = tIn;
  const temps = [t];
  for (const r of resistances) {
    t -= q * r.r;
    temps.push(t);
  }
  return { resistances, total, u: 1 / total, q, power: q * area, temps };
}

/** Explicit finite differences on a square plate with fixed edge temperatures and an optional heat source in the middle. */
export function plate(maxN: number, alpha: number, size: number, edges: [number, number, number, number], initial: number, source: number, seconds: number) {
  // Coarsen the grid when needed so the explicit scheme stays within 20 000 steps.
  const dxMin = Math.sqrt(((seconds / 20000) * alpha) / 0.2);
  const n = Math.max(11, Math.min(maxN, Math.floor(size / dxMin) + 1));
  const dx = size / (n - 1);
  const steps = Math.max(1, Math.ceil(seconds / ((0.2 * dx * dx) / alpha)));
  const dt = seconds / steps;
  const r = (alpha * dt) / (dx * dx);
  let T = new Float64Array(n * n).fill(initial);
  let next = new Float64Array(n * n);
  const apply = (g: Float64Array): void => {
    for (let i = 0; i < n; i++) {
      g[i] = edges[0];
      g[(n - 1) * n + i] = edges[2];
      g[i * n] = edges[3];
      g[i * n + n - 1] = edges[1];
    }
  };
  apply(T);
  const mid = Math.floor(n / 2);
  const centre: [number, number][] = [[0, T[mid * n + mid] ?? initial]];
  const every = Math.max(1, Math.floor(steps / 200));
  for (let s = 1; s <= steps; s++) {
    for (let i = 1; i < n - 1; i++)
      for (let j = 1; j < n - 1; j++) {
        const k = i * n + j;
        const c = T[k] ?? 0;
        next[k] = c + r * ((T[k - n] ?? 0) + (T[k + n] ?? 0) + (T[k - 1] ?? 0) + (T[k + 1] ?? 0) - 4 * c) + (i === mid && j === mid ? source * dt : 0);
      }
    apply(next);
    [T, next] = [next, T];
    if (s % every === 0) centre.push([s * dt, T[mid * n + mid] ?? 0]);
  }
  const grid = Array.from({ length: n }, (_, i) => Array.from(T.subarray(i * n, i * n + n)));
  return { T: grid, centre, dt, steps, r, n };
}

export default defineTextTool({
  input: { label: 'Wall layers (for the wall model)', sample: SAMPLE },
  output: { label: 'Results' },
  options: [
    {
      key: 'model',
      label: 'Model',
      type: 'select',
      choices: [
        { value: 'wall', label: 'Layered wall (steady conduction)' },
        { value: 'lumped', label: 'Cooling or heating of a small body (lumped)' },
        { value: 'fin', label: 'Straight fin' },
        { value: 'plate', label: '2-D plate, transient (finite differences)' },
      ],
      default: 'wall',
    },
    { key: 'tIn', label: 'Inside / body / base temperature', type: 'number', default: 21, step: 1, unit: '°C' },
    { key: 'tOut', label: 'Outside / surrounding temperature', type: 'number', default: 5, step: 1, unit: '°C' },
    { key: 'hIn', label: 'Inside convection coefficient', type: 'number', default: 7.7, min: 0.1, step: 0.5, unit: 'W/m²·K', showIf: (v) => v.model === 'wall' },
    { key: 'h', label: 'Convection coefficient (outside / surface)', type: 'number', default: 25, min: 0.1, step: 1, unit: 'W/m²·K' },
    { key: 'area', label: 'Area', type: 'number', default: 10, min: 0.001, step: 1, unit: 'm²', showIf: (v) => v.model === 'wall' },
    { key: 'k', label: 'Conductivity k', type: 'number', default: 205, min: 0.01, step: 1, unit: 'W/m·K', showIf: (v) => v.model !== 'wall' },
    { key: 'rho', label: 'Density', type: 'number', default: 2700, min: 1, step: 10, unit: 'kg/m³', showIf: (v) => v.model === 'lumped' || v.model === 'plate' },
    { key: 'cp', label: 'Specific heat', type: 'number', default: 900, min: 1, step: 10, unit: 'J/kg·K', showIf: (v) => v.model === 'lumped' || v.model === 'plate' },
    { key: 'L', label: 'Size: sphere diameter, fin length or plate side', type: 'number', default: 20, min: 0.01, step: 1, unit: 'mm', showIf: (v) => v.model !== 'wall' },
    { key: 'thick', label: 'Fin thickness', type: 'number', default: 2, min: 0.01, step: 0.5, unit: 'mm', showIf: (v) => v.model === 'fin' },
    { key: 'target', label: 'Target temperature (lumped)', type: 'number', default: 30, step: 1, unit: '°C', showIf: (v) => v.model === 'lumped' },
    { key: 'time', label: 'Simulated time (plate)', type: 'number', default: 60, min: 0.1, step: 10, unit: 's', showIf: (v) => v.model === 'plate' },
    { key: 'source', label: 'Heat source at the centre (plate)', type: 'number', default: 0, step: 10, unit: 'K/s', showIf: (v) => v.model === 'plate' },
  ],
  run(input, o) {
    const fields: Field[] = [];
    if (o.model === 'wall') {
      const layers = input
        .split('\n')
        .map((l) => l.replace(/#.*$/, '').trim())
        .filter(Boolean)
        .map((line) => {
          const [name = '', t = '', k = ''] = line.split(/\s*,\s*/);
          if (!Number(t) || !Number(k)) throw new ToolError(`"${line}" should be "name, thickness mm, conductivity".`);
          return { name, t: Number(t), k: Number(k) };
        });
      const w = wall(layers, o.hIn, o.h, o.tIn, o.tOut, o.area);
      fields.push(
        { label: 'U-value', value: `${fmt(w.u, 4)} W/m²·K` },
        { label: 'R-value (total)', value: `${fmt(w.total, 4)} m²·K/W` },
        { label: 'Heat flux', value: `${fmt(w.q, 4)} W/m²` },
        { label: 'Heat loss', value: `${fmt(w.power, 4)} W` },
      );
      const lines = ['layer,R (m²·K/W),share,temperature after (°C)', ...w.resistances.map((r, i) => `${r.name},${fmt(r.r, 4)},${((r.r / w.total) * 100).toFixed(1)}%,${fmt(w.temps[i + 1] ?? 0, 4)}`)];
      let x = 0;
      const profile: [number, number][] = [[0, w.temps[1] ?? 0]];
      layers.forEach((l, i) => {
        x += l.t;
        profile.push([x, w.temps[i + 2] ?? 0]);
      });
      const warnings = (w.temps[1] ?? 0) < 12 ? ['The inside surface is cold enough for condensation in a humid room.'] : [];
      return {
        output: lines.join('\n'),
        fields,
        warnings,
        preview: {
          kind: 'svg',
          svg: xyPlot([{ name: 'temperature', points: profile, color: COLORS[3], markers: true }], {
            title: 'Temperature through the wall',
            xLabel: 'distance from the inside face (mm)',
            yLabel: '°C',
            vlines: layers.map((l, i) => ({ x: layers.slice(0, i + 1).reduce((sum, m) => sum + m.t, 0), label: l.name })),
          }),
        },
      };
    }
    if (o.model === 'lumped') {
      const d = o.L / 1000;
      const volume = (Math.PI * d ** 3) / 6;
      const area = Math.PI * d * d;
      const lc = volume / area;
      const bi = (o.h * lc) / o.k;
      const tau = (o.rho * o.cp * volume) / (o.h * area);
      const tempAt = (t: number): number => o.tOut + (o.tIn - o.tOut) * Math.exp(-t / tau);
      const ratio = (o.target - o.tOut) / (o.tIn - o.tOut);
      const tReach = ratio > 0 && ratio < 1 ? -tau * Math.log(ratio) : Number.NaN;
      fields.push(
        { label: 'Biot number', value: fmt(bi, 3) },
        { label: 'Time constant τ', value: `${fmt(tau, 4)} s` },
        { label: `Time to reach ${o.target} °C`, value: Number.isFinite(tReach) ? `${fmt(tReach, 4)} s` : 'never (outside the range)' },
      );
      const curve = Array.from({ length: 101 }, (_, i) => (i / 100) * 5 * tau).map((t) => [t, tempAt(t)] as [number, number]);
      const warnings = bi > 0.1 ? [`Biot number ${fmt(bi, 3)} is above 0.1, so the inside and the surface differ in temperature; the lumped model is only approximate.`] : [];
      return {
        output: ['time s,temperature °C', ...curve.filter((_, i) => i % 5 === 0).map(([t, T]) => `${fmt(t, 4)},${fmt(T, 4)}`)].join('\n'),
        fields,
        warnings,
        preview: {
          kind: 'svg',
          svg: xyPlot([{ name: 'temperature', points: curve, color: COLORS[3] }], {
            title: `Sphere of ${o.L} mm: lumped ${o.tIn > o.tOut ? 'cooling' : 'heating'}`,
            xLabel: 'time (s)',
            yLabel: '°C',
            hlines: [{ y: o.target, label: 'target' }],
          }),
        },
      };
    }
    if (o.model === 'fin') {
      const L = o.L / 1000;
      const t = o.thick / 1000;
      const m = Math.sqrt((2 * o.h) / (o.k * t));
      const Lc = L + t / 2;
      const efficiency = Math.tanh(m * Lc) / (m * Lc);
      const perWidth = Math.sqrt(2 * o.h * o.k * t) * (o.tIn - o.tOut) * Math.tanh(m * Lc);
      const bare = o.h * t * (o.tIn - o.tOut);
      fields.push(
        { label: 'Fin efficiency', value: `${(efficiency * 100).toFixed(1)} %` },
        { label: 'Heat per metre of fin width', value: `${fmt(perWidth, 4)} W/m` },
        { label: 'Effectiveness (vs. no fin)', value: fmt(perWidth / bare, 4) },
        { label: 'm·Lc', value: fmt(m * Lc, 4) },
      );
      const profile = Array.from({ length: 51 }, (_, i) => (i / 50) * L).map((x) => [x * 1000, o.tOut + (o.tIn - o.tOut) * (Math.cosh(m * (Lc - x)) / Math.cosh(m * Lc))] as [number, number]);
      return {
        output: ['distance from base mm,temperature °C', ...profile.filter((_, i) => i % 5 === 0).map(([x, T]) => `${fmt(x, 4)},${fmt(T, 4)}`)].join('\n'),
        fields,
        warnings: perWidth / bare < 2 ? ['Effectiveness below 2: this fin hardly helps; use a better conductor or a thinner fin.'] : [],
        preview: {
          kind: 'svg',
          svg: xyPlot([{ name: 'fin temperature', points: profile, color: COLORS[3] }], {
            title: 'Temperature along the fin (adiabatic tip, corrected length)',
            xLabel: 'mm from the base',
            yLabel: '°C',
          }),
        },
      };
    }
    const alpha = o.k / (o.rho * o.cp);
    const n = 41;
    const result = plate(n, alpha, o.L / 1000, [o.tIn, o.tOut, o.tOut, o.tOut], o.tOut, o.source, o.time);
    const flat = result.T.flat();
    fields.push(
      { label: 'Thermal diffusivity', value: `${alpha.toExponential(3)} m²/s` },
      { label: 'Grid', value: `${result.n} × ${result.n}` },
      { label: 'Time step', value: `${result.dt.toExponential(3)} s × ${result.steps}` },
      { label: 'Centre temperature', value: `${fmt(result.centre[result.centre.length - 1]?.[1] ?? 0, 4)} °C` },
      { label: 'Range', value: `${fmt(Math.min(...flat), 4)} … ${fmt(Math.max(...flat), 4)} °C` },
    );
    const grid = result.n > 25 ? result.T.filter((_, i) => i % 2 === 0).map((row) => row.filter((_, j) => j % 2 === 0)) : result.T;
    return {
      output: `Top edge held at ${o.tIn} °C, the other edges at ${o.tOut} °C; stable explicit scheme (r = ${fmt(result.r, 3)} ≤ 0.25); the centre heat source is ${o.source} K/s.\n\ntime s,centre °C\n${result.centre
        .filter((_, i) => i % 10 === 0)
        .map(([t, T]) => `${fmt(t, 4)},${fmt(T, 5)}`)
        .join('\n')}`,
      fields,
      preview: {
        kind: 'svg',
        svg: stackFigures([
          heatmap(grid, { title: `Plate after ${o.time} s`, unit: '°C' }),
          xyPlot([{ name: 'centre', points: result.centre, color: COLORS[3] }], { title: 'Centre temperature', xLabel: 's', yLabel: '°C', height: 220 }),
        ]),
      },
    };
  },
});
