/**
 * Build sheets for the Breadboard Router: the parts list, the jumpers to cut (with their lengths,
 * longest first so the offcuts serve the short ones) and the order to fit everything, as text and
 * as a printable page.
 */
import { cutLength, holeName, type Point, wirePath } from './board';
import { partNumber } from './chips';
import { type BbDoc, type BbPart, type BbWire, endName, endPoint, isSocket, placedPins, specOf } from './layout';

export interface WireCut {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly colour: string;
  readonly colourName: string;
  /** Distance along the board, mm. */
  readonly span: number;
  /** Length to cut, mm (0 for a ready-made jumper to a board's header). */
  readonly cut: number;
  readonly dupont: boolean;
}

export interface BomLine {
  readonly what: string;
  readonly count: number;
  readonly refs: readonly string[];
}

export const WIRE_COLOURS: readonly (readonly [string, string])[] = [
  ['#d1242f', 'Red'],
  ['#1f2328', 'Black'],
  ['#0969da', 'Blue'],
  ['#e3b341', 'Yellow'],
  ['#1a7f37', 'Green'],
  ['#fb8f44', 'Orange'],
  ['#f6f8fa', 'White'],
  ['#8250df', 'Purple'],
  ['#8a5a2b', 'Brown'],
  ['#8c959f', 'Grey'],
];

export const colourName = (hex: string): string => WIRE_COLOURS.find(([h]) => h.toLowerCase() === hex.toLowerCase())?.[1] ?? hex;

/** The path a wire takes, in grid units (null when an end is gone). */
export function wirePoints(doc: BbDoc, w: BbWire): Point[] | null {
  const a = endPoint(doc, w.a);
  const b = endPoint(doc, w.b);
  if (!a || !b) return null;
  return wirePath(a, b, isSocket(w.a) || isSocket(w.b) ? 'direct' : w.route);
}

/** Every jumper with its length, longest first. */
export function wireCuts(doc: BbDoc): WireCut[] {
  const out: WireCut[] = [];
  for (const w of doc.wires) {
    const points = wirePoints(doc, w);
    if (!points) continue;
    const dupont = isSocket(w.a) || isSocket(w.b);
    const { span, cut } = cutLength(points, dupont ? 'direct' : w.route, doc.cut);
    out.push({ id: w.id, from: endName(doc, w.a), to: endName(doc, w.b), colour: w.colour, colourName: colourName(w.colour), span, cut: dupont ? 0 : cut, dupont });
  }
  return out.sort((a, b) => b.cut - a.cut || b.span - a.span);
}

const si = (value: number, unit: string): string => {
  const steps: [number, string][] = [
    [1e6, 'M'],
    [1e3, 'k'],
    [1, ''],
    [1e-3, 'm'],
    [1e-6, 'µ'],
    [1e-9, 'n'],
    [1e-12, 'p'],
  ];
  const [scale, prefix] = steps.find(([s]) => Math.abs(value) >= s * 0.9999) ?? [1e-12, 'p'];
  return `${Number((value / scale).toPrecision(3))} ${prefix}${unit}`;
};

/** What a part is called in a parts list: "Resistor 330 Ω", "74HC00", "LED, red". */
export function describe(part: BbPart): string {
  const spec = specOf(part);
  if (!spec) return part.type;
  if (spec.chip) return `${partNumber(spec.chip.def, spec.chip.family)} (${spec.chip.def.title.toLowerCase()})`;
  const p = part.props;
  switch (spec.id) {
    case 'resistor':
      return `Resistor ${si(Number(p.ohms ?? 330), 'Ω')}`;
    case 'capacitor':
      return `Ceramic capacitor ${si(Number(p.farads ?? 1e-7), 'F')}`;
    case 'electrolytic':
      return `Electrolytic capacitor ${si(Number(p.farads ?? 1e-5), 'F')}`;
    case 'pot':
      return `Trimmer potentiometer ${si(Number(p.ohms ?? 1e4), 'Ω')}`;
    case 'led':
      return `LED, ${String(p.colour ?? 'red')}`;
    case 'diode':
      return `Diode ${String(p.model ?? '1N4148')}`;
    case 'transistor':
      return `Transistor ${String(p.model ?? '2N3904')}`;
    case 'seg7':
      return `7-segment display, common ${p.anode ? 'anode' : 'cathode'}, ${String(p.colour ?? 'red')}`;
    case 'bargraph':
      return `LED bar graph, ${String(p.colour ?? 'green')}`;
    case 'clock':
      return 'Clock module';
    default:
      return spec.name;
  }
}

export function billOfMaterials(doc: BbDoc): BomLine[] {
  const lines = new Map<string, string[]>();
  for (const part of doc.parts) {
    const what = describe(part);
    lines.set(what, [...(lines.get(what) ?? []), part.label]);
  }
  const out = [...lines].map(([what, refs]) => ({ what, count: refs.length, refs }));
  const cuts = wireCuts(doc);
  const solid = cuts.filter((c) => !c.dupont);
  if (solid.length) out.push({ what: `Solid-core hook-up wire, 22 AWG (${Math.ceil(solid.reduce((s, c) => s + c.cut, 0) / 10)} cm in all)`, count: solid.length, refs: [] });
  const dupont = cuts.filter((c) => c.dupont);
  if (dupont.length) out.push({ what: 'Dupont jumper wires, male to male', count: dupont.length, refs: [] });
  return out;
}

/** The order to build in: power first, then chips and boards, then the parts around them, then the jumpers. */
export function buildSteps(doc: BbDoc): string[] {
  const steps: string[] = [];
  const rank = (p: BbPart) => {
    const shape = specOf(p)?.shape;
    if (p.type === 'supply') return 0;
    if (shape === 'dip' || shape === 'offboard') return 1;
    if (shape === 'module') return 2;
    return 3;
  };
  const parts = [...doc.parts].sort((a, b) => rank(a) - rank(b) || a.c - b.c);
  for (const part of parts) {
    const pins = placedPins(part);
    const first = pins[0];
    const spec = specOf(part);
    if (part.type === 'supply')
      steps.push(
        `Plug the power module (${part.label}) into the rails at the left end: top ${part.props.top === '0' ? 'off' : `${part.props.top} V`}, bottom ${part.props.bottom === '0' ? 'off' : `${part.props.bottom} V`}.`,
      );
    else if (spec?.offboard) steps.push(`Put ${part.label} (${describe(part)}) beside the board.`);
    else if (spec?.shape === 'dip' && first?.hole)
      steps.push(`Press ${part.label} (${describe(part)}) across the channel with pin 1 in ${holeName(first.hole)}, notch to the ${part.rot === 2 ? 'right' : 'left'}.`);
    else if (first?.hole) steps.push(`Fit ${part.label} (${describe(part)}): ${pins.map((p) => `${p.name} in ${p.hole ? holeName(p.hole) : '?'}`).join(', ')}.`);
  }
  const cuts = wireCuts(doc);
  if (cuts.length) steps.push(`Cut and fit ${cuts.length} wire${cuts.length === 1 ? '' : 's'}, longest first (see the wire list).`);
  return steps;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A printable build sheet; `picture` is the board drawn as SVG. */
export function buildSheetHtml(doc: BbDoc, picture: string): string {
  const cuts = wireCuts(doc);
  const bom = billOfMaterials(doc);
  const steps = buildSteps(doc);
  const rows = cuts
    .map(
      (c, i) =>
        `<tr><td>${i + 1}</td><td><span class="sw" style="background:${esc(c.colour)}"></span>${esc(c.colourName)}</td><td>${esc(c.from)}</td><td>${esc(c.to)}</td><td class="n">${c.span.toFixed(1)}</td><td class="n">${c.dupont ? 'jumper' : `${c.cut} mm`}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.title)} — build sheet</title><style>
body{font:11pt/1.45 system-ui,sans-serif;margin:16mm;color:#111}h1{font-size:16pt;margin:0 0 4mm}h2{font-size:12pt;margin:6mm 0 2mm}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:1.5mm 2mm;text-align:left;vertical-align:top}.n{text-align:right;font-variant-numeric:tabular-nums}
.sw{display:inline-block;width:3mm;height:3mm;border:1px solid #888;border-radius:1px;margin-right:2mm;vertical-align:-0.3mm}svg{width:100%;height:auto;border:1px solid #ddd}
ol{padding-left:6mm}.note{color:#555}</style></head><body>
<h1>${esc(doc.title)}</h1><p class="note">Strip ${doc.cut.strip} mm at each end of a wire. Lengths include ${doc.cut.bend} mm for each bend into a hole.</p>
${picture}
<h2>Parts</h2><table><tr><th>Qty</th><th>Part</th><th>References</th></tr>${bom.map((b) => `<tr><td class="n">${b.count}</td><td>${esc(b.what)}</td><td>${esc(b.refs.join(', '))}</td></tr>`).join('')}</table>
<h2>Steps</h2><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
<h2>Wires (${cuts.length})</h2><table><tr><th>#</th><th>Colour</th><th>From</th><th>To</th><th class="n">Span mm</th><th class="n">Cut</th></tr>${rows}</table>
</body></html>`;
}

/** The build sheet as plain text (for a README or a message). */
export function buildSheetText(doc: BbDoc): string {
  const lines = [`${doc.title}`, '', 'Parts:'];
  for (const b of billOfMaterials(doc)) lines.push(`  ${b.count} × ${b.what}${b.refs.length ? ` (${b.refs.join(', ')})` : ''}`);
  lines.push('', 'Steps:');
  buildSteps(doc).forEach((s, i) => {
    lines.push(`  ${i + 1}. ${s}`);
  });
  lines.push('', `Wires (strip ${doc.cut.strip} mm each end):`);
  wireCuts(doc).forEach((c, i) => {
    lines.push(`  ${i + 1}. ${c.colourName.padEnd(7)} ${c.from} → ${c.to}: ${c.dupont ? 'jumper wire' : `cut ${c.cut} mm`} (span ${c.span.toFixed(1)} mm)`);
  });
  return `${lines.join('\n')}\n`;
}
