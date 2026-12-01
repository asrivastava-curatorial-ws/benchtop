import type { MathNode } from 'mathjs';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Drag on a sphere: name = unit or quantity
F = force
rho = density
v = velocity
D = m
mu = Pa*s`;

const BASE = ['M', 'L', 'T', 'I', 'Θ', 'J', 'N'];
type Dim = number[];

const QUANTITIES: Record<string, string> = {
  force: 'N',
  pressure: 'Pa',
  stress: 'Pa',
  velocity: 'm/s',
  speed: 'm/s',
  acceleration: 'm/s^2',
  gravity: 'm/s^2',
  density: 'kg/m^3',
  viscosity: 'Pa*s',
  'dynamic viscosity': 'Pa*s',
  'kinematic viscosity': 'm^2/s',
  energy: 'J',
  work: 'J',
  heat: 'J',
  power: 'W',
  frequency: 'Hz',
  length: 'm',
  diameter: 'm',
  distance: 'm',
  mass: 'kg',
  time: 's',
  temperature: 'K',
  current: 'A',
  voltage: 'V',
  resistance: 'ohm',
  charge: 'C',
  area: 'm^2',
  volume: 'm^3',
  flow: 'm^3/s',
  'volume flow': 'm^3/s',
  'mass flow': 'kg/s',
  'surface tension': 'N/m',
  'thermal conductivity': 'W/(m*K)',
  'heat transfer coefficient': 'W/(m^2*K)',
  'specific heat': 'J/(kg*K)',
  'angular velocity': '1/s',
  torque: 'N*m',
  moment: 'N*m',
  dimensionless: '1',
  strain: '1',
  angle: '1',
};

async function dimOf(text: string): Promise<Dim> {
  const math = (await import('mathjs')) as unknown as { unit: (t: string) => { dimensions: number[] } };
  const spec = QUANTITIES[text.trim().toLowerCase()] ?? text.trim();
  if (spec === '1' || spec === '' || spec === '-') return BASE.map(() => 0);
  let unit: { dimensions: number[] };
  try {
    unit = math.unit(`1 ${spec}`);
  } catch {
    throw new ToolError(`"${text}" is not a unit or a known quantity (try kg/m^3, N, Pa*s, force, density…).`);
  }
  // math.js order: mass, length, time, current, temperature, luminous intensity, amount.
  return BASE.map((_, i) => unit.dimensions[i] ?? 0);
}

const add = (a: Dim, b: Dim, k = 1): Dim => a.map((v, i) => v + k * (b[i] ?? 0));
const same = (a: Dim, b: Dim): boolean => a.every((v, i) => Math.abs(v - (b[i] ?? 0)) < 1e-9);
export const show = (d: Dim): string => {
  const parts = BASE.map((b, i) => [b, d[i] ?? 0] as const)
    .filter(([, e]) => Math.abs(e) > 1e-9)
    .map(([b, e]) => (e === 1 ? b : `${b}^${Number.isInteger(e) ? e : e.toFixed(3)}`));
  return parts.length ? parts.join('·') : '1 (dimensionless)';
};

/** Dimension of an expression; reports terms that are added but do not match. */
export function dimensionOf(node: MathNode, vars: Map<string, Dim>, problems: string[]): Dim {
  const zero = BASE.map(() => 0);
  const n = node as unknown as { type: string; name?: string; op?: string; fn?: string | { name: string }; args?: MathNode[]; content?: MathNode; value?: unknown; toString(): string };
  switch (n.type) {
    case 'ConstantNode':
      return zero;
    case 'SymbolNode': {
      const d = vars.get(n.name ?? '');
      if (!d) {
        if (!['pi', 'e'].includes(n.name ?? '')) problems.push(`"${n.name}" has no unit; it is treated as dimensionless.`);
        return zero;
      }
      return d;
    }
    case 'ParenthesisNode':
      return n.content ? dimensionOf(n.content, vars, problems) : zero;
    case 'OperatorNode': {
      const args = n.args ?? [];
      const a = args[0] ? dimensionOf(args[0], vars, problems) : zero;
      if (args.length === 1) return a;
      const b = args[1] ? dimensionOf(args[1], vars, problems) : zero;
      switch (n.op) {
        case '*':
          return add(a, b);
        case '/':
          return add(a, b, -1);
        case '^': {
          if (!same(b, zero)) problems.push(`The exponent in ${n.toString()} has units.`);
          let exponent = Number.NaN;
          try {
            exponent = Number((args[1] as unknown as { evaluate: () => unknown; compile: () => { evaluate: () => unknown } }).compile().evaluate());
          } catch {
            exponent = Number.NaN;
          }
          if (!Number.isFinite(exponent)) {
            if (!same(a, zero)) problems.push(`${n.toString()}: a quantity with units needs a numeric exponent.`);
            return zero;
          }
          return a.map((v) => v * exponent);
        }
        case '+':
        case '-':
          if (!same(a, b)) problems.push(`${n.toString()} adds ${show(a)} to ${show(b)}.`);
          return a;
        default:
          return a;
      }
    }
    case 'FunctionNode': {
      const name = typeof n.fn === 'string' ? n.fn : (n.fn?.name ?? '');
      const args = (n.args ?? []).map((x) => dimensionOf(x, vars, problems));
      const a = args[0] ?? zero;
      if (name === 'sqrt') return a.map((v) => v / 2);
      if (name === 'cbrt') return a.map((v) => v / 3);
      if (name === 'abs') return a;
      if (!same(a, zero)) problems.push(`${name}(…) needs a dimensionless argument but gets ${show(a)}.`);
      return zero;
    }
    default:
      return zero;
  }
}

/** Buckingham π groups: exponents for each group, using the first independent variables as repeating ones. */
export function piGroups(names: string[], dims: Dim[]): { repeating: string[]; groups: Map<string, number>[] } {
  const rows = BASE.map((_, i) => i).filter((i) => dims.some((d) => Math.abs(d[i] ?? 0) > 1e-9));
  const matrix = (cols: number[]): number[][] => rows.map((r) => cols.map((c) => dims[c]?.[r] ?? 0));
  const rank = (m: number[][]): number => {
    const a = m.map((r) => [...r]);
    let rk = 0;
    const cols = a[0]?.length ?? 0;
    for (let c = 0; c < cols && rk < a.length; c++) {
      let p = rk;
      while (p < a.length && Math.abs(a[p]?.[c] ?? 0) < 1e-9) p++;
      if (p === a.length) continue;
      [a[rk], a[p]] = [a[p] as number[], a[rk] as number[]];
      for (let i = 0; i < a.length; i++) {
        if (i === rk) continue;
        const f = (a[i]?.[c] ?? 0) / (a[rk]?.[c] ?? 1);
        (a[i] as number[]).forEach((_, j) => {
          (a[i] as number[])[j] = ((a[i] as number[])[j] ?? 0) - f * ((a[rk] as number[])[j] ?? 0);
        });
      }
      rk++;
    }
    return rk;
  };
  const total = rank(matrix(names.map((_, i) => i)));
  const repeating: number[] = [];
  for (let i = 0; i < names.length && repeating.length < total; i++) if (rank(matrix([...repeating, i])) > repeating.length) repeating.push(i);
  const groups: Map<string, number>[] = [];
  for (let i = 0; i < names.length; i++) {
    if (repeating.includes(i)) continue;
    // Solve R·a = −d_i in least squares (exact when consistent).
    const R = matrix(repeating);
    const d = rows.map((r) => -(dims[i]?.[r] ?? 0));
    const RtR = repeating.map((_, a) => repeating.map((__, b) => R.reduce((s, row) => s + (row[a] ?? 0) * (row[b] ?? 0), 0)));
    const Rtd = repeating.map((_, a) => R.reduce((s, row, k) => s + (row[a] ?? 0) * (d[k] ?? 0), 0));
    const x = gauss(RtR, Rtd);
    // Scale to the smallest whole numbers.
    let scale = 1;
    for (const s of [1, 2, 3, 4, 6, 12])
      if (x.every((v) => Math.abs(v * s - Math.round(v * s)) < 1e-6)) {
        scale = s;
        break;
      }
    const group = new Map<string, number>([[names[i] ?? '', scale]]);
    repeating.forEach((r, k) => {
      const e = Math.round((x[k] ?? 0) * scale * 1e6) / 1e6;
      if (Math.abs(e) > 1e-9) group.set(names[r] ?? '', e);
    });
    groups.push(group);
  }
  return { repeating: repeating.map((i) => names[i] ?? ''), groups };
}

function gauss(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i] ?? 0]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i]?.[c] ?? 0) > Math.abs(m[p]?.[c] ?? 0)) p = i;
    [m[c], m[p]] = [m[p] as number[], m[c] as number[]];
    const pivot = m[c]?.[c] ?? 1;
    if (Math.abs(pivot) < 1e-12) continue;
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const f = (m[i]?.[c] ?? 0) / pivot;
      for (let j = c; j <= n; j++) (m[i] as number[])[j] = (m[i]?.[j] ?? 0) - f * (m[c]?.[j] ?? 0);
    }
  }
  return m.map((row, i) => (row[n] ?? 0) / (row[i] || 1));
}

export const groupText = (g: Map<string, number>): string => {
  const num = [...g].filter(([, e]) => e > 0).map(([n, e]) => (e === 1 ? n : `${n}^${e}`));
  const den = [...g].filter(([, e]) => e < 0).map(([n, e]) => (e === -1 ? n : `${n}^${-e}`));
  return `${num.join('·') || '1'}${den.length ? ` / ${den.length > 1 ? `(${den.join('·')})` : den[0]}` : ''}`;
};

export default defineTextTool({
  input: { label: 'Variables: name = unit (or quantity), one per line', sample: SAMPLE },
  output: { label: 'Dimensions and π groups' },
  options: [{ key: 'equation', label: 'Equation to check', type: 'text', default: 'F = 0.5 * rho * v^2 * (pi * D^2 / 4) * Cd', mono: true, wide: true }],
  async run(input, o) {
    const entries = input
      .split('\n')
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean)
      .map((line) => {
        const m = /^([A-Za-z_]\w*)\s*[=:]\s*(.+)$/.exec(line);
        if (!m?.[1] || m[2] === undefined) throw new ToolError(`"${line}" should be "name = unit".`);
        return [m[1], m[2]] as const;
      });
    const vars = new Map<string, Dim>();
    for (const [name, unit] of entries) vars.set(name, await dimOf(unit));
    const names = [...vars.keys()];
    const lines = ['variable    dimension', ...names.map((n) => `${n.padEnd(10)}  ${show(vars.get(n) ?? [])}`)];
    const { repeating, groups } = piGroups(
      names,
      names.map((n) => vars.get(n) ?? []),
    );
    lines.push(
      '',
      `Repeating variables: ${repeating.join(', ')}`,
      `π groups (${groups.length} = ${names.length} variables − ${repeating.length} independent dimensions):`,
      ...groups.map((g, i) => `  π${i + 1} = ${groupText(g)}`),
    );
    const fields: Field[] = [
      { label: 'Variables', value: String(names.length) },
      { label: 'Independent dimensions', value: String(repeating.length) },
      { label: 'π groups', value: String(groups.length) },
    ];
    const warnings: string[] = [];
    if (o.equation.trim()) {
      const math = await import('mathjs');
      const [lhs, rhs] = o.equation.split(/(?<![<>!=])=(?!=)/);
      if (lhs === undefined || rhs === undefined) throw new ToolError('The equation needs one "=".');
      const problems: string[] = [];
      const left = dimensionOf(math.parse(lhs) as MathNode, vars, problems);
      const right = dimensionOf(math.parse(rhs) as MathNode, vars, problems);
      const ok = same(left, right) && problems.every((p) => p.includes('treated as dimensionless'));
      lines.push('', `Equation: ${o.equation}`, `  left  ${show(left)}`, `  right ${show(right)}`, `  ${ok ? '✓ dimensionally consistent' : '✗ not consistent'}`);
      fields.push({ label: 'Equation', value: ok ? 'Consistent' : 'Not consistent' });
      warnings.push(...problems);
      if (!same(left, right)) warnings.push(`The two sides differ by ${show(add(left, right, -1))}.`);
    }
    return { output: lines.join('\n'), fields, warnings };
  },
});
