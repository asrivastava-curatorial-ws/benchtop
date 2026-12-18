/**
 * The parts of the Breadboard Router: where each pin goes relative to the part's first pin, what can be
 * set on it, and how it is drawn.  The simulation of each part is in sim.ts.
 */
import { CHIP_BY_ID, CHIPS, type ChipDef, type Family, partNumber } from './chips';

export type PropValue = string | number | boolean;
export type Props = Readonly<Record<string, PropValue>>;

export type Group = 'Passive' | 'Semiconductors' | 'Switches' | 'Logic chips' | 'Timers and clocks' | 'Displays' | 'Boards' | 'Power';

export interface PinSpec {
  readonly name: string;
  readonly dx: number;
  readonly dy: number;
}

export interface PropSpec {
  readonly key: string;
  readonly label: string;
  readonly kind: 'number' | 'choice' | 'boolean';
  readonly default: PropValue;
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly choices?: readonly (readonly [string, string])[];
}

export type Shape = 'resistor' | 'capacitor' | 'electrolytic' | 'led' | 'diode' | 'transistor' | 'pot' | 'button' | 'slide' | 'dip' | 'module' | 'offboard';

export interface PartSpec {
  /** Catalogue id: 'resistor', '74HC00', 'nano'. */
  readonly id: string;
  readonly name: string;
  readonly group: Group;
  readonly shape: Shape;
  readonly prefix: string;
  /** Pins for these properties (two-lead parts get longer with their span). */
  pins(props: Props): readonly PinSpec[];
  readonly props: readonly PropSpec[];
  /** Pins joined inside the part (both GND pins of a board, a button's legs). */
  readonly internal?: readonly (readonly [string, string])[];
  /** Turns allowed: two-lead parts turn freely, DIP packages only end for end. */
  readonly turns: readonly number[];
  /** Placed beside the board, wired to its header sockets. */
  readonly offboard?: boolean;
  readonly keywords: string;
  readonly chip?: { readonly def: ChipDef; readonly family: Family };
  /** DIP package width in rows (3 for 0.3 inch, 6 for 0.6 inch). */
  readonly dipWidth?: number;
}

/** Pins of a DIP package: 1 at bottom left with the notch to the left, up the far side back to the left. */
export function dipPins(names: readonly string[], width = 3): PinSpec[] {
  const n = names.length;
  return names.map((name, i) => (i < n / 2 ? { name, dx: i, dy: 0 } : { name, dx: n - 1 - i, dy: -width }));
}

const span = (props: Props, fallback: number) => {
  const v = props.span;
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(1, Math.min(12, Math.round(v))) : fallback;
};

const SPAN = (fallback: number, max = 12): PropSpec => ({ key: 'span', label: 'Lead spacing (holes)', kind: 'number', default: fallback, min: 1, max });

const ANY_TURN = [0, 1, 2, 3];

function twoLead(id: string, name: string, group: Group, shape: Shape, prefix: string, names: [string, string], spanDefault: number, props: PropSpec[], keywords: string): PartSpec {
  return {
    id,
    name,
    group,
    shape,
    prefix,
    pins: (p) => [
      { name: names[0], dx: 0, dy: 0 },
      { name: names[1], dx: span(p, spanDefault), dy: 0 },
    ],
    props: [...props, SPAN(spanDefault)],
    turns: ANY_TURN,
    keywords,
  };
}

export const LED_COLOURS: readonly (readonly [string, string])[] = [
  ['red', 'Red'],
  ['orange', 'Orange'],
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['blue', 'Blue'],
  ['white', 'White'],
];

export const LED_HEX: Readonly<Record<string, string>> = { red: '#ff3b30', orange: '#ff9500', yellow: '#ffd60a', green: '#30d158', blue: '#0a84ff', white: '#f2f2f7' };

/** Pins of an Arduino Nano across the channel (USB to the left): pin 1 is D13, bottom left. */
const NANO_PINS = [
  'D13',
  '3V3',
  'AREF',
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  '5V',
  'RST',
  'GND',
  'VIN',
  'D1',
  'D0',
  'RST2',
  'GND2',
  'D2',
  'D3',
  'D4',
  'D5',
  'D6',
  'D7',
  'D8',
  'D9',
  'D10',
  'D11',
  'D12',
];

/** The Uno's header sockets, as drawn: power and analog along the bottom edge, digital along the top. */
export const UNO_HEADERS: readonly PinSpec[] = [
  ...['IOREF', 'RESET', '3.3V', '5V', 'GND', 'GND2', 'VIN'].map((name, i) => ({ name, dx: 1 + i, dy: 21 })),
  ...['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].map((name, i) => ({ name, dx: 10 + i, dy: 21 })),
  ...['AREF', 'GND3', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8'].map((name, i) => ({ name, dx: i, dy: 0 })),
  ...['D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'].map((name, i) => ({ name, dx: 9 + i, dy: 0 })),
];

function chipPart(def: ChipDef, family: Family): PartSpec {
  const id = partNumber(def, family);
  return {
    id,
    name: `${id} ${def.title.charAt(0).toLowerCase()}${def.title.slice(1)}`,
    group: 'Logic chips',
    shape: 'dip',
    prefix: 'U',
    pins: () => dipPins(def.pins),
    props: [],
    turns: [0, 2],
    keywords: `${id} ${def.id} ${def.keywords} ${family.toLowerCase()}`,
    chip: { def, family },
    dipWidth: 3,
  };
}

const PARTS: PartSpec[] = [
  twoLead(
    'resistor',
    'Resistor',
    'Passive',
    'resistor',
    'R',
    ['1', '2'],
    4,
    [{ key: 'ohms', label: 'Resistance', kind: 'number', default: 330, unit: 'Ω', min: 0.1 }],
    'resistor ohm current limiting pull up pull down',
  ),
  twoLead(
    'capacitor',
    'Ceramic capacitor',
    'Passive',
    'capacitor',
    'C',
    ['1', '2'],
    1,
    [{ key: 'farads', label: 'Capacitance', kind: 'number', default: 100e-9, unit: 'F', min: 1e-12 }],
    'capacitor ceramic decoupling 100nf',
  ),
  twoLead(
    'electrolytic',
    'Electrolytic capacitor',
    'Passive',
    'electrolytic',
    'C',
    ['+', '−'],
    1,
    [{ key: 'farads', label: 'Capacitance', kind: 'number', default: 10e-6, unit: 'F', min: 1e-9 }],
    'electrolytic capacitor polarised timing',
  ),
  {
    id: 'pot',
    name: 'Potentiometer (trimmer)',
    group: 'Passive',
    shape: 'pot',
    prefix: 'RV',
    pins: () => [
      { name: '1', dx: 0, dy: 0 },
      { name: 'W', dx: 1, dy: 0 },
      { name: '3', dx: 2, dy: 0 },
    ],
    props: [
      { key: 'ohms', label: 'Resistance', kind: 'number', default: 10_000, unit: 'Ω', min: 1 },
      { key: 'position', label: 'Wiper (0 to 1)', kind: 'number', default: 0.5, min: 0, max: 1 },
    ],
    turns: ANY_TURN,
    keywords: 'potentiometer trimmer variable resistor knob voltage divider',
  },
  twoLead('led', 'LED', 'Semiconductors', 'led', 'D', ['A', 'K'], 1, [{ key: 'colour', label: 'Colour', kind: 'choice', default: 'red', choices: LED_COLOURS }], 'led light emitting diode indicator'),
  twoLead(
    'diode',
    'Diode',
    'Semiconductors',
    'diode',
    'D',
    ['A', 'K'],
    4,
    [
      {
        key: 'model',
        label: 'Type',
        kind: 'choice',
        default: '1N4148',
        choices: [
          ['1N4148', '1N4148 (small signal)'],
          ['1N4001', '1N4001 (rectifier)'],
          ['1N5817', '1N5817 (Schottky)'],
        ],
      },
    ],
    'diode rectifier 1n4148 1n4001 flyback',
  ),
  {
    id: 'transistor',
    name: 'Transistor (TO-92)',
    group: 'Semiconductors',
    shape: 'transistor',
    prefix: 'Q',
    pins: (p) => {
      const order = p.model === 'BC547' ? ['C', 'B', 'E'] : ['E', 'B', 'C'];
      return order.map((name, i) => ({ name, dx: i, dy: 0 }));
    },
    props: [
      {
        key: 'model',
        label: 'Type',
        kind: 'choice',
        default: '2N3904',
        choices: [
          ['2N3904', '2N3904 NPN (E B C)'],
          ['BC547', 'BC547 NPN (C B E)'],
          ['2N3906', '2N3906 PNP (E B C)'],
        ],
      },
    ],
    turns: ANY_TURN,
    keywords: 'transistor npn pnp switch 2n3904 bc547 2n2222',
  },
  {
    id: 'button',
    name: 'Push button (6 mm, across the channel)',
    group: 'Switches',
    shape: 'button',
    prefix: 'SW',
    pins: () => [
      { name: '1', dx: 0, dy: 0 },
      { name: '2', dx: 2, dy: 0 },
      { name: '3', dx: 0, dy: -3 },
      { name: '4', dx: 2, dy: -3 },
    ],
    internal: [
      ['1', '3'],
      ['2', '4'],
    ],
    props: [],
    turns: [0],
    keywords: 'push button tactile switch momentary clock step',
  },
  {
    id: 'slide',
    name: 'Slide switch (SPDT)',
    group: 'Switches',
    shape: 'slide',
    prefix: 'SW',
    pins: () => [
      { name: '1', dx: 0, dy: 0 },
      { name: 'C', dx: 1, dy: 0 },
      { name: '2', dx: 2, dy: 0 },
    ],
    props: [{ key: 'on', label: 'Slid to pin 2', kind: 'boolean', default: false }],
    turns: ANY_TURN,
    keywords: 'slide switch toggle spdt changeover input',
  },
  {
    id: 'dipswitch',
    name: 'DIP switch, 4 positions',
    group: 'Switches',
    shape: 'dip',
    prefix: 'SW',
    pins: () => dipPins(['1', '2', '3', '4', '5', '6', '7', '8']),
    props: [{ key: 'on', label: 'Switches on (bits 1–4)', kind: 'number', default: 0, min: 0, max: 15 }],
    turns: [0, 2],
    keywords: 'dip switch inputs address data bits',
    dipWidth: 3,
  },
  ...CHIPS.flatMap((def) => def.families.map((family) => chipPart(def, family))),
  {
    id: 'ne555',
    name: 'NE555 timer',
    group: 'Timers and clocks',
    shape: 'dip',
    prefix: 'U',
    pins: () => dipPins(['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC']),
    props: [],
    turns: [0, 2],
    keywords: '555 timer astable monostable oscillator clock blink',
    dipWidth: 3,
  },
  {
    id: 'clock',
    name: 'Clock module (run or single step)',
    group: 'Timers and clocks',
    shape: 'module',
    prefix: 'CLK',
    pins: () => [
      { name: 'VCC', dx: 0, dy: 0 },
      { name: 'GND', dx: 1, dy: 0 },
      { name: 'CLK', dx: 2, dy: 0 },
    ],
    props: [
      { key: 'hz', label: 'Frequency', kind: 'number', default: 2, unit: 'Hz', min: 0.01, max: 10_000 },
      { key: 'manual', label: 'Single step (press Step)', kind: 'boolean', default: false },
    ],
    turns: ANY_TURN,
    keywords: 'clock module oscillator single step ben eater pulse',
  },
  {
    id: 'seg7',
    name: '7-segment display (0.56 inch)',
    group: 'Displays',
    shape: 'dip',
    prefix: 'DS',
    pins: () => dipPins(['e', 'd', 'COM', 'c', 'DP', 'b', 'a', 'COM2', 'f', 'g'], 6),
    internal: [['COM', 'COM2']],
    props: [
      { key: 'anode', label: 'Common anode', kind: 'boolean', default: false },
      { key: 'colour', label: 'Colour', kind: 'choice', default: 'red', choices: LED_COLOURS },
    ],
    turns: [0, 2],
    keywords: 'seven segment display digit 5161 common cathode anode',
    dipWidth: 6,
  },
  {
    id: 'bargraph',
    name: 'LED bar graph, 10 segments',
    group: 'Displays',
    shape: 'dip',
    prefix: 'DS',
    pins: () => dipPins([...Array.from({ length: 10 }, (_, i) => `A${i + 1}`), ...Array.from({ length: 10 }, (_, i) => `K${10 - i}`)]),
    props: [{ key: 'colour', label: 'Colour', kind: 'choice', default: 'green', choices: LED_COLOURS }],
    turns: [0, 2],
    keywords: 'led bar graph ten leds counter display',
    dipWidth: 3,
  },
  {
    id: 'nano',
    name: 'Arduino Nano',
    group: 'Boards',
    shape: 'dip',
    prefix: 'A',
    pins: () => dipPins(NANO_PINS, 6),
    internal: [
      ['GND', 'GND2'],
      ['RST', 'RST2'],
    ],
    props: [],
    turns: [0, 2],
    keywords: 'arduino nano atmega328p microcontroller avr',
    dipWidth: 6,
  },
  {
    id: 'uno',
    name: 'Arduino Uno (beside the board)',
    group: 'Boards',
    shape: 'offboard',
    prefix: 'A',
    pins: () => UNO_HEADERS,
    internal: [
      ['GND', 'GND2'],
      ['GND', 'GND3'],
    ],
    props: [],
    turns: [0],
    offboard: true,
    keywords: 'arduino uno atmega328p microcontroller avr',
  },
  {
    id: 'supply',
    name: 'Power module (rails)',
    group: 'Power',
    shape: 'module',
    prefix: 'PS',
    pins: () => [
      { name: 'T+', dx: 0, dy: 0 },
      { name: 'T-', dx: 0, dy: 1 },
      { name: 'B-', dx: 0, dy: 18 },
      { name: 'B+', dx: 0, dy: 19 },
    ],
    // Both − rails are the module's ground.
    internal: [['T-', 'B-']],
    props: [
      {
        key: 'top',
        label: 'Top rails',
        kind: 'choice',
        default: '5',
        choices: [
          ['5', '5 V'],
          ['3.3', '3.3 V'],
          ['0', 'Off'],
        ],
      },
      {
        key: 'bottom',
        label: 'Bottom rails',
        kind: 'choice',
        default: '5',
        choices: [
          ['5', '5 V'],
          ['3.3', '3.3 V'],
          ['0', 'Off'],
        ],
      },
    ],
    turns: [0],
    keywords: 'power supply module mb102 rails 5v 3.3v',
  },
];

export const CATALOG: readonly PartSpec[] = PARTS;
export const PART_BY_ID: ReadonlyMap<string, PartSpec> = new Map(PARTS.map((p) => [p.id, p]));
export const GROUPS: readonly Group[] = ['Passive', 'Semiconductors', 'Switches', 'Logic chips', 'Timers and clocks', 'Displays', 'Boards', 'Power'];

export const defaultProps = (spec: PartSpec): Record<string, PropValue> => Object.fromEntries(spec.props.map((p) => [p.key, p.default]));

export const chipOf = (id: string): ChipDef | undefined => PART_BY_ID.get(id)?.chip?.def ?? CHIP_BY_ID.get(id);

/** Parts whose name, number or keywords contain every word typed. */
export function searchParts(text: string): PartSpec[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...PARTS];
  return PARTS.filter((p) => {
    const hay = `${p.id} ${p.name} ${p.keywords}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
