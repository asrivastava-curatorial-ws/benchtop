import type { MathNode } from 'mathjs';
import { mathjs } from '../../lib/eng/expr';
import { fmt, nelderMead } from '../../lib/eng/num';
import { COLORS, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# A furniture workshop: chairs (x) and tables (y)
maximize 30x + 50y
subject to
  2x + 4y <= 80      # carpentry hours
  3x + 2y <= 60      # finishing hours
  y <= 15            # table tops in stock
integer x, y`;

interface Constraint {
  readonly coef: number[];
  readonly op: '<=' | '>=' | '=';
  readonly rhs: number;
  readonly text: string;
  readonly fn: (x: number[]) => number;
}

interface Problem {
  readonly sense: 'max' | 'min';
  readonly vars: string[];
  readonly objective: number[];
  readonly objectiveFn: (x: number[]) => number;
  readonly constant: number;
  readonly constraints: Constraint[];
  readonly integer: Set<number>;
  readonly free: Set<number>;
  readonly linear: boolean;
}

export async function parseProblem(text: string): Promise<Problem> {
  const m = await mathjs();
  const lines = text
    .split('\n')
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean);
  const obj = lines.find((l) => /^(max|maximi[sz]e|min|minimi[sz]e)\b/i.test(l));
  if (!obj) throw new ToolError('Start with "maximize …" or "minimize …".');
  const sense = /^max/i.test(obj) ? 'max' : 'min';
  const objText = obj.replace(/^\w+\s*:?\s*/, '');
  const constraintLines: string[] = [];
  const integerNames = new Set<string>();
  const freeNames = new Set<string>();
  for (const line of lines) {
    if (line === obj || /^(subject to|s\.?t\.?|such that)\s*:?$/i.test(line)) continue;
    const kind = /^(integer|int|general|free)\s+(.+)$/i.exec(line);
    if (kind?.[1] && kind[2]) {
      for (const v of kind[2].split(/[\s,]+/).filter(Boolean)) (/^free$/i.test(kind[1]) ? freeNames : integerNames).add(v);
      continue;
    }
    constraintLines.push(line.replace(/^(subject to|s\.?t\.?)\s*:?\s*/i, ''));
  }
  const names = new Set<string>();
  const collect = (node: MathNode): void => {
    node.traverse((n: MathNode, _p: string, parent: MathNode | null) => {
      if (n.type === 'SymbolNode' && !(parent?.type === 'FunctionNode' && (parent as unknown as { fn: unknown }).fn === n) && !['pi', 'e'].includes((n as unknown as { name: string }).name))
        names.add((n as unknown as { name: string }).name);
    });
  };
  const objNode = m.parse(objText) as MathNode;
  collect(objNode);
  const parsed = constraintLines.map((line) => {
    const op = /<=|≤/.test(line) ? '<=' : />=|≥/.test(line) ? '>=' : /(?<![<>!])=/.test(line) ? '=' : null;
    if (!op) throw new ToolError(`"${line}" needs <=, >= or =.`);
    const [lhs, rhs] = line.split(/<=|≤|>=|≥|(?<![<>!])=/);
    const node = m.parse(`(${lhs}) - (${rhs})`) as MathNode;
    collect(node);
    return { line, op: op as Constraint['op'], node };
  });
  const vars = [...names].sort();
  const evaluator = (node: MathNode) => {
    const code = node.compile();
    return (x: number[]): number => {
      const scope: Record<string, number> = {};
      vars.forEach((v, i) => {
        scope[v] = x[i] ?? 0;
      });
      return Number(code.evaluate(scope));
    };
  };
  const linearCoefficients = (f: (x: number[]) => number): { coef: number[]; constant: number; linear: boolean } => {
    const zero = vars.map(() => 0);
    const constant = f(zero);
    const coef = vars.map((_, j) => f(vars.map((__, k) => (k === j ? 1 : 0))) - constant);
    const probe = vars.map((_, i) => 1.7 + i * 0.37);
    const ok = Math.abs(f(probe) - (constant + coef.reduce((s, c, i) => s + c * (probe[i] ?? 0), 0))) < 1e-9 * (1 + Math.abs(f(probe)));
    return { coef, constant, linear: ok };
  };
  const objectiveFn = evaluator(objNode);
  const objective = linearCoefficients(objectiveFn);
  let linear = objective.linear;
  const constraints: Constraint[] = parsed.map((p) => {
    const fn = evaluator(p.node);
    const lc = linearCoefficients(fn);
    linear &&= lc.linear;
    return { coef: lc.coef, op: p.op, rhs: -lc.constant, text: p.line, fn };
  });
  return {
    sense,
    vars,
    objective: objective.coef,
    objectiveFn,
    constant: objective.constant,
    constraints,
    integer: new Set(vars.map((v, i) => (integerNames.has(v) ? i : -1)).filter((i) => i >= 0)),
    free: new Set(vars.map((v, i) => (freeNames.has(v) ? i : -1)).filter((i) => i >= 0)),
    linear,
  };
}

export type LpResult = { status: 'optimal'; x: number[]; value: number } | { status: 'infeasible' | 'unbounded' };

/** Two-phase simplex (Bland's rule) for: maximise c·x subject to rows, x ≥ 0. */
export function simplex(c: number[], rows: { coef: number[]; op: '<=' | '>=' | '='; rhs: number }[]): LpResult {
  const n = c.length;
  const norm = rows.map((r) => (r.rhs < 0 ? { coef: r.coef.map((v) => -v), op: (r.op === '<=' ? '>=' : r.op === '>=' ? '<=' : '=') as '<=' | '>=' | '=', rhs: -r.rhs } : r));
  const m = norm.length;
  const slackCount = norm.filter((r) => r.op !== '=').length;
  const artCount = norm.filter((r) => r.op !== '<=').length;
  const width = n + slackCount + artCount + 1;
  const T: number[][] = [];
  const basis: number[] = [];
  let s = n;
  let a = n + slackCount;
  const artificial: number[] = [];
  norm.forEach((r) => {
    const row = new Array<number>(width).fill(0);
    r.coef.forEach((v, j) => {
      row[j] = v;
    });
    row[width - 1] = r.rhs;
    if (r.op === '<=') {
      row[s] = 1;
      basis.push(s++);
    } else if (r.op === '>=') {
      row[s++] = -1;
      row[a] = 1;
      artificial.push(a);
      basis.push(a++);
    } else {
      row[a] = 1;
      artificial.push(a);
      basis.push(a++);
    }
    T.push(row);
  });
  const pivot = (row: number, col: number): void => {
    const pr = T[row] as number[];
    const pv = pr[col] ?? 1;
    for (let j = 0; j < width; j++) pr[j] = (pr[j] ?? 0) / pv;
    for (let i = 0; i < T.length; i++) {
      if (i === row) continue;
      const r = T[i] as number[];
      const f = r[col] ?? 0;
      if (f !== 0) for (let j = 0; j < width; j++) r[j] = (r[j] ?? 0) - f * (pr[j] ?? 0);
    }
    basis[row] = col;
  };
  const run = (cost: number[], allowed: (j: number) => boolean): 'optimal' | 'unbounded' => {
    for (let guard = 0; guard < 5000; guard++) {
      // Reduced costs for maximisation: c_j - c_B · column_j.
      let enter = -1;
      for (let j = 0; j < width - 1; j++) {
        if (!allowed(j) || basis.includes(j)) continue;
        let reduced = cost[j] ?? 0;
        for (let i = 0; i < m; i++) reduced -= (cost[basis[i] ?? 0] ?? 0) * (T[i]?.[j] ?? 0);
        if (reduced > 1e-9) {
          enter = j;
          break;
        }
      }
      if (enter === -1) return 'optimal';
      let leave = -1;
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < m; i++) {
        const v = T[i]?.[enter] ?? 0;
        if (v > 1e-12) {
          const ratio = (T[i]?.[width - 1] ?? 0) / v;
          if (ratio < best - 1e-12 || (Math.abs(ratio - best) <= 1e-12 && (basis[i] ?? 0) < (basis[leave] ?? Number.POSITIVE_INFINITY))) {
            best = ratio;
            leave = i;
          }
        }
      }
      if (leave === -1) return 'unbounded';
      pivot(leave, enter);
    }
    return 'optimal';
  };
  if (artificial.length) {
    const phase1 = new Array<number>(width - 1).fill(0);
    for (const j of artificial) phase1[j] = -1;
    run(phase1, () => true);
    const infeasibility = T.reduce((sum, row, i) => sum + (artificial.includes(basis[i] ?? -1) ? (row[width - 1] ?? 0) : 0), 0);
    if (infeasibility > 1e-7) return { status: 'infeasible' };
    // Drive any artificial still in the basis (at zero) out of it.
    for (let i = 0; i < m; i++) {
      if (!artificial.includes(basis[i] ?? -1)) continue;
      const col = Array.from({ length: n + slackCount }, (_, j) => j).find((j) => Math.abs(T[i]?.[j] ?? 0) > 1e-9);
      if (col !== undefined) pivot(i, col);
    }
  }
  const cost = [...c, ...new Array<number>(width - 1 - n).fill(0)];
  const status = run(cost, (j) => !artificial.includes(j));
  if (status === 'unbounded') return { status };
  const x = new Array<number>(n).fill(0);
  basis.forEach((b, i) => {
    if (b < n) x[b] = T[i]?.[width - 1] ?? 0;
  });
  return { status: 'optimal', x, value: c.reduce((sum, v, j) => sum + v * (x[j] ?? 0), 0) };
}

/** Branch and bound over the integer variables. */
export function solveMilp(c: number[], rows: { coef: number[]; op: '<=' | '>=' | '='; rhs: number }[], integer: Set<number>, maxNodes = 5000): LpResult & { nodes?: number } {
  let best: { x: number[]; value: number } | null = null;
  let nodes = 0;
  let sawUnbounded = false;
  const stack = [rows];
  while (stack.length && nodes < maxNodes) {
    const current = stack.pop() ?? rows;
    nodes++;
    const r = simplex(c, current);
    if (r.status === 'unbounded') {
      sawUnbounded = true;
      continue;
    }
    if (r.status !== 'optimal' || (best && r.value <= best.value + 1e-9)) continue;
    const j = [...integer].find((k) => Math.abs((r.x[k] ?? 0) - Math.round(r.x[k] ?? 0)) > 1e-7);
    if (j === undefined) {
      best = { x: r.x.map((v, k) => (integer.has(k) ? Math.round(v) : v)), value: r.value };
      continue;
    }
    const v = r.x[j] ?? 0;
    const unit = c.map((_, k) => (k === j ? 1 : 0));
    stack.push([...current, { coef: unit, op: '<=', rhs: Math.floor(v) }], [...current, { coef: unit, op: '>=', rhs: Math.ceil(v) }]);
  }
  if (best) return { status: 'optimal', ...best, nodes };
  return { status: sawUnbounded ? 'unbounded' : 'infeasible', nodes };
}

export default defineTextTool({
  input: { label: 'Problem', sample: SAMPLE, placeholder: 'maximize 3x + 2y\nsubject to\nx + y <= 4' },
  output: { label: 'Solution' },
  options: [{ key: 'nonneg', label: 'Unknowns are zero or more (unless declared free)', type: 'toggle', default: true }],
  async run(input, o) {
    if (!input.trim()) return '';
    const p = await parseProblem(input);
    const sign = p.sense === 'max' ? 1 : -1;
    const fields: Field[] = [];
    const out: string[] = [];
    const warnings: string[] = [];
    let x: number[] = [];
    if (p.linear) {
      // Free variables become x = x⁺ − x⁻.
      const split = p.vars.map((_, i) => p.free.has(i) || !o.nonneg);
      const expand = (coef: number[]): number[] => coef.flatMap((v, i) => (split[i] ? [v, -v] : [v]));
      const c = expand(p.objective.map((v) => sign * v));
      const rows = p.constraints.map((k) => ({ coef: expand(k.coef), op: k.op, rhs: k.rhs }));
      const integer = new Set<number>();
      let col = 0;
      p.vars.forEach((_, i) => {
        if (p.integer.has(i) && !split[i]) integer.add(col);
        col += split[i] ? 2 : 1;
      });
      if ([...p.integer].some((i) => split[i])) warnings.push('Integer limits on free unknowns are not enforced.');
      const r = integer.size ? solveMilp(c, rows, integer) : simplex(c, rows);
      fields.push({ label: 'Problem type', value: integer.size ? 'Integer linear programme (branch and bound)' : 'Linear programme (simplex)' });
      if (r.status !== 'optimal') {
        fields.push({ label: 'Status', value: r.status === 'infeasible' ? 'Infeasible: no point meets every constraint' : 'Unbounded: the objective can grow without limit' });
        return { output: '', fields, warnings };
      }
      let at = 0;
      x = p.vars.map((_, i) => {
        const v = split[i] ? (r.x[at] ?? 0) - (r.x[at + 1] ?? 0) : (r.x[at] ?? 0);
        at += split[i] ? 2 : 1;
        return Math.abs(v) < 1e-10 ? 0 : v;
      });
      fields.push({ label: 'Status', value: 'Optimal' });
    } else {
      const penalty = (v: number[]): number =>
        p.constraints.reduce((s, k) => {
          const g = k.fn(v);
          const viol = k.op === '<=' ? Math.max(0, g) : k.op === '>=' ? Math.max(0, -g) : Math.abs(g);
          return s + viol * viol;
        }, 0) + (o.nonneg ? v.reduce((s, xi, i) => s + (p.free.has(i) ? 0 : Math.max(0, -xi) ** 2), 0) : 0);
      let best = nelderMead(
        (v) => -sign * p.objectiveFn(v) + 1e3 * penalty(v),
        p.vars.map(() => 0.5),
        { iterations: 4000 },
      );
      for (const mu of [1e5, 1e7, 1e9]) best = nelderMead((v) => -sign * p.objectiveFn(v) + mu * penalty(v), best.x, { iterations: 4000, step: 0.01 });
      x = best.x;
      fields.push({ label: 'Problem type', value: 'Nonlinear (penalty method with Nelder–Mead)' }, { label: 'Status', value: penalty(x) < 1e-8 ? 'Converged' : 'Constraints slightly violated' });
      warnings.push('Nonlinear problems can have several local optima; this is a local optimum from the start point.');
    }
    const value = p.objectiveFn(x);
    fields.push({ label: p.sense === 'max' ? 'Maximum' : 'Minimum', value: fmt(value, 10) });
    out.push(...p.vars.map((v, i) => `${v} = ${fmt(x[i] ?? 0, 10)}`), '', 'Constraints:');
    for (const k of p.constraints) {
      const lhs = k.fn(x);
      const slack = k.op === '<=' ? -lhs : k.op === '>=' ? lhs : -Math.abs(lhs);
      out.push(`  ${Math.abs(lhs) < 1e-7 ? 'binding' : `slack ${fmt(Math.abs(slack), 6)}`}  ${k.text}`);
    }
    let preview: { kind: 'svg'; svg: string } | undefined;
    if (p.vars.length === 2 && p.linear) {
      const lines = p.constraints.map((k) => k.coef.concat([k.rhs]));
      if (o.nonneg) lines.push([1, 0, 0], [0, 1, 0]);
      const feasible = (pt: number[]): boolean =>
        p.constraints.every((k) => {
          const g = k.fn(pt);
          return k.op === '<=' ? g <= 1e-7 : k.op === '>=' ? g >= -1e-7 : Math.abs(g) <= 1e-7;
        }) &&
        (!o.nonneg || pt.every((v) => v >= -1e-9));
      const vertices: number[][] = [];
      for (let i = 0; i < lines.length; i++)
        for (let j = i + 1; j < lines.length; j++) {
          const [a1 = 0, b1 = 0, c1 = 0] = lines[i] ?? [];
          const [a2 = 0, b2 = 0, c2 = 0] = lines[j] ?? [];
          const det = a1 * b2 - a2 * b1;
          if (Math.abs(det) < 1e-12) continue;
          const pt = [(c1 * b2 - c2 * b1) / det, (a1 * c2 - a2 * c1) / det];
          if (feasible(pt)) vertices.push(pt);
        }
      if (vertices.length >= 3) {
        const cx = vertices.reduce((s, v) => s + (v[0] ?? 0), 0) / vertices.length;
        const cy = vertices.reduce((s, v) => s + (v[1] ?? 0), 0) / vertices.length;
        vertices.sort((a, b) => Math.atan2((a[1] ?? 0) - cy, (a[0] ?? 0) - cx) - Math.atan2((b[1] ?? 0) - cy, (b[0] ?? 0) - cx));
        const poly = [...vertices, vertices[0] ?? [0, 0]].map((v) => [v[0] ?? 0, v[1] ?? 0] as [number, number]);
        preview = {
          kind: 'svg',
          svg: xyPlot(
            [
              { name: 'feasible region', points: poly, color: COLORS[0], area: false, width: 2 },
              { name: 'optimum', points: [[x[0] ?? 0, x[1] ?? 0]], scatter: true, color: COLORS[3] },
            ],
            { title: `Feasible region and optimum (${p.vars[0]}, ${p.vars[1]})`, xLabel: p.vars[0] ?? 'x', yLabel: p.vars[1] ?? 'y', includeZero: true },
          ),
        };
      }
    }
    return { output: out.join('\n'), fields, warnings, ...(preview ? { preview } : {}) };
  },
});
