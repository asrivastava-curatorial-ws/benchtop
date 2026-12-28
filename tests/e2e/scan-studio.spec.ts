/** Scan Studio: a photographed page is found, cleaned, read and saved; scanner and phone are played by stand-ins. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { phonePage } from '../../src/lib/scan/phone';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopScan: any;
}
type Four = [number, number][];
const TEXT = [
  'The Steam Engine',
  'James Watt did not invent the steam engine.',
  'He repaired a model of one in 1763 and saw',
  'how much heat it wasted. A separate condenser',
  'made it four times as good.',
  'Visitors can turn the wheel themselves.',
];
/** Where an A4 page lies in the photograph: seen by a camera from above its lower half, a little turned. */
const PLACE = [
  [-105, -148.5],
  [105, -148.5],
  [105, 148.5],
  [-105, 148.5],
].map(([x, y]) => {
  const [turn, tilt, side] = [0.05, 0.33, 0.12];
  const [a, b] = [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
  const [c, d] = [a * Math.cos(side), -a * Math.sin(side)];
  const [e, f] = [b * Math.cos(tilt) - d * Math.sin(tilt), b * Math.sin(tilt) + d * Math.cos(tilt)];
  const far = 460 - f;
  return [0.5 + (c * 2300) / far / 1500, 0.5 + (e * 2300) / far / 2000];
}) as Four;
test.use({
  viewport: { width: 1400, height: 1000 },
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['camera'],
});

async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopScan = null;
  });
  // Another page first: scripts for the beginning do not run when only the end of the address changes.
  await page.goto('about:blank');
  await page.goto('./#/tool/scan-studio');
  const tool = page.locator('.sc-studio');
  await expect(tool.getByTestId('sc-empty')).toBeVisible();
  return tool;
}
/** A typed page on a wooden table, photographed at an angle in uneven light. */
const photograph = async (page: Page, lines: readonly string[] = TEXT, place: Four = PLACE): Promise<Buffer> => {
  const url = await page.evaluate(
    ([text, quad]) => {
      const [pw, ph] = [1000, 1414];
      const p = document.createElement('canvas');
      p.width = pw;
      p.height = ph;
      const g = p.getContext('2d', { willReadFrequently: true });
      if (!g) throw new Error('no canvas');
      g.fillStyle = '#fbf8ef';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#1b1b22';
      g.font = '600 54px "DejaVu Serif", Georgia, serif';
      g.fillText(text[0], 90, 170);
      g.font = '34px "DejaVu Serif", Georgia, serif';
      text.slice(1).forEach((t, i) => {
        g.fillText(t, 90, 290 + i * 62);
      });
      const own = g.getImageData(0, 0, pw, ph).data;
      const [w, h] = [1500, 2000];
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const o = c.getContext('2d');
      if (!o) throw new Error('no canvas');
      const out = o.createImageData(w, h);
      const q = quad.map(([x, y]) => [x * w, y * h]);
      // From the photograph back to the page.
      const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
      const [dx1, dx2, dx3, dy1, dy2, dy3] = [x1 - x2, x3 - x2, x0 - x1 + x2 - x3, y1 - y2, y3 - y2, y0 - y1 + y2 - y3];
      const d = dx1 * dy2 - dx2 * dy1;
      const [gg, hh] = [(dx3 * dy2 - dx2 * dy3) / d, (dx1 * dy3 - dx3 * dy1) / d];
      const m = [x1 - x0 + gg * x1, x3 - x0 + hh * x3, x0, y1 - y0 + gg * y1, y3 - y0 + hh * y3, y0, gg, hh, 1];
      const [a, b, e, f, k, l, i, j, n] = m;
      const inv = [k * n - l * j, e * j - b * n, b * l - e * k, l * i - f * n, a * n - e * i, e * f - a * l, f * j - k * i, b * i - a * j, a * k - b * f];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const z = inv[6] * x + inv[7] * y + inv[8];
          const [u, v] = [(inv[0] * x + inv[1] * y + inv[2]) / z, (inv[3] * x + inv[4] * y + inv[5]) / z];
          const s = (y * w + x) * 4;
          const light = 0.66 + (0.34 * x) / w;
          const on = u >= 0 && v >= 0 && u < 1 && v < 1;
          const from = (Math.floor(v * ph) * pw + Math.floor(u * pw)) * 4;
          const wood = 12 * Math.sin(x / 13 + 2 * Math.sin(y / 60));
          for (let ch = 0; ch < 3; ch++) out.data[s + ch] = (on ? own[from + ch] : [104, 74, 50][ch] + wood) * light;
          out.data[s + 3] = 255;
        }
      o.putImageData(out, 0, 0);
      return c.toDataURL('image/jpeg', 0.9);
    },
    [[...lines], place] as const,
  );
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
};
async function open(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void> {
  const before = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.scan.pages.length);
  const chooser = page.waitForEvent('filechooser');
  await page
    .locator('.sc-studio')
    .getByRole('button', { name: /^(Files|Add files…)/ })
    .click();
  await (await chooser).setFiles(files);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.scan.pages.length)).toBeGreaterThan(before);
  await settled(page);
}
const settled = (page: Page) => expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.work), { timeout: 45_000 }).toBeNull();
const quad = (page: Page): Promise<Four> => page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.page.quad);
const far = (a: Four, b: Four) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
const saved = async (page: Page, button: Locator): Promise<{ name: string; bytes: Buffer }> => {
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await button.click();
  const d = await download;
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
};

test('a photographed page is found, its corners can be moved, and the step can be taken back', async ({ page }) => {
  const tool = await start(page);
  await open(page, [{ name: 'Engine.jpg', mimeType: 'image/jpeg', buffer: await photograph(page) }]);
  expect(far(await quad(page), PLACE)).toBeLessThan(0.012);
  await expect(tool.getByLabel('Name of the scan')).toHaveValue('Engine');
  // The finished page has the shape of A4 and white paper.
  const shape = await page.evaluate(async () => {
    const d = (globalThis as unknown as Hook).__benchtopScan;
    const m = await d.finished(d.page, 800);
    const p = new Uint8ClampedArray(m.data);
    const at = (x: number, y: number) => [...p.slice((Math.floor(y * m.h) * m.w + Math.floor(x * m.w)) * 4).slice(0, 3)];
    return { ratio: m.w / m.h, left: at(0.04, 0.6), right: at(0.96, 0.6) };
  });
  expect(Math.abs(shape.ratio - 1000 / 1414)).toBeLessThan(0.02);
  for (const c of [...shape.left, ...shape.right]) expect(c).toBeGreaterThan(243);
  await tool.getByRole('radio', { name: 'Cut' }).click();
  const corner = tool.getByRole('button', { name: /^Top left corner/ });
  const box = await corner.boundingBox();
  if (!box) throw new Error('no corner');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 40, { steps: 3 });
  await expect(tool.getByRole('img', { name: 'The corner, enlarged' })).toBeVisible();
  await page.mouse.up();
  expect(far(await quad(page), PLACE)).toBeGreaterThan(0.05);
  await page.keyboard.press('Control+z');
  expect(far(await quad(page), PLACE)).toBeLessThan(0.012);
  const was = await quad(page);
  await corner.focus();
  await page.keyboard.press('Shift+ArrowRight');
  expect((await quad(page))[0][0] - was[0][0]).toBeCloseTo(0.02, 3);
  await tool.getByRole('button', { name: 'Whole picture' }).click();
  expect(await quad(page)).toEqual([
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]);
  await tool.getByRole('button', { name: 'Find the page' }).click();
  await settled(page);
  expect(far(await quad(page), PLACE)).toBeLessThan(0.012);
});

test('it is read, corrected, and saved as a PDF that can be searched', async ({ page }) => {
  test.setTimeout(150_000);
  const tool = await start(page);
  await open(page, [{ name: 'Engine.jpg', mimeType: 'image/jpeg', buffer: await photograph(page) }]);
  await tool.getByRole('radio', { name: 'Black and white' }).click();
  await tool.getByRole('radio', { name: 'Text' }).click();
  await tool.getByRole('button', { name: 'Read this page' }).click();
  await expect(tool.getByTestId('sc-text')).toContainText('James Watt did not invent the steam engine', { timeout: 60_000 });
  await tool.getByLabel('Line 1', { exact: true }).fill('The Steam Engines');
  await page.keyboard.press('Tab');
  await expect(tool.getByTestId('sc-text')).toContainText('The Steam Engines');
  await page.keyboard.press('Escape');
  await tool.locator('.is-top').getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByTestId('sc-export');
  const pdf = await saved(page, dialog.getByRole('button', { name: 'Export' }));
  expect(pdf.name).toBe('Engine.pdf');
  const doc = await PDFDocument.load(pdf.bytes);
  expect(doc.getPageCount()).toBe(1);
  expect(Math.round(doc.getPage(0).getWidth())).toBe(595);
  // A fax-packed page of writing is small, although it has many dots.
  expect(pdf.bytes.length).toBeLessThan(90_000);
  expect(pdf.bytes.toString('latin1')).toContain('CCITTFaxDecode');
  await dialog.getByRole('combobox', { name: 'As', exact: true }).selectOption({ label: 'Plain text' });
  const text = await saved(page, dialog.getByRole('button', { name: 'Export' }));
  expect(text.name).toBe('Engine.txt');
  expect(text.bytes.toString('utf-8')).toMatch(/^The Steam Engines\n\nJames Watt did not invent the steam engine\. He repaired/);
  await dialog.getByRole('combobox', { name: 'As', exact: true }).selectOption({ label: 'PDF/A, for keeping' });
  const kept = await saved(page, dialog.getByRole('button', { name: 'Export' }));
  expect(kept.bytes.toString('latin1')).toContain('pdfaid:part');
});

test('pages are ordered, turned, split and given one look', async ({ page }) => {
  const tool = await start(page);
  const one = await photograph(page, ['One']);
  const two = await photograph(page, ['Two', 'of three']);
  await open(page, [
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: one },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: two },
  ]);
  const names = () => page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.scan.pages.map((p: { name: string; turn: number; look: { id: string } }) => [p.name, p.turn, p.look.id]));
  const strip = tool.getByRole('list', { name: 'Pages' });
  await expect(strip.getByRole('button')).toHaveCount(2);
  await strip.getByRole('button', { name: 'Page 2' }).click();
  await page.keyboard.press('r');
  expect(await names()).toEqual([
    ['a', 0, 'colour'],
    ['b', 1, 'colour'],
  ]);
  await tool.getByRole('radio', { name: 'Grey' }).click();
  await tool.getByRole('button', { name: 'The same for all 2 pages' }).click();
  await tool.getByRole('menuitem', { name: 'Pages' }).click();
  await page.getByRole('menuitem', { name: 'Up', exact: true }).click();
  expect(await names()).toEqual([
    ['b', 1, 'grey'],
    ['a', 0, 'grey'],
  ]);
  // Dragged in front of the other one.
  await strip.getByRole('button', { name: 'Page 2' }).dragTo(strip.getByRole('button', { name: 'Page 1' }), { targetPosition: { x: 40, y: 8 } });
  expect((await names()).map((n: string[]) => n[0])).toEqual(['a', 'b']);
  await strip.getByRole('button', { name: 'Page 1' }).click();
  await strip.getByRole('button', { name: 'Page 2' }).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  await expect(tool.getByTestId('sc-empty')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(strip.getByRole('button')).toHaveCount(2);
  await strip.getByRole('button', { name: 'Page 1' }).click();
  await tool.getByRole('button', { name: 'Split' }).click();
  await settled(page);
  await expect(strip.getByRole('button')).toHaveCount(3);
  // White out: what is under the box is gone.
  await strip.getByRole('button', { name: 'Page 3' }).click();
  await tool.getByRole('button', { name: 'White out' }).click();
  await expect(tool.getByTestId('sc-page')).toHaveAttribute('data-busy', 'no');
  const r = await tool.getByTestId('sc-page').boundingBox();
  if (!r) throw new Error('no page');
  await page.mouse.move(r.x + r.width * 0.02, r.y + r.height * 0.02);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.98, r.y + r.height * 0.98, { steps: 4 });
  await page.mouse.up();
  const dark = await page.evaluate(async () => {
    const d = (globalThis as unknown as Hook).__benchtopScan;
    const m = await d.finished(d.page, 500);
    const p = new Uint8ClampedArray(m.data);
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i] < 120) n++;
    return n;
  });
  expect(dark).toBeLessThan(200);
  // Everything is there again after a while.
  await page.waitForTimeout(900);
  await page.reload();
  await expect(strip.getByRole('button')).toHaveCount(3);
});

test('a scanner gives its pages one after the other', async ({ page }) => {
  const picture = await (async () => {
    await page.goto('./#/tool/json-formatter');
    return photograph(page, TEXT, [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
  })();
  await page.addInitScript((data) => {
    let given = 0;
    const calls: unknown[] = [];
    (globalThis as unknown as { scanCalls: unknown[] }).scanCalls = calls;
    (globalThis as unknown as { __benchtopScanner: unknown }).__benchtopScanner = async (command: string, args: unknown) => {
      calls.push([command, args]);
      if (command === 'scanner_find') return [{ id: 'http://192.168.1.9/eSCL', name: 'HP Test 9', kind: 'escl' }];
      if (command === 'scanner_look')
        return [
          'http://192.168.1.9/eSCL',
          {
            sources: [
              { id: 'Platen', name: 'Flatbed', feeder: false, duplex: false, width: 215.9, height: 297 },
              { id: 'Feeder', name: 'Feeder', feeder: true, duplex: false, width: 215.9, height: 355.6 },
            ],
            modes: [
              ['colour', 'RGB24'],
              ['grey', 'Grayscale8'],
              ['ink', 'BlackAndWhite1'],
            ],
            dpis: [100, 200, 300, 600],
          },
        ];
      if (command === 'scanner_start') {
        given = 0;
        return 'job1';
      }
      if (command === 'scanner_next') {
        if (given++ >= 2) return new ArrayBuffer(0);
        return Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer;
      }
      return null;
    };
  }, picture.toString('base64'));
  const tool = await start(page);
  await tool.getByRole('button', { name: /^Scanner/ }).click();
  const dialog = page.getByTestId('sc-scanner');
  await expect(dialog.getByRole('combobox', { name: 'Scanner' })).toHaveValue('http://192.168.1.9/eSCL');
  await dialog.getByRole('combobox', { name: 'From' }).selectOption({ label: 'Feeder' });
  await dialog.getByRole('combobox', { name: 'Colours' }).selectOption({ label: 'Black and white' });
  await expect(dialog.getByRole('combobox', { name: 'Dots per inch' })).toHaveValue('300');
  await dialog.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Scan the next' })).toBeEnabled({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await settled(page);
  const got = await page.evaluate(() =>
    (globalThis as unknown as Hook).__benchtopScan.scan.pages.map((p: { dpi: number; look: { id: string }; paper: string; quad: unknown }) => [p.dpi, p.look.id, p.paper, JSON.stringify(p.quad)]),
  );
  expect(got).toEqual([
    [300, 'ink', 'a4', '[[0,0],[1,0],[1,1],[0,1]]'],
    [300, 'ink', 'a4', '[[0,0],[1,0],[1,1],[0,1]]'],
  ]);
  const wish = await page.evaluate(() => (globalThis as unknown as { scanCalls: [string, { wish: object }][] }).scanCalls.find(([c]) => c === 'scanner_start')?.[1].wish);
  expect(wish).toEqual({ source: 'Feeder', mode: 'ink', dpi: 300, width: 210, height: 297 });
});

test('a camera takes a page, and a phone sends one', async ({ page, context }) => {
  await page.goto('./#/tool/json-formatter');
  const picture = await photograph(page);
  await page.addInitScript((data) => {
    let running = false;
    let sent = false;
    let site: { slug?: string; code?: string } = {};
    let html = '';
    (globalThis as unknown as { __benchtopHub: unknown }).__benchtopHub = async (command: string, args: Record<string, unknown> & Uint8Array) => {
      const status = {
        config: { port: 8111, lan: running, title: 'x', stopOnExit: false },
        server: running ? { pid: 1, port: 8111, lan: true, started: 1, by: 'window', ready: true } : null,
        autostart: false,
        lanAddress: '192.168.1.5',
        sites: [],
        feeds: [],
        log: '',
        folder: '',
      };
      if (command === 'hub_start') running = true;
      if (command === 'hub_stop') running = false;
      if (command === 'hub_stage') {
        site = args.site as typeof site;
        return 'id';
      }
      if (command === 'hub_put') {
        html = new TextDecoder().decode(args);
        return null;
      }
      if (command === 'hub_inbox') return sent || !running ? [] : [{ id: 'e1', received: 1, token: '', data: {}, files: [{ field: 'page', name: 'IMG_1.jpg', kind: 'image/jpeg', size: 1 }] }];
      if (command === 'hub_inbox_file') return Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer;
      if (command === 'hub_inbox_remove') {
        sent = true;
        return 1;
      }
      (globalThis as unknown as { phone: object }).phone = { site, html, running };
      return { ...status, server: running ? { pid: 1, port: 8111, lan: true, started: 1, by: 'window', ready: true } : null };
    };
  }, picture.toString('base64'));
  const tool = await start(page);
  await tool.getByRole('button', { name: /^Camera/ }).click();
  const camera = page.getByTestId('sc-camera');
  await expect.poll(() => camera.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(100);
  await camera.getByRole('button', { name: 'Take the page' }).click();
  await expect(camera.getByRole('status')).toContainText('taken');
  await camera.getByRole('button', { name: 'Done' }).click();
  await settled(page);
  const before = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.scan.pages.length);
  await tool.getByRole('button', { name: 'Phone' }).click();
  const phone = page.getByTestId('sc-phone');
  await expect(phone.getByRole('status')).toContainText('1 picture has come', { timeout: 20_000 });
  const url = (await phone.locator('code').textContent()) ?? '';
  expect(url).toMatch(/^http:\/\/192\.168\.1\.5:8111\/s\/scan-[a-z0-9]+\/#\d{6}$/);
  await settled(page);
  await phone.getByRole('button', { name: 'Done' }).click();
  expect(await page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.scan.pages.length)).toBe(before + 1);
  expect(far(await page.evaluate(() => (globalThis as unknown as Hook).__benchtopScan.scan.pages.at(-1).quad), PLACE)).toBeLessThan(0.015);

  // The page on the phone itself: it sends what is taken, with the code.
  const other = await context.newPage();
  const bodies: { code: string; files: { name: string; data: string }[] }[] = [];
  await other.route('http://phone.test/**', async (route) => {
    if (route.request().method() === 'POST') {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({ status: bodies.length === 1 ? 500 : 200, body: bodies.length === 1 ? 'Busy' : '{"ok":true}' });
    } else await route.fulfill({ contentType: 'text/html', body: phonePage('Send <pages>') });
  });
  await other.goto('http://phone.test/s/x/#123456');
  await expect(other.getByRole('heading')).toHaveText('Send <pages>');
  await other.getByLabel('Choose pictures from the gallery').setInputFiles({ name: 'p.jpg', mimeType: 'image/jpeg', buffer: picture });
  await expect(other.getByRole('listitem')).toContainText('Not sent: Busy');
  await other.getByRole('button', { name: 'Again' }).click();
  await expect(other.getByRole('listitem')).toHaveText('Sent');
  expect(bodies[1].code).toBe('123456');
  expect(bodies[1].files[0].data).toMatch(/^data:image\/jpeg;base64,/);
});

for (const scheme of ['light', 'dark'] as const)
  test(`it is accessible in the ${scheme} theme`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    const tool = await start(page);
    const see = async (what: string) => {
      const found = await new AxeBuilder({ page }).analyze();
      expect(
        found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`),
        what,
      ).toEqual([]);
    };
    await see('empty');
    await open(page, [{ name: 'Engine.jpg', mimeType: 'image/jpeg', buffer: await photograph(page) }]);
    await see('finished');
    await tool.getByRole('radio', { name: 'Cut' }).click();
    await see('cut');
    await tool.getByRole('radio', { name: 'Text' }).click();
    await tool.getByRole('button', { name: 'Read this page' }).click();
    await expect(tool.getByTestId('sc-text')).toBeVisible({ timeout: 60_000 });
    await see('text');
    await page.keyboard.press('Control+Shift+E');
    await expect(page.getByTestId('sc-export')).toBeVisible();
    await see('export');
  });
