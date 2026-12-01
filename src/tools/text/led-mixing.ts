import { cctDuv, planckXy, spectralLocus, xyToSrgb } from '../../lib/eng/cie';
import { fmt, solve } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const xyz = (x: number, y: number, Y: number): [number, number, number] => [(x * Y) / y, Y, ((1 - x - y) * Y) / y];

/** The mixture of several sources given chromaticities (x, y) and luminous fluxes. */
export function mix(sources: readonly { x: number; y: number; lumens: number }[]): { x: number; y: number; lumens: number } {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (const s of sources) {
    const [a, b, c] = xyz(s.x, s.y, s.lumens);
    X += a;
    Y += b;
    Z += c;
  }
  const sum = X + Y + Z || 1;
  return { x: X / sum, y: Y / sum, lumens: Y };
}

/** Luminous fluxes of three primaries that make the target chromaticity with total flux Y (null if outside the gamut). */
export function solveRgb(primaries: readonly [number, number][], target: [number, number], total: number): number[] | null {
  const m = [0, 1, 2].map((row) => primaries.map(([x, y]) => xyz(x, y, 1)[row] as number));
  const t = xyz(target[0], target[1], total);
  const fluxes = solve(m, t);
  return fluxes.every((f) => f >= -1e-9) ? fluxes : null;
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'channels',
      label: 'LED channels',
      type: 'list',
      item: [
        { key: 'name', label: 'Name', type: 'text', default: 'LED' },
        { key: 'x', label: 'x', type: 'number', default: 0.3, min: 0, max: 0.8, step: 0.001 },
        { key: 'y', label: 'y', type: 'number', default: 0.3, min: 0.001, max: 0.9, step: 0.001 },
        { key: 'lumens', label: 'Flux at full power', type: 'number', default: 100, min: 0, step: 10, unit: 'lm' },
        { key: 'level', label: 'Level', type: 'number', default: 100, min: 0, max: 100, step: 1, unit: '%' },
      ],
      default: [
        { name: 'Red', x: 0.7, y: 0.299, lumens: 60, level: 100 },
        { name: 'Green', x: 0.17, y: 0.7, lumens: 140, level: 60 },
        { name: 'Blue', x: 0.135, y: 0.06, lumens: 25, level: 80 },
        { name: 'Warm white', x: 0.459, y: 0.411, lumens: 180, level: 50 },
      ],
      min: 1,
      max: 8,
      itemLabel: 'Channel',
    },
    { key: 'target', label: 'Find RGB levels for a white of', type: 'number', default: 4000, min: 0, max: 20000, step: 100, unit: 'K', help: '0 to skip. Uses the first three channels as primaries.' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const channels = o.channels.map((c) => ({ name: String(c.name), x: Number(c.x), y: Number(c.y), lumens: Number(c.lumens), level: Number(c.level) }));
    const mixed = mix(channels.map((c) => ({ x: c.x, y: c.y, lumens: (c.lumens * c.level) / 100 })));
    const { cct, duv } = cctDuv([mixed.x, mixed.y]);
    const fields: Field[] = [
      { label: 'Mixed chromaticity (x, y)', value: `${fmt(mixed.x, 4)}, ${fmt(mixed.y, 4)}`, mono: true, swatch: xyToSrgb([mixed.x, mixed.y]) },
      { label: 'Flux', value: `${fmt(mixed.lumens, 5)} lm`, mono: true },
      { label: 'Correlated colour temperature', value: `${fmt(cct, 5)} K, Duv ${fmt(duv, 3)}`, mono: true, tone: Math.abs(duv) > 0.006 ? 'warn' : 'ok' },
    ];
    const warnings: string[] = [];
    if (Math.abs(duv) > 0.006)
      warnings.push(
        `Duv ${fmt(duv, 3)} is far from the black-body line, so the light looks ${duv > 0 ? 'greenish' : 'pinkish'}: CCT is not meaningful beyond ±0.006 (ANSI C78.377 allows about ±0.006).`,
      );
    if (o.target > 0 && channels.length >= 3) {
      const wp = planckXy(o.target);
      const primaries = channels.slice(0, 3).map((c) => [c.x, c.y] as [number, number]);
      const total = Math.min(...channels.slice(0, 3).map((c) => c.lumens)) * 3;
      const fluxes = solveRgb(primaries, wp, total);
      if (!fluxes) warnings.push(`${o.target} K lies outside the triangle of the first three channels.`);
      else {
        const scale = Math.min(...fluxes.map((f, i) => (channels[i]?.lumens ?? 1) / Math.max(f, 1e-9)), 1e9);
        fields.push({
          label: `Levels for ${o.target} K on the black-body line`,
          value: fluxes.map((f, i) => `${channels[i]?.name} ${fmt((100 * f * scale) / (channels[i]?.lumens ?? 1), 4)} %`).join(', '),
          mono: true,
          tone: 'ok',
        });
        fields.push({ label: 'Flux at those levels', value: `${fmt(fluxes.reduce((s, f) => s + f, 0) * scale, 5)} lm`, mono: true });
      }
    }
    // CIE 1931 diagram.
    const size = 340;
    const X = (x: number) => 30 + (x / 0.8) * size;
    const Y = (y: number) => 20 + (1 - y / 0.9) * size;
    const locus = spectralLocus();
    const parts = [`<path d='M${locus.map(([x, y]) => `${r2(X(x))} ${r2(Y(y))}`).join('L')}Z' fill='#f6f8f9' stroke='#19222a'/>`];
    const planck: string[] = [];
    for (let t = 1500; t <= 20000; t *= 1.05) {
      const [x, y] = planckXy(t);
      planck.push(`${r2(X(x))} ${r2(Y(y))}`);
    }
    parts.push(`<path d='M${planck.join('L')}' fill='none' stroke='#8d99a3' stroke-dasharray='3 2'/>`);
    if (channels.length >= 3)
      parts.push(
        `<path d='M${channels
          .slice(0, 3)
          .map((c) => `${r2(X(c.x))} ${r2(Y(c.y))}`)
          .join('L')}Z' fill='none' stroke='#0072B2'/>`,
      );
    for (const c of channels) parts.push(`<circle cx='${r2(X(c.x))}' cy='${r2(Y(c.y))}' r='5' fill='${xyToSrgb([c.x, c.y])}' stroke='#19222a'/>`, label(X(c.x) + 7, Y(c.y) - 6, c.name, { size: 10 }));
    parts.push(
      `<circle cx='${r2(X(mixed.x))}' cy='${r2(Y(mixed.y))}' r='6' fill='${xyToSrgb([mixed.x, mixed.y])}' stroke='#b3261e' stroke-width='2'/>`,
      label(X(mixed.x) + 8, Y(mixed.y) + 14, 'mix', { size: 10, weight: 600 }),
    );
    return { fields, warnings, preview: { kind: 'svg', svg: figure(size + 60, size + 50, parts.join(''), 'CIE 1931 chromaticity') } };
  },
});
