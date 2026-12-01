import { fmt } from '../../lib/eng/num';
import { defineTextTool, type Field } from '../types';

type Phase = 'high' | 'low';
interface Edge {
  /** Fingers with this phase in the middle, or a plain straight edge. */
  readonly kind: 'fingers' | 'flat';
  readonly phase: Phase;
}
interface Panel {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  /** Whether this panel owns its four corner squares. */
  readonly corners: boolean;
  /** Top, right, bottom, left. */
  readonly edges: readonly [Edge, Edge, Edge, Edge];
}

/** Number of finger segments along a joint: odd, about `finger` long each. */
export const fingerCount = (length: number, finger: number): number => {
  const n = Math.max(3, Math.round(length / finger));
  return n % 2 ? n : n + 1;
};

/**
 * One edge as (along, inset) points, from its start corner to its end corner.  Inset 0 is the
 * outer line; inset t is the bottom of a slot.  Kerf moves every cut outward by half its width.
 */
export function edgeProfile(length: number, t: number, corner: Phase, edge: Edge, finger: number, kerf: number): [number, number][] {
  const states: [number, number, Phase][] = [];
  states.push([0, t, corner]);
  if (edge.kind === 'flat') states.push([t, length - t, 'high']);
  else {
    const n = fingerCount(length - 2 * t, finger);
    const step = (length - 2 * t) / n;
    for (let i = 0; i < n; i++) states.push([t + i * step, t + (i + 1) * step, (i % 2 === 0) === (edge.phase === 'high') ? 'high' : 'low']);
  }
  states.push([length - t, length, corner]);
  // Merge neighbours in the same state.
  const merged: [number, number, Phase][] = [];
  for (const s of states) {
    const last = merged[merged.length - 1];
    if (last && last[2] === s[2]) last[1] = s[1];
    else merged.push([...s]);
  }
  const k = kerf / 2;
  const inset = (state: Phase) => (state === 'high' ? -k : t - k);
  // The corner point sits where the neighbouring edge's line is.
  const cornerInset = inset(corner);
  const points: [number, number][] = [];
  merged.forEach(([a, b, state], i) => {
    const start = i === 0 ? cornerInset : a + (state === 'high' ? -k : k);
    const end = i === merged.length - 1 ? length - cornerInset : b + (state === 'high' ? k : -k);
    points.push([start, inset(state)], [end, inset(state)]);
  });
  return points;
}

/** The outline of a panel as a closed path (mm), clockwise from the top-left corner. */
export function panelPath(panel: Panel, t: number, finger: number, kerf: number): string {
  const corner: Phase = panel.corners ? 'high' : 'low';
  const { w, h } = panel;
  // Edge frames: origin, along direction, inward normal.
  const frames: [[number, number], [number, number], [number, number], number][] = [
    [[0, 0], [1, 0], [0, 1], w],
    [[w, 0], [0, 1], [-1, 0], h],
    [[w, h], [-1, 0], [0, -1], w],
    [[0, h], [0, -1], [1, 0], h],
  ];
  const points: [number, number][] = [];
  frames.forEach(([origin, along, normal, length], i) => {
    for (const [s, d] of edgeProfile(length, t, corner, panel.edges[i] as Edge, finger, kerf)) {
      points.push([origin[0] + along[0] * s + normal[0] * d, origin[1] + along[1] * s + normal[1] * d]);
    }
  });
  const same = (p: [number, number], q: [number, number]) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  const clean = points.filter((p, i) => i === 0 || !same(p, points[i - 1] as [number, number]));
  if (clean.length > 1 && same(clean[0] as [number, number], clean[clean.length - 1] as [number, number])) clean.pop();
  return `M${clean.map(([x, y]) => `${Number(x.toFixed(3))} ${Number(y.toFixed(3))}`).join('L')}Z`;
}

export function boxPanels(width: number, depth: number, height: number, top: boolean): Panel[] {
  const finger = (phase: Phase): Edge => ({ kind: 'fingers', phase });
  const flat: Edge = { kind: 'flat', phase: 'high' };
  const front: Panel = { name: 'Front', w: width, h: height, corners: true, edges: [top ? finger('high') : flat, finger('high'), finger('high'), finger('high')] };
  const side: Panel = { name: 'Left side', w: depth, h: height, corners: false, edges: [top ? finger('high') : flat, finger('low'), finger('high'), finger('low')] };
  const bottom: Panel = { name: 'Bottom', w: width, h: depth, corners: false, edges: [finger('low'), finger('low'), finger('low'), finger('low')] };
  const panels = [front, { ...front, name: 'Back' }, side, { ...side, name: 'Right side' }, bottom];
  if (top) panels.push({ ...bottom, name: 'Lid' });
  return panels;
}

export default defineTextTool({
  input: false,
  output: { label: 'SVG for the laser cutter', language: 'xml' },
  options: [
    {
      key: 'sizes',
      label: 'Sizes are',
      type: 'segmented',
      choices: [
        { value: 'outer', label: 'Outside' },
        { value: 'inner', label: 'Inside' },
      ],
      default: 'inner',
    },
    { key: 'width', label: 'Width', type: 'number', default: 120, min: 10, step: 1, unit: 'mm' },
    { key: 'depth', label: 'Depth', type: 'number', default: 80, min: 10, step: 1, unit: 'mm' },
    { key: 'height', label: 'Height', type: 'number', default: 50, min: 10, step: 1, unit: 'mm' },
    { key: 'thickness', label: 'Material thickness', type: 'number', default: 3, min: 0.5, max: 20, step: 0.1, unit: 'mm' },
    { key: 'finger', label: 'Finger width (about)', type: 'number', default: 10, min: 2, step: 0.5, unit: 'mm' },
    { key: 'kerf', label: 'Kerf (width of the cut)', type: 'number', default: 0.15, min: 0, max: 1, step: 0.01, unit: 'mm' },
    { key: 'lid', label: 'Lid', type: 'toggle', default: true },
    { key: 'labels', label: 'Engrave panel names', type: 'toggle', default: true },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const t = o.thickness;
    const grow = o.sizes === 'inner' ? 2 * t : 0;
    const width = o.width + grow;
    const depth = o.depth + grow;
    const height = o.height + grow;
    const warnings: string[] = [];
    if (o.finger < 2 * t) warnings.push('Fingers narrower than twice the thickness are fragile; make them wider.');
    if (Math.min(width, depth, height) < 4 * t + (3 * o.finger) / 2) warnings.push('The box is small for this finger width; joints may have only one finger.');
    const panels = boxPanels(width, depth, height, o.lid);
    const gap = 6;
    const columns = 3;
    let x = gap;
    let y = gap;
    let rowHeight = 0;
    const parts: string[] = [];
    let maxX = 0;
    panels.forEach((panel, i) => {
      if (i > 0 && i % columns === 0) {
        x = gap;
        y += rowHeight + gap;
        rowHeight = 0;
      }
      parts.push(`<path transform='translate(${x} ${y})' d='${panelPath(panel, t, o.finger, o.kerf)}' fill='none' stroke='#ff0000' stroke-width='0.1'/>`);
      if (o.labels)
        parts.push(
          `<text x='${x + panel.w / 2}' y='${y + panel.h / 2}' text-anchor='middle' font-size='${Math.max(3, Math.min(8, panel.h / 6))}' font-family='sans-serif' fill='#0000ff'>${panel.name}</text>`,
        );
      x += panel.w + gap;
      maxX = Math.max(maxX, x);
      rowHeight = Math.max(rowHeight, panel.h);
    });
    const sheetW = maxX;
    const sheetH = y + rowHeight + gap;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${fmt(sheetW, 6)}mm' height='${fmt(sheetH, 6)}mm' viewBox='0 0 ${fmt(sheetW, 6)} ${fmt(sheetH, 6)}'><rect width='100%' height='100%' fill='#fff'/>${parts.join('')}</svg>`;
    const fields: Field[] = [
      { label: 'Outside size', value: `${fmt(width)} × ${fmt(depth)} × ${fmt(height)} mm`, mono: true },
      { label: 'Inside size', value: `${fmt(width - 2 * t)} × ${fmt(depth - 2 * t)} × ${fmt(height - 2 * t)} mm`, mono: true },
      { label: 'Panels', value: `${panels.length} (${panels.map((p) => p.name).join(', ')})` },
      { label: 'Sheet needed', value: `${fmt(sheetW)} × ${fmt(sheetH)} mm`, mono: true },
      {
        label: 'Fingers per joint',
        value: `width ${fingerCount(width - 2 * t, o.finger)}, depth ${fingerCount(depth - 2 * t, o.finger)}, height ${fingerCount(height - 2 * t, o.finger)}`,
        mono: true,
      },
      { label: 'Colours', value: 'red hairline = cut, blue = engrave' },
    ];
    return { fields, warnings, output: svg, filename: 'finger-joint-box.svg', preview: { kind: 'svg', svg } };
  },
});
