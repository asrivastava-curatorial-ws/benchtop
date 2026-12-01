import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export interface Mass {
  m: number;
  r: number;
  angle: number;
  z: number;
}

/** Correction masses (as m·r vectors) in two planes at zL and zR that cancel the force and moment. */
export function twoPlane(masses: readonly Mass[], zL: number, zR: number): { left: [number, number]; right: [number, number] } {
  if (zR === zL) throw new Error('The two correction planes must be at different positions.');
  let fx = 0;
  let fy = 0;
  let mx = 0;
  let my = 0;
  for (const { m, r, angle, z } of masses) {
    const a = (angle * Math.PI) / 180;
    const ux = m * r * Math.cos(a);
    const uy = m * r * Math.sin(a);
    fx += ux;
    fy += uy;
    mx += ux * (z - zL);
    my += uy * (z - zL);
  }
  const right: [number, number] = [-mx / (zR - zL), -my / (zR - zL)];
  const left: [number, number] = [-fx - right[0], -fy - right[1]];
  return { left, right };
}

const polar = ([x, y]: [number, number]) => ({ mag: Math.hypot(x, y), angle: ((((Math.atan2(y, x) * 180) / Math.PI) % 360) + 360) % 360 });

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'masses',
      label: 'Unbalanced masses',
      type: 'list',
      item: [
        { key: 'm', label: 'Mass', type: 'number', default: 0.2, min: 0, step: 0.01, unit: 'kg' },
        { key: 'r', label: 'Radius', type: 'number', default: 80, min: 0, step: 1, unit: 'mm' },
        { key: 'angle', label: 'Angle', type: 'number', default: 0, step: 5, unit: '°' },
        { key: 'z', label: 'Axial position', type: 'number', default: 0, step: 5, unit: 'mm' },
      ],
      default: [
        { m: 0.2, r: 80, angle: 0, z: 100 },
        { m: 0.3, r: 60, angle: 120, z: 250 },
        { m: 0.15, r: 100, angle: 250, z: 400 },
      ],
      min: 1,
      max: 12,
      itemLabel: 'Mass',
    },
    { key: 'zL', label: 'Left correction plane at', type: 'number', default: 0, step: 5, unit: 'mm' },
    { key: 'zR', label: 'Right correction plane at', type: 'number', default: 500, step: 5, unit: 'mm' },
    { key: 'rL', label: 'Correction radius (left)', type: 'number', default: 90, min: 1, step: 1, unit: 'mm' },
    { key: 'rR', label: 'Correction radius (right)', type: 'number', default: 90, min: 1, step: 1, unit: 'mm' },
    { key: 'rpm', label: 'Speed', type: 'number', default: 3000, min: 0, step: 100, unit: 'rpm' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const masses = o.masses.map((m) => ({ m: Number(m.m) || 0, r: Number(m.r) || 0, angle: Number(m.angle) || 0, z: Number(m.z) || 0 }));
    const { left, right } = twoPlane(masses, o.zL, o.zR);
    const L = polar(left);
    const R = polar(right);
    const omega = (o.rpm * 2 * Math.PI) / 60;
    const total = masses.reduce((s, m) => [s[0] + m.m * m.r * Math.cos((m.angle * Math.PI) / 180), s[1] + m.m * m.r * Math.sin((m.angle * Math.PI) / 180)], [0, 0]);
    const staticU = Math.hypot(total[0] as number, total[1] as number);
    const fields: Field[] = [
      { label: 'Static unbalance (all masses)', value: `${fmt(staticU * 1000, 4)} g·mm, force ${fmt((staticU / 1000) * omega * omega, 4)} N at ${o.rpm} rpm`, mono: true },
      { label: 'Left plane correction', value: `${fmt((L.mag / o.rL) * 1000, 4)} g at ${fmt(o.rL, 4)} mm radius, ${fmt(L.angle, 4)}°`, mono: true, tone: 'ok' },
      { label: 'Right plane correction', value: `${fmt((R.mag / o.rR) * 1000, 4)} g at ${fmt(o.rR, 4)} mm radius, ${fmt(R.angle, 4)}°`, mono: true, tone: 'ok' },
      {
        label: 'Single-plane (static) correction',
        value: `${fmt((staticU / o.rL) * 1000, 4)} g at ${fmt(polar([-(total[0] as number), -(total[1] as number)]).angle, 4)}° (removes the force only, not the couple)`,
        mono: true,
      },
    ];
    // End view of the unbalance vectors and corrections.
    const all = [...masses.map((m) => m.m * m.r), L.mag, R.mag];
    const s = 120 / Math.max(...all, 1e-9);
    const cx = 160;
    const cy = 160;
    const arrow = (mag: number, angle: number, colour: string, text: string) => {
      const a = (angle * Math.PI) / 180;
      const x = cx + mag * s * Math.cos(a);
      const y = cy - mag * s * Math.sin(a);
      return `<line x1='${cx}' y1='${cy}' x2='${r2(x)}' y2='${r2(y)}' stroke='${colour}' stroke-width='2.5'/><circle cx='${r2(x)}' cy='${r2(y)}' r='4' fill='${colour}'/>${label(x + 5, y - 5, text, { size: 10, color: colour })}`;
    };
    const parts = [`<circle cx='${cx}' cy='${cy}' r='130' fill='none' stroke='#dfe5ea'/>`];
    masses.forEach((m, i) => {
      parts.push(arrow(m.m * m.r, m.angle, '#5f6b75', `m${i + 1}`));
    });
    parts.push(arrow(L.mag, L.angle, '#0072B2', 'left'), arrow(R.mag, R.angle, '#D55E00', 'right'));
    const svg = figure(320, 320, parts.join(''), 'End view: m·r vectors');
    return { fields, preview: { kind: 'svg', svg } };
  },
});
