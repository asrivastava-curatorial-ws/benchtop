/** Storyboard Studio: script, drawing, order and time, paper, files in and out, figures, and showing it on the network. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopBoard: any;
}
test.use({ viewport: { width: 1500, height: 960 } });

const SCRIPT = `Title: The Beam Engine
Author: Asha Rao

INT. ENGINE HALL - DAY

The great beam rests. Dust in the light.

ASHA
(quietly)
Does it still move?

MR IYER
It has moved since 1785.

EXT. BOILER HOUSE - NIGHT

Steam. A valve opens with a bang.
`;
async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopBoard = null;
  });
  await page.goto('./#/tool/storyboard-studio');
  const tool = page.locator('.sb-studio');
  await expect(tool.getByTestId('sb-canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!(globalThis as unknown as Hook).__benchtopBoard)).toBe(true);
  return tool;
}
/** A look into the board: `f` runs in the page with the studio's desk. */
// biome-ignore lint/suspicious/noExplicitAny: whatever the look gives
const look = <T>(page: Page, f: (d: any) => T): Promise<T> => page.evaluate(`(${f.toString()})(globalThis.__benchtopBoard)`) as Promise<T>;
const order = (page: Page) => look(page, (d) => d.board.scenes.map((s: { shots: { panels: unknown[] }[] }) => s.shots.map((x) => x.panels.length).join('')).join(' '));
/** Draws on the paper; places in parts of the window. */
async function draw(page: Page, tool: Locator, points: [number, number][], steps = 5): Promise<void> {
  const b = await tool.getByTestId('sb-canvas').boundingBox();
  if (!b) throw new Error('no paper');
  const at = ([x, y]: [number, number]) => [b.x + x * b.width, b.y + y * b.height] as const;
  await page.mouse.move(...at(points[0]));
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...at(p), { steps });
  await page.mouse.up();
}
const tab = (tool: Locator, name: string) => tool.getByRole('tablist', { name: 'Storyboard Studio' }).getByRole('tab', { name }).click();
const menu = async (page: Page, name: string, item: string | RegExp) => {
  await page.getByRole('menuitem', { name, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
async function write(page: Page, tool: Locator, text = SCRIPT): Promise<void> {
  await tab(tool, 'Script');
  await tool.getByTestId('sb-script').locator('.cm-content').click();
  await page.keyboard.insertText(text);
}
const saved = async (page: Page, click: () => Promise<void>): Promise<{ name: string; data: Buffer }> => {
  const waiting = page.waitForEvent('download', { timeout: 40_000 });
  await click();
  const d = await waiting;
  return { name: d.suggestedFilename(), data: readFileSync(await d.path()) };
};
/** A plain picture, made in the page. */
const picture = async (page: Page, colour: string, w = 320, h = 180): Promise<Buffer> => {
  const url = await page.evaluate(
    ([c, x, y]) => {
      const e = document.createElement('canvas');
      e.width = Number(x);
      e.height = Number(y);
      const g = e.getContext('2d');
      if (g) {
        g.fillStyle = String(c);
        g.fillRect(0, 0, e.width, e.height);
      }
      return e.toDataURL('image/png');
    },
    [colour, w, h] as const,
  );
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
};
/** A tone as a WAV file. */
const tone = (seconds: number): Buffer => {
  const n = Math.round(seconds * 8000);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 4) * 12000), 44 + i * 2);
  return b;
};
const pick = async (page: Page, click: () => Promise<void>, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void> => {
  const chooser = page.waitForEvent('filechooser');
  await click();
  await (await chooser).setFiles(files);
};
async function addSound(page: Page, tool: Locator, seconds: number, name = 'Hum.wav'): Promise<void> {
  await pick(page, () => tool.getByRole('button', { name: 'Add a sound file…' }).click(), [{ name, mimeType: 'audio/wav', buffer: tone(seconds) }]);
}

test('panels are drawn: pens, shapes, words, choosing, layers, and every step can be taken back', async ({ page }) => {
  const tool = await start(page);
  await draw(page, tool, [
    [0.35, 0.6],
    [0.45, 0.35],
    [0.55, 0.6],
  ]);
  const strokes = () => look(page, (d) => d.own.strokes.map((s: { t: string }) => s.t));
  await expect.poll(strokes).toEqual(['pencil']);
  await page.keyboard.press('b');
  await expect(tool.getByRole('button', { name: 'Brush' })).toHaveAttribute('aria-pressed', 'true');
  await draw(page, tool, [
    [0.3, 0.7],
    [0.6, 0.72],
  ]);
  await page.keyboard.press('r');
  await tool.getByRole('button', { name: 'Filled with: #1f6fbf' }).click();
  await draw(page, tool, [
    [0.62, 0.3],
    [0.7, 0.45],
  ]);
  await expect.poll(strokes).toEqual(['pencil', 'brush', 'box']);
  // What was drawn is on the paper.
  const blue = () =>
    page.evaluate(() => {
      const c = document.querySelector('[data-testid="sb-canvas"]') as HTMLCanvasElement;
      const d = c.getContext('2d')?.getImageData(Math.round(c.width * 0.66), Math.round(c.height * 0.38), 1, 1).data;
      return [...(d ?? [])].slice(0, 3);
    });
  await expect.poll(blue).toEqual([31, 111, 191]);
  // An eraser takes away on its own layer.
  await page.keyboard.press('e');
  await draw(page, tool, [
    [0.61, 0.38],
    [0.71, 0.38],
  ]);
  await expect.poll(blue).toEqual([255, 255, 255]);
  await page.keyboard.press('Control+z');
  await expect.poll(blue).toEqual([31, 111, 191]);
  // Chosen with a loop, moved, and removed.
  await page.keyboard.press('v');
  await draw(page, tool, [
    [0.6, 0.27],
    [0.73, 0.27],
    [0.73, 0.49],
    [0.6, 0.49],
    [0.6, 0.27],
  ]);
  await expect.poll(() => look(page, (d) => [...d.picked])).toEqual([2]);
  const before = await look(page, (d) => d.own.strokes[2].p[0]);
  await draw(page, tool, [
    [0.66, 0.38],
    [0.56, 0.38],
  ]);
  await expect.poll(() => look(page, (d) => d.own.strokes[2].p[0])).toBeLessThan(before - 50);
  await expect.poll(blue).toEqual([255, 255, 255]);
  await page.keyboard.press('Delete');
  await expect.poll(strokes).toEqual(['pencil', 'brush']);
  // Words with a bubble.
  await page.keyboard.press('t');
  await tool.getByRole('radio', { name: 'Speech' }).click();
  await tool.getByTestId('sb-canvas').click({ position: { x: 300, y: 120 } });
  await expect(tool.getByTestId('sb-writing')).toBeFocused();
  await page.keyboard.type('It moves!');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => look(page, (d) => [d.own.strokes[2].text, d.own.strokes[2].bubble])).toEqual(['It moves!', 'speech']);
  // Written once more: the same words are changed.
  await tool.getByTestId('sb-canvas').click({ position: { x: 312, y: 130 } });
  await expect(tool.getByTestId('sb-writing')).toHaveValue('It moves!');
  await expect(tool.getByTestId('sb-writing')).toBeFocused();
  await page.keyboard.type(' Look!');
  await page.keyboard.press('Escape');
  await expect.poll(() => look(page, (d) => d.own.strokes.map((s: { text?: string }) => s.text ?? ''))).toEqual(['', '', 'It moves! Look!']);
  // Layers of their own.
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await tool.getByRole('button', { name: 'New layer' }).click();
  await page.keyboard.press('p');
  await draw(page, tool, [
    [0.4, 0.2],
    [0.5, 0.25],
  ]);
  await expect.poll(() => look(page, (d) => d.panel.layers.map((l: { strokes: unknown[] }) => l.strokes.length))).toEqual([3, 1]);
  await tool.getByRole('button', { name: 'Drawing 2 is locked' }).click();
  await draw(page, tool, [
    [0.4, 0.4],
    [0.5, 0.45],
  ]);
  await expect(page.getByText('The layer “Drawing 2” is locked.')).toBeVisible();
  await tool.getByRole('button', { name: 'Drawing 2 is locked' }).click();
  await tool.getByRole('button', { name: 'Join with the one below' }).click();
  await expect.poll(() => look(page, (d) => d.panel.layers.map((l: { strokes: unknown[] }) => l.strokes.length))).toEqual([4]);
  // It is all still there after the page is opened again.
  await page.waitForTimeout(1200);
  await page.reload();
  await expect.poll(() => look(page, (d) => d?.panel.layers[0].strokes.length)).toBe(4);
});

test('a script is written, seen as pages, made into panels, and followed when it changes', async ({ page }) => {
  const tool = await start(page);
  await write(page, tool);
  const pages = tool.getByRole('region', { name: 'Pages of the script' });
  await expect(pages.locator('.sb-pl').filter({ hasText: 'INT. ENGINE HALL - DAY' })).toBeVisible();
  await expect(tool.getByTestId('sb-script').locator('.cm-line.sb-l-character')).toHaveCount(2);
  await tool.getByRole('tab', { name: 'Voices' }).click();
  await expect(tool.getByRole('row', { name: /MR IYER 1 5/ })).toBeVisible();
  await tool.getByRole('tab', { name: 'Pages (1)' }).click();
  const pdf = await saved(page, () => tool.getByRole('button', { name: 'PDF', exact: true }).click());
  expect(pdf.name).toBe('The Beam Engine.pdf');
  const { PDFDocument } = await import('pdf-lib');
  expect((await PDFDocument.load(pdf.data)).getPageCount()).toBe(2);
  const fdx = await saved(page, () => tool.getByRole('button', { name: 'Final Draft' }).click());
  expect(fdx.data.toString()).toContain('Type="Parenthetical"><Text>(quietly)</Text>');
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await expect.poll(() => order(page)).toBe('111 1');
  await expect(tool.locator('.sb-title')).toHaveText('The Beam Engine');
  await expect(tool.getByRole('button', { name: /^Panel 1B / })).toContainText('ASHA: (quietly) Does it still move?');
  // Another heading and another scene: panels that are there stay.
  await tab(tool, 'Script');
  await tool.getByTestId('sb-script').locator('.cm-line', { hasText: 'BOILER HOUSE' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' LATER');
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('\nINT. OFFICE - DAY\n\nA letter.\n');
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await expect(page.getByText('1 scene was made, 1 heading was changed.')).toBeVisible();
  await expect.poll(() => order(page)).toBe('111 1 1');
  // A name that was used is offered again.
  await tab(tool, 'Script');
  await tool.getByTestId('sb-script').locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nMR');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('MR IYER');
  // The list takes a key only after it could be read.
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
  await expect.poll(() => look(page, (d) => d.board.script.trimEnd().endsWith('\nMR IYER'))).toBe(true);
  // The kind of a line is changed.
  await tool.getByLabel('This line is').selectOption('centred');
  await expect.poll(() => look(page, (d) => d.board.script.trimEnd().endsWith('\n> MR IYER <'))).toBe(true);
  // The scene's lines beside the paper.
  await tab(tool, 'Draw');
  await tool.getByRole('tab', { name: 'Script' }).last().click();
  await expect(tool.locator('.sb-beats li')).toHaveCount(3);
});

test('panels are ordered, parted, copied and timed, and it plays with its sounds and cameras', async ({ page }) => {
  const tool = await start(page);
  await write(page, tool);
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await expect.poll(() => order(page)).toBe('111 1');
  await tool.getByRole('button', { name: /^Panel 1A / }).click();
  await tool.getByRole('button', { name: 'New panel' }).click();
  await expect.poll(() => order(page)).toBe('211 1');
  await expect(tool.getByRole('button', { name: /^Panel 1A-2 / })).toHaveAttribute('aria-pressed', 'true');
  await tool.getByRole('button', { name: 'Shot begins here' }).click();
  await expect.poll(() => order(page)).toBe('1111 1');
  await tool.getByRole('button', { name: 'Join with the shot before' }).click();
  await expect.poll(() => order(page)).toBe('211 1');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(() => order(page)).toBe('211 1');
  // Two chosen, copied and put behind the last.
  await tool.getByRole('button', { name: /^Panel 1B / }).click();
  await tool.getByRole('button', { name: /^Panel 1C / }).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+c');
  await tool.getByRole('button', { name: /^Panel 2A / }).click();
  await page.keyboard.press('Control+v');
  await expect.poll(() => order(page)).toBe('211 3');
  await page.keyboard.press('Control+z');
  // Dragged to another place.
  await tool.getByRole('button', { name: /^Panel 2A / }).dragTo(tool.getByRole('button', { name: /^Panel 1A-1 / }), { targetPosition: { x: 8, y: 60 } });
  await expect
    .poll(() => look(page, (d) => d.board.scenes.map((s: { shots: { panels: { action: string }[] }[] }) => s.shots.map((x) => x.panels[0].action.slice(0, 5)).join())))
    .toEqual(['Steam,The g,,']);
  await page.keyboard.press('Control+z');

  await tab(tool, 'Draw');
  await page.keyboard.press('Home');
  await expect(tool.getByTestId('sb-canvas')).toHaveAttribute('aria-label', 'Panel 1A-1');
  // The edge is drawn: longer by a second and a half.
  const edge = await tool.locator('.sb-edge').first().boundingBox();
  if (!edge) throw new Error('no edge');
  await page.mouse.move(edge.x + 4, edge.y + 20);
  await page.mouse.down();
  await page.mouse.move(edge.x + 4 + 72, edge.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => look(page, (d) => d.board.scenes[0].shots[0].panels[0].seconds)).toBeCloseTo(3.5, 0);
  await tool.getByLabel('Movement').selectOption('Push in');
  await expect.poll(() => look(page, (d) => [d.panel.to.scale, d.place.shot.move])).toEqual([0.6, 'Push in']);
  await tool.getByLabel('Comes in').selectOption('fade');
  await addSound(page, tool, 1.5);
  await expect(tool.locator('.sb-tone')).toHaveText('Hum');
  await expect.poll(() => look(page, (d) => Math.round(d.panel.sounds[0].seconds * 10))).toBe(15);
  // It plays: time runs, and the next panel comes.
  await tool.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(tool.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect.poll(() => look(page, (d) => d.time), { timeout: 8000 }).toBeGreaterThan(0.6);
  await expect.poll(() => look(page, (d) => d.place.index), { timeout: 12_000 }).toBe(1);
  await tool.getByRole('button', { name: 'Stop', exact: true }).click();
  // The film's moment is not the paper: half way into the first panel the camera is nearer.
  await look(page, (d) => d.seek(0));
  await expect(tool.locator('.sb-transport output')).toContainText('0:00.0 /');
  await page.keyboard.press('Space');
  await expect(tool.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(tool.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('the camera and the picture are moved on the paper, and guides lead the pen', async ({ page }) => {
  const tool = await start(page);
  await page.keyboard.press('c');
  await tool.getByRole('radio', { name: 'End' }).click();
  // The tools need less room now, and the paper takes it.
  await page.waitForTimeout(400);
  // The lower right corner of the frame is taken towards the middle.
  const c = await tool.getByTestId('sb-canvas').boundingBox();
  if (!c) throw new Error('no paper');
  const corner = async () => {
    const s = Math.min((c.width - 36) / 1777.8, (c.height - 36) / 1000);
    return [0.5 + (888.9 * s) / c.width, 0.5 + (500 * s) / c.height] as [number, number];
  };
  await draw(page, tool, [await corner(), [0.75, 0.75]]);
  await expect.poll(() => look(page, (d) => [d.panel.from.scale, d.panel.to.scale < 0.7])).toEqual([1, true]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => look(page, (d) => d.panel.to.scale)).toBe(1);
  // With one vanishing point a line held by Shift runs to it.
  await tool.getByLabel('Guides').selectOption('one');
  await page.keyboard.press('n');
  await page.keyboard.down('Shift');
  await draw(page, tool, [
    [0.3, 0.8],
    [0.42, 0.62],
  ]);
  await page.keyboard.up('Shift');
  const off = await look(page, (d) => {
    const [x0, y0, , , , , x1, y1] = d.own.strokes[0].p;
    const [vx, vy] = d.board.guide.points[0];
    return Math.abs((x1 - x0) * (vy - y0) - (y1 - y0) * (vx - x0)) / Math.hypot(vx - x0, vy - y0);
  });
  expect(off).toBeLessThan(2);
  // A picture lies below what is drawn, and is moved with its layer.
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await pick(page, () => tool.getByRole('button', { name: 'Picture…' }).click(), [{ name: 'Hall.png', mimeType: 'image/png', buffer: await picture(page, '#c04020') }]);
  await expect.poll(() => look(page, (d) => d.panel.layers.map((l: { kind: string }) => l.kind))).toEqual(['picture', 'draw']);
  await tool.getByRole('button', { name: 'Hall', exact: true }).click();
  await page.keyboard.press('v');
  await draw(page, tool, [
    [0.5, 0.5],
    [0.6, 0.5],
  ]);
  await expect.poll(() => look(page, (d) => Math.round(d.own.x))).toBeGreaterThan(980);
  // The lines of the guides would lie over the colour.
  await tool.getByLabel('Guides').selectOption('none');
  await page.waitForTimeout(100);
  const red = await page.evaluate(() => {
    const e = document.querySelector('[data-testid="sb-canvas"]') as HTMLCanvasElement;
    return [...(e.getContext('2d')?.getImageData(e.width >> 1, Math.round(e.height * 0.3), 1, 1).data ?? [])].slice(0, 3);
  });
  expect(red).toEqual([192, 64, 32]);
});

test('figures in space become a layer that can be changed later', async ({ page }) => {
  test.setTimeout(90_000);
  const tool = await start(page);
  await menu(page, 'Panel', 'Figures and set…');
  const dialog = page.getByTestId('sb-set');
  await expect(dialog.getByRole('button', { name: 'Put it on the panel' })).toBeEnabled({ timeout: 20_000 });
  await dialog.getByRole('combobox', { name: 'Add' }).selectOption('case');
  await expect(dialog.getByLabel('Chosen')).toContainText('Showcase 1');
  await dialog.getByLabel('Chosen').selectOption({ index: 1 });
  await dialog.getByLabel('Pose').selectOption('Pointing');
  await dialog.getByLabel('Chosen').selectOption({ label: 'The camera' });
  await dialog.getByRole('button', { name: '50 millimetres' }).click();
  await dialog.getByRole('button', { name: 'Put it on the panel' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect
    .poll(() => look(page, (d) => d.panel.layers.map((l: { kind: string; set: { things: unknown[]; camera: { lens: number } } | null }) => [l.kind, l.set?.things.length, l.set?.camera.lens])))
    .toEqual([
      ['set', 1, 50],
      ['draw', undefined, undefined],
    ]);
  // Something is seen, and the paper around it is still white.
  const ink = () =>
    page.evaluate(() => {
      const e = document.querySelector('[data-testid="sb-canvas"]') as HTMLCanvasElement;
      const d = e.getContext('2d')?.getImageData(0, 0, e.width, e.height).data ?? new Uint8ClampedArray();
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 90 && d[i + 1] < 90) n++;
      return n;
    });
  await expect.poll(ink).toBeGreaterThan(400);
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await tool.getByRole('button', { name: 'Figures', exact: true }).click();
  await tool.getByRole('button', { name: 'Change the figures…' }).click();
  await expect(dialog.getByRole('button', { name: 'Change the panel' })).toBeEnabled({ timeout: 20_000 });
  await expect(dialog.getByLabel('Chosen').locator('option')).toHaveCount(4);
});

test('it goes out as sheets, pictures, a time line, slides and a page that plays, and comes back whole', async ({ page, context }) => {
  test.setTimeout(150_000);
  const tool = await start(page);
  await write(page, tool);
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await tab(tool, 'Draw');
  await draw(page, tool, [
    [0.35, 0.6],
    [0.45, 0.35],
    [0.55, 0.6],
  ]);
  await addSound(page, tool, 0.8);
  await tab(tool, 'Sheets');
  await expect(tool.getByRole('img', { name: 'Sheet 1 of 1' })).toBeVisible();
  const pdf = await saved(page, () => tool.getByRole('button', { name: 'Save as PDF' }).click());
  expect(pdf.name).toBe('The Beam Engine.pdf');
  expect(pdf.data.subarray(0, 5).toString()).toBe('%PDF-');
  await tool.getByRole('radio', { name: 'Two-column script' }).click();
  await expect(tool.getByRole('img', { name: 'Sheet 1 of 1' })).toBeVisible();
  await tool.getByRole('radio', { name: 'Pictures with words beside' }).click();
  await expect(tool.getByRole('img', { name: 'Sheet 1 of 2' })).toBeVisible();

  const dialog = page.getByTestId('sb-export');
  const out = async (what: string, button = 'Save') => {
    await tool.locator('.is-top').getByRole('button', { name: 'Export' }).click();
    await dialog.getByRole('radio', { name: what }).click();
    const s = await saved(page, () => dialog.getByRole('button', { name: button, exact: true }).click());
    await page.keyboard.press('Escape');
    return s;
  };
  const cut = unzipSync((await out('For other cutting programs')).data);
  expect(Object.keys(cut).sort()).toEqual([
    'pictures/001_1A.png',
    'pictures/002_1B.png',
    'pictures/003_1C.png',
    'pictures/004_2A.png',
    'read me.txt',
    'sounds/01_Hum.wav',
    'storyboard.edl',
    'storyboard.otio',
    'storyboard.srt',
    'storyboard.xml',
  ]);
  expect(strFromU8(cut['storyboard.srt'])).toContain('Does it still move?');
  const slides = unzipSync((await out('Slides')).data);
  expect(Object.keys(slides).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(5);
  const gif = await out('Animated GIF');
  expect(gif.data.subarray(0, 6).toString()).toBe('GIF89a');
  expect([gif.data.readUInt16LE(6), gif.data.readUInt16LE(8)]).toEqual([480, 270]);

  // The page needs nothing else: it plays, and shows what is said.
  const html = await out('A web page');
  const other = await context.newPage();
  const wrong: string[] = [];
  other.on('pageerror', (e) => wrong.push(String(e)));
  await other.setContent(html.data.toString());
  await expect(other.getByRole('listitem')).toHaveCount(4);
  await other.getByRole('listitem').nth(1).getByRole('button').click();
  await expect(other.locator('#words')).toContainText('ASHA: (quietly) Does it still move?');
  await other.getByRole('button', { name: 'Play' }).click();
  await expect(other.locator('#words')).toContainText('It has moved since 1785.', { timeout: 10_000 });
  expect(wrong).toEqual([]);
  await other.close();

  const board = await out('The whole board');
  const old = await look(page, (d) => d.board.id);
  expect(board.name).toBe('The Beam Engine.benchtop-board');
  await page.keyboard.press('Control+o');
  await pick(page, () => page.getByTestId('sb-open').getByRole('button', { name: 'Open a file…' }).click(), [{ name: 'x.benchtop-board', mimeType: 'application/zip', buffer: board.data }]);
  await expect.poll(() => look(page, (d) => d.board.id)).not.toBe(old);
  await expect
    .poll(() => look(page, (d) => [d.board.name, d.board.scenes[0].shots[0].panels[0].layers[0].strokes.length, d.board.scenes[0].shots[0].panels[0].sounds.length]))
    .toEqual(['The Beam Engine', 1, 1]);
  await page.keyboard.press('Control+o');
  await expect(page.getByTestId('sb-open').getByRole('listitem')).toHaveCount(2);
});

test('the Video Studio takes it: clips with their cameras, sounds and captions', async ({ page }) => {
  test.setTimeout(90_000);
  const tool = await start(page);
  await write(page, tool);
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await tab(tool, 'Draw');
  await page.keyboard.press('Home');
  await tool.getByLabel('Movement').selectOption('Push in');
  await addSound(page, tool, 0.8);
  await expect(tool.locator('.sb-tone')).toHaveText('Hum');
  await page.keyboard.press('ArrowRight');
  await tool.getByLabel('Comes in').selectOption('dissolve');
  await page.evaluate(() => {
    (globalThis as unknown as { __benchtopVideo: unknown }).__benchtopVideo = null;
  });
  await menu(page, 'File', 'On to the Video Studio…');
  const dialog = page.getByTestId('sb-export');
  await dialog.getByRole('checkbox', { name: 'Words as captions' }).check();
  await dialog.getByRole('button', { name: 'Go on' }).click();
  await expect(page.locator('.vd-studio')).toBeVisible({ timeout: 40_000 });
  const film = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('benchtop-documents');
      r.onsuccess = () => ok(r.result);
    });
    const get = <T>(k: string) =>
      new Promise<T>((ok) => {
        const r = db.transaction('docs').objectStore('docs').get(k);
        r.onsuccess = () => ok(r.result as T);
      });
    const id = await get<string>('video-studio:last');
    type Own = { at: number; length: number; look: { scale: unknown }; kind: string };
    type Row = { name: string; kind: string; clips: Own[]; cuts: { kind: string }[] };
    const p = (await get<{ project: { name: string; width: number; height: number; tracks: Row[]; captions: { lines: { text: string }[] } } }>(`video-studio:project:${id}`)).project;
    const t = p.tracks.find((x) => x.name === 'Film');
    return {
      name: p.name,
      size: [p.width, p.height],
      at: t?.clips.map((c) => [c.at, c.length]) ?? [],
      keys: t?.clips.map((c) => (Array.isArray(c.look.scale) ? 'moves' : c.look.scale)),
      cuts: t?.cuts.map((c) => c.kind),
      sounds: p.tracks.filter((x) => x.kind === 'sound' && x.clips.length).map((x) => [x.name, x.clips.length]),
      lines: p.captions.lines.map((l) => l.text),
    };
  });
  expect(film.name).toBe('The Beam Engine');
  expect(film.size).toEqual([1920, 1080]);
  expect(film.at[1][0]).toBe(film.at[0][1]);
  expect(film.keys).toEqual(['moves', 1, 1, 1]);
  expect(film.cuts).toEqual(['dissolve']);
  expect(film.sounds).toEqual([['Effects', 1]]);
  expect(film.lines).toEqual(['Does it still move?', 'It has moved since 1785.']);
});

test('boards of Storyboarder, scripts and pictures are opened', async ({ page }) => {
  const tool = await start(page);
  const blue = await picture(page, '#2050c0', 640, 360);
  const theirs = zipSync({
    'Engine/Engine.storyboarder': strToU8(
      JSON.stringify({
        aspectRatio: 1.7777,
        fps: 24,
        boards: [
          { uid: 'A', url: 'board-1-A.png', newShot: true, duration: 1500, action: 'She turns.', layers: { pencil: { url: 'board-1-A-pencil.png', opacity: 1 } } },
          { uid: 'B', url: 'board-2-B.png', newShot: true, dialogue: 'Hello' },
        ],
      }),
    ),
    'Engine/images/board-1-A-pencil.png': new Uint8Array(blue),
  });
  await page.keyboard.press('Control+o');
  await pick(page, () => page.getByTestId('sb-open').getByRole('button', { name: 'Open a file…' }).click(), [{ name: 'Engine.zip', mimeType: 'application/zip', buffer: Buffer.from(theirs) }]);
  await expect.poll(() => look(page, (d) => [d.board.name, d.board.fps, d.board.scenes[0].shots.length])).toEqual(['Engine', 24, 2]);
  await expect(tool.getByRole('button', { name: /^Panel 1B / })).toContainText('Hello');
  await tab(tool, 'Draw');
  const middle = () =>
    page.evaluate(() => {
      const e = document.querySelector('[data-testid="sb-canvas"]') as HTMLCanvasElement;
      return [...(e.getContext('2d')?.getImageData(e.width >> 1, e.height >> 1, 1, 1).data ?? [])].slice(0, 3);
    });
  await expect.poll(middle).toEqual([32, 80, 192]);
  // Pictures become panels behind this one.
  await menu(page, 'File', 'Storyboards…');
  await pick(page, () => page.getByTestId('sb-open').getByRole('button', { name: 'Open a file…' }).click(), [
    { name: 'One.png', mimeType: 'image/png', buffer: blue },
    { name: 'Two.png', mimeType: 'image/png', buffer: blue },
  ]);
  await expect(page.getByText('2 panels were made.')).toBeVisible();
  await expect.poll(() => order(page)).toBe('31');
});

test('the shot list is filled in, sorted, and saved', async ({ page }) => {
  const tool = await start(page);
  await write(page, tool);
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await tab(tool, 'Shots');
  await tool.getByLabel('Size, shot 1A').selectOption('WS');
  await tool.getByLabel('Day, shot 1A').fill('2');
  await tool.getByLabel('Day, shot 2A').fill('1');
  await tool.getByLabel('Minutes, shot 1A').fill('45');
  await expect(tool.getByText('4 shots, 0 done, 0 h 45 min of filming left')).toBeVisible();
  await tool.getByLabel('State, shot 1A').selectOption('done');
  await expect(tool.getByText('4 shots, 1 done')).toBeVisible();
  await tool.getByLabel('Together by').selectOption('day');
  await expect(tool.locator('.sb-group')).toHaveCount(3);
  const csv = await saved(page, () => tool.getByRole('button', { name: 'Save as CSV' }).click());
  expect(csv.data.toString()).toContain('1A,INT. ENGINE HALL - DAY,Wide,');
  const xlsx = await saved(page, () => tool.getByRole('button', { name: 'Save as Excel' }).click());
  expect(xlsx.name).toBe('The Beam Engine shot list.xlsx');
});

test('it is shown on the network, and remarks come back to their panels', async ({ page, context }) => {
  await page.addInitScript(() => {
    const g = globalThis as unknown as Record<string, unknown>;
    const state = {
      config: { port: 8090, lan: true, title: 'Benchtop', stopOnExit: false },
      server: { pid: 1, port: 8090, lan: true, started: 1, by: 'window', ready: true },
      autostart: false,
      lanAddress: '192.168.1.20',
      sites: [] as Record<string, unknown>[],
      feeds: [],
      log: '',
      folder: '/x',
    };
    let inbox: Record<string, unknown>[] = [];
    let staged: Record<string, unknown> = {};
    const files: Record<string, string> = {};
    g.hub = { files, come: (e: Record<string, unknown>) => inbox.push(e), left: () => inbox.length };
    g.__benchtopHub = async (command: string, args: unknown, headers?: Record<string, string>) => {
      const a = args as Record<string, unknown>;
      const status = () => structuredClone({ ...state, sites: state.sites.map((s) => ({ ...s, entries: inbox.length })) });
      switch (command) {
        case 'hub_stage':
          staged = a.site as Record<string, unknown>;
          return 'id1';
        case 'hub_put':
          files[decodeURIComponent(headers?.['x-name'] ?? '')] = new TextDecoder().decode(args as Uint8Array);
          return null;
        case 'hub_publish':
          state.sites = [{ ...staged, at: Date.now() }];
          return status();
        case 'hub_unpublish':
          state.sites = [];
          return status();
        case 'hub_inbox':
          return structuredClone(inbox);
        case 'hub_inbox_remove':
          inbox = inbox.filter((e) => !(a.ids as string[]).includes(String(e.id)));
          return 1;
        default:
          return status();
      }
    };
  });
  const tool = await start(page);
  await write(page, tool);
  await tool.getByRole('button', { name: 'Make panels' }).click();
  await menu(page, 'File', 'Show it on the network…');
  const dialog = page.getByTestId('sb-share');
  await dialog.getByRole('button', { name: 'Show it', exact: true }).click();
  await expect(page.getByText('The board can be seen now.')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.locator('.hub-address code').last()).toHaveText(/^http:\/\/192\.168\.1\.20:8090\/s\/board-[a-z0-9-]+\/$/);
  // Somebody opens the page and writes about the second panel.
  const files = await page.evaluate(() => (globalThis as unknown as { hub: { files: Record<string, string> } }).hub.files);
  expect(Object.keys(files).filter((f) => f.endsWith('.jpg'))).toHaveLength(4);
  const guest = await context.newPage();
  const sent: Record<string, unknown>[] = [];
  await guest.route('http://board.test/**', (r) => {
    if (r.request().method() === 'POST') {
      sent.push({ url: r.request().url(), ...r.request().postDataJSON() });
      return r.fulfill({ json: { ok: true } });
    }
    return r.request().url().endsWith('/') ? r.fulfill({ contentType: 'text/html', body: files['index.html'] }) : r.fulfill({ status: 404, body: '' });
  });
  await guest.goto('http://board.test/s/board-x/');
  await guest.getByRole('listitem').nth(1).getByRole('button').click();
  await guest.getByLabel('Your remark on 1B').fill('She should stand closer.');
  await guest.getByLabel('Your name').fill('Ravi');
  await guest.getByRole('button', { name: 'Send' }).click();
  await expect(guest.getByText('Sent. Thank you.')).toBeVisible();
  expect(sent[0]).toMatchObject({ url: 'http://board.test/s/board-x/send', data: { label: '1B', text: 'She should stand closer.', who: 'Ravi' } });
  await guest.close();
  await page.evaluate(
    (data) => (globalThis as unknown as { hub: { come: (e: unknown) => void } }).hub.come({ id: 'e1', received: Date.now(), token: 't', data, files: [] }),
    sent[0].data as Record<string, unknown>,
  );
  await dialog.getByRole('button', { name: /^Fetch remarks/ }).click();
  await expect(page.getByText(/1 new remark:/)).toBeVisible();
  expect(await page.evaluate(() => (globalThis as unknown as { hub: { left: () => number } }).hub.left())).toBe(0);
  await page.keyboard.press('Escape');
  await tab(tool, 'Draw');
  await tool.getByRole('tab', { name: 'Remarks (1)' }).click();
  await tool.getByRole('button', { name: /She should stand closer/ }).click();
  await expect(tool.getByTestId('sb-canvas')).toHaveAttribute('aria-label', 'Panel 1B');
  await tool.getByLabel('Done').check();
  await expect(tool.getByRole('tab', { name: 'Remarks', exact: true })).toBeVisible();
});

for (const theme of ['light', 'dark'])
  test(`has no serious accessibility problems (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    const tool = await start(page);
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    const check = async (where: string) => {
      const results = await new AxeBuilder({ page }).include('.sb-studio').analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${where}: ${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    };
    await check('draw');
    for (const t of ['Shot', 'Layers', 'Script']) {
      await tool.getByRole('tablist', { name: 'About the panel' }).getByRole('tab', { name: t }).click();
      await check(`side ${t}`);
    }
    await write(page, tool);
    await page.waitForTimeout(400);
    await check('script');
    await tool.getByRole('button', { name: 'Make panels' }).click();
    await page.waitForTimeout(300);
    await check('panels');
    for (const t of ['Shots', 'Sheets']) {
      await tab(tool, t);
      await page.waitForTimeout(300);
      await check(t);
    }
    await tool.locator('.is-top').getByRole('button', { name: 'Export' }).click();
    await check('export');
  });
