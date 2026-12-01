import type { MathNode } from 'mathjs';
import { mathjs } from '../../lib/eng/expr';
import { fmt, inverse, leastSquares, rng } from '../../lib/eng/num';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# One equation per line; implicit multiplication works (2x means 2*x)
2x + y - z = 8
-3x - y + 2z = -11
-2x + y + 2z = -3`;

const CONSTANTS = new Set(['pi', 'e', 'PI', 'E', 'Infinity', 'NaN', 'i', 'true', 'false', 'phi', 'tau']);

type G = (vars: number[]) => number;

/** Row reduction with partial pivoting; returns the reduced augmented matrix and pivot columns. */
export function rref(input: number[][], tol = 1e-10): { m: number[][]; pivots: number[] } {
  const m = input.map((row) => [...row]);
  const rows = m.length;
  const cols = (m[0]?.length ?? 1) - 1;
  const pivots: number[] = [];
  let r = 0;
  for (let c = 0; c < cols && r < rows; c++) {
    let best = r;
    for (let i = r + 1; i < rows; i++) if (Math.abs(m[i]?.[c] ?? 0) > Math.abs(m[best]?.[c] ?? 0)) best = i;
    if (Math.abs(m[best]?.[c] ?? 0) < tol) continue;
    [m[r], m[best]] = [m[best] as number[], m[r] as number[]];
    const pivotRow = m[r] as number[];
    const p = pivotRow[c] ?? 1;
    for (let j = 0; j <= cols; j++) pivotRow[j] = (pivotRow[j] ?? 0) / p;
    for (let i = 0; i < rows; i++) {
      if (i === r) continue;
      const row = m[i] as number[];
      const factor = row[c] ?? 0;
      if (factor !== 0) for (let j = 0; j <= cols; j++) row[j] = (row[j] ?? 0) - factor * (pivotRow[j] ?? 0);
    }
    pivots.push(c);
    r++;
  }
  return { m, pivots };
}

export default defineTextTool({
  input: { label: 'Equations (one per line)', sample: SAMPLE },
  output: { label: 'Solution' },
  options: [
    { key: 'start', label: 'Starting guess for nonlinear systems', type: 'number', default: 1, step: 0.5 },
    { key: 'tries', label: 'Extra random starts (to find more solutions)', type: 'number', default: 20, min: 0, max: 500, step: 5 },
  ],
  async run(input, o) {
    const m = await mathjs();
    const lines = input
      .split('\n')
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean);
    if (lines.length === 0) return '';
    const residuals: { text: string; node: MathNode }[] = [];
    const names = new Set<string>();
    for (const line of lines) {
      const parts = line.split(/(?<![<>!=])=(?!=)/);
      if (parts.length !== 2) throw new ToolError(`"${line}" needs exactly one "=".`);
      let node: MathNode;
      try {
        node = m.parse(`(${parts[0]}) - (${parts[1]})`) as MathNode;
      } catch (error) {
        throw new ToolError(`"${line}" could not be read: ${error instanceof Error ? error.message : String(error)}`);
      }
      node.traverse((n: MathNode, _path: string, parent: MathNode | null) => {
        if (n.type === 'SymbolNode' && !(parent?.type === 'FunctionNode' && (parent as unknown as { fn: unknown }).fn === n)) {
          const name = (n as unknown as { name: string }).name;
          if (!CONSTANTS.has(name)) names.add(name);
        }
      });
      residuals.push({ text: line, node });
    }
    const vars = [...names].sort();
    if (vars.length === 0) throw new ToolError('No unknowns were found.');
    const compiled = residuals.map((r) => r.node.compile());
    const gs: G[] = compiled.map((c) => (x) => {
      const scope: Record<string, number> = {};
      vars.forEach((v, i) => {
        scope[v] = x[i] ?? 0;
      });
      return Number(c.evaluate(scope));
    });
    const n = vars.length;
    const zero = new Array<number>(n).fill(0);
    const g0 = gs.map((g) => g(zero));
    const A = gs.map((g, i) => vars.map((_, j) => g(zero.map((_, k) => (k === j ? 1 : 0))) - (g0[i] ?? 0)));
    const random = rng(7);
    const linear = gs.every((g, i) =>
      [0, 1, 2].every(() => {
        const x = vars.map(() => random() * 10 - 5);
        const predicted = (g0[i] ?? 0) + (A[i] ?? []).reduce((s, a, j) => s + a * (x[j] ?? 0), 0);
        const actual = g(x);
        return Number.isFinite(actual) && Math.abs(actual - predicted) <= 1e-8 * (1 + Math.abs(actual));
      }),
    );
    return linear
      ? linearReport(
          A,
          g0.map((v) => -v),
          vars,
          lines,
        )
      : nonlinearReport(gs, vars, o.start, Math.round(o.tries));
  },
});

function linearReport(A: number[][], b: number[], vars: string[], lines: string[]) {
  const { m: R, pivots } = rref(A.map((row, i) => [...row, b[i] ?? 0]));
  const n = vars.length;
  const rank = pivots.length;
  const inconsistent = R.some((row) => row.slice(0, n).every((v) => Math.abs(v) < 1e-10) && Math.abs(row[n] ?? 0) > 1e-9);
  const out: string[] = [];
  const fields: Field[] = [
    { label: 'Type', value: 'Linear' },
    { label: 'Equations × unknowns', value: `${lines.length} × ${n}` },
    { label: 'Rank', value: String(rank) },
  ];
  const warnings: string[] = [];
  if (inconsistent) {
    fields.push({ label: 'Solutions', value: 'None (inconsistent)' });
    const x = leastSquares(A, b);
    out.push('The equations contradict each other. Least-squares compromise:', ...vars.map((v, i) => `  ${v} = ${fmt(x[i] ?? 0, 10)}`));
    const res = A.map((row, i) => row.reduce((s, a, j) => s + a * (x[j] ?? 0), 0) - (b[i] ?? 0));
    out.push('', `Residual norm: ${fmt(Math.hypot(...res), 6)}`);
  } else if (rank < n) {
    fields.push({ label: 'Solutions', value: `Infinitely many (${n - rank} free)` });
    const free = vars.filter((_, j) => !pivots.includes(j));
    out.push(`Free unknowns: ${free.join(', ')}`);
    pivots.forEach((c, r) => {
      const row = R[r] ?? [];
      const terms = vars
        .map((v, j) => (j !== c && !pivots.includes(j) && Math.abs(row[j] ?? 0) > 1e-12 ? `${(row[j] ?? 0) > 0 ? '- ' : '+ '}${fmt(Math.abs(row[j] ?? 0), 10)}·${v}` : ''))
        .filter(Boolean);
      out.push(`  ${vars[c]} = ${fmt(row[n] ?? 0, 10)} ${terms.join(' ')}`.trimEnd());
    });
  } else {
    fields.push({ label: 'Solutions', value: 'Exactly one' });
    const x = vars.map((_, j) => R[pivots.indexOf(j)]?.[n] ?? 0);
    out.push(...vars.map((v, i) => `${v} = ${fmt(x[i] ?? 0, 12)}`));
    if (A.length === n) {
      try {
        const inv = inverse(A);
        const norm = (M: number[][]): number => Math.max(...M.map((row) => row.reduce((s, v) => s + Math.abs(v), 0)));
        const cond = norm(A) * norm(inv);
        fields.push({ label: 'Condition number (∞-norm)', value: fmt(cond, 4) });
        if (cond > 1e8) warnings.push('The system is badly conditioned: small changes in the numbers give large changes in the answer.');
      } catch {
        // Not square-invertible; rank already handled.
      }
    }
  }
  out.push('', 'Matrix form A·x = b:', ...A.map((row, i) => `  [${row.map((v) => fmt(v, 6).padStart(10)).join(' ')} ] [${(vars[i] ?? '').padStart(4)} ]   [${fmt(b[i] ?? 0, 6).padStart(10)} ]`));
  return { output: out.join('\n'), fields, warnings };
}

function nonlinearReport(gs: G[], vars: string[], start: number, tries: number) {
  const n = vars.length;
  const m = gs.length;
  const F = (x: number[]): number[] => gs.map((g) => g(x));
  const newton = (start: number[]): { x: number[]; iterations: number; norm: number } | null => {
    let x = [...start];
    let fx = F(x);
    let norm = Math.hypot(...fx);
    for (let it = 1; it <= 100; it++) {
      if (!fx.every(Number.isFinite)) return null;
      if (norm < 1e-12) return { x, iterations: it, norm };
      const J = fx.map((_, i) =>
        vars.map((_, j) => {
          const h = 1e-7 * Math.max(1, Math.abs(x[j] ?? 0));
          const xp = x.map((v, k) => (k === j ? v + h : v));
          const xm = x.map((v, k) => (k === j ? v - h : v));
          return ((gs[i]?.(xp) ?? 0) - (gs[i]?.(xm) ?? 0)) / (2 * h);
        }),
      );
      let step: number[];
      try {
        step = leastSquares(
          J,
          fx.map((v) => -v),
        );
      } catch {
        return null;
      }
      let t = 1;
      let next = x.map((v, k) => v + t * (step[k] ?? 0));
      let fn = F(next);
      let nn = Math.hypot(...fn);
      while ((!Number.isFinite(nn) || nn > norm) && t > 1e-6) {
        t /= 2;
        next = x.map((v, k) => v + t * (step[k] ?? 0));
        fn = F(next);
        nn = Math.hypot(...fn);
      }
      if (Math.hypot(...next.map((v, k) => v - (x[k] ?? 0))) < 1e-14 * (1 + Math.hypot(...x))) return nn < 1e-8 ? { x: next, iterations: it, norm: nn } : null;
      x = next;
      fx = fn;
      norm = nn;
    }
    return norm < 1e-8 ? { x, iterations: 100, norm } : null;
  };
  const random = rng(11);
  const starts = [new Array<number>(n).fill(start), ...Array.from({ length: tries }, () => vars.map(() => start + (random() - 0.5) * 20))];
  const found: { x: number[]; iterations: number; norm: number }[] = [];
  for (const s of starts) {
    const r = newton(s);
    if (r && !found.some((f) => Math.hypot(...f.x.map((v, k) => v - (r.x[k] ?? 0))) < 1e-6 * (1 + Math.hypot(...r.x)))) found.push(r);
  }
  const fields: Field[] = [
    { label: 'Type', value: 'Nonlinear (Newton’s method)' },
    { label: 'Equations × unknowns', value: `${m} × ${n}` },
    { label: 'Solutions found', value: String(found.length) },
  ];
  const out = found.length
    ? found.map((f, i) => `Solution ${i + 1} (${f.iterations} iterations, residual ${f.norm.toExponential(1)}):\n${vars.map((v, k) => `  ${v} = ${fmt(f.x[k] ?? 0, 12)}`).join('\n')}`)
    : ['Newton’s method did not converge from any starting point. Try a different starting guess.'];
  const warnings = m !== n ? [`There are ${m} equations for ${n} unknowns; solutions are least-squares where they exist.`] : [];
  if (found.length) warnings.push('A nonlinear system can have solutions that random starts miss; this list is what was found, not a proof that there are no others.');
  return { output: out.join('\n\n'), fields, warnings };
}
