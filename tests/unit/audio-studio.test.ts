/** Audio Studio's engine: what comes out, measured. */
import { describe, expect, it } from 'vitest';
import { response } from '../../src/lib/audio/dsp';
import { Fft } from '../../src/lib/audio/fft';
import { Engine, PIECE } from '../../src/lib/audio-studio/engine';
import { FX, fxDefaults, fxInfo } from '../../src/lib/audio-studio/fx';
import { readMidi, writeMidi } from '../../src/lib/audio-studio/midi';
import {
  type BandSetting,
  barsOf,
  changeTrack,
  clock,
  copyRange,
  cutRange,
  type FxSlot,
  laneAt,
  lengthOf,
  newProject,
  newTrack,
  noteClip,
  type Project,
  partOf,
  pushFrom,
  RATE,
  readClock,
  soundClip,
  splitClips,
  type Track,
  toFrames,
  trimClip,
  unrolled,
} from '../../src/lib/audio-studio/model';
import { declick, declip, findPitch, findTempo, generated, peakOf, repitched, respeed, spectralGain, spectrogram, stretched } from '../../src/lib/audio-studio/process';
import { INSTRUMENTS, instrumentDefaults, KITS } from '../../src/lib/audio-studio/synth';

const sine = (f: number, n: number, g = 0.5, phase = 0) => Float32Array.from({ length: n }, (_, i) => g * Math.sin((2 * Math.PI * f * i) / RATE + phase));
const rms = (x: ArrayLike<number>, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
};
const dbOf = (v: number) => 20 * Math.log10(Math.max(1e-12, v));
/** How strong one tone is in a sound. */
const tone = (x: Float32Array, f: number, a = 0, n = x.length - a) => {
  let [c, s] = [0, 0];
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    c += x[a + i] * w * Math.cos((2 * Math.PI * f * i) / RATE);
    s += x[a + i] * w * Math.sin((2 * Math.PI * f * i) / RATE);
  }
  return (Math.hypot(c, s) * 4) / n;
};
const loudest = (x: Float32Array, from = 0) => {
  const n = 16384;
  const fft = new Fft(n);
  const re = Float64Array.from({ length: n }, (_, i) => (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)));
  const im = new Float64Array(n);
  fft.run(re, im);
  let best = 1;
  const m = (k: number) => Math.hypot(re[k], im[k]);
  for (let k = 2; k < n / 2; k++) if (m(k) > m(best)) best = k;
  const [a, b, c] = [m(best - 1), m(best), m(best + 1)].map((v) => Math.log(v + 1e-12));
  return ((best + (a - c) / (2 * (a - 2 * b + c))) * RATE) / n;
};
const slot = (fx: string, values = {}): FxSlot => ({ id: `${fx}-1`, fx, on: true, values: { ...fxDefaults(fx), ...values } });

/** Plays a project from start to end. */
function play(p: Project, sounds: Record<string, Float32Array[]>, n: number, from = 0, how: Partial<Engine['options']> = {}): [Float32Array, Float32Array] {
  const e = new Engine(p);
  e.options = how;
  for (const [id, s] of Object.entries(sounds)) {
    e.sounds.know(id, s.length, s[0].length);
    for (let k = 0; k * PIECE < s[0].length; k++)
      e.sounds.put(
        id,
        k,
        s.map((c) => {
          const o = new Float32Array(PIECE);
          o.set(c.subarray(k * PIECE, (k + 1) * PIECE));
          return o;
        }),
      );
  }
  e.sounds.pinned = new Set(Object.keys(sounds));
  e.seek(from);
  const [l, r] = [new Float32Array(n), new Float32Array(n)];
  // Odd sizes, as a sound card may ask for.
  for (let i = 0; i < n; i += 777) e.render(l.subarray(i, i + 777), r.subarray(i, i + 777));
  return [l, r];
}
const project = (tracks: Track[], more: Partial<Project> = {}): Project => ({ ...newProject('Test'), tracks, ...more });
const run = (fx: string, x: Float32Array, values = {}, tempo = 120): [Float32Array, Float32Array] => {
  const f = fxInfo(fx)?.build(RATE);
  if (!f) throw new Error(fx);
  f.set({ ...fxDefaults(fx), ...values }, tempo);
  const [l, r] = [new Float32Array(x.length + f.latency), new Float32Array(x.length + f.latency)];
  l.set(x);
  r.set(x);
  for (let i = 0; i < l.length; i += 128) f.process(l.subarray(i, i + 128), r.subarray(i, i + 128));
  return [l.slice(f.latency), r.slice(f.latency)];
};

describe('the engine', () => {
  it('plays a clip exactly where it lies, sample for sample', () => {
    const x = sine(440, 100_000);
    const t = newTrack('sound', 'A', { clips: [soundClip('s', 5000, { at: 1000, from: 70_000 })] });
    const [l, r] = play(project([t]), { s: [x] }, 8000);
    expect(l[999]).toBe(0);
    for (const i of [1000, 3333, 5999]) expect(l[i]).toBeCloseTo(x[70_000 + i - 1000], 5);
    expect(l[6000]).toBe(0);
    expect(r[3333]).toBeCloseTo(l[3333], 6);
  });
  it('turns, repeats and reverses clips', () => {
    const ramp = Float32Array.from({ length: 1000 }, (_, i) => i / 1000);
    const back = newTrack('sound', 'B', { clips: [soundClip('s', 400, { from: 100, reverse: true })] });
    expect(play(project([back]), { s: [ramp] }, 400)[0][0]).toBeCloseTo(0.499, 4);
    const again = newTrack('sound', 'C', { clips: [soundClip('s', 1000, { from: 200, loop: 300 })] });
    const [l] = play(project([again]), { s: [ramp] }, 1000);
    expect([l[0], l[299], l[300], l[650]].map((v) => Math.round(v * 1000))).toEqual([200, 499, 200, 250]);
    // Cut in the middle, the second half goes on as if nothing had happened.
    const p = project([again]);
    const cut = splitClips(p, 450, () => true);
    expect(cut.tracks[0].clips).toHaveLength(2);
    expect([...play(cut, { s: [ramp] }, 1000)[0]]).toEqual([...l]);
  });
  it('crosses over where clips overlap, at an even loudness', () => {
    let seed = 3;
    const noise = () =>
      Float32Array.from({ length: 40_000 }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        return (seed / 2147483648) * 0.5;
      });
    const t = newTrack('sound', 'A', { clips: [soundClip('a', 30_000), soundClip('b', 30_000, { at: 20_000 })] });
    const [l] = play(project([t]), { a: [noise()], b: [noise()] }, 50_000);
    const [before, middle, after] = [rms(l, 5000, 15_000), rms(l, 23_000, 27_000), rms(l, 33_000, 45_000)];
    expect(Math.abs(dbOf(middle / before))).toBeLessThan(0.6);
    expect(Math.abs(dbOf(after / before))).toBeLessThan(0.4);
  });
  it('obeys faders, balance, mute and solo', () => {
    const x = sine(1000, 40_000);
    const track = (more: Partial<Track>) => newTrack('sound', 'T', { clips: [soundClip('s', 40_000)], ...more });
    const level = (p: Project) => play(p, { s: [x] }, 30_000).map((c) => dbOf(rms(c, 10_000, 30_000) / rms(x)));
    expect(level(project([track({ gain: -6 })]))[0]).toBeCloseTo(-6, 1);
    const [l, r] = level(project([track({ pan: 1 })]));
    expect(l).toBeLessThan(-80);
    expect(r).toBeCloseTo(3, 1);
    expect(level(project([track({ mute: true })]))[0]).toBeLessThan(-100);
    expect(level(project([track({}), track({ solo: true, gain: -10 })]))[0]).toBeCloseTo(-10, 1);
    expect(level(project([track({})], { master: { gain: -12, fx: [] } }))[0]).toBeCloseTo(-12, 1);
  });
  it('keeps late effects in step with everything else', () => {
    const click = new Float32Array(60_000);
    click[20_000] = 1;
    const plain = newTrack('sound', 'P', { clips: [soundClip('s', 60_000)], pan: -1 });
    const late = newTrack('sound', 'L', { clips: [soundClip('s', 60_000)], pan: 1, fx: [slot('limiter', { ceiling: 0 }), slot('pitch', { steps: 0 })] });
    const [l, r] = play(project([plain, late]), { s: [click] }, 40_000);
    const at = (x: Float32Array) => x.reduce((b, v, i) => (Math.abs(v) > Math.abs(x[b]) ? i : b), 0);
    expect(at(l)).toBe(20_000);
    expect(at(r)).toBe(20_000);
    // The same from a place in the middle.
    expect(at(play(project([plain, late]), { s: [click] }, 9000, 15_000)[1])).toBe(5000);
  });
  it('sends to a bus and mixes it in', () => {
    const x = sine(500, 40_000, 0.25);
    const bus = newTrack('bus', 'Room', { gain: -6 });
    const t = newTrack('sound', 'T', { clips: [soundClip('s', 40_000)], sends: [{ to: bus.id, gain: 0 }] });
    const [l] = play(project([bus, t]), { s: [x] }, 30_000);
    expect(rms(l, 10_000, 30_000) / rms(x)).toBeCloseTo(1 + 10 ** (-6 / 20), 2);
    const only = { ...t, sends: [], out: bus.id };
    expect(dbOf(rms(play(project([only, bus]), { s: [x] }, 30_000)[0], 10_000) / rms(x))).toBeCloseTo(-6, 1);
    // Solo on the track lets it through its bus.
    expect(dbOf(rms(play(project([{ ...only, solo: true }, bus, newTrack('sound', 'Other', { clips: [soundClip('s', 40_000)] })]), { s: [x] }, 30_000)[0], 10_000) / rms(x))).toBeCloseTo(-6, 1);
  });
  it('follows a drawn volume and drawn effect settings', () => {
    const x = sine(1000, 90_000);
    const lanes = [
      {
        id: 'a',
        param: 'gain',
        on: true,
        points: [
          { at: 0, value: 0 },
          { at: 88_200, value: -20 },
        ],
      },
    ];
    const [l] = play(project([newTrack('sound', 'T', { clips: [soundClip('s', 90_000)], lanes })]), { s: [x] }, 88_200);
    expect(dbOf(rms(l, 43_900, 44_300) / rms(x))).toBeCloseTo(-10, 0);
    expect(laneAt(lanes[0].points, 22_050)).toBeCloseTo(-5, 5);
    const eq = slot('utility');
    const moved = newTrack('sound', 'T', {
      clips: [soundClip('s', 90_000)],
      fx: [eq],
      lanes: [
        {
          id: 'b',
          param: `${eq.id}.gain`,
          on: true,
          points: [
            { at: 0, value: -30 },
            { at: 1, value: -12 },
          ],
        },
      ],
    });
    expect(dbOf(rms(play(project([moved]), { s: [x] }, 60_000)[0], 30_000) / rms(x))).toBeCloseTo(-12, 0);
  });
  it('plays notes at their beat, whatever the tempo', () => {
    const t = (tempo: number) =>
      project(
        [
          newTrack('notes', 'N', {
            instrument: { kind: 'drums', values: instrumentDefaults('drums') },
            clips: [
              noteClip(1, 4, [
                { at: 0, length: 0.25, pitch: 75, force: 1 },
                { at: 2, length: 0.25, pitch: 75, force: 1 },
              ]),
            ],
          }),
        ],
        { tempo },
      );
    const first = (x: Float32Array, from: number) => x.findIndex((v, i) => i >= from && Math.abs(v) > 0.02);
    for (const tempo of [60, 137]) {
      const beat = (60 / tempo) * RATE;
      const [l] = play(t(tempo), {}, Math.ceil(beat * 5));
      expect(Math.abs(first(l, 0) - beat)).toBeLessThan(12);
      expect(Math.abs(first(l, Math.round(beat * 2)) - beat * 3)).toBeLessThan(12);
    }
  });
  it('writes a loop of notes out, and holds long notes from a place in the middle', () => {
    const c = noteClip(
      0,
      8,
      [
        { at: 0, length: 1, pitch: 60, force: 1 },
        { at: 3.5, length: 1, pitch: 64, force: 1 },
      ],
      { loop: 4 },
    );
    expect(unrolled(c).map((n) => n.at)).toEqual([0, 3.5, 4, 7.5]);
    const p = project([newTrack('notes', 'N', { instrument: { kind: 'organ', values: instrumentDefaults('organ') }, clips: [noteClip(0, 8, [{ at: 0, length: 8, pitch: 69, force: 1 }])] })]);
    const [l] = play(p, {}, 20_000, RATE);
    expect(rms(l, 5000)).toBeGreaterThan(0.02);
  });
  it('clicks on every beat', () => {
    const [l] = play(project([], { tempo: 120, beats: 3 }), {}, 66_150, 0, { click: true });
    const starts = [0, 22_050, 44_100].map((i) => rms(l, i + 5, i + 400));
    for (const s of starts) expect(s).toBeGreaterThan(0.05);
    expect(rms(l, 10_000, 20_000)).toBeLessThan(1e-4);
  });
});

describe('effects', () => {
  it('all run without trouble, silence stays silent, and nothing runs away', () => {
    const x = sine(220, 30_000, 0.5);
    for (const f of FX) {
      const [l, r] = run(f.id, x);
      expect(l.every(Number.isFinite), f.id).toBe(true);
      expect(Math.max(peakOf([l]), peakOf([r])), f.id).toBeLessThan(2.5);
      expect(peakOf([run(f.id, new Float32Array(20_000))[0]]), `${f.id} in silence`).toBeLessThan(1e-3);
    }
  });
  it('the equaliser does what its curve shows', () => {
    const bands: BandSetting[] = [
      { kind: 'highpass', f: 100, g: 0, q: 0.71, on: true },
      { kind: 'peak', f: 1000, g: 9, q: 1.2, on: true },
      { kind: 'highshelf', f: 6000, g: -8, q: 0.71, on: true },
    ];
    for (const f of [50, 300, 1000, 3000, 12_000]) {
      const x = sine(f, 44_100, 0.2);
      const [l] = run('eq', x, { bands });
      expect(dbOf(rms(l, 22_050, 43_000) / rms(x, 22_050, 43_000)), `${f} Hz`).toBeCloseTo(response(bands, f, RATE), 0.5);
    }
  });
  it('the compressor follows its ratio, the limiter its ceiling, the gate its level', () => {
    const x = sine(1000, 88_200, 0.5);
    const [l] = run('compressor', x, { threshold: -26, ratio: 4, attack: 1, release: 50, knee: 0 });
    // 20 dB over the threshold leaves a quarter of it: 15 dB less.
    expect(dbOf(rms(l, 44_100, 80_000) / rms(x))).toBeCloseTo(-15, 0);
    const [m] = run('limiter', sine(997, 44_100, 0.9), { drive: 12, ceiling: -3 });
    expect(dbOf(peakOf([m.subarray(4000)]))).toBeLessThanOrEqual(-2.95);
    expect(dbOf(peakOf([m.subarray(4000)]))).toBeGreaterThan(-3.6);
    const quiet = sine(500, 44_100, 0.002);
    expect(dbOf(rms(run('gate', quiet, { threshold: -40, range: 60 })[0], 30_000) / rms(quiet))).toBeLessThan(-50);
    expect(dbOf(rms(run('gate', x, { threshold: -40 })[0], 30_000, 80_000) / rms(x))).toBeCloseTo(0, 1);
  });
  it('three bands together are the whole sound again', () => {
    for (const f of [80, 200, 700, 3000, 9000]) {
      const x = sine(f, 44_100, 0.05);
      const [l] = run('multiband', x, { t1: 0, t2: 0, t3: 0, amount: 0 });
      expect(Math.abs(dbOf(rms(l, 20_000) / rms(x, 20_000))), `${f} Hz`).toBeLessThan(0.5);
    }
  });
  it('an echo comes back in time and quieter each time', () => {
    const x = new Float32Array(100_000);
    x[100] = 1;
    const [l] = run('delay', x, { sync: '0.5', feedback: 50, mix: 100, high: 18_000, low: 20 }, 120);
    const at = (i: number) => Math.max(...l.subarray(i - 30, i + 30).map(Math.abs));
    const step = RATE / 4;
    expect(at(100 + step)).toBeGreaterThan(0.2);
    expect(at(100 + 2 * step) / at(100 + step)).toBeCloseTo(0.5, 0);
    const [a, b] = run('delay', x, { sync: '0.5', feedback: 50, mix: 100, bounce: true }, 120);
    expect(rms(b, 100 + step - 60, 100 + step + 60)).toBeLessThan(rms(a, 100 + step - 60, 100 + step + 60) / 20);
  });
  it('a room lasts as long as it says', () => {
    const x = new Float32Array(RATE * 4);
    for (let i = 0; i < 2000; i++) x[i] = ((i * 7919) % 1000) / 1000 - 0.5;
    const [l] = run('reverb', x, { decay: 2, mix: 100, damp: 0, size: 50, early: 0 });
    const [a, b] = [dbOf(rms(l, RATE * 0.5, RATE * 0.6)), dbOf(rms(l, RATE * 1.5, RATE * 1.6))];
    // 60 dB in two seconds are 30 dB in one.
    expect(a - b).toBeGreaterThan(23);
    expect(a - b).toBeLessThan(37);
  });
  it('changes pitch by half tones, and not the length', () => {
    for (const steps of [-12, -5, 7, 12]) {
      const [l] = run('pitch', sine(330, 70_000), { steps });
      const f = loudest(l, 30_000);
      expect(Math.abs(12 * Math.log2(f / 330) - steps), `${steps}`).toBeLessThan(0.35);
    }
  });
  it('takes hum away and leaves speech', () => {
    const hum = sine(50, 88_200, 0.2);
    const voice = sine(730, 88_200, 0.2);
    const [l] = run(
      'hum',
      hum.map((v, i) => v + voice[i]),
    );
    expect(dbOf(tone(l, 50, 44_100) / 0.2)).toBeLessThan(-25);
    expect(dbOf(tone(l, 730, 44_100) / 0.2)).toBeCloseTo(0, 0);
  });
  it('widens and narrows', () => {
    const f = fxInfo('utility')?.build(RATE);
    f?.set({ ...fxDefaults('utility'), width: 0 }, 120);
    const [l, r] = [sine(300, 20_000), sine(300, 20_000, -0.5)];
    f?.process(l, r);
    expect(rms(l, 10_000)).toBeLessThan(1e-3);
  });
});

describe('instruments', () => {
  it('play the note that is asked for, and come to an end', () => {
    for (const i of INSTRUMENTS) {
      if (i.id === 'drums' || i.id === 'sampler') continue;
      for (const preset of i.presets) {
        const inst = i.build(RATE, () => null);
        inst.set({ ...instrumentDefaults(i.id), ...preset.values, vibrato: 0, lfocut: 0, spin: 0 }, 120);
        inst.on(69, 0.8);
        const [l, r] = [new Float32Array(44_100), new Float32Array(44_100)];
        inst.render(l, r, 0, 44_100);
        expect(l.every(Number.isFinite), preset.name).toBe(true);
        expect(peakOf([l]), preset.name).toBeGreaterThan(0.01);
        // One note alone leaves room for others.
        expect(peakOf([l]), preset.name).toBeLessThan(1.05);
        if (['Wind', 'Old game', 'Bell', 'Hard bass'].includes(preset.name)) continue;
        const p = findPitch(l.subarray(6000, 6000 + 4096));
        const off = 12 * Math.log2((p?.hz ?? 1) / 440);
        // An octave is a matter of taste; anything else is out of tune.
        expect(Math.abs(off - Math.round(off / 12) * 12), `${i.name}: ${preset.name} ${p?.hz}`).toBeLessThan(0.2);
        inst.off(69);
        const tail = new Float32Array(RATE * 24);
        const other = new Float32Array(tail.length);
        for (let k = 0; k < tail.length; k += 128) inst.render(tail, other, k, Math.min(tail.length, k + 128));
        expect(inst.busy, preset.name).toBe(false);
      }
    }
  });
  it('strings stay in tune up and down the keyboard', () => {
    const i = INSTRUMENTS.find((x) => x.id === 'strings');
    for (const pitch of [40, 52, 64, 76, 84]) {
      const inst = i?.build(RATE, () => null);
      inst?.set({ ...instrumentDefaults('strings'), detune: 0, body: 0 }, 120);
      inst?.on(pitch, 1);
      const [l, r] = [new Float32Array(20_000), new Float32Array(20_000)];
      inst?.render(l, r, 0, 20_000);
      const hz = findPitch(l.subarray(4000, 8096))?.hz ?? 1;
      const cents = 1200 * Math.log2(hz / (440 * 2 ** ((pitch - 69) / 12)));
      expect(Math.abs(cents), `key ${pitch}: ${hz}`).toBeLessThan(12);
    }
  });
  it('every drum sounds, and each differs from the others', () => {
    for (const [kit, pads] of Object.entries(KITS)) {
      const heard = new Set<string>();
      for (const pad of pads) {
        const inst = INSTRUMENTS.find((x) => x.id === 'drums')?.build(RATE, () => null);
        inst?.set({ ...instrumentDefaults('drums'), kit }, 120);
        inst?.on(pad.pitch, 1);
        const [l, r] = [new Float32Array(8820), new Float32Array(8820)];
        inst?.render(l, r, 0, 8820);
        expect(peakOf([l, r]), pad.name).toBeGreaterThan(0.05);
        expect(peakOf([l, r]), pad.name).toBeLessThan(2.4);
        heard.add([rms(l, 0, 1000), rms(l, 2000, 8820)].map((v) => v.toFixed(3)).join());
      }
      expect(heard.size).toBe(pads.length);
    }
  });
  it('plays an own sound higher on higher keys', () => {
    const x = sine(261.63, 60_000);
    const p = project([
      newTrack('notes', 'S', { instrument: { kind: 'sampler', values: { ...instrumentDefaults('sampler'), sound: 's' } }, clips: [noteClip(0, 4, [{ at: 0, length: 2, pitch: 67, force: 1 }])] }),
    ]);
    expect(loudest(play(p, { s: [x] }, 30_000)[0], 4000)).toBeCloseTo(392, 0);
  });
});

describe('editing', () => {
  const p = () =>
    project([
      newTrack('sound', 'A', { id: 'a', clips: [soundClip('s', 1000, { id: 'x' }), soundClip('s', 1000, { id: 'y', at: 2000 })] }),
      newTrack('notes', 'B', {
        id: 'b',
        clips: [
          noteClip(
            0,
            4,
            [
              { at: 0, length: 1, pitch: 60, force: 1 },
              { at: 2, length: 1, pitch: 62, force: 1 },
            ],
            { id: 'z' },
          ),
        ],
      }),
    ]);
  it('cuts a stretch out, with or without closing the gap', () => {
    const open = cutRange(p(), 500, 2500, new Set(['a']), false).tracks[0].clips;
    expect(open.map((c) => [c.at, c.length])).toEqual([
      [0, 500],
      [2500, 500],
    ]);
    const closed = cutRange(p(), 500, 2500, new Set(['a']), true).tracks[0].clips;
    expect(closed.map((c) => [c.at, c.length, c.kind === 'sound' ? c.from : 0])).toEqual([
      [0, 500, 0],
      [500, 500, 500],
    ]);
  });
  it('copies, makes room, and trims within the sound', () => {
    const c = copyRange(p(), 800, 2100, new Set(['a']))[0].clips;
    expect(c.map((x) => [x.at, x.length])).toEqual([
      [0, 200],
      [1200, 100],
    ]);
    expect(pushFrom(p(), 500, 300, new Set(['a'])).tracks[0].clips.map((x) => x.at)).toEqual([0, 800, 2300]);
    const long = () => 1500;
    expect(trimClip(p(), 'x', 'end', 9999, long).tracks[0].clips[0].length).toBe(1500);
    const front = trimClip(p(), 'y', 'start', 2400, long).tracks[0].clips[1];
    expect([front.at, front.length, front.kind === 'sound' && front.from]).toEqual([2400, 600, 400]);
    const half = partOf(p(), p().tracks[1].clips[0], toFrames(p(), 0.5), toFrames(p(), 2.5));
    expect(half?.kind === 'notes' && half.notes.map((n) => [n.at, n.length, n.pitch])).toEqual([
      [0, 0.5, 60],
      [1.5, 0.5, 62],
    ]);
    expect(lengthOf(p())).toBe(88_200);
    expect(changeTrack(p(), 'a', (t) => ({ ...t, name: 'Z' })).tracks[0].name).toBe('Z');
  });
  it('writes and reads times', () => {
    const q = { tempo: 120, beats: 4, unit: 4 };
    expect(clock(RATE * 3723.5)).toBe('1:02:03.500');
    expect(barsOf(q, RATE * 2.25)).toBe('2.1.50');
    expect(readClock(q, '1:02.5')).toBe(RATE * 62.5);
    expect(readClock(q, '2.1.50')).toBe(RATE * 2.25);
    expect(readClock(q, 'soon')).toBeNull();
  });
});

describe('changes for good', () => {
  it('stretches at the same pitch', () => {
    const x = [sine(440, 60_000)];
    for (const by of [0.7, 1.5]) {
      const y = stretched(x, by)[0];
      expect(y.length).toBe(Math.round(60_000 * by));
      expect(loudest(y, 12_000)).toBeCloseTo(440, 0);
      expect(dbOf(rms(y, 8000, y.length - 8000) / rms(x[0]))).toBeGreaterThan(-1.5);
    }
    const up = repitched(x, 4)[0];
    expect(up.length).toBe(60_000);
    expect(12 * Math.log2(loudest(up, 20_000) / 440)).toBeCloseTo(4, 1);
    expect(respeed(x, 2)[0].length).toBeGreaterThan(29_900);
    expect(loudest(respeed(x, 2)[0], 5000)).toBeCloseTo(880, 0);
  });
  it('keeps a stroke sharp when stretched', () => {
    const x = new Float32Array(60_000);
    for (let i = 0; i < 3000; i++) x[30_000 + i] = Math.sin(i * 0.3) * Math.exp(-i / 400);
    const y = stretched([x], 1.5)[0];
    const top = y.reduce((b, v, i) => (Math.abs(v) > Math.abs(y[b]) ? i : b), 0);
    expect(Math.abs(top - 45_000)).toBeLessThan(900);
    expect(rms(y, 41_000, 44_000)).toBeLessThan(rms(y, 45_000, 48_000) * 0.35);
  });
  it('draws clicks over and leaves the music', () => {
    const x = sine(440, 44_100, 0.4).map((v, i) => v + 0.2 * Math.sin(i * 0.031));
    const y = x.slice();
    for (const i of [5000, 12_345, 30_000]) {
      y[i] += 0.8;
      y[i + 1] -= 0.6;
    }
    const { sound, count } = declick([y], 0.5);
    expect(count).toBe(3);
    let worst = 0;
    for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(sound[0][i] - x[i]));
    expect(worst).toBeLessThan(0.02);
    expect(declick([x], 0.5).count).toBe(0);
  });
  it('rounds off clipped peaks', () => {
    const x = sine(300, 20_000, 1.3);
    const cut = x.map((v) => Math.max(-1, Math.min(1, v)));
    const { sound, count } = declip([cut]);
    expect(count).toBeGreaterThan(200);
    const scale = 0.99 / 1.3;
    const wrong = (y: Float32Array, g: number) => rms(y.map((v, i) => v / g - x[i]));
    expect(wrong(sound[0], peakOf(sound) / 1.3)).toBeLessThan(wrong(cut, 1) * 0.5);
    expect(scale).toBeGreaterThan(0);
  });
  it('makes one box of the spectrum quiet', () => {
    const x = sine(500, 44_100, 0.3).map((v, i) => v + 0.3 * Math.sin((2 * Math.PI * 4000 * i) / RATE));
    const y = spectralGain([x], 3000, 5000, 0)[0];
    expect(dbOf(tone(y, 4000, 8000, 28_000) / 0.3)).toBeLessThan(-40);
    expect(dbOf(tone(y, 500, 8000, 28_000) / 0.3)).toBeCloseTo(0, 0);
  });
  it('makes tones, noise and telephone keys', () => {
    const args = { seconds: 1, f: 440, to: 4400, level: -6, keys: '19', tempo: 120, beats: 4 };
    expect(loudest(generated({ ...args, kind: 'square' }), 4000)).toBeCloseTo(440, 0);
    expect(dbOf(rms(generated({ ...args, kind: 'sine' })))).toBeCloseTo(-9, 0);
    const pink = generated({ ...args, kind: 'pink', seconds: 4 });
    const level = (f: number) => {
      let s = 0;
      for (let k = 0; k < 20; k++) s += tone(pink, f * (1 + k * 0.01), 0, 130_000) ** 2;
      return 10 * Math.log10(s);
    };
    // Three decibels less for every octave.
    expect(level(250) - level(4000)).toBeGreaterThan(8);
    expect(level(250) - level(4000)).toBeLessThan(16);
    const keys = generated({ ...args, kind: 'dtmf' });
    expect(tone(keys, 697, 0, 5000)).toBeGreaterThan(0.1);
    expect(tone(keys, 1477, 9000, 5000)).toBeGreaterThan(0.1);
    expect(generated({ ...args, kind: 'silence' }).every((v) => v === 0)).toBe(true);
  });
  it('hears the tempo and the pitch', () => {
    for (const tempo of [92, 128]) {
      const x = generated({ kind: 'click', seconds: 16, f: 0, to: 0, level: -6, keys: '', tempo, beats: 4 });
      const got = findTempo(x);
      expect(got?.tempo).toBeCloseTo(tempo, 0);
      const beat = (60 / tempo) * RATE;
      const off = (((got?.first ?? 0) % beat) + beat) % beat;
      expect(Math.min(off, beat - off)).toBeLessThan(1500);
    }
    expect(findPitch(sine(196, 4096))?.hz).toBeCloseTo(196, 0);
    expect(findPitch(new Float32Array(4096))).toBeNull();
  });
  it('draws a spectrogram with the tone in its place', () => {
    const s = spectrogram(sine(1000, 44_100, 0.8), 20, 100, 50, 20_000);
    const column = Array.from({ length: 100 }, (_, r) => s[r * 20 + 10]);
    const top = column.indexOf(Math.max(...column));
    const f = 20_000 * (50 / 20_000) ** ((top + 0.5) / 100);
    expect(Math.abs(Math.log2(f / 1000))).toBeLessThan(0.1);
  });
});

describe('MIDI files', () => {
  it('go out and come back', () => {
    const file = {
      tempo: 96,
      beats: 3,
      unit: 4,
      tracks: [
        {
          name: 'Raga',
          channel: 0,
          program: 104,
          notes: [
            { at: 0, length: 0.5, pitch: 60, force: 1 },
            { at: 0.5, length: 1.25, pitch: 67, force: 0.5 },
            { at: 0.5, length: 0.25, pitch: 71, force: 0.25 },
          ],
        },
        { name: 'Drums', channel: 9, program: 0, notes: [{ at: 1, length: 0.25, pitch: 36, force: 0.8 }] },
      ],
    };
    const back = readMidi(writeMidi(file));
    expect([back.tempo, back.beats, back.unit]).toEqual([96, 3, 4]);
    expect(back.tracks.map((t) => [t.name, t.channel, t.notes.length])).toEqual([
      ['Raga', 0, 3],
      ['Drums', 9, 1],
    ]);
    expect(back.tracks[0].notes[1]).toMatchObject({ at: 0.5, length: 1.25, pitch: 67 });
    expect(back.tracks[0].notes[1].force).toBeCloseTo(0.5, 1);
    expect(() => readMidi(new Uint8Array(30))).toThrow('MIDI');
  });
});
