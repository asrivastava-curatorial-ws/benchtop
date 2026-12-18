/**
 * Logic chips for the Breadboard Router: pinouts and behaviour of common 74-series (HC, HCT, LS)
 * and 4000-series (CD) parts, each read from its datasheet's function table.  Pins are numbered
 * from 1 as printed in datasheets; active-low pins are written with a leading slash (/CLR).
 */

export type Family = 'HC' | 'HCT' | 'LS' | 'CD';

export interface FamilySpec {
  readonly name: string;
  readonly minVolts: number;
  readonly maxVolts: number;
  /** TTL inputs: a pin left open reads high (and inputs sit at a fixed 1.4 V threshold). */
  readonly ttl: boolean;
  /** Output resistance when driving high and low, ohms, and the drop of a high output below the supply. */
  readonly highOhms: number;
  readonly lowOhms: number;
  readonly highDrop: number;
}

export const FAMILIES: Readonly<Record<Family, FamilySpec>> = {
  HC: { name: '74HC (CMOS, 2–6 V)', minVolts: 2, maxVolts: 6, ttl: false, highOhms: 40, lowOhms: 40, highDrop: 0 },
  HCT: { name: '74HCT (CMOS with TTL inputs, 4.5–5.5 V)', minVolts: 4.5, maxVolts: 5.5, ttl: false, highOhms: 40, lowOhms: 40, highDrop: 0 },
  LS: { name: '74LS (TTL, 4.75–5.25 V)', minVolts: 4.75, maxVolts: 5.25, ttl: true, highOhms: 120, lowOhms: 15, highDrop: 1.4 },
  CD: { name: 'CD4000 (CMOS, 3–15 V)', minVolts: 3, maxVolts: 15, ttl: false, highOhms: 600, lowOhms: 600, highDrop: 0 },
};

/** The voltage above which an input reads high, given the supply (and the level it had, for Schmitt inputs). */
export function inputThreshold(family: Family, supply: number, schmitt: boolean, wasHigh: boolean): number {
  if (family === 'LS' || family === 'HCT') return schmitt ? (wasHigh ? 0.9 : 1.7) : 1.4;
  return schmitt ? supply * (wasHigh ? 0.4 : 0.6) : supply / 2;
}

export interface ChipIO {
  /** The level at an input pin. */
  in(pin: number): boolean;
  /** Whether an input went from low to high since the last step. */
  rose(pin: number): boolean;
  /** Drives an output: high, low, or high impedance (null). */
  set(pin: number, level: boolean | null): void;
  /** The chip's memory (flip-flops, counters), kept between steps. */
  readonly state: number[];
}

export interface ChipDef {
  /** Part number without the family: '00', '161', '4017'. */
  readonly id: string;
  readonly title: string;
  readonly pins: readonly string[];
  readonly vcc: number;
  readonly gnd: number;
  readonly outputs: readonly number[];
  /** Pins that are inputs or outputs depending on the chip's state (they are listed in outputs too). */
  readonly bidirectional?: readonly number[];
  readonly families: readonly Family[];
  readonly schmitt?: boolean;
  /** Outputs only pull low (open collector). */
  readonly openCollector?: boolean;
  readonly keywords: string;
  logic(io: ChipIO): void;
}

const bit = (b: boolean) => (b ? 1 : 0);

/** Four 2-input gates in the usual 14-pin layout (the 7402 has its own). */
const QUAD = [
  [1, 2, 3],
  [4, 5, 6],
  [9, 10, 8],
  [12, 13, 11],
] as const;
const QUAD_PINS = ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'];

function quadGate(id: string, title: string, op: (a: boolean, b: boolean) => boolean, keywords: string): ChipDef {
  return {
    id,
    title,
    pins: QUAD_PINS,
    vcc: 14,
    gnd: 7,
    outputs: QUAD.map((g) => g[2]),
    families: ['HC', 'HCT', 'LS'],
    keywords,
    logic(io) {
      for (const [a, b, y] of QUAD) io.set(y, op(io.in(a), io.in(b)));
    },
  };
}

const HEX = [
  [1, 2],
  [3, 4],
  [5, 6],
  [9, 8],
  [11, 10],
  [13, 12],
] as const;

function hexInverter(id: string, title: string, schmitt: boolean, keywords: string): ChipDef {
  return {
    id,
    title,
    pins: ['1A', '1Y', '2A', '2Y', '3A', '3Y', 'GND', '4Y', '4A', '5Y', '5A', '6Y', '6A', 'VCC'],
    vcc: 14,
    gnd: 7,
    outputs: HEX.map((g) => g[1]),
    families: ['HC', 'HCT', 'LS'],
    schmitt,
    keywords,
    logic(io) {
      for (const [a, y] of HEX) io.set(y, !io.in(a));
    },
  };
}

/** Segments a–g for the digits 0–9 (bit 0 is a). */
export const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f] as const;

export const CHIPS: readonly ChipDef[] = [
  quadGate('00', 'Quad 2-input NAND gate', (a, b) => !(a && b), 'nand gate logic'),
  {
    id: '02',
    title: 'Quad 2-input NOR gate',
    pins: ['1Y', '1A', '1B', '2Y', '2A', '2B', 'GND', '3A', '3B', '3Y', '4A', '4B', '4Y', 'VCC'],
    vcc: 14,
    gnd: 7,
    outputs: [1, 4, 10, 13],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'nor gate logic',
    logic(io) {
      for (const [a, b, y] of [
        [2, 3, 1],
        [5, 6, 4],
        [8, 9, 10],
        [11, 12, 13],
      ] as const)
        io.set(y, !(io.in(a) || io.in(b)));
    },
  },
  hexInverter('04', 'Hex inverter', false, 'not gate inverter logic'),
  quadGate('08', 'Quad 2-input AND gate', (a, b) => a && b, 'and gate logic'),
  hexInverter('14', 'Hex Schmitt-trigger inverter', true, 'schmitt trigger inverter debounce oscillator'),
  quadGate('32', 'Quad 2-input OR gate', (a, b) => a || b, 'or gate logic'),
  quadGate('86', 'Quad 2-input XOR gate', (a, b) => a !== b, 'xor exclusive or gate logic adder'),
  {
    id: '74',
    title: 'Dual D flip-flop with preset and clear',
    pins: ['/1CLR', '1D', '1CLK', '/1PRE', '1Q', '/1Q', 'GND', '/2Q', '2Q', '/2PRE', '2CLK', '2D', '/2CLR', 'VCC'],
    vcc: 14,
    gnd: 7,
    outputs: [5, 6, 8, 9],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'd flip flop latch register divide by two memory',
    logic(io) {
      for (const [k, clr, d, clk, pre, q, nq] of [
        [0, 1, 2, 3, 4, 5, 6],
        [1, 13, 12, 11, 10, 9, 8],
      ] as const) {
        let s = io.state[k] ?? 0;
        const preset = !io.in(pre);
        const clear = !io.in(clr);
        if (preset && clear) {
          io.set(q, true);
          io.set(nq, true);
          continue;
        }
        if (preset) s = 1;
        else if (clear) s = 0;
        else if (io.rose(clk)) s = bit(io.in(d));
        io.state[k] = s;
        io.set(q, s === 1);
        io.set(nq, s === 0);
      }
    },
  },
  {
    id: '138',
    title: '3-to-8 line decoder (active-low outputs)',
    pins: ['A', 'B', 'C', '/G2A', '/G2B', 'G1', '/Y7', 'GND', '/Y6', '/Y5', '/Y4', '/Y3', '/Y2', '/Y1', '/Y0', 'VCC'],
    vcc: 16,
    gnd: 8,
    outputs: [7, 9, 10, 11, 12, 13, 14, 15],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'decoder demultiplexer address select',
    logic(io) {
      const on = io.in(6) && !io.in(4) && !io.in(5);
      const n = bit(io.in(1)) + 2 * bit(io.in(2)) + 4 * bit(io.in(3));
      const ys = [15, 14, 13, 12, 11, 10, 9, 7];
      ys.forEach((pin, i) => {
        io.set(pin, !(on && i === n));
      });
    },
  },
  {
    id: '157',
    title: 'Quad 2-to-1 multiplexer',
    pins: ['S', '1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3B', '3A', '4Y', '4B', '4A', '/G', 'VCC'],
    vcc: 16,
    gnd: 8,
    outputs: [4, 7, 9, 12],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'multiplexer mux selector data select',
    logic(io) {
      const enabled = !io.in(15);
      const s = io.in(1);
      for (const [a, b, y] of [
        [2, 3, 4],
        [5, 6, 7],
        [11, 10, 9],
        [14, 13, 12],
      ] as const)
        io.set(y, enabled && (s ? io.in(b) : io.in(a)));
    },
  },
  ...(['161', '163'] as const).map(
    (id): ChipDef => ({
      id,
      title: `4-bit synchronous binary counter (${id === '161' ? 'asynchronous' : 'synchronous'} clear)`,
      pins: ['/CLR', 'CLK', 'A', 'B', 'C', 'D', 'ENP', 'GND', '/LOAD', 'ENT', 'QD', 'QC', 'QB', 'QA', 'RCO', 'VCC'],
      vcc: 16,
      gnd: 8,
      outputs: [11, 12, 13, 14, 15],
      families: ['HC', 'HCT', 'LS'],
      keywords: 'counter binary program counter divider',
      logic(io) {
        let q = io.state[0] ?? 0;
        const clear = !io.in(1);
        if (id === '161' && clear) q = 0;
        else if (io.rose(2)) {
          if (clear) q = 0;
          else if (!io.in(9)) q = bit(io.in(3)) | (bit(io.in(4)) << 1) | (bit(io.in(5)) << 2) | (bit(io.in(6)) << 3);
          else if (io.in(7) && io.in(10)) q = (q + 1) & 15;
        }
        io.state[0] = q;
        io.set(14, (q & 1) !== 0);
        io.set(13, (q & 2) !== 0);
        io.set(12, (q & 4) !== 0);
        io.set(11, (q & 8) !== 0);
        io.set(15, io.in(10) && q === 15);
      },
    }),
  ),
  {
    id: '173',
    title: '4-bit D register with three-state outputs',
    pins: ['M', 'N', '1Q', '2Q', '3Q', '4Q', 'CLK', 'GND', '/G1', '/G2', '4D', '3D', '2D', '1D', 'CLR', 'VCC'],
    vcc: 16,
    gnd: 8,
    outputs: [3, 4, 5, 6],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'register three state bus sap-1 ben eater',
    logic(io) {
      let q = io.state[0] ?? 0;
      if (io.in(15)) q = 0;
      else if (io.rose(7) && !io.in(9) && !io.in(10)) q = bit(io.in(14)) | (bit(io.in(13)) << 1) | (bit(io.in(12)) << 2) | (bit(io.in(11)) << 3);
      io.state[0] = q;
      const enabled = !io.in(1) && !io.in(2);
      [3, 4, 5, 6].forEach((pin, i) => {
        io.set(pin, enabled ? ((q >> i) & 1) === 1 : null);
      });
    },
  },
  {
    id: '245',
    title: 'Octal bus transceiver (three-state)',
    pins: ['DIR', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'GND', 'B8', 'B7', 'B6', 'B5', 'B4', 'B3', 'B2', 'B1', '/OE', 'VCC'],
    vcc: 20,
    gnd: 10,
    outputs: [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18],
    bidirectional: [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'bus transceiver buffer three state sap-1',
    logic(io) {
      const a = [2, 3, 4, 5, 6, 7, 8, 9];
      const b = [18, 17, 16, 15, 14, 13, 12, 11];
      if (io.in(19)) {
        for (const p of [...a, ...b]) io.set(p, null);
        return;
      }
      const aToB = io.in(1);
      a.forEach((pa, i) => {
        const pb = b[i] as number;
        if (aToB) {
          io.set(pa, null);
          io.set(pb, io.in(pa));
        } else {
          io.set(pb, null);
          io.set(pa, io.in(pb));
        }
      });
    },
  },
  {
    id: '273',
    title: 'Octal D flip-flop with clear',
    pins: ['/CLR', '1Q', '1D', '2D', '2Q', '3Q', '3D', '4D', '4Q', 'GND', 'CLK', '5Q', '5D', '6D', '6Q', '7Q', '7D', '8D', '8Q', 'VCC'],
    vcc: 20,
    gnd: 10,
    outputs: [2, 5, 6, 9, 12, 15, 16, 19],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'register latch octal flip flop',
    logic(io) {
      const d = [3, 4, 7, 8, 13, 14, 17, 18];
      const q = [2, 5, 6, 9, 12, 15, 16, 19];
      let v = io.state[0] ?? 0;
      if (!io.in(1)) v = 0;
      else if (io.rose(11)) v = d.reduce((acc, pin, i) => acc | (bit(io.in(pin)) << i), 0);
      io.state[0] = v;
      q.forEach((pin, i) => {
        io.set(pin, ((v >> i) & 1) === 1);
      });
    },
  },
  {
    id: '283',
    title: '4-bit binary full adder',
    pins: ['S2', 'B2', 'A2', 'S1', 'A1', 'B1', 'C0', 'GND', 'C4', 'S4', 'B4', 'A4', 'S3', 'A3', 'B3', 'VCC'],
    vcc: 16,
    gnd: 8,
    outputs: [1, 4, 9, 10, 13],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'adder sum arithmetic alu sap-1',
    logic(io) {
      const a = bit(io.in(5)) | (bit(io.in(3)) << 1) | (bit(io.in(14)) << 2) | (bit(io.in(12)) << 3);
      const b = bit(io.in(6)) | (bit(io.in(2)) << 1) | (bit(io.in(15)) << 2) | (bit(io.in(11)) << 3);
      const s = a + b + bit(io.in(7));
      [4, 1, 13, 10].forEach((pin, i) => {
        io.set(pin, ((s >> i) & 1) === 1);
      });
      io.set(9, s > 15);
    },
  },
  {
    id: '595',
    title: '8-bit shift register with output latches',
    pins: ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', "QH'", '/SRCLR', 'SRCLK', 'RCLK', '/OE', 'SER', 'QA', 'VCC'],
    vcc: 16,
    gnd: 8,
    outputs: [15, 1, 2, 3, 4, 5, 6, 7, 9],
    families: ['HC', 'HCT', 'LS'],
    keywords: 'shift register serial to parallel 74hc595 led driver',
    logic(io) {
      let shift = io.state[0] ?? 0;
      let latch = io.state[1] ?? 0;
      if (!io.in(10)) shift = 0;
      else if (io.rose(11)) shift = ((shift << 1) | bit(io.in(14))) & 0xff;
      if (io.rose(12)) latch = shift;
      io.state[0] = shift;
      io.state[1] = latch;
      const enabled = !io.in(13);
      [15, 1, 2, 3, 4, 5, 6, 7].forEach((pin, i) => {
        io.set(pin, enabled ? ((latch >> i) & 1) === 1 : null);
      });
      io.set(9, (shift & 0x80) !== 0);
    },
  },
  {
    id: '47',
    title: 'BCD to 7-segment decoder/driver (open collector, for common-anode displays)',
    pins: ['B', 'C', '/LT', '/BI', '/RBI', 'D', 'A', 'GND', '/e', '/d', '/c', '/b', '/a', '/g', '/f', 'VCC'],
    vcc: 16,
    gnd: 8,
    outputs: [9, 10, 11, 12, 13, 14, 15],
    families: ['LS'],
    openCollector: true,
    keywords: 'seven segment decoder bcd common anode display',
    logic(io) {
      const n = bit(io.in(7)) | (bit(io.in(1)) << 1) | (bit(io.in(2)) << 2) | (bit(io.in(6)) << 3);
      let segments = n < 10 ? (SEGMENTS[n] as number) : 0;
      if (!io.in(5) && n === 0) segments = 0;
      if (!io.in(4)) segments = 0;
      if (!io.in(3)) segments = 0x7f;
      [13, 12, 11, 10, 9, 15, 14].forEach((pin, i) => {
        io.set(pin, ((segments >> i) & 1) === 0);
      });
    },
  },
  {
    id: '4511',
    title: 'BCD to 7-segment latch/decoder/driver (for common-cathode displays)',
    pins: ['B', 'C', '/LT', '/BL', 'LE', 'D', 'A', 'VSS', 'e', 'd', 'c', 'b', 'a', 'g', 'f', 'VDD'],
    vcc: 16,
    gnd: 8,
    outputs: [9, 10, 11, 12, 13, 14, 15],
    families: ['CD'],
    keywords: 'seven segment decoder bcd common cathode display latch',
    logic(io) {
      let n = io.state[0] ?? 0;
      if (!io.in(5)) n = bit(io.in(7)) | (bit(io.in(1)) << 1) | (bit(io.in(2)) << 2) | (bit(io.in(6)) << 3);
      io.state[0] = n;
      let segments = n < 10 ? (SEGMENTS[n] as number) : 0;
      if (!io.in(4)) segments = 0;
      if (!io.in(3)) segments = 0x7f;
      [13, 12, 11, 10, 9, 15, 14].forEach((pin, i) => {
        io.set(pin, ((segments >> i) & 1) === 1);
      });
    },
  },
  {
    id: '4017',
    title: 'Decade counter with 10 decoded outputs',
    pins: ['Q5', 'Q1', 'Q0', 'Q2', 'Q6', 'Q7', 'Q3', 'VSS', 'Q8', 'Q4', 'Q9', 'CO', 'CLK INH', 'CLK', 'RESET', 'VDD'],
    vcc: 16,
    gnd: 8,
    outputs: [3, 2, 4, 7, 10, 1, 5, 6, 9, 11, 12],
    families: ['CD'],
    keywords: 'decade counter johnson led chaser 555',
    logic(io) {
      let n = io.state[0] ?? 0;
      if (io.in(15)) n = 0;
      else if (io.rose(14) && !io.in(13)) n = (n + 1) % 10;
      io.state[0] = n;
      [3, 2, 4, 7, 10, 1, 5, 6, 9, 11].forEach((pin, i) => {
        io.set(pin, i === n);
      });
      io.set(12, n < 5);
    },
  },
];

export const CHIP_BY_ID: ReadonlyMap<string, ChipDef> = new Map(CHIPS.map((c) => [c.id, c]));

/** The part number printed on a chip: 74HC00, 74LS161, CD4017. */
export const partNumber = (chip: ChipDef, family: Family): string => (family === 'CD' ? `CD${chip.id}` : `74${family}${chip.id}`);

/** Reads a part number ("74hc595", "74LS00", "4017", "CD4511") into a chip and family. */
export function findChip(text: string): { readonly chip: ChipDef; readonly family: Family } | null {
  const t = text.trim().toUpperCase().replace(/\s+/g, '');
  const m = /^(?:(?:SN)?74(HCT|HC|LS|ALS|F|AC|ACT)?|CD|HEF|MC14)?(\d{2,4})[A-Z]*$/.exec(t);
  if (!m) return null;
  const chip = CHIP_BY_ID.get(m[2] as string) ?? CHIP_BY_ID.get(String(Number(m[2])).padStart(2, '0'));
  if (!chip) return null;
  const asked = m[1] === 'HCT' ? 'HCT' : m[1] === 'HC' || m[1] === 'AC' || m[1] === 'ACT' ? 'HC' : m[1] ? 'LS' : undefined;
  const family = asked && chip.families.includes(asked) ? asked : (chip.families[0] as Family);
  return { chip, family };
}
