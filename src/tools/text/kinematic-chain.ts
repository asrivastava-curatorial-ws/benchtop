import { frames, jacobian, parseChain, position, rpy } from '../../lib/eng/kinematics';
import { determinant, fmt, type Mat, matmul, transpose } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Denavit-Hartenberg table: type (R revolute, P prismatic), θ offset °, d, a, α °, [min max]
# A six-axis arm (lengths in mm), roughly like a small industrial robot.
R   0  290    0  -90  -165 165
R -90    0  270    0  -110 110
R   0    0   70  -90  -110 70
R   0  302    0   90  -160 160
R   0    0    0  -90  -120 120
R   0   72    0    0  -400 400`;

export default defineTextTool({
  input: { label: 'DH table', sample: SAMPLE, placeholder: SAMPLE },
  output: { label: 'Transforms' },
  options: [{ key: 'q', label: 'Joint values (° or mm, in order)', type: 'text', default: '0, 0, 0, 0, 0, 0', mono: true }],
  run(input, o) {
    const chain = parseChain(input);
    const raw = o.q
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map(Number);
    const q = chain.map((joint, i) => {
      const v = Number.isFinite(raw[i]) ? (raw[i] as number) : 0;
      return joint.type === 'R' ? (v * Math.PI) / 180 : v;
    });
    const warnings: string[] = [];
    chain.forEach((joint, i) => {
      if ((joint.min !== undefined && (q[i] as number) < joint.min) || (joint.max !== undefined && (q[i] as number) > joint.max)) warnings.push(`Joint ${i + 1} is outside its limits.`);
    });
    const all = frames(chain, q);
    const tool = all[all.length - 1] as Mat;
    const p = position(tool);
    const [roll, pitch, yaw] = rpy(tool).map((x) => (x * 180) / Math.PI) as [number, number, number];
    const j = jacobian(chain, q);
    const manipulability = chain.length >= 6 ? Math.sqrt(Math.abs(determinant(matmul(j, transpose(j))))) : Math.sqrt(Math.abs(determinant(matmul(transpose(j), j))));
    const fields: Field[] = [
      { label: 'Tool position (x, y, z)', value: p.map((x) => fmt(x, 5)).join(', '), mono: true },
      { label: 'Tool orientation (roll, pitch, yaw)', value: `${fmt(roll, 4)}°, ${fmt(pitch, 4)}°, ${fmt(yaw, 4)}°`, mono: true },
      { label: 'Reach from the base', value: fmt(Math.hypot(p[0] as number, p[1] as number, p[2] as number), 5), mono: true },
      { label: 'Manipulability (Yoshikawa)', value: fmt(manipulability, 4), mono: true, tone: manipulability < 1e-6 * Math.hypot(...p) ** chain.length ? 'warn' : undefined },
    ];
    if (manipulability < 1e-9) warnings.push('The arm is at (or very near) a singularity: some tool motions need very large joint speeds here.');
    const lines = all.map((t, i) => `${i === 0 ? 'Base' : `T0${i}`}\n${t.map((row) => row.map((x) => fmt(x, 6).padStart(12)).join(' ')).join('\n')}`);
    // Two views of the chain.
    const points = all.map(position);
    const span = Math.max(1, ...points.flat().map(Math.abs));
    const s = 130 / span;
    const view = (ox: number, a: 0 | 1, b: 1 | 2, title: string) => {
      const d = points.map((pt, i) => `${i ? 'L' : 'M'}${r2(ox + (pt[a] as number) * s)} ${r2(170 - (pt[b] as number) * s)}`).join('');
      return `${label(ox - 120, 30, title, { size: 12, weight: 600 })}<line x1='${ox - 140}' y1='170' x2='${ox + 140}' y2='170' stroke='#dfe5ea'/><line x1='${ox}' y1='40' x2='${ox}' y2='300' stroke='#dfe5ea'/><path d='${d}' fill='none' stroke='#17694e' stroke-width='4' stroke-linejoin='round'/>${points.map((pt) => `<circle cx='${r2(ox + (pt[a] as number) * s)}' cy='${r2(170 - (pt[b] as number) * s)}' r='4' fill='#19222a'/>`).join('')}`;
    };
    const svg = figure(620, 310, view(160, 0, 1, 'Top view (x, y)') + view(460, 0, 2, 'Side view (x, z)'));
    return { fields, warnings, output: lines.join('\n\n'), preview: { kind: 'svg', svg } };
  },
});
