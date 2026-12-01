import { fmt } from '../../lib/eng/num';
import { diverging, esc, figure, INK, viridis } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# charge <coulombs> <x m> <y m>      — point charges in the plane
# wire <amperes> <x m> <y m>         — long straight wires across the page (+ out of the page)
charge 5e-9 -0.05 0
charge -5e-9 0.05 0
wire 10 0 0.08
wire -10 0 -0.08`;

const K = 8.9875517923e9;
const MU0_2PI = 2e-7;

export interface Source {
  readonly kind: 'charge' | 'wire';
  readonly value: number;
  readonly x: number;
  readonly y: number;
}

export function parseSources(text: string): Source[] {
  return text
    .split('\n')
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const m = /^(charge|q|wire|i|current)\s+([-+\d.eE]+)\s*(n|u|µ|m)?\w*\s+([-+\d.eE]+)\s*,?\s*([-+\d.eE]+)$/i.exec(line);
      if (!m?.[1] || !m[2] || !m[4] || !m[5]) throw new ToolError(`"${line}" should be "charge 5e-9 0 0.1" or "wire 10 0.3 0".`);
      const scale = { n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3 }[m[3] ?? ''] ?? 1;
      return { kind: /^(charge|q)$/i.test(m[1]) ? 'charge' : 'wire', value: Number(m[2]) * scale, x: Number(m[4]), y: Number(m[5]) } as Source;
    });
}

export function eField(sources: readonly Source[], x: number, y: number): [number, number, number] {
  let ex = 0;
  let ey = 0;
  let v = 0;
  for (const s of sources) {
    if (s.kind !== 'charge') continue;
    const dx = x - s.x;
    const dy = y - s.y;
    const r2 = dx * dx + dy * dy;
    const r = Math.sqrt(r2);
    if (r < 1e-9) continue;
    const e = (K * s.value) / r2;
    ex += (e * dx) / r;
    ey += (e * dy) / r;
    v += (K * s.value) / r;
  }
  return [ex, ey, v];
}

export function bField(sources: readonly Source[], x: number, y: number): [number, number] {
  let bx = 0;
  let by = 0;
  for (const s of sources) {
    if (s.kind !== 'wire') continue;
    const dx = x - s.x;
    const dy = y - s.y;
    const r2 = dx * dx + dy * dy;
    if (r2 < 1e-18) continue;
    const b = (MU0_2PI * s.value) / r2;
    bx += -b * dy;
    by += b * dx;
  }
  return [bx, by];
}

function trace(
  field: (x: number, y: number) => [number, number],
  x0: number,
  y0: number,
  bounds: number,
  stop: (x: number, y: number) => boolean,
  step: number,
  max = 2000,
  closed = false,
): [number, number][] {
  const pts: [number, number][] = [[x0, y0]];
  let x = x0;
  let y = y0;
  const dir = (px: number, py: number): [number, number] => {
    const [fx, fy] = field(px, py);
    const m = Math.hypot(fx, fy) || 1;
    return [fx / m, fy / m];
  };
  for (let i = 0; i < max; i++) {
    const [k1x, k1y] = dir(x, y);
    const [k2x, k2y] = dir(x + (step / 2) * k1x, y + (step / 2) * k1y);
    const [k3x, k3y] = dir(x + (step / 2) * k2x, y + (step / 2) * k2y);
    const [k4x, k4y] = dir(x + step * k3x, y + step * k3y);
    x += (step / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    y += (step / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
    pts.push([x, y]);
    if (Math.abs(x) > bounds || Math.abs(y) > bounds || stop(x, y)) break;
    if (closed && i > 20 && Math.hypot(x - x0, y - y0) < step * 1.5) {
      pts.push([x0, y0]);
      break;
    }
  }
  return pts;
}

export default defineTextTool({
  input: { label: 'Charges and wires', sample: SAMPLE },
  output: { label: 'Field values' },
  options: [
    {
      key: 'show',
      label: 'Draw',
      type: 'segmented',
      choices: [
        { value: 'electric', label: 'Electric field and potential' },
        { value: 'magnetic', label: 'Magnetic field' },
      ],
      default: 'electric',
    },
    { key: 'size', label: 'Half-width of the view', type: 'number', default: 0.15, min: 0.001, step: 0.01, unit: 'm' },
    { key: 'px', label: 'Probe x', type: 'number', default: 0, step: 0.01, unit: 'm' },
    { key: 'py', label: 'Probe y', type: 'number', default: 0.03, step: 0.01, unit: 'm' },
    { key: 'lines', label: 'Field lines per source', type: 'number', default: 16, min: 4, max: 48, step: 2 },
  ],
  run(input, o) {
    const sources = parseSources(input);
    if (sources.length === 0) return '';
    const L = o.size;
    const [ex, ey, v] = eField(sources, o.px, o.py);
    const [bx, by] = bField(sources, o.px, o.py);
    const fields: Field[] = [
      { label: '|E| at the probe', value: `${fmt(Math.hypot(ex, ey), 5)} V/m` },
      { label: 'E direction', value: `${fmt((Math.atan2(ey, ex) * 180) / Math.PI, 4)}°` },
      { label: 'Potential', value: `${fmt(v, 5)} V` },
      { label: '|B| at the probe', value: `${fmt(Math.hypot(bx, by) * 1e6, 5)} µT` },
      { label: 'B direction', value: `${fmt((Math.atan2(by, bx) * 180) / Math.PI, 4)}°` },
    ];
    const W = 520;
    const sx = (x: number): number => ((x + L) / (2 * L)) * W;
    const sy = (y: number): number => W - ((y + L) / (2 * L)) * W;
    const cells = 64;
    const values: number[][] = [];
    for (let i = 0; i < cells; i++) {
      const row: number[] = [];
      for (let j = 0; j < cells; j++) {
        const x = -L + ((j + 0.5) / cells) * 2 * L;
        const y = L - ((i + 0.5) / cells) * 2 * L;
        if (o.show === 'electric') row.push(eField(sources, x, y)[2]);
        else {
          const [b1, b2] = bField(sources, x, y);
          row.push(Math.log10(Math.hypot(b1, b2) + 1e-12));
        }
      }
      values.push(row);
    }
    const flat = values
      .flat()
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const lo = flat[Math.floor(flat.length * 0.05)] ?? 0;
    const hi = flat[Math.floor(flat.length * 0.95)] ?? 1;
    const span = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    let body = values
      .map((row, i) =>
        row
          .map((val, j) => {
            const colour = o.show === 'electric' ? diverging(Math.max(-1, Math.min(1, val / span))) : viridis(Math.max(0, Math.min(1, (val - lo) / (hi - lo || 1))));
            return `<rect x='${(j * W) / cells}' y='${(i * W) / cells + 30}' width='${W / cells + 0.5}' height='${W / cells + 0.5}' fill='${colour}'/>`;
          })
          .join(''),
      )
      .join('');
    const step = L / 150;
    const near =
      (kind: Source['kind']) =>
      (x: number, y: number): boolean =>
        sources.some((s) => s.kind === kind && Math.hypot(x - s.x, y - s.y) < step * 2);
    const lines: [number, number][][] = [];
    if (o.show === 'electric') {
      const positives = sources.filter((s) => s.kind === 'charge' && s.value > 0);
      const seeds = positives.length ? positives : sources.filter((s) => s.kind === 'charge');
      const sign = positives.length ? 1 : -1;
      for (const s of seeds)
        for (let k = 0; k < o.lines; k++) {
          const a = (2 * Math.PI * k) / o.lines;
          lines.push(
            trace(
              (x, y) => {
                const [fx, fy] = eField(sources, x, y);
                return [sign * fx, sign * fy];
              },
              s.x + step * 2 * Math.cos(a),
              s.y + step * 2 * Math.sin(a),
              L * 1.2,
              near('charge'),
              step,
            ),
          );
        }
    } else {
      for (const s of sources.filter((w) => w.kind === 'wire'))
        for (let k = 1; k <= Math.max(2, Math.round(o.lines / 4)); k++)
          lines.push(
            trace(
              (x, y) => bField(sources, x, y),
              s.x + (k * L) / 10,
              s.y,
              L * 1.2,
              () => false,
              step,
              4000,
              true,
            ),
          );
    }
    body += lines
      .map(
        (pts) =>
          `<polyline points='${pts.map(([x, y]) => `${sx(x).toFixed(1)},${(sy(y) + 30).toFixed(1)}`).join(' ')}' fill='none' stroke='${o.show === 'electric' ? '#1d2b36' : '#ffffff'}' stroke-opacity='0.8' stroke-width='1.1'/>`,
      )
      .join('');
    for (const s of sources) {
      const cx = sx(s.x);
      const cy = sy(s.y) + 30;
      if (s.kind === 'charge')
        body += `<circle cx='${cx}' cy='${cy}' r='9' fill='${s.value > 0 ? '#c0392b' : '#2c5aa0'}' stroke='#fff' stroke-width='1.5'/><text x='${cx}' y='${cy + 4}' text-anchor='middle' font-size='13' font-weight='700' fill='#fff' font-family='Barlow, system-ui, sans-serif'>${s.value > 0 ? '+' : '−'}</text>`;
      else
        body += `<circle cx='${cx}' cy='${cy}' r='9' fill='#222' stroke='#fff' stroke-width='1.5'/>${s.value > 0 ? `<circle cx='${cx}' cy='${cy}' r='2.5' fill='#fff'/>` : `<path d='M${cx - 4} ${cy - 4}L${cx + 4} ${cy + 4}M${cx + 4} ${cy - 4}L${cx - 4} ${cy + 4}' stroke='#fff' stroke-width='1.8'/>`}`;
    }
    body += `<circle cx='${sx(o.px)}' cy='${sy(o.py) + 30}' r='4' fill='none' stroke='${INK}' stroke-width='2'/>`;
    body += `<text x='6' y='${W + 46}' font-size='11' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(`view ±${L} m · ${o.show === 'electric' ? 'colour: potential (red +, blue −)' : 'colour: log |B|'} · ○ probe`)}</text>`;
    const output = [
      'x m,y m,Ex V/m,Ey V/m,V volts,Bx T,By T',
      ...[-1, -0.5, 0, 0.5, 1].flatMap((i) =>
        [-1, -0.5, 0, 0.5, 1].map((j) => {
          const x = j * L * 0.9;
          const y = i * L * 0.9;
          const e = eField(sources, x, y);
          const b = bField(sources, x, y);
          return `${fmt(x, 4)},${fmt(y, 4)},${e[0].toExponential(3)},${e[1].toExponential(3)},${e[2].toExponential(3)},${b[0].toExponential(3)},${b[1].toExponential(3)}`;
        }),
      ),
    ];
    return {
      output: output.join('\n'),
      fields,
      warnings: ['Charges are points in the drawing plane (3-D Coulomb field); wires are infinitely long and cross the plane at right angles. Materials and induced charges are not modelled.'],
      preview: { kind: 'svg', svg: figure(W, W + 54, body, o.show === 'electric' ? 'Electric field lines and potential' : 'Magnetic field lines') },
    };
  },
});
