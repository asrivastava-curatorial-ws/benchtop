/** Smoke checks for the custom tools added in Benchtop 5.7 (merged into CUSTOM_CHECKS in smoke.spec.ts). */
import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

const seconds = async (page: Page): Promise<number> => Number(/([\d.]+)\s*s/.exec((await page.getByTestId('bbr-time').textContent()) ?? '')?.[1] ?? 0);

/** The Arduino Nano example runs its firmware, pauses, and its build sheet lists the wires to cut. */
const bbRouter: Check = async (page) => {
  await expect(page.getByTestId('bbr-board')).toBeVisible();
  await page.getByTestId('bbr-example').selectOption('nano');
  await expect(page.getByTestId('bbr-board').locator('[data-part]').first()).toBeVisible();
  const run = page.getByTestId('bbr-run');
  if ((await run.getAttribute('aria-pressed')) !== 'true') await run.click();
  await expect(run).toHaveAttribute('aria-pressed', 'true');
  const start = await seconds(page);
  await expect.poll(() => seconds(page), { timeout: 30_000 }).toBeGreaterThan(start + 0.2);
  await run.click();
  await expect(page.getByTestId('bbr-time')).toContainText('Paused at');
  await page.getByTestId('bbr-tab-sheet').click();
  await expect(page.getByTestId('bbr-cuts')).toContainText('mm');
  await page.getByTestId('bbr-tab-checks').click();
  await expect(page.getByTestId('bbr-checks')).toBeVisible();
};

/** True size moves a country by name; a fantasy world is generated; the real map draws offline. */
const mapMaker: Check = async (page, tool) => {
  await expect(tool).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('mmk-real-map')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('radio', { name: 'True size' }).click();
  await page.getByTestId('tsz-search').fill('russia');
  await page.getByTestId('tsz-search').press('Enter');
  await expect(page.getByTestId('tsz-shapes')).toContainText('Russia', { timeout: 30_000 });
  await expect(page.getByTestId('tsz-selected')).toContainText('km²');
  await page.getByRole('radio', { name: 'Fantasy and history worlds' }).click();
  await page.getByTestId('mmk-generate').click();
  await expect(page.getByTestId('mmk-world')).toBeVisible();
};

/** A link is added by hand and two more are pasted in; the starter collection explains it needs the desktop app here. */
const openwebDirectory: Check = async (page) => {
  await page.getByTestId('owd-add').click();
  await page.getByTestId('owd-url').fill('https://cables.gl/');
  await page.getByTestId('owd-title').fill('cables');
  await page.getByTestId('owd-category').fill('Arts & Creative Coding');
  await page.getByTestId('owd-save').click();
  await page.getByTestId('owd-import').click();
  await page.getByTestId('owd-paste').fill('https://amasci.com/ | Science Hobbyist\nhttps://lumitheca.com');
  await page.getByTestId('owd-import-go').click();
  await expect(page.getByTestId('owd-stats')).toContainText('3 links');
  await page.getByTestId('owd-search').fill('cables');
  await expect(page.getByTestId('owd-links')).toContainText('cables.gl');
  await page.getByTestId('owd-starter').click();
  await expect(page.getByTestId('owd-starter-offline')).toBeVisible();
};

/** A plant is grown, picked from the list and saved as binary glTF (a big tree: two million triangles). */
const treeGenerator: Check = async (page) => {
  test.setTimeout(240_000);
  await expect(page.getByTestId('tgn-stats')).toContainText('triangles', { timeout: 30_000 });
  await page.getByTestId('tgn-search').fill('oak');
  await page.getByTestId('tgn-species').getByRole('button').first().click();
  await expect(page.getByTestId('tgn-name')).toContainText(/oak/i);
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await page.getByTestId('tgn-glb').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.glb$/);
  expect(
    readFileSync(await file.path())
      .subarray(0, 4)
      .toString('latin1'),
  ).toBe('glTF');
};

/** The test card goes onto the globe and into a flat 360° frame, saved as PNG; 3D from two shows its layouts. */
const globeStudio: Check = async (page) => {
  await expect(page.getByTestId('glb-3d')).toBeVisible();
  await page.getByRole('radio', { name: 'Flat frame' }).click();
  await expect(page.getByTestId('glb-flat')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByTestId('glb-save-png').click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  await page.getByRole('radio', { name: '3D from two' }).click();
  await expect(page.getByTestId('glb-layout')).toBeVisible();
};

/** Used here instead of in its own tab: a box and a circle by typed commands, the box split in two, the graph's example baked, an STL saved. */
const nurbsStudio: Check = async (page) => {
  await expect(page.getByTestId('nbs-open-window')).toBeVisible();
  await page.getByTestId('nbs-use-here').click();
  const line = page.getByTestId('nbs-command-line');
  const type = async (...entries: string[]) => {
    for (const entry of entries) {
      await line.fill(entry);
      await line.press('Enter');
    }
  };
  await type('Box', '0,0,0', '10,10,0', '5');
  await expect(page.getByTestId('nbs-properties')).toContainText('Closed polysurface, volume 500.000', { timeout: 60_000 });
  await type('Circle', '20,0,0', '24,0,0');
  await expect(page.getByTestId('nbs-status')).toContainText('2 objects');
  // The box is cut in two along a line seen from above.
  await type('Line', '-2,5,0', '12,5,0', 'SelNone', 'BooleanSplit', 'all', '', 'last', '');
  await expect(page.locator('.nbs-history')).toContainText('Split into 2 pieces', { timeout: 60_000 });
  await expect(page.getByTestId('nbs-status')).toContainText('4 objects');
  await page.getByRole('radio', { name: 'Graph' }).click();
  await expect(page.getByTestId('nbs-graph-bar')).toContainText('6 components, 0 with problems', { timeout: 30_000 });
  await page.getByTestId('nbs-bake').click();
  await page.getByRole('radio', { name: 'Model' }).click();
  await expect(page.getByTestId('nbs-status')).toContainText('6 objects');
  const download = page.waitForEvent('download');
  await page.getByTestId('nbs-export').selectOption('stl');
  expect((await download).suggestedFilename()).toMatch(/\.stl$/);
};

export const CHECKS_57: Record<string, Check> = {
  'bb-router': bbRouter,
  'map-maker': mapMaker,
  'openweb-directory': openwebDirectory,
  'tree-generator': treeGenerator,
  'treegen-studio': async (page) => {
    await expect(page.getByTestId('bundled-frame').or(page.getByText('is not part of this build'))).toBeVisible({ timeout: 30_000 });
  },
  'globe-studio': globeStudio,
  'nurbs-studio': nurbsStudio,
};
