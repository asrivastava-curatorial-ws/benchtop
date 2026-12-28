/** Video Studio in a browser: what the hand does on the time line and in the picture.  The engine itself is tested in Rust and by the desktop checks. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopVideo: any;
}
test.use({ viewport: { width: 1500, height: 1000 }, launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } });

/** 75 frames, 25 a second; the left half gets lighter by 2.6 steps of grey with every frame. */
const FILM = { name: 'Lighter.webm', mimeType: 'video/webm', buffer: readFileSync(new URL('./fixtures/film.webm', import.meta.url)) };
/** Where the lanes begin, beside the heads of the tracks. */
const RULER = 34;

async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopVideo = null;
  });
  await page.goto('./#/tool/video-studio');
  await expect(page.getByTestId('vd-stage')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!(globalThis as unknown as Hook).__benchtopVideo)).toBe(true);
  return page.locator('.vd-studio');
}
async function open(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open films, pictures, sounds…' }).click();
  await (await chooser).setFiles(files);
}
async function withFilm(page: Page): Promise<Locator> {
  const tool = await start(page);
  await open(page, [FILM]);
  await expect.poll(() => rows(page)).toEqual({ 'Over it': [], Film: [[0, 75, 0]], Sound: [], Music: [] });
  await expect.poll(() => page.evaluate(() => Object.keys((globalThis as unknown as Hook).__benchtopVideo.sounds).length)).toBe(1);
  return tool;
}
/** Where the clips lie: [first frame, frames, first second of the file]. */
const rows = (page: Page): Promise<Record<string, [number, number, number][]>> =>
  page.evaluate(() => {
    const d = (globalThis as unknown as Hook).__benchtopVideo;
    return Object.fromEntries(
      d.project.tracks.map((t: { name: string; clips: { at: number; length: number; from: number }[] }) => [t.name, t.clips.map((c) => [c.at, c.length, Math.round(c.from * 100) / 100])]),
    );
  });
const goTo = (page: Page, frame: number) => page.evaluate((f) => (globalThis as unknown as Hook).__benchtopVideo.goTo(f), frame);
/** The colour in the picture at a place given in parts of it, once the picture is the one asked for. */
async function colour(page: Page, x: number, y: number): Promise<number[]> {
  const read = () =>
    page.evaluate(
      ([px, py]) => {
        const d = (globalThis as unknown as Hook).__benchtopVideo;
        const p = d.picture;
        if (!p || p.frame !== d.frame || d.dirty || d.busy) return null;
        const i = (Math.floor(py * p.height) * p.width + Math.floor(px * p.width)) * 4;
        return [...p.data.slice(i, i + 4)] as number[];
      },
      [x, y] as const,
    );
  let got: number[] | null = null;
  await expect
    .poll(async () => {
      got = await read();
      return got !== null;
    })
    .toBe(true);
  return got ?? [];
}
/** A place on the time line, by frame and track. */
async function place(page: Page, frame: number, track: string, down = 0.6): Promise<[number, number]> {
  const box = await page.locator('.vd-lanes canvas').boundingBox();
  const p = await page.evaluate(
    ([f, name, part, ruler]) => {
      const d = (globalThis as unknown as Hook).__benchtopVideo;
      let y = Number(ruler) + (d.project.captions.lines.length ? 24 : 0);
      for (const t of d.project.tracks) {
        if (t.name === name) return [d.x(f), y + t.height * Number(part)];
        y += t.height;
      }
      return [0, 0];
    },
    [frame, track, down, RULER] as const,
  );
  return [(box?.x ?? 0) + p[0], (box?.y ?? 0) + p[1]];
}
async function drag(page: Page, from: readonly [number, number], to: readonly [number, number], keys: readonly string[] = []): Promise<void> {
  await page.mouse.move(...from);
  for (const k of keys) await page.keyboard.down(k);
  await page.mouse.down();
  await page.mouse.move((from[0] * 2 + to[0]) / 3, (from[1] * 2 + to[1]) / 3);
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
  for (const k of keys) await page.keyboard.up(k);
}

test('a film gives its size, its sound and exactly the frame that is asked for', async ({ page }) => {
  const tool = await withFilm(page);
  expect(await page.evaluate(() => ((p) => [p.width, p.height, p.rate, p.name])((globalThis as unknown as Hook).__benchtopVideo.project))).toEqual([160, 90, [25, 1], 'Lighter']);
  for (const f of [0, 1, 17, 18, 40, 73]) {
    await goTo(page, f);
    const [g] = await colour(page, 0.25, 0.5);
    // Full range from the film's limited one.
    const want = ((20 + f * 2.6 - 16) * 255) / 219;
    expect(Math.abs(g - want), `frame ${f} is ${g}, not ${want}`).toBeLessThan(2.2);
  }
  await goTo(page, 0);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(tool.getByLabel('Time', { exact: true })).toHaveValue('0:01.01');
  await page.keyboard.press('End');
  await expect(tool.getByLabel('Time', { exact: true })).toHaveValue('0:03.00');
  await tool.getByLabel('Time', { exact: true }).fill('30f');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => (globalThis as unknown as Hook).__benchtopVideo.frame)).toBe(30);
  // It plays, and the space bar plays even after a click on a button.
  await tool.getByRole('button', { name: 'To the beginning' }).click();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopVideo.frame)).toBeGreaterThan(5);
  await page.keyboard.press('Space');
  await expect(tool.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('clips are cut, trimmed, moved and brought back', async ({ page }) => {
  const tool = await withFilm(page);
  await goTo(page, 30);
  await page.keyboard.press('s');
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [30, 45, 1.2],
  ]);
  // The blade cuts where one clicks.
  await page.keyboard.press('b');
  await page.mouse.click(...(await place(page, 50, 'Film')));
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [30, 20, 1.2],
    [50, 25, 2],
  ]);
  await page.keyboard.press('v');
  await page.mouse.click(...(await place(page, 40, 'Film')));
  // The end of the middle clip goes left; with Shift what follows comes along.
  await drag(page, await place(page, 50, 'Film').then(([x, y]) => [x - 3, y] as const), await place(page, 45, 'Film').then(([x, y]) => [x - 3, y] as const));
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [30, 15, 1.2],
    [50, 25, 2],
  ]);
  await page.keyboard.press('Control+z');
  await drag(page, await place(page, 50, 'Film').then(([x, y]) => [x - 3, y] as const), await place(page, 45, 'Film').then(([x, y]) => [x - 3, y] as const), ['Shift']);
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [30, 15, 1.2],
    [45, 25, 2],
  ]);
  await page.keyboard.press('Control+z');
  // Moved to the track above it, past the end; then deleted, with and without closing the gap.
  await drag(page, await place(page, 60, 'Film'), await place(page, 70, 'Over it'));
  expect(await rows(page)).toMatchObject({
    'Over it': [[60, 25, 2]],
    Film: [
      [0, 30, 0],
      [30, 20, 1.2],
    ],
  });
  await page.keyboard.press('Control+z');
  await page.mouse.click(...(await place(page, 40, 'Film')));
  await page.keyboard.press('Delete');
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [50, 25, 2],
  ]);
  await goTo(page, 40);
  await page.keyboard.press('Delete');
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [30, 25, 2],
  ]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Shift+Delete');
  expect((await rows(page)).Film).toEqual([
    [0, 30, 0],
    [30, 25, 2],
  ]);
  // In and Out, cut out; Q and W cut away what lies on one side.
  await goTo(page, 10);
  await page.keyboard.press('i');
  await goTo(page, 20);
  await page.keyboard.press('o');
  await expect(tool.getByTestId('vd-range')).toHaveText('In 0:00.10, Out 0:00.20');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  expect((await rows(page)).Film).toEqual([
    [0, 10, 0],
    [10, 10, 0.8],
    [20, 25, 2],
  ]);
  await goTo(page, 30);
  await page.keyboard.press('q');
  expect((await rows(page)).Film.slice(2)).toEqual([[20, 15, 2.4]]);
  await goTo(page, 25);
  await page.keyboard.press('w');
  expect((await rows(page)).Film.slice(2)).toEqual([[20, 5, 2.4]]);
  // Copied behind the line, everything else makes room.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await goTo(page, 0);
  await page.keyboard.press('Control+Shift+V');
  expect((await rows(page)).Film.map((c) => c[0])).toEqual([0, 10, 20, 25, 35, 45]);
  // Back to the empty project, and on again to where it was.
  for (let i = 0; i < 25; i++) await page.keyboard.press('Control+z');
  expect((await rows(page)).Film).toEqual([]);
  for (let i = 0; i < 25; i++) await page.keyboard.press('Control+Shift+Z');
  expect((await rows(page)).Film.map((c) => c[0])).toEqual([0, 10, 20, 25, 35, 45]);
  // Slip: the same place, another part of the film.
  await page.evaluate(() => {
    const d = (globalThis as unknown as Hook).__benchtopVideo;
    const c = d.project.tracks[1].clips[0];
    d.edit('x', (p: { tracks: object[] }) => ({ ...p, tracks: p.tracks.map((t, i) => (i === 1 ? { ...t, clips: [{ ...c, at: 10, length: 20, from: 1 }], cuts: [] } : t)) }));
  });
  await page.keyboard.press('y');
  await drag(page, await place(page, 25, 'Film'), await place(page, 15, 'Film'));
  expect((await rows(page)).Film).toEqual([[10, 20, 1.4]]);
});

test('a dissolve mixes both sides, and a title lies over them', async ({ page }) => {
  const tool = await withFilm(page);
  // The first second, then the last one.
  await page.evaluate(() => {
    const d = (globalThis as unknown as Hook).__benchtopVideo;
    const c = d.project.tracks[1].clips[0];
    const clips = [
      { ...c, id: 'a', at: 0, length: 25, from: 0.4 },
      { ...c, id: 'b', at: 25, length: 25, from: 1.6 },
    ];
    d.edit('x', (p: { tracks: object[] }) => ({ ...p, tracks: p.tracks.map((t, i) => (i === 1 ? { ...t, clips } : t)) }));
  });
  await goTo(page, 25);
  await page.keyboard.press('k');
  await tool.getByRole('tab', { name: 'Transitions' }).click();
  expect(await page.evaluate(() => (globalThis as unknown as Hook).__benchtopVideo.project.tracks[1].cuts.map((c: { kind: string; length: number }) => [c.kind, c.length]))).toEqual([
    ['dissolve', 20],
  ]);
  const [mid] = await colour(page, 0.25, 0.5);
  const at = (frame: number) => ((20 + frame * 2.6 - 16) * 255) / 219;
  // Frame 35 of the film goes over into frame 40 at the middle.
  expect(Math.abs(mid - (at(35) + at(40)) / 2)).toBeLessThan(6);
  await goTo(page, 17);
  expect(Math.abs((await colour(page, 0.25, 0.5))[0] - (at(27) * 0.875 + at(32) * 0.125))).toBeLessThan(6);

  // A title: written, moved with the hand, turned by a number.
  await goTo(page, 0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await expect.poll(() => rows(page).then((r) => r['Over it'].length)).toBe(1);
  await tool.getByRole('tab', { name: 'Text' }).click();
  await tool.locator('.vd-inspector textarea').fill('Hello\nfrom VITM');
  await goTo(page, 60);
  const bright = () =>
    page.evaluate(() => {
      const p = (globalThis as unknown as Hook).__benchtopVideo.picture;
      let [x, y, n] = [0, 0, 0];
      for (let i = 0; i < p.data.length; i += 4)
        if (p.data[i] > 200 && p.data[i + 1] > 200 && p.data[i + 2] > 200) {
          x += (i / 4) % p.width;
          y += Math.floor(i / 4 / p.width);
          n++;
        }
      return n ? [x / n / p.width, y / n / p.height, n] : [0, 0, 0];
    });
  await expect.poll(async () => (await bright())[2]).toBeGreaterThan(50);
  const before = await bright();
  const stage = await page.getByTestId('vd-picture').boundingBox();
  if (!stage) throw new Error('no picture');
  const middle = [stage.x + stage.width / 2, stage.y + stage.height / 2] as const;
  await page.keyboard.down('Control');
  await drag(page, middle, [middle[0] + stage.width * 0.2, middle[1] - stage.height * 0.2]);
  await page.keyboard.up('Control');
  await expect.poll(async () => Math.abs((await bright())[0] - before[0] - 0.2)).toBeLessThan(0.02);
  expect(Math.abs((await bright())[1] - before[1] + 0.2)).toBeLessThan(0.02);
  await expect(tool).toContainText('Text');
  // A corner makes it larger.
  const size = () => page.evaluate(() => (globalThis as unknown as Hook).__benchtopVideo.current.look.scale);
  const corner = await tool.locator('.vd-handle').nth(2).boundingBox();
  if (!corner) throw new Error('no handle');
  await drag(page, [corner.x + corner.width / 2, corner.y + corner.height / 2], [corner.x + 40, corner.y + 30]);
  expect(await size()).toBeGreaterThan(1.1);
});

test('values move with keys', async ({ page }) => {
  const tool = await withFilm(page);
  await page.mouse.click(...(await place(page, 40, 'Film')));
  await tool.getByRole('tab', { name: 'Picture' }).click();
  await goTo(page, 0);
  await tool.getByRole('button', { name: 'Opacity: add a key here' }).click();
  await goTo(page, 50);
  const field = tool.getByLabel('Opacity, value').or(tool.locator('.vd-key', { hasText: 'Opacity' }).locator('input:not([type=range])'));
  await field.first().fill('0');
  await page.keyboard.press('Enter');
  await expect(tool.getByRole('button', { name: 'Opacity: remove the key here' })).toBeVisible();
  await goTo(page, 25);
  const v = await page.evaluate(() => {
    const d = (globalThis as unknown as Hook).__benchtopVideo;
    return d.sceneAt(25, 160, 90).layers[0].opacity;
  });
  expect(v).toBeCloseTo(0.5, 2);
  await tool.getByRole('button', { name: 'Opacity: key before' }).click();
  await expect(tool.getByLabel('Time', { exact: true })).toHaveValue('0:00.00');
});

test('captions come from a file, are changed and are seen in the picture', async ({ page }) => {
  const tool = await withFilm(page);
  await tool.getByRole('tab', { name: 'Captions' }).click();
  const chooser = page.waitForEvent('filechooser');
  await tool.getByRole('button', { name: /Open SRT/ }).click();
  await (await chooser).setFiles([
    { name: 'a.srt', mimeType: 'application/x-subrip', buffer: Buffer.from('1\n00:00:00,400 --> 00:00:01,600\nTouch it\n\n2\n00:00:01,800 --> 00:00:02,800\nTurn it\n') },
  ]);
  await expect(tool.locator('.vd-lines li')).toHaveCount(2);
  // Large enough for letters to be seen.
  await page.evaluate(() => (globalThis as unknown as Hook).__benchtopVideo.edit('x', (p: object) => ({ ...p, width: 960, height: 540 })));
  await goTo(page, 20);
  const white = () =>
    page.evaluate(() => {
      const p = (globalThis as unknown as Hook).__benchtopVideo.picture;
      let n = 0;
      for (let i = p.width * Math.floor(p.height * 0.6) * 4; i < p.data.length; i += 4) if (p.data[i] > 235 && p.data[i + 2] > 235) n++;
      return n;
    });
  await expect.poll(white).toBeGreaterThan(20);
  await goTo(page, 42);
  await expect.poll(white).toBe(0);
  await tool.getByLabel('Text', { exact: true }).nth(1).fill('Turn it round');
  await page.keyboard.press('Tab');
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopVideo.project.captions.lines.map((l: { text: string }) => l.text))).toEqual(['Touch it', 'Turn it round']);
  const save = page.waitForEvent('download');
  await tool.getByRole('button', { name: /Save.*SRT/ }).click();
  const path = await (await save).path();
  expect(readFileSync(path, 'utf-8')).toContain('00:00:01,800 --> 00:00:02,800\nTurn it round');
});

test('the sound follows the cut, and can be saved alone', async ({ page }) => {
  const tool = await withFilm(page);
  await goTo(page, 25);
  await page.keyboard.press('q');
  expect((await rows(page)).Film).toEqual([[0, 50, 1]]);
  await page.keyboard.press('Control+Shift+E');
  const dialog = page.getByTestId('vd-export');
  await expect(dialog).toContainText('Films are written by the desktop app.');
  await dialog.getByRole('combobox', { name: 'Format' }).selectOption({ label: 'Sound only, WAV' });
  const save = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const wav = readFileSync(await (await save).path());
  // Two seconds at 44.1 kHz, two channels of 24 bits, with the tone of 440 Hz.
  expect(wav.length).toBe(44 + 88_200 * 6);
  let [cross, last] = [0, 0];
  for (let i = 0; i < 88_200; i++) {
    const v = wav.readIntLE(44 + i * 6, 3);
    if (last < 0 && v >= 0) cross++;
    last = v;
  }
  expect(Math.abs(cross - 880)).toBeLessThan(4);
  await expect(dialog.getByTestId('vd-done')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(tool.getByTestId('vd-stage')).toBeVisible();
});

test('projects are kept, opened again and deleted', async ({ page }) => {
  await withFilm(page);
  await goTo(page, 30);
  await page.keyboard.press('s');
  await page.keyboard.press('Control+s');
  await page.reload();
  const tool = page.locator('.vd-studio');
  await expect
    .poll(() => rows(page).catch(() => null))
    .toMatchObject({
      Film: [
        [0, 30, 0],
        [30, 45, 1.2],
      ],
    });
  await goTo(page, 40);
  expect((await colour(page, 0.25, 0.5))[0]).toBeGreaterThan(100);
  await page.keyboard.press('Control+n');
  const dialog = page.getByTestId('vd-new');
  await dialog.getByLabel('Name').fill('Second');
  await dialog.getByRole('combobox', { name: 'Size' }).selectOption({ index: 2 });
  await dialog.getByRole('button', { name: 'Make it' }).click();
  await expect(tool.getByLabel('Name of the film')).toHaveValue('Second');
  await tool.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Projects…' }).click();
  const list = page.getByTestId('vd-projects');
  await expect(list.locator('li')).toHaveCount(2);
  const first = list.locator('li', { hasText: 'Lighter' });
  await first.getByRole('button', { name: 'Delete' }).click();
  await first.getByRole('button', { name: 'The files stay. Delete?' }).click();
  await expect(list.locator('li')).toHaveCount(1);
});

for (const scheme of ['light', 'dark'] as const)
  test(`it is accessible in the ${scheme} theme`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    const tool = await withFilm(page);
    const see = async (what: string) => {
      const found = await new AxeBuilder({ page }).analyze();
      expect(
        found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`),
        what,
      ).toEqual([]);
    };
    await see('files');
    for (const tab of ['Titles', 'Transitions', 'Captions', 'Marks']) {
      await tool.getByRole('tab', { name: tab }).click();
      await see(tab);
    }
    await page.mouse.click(...(await place(page, 40, 'Film')));
    for (const tab of ['Picture', 'Colours', 'Effects', 'Sound', 'Speed']) {
      await tool.getByRole('tab', { name: tab, exact: true }).click();
      // Everything that can be opened is open.
      const closed = tool.locator('.vd-part > header > button:first-child[aria-expanded=false]');
      while (await closed.count()) await closed.first().click();
      await see(tab);
    }
    await goTo(page, 10);
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    await tool.getByRole('tab', { name: 'Text' }).click();
    await see('a title');
    await page.keyboard.press('Escape');
    for (const [key, id] of [
      ['Control+n', 'vd-new'],
      ['Control+Shift+E', 'vd-export'],
    ]) {
      await page.keyboard.press(key);
      await expect(page.getByTestId(id)).toBeVisible();
      await see(id);
      await page.keyboard.press('Escape');
    }
  });
