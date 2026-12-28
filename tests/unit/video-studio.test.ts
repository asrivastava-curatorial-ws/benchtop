/** Video Studio: keys, cutting, colours, captions, scenes and the sound that goes with them. */
import { describe, expect, it } from 'vitest';
import { linesFrom, readCaptions, toSrt, toVtt } from '../../src/lib/video-studio/captions';
import { effectsAt, newEffect, shakeAt, TRANSITIONS, VIDEO_FX } from '../../src/lib/video-studio/fx';
import { curve, graded, isPlain, LOOKS, look, readCube, tableOf, withLook, writeCube } from '../../src/lib/video-studio/grade';
import { EASES, eased, mostOf, put, toggle, valueAt } from '../../src/lib/video-studio/keys';
import {
  addCut,
  type Clip,
  clock,
  closeGap,
  cutOut,
  cutRange,
  endOf,
  GRADE,
  insert,
  LOOK,
  type Media,
  newClip,
  newProject,
  type Project,
  partOf,
  place,
  readClock,
  removeAndClose,
  secondsAt,
  setSpeed,
  splitAll,
  trim,
} from '../../src/lib/video-studio/model';
import { evenWords, maskPoints, matrixOf, movedAt, sceneAt, type Tools } from '../../src/lib/video-studio/scene';
import { audioOf, changedKey, partFor } from '../../src/lib/video-studio/sound';
import { spoken } from '../../src/lib/video-studio/titles';
import { thin } from '../../src/tools/custom/video-studio';

const film: Media = { id: 'm', name: 'film.mp4', kind: 'film', width: 1920, height: 1080, seconds: 40, fps: 25, audio: true, alpha: false, sound: 's' };
/** A project with 25 frames a second; numbers are [at, length, from]. */
const make = (clips: readonly (readonly [string, number, number, number])[], more: Partial<Project> = {}): Project => {
  const p = newProject('Test', { media: { m: film }, ...more });
  return { ...p, tracks: p.tracks.map((t) => (t.name === 'Film' ? { ...t, id: 'film', clips: clips.map(([id, at, length, from]) => newClip('film', { id, media: 'm', at, length, from })) } : t)) };
};
const row = (p: Project): [number, number, number][] => p.tracks.find((t) => t.id === 'film')?.clips.map((c) => [c.at, c.length, Math.round(c.from * 100) / 100]) ?? [];
const clip = (p: Project, id: string): Clip => {
  const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
  if (!c) throw new Error(`no clip ${id}`);
  return c;
};
const tools: Tools = { table: () => 'table', title: (_t, _l, w, h) => ({ id: 'title', w: w / 2, h: h / 10 }), gradient: () => 'gradient' };

describe('keys', () => {
  it('go from one value to the next', () => {
    const n = [
      { at: 10, v: 0, ease: 'line' as const },
      { at: 20, v: 100, ease: 'hold' as const },
      { at: 30, v: 50, ease: 'line' as const },
    ];
    expect([0, 10, 15, 20, 29, 30, 99].map((f) => valueAt(n, f))).toEqual([0, 0, 50, 100, 100, 50, 50]);
    for (const [e] of EASES) {
      expect(eased(e, 0), e).toBeCloseTo(0, 9);
      expect(eased(e, 1), e).toBeCloseTo(1, 9);
    }
    expect(eased('smooth', 0.5)).toBe(0.5);
    expect(
      mostOf([
        { at: 0, v: 0, ease: 'back' },
        { at: 20, v: 1, ease: 'line' },
      ]),
    ).toBeGreaterThan(1.05);
  });
  it('are set, added and taken away', () => {
    expect(put(3, 5, 7)).toBe(7);
    const one = toggle(3, 5);
    expect(one).toEqual([{ at: 5, v: 3, ease: 'smooth' }]);
    const two = put(one, 9, 8);
    expect(valueAt(two, 7)).toBe(5.5);
    expect(put(two, 9, 4)).toEqual([
      { at: 5, v: 3, ease: 'smooth' },
      { at: 9, v: 4, ease: 'smooth' },
    ]);
    expect(toggle(toggle(two, 5), 9)).toBe(8);
  });
  it('are thinned out without leaving the way', () => {
    const way = Array.from({ length: 101 }, (_, i) => ({ at: i, v: i < 50 ? i / 50 : 1 }));
    const less = thin(way, 0.001);
    expect(less.map((k) => k.at)).toEqual([0, 50, 100]);
  });
});

describe('cutting', () => {
  it('splits and keeps what each part shows', () => {
    const p = splitAll(make([['a', 10, 100, 2]]), 60);
    expect(row(p)).toEqual([
      [10, 50, 2],
      [60, 50, 4],
    ]);
    const back = make([['a', 0, 100, 2]]);
    const q = splitAll({ ...back, tracks: back.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, reverse: true })) })) }, 25);
    // Backwards the first part shows the end of the file's part.
    expect(row(q)).toEqual([
      [0, 25, 5],
      [25, 75, 2],
    ]);
    const [l, r] = q.tracks[1].clips;
    expect(secondsAt(q, l, 0)).toBeCloseTo(2 + 99 / 25);
    expect(secondsAt(q, r, 99)).toBeCloseTo(2);
  });
  it('moves keys with the part they belong to', () => {
    const p = make([['a', 0, 100, 0]]);
    const c = {
      ...clip(p, 'a'),
      look: {
        ...LOOK,
        x: [
          { at: 0, v: 0, ease: 'line' as const },
          { at: 100, v: 1, ease: 'line' as const },
        ],
      },
    };
    const right = partOf(p, c, 40, 100);
    expect(right && valueAt(right.look.x, 0)).toBeCloseTo(0.4);
    expect(right?.from).toBeCloseTo(1.6);
  });
  it('lays a clip over others and opens room when asked', () => {
    const p = make([
      ['a', 0, 100, 0],
      ['b', 100, 50, 5],
    ]);
    const over = place(p, [{ track: 'film', clip: newClip('film', { id: 'c', media: 'm', at: 80, length: 40, from: 10 }) }]);
    expect(row(over)).toEqual([
      [0, 80, 0],
      [80, 40, 10],
      [120, 30, 5.8],
    ]);
    const inside = insert(p, 50, 40, [{ track: 'film', clip: newClip('film', { id: 'c', media: 'm', at: 50, length: 40, from: 10 }) }]);
    expect(row(inside)).toEqual([
      [0, 50, 0],
      [50, 40, 10],
      [90, 50, 2],
      [140, 50, 5],
    ]);
  });
  it('closes gaps', () => {
    const p = make([
      ['a', 0, 50, 0],
      ['b', 50, 50, 5],
      ['c', 120, 50, 9],
    ]);
    expect(row(removeAndClose(p, new Set(['a'])))).toEqual([
      [0, 50, 5],
      [70, 50, 9],
    ]);
    expect(row(closeGap(p, 'film', 110))).toEqual([
      [0, 50, 0],
      [50, 50, 5],
      [100, 50, 9],
    ]);
    const cut = cutOut({ ...p, marks: [{ id: 'm', at: 130, name: 'x' }] }, 25, 75);
    expect(row(cut)).toEqual([
      [0, 25, 0],
      [25, 25, 6],
      [70, 50, 9],
    ]);
    expect(cut.marks[0].at).toBe(80);
  });
  it('trims in five ways', () => {
    const p = make([
      ['a', 0, 50, 2],
      ['b', 50, 50, 10],
      ['c', 100, 50, 20],
    ]);
    // An edge does not run over its neighbour, nor out of the file.
    expect(row(trim(p, 'b', 'end', 20, 'trim'))).toEqual(row(p));
    expect(row(trim(p, 'b', 'end', -20, 'trim'))[1]).toEqual([50, 30, 10]);
    expect(row(trim(p, 'b', 'start', 10, 'trim'))[1]).toEqual([60, 40, 10.4]);
    expect(row(trim(p, 'b', 'end', -20, 'ripple'))).toEqual([
      [0, 50, 2],
      [50, 30, 10],
      [80, 50, 20],
    ]);
    expect(row(trim(p, 'b', 'start', 10, 'ripple'))).toEqual([
      [0, 50, 2],
      [50, 40, 10.4],
      [90, 50, 20],
    ]);
    expect(row(trim(p, 'b', 'end', 10, 'roll'))).toEqual([
      [0, 50, 2],
      [50, 60, 10],
      [110, 40, 20.4],
    ]);
    expect(row(trim(p, 'b', 'end', 25, 'slip'))[1]).toEqual([50, 50, 9]);
    expect(row(trim(p, 'b', 'end', 10, 'slide'))).toEqual([
      [0, 60, 2],
      [60, 50, 10],
      [110, 40, 20.4],
    ]);
    // The first clip begins two seconds into the file: it can grow by fifty frames, but time begins at 0.
    expect(row(trim(make([['a', 100, 50, 2]]), 'a', 'start', -80, 'trim'))).toEqual([[50, 100, 0]]);
  });
  it('changes the speed and with it the length', () => {
    const p = make([
      ['a', 0, 100, 0],
      ['b', 100, 50, 10],
    ]);
    const fast = setSpeed(p, 'a', 2, true);
    expect(row(fast)).toEqual([
      [0, 50, 0],
      [50, 50, 10],
    ]);
    expect(secondsAt(fast, clip(fast, 'a'), 25)).toBeCloseTo(2);
    // Without moving the rest it only grows into free room.
    expect(row(setSpeed(p, 'a', 0.5, false))[0]).toEqual([0, 100, 0]);
  });
  it('keeps transitions only where their clips meet', () => {
    const p = addCut(
      make([
        ['a', 0, 50, 5],
        ['b', 50, 50, 10],
      ]),
      'a',
      'end',
      'dissolve',
      20,
    );
    const t = p.tracks.find((x) => x.id === 'film');
    expect(t && cutRange(t, t.cuts[0])).toEqual({ from: 40, to: 60 });
    expect(trim(p, 'b', 'start', 5, 'trim').tracks.find((x) => x.id === 'film')?.cuts).toHaveLength(0);
    expect(trim(p, 'a', 'end', 5, 'roll').tracks.find((x) => x.id === 'film')?.cuts).toHaveLength(1);
    const alone = addCut(p, 'b', 'end', 'black', 12).tracks.find((x) => x.id === 'film');
    expect(alone && cutRange(alone, alone.cuts[1])).toEqual({ from: 88, to: 100 });
  });
  it('reads and writes the clock', () => {
    const p = { rate: [25, 1] as const };
    expect([0, 24, 25, 1501, 90_000].map((f) => clock(p, f))).toEqual(['0:00.00', '0:00.24', '0:01.00', '1:00.01', '1:00:00.00']);
    expect(['1:00.01', '90', '250f', '1:00:00.00', 'x'].map((t) => readClock(p, t))).toEqual([1501, 2250, 250, 90_000, null]);
  });
});

describe('colours', () => {
  it('change nothing at rest and what they say otherwise', () => {
    expect(isPlain(GRADE)).toBe(true);
    const same = graded(GRADE, null);
    for (const c of [
      [0, 0, 0],
      [0.2, 0.5, 0.9],
      [1, 1, 1],
    ] as const)
      for (const [i, v] of same(c[0], c[1], c[2]).entries()) expect(v).toBeCloseTo(c[i], 6);
    const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const f = (g: Partial<typeof GRADE>) => graded({ ...GRADE, ...g }, null);
    const mid = [0.45, 0.45, 0.45] as const;
    expect(f({ exposure: 1 })(...mid)[0]).toBeGreaterThan(0.55);
    const warm = f({ temperature: 60 })(...mid);
    expect(warm[0]).toBeGreaterThan(warm[2] + 0.08);
    expect(Math.abs(lum(warm) - 0.45)).toBeLessThan(0.02);
    const grey = f({ saturation: -100 })(0.9, 0.2, 0.1);
    expect(grey[0]).toBeCloseTo(grey[2], 5);
    // Shadows lift the dark, and leave white where it is.
    expect(f({ shadows: 60 })(0.15, 0.15, 0.15)[0]).toBeGreaterThan(0.22);
    expect(f({ shadows: 60 })(1, 1, 1)[0]).toBeCloseTo(1, 2);
    expect(f({ highlights: -60 })(0.8, 0.8, 0.8)[0]).toBeLessThan(0.72);
    // A wheel towards the right adds red, and keeps the brightness.
    const red = f({ gain: { x: 0.6, y: 0, level: 0 } })(...mid);
    expect(red[0]).toBeGreaterThan(red[1]);
    expect(Math.abs(lum(red) - 0.45)).toBeLessThan(0.02);
    // Steps never go back: a brighter grey stays brighter.
    for (const l of LOOKS) {
      const g = graded(withLook(l.grade), null);
      let last = -1;
      for (let i = 0; i <= 32; i++) {
        const v = lum(g(i / 32, i / 32, i / 32));
        expect(v, `${l.name} at ${i}`).toBeGreaterThanOrEqual(last - 1e-3);
        last = v;
      }
    }
  });
  it('go into a table and out of files', () => {
    const g = withLook({ contrast: 30, temperature: 20 });
    const t = tableOf(g);
    const exact = graded(g, null)(0.31, 0.62, 0.44);
    for (const [i, v] of look(t, 0.31, 0.62, 0.44).entries()) expect(Math.abs(v - exact[i])).toBeLessThan(0.006);
    const back = readCube(writeCube(t, 'Test'));
    expect(back.size).toBe(33);
    expect(Math.abs(back.data[1000] - t.data[1000])).toBeLessThan(1e-5);
    const line = readCube('LUT_1D_SIZE 3\n0 0 0\n0.25 0.5 0.5\n1 1 1\n');
    expect(look(line, 0.5, 0.5, 0.5).map((v) => Math.round(v * 100))).toEqual([25, 50, 50]);
    expect(() => readCube('hello')).toThrow(/no colour table/);
    expect(() => readCube('LUT_3D_SIZE 4\n0 0 0')).toThrow(/not complete/);
    const smooth = curve([
      [0, 0],
      [0.25, 0.4],
      [1, 1],
    ]);
    expect(smooth(0.25)).toBeCloseTo(0.4);
    expect(smooth(0.6)).toBeGreaterThan(0.4);
  });
});

describe('captions', () => {
  const p = { rate: [25, 1] as const };
  it('come from files and go into them', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,500\nHello <i>there</i>\n\n2\n00:00:03,040 --> 00:00:05,000\nTwo\nlines\n';
    const l = readCaptions(p, srt);
    expect(l.map((x) => [x.at, x.to, x.text])).toEqual([
      [25, 63, 'Hello there'],
      [76, 125, 'Two\nlines'],
    ]);
    expect(readCaptions(p, toVtt(p, l)).map((x) => [x.at, x.to, x.text])).toEqual(l.map((x) => [x.at, x.to, x.text]));
    expect(toSrt(p, l)).toContain('00:00:03,040 --> 00:00:05,000');
  });
  it('are made from words, broken where one can read them', () => {
    const say = 'The museum opened its new gallery today. Visitors can touch, turn and build things there, and many came with their children.'.split(' ');
    const lines = linesFrom(
      p,
      say.map((text, i) => ({ at: i * 0.35, to: i * 0.35 + 0.3, text })),
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0].text.replace(/\n/g, ' ')).toBe('The museum opened its new gallery today.');
    for (const [i, l] of lines.entries()) {
      for (const part of l.text.split('\n')) expect(part.length).toBeLessThan(60);
      expect(l.to).toBeGreaterThan(l.at);
      if (lines[i + 1]) expect(l.to).toBeLessThanOrEqual(lines[i + 1].at);
    }
    expect(evenWords('one two three', 0, 100).map((w) => w.text)).toEqual(['one', 'two', 'three']);
  });
});

describe('scenes', () => {
  it('tell where a film lies and which moment it shows', () => {
    const p = make([['a', 10, 100, 2]]);
    const s = sceneAt(p, 35, 960, 540, tools);
    expect(s.layers).toHaveLength(1);
    expect(s.layers[0].from).toEqual({ t: 'film', id: 'm', clip: 'a', at: 3, step: 0.04, size: [960, 540] });
    expect(s.layers[0].m).toEqual([960, 0, -0, 540, 0, 0]);
    expect(sceneAt(p, 5, 960, 540, tools).layers).toHaveLength(0);
  });
  it('lay the first track over the others', () => {
    let p = make([['a', 0, 100, 0]]);
    p = place(p, [{ track: p.tracks[0].id, clip: newClip('title', { at: 0, length: 50, enter: { kind: 'fade', length: 10 } }) }]);
    const kinds = (f: number) => sceneAt(p, f, 960, 540, tools).layers.map((l) => l.from.t);
    expect(kinds(20)).toEqual(['film', 'still']);
    expect(kinds(60)).toEqual(['film']);
    expect(sceneAt(p, 0, 960, 540, tools).layers[1].opacity).toBeLessThan(0.1);
    expect(sceneAt(p, 9, 960, 540, tools).layers[1].opacity).toBeGreaterThan(0.9);
    expect(sceneAt({ ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, solo: true } : t)) }, 20, 960, 540, tools).layers.map((l) => l.from.t)).toEqual(['still']);
  });
  it('mix two clips where they meet, with frames from beyond their ends', () => {
    const p = addCut(
      make([
        ['a', 0, 50, 2],
        ['b', 50, 50, 10],
      ]),
      'a',
      'end',
      'dissolve',
      20,
    );
    const from = sceneAt(p, 55, 960, 540, tools).layers[0].from;
    if (from.t !== 'mix') throw new Error('no mix');
    expect(from.p).toBeCloseTo(15.5 / 20);
    expect(from.a[0].from).toMatchObject({ at: 2 + 55 / 25, clip: 'a' });
    expect(from.b[0].from).toMatchObject({ at: 10 + 5 / 25, clip: 'b' });
    const early = sceneAt(p, 45, 960, 540, tools).layers[0].from;
    expect(early.t === 'mix' && early.b[0].from).toMatchObject({ at: 10 - 5 / 25 });
  });
  it('turn, mirror and mask as told', () => {
    const m = matrixOf({ cx: 100, cy: 50, w: 40, h: 20, turn: 90 });
    expect(m.map((v) => Math.round(v * 100) / 100 + 0)).toEqual([0, 40, -20, 0, 110, 30]);
    const c = newClip('picture', { mask: { kind: 'box', x: 0.5, y: 0.5, w: 0.5, h: 1, turn: 0, points: [], feather: 0, invert: false } });
    expect(maskPoints(c, 0, 2)).toEqual([
      [0.25, 0],
      [0.75, 0],
      [0.75, 1],
      [0.25, 1],
    ]);
    expect(movedAt(newClip('title', { length: 50, leave: { kind: 'fade', length: 10 } }), 49).opacity).toBeLessThan(0.1);
  });
  it('read films no larger than they are seen', () => {
    const p = make([['a', 0, 100, 0]]);
    const small = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, look: { ...LOOK, scale: 0.25 } })) })) };
    expect(sceneAt(small, 0, 1920, 1080, tools).layers[0].from).toMatchObject({ size: [480, 270] });
    const grows = {
      ...p,
      tracks: p.tracks.map((t) => ({
        ...t,
        clips: t.clips.map((c) => ({
          ...c,
          look: {
            ...LOOK,
            scale: [
              { at: 0, v: 0.25, ease: 'line' as const },
              { at: 99, v: 4, ease: 'line' as const },
            ],
          },
        })),
      })),
    };
    expect(sceneAt(grows, 0, 1920, 1080, tools).layers[0].from).toMatchObject({ size: [1920, 1080] });
  });
  it('give every effect numbers, and every transition a name', () => {
    for (const f of VIDEO_FX) {
      const e = newEffect(f.id);
      const got = effectsAt([e], 10, 25);
      if (f.id === 'shake') expect(shakeAt([e], 10, 25)?.scale).toBeGreaterThan(1);
      else expect(got[0]?.a.every(Number.isFinite), f.id).toBe(true);
      expect(effectsAt([{ ...e, on: false }], 10, 25)).toEqual([]);
    }
    expect(VIDEO_FX.length).toBe(24);
    expect(TRANSITIONS.flatMap((g) => g.items).length).toBe(31);
  });
  it('count in titles', () => {
    expect(spoken('{count}', 0, 125, 25)).toBe('5');
    expect(spoken('{count}', 124, 125, 25)).toBe('1');
    expect(spoken('at {clock}', 1525, 3000, 25)).toBe('at 1:01');
  });
});

describe('the sound', () => {
  it('follows the clips, their volume and their transitions', () => {
    let p = make([
      ['a', 0, 50, 2],
      ['b', 50, 50, 10],
    ]);
    p = { ...p, tracks: p.tracks.map((t) => (t.id === 'film' ? { ...t, gain: -3 } : t)) };
    const plain = audioOf(p, () => undefined);
    const track = plain.tracks.find((t) => t.kind === 'sound');
    expect(track?.clips.map((c) => (c.kind === 'sound' ? [c.at, c.length, c.from] : []))).toEqual([
      [0, 88_200, 88_200],
      [88_200, 88_200, 441_000],
    ]);
    expect(plain.tracks.find((t) => t.kind === 'bus')?.gain).toBe(-3);
    const cut = audioOf(addCut(p, 'a', 'end', 'dissolve', 20), () => undefined).tracks[0].clips;
    // Both are heard ten frames longer, over each other.
    expect(cut.map((c) => (c.kind === 'sound' ? [c.at, c.length, c.fadeIn, c.fadeOut] : []))).toEqual([
      [0, 88_200 + 17_640, 0, 35_280],
      [88_200 - 17_640, 88_200 + 17_640, 35_280, 0],
    ]);
  });
  it('waits for a changed speed, and moves its volume with keys', () => {
    const p = setSpeed(make([['a', 0, 100, 4]]), 'a', 2, false);
    const c = clip(p, 'a');
    const key = changedKey(p, c);
    expect(key).toBe('s:44100:485100:2:1');
    expect(partFor(p, c)).toEqual([44_100, 485_100]);
    expect(audioOf(p, () => undefined).tracks.filter((t) => t.kind === 'sound')).toHaveLength(0);
    const made = audioOf(p, (k) => (k === key ? { sound: 'x', frames: 220_500 } : undefined)).tracks[0].clips[0];
    expect(made.kind === 'sound' && [made.sound, made.from, made.length]).toEqual(['x', Math.round((3 * 44_100) / 2), 88_200]);
    const loud = make([['a', 0, 100, 0]]);
    const keyed = audioOf(
      {
        ...loud,
        tracks: loud.tracks.map((t) => ({
          ...t,
          clips: t.clips.map((x) => ({
            ...x,
            gain: [
              { at: 0, v: -20, ease: 'line' as const },
              { at: 50, v: 0, ease: 'line' as const },
            ],
          })),
        })),
      },
      () => undefined,
    );
    expect(keyed.tracks[0].lanes[0].points).toEqual([
      { at: 0, value: -20 },
      { at: 88_200, value: 0 },
    ]);
    expect(endOf(clip(loud, 'a'))).toBe(100);
  });
});
