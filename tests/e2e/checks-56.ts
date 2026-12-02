/** Smoke checks for the custom tools added in Benchtop 5.6 (merged into CUSTOM_CHECKS in smoke.spec.ts). */
import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** The first lesson can be typed through: the result is scored and lands in the history. */
const typingTutor: Check = async (page) => {
  await expect(page.getByTestId('typ-input')).toBeFocused({ timeout: 15_000 });
  const plain = (await page.locator('#typ-plain').textContent()) ?? '';
  const text = plain.replace(/^Text to type: /, '');
  expect(text.length).toBeGreaterThan(100);
  await page.keyboard.type(text);
  await expect(page.getByTestId('typ-result')).toContainText('Lesson passed');
  await expect(page.getByTestId('typ-wpm')).toContainText('wpm');
  await page.getByRole('radio', { name: 'Progress' }).click();
  await expect(page.getByTestId('typ-progress')).toContainText('Lesson 1: F and J');
};

/** A purchase and an income are added, totalled and listed. */
const moneyTracker: Check = async (page, tool) => {
  await expect(tool).toHaveAttribute('data-state', 'done');
  await page.getByTestId('mon-amount').fill('450');
  await page.getByTestId('mon-note').fill('Vegetables');
  await page.getByTestId('mon-add').click();
  await page.getByRole('radio', { name: 'Received' }).click();
  await page.getByTestId('mon-amount').fill('1,00,000');
  await page.getByTestId('mon-note').fill('Salary');
  await page.getByTestId('mon-add').click();
  await expect(page.getByTestId('mon-table')).toContainText('Vegetables');
  await expect(page.getByTestId('mon-figures')).toContainText('₹1,00,000');
  await expect(page.getByTestId('mon-figures')).toContainText('₹99,550');
  await expect(page.getByTestId('mon-cats')).toContainText('Groceries');
};

/** A shared dinner gives balances and settling payments; one bill shares items with tax. */
const billSplitter: Check = async (page, tool) => {
  await expect(tool).toHaveAttribute('data-state', 'done');
  await page.getByTestId('spl-person').fill('Asha, Ravi, Meena');
  await page.getByTestId('spl-person').press('Enter');
  await page.getByTestId('spl-title').fill('Dinner');
  await page.getByTestId('spl-amount').fill('1800');
  await page.getByTestId('spl-add').click();
  await expect(page.getByTestId('spl-transfers')).toContainText('Ravi pays Asha ₹600');
  await expect(page.getByTestId('spl-transfers')).toContainText('Meena pays Asha ₹600');
  await page.getByRole('radio', { name: 'One bill' }).click();
  await page.getByTestId('spl-bill-person').fill('Asha, Ravi');
  await page.getByTestId('spl-bill-person').press('Enter');
  await page.getByTestId('spl-item-name').fill('Thali');
  await page.getByTestId('spl-item-price').fill('400');
  await page.getByTestId('spl-item-add').click();
  // 5% tax by default: ₹420 shared by two.
  await expect(page.getByTestId('spl-bill-total')).toHaveText('₹420.00');
  await expect(page.getByTestId('spl-bill-result')).toContainText('₹210.00');
};

/** Places with coordinates land on the day, with distances, a shorter order and a calendar file. */
const tripPlanner: Check = async (page, tool) => {
  await expect(tool).toHaveAttribute('data-state', 'done');
  for (const [name, where] of [
    ['Mysore Palace', '12.3051, 76.6551'],
    ['Brindavan Gardens', 'https://www.google.com/maps/place/Brindavan/@12.4214,76.5726,15z'],
    ['Chamundi Hill', '12.2724, 76.6702'],
  ]) {
    await page.getByTestId('trp-stop-name').fill(name as string);
    await page.getByTestId('trp-stop-where').fill(where as string);
    await page.getByTestId('trp-stop-add').click();
  }
  await expect(page.getByTestId('trp-stops').locator(':scope > li')).toHaveCount(3);
  await expect(page.getByTestId('trp-day-total')).toContainText('km');
  await page.getByTestId('trp-optimise').click();
  await expect(page.getByTestId('trp-stops').locator(':scope > li').nth(1)).toContainText('Chamundi Hill');
  const download = page.waitForEvent('download');
  await page.getByTestId('trp-ics').click();
  expect((await download).suggestedFilename()).toBe('My-trip.ics');
};

export const CHECKS_56: Record<string, Check> = {
  'typing-tutor': typingTutor,
  'money-tracker': moneyTracker,
  'bill-splitter': billSplitter,
  'trip-planner': tripPlanner,
};
