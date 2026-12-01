import { frames, type Joint, jacobian, parseChain, position, solveIk } from '../../lib/eng/kinematics';
import { fmt, type Mat, rng } from '../../lib/eng/num';
import { COLORS, type XYSeries, xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const PRESETS: Record<string, { name: string; dh: string; q: string; target: string }> = {
  planar2: { name: 'Planar two-link arm', dh: 'R 0 0 300 0 -170 170\nR 0 0 250 0 -170 170', q: '30, 45', target: '350, 200, 0' },
  planar3: { name: 'Planar three-link arm', dh: 'R 0 0 250 0\nR 0 0 200 0\nR 0 0 100 0', q: '20, 30, 30', target: '300, 300, 0' },
  scara: { name: 'SCARA', dh: 'R 0 200 250 0 -150 150\nR 0 0 200 180 -145 145\nP 0 0 0 0 0 150\nR 0 0 0 0 -360 360', q: '30, 60, 50, 0', target: '300, 150, 120' },
  arm6: {
    name: 'Six-axis industrial arm',
    dh: 'R 0 290 0 -90 -165 165\nR -90 0 270 0 -110 110\nR 0 0 70 -90 -110 70\nR 0 302 0 90 -160 160\nR 0 0 0 -90 -120 120\nR 0 72 0 0 -400 400',
    q: '0, 10, 20, 0, 30, 0',
    target: '350, 100, 450',
  },
};

export default defineTextTool({
  input: { label: 'DH table (R/P, θ°, d, a, α°, limits)', sample: PRESETS.planar2?.dh, placeholder: 'R 0 0 300 0' },
  output: { label: 'Joint solution' },
  options: [
    {
      key: 'preset',
      label: 'Example robot',
      type: 'select',
      choices: [{ value: 'none', label: 'As typed' }, ...Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.name }))],
      default: 'none',
    },
    {
      key: 'mode',
      label: 'Solve',
      type: 'segmented',
      choices: [
        { value: 'fk', label: 'Forward (joints → tool)' },
        { value: 'ik', label: 'Inverse (tool → joints)' },
      ],
      default: 'ik',
    },
    { key: 'q', label: 'Joint values (° or mm)', type: 'text', default: '30, 45', mono: true },
    { key: 'target', label: 'Target position x, y, z', type: 'text', default: '350, 200, 0', mono: true, showIf: (v) => v.mode === 'ik' },
    { key: 'workspace', label: 'Plot the reachable workspace', type: 'toggle', default: true },
  ],
  run(input, o) {
    const preset = PRESETS[o.preset];
    const chain = parseChain(preset ? preset.dh : input);
    const nums = (text: string) =>
      text
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map(Number);
    const toRad = (j: Joint, v: number) => (j.type === 'R' ? (v * Math.PI) / 180 : v);
    const fromRad = (j: Joint, v: number) => (j.type === 'R' ? (v * 180) / Math.PI : v);
    const q0 = chain.map((j, i) => toRad(j, nums(preset ? preset.q : o.q)[i] ?? 0));
    const fields: Field[] = [];
    const warnings: string[] = [];
    let q = q0;
    if (o.mode === 'ik') {
      const target = nums(preset ? preset.target : o.target);
      const goal = [target[0] ?? 0, target[1] ?? 0, target[2] ?? 0];
      // Several starting guesses: different solutions (elbow up and down) are found from different starts.
      const random = rng(7);
      const solutions: { q: number[]; error: number }[] = [];
      for (let attempt = 0; attempt < 12; attempt++) {
        const start =
          attempt === 0 ? q0 : chain.map((j) => (j.min !== undefined && j.max !== undefined ? j.min + random() * (j.max - j.min) : j.type === 'R' ? (random() - 0.5) * 2 * Math.PI : random() * 100));
        const r = solveIk(chain, goal, start);
        if (r.converged && !solutions.some((s) => s.q.every((v, k) => Math.abs(v - (r.q[k] as number)) < 1e-3))) solutions.push({ q: r.q, error: r.error });
      }
      if (!solutions.length) {
        const r = solveIk(chain, goal, q0);
        warnings.push(`The target is out of reach (closest approach ${fmt(r.error, 4)} away).`);
        q = r.q;
      } else {
        q = (solutions[0] as { q: number[] }).q;
        solutions.forEach((s, i) => {
          fields.push({
            label: `Solution ${i + 1}`,
            value: s.q.map((v, k) => `${fmt(fromRad(chain[k] as Joint, v), 5)}${(chain[k] as Joint).type === 'R' ? '°' : ''}`).join(', '),
            mono: true,
            tone: i === 0 ? 'ok' : undefined,
          });
        });
      }
    }
    const all = frames(chain, q);
    const tip = position(all[all.length - 1] as Mat);
    fields.unshift({ label: 'Tool position', value: tip.map((v) => fmt(v, 5)).join(', '), mono: true });
    const j = jacobian(chain, q);
    const reach = j.slice(0, 2).map((row) => Math.hypot(...row));
    fields.push({ label: 'Tool speed per joint speed (x, y)', value: reach.map((v) => fmt(v, 4)).join(', '), mono: true });
    // Arm and workspace in the x-y plane (top view).
    const arm = all.map(position).map((p) => [p[0] as number, p[1] as number] as [number, number]);
    const series: XYSeries[] = [{ name: 'arm', points: arm, markers: true, width: 4, color: COLORS[2] }];
    if (o.workspace) {
      const random = rng(3);
      const cloud: [number, number][] = [];
      for (let i = 0; i < 1500; i++) {
        const sampleQ = chain.map((jj) => (jj.min !== undefined && jj.max !== undefined ? jj.min + random() * (jj.max - jj.min) : jj.type === 'R' ? (random() - 0.5) * 2 * Math.PI : random() * 100));
        const p = position(frames(chain, sampleQ).at(-1) as Mat);
        cloud.push([p[0] as number, p[1] as number]);
      }
      series.unshift({ name: 'reachable', points: cloud, scatter: true, color: '#b4bec6' });
    }
    const svg = xyPlot(series, { title: 'Top view (x, y)', xLabel: 'x', yLabel: 'y', equal: true });
    return { fields, warnings, output: q.map((v, k) => `${k + 1}: ${fmt(fromRad(chain[k] as Joint, v), 6)}`).join('\n'), preview: { kind: 'svg', svg } };
  },
});
