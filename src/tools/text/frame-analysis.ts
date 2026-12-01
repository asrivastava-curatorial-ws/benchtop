import { fmt, solve } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# A portal frame with a braced bay.  Units: m, kN, GPa, cm², cm⁴.
material E=200 A=53.8 I=5790
node A 0 0
node B 0 4
node C 6 4
node D 6 0
node E 3 4
frame A B
frame B E
frame E C
frame C D
truss A E A=12
support A fixed
support D pin
load B 15 0
udl B E 8
udl E C 8`;

interface Member {
  a: number;
  b: number;
  truss: boolean;
  e: number;
  area: number;
  inertia: number;
  udl: number;
}

export interface Model {
  names: string[];
  xy: [number, number][];
  members: Member[];
  supports: Map<number, [boolean, boolean, boolean]>;
  loads: Map<number, [number, number, number]>;
}

export function parseModel(text: string): Model {
  const names: string[] = [];
  const xy: [number, number][] = [];
  const members: Member[] = [];
  const supports = new Map<number, [boolean, boolean, boolean]>();
  const loads = new Map<number, [number, number, number]>();
  let defaults = { e: 200, area: 20, inertia: 1000 };
  const at = (name: string | undefined, line: string) => {
    const i = names.indexOf(name ?? '');
    if (i < 0) throw new Error(`Unknown node “${name}” in “${line}”. Define nodes first.`);
    return i;
  };
  const props = (words: string[]) => {
    const p = { ...defaults };
    for (const w of words) {
      const [k, v] = w.split('=');
      const value = Number(v);
      if (!Number.isFinite(value)) continue;
      if (k === 'E') p.e = value;
      if (k === 'A') p.area = value;
      if (k === 'I') p.inertia = value;
    }
    return p;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [word, ...rest] = line.split(/\s+/);
    switch ((word ?? '').toLowerCase()) {
      case 'material':
        defaults = props(rest);
        break;
      case 'node': {
        const [name, x, y] = rest;
        if (!name || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw new Error(`A node needs a name, x and y: “${line}”`);
        if (names.includes(name)) throw new Error(`Node ${name} is defined twice.`);
        names.push(name);
        xy.push([Number(x), Number(y)]);
        break;
      }
      case 'frame':
      case 'beam':
      case 'truss':
      case 'bar': {
        const p = props(rest.slice(2));
        members.push({ a: at(rest[0], line), b: at(rest[1], line), truss: word === 'truss' || word === 'bar', e: p.e, area: p.area, inertia: p.inertia, udl: 0 });
        break;
      }
      case 'support': {
        const kind = (rest[1] ?? '').toLowerCase();
        const fix: Record<string, [boolean, boolean, boolean]> = {
          fixed: [true, true, true],
          pin: [true, true, false],
          roller: [false, true, false],
          rollerx: [true, false, false],
          slide: [true, false, true],
        };
        const value = fix[kind];
        if (!value) throw new Error(`Supports are fixed, pin, roller (vertical), rollerx (horizontal) or slide: “${line}”`);
        supports.set(at(rest[0], line), value);
        break;
      }
      case 'load': {
        const [fx, fy, m] = rest.slice(1).map(Number);
        const i = at(rest[0], line);
        const old = loads.get(i) ?? [0, 0, 0];
        loads.set(i, [old[0] + (fx || 0), old[1] + (fy || 0), old[2] + (m || 0)]);
        break;
      }
      case 'udl': {
        const a = at(rest[0], line);
        const b = at(rest[1], line);
        const w = Number(rest[2]);
        const member = members.find((mm) => (mm.a === a && mm.b === b) || (mm.a === b && mm.b === a));
        if (!member) throw new Error(`No member joins ${rest[0]} and ${rest[1]}: “${line}”`);
        if (member.truss) throw new Error('A uniform load needs a frame member (a truss bar carries load only at its ends).');
        member.udl += Number.isFinite(w) ? w : 0;
        break;
      }
      default:
        throw new Error(`Unknown line “${line}”. Lines start with material, node, frame, truss, support, load or udl.`);
    }
  }
  if (members.length === 0) throw new Error('Add at least one member.');
  return { names, xy, members, supports, loads };
}

export function analyse(model: Model) {
  const n = model.xy.length;
  const nd = 3 * n;
  const k = Array.from({ length: nd }, () => new Array<number>(nd).fill(0));
  const f = new Array<number>(nd).fill(0);
  for (const [node, [fx, fy, m]] of model.loads) {
    f[3 * node] += fx;
    f[3 * node + 1] += fy;
    f[3 * node + 2] += m;
  }
  const geometry = model.members.map((m) => {
    const [x1, y1] = model.xy[m.a];
    const [x2, y2] = model.xy[m.b];
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (length === 0) throw new Error(`Members ${model.names[m.a]}–${model.names[m.b]} has zero length.`);
    const c = (x2 - x1) / length;
    const s = (y2 - y1) / length;
    const EA = m.e * 1e6 * m.area * 1e-4;
    const EI = m.e * 1e6 * m.inertia * 1e-8;
    // Local stiffness (u1 v1 θ1 u2 v2 θ2).
    const L = length;
    const kl = m.truss
      ? [
          [EA / L, 0, 0, -EA / L, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [-EA / L, 0, 0, EA / L, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
        ]
      : [
          [EA / L, 0, 0, -EA / L, 0, 0],
          [0, (12 * EI) / L ** 3, (6 * EI) / L ** 2, 0, (-12 * EI) / L ** 3, (6 * EI) / L ** 2],
          [0, (6 * EI) / L ** 2, (4 * EI) / L, 0, (-6 * EI) / L ** 2, (2 * EI) / L],
          [-EA / L, 0, 0, EA / L, 0, 0],
          [0, (-12 * EI) / L ** 3, (-6 * EI) / L ** 2, 0, (12 * EI) / L ** 3, (-6 * EI) / L ** 2],
          [0, (6 * EI) / L ** 2, (2 * EI) / L, 0, (-6 * EI) / L ** 2, (4 * EI) / L],
        ];
    const T = [
      [c, s, 0, 0, 0, 0],
      [-s, c, 0, 0, 0, 0],
      [0, 0, 1, 0, 0, 0],
      [0, 0, 0, c, s, 0],
      [0, 0, 0, -s, c, 0],
      [0, 0, 0, 0, 0, 1],
    ];
    // Fixed-end forces of a downward load w per metre of member (global −y), in local axes.
    const wAxial = -m.udl * s;
    const wPerp = -m.udl * c;
    const fef = [(wAxial * L) / 2, (wPerp * L) / 2, (wPerp * L * L) / 12, (wAxial * L) / 2, (wPerp * L) / 2, (-wPerp * L * L) / 12];
    return { m, length, c, s, kl, T, fef };
  });
  for (const g of geometry) {
    const dofs = [3 * g.m.a, 3 * g.m.a + 1, 3 * g.m.a + 2, 3 * g.m.b, 3 * g.m.b + 1, 3 * g.m.b + 2];
    // Global stiffness Tᵀ k T and equivalent nodal loads Tᵀ fef.
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        let s = 0;
        for (let p = 0; p < 6; p++) for (let q = 0; q < 6; q++) s += g.T[p][i] * g.kl[p][q] * g.T[q][j];
        k[dofs[i] as number][dofs[j] as number] += s;
      }
      let load = 0;
      for (let p = 0; p < 6; p++) load += g.T[p][i] * (g.fef[p] as number);
      f[dofs[i] as number] += load;
    }
  }
  // Rotations of nodes that only trusses meet carry nothing: hold them.
  const rotational = new Set(model.members.filter((m) => !m.truss).flatMap((m) => [m.a, m.b]));
  const fixed = new Array<boolean>(nd).fill(false);
  for (let i = 0; i < n; i++) {
    const s = model.supports.get(i);
    if (s)
      s.forEach((on, d) => {
        if (on) fixed[3 * i + d] = true;
      });
    if (!rotational.has(i)) fixed[3 * i + 2] = true;
  }
  const free = [...Array(nd).keys()].filter((i) => !fixed[i]);
  const kr = free.map((i) => free.map((j) => k[i][j] as number));
  let solved: number[];
  try {
    solved = solve(
      kr,
      free.map((i) => f[i] as number),
    );
  } catch {
    throw new Error('The structure is a mechanism (it can move without straining): add supports or members.');
  }
  const u = new Array<number>(nd).fill(0);
  free.forEach((d, i) => {
    u[d] = solved[i] as number;
  });
  const reactions = new Map<number, [number, number, number]>();
  for (const [node, s] of model.supports) {
    const r: [number, number, number] = [0, 0, 0];
    for (let d = 0; d < 3; d++) {
      if (!s[d]) continue;
      const row = 3 * node + d;
      r[d] = k[row].reduce((sum, v, j) => sum + v * (u[j] as number), 0) - (f[row] as number);
    }
    reactions.set(node, r);
  }
  const forces = geometry.map((g) => {
    const dofs = [3 * g.m.a, 3 * g.m.a + 1, 3 * g.m.a + 2, 3 * g.m.b, 3 * g.m.b + 1, 3 * g.m.b + 2];
    const ul = g.T.map((row) => row.reduce((s, v, j) => s + v * (u[dofs[j] as number] as number), 0));
    const end = g.kl.map((row, i) => row.reduce((s, v, j) => s + v * (ul[j] as number), 0) - (g.fef[i] as number));
    // Axial force positive in tension; shear and moment at each end.
    return { axial: end[3] as number, v1: end[1] as number, m1: end[2] as number, v2: end[4] as number, m2: end[5] as number, length: g.length };
  });
  return { u, reactions, forces };
}

export default defineTextTool({
  input: { label: 'Structure', sample: SAMPLE, placeholder: SAMPLE },
  output: { label: 'Results (CSV)' },
  options: [{ key: 'exaggerate', label: 'Exaggerate the deflected shape', type: 'number', default: 0, min: 0, step: 10, help: '0 picks a scale that makes it visible.' }],
  run(input, o) {
    const model = parseModel(input);
    const { u, reactions, forces } = analyse(model);
    const fields: Field[] = [];
    let maxD = 0;
    model.xy.forEach((_, i) => {
      maxD = Math.max(maxD, Math.hypot(u[3 * i] as number, u[3 * i + 1] as number));
    });
    fields.push({ label: 'Largest deflection', value: `${fmt(maxD * 1000, 4)} mm`, mono: true });
    for (const [node, r] of reactions) fields.push({ label: `Reaction at ${model.names[node]}`, value: `H ${fmt(r[0], 4)} kN, V ${fmt(r[1], 4)} kN, M ${fmt(r[2], 4)} kN·m`, mono: true });
    const rows = ['Member,Axial kN (+ tension),Shear start kN,Moment start kN·m,Shear end kN,Moment end kN·m'];
    forces.forEach((force, i) => {
      const m = model.members[i] as Member;
      rows.push([`${model.names[m.a]}-${model.names[m.b]}`, fmt(force.axial, 5), fmt(force.v1, 5), fmt(force.m1, 5), fmt(force.v2, 5), fmt(force.m2, 5)].join(','));
    });
    rows.push('', 'Node,dx mm,dy mm,rotation mrad');
    model.names.forEach((name, i) => {
      rows.push([name, fmt((u[3 * i] as number) * 1000, 5), fmt((u[3 * i + 1] as number) * 1000, 5), fmt((u[3 * i + 2] as number) * 1000, 5)].join(','));
    });
    // Drawing.
    const xs = model.xy.map((p) => p[0]);
    const ys = model.xy.map((p) => p[1]);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
    const scale = 420 / span;
    const ox = 60 - Math.min(...xs) * scale;
    const oy = 60 + Math.max(...ys) * scale;
    const k = o.exaggerate > 0 ? o.exaggerate : maxD > 0 ? (0.06 * span) / maxD : 0;
    const P = (i: number, d = 0) => [ox + (model.xy[i][0] + d * (u[3 * i] as number)) * scale, oy - (model.xy[i][1] + d * (u[3 * i + 1] as number)) * scale];
    const parts: string[] = [];
    const maxAxial = Math.max(...forces.map((x) => Math.abs(x.axial)), 1e-9);
    model.members.forEach((m, i) => {
      const [x1, y1] = P(m.a);
      const [x2, y2] = P(m.b);
      const force = forces[i]?.axial ?? 0;
      const colour = Math.abs(force) < maxAxial * 1e-3 ? '#5f6b75' : force > 0 ? '#0072B2' : '#D55E00';
      parts.push(`<line x1='${r2(x1)}' y1='${r2(y1)}' x2='${r2(x2)}' y2='${r2(y2)}' stroke='${colour}' stroke-width='${m.truss ? 2 : 4}'/>`);
      parts.push(label((x1 + x2) / 2 + 4, (y1 + y2) / 2 - 4, `${fmt(force, 3)}`, { size: 10, color: colour }));
      const [dx1, dy1] = P(m.a, k);
      const [dx2, dy2] = P(m.b, k);
      parts.push(`<line x1='${r2(dx1)}' y1='${r2(dy1)}' x2='${r2(dx2)}' y2='${r2(dy2)}' stroke='#8d99a3' stroke-dasharray='5 3'/>`);
    });
    model.xy.forEach((_, i) => {
      const [x, y] = P(i);
      parts.push(`<circle cx='${r2(x)}' cy='${r2(y)}' r='3.5' fill='#19222a'/>`);
      parts.push(label(x - 12, y - 8, model.names[i] ?? '', { size: 11, weight: 600 }));
      const s = model.supports.get(i);
      if (s)
        parts.push(
          s[2]
            ? `<rect x='${r2(x - 10)}' y='${r2(y + 4)}' width='20' height='6' fill='#5f6b75'/>`
            : `<path d='M${r2(x)} ${r2(y + 3)}l-8 12h16z' fill='none' stroke='#5f6b75' stroke-width='1.5'/>${s[0] ? '' : `<line x1='${r2(x - 9)}' y1='${r2(y + 19)}' x2='${r2(x + 9)}' y2='${r2(y + 19)}' stroke='#5f6b75'/>`}`,
        );
      const load = model.loads.get(i);
      if (load && (load[0] || load[1])) {
        const len = 36;
        const mag = Math.hypot(load[0], load[1]);
        const ux = load[0] / mag;
        const uy = -load[1] / mag;
        parts.push(`<line x1='${r2(x - ux * len)}' y1='${r2(y - uy * len)}' x2='${r2(x - ux * 6)}' y2='${r2(y - uy * 6)}' stroke='#b3261e' stroke-width='2' marker-end='url(#arrow)'/>`);
      }
    });
    const defs = "<defs><marker id='arrow' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='6' markerHeight='6' orient='auto'><path d='M0 0L10 5L0 10z' fill='#b3261e'/></marker></defs>";
    const svg = figure(560, oy + 70, defs + parts.join('') + label(60, oy + 50, `Axial force in kN: blue tension, orange compression. Dashed: deflected shape × ${fmt(k, 3)}`, { size: 11 }));
    return {
      fields,
      output: rows.join('\n'),
      preview: { kind: 'svg', svg },
      filename: 'frame-results.csv',
      warnings: ['Linear elastic, small deflections, no buckling or self-weight. Check members for strength and stability separately.'],
    };
  },
});
