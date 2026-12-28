/** Audio Studio: what the hand does on the time line, and what is in the files that come out, measured sample by sample. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { unzipSync } from 'fflate';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopAudio: any;
}
test.use({
  viewport: { width: 1400, height: 1000 },
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
});

const RATE = 44100;
async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopAudio = null;
  });
  await page.goto('./#/tool/audio-studio');
  const tool = page.getByTestId('tool');
  await expect(tool.getByTestId('as-empty')).toBeVisible();
  return tool;
}
/** A mono WAV file from a function of time. */
function wav(seconds: number, f: (t: number) => number): Buffer {
  const n = Math.round(RATE * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, f(i / RATE))) * 32767), 44 + i * 2);
  return b;
}
const tone =
  (hz: number, level = 0.5) =>
  (t: number) =>
    level * Math.sin(2 * Math.PI * hz * t);
async function open(page: Page, files: readonly { name: string; buffer: Buffer }[]): Promise<void> {
  const before = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.project.tracks.length as number);
  // A key pressed before the browser watches for the dialog would be lost; the menu takes long enough.
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.as-studio').getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Open sounds/ }).click();
  await (await chooser).setFiles(files.map((f) => ({ name: f.name, mimeType: 'audio/wav', buffer: f.buffer })));
  await page.waitForFunction((n) => (globalThis as unknown as Hook).__benchtopAudio.project.tracks.length === n, before + files.length);
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
}
/** The clips as [track, name, from, to] in seconds. */
const clips = (page: Page): Promise<[number, string, number, number][]> =>
  page.evaluate(() => {
    const p = (globalThis as unknown as Hook).__benchtopAudio.project;
    // biome-ignore lint/suspicious/noExplicitAny: plain data
    return p.tracks.flatMap((t: any, i: number) => t.clips.map((c: any) => [i, c.name, Math.round((c.at / 44100) * 1000) / 1000, Math.round(((c.at + c.length) / 44100) * 1000) / 1000]));
  });
/** A place on the time line, in pixels of the page. */
async function at(page: Page, seconds: number, track: number, part: 'name' | 'body' | 'edge' = 'body'): Promise<[number, number]> {
  const p = await page.evaluate(
    ([s, i]) => {
      const d = (globalThis as unknown as Hook).__benchtopAudio;
      const y = d.project.tracks.slice(0, i).reduce((n: number, t: { height: number }) => n + t.height, 40);
      return [d.x(s * 44100) as number, y as number, d.project.tracks[i].height as number];
    },
    [seconds, track] as const,
  );
  const box = await page.locator('.as-lanes canvas').boundingBox();
  return [(box?.x ?? 0) + p[0], (box?.y ?? 0) + p[1] + (part === 'name' ? 9 : p[2] - 22)];
}
async function drag(page: Page, from: [number, number], to: [number, number], keys: readonly string[] = []): Promise<void> {
  for (const k of keys) await page.keyboard.down(k);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
  await page.mouse.move(...to, { steps: 3 });
  await page.mouse.up();
  for (const k of keys) await page.keyboard.up(k);
}
/** The finished mix between two times, as the engine gives it. */
const mix = (page: Page, from: number, to: number): Promise<{ peak: number; rms: number; hz: number }> =>
  page.evaluate(
    async ([a, b]) => {
      const d = (globalThis as unknown as Hook).__benchtopAudio;
      const out = [new Float32Array(b - a), new Float32Array(b - a)];
      const { sound } = await d.mixDown(a, b);
      out[0].set(sound[0]);
      let [peak, sum, turns, last] = [0, 0, 0, 0];
      for (const v of out[0]) {
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
        if (last < 0 && v >= 0) turns++;
        last = v || Math.abs(last);
      }
      return { peak, rms: Math.sqrt(sum / out[0].length), hz: (turns * 44100) / (b - a) };
    },
    [Math.round(from * RATE), Math.round(to * RATE)] as const,
  );
interface Sound {
  frames: number;
  channels: number;
  bits: number;
  left: Float32Array;
}
function readWav(b: Buffer): Sound {
  const channels = b.readUInt16LE(22);
  const bits = b.readUInt16LE(34);
  let p = 12;
  while (b.toString('latin1', p, p + 4) !== 'data') p += 8 + b.readUInt32LE(p + 4);
  const size = b.readUInt32LE(p + 4);
  const align = (channels * bits) / 8;
  const frames = size / align;
  const left = Float32Array.from({ length: frames }, (_, i) => {
    const q = p + 8 + i * align;
    return bits === 16 ? b.readInt16LE(q) / 32768 : bits === 24 ? b.readIntLE(q, 3) / 8388608 : b.readFloatLE(q);
  });
  return { frames, channels, bits, left };
}
const rms = (x: Float32Array, from: number, to: number): number => {
  let s = 0;
  for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.round((to - from) * RATE));
};
async function save(page: Page, format: string, more: (d: Locator) => Promise<void> = async () => {}): Promise<{ name: string; bytes: Buffer }> {
  await page.keyboard.press('Control+Shift+E');
  const d = page.getByTestId('as-export');
  await d.getByRole('combobox', { name: 'Format' }).selectOption({ label: format });
  await more(d);
  const download = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await download;
  await expect(d.getByTestId('as-done')).toBeVisible();
  const bytes = readFileSync(await file.path());
  await d.getByRole('button', { name: 'Close' }).click();
  return { name: file.suggestedFilename(), bytes };
}

test('sounds are cut, moved, trimmed and faded, and nothing is lost', async ({ page }) => {
  const tool = await start(page);
  await open(page, [
    { name: 'Low.wav', buffer: wav(4, tone(220)) },
    { name: 'High.wav', buffer: wav(3, tone(880)) },
  ]);
  expect(await clips(page)).toEqual([
    [0, 'Low', 0, 4],
    [1, 'High', 0, 3],
  ]);
  // Beats are half a second here: everything snaps to them. A stretch of the first track goes, and the gap closes.
  await drag(page, await at(page, 1, 0), await at(page, 2, 0));
  await expect(tool.getByTestId('as-where')).toHaveText('0:01.000 to 0:02.000');
  await page.keyboard.press('Shift+Delete');
  expect(await clips(page)).toEqual([
    [0, 'Low', 0, 1],
    [0, 'Low', 1, 3],
    [1, 'High', 0, 3],
  ]);
  await page.keyboard.press('Control+z');
  expect(await clips(page)).toEqual([
    [0, 'Low', 0, 4],
    [1, 'High', 0, 3],
  ]);
  // Moved by its name to a later beat.
  await drag(page, await at(page, 1, 1, 'name'), await at(page, 2.02, 1, 'name'));
  expect(await clips(page)).toContainEqual([1, 'High', 1, 4]);
  // Trimmed at its end, and pulled out again: the sound was never cut.
  await drag(page, await at(page, 4, 1), await at(page, 3, 1));
  expect(await clips(page)).toContainEqual([1, 'High', 1, 3]);
  await drag(page, await at(page, 3, 1), await at(page, 3.5, 1));
  expect(await clips(page)).toContainEqual([1, 'High', 1, 3.5]);
  // A copy on the other track, with Alt.
  await drag(page, await at(page, 1.2, 1, 'name'), await at(page, 5.2, 0, 'name'), ['Alt']);
  expect(await clips(page)).toEqual(
    expect.arrayContaining([
      [0, 'High', 5, 7.5],
      [1, 'High', 1, 3.5],
    ]),
  );
  // Fades by their corner; and what is heard follows them.
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  await page.mouse.click(...(await at(page, 0.2, 0, 'name')));
  const [x, y] = await at(page, 0, 0, 'name');
  await drag(page, [x + 4, y + 8], [(await at(page, 1, 0))[0], y + 8]);
  const fade = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.project.tracks[0].clips[0].fadeIn as number);
  expect(Math.abs(fade - RATE)).toBeLessThan(RATE * 0.03);
  await tool.getByRole('button', { name: 'Mute High' }).click();
  const quiet = await mix(page, 0, 0.1);
  const loud = await mix(page, 1.5, 2);
  expect(loud.rms).toBeGreaterThan(0.33);
  expect(quiet.rms).toBeLessThan(loud.rms * 0.25);
  expect(Math.abs(loud.hz - 220)).toBeLessThan(3);
});

test('keys split, copy, paste, mark and loop', async ({ page }) => {
  const tool = await start(page);
  await open(page, [{ name: 'Tone.wav', buffer: wav(4, tone(330)) }]);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('s');
  expect(await clips(page)).toEqual([
    [0, 'Tone', 0, 1],
    [0, 'Tone', 1, 4],
  ]);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(tool.getByTestId('as-where')).toHaveText('0:01.000 to 0:02.000');
  await page.keyboard.press('Control+x');
  expect(await clips(page)).toEqual([
    [0, 'Tone', 0, 1],
    [0, 'Tone', 2, 4],
  ]);
  await page.keyboard.press('End');
  await page.keyboard.press('Control+v');
  expect(await clips(page)).toContainEqual([0, 'Tone', 4, 5]);
  await page.keyboard.press('Home');
  await page.keyboard.press('m');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('l');
  const p = await page.evaluate(() => {
    const q = (globalThis as unknown as Hook).__benchtopAudio.project;
    return { marks: q.marks.length as number, loop: q.loop as { from: number; to: number; on: boolean } };
  });
  expect(p.marks).toBe(1);
  expect(p.loop).toEqual({ from: 0, to: RATE / 2, on: true });
  // Typed bars are found.
  const clock = tool.getByRole('textbox', { name: 'Time', exact: true });
  await clock.fill('2.1.00');
  await clock.press('Enter');
  await expect(clock).toHaveValue('0:02.000');
});

test('changes for good: loudness, length, pitch, silence and generated tones', async ({ page }) => {
  const tool = await start(page);
  await open(page, [{ name: 'Quiet.wav', buffer: wav(2, tone(440, 0.1)) }]);
  const menu = async (name: string) => {
    await tool.getByRole('menuitem', { name: 'Sound', exact: true }).click();
    await tool.getByRole('menuitem', { name }).click();
  };
  await page.mouse.click(...(await at(page, 0.5, 0, 'name')));
  await menu('Normalise to −1 dB');
  await expect.poll(async () => (await mix(page, 0.5, 1)).peak).toBeCloseTo(10 ** (-1 / 20), 2);
  await menu('Length without pitch…');
  const d = page.getByTestId('as-change');
  await d.getByRole('textbox', { name: 'New length' }).fill('150');
  await d.getByRole('button', { name: 'Change', exact: true }).click();
  await expect.poll(async () => (await clips(page))[0][3]).toBe(3);
  expect(Math.abs((await mix(page, 1, 2)).hz - 440)).toBeLessThan(4);
  await menu('Pitch without length…');
  await d.getByRole('textbox', { name: 'Half tones' }).fill('12');
  await d.getByRole('button', { name: 'Change', exact: true }).click();
  await expect.poll(async () => Math.abs((await mix(page, 1, 2)).hz - 880)).toBeLessThan(8);
  expect((await clips(page))[0][3]).toBeCloseTo(3, 1);
  // What was made can be taken back, one step after another.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect.poll(async () => (await mix(page, 0.5, 1)).peak).toBeCloseTo(0.1, 2);
  await page.keyboard.press('End');
  await menu('Generate…');
  const g = page.getByTestId('as-generate');
  await g.getByRole('textbox', { name: 'Length' }).fill('1');
  await g.getByRole('textbox', { name: 'Tone' }).fill('1000');
  await g.getByRole('button', { name: 'Generate' }).click();
  await expect.poll(async () => (await clips(page)).length).toBe(2);
  const made = await mix(page, 2.2, 2.8);
  expect(Math.abs(made.hz - 1000)).toBeLessThan(5);
});

test('effects, a line for the volume and a bus change what is heard', async ({ page }) => {
  const tool = await start(page);
  await open(page, [{ name: 'Two.wav', buffer: wav(4, (t) => 0.3 * Math.sin(2 * Math.PI * 100 * t) + 0.3 * Math.sin(2 * Math.PI * 5000 * t)) }]);
  const before = await mix(page, 1, 2);
  await tool.getByRole('combobox', { name: 'Add an effect' }).selectOption({ label: 'Filter' });
  await tool
    .getByRole('textbox', { name: 'Filter at' })
    .or(tool.getByRole('textbox', { name: 'At', exact: true }))
    .first()
    .fill('400');
  await page.keyboard.press('Enter');
  const low = await mix(page, 1, 2);
  // Only the low tone is left: 0.3 at its peak, and a hundred turns a second.
  expect(Math.abs(before.rms - 0.3)).toBeLessThan(0.01);
  expect(Math.abs(low.rms - 0.212)).toBeLessThan(0.02);
  expect(Math.abs(low.hz - 100)).toBeLessThan(3);
  await tool.getByRole('checkbox', { name: 'Filter on' }).uncheck();
  expect(Math.abs((await mix(page, 1, 2)).rms - 0.3)).toBeLessThan(0.01);
  // The volume line: loud at first, gone at the end.
  await tool.getByRole('combobox', { name: 'What is shown on Two' }).selectOption({ label: 'Volume line' });
  const [x0, y0] = await at(page, 1, 0);
  const [x1] = await at(page, 3, 0);
  await page.mouse.click(x0, y0 - 36);
  await page.mouse.click(x1, y0 + 14);
  const lane = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.project.tracks[0].lanes[0].points as { at: number; value: number }[]);
  expect(lane).toHaveLength(2);
  expect(lane[1].value).toBeLessThan(-40);
  const [early, late] = [await mix(page, 0, 0.5), await mix(page, 3.2, 3.8)];
  expect(late.rms).toBeLessThan(early.rms * 0.02);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  // A bus takes the track, and its fader moves both.
  await tool.getByRole('menuitem', { name: 'Track', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'New bus' }).click();
  await tool.getByRole('tab', { name: 'Mixer' }).click();
  await tool.getByRole('combobox', { name: 'Output of Two' }).selectOption({ label: 'Bus 1' });
  const strip = tool.getByRole('group', { name: 'Bus 1, mixer' });
  await strip.getByRole('textbox', { name: 'Volume of Bus 1' }).fill('-20');
  await page.keyboard.press('Enter');
  expect(Math.abs((await mix(page, 1, 2)).rms - 0.03)).toBeLessThan(0.003);
});

test('files come out as they should: WAV with marks, MP3, tracks in a ZIP, and a loudness that was asked for', async ({ page }) => {
  test.slow();
  await start(page);
  await open(page, [
    { name: 'Left.wav', buffer: wav(3, tone(500, 0.2)) },
    { name: 'Right.wav', buffer: wav(3, tone(1500, 0.1)) },
  ]);
  await page.keyboard.press('Home');
  await page.keyboard.press('m');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('m');
  const a = await save(page, 'WAV, 24 bits', async (d) => {
    await d.getByRole('textbox', { name: 'Room after the end' }).fill('0');
    await d.getByRole('textbox', { name: 'Title' }).fill('Two tones');
  });
  expect(a.name).toBe('Two tones.wav');
  const w = readWav(a.bytes);
  expect([w.channels, w.bits, w.frames]).toEqual([2, 24, 3 * RATE]);
  expect(Math.abs(rms(w.left, 1, 2) - Math.sqrt((0.2 ** 2 + 0.1 ** 2) / 2))).toBeLessThan(0.002);
  // The marks follow the sound, and the size in the header counts them.
  expect(a.bytes.readUInt32LE(4)).toBe(a.bytes.length - 8);
  expect(a.bytes.subarray(44 + 3 * RATE * 6).toString('latin1')).toContain('cue ');
  const f = readWav((await save(page, 'WAV, 32 bits floating')).bytes);
  expect(f.bits).toBe(32);
  expect(Math.abs(rms(f.left, 1, 2) - rms(w.left, 1, 2))).toBeLessThan(1e-4);
  const m = await save(page, 'MP3');
  expect(m.bytes.subarray(0, 3).toString('latin1')).toBe('ID3');
  expect(m.bytes.toString('latin1')).toContain('CHAP');
  // 192 kbit/s for three seconds.
  expect(Math.abs(m.bytes.length - 72000)).toBeLessThan(6000);
  const loud = await save(page, 'WAV, 16 bits', (d) =>
    d
      .getByRole('combobox', { name: 'Loudness' })
      .selectOption({ label: 'Podcast, −16 LUFS' })
      .then(() => {}),
  );
  await page.keyboard.press('Control+Shift+E');
  const d = page.getByTestId('as-export');
  await d.getByRole('combobox', { name: 'What' }).selectOption({ label: 'Every track as its own file' });
  await d.getByRole('combobox', { name: 'Loudness' }).selectOption({ label: 'As it is' });
  const download = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Export', exact: true }).click();
  const zip = unzipSync(readFileSync(await (await download).path()));
  expect(Object.keys(zip)).toEqual(['Two tones/01 Left.wav', 'Two tones/02 Right.wav']);
  const right = readWav(Buffer.from(zip['Two tones/02 Right.wav']));
  expect(Math.abs(rms(right.left, 1, 2) - 0.1 / Math.SQRT2)).toBeLessThan(0.002);
  // -16 LUFS: a tone of 1 kHz with this many dB in both channels has about its RMS + 3 - 0.7.
  const l = readWav(loud.bytes);
  const level = 20 * Math.log10(rms(l.left, 1, 2)) + 3;
  expect(Math.abs(level - -16)).toBeLessThan(1.6);
});

test('notes: a beat of steps, keys on the roll, and a MIDI file that comes back', async ({ page }) => {
  const tool = await start(page);
  await tool.getByRole('button', { name: /^Make a beat/ }).click();
  await tool.getByRole('button', { name: 'Bass drum, step 1', exact: true }).click();
  await tool.getByRole('button', { name: 'Snare, step 5', exact: true }).click();
  await expect(tool.getByRole('button', { name: 'Snare, step 5', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const beat = await mix(page, 0, 0.1);
  expect(beat.peak).toBeGreaterThan(0.15);
  await tool.getByRole('combobox', { name: 'Pattern' }).selectOption('Rock');
  await expect(tool.getByRole('button', { name: 'Bass drum, step 7', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await tool.getByRole('button', { name: 'Repeat 8 times' }).click();
  await tool.getByRole('menuitem', { name: 'Track', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'New instrument' }).click();
  await page.keyboard.press('n');
  const roll = tool.getByTestId('as-roll');
  await expect(roll).toBeVisible();
  const box = await roll.boundingBox();
  if (!box) throw new Error('no roll');
  await page.mouse.click(box.x + 60, box.y + 40);
  await drag(page, [box.x + 172, box.y + 66], [box.x + 260, box.y + 66]);
  const notes = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.project.tracks[1].clips[0].notes as { at: number; length: number; pitch: number }[]);
  expect(notes).toHaveLength(2);
  expect(notes[0]).toMatchObject({ at: 0, length: 0.25 });
  expect(notes[1].at).toBe(2);
  expect(notes[1].length).toBeGreaterThan(1.4);
  expect(notes[0].pitch - notes[1].pitch).toBe(2);
  // Chosen notes move with the arrow keys.
  await page.keyboard.press('ArrowUp');
  expect(await page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.project.tracks[1].clips[0].notes[1].pitch as number)).toBe(notes[1].pitch + 1);
  // The letters are piano keys; what is played while the song runs is written down.
  await tool.getByRole('button', { name: 'Keys play notes' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press(' ');
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.at as number)).toBeGreaterThan(RATE / 4);
  await page.keyboard.down('q');
  await page.waitForTimeout(250);
  await page.keyboard.up('q');
  await page.keyboard.press(' ');
  const played = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.project.tracks[1].clips[0].notes[2] as { at: number; length: number; pitch: number });
  expect(played.pitch).toBe(60);
  expect(played.length).toBeGreaterThan(0.2);
  await page.keyboard.press('Control+z');
  await tool.getByRole('button', { name: 'Keys play notes' }).click();
  const download = page.waitForEvent('download');
  await tool.getByRole('menuitem', { name: 'File', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'Save the notes as MIDI…' }).click();
  const midi = readFileSync(await (await download).path());
  expect(midi.subarray(0, 4).toString('latin1')).toBe('MThd');
  await tool.getByRole('menuitem', { name: 'File', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'New project' }).click();
  await expect(tool.getByTestId('as-empty')).toBeVisible();
  await tool.getByRole('menuitem', { name: 'File', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await tool.getByRole('menuitem', { name: 'Open a MIDI file…' }).click();
  await (await chooser).setFiles({ name: 'Beat.mid', mimeType: 'audio/midi', buffer: midi });
  await expect(tool.getByRole('textbox', { name: 'Name of track 1' })).toHaveValue('Drums 1');
  const back = await page.evaluate(() => {
    const p = (globalThis as unknown as Hook).__benchtopAudio.project;
    // biome-ignore lint/suspicious/noExplicitAny: plain data
    return p.tracks.map((t: any) => [t.instrument.kind, t.clips[0].notes.length]);
  });
  expect(back).toEqual([
    ['drums', 8 * 13],
    [expect.any(String), 2],
  ]);
});

test('records a microphone, keeps the project and finds it again', async ({ page }) => {
  const tool = await start(page);
  await tool.getByRole('button', { name: /^Record A voice/ }).click();
  const mic = page.getByTestId('as-mic');
  await expect(mic.getByRole('combobox', { name: 'For Track 1' })).toBeVisible();
  await mic.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('r');
  await expect(tool.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(2500);
  await page.keyboard.press('r');
  await expect.poll(async () => (await clips(page)).length).toBe(1);
  const [, , from, to] = (await clips(page))[0];
  expect(from).toBeLessThan(0.05);
  expect(to).toBeGreaterThan(1.8);
  expect(to).toBeLessThan(4);
  // The test microphone beeps.
  expect((await mix(page, 0, Math.floor(to * 10) / 10)).peak).toBeGreaterThan(0.02);
  await tool.getByRole('textbox', { name: 'Name of the project' }).fill('My voice');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(tool.getByRole('textbox', { name: 'Name of the project' })).toHaveValue('My voice');
  expect((await clips(page))[0][3]).toBe(to);
  await tool.getByRole('menuitem', { name: 'File', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'New project' }).click();
  await expect(tool.getByTestId('as-empty')).toBeVisible();
  await tool.getByRole('menuitem', { name: 'File', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'Projects…' }).click();
  await page
    .getByTestId('as-projects')
    .getByRole('button', { name: /^My voice/ })
    .click();
  await expect(tool.getByRole('textbox', { name: 'Name of the project' })).toHaveValue('My voice');
});

test('the example plays, and every part can be used without a mouse or good eyes', async ({ page }) => {
  test.slow();
  const tool = await start(page);
  await tool.getByRole('button', { name: /^Look at an example/ }).click();
  await page.keyboard.press(' ');
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopAudio.at as number)).toBeGreaterThan(RATE);
  const level = await page.evaluate(() => Math.max(...(globalThis as unknown as Hook).__benchtopAudio.player.meters));
  expect(level).toBeGreaterThan(0.05);
  await page.keyboard.press(' ');
  await expect(tool.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const tab of ['Effects', 'Notes', 'Mixer', 'Clip', 'Measure']) {
      await tool.getByRole('tab', { name: tab }).click();
      const r = await new AxeBuilder({ page }).include('[data-testid="tool"]').analyze();
      expect(r.violations, `${tab}, ${scheme}: ${JSON.stringify(r.violations.map((v) => [v.id, v.nodes.map((n) => n.html.slice(0, 160))]))}`).toEqual([]);
    }
    for (const [menu, item, id] of [
      ['File', 'Export…', 'as-export'],
      ['File', 'Projects…', 'as-projects'],
      ['Sound', 'Generate…', 'as-generate'],
    ]) {
      await tool.getByRole('menuitem', { name: menu, exact: true }).click();
      await tool.getByRole('menuitem', { name: item }).click();
      const r = await new AxeBuilder({ page }).include(`[data-testid="${id}"]`).analyze();
      expect(r.violations, `${item}, ${scheme}`).toEqual([]);
      await page.keyboard.press('Escape');
    }
  }
});
