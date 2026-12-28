import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Compressor, DeEsser, Expander, Filters, fromDb, Leveller, Limiter, matchCurve, PLAIN, response, Spectral, spectrumOf, THIRDS, VOICE_PRESETS } from '../../src/lib/audio/dsp';
import { bestShift, Fft } from '../../src/lib/audio/fft';
import { db, LoudnessMeter } from '../../src/lib/audio/loudness';
import { Mixer, type Reader } from '../../src/lib/audio/mixer';
import { floorLevel, PeakBuilder, packPeaks, peakRange, soundingParts, unpackPeaks } from '../../src/lib/audio/peaks';
import { Resampler, resample } from '../../src/lib/audio/resample';
import {
  addClip,
  type Clip,
  duckCurve,
  duration,
  frames,
  insertTime,
  longPauses,
  moveClips,
  newTrack,
  playedFades,
  RATE,
  removeRange,
  removeRanges,
  replaceRange,
  splitAt,
  type Timeline,
  trimClip,
} from '../../src/lib/audio/timeline';
import { decodePcm, encodePcm, readWavHeader, wavHeader, wavMarkers } from '../../src/lib/audio/wav';

const FFMPEG = '/usr/bin/ffmpeg';

const sine = (f: number, amp: number, n: number, rate = RATE) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate));
let seed = 7;
const rand = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const noise = (amp: number, n: number) => Float32Array.from({ length: n }, () => amp * (rand() * 2 - 1));
const rms = (x: ArrayLike<number>, from = 0, to = x.length) => {
  const a = Math.round(from);
  const b = Math.round(to);
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
};
const top = (x: ArrayLike<number>) => {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  return m;
};
/** Speech-like: bursts of a buzzy tone with pauses. */
const talk = (secs: number, amp = 0.2) => {
  const n = Math.round(secs * RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const on = t % 1 < 0.7 ? Math.sin((Math.PI * (t % 1)) / 0.7) : 0;
    let v = 0;
    for (let k = 1; k < 20; k++) v += Math.sin(2 * Math.PI * 130 * k * t) / k;
    out[i] = amp * on * v * 0.6;
  }
  return out;
};
const wavFile = (channels: Float32Array[], bits: 16 | 24 = 24) => {
  const head = wavHeader({ rate: RATE, channels: channels.length, bits, frames: channels[0].length });
  return Buffer.concat([head, encodePcm(channels, bits)]);
};

describe('WAV', () => {
  it('writes and reads 16 and 24-bit sound', () => {
    const l = sine(440, 0.5, 1000);
    const r = sine(880, 0.25, 1000);
    for (const bits of [16, 24] as const) {
      const file = new Uint8Array(wavFile([l, r], bits));
      const info = readWavHeader(file);
      expect(info).toMatchObject({ rate: RATE, channels: 2, bits, frames: 1000 });
      const [a, b] = decodePcm(file.subarray(info.dataAt), 2, bits);
      expect(Math.max(...a.map((v, i) => Math.abs(v - l[i])))).toBeLessThan(bits === 16 ? 6e-5 : 3e-7);
      expect(Math.max(...b.map((v, i) => Math.abs(v - r[i])))).toBeLessThan(bits === 16 ? 6e-5 : 3e-7);
    }
  });
  it('keeps markers, and says RF64 past 4 GB', () => {
    const marks = [
      { frame: 10, label: 'Opening' },
      { frame: 700, label: 'अध्याय 1' },
    ];
    const pcm = encodePcm([sine(100, 0.1, 1000)], 16);
    const file = new Uint8Array(Buffer.concat([wavHeader({ rate: RATE, channels: 1, bits: 16, frames: 1000 }), pcm, wavMarkers(marks)]));
    expect(readWavHeader(file).markers).toEqual(marks);
    const long = wavHeader({ rate: RATE, channels: 2, bits: 24, frames: 1_000_000_000 });
    expect(new TextDecoder().decode(long.subarray(0, 4))).toBe('RF64');
    expect(readWavHeader(long, 80 + 6_000_000_000).frames).toBe(1_000_000_000);
  });
  it('says what is wrong with other files', () => {
    expect(() => readWavHeader(new Uint8Array(100))).toThrow('not a WAV');
  });
});

describe('changing the sample rate', () => {
  it('keeps a tone in tune and at its level, whole or in pieces', () => {
    for (const [from, to] of [
      [48000, 44100],
      [44100, 48000],
      [22050, 44100],
      [96000, 44100],
    ]) {
      const x = sine(1000, 0.5, from, from);
      const y = resample(x, from, to);
      expect(Math.abs(y.length - to)).toBeLessThan(2);
      const want = sine(1000, 0.5, to, to);
      let worst = 0;
      for (let i = 500; i < to - 500; i++) worst = Math.max(worst, Math.abs(y[i] - want[i]));
      expect(db(worst)).toBeLessThan(-75);
      const r = new Resampler(from, to);
      const parts: number[] = [];
      for (let i = 0; i < x.length; i += 777) parts.push(...r.push(x.subarray(i, i + 777), i + 777 >= x.length));
      expect(Math.max(...parts.slice(0, y.length).map((v, i) => Math.abs(v - y[i])))).toBeLessThan(1e-6);
    }
  });
  it('does not fold high tones back', () => {
    const y = resample(sine(23500, 0.5, 48000, 48000), 48000, 44100);
    expect(db(rms(y, 1000, 43000))).toBeLessThan(-60);
  });
});

describe('loudness', () => {
  it('reads 1 kHz at -20 dB as the standard says', () => {
    const m = new LoudnessMeter(48000, 2);
    const x = sine(997, fromDb(-20), 48000 * 10, 48000);
    m.push([x, x]);
    const r = m.result();
    expect(r.integrated).toBeCloseTo(-20, 1);
    expect(r.samplePeak).toBeCloseTo(-20, 1);
    expect(r.rms).toBeCloseTo(-23.01, 1);
  });
  it.skipIf(!existsSync(FFMPEG))('agrees with FFmpeg’s EBU R 128 meter', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bt-loud-'));
    const run = (name: string) => {
      const out = execFileSync('sh', ['-c', `${FFMPEG} -hide_banner -nostats -i "$1" -af ebur128=peak=true -f null - 2>&1`, 'sh', name], { encoding: 'utf8' });
      const tail = out.slice(out.lastIndexOf('Summary:'));
      const get = (k: string) => Number(new RegExp(`${k}:\\s+(-?[\\d.]+)`).exec(tail)?.[1]);
      return { i: get('I'), lra: get('LRA'), peak: get('Peak') };
    };
    const l = talk(40);
    for (let i = 0; i < l.length; i++) l[i] = l[i] * (i < l.length / 2 ? 1 : 0.3) + (rand() - 0.5) * 0.002;
    const r = l.map((v, i) => v * 0.7 + 0.05 * Math.sin(i / 7));
    const file = join(dir, 'b.wav');
    writeFileSync(file, wavFile([l, r]));
    const ref = run(file);
    rmSync(dir, { recursive: true, force: true });
    const m = new LoudnessMeter(RATE, 2);
    for (let i = 0; i < l.length; i += 5000) m.push([l.subarray(i, i + 5000), r.subarray(i, i + 5000)]);
    const mine = m.result();
    expect(Math.abs(mine.integrated - ref.i)).toBeLessThan(0.15);
    expect(Math.abs(mine.range - ref.lra)).toBeLessThan(0.6);
    expect(Math.abs(mine.truePeak - ref.peak)).toBeLessThan(0.25);
  });
  it('finds the noise floor in the pauses', () => {
    const x = talk(10, 0.3);
    const room = noise(0.001, x.length);
    for (let i = 0; i < x.length; i++) x[i] = (Math.floor(i / RATE) % 4 === 3 ? 0 : x[i]) + room[i];
    const m = new LoudnessMeter(RATE, 1);
    m.push([x]);
    expect(m.result().noiseFloor).toBeCloseTo(db(0.001 / Math.sqrt(3)), 0);
  });
});

describe('waveform pictures', () => {
  it('keeps levels, survives storing, and finds the pauses', () => {
    const x = talk(6, 0.3);
    const b = new PeakBuilder();
    for (let i = 0; i < x.length; i += 1000) b.push([x.subarray(i, i + 1000)]);
    const p = b.finish();
    const q = unpackPeaks(packPeaks(p));
    expect(q).toEqual(p);
    expect(p.levels.length).toBeGreaterThan(1);
    expect(peakRange(p, 0, x.length).max).toBeCloseTo(top(x), 1);
    const parts = soundingParts(p, 0, x.length, -40, 0, 0);
    expect(parts).toHaveLength(6);
    expect(parts[1].from / RATE).toBeCloseTo(1.01, 1);
    expect(parts[1].to / RATE).toBeCloseTo(1.69, 1);
    expect(floorLevel(p)).toBeLessThan(-40);
    expect(unpackPeaks(new Uint8Array(20))).toBeNull();
  });
});

describe('transforms', () => {
  it('goes there and back', () => {
    const fft = new Fft(256);
    const re = Float64Array.from({ length: 256 }, () => rand());
    const im = new Float64Array(256);
    const was = re.slice();
    fft.run(re, im);
    fft.run(re, im, true);
    expect(Math.max(...re.map((v, i) => Math.abs(v - was[i])))).toBeLessThan(1e-12);
  });
  it('lines up two recordings of the same talk', () => {
    const a = noise(1, 4000).map((v, i) => v * (1 + Math.sin(i / 50)));
    const later = new Float32Array(3000);
    for (let i = 0; i < 3000; i++) later[i] = a[i + 700] * 0.5 + (rand() - 0.5) * 0.3;
    expect(bestShift(a, later).shift).toBe(700);
    expect(bestShift(later, a).shift).toBe(-700);
  });
});

describe('voice processing', () => {
  const through = (e: { process(c: Float32Array[]): void }, x: Float32Array, size = 1000) => {
    const out = x.slice();
    for (let i = 0; i < out.length; i += size) e.process([out.subarray(i, i + size)]);
    return out;
  };
  it('filters do what their curve says', () => {
    const bands = VOICE_PRESETS[2].chain.eq;
    for (const f of [60, 300, 1000, 3200, 12000]) {
      const y = through(new Filters(bands, RATE), sine(f, 0.1, RATE));
      expect(db(rms(y, RATE / 2) / rms(sine(f, 0.1, RATE), RATE / 2))).toBeCloseTo(response(bands, f, RATE), 1);
    }
  });
  it('the compressor turns loud down by its ratio', () => {
    const c = new Compressor(RATE, { threshold: -20, ratio: 4, attack: 5, release: 100, knee: 0, makeup: 0 });
    const y = through(c, sine(500, fromDb(-8), RATE));
    // 12 dB over at 4:1 leaves 3 dB over.
    expect(db(top(y.subarray(RATE / 2)))).toBeCloseTo(-17, 0);
    expect(db(rms(through(new Compressor(RATE, { threshold: -20, ratio: 4, attack: 5, release: 100, knee: 0, makeup: 0 }), sine(500, 0.01, RATE)), 1000))).toBeCloseTo(db(0.01 / Math.SQRT2), 1);
  });
  it('the limiter never lets a peak through, between samples too', () => {
    const x = noise(1, RATE);
    for (let i = 0; i < x.length; i++) x[i] = x[i] * 0.4 + (i % 5000 < 40 ? Math.sin(i * 1.1) * 1.6 : 0);
    const lim = new Limiter(1, RATE, -3);
    const y = through(lim, x, 333);
    const m = new LoudnessMeter(RATE, 1);
    m.push([y]);
    expect(m.result().truePeak).toBeLessThan(-2.9);
    expect(db(rms(y))).toBeGreaterThan(-17);
    // Quiet sound passes as it is, only later.
    const quiet = sine(300, 0.1, 5000);
    const lim2 = new Limiter(1, RATE, -3);
    const z = through(lim2, quiet);
    expect(z[1000 + lim2.latency]).toBeCloseTo(quiet[1000], 5);
  });
  it('takes a steady noise down and leaves the voice', () => {
    const n = RATE * 6;
    const hiss = noise(0.01, n);
    const voice = talk(6, 0.3);
    for (let i = 0; i < n; i++) if (i % (RATE * 2) > RATE) voice[i] = 0;
    const x = hiss.map((v, i) => v + voice[i]);
    const profile = spectrumOf([noise(0.01, RATE)]);
    const e = new Spectral(1, RATE, { profile, reduce: 18, sensitivity: 0.4 }, null);
    const y = through(e, x);
    const L = e.latency;
    const quiet = db(rms(y, RATE * 1.4 + L, RATE * 1.9 + L) / rms(x, RATE * 1.4, RATE * 1.9));
    expect(quiet).toBeLessThan(-14);
    let err = 0;
    let power = 0;
    for (let i = Math.round(RATE * 2.1); i < RATE * 2.6; i++) {
      err += (y[i + L] - voice[i]) ** 2;
      power += voice[i] ** 2;
    }
    expect(10 * Math.log10(err / power)).toBeLessThan(-22);
  });
  it('passes sound unchanged when it has nothing to do in the spectrum', () => {
    const e = new Spectral(
      2,
      RATE,
      null,
      THIRDS.map(() => 0),
    );
    const l = noise(0.2, 20000);
    const r = sine(700, 0.2, 20000);
    const a = l.slice();
    const b = r.slice();
    for (let i = 0; i < 20000; i += 500) e.process([a.subarray(i, i + 500), b.subarray(i, i + 500)]);
    let worst = 0;
    for (let i = 3000; i < 20000 - e.latency; i++) worst = Math.max(worst, Math.abs(a[i + e.latency] - l[i]), Math.abs(b[i + e.latency] - r[i]));
    expect(worst).toBeLessThan(1e-6);
  });
  it('matches the colour of another recording', () => {
    const full = noise(0.2, RATE * 2);
    const dull = through(new Filters([{ kind: 'highshelf', f: 2500, g: -9, q: 0.7 }], RATE), full);
    const curve = matchCurve(spectrumOf([dull]), spectrumOf([full]), RATE);
    const y = through(new Spectral(1, RATE, null, curve), dull);
    const after = matchCurve(spectrumOf([y.subarray(4096)]), spectrumOf([full]), RATE);
    const at = (f: number, c: number[]) => c[THIRDS.findIndex((t) => t >= f)];
    expect(at(8000, curve) - at(500, curve)).toBeGreaterThan(6);
    expect(Math.abs(at(8000, after) - at(500, after))).toBeLessThan(1.5);
  });
  it('softens s sounds, not vowels', () => {
    const s = noise(0.2, RATE / 2);
    new Filters([{ kind: 'highpass', f: 6000, g: 0, q: 0.7 }], RATE).process([s]);
    const vowel = talk(1, 0.3).subarray(0, RATE / 2);
    const a = through(new DeEsser(RATE, 0.6), s);
    const b = through(new DeEsser(RATE, 0.6), vowel);
    expect(db(rms(a, 3000) / rms(s, 3000))).toBeLessThan(-4);
    expect(Math.abs(db(rms(b) / rms(vowel)))).toBeLessThan(0.3);
  });
  it('the expander lowers only what lies between words, the leveller evens long stretches', () => {
    const x = new Float32Array(RATE * 2);
    x.set(sine(300, 0.2, RATE));
    x.set(sine(300, 0.0008, RATE), RATE);
    const e = new Expander(1, RATE, -46, 10);
    const y = through(e, x);
    expect(db(rms(y, 5000, RATE - 5000) / rms(x, 5000, RATE - 5000))).toBeCloseTo(0, 1);
    expect(db(rms(y, RATE * 1.6, RATE * 1.9) / rms(x, RATE * 1.6, RATE * 1.9))).toBeCloseTo(-10, 0);
    const z = new Float32Array(RATE * 20);
    z.set(sine(300, fromDb(-14) * Math.SQRT2, RATE * 10));
    z.set(sine(300, fromDb(-26) * Math.SQRT2, RATE * 10), RATE * 10);
    const w = through(new Leveller(1, RATE, -20, 8), z);
    expect(db(rms(w, RATE * 5, RATE * 8))).toBeCloseTo(-20, 0);
    expect(db(rms(w, RATE * 15, RATE * 19))).toBeCloseTo(-20, 0);
  });
});

/* ---------------------------------------------------------------- timeline -- */

const clip = (id: string, sound: string, at: number, length: number, from = 0): Clip => ({ id, sound, at, from, length, gain: 0, fadeIn: 0, fadeOut: 0 });
const line = (...clips: Clip[]): Timeline => ({ tracks: [newTrack('voice', 'Voice', { id: 'v', clips })], markers: [{ id: 'm', at: 5000, title: 'Two', kind: 'chapter' }] });

describe('timeline edits', () => {
  it('splits, cuts and closes up', () => {
    const t = line(clip('a', 's', 0, 10000));
    const s = splitAt(t, 4000);
    expect(s.tracks[0].clips.map((c) => [c.at, c.from, c.length])).toEqual([
      [0, 0, 4000],
      [4000, 4000, 6000],
    ]);
    const cut = removeRange(t, 2000, 3000, true);
    expect(cut.tracks[0].clips.map((c) => [c.at, c.from, c.length])).toEqual([
      [0, 0, 2000],
      [2000, 3000, 7000],
    ]);
    expect(cut.markers[0].at).toBe(4000);
    expect(duration(cut)).toBe(9000);
    expect(new Set(cut.tracks[0].clips.map((c) => c.id)).size).toBe(2);
    const gap = removeRange(t, 2000, 3000, false);
    expect(gap.tracks[0].clips.map((c) => [c.at, c.length])).toEqual([
      [0, 2000],
      [3000, 7000],
    ]);
    expect(removeRange(t, 4500, 6000, true).markers).toHaveLength(0);
    expect(
      duration(
        removeRanges(t, [
          { from: 0, to: 1000 },
          { from: 5000, to: 6000 },
        ]),
      ),
    ).toBe(8000);
  });
  it('opens gaps, moves and trims', () => {
    const t = line(clip('a', 's', 0, 1000), clip('b', 's', 1000, 1000, 1000));
    const g = insertTime(t, 500, 300);
    expect(g.tracks[0].clips.map((c) => [c.at, c.length])).toEqual([
      [0, 500],
      [800, 500],
      [1300, 1000],
    ]);
    expect(moveClips(t, new Set(['a']), -500).tracks[0].clips[0].at).toBe(0);
    expect(moveClips(t, new Set(['a']), 5000).tracks[0].clips.map((c) => c.id)).toEqual(['b', 'a']);
    const long = trimClip(t, 'b', 'start', 200, 4000);
    expect(long.tracks[0].clips.find((c) => c.id === 'b')).toMatchObject({ at: 200, from: 200, length: 1800 });
    expect(trimClip(t, 'b', 'end', 99999, 4000).tracks[0].clips[1].length).toBe(3000);
  });
  it('lets music play on when the speech over it is cut', () => {
    const bed = { ...clip('m', 'tune', 1000, 8000, 500), fadeOut: 400 };
    const t: Timeline = {
      tracks: [newTrack('voice', 'Voice', { id: 'v', clips: [clip('a', 's', 0, 6000)] }), newTrack('music', 'Music', { id: 'u', clips: [bed], volume: [{ at: 5000, db: -3 }] })],
      markers: [],
    };
    const cut = removeRange(t, 2000, 3000, true);
    expect(cut.tracks[1].clips).toEqual([{ ...bed, length: 7000 }]);
    expect(cut.tracks[1].volume).toEqual([{ at: 4000, db: -3 }]);
    // Where nobody speaks, the music itself is what is being cut.
    expect(removeRange(t, 7000, 8000, true).tracks[1].clips.map((c) => [c.at, c.from, c.length])).toEqual([
      [1000, 500, 6000],
      [7000, 7500, 1000],
    ]);
    // A longer take, and one of the same length, leave it whole too.
    expect(replaceRange(t, 'v', 2000, 3000, clip('n', 'new', 0, 1500)).tracks[1].clips).toEqual([bed]);
    expect(replaceRange(t, 'v', 2000, 3000, clip('n', 'new', 0, 1000)).tracks[1].clips).toEqual([bed]);
    const shorter = replaceRange(t, 'v', 2000, 3000, clip('n', 'new', 0, 400));
    expect(shorter.tracks[1].clips).toEqual([{ ...bed, length: 7400 }]);
    expect(shorter.tracks[0].clips.map((c) => [c.sound, c.at, c.from, c.length])).toEqual([
      ['s', 0, 0, 2000],
      ['new', 2000, 0, 400],
      ['s', 2400, 3000, 3000],
    ]);
  });
  it('puts a new take in place of an old stretch', () => {
    const t = line(clip('a', 's', 0, 1000), clip('b', 's', 1200, 1000, 2000));
    const r = replaceRange(t, 'v', 600, 1000, clip('n', 'new', 0, 700));
    expect(r.tracks[0].clips.map((c) => [c.sound, c.at, c.length])).toEqual([
      ['s', 0, 600],
      ['new', 600, 700],
      ['s', 1500, 1000],
    ]);
    expect(addClip(t, 'v', clip('x', 'n', 900, 400), true).tracks[0].clips.map((c) => [c.at, c.length])).toEqual([
      [0, 900],
      [900, 400],
      [1300, 900],
    ]);
  });
  it('cross-fades where clips overlap, and not where the sound runs on', () => {
    const f = playedFades([clip('a', 's', 0, 10000), clip('b', 't', 9000, 5000), clip('c', 't', 14000, 5000, 5000)]);
    expect(f.map((x) => [x.fadeIn, x.fadeOut])).toEqual([
      [132, 1000],
      [1000, 0],
      [0, 132],
    ]);
  });
});

describe('mixing', () => {
  const sounds: Record<string, Float32Array[]> = { talk: [talk(6, 0.2)], music: [sine(220, 0.2, RATE * 10), sine(330, 0.2, RATE * 10)] };
  const read: Reader = async (id, from, count) =>
    sounds[id].map((x) => {
      const out = new Float32Array(count);
      out.set(x.subarray(Math.max(0, from), Math.max(0, Math.min(x.length, from + count))), Math.max(0, -from));
      return out;
    });
  const channels = (id: string) => sounds[id].length;
  const peaks = Object.fromEntries(
    Object.entries(sounds).map(([k, x]) => {
      const b = new PeakBuilder();
      b.push(x);
      return [k, b.finish()];
    }),
  );
  const show: Timeline = {
    tracks: [
      newTrack('voice', 'Voice', { id: 'v', clips: [clip('a', 'talk', RATE * 2, RATE * 6)], chain: VOICE_PRESETS[2].chain, preset: 'podcast', profile: spectrumOf([noise(0.0005, RATE)]) }),
      newTrack('music', 'Music', { id: 'm', clips: [clip('b', 'music', 0, RATE * 10)], gain: -6, chain: PLAIN }),
    ],
    markers: [],
  };

  it('adds clips at their places and levels', async () => {
    const t: Timeline = { tracks: [newTrack('voice', 'V', { clips: [{ ...clip('a', 'talk', 1000, 50000, 2000), gain: -6 }], pan: 0.5 })], markers: [] };
    const m = new Mixer(t, read, { channels });
    await m.seek(0);
    const [l, r] = await m.next(20000);
    expect(r[10000]).toBeCloseTo(sounds.talk[0][11000] * fromDb(-6), 6);
    expect(l[10000]).toBeCloseTo(sounds.talk[0][11000] * fromDb(-6) * 0.5, 6);
    expect(l[500]).toBe(0);
  });
  it('sounds the same from the start and from the middle', async () => {
    const options = { channels, duck: { m: duckCurve(show, show.tracks[1], (id) => peaks[id]) }, gain: 3, ceiling: -1 };
    const whole = new Mixer(show, read, options);
    await whole.seek(0);
    const all = [new Float32Array(RATE * 9), new Float32Array(RATE * 9)];
    for (let i = 0; i < RATE * 9; i += 6300) for (const [c, x] of (await whole.next(6300)).entries()) all[c].set(x.subarray(0, Math.min(6300, RATE * 9 - i)), i);
    const from = RATE * 6;
    const part = new Mixer(show, read, options);
    await part.seek(from);
    const [l] = await part.next(8000);
    let diff = 0;
    for (let i = 0; i < 8000; i++) diff = Math.max(diff, Math.abs(l[i] - all[0][from + i]));
    expect(db(diff)).toBeLessThan(-30);
    // The voice stands where its clip is, whatever the processing delays.
    const alone = new Mixer({ ...show, tracks: [show.tracks[0]] }, read, { channels });
    await alone.seek(0);
    const [v] = await alone.next(RATE * 3);
    const wet = v.map(Math.abs);
    const first = wet.findIndex((x) => x > 0.02);
    const dry = sounds.talk[0].findIndex((x) => Math.abs(x) > 0.02);
    expect(Math.abs(first - (RATE * 2 + dry))).toBeLessThan(RATE * 0.03);
  });
  it('takes music down while somebody speaks', () => {
    const curve = duckCurve(show, show.tracks[1], (id) => peaks[id]);
    expect(curve.map((p) => p.db)).toEqual([0, -14, -14, 0]);
    expect(curve[1].at / RATE).toBeCloseTo(2, 1);
    expect(curve[2].at / RATE).toBeCloseTo(7.7, 1);
  });
  it('finds pauses that are too long', () => {
    const t: Timeline = { tracks: [newTrack('voice', 'V', { clips: [clip('a', 'talk', 0, RATE * 2), clip('b', 'talk', RATE * 5, RATE * 2)] })], markers: [] };
    const cuts = longPauses(t, (id) => peaks[id], -40, frames(1));
    expect(cuts).toHaveLength(1);
    expect((cuts[0].to - cuts[0].from) / RATE).toBeCloseTo(2.3, 1);
    expect(duration(removeRanges(t, cuts)) / RATE).toBeCloseTo(4.7, 1);
  });
});
