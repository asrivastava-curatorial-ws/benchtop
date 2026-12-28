/** Smoke checks for the studios added in Benchtop 6.1 (merged into CUSTOM_CHECKS in smoke.spec.ts).  Each has a spec of its own as well. */

import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** A picture becomes a page, and is there again after a reload. */
const scanStudio: Check = async (page, tool) => {
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [400, 560];
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, 400, 560);
      g.fillStyle = '#000';
      g.font = '30px serif';
      g.fillText('Hello', 40, 80);
    }
    return c.toDataURL('image/png').split(',')[1];
  });
  const chooser = page.waitForEvent('filechooser');
  await tool.getByRole('button', { name: /^Files/ }).click();
  await (await chooser).setFiles([{ name: 'Hello.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }]);
  await expect(tool.getByRole('button', { name: /^Page 1/ })).toBeVisible();
  await expect(tool.getByTestId('sc-page')).toHaveAttribute('data-busy', 'no');
  await page.waitForTimeout(900);
  await page.reload();
  await expect(tool.getByRole('button', { name: /^Page 1/ })).toBeVisible();
};

/** The starter form is there, a question can be added and is still there after a reload. */
const formStudio: Check = async (page, tool) => {
  await expect(tool.getByRole('list', { name: 'Questions' })).toContainText('How did you like it?');
  await tool.getByRole('button', { name: 'Add a question' }).click();
  await page
    .getByTestId('fs-add')
    .getByRole('button', { name: /^Short text/ })
    .click();
  await tool.getByRole('textbox', { name: 'Question', exact: true }).fill('Your name?');
  await expect(tool.getByTestId('fs-paper')).toContainText('Your name?');
  await page.waitForTimeout(900);
  await page.reload();
  await expect(tool.getByRole('list', { name: 'Questions' })).toContainText('Your name?');
};

/** A text becomes a book with chapters, which is still open after a reload. */
const ebookStudio: Check = async (page, tool) => {
  const chooser = page.waitForEvent('filechooser');
  await tool.getByRole('button', { name: 'Add books…' }).click();
  await (await chooser).setFiles([{ name: 'Mill.txt', mimeType: 'text/plain', buffer: Buffer.from('CHAPTER ONE\n\nThe wheel stood still.\n\nCHAPTER TWO\n\nThe steam came.\n') }]);
  const book = tool.getByTestId('es-page').frameLocator('iframe');
  await expect(book.getByText('The wheel stood still.')).toBeVisible();
  await tool.getByRole('button', { name: 'CHAPTER TWO' }).click();
  await expect(book.getByText('The steam came.')).toBeVisible();
  await page.waitForTimeout(1300);
  await page.reload();
  await expect(book.getByText('The steam came.')).toBeVisible();
};

/** A panel is added and drawn on, and both are there after a reload. */
const storyboardStudio: Check = async (page, tool) => {
  const paper = tool.getByTestId('sb-canvas');
  await expect(paper).toBeVisible();
  const before = await paper.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const b = await paper.boundingBox();
  if (!b) throw new Error('no paper');
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.6, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => paper.evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(before);
  // The pointer leaves, and with it the ring that shows the size of the brush.
  await page.mouse.move(b.x + b.width / 2, b.y - 60);
  const drawn = await paper.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.waitForTimeout(1300);
  await page.reload();
  await expect.poll(() => paper.evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(drawn);
};

/** Letters can be added; the font is there after a reload and can be written as a file. */
const fontStudio: Check = async (page, tool) => {
  await expect(tool.getByTestId('ft-grid')).toBeVisible();
  await tool.getByRole('button', { name: /^Greek/ }).click();
  await tool.getByRole('button', { name: /^Add the missing/ }).click();
  await expect(tool.getByRole('option', { name: /^Ω/ })).toBeAttached();
  await page.waitForTimeout(1300);
  await page.reload();
  await expect(tool.getByRole('button', { name: /^All letters 16\d/ })).toBeVisible();
  await tool.getByRole('tab', { name: 'Font and files' }).click();
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), tool.getByRole('button', { name: /TrueType/ }).click()]);
  expect(d.suggestedFilename()).toBe('My-Font-Regular.ttf');
};

/** A record is written down, gets a number, and is found again after a reload. */
const collectionStudio: Check = async (page, tool) => {
  await tool.getByRole('button', { name: 'New record…' }).click();
  await page.getByRole('button', { name: 'Instrument or machine', exact: true }).click();
  const record = tool.getByRole('region', { name: 'The open record' });
  await record.getByLabel('Name or title', { exact: true }).fill('Tuning fork');
  await record.getByLabel('Name or title', { exact: true }).press('Enter');
  await expect(record.getByLabel('Number', { exact: true })).toHaveValue(/^\d{4}\.001$/);
  await page.waitForTimeout(1100);
  await page.reload();
  await tool.getByTestId('cl-search').fill('fork kind:instrument');
  await expect(tool.getByRole('row').filter({ hasText: 'Tuning fork' })).toBeVisible();
};

/** The empty computer starts, and what is typed arrives. */
const dosPlayer: Check = async (page, tool) => {
  const lit = () =>
    tool
      .frameLocator('iframe')
      .locator('canvas')
      .evaluate((c: HTMLCanvasElement) => {
        const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) n++;
        return n;
      });
  await tool.getByRole('button', { name: /DOS prompt/ }).click();
  await tool.getByRole('button', { name: 'Start', exact: true }).first().click();
  await expect.poll(lit, { timeout: 30_000 }).toBeGreaterThan(60);
  await page.waitForTimeout(1200);
  const before = await lit();
  await page.keyboard.type('ver');
  await page.keyboard.press('Enter');
  await expect.poll(lit).toBeGreaterThan(before + 100);
};

/** In a browser there is no program to start: the list says so and can still be written. */
const dosBoxX: Check = async (_page, tool) => {
  await expect(tool.getByText(/desktop app/i).first()).toBeVisible();
};

/** The first program is there; F9 builds it and runs it. */
const dosWorkshop: Check = async (page, tool) => {
  await expect(tool.locator('.cm-content')).toContainText('main');
  await page.keyboard.press('F9');
  await expect(tool.getByRole('status')).toHaveText(/^Built: [\d,]+ bytes$/, { timeout: 30_000 });
  await expect(tool.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled({ timeout: 30_000 });
};

/** The first game runs, and a new one is still open after a reload. */
const gameStudio: Check = async (page, tool) => {
  await expect(tool.locator('.cm-content')).toBeVisible();
  await page.keyboard.press('F9');
  await expect(page.frameLocator('[data-testid="game-frame"]').locator('canvas')).toBeVisible({ timeout: 30_000 });
  await tool.getByRole('menuitem', { name: 'Game', exact: true }).click();
  await tool.getByRole('menuitem', { name: 'New…' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Planets/ })
    .click();
  await expect(tool.getByRole('button', { name: 'orbit.js' })).toBeVisible();
  await page.waitForTimeout(900);
  await page.reload();
  await expect(tool.getByRole('button', { name: 'orbit.js' })).toBeVisible();
};

export const CHECKS_61: Record<string, Check> = {
  'scan-studio': scanStudio,
  'form-studio': formStudio,
  'ebook-studio': ebookStudio,
  'storyboard-studio': storyboardStudio,
  'font-studio': fontStudio,
  'collection-studio': collectionStudio,
  'dos-player': dosPlayer,
  'dosbox-x': dosBoxX,
  'dos-workshop': dosWorkshop,
  'game-studio': gameStudio,
};
