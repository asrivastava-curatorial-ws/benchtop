/** Example instruments for the Virtual Instrument Lab. */
import type { Diagram, Value, VNode, Wire } from './engine';

interface Draft {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly label?: string;
  readonly props?: Record<string, Value>;
  readonly panel?: { x: number; y: number };
}

// Laid out on a wide grid, drawn a little closer together so a diagram fits most windows.
const node = (d: Draft): VNode => ({ id: d.id, type: d.type, x: Math.round((d.x * 0.8) / 10) * 10, y: d.y, label: d.label, props: d.props ?? {}, panel: d.panel });
let wireCount = 0;
const wire = (from: string, fromPort: number, to: string, toPort: number): Wire => ({ id: `w${++wireCount}`, from, fromPort, to, toPort });

export interface Example {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly make: () => Diagram;
}

export const EXAMPLES: readonly Example[] = [
  {
    id: 'temperature',
    name: 'Temperature monitor with alarm',
    about: 'A simulated room warmed by a heater you turn up with a knob; the temperature is charted, and an LED and a tone go off above the alarm level.',
    make: () => ({
      version: 1,
      name: 'Temperature monitor',
      rate: 10,
      nodes: [
        node({ id: 'heater', type: 'knob', x: 40, y: 40, label: 'Heater power %', props: { value: 40, min: 0, max: 100 }, panel: { x: 20, y: 20 } }),
        node({ id: 'outside', type: 'numeric-control', x: 40, y: 150, label: 'Outside °C', props: { value: 12, min: -20, max: 45, step: 0.5 }, panel: { x: 20, y: 200 } }),
        node({ id: 'room', type: 'thermal', x: 260, y: 80, label: 'Room', props: { initial: 18, gain: 1.2, loss: 0.03 } }),
        node({ id: 'smooth', type: 'moving-average', x: 480, y: 80, label: 'Smoothed', props: { window: 5 } }),
        node({ id: 'gauge', type: 'gauge', x: 700, y: 20, label: 'Temperature', props: { min: 0, max: 50, unit: '°C' }, panel: { x: 220, y: 20 } }),
        node({ id: 'chart', type: 'chart', x: 700, y: 120, label: 'Temperature over time', props: { history: 300 }, panel: { x: 440, y: 20 } }),
        node({ id: 'limit', type: 'numeric-control', x: 260, y: 250, label: 'Alarm above °C', props: { value: 30, min: 0, max: 50, step: 0.5 }, panel: { x: 20, y: 290 } }),
        node({ id: 'over', type: 'greater', x: 480, y: 230, label: 'Too hot?' }),
        node({ id: 'led', type: 'led', x: 700, y: 230, label: 'Alarm', props: { color: '#f85149' }, panel: { x: 220, y: 230 } }),
        node({ id: 'tone', type: 'alarm', x: 700, y: 320, label: 'Alarm tone', props: { frequency: 880 } }),
        node({ id: 'text', type: 'format', x: 480, y: 330, label: 'Reading', props: { template: 'Room {0:1} °C' } }),
        node({ id: 'show', type: 'string-indicator', x: 700, y: 410, label: 'Status', panel: { x: 220, y: 320 } }),
      ],
      wires: [
        wire('heater', 0, 'room', 0),
        wire('outside', 0, 'room', 1),
        wire('room', 0, 'smooth', 0),
        wire('smooth', 0, 'gauge', 0),
        wire('smooth', 0, 'chart', 0),
        wire('smooth', 0, 'over', 0),
        wire('limit', 0, 'over', 1),
        wire('over', 0, 'led', 0),
        wire('over', 0, 'tone', 0),
        wire('smooth', 0, 'text', 0),
        wire('text', 0, 'show', 0),
      ],
    }),
  },
  {
    id: 'spectrum',
    name: 'Signal generator and spectrum',
    about: 'A waveform with adjustable frequency, amplitude, shape and noise, shown in time and as its FFT spectrum, with the strongest frequency read out.',
    make: () => ({
      version: 1,
      name: 'Signal and spectrum',
      rate: 15,
      nodes: [
        node({ id: 'freq', type: 'knob', x: 40, y: 40, label: 'Frequency Hz', props: { value: 60, min: 1, max: 450, step: 1 }, panel: { x: 20, y: 20 } }),
        node({ id: 'amp', type: 'slider', x: 40, y: 160, label: 'Amplitude', props: { value: 1, min: 0, max: 2, step: 0.05 }, panel: { x: 20, y: 200 } }),
        node({ id: 'wave', type: 'waveform', x: 260, y: 80, label: 'Waveform', props: { shape: 'square', rate: 1000, samples: 512, noise: 0.1 } }),
        node({ id: 'scope', type: 'graph', x: 520, y: 20, label: 'Signal (time)', props: { min: -3, max: 3 }, panel: { x: 220, y: 20 } }),
        node({ id: 'fft', type: 'fft', x: 520, y: 170, label: 'Spectrum', props: { rate: 1000 } }),
        node({ id: 'spec', type: 'graph', x: 760, y: 150, label: 'Spectrum (amplitude)', props: { min: 0, max: '' }, panel: { x: 220, y: 230 } }),
        node({ id: 'peak', type: 'numeric-indicator', x: 760, y: 290, label: 'Strongest frequency', props: { digits: 1, unit: 'Hz' }, panel: { x: 20, y: 300 } }),
        node({ id: 'rms', type: 'rms', x: 520, y: 330, label: 'RMS' }),
        node({ id: 'rmsShow', type: 'numeric-indicator', x: 760, y: 380, label: 'RMS', props: { digits: 3 }, panel: { x: 20, y: 380 } }),
      ],
      wires: [
        wire('freq', 0, 'wave', 0),
        wire('amp', 0, 'wave', 1),
        wire('wave', 0, 'scope', 0),
        wire('wave', 0, 'fft', 0),
        wire('fft', 0, 'spec', 0),
        wire('fft', 1, 'peak', 0),
        wire('wave', 0, 'rms', 0),
        wire('rms', 0, 'rmsShow', 0),
      ],
    }),
  },
  {
    id: 'pid',
    name: 'PID tank level control',
    about: 'A PID controller opens the inflow valve of a draining tank to hold the level you set. The Feedback node carries the level back round the loop to the controller.',
    make: () => ({
      version: 1,
      name: 'PID tank level',
      rate: 20,
      nodes: [
        node({ id: 'sp', type: 'slider', x: 40, y: 40, label: 'Setpoint %', props: { value: 60, min: 0, max: 100 }, panel: { x: 20, y: 20 } }),
        node({ id: 'drain', type: 'knob', x: 40, y: 170, label: 'Outflow valve %', props: { value: 50, min: 0, max: 100 }, panel: { x: 20, y: 110 } }),
        node({ id: 'back', type: 'feedback', x: 480, y: 260, label: 'Level (last tick)', props: { initial: 20 } }),
        node({ id: 'pid', type: 'pid', x: 260, y: 60, label: 'PID', props: { kp: 4, ki: 0.6, kd: 0.2, min: 0, max: 100 } }),
        node({ id: 'tank', type: 'tank', x: 480, y: 120, label: 'Tank', props: { fill: 8, drain: 4, initial: 20 } }),
        node({ id: 'meter', type: 'meter', x: 720, y: 30, label: 'Level', props: { min: 0, max: 100, unit: '%' }, panel: { x: 220, y: 20 } }),
        node({ id: 'chart', type: 'chart', x: 720, y: 160, label: 'Level over time', props: { history: 400, min: 0, max: 100 }, panel: { x: 340, y: 20 } }),
        node({ id: 'valve', type: 'numeric-indicator', x: 480, y: 360, label: 'Inflow valve', props: { digits: 1, unit: '%' }, panel: { x: 20, y: 290 } }),
        node({ id: 'err', type: 'numeric-indicator', x: 480, y: 440, label: 'Error', props: { digits: 2, unit: '%' }, panel: { x: 20, y: 370 } }),
      ],
      wires: [
        wire('sp', 0, 'pid', 0),
        wire('back', 0, 'pid', 1),
        wire('pid', 0, 'tank', 0),
        wire('drain', 0, 'tank', 1),
        wire('tank', 0, 'back', 0),
        wire('tank', 0, 'meter', 0),
        wire('tank', 0, 'chart', 0),
        wire('pid', 0, 'valve', 0),
        wire('pid', 1, 'err', 0),
      ],
    }),
  },
  {
    id: 'serial',
    name: 'Arduino serial logger',
    about: 'Reads lines such as "temp=23.5" from a serial port, smooths the number, charts it and records it to a CSV file while the Record switch is on. Choose your port in the Serial read node.',
    make: () => ({
      version: 1,
      name: 'Serial logger',
      rate: 10,
      nodes: [
        node({ id: 'serial', type: 'serial-read', x: 40, y: 60, label: 'Serial read', props: { port: '', baud: 9600 } }),
        node({ id: 'parse', type: 'parse', x: 260, y: 60, label: 'Number from line', props: { after: '' } }),
        node({ id: 'avg', type: 'moving-average', x: 480, y: 60, label: 'Smoothed', props: { window: 10 } }),
        node({ id: 'line', type: 'string-indicator', x: 260, y: 200, label: 'Last line', panel: { x: 20, y: 20 } }),
        node({ id: 'value', type: 'numeric-indicator', x: 700, y: 40, label: 'Value', props: { digits: 2 }, panel: { x: 20, y: 100 } }),
        node({ id: 'chart', type: 'chart', x: 700, y: 140, label: 'Readings', props: { history: 500 }, panel: { x: 220, y: 20 } }),
        node({ id: 'rec', type: 'toggle', x: 480, y: 220, label: 'Record', props: { value: false }, panel: { x: 20, y: 190 } }),
        node({ id: 'log', type: 'log', x: 700, y: 280, label: 'CSV logger', props: { name: 'serial-log', columns: 'raw, smoothed' } }),
        node({ id: 'recLed', type: 'led', x: 700, y: 380, label: 'Recording', props: { color: '#f85149' }, panel: { x: 20, y: 260 } }),
      ],
      wires: [
        wire('serial', 0, 'parse', 0),
        wire('serial', 0, 'line', 0),
        wire('parse', 0, 'avg', 0),
        wire('avg', 0, 'value', 0),
        wire('avg', 0, 'chart', 0),
        wire('parse', 0, 'log', 0),
        wire('avg', 0, 'log', 1),
        wire('rec', 0, 'log', 3),
        wire('rec', 0, 'recLed', 0),
      ],
    }),
  },
];
