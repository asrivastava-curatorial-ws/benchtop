import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

async function open(page: Page): Promise<Locator> {
  await page.goto('/#/tool/game-studio');
  const tool = page.getByTestId('tool');
  await expect(tool.locator('.cm-content')).toBeVisible({ timeout: 20_000 });
  return tool;
}
const menu = async (tool: Locator, top: string, item: string | RegExp) => {
  await tool.getByRole('menuitem', { name: top, exact: true }).click();
  const m = tool.getByRole('menu');
  await m
    .getByRole('menuitem', { name: item })
    .or(m.getByRole('menuitemcheckbox', { name: item }))
    .first()
    .click();
};
const begin = async (page: Page, tool: Locator, name: string) => {
  await menu(tool, 'Game', 'New…');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${name.replace(/[?.]/g, '\\$&')}`) })
    .first()
    .click();
};
const file = (tool: Locator, name: string) => tool.getByRole('navigation', { name: 'Files of the game' }).getByRole('button', { name, exact: true });
/** All of the text in the editor is replaced. */
const write = async (page: Page, tool: Locator, text: string) => {
  await tool.locator('.cm-content').click();
  await page.keyboard.press('Control+a');
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press('Control+v');
};
const said = (tool: Locator) => tool.getByRole('list', { name: 'Messages of the game' }).getByRole('listitem');
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('runs a game beside its code, with the keys, and shows mistakes where they are', async ({ page }) => {
  test.slow();
  const problems: string[] = [];
  // The game's own mistake below is meant to be there.
  page.on('pageerror', (e) => /reading 'go'/.test(e.message) || problems.push(e.message));
  const tool = await open(page);
  // The robot runs to the right over a gear: the game has the keys, and what it writes arrives.
  await file(tool, 'Level.js').click();
  await tool.locator('.cm-content').click();
  await page.keyboard.press('Control+f');
  await page.keyboard.type('this.taken++;');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('End');
  await page.keyboard.type('\nconsole.log("taken", this.taken, { gear: gear.texture.key });');
  await page.keyboard.press('F9');
  await expect(tool.getByTestId('game-frame')).toBeVisible();
  await expect(page.frameLocator('[data-testid="game-frame"]').locator('canvas')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(700);
  await page.keyboard.down('ArrowRight');
  await expect(said(tool).first()).toHaveText('taken 1 { gear: "gear" }', { timeout: 15_000 });
  await page.keyboard.up('ArrowRight');
  // The frame has no origin: it reaches nothing of Benchtop's.
  const frame = page.frames().find((f) => f.url().includes('/phaser/player.html'));
  expect(await frame?.evaluate(() => self.origin)).toBe('null');

  // What cannot work is said before anything starts, at its line.
  await file(tool, 'main.js begins').click();
  await write(page, tool, 'import Phaser from "phaser";\nimport Level from "./scenes/level.js";\n\nconst a = ;\n');
  await page.keyboard.press('F9');
  const wrong = tool.getByRole('list', { name: 'Mistakes and remarks' });
  await expect(wrong).toContainText('main.js line 4');
  await expect(tool.getByRole('status')).toHaveText('1 mistake');
  await write(page, tool, 'import Phaser from "phaser";\nimport Level from "./scenes/level.js";\n');
  await page.keyboard.press('F9');
  await expect(wrong).toContainText('There is no scenes/level.js, but there is scenes/Level.js: capital letters count.');

  // Mistakes of the running game lead to their line too, and a missing picture is named.
  await write(
    page,
    tool,
    'import Phaser from "phaser";\nclass A extends Phaser.Scene {\n  preload() {\n    this.load.image("x", "assets/none.png");\n  }\n  create() {\n    localStorage.setItem("seen", String(Number(localStorage.getItem("seen") ?? 0) + 1));\n    console.log("seen", localStorage.getItem("seen"));\n    this.nothing.go();\n  }\n}\nnew Phaser.Game({ type: Phaser.CANVAS, scene: A });\n',
  );
  await page.keyboard.press('F9');
  await expect(said(tool).filter({ hasText: 'There is no file assets/none.png in the game.' })).toBeVisible({ timeout: 15_000 });
  await expect(said(tool).filter({ hasText: 'seen 1' })).toBeVisible();
  await said(tool)
    .filter({ hasText: /TypeError.*go/ })
    .getByRole('button', { name: 'main.js:9' })
    .click();
  await expect(tool.locator('.dw-status')).toContainText('Line 9');
  // What a game keeps is there the next time, until it is to be forgotten.
  await page.waitForTimeout(500);
  await page.keyboard.press('F9');
  await expect(said(tool).filter({ hasText: 'seen 2' })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await menu(tool, 'Run', 'Forget what the game has stored');
  await page.waitForTimeout(300);
  await menu(tool, 'Run', 'Run');
  await expect(said(tool).filter({ hasText: 'seen 1' })).toBeVisible({ timeout: 15_000 });
  expect(problems).toEqual([]);
});

test('draws scenes in Phaser Editor and keeps both sides in step', async ({ page }) => {
  test.slow();
  const tool = await open(page);
  await tool.getByRole('tab', { name: 'Scenes' }).click();
  const editor = page.frameLocator('[data-testid="phaser-editor"]');
  await expect(editor.locator('canvas').first()).toBeAttached({ timeout: 30_000 });
  const frame = page.frames().find((f) => f.url().includes('/phaser-editor/'));
  if (!frame) throw new Error('The editor has no frame.');
  // Its names are the program's own; what is done here with them a hand does with the mouse.
  await frame.waitForFunction('colibri.ui.ide.FileUtils.getFileFromPath(colibri.ui.ide.FileUtils.getRoot().getName() + "/scenes/Level.scene")', undefined, { timeout: 30_000 });
  await frame.evaluate('void colibri.Platform.getWorkbench().openEditor(colibri.ui.ide.FileUtils.getFileFromPath(colibri.ui.ide.FileUtils.getRoot().getName() + "/scenes/Level.scene"))');
  const robot = 'colibri.Platform.getWorkbench().getActiveEditor()?.getScene?.()?.children.list.find((o) => o.getEditorSupport?.().getLabel() === "robot")';
  await frame.waitForFunction(`!!${robot}`, undefined, { timeout: 30_000 });
  await frame.evaluate(`{ const o = ${robot}; o.x = 123; colibri.Platform.getWorkbench().getActiveEditor().setDirty(true); }`);
  // Running takes along what is not saved yet: the scene and the code written from it.
  await tool.getByRole('menuitem', { name: 'Run', exact: true }).click();
  await tool.getByRole('menu').getByRole('menuitem', { name: 'Run', exact: false }).first().click();
  await expect(page.frameLocator('[data-testid="game-frame"]').locator('canvas')).toBeVisible({ timeout: 20_000 });
  await tool.getByRole('tab', { name: 'Code' }).click();
  await file(tool, 'Level.js').click();
  await tool.locator('.cm-content').click();
  // What the editor writes has changed, what a person has written has not.
  for (const text of ['sprite(123, 400, "robot")', 'this.taken++;']) {
    await page.keyboard.press('Control+f');
    await page.keyboard.press('Control+a');
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await expect(tool.locator('.cm-searchMatch-selected')).toHaveText(text);
    await page.keyboard.press('Escape');
  }
  // A new file of the studio is there in the editor.
  await menu(tool, 'Files', 'New file…');
  await page.getByRole('dialog').getByRole('textbox').fill('notes/read me.md');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await expect(file(tool, 'read me.md')).toHaveAttribute('aria-current', 'true');
  await frame.waitForFunction('!!colibri.ui.ide.FileUtils.getFileFromPath(colibri.ui.ide.FileUtils.getRoot().getName() + "/notes/read me.md")', undefined, { timeout: 15_000 });
});

test('looks things up, offers what fits, and gives finished games away', async ({ page, context }) => {
  test.slow();
  const tool = await open(page);
  await begin(page, tool, 'Empty, in TypeScript');
  // While one writes.
  await tool.locator('.cm-content').getByText('this.text.angle').click();
  await page.keyboard.press('End');
  await expect(async () => {
    await page.keyboard.type('\nthis.cameras.main.sha');
    await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('shake', { timeout: 1500 });
  }).toPass({ timeout: 40_000 });
  await page.keyboard.press('Escape');
  await page.keyboard.type('ke(200);');
  // F1 looks up the word at the pen.
  await tool.locator('.cm-content').getByText('setOrigin').last().click();
  await page.keyboard.press('F1');
  const book = tool.getByTestId('reference');
  await expect(tool.getByRole('searchbox', { name: 'Look something up in Phaser' })).toHaveValue('setOrigin');
  await book.getByRole('button', { name: /^setOrigin GameObjects\.Text:/ }).click();
  await expect(book.getByRole('heading', { name: 'setOrigin', exact: true })).toBeInViewport();
  await book.getByRole('button', { name: 'GameObjects.GameObject', exact: true }).first().click();
  await expect(book.getByRole('heading', { name: 'GameObjects.GameObject', exact: true })).toBeVisible();

  // A picture is shown with the line that loads it.
  await tool.getByRole('tab', { name: 'Code' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool.getByRole('button', { name: 'Add files…' }).click()]);
  await chooser.setFiles({
    name: 'dot.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><circle cx="20" cy="15" r="12" fill="red"/></svg>'),
  });
  await expect(tool.locator('.gm-preview')).toContainText('40 × 30 px');
  await expect(tool.locator('.gm-line code')).toHaveText('this.load.svg("dot", "assets/dot.svg", { width: 40, height: 30 });');

  // One page that opens from the disk; and a folder for a server.
  const [one] = await Promise.all([page.waitForEvent('download'), menu(tool, 'Game', /as one page/)]);
  expect(one.suggestedFilename()).toBe('My game.html');
  await one.saveAs(test.info().outputPath('game.html'));
  const alone = await context.newPage();
  const problems: string[] = [];
  alone.on('pageerror', (e) => problems.push(e.message));
  await alone.goto(`file://${test.info().outputPath('game.html')}`);
  await expect(alone.locator('canvas')).toBeVisible({ timeout: 20_000 });
  expect(await alone.title()).toBe('My game');
  expect(problems).toEqual([]);
  await alone.close();
  const [web] = await Promise.all([page.waitForEvent('download'), menu(tool, 'Game', /for a web server/)]);
  const site = unzipSync(readFileSync(await web.path()));
  expect(Object.keys(site).sort()).toEqual(['assets/dot.svg', 'index.html', 'main.js', 'phaser-LICENSE.txt', 'phaser-module.js', 'phaser.min.js']);
  expect(strFromU8(site['main.js'])).toContain('this.cameras.main.shake(200);');

  // A project goes out and comes back.
  const [project] = await Promise.all([page.waitForEvent('download'), menu(tool, 'Game', /^Save the project/)]);
  await begin(page, tool, 'Planets');
  await expect(file(tool, 'orbit.js')).toBeVisible();
  const [again] = await Promise.all([page.waitForEvent('filechooser'), menu(tool, 'Game', /^Open a project/)]);
  await project.saveAs(test.info().outputPath('My game.zip'));
  await again.setFiles(test.info().outputPath('My game.zip'));
  await expect(file(tool, 'main.ts begins')).toBeVisible();
  await expect(file(tool, 'dot.svg')).toBeVisible();
  await menu(tool, 'Game', 'My games…');
  await expect(page.getByRole('dialog').getByRole('button', { name: /My game|Planets/ })).toHaveCount(3);
});

test('is usable without the mouse and without good eyes', async ({ page }) => {
  test.slow();
  const tool = await open(page);
  const clean = async (what: string) => {
    const found = await new AxeBuilder({ page }).include('[data-testid="tool"]').exclude('iframe').analyze();
    expect(
      found.violations.map((v) => `${what}: ${v.id} ${v.nodes.map((n) => n.target).join(' ')}`),
      what,
    ).toEqual([]);
  };
  await clean('writing');
  await page.keyboard.press('F9');
  await expect(page.frameLocator('[data-testid="game-frame"]').locator('canvas')).toBeVisible({ timeout: 20_000 });
  await clean('running');
  await file(tool, 'gear.png').click();
  await clean('a picture');
  await tool.getByRole('tab', { name: 'Reference' }).click();
  await expect(tool.getByTestId('reference').getByRole('button', { name: /^Loader\.LoaderPlugin/ })).toBeVisible({ timeout: 20_000 });
  await clean('the reference');
  await tool
    .getByTestId('reference')
    .getByRole('button', { name: /^Loader\.LoaderPlugin/ })
    .click();
  await clean('a class');
  await menu(tool, 'Help', /^Pieces/);
  await clean('pieces');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await menu(tool, 'Help', /^Phaser and its editor/);
  await clean('about');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  // A narrow window.
  await page.setViewportSize({ width: 560, height: 900 });
  await tool.getByRole('tab', { name: 'Code' }).click();
  await clean('narrow');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});
