import { eigenvalues, fmt, type Mat, matmul, matvec, rk4, type Vec } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { rank } from '../../lib/matrix';
import { defineTextTool, type Field } from '../types';

const parseMat = (text: string, name: string): Mat => {
  const rows = text
    .split(/[;\n]/)
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) =>
      r
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number),
    );
  if (!rows.length || rows.some((r) => r.some((x) => !Number.isFinite(x)))) throw new Error(`${name} could not be read; write rows separated by semicolons or new lines.`);
  return rows;
};

/** Characteristic polynomial coefficients (highest power first) by the Faddeev-LeVerrier method. */
export function charPoly(A: Mat): number[] {
  const n = A.length;
  let M: Mat = A.map((row) => row.map(() => 0));
  const c = [1];
  for (let k = 1; k <= n; k++) {
    const AM = matmul(A, M);
    M = AM.map((row, i) => row.map((x, j) => x + (i === j ? (c[k - 1] as number) : 0)));
    const AMk = matmul(A, M);
    const trace = AMk.reduce((s, row, i) => s + (row[i] as number), 0);
    c.push(-trace / k);
  }
  return c;
}

export default defineTextTool({
  input: false,
  output: { label: 'Transfer function (SISO)' },
  options: [
    { key: 'A', label: 'A', type: 'text', default: '0 1; -2 -3', mono: true },
    { key: 'B', label: 'B', type: 'text', default: '0; 1', mono: true },
    { key: 'C', label: 'C', type: 'text', default: '1 0', mono: true },
    { key: 'D', label: 'D', type: 'text', default: '0', mono: true },
    { key: 'tEnd', label: 'Step response length', type: 'number', default: 8, min: 0.01, step: 1, unit: 's' },
    { key: 'poles', label: 'Place closed-loop poles at (state feedback, single input)', type: 'text', default: '', placeholder: '-2, -3', mono: true },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const A = parseMat(o.A, 'A');
    const B = parseMat(o.B, 'B');
    const C = parseMat(o.C, 'C');
    const D = parseMat(o.D, 'D');
    const n = A.length;
    if (A.some((r) => r.length !== n)) throw new Error('A must be square.');
    if (B.length !== n) throw new Error('B needs as many rows as A.');
    if ((C[0] ?? []).length !== n) throw new Error('C needs as many columns as A.');
    const m = (B[0] ?? []).length;
    // Controllability [B AB A²B …] and observability [C; CA; …].
    const ctrl: Mat = A.map(() => []);
    let block = B;
    for (let k = 0; k < n; k++) {
      block.forEach((row, i) => {
        (ctrl[i] as number[]).push(...row);
      });
      block = matmul(A, block);
    }
    const obs: Mat = [];
    let oblock = C;
    for (let k = 0; k < n; k++) {
      obs.push(...oblock);
      oblock = matmul(oblock, A);
    }
    const eig = eigenvalues(A);
    const stable = eig.every(([re]) => re < 0);
    const fields: Field[] = [
      { label: 'States, inputs, outputs', value: `${n}, ${m}, ${C.length}` },
      { label: 'Eigenvalues (poles)', value: eig.map(([re, im]) => (im ? `${fmt(re, 4)} ${im > 0 ? '+' : '−'} ${fmt(Math.abs(im), 4)}j` : fmt(re, 4))).join(', '), mono: true },
      { label: 'Stability', value: stable ? 'asymptotically stable' : 'not stable', tone: stable ? 'ok' : 'bad' },
      { label: 'Controllable', value: rank(ctrl) === n ? `yes (rank ${n})` : `no (rank ${rank(ctrl)} of ${n})`, tone: rank(ctrl) === n ? 'ok' : 'warn' },
      { label: 'Observable', value: rank(obs) === n ? `yes (rank ${n})` : `no (rank ${rank(obs)} of ${n})`, tone: rank(obs) === n ? 'ok' : 'warn' },
    ];
    let output = '';
    if (m === 1 && C.length === 1) {
      // G(s) = C adj(sI − A) B / det(sI − A) + D, via the characteristic polynomial and Markov parameters.
      const den = charPoly(A);
      const markov: number[] = [];
      let x = B.map((r) => r[0] as number);
      for (let k = 0; k < n; k++) {
        markov.push((C[0] as number[]).reduce((s, c, i) => s + c * (x[i] as number), 0));
        x = matvec(A, x);
      }
      const num = new Array<number>(n).fill(0);
      for (let k = 0; k < n; k++) {
        let s = 0;
        for (let j = 0; j <= k; j++) s += (den[j] as number) * (markov[k - j] as number);
        num[k] = s;
      }
      const d0 = (D[0] as number[])[0] ?? 0;
      const full = [d0, ...num].map((v, i) => v + (i > 0 ? d0 * (den[i] as number) : 0));
      output = `numerator:   ${full.map((v) => fmt(v, 6)).join(', ')}\ndenominator: ${den.map((v) => fmt(v, 6)).join(', ')}`;
      if (o.poles.trim()) {
        const wanted = o.poles
          .split(/[\s,;]+/)
          .filter(Boolean)
          .map(Number);
        if (wanted.length !== n || wanted.some((p) => !Number.isFinite(p))) throw new Error(`Give ${n} real pole positions.`);
        if (rank(ctrl) < n) throw new Error('The system is not controllable, so its poles cannot all be placed.');
        // Ackermann: K = [0 … 0 1] Wc⁻¹ φ(A).
        let poly = [1];
        for (const p of wanted) poly = [...poly, 0].map((c, i) => c - p * (i > 0 ? (poly[i - 1] as number) : 0));
        let phi: Mat = A.map((row, i) => row.map((_, j) => (i === j ? (poly[n] as number) : 0)));
        let power: Mat = A.map((row, i) => row.map((_, j) => (i === j ? 1 : 0)));
        for (let k = n - 1; k >= 0; k--) {
          power = matmul(power, A);
          phi = phi.map((row, i) => row.map((v, j) => v + (poly[k] as number) * ((power[i] as number[])[j] as number)));
        }
        const wc: Mat = ctrl.map((row) => row.slice(0, n));
        const e = new Array<number>(n).fill(0);
        e[n - 1] = 1;
        // Solve Wcᵀ y = e, then K = yᵀ φ(A).
        const wct = wc[0]?.map((_, j) => wc.map((row) => row[j] as number)) as Mat;
        const solveLinear = (M: Mat, b: Vec) => {
          const aug = M.map((row, i) => [...row, b[i] as number]);
          for (let c = 0; c < n; c++) {
            let p = c;
            for (let r = c + 1; r < n; r++) if (Math.abs((aug[r] as number[])[c] as number) > Math.abs((aug[p] as number[])[c] as number)) p = r;
            [aug[c], aug[p]] = [aug[p] as number[], aug[c] as number[]];
            for (let r = 0; r < n; r++) {
              if (r === c) continue;
              const f = ((aug[r] as number[])[c] as number) / ((aug[c] as number[])[c] as number);
              aug[r] = (aug[r] as number[]).map((v, k) => v - f * ((aug[c] as number[])[k] as number));
            }
          }
          return aug.map((row, i) => (row[n] as number) / (row[i] as number));
        };
        const y = solveLinear(wct, e);
        const K = (phi[0] ?? []).map((_, j) => y.reduce((s, yi, i) => s + yi * ((phi[i] as number[])[j] as number), 0));
        fields.push({ label: 'State feedback K (u = −K x)', value: K.map((k) => fmt(k, 6)).join(', '), mono: true, tone: 'ok' });
      }
    }
    // Step response of the first input to every output.
    const b = B.map((r) => r[0] as number);
    const sim = rk4((_t, x) => matvec(A, x).map((v, i) => v + (b[i] as number)), new Array(n).fill(0), 0, o.tEnd, 800);
    const series = C.map((row, k) => ({
      name: `y${k + 1}`,
      points: sim.t.filter((_, i) => i % 2 === 0).map((t, i) => [t, (sim.y[i * 2] as number[]).reduce((s, x, j) => s + x * (row[j] as number), 0) + ((D[k] ?? [])[0] ?? 0)] as [number, number]),
    }));
    const svg = xyPlot(series, { title: 'Step response (first input)', xLabel: 'Time (s)', yLabel: 'Output' });
    return { fields, output, preview: { kind: 'svg', svg } };
  },
});
