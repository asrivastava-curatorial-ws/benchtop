/** A short tune made only of notes, to have something to turn knobs on. */
import { fxDefaults } from './fx';
import { type FxSlot, type FxValues, type Note, newId, newProject, newTrack, noteClip, type Project } from './model';
import { instrumentDefaults, instrumentInfo } from './synth';

const slot = (fx: string, values: FxValues = {}): FxSlot => ({ id: newId(), fx, on: true, values: { ...fxDefaults(fx), ...values } });
const voice = (kind: string, preset: string) => ({ kind, values: { ...instrumentDefaults(kind), ...(instrumentInfo(kind)?.presets.find((p) => p.name === preset)?.values ?? {}) } });

export function example(): Project {
  const p = newProject('An example');
  p.tempo = 92;
  const echo = newTrack('bus', 'Room', { colour: '#a3b13a', height: 60, gain: -4, fx: [slot('reverb', { mix: 100 })] });
  const steps = (pitch: number, row: string, force = 0.8): Note[] =>
    [...row].flatMap((c, i) => (c === '.' ? [] : [{ at: i / 4, length: 0.25, pitch, force: c === 'X' ? 1 : c === 'o' ? force * 0.6 : force }]));
  const drums = newTrack('notes', 'Drums', {
    colour: '#e5534b',
    height: 76,
    gain: -3,
    instrument: voice('drums', 'Drum kit'),
    sends: [{ to: echo.id, gain: -20 }],
    fx: [slot('compressor', { threshold: -20, ratio: 3 })],
    clips: [noteClip(8, 24, [...steps(36, 'X..x..x...x.x...'), ...steps(38, '....X..o.o..X...'), ...steps(42, 'x.xox.xox.xox.xx', 0.55)], { name: 'Beat', loop: 4 })],
  });
  const roots = [45, 41, 48, 43];
  const bass = newTrack('notes', 'Bass', {
    colour: '#d29922',
    height: 76,
    gain: -5,
    instrument: voice('analog', 'Bass'),
    clips: [
      noteClip(
        8,
        24,
        roots.flatMap((r, i) => [0, 1.5, 2, 3.5].map((b, k) => ({ at: i * 4 + b, length: k % 2 ? 0.45 : 1.2, pitch: r - 12 + (k === 3 ? 7 : 0), force: k ? 0.7 : 0.95 }))),
        { name: 'Bass', loop: 16 },
      ),
    ],
  });
  const CHORDS = [
    [57, 60, 64, 67],
    [53, 57, 60, 64],
    [55, 60, 64, 67],
    [55, 59, 62, 65],
  ];
  const keys = newTrack('notes', 'Electric piano', {
    colour: '#4c8df6',
    height: 84,
    gain: -6,
    pan: -0.2,
    instrument: voice('fm', 'Electric piano'),
    sends: [{ to: echo.id, gain: -12 }],
    fx: [slot('chorus', {})],
    clips: [
      noteClip(
        0,
        32,
        CHORDS.flatMap((c, i) => [0, 2.5].flatMap((b, k) => c.map((pitch, j) => ({ at: i * 4 + b + j * 0.012, length: k ? 1.4 : 2.3, pitch, force: 0.62 - k * 0.1 })))),
        { name: 'Chords', loop: 16 },
      ),
    ],
  });
  const LINE: readonly (readonly [number, number, number])[] = [
    [0, 1, 76],
    [1, 0.5, 74],
    [1.5, 1.5, 72],
    [3.5, 0.5, 69],
    [4, 1.5, 72],
    [5.5, 0.5, 74],
    [6, 2, 69],
    [8, 1, 67],
    [9, 0.5, 69],
    [9.5, 1, 72],
    [10.5, 1.5, 76],
    [12, 1, 74],
    [13, 1, 71],
    [14, 2, 67],
  ];
  const lead = newTrack('notes', 'Plucked line', {
    colour: '#986ee2',
    height: 84,
    gain: -4,
    pan: 0.25,
    instrument: voice('strings', 'Nylon guitar'),
    sends: [{ to: echo.id, gain: -9 }],
    fx: [slot('delay', { mix: 22 })],
    clips: [
      noteClip(
        16,
        16,
        LINE.map(([at, length, pitch]) => ({ at, length, pitch, force: 0.8 })),
        { name: 'Line' },
      ),
    ],
  });
  p.tracks = [drums, bass, keys, lead, echo];
  p.master = { gain: 0, fx: [slot('limiter', { drive: 3, ceiling: -1 })] };
  return p;
}
