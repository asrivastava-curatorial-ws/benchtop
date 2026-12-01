import { fmt } from '../../lib/eng/num';
import { esc, figure, label, r2, viridis } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Solves K u = f for a symmetric positive-definite banded K (lower band stored row by row). */
export function bandedCholesky(n: number, band: number, entry: (i: number, j: number) => number, f: Float64Array): Float64Array {
  const w = band + 1;
  const l = new Float64Array(n * w);
  const at = (i: number, j: number) => i * w + (i - j);
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - band); j <= i; j++) {
      let s = entry(i, j);
      for (let k = Math.max(0, i - band, j - band); k < j; k++) s -= (l[at(i, k)] as number) * (l[at(j, k)] as number);
      if (i === j) {
        if (s <= 0) throw new Error('The model is not held still: add supports so it cannot move or turn freely.');
        l[at(i, i)] = Math.sqrt(s);
      } else l[at(i, j)] = s / (l[at(j, j)] as number);
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = f[i] as number;
    for (let k = Math.max(0, i - band); k < i; k++) s -= (l[at(i, k)] as number) * (y[k] as number);
    y[i] = s / (l[at(i, i)] as number);
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i] as number;
    for (let k = i + 1; k <= Math.min(n - 1, i + band); k++) s -= (l[at(k, i)] as number) * (x[k] as number);
    x[i] = s / (l[at(i, i)] as number);
  }
  return x;
}

export interface PlateModel {
  width: number;
  height: number;
  nx: number;
  ny: number;
  thickness: number;
  /** MPa (N/mm²). */
  e: number;
  nu: number;
  hole: { x: number; y: number; r: number } | null;
  support: 'left' | 'bottom' | 'left-roller';
  load: 'shear' | 'tension' | 'top';
  /** Newtons, total. */
  force: number;
}

export function solvePlate(m: PlateModel) {
  const nodesX = m.nx + 1;
  const nodesY = m.ny + 1;
  const node = (i: number, j: number) => i * nodesY + j;
  const xy: [number, number][] = [];
  for (let i = 0; i < nodesX; i++) for (let j = 0; j < nodesY; j++) xy.push([(m.width * i) / m.nx, (m.height * j) / m.ny]);
  const elements: [number, number, number][] = [];
  for (let i = 0; i < m.nx; i++)
    for (let j = 0; j < m.ny; j++) {
      const a = node(i, j);
      const b = node(i + 1, j);
      const c = node(i + 1, j + 1);
      const d = node(i, j + 1);
      for (const tri of [
        [a, b, c],
        [a, c, d],
      ] as [number, number, number][]) {
        if (m.hole) {
          const cx = (xy[tri[0]][0] + xy[tri[1]][0] + xy[tri[2]][0]) / 3;
          const cy = (xy[tri[0]][1] + xy[tri[1]][1] + xy[tri[2]][1]) / 3;
          if (Math.hypot(cx - m.hole.x, cy - m.hole.y) < m.hole.r) continue;
        }
        elements.push(tri);
      }
    }
  const used = new Set(elements.flat());
  const k0 = m.e / (1 - m.nu * m.nu);
  const D = [
    [k0, k0 * m.nu, 0],
    [k0 * m.nu, k0, 0],
    [0, 0, (k0 * (1 - m.nu)) / 2],
  ];
  const nd = xy.length * 2;
  // Fixed degrees of freedom.
  const fixed = new Uint8Array(nd);
  xy.forEach(([x, y], n) => {
    if (!used.has(n)) {
      fixed[2 * n] = 1;
      fixed[2 * n + 1] = 1;
    }
    if (m.support === 'left' && x === 0) fixed[2 * n] = fixed[2 * n + 1] = 1;
    if (m.support === 'bottom' && y === 0) fixed[2 * n] = fixed[2 * n + 1] = 1;
    if (m.support === 'left-roller' && x === 0) {
      fixed[2 * n] = 1;
      if (y === 0) fixed[2 * n + 1] = 1;
    }
  });
  // Loads, shared along the loaded edge in proportion to each node's tributary length.
  const f = new Float64Array(nd);
  const edge = xy.map(([x, y], n) => ({ n, x, y })).filter(({ x, y, n }) => used.has(n) && (m.load === 'top' ? y === m.height : x === m.width));
  const span = m.load === 'top' ? m.width : m.height;
  const spacing = m.load === 'top' ? m.width / m.nx : m.height / m.ny;
  for (const { n, x, y } of edge) {
    const along = m.load === 'top' ? x : y;
    const share = (along === 0 || Math.abs(along - span) < 1e-9 ? 0.5 : 1) * (spacing / span);
    if (m.load === 'tension') f[2 * n] = (f[2 * n] as number) + m.force * share;
    else f[2 * n + 1] = (f[2 * n + 1] as number) - m.force * share;
  }
  // Number the free degrees of freedom in order, so the band stays narrow.
  const index = new Int32Array(nd).fill(-1);
  let free = 0;
  for (let i = 0; i < nd; i++) if (!fixed[i]) index[i] = free++;
  const stiffness = new Map<number, number>();
  let band = 0;
  const elementB: number[][][] = [];
  const areas: number[] = [];
  for (const [p, q, r] of elements) {
    const [x1, y1] = xy[p];
    const [x2, y2] = xy[q];
    const [x3, y3] = xy[r];
    const area = 0.5 * ((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1));
    const b = [y2 - y3, y3 - y1, y1 - y2];
    const c = [x3 - x2, x1 - x3, x2 - x1];
    const B = [[b[0], 0, b[1], 0, b[2], 0].map((v) => v / (2 * area)), [0, c[0], 0, c[1], 0, c[2]].map((v) => v / (2 * area)), [c[0], b[0], c[1], b[1], c[2], b[2]].map((v) => v / (2 * area))];
    elementB.push(B);
    areas.push(area);
    const dofs = [2 * p, 2 * p + 1, 2 * q, 2 * q + 1, 2 * r, 2 * r + 1];
    for (let a = 0; a < 6; a++)
      for (let bb = 0; bb < 6; bb++) {
        const ia = index[dofs[a] as number] as number;
        const ib = index[dofs[bb] as number] as number;
        if (ia < 0 || ib < 0 || ib > ia) continue;
        let s = 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += (B[i] as number[])[a] * (D[i] as number[])[j] * (B[j] as number[])[bb];
        const key = ia * free + ib;
        stiffness.set(key, (stiffness.get(key) ?? 0) + s * area * m.thickness);
        band = Math.max(band, ia - ib);
      }
  }
  const rhs = new Float64Array(free);
  for (let i = 0; i < nd; i++) if (index[i] >= 0) rhs[index[i] as number] = f[i] as number;
  const solved = bandedCholesky(free, band, (i, j) => stiffness.get(i * free + j) ?? 0, rhs);
  const u = new Float64Array(nd);
  for (let i = 0; i < nd; i++) if (index[i] >= 0) u[i] = solved[index[i] as number] as number;
  const stresses = elements.map(([p, q, r], e) => {
    const ue = [u[2 * p], u[2 * p + 1], u[2 * q], u[2 * q + 1], u[2 * r], u[2 * r + 1]] as number[];
    const strain = (elementB[e] as number[][]).map((row) => row.reduce((s, v, k) => s + v * (ue[k] as number), 0));
    const [sx, sy, txy] = D.map((row) => row.reduce((s, v, k) => s + v * (strain[k] as number), 0)) as [number, number, number];
    return { sx, sy, txy, vm: Math.sqrt(sx * sx - sx * sy + sy * sy + 3 * txy * txy) };
  });
  return { xy, elements, u, stresses, dofs: free, band };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'width', label: 'Plate length (x)', type: 'number', default: 200, min: 1, step: 1, unit: 'mm' },
    { key: 'height', label: 'Plate depth (y)', type: 'number', default: 50, min: 1, step: 1, unit: 'mm' },
    { key: 'thickness', label: 'Thickness', type: 'number', default: 10, min: 0.1, step: 0.5, unit: 'mm' },
    {
      key: 'material',
      label: 'Material',
      type: 'select',
      choices: [
        { value: '200,0.3', label: 'Steel (E 200 GPa, ν 0.30)' },
        { value: '193,0.29', label: 'Stainless steel (193 GPa, 0.29)' },
        { value: '69,0.33', label: 'Aluminium (69 GPa, 0.33)' },
        { value: '110,0.34', label: 'Copper (110 GPa, 0.34)' },
        { value: '114,0.34', label: 'Titanium alloy (114 GPa, 0.34)' },
        { value: '3,0.35', label: 'Acrylic (3 GPa, 0.35)' },
        { value: '12,0.3', label: 'Timber along grain (12 GPa, 0.30)' },
      ],
      default: '200,0.3',
    },
    {
      key: 'support',
      label: 'Supports',
      type: 'select',
      choices: [
        { value: 'left', label: 'Left edge fixed (cantilever)' },
        { value: 'left-roller', label: 'Left edge on rollers, corner pinned' },
        { value: 'bottom', label: 'Bottom edge fixed' },
      ],
      default: 'left',
    },
    {
      key: 'load',
      label: 'Load',
      type: 'select',
      choices: [
        { value: 'shear', label: 'Downward on the right edge' },
        { value: 'tension', label: 'Pull on the right edge' },
        { value: 'top', label: 'Downward on the top edge' },
      ],
      default: 'shear',
    },
    { key: 'force', label: 'Total force', type: 'number', default: 5000, step: 100, unit: 'N' },
    { key: 'hole', label: 'Circular hole', type: 'toggle', default: false },
    { key: 'hx', label: 'Hole centre x', type: 'number', default: 100, min: 0, step: 1, unit: 'mm', showIf: (v) => v.hole === true },
    { key: 'hy', label: 'Hole centre y', type: 'number', default: 25, min: 0, step: 1, unit: 'mm', showIf: (v) => v.hole === true },
    { key: 'hr', label: 'Hole radius', type: 'number', default: 10, min: 0.1, step: 0.5, unit: 'mm', showIf: (v) => v.hole === true },
    {
      key: 'mesh',
      label: 'Mesh',
      type: 'select',
      choices: [
        { value: '20', label: 'Coarse (20 along)' },
        { value: '40', label: 'Medium (40 along)' },
        { value: '80', label: 'Fine (80 along)' },
      ],
      default: '40',
    },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const [eGpa, nu] = o.material.split(',').map(Number) as [number, number];
    const nx = Number(o.mesh);
    const ny = Math.max(2, Math.round((nx * o.height) / o.width));
    const model: PlateModel = {
      width: o.width,
      height: o.height,
      nx,
      ny: Math.min(ny, 60),
      thickness: o.thickness,
      e: eGpa * 1000,
      nu,
      hole: o.hole ? { x: o.hx, y: o.hy, r: o.hr } : null,
      support: o.support as PlateModel['support'],
      load: o.load as PlateModel['load'],
      force: o.force,
    };
    const result = solvePlate(model);
    let maxU = 0;
    let maxAt = 0;
    result.xy.forEach((_, n) => {
      const d = Math.hypot(result.u[2 * n] as number, result.u[2 * n + 1] as number);
      if (d > maxU) {
        maxU = d;
        maxAt = n;
      }
    });
    const vms = result.stresses.map((s) => s.vm);
    const maxVm = Math.max(...vms);
    const maxElement = vms.indexOf(maxVm);
    const fields: Field[] = [
      { label: 'Largest displacement', value: `${fmt(maxU, 4)} mm at (${fmt(result.xy[maxAt][0], 4)}, ${fmt(result.xy[maxAt][1], 4)})`, mono: true },
      { label: 'Largest von Mises stress', value: `${fmt(maxVm, 4)} MPa`, mono: true },
      { label: 'Elements and unknowns', value: `${result.elements.length} triangles, ${result.dofs} equations`, mono: true },
    ];
    const s = result.stresses[maxElement];
    if (s) fields.push({ label: 'Stress where it peaks', value: `σx ${fmt(s.sx, 4)}, σy ${fmt(s.sy, 4)}, τxy ${fmt(s.txy, 4)} MPa`, mono: true });
    if (!o.hole && o.support === 'left' && o.load === 'shear') {
      const i = (o.thickness * o.height ** 3) / 12;
      const beam = (o.force * o.width ** 3) / (3 * model.e * i) + (o.force * o.width) / ((model.e / (2 * (1 + nu))) * (5 / 6) * o.thickness * o.height);
      fields.push({ label: 'Beam theory (with shear) tip deflection', value: `${fmt(beam, 4)} mm, for comparison`, mono: true });
      fields.push({ label: 'Beam theory root bending stress', value: `${fmt((o.force * o.width * (o.height / 2)) / i, 4)} MPa`, mono: true });
    }
    // Drawing: deformed mesh coloured by von Mises stress.
    const w = 620;
    const scale = (w - 120) / Math.max(o.width, o.height * 2);
    const exaggerate = maxU > 0 ? (0.08 * Math.max(o.width, o.height)) / maxU : 0;
    const ox = 40;
    const oy = 40 + o.height * scale + 0.1 * Math.max(o.width, o.height) * scale;
    const p = (n: number, k: number) => [ox + (result.xy[n][0] + k * (result.u[2 * n] as number)) * scale, oy - (result.xy[n][1] + k * (result.u[2 * n + 1] as number)) * scale];
    const parts: string[] = [];
    result.elements.forEach(([a, b, c], e) => {
      const pts = [a, b, c].map((n) => p(n, exaggerate).map(r2).join(',')).join(' ');
      parts.push(`<polygon points='${pts}' fill='${viridis((result.stresses[e]?.vm ?? 0) / (maxVm || 1))}' stroke='${viridis((result.stresses[e]?.vm ?? 0) / (maxVm || 1))}' stroke-width='0.4'/>`);
    });
    parts.push(`<rect x='${ox}' y='${r2(oy - o.height * scale)}' width='${r2(o.width * scale)}' height='${r2(o.height * scale)}' fill='none' stroke='#8d99a3' stroke-dasharray='4 3'/>`);
    const height = oy + 60;
    for (let i = 0; i <= 10; i++) parts.push(`<rect x='${40 + i * 30}' y='${r2(height - 34)}' width='30' height='10' fill='${viridis(i / 10)}'/>`);
    parts.push(label(40, height - 40, `von Mises stress, 0 to ${fmt(maxVm, 3)} MPa; displacements × ${fmt(exaggerate, 3)}`, { size: 11 }));
    const svg = figure(w, height, parts.join(''), esc('Plane stress, constant-strain triangles'));
    return {
      fields,
      warnings: [
        'Plane-stress model with linear triangles: stresses near holes and corners converge slowly, so compare a finer mesh before relying on a peak value. A teaching and screening tool, not a design approval.',
      ],
      preview: { kind: 'svg', svg },
    };
  },
});
