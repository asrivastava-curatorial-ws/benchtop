import { ToolError } from '../../lib/errors';
import { type Layer, parseStl, sampleStl, slice } from '../../lib/slicer';
import { defineTextTool } from '../types';

function layerSvg(layer: Layer, bed: number, title: string): string {
  const pts = (loop: [number, number][]) => loop.map((p) => `${p[0].toFixed(2)},${(bed - p[1]).toFixed(2)}`).join(' ');
  const xs = layer.outlines.flat().map((p) => p[0]);
  const ys = layer.outlines.flat().map((p) => bed - p[1]);
  const pad = 4;
  const x0 = Math.min(...xs, bed / 2 - 10) - pad;
  const y0 = Math.min(...ys, bed / 2 - 10) - pad;
  const w = Math.max(...xs, bed / 2 + 10) - x0 + pad;
  const h = Math.max(...ys, bed / 2 + 10) - y0 + pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="560" height="${Math.round((560 * h) / w)}"><rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff"/>
<text x="${x0 + 1}" y="${y0 + 3}" font-size="${w / 40}" fill="#57606a" font-family="sans-serif">${title}</text>
${layer.outlines.map((l) => `<polygon points="${pts(l)}" fill="#f6f8fa" stroke="#8c959f" stroke-width="${w / 400}"/>`).join('')}
${layer.infill.map(([a, b]) => `<line x1="${a[0].toFixed(2)}" y1="${(bed - a[1]).toFixed(2)}" x2="${b[0].toFixed(2)}" y2="${(bed - b[1]).toFixed(2)}" stroke="#d29922" stroke-width="${w / 300}"/>`).join('')}
${layer.perimeters.map((l) => `<polygon points="${pts(l)}" fill="none" stroke="#cf222e" stroke-width="${w / 250}"/>`).join('')}
</svg>`;
}

export default defineTextTool({
  input: { label: 'STL model', binary: true, sample: sampleStl(), placeholder: 'Open an STL file (binary or ASCII), or paste ASCII STL' },
  output: { label: 'G-code' },
  options: [
    { key: 'layer', label: 'Layer height (mm)', type: 'number', default: 0.2, min: 0.05, max: 1, step: 0.05 },
    { key: 'nozzle', label: 'Nozzle / line width (mm)', type: 'number', default: 0.4, min: 0.1, max: 2, step: 0.05 },
    { key: 'perimeters', label: 'Perimeters', type: 'number', default: 2, min: 1, max: 8, step: 1 },
    { key: 'infill', label: 'Infill (%)', type: 'number', default: 20, min: 0, max: 100, step: 5 },
    { key: 'speed', label: 'Print speed (mm/s)', type: 'number', default: 50, min: 5, max: 500, step: 5 },
    { key: 'travel', label: 'Travel speed (mm/s)', type: 'number', default: 150, min: 10, max: 1000, step: 10 },
    { key: 'hotend', label: 'Nozzle temperature (°C)', type: 'number', default: 210, min: 0, max: 400, step: 5 },
    { key: 'bed', label: 'Bed temperature (°C)', type: 'number', default: 60, min: 0, max: 150, step: 5 },
    { key: 'filament', label: 'Filament diameter (mm)', type: 'number', default: 1.75, min: 1, max: 3, step: 0.05 },
    { key: 'retract', label: 'Retraction (mm)', type: 'number', default: 1, min: 0, max: 10, step: 0.5 },
    { key: 'bedSize', label: 'Bed size (mm, square)', type: 'number', default: 220, min: 50, max: 1000, step: 10 },
    { key: 'preview', label: 'Preview layer', type: 'number', default: 5, min: 1, max: 4000, step: 1 },
  ],
  run(input, o, ctx) {
    const bytes = ctx.file ? ctx.file.bytes : new TextEncoder().encode(input);
    if (!bytes.length) throw new ToolError('Open an STL file.');
    const tris = parseStl(bytes);
    const bed = Number(o.bedSize);
    const r = slice(
      tris,
      {
        layer: Number(o.layer),
        nozzle: Number(o.nozzle),
        perimeters: Number(o.perimeters),
        infill: Number(o.infill),
        speed: Number(o.speed),
        travel: Number(o.travel),
        filament: Number(o.filament),
        hotend: Number(o.hotend),
        bed: Number(o.bed),
        retract: Number(o.retract),
      },
      [bed / 2, bed / 2],
    );
    const which = Math.min(r.layers.length, Math.max(1, Math.round(Number(o.preview)))) - 1;
    const layer = r.layers[which];
    const grams = (r.filamentMm * Math.PI * (Number(o.filament) / 2) ** 2 * 1.24) / 1000;
    const warnings: string[] = [];
    if (r.size[0] > bed || r.size[1] > bed) warnings.push(`The model (${r.size[0].toFixed(1)} × ${r.size[1].toFixed(1)} mm) is bigger than the ${bed} mm bed.`);
    if (r.layers.some((l) => l.outlines.length && !l.perimeters.length)) warnings.push('Some layers are thinner than one line, so they print no walls.');
    return {
      output: r.gcode,
      language: 'text',
      filename: `${(ctx.file?.name ?? 'model').replace(/\.stl$/i, '')}.gcode`,
      fields: [
        { label: 'Size', value: `${r.size.map((v) => v.toFixed(1)).join(' × ')} mm` },
        { label: 'Triangles', value: String(tris.length) },
        { label: 'Layers', value: String(r.layers.length) },
        { label: 'Filament', value: `${(r.filamentMm / 1000).toFixed(2)} m (${grams.toFixed(1)} g of PLA)` },
        { label: 'Print time (moves only)', value: `${Math.floor(r.seconds / 3600)} h ${Math.round((r.seconds % 3600) / 60)} min` },
      ],
      warnings,
      info: "Slicing here is basic: perimeters, alternating line infill, three solid layers top and bottom, no supports, bridges or seams. Check the G-code in your printer's preview before printing; never leave a printer unattended.",
      ...(layer ? { preview: { kind: 'svg' as const, svg: layerSvg(layer, bed, `Layer ${which + 1} of ${r.layers.length} at ${layer.z.toFixed(2)} mm`) } } : {}),
    };
  },
});
