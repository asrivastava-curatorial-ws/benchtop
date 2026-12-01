import { zipSync, zlibSync } from 'fflate';
import { ToolError } from '../../lib/errors';
import { extractAssets, readSwf, swfStrings } from '../../lib/swf';
import { defineTextTool } from '../types';

/** A tiny SWF (one frame, a background colour, metadata and a 2×2 bitmap), as hex. */
function sampleSwf(): string {
  const tag = (code: number, body: number[]): number[] =>
    body.length < 63 ? [((code << 6) | body.length) & 255, (code << 6) >> 8, ...body] : [((code << 6) | 63) & 255, (code << 6) >> 8, body.length & 255, (body.length >> 8) & 255, 0, 0, ...body];
  // RECT 0..11000 × 0..8000 twips with 15-bit fields, then frame rate 24.0 and 1 frame.
  const bits = [15, 0, 11000, 0, 8000].map((v, i) => v.toString(2).padStart(i === 0 ? 5 : 15, '0')).join('');
  const rect = (bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2));
  const pixels = zlibSync(new Uint8Array([255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255]));
  const meta = Array.from(new TextEncoder().encode('<rdf:RDF><dc:title>Benchtop sample</dc:title></rdf:RDF>'));
  const body = [
    ...rect,
    0,
    24,
    1,
    0,
    ...tag(69, [0x08, 0, 0, 0]),
    ...tag(9, [0x23, 0x86, 0x36]),
    ...tag(77, meta),
    ...tag(36, [1, 0, 5, 2, 0, 2, 0, ...pixels]),
    ...tag(43, Array.from(new TextEncoder().encode('intro\0'))),
    ...tag(1, []),
    ...tag(0, []),
  ];
  const length = 8 + body.length;
  return [0x46, 0x57, 0x53, 10, length & 255, (length >> 8) & 255, 0, 0, ...body].map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

export default defineTextTool({
  input: { label: 'SWF file (or hex bytes)', binary: true, sample: sampleSwf(), placeholder: 'Open a .swf file' },
  output: { label: 'Report' },
  options: [
    {
      key: 'view',
      label: 'Show',
      type: 'segmented',
      choices: [
        { value: 'dump', label: 'Tags (swfdump)' },
        { value: 'assets', label: 'Assets (swfextract)' },
        { value: 'strings', label: 'Text (swfstrings)' },
      ],
      default: 'dump',
    },
  ],
  run(input, o, ctx) {
    let bytes: Uint8Array;
    if (ctx.file) bytes = ctx.file.bytes;
    else {
      const hex = input.replace(/[\s,:]/g, '');
      if (!/^([0-9a-fA-F]{2})+$/.test(hex)) throw new ToolError('Open a .swf file (typed input is read as hex bytes).');
      bytes = Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
    }
    const swf = readSwf(bytes);
    const counts = new Map<string, number>();
    for (const t of swf.tags) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
    const assets = extractAssets(swf);
    const fields = [
      { label: 'Flash version', value: String(swf.version) },
      { label: 'Compression', value: swf.compression },
      { label: 'Stage', value: `${swf.width} × ${swf.height} px` },
      { label: 'Frames', value: `${swf.frameCount} at ${swf.frameRate} fps (${(swf.frameCount / (swf.frameRate || 1)).toFixed(1)} s)` },
      { label: 'ActionScript', value: swf.as3 ? 'AS3 (DoABC)' : counts.has('DoAction') || counts.has('DoInitAction') ? 'AS1/AS2' : 'none found' },
      { label: 'Assets', value: `${assets.filter((a) => a.kind === 'image').length} pictures, ${assets.filter((a) => a.kind === 'sound').length} sounds` },
    ];
    if (swf.background) fields.push({ label: 'Background', value: swf.background });
    const warnings: string[] = [];
    if (swf.useNetwork) warnings.push('The file asks for network access; the bundled Ruffle player keeps it offline.');
    if (counts.has('Protect')) warnings.push('The file is marked "protected" (a request not to import it into authoring tools).');
    if (counts.has('DefineVideoStream')) warnings.push('Embedded video frames are listed but not extracted.');
    let output: string;
    if (o.view === 'assets')
      output = assets.length ? assets.map((a) => `${a.name}  ${a.bytes.length.toLocaleString()} bytes${a.note ? `  (${a.note})` : ''}`).join('\n') : 'No pictures, sounds or binary data are embedded.';
    else if (o.view === 'strings') output = swfStrings(swf).join('\n') || 'No readable text found.';
    else
      output = [
        `[HEADER] ${swf.compression === 'none' ? 'FWS' : 'CWS'} version ${swf.version}, ${swf.fileLength} bytes, ${swf.width}×${swf.height}, ${swf.frameRate} fps, ${swf.frameCount} frames`,
        '',
        ...swf.tags.map((t) => `[${t.code.toString(16).padStart(3, '0')}] ${String(t.length).padStart(8)} ${t.name}`),
        '',
        'Tag counts:',
        ...[...counts].sort((a, b) => b[1] - a[1]).map(([n, c]) => `  ${String(c).padStart(5)} × ${n}`),
      ].join('\n');
    const zip = assets.length ? zipSync(Object.fromEntries(assets.map((a) => [a.name, a.bytes]))) : null;
    return {
      output,
      fields,
      warnings,
      info: 'Play the file itself with the bundled Ruffle player (Flash Player tool).',
      ...(zip && o.view === 'assets' ? { binary: { name: `${(ctx.file?.name ?? 'swf').replace(/\.swf$/i, '')}-assets.zip`, mime: 'application/zip', bytes: zip } } : {}),
    };
  },
});
