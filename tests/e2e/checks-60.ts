/** Smoke checks for the studios added in Benchtop 6.0 (merged into CUSTOM_CHECKS in smoke.spec.ts).  Each has a spec of its own as well. */

import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** The example with its mistakes. */
const rssStudio: Check = async (page, tool) => {
  await tool.getByRole('radiogroup', { name: 'Part' }).getByRole('radio', { name: 'Check', exact: true }).click();
  await tool.getByRole('button', { name: 'Example' }).click();
  await expect(tool.getByTestId('rs-verdict')).toContainText(/RSS 2\.0, 1 item\. \d+ mistakes\./);
  await expect(page.locator('.toast')).toHaveCount(0);
};

/** A new picture, then a layer in it. */
const imageStudio: Check = async (page, tool) => {
  await tool.getByRole('button', { name: 'New picture' }).click();
  await page.getByTestId('is-new').getByRole('button', { name: 'Make it' }).click();
  await expect(page.getByTestId('is-size-text')).toHaveText(/^\d+ × \d+$/);
};

/** The example plays. */
const audioStudio: Check = async (_page, tool) => {
  await tool.getByRole('button', { name: /^Look at an example/ }).click();
  await tool.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(tool.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await tool.getByRole('button', { name: 'Stop', exact: true }).click();
};

/** A title is laid on the time line, and is there again after a reload. */
const videoStudio: Check = async (page, tool) => {
  await tool.getByRole('tab', { name: 'Titles' }).click();
  await tool.getByRole('button', { name: 'Name and role' }).click();
  const lanes = tool.getByRole('application', { name: /^Time line with 1 clips? on 4 tracks/ });
  await expect(lanes).toBeVisible();
  await page.waitForTimeout(900);
  await page.reload();
  await expect(lanes).toBeVisible();
};

export const CHECKS_60: Record<string, Check> = { 'rss-studio': rssStudio, 'image-studio': imageStudio, 'audio-studio': audioStudio, 'video-studio': videoStudio };
