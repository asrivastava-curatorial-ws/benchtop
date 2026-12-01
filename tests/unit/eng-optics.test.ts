import { describe, expect, it } from 'vitest';
import { cctDuv, chromaticity, planck, planckXy, tristimulus } from '../../src/lib/eng/cie';
import acoustic from '../../src/tools/text/acoustic-treatment';
import cameraLens, { fieldOfView } from '../../src/tools/text/camera-lens';
import crossover, { components, ladderGain } from '../../src/tools/text/crossover';
import dof, { depthOfField } from '../../src/tools/text/depth-of-field';
import dsp, { biquad, firTaps, response } from '../../src/tools/text/dsp-filter';
import ies, { fluxOf, parseIes } from '../../src/tools/text/ies-viewer';
import illumination from '../../src/tools/text/illumination-layout';
import interferometer, { airy } from '../../src/tools/text/interferometer';
import laser, { focus, rayleigh } from '../../src/tools/text/laser-beam';
import led, { mix } from '../../src/tools/text/led-mixing';
import lens, { parseSurfaces, systemMatrix } from '../../src/tools/text/lens-assembly';
import mic, { arrayGain, single } from '../../src/tools/text/mic-array';
import room, { roomModes } from '../../src/tools/text/room-acoustics';
import speaker, { sealedResponse, ventedResponse } from '../../src/tools/text/speaker-box';
import spectral from '../../src/tools/text/spectral-colour';
import { field, run } from './helpers';

const sampleOf = (spec: { input: unknown }) => (spec.input as { sample: string }).sample;

describe('colorimetry', () => {
  it('puts black bodies on the Planckian locus', () => {
    // Illuminant A (2856 K): x 0.4476, y 0.4074.
    const [x, y] = planckXy(2856);
    expect(x).toBeCloseTo(0.4476, 2);
    expect(y).toBeCloseTo(0.4074, 2);
    const spectrum = Array.from({ length: 81 }, (_, i) => [380 + i * 5, planck(380 + i * 5, 6500)] as [number, number]);
    const { cct, duv } = cctDuv(chromaticity(tristimulus(spectrum)));
    expect(cct).toBeGreaterThan(6400);
    expect(cct).toBeLessThan(6600);
    expect(Math.abs(duv)).toBeLessThan(0.0005);
  });
});

describe('optics and acoustics tools', () => {
  it('propagates and focuses Gaussian beams', async () => {
    expect(rayleigh(1e-3, 1064e-9) * 1000).toBeCloseTo(2952.6, 0);
    const f = focus(1e-3, 0.5, 0.1, 1064e-9, 1);
    expect(f.w * 1e6).toBeCloseTo(33.9, 0);
    expect(field(await run(laser, ''), 'Focused waist radius')).toMatch(/µm$/);
  });

  it('finds the focal length of a doublet', async () => {
    const { m } = systemMatrix(
      [
        { r: 0, t: 0, n: 1 },
        { r: 50, t: 5, n: 1.5 },
        { r: 0, t: 0, n: 1 },
      ].slice(1),
    );
    expect(-1 / (m[1]?.[0] as number)).toBeCloseTo(100, 6);
    expect(parseSurfaces(sampleOf(lens))).toHaveLength(3);
    expect(Number.parseFloat(field(await run(lens, sampleOf(lens)), 'Effective focal length'))).toBeCloseTo(100, -1);
  });

  it('models interferometers, cameras and depth of field', async () => {
    expect(airy(0.9, 0)).toBeCloseTo(1, 12);
    expect(airy(0.9, Math.PI)).toBeCloseTo((1 - 0.9) ** 2 / (1 + 0.9) ** 2, 9);
    expect(field(await run(interferometer, '', { kind: 'fp' }), 'Finesse')).toMatch(/^29\.8/);
    expect(fieldOfView(50, 36, 24).horizontal).toBeCloseTo(39.6, 1);
    expect(field(await run(cameraLens, ''), '35 mm equivalent focal length')).toMatch(/^53\.\d+ mm/);
    const d = depthOfField(50, 8, 0.03, 3000);
    expect(d.hyperfocal / 1000).toBeCloseTo(10.47, 1);
    expect(field(await run(dof, ''), 'Far limit')).toMatch(/ m$/);
  });

  it('reads photometric files and lays out lighting', async () => {
    const p = parseIes(sampleOf(ies));
    expect(p.vertical).toHaveLength(19);
    // cos³ distribution with 1200 cd peak: Φ = 2π·1200/4 ≈ 1885 lm.
    expect(fluxOf(p)).toBeGreaterThan(1800);
    expect(fluxOf(p)).toBeLessThan(1950);
    expect(field(await run(ies, sampleOf(ies)), 'Beam angle (50 %)')).toMatch(/°$/);
    expect(field(await run(illumination, ''), 'Uniformity')).toBeTruthy();
  });

  it('mixes LEDs and analyses spectra', async () => {
    const white = mix([
      { x: 0.3127, y: 0.329, lumens: 100 },
      { x: 0.3127, y: 0.329, lumens: 50 },
    ]);
    expect(white.x).toBeCloseTo(0.3127, 9);
    expect(white.lumens).toBe(150);
    expect(field(await run(led, ''), 'Correlated colour temperature')).toMatch(/K, Duv/);
    expect(Number.parseFloat(field(await run(spectral, '', { preset: 'bb2856' }), 'Correlated colour temperature'))).toBeCloseTo(2856, -1);
  });

  it('designs boxes, crossovers and rooms', async () => {
    expect(sealedResponse(1000, 50, Math.SQRT1_2)).toBeCloseTo(0, 2);
    expect(sealedResponse(50, 50, Math.SQRT1_2)).toBeCloseTo(-3.01, 1);
    expect(ventedResponse(2000, 30, 0.4, 60, 50, 30)).toBeCloseTo(0, 0);
    expect(field(await run(speaker, ''), 'Port length')).toMatch(/cm/);
    for (const type of ['1butterworth', '2lr', '2butterworth', '3butterworth', '4lr'] as const) {
      const order = Number(type[0]);
      const kind = type.endsWith('lr') ? 'lr' : 'butterworth';
      const c = components(order, kind, 8, 2500);
      const expected = kind === 'lr' ? -6.02 : -3.01;
      expect(ladderGain(c.low, 8, 2500)).toBeCloseTo(expected, 1);
      expect(ladderGain(c.high, 8, 2500)).toBeCloseTo(expected, 1);
      expect(ladderGain(c.low, 8, 50)).toBeCloseTo(0, 1);
    }
    expect(field(await run(crossover, ''), 'Polarity')).toContain('reversed');
    const modes = roomModes(5, 4, 3, 100);
    expect(modes[0]?.f).toBeCloseTo(34.3, 1);
    expect(field(await run(room, ''), 'Schroeder frequency')).toMatch(/Hz/);
    expect(field(await run(acoustic, ''), 'Treatment to add')).toMatch(/m²/);
  });

  it('designs DSP filters and microphone arrays', async () => {
    const lp = biquad('lowpass', 48000, 1000, Math.SQRT1_2, 0);
    expect(response([lp[0] as number, lp[1] as number, lp[2] as number], [1, lp[3] as number, lp[4] as number], 48000, 1000)[0]).toBeCloseTo(-3.01, 1);
    const taps = firTaps('lowpass', 48000, 4000, 0, 101, 'blackman');
    expect(taps.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 2);
    expect(field(await run(dsp, ''), 'Gain at the frequency')).toMatch(/^-3\.01/);
    expect(single(0.5, Math.PI)).toBeCloseTo(0, 12);
    expect(
      arrayGain(
        [
          [0, 0],
          [0.04, 0],
        ],
        2000,
        0,
        0,
      ),
    ).toBeCloseTo(1, 12);
    expect(field(await run(mic, ''), 'On-axis response')).toBe('0 dB');
  });
});
