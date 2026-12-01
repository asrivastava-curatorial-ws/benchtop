import { fmt } from '../../lib/eng/num';
import { heatmap } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Exponent n of an I₀·cosⁿ distribution with the given full beam angle (50 % intensity). */
export const cosPower = (beam: number): number => Math.log(0.5) / Math.log(Math.cos(((beam / 2) * Math.PI) / 180));

export default defineTextTool({
  input: false,
  output: { label: 'Illuminance grid (lux, CSV)' },
  options: [
    { key: 'length', label: 'Room length', type: 'number', default: 10, min: 1, step: 0.5, unit: 'm' },
    { key: 'width', label: 'Room width', type: 'number', default: 8, min: 1, step: 0.5, unit: 'm' },
    { key: 'height', label: 'Mounting height above the work plane', type: 'number', default: 2.2, min: 0.2, step: 0.1, unit: 'm' },
    { key: 'rows', label: 'Rows of luminaires', type: 'number', default: 3, min: 1, max: 20, step: 1 },
    { key: 'cols', label: 'Luminaires per row', type: 'number', default: 4, min: 1, max: 20, step: 1 },
    { key: 'lumens', label: 'Flux per luminaire', type: 'number', default: 3600, min: 10, step: 100, unit: 'lm' },
    { key: 'beam', label: 'Beam angle', type: 'number', default: 100, min: 5, max: 170, step: 5, unit: '°', help: '120° for a Lambertian panel; narrower for downlights.' },
    { key: 'mf', label: 'Maintenance factor', type: 'number', default: 0.8, min: 0.3, max: 1, step: 0.05 },
    { key: 'uf', label: 'Utilisation factor (lumen method)', type: 'number', default: 0.6, min: 0.1, max: 1.2, step: 0.05 },
    { key: 'target', label: 'Required average', type: 'number', default: 500, min: 1, step: 50, unit: 'lux' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const n = cosPower(o.beam);
    // I₀ from the flux: Φ = 2π I₀ / (n + 1) for a cosⁿ distribution over the lower hemisphere.
    const i0 = (o.lumens * (n + 1)) / (2 * Math.PI);
    const lights: [number, number][] = [];
    for (let r = 0; r < o.rows; r++) for (let c = 0; c < o.cols; c++) lights.push([((c + 0.5) * o.length) / o.cols, ((r + 0.5) * o.width) / o.rows]);
    const nx = 40;
    const ny = Math.max(4, Math.round((nx * o.width) / o.length));
    const grid: number[][] = [];
    for (let j = 0; j < ny; j++) {
      const row: number[] = [];
      for (let i = 0; i < nx; i++) {
        const x = ((i + 0.5) * o.length) / nx;
        const y = ((j + 0.5) * o.width) / ny;
        let e = 0;
        for (const [lx, ly] of lights) {
          const d2 = (x - lx) ** 2 + (y - ly) ** 2 + o.height ** 2;
          const cosG = o.height / Math.sqrt(d2);
          e += (i0 * cosG ** n * cosG) / d2;
        }
        row.push(e * o.mf);
      }
      grid.push(row);
    }
    const values = grid.flat();
    const avg = values.reduce((s, v) => s + v, 0) / values.length;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const lumenMethod = (lights.length * o.lumens * o.uf * o.mf) / (o.length * o.width);
    const needed = Math.ceil((o.target * o.length * o.width) / (o.lumens * o.uf * o.mf));
    const fields: Field[] = [
      { label: 'Average (direct light only)', value: `${fmt(avg, 4)} lux`, mono: true, tone: avg >= o.target ? 'ok' : 'warn' },
      { label: 'Minimum and maximum', value: `${fmt(min, 4)} to ${fmt(max, 4)} lux`, mono: true },
      { label: 'Uniformity (min / average)', value: fmt(min / avg, 3), mono: true, tone: min / avg < 0.6 ? 'warn' : 'ok' },
      { label: 'Lumen method average (with reflections via UF)', value: `${fmt(lumenMethod, 4)} lux`, mono: true },
      { label: `Luminaires for ${o.target} lux (lumen method)`, value: String(needed), mono: true },
      {
        label: 'Spacing to height ratio',
        value: fmt(Math.max(o.length / o.cols, o.width / o.rows) / o.height, 3),
        mono: true,
        tone: Math.max(o.length / o.cols, o.width / o.rows) / o.height > 1.5 ? 'warn' : undefined,
      },
    ];
    const warnings = [
      'Point-by-point direct light from a cosⁿ distribution; real luminaires and reflections from walls and ceiling change the result. EN 12464-1 asks for uniformity of 0.6 in most work areas.',
    ];
    const csv = grid.map((row) => row.map((v) => fmt(v, 4)).join(',')).join('\n');
    return {
      fields,
      warnings,
      output: csv,
      filename: 'illuminance.csv',
      preview: { kind: 'svg', svg: heatmap(grid, { title: 'Illuminance on the work plane', unit: 'lux', xLabel: `${o.length} m`, yLabel: `${o.width} m` }) },
    };
  },
});
