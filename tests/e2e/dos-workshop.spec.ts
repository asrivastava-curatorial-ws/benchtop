import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';

async function open(page: Page): Promise<Locator> {
  await page.goto('/#/tool/dos-workshop');
  const tool = page.getByTestId('tool');
  await expect(tool.locator('.cm-content')).toBeVisible({ timeout: 20_000 });
  return tool;
}
const menu = async (tool: Locator, top: string, item: string | RegExp) => {
  await tool.getByRole('menuitem', { name: top, exact: true }).click();
  await tool
    .getByRole('menu')
    .getByRole(/^(Blue|The program is)/.test(String(item)) ? 'menuitemcheckbox' : 'menuitem', { name: item })
    .click();
};
const begin = async (page: Page, tool: Locator, name: string | RegExp, section: string) => {
  await menu(tool, 'Program', 'New…');
  await page.getByRole('dialog').getByRole('region', { name: section, exact: true }).getByRole('button', { name }).click();
};
/** All of the text in the editor is replaced. */
const write = async (page: Page, tool: Locator, text: string) => {
  await tool.locator('.cm-content').click();
  await page.keyboard.press('Control+a');
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press('Control+v');
};
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('writes, builds and runs programs in four languages, and keeps them', async ({ page }) => {
  test.slow();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const tool = await open(page);
  // What each writes into a file tells that it ran.
  const programs = [
    ['C', '#include <stdio.h>\nint main(void) { FILE *f = fopen("R.TXT", "w"); fprintf(f, "from C %d", 6 * 7); fclose(f); return 0; }\n', 'from C 42'],
    ['Pascal', "var t: text;\nbegin assign(t, 'R.TXT'); rewrite(t); write(t, 'from Pascal ', 6 * 7); close(t) end.\n", 'from Pascal 42'],
    ['BASIC', 'OPEN "R.TXT" FOR OUTPUT AS #1\nPRINT #1, "from BASIC"; 6 * 7;\nCLOSE\n', 'from BASIC 42 '],
    [
      'Assembler',
      'org 100h\nmov ah, 3Ch\nxor cx, cx\nmov dx, n\nint 21h\nmov bx, ax\nmov ah, 40h\nmov cx, 14\nmov dx, t\nint 21h\nmov ah, 3Eh\nint 21h\nret\nn db "R.TXT", 0\nt db "from assembler"\n',
      'from assembler',
    ],
  ];
  for (const [language, text, wanted] of programs) {
    await begin(page, tool, /^Empty/, language);
    await write(page, tool, text);
    await page.keyboard.press('F9');
    await expect(tool.getByRole('status')).toHaveText(/^Built: [\d,]+ bytes$/, { timeout: 20_000 });
    await expect(tool.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled({ timeout: 20_000 });
    await menu(tool, 'Files', 'Files the program reads…');
    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await dialog.getByRole('button', { name: 'Take over what it has written' }).click();
      await expect(dialog.getByRole('button', { name: 'R.TXT', exact: true })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    const [saved] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'R.TXT', exact: true }).click()]);
    expect(readFileSync(await saved.path(), 'utf8')).toBe(wanted);
    await dialog.getByRole('button', { name: 'Close' }).click();
  }
  // Everything is still there afterwards.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(tool.locator('.cm-content')).toContainText('from assembler');
  await menu(tool, 'Program', 'My programs…');
  await expect(page.getByRole('dialog').getByRole('button', { name: /My program/ })).toHaveCount(4);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /My program.*Pascal/ })
    .click();
  await expect(tool.locator('.cm-content')).toContainText('from Pascal');
  expect(problems).toEqual([]);
});

test('shows mistakes where they are, in the file where they are', async ({ page }) => {
  const tool = await open(page);
  await begin(page, tool, /^Quiz/, 'Pascal');
  await tool.getByRole('tab', { name: 'screens.pas' }).click();
  await tool.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('x');
  await tool.getByRole('tab', { name: 'quiz.pas' }).click();
  await menu(tool, 'Build', /^Build only/);
  await expect(tool.getByRole('status')).toHaveText('1 mistake');
  const list = tool.getByRole('list', { name: 'Mistakes and remarks' });
  await expect(list).toContainText('screens.pas line 1');
  await expect(tool.getByRole('tab', { name: 'screens.pas' })).toHaveAttribute('aria-selected', 'true');
  await expect(tool.locator('.cm-lint-marker-error')).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Alt+F9');
  await expect(page.getByText('Built, without mistakes.')).toBeVisible({ timeout: 20_000 });
  await expect(list).toBeHidden();
  // A file more, and it goes along in the archive.
  await tool.getByRole('button', { name: 'New file' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('extra.pas');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await expect(tool.locator('.cm-content')).toContainText('unit extra;');
  const [zip] = await Promise.all([page.waitForEvent('download'), menu(tool, 'Program', 'Save the sources as .zip…')]);
  expect(zip.suggestedFilename()).toBe('Quiz.zip');
});

test('changes the texts and the code of a finished program', async ({ page }) => {
  test.slow();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const tool = await open(page);
  await begin(page, tool, /^Hello/, 'Assembler');
  await tool.getByRole('tab', { name: 'Change a finished one' }).click();
  await tool.getByRole('button', { name: 'What was written here' }).click();
  await expect(tool.getByText('.COM program: everything in one segment')).toBeVisible({ timeout: 20_000 });
  const text = tool.getByRole('textbox', { name: /^Text at/ });
  await expect(text).toHaveValue(/^Hello from assembler/);
  await text.fill('Namaste! Press Enter.');
  await text.blur();
  await tool.getByRole('tab', { name: 'Machine code' }).click();
  await tool.getByRole('button', { name: 'cmp al,0xd' }).click();
  await tool.getByLabel(/^Instead of the line at/).fill('cmp al, 27');
  await tool.getByRole('button', { name: 'Put it in' }).click();
  await expect(tool.getByRole('button', { name: 'cmp al,0x1b' })).toBeVisible();
  await tool.getByRole('tab', { name: 'Changes (2)' }).click();
  await expect(tool.getByText('Code at 010B: cmp al, 27')).toBeVisible();
  await tool.getByRole('tab', { name: 'Bytes' }).click();
  const grid = tool.getByRole('grid');
  await tool.getByLabel('Find a text or bytes').fill('Namaste');
  await page.keyboard.press('Enter');
  await grid.focus();
  await page.keyboard.type('4d');
  await expect(tool.getByRole('tab', { name: 'Changes (3)' })).toBeVisible();
  const [saved] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: 'Save the program…' }).click()]);
  expect(saved.suggestedFilename()).toBe('HELLO.COM');
  const bytes = readFileSync(await saved.path());
  expect(bytes.includes('Mamaste! Press Enter.$')).toBe(true);
  expect(bytes.includes(Buffer.from([0x3c, 27]))).toBe(true);
  await tool.getByRole('button', { name: 'Undo' }).click();
  await expect(tool.getByRole('tab', { name: 'Changes (2)' })).toBeVisible();
  await tool.getByRole('button', { name: 'Try it' }).click();
  await expect(tool.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled({ timeout: 20_000 });
  expect(problems).toEqual([]);
});

test('is usable without a mouse and read aloud', async ({ page }) => {
  const tool = await open(page);
  const clean = async (what: string) => {
    const found = await new AxeBuilder({ page }).include('[data-testid="tool"]').exclude('iframe').analyze();
    expect(
      found.violations.map((v) => `${what}: ${v.id} ${v.nodes.map((n) => n.target).join(' ')}`),
      what,
    ).toEqual([]);
  };
  await clean('writing');
  await menu(tool, 'View', 'Blue, as it used to be');
  await clean('blue');
  await tool.getByRole('tab', { name: 'Change a finished one' }).click();
  await tool.getByRole('button', { name: 'What was written here' }).click();
  await expect(tool.getByRole('textbox', { name: /^Text at/ }).first()).toBeVisible({ timeout: 20_000 });
  await clean('texts');
  await tool.getByRole('tab', { name: 'Bytes' }).click();
  await clean('bytes');
  await tool.getByRole('tab', { name: 'Machine code' }).click();
  await expect(tool.getByRole('table')).toBeVisible();
  await clean('code');
  await page.keyboard.press('F1');
  await expect(page.getByRole('dialog')).toContainText('Smaller C');
  await clean('help');
  for (const l of ['Pascal', 'BASIC', 'Assembler']) await page.getByRole('dialog').getByRole('tab', { name: l }).click();
  await page.keyboard.press('Escape');
  await menu(tool, 'Program', 'New…');
  await clean('new');
});
