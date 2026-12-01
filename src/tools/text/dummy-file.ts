import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

const UNITS: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };

export default defineTextTool({
  input: { label: 'Text to repeat (for the "repeated text" filling)', sample: 'Benchtop test data. ', placeholder: 'Optional' },
  output: { label: 'About the file' },
  options: [
    { key: 'size', label: 'Size', type: 'number', default: 10, min: 0, max: 2000, step: 1 },
    { key: 'unit', label: 'Unit', type: 'select', choices: ['B', 'KB', 'MB', 'KiB', 'MiB', 'GB', 'GiB'], default: 'MB' },
    {
      key: 'fill',
      label: 'Filling',
      type: 'select',
      choices: [
        { value: 'zeros', label: 'Zero bytes (compresses to nothing)' },
        { value: 'random', label: 'Random bytes (does not compress)' },
        { value: 'text', label: 'Repeated text' },
        { value: 'lorem', label: 'Lorem ipsum lines' },
      ],
      default: 'random',
    },
    { key: 'name', label: 'File name', type: 'text', default: 'dummy.bin' },
  ],
  runOnEmpty: true,
  run(input, o) {
    const bytes = Math.round(Number(o.size) * (UNITS[o.unit as string] ?? 1));
    if (bytes > 512 * 1024 ** 2) throw new ToolError('Files over 512 MB are not made here; that much has to fit in memory.');
    const out = new Uint8Array(bytes);
    if (o.fill === 'random') for (let i = 0; i < bytes; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(bytes, i + 65536)));
    else if (o.fill === 'text' || o.fill === 'lorem') {
      const unit = new TextEncoder().encode(
        o.fill === 'text' ? input || 'Benchtop test data. ' : 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.\n',
      );
      if (!unit.length) throw new ToolError('Type the text to repeat.');
      for (let i = 0; i < bytes; i += unit.length) out.set(unit.subarray(0, Math.min(unit.length, bytes - i)), i);
    }
    const name = String(o.name).trim() || 'dummy.bin';
    return {
      output: `${name}: ${bytes.toLocaleString()} bytes of ${o.fill === 'zeros' ? 'zeros' : o.fill === 'random' ? 'random data' : 'text'}.`,
      binary: { name, mime: 'application/octet-stream', bytes: out },
      info: 'Useful for testing upload limits, transfer speed, quotas and disk-full handling.',
    };
  },
});
