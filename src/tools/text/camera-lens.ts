import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Sensor sizes in mm (width, height). */
export const SENSORS: Readonly<Record<string, [string, number, number]>> = {
  ff: ['Full frame 35 mm', 36, 24],
  apsc: ['APS-C (Nikon, Sony)', 23.5, 15.6],
  apscc: ['APS-C (Canon)', 22.3, 14.9],
  m43: ['Micro Four Thirds', 17.3, 13],
  one: ['1-inch', 13.2, 8.8],
  s23: ['1/2.3-inch (compact, action camera)', 6.17, 4.55],
  s28: ['1/2.8-inch (security camera)', 5.37, 4.04],
  s3: ['1/3-inch (machine vision)', 4.8, 3.6],
  s18: ['1/1.8-inch (machine vision)', 7.18, 5.32],
  s23mv: ['2/3-inch (machine vision)', 8.8, 6.6],
  s35: ['Super 35 (cinema)', 24.89, 18.66],
  mf: ['Medium format 44 × 33', 43.8, 32.9],
};

export function fieldOfView(focal: number, sensorW: number, sensorH: number) {
  const diag = Math.hypot(sensorW, sensorH);
  const angle = (size: number) => (2 * Math.atan(size / (2 * focal)) * 180) / Math.PI;
  return { horizontal: angle(sensorW), vertical: angle(sensorH), diagonal: angle(diag), crop: Math.hypot(36, 24) / diag };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'sensor', label: 'Sensor', type: 'select', choices: Object.entries(SENSORS).map(([value, s]) => ({ value, label: `${s[0]} (${s[1]} × ${s[2]} mm)` })), default: 'apsc' },
    { key: 'focal', label: 'Focal length', type: 'number', default: 35, min: 0.5, step: 1, unit: 'mm' },
    { key: 'distance', label: 'Distance to the subject', type: 'number', default: 5, min: 0.01, step: 0.5, unit: 'm' },
    { key: 'want', label: 'Width of scene wanted (to find the focal length)', type: 'number', default: 0, min: 0, step: 0.5, unit: 'm', help: 'Leave at 0 to skip.' },
    { key: 'pixels', label: 'Horizontal pixels', type: 'number', default: 6000, min: 1, step: 100 },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const [, sw, sh] = SENSORS[o.sensor] as [string, number, number];
    const fov = fieldOfView(o.focal, sw, sh);
    const sceneW = (sw / o.focal) * o.distance;
    const sceneH = (sh / o.focal) * o.distance;
    const fields: Field[] = [
      { label: 'Angle of view (h × v, diagonal)', value: `${fmt(fov.horizontal, 4)}° × ${fmt(fov.vertical, 4)}°, ${fmt(fov.diagonal, 4)}°`, mono: true },
      { label: 'Scene covered at the distance', value: `${fmt(sceneW, 4)} × ${fmt(sceneH, 4)} m`, mono: true },
      { label: '35 mm equivalent focal length', value: `${fmt(o.focal * fov.crop, 4)} mm (crop factor ${fmt(fov.crop, 3)})`, mono: true },
      { label: 'Magnification', value: `${fmt(o.focal / (o.distance * 1000 - o.focal), 4)}×`, mono: true },
      { label: 'Detail on the subject per pixel', value: `${fmt((sceneW * 1000) / o.pixels, 4)} mm`, mono: true },
    ];
    if (o.want > 0) fields.push({ label: `Focal length for ${o.want} m wide`, value: `${fmt((sw * o.distance) / o.want, 4)} mm`, mono: true, tone: 'ok' });
    // Top view of the angle of view.
    const half = (fov.horizontal / 2) * (Math.PI / 180);
    const reach = 240;
    const svg = figure(
      420,
      300,
      `<path d='M40 150L${r2(40 + reach)} ${r2(150 - reach * Math.tan(half))}L${r2(40 + reach)} ${r2(150 + reach * Math.tan(half))}Z' fill='#0072B2' fill-opacity='0.12' stroke='#0072B2'/><rect x='20' y='140' width='20' height='20' fill='#19222a'/>${label(46, 280, `${fmt(fov.horizontal, 3)}° across; ${fmt(sceneW, 3)} m wide at ${o.distance} m`, { size: 11 })}`,
    );
    return { fields, preview: { kind: 'svg', svg } };
  },
});
