/** Example layouts for the Breadboard Router, built the way they would be on a real full-size board. */
import { DEFAULT_CUT, type Route } from './board';
import type { BbDoc, BbPart, BbWire } from './layout';

const RED = '#d1242f';
const BLACK = '#1f2328';
const BLUE = '#0969da';
const YELLOW = '#e3b341';
const GREEN = '#1a7f37';
const ORANGE = '#fb8f44';

function builder(title: string) {
  const parts: BbPart[] = [{ id: 'ps', type: 'supply', c: 2, y: -4, rot: 0, props: { top: '5', bottom: '5' }, label: 'PS1' }];
  const wires: BbWire[] = [];
  const count: Record<string, number> = {};
  const add = (type: string, prefix: string, c: number, y: number, rot: number, props: BbPart['props'] = {}) => {
    count[prefix] = (count[prefix] ?? 0) + 1;
    const label = `${prefix}${count[prefix]}`;
    parts.push({ id: label.toLowerCase(), type, c, y, rot, props, label });
  };
  const wire = (a: [number, number], b: [number, number], colour: string, route: Route = 'v') =>
    wires.push({ id: `w${wires.length + 1}`, a: { c: a[0], y: a[1] }, b: { c: b[0], y: b[1] }, route, colour });
  const doc = (firmware: BbDoc['firmware'] = {}): BbDoc => ({ version: 1, title, board: 'full', splitRails: false, parts, wires, firmware, cut: DEFAULT_CUT });
  return { add, wire, doc, parts, wires };
}

/** An LED and its resistor across the top rails. */
function ledAndResistor(): BbDoc {
  const b = builder('LED and resistor');
  b.add('resistor', 'R', 8, -4, 1, { ohms: 330, span: 4 });
  b.add('led', 'D', 8, 2, 0, { colour: 'red', span: 1 });
  b.wire([9, 0], [9, -3], BLACK);
  return b.doc();
}

/** A 555 timer blinking an LED about once a second (10 kΩ, 68 kΩ, 10 µF). */
function blinker555(): BbDoc {
  const b = builder('555 blinker');
  b.add('ne555', 'U', 20, 7, 0);
  b.wire([20, 11], [20, 14], BLACK);
  b.wire([20, 0], [20, -4], RED);
  b.wire([23, 11], [23, 15], RED);
  b.add('resistor', 'R', 21, -4, 1, { ohms: 10_000, span: 4 });
  b.add('resistor', 'R', 21, 2, 0, { ohms: 68_000, span: 1 });
  b.add('electrolytic', 'C', 22, 1, 3, { farads: 10e-6, span: 4 });
  b.wire([21, 9], [22, 3], YELLOW);
  b.add('resistor', 'R', 22, 10, 0, { ohms: 330, span: 4 });
  b.add('led', 'D', 26, 9, 0, { colour: 'red', span: 1 });
  b.wire([27, 11], [27, 14], BLACK);
  b.add('capacitor', 'C', 18, -4, 1, { farads: 100e-9, span: 1 });
  return b.doc();
}

/** A 74HC161 counting the pulses of the clock module on four LEDs. */
function counter(): BbDoc {
  const b = builder('Binary counter (74HC161)');
  b.add('clock', 'CLK', 4, 2, 0, { hz: 2, manual: false });
  b.wire([4, 0], [4, -4], RED);
  b.wire([5, 0], [5, -3], BLACK);
  b.add('74HC161', 'U', 10, 7, 0);
  b.wire([6, 1], [11, 9], YELLOW, 'v');
  b.wire([10, 0], [10, -4], RED);
  b.wire([10, 11], [10, 15], RED);
  b.wire([16, 0], [16, -4], RED);
  b.wire([17, 0], [17, -4], RED);
  b.wire([16, 11], [16, 15], RED);
  b.wire([17, 11], [17, 14], BLACK);
  b.wire([12, 11], [12, 14], BLACK);
  b.wire([13, 11], [14, 14], BLACK);
  b.wire([14, 11], [15, 14], BLACK);
  b.wire([15, 10], [16, 14], BLACK);
  b.add('capacitor', 'C', 8, -4, 1, { farads: 100e-9, span: 1 });
  [30, 36, 42, 48].forEach((col, k) => {
    b.wire([12 + k, k], [col, k], [BLUE, GREEN, ORANGE, YELLOW][k] as string, 'h');
    b.add('resistor', 'R', col, 4, 0, { ohms: 470, span: 4 });
    b.add('led', 'D', col + 4, 3, 0, { colour: ['red', 'yellow', 'green', 'blue'][k] as string, span: 1 });
    b.wire([col + 5, 0], [col + 5, -3], BLACK);
  });
  return b.doc();
}

/** An Arduino Nano blinking an LED on D13, running the Blink sketch. */
function nanoBlink(): BbDoc {
  const b = builder('Arduino Nano blink');
  b.add('nano', 'A', 5, 9, 0);
  b.wire([18, 11], [18, 14], BLACK);
  b.wire([5, 10], [30, 10], BLUE, 'h');
  b.add('resistor', 'R', 30, 8, 0, { ohms: 330, span: 4 });
  b.add('led', 'D', 34, 9, 0, { colour: 'green', span: 1 });
  b.wire([35, 11], [35, 14], BLACK);
  return b.doc({ a1: { kind: 'example', id: 'blink' } });
}

export const EXAMPLES: readonly { readonly id: string; readonly name: string; readonly make: () => BbDoc }[] = [
  { id: 'led', name: 'LED and resistor', make: ledAndResistor },
  { id: '555', name: '555 blinker', make: blinker555 },
  { id: 'counter', name: 'Binary counter (74HC161 and clock)', make: counter },
  { id: 'nano', name: 'Arduino Nano blink', make: nanoBlink },
];
