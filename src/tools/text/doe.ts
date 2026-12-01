import { fmt, rng } from '../../lib/eng/num';
import { COLORS, esc, figure, INK, MUTED } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# factor, low, high (and an optional centre for 3-level designs)
Temperature, 160, 200
Time, 20, 40
Pressure, 2, 4
Catalyst, A, B`;

interface Factor {
  readonly name: string;
  readonly low: string;
  readonly high: string;
  readonly mid?: string;
}

/** Coded ±1 matrix of a full 2^k factorial in standard (Yates) order. */
export function fullFactorial(k: number): number[][] {
  return Array.from({ length: 2 ** k }, (_, run) => Array.from({ length: k }, (_, j) => ((run >> j) & 1 ? 1 : -1)));
}

/** Standard generators for 2^(k-p) fractional factorials (Box, Hunter & Hunter), as column products of the base factors. */
const GENERATORS: Record<string, { gens: number[][]; resolution: string }> = {
  '3-1': { gens: [[0, 1]], resolution: 'III' },
  '4-1': { gens: [[0, 1, 2]], resolution: 'IV' },
  '5-1': { gens: [[0, 1, 2, 3]], resolution: 'V' },
  '5-2': {
    gens: [
      [0, 1],
      [0, 2],
    ],
    resolution: 'III',
  },
  '6-1': { gens: [[0, 1, 2, 3, 4]], resolution: 'VI' },
  '6-2': {
    gens: [
      [0, 1, 2],
      [1, 2, 3],
    ],
    resolution: 'IV',
  },
  '6-3': {
    gens: [
      [0, 1],
      [0, 2],
      [1, 2],
    ],
    resolution: 'III',
  },
  '7-1': { gens: [[0, 1, 2, 3, 4, 5]], resolution: 'VII' },
  '7-2': {
    gens: [
      [0, 1, 2, 3],
      [0, 1, 3, 4],
    ],
    resolution: 'IV',
  },
  '7-3': {
    gens: [
      [0, 1, 2],
      [1, 2, 3],
      [0, 2, 3],
    ],
    resolution: 'IV',
  },
  '7-4': {
    gens: [
      [0, 1],
      [0, 2],
      [1, 2],
      [0, 1, 2],
    ],
    resolution: 'III',
  },
};

export function fractional(k: number, p: number): { runs: number[][]; resolution: string } {
  const g = GENERATORS[`${k}-${p}`];
  if (!g) throw new ToolError(`No standard 2^(${k}−${p}) design is built in; choose a smaller fraction.`);
  const base = fullFactorial(k - p);
  return { runs: base.map((row) => [...row, ...g.gens.map((cols) => cols.reduce((prod, c) => prod * (row[c] ?? 1), 1))]), resolution: g.resolution };
}

export function plackettBurman(k: number): number[][] {
  const first = [1, 1, -1, 1, 1, 1, -1, -1, -1, 1, -1];
  if (k > 11) throw new ToolError('The built-in Plackett–Burman design has 12 runs for up to 11 factors.');
  const rows = Array.from({ length: 11 }, (_, i) => Array.from({ length: 11 }, (_, j) => first[(j - i + 11) % 11] ?? 1));
  rows.push(new Array<number>(11).fill(-1));
  return rows.map((r) => r.slice(0, k));
}

export function boxBehnken(k: number, centre: number): number[][] {
  if (k < 3) throw new ToolError('Box–Behnken designs need at least three factors.');
  const runs: number[][] = [];
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++)
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const row = new Array<number>(k).fill(0);
          row[i] = a;
          row[j] = b;
          runs.push(row);
        }
  for (let c = 0; c < centre; c++) runs.push(new Array<number>(k).fill(0));
  return runs;
}

export function centralComposite(k: number, centre: number, face: boolean): { runs: number[][]; alpha: number } {
  const alpha = face ? 1 : (2 ** k) ** 0.25;
  const runs = fullFactorial(k);
  for (let i = 0; i < k; i++)
    for (const s of [-1, 1]) {
      const row = new Array<number>(k).fill(0);
      row[i] = s * alpha;
      runs.push(row);
    }
  for (let c = 0; c < centre; c++) runs.push(new Array<number>(k).fill(0));
  return { runs, alpha };
}

export function latinHypercube(k: number, n: number, seed: number): number[][] {
  const random = rng(seed);
  const cols = Array.from({ length: k }, () => {
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [perm[i], perm[j]] = [perm[j] ?? 0, perm[i] ?? 0];
    }
    return perm.map((p) => ((p + random()) / n) * 2 - 1);
  });
  return Array.from({ length: n }, (_, r) => cols.map((c) => c[r] ?? 0));
}

const TAGUCHI: Record<string, number[][]> = {
  L4: [
    [1, 1, 1],
    [1, 2, 2],
    [2, 1, 2],
    [2, 2, 1],
  ],
  L8: [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 2, 2, 2, 2],
    [1, 2, 2, 1, 1, 2, 2],
    [1, 2, 2, 2, 2, 1, 1],
    [2, 1, 2, 1, 2, 1, 2],
    [2, 1, 2, 2, 1, 2, 1],
    [2, 2, 1, 1, 2, 2, 1],
    [2, 2, 1, 2, 1, 1, 2],
  ],
  L9: [
    [1, 1, 1, 1],
    [1, 2, 2, 2],
    [1, 3, 3, 3],
    [2, 1, 2, 3],
    [2, 2, 3, 1],
    [2, 3, 1, 2],
    [3, 1, 3, 2],
    [3, 2, 1, 3],
    [3, 3, 2, 1],
  ],
};

function actual(f: Factor, coded: number): string {
  const lo = Number(f.low);
  const hi = Number(f.high);
  if (Number.isFinite(lo) && Number.isFinite(hi) && f.low.trim() !== '' && f.high.trim() !== '') return fmt(lo + ((coded + 1) / 2) * (hi - lo), 6);
  if (coded <= -0.5) return f.low;
  if (coded >= 0.5) return f.high;
  return f.mid ?? 'centre';
}

/** Main effects and two-factor interactions from a two-level design with responses. */
export function effects(runs: number[][], y: number[], names: string[]): [string, number][] {
  const out: [string, number][] = [];
  const effect = (col: (row: number[]) => number): number => {
    let plus = 0;
    let minus = 0;
    let np = 0;
    let nm = 0;
    runs.forEach((row, i) => {
      const s = col(row);
      if (s > 0) {
        plus += y[i] ?? 0;
        np++;
      } else if (s < 0) {
        minus += y[i] ?? 0;
        nm++;
      }
    });
    return np && nm ? plus / np - minus / nm : 0;
  };
  names.forEach((n, j) => {
    out.push([n, effect((r) => r[j] ?? 0)]);
  });
  for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) out.push([`${names[a]} × ${names[b]}`, effect((r) => (r[a] ?? 0) * (r[b] ?? 0))]);
  return out;
}

function pareto(items: [string, number][]): string {
  const sorted = [...items].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 15);
  const max = Math.max(1e-12, ...sorted.map(([, e]) => Math.abs(e)));
  const body = sorted
    .map(([name, e], i) => {
      const y = 40 + i * 24;
      const w = (Math.abs(e) / max) * 300;
      return `<text x='210' y='${y + 14}' text-anchor='end' font-size='12' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(name)}</text><rect x='220' y='${y + 3}' width='${Math.max(1, w)}' height='16' rx='2' fill='${e >= 0 ? COLORS[0] : COLORS[1]}'/><text x='${226 + w}' y='${y + 15}' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${fmt(e, 4)}</text>`;
    })
    .join('');
  return figure(600, 50 + sorted.length * 24, body, 'Effects (blue raises the response, orange lowers it)');
}

export default defineTextTool({
  input: { label: 'Factors: name, low, high (one per line)', sample: SAMPLE },
  input2: { label: 'Responses, one per run in design order (optional, for 2-level designs)', placeholder: '72\n81\n…' },
  output: { label: 'Design' },
  options: [
    {
      key: 'design',
      label: 'Design',
      type: 'select',
      choices: [
        { value: 'full', label: 'Full factorial, 2 levels' },
        { value: 'frac1', label: 'Half fraction 2^(k−1)' },
        { value: 'frac2', label: 'Quarter fraction 2^(k−2)' },
        { value: 'pb', label: 'Plackett–Burman (12 runs)' },
        { value: 'bbd', label: 'Box–Behnken' },
        { value: 'ccd', label: 'Central composite (rotatable)' },
        { value: 'ccf', label: 'Central composite (face-centred)' },
        { value: 'lhs', label: 'Latin hypercube' },
        { value: 'L4', label: 'Taguchi L4' },
        { value: 'L8', label: 'Taguchi L8' },
        { value: 'L9', label: 'Taguchi L9 (3 levels)' },
      ],
      default: 'full',
    },
    { key: 'centre', label: 'Centre points', type: 'number', default: 3, min: 0, max: 20, step: 1 },
    { key: 'samples', label: 'Latin hypercube runs', type: 'number', default: 10, min: 2, max: 1000, step: 1, showIf: (v) => v.design === 'lhs' },
    { key: 'randomise', label: 'Randomise the run order', type: 'toggle', default: true },
    { key: 'seed', label: 'Seed', type: 'number', default: 42, min: 0, step: 1 },
    { key: 'coded', label: 'Show coded levels too', type: 'toggle', default: false },
  ],
  run(input, o, ctx) {
    const factors: Factor[] = input
      .split('\n')
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean)
      .map((line) => {
        const [name = '', low = '-1', high = '1', mid] = line.split(/\s*[,;\t]\s*/);
        return { name, low, high, ...(mid ? { mid } : {}) };
      });
    const k = factors.length;
    if (k === 0) return '';
    let runs: number[][];
    let note = '';
    switch (o.design) {
      case 'frac1':
      case 'frac2': {
        const f = fractional(k, o.design === 'frac1' ? 1 : 2);
        runs = f.runs;
        note = `Resolution ${f.resolution}`;
        break;
      }
      case 'pb':
        runs = plackettBurman(k);
        break;
      case 'bbd':
        runs = boxBehnken(k, o.centre);
        break;
      case 'ccd':
      case 'ccf': {
        const c = centralComposite(k, o.centre, o.design === 'ccf');
        runs = c.runs;
        note = `Axial distance α = ${fmt(c.alpha, 4)}`;
        break;
      }
      case 'lhs':
        runs = latinHypercube(k, Math.round(o.samples), Math.round(o.seed));
        break;
      case 'L4':
      case 'L8':
      case 'L9': {
        const table = TAGUCHI[o.design] ?? [];
        const columns = table[0]?.length ?? 0;
        if (k > columns) throw new ToolError(`${o.design} has room for ${columns} factors.`);
        const three = o.design === 'L9';
        runs = table.map((row) => row.slice(0, k).map((level) => (three ? level - 2 : level === 1 ? -1 : 1)));
        break;
      }
      default:
        if (k > 10) throw new ToolError('A full factorial with more than 10 factors has over 1000 runs; use a fraction or Plackett–Burman.');
        runs = fullFactorial(k);
    }
    const order = runs.map((_, i) => i);
    if (o.randomise) {
      const random = rng(Math.round(o.seed) + 1);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
      }
    }
    const header = ['Run order', 'Standard order', ...factors.map((f) => f.name), ...(o.coded ? factors.map((f) => `${f.name} (coded)`) : [])];
    const lines = [header.join(',')];
    order.forEach((std, i) => {
      const row = runs[std] ?? [];
      lines.push([String(i + 1), String(std + 1), ...factors.map((f, j) => actual(f, row[j] ?? 0)), ...(o.coded ? row.map((v) => fmt(v, 4)) : [])].join(','));
    });
    const fields: Field[] = [
      { label: 'Factors', value: String(k) },
      { label: 'Runs', value: String(runs.length) },
    ];
    if (note) fields.push({ label: 'Note', value: note });
    const y = ctx.input2
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map(Number);
    const twoLevel = ['full', 'frac1', 'frac2', 'pb', 'L4', 'L8'].includes(o.design);
    if (y.length && twoLevel) {
      if (y.length !== runs.length) throw new ToolError(`There are ${y.length} responses for ${runs.length} runs; list them in standard order.`);
      const eff = effects(
        runs,
        y,
        factors.map((f) => f.name),
      );
      const main = eff.slice(0, k).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      lines.push('', 'Effect estimates (high minus low):', ...eff.map(([n, e]) => `  ${n.padEnd(28)} ${fmt(e, 6)}`));
      fields.push({ label: 'Largest main effect', value: `${main[0]?.[0]} (${fmt(main[0]?.[1] ?? 0, 4)})` });
      return {
        output: lines.join('\n'),
        fields,
        warnings: o.design !== 'full' ? ['In fractional and screening designs some interactions are aliased with main effects.'] : [],
        preview: { kind: 'svg', svg: pareto(eff) },
      };
    }
    return { output: lines.join('\n'), fields, filename: 'design.csv' };
  },
});
