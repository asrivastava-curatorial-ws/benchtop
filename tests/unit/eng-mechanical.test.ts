import { describe, expect, it } from 'vitest';
import { frames, parseChain, position, solveIk } from '../../src/lib/eng/kinematics';
import { determinant, eigenvalues, fft, levenbergMarquardt, nelderMead, polyRoots, rk4, solve } from '../../src/lib/eng/num';
import bearing from '../../src/tools/text/bearing-select';
import cutList, { pack, parseParts } from '../../src/tools/text/cut-list';
import drawingChecker, { parseDxf } from '../../src/tools/text/drawing-checker';
import box, { fingerCount, panelPath } from '../../src/tools/text/enclosure-designer';
import fea from '../../src/tools/text/fea-2d';
import frame, { analyse, parseModel } from '../../src/tools/text/frame-analysis';
import gdt from '../../src/tools/text/gdt-frame';
import fits, { holeDeviation, it as itGrade, shaftDeviation } from '../../src/tools/text/iso-fits';
import kinematicChain from '../../src/tools/text/kinematic-chain';
import linkage, { freudenstein, outputAngle } from '../../src/tools/text/linkage-synthesis';
import balancing, { twoPlane } from '../../src/tools/text/rotor-balancing';
import sheet, { bendValues } from '../../src/tools/text/sheet-metal-unfold';
import spring, { wahl } from '../../src/tools/text/spring-designer';
import thread, { basicProfile, findThread } from '../../src/tools/text/thread-designer';
import stackup, { parseStack, stack } from '../../src/tools/text/tolerance-stackup';
import vibration from '../../src/tools/text/vibration-spectrum';
import { field, run } from './helpers';

describe('numerical library', () => {
  it('solves systems and finds eigenvalues and roots', () => {
    expect(
      solve(
        [
          [2, 1],
          [1, 3],
        ],
        [3, 5],
      ).map((x) => +x.toFixed(9)),
    ).toEqual([0.8, 1.4]);
    expect(
      determinant([
        [1, 2],
        [3, 4],
      ]),
    ).toBeCloseTo(-2, 12);
    const eig = eigenvalues([
      [2, 1],
      [1, 2],
    ])
      .map(([re]) => re)
      .sort((a, b) => a - b);
    expect(eig[0]).toBeCloseTo(1, 8);
    expect(eig[1]).toBeCloseTo(3, 8);
    const complex = eigenvalues([
      [0, -1],
      [1, 0],
    ]);
    expect(complex.map(([, im]) => Math.abs(im))).toEqual([1, 1]);
    const big = eigenvalues([
      [4, 1, 0, 0],
      [1, 3, 1, 0],
      [0, 1, 2, 1],
      [0, 0, 1, 1],
    ])
      .map(([re]) => re)
      .reduce((s, x) => s + x, 0);
    expect(big).toBeCloseTo(10, 6);
    const roots = polyRoots([1, -6, 11, -6])
      .map(([re]) => re)
      .sort((a, b) => a - b);
    expect(roots.map((r) => +r.toFixed(8))).toEqual([1, 2, 3]);
  });

  it('fits, minimises, integrates and transforms', () => {
    const xs = [0, 1, 2, 3, 4, 5];
    const ys = xs.map((x) => 2.5 * Math.exp(-0.7 * x));
    const fit = levenbergMarquardt((x, p) => (p[0] as number) * Math.exp((p[1] as number) * x), xs, ys, [1, -0.1]);
    expect(fit.p[0]).toBeCloseTo(2.5, 6);
    expect(fit.p[1]).toBeCloseTo(-0.7, 6);
    const min = nelderMead(([x, y]) => (1 - (x as number)) ** 2 + 100 * ((y as number) - (x as number) ** 2) ** 2, [-1.2, 1]);
    expect(min.x[0]).toBeCloseTo(1, 3);
    const decay = rk4((_t, [y]) => [-(y as number)], [1], 0, 1, 100);
    expect(decay.y[100]?.[0]).toBeCloseTo(Math.exp(-1), 8);
    const re = Float64Array.from({ length: 8 }, (_, i) => Math.cos((2 * Math.PI * i) / 8));
    const im = new Float64Array(8);
    fft(re, im);
    expect(re[1]).toBeCloseTo(4, 9);
    expect(re[7]).toBeCloseTo(4, 9);
  });
});

describe('mechanical tools', () => {
  it('draws a feature control frame and flags datums on form tolerances', async () => {
    const position = await run(gdt, '');
    expect(position.output).toContain('<svg');
    expect(field(position, 'Reads as')).toContain('cylinder of diameter 0.2 mm');
    const flatness = await run(gdt, '', { characteristic: 'flatness', diameter: false, modifier: 'M' });
    expect(flatness.warnings?.join(' ')).toContain('never has datums');
    expect(flatness.warnings?.join(' ')).toContain('does not apply');
  });

  it('adds up a stack by worst case, RSS and Monte Carlo', async () => {
    const dims = parseStack('a, 10, 0.1, 0.1, +\nb, 4, 0.1, 0.1, -');
    const s = stack(dims);
    expect(s.nominal).toBeCloseTo(6, 12);
    expect(s.worst).toBeCloseTo(0.2, 12);
    expect(s.rss).toBeCloseTo(Math.sqrt(0.02), 12);
    const result = await run(stackup, 'a, 10, 0.1, 0.1, +\nb, 4, 0.1, 0.1, -', { lsl: 5.8, usl: 6.2, trials: 20000 });
    expect(field(result, 'Outside the limits')).toMatch(/^0 %/);
  });

  it('makes matching finger joints', async () => {
    expect(fingerCount(100, 10)).toBe(11);
    expect(fingerCount(20, 10)).toBe(3);
    const path = panelPath(
      {
        name: 'x',
        w: 100,
        h: 50,
        corners: true,
        edges: [
          { kind: 'flat', phase: 'high' },
          { kind: 'flat', phase: 'high' },
          { kind: 'flat', phase: 'high' },
          { kind: 'flat', phase: 'high' },
        ],
      },
      3,
      10,
      0,
    );
    expect(path).toBe('M0 0L100 0L100 50L0 50Z');
    const result = await run(box, '');
    expect(result.output).toContain("stroke='#ff0000'");
    expect(field(result, 'Panels')).toMatch(/^6 /);
  });

  it('works out bend allowances and the flat length', async () => {
    const b = bendValues(90, 2, 2, 0.42);
    expect(b.ba).toBeCloseTo((Math.PI / 2) * 2.84, 9);
    expect(b.ossb).toBeCloseTo(4, 9);
    const result = await run(sheet, '', {
      flanges: [
        { length: 50, angle: 90 },
        { length: 50, angle: 0 },
      ],
      thickness: 2,
      radius: 2,
      k: 0.42,
    });
    expect(Number.parseFloat(field(result, 'Flat length'))).toBeCloseTo(100 - b.bd, 4);
  });

  it('matches beam theory for a slender cantilever plate', async () => {
    const result = await run(fea, '', { width: 400, height: 20, mesh: '80' });
    const fem = Number.parseFloat(field(result, 'Largest displacement'));
    const beam = Number.parseFloat(field(result, 'Beam theory (with shear) tip deflection'));
    // Constant-strain triangles are stiff in bending: within 25 % on this mesh.
    expect(fem / beam).toBeGreaterThan(0.75);
    expect(fem / beam).toBeLessThan(1.02);
  });

  it('solves a cantilever frame exactly', async () => {
    const model = parseModel('material E=200 A=10 I=1000\nnode A 0 0\nnode B 2 0\nframe A B\nsupport A fixed\nload B 0 -10');
    const { u, reactions } = analyse(model);
    const EI = 200e6 * 1000e-8;
    expect(u[4]).toBeCloseTo((-10 * 8) / (3 * EI), 10);
    expect(reactions.get(0)?.[1]).toBeCloseTo(10, 9);
    expect(reactions.get(0)?.[2]).toBeCloseTo(20, 9);
    const sample = await run(frame, (frame.input as { sample: string }).sample);
    expect(sample.output).toContain('Member,Axial');
    // A simple truss: forces in the two rafters of a symmetrical A-frame.
    const truss = analyse(parseModel('node A 0 0\nnode B 4 0\nnode C 2 2\ntruss A C\ntruss B C\ntruss A B\nsupport A pin\nsupport B roller\nload C 0 -10'));
    expect(truss.forces[0]?.axial).toBeCloseTo(-10 / Math.sqrt(2), 6);
    expect(truss.forces[2]?.axial).toBeCloseTo(5, 6);
  });

  it('packs parts on sheets', async () => {
    const parts = parseParts('a, 500, 500, 4, no');
    expect(pack(parts, 1000, 1000, 0, 'guillotine')).toHaveLength(1);
    expect(pack(parts, 1000, 1000, 0, 'free')).toHaveLength(1);
    // With a 3 mm kerf two 500 mm parts no longer fit across 1000 mm.
    expect(pack(parts, 1000, 1000, 3, 'free')).toHaveLength(4);
    const result = await run(cutList, (cutList.input as { sample: string }).sample);
    expect(Number(field(result, 'Sheets'))).toBeGreaterThanOrEqual(2);
  });

  it('synthesises a four-bar that passes through its precision points', async () => {
    const pairs: [number, number][] = [0.6, 1.0, 1.4].map((t2) => [t2, outputAngle(40, 120, 80, 100, t2, 1) as number]);
    const { a, b, c } = freudenstein(pairs, 100);
    expect(a).toBeCloseTo(40, 6);
    expect(b).toBeCloseTo(120, 6);
    expect(c).toBeCloseTo(80, 6);
    const result = await run(linkage, '');
    expect(field(result, 'Grashof')).toBeTruthy();
  });

  it('does forward and inverse kinematics', async () => {
    const chain = parseChain('R 0 0 1 0\nR 0 0 1 0');
    expect(position(frames(chain, [0, Math.PI / 2])[2] as number[][]).map((x) => +x.toFixed(9))).toEqual([1, 1, 0]);
    const ik = solveIk(chain, [1.2, 0.9, 0], [0.3, 0.3]);
    expect(ik.converged).toBe(true);
    const result = await run(kinematicChain, (kinematicChain.input as { sample: string }).sample);
    expect(field(result, 'Tool position')).toMatch(/,/);
  });

  it('designs springs, fits, bearings, threads and balance', async () => {
    expect(wahl(8)).toBeCloseTo(1.184, 3);
    const s = await run(spring, '');
    expect(field(s, 'Rate k')).toMatch(/N\/mm$/);
    expect(itGrade(7, 25)).toBe(21);
    expect(holeDeviation('H', 7, 25)).toEqual({ ES: 21, EI: 0 });
    expect(shaftDeviation('g', 6, 25)).toEqual({ es: -7, ei: -20 });
    expect(shaftDeviation('f', 7, 40)).toEqual({ es: -25, ei: -50 });
    const fit = await run(fits, '', { size: 25, fit: 'H7/p6' });
    expect(field(fit, 'Fit')).toBe('Interference fit');
    const brg = await run(bearing, '', { c: 20, c0: 10 });
    expect(field(brg, 'Candidate’s life')).toMatch(/h$/);
    const m10 = basicProfile(findThread('M10'));
    expect(m10.as).toBeCloseTo(57.99, 1);
    expect((await run(thread, '')).output).toContain('<svg');
    const { left, right } = twoPlane([{ m: 1, r: 1, angle: 0, z: 50 }], 0, 100);
    expect(left[0]).toBeCloseTo(-0.5, 12);
    expect(right[0]).toBeCloseTo(-0.5, 12);
    expect(field(await run(balancing, ''), 'Left plane correction')).toMatch(/g at/);
  });

  it('finds the running-speed peaks in a vibration recording', async () => {
    const result = await run(vibration, (vibration.input as { sample: string }).sample, { rpm: 1470 });
    const labels = result.fields?.map((f) => f.label).join(' ') ?? '';
    expect(labels).toMatch(/24\.\d+ Hz \(1×\)|24\.\d+ Hz \(1\.0\d*×\)/);
    expect(field(result, 'Zone')).toBeTruthy();
  });

  it('checks DXF drawings', async () => {
    const dxf = [
      '0',
      'SECTION',
      '2',
      'HEADER',
      '9',
      '$INSUNITS',
      '70',
      '1',
      '0',
      'ENDSEC',
      '0',
      'SECTION',
      '2',
      'ENTITIES',
      '0',
      'LINE',
      '8',
      '0',
      '10',
      '0',
      '20',
      '0',
      '11',
      '10',
      '21',
      '0',
      '0',
      'LINE',
      '8',
      '0',
      '10',
      '10',
      '20',
      '0',
      '11',
      '0',
      '21',
      '0',
      '0',
      'ENDSEC',
      '0',
      'EOF',
    ].join('\n');
    expect(parseDxf(dxf).entities).toHaveLength(2);
    const result = await run(drawingChecker, dxf);
    const text = result.fields?.map((f) => `${f.label}: ${f.value}`).join('\n') ?? '';
    expect(text).toContain('expected millimetres');
    expect(text).toContain('Duplicate lines');
    expect(result.preview?.kind).toBe('svg');
  });
});
