import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Device descriptor and configuration of a USB CDC serial adapter (hex, as dumped by lsusb -v or a bus analyser)
12 01 00 02 EF 02 01 40 66 66 01 00 00 01 01 02 03 01
09 02 4B 00 02 01 00 80 32
08 0B 00 02 02 02 01 00
09 04 00 00 01 02 02 01 00
05 24 00 10 01
05 24 01 00 01
04 24 02 02
05 24 06 00 01
07 05 82 03 08 00 10
09 04 01 00 02 0A 00 00 00
07 05 01 02 40 00 00
07 05 81 02 40 00 00`;

const CLASSES: Record<number, string> = {
  0: 'defined by the interfaces',
  1: 'Audio',
  2: 'Communications (CDC)',
  3: 'HID',
  5: 'Physical',
  6: 'Image',
  7: 'Printer',
  8: 'Mass storage',
  9: 'Hub',
  10: 'CDC data',
  11: 'Smart card',
  14: 'Video',
  15: 'Personal healthcare',
  16: 'Audio/video',
  17: 'Billboard',
  220: 'Diagnostic',
  224: 'Wireless controller',
  239: 'Miscellaneous',
  254: 'Application specific (DFU, IrDA, USBTMC)',
  255: 'Vendor specific',
};

const TYPES: Record<number, string> = {
  1: 'DEVICE',
  2: 'CONFIGURATION',
  3: 'STRING',
  4: 'INTERFACE',
  5: 'ENDPOINT',
  6: 'DEVICE_QUALIFIER',
  7: 'OTHER_SPEED',
  8: 'INTERFACE_POWER',
  11: 'INTERFACE_ASSOCIATION',
  15: 'BOS',
  16: 'DEVICE_CAPABILITY',
  33: 'HID',
  36: 'CS_INTERFACE',
  37: 'CS_ENDPOINT',
  48: 'SS_ENDPOINT_COMPANION',
};

export function parseHex(text: string): number[] {
  const bytes: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '');
    for (const token of line.split(/[\s,]+/).filter(Boolean)) {
      const clean = token.replace(/^0x/i, '');
      if (!/^[0-9a-f]{1,2}$/i.test(clean)) throw new Error(`“${token}” is not a hex byte.`);
      bytes.push(Number.parseInt(clean, 16));
    }
  }
  return bytes;
}

const hex = (v: number, w = 2) => `0x${v.toString(16).toUpperCase().padStart(w, '0')}`;
const word = (b: number[], i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const bcd = (v: number) => `${(v >> 8).toString(16)}.${(v & 0xff).toString(16).padStart(2, '0')}`;

/** Decodes a chain of standard descriptors into readable lines. */
export function decode(bytes: number[]): { lines: string[]; problems: string[] } {
  const lines: string[] = [];
  const problems: string[] = [];
  let i = 0;
  let interfaceClass = -1;
  while (i < bytes.length) {
    const length = bytes[i] ?? 0;
    const type = bytes[i + 1] ?? 0;
    if (length < 2) {
      problems.push(`Byte ${i}: a descriptor length of ${length} is impossible; decoding stopped.`);
      break;
    }
    if (i + length > bytes.length) problems.push(`Byte ${i}: the ${TYPES[type] ?? 'descriptor'} says ${length} bytes but only ${bytes.length - i} remain.`);
    const d = bytes.slice(i, i + length);
    const name = TYPES[type] ?? `type ${hex(type)}`;
    lines.push(`${name} (${length} bytes)`);
    const add = (label: string, value: string) => lines.push(`  ${label.padEnd(22)} ${value}`);
    switch (type) {
      case 1:
        add('bcdUSB', bcd(word(d, 2)));
        add('Class', `${hex(d[4] ?? 0)} ${CLASSES[d[4] ?? 0] ?? ''}`);
        add('Subclass, protocol', `${hex(d[5] ?? 0)}, ${hex(d[6] ?? 0)}`);
        add('Max packet (EP0)', String(d[7]));
        add('Vendor : product', `${hex(word(d, 8), 4)} : ${hex(word(d, 10), 4)}`);
        add('Device release', bcd(word(d, 12)));
        add('Strings', `manufacturer ${d[14]}, product ${d[15]}, serial ${d[16]}`);
        add('Configurations', String(d[17]));
        if (![8, 16, 32, 64, 9].includes(d[7] ?? 0)) problems.push('EP0 max packet must be 8, 16, 32 or 64 (512 as 9 for SuperSpeed).');
        if (length !== 18) problems.push('A device descriptor is 18 bytes.');
        break;
      case 2: {
        const attributes = d[7] ?? 0;
        add('Total length', `${word(d, 2)} bytes`);
        add('Interfaces', String(d[4]));
        add('Configuration value', String(d[5]));
        add('Attributes', `${hex(attributes)}${attributes & 0x40 ? ' self-powered' : ' bus-powered'}${attributes & 0x20 ? ', remote wake-up' : ''}`);
        add('Max power', `${(d[8] ?? 0) * 2} mA`);
        if (!(attributes & 0x80)) problems.push('Configuration attributes must have bit 7 set.');
        if (word(d, 2) !== bytes.length - i) problems.push(`wTotalLength is ${word(d, 2)} but ${bytes.length - i} bytes follow from here.`);
        break;
      }
      case 4:
        interfaceClass = d[5] ?? -1;
        add('Interface, alternate', `${d[2]}, ${d[3]}`);
        add('Endpoints', String(d[4]));
        add('Class', `${hex(d[5] ?? 0)} ${CLASSES[d[5] ?? 0] ?? ''}`);
        add('Subclass, protocol', `${hex(d[6] ?? 0)}, ${hex(d[7] ?? 0)}`);
        break;
      case 5: {
        const address = d[2] ?? 0;
        const attributes = d[3] ?? 0;
        add('Address', `${hex(address)} (endpoint ${address & 0x0f} ${address & 0x80 ? 'IN' : 'OUT'})`);
        add('Transfer', ['control', 'isochronous', 'bulk', 'interrupt'][attributes & 3] ?? '?');
        add('Max packet', `${word(d, 4) & 0x7ff} bytes${word(d, 4) >> 11 ? ` × ${(word(d, 4) >> 11) + 1} per microframe` : ''}`);
        add('Interval', String(d[6]));
        if ((attributes & 3) === 2 && ![8, 16, 32, 64, 512].includes(word(d, 4) & 0x7ff)) problems.push(`Bulk endpoint ${hex(address)} has an unusual packet size.`);
        break;
      }
      case 11:
        add('First interface, count', `${d[2]}, ${d[3]}`);
        add('Function class', `${hex(d[4] ?? 0)} ${CLASSES[d[4] ?? 0] ?? ''}`);
        break;
      case 33:
        add('HID version', bcd(word(d, 2)));
        add('Report descriptor', `${word(d, 7)} bytes`);
        break;
      case 36: {
        const sub = d[2] ?? 0;
        const cdc: Record<number, string> = { 0: 'Header', 1: 'Call management', 2: 'Abstract control management', 6: 'Union' };
        add('Subtype', interfaceClass === 2 || interfaceClass === 0x0a ? (cdc[sub] ?? hex(sub)) : hex(sub));
        break;
      }
      default:
        add('Bytes', d.map((b) => hex(b)).join(' '));
    }
    i += length;
  }
  return { lines, problems };
}

export default defineTextTool({
  input: { label: 'Descriptor bytes (hex)', sample: SAMPLE, placeholder: SAMPLE },
  output: { label: 'Decoded' },
  options: [],
  run(input) {
    const bytes = parseHex(input);
    if (!bytes.length) throw new Error('Paste the descriptor bytes in hex.');
    const { lines, problems } = decode(bytes);
    const fields: Field[] = [{ label: 'Bytes', value: String(bytes.length) }];
    return { output: lines.join('\n'), fields, warnings: problems };
  },
});
