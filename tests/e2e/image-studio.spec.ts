/** Image Studio: the pixels that tools, layers and files give, measured on the finished picture. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { unzipSync } from 'fflate';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopImage: any;
}
type Four = [number, number, number, number];

async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopImage = null;
  });
  await page.goto('./#/tool/image-studio');
  const tool = page.getByTestId('tool');
  await expect(tool.getByRole('button', { name: 'New picture' })).toBeVisible();
  return tool;
}
async function blank(page: Page, width: number, height: number, background: 'White' | 'Transparent' = 'White'): Promise<Locator> {
  const tool = await start(page);
  await tool.getByRole('button', { name: 'New picture' }).click();
  const d = page.getByTestId('is-new');
  await d.getByLabel('Width').fill(String(width));
  await d.getByLabel('Height').fill(String(height));
  await d.getByRole('combobox', { name: 'Background' }).selectOption({ label: background });
  await d.getByRole('button', { name: 'Make it' }).click();
  await expect(page.getByTestId('is-size-text')).toHaveText(`${width} × ${height}`);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return tool;
}
/** Colours of the finished picture. */
const seen = (page: Page, places: readonly (readonly [number, number])[]): Promise<Four[]> =>
  page.evaluate((list) => {
    const st = (globalThis as unknown as Hook).__benchtopImage.studio;
    const all = st.flat() as Uint8ClampedArray;
    return list.map(([x, y]) => [...all.slice((y * st.doc.width + x) * 4, (y * st.doc.width + x) * 4 + 4)] as Four);
  }, places);
const one = async (page: Page, x: number, y: number): Promise<Four> => (await seen(page, [[x, y]]))[0];
const near = (got: Four, want: Four, by = 2) => {
  for (let i = 0; i < 4; i++) expect(Math.abs(got[i] - want[i]), `${got} should be ${want}`).toBeLessThanOrEqual(by);
};
/** A place of the document on the page. */
const where = async (page: Page, x: number, y: number): Promise<[number, number]> => {
  const p = await page.evaluate(
    ([dx, dy]) => {
      const m = (globalThis as unknown as Hook).__benchtopImage.studio.toScreen() as number[];
      return [m[0] * dx + m[1] * dy + m[2], m[3] * dx + m[4] * dy + m[5]];
    },
    [x, y],
  );
  const box = await page.getByTestId('is-stage').boundingBox();
  return [(box?.x ?? 0) + p[0], (box?.y ?? 0) + p[1]];
};
async function drag(page: Page, places: readonly (readonly [number, number])[], keys: readonly string[] = []): Promise<void> {
  for (const k of keys) await page.keyboard.down(k);
  const [x, y] = await where(page, ...places[0]);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const p of places.slice(1)) {
    const [a, b] = await where(page, ...p);
    await page.mouse.move(a, b, { steps: 6 });
  }
  await page.mouse.up();
  for (const k of keys) await page.keyboard.up(k);
}
const click = (page: Page, x: number, y: number, keys: readonly string[] = []) => drag(page, [[x, y]], keys);
const use = (tool: Locator, name: string) => tool.getByRole('toolbar', { name: 'Tools', exact: true }).getByRole('button', { name, exact: true }).click();
async function menu(tool: Locator, ...path: string[]): Promise<void> {
  await tool.getByRole('menubar').getByRole('menuitem', { name: path[0], exact: true }).click();
  for (const p of path.slice(1, -1)) await tool.getByRole('menuitem', { name: p, exact: true }).hover();
  await tool
    .getByRole('menu')
    .last()
    .getByRole(/veil|Paint the selection|Rulers|Guides|Grid|Snap/.test(path[path.length - 1]) ? 'menuitemcheckbox' : 'menuitem', { name: path[path.length - 1] })
    .first()
    .click();
}
const colour = async (tool: Locator, hex: string) => {
  await tool.getByLabel('Colour code').fill(hex);
  await tool.getByLabel('Colour code').press('Enter');
};
const tab = (tool: Locator, name: RegExp) => tool.getByRole('group', { name: 'Open pictures' }).getByRole('button', { name });
/** A layer with these pixels, from a rule. */
const paint = (page: Page, name: string, rule: string) =>
  page.evaluate(
    ([n, r]) => {
      const desk = (globalThis as unknown as Hook).__benchtopImage;
      const { width, height } = desk.studio.doc;
      const at = new Function('x', 'y', 'w', 'h', `return ${r}`) as (x: number, y: number, w: number, h: number) => number[];
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y, width, height), (y * width + x) * 4);
      desk.addPixels(n, data, 0, 0, width, height);
    },
    [name, rule],
  );
const saved = async (page: Page, press: () => Promise<void>): Promise<Uint8Array> => {
  const [d] = await Promise.all([page.waitForEvent('download'), press()]);
  return new Uint8Array(readFileSync(await d.path()));
};
async function exported(page: Page, tool: Locator, format: string, more: (d: Locator) => Promise<void> = async () => {}): Promise<Uint8Array> {
  await tool.getByRole('button', { name: 'Export', exact: true }).click();
  const d = page.getByTestId('is-export');
  await d.getByRole('combobox', { name: 'Format' }).selectOption({ label: format });
  await more(d);
  await expect(d.getByRole('button', { name: 'Save' })).toBeEnabled({ timeout: 40_000 });
  await page.waitForTimeout(400);
  await expect(d.getByRole('button', { name: 'Save' })).toBeEnabled({ timeout: 40_000 });
  return saved(page, () => d.getByRole('button', { name: 'Save' }).click());
}

test('blends layers as the browser does', async ({ page }) => {
  await blank(page, 64, 48, 'Transparent');
  const worst = await page.evaluate(() => {
    const desk = (globalThis as unknown as Hook).__benchtopImage;
    const st = desk.studio;
    const [w, h] = [64, 48];
    let seed = 5;
    const next = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed / 0x7fffffff) * 255;
    };
    const make = (clear: boolean) => {
      const a = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < a.length; i++) a[i] = i % 4 === 3 ? (clear ? 60 + next() * 0.76 : 255) : next();
      return a;
    };
    const [under, over] = [make(false), make(true)];
    desk.addPixels('A', under, 0, 0, w, h);
    desk.addPixels('B', over, 0, 0, w, h);
    const picture = (data: Uint8ClampedArray) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')?.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
      return c;
    };
    const out: Record<string, number> = {};
    const same: Record<string, GlobalCompositeOperation> = {
      normal: 'source-over',
      multiply: 'multiply',
      screen: 'screen',
      overlay: 'overlay',
      darken: 'darken',
      lighten: 'lighten',
      'colour-dodge': 'color-dodge',
      'hard-light': 'hard-light',
      'soft-light': 'soft-light',
      difference: 'difference',
      exclusion: 'exclusion',
      hue: 'hue',
      saturation: 'saturation',
      colour: 'color',
      luminosity: 'luminosity',
    };
    for (const [mode, op] of Object.entries(same)) {
      desk.act('blend', { value: mode });
      const got = st.flat() as Uint8ClampedArray;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      if (!x) continue;
      x.drawImage(picture(under), 0, 0);
      x.globalCompositeOperation = op;
      x.drawImage(picture(over), 0, 0);
      const want = x.getImageData(0, 0, w, h).data;
      let most = 0;
      for (let i = 0; i < got.length; i++) most = Math.max(most, Math.abs(got[i] - want[i]));
      out[mode] = most;
    }
    return out;
  });
  for (const [mode, most] of Object.entries(worst)) expect(most, mode).toBeLessThanOrEqual(5);
  expect(Object.keys(worst)).toHaveLength(15);
});

test('paints, erases, and goes back and forth in the history', async ({ page }) => {
  const tool = await blank(page, 400, 300);
  await use(tool, 'Brush');
  await colour(tool, '#d02040');
  await tool.getByLabel('Size', { exact: true }).fill('30');
  await tool.getByLabel('Hardness').fill('100');
  await drag(page, [
    [60, 150],
    [340, 150],
  ]);
  const [middle, above, beside] = await seen(page, [
    [200, 150],
    [200, 120],
    [200, 163],
  ]);
  expect(middle).toEqual([208, 32, 64, 255]);
  expect(above).toEqual([255, 255, 255, 255]);
  expect(beside).toEqual([208, 32, 64, 255]);
  await page.keyboard.press('Control+z');
  expect(await one(page, 200, 150)).toEqual([255, 255, 255, 255]);
  await page.keyboard.press('Control+Shift+z');
  expect(await one(page, 200, 150)).toEqual([208, 32, 64, 255]);
  // Half strength lies half over what was there; one stroke does not add to itself.
  await tool.getByLabel('Strength', { exact: true }).fill('50');
  await colour(tool, '#000000');
  await drag(page, [
    [200, 60],
    [200, 240],
    [200, 60],
  ]);
  near(await one(page, 200, 150), [104, 16, 32, 255], 2);
  near(await one(page, 200, 90), [128, 128, 128, 255], 2);
  await use(tool, 'Eraser');
  await drag(page, [
    [80, 100],
    [80, 200],
  ]);
  expect((await one(page, 80, 150))[3]).toBe(0);
  await tool.getByRole('tab', { name: 'History' }).click();
  await expect(tool.getByTestId('is-history').getByRole('listitem')).toHaveText(['Open', 'Brush', 'Brush', 'Eraser']);
  await tool.getByTestId('is-history').getByRole('button', { name: 'Brush', exact: true }).first().click();
  expect(
    await seen(page, [
      [200, 150],
      [80, 150],
    ]),
  ).toEqual([
    [208, 32, 64, 255],
    [208, 32, 64, 255],
  ]);
  // The history brush brings the later state back in one place.
  await tool.getByTestId('is-history').getByRole('button', { name: 'Eraser', exact: true }).click();
  await tool.getByRole('button', { name: 'The history brush paints with “Brush”' }).first().click();
  await use(tool, 'History brush');
  await click(page, 80, 150);
  near(await one(page, 80, 150), [208, 32, 64, 255], 3);
  expect((await one(page, 80, 110))[3]).toBe(0);
  // A straight line between two clicks, in whole pixels.
  await use(tool, 'Pencil');
  await tool.getByLabel('Size', { exact: true }).fill('1');
  await colour(tool, '#0000ff');
  await click(page, 300.5, 20.5);
  await click(page, 300.5, 60.5, ['Shift']);
  expect(
    await seen(page, [
      [300, 40],
      [301, 40],
      [299, 40],
    ]),
  ).toEqual([
    [0, 0, 255, 255],
    [255, 255, 255, 255],
    [255, 255, 255, 255],
  ]);
});

test('selects, joins selections, and fills them', async ({ page }) => {
  const tool = await blank(page, 400, 300);
  await use(tool, 'Box selection');
  await drag(page, [
    [50, 50],
    [150, 150],
  ]);
  await drag(
    page,
    [
      [100, 100],
      [250, 200],
    ],
    ['Shift'],
  );
  await drag(
    page,
    [
      [90, 90],
      [130, 130],
    ],
    ['Alt'],
  );
  await colour(tool, '#1060c0');
  await page.keyboard.press('Alt+Backspace');
  const blue: Four = [16, 96, 192, 255];
  const white: Four = [255, 255, 255, 255];
  expect(
    await seen(page, [
      [60, 60],
      [240, 190],
      [110, 110],
      [200, 60],
      [149, 149],
      [251, 150],
    ]),
  ).toEqual([blue, blue, white, white, blue, white]);
  // The other way round, and nothing at all.
  await page.keyboard.press('Control+Shift+a');
  await colour(tool, '#ffff00');
  await page.keyboard.press('Alt+Backspace');
  expect(
    await seen(page, [
      [60, 60],
      [110, 110],
      [10, 290],
    ]),
  ).toEqual([blue, [255, 255, 0, 255], [255, 255, 0, 255]]);
  await page.keyboard.press('Control+d');
  await use(tool, 'Magic wand');
  await click(page, 60, 60);
  await page.keyboard.press('Delete');
  expect(
    (
      await seen(page, [
        [60, 60],
        [240, 190],
        [110, 110],
      ])
    ).map((c) => c[3]),
  ).toEqual([0, 0, 255]);
  await page.keyboard.press('Control+d');
  await use(tool, 'Paint bucket');
  await colour(tool, '#30a030');
  await click(page, 60, 60);
  expect(
    await seen(page, [
      [60, 60],
      [240, 190],
      [110, 110],
    ]),
  ).toEqual([
    [48, 160, 48, 255],
    [48, 160, 48, 255],
    [255, 255, 0, 255],
  ]);
  // Corners of a lasso, closed with Enter; painting only inside.
  await use(tool, 'Lasso');
  await tool.getByRole('combobox', { name: 'Kind' }).selectOption('polygon');
  for (const [x, y] of [
    [300, 20],
    [390, 20],
    [390, 100],
  ])
    await click(page, x, y);
  await page.keyboard.press('Enter');
  await use(tool, 'Brush');
  await tool.getByLabel('Size', { exact: true }).fill('300');
  await tool.getByLabel('Hardness').fill('100');
  await colour(tool, '#000000');
  await click(page, 350, 60);
  expect(
    await seen(page, [
      [380, 40],
      [310, 90],
    ]),
  ).toEqual([
    [0, 0, 0, 255],
    [255, 255, 0, 255],
  ]);
  await tool.getByRole('tab', { name: 'Kept' }).click();
  await tool.getByLabel('Name for the selection').fill('Corner');
  await tool.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.keyboard.press('Control+d');
  await tool.getByRole('listitem').filter({ hasText: 'Corner' }).getByRole('button', { name: 'Use' }).click();
  const area = await page.evaluate(() => {
    const s = (globalThis as unknown as Hook).__benchtopImage.studio.selection;
    return (s.data as Uint8ClampedArray).reduce((n: number, v: number) => n + v, 0) / 255;
  });
  expect(Math.abs(area - 3600)).toBeLessThan(40);
});

test('keeps layers, masks, groups and clips', async ({ page }) => {
  const tool = await blank(page, 200, 160);
  const layers = tool.getByTestId('is-layers');
  await paint(page, 'Red', '[220, 30, 30, x < 100 ? 255 : 0]');
  await paint(page, 'Stripes', '[0, 0, 0, y % 2 ? 255 : 255]');
  await tool.getByLabel('Clip').check();
  expect(
    await seen(page, [
      [50, 50],
      [150, 50],
    ]),
  ).toEqual([
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ]);
  await tool.getByLabel('Opacity').fill('50');
  await tool.getByLabel('Opacity').press('Enter');
  near(await one(page, 50, 50), [110, 15, 15, 255], 1);
  await layers.getByRole('button', { name: 'Show Stripes' }).click();
  expect(await one(page, 50, 50)).toEqual([220, 30, 30, 255]);
  await layers.getByRole('button', { name: 'Red', exact: true }).click();
  await tool.getByRole('button', { name: 'Add a mask' }).click();
  await use(tool, 'Brush');
  await colour(tool, '#000000');
  await tool.getByLabel('Size', { exact: true }).fill('40');
  await tool.getByLabel('Hardness').fill('100');
  await click(page, 50, 80);
  expect(
    await seen(page, [
      [50, 80],
      [50, 20],
    ]),
  ).toEqual([
    [255, 255, 255, 255],
    [220, 30, 30, 255],
  ]);
  // The mask goes along when the layer moves, and can be worked in.
  await layers.getByRole('button', { name: 'Red', exact: true }).click();
  await use(tool, 'Move');
  await drag(page, [
    [30, 20],
    [90, 20],
  ]);
  expect(
    await seen(page, [
      [110, 80],
      [110, 20],
      [50, 20],
      [170, 20],
    ]),
  ).toEqual([
    [255, 255, 255, 255],
    [220, 30, 30, 255],
    [255, 255, 255, 255],
    [255, 255, 255, 255],
  ]);
  await tool.getByRole('tab', { name: 'Settings' }).click();
  await tool.getByRole('button', { name: 'Apply', exact: true }).click();
  expect((await one(page, 110, 80)).slice(0, 3)).toEqual([255, 255, 255]);
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await expect(layers.getByRole('button', { name: 'Mask of Red' })).toHaveCount(0);
  await tool.getByRole('button', { name: 'Group the chosen layers' }).click();
  await tool.getByLabel('Opacity').fill('0');
  await tool.getByLabel('Opacity').press('Enter');
  expect(await one(page, 110, 20)).toEqual([255, 255, 255, 255]);
  await page.keyboard.press('Control+Shift+g');
  expect(await one(page, 110, 20)).toEqual([220, 30, 30, 255]);
  // Order: the white background above everything hides it.
  await layers.getByRole('button', { name: 'Background', exact: true }).click();
  await tool.getByRole('button', { name: 'Move up' }).click();
  await tool.getByRole('button', { name: 'Move up' }).click();
  expect(await one(page, 110, 20)).toEqual([255, 255, 255, 255]);
  await expect(layers.locator('.is-layer-text')).toHaveText(['Background', 'Stripes', 'Red']);
  // Dragging a layer to another place in the list.
  await layers.getByRole('button', { name: 'Red', exact: true }).dragTo(layers.getByRole('button', { name: 'Background', exact: true }), { targetPosition: { x: 60, y: 3 } });
  await expect(layers.locator('.is-layer-text')).toHaveText(['Red', 'Background', 'Stripes']);
  await menu(tool, 'Image', 'Flatten');
  await expect(layers.locator('.is-layer-text')).toHaveText(['Background']);
  expect(await one(page, 110, 20)).toEqual([220, 30, 30, 255]);
});

test('sizes, turns, crops and trims', async ({ page }) => {
  const tool = await blank(page, 200, 100);
  await paint(page, 'Mark', '[x < 20 && y < 10 ? 255 : 0, 0, x < 20 && y < 10 ? 0 : 160, x < 100 ? 255 : 0]');
  // Twice as large around its top left corner.
  await page.keyboard.press('Control+t');
  const bar = tool.getByRole('toolbar', { name: /Settings of/ });
  await bar.getByLabel('Width').fill('200');
  await bar.getByLabel('Width').press('Enter');
  await bar.getByLabel('Height').fill('200');
  await bar.getByLabel('Height').press('Enter');
  await bar.getByLabel('X', { exact: true }).fill('0');
  await bar.getByLabel('X', { exact: true }).press('Enter');
  await bar.getByLabel('Y', { exact: true }).fill('0');
  await bar.getByLabel('Y', { exact: true }).press('Enter');
  await bar.getByRole('button', { name: 'Done' }).click();
  expect(
    await seen(page, [
      [36, 16],
      [60, 50],
      [190, 90],
    ]),
  ).toEqual([
    [255, 0, 0, 255],
    [0, 0, 160, 255],
    [0, 0, 160, 255],
  ]);
  await page.keyboard.press('Control+z');
  expect(await one(page, 150, 50)).toEqual([255, 255, 255, 255]);
  // Half round with the numbers, and back without a trace.
  await page.keyboard.press('Control+t');
  await bar.getByLabel('Angle').fill('180');
  await bar.getByLabel('Angle').press('Enter');
  await page.keyboard.press('Enter');
  expect(
    await seen(page, [
      [95, 95],
      [5, 5],
    ]),
  ).toEqual([
    [255, 0, 0, 255],
    [0, 0, 160, 255],
  ]);
  await menu(tool, 'Image', 'Turn right');
  await expect(page.getByTestId('is-size-text')).toHaveText('100 × 200');
  expect(
    await seen(page, [
      [4, 95],
      [95, 5],
      [50, 150],
    ]),
  ).toEqual([
    [255, 0, 0, 255],
    [0, 0, 160, 255],
    [255, 255, 255, 255],
  ]);
  await use(tool, 'Crop');
  await drag(page, [
    [100, 200],
    [60, 100],
  ]);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('is-size-text')).toHaveText('60 × 100');
  expect(await one(page, 4, 95)).toEqual([255, 0, 0, 255]);
  await menu(tool, 'Image', 'Image size…');
  const size = page.getByTestId('is-size');
  await size.getByLabel('Width').fill('120');
  await size.getByLabel('Width').press('Tab');
  await expect(size.getByLabel('Height')).toHaveValue('200');
  await size.getByRole('button', { name: 'Change the size' }).click();
  await expect(page.getByTestId('is-size-text')).toHaveText('120 × 200');
  near(await one(page, 8, 190), [255, 0, 0, 255], 3);
  await menu(tool, 'Image', 'Canvas size…');
  const canvas = page.getByTestId('is-canvas-size');
  await canvas.getByLabel('Width').fill('200');
  await canvas.getByRole('button', { name: 'top left' }).click();
  await canvas.getByRole('button', { name: 'Change the canvas' }).click();
  await expect(page.getByTestId('is-size-text')).toHaveText('200 × 200');
  expect(
    (
      await seen(page, [
        [60, 60],
        [160, 60],
      ])
    ).map((c) => c[3]),
  ).toEqual([255, 0]);
  await menu(tool, 'Image', 'Trim empty borders');
  await expect(page.getByTestId('is-size-text')).toHaveText('120 × 200');
});

test('adjusts light and colour as numbers say', async ({ page }) => {
  const tool = await blank(page, 256, 40);
  await paint(page, 'Ramp', '[x, x, x, 255]');
  await page.keyboard.press('Control+l');
  const panel = page.getByTestId('is-trial');
  await panel.getByLabel('Black', { exact: true }).fill('50');
  await panel.getByLabel('Black', { exact: true }).press('Enter');
  await panel.getByLabel('White', { exact: true }).fill('200');
  await panel.getByLabel('White', { exact: true }).press('Enter');
  await panel.getByLabel('Middle', { exact: true }).fill('2');
  await panel.getByLabel('Middle', { exact: true }).press('Enter');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  const want = (v: number) => Math.round(Math.min(1, Math.max(0, (v - 50) / 150)) ** (1 / 2) * 255);
  for (const x of [20, 50, 80, 125, 180, 220]) near(await one(page, x, 20), [want(x), want(x), want(x), 255], 2);
  await page.keyboard.press('Control+z');
  // The same as a layer, on and off, and changed again later.
  await menu(tool, 'Layer', 'Adjustment layer', 'Invert');
  near(await one(page, 30, 20), [225, 225, 225, 255], 1);
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await tool.getByRole('button', { name: 'Show Invert' }).click();
  near(await one(page, 30, 20), [30, 30, 30, 255], 1);
  await menu(tool, 'Layer', 'Adjustment layer', 'Threshold');
  expect(
    await seen(page, [
      [120, 10],
      [136, 10],
    ]),
  ).toEqual([
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ]);
  await tool.getByRole('textbox', { name: 'Level', exact: false }).first().fill('30');
  await tool.getByRole('textbox', { name: 'Level', exact: false }).first().press('Enter');
  expect(
    await seen(page, [
      [20, 10],
      [40, 10],
    ]),
  ).toEqual([
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ]);
  await page.keyboard.press('Delete');
  // Only where something is selected.
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await tool.getByTestId('is-layers').getByRole('button', { name: 'Ramp', exact: true }).click();
  await use(tool, 'Box selection');
  await drag(page, [
    [0, 0],
    [100, 40],
  ]);
  await page.keyboard.press('Control+i');
  near(await one(page, 30, 20), [225, 225, 225, 255], 1);
  near(await one(page, 200, 20), [200, 200, 200, 255], 1);
  await page.keyboard.press('Control+d');
  // A blur keeps the sum; a point spreads evenly.
  await paint(page, 'Point', '[x > 120 && x < 136 && y > 12 && y < 28 ? 255 : 0, 0, 0, 255]');
  const sum = () => page.evaluate(() => ((globalThis as unknown as Hook).__benchtopImage.studio.flat() as Uint8ClampedArray).reduce((n: number, v: number, i: number) => n + (i % 4 ? 0 : v), 0));
  const before = await sum();
  await menu(tool, 'Filter', 'Blur', 'Gaussian blur…');
  await panel.getByLabel('Radius', { exact: true }).fill('3');
  await panel.getByLabel('Radius', { exact: true }).press('Enter');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  expect(Math.abs((await sum()) / before - 1)).toBeLessThan(0.02);
  const [left, right, up] = await seen(page, [
    [118, 20],
    [138, 20],
    [128, 10],
  ]);
  expect(Math.abs(left[0] - right[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(left[0] - up[0])).toBeLessThanOrEqual(1);
  expect(left[0]).toBeGreaterThan(20);
});

test('retouches: clone, heal, fill, red eye, push', async ({ page }) => {
  const tool = await blank(page, 300, 200);
  await paint(page, 'Photo', '[60 + x / 3, 120 + ((x * 7 + y * 13) % 9), 90 + y / 3, 255]');
  await use(tool, 'Clone stamp');
  await tool.getByLabel('Size', { exact: true }).fill('20');
  await tool.getByLabel('Hardness').fill('100');
  await click(page, 50.5, 50.5, ['Alt']);
  await drag(page, [
    [200.5, 150.5],
    [220.5, 150.5],
  ]);
  const [from, to] = await seen(page, [
    [60, 50],
    [210, 150],
  ]);
  expect(to).toEqual(from);
  // A spot is gone and the slope of the light goes through where it was.
  await use(tool, 'Brush');
  await tool.getByLabel('Size', { exact: true }).fill('10');
  await colour(tool, '#000000');
  await click(page, 100, 60);
  expect((await one(page, 100, 60))[0]).toBe(0);
  await use(tool, 'Spot healing');
  await tool.getByLabel('Size', { exact: true }).fill('18');
  await click(page, 100, 60);
  near(await one(page, 100, 60), [93, 124, 110, 255], 9);
  // A larger hole, filled from the pattern around it.
  await use(tool, 'Box selection');
  await drag(page, [
    [130, 80],
    [170, 120],
  ]);
  await page.keyboard.press('Alt+Backspace');
  expect((await one(page, 150, 100))[0]).toBe(0);
  await menu(tool, 'Edit', 'Fill from around it');
  await expect(tool.getByRole('button', { name: 'Filled 1', exact: true })).toBeVisible({ timeout: 40_000 });
  near(await one(page, 150, 100), [110, 124, 123, 255], 16);
  await menu(tool, 'Image', 'Flatten');
  await use(tool, 'Red eye');
  await paint(page, 'Eye', 'Math.hypot(x - 50, y - 150) < 8 ? [220, 40, 40, 255] : [240, 240, 240, 255]');
  await click(page, 50, 150);
  const eye = await one(page, 50, 150);
  expect(eye[0]).toBeLessThan(60);
  expect(await one(page, 70, 150)).toEqual([240, 240, 240, 255]);
  // Pushed to the right, the edge of a dark half moves.
  await paint(page, 'Halves', 'x < 150 ? [0, 0, 0, 255] : [255, 255, 255, 255]');
  await use(tool, 'Push and pull');
  await tool.getByLabel('Size', { exact: true }).fill('80');
  await tool.getByLabel('Strength', { exact: true }).fill('100');
  await drag(page, [
    [150, 100],
    [175, 100],
  ]);
  const [pushed, still] = await seen(page, [
    [160, 100],
    [160, 190],
  ]);
  expect(pushed[0]).toBeLessThan(40);
  expect(still[0]).toBe(255);
});

test('writes text, draws shapes, paths and gradients', async ({ page }) => {
  const tool = await blank(page, 400, 300);
  await use(tool, 'Text');
  await colour(tool, '#c00000');
  await click(page, 40, 80);
  await tool.getByTestId('is-text').fill('Steam');
  const red = () =>
    page.evaluate(() => {
      const d = (globalThis as unknown as Hook).__benchtopImage.studio.flat() as Uint8ClampedArray;
      let [n, right] = [0, 0];
      for (let i = 0; i < d.length; i += 4)
        if (d[i] > 150 && d[i + 1] < 80) {
          n++;
          right = Math.max(right, (i / 4) % 400);
        }
      return [n, right];
    });
  const [small, end] = await red();
  expect(small).toBeGreaterThan(400);
  await tool.getByLabel('Size', { exact: true }).last().fill('96');
  await tool.getByLabel('Size', { exact: true }).last().press('Enter');
  const [large, further] = await red();
  expect(large / small).toBeGreaterThan(1.9);
  expect(further).toBeGreaterThan(end + 40);
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await expect(tool.getByTestId('is-layers').locator('.is-layer-text').first()).toHaveText('Steam');
  // Typing letters that are keys of tools went into the text alone.
  await expect(tool.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await use(tool, 'Shape');
  await tool.getByRole('combobox', { name: 'Form' }).selectOption('ellipse');
  await tool.getByLabel('Fill colour').fill('#0070d0');
  await drag(page, [
    [250, 150],
    [350, 250],
  ]);
  expect(
    await seen(page, [
      [300, 200],
      [255, 155],
    ]),
  ).toEqual([
    [0, 112, 208, 255],
    [255, 255, 255, 255],
  ]);
  await use(tool, 'Pen');
  for (const [x, y] of [
    [50, 200],
    [150, 200],
    [150, 280],
    [50, 280],
  ])
    await click(page, x, y);
  await click(page, 50, 200);
  await tool.getByRole('button', { name: 'To selection' }).click();
  await tool.getByRole('button', { name: 'New layer', exact: true }).click();
  await use(tool, 'Gradient');
  await tool.getByRole('combobox', { name: 'Colours' }).selectOption({ label: 'Black to white' });
  await drag(page, [
    [50, 240],
    [150, 240],
  ]);
  const [a, b, c, outside] = await seen(page, [
    [55, 240],
    [100, 240],
    [145, 240],
    [170, 240],
  ]);
  near(a, [13, 13, 13, 255], 6);
  near(b, [128, 128, 128, 255], 6);
  near(c, [242, 242, 242, 255], 6);
  expect(outside).toEqual([255, 255, 255, 255]);
});

test('saves and opens files with everything in them', async ({ page }) => {
  test.setTimeout(150_000);
  const tool = await blank(page, 120, 90, 'Transparent');
  await paint(page, 'Sky', '[40 + x, 90 + y, 200, 255]');
  await paint(page, 'Hill', '[30, 120, 40, y > 50 + 10 * Math.sin(x / 12) ? 255 : 0]');
  await tool.getByLabel('Opacity').fill('80');
  await tool.getByLabel('Opacity').press('Enter');
  await tool.getByRole('combobox', { name: 'Blend mode' }).selectOption({ label: 'Multiply' });
  await tool.getByRole('button', { name: 'Add a mask' }).click();
  await use(tool, 'Brush');
  await tool.getByLabel('Size', { exact: true }).fill('24');
  await colour(tool, '#000000');
  await click(page, 60, 70);
  await menu(tool, 'Layer', 'Adjustment layer', 'Black and white');
  await tool.getByRole('tab', { name: 'Layers' }).click();
  await tool.getByRole('button', { name: 'Show Black and white' }).click();
  const places = [
    [10, 10],
    [60, 70],
    [30, 80],
    [100, 85],
    [110, 30],
  ] as const;
  const want = await seen(page, places);
  for (const [format, ext] of [
    ['Image Studio file', 'bimg'],
    ['Photoshop (PSD)', 'psd'],
    ['OpenRaster (ORA)', 'ora'],
    ['TIFF', 'tif'],
    ['PNG', 'png'],
    ['WebP', 'webp'],
  ] as const) {
    const bytes = await exported(page, tool, format, async (d) => {
      if (ext === 'webp') await d.getByRole('textbox', { name: 'Quality' }).fill('100');
      if (ext === 'webp') await d.getByRole('textbox', { name: 'Quality' }).press('Enter');
    });
    await tool.locator('input[type="file"]').count();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(tool, 'File', 'Open…')]);
    await chooser.setFiles({ name: `Back.${ext}`, mimeType: '', buffer: Buffer.from(bytes) });
    await expect(tab(tool, /^Back/)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('is-size-text')).toHaveText('120 × 90');
    const got = await seen(page, places);
    got.forEach((g, i) => {
      near(g, want[i], ext === 'ora' ? 3 : 2);
    });
    const names = tool.getByTestId('is-layers').locator('.is-layer-text');
    if (ext === 'bimg' || ext === 'psd') {
      await expect(names).toHaveText(['Black and white', 'Hill', 'Sky', 'Layer 1']);
      await tool.getByTestId('is-layers').getByRole('button', { name: 'Hill', exact: true }).click();
      await expect(tool.getByRole('combobox', { name: 'Blend mode' })).toHaveValue('multiply');
      await expect(tool.getByLabel('Opacity')).toHaveValue('80');
      await expect(tool.getByRole('button', { name: 'Mask of Hill' })).toBeVisible();
      // The hidden adjustment came along and works.
      await tool.getByRole('button', { name: 'Show Black and white' }).click();
      const grey = await one(page, 10, 10);
      expect(Math.abs(grey[0] - grey[2])).toBeLessThanOrEqual(1);
    }
    if (ext === 'ora') await expect(names).toHaveText(['Hill', 'Sky', 'Layer 1']);
    await page.keyboard.press('Control+w');
    if (ext === 'bimg' || ext === 'psd') await page.getByRole('button', { name: 'Close without saving' }).click();
    await expect(tab(tool, /^Back/)).toHaveCount(0);
  }
  const png = await exported(page, tool, 'PNG');
  const head = new DataView(png.buffer, png.byteOffset);
  expect([head.getUint32(16), head.getUint32(20)]).toEqual([120, 90]);
  const jpg = await exported(page, tool, 'JPEG');
  expect([jpg[0], jpg[1], jpg[jpg.length - 2], jpg[jpg.length - 1]]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = await exported(page, tool, 'PDF');
  expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
});

test('makes a film from layers and opens it again', async ({ page }) => {
  const tool = await blank(page, 60, 40, 'Transparent');
  await paint(page, 'One', '[255, 0, 0, x < 30 ? 255 : 0]');
  await paint(page, 'Two', '[0, 0, 255, x >= 30 ? 255 : 0]');
  await tool.getByRole('button', { name: 'Show Layer 1' }).click();
  await tool.getByTestId('is-layers').getByRole('button', { name: 'Layer 1', exact: true }).click();
  await page.keyboard.press('Delete');
  await tool.getByRole('tab', { name: 'Frames' }).click();
  await tool.getByRole('button', { name: 'Make frames from the layers' }).click();
  await tool.getByLabel('Time of frame 2').fill('250');
  await tool.getByLabel('Time of frame 2').press('Enter');
  const gif = await exported(page, tool, 'GIF');
  const apng = await exported(page, tool, 'Animated PNG');
  expect(new TextDecoder('latin1').decode(apng)).toContain('acTL');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(tool, 'File', 'Open…')]);
  await chooser.setFiles({ name: 'film.gif', mimeType: 'image/gif', buffer: Buffer.from(gif) });
  await expect(tab(tool, /^film/)).toBeVisible();
  await expect(tool.getByLabel('Time of frame 1')).toHaveValue('100');
  await expect(tool.getByLabel('Time of frame 2')).toHaveValue('250');
  await tool.getByRole('button', { name: '2. Frame 2' }).click();
  const [left, right] = await seen(page, [
    [10, 20],
    [50, 20],
  ]);
  expect(left[3]).toBe(0);
  near(right, [0, 0, 255, 255], 8);
});

test('records an action and runs it on many pictures', async ({ page }) => {
  const tool = await blank(page, 200, 100);
  await tool.getByRole('tab', { name: 'Actions' }).click();
  await tool.getByRole('button', { name: 'Record' }).click();
  await menu(tool, 'Image', 'Turn right');
  await menu(tool, 'Image', 'Image size…');
  const size = page.getByTestId('is-size');
  await size.getByRole('combobox', { name: 'Make it' }).selectOption('percent');
  await size.getByLabel('Size', { exact: true }).fill('50');
  await size.getByLabel('Size', { exact: true }).press('Enter');
  await size.getByRole('button', { name: 'Change the size' }).click();
  await page.keyboard.press('Control+i');
  await tool.getByRole('button', { name: 'Stop recording (3)' }).click();
  await expect(tool.locator('.is-acts li')).toHaveText(['Turn right', 'Size 50 %', 'Invert']);
  await tool.getByRole('button', { name: 'Many' }).click();
  const d = page.getByTestId('is-batch');
  const picture = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 80;
    c.height = 40;
    const x = c.getContext('2d');
    if (x) {
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 80, 40);
    }
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return [...new Uint8Array(await (b as Blob).arrayBuffer())];
  });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), d.getByRole('button', { name: 'Add pictures' }).click()]);
  await chooser.setFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(picture) },
    { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(picture) },
    { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('no picture') },
  ]);
  await d.getByRole('combobox', { name: 'Format' }).selectOption({ label: 'PNG' });
  await d.getByLabel('Add to the names').fill('-dark');
  const zip = unzipSync(await saved(page, () => d.getByRole('button', { name: 'Begin' }).click()));
  expect(Object.keys(zip)).toEqual(['a-dark.png', 'b-dark.png']);
  const v = new DataView(zip['a-dark.png'].buffer, zip['a-dark.png'].byteOffset);
  expect([v.getUint32(16), v.getUint32(20)]).toEqual([20, 40]);
  await expect(d.getByText(/^broken\.png: /)).toBeVisible();
});

test('keeps an unsaved picture for the next time', async ({ page }) => {
  const tool = await blank(page, 80, 60);
  await paint(page, 'Green', '[0, 160, 80, 255]');
  await page.goto('./#/tool/uuid-generator');
  await page.waitForTimeout(700);
  await page.goto('./#/tool/image-studio');
  await tool.getByRole('button', { name: /^Untitled, / }).click();
  await expect(page.getByTestId('is-size-text')).toHaveText('80 × 60');
  expect(await one(page, 40, 30)).toEqual([0, 160, 80, 255]);
});

for (const scheme of ['light', 'dark'] as const)
  test(`every part can be used by everyone, ${scheme}`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.emulateMedia({ colorScheme: scheme });
    const tool = await start(page);
    const check = async (name: string) => {
      const found = await new AxeBuilder({ page }).include('[data-testid=tool]').analyze();
      expect(
        found.violations.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
        name,
      ).toEqual([]);
    };
    await check('start');
    await tool.getByRole('button', { name: 'Try an example' }).click();
    await expect(tool.getByTestId('is-layers').locator('.is-layer-text')).toHaveCount(4);
    await check('layers');
    for (const t of ['Move', 'Box selection', 'Crop', 'Ruler', 'Gradient', 'Pen', 'Text', 'Shape', 'Hand']) {
      await use(tool, t);
      await check(t);
    }
    await use(tool, 'Text');
    await click(page, 200, 200);
    await tool.getByTestId('is-text').fill('Hills');
    await check('text settings');
    await page.keyboard.press('Escape');
    for (const p of ['History', 'Kept', 'Frames', 'Actions']) {
      await tool.getByRole('tab', { name: p }).click();
      await check(p);
    }
    await menu(tool, 'Image', 'Adjust', 'Curves…');
    await check('curves');
    await tool.getByRole('button', { name: 'As a layer' }).click();
    await menu(tool, 'Image', 'Adjust', 'Levels…');
    await check('levels');
    await tool.getByRole('button', { name: 'Cancel', exact: true }).click();
    await menu(tool, 'Layer', 'Fill layer', 'Gradient');
    await tool.getByRole('tab', { name: 'Settings' }).click();
    await tool.getByRole('combobox', { name: 'Add an effect' }).selectOption({ label: 'Shadow' });
    await check('fill and effect');
    await tool.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
    await check('menu');
    await page.keyboard.press('Escape');
    for (const [path, id] of [
      [['File', 'New…'], 'is-new'],
      [['Image', 'Image size…'], 'is-size'],
      [['Image', 'Canvas size…'], 'is-canvas-size'],
      [['File', 'Export…'], 'is-export'],
      [['File', 'Convert many pictures…'], 'is-batch'],
      [['File', 'Combine photos…'], 'is-combine'],
      [['Filter', 'All at a glance…'], 'is-gallery'],
    ] as const) {
      await menu(tool, ...path);
      await expect(page.getByTestId(id)).toBeVisible();
      await check(id);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
  });
