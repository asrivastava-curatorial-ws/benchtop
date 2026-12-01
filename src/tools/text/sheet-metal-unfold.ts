import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export interface Bend {
  readonly angle: number;
  readonly ba: number;
  readonly bd: number;
  readonly ossb: number;
  readonly issb: number;
}

/** Bend allowance, setbacks and deduction for one bend (angle in degrees of bend, 90 for an L). */
export function bendValues(angleDeg: number, radius: number, thickness: number, k: number): Bend {
  const a = (Math.abs(angleDeg) * Math.PI) / 180;
  const ba = a * (radius + k * thickness);
  const ossb = Math.tan(a / 2) * (radius + thickness);
  const issb = Math.tan(a / 2) * radius;
  return { angle: angleDeg, ba, bd: 2 * ossb - ba, ossb, issb };
}

export default defineTextTool({
  input: false,
  output: { label: 'Bend table (CSV)' },
  options: [
    {
      key: 'flanges',
      label: 'Flanges in order (length, then the bend that follows)',
      type: 'list',
      item: [
        { key: 'length', label: 'Flange length', type: 'number', default: 30, min: 0, step: 0.5, unit: 'mm' },
        { key: 'angle', label: 'Bend after it (0 for the last)', type: 'number', default: 90, min: -180, max: 180, step: 1, unit: '°' },
      ],
      default: [
        { length: 25, angle: 90 },
        { length: 60, angle: 90 },
        { length: 25, angle: -90 },
        { length: 15, angle: 0 },
      ],
      min: 2,
      max: 24,
      itemLabel: 'Flange',
    },
    {
      key: 'dims',
      label: 'Flange lengths are measured',
      type: 'segmented',
      choices: [
        { value: 'outside', label: 'To the outside' },
        { value: 'inside', label: 'To the inside' },
      ],
      default: 'outside',
    },
    { key: 'thickness', label: 'Thickness', type: 'number', default: 2, min: 0.1, step: 0.1, unit: 'mm' },
    { key: 'radius', label: 'Inside bend radius', type: 'number', default: 2, min: 0, step: 0.1, unit: 'mm' },
    {
      key: 'k',
      label: 'K-factor',
      type: 'number',
      default: 0.42,
      min: 0.1,
      max: 0.5,
      step: 0.01,
      help: 'Where the neutral axis lies: about 0.33 for tight bends in soft metal, 0.42–0.45 for air bending of mild steel, 0.5 for large radii.',
    },
    { key: 'width', label: 'Part width (for the drawing)', type: 'number', default: 80, min: 1, step: 1, unit: 'mm' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const flanges = o.flanges.map((f) => ({ length: Number(f.length) || 0, angle: Number(f.angle) || 0 }));
    const t = o.thickness;
    const bends = flanges
      .slice(0, -1)
      .map((f) => bendValues(f.angle, o.radius, t, o.k))
      .filter((b) => b.angle !== 0);
    const total = flanges.reduce((s, f) => s + f.length, 0);
    const outside = o.dims === 'outside';
    const flat = outside ? total - bends.reduce((s, b) => s + b.bd, 0) : total - bends.reduce((s, b) => s + 2 * b.issb - b.ba, 0);
    const warnings: string[] = [];
    // Straight (flat) part of each flange: its length less the setbacks of the bends at its ends.
    const setback = (b: Bend | undefined) => (b ? (outside ? b.ossb : b.issb) : 0);
    const bendAfter = flanges.map((f) => (f.angle !== 0 ? bendValues(f.angle, o.radius, t, o.k) : undefined));
    const straights = flanges.map((f, i) => f.length - setback(bendAfter[i]) - setback(i > 0 ? bendAfter[i - 1] : undefined));
    straights.forEach((s, i) => {
      if (s < 0) warnings.push(`Flange ${i + 1} is shorter than its bends need (${fmt(-s, 3)} mm too short).`);
      else if (s < 2 * t && i > 0 && i < flanges.length - 1) warnings.push(`Flange ${i + 1} has under twice the thickness of flat material; check that the press brake can form it.`);
    });
    if (o.radius < 0.5 * t) warnings.push('An inside radius below half the thickness risks cracking in most metals.');

    // Formed profile: walk the centreline.
    const parts: string[] = [];
    let x = 0;
    let y = 0;
    let heading = 0;
    const path: [number, number][] = [[0, 0]];
    const rc = o.radius + t / 2;
    flanges.forEach((f, i) => {
      const s = Math.max(0, straights[i] as number);
      x += s * Math.cos(heading);
      y += s * Math.sin(heading);
      path.push([x, y]);
      const b = bendAfter[i];
      if (b && i < flanges.length - 1) {
        const turn = (f.angle * Math.PI) / 180;
        const steps = 12;
        // Centre of the arc lies to the side of the turn.
        const side = Math.sign(turn);
        const cx = x - side * rc * Math.sin(heading);
        const cy = y + side * rc * Math.cos(heading);
        for (let k = 1; k <= steps; k++) {
          const h = heading + (turn * k) / steps;
          path.push([cx + side * rc * Math.sin(h), cy - side * rc * Math.cos(h)]);
        }
        heading += turn;
        x = (path[path.length - 1] as [number, number])[0];
        y = (path[path.length - 1] as [number, number])[1];
      }
    });
    const xs = path.map((p) => p[0]);
    const ys = path.map((p) => p[1]);
    const spanX = Math.max(...xs) - Math.min(...xs) || 1;
    const spanY = Math.max(...ys) - Math.min(...ys) || 1;
    const scale = Math.min(260 / spanX, 200 / spanY);
    const ox = 30 - Math.min(...xs) * scale;
    const oy = 250 + Math.min(...ys) * scale;
    const d = path.map(([px, py], i) => `${i ? 'L' : 'M'}${r2(ox + px * scale)} ${r2(oy - py * scale)}`).join('');
    parts.push(label(30, 40, 'Formed (side view)', { size: 12, weight: 600 }));
    parts.push(`<path d='${d}' fill='none' stroke='#17694e' stroke-width='${r2(Math.max(1.5, t * scale))}' stroke-linejoin='round'/>`);

    // Flat pattern with bend lines.
    const fx = 340;
    const fw = 300;
    const fScale = fw / Math.max(flat, 1);
    const fh = Math.min(200, o.width * fScale);
    parts.push(label(fx, 40, `Flat pattern ${fmt(flat, 5)} × ${fmt(o.width, 4)} mm`, { size: 12, weight: 600 }));
    parts.push(`<rect x='${fx}' y='60' width='${r2(fw)}' height='${r2(fh)}' fill='#eef6f2' stroke='#19222a'/>`);
    let along = 0;
    const rows = [['Bend', 'Angle °', 'Bend allowance', 'Outside setback', 'Bend deduction', 'Bend line from start'].join(',')];
    let n = 0;
    flanges.forEach((_, i) => {
      along += Math.max(0, straights[i] as number);
      const b = bendAfter[i];
      if (b && i < flanges.length - 1) {
        n++;
        const start = along;
        const centre = along + b.ba / 2;
        along += b.ba;
        for (const [pos, dash] of [
          [start, '2 2'],
          [centre, '6 3'],
          [along, '2 2'],
        ] as const)
          parts.push(`<line x1='${r2(fx + pos * fScale)}' y1='60' x2='${r2(fx + pos * fScale)}' y2='${r2(60 + fh)}' stroke='${dash === '6 3' ? '#b3261e' : '#8d99a3'}' stroke-dasharray='${dash}'/>`);
        parts.push(label(fx + centre * fScale, 74 + fh, `${b.angle > 0 ? 'up' : 'down'} ${Math.abs(b.angle)}°`, { size: 10, anchor: 'middle' }));
        rows.push([n, b.angle, fmt(b.ba, 5), fmt(b.ossb, 5), fmt(b.bd, 5), fmt(centre, 6)].join(','));
      }
    });
    const svg = figure(660, 290, parts.join(''));
    const fields: Field[] = [
      { label: 'Flat length', value: `${fmt(flat, 6)} mm`, mono: true, tone: 'ok' },
      { label: 'Sum of flange lengths', value: `${fmt(total, 6)} mm`, mono: true },
      { label: 'Bends', value: String(bends.length) },
      ...bends.map((b, i) => ({ label: `Bend ${i + 1} (${b.angle}°)`, value: `allowance ${fmt(b.ba, 4)}, deduction ${fmt(b.bd, 4)} mm`, mono: true })),
    ];
    return { fields, warnings, output: rows.join('\n'), preview: { kind: 'svg', svg }, filename: 'bends.csv' };
  },
});
