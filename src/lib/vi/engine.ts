/**
 * Virtual Instrument Lab: a dataflow engine in the manner of LabVIEW.  A diagram is nodes
 * joined by wires; the whole diagram runs as a timed loop, every node once per tick in
 * data order.  Feedback nodes (shift registers) carry a value from one tick to the next,
 * which is also what lets a wire loop back.  Controls take their value from the front
 * panel; indicators show theirs there.
 */

export type Value = number | boolean | string | number[];
export type PortType = 'number' | 'boolean' | 'string' | 'array' | 'any';
export type Category = 'Controls' | 'Indicators' | 'Math' | 'Logic' | 'Signals' | 'Analysis' | 'Arrays' | 'Timing' | 'Text' | 'Plants' | 'Input and output';
export type Widget = 'numeric' | 'knob' | 'slider' | 'toggle' | 'button' | 'text' | 'select' | 'display' | 'gauge' | 'led' | 'meter' | 'chart' | 'graph' | 'xy' | 'table' | 'string';

export interface PortDef {
  readonly name: string;
  readonly type: PortType;
}

export interface PropDef {
  readonly key: string;
  readonly label: string;
  readonly kind: 'number' | 'text' | 'boolean' | 'select' | 'color';
  readonly default: Value;
  readonly options?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

export interface VNode {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly label?: string;
  readonly props: Readonly<Record<string, Value>>;
  /** Where its widget sits on the front panel (controls and indicators). */
  readonly panel?: { readonly x: number; readonly y: number };
}

export interface Wire {
  readonly id: string;
  readonly from: string;
  readonly fromPort: number;
  readonly to: string;
  readonly toPort: number;
}

export interface Diagram {
  readonly version: 1;
  readonly name: string;
  /** Loop rate, ticks per second. */
  readonly rate: number;
  readonly nodes: readonly VNode[];
  readonly wires: readonly Wire[];
}

/** What the diagram may ask of the outside world (serial ports, microphone, files, sound). */
export interface Io {
  /** The latest line from a serial port, and every line since the last tick. */
  serial(port: string, baud: number): { readonly last: string; readonly lines: readonly string[] };
  serialWrite(port: string, baud: number, text: string): void;
  /** The newest frame of microphone samples (−1…1). */
  microphone(size: number): readonly number[];
  /** Adds a row to a named log (saved as CSV when the run stops). */
  log(name: string, header: readonly string[], row: readonly Value[]): void;
  /** A tone while `on` is true. */
  tone(id: string, on: boolean, frequency: number): void;
}

export const noIo: Io = {
  serial: () => ({ last: '', lines: [] }),
  serialWrite: () => undefined,
  microphone: (size) => new Array(size).fill(0),
  log: () => undefined,
  tone: () => undefined,
};

export interface RunContext {
  readonly inputs: readonly (Value | undefined)[];
  readonly props: Readonly<Record<string, Value>>;
  /** Kept between ticks for this node. */
  readonly state: Record<string, unknown>;
  /** Seconds since the run started. */
  readonly time: number;
  /** Seconds since the last tick. */
  readonly dt: number;
  readonly tick: number;
  /** The front panel's value for a control. */
  readonly control: Value | undefined;
  readonly io: Io;
  readonly id: string;
}

export interface NodeDef {
  readonly type: string;
  readonly label: string;
  readonly category: Category;
  readonly help: string;
  readonly inputs: readonly PortDef[];
  readonly outputs: readonly PortDef[];
  readonly props?: readonly PropDef[];
  readonly widget?: Widget;
  /** Controls give the panel's value; indicators show their input. */
  readonly panel?: 'control' | 'indicator';
  /**
   * Feedback nodes answer from what they kept last tick (so wires may loop through them)
   * and keep their input for the next tick in `after`.
   */
  readonly feedback?: boolean;
  run(ctx: RunContext): readonly Value[] | undefined;
  after?(ctx: RunContext): void;
}

/* ------------------------------------------------------------------ helpers -- */

export const num = (v: Value | undefined, fallback = 0): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }
  if (Array.isArray(v)) return v.length ? num(v[v.length - 1], fallback) : fallback;
  return fallback;
};
export const bool = (v: Value | undefined): boolean =>
  typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? v !== '' && v !== '0' && v.toLowerCase() !== 'false' : Array.isArray(v) ? v.length > 0 : false;
export const arr = (v: Value | undefined): number[] => (Array.isArray(v) ? v : v === undefined ? [] : [num(v)]);
export const text = (v: Value | undefined): string => (v === undefined ? '' : Array.isArray(v) ? v.map((x) => formatNumber(x)).join(', ') : typeof v === 'number' ? formatNumber(v) : String(v));

/** A number shown with sensible precision. */
export function formatNumber(n: number, digits?: number): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'NaN' : n > 0 ? '∞' : '−∞';
  if (digits !== undefined) return n.toFixed(digits);
  if (Number.isInteger(n)) return String(n);
  const a = Math.abs(n);
  return a >= 1e6 || a < 1e-3 ? n.toExponential(3) : Number(n.toPrecision(5)).toString();
}

/** Applies a scalar function to a number or, element by element, to arrays. */
function map2(a: Value | undefined, b: Value | undefined, f: (x: number, y: number) => number): Value {
  if (Array.isArray(a) || Array.isArray(b)) {
    const xa = arr(a);
    const xb = arr(b);
    const n = Array.isArray(a) && Array.isArray(b) ? Math.min(xa.length, xb.length) : Math.max(xa.length, xb.length);
    return Array.from({ length: n }, (_, i) => f(Array.isArray(a) ? (xa[i] ?? 0) : num(a), Array.isArray(b) ? (xb[i] ?? 0) : num(b)));
  }
  return f(num(a), num(b));
}
const map1 = (a: Value | undefined, f: (x: number) => number): Value => (Array.isArray(a) ? a.map(f) : f(num(a)));

const N = (name: string): PortDef => ({ name, type: 'number' });
const B = (name: string): PortDef => ({ name, type: 'boolean' });
const S = (name: string): PortDef => ({ name, type: 'string' });
const A = (name: string): PortDef => ({ name, type: 'array' });
const ANY = (name: string): PortDef => ({ name, type: 'any' });
const P = (key: string, label: string, def: Value, extra: Partial<PropDef> = {}): PropDef => ({
  key,
  label,
  kind: typeof def === 'number' ? 'number' : typeof def === 'boolean' ? 'boolean' : 'text',
  default: def,
  ...extra,
});

const math2 = (type: string, label: string, help: string, f: (x: number, y: number) => number): NodeDef => ({
  type,
  label,
  category: 'Math',
  help,
  inputs: [ANY('a'), ANY('b')],
  outputs: [ANY('result')],
  run: ({ inputs }) => [map2(inputs[0], inputs[1], f)],
});
const math1 = (type: string, label: string, help: string, f: (x: number) => number): NodeDef => ({
  type,
  label,
  category: 'Math',
  help,
  inputs: [ANY('x')],
  outputs: [ANY('result')],
  run: ({ inputs }) => [map1(inputs[0], f)],
});

/** A periodic wave of period 1 at phase p (in cycles). */
function wave(shape: string, p: number): number {
  const f = p - Math.floor(p);
  switch (shape) {
    case 'square':
      return f < 0.5 ? 1 : -1;
    case 'triangle':
      return f < 0.5 ? 4 * f - 1 : 3 - 4 * f;
    case 'sawtooth':
      return 2 * f - 1;
    default:
      return Math.sin(2 * Math.PI * f);
  }
}

/** Gaussian noise (Box–Muller). */
function gaussian(): number {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

/** The magnitude spectrum of a real signal (radix-2 FFT, zero-padded), bins 0…n/2. */
export function spectrum(samples: readonly number[]): number[] {
  let n = 1;
  while (n < samples.length) n *= 2;
  if (n < 2) return samples.length ? [Math.abs(samples[0] as number)] : [];
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  // A Hann window keeps a tone that does not fit the frame from smearing across bins.
  samples.forEach((v, i) => {
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, samples.length - 1)));
  });
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(angle * k);
        const wi = Math.sin(angle * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = (re[b] as number) * wr - (im[b] as number) * wi;
        const xi = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
      }
    }
  }
  const scale = 4 / samples.length;
  return Array.from({ length: n / 2 + 1 }, (_, k) => Math.hypot(re[k] as number, im[k] as number) * (k === 0 ? scale / 2 : scale));
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

/* --------------------------------------------------------------- the library -- */

const CONTROL_RANGE = [P('min', 'Minimum', 0), P('max', 'Maximum', 100), P('step', 'Step', 1)];
const control = (type: string, label: string, widget: Widget, help: string, output: PortDef, props: readonly PropDef[]): NodeDef => ({
  type,
  label,
  category: 'Controls',
  help,
  inputs: [],
  outputs: [output],
  props,
  widget,
  panel: 'control',
  run: ({ control: c, props: p }) => [c ?? p.value ?? (output.type === 'boolean' ? false : output.type === 'string' ? '' : 0)],
});
const indicator = (type: string, label: string, widget: Widget, help: string, input: PortDef, props: readonly PropDef[] = []): NodeDef => ({
  type,
  label,
  category: 'Indicators',
  help,
  inputs: [input],
  outputs: [],
  props,
  widget,
  panel: 'indicator',
  run: () => undefined,
});

export const NODES: readonly NodeDef[] = [
  // Controls
  control('numeric-control', 'Numeric', 'numeric', 'A number typed on the front panel.', N('value'), [P('value', 'Start value', 0), ...CONTROL_RANGE]),
  control('knob', 'Knob', 'knob', 'A knob on the front panel.', N('value'), [P('value', 'Start value', 50), ...CONTROL_RANGE]),
  control('slider', 'Slider', 'slider', 'A slider on the front panel.', N('value'), [P('value', 'Start value', 50), ...CONTROL_RANGE]),
  control('toggle', 'Switch', 'toggle', 'An on/off switch on the front panel.', B('on'), [P('value', 'Starts on', false)]),
  control('button', 'Push button', 'button', 'True while pressed on the front panel.', B('pressed'), [P('value', 'Start value', false)]),
  control('text-control', 'Text', 'text', 'Text typed on the front panel.', S('text'), [P('value', 'Start text', '')]),
  control('select-control', 'Menu', 'select', 'A choice from a menu; gives its position (0, 1, 2…).', N('index'), [
    P('value', 'Start choice', 0),
    P('choices', 'Choices (comma-separated)', 'Off, Low, High'),
  ]),
  // Indicators
  indicator('numeric-indicator', 'Numeric display', 'display', 'Shows a number.', N('value'), [P('digits', 'Decimals (−1: automatic)', -1, { min: -1, max: 10 }), P('unit', 'Unit', '')]),
  indicator('gauge', 'Gauge', 'gauge', 'A dial gauge.', N('value'), [P('min', 'Minimum', 0), P('max', 'Maximum', 100), P('unit', 'Unit', '')]),
  indicator('meter', 'Tank or bar', 'meter', 'A vertical bar, like a tank or a thermometer.', N('value'), [P('min', 'Minimum', 0), P('max', 'Maximum', 100), P('unit', 'Unit', '')]),
  indicator('led', 'LED', 'led', 'A light that is on when its input is true.', B('on'), [P('color', 'Colour', '#3fb950', { kind: 'color' })]),
  indicator('string-indicator', 'Text display', 'string', 'Shows text.', ANY('text')),
  indicator('chart', 'Waveform chart', 'chart', 'A strip chart: adds one value per tick and scrolls.', ANY('value'), [
    P('history', 'Points kept', 200, { min: 10, max: 5000 }),
    P('min', 'Y minimum (blank: automatic)', ''),
    P('max', 'Y maximum (blank: automatic)', ''),
  ]),
  indicator('graph', 'Waveform graph', 'graph', 'Plots a whole array each tick (a waveform or a spectrum).', A('array'), [
    P('min', 'Y minimum (blank: automatic)', ''),
    P('max', 'Y maximum (blank: automatic)', ''),
  ]),
  { ...indicator('xy', 'XY graph', 'xy', 'Plots y against x (two arrays).', A('x'), []), inputs: [A('x'), A('y')] },
  indicator('table', 'Array display', 'table', 'Shows the numbers of an array.', A('array')),
  // Math
  math2('add', 'Add', 'a + b (arrays element by element).', (x, y) => x + y),
  math2('subtract', 'Subtract', 'a minus b.', (x, y) => x - y),
  math2('multiply', 'Multiply', 'a multiplied by b (arrays element by element).', (x, y) => x * y),
  math2('divide', 'Divide', 'a divided by b.', (x, y) => x / y),
  math2('power', 'Power', 'a to the power b.', (x, y) => x ** y),
  math2('min', 'Minimum', 'The smaller of a and b.', Math.min),
  math2('max', 'Maximum', 'The larger of a and b.', Math.max),
  math2('modulo', 'Remainder', 'a modulo b.', (x, y) => ((x % y) + y) % y),
  math1('abs', 'Absolute', 'The size of x without its sign, |x|.', Math.abs),
  math1('sqrt', 'Square root', 'The square root of x.', Math.sqrt),
  math1('negate', 'Negate', 'x with its sign turned round, −x.', (x) => -x),
  math1('sin', 'Sine', 'sin x (radians).', Math.sin),
  math1('cos', 'Cosine', 'cos x (radians).', Math.cos),
  math1('exp', 'Exponential', 'e to the power x.', Math.exp),
  math1('ln', 'Natural log', 'The natural logarithm of x.', Math.log),
  math1('log10', 'Log base 10', 'The logarithm of x to base 10.', Math.log10),
  math1('round', 'Round', 'The nearest whole number.', Math.round),
  { type: 'constant', label: 'Constant', category: 'Math', help: 'A fixed number.', inputs: [], outputs: [N('value')], props: [P('value', 'Value', 1)], run: ({ props }) => [num(props.value)] },
  {
    type: 'scale',
    label: 'Scale',
    category: 'Math',
    help: 'Maps a range onto another: a sensor’s raw reading (0–1023) to units (0–5 V), for instance.',
    inputs: [ANY('x')],
    outputs: [ANY('scaled')],
    props: [P('inMin', 'From minimum', 0), P('inMax', 'From maximum', 1023), P('outMin', 'To minimum', 0), P('outMax', 'To maximum', 5)],
    run: ({ inputs, props }) => {
      const a = num(props.inMin);
      const b = num(props.inMax, 1);
      const c = num(props.outMin);
      const d = num(props.outMax, 1);
      return [map1(inputs[0], (x) => c + ((x - a) * (d - c)) / (b - a || 1))];
    },
  },
  {
    type: 'clamp',
    label: 'Limit',
    category: 'Math',
    help: 'Keeps a value between a minimum and a maximum.',
    inputs: [ANY('x')],
    outputs: [ANY('limited')],
    props: [P('min', 'Minimum', 0), P('max', 'Maximum', 100)],
    run: ({ inputs, props }) => [map1(inputs[0], (x) => Math.min(num(props.max), Math.max(num(props.min), x)))],
  },
  {
    type: 'formula',
    label: 'Formula',
    category: 'Math',
    help: 'Any formula of a, b, c and d, such as (a - 32) * 5 / 9 or a * sin(2 * pi * b). Uses mathjs.',
    inputs: [N('a'), N('b'), N('c'), N('d')],
    outputs: [N('result')],
    props: [P('formula', 'Formula', 'a + b')],
    run: ({ inputs, props, state }) => {
      const compiled = state.compiled as { source: string; f: ((scope: Record<string, number>) => unknown) | null } | undefined;
      if (!compiled || compiled.source !== props.formula) state.compiled = { source: props.formula, f: FORMULA.compile?.(String(props.formula)) ?? null };
      const f = (state.compiled as { f: ((scope: Record<string, number>) => unknown) | null }).f;
      if (!f) return [Number.NaN];
      try {
        return [num(f({ a: num(inputs[0]), b: num(inputs[1]), c: num(inputs[2]), d: num(inputs[3]) }) as Value, Number.NaN)];
      } catch {
        return [Number.NaN];
      }
    },
  },
  // Logic
  { type: 'greater', label: 'Greater?', category: 'Logic', help: 'True when a > b.', inputs: [N('a'), N('b')], outputs: [B('a > b')], run: ({ inputs }) => [num(inputs[0]) > num(inputs[1])] },
  { type: 'less', label: 'Less?', category: 'Logic', help: 'True when a < b.', inputs: [N('a'), N('b')], outputs: [B('a < b')], run: ({ inputs }) => [num(inputs[0]) < num(inputs[1])] },
  { type: 'equal', label: 'Equal?', category: 'Logic', help: 'True when a equals b.', inputs: [ANY('a'), ANY('b')], outputs: [B('a = b')], run: ({ inputs }) => [text(inputs[0]) === text(inputs[1])] },
  {
    type: 'in-range',
    label: 'In range?',
    category: 'Logic',
    help: 'True when low ≤ x ≤ high.',
    inputs: [N('x')],
    outputs: [B('in range')],
    props: [P('low', 'Low', 0), P('high', 'High', 10)],
    run: ({ inputs, props }) => [num(inputs[0]) >= num(props.low) && num(inputs[0]) <= num(props.high)],
  },
  { type: 'and', label: 'And', category: 'Logic', help: 'True when both are true.', inputs: [B('a'), B('b')], outputs: [B('a and b')], run: ({ inputs }) => [bool(inputs[0]) && bool(inputs[1])] },
  { type: 'or', label: 'Or', category: 'Logic', help: 'True when either is true.', inputs: [B('a'), B('b')], outputs: [B('a or b')], run: ({ inputs }) => [bool(inputs[0]) || bool(inputs[1])] },
  {
    type: 'xor',
    label: 'Exclusive or',
    category: 'Logic',
    help: 'True when exactly one is true.',
    inputs: [B('a'), B('b')],
    outputs: [B('a xor b')],
    run: ({ inputs }) => [bool(inputs[0]) !== bool(inputs[1])],
  },
  { type: 'not', label: 'Not', category: 'Logic', help: 'True when its input is false.', inputs: [B('x')], outputs: [B('not x')], run: ({ inputs }) => [!bool(inputs[0])] },
  {
    type: 'select',
    label: 'Select',
    category: 'Logic',
    help: 'Passes t when the condition is true, f when it is false.',
    inputs: [B('condition'), ANY('t'), ANY('f')],
    outputs: [ANY('chosen')],
    run: ({ inputs }) => [(bool(inputs[0]) ? inputs[1] : inputs[2]) ?? 0],
  },
  {
    type: 'case',
    label: 'Case',
    category: 'Logic',
    help: 'Passes the input the selector names: 0 passes case 0, 1 passes case 1 and so on.',
    inputs: [N('selector'), ANY('case 0'), ANY('case 1'), ANY('case 2'), ANY('case 3')],
    outputs: [ANY('chosen')],
    run: ({ inputs }) => [inputs[1 + Math.max(0, Math.min(3, Math.round(num(inputs[0]))))] ?? 0],
  },
  {
    type: 'hysteresis',
    label: 'On/off with hysteresis',
    category: 'Logic',
    help: 'Turns on above the high threshold and off only below the low one, like a thermostat.',
    inputs: [N('x')],
    outputs: [B('on')],
    props: [P('low', 'Off below', 20), P('high', 'On above', 25), P('invert', 'On below low instead (heating)', false)],
    run: ({ inputs, props, state }) => {
      const x = num(inputs[0]);
      let on = state.on === true;
      if (props.invert) {
        if (x < num(props.low)) on = true;
        else if (x > num(props.high)) on = false;
      } else if (x > num(props.high)) on = true;
      else if (x < num(props.low)) on = false;
      state.on = on;
      return [on];
    },
  },
  // Signals
  {
    type: 'generator',
    label: 'Signal generator',
    category: 'Signals',
    help: 'One sample per tick of a sine, square, triangle or sawtooth wave.',
    inputs: [N('frequency'), N('amplitude')],
    outputs: [N('signal')],
    props: [
      P('shape', 'Shape', 'sine', { kind: 'select', options: ['sine', 'square', 'triangle', 'sawtooth'] }),
      P('frequency', 'Frequency (Hz) when not wired', 0.5),
      P('amplitude', 'Amplitude when not wired', 1),
      P('offset', 'Offset', 0),
    ],
    run: ({ inputs, props, state, dt }) => {
      const f = inputs[0] === undefined ? num(props.frequency) : num(inputs[0]);
      state.phase = ((state.phase as number) ?? 0) + f * dt;
      return [num(props.offset) + (inputs[1] === undefined ? num(props.amplitude, 1) : num(inputs[1])) * wave(String(props.shape), state.phase as number)];
    },
  },
  {
    type: 'waveform',
    label: 'Waveform (array)',
    category: 'Signals',
    help: 'A whole frame of samples of a wave each tick, for graphs and spectra.',
    inputs: [N('frequency'), N('amplitude')],
    outputs: [A('samples')],
    props: [
      P('shape', 'Shape', 'sine', { kind: 'select', options: ['sine', 'square', 'triangle', 'sawtooth'] }),
      P('frequency', 'Frequency (Hz) when not wired', 50),
      P('amplitude', 'Amplitude when not wired', 1),
      P('rate', 'Sample rate (Hz)', 1000),
      P('samples', 'Samples per frame', 256, { min: 8, max: 8192 }),
      P('noise', 'Noise (amplitude)', 0),
    ],
    run: ({ inputs, props, time }) => {
      const f = inputs[0] === undefined ? num(props.frequency) : num(inputs[0]);
      const a = inputs[1] === undefined ? num(props.amplitude, 1) : num(inputs[1]);
      const rate = Math.max(1, num(props.rate, 1000));
      const count = Math.max(8, Math.min(8192, Math.round(num(props.samples, 256))));
      const noise = num(props.noise);
      return [Array.from({ length: count }, (_, i) => a * wave(String(props.shape), f * (time + i / rate)) + (noise ? noise * gaussian() : 0))];
    },
  },
  {
    type: 'noise',
    label: 'Noise',
    category: 'Signals',
    help: 'A random number each tick: uniform between −amplitude and +amplitude, or Gaussian.',
    inputs: [],
    outputs: [N('noise')],
    props: [P('kind', 'Kind', 'uniform', { kind: 'select', options: ['uniform', 'gaussian'] }), P('amplitude', 'Amplitude (or standard deviation)', 1)],
    run: ({ props }) => [num(props.amplitude, 1) * (props.kind === 'gaussian' ? gaussian() : Math.random() * 2 - 1)],
  },
  { type: 'time', label: 'Elapsed time', category: 'Signals', help: 'Seconds since the run started.', inputs: [], outputs: [N('seconds')], run: ({ time }) => [time] },
  { type: 'counter', label: 'Tick count', category: 'Signals', help: 'The loop’s iteration number (0, 1, 2…).', inputs: [], outputs: [N('count')], run: ({ tick }) => [tick] },
  // Analysis
  { type: 'mean', label: 'Mean', category: 'Analysis', help: 'The average of an array.', inputs: [A('array')], outputs: [N('mean')], run: ({ inputs }) => [mean(arr(inputs[0]))] },
  {
    type: 'rms',
    label: 'RMS',
    category: 'Analysis',
    help: 'The root mean square of an array.',
    inputs: [A('array')],
    outputs: [N('rms')],
    run: ({ inputs }) => [Math.sqrt(mean(arr(inputs[0]).map((x) => x * x)))],
  },
  {
    type: 'stats',
    label: 'Statistics',
    category: 'Analysis',
    help: 'Minimum, maximum, peak-to-peak and standard deviation of an array.',
    inputs: [A('array')],
    outputs: [N('min'), N('max'), N('peak to peak'), N('std dev')],
    run: ({ inputs }) => {
      const xs = arr(inputs[0]);
      if (!xs.length) return [0, 0, 0, 0];
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      const m = mean(xs);
      return [lo, hi, hi - lo, Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))];
    },
  },
  {
    type: 'fft',
    label: 'Spectrum (FFT)',
    category: 'Analysis',
    help: 'The amplitude spectrum of a frame, with the frequency of its strongest component.',
    inputs: [A('samples')],
    outputs: [A('spectrum'), N('peak Hz'), A('frequencies')],
    props: [P('rate', 'Sample rate (Hz)', 1000)],
    run: ({ inputs, props }) => {
      const xs = arr(inputs[0]);
      const spec = spectrum(xs);
      let n = 1;
      while (n < xs.length) n *= 2;
      const rate = Math.max(1, num(props.rate, 1000));
      let peak = 1;
      for (let k = 1; k < spec.length; k++) if ((spec[k] as number) > (spec[peak] ?? 0)) peak = k;
      return [spec, spec.length > 1 ? (peak * rate) / n : 0, spec.map((_, k) => (k * rate) / n)];
    },
  },
  {
    type: 'moving-average',
    label: 'Moving average',
    category: 'Analysis',
    help: 'The average of the last N values, to smooth a noisy reading.',
    inputs: [N('x')],
    outputs: [N('average')],
    props: [P('window', 'Window (values)', 10, { min: 1, max: 1000 })],
    run: ({ inputs, props, state }) => {
      const buffer = (state.buffer as number[]) ?? [];
      buffer.push(num(inputs[0]));
      while (buffer.length > Math.max(1, num(props.window, 10))) buffer.shift();
      state.buffer = buffer;
      return [mean(buffer)];
    },
  },
  {
    type: 'lowpass',
    label: 'Low-pass filter',
    category: 'Analysis',
    help: 'A first-order filter: slow changes pass, fast ones fade.  Time constant in seconds.',
    inputs: [N('x')],
    outputs: [N('filtered')],
    props: [P('tau', 'Time constant (s)', 1)],
    run: ({ inputs, props, state, dt }) => {
      const x = num(inputs[0]);
      const y = state.y === undefined ? x : (state.y as number) + (dt / (Math.max(1e-6, num(props.tau, 1)) + dt)) * (x - (state.y as number));
      state.y = y;
      return [y];
    },
  },
  {
    type: 'derivative',
    label: 'Rate of change',
    category: 'Analysis',
    help: 'How fast the input changes, per second.',
    inputs: [N('x')],
    outputs: [N('per second')],
    run: ({ inputs, state, dt }) => {
      const x = num(inputs[0]);
      const rate = state.x === undefined || dt <= 0 ? 0 : (x - (state.x as number)) / dt;
      state.x = x;
      return [rate];
    },
  },
  {
    type: 'integrator',
    label: 'Integrator',
    category: 'Analysis',
    help: 'Adds up the input over time (input × seconds); reset sets it back to zero.',
    inputs: [N('x'), B('reset')],
    outputs: [N('total')],
    run: ({ inputs, state, dt }) => {
      state.total = bool(inputs[1]) ? 0 : ((state.total as number) ?? 0) + num(inputs[0]) * dt;
      return [state.total as number];
    },
  },
  {
    type: 'pid',
    label: 'PID controller',
    category: 'Analysis',
    help: 'Drives a process to its setpoint: output = Kp·e + Ki·∫e dt + Kd·de/dt, limited, with anti-windup.',
    inputs: [N('setpoint'), N('measured')],
    outputs: [N('output'), N('error')],
    props: [P('kp', 'Kp', 2), P('ki', 'Ki', 0.5), P('kd', 'Kd', 0.1), P('min', 'Output minimum', 0), P('max', 'Output maximum', 100)],
    run: ({ inputs, props, state, dt }) => {
      const error = num(inputs[0]) - num(inputs[1]);
      const last = (state.error as number) ?? error;
      const derivative = dt > 0 ? (error - last) / dt : 0;
      let integral = ((state.integral as number) ?? 0) + error * dt;
      let out = num(props.kp) * error + num(props.ki) * integral + num(props.kd) * derivative;
      const lo = num(props.min);
      const hi = num(props.max, 100);
      if (out > hi || out < lo) {
        integral -= error * dt;
        out = Math.min(hi, Math.max(lo, out));
      }
      state.integral = integral;
      state.error = error;
      return [out, error];
    },
  },
  // Arrays
  {
    type: 'buffer',
    label: 'Build array',
    category: 'Arrays',
    help: 'Keeps the last N values as an array (a scalar each tick in, a growing waveform out).',
    inputs: [N('x')],
    outputs: [A('array')],
    props: [P('size', 'Length', 100, { min: 1, max: 10000 })],
    run: ({ inputs, props, state }) => {
      const buffer = (state.buffer as number[]) ?? [];
      buffer.push(num(inputs[0]));
      while (buffer.length > Math.max(1, num(props.size, 100))) buffer.shift();
      state.buffer = buffer;
      return [[...buffer]];
    },
  },
  { type: 'length', label: 'Array length', category: 'Arrays', help: 'How many numbers an array holds.', inputs: [A('array')], outputs: [N('length')], run: ({ inputs }) => [arr(inputs[0]).length] },
  {
    type: 'index',
    label: 'Index array',
    category: 'Arrays',
    help: 'The number at a position (0 is the first; −1 the last).',
    inputs: [A('array'), N('index')],
    outputs: [N('element')],
    run: ({ inputs }) => {
      const xs = arr(inputs[0]);
      const i = Math.round(num(inputs[1]));
      return [xs[i < 0 ? xs.length + i : i] ?? Number.NaN];
    },
  },
  { type: 'sum', label: 'Sum', category: 'Arrays', help: 'The total of an array.', inputs: [A('array')], outputs: [N('sum')], run: ({ inputs }) => [arr(inputs[0]).reduce((s, x) => s + x, 0)] },
  {
    type: 'ramp',
    label: 'Ramp (array)',
    category: 'Arrays',
    help: 'An array of N evenly spaced numbers from start to end (an x axis).',
    inputs: [],
    outputs: [A('ramp')],
    props: [P('start', 'Start', 0), P('end', 'End', 1), P('count', 'Count', 100, { min: 2, max: 10000 })],
    run: ({ props }) => {
      const n = Math.max(2, Math.round(num(props.count, 100)));
      return [Array.from({ length: n }, (_, i) => num(props.start) + ((num(props.end, 1) - num(props.start)) * i) / (n - 1))];
    },
  },
  // Timing and state
  {
    type: 'feedback',
    label: 'Feedback (shift register)',
    category: 'Timing',
    help: 'Gives last tick’s input: carries a value round the loop, and lets a wire loop back.',
    inputs: [ANY('next')],
    outputs: [ANY('previous')],
    props: [P('initial', 'First value', 0)],
    feedback: true,
    run: ({ state, props }) => [(state.value as Value) ?? num(props.initial)],
    after: ({ inputs, state }) => {
      if (inputs[0] !== undefined) state.value = inputs[0];
    },
  },
  {
    type: 'delay',
    label: 'Delay',
    category: 'Timing',
    help: 'The input as it was N ticks ago.',
    inputs: [ANY('x')],
    outputs: [ANY('delayed')],
    props: [P('ticks', 'Ticks', 10, { min: 1, max: 10000 })],
    run: ({ inputs, props, state }) => {
      const queue = (state.queue as Value[]) ?? [];
      queue.push(inputs[0] ?? 0);
      const n = Math.max(1, Math.round(num(props.ticks, 10)));
      const out = queue.length > n ? (queue.shift() as Value) : 0;
      state.queue = queue;
      return [out];
    },
  },
  {
    type: 'edge',
    label: 'Rising edge',
    category: 'Timing',
    help: 'True for one tick when its input turns from false to true.',
    inputs: [B('x')],
    outputs: [B('rose')],
    run: ({ inputs, state }) => {
      const now = bool(inputs[0]);
      const rose = now && state.last !== true;
      state.last = now;
      return [rose];
    },
  },
  {
    type: 'latch',
    label: 'Latch',
    category: 'Timing',
    help: 'Set turns it on and it stays on until reset (reset wins).',
    inputs: [B('set'), B('reset')],
    outputs: [B('on')],
    run: ({ inputs, state }) => {
      if (bool(inputs[1])) state.on = false;
      else if (bool(inputs[0])) state.on = true;
      return [state.on === true];
    },
  },
  {
    type: 'pulse',
    label: 'Pulse timer',
    category: 'Timing',
    help: 'True for the given seconds after a rising edge of its trigger.',
    inputs: [B('trigger')],
    outputs: [B('on'), N('seconds left')],
    props: [P('seconds', 'Seconds', 2)],
    run: ({ inputs, props, state, time }) => {
      const now = bool(inputs[0]);
      if (now && state.last !== true) state.until = time + num(props.seconds, 2);
      state.last = now;
      const left = Math.max(0, ((state.until as number) ?? 0) - time);
      return [left > 0, left];
    },
  },
  // Text
  {
    type: 'format',
    label: 'Format number',
    category: 'Text',
    help: 'A number as text with a template: {0} is the value; {0:2} with 2 decimals, e.g. "Temperature {0:1} °C".',
    inputs: [N('value'), N('second')],
    outputs: [S('text')],
    props: [P('template', 'Template', '{0:2}')],
    run: ({ inputs, props }) => [String(props.template).replace(/\{([01])(?::(\d+))?\}/g, (_, i: string, d?: string) => formatNumber(num(inputs[Number(i)]), d === undefined ? undefined : Number(d)))],
  },
  { type: 'concat', label: 'Join text', category: 'Text', help: 'a followed by b.', inputs: [ANY('a'), ANY('b')], outputs: [S('joined')], run: ({ inputs }) => [text(inputs[0]) + text(inputs[1])] },
  {
    type: 'parse',
    label: 'Number from text',
    category: 'Text',
    help: 'The first number in a line of text (or the one after a label, e.g. "temp=").  Handy for serial lines like "T:23.5 H:40".',
    inputs: [S('text')],
    outputs: [N('number'), B('found')],
    props: [P('after', 'After this label (optional)', '')],
    run: ({ inputs, props, state }) => {
      const line = text(inputs[0]);
      const label = String(props.after ?? '');
      const at = label ? line.indexOf(label) : 0;
      const m = at >= 0 ? /[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/.exec(line.slice(at + label.length)) : null;
      if (m) state.value = Number.parseFloat(m[0]);
      return [(state.value as number) ?? Number.NaN, m !== null];
    },
  },
  // Plants (simulated processes)
  {
    type: 'tank',
    label: 'Water tank',
    category: 'Plants',
    help: 'A tank filled by an inflow (0–100 % valve) and drained through an outlet: level in percent.',
    inputs: [N('inflow %'), N('outflow %')],
    outputs: [N('level %')],
    props: [P('fill', 'Fill rate at 100 % (%/s)', 5), P('drain', 'Drain rate at 100 % (%/s)', 3), P('initial', 'Starting level %', 20)],
    run: ({ inputs, props, state, dt }) => {
      const level = (state.level as number) ?? num(props.initial, 20);
      const next = Math.min(
        100,
        Math.max(
          0,
          level + ((num(props.fill, 5) * Math.min(100, Math.max(0, num(inputs[0]))) - num(props.drain, 3) * Math.min(100, Math.max(0, inputs[1] === undefined ? 50 : num(inputs[1])))) * dt) / 100,
        ),
      );
      state.level = next;
      return [next];
    },
  },
  {
    type: 'thermal',
    label: 'Heated room',
    category: 'Plants',
    help: 'A room warmed by a heater (0–100 % power) and cooled towards the outside temperature.',
    inputs: [N('heater %'), N('outside °C')],
    outputs: [N('temperature °C')],
    props: [P('initial', 'Starting temperature °C', 18), P('gain', 'Heating at full power (°C/s)', 0.5), P('loss', 'Cooling per second per °C', 0.02)],
    run: ({ inputs, props, state, dt }) => {
      const t = (state.t as number) ?? num(props.initial, 18);
      const outside = inputs[1] === undefined ? 10 : num(inputs[1]);
      const next = t + ((num(props.gain, 0.5) * Math.min(100, Math.max(0, num(inputs[0])))) / 100 - num(props.loss, 0.02) * (t - outside)) * dt;
      state.t = next;
      return [next];
    },
  },
  // Input and output
  {
    type: 'serial-read',
    label: 'Serial read',
    category: 'Input and output',
    help: 'Lines from a serial port (an Arduino’s Serial.println, say): the newest line and the first number in it.  Desktop app (or Chrome).',
    inputs: [],
    outputs: [S('line'), N('number'), B('new line')],
    props: [P('port', 'Port', ''), P('baud', 'Baud rate', 9600)],
    run: ({ props, io, state }) => {
      const read = io.serial(String(props.port), num(props.baud, 9600));
      const m = /[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/.exec(read.last);
      if (m) state.value = Number.parseFloat(m[0]);
      return [read.last, (state.value as number) ?? Number.NaN, read.lines.length > 0];
    },
  },
  {
    type: 'serial-write',
    label: 'Serial write',
    category: 'Input and output',
    help: 'Sends its text (with a newline) to a serial port when it changes, or every tick.',
    inputs: [ANY('text')],
    outputs: [],
    props: [P('port', 'Port', ''), P('baud', 'Baud rate', 9600), P('every', 'Every tick (not only on change)', false)],
    run: ({ inputs, props, io, state }) => {
      const value = text(inputs[0]);
      if (inputs[0] !== undefined && (props.every === true || value !== state.last)) io.serialWrite(String(props.port), num(props.baud, 9600), `${value}\n`);
      state.last = value;
      return undefined;
    },
  },
  {
    type: 'microphone',
    label: 'Microphone',
    category: 'Input and output',
    help: 'Sound from the microphone as a frame of samples (a sound-card oscilloscope), with its level.',
    inputs: [],
    outputs: [A('samples'), N('level (RMS)')],
    props: [P('samples', 'Samples per frame', 1024, { min: 32, max: 8192 })],
    run: ({ props, io }) => {
      const frame = [...io.microphone(Math.max(32, Math.min(8192, Math.round(num(props.samples, 1024)))))];
      return [frame, Math.sqrt(mean(frame.map((x) => x * x)))];
    },
  },
  {
    type: 'log',
    label: 'CSV logger',
    category: 'Input and output',
    help: 'Records its inputs with the time, once per tick (or while "record" is true); saved as a CSV file when you stop.',
    inputs: [ANY('a'), ANY('b'), ANY('c'), B('record')],
    outputs: [],
    props: [P('name', 'File name', 'log'), P('columns', 'Column names', 'a, b, c')],
    run: ({ inputs, props, io, time }) => {
      if (inputs[3] !== undefined && !bool(inputs[3])) return undefined;
      const names = String(props.columns)
        .split(',')
        .map((n) => n.trim());
      const used = [0, 1, 2].filter((i) => inputs[i] !== undefined);
      io.log(
        String(props.name || 'log'),
        ['time (s)', ...used.map((i) => names[i] || `column ${i + 1}`)],
        [Number(time.toFixed(3)), ...used.map((i) => (Array.isArray(inputs[i]) ? text(inputs[i]) : (inputs[i] as Value)))],
      );
      return undefined;
    },
  },
  {
    type: 'alarm',
    label: 'Alarm tone',
    category: 'Input and output',
    help: 'Sounds a tone while its input is true.',
    inputs: [B('on')],
    outputs: [],
    props: [P('frequency', 'Pitch (Hz)', 880)],
    run: ({ inputs, props, io, id }) => {
      io.tone(id, bool(inputs[0]), num(props.frequency, 880));
      return undefined;
    },
  },
];

/** mathjs's compile, set by the page once mathjs has loaded (it is large, so it loads only when needed). */
export const FORMULA: { compile?: (source: string) => ((scope: Record<string, number>) => unknown) | null } = {};

export const nodeDef = (type: string): NodeDef | undefined => NODES.find((n) => n.type === type);

/** The default property values of a node type. */
export function defaultProps(def: NodeDef): Record<string, Value> {
  return Object.fromEntries((def.props ?? []).map((p) => [p.key, p.default]));
}

/* -------------------------------------------------------------------- running -- */

/**
 * The order the nodes run in: every node after the nodes that feed it, feedback nodes
 * counting as having no inputs (their inputs are read after the tick).  Throws if wires
 * make a loop that no feedback node breaks.
 */
export function runOrder(diagram: Diagram): string[] {
  const feeds = new Map<string, Set<string>>();
  for (const node of diagram.nodes) feeds.set(node.id, new Set());
  for (const wire of diagram.wires) {
    const target = diagram.nodes.find((n) => n.id === wire.to);
    if (!target || nodeDef(target.type)?.feedback) continue;
    feeds.get(wire.to)?.add(wire.from);
  }
  const order: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, path: string[]) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') {
      const names = [...path.slice(path.indexOf(id)), id].map((n) => diagram.nodes.find((x) => x.id === n)?.label ?? nodeDef(diagram.nodes.find((x) => x.id === n)?.type ?? '')?.label ?? n);
      throw new Error(`These nodes feed each other in a loop: ${names.join(' → ')}. Put a Feedback node in the loop to carry the value to the next tick.`);
    }
    state.set(id, 'visiting');
    for (const from of feeds.get(id) ?? []) visit(from, [...path, id]);
    state.set(id, 'done');
    order.push(id);
  };
  for (const node of diagram.nodes) visit(node.id, []);
  return order;
}

export interface TickResult {
  /** Each output's value, by "node:port". */
  readonly outputs: ReadonlyMap<string, Value>;
  /** What each indicator shows (charts: their history). */
  readonly displays: ReadonlyMap<string, Value | Value[]>;
  /** Nodes that failed this tick, with why. */
  readonly errors: ReadonlyMap<string, string>;
}

/** Runs a diagram tick by tick, keeping each node's state. */
export class Runner {
  private readonly order: string[];
  private readonly states = new Map<string, Record<string, unknown>>();
  private readonly charts = new Map<string, Value[]>();
  private tickCount = 0;
  private elapsed = 0;

  constructor(
    private readonly diagram: Diagram,
    private readonly io: Io = noIo,
  ) {
    this.order = runOrder(diagram);
  }

  /** Runs every node once; `controls` holds the front panel's values by node id. */
  tick(dt: number, controls: ReadonlyMap<string, Value>): TickResult {
    const outputs = new Map<string, Value>();
    const displays = new Map<string, Value | Value[]>();
    const errors = new Map<string, string>();
    const byId = new Map(this.diagram.nodes.map((n) => [n.id, n]));
    const inputsOf = (node: VNode, def: NodeDef) =>
      def.inputs.map((_, port) => {
        const wire = this.diagram.wires.find((w) => w.to === node.id && w.toPort === port);
        return wire ? outputs.get(`${wire.from}:${wire.fromPort}`) : undefined;
      });
    const context = (node: VNode, def: NodeDef, inputs: readonly (Value | undefined)[]): RunContext => {
      let state = this.states.get(node.id);
      if (!state) {
        state = {};
        this.states.set(node.id, state);
      }
      return { inputs, props: { ...defaultProps(def), ...node.props }, state, time: this.elapsed, dt, tick: this.tickCount, control: controls.get(node.id), io: this.io, id: node.id };
    };
    // Feedback nodes first give what they kept, so the nodes they feed can run.
    for (const id of this.order) {
      const node = byId.get(id);
      const def = node && nodeDef(node.type);
      if (!node || !def?.feedback) continue;
      def.run(context(node, def, []))?.forEach((value, port) => {
        outputs.set(`${id}:${port}`, value);
      });
    }
    for (const id of this.order) {
      const node = byId.get(id);
      const def = node && nodeDef(node.type);
      if (!node || !def || def.feedback) continue;
      const inputs = inputsOf(node, def);
      try {
        const result = def.run(context(node, def, inputs));
        result?.forEach((value, port) => {
          outputs.set(`${id}:${port}`, value);
        });
        if (def.panel === 'indicator') {
          if (def.widget === 'chart') {
            const history = this.charts.get(id) ?? [];
            if (inputs[0] !== undefined) history.push(Array.isArray(inputs[0]) ? num(inputs[0]) : (inputs[0] as Value));
            const keep = Math.max(10, num(node.props.history, 200));
            while (history.length > keep) history.shift();
            this.charts.set(id, history);
            displays.set(id, [...history]);
          } else if (def.widget === 'xy') displays.set(id, [arr(inputs[0]), arr(inputs[1])] as unknown as Value[]);
          else if (inputs[0] !== undefined) displays.set(id, inputs[0]);
        }
      } catch (error) {
        errors.set(id, error instanceof Error ? error.message : String(error));
      }
    }
    for (const id of this.order) {
      const node = byId.get(id);
      const def = node && nodeDef(node.type);
      if (node && def?.after) def.after(context(node, def, inputsOf(node, def)));
    }
    this.tickCount += 1;
    this.elapsed += dt;
    return { outputs, displays, errors };
  }
}

/** Whether a wire from an output of one type may go to an input of another. */
export function compatible(from: PortType, to: PortType): boolean {
  if (from === 'any' || to === 'any' || from === to) return true;
  // Numbers and booleans convert into each other; a number may grow into a one-value array.
  if ((from === 'number' && to === 'boolean') || (from === 'boolean' && to === 'number')) return true;
  if (from === 'number' && to === 'array') return true;
  if (to === 'string') return true;
  return false;
}
