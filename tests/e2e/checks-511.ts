/** Smoke checks for the tools added in Benchtop 5.11 (merged into CUSTOM_CHECKS in smoke.spec.ts). */

import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** Opening the example and finding it again; the rest is in xml-studio.spec.ts. */
const xmlStudio: Check = async (page, tool) => {
  await tool.getByRole('button', { name: /^An order in XML/ }).click();
  await expect(tool.getByTestId('xj-verdict')).toHaveText('It fits order.xsd.');
  await tool.getByRole('radio', { name: 'Grid' }).click();
  await expect(tool.getByRole('textbox', { name: 'title of line 1' })).toHaveValue('Steam engine kit');
  await page.waitForTimeout(600);
  await page.reload();
  await expect(tool.getByRole('textbox', { name: 'title of line 1' })).toHaveValue('Steam engine kit');
};

export const CHECKS_511: Record<string, Check> = { 'xml-studio': xmlStudio };
