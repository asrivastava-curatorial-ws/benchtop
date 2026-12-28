/** Font Studio: drawing, opening, accents, spacing, rules, the finished font, files, and handwriting on a printed sheet. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

test.use({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const BARLOW = 'node_modules/@fontsource/barlow/files/barlow-latin-400-normal.woff2';
const KALAM = 'node_modules/@fontsource/kalam/files/kalam-devanagari-300-normal.woff2';
const MONO = 'node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2';

async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as { __benchtopFont?: unknown }).__benchtopFont = null;
  });
  await page.goto('./#/tool/font-studio');
  const tool = page.locator('.ft-studio');
  await expect(tool.getByTestId('ft-grid')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!(globalThis as { __benchtopFont?: unknown }).__benchtopFont)).toBe(true);
  return tool;
}
/** A look into the studio: `f` runs in the page with its desk. */
// biome-ignore lint/suspicious/noExplicitAny: whatever the look gives
const look = <T>(page: Page, f: (d: any) => T): Promise<T> => page.evaluate(`(${f.toString()})(globalThis.__benchtopFont)`) as Promise<T>;
const menu = async (page: Page, name: string, item: RegExp) => {
  await page.getByRole('menubar', { name: 'Font Studio' }).getByRole('menuitem', { name, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
const tab = (tool: Locator, name: string) => tool.getByRole('tab', { name, exact: true }).click();
async function open(page: Page, file: string, letters = 100): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  if (letters) await expect.poll(() => look(page, (d) => d.font.order.length), { timeout: 60_000 }).toBeGreaterThan(letters);
}
/** Where a place of the letter lies on the screen. */
async function board(page: Page, tool: Locator): Promise<(x: number, y: number) => [number, number]> {
  const b = await tool.getByTestId('ft-board').boundingBox();
  if (!b) throw new Error('no board');
  const k = Number(/(\d+) %/.exec((await tool.locator('.ft-zoom').textContent()) ?? '')?.[1]) / 100;
  const at = await look(page, (d) => ({ w: d.glyph.width, a: d.font.lines.ascender, b: d.font.lines.descender }));
  return (x, y) => [b.x + b.width / 2 + (x - at.w / 2) * k, b.y + b.height / 2 - (y - (at.a + at.b) / 2) * k];
}
async function drag(page: Page, ...points: [number, number][]): Promise<void> {
  await page.mouse.move(...points[0]);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...p, { steps: 5 });
  await page.mouse.up();
}
const saved = async (page: Page, click: () => Promise<void>): Promise<[string, Uint8Array]> => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), click()]);
  return [d.suggestedFilename(), new Uint8Array(readFileSync(await d.path()))];
};

test('draws a letter with shapes, points and the brush, and takes steps back', async ({ page }) => {
  const tool = await start(page);
  await look(page, (d) => d.choose('n'));
  await tool.getByTestId('ft-grid').press('Enter');
  const at = await board(page, tool);
  const lines = () => look(page, (d) => d.glyph.paths.map((p: { closed: boolean; nodes: unknown[] }) => `${p.closed ? '' : 'open '}${p.nodes.length}`).join(', '));

  await page.keyboard.press('r');
  await drag(page, at(80, 0), at(120, 250), at(160, 500));
  expect(await lines()).toBe('4');
  const box = await look(page, (d) => d.glyph.paths[0].nodes.map((n: { x: number; y: number }) => [n.x, n.y]));
  // The foot and the head are caught by the font's lines.
  expect(box.map((n: number[]) => n[1])).toEqual([0, 0, 500, 500]);
  expect(Math.abs(box[0][0] - 80)).toBeLessThan(5);

  // Points: two corners and a curve, closed at the first.
  await page.keyboard.press('p');
  await page.mouse.click(...at(250, 0));
  await page.mouse.click(...at(520, 0));
  await drag(page, at(385, 480), at(290, 480));
  expect(await lines()).toBe('4, open 3');
  await page.mouse.click(...at(250, 0));
  expect(await lines()).toBe('4, 3');
  expect(await look(page, (d) => d.glyph.paths[1].nodes.filter((n: { smooth: boolean }) => n.smooth).length)).toBe(1);

  // A box around the foot of it; the arrow keys move what is in it.
  await page.keyboard.press('v');
  await drag(page, at(200, -60), at(570, 60));
  expect(await look(page, (d) => [...d.nodes].length)).toBe(2);
  await page.keyboard.press('Shift+ArrowUp');
  await expect(
    tool
      .getByRole('spinbutton', { name: 'Y', exact: true })
      .or(tool.getByRole('textbox', { name: 'Y', exact: true }))
      .first(),
  ).toHaveValue('10');
  await page.keyboard.press('Control+z');

  await page.keyboard.press('b');
  await drag(page, at(80, 640), at(200, 680), at(360, 620), at(500, 660));
  await expect.poll(lines).toMatch(/^4, 3, \d+$/);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await lines()).toBe('4, open 3');
  await page.keyboard.press('Control+Shift+z');
  expect(await lines()).toBe('4, 3');

  // The right side by hand, and a letter from it by copying.
  await page.keyboard.press('v');
  const w = await look(page, (d) => d.glyph.width);
  await page.mouse.move(...at(w, 300));
  await drag(page, at(w, 300), at(w + 50, 300));
  expect(await look(page, (d) => d.glyph.width)).toBeCloseTo(w + 50, -1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+c');
  await look(page, (d) => d.choose('u'));
  await page.keyboard.press('Control+v');
  await expect.poll(lines).toBe('4, 3');
  await tool.getByRole('button', { name: 'Half a turn' }).click();
  expect(await look(page, (d) => Math.min(...d.glyph.paths.flatMap((p: { nodes: { y: number }[] }) => p.nodes.map((n) => n.y))))).toBeCloseTo(0, 0);

  // It is there again after a reload.
  await page.waitForTimeout(1200);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!(globalThis as { __benchtopFont?: unknown }).__benchtopFont)).toBe(true);
  expect(await look(page, (d) => d.font.glyphs.u.paths.length)).toBe(2);
});

test('opens a font, puts accented letters together, and saves every kind of file', async ({ page }) => {
  test.setTimeout(150_000);
  const tool = await start(page);
  await open(page, BARLOW);
  await menu(page, 'Letters', /^Add letters/);
  await page.getByRole('checkbox', { name: 'Indian languages in Latin letters' }).check();
  await page.getByRole('button', { name: /^Add \d+/ }).click();
  expect(await look(page, (d) => d.font.glyphs.amacron.parts.map((p: { glyph: string }) => p.glyph))).toEqual(['a', expect.stringMatching(/macron|uni0304/)]);
  await tool.getByRole('button', { name: /^Indian languages in Latin/ }).click();
  await expect(tool.getByRole('option', { name: /amacron/ })).toBeVisible();

  await tab(tool, 'Font and files');
  await tool.getByRole('textbox', { name: 'Family' }).fill('Barlow VITM');
  await tool.getByRole('textbox', { name: 'Family' }).press('Tab');
  await tool.getByRole('button', { name: 'Take the Open Font License' }).click();
  const [name, ttf] = await saved(page, () => tool.getByRole('button', { name: /TrueType/ }).click());
  expect([name, [...ttf.slice(0, 4)]]).toEqual(['Barlow-VITM-Regular.ttf', [0, 1, 0, 0]]);
  const [, otf] = await saved(page, () => tool.getByRole('button', { name: /OpenType/ }).click());
  expect(strFromU8(otf.slice(0, 4))).toBe('OTTO');
  const [zipName, kit] = await saved(page, () => tool.getByRole('button', { name: /website/ }).click());
  expect(zipName).toBe('barlow-vitm-regular-web.zip');
  const files = unzipSync(kit);
  expect(Object.keys(files).map((n) => n.split('/')[1])).toEqual(
    expect.arrayContaining(['barlow-vitm-regular-latin.woff2', 'barlow-vitm-regular-latin-more.woff2', 'fonts.css', 'index.html', 'LICENCE.txt']),
  );
  expect(strFromU8(files['barlow-vitm-regular/fonts.css'])).toContain('font-family: "Barlow VITM";');
  const [, ufo] = await saved(page, () => tool.getByRole('button', { name: /UFO/ }).click());
  expect(Object.keys(unzipSync(ufo)).some((n) => n.endsWith('/glyphs/contents.plist'))).toBe(true);

  // What was written opens again, with its new name and letters.
  await page.evaluate(() => {
    (globalThis as { __benchtopFont?: unknown }).__benchtopFont = { font: { order: [] } };
  });
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles([{ name, mimeType: 'font/ttf', buffer: Buffer.from(ttf) }]);
  await expect.poll(() => look(page, (d) => d.font.info?.family), { timeout: 60_000 }).toBe('Barlow VITM');
  expect(await look(page, (d) => d.font.glyphs.amacron.parts.length)).toBe(2);
});

test('asks which style of a variable font, and works out spacing and distances', async ({ page }) => {
  const tool = await start(page);
  await open(page, MONO, 0);
  const ask = page.getByRole('dialog', { name: /Which style/ });
  await ask.getByRole('button', { name: 'Bold', exact: true }).click();
  await ask.getByRole('button', { name: 'Open this style' }).click();
  await expect.poll(() => look(page, (d) => d.font.info.style), { timeout: 60_000 }).toBe('Bold');
  await open(page, BARLOW, 100);
  await expect.poll(() => look(page, (d) => d.font.info.family), { timeout: 60_000 }).toBe('Barlow');

  await tab(tool, 'Spacing');
  await tool.getByRole('textbox', { name: 'Text to look at' }).fill('AVATAR');
  await tool.locator('[data-gap="1"]').click();
  await expect(tool.getByRole('heading', { name: 'A and V' })).toBeVisible();
  const before = await look(page, (d) => d.font.pairs.length);
  await tool.getByTestId('ft-lines').press('ArrowDown');
  await tool.getByTestId('ft-lines').press('ArrowDown');
  expect(await look(page, (d) => d.font.pairs.length)).toBe(before + 1);
  await expect(tool.getByRole('heading', { name: 'Distances set here: 1' })).toBeVisible();
  await tool.getByRole('button', { name: 'Work out distances' }).click();
  await expect.poll(() => look(page, (d) => d.font.pairs.length)).toBeGreaterThan(40);
  await tool.getByRole('button', { name: 'Space them by their shapes' }).click();
  expect(await look(page, (d) => d.undoName)).toBe('Space the letters');
});

test('checks rules and shows the finished font', async ({ page }) => {
  test.setTimeout(120_000);
  const tool = await start(page);
  await open(page, KALAM);
  await tab(tool, 'Rules');
  await expect(tool.getByText('No rules of your own yet.')).toBeVisible({ timeout: 60_000 });
  const editor = tool.getByTestId('ft-rules').locator('.cm-content');
  await editor.click();
  await page.keyboard.insertText('feature ss07 {\n  sub nobody by nothing;\n} ss07;');
  await expect(tool.getByText(/Line 2: There (is no letter|are no letters) named/)).toBeVisible({ timeout: 30_000 });
  await tab(tool, 'Try it');
  await expect(tool.getByText(/The rules have a mistake in line 2/)).toBeVisible({ timeout: 60_000 });
  await look(page, (d) => d.edit('Rules', (f: object) => ({ ...f, rules: '' })));
  await expect(tool.getByText('As programs show it.')).toBeVisible({ timeout: 60_000 });
  await tool.getByTestId('ft-own').fill('विश्वेश्वरय्या');
  const width = () =>
    tool
      .locator('.ft-water p')
      .first()
      .evaluate((p) => getComputedStyle(p.closest('.ft-sheet') as Element).fontFamily);
  expect(await width()).toMatch(/Font Studio \d+/);
});

test('makes a font from handwriting on a printed sheet', async ({ page }) => {
  test.setTimeout(120_000);
  await start(page);
  await menu(page, 'File', /handwriting/);
  const box = page.getByTestId('ft-hand');
  const [, pdf] = await saved(page, () => box.getByRole('button', { name: 'Save 2 sheets as PDF' }).click());
  expect(strFromU8(pdf.slice(0, 5))).toBe('%PDF-');
  // The sheet itself, with letters written in the first boxes: the marks are drawn as the studio draws them.
  const jpeg = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    const k = 8;
    [c.width, c.height] = [210 * k, 297 * k];
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = '#f4f2ec';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111';
    const square = (x: number, y: number, w: number) => g.fillRect(x * k, y * k, w * k, w * k);
    for (const [x, y] of [
      [13, 13],
      [197, 13],
      [197, 284],
      [13, 284],
    ])
      square(x - 3, y - 3, 6);
    // Which sheet it is stands in seventeen small squares; the same sum as the studio's.
    const letters = Array.from({ length: 63 }, (_, i) => String.fromCharCode(33 + i)).join('');
    let h = 2166136261;
    for (const ch of `hand ${letters}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const value = (h ^ (h >>> 8) ^ (h >>> 16) ^ (h >>> 24)) & 255;
    let check = 0b1011;
    for (let i = 0; i < 3; i++) check ^= (value >> (i * 4)) & 15;
    const bits = (value << 4) | (check & 15);
    for (let i = 0; i < 17; i++) if (i === 0 || (bits >> (16 - i)) & 1) square(62 + i * 5, 11, 4);
    g.font = `${17 * k}px Kalam, cursive`;
    await document.fonts.load(g.font);
    for (let i = 0; i < 63; i++) g.fillText(letters[i], (16 + (i % 7) * (178 / 7) + 7) * k, (25 + Math.floor(i / 7) * 28 + 5 + 15.4) * k);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  });
  const chooser = page.waitForEvent('filechooser');
  await box.getByRole('button', { name: /Choose pictures/ }).click();
  await (await chooser).setFiles([{ name: 'sheet.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') }]);
  await expect(box.getByRole('heading', { name: /6[0-3] letters were found/ })).toBeVisible({ timeout: 60_000 });
  await box.getByRole('button', { name: 'Make the font' }).click();
  await expect.poll(() => look(page, (d) => d.font.info.family)).toBe('My Hand');
  const o = await look(page, (d) => ({ lines: d.font.glyphs.O.paths.length, tall: Math.max(...d.font.glyphs.H.paths.flatMap((p: { nodes: { y: number }[] }) => p.nodes.map((n) => n.y))) }));
  expect(o.lines).toBe(2);
  expect(o.tall).toBeGreaterThan(500);
});

test('can be used without a mouse, and has no barriers', async ({ page }) => {
  const tool = await start(page);
  const grid = tool.getByTestId('ft-grid');
  await grid.focus();
  await grid.press('Home');
  await grid.press('ArrowRight');
  await grid.press('ArrowRight');
  expect(await look(page, (d) => d.at)).toBe('exclam');
  await grid.press('Control+a');
  expect(await look(page, (d) => d.picked.size)).toBeGreaterThan(90);
  for (const name of ['Letters', 'Draw', 'Spacing', 'Font and files']) {
    await tab(tool, name);
    const { violations } = await new AxeBuilder({ page }).include('.ft-studio').analyze();
    expect(violations.map((v) => `${name}: ${v.id} ${v.nodes[0].html.slice(0, 160)}`)).toEqual([]);
  }
});
