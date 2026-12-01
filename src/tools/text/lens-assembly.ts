import { fmt, type Mat, matmul } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Surfaces left to right: radius mm (0 for flat), then the gap after it mm, and the glass index of that gap (1 for air)
# A cemented achromatic doublet, f ≈ 100 mm
61.47   6.0  1.5168   # N-BK7
-44.64  2.5  1.6727   # N-SF5
-129.94 96.4 1`;

export interface Surface {
  r: number;
  t: number;
  n: number;
}

export function parseSurfaces(text: string): Surface[] {
  const out: Surface[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [r, t, n] = line.split(/[\s,]+/).map(Number);
    if (![r, t, n].every((v) => v !== undefined && Number.isFinite(v))) throw new Error(`Each surface needs radius, gap and index: “${line}”`);
    out.push({ r: r as number, t: t as number, n: n as number });
  }
  if (!out.length) throw new Error('Describe at least one surface.');
  return out;
}

/** System ABCD matrix from the first to the last surface, starting in a medium of index n0. */
export function systemMatrix(surfaces: readonly Surface[], n0 = 1): { m: Mat; nEnd: number } {
  let m: Mat = [
    [1, 0],
    [0, 1],
  ];
  let n = n0;
  surfaces.forEach((s, i) => {
    const power = s.r === 0 ? 0 : (s.n - n) / s.r;
    m = matmul(
      [
        [1, 0],
        [-power / s.n, n / s.n],
      ],
      m,
    );
    if (i < surfaces.length - 1)
      m = matmul(
        [
          [1, s.t],
          [0, 1],
        ],
        m,
      );
    n = s.n;
  });
  return { m, nEnd: n };
}

export default defineTextTool({
  input: { label: 'Surfaces', sample: SAMPLE, placeholder: SAMPLE },
  output: false,
  options: [
    { key: 'height', label: 'Marginal ray height', type: 'number', default: 10, min: 0.1, step: 0.5, unit: 'mm' },
    { key: 'object', label: 'Object distance (0 for infinity)', type: 'number', default: 0, min: 0, step: 10, unit: 'mm' },
  ],
  run(input, o) {
    const surfaces = parseSurfaces(input);
    const { m } = systemMatrix(surfaces);
    const [[A, B], [C, D]] = m as [[number, number], [number, number]];
    if (Math.abs(C) < 1e-12) throw new Error('The system has no optical power (afocal).');
    const efl = -1 / C;
    const bfl = -A / C;
    const ffl = -D / C;
    const vertices: number[] = [0];
    for (const s of surfaces.slice(0, -1)) vertices.push((vertices[vertices.length - 1] as number) + s.t);
    const length = vertices[vertices.length - 1] as number;
    const fields: Field[] = [
      { label: 'Effective focal length', value: `${fmt(efl, 6)} mm`, mono: true, tone: 'ok' },
      { label: 'Back focal length (last surface to focus)', value: `${fmt(bfl, 6)} mm`, mono: true },
      { label: 'Front focal length (focus to first surface)', value: `${fmt(ffl, 6)} mm`, mono: true },
      { label: 'Rear principal plane from the last surface', value: `${fmt(bfl - efl, 6)} mm`, mono: true },
      { label: 'Optical power', value: `${fmt(1000 / efl, 5)} dioptres`, mono: true },
      { label: 'f-number for this marginal height', value: `f/${fmt(efl / (2 * o.height), 4)}`, mono: true },
      { label: 'Matrix A B C D', value: [A, B, C, D].map((v) => fmt(v, 6)).join(', '), mono: true },
    ];
    if (o.object > 0) {
      // Image of an object at distance u before the first surface.
      const u = o.object;
      const image = -(A * u + B) / (C * u + D);
      fields.push({ label: 'Image after the last surface', value: `${fmt(image, 6)} mm, magnification ${fmt(1 / (C * u + D), 5)}`, mono: true });
    }
    // Trace a fan of rays from infinity (or the object) through each surface.
    const end = length + Math.max(bfl, 10) * 1.2;
    const start = o.object > 0 ? -o.object : -Math.max(20, length * 0.3);
    const scaleX = 560 / (end - start);
    const scaleY = 110 / Math.max(o.height * 1.4, 1e-9);
    const X = (z: number) => 30 + (z - start) * scaleX;
    const Y = (h: number) => 140 - h * scaleY;
    const parts: string[] = [`<line x1='20' y1='140' x2='${r2(X(end))}' y2='140' stroke='#b4bec6' stroke-dasharray='6 4'/>`];
    surfaces.forEach((s, i) => {
      const z = vertices[i] as number;
      if (s.r === 0) parts.push(`<line x1='${r2(X(z))}' y1='${r2(Y(o.height * 1.3))}' x2='${r2(X(z))}' y2='${r2(Y(-o.height * 1.3))}' stroke='#17694e' stroke-width='1.5'/>`);
      else {
        const pts: string[] = [];
        for (let k = -20; k <= 20; k++) {
          const h = (k / 20) * o.height * 1.3;
          const sag = s.r - Math.sign(s.r) * Math.sqrt(Math.max(0, s.r * s.r - h * h));
          pts.push(`${r2(X(z + sag))} ${r2(Y(h))}`);
        }
        parts.push(`<path d='M${pts.join('L')}' fill='none' stroke='#17694e' stroke-width='1.5'/>`);
      }
    });
    for (const fraction of [-1, -0.5, 0.5, 1]) {
      let h = fraction * o.height;
      let angle = o.object > 0 ? h / o.object : 0;
      let n = 1;
      let z = start;
      const pts = [`${r2(X(z))} ${r2(Y(o.object > 0 ? 0 : h))}`];
      if (o.object > 0) {
        angle = h / o.object;
        h = 0 + angle * o.object;
      }
      z = 0;
      surfaces.forEach((s, i) => {
        pts.push(`${r2(X(vertices[i] as number))} ${r2(Y(h))}`);
        const power = s.r === 0 ? 0 : (s.n - n) / s.r;
        angle = (n * angle - power * h) / s.n;
        n = s.n;
        const gap = i < surfaces.length - 1 ? s.t : end - (vertices[i] as number);
        h += angle * gap;
        z = (vertices[i] as number) + gap;
      });
      pts.push(`${r2(X(z))} ${r2(Y(h))}`);
      parts.push(`<path d='M${pts.join('L')}' fill='none' stroke='#D55E00' stroke-width='1'/>`);
    }
    parts.push(label(X(length + bfl), 158, 'F′', { anchor: 'middle', size: 11, weight: 600 }));
    return { fields, warnings: ['Paraxial (first-order) optics: aberrations are not modelled.'], preview: { kind: 'svg', svg: figure(620, 280, parts.join('')) } };
  },
});
