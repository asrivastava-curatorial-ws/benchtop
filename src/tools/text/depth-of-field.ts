import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';
import { SENSORS } from './camera-lens';

/** Depth of field (thin lens): near and far limits and the hyperfocal distance, in mm. */
export function depthOfField(f: number, N: number, coc: number, s: number) {
  const H = (f * f) / (N * coc) + f;
  const near = (s * (H - f)) / (H + s - 2 * f);
  const far = s < H ? (s * (H - f)) / (H - s) : Number.POSITIVE_INFINITY;
  return { hyperfocal: H, near, far };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'sensor', label: 'Sensor', type: 'select', choices: Object.entries(SENSORS).map(([value, s]) => ({ value, label: s[0] })), default: 'ff' },
    { key: 'focal', label: 'Focal length', type: 'number', default: 50, min: 1, step: 1, unit: 'mm' },
    { key: 'aperture', label: 'Aperture (f-number)', type: 'select', choices: ['1.4', '1.8', '2', '2.8', '4', '5.6', '8', '11', '16', '22'], default: '5.6' },
    { key: 'distance', label: 'Focus distance', type: 'number', default: 3, min: 0.05, step: 0.1, unit: 'm' },
    { key: 'coc', label: 'Circle of confusion (0 = sensor diagonal ÷ 1500)', type: 'number', default: 0, min: 0, step: 0.001, unit: 'mm' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const [, sw, sh] = SENSORS[o.sensor] as [string, number, number];
    const coc = o.coc > 0 ? o.coc : Math.hypot(sw, sh) / 1500;
    const N = Number(o.aperture);
    const s = o.distance * 1000;
    const { hyperfocal, near, far } = depthOfField(o.focal, N, coc, s);
    const total = far - near;
    const fields: Field[] = [
      { label: 'Near limit', value: `${fmt(near / 1000, 4)} m`, mono: true },
      { label: 'Far limit', value: Number.isFinite(far) ? `${fmt(far / 1000, 4)} m` : 'infinity', mono: true },
      { label: 'Depth of field', value: Number.isFinite(total) ? `${fmt(total / 1000, 4)} m (${fmt((100 * (s - near)) / total, 3)} % in front)` : 'to infinity', mono: true, tone: 'ok' },
      { label: 'Hyperfocal distance', value: `${fmt(hyperfocal / 1000, 4)} m (focus here: sharp from ${fmt(hyperfocal / 2000, 4)} m to infinity)`, mono: true },
      { label: 'Circle of confusion used', value: `${fmt(coc * 1000, 4)} µm`, mono: true },
      { label: 'Diffraction blur (Airy disc)', value: `${fmt(2.44 * 0.00055 * N * 1000, 4)} µm`, mono: true, tone: 2.44 * 0.00055 * N > coc ? 'warn' : undefined },
    ];
    const warnings = 2.44 * 0.00055 * N > coc ? ['At this aperture diffraction softens the image more than the circle of confusion allows; open the aperture a little.'] : [];
    const maxM = Math.min(Number.isFinite(far) ? far * 1.3 : s * 3, hyperfocal * 2) / 1000;
    const x = (m: number) => 40 + (Math.min(m, maxM) / maxM) * 520;
    const svg = figure(
      600,
      120,
      `<line x1='40' y1='60' x2='560' y2='60' stroke='#b4bec6'/><rect x='${r2(x(near / 1000))}' y='45' width='${r2(x(Number.isFinite(far) ? far / 1000 : maxM) - x(near / 1000))}' height='30' fill='#009E73' fill-opacity='0.3' stroke='#009E73'/><line x1='${r2(x(o.distance))}' y1='35' x2='${r2(x(o.distance))}' y2='85' stroke='#b3261e' stroke-width='2'/>${label(x(o.distance), 30, `focus ${o.distance} m`, { anchor: 'middle', size: 11 })}${label(40, 105, `0 m`, { size: 10 })}${label(560, 105, `${fmt(maxM, 3)} m`, { anchor: 'end', size: 10 })}`,
    );
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
