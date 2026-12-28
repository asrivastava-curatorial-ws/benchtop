import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromDb, VOICE_PRESETS } from '../../src/lib/audio/dsp';
import { clean, layOut, master, mixDown, mp3Encoder, pcmEncoder, quietest, stretch } from '../../src/lib/audio/jobs';
import { db, LoudnessMeter } from '../../src/lib/audio/loudness';
import { floorLevel, PeakBuilder, unpackPeaks } from '../../src/lib/audio/peaks';
import { cachedReader, MemorySounds } from '../../src/lib/audio/store';
import { newId, newTrack, RATE, type Timeline } from '../../src/lib/audio/timeline';
import { wavHeader } from '../../src/lib/audio/wav';

let seed = 3;
const rand = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
/** A narrator: words and pauses over room noise, starting after `lead` seconds. */
const narrate = (secs: number, amp = 0.15, room = 0.0006, lead = 0.4) => {
  const n = Math.round(secs * RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const u = t - lead;
    const word = u % 0.6;
    const on = u > 0 && t < secs - lead && u % 5 < 4 && word < 0.45 ? Math.sin((Math.PI * word) / 0.45) ** 0.5 : 0;
    let v = 0;
    if (on) for (let k = 1; k < 14; k++) v += Math.sin(2 * Math.PI * (110 + 20 * Math.sin(t)) * k * t) / k ** 0.8;
    out[i] = amp * on * v * 0.4 * (0.7 + 0.3 * Math.sin(t * 1.7)) + room * (rand() * 2 - 1);
  }
  return out;
};

const WASM = join(process.cwd(), 'node_modules/wasm-media-encoders/wasm/mp3.wasm');

async function setup(secs: number, chain = VOICE_PRESETS[0].chain) {
  const store = new MemorySounds();
  await store.create('talk', 1);
  await store.append('talk', [narrate(secs)]);
  const t: Timeline = {
    tracks: [newTrack('voice', 'Voice', { chain, clips: [{ id: newId(), sound: 'talk', at: 0, from: 0, length: Math.round(secs * RATE), gain: 0, fadeIn: 0, fadeOut: 0 }] })],
    markers: [],
  };
  await store.create('mix', 1);
  const mix = await mixDown(
    { timeline: t, duck: {}, sounds: { talk: 1 }, channels: 1 },
    cachedReader(store),
    (x) => store.append('mix', x),
    () => {},
  );
  return { store, mix };
}

describe('finishing a file', () => {
  it('meets the audiobook levels, with room tone before and after', async () => {
    const { store, mix } = await setup(30);
    const peaks = unpackPeaks(mix.peaks);
    if (!peaks) throw new Error('no peaks');
    const plan = layOut(peaks, mix.frames, RATE, RATE * 3);
    expect(plan.tone).not.toBeNull();
    // 0.4 s of quiet were there; the rest is filled.
    expect(plan.padStart / RATE).toBeCloseTo(0.6, 1);
    const parts: Float32Array[] = [];
    const seen: number[] = [];
    const result = await master(
      { mix: 'mix', frames: mix.frames, channels: 1, loudness: mix.loudness, target: { measure: 'rms', level: -20, ceiling: -3.2 }, ...plan },
      cachedReader(store),
      async ([x]) => void parts.push(x.slice()),
      (f) => seen.push(f),
    );
    const all = new Float32Array(result.frames);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    expect(at).toBe(result.frames);
    const m = new LoudnessMeter(RATE, 1);
    m.push([all]);
    const got = m.result();
    expect(got.rms).toBeCloseTo(-20, 0);
    expect(got.truePeak).toBeLessThan(-3);
    expect(got.rms).toBeCloseTo(result.loudness.rms, 3);
    // The first word starts one second in; the last three seconds are room, as loud as the room elsewhere.
    const first = all.findIndex((v) => Math.abs(v) > 0.05) / RATE;
    expect(first).toBeCloseTo(1, 1);
    const b = new PeakBuilder();
    b.push([all]);
    const p = b.finish();
    expect(floorLevel(p, 0, RATE * 0.5)).toBeCloseTo(floorLevel(p, all.length - RATE * 2, all.length), 0);
    expect(floorLevel(p, 0, RATE * 0.5)).toBeGreaterThan(-80);
    expect(seen[seen.length - 1]).toBeCloseTo(1, 2);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1] - 1e-9);
  });

  it('hits a podcast’s loudness with processing on, and can make a short sample', async () => {
    const { store, mix } = await setup(20, VOICE_PRESETS[2].chain);
    const base = {
      mix: 'mix',
      frames: mix.frames,
      channels: 1 as const,
      loudness: mix.loudness,
      target: { measure: 'lufs' as const, level: -16, ceiling: -1 },
      from: 0,
      to: mix.frames,
      padStart: 0,
      padEnd: 0,
      tone: null,
    };
    const r = await master(
      base,
      cachedReader(store),
      async () => {},
      () => {},
    );
    expect(r.loudness.integrated).toBeCloseTo(-16, 0);
    expect(r.loudness.truePeak).toBeLessThan(-0.9);
    let n = 0;
    let last = 1;
    const s = await master(
      { ...base, limit: RATE * 5 },
      cachedReader(store),
      async ([x]) => {
        n += x.length;
        last = x[x.length - 1];
      },
      () => {},
    );
    expect(n).toBe(RATE * 5);
    expect(s.frames).toBe(RATE * 5);
    expect(Math.abs(last)).toBeLessThan(1e-4);
  });

  it('finds no room tone in silence', () => {
    const b = new PeakBuilder();
    b.push([new Float32Array(RATE * 3)]);
    expect(quietest(b.finish(), RATE * 3)).toBeNull();
  });

  it('writes MP3 that players read, and WAV', async () => {
    const x = narrate(3, 0.2);
    const e = await mp3Encoder(readFileSync(WASM), 1, 192);
    const mp3 = Buffer.concat([e.encode([x]), e.end()]);
    expect(mp3.length).toBeGreaterThan(70_000);
    expect(mp3[0]).toBe(0xff);
    const pcm = pcmEncoder(16).encode([x]);
    if (!existsSync('/usr/bin/ffprobe')) return;
    const dir = mkdtempSync(join(tmpdir(), 'bt-jobs-'));
    writeFileSync(join(dir, 'a.mp3'), mp3);
    writeFileSync(join(dir, 'a.wav'), Buffer.concat([wavHeader({ rate: RATE, channels: 1, bits: 16, frames: x.length }), pcm]));
    for (const [name, codec] of [
      ['a.mp3', 'mp3'],
      ['a.wav', 'pcm_s16le'],
    ]) {
      const said = JSON.parse(execFileSync('/usr/bin/ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', join(dir, name)], { encoding: 'utf8' }));
      expect(said.streams[0]).toMatchObject({ codec_name: codec, sample_rate: '44100', channels: 1 });
      expect(Number(said.streams[0].duration)).toBeCloseTo(3, 1);
    }
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('cleaning and stretching', () => {
  it('keeps the recording in step with itself', async () => {
    const store = new MemorySounds();
    const x = narrate(4);
    await store.create('a', 1);
    await store.append('a', [x]);
    // A model that only delays by a frame, as RNNoise does.
    const make = () => {
      let last = new Float32Array(480);
      return {
        run: (f: Float32Array) => {
          const now = f.slice();
          f.set(last);
          last = now;
        },
        delay: 480,
      };
    };
    for (const amount of [1, 0.5]) {
      const out: number[] = [];
      const r = await clean(
        { sound: 'a', frames: x.length, channels: 1, amount },
        make,
        cachedReader(store),
        async ([p]) => void out.push(...p),
        () => {},
      );
      expect(r.frames).toBe(x.length);
      expect(out).toHaveLength(x.length);
      let err = 0;
      let power = 0;
      for (let i = 2000; i < x.length - 2000; i++) {
        err += (out[i] - x[i]) ** 2;
        power += x[i] ** 2;
      }
      expect(10 * Math.log10(err / power)).toBeLessThan(-25);
    }
  });
  it('changes the speed and not the pitch', () => {
    const x = Float32Array.from({ length: RATE * 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    const [y] = stretch([x], 1.25);
    expect(y.length / x.length).toBeCloseTo(0.8, 2);
    let crossings = 0;
    for (let i = 4000; i < y.length - 4000; i++) if (y[i] < 0 && y[i + 1] >= 0) crossings++;
    expect((crossings * RATE) / (y.length - 8000)).toBeCloseTo(220, -1);
    expect(db(Math.sqrt(y.reduce((a, v) => a + v * v, 0) / y.length))).toBeCloseTo(db(0.3 * fromDb(-3.01)), 0);
  });
});
