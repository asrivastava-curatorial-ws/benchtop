import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { confOf, makeFloppy, newSetup, packJsdos, readFloppy } from '../../src/lib/dos/setup';

const text = (s: string) => new TextEncoder().encode(s);
/** Prints a text, waits for a key, writes that key into KEY.TXT and prints it again. */
const ASK = Uint8Array.from([
  ...[
    0xb4, 0x09, 0xba, 0x2f, 0x01, 0xcd, 0x21, 0xb4, 0x08, 0xcd, 0x21, 0xa2, 0x3f, 0x01, 0xb4, 0x3c, 0x31, 0xc9, 0xba, 0x40, 0x01, 0xcd, 0x21, 0x89, 0xc3, 0xb4, 0x40, 0xb9, 0x01, 0x00, 0xba, 0x3f,
    0x01, 0xcd, 0x21, 0xb4, 0x3e, 0xcd, 0x21, 0xb4, 0x09, 0xba, 0x48, 0x01, 0xcd, 0x21, 0xc3,
  ],
  ...text('Press a letter $'),
  0,
  ...text('KEY.TXT\0'),
  ...text('Thanks$'),
]);
async function open(page: Page, tool: string): Promise<Locator> {
  await page.goto(`/#/tool/${tool}`);
  return page.getByTestId('tool');
}
const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
/** How much of the screen is lit. */
const lit = (tool: Locator) =>
  tool
    .frameLocator('iframe')
    .locator('canvas')
    .evaluate((c: HTMLCanvasElement) => {
      const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) n++;
      return n;
    });

test('a program runs, takes keys, and keeps what it wrote', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const tool = await open(page, 'dos-player');
  const bundle = await packJsdos([{ path: 'ASK/ASK.COM', contents: ASK }], confOf(newSetup({ run: 'cd ASK\nASK.COM' })));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool.getByRole('button', { name: 'Open a program…' }).click()]);
  await chooser.setFiles(file('Ask me.jsdos', bundle));
  await expect(tool.getByRole('button', { name: 'Start again' })).toBeVisible({ timeout: 30_000 });
  await expect(tool.getByRole('button', { name: /Ask me/ })).toContainText('Running');
  await expect.poll(() => lit(tool), { timeout: 20_000 }).toBeGreaterThan(200);
  const before = await lit(tool);
  await tool.frameLocator('iframe').locator('canvas').click();
  await page.keyboard.press('q', { delay: 60 });
  await expect.poll(() => lit(tool)).toBeGreaterThan(before + 60);
  await tool.getByRole('tab', { name: 'Files' }).click();
  await tool.getByRole('button', { name: 'Keep what changed' }).click();
  await expect(page.getByText('1 changed files are kept.')).toBeVisible();
  await tool.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(tool.getByRole('button', { name: 'ASK\\KEY.TXT' })).toBeVisible();
  const [saved] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: 'ASK\\KEY.TXT' }).click()]);
  expect(readFileSync(await saved.path(), 'utf8')).toBe('q');
  // As a floppy, with the new file on it.
  const [floppy] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: 'Floppy…' }).click()]);
  expect(
    readFloppy(new Uint8Array(readFileSync(await floppy.path())))
      .map((f) => f.path)
      .sort(),
  ).toEqual(['ASK/ASK.COM', 'ASK/KEY.TXT']);
  await page.reload();
  await expect(page.getByTestId('tool').getByRole('button', { name: /Ask me/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test('disks, settings and the keys on the screen', async ({ page }) => {
  const tool = await open(page, 'dos-player');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool.getByRole('button', { name: 'Open a program…' }).click()]);
  await chooser.setFiles(file('disk.img', makeFloppy([{ path: 'ASK.COM', contents: ASK }])));
  await expect(tool.getByRole('button', { name: 'Start again' })).toBeVisible({ timeout: 30_000 });
  await tool.getByLabel('What is typed at the start').fill('a:\nask\ncopy key.txt c:\\');
  await tool.getByLabel('What is typed at the start').press('Tab');
  await tool.getByLabel('Emulator').selectOption('dosbox-x');
  await tool.getByRole('button', { name: 'Start again' }).click();
  await expect(tool.getByText('is starting…')).toBeHidden({ timeout: 40_000 });
  await expect.poll(() => lit(tool), { timeout: 20_000 }).toBeGreaterThan(200);
  await tool.getByRole('button', { name: 'Keys', exact: true }).click();
  const keys = tool.getByRole('group', { name: 'Keyboard on the screen' });
  // The new computer takes its time to start; then the program asks, and what comes later goes to the prompt.
  await expect(async () => {
    await keys.getByRole('button', { name: 'Shift' }).click();
    await keys.getByRole('button', { name: 'Z', exact: true }).click({ delay: 80 });
    await tool.getByRole('tab', { name: 'Settings' }).click();
    await tool.getByRole('tab', { name: 'Files' }).click();
    await expect(tool.getByRole('button', { name: /KEY\.TXT/i })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 45_000 });
  const [saved] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: /KEY\.TXT/i }).click()]);
  expect(readFileSync(await saved.path(), 'utf8')).toBe('Z');
  const { violations } = await new AxeBuilder({ page }).include('.dos-player').exclude('iframe').analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0].html.slice(0, 200)}`)).toEqual([]);
});

test('setups for DOSBox-X are written for the desktop app', async ({ page }) => {
  await page.addInitScript(() => {
    const w = globalThis as { __asked?: unknown[]; __benchtopDosX?: unknown };
    w.__asked = [];
    let running: string[] = [];
    w.__benchtopDosX = async (command: string, args: Record<string, unknown>) => {
      if (command === 'dosx_status') return { path: '/usr/bin/dosbox-x', bundled: true, running, folder: '/data' };
      if (command === 'dosx_pick') return args.folder ? ['/home/me/GAMES'] : ['/home/me/win98.vhd', '/home/me/cd.iso'];
      w.__asked?.push([command, args]);
      if (command === 'dosx_start') running = [String(args.id)];
      return '';
    };
  });
  const tool = await open(page, 'dosbox-x');
  await tool.getByRole('button', { name: 'A folder as drive C…' }).click();
  await tool.getByLabel('What is typed at the start').fill('GAME.EXE');
  await tool.getByRole('combobox', { name: 'Screen' }).selectOption('tandy');
  await tool.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(tool.getByRole('button', { name: 'End it' })).toBeVisible();
  const conf = await page.evaluate(() => (globalThis as unknown as { __asked: [string, { conf: string }][] }).__asked[0][1].conf);
  expect(conf).toContain('mount c "/home/me/GAMES"');
  expect(conf).toMatch(/machine=tandy[\s\S]*\[autoexec\][\s\S]*\nc:\ncls\nGAME\.EXE\n/);
  await tool.getByRole('button', { name: 'Disk images…', exact: true }).click();
  await expect(tool.getByRole('textbox', { name: 'Name' })).toHaveValue('win98');
  await expect(tool.getByRole('combobox', { name: 'Start' })).toHaveValue('c');
  const { violations } = await new AxeBuilder({ page }).include('.dos-x').analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0].html.slice(0, 200)}`)).toEqual([]);
});

test('offers programs of the workshop to try', async ({ page }) => {
  const tool = await open(page, 'dos-player');
  await tool.getByRole('button', { name: 'Programs to try…' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Curves/ })
    .click();
  await expect(tool.getByRole('button', { name: /^Curves.*Running/ })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => lit(tool), { timeout: 20_000 }).toBeGreaterThan(5000);
});

test('a computer that breaks down while it starts is started again', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    const own = window as unknown as { workers: Worker[] };
    own.workers = [];
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        own.workers.push(this);
      }
    };
  });
  const tool = await open(page, 'dos-player');
  await tool.getByRole('button', { name: /DOS prompt/ }).click();
  await tool.getByLabel('Emulator').selectOption('dosbox-x');
  await tool.getByRole('button', { name: 'Start', exact: true }).first().click();
  const frame = page.frames().find((f) => f.url().includes('/dos/player.html'));
  const workers = () => frame?.evaluate(() => (window as unknown as { workers: Worker[] }).workers.length);
  const breaks = (i: number) =>
    frame?.evaluate((n) => (window as unknown as { workers: Worker[] }).workers[n].dispatchEvent(new ErrorEvent('error', { message: 'Uncaught RuntimeError: unreachable' })), i);
  await expect.poll(workers, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => lit(tool), { timeout: 30_000 }).toBeGreaterThan(200);
  await breaks(0);
  await expect.poll(workers, { timeout: 30_000 }).toBe(2);
  await expect.poll(() => lit(tool), { timeout: 30_000 }).toBeGreaterThan(200);
  // Later on it is not started again behind one's back: it is said.
  await page.waitForTimeout(8500);
  await breaks(1);
  await expect(tool.getByRole('button', { name: 'Start', exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await tool.getByRole('tab', { name: 'Messages' }).click();
  await expect(tool.getByRole('log')).toContainText('The emulator has broken down');
  expect(await workers()).toBe(2);
});
