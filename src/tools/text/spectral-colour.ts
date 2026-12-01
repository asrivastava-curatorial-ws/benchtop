import { cctDuv, chromaticity, planck, spectralLocus, tristimulus, uv, xyToSrgb } from '../../lib/eng/cie';
import { fmt, numberRows } from '../../lib/eng/num';
import { figure, label, r2, xyPlot } from '../../lib/eng/plot';
import { colourCss } from '../../lib/optics';
import { defineTextTool, type Field } from '../types';

/** A phosphor-converted white LED: blue pump plus a broad yellow band. */
export function whiteLed(cct: number): [number, number][] {
  const out: [number, number][] = [];
  const yellow = cct < 4000 ? 600 : cct < 5500 ? 580 : 560;
  const blue = cct < 4000 ? 0.45 : cct < 5500 ? 0.7 : 1;
  for (let nm = 380; nm <= 780; nm += 5) out.push([nm, blue * Math.exp(-0.5 * ((nm - 450) / 10) ** 2) + Math.exp(-0.5 * ((nm - yellow) / 55) ** 2)]);
  return out;
}

/** Dominant wavelength: where the line from the white point through the colour meets the spectral locus. */
export function dominantWavelength(xy: readonly [number, number], white: readonly [number, number] = [1 / 3, 1 / 3]): { nm: number; purity: number } | null {
  const dx = xy[0] - white[0];
  const dy = xy[1] - white[1];
  if (Math.hypot(dx, dy) < 1e-4) return null;
  let best: { nm: number; purity: number } | null = null;
  for (let nm = 380; nm < 780; nm += 1) {
    const [x1, y1] = chromaticity(
      tristimulus([
        [nm - 0.5, 0],
        [nm, 1],
        [nm + 0.5, 0],
      ]),
    );
    // Point on the ray white + t·(dx, dy) closest in direction to this locus point.
    const lx = x1 - white[0];
    const ly = y1 - white[1];
    const cross = lx * dy - ly * dx;
    const dot = lx * dx + ly * dy;
    if (dot > 0 && Math.abs(cross) < 0.004 * Math.hypot(lx, ly)) {
      const purity = Math.hypot(dx, dy) / Math.hypot(lx, ly);
      if (!best || Math.abs(cross) < 1) best = { nm, purity };
      break;
    }
  }
  return best;
}

export default defineTextTool({
  input: { label: 'Spectrum: wavelength nm, value (leave empty for a preset)', placeholder: '380, 0.01\n385, 0.02\n…' },
  output: false,
  options: [
    {
      key: 'preset',
      label: 'Preset when empty',
      type: 'select',
      choices: [
        { value: 'led3000', label: 'White LED, about 3000 K' },
        { value: 'led5000', label: 'White LED, about 5000 K' },
        { value: 'bb2856', label: 'Black body 2856 K (incandescent, illuminant A)' },
        { value: 'bb6500', label: 'Black body 6500 K' },
      ],
      default: 'led3000',
    },
  ],
  runOnEmpty: true,
  run(input, o) {
    let spectrum: [number, number][];
    if (input.trim()) {
      spectrum = numberRows(input)
        .filter((r) => r.length >= 2)
        .map((r) => [r[0] as number, r[1] as number]);
      if (spectrum.length < 3) throw new Error('Give at least three rows of wavelength and value.');
    } else if (o.preset.startsWith('bb')) {
      const t = Number(o.preset.slice(2));
      spectrum = Array.from({ length: 81 }, (_, i) => [380 + i * 5, planck(380 + i * 5, t)] as [number, number]);
    } else spectrum = whiteLed(o.preset === 'led3000' ? 3000 : 5000);
    const XYZ = tristimulus(spectrum);
    const xy = chromaticity(XYZ);
    const [u, v] = uv(xy);
    const { cct, duv } = cctDuv(xy);
    const peak = spectrum.reduce((best, p) => (p[1] > best[1] ? p : best), spectrum[0] as [number, number]);
    const half = spectrum.filter((p) => p[1] >= peak[1] / 2).map((p) => p[0]);
    const dominant = dominantWavelength(xy);
    const fields: Field[] = [
      { label: 'Chromaticity x, y', value: `${fmt(xy[0], 4)}, ${fmt(xy[1], 4)}`, mono: true, swatch: xyToSrgb(xy) },
      { label: 'CIE 1960 u, v', value: `${fmt(u, 4)}, ${fmt(v, 4)}`, mono: true },
      { label: 'Correlated colour temperature', value: `${fmt(cct, 5)} K`, mono: true },
      { label: 'Duv', value: fmt(duv, 3), mono: true, tone: Math.abs(duv) > 0.006 ? 'warn' : 'ok' },
      { label: 'Peak wavelength', value: `${fmt(peak[0], 4)} nm`, mono: true },
      { label: 'Width above half the peak', value: `${fmt(Math.max(...half) - Math.min(...half), 4)} nm`, mono: true },
      { label: 'Tristimulus X, Y, Z (relative)', value: XYZ.map((c) => fmt(c / XYZ[1], 4)).join(', '), mono: true },
    ];
    if (dominant) fields.push({ label: 'Dominant wavelength and purity', value: `${dominant.nm} nm, ${fmt(dominant.purity * 100, 3)} %`, mono: true });
    const plot = xyPlot([{ points: spectrum, area: true, color: '#5f6b75' }], {
      title: 'Spectrum',
      xLabel: 'Wavelength (nm)',
      yLabel: 'Relative',
      width: 400,
      height: 280,
      xMin: 380,
      xMax: 780,
      includeZero: true,
    });
    const locus = spectralLocus();
    const S = 220;
    const X = (x: number) => 420 + (x / 0.8) * S;
    const Y = (y: number) => 30 + (1 - y / 0.9) * S;
    const bands = Array.from({ length: 40 }, (_, i) => `<rect x='${r2(64 + ((i * 10) / 400) * 318)}' y='258' width='${r2(8)}' height='6' fill='${colourCss(380 + i * 10)}'/>`).join('');
    const diagram = `<path d='M${locus.map(([x, y]) => `${r2(X(x))} ${r2(Y(y))}`).join('L')}Z' fill='#f6f8f9' stroke='#19222a'/><circle cx='${r2(X(xy[0]))}' cy='${r2(Y(xy[1]))}' r='6' fill='${xyToSrgb(xy)}' stroke='#b3261e' stroke-width='2'/>${label(420, 20, 'CIE 1931', { size: 11, weight: 600 })}`;
    const svg = figure(660, 290, `${plot.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}${bands}${diagram}`);
    return { fields, warnings: ['Colour rendering (CRI, TM-30) needs the test colour samples’ reflectances, which are not included.'], preview: { kind: 'svg', svg } };
  },
});
