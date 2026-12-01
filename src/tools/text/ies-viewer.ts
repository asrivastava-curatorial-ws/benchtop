import { fmt } from '../../lib/eng/num';
import { polarPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** A downlight-like sample: cosine to the power 3 up to 90°, in IES LM-63-2002 form. */
function sampleIes(): string {
  const vertical = Array.from({ length: 19 }, (_, i) => i * 5);
  const candela = vertical.map((g) => (g < 90 ? Math.round(1200 * Math.cos((g * Math.PI) / 180) ** 3) : 0));
  return [
    'IESNA:LM-63-2002',
    '[TEST] Benchtop sample',
    '[MANUFAC] Example',
    '[LUMINAIRE] 15 W LED downlight, 60° beam',
    'TILT=NONE',
    '1 1200 1 19 1 1 2 0.15 0.15 0.05',
    '1 1 15',
    vertical.join(' '),
    '0',
    candela.join(' '),
  ].join('\n');
}

export interface Photometry {
  kind: 'IES' | 'LDT';
  name: string;
  vertical: number[];
  horizontal: number[];
  /** candela[h][v] */
  candela: number[][];
  ratedLumens: number;
}

export function parseIes(text: string): Photometry {
  const lines = text.split(/\r?\n/);
  const tilt = lines.findIndex((l) => l.trim().toUpperCase().startsWith('TILT='));
  if (tilt < 0) throw new Error('No TILT= line: this is not an IES LM-63 file.');
  const name = (lines.find((l) => /^\[LUMINAIRE\]/i.test(l)) ?? '').replace(/^\[LUMINAIRE\]\s*/i, '') || 'IES file';
  let body = lines.slice(tilt + 1).join(' ');
  if (/TILT=INCLUDE/i.test(lines[tilt] as string)) {
    const nums = body.trim().split(/\s+/).map(Number);
    const count = nums[1] as number;
    body = nums.slice(2 + 2 * count).join(' ');
  }
  const n = body
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [lamps, lumens, multiplier, nv, nh] = n as [number, number, number, number, number];
  let at = 13;
  const vertical = n.slice(at, at + nv);
  at += nv;
  const horizontal = n.slice(at, at + nh);
  at += nh;
  const candela: number[][] = [];
  for (let h = 0; h < nh; h++) {
    candela.push(n.slice(at, at + nv).map((v) => v * multiplier));
    at += nv;
  }
  if (candela.some((row) => row.length !== nv || row.some((v) => !Number.isFinite(v)))) throw new Error('The candela table is shorter than the angles say.');
  return { kind: 'IES', name, vertical, horizontal, candela, ratedLumens: lamps * lumens };
}

export function parseLdt(text: string): Photometry {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const num = (i: number) => Number((lines[i] ?? '').replace(',', '.'));
  const isym = num(2);
  const mc = num(3);
  const ng = num(5);
  const name = lines[8] ?? 'LDT file';
  const sets = num(25);
  let at = 26;
  let flux = 0;
  for (let s = 0; s < sets; s++) {
    flux += num(at + 2) * Math.max(1, num(at));
    at += 6;
  }
  at += 10; // direct ratios
  const cAngles = Array.from({ length: mc }, (_, i) => num(at + i));
  at += mc;
  const gAngles = Array.from({ length: ng }, (_, i) => num(at + i));
  at += ng;
  // Which C planes are stored depends on the symmetry.
  const stored = isym === 1 ? 1 : isym === 2 ? Math.floor(mc / 2) + 1 : isym === 3 ? Math.floor(mc / 2) + 1 : isym === 4 ? Math.floor(mc / 4) + 1 : mc;
  const factor = (num(23) || 1) * (flux / 1000);
  const candela: number[][] = [];
  for (let c = 0; c < stored; c++) {
    candela.push(Array.from({ length: ng }, (_, g) => num(at + g) * factor));
    at += ng;
  }
  return { kind: 'LDT', name, vertical: gAngles, horizontal: cAngles.slice(0, stored), candela, ratedLumens: flux };
}

/** Luminous flux from the candela distribution, assuming rotational symmetry when one plane is given. */
export function fluxOf(p: Photometry): number {
  let total = 0;
  const planes = p.candela.length;
  for (let h = 0; h < planes; h++) {
    let plane = 0;
    for (let v = 0; v < p.vertical.length - 1; v++) {
      const a = ((p.vertical[v] as number) * Math.PI) / 180;
      const b = ((p.vertical[v + 1] as number) * Math.PI) / 180;
      const i = (((p.candela[h] as number[])[v] as number) + ((p.candela[h] as number[])[v + 1] as number)) / 2;
      plane += i * 2 * Math.PI * (Math.cos(a) - Math.cos(b));
    }
    total += plane / planes;
  }
  return total;
}

export default defineTextTool({
  input: { label: 'IES (LM-63) or EULUMDAT (.ldt) file', sample: sampleIes(), accept: '.ies,.ldt', placeholder: 'IESNA:LM-63-2002…' },
  output: false,
  options: [],
  run(input) {
    const p = /TILT=/i.test(input) ? parseIes(input) : parseLdt(input);
    const flat = p.candela.flat();
    const peak = Math.max(...flat);
    const first = p.candela[0] as number[];
    const angleAt = (fraction: number) => {
      for (let v = 1; v < p.vertical.length; v++)
        if ((first[v] as number) < peak * fraction)
          return (
            2 *
            ((p.vertical[v - 1] as number) +
              (((p.vertical[v] as number) - (p.vertical[v - 1] as number)) * ((first[v - 1] as number) - peak * fraction)) / ((first[v - 1] as number) - (first[v] as number)))
          );
      return Number.NaN;
    };
    const flux = fluxOf(p);
    const fields: Field[] = [
      { label: 'Luminaire', value: p.name },
      { label: 'Format', value: `${p.kind}: ${p.vertical.length} vertical × ${p.horizontal.length} horizontal angles` },
      { label: 'Peak intensity', value: `${fmt(peak, 5)} cd`, mono: true },
      {
        label: 'Flux from the distribution',
        value: `${fmt(flux, 5)} lm${p.ratedLumens > 0 ? ` (lamps rated ${fmt(p.ratedLumens, 5)} lm, efficiency ${fmt((100 * flux) / p.ratedLumens, 4)} %)` : ''}`,
        mono: true,
      },
      { label: 'Beam angle (50 %)', value: `${fmt(angleAt(0.5), 4)}°`, mono: true },
      { label: 'Field angle (10 %)', value: `${fmt(angleAt(0.1), 4)}°`, mono: true },
    ];
    // Polar curve of the first plane and the plane 90° round, mirrored like a data sheet.
    const plane = (index: number) => p.vertical.map((g, v) => [(Math.PI + (g * Math.PI) / 180) % (2 * Math.PI), (p.candela[index] as number[])[v] as number] as [number, number]);
    const mirror = (pts: [number, number][]) => pts.map(([a, r]) => [2 * Math.PI - a, r] as [number, number]).reverse();
    const second = p.horizontal.findIndex((h) => Math.abs(h - 90) < 1e-6);
    const series = [{ name: `C${p.horizontal[0] ?? 0}`, points: [...mirror(plane(0)), ...plane(0)] }];
    if (second > 0) series.push({ name: 'C90', points: [...mirror(plane(second)), ...plane(second)] });
    return { fields, preview: { kind: 'svg', svg: polarPlot(series, { title: 'Intensity distribution (cd), 0° straight down', rMax: peak * 1.05 }) } };
  },
});
