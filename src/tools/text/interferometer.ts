import { fmt, linspace } from '../../lib/eng/num';
import { figure, label, xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Airy transmission of a Fabry-Pérot etalon (lossless mirrors of reflectance R) at phase δ. */
export const airy = (R: number, delta: number): number => 1 / (1 + ((4 * R) / (1 - R) ** 2) * Math.sin(delta / 2) ** 2);

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'kind',
      label: 'Interferometer',
      type: 'segmented',
      choices: [
        { value: 'michelson', label: 'Michelson' },
        { value: 'mz', label: 'Mach–Zehnder' },
        { value: 'fp', label: 'Fabry–Pérot' },
      ],
      default: 'michelson',
    },
    { key: 'lambda', label: 'Wavelength', type: 'number', default: 632.8, min: 100, step: 1, unit: 'nm' },
    { key: 'difference', label: 'Path difference (Michelson: twice the mirror offset)', type: 'number', default: 0.2, min: 0, step: 0.01, unit: 'mm', showIf: (v) => v.kind !== 'fp' },
    { key: 'tilt', label: 'Mirror tilt', type: 'number', default: 0, min: 0, step: 0.01, unit: 'mrad', showIf: (v) => v.kind !== 'fp' },
    { key: 'gap', label: 'Etalon gap', type: 'number', default: 5, min: 0.001, step: 0.1, unit: 'mm', showIf: (v) => v.kind === 'fp' },
    { key: 'reflectance', label: 'Mirror reflectance', type: 'number', default: 0.9, min: 0, max: 0.9999, step: 0.01, showIf: (v) => v.kind === 'fp' },
    { key: 'focal', label: 'Viewing lens focal length', type: 'number', default: 200, min: 1, step: 10, unit: 'mm' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const lambda = o.lambda * 1e-6; // mm
    const fields: Field[] = [];
    const size = 260;
    const cells: string[] = [];
    const n = 64;
    const span = 0.06; // radians across the field of view
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = (i / (n - 1) - 0.5) * span;
        const y = (j / (n - 1) - 0.5) * span;
        const theta = Math.hypot(x, y);
        let intensity: number;
        if (o.kind === 'fp') intensity = airy(o.reflectance, (4 * Math.PI * o.gap * Math.cos(theta)) / lambda);
        else {
          const d = o.kind === 'michelson' ? o.difference * Math.cos(theta) : o.difference;
          const tiltPhase = (2 * Math.PI * (o.tilt / 1000) * x * o.focal) / lambda;
          intensity = 0.5 * (1 + Math.cos((2 * Math.PI * d) / lambda + tiltPhase));
        }
        const g = Math.round(255 * intensity);
        cells.push(
          `<rect x='${((i * size) / n).toFixed(1)}' y='${((j * size) / n).toFixed(1)}' width='${(size / n + 0.6).toFixed(2)}' height='${(size / n + 0.6).toFixed(2)}' fill='rgb(${g},${Math.round(g * 0.15)},${Math.round(g * 0.1)})'/>`,
        );
      }
    }
    let plot = '';
    if (o.kind === 'fp') {
      const fsr = ((lambda * lambda) / (2 * o.gap)) * 1e6; // nm
      const finesse = (Math.PI * Math.sqrt(o.reflectance)) / (1 - o.reflectance);
      fields.push(
        { label: 'Free spectral range', value: `${fmt(fsr * 1000, 5)} pm (${fmt(3e11 / (2 * o.gap) / 1e9, 5)} GHz)`, mono: true },
        { label: 'Finesse', value: fmt(finesse, 5), mono: true },
        { label: 'Line width (FWHM)', value: `${fmt((fsr / finesse) * 1000, 5)} pm`, mono: true },
        { label: 'Resolving power', value: fmt(o.lambda / (fsr / finesse), 6), mono: true },
      );
      const deltas = linspace(-1.5 * fsr, 1.5 * fsr, 600);
      plot = xyPlot([{ points: deltas.map((d) => [d * 1000, airy(o.reflectance, (4 * Math.PI * o.gap) / (lambda + d * 1e-6))] as [number, number]) }], {
        title: 'Transmission around the wavelength',
        xLabel: 'Wavelength offset (pm)',
        yLabel: 'T',
        width: 360,
        height: 260,
      });
    } else {
      const order = o.difference / lambda;
      fields.push(
        { label: 'Interference order at the centre', value: fmt(order, 7), mono: true },
        { label: 'Centre brightness', value: `${fmt(50 * (1 + Math.cos(2 * Math.PI * order)), 4)} %`, mono: true },
        { label: 'Path change per fringe', value: `${fmt(lambda * 1e6, 5)} nm (${fmt((lambda * 1e6) / 2, 5)} nm of mirror travel in a Michelson)`, mono: true },
      );
      if (o.tilt > 0) fields.push({ label: 'Fringe spacing from the tilt', value: `${fmt(lambda / (o.tilt / 1000), 5)} mm at the mirror`, mono: true });
      if (o.kind === 'michelson' && o.difference > 0)
        fields.push({
          label: 'Ring radius (first dark ring)',
          value: `${fmt(o.focal * Math.sqrt((2 * lambda * (1 - (order % 1))) / Math.max(o.difference, 1e-9)), 4)} mm at the lens focus`,
          mono: true,
        });
      plot = xyPlot([{ points: linspace(0, 4 * lambda, 300).map((d) => [d * 1e6, 0.5 * (1 + Math.cos((2 * Math.PI * (o.difference + d)) / lambda))] as [number, number]) }], {
        title: 'Detector signal as the path changes',
        xLabel: 'Extra path (nm)',
        yLabel: 'I / I₀',
        width: 360,
        height: 260,
      });
    }
    const svg = figure(
      size + 380,
      Math.max(size, 260) + 30,
      `<g transform='translate(0 24)'>${cells.join('')}</g>${label(4, 16, 'Pattern on the screen', { size: 11, weight: 600 })}<g transform='translate(${size + 16} 0)'>${plot.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</g>`,
    );
    return { fields, preview: { kind: 'svg', svg } };
  },
});
