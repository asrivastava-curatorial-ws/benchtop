/** Smoke checks for the tools added in Benchtop 5.10 (merged into CUSTOM_CHECKS in smoke.spec.ts). */

import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** Starting a show, giving it a script and finding it on the shelf again; the rest is in audiobook-podcast.spec.ts. */
const audiobookPodcast: Check = async (page, tool) => {
  await tool.getByTestId('aps-new-podcast').click();
  await tool.getByTestId('aps-view-write').click();
  await tool.getByTestId('aps-script').fill('# Hello\n\nThis is the first episode.');
  await expect(tool.getByTestId('aps-count')).toContainText('6 words');
  await tool.getByTestId('aps-title').fill('The first one');
  await tool.getByTestId('aps-view-record').click();
  await expect(tool.getByTestId('aps-prompt')).toContainText('This is the first episode.');
  await tool.getByTestId('aps-leave').click();
  await expect(tool.getByTestId('aps-shelf')).toContainText('Untitled show');
  await page.reload();
  await tool
    .getByTestId('aps-shelf')
    .getByRole('button', { name: /Untitled show/ })
    .first()
    .click();
  await expect(tool.getByTestId('aps-title')).toHaveValue('The first one');
};

export const CHECKS_510: Record<string, Check> = { 'audiobook-podcast': audiobookPodcast };
