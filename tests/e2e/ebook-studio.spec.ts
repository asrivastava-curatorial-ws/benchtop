/** Ebook Studio: opening, reading, marking, changing, checking and giving out books. */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type FrameLocator, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { type Book, bookOf, newItem, newMeta, packEpub } from '../../src/lib/ebook/book';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopBook: any;
}
test.use({ viewport: { width: 1440, height: 940 } });

const LINE = 'The wheel turned, the beam rose and fell, and the water came up from the mine, day after day, as it had done for years. ';
const chapter = (n: number) => Array.from({ length: 14 }, (_, i) => `<p>Paragraph ${n}.${i + 1}: ${LINE.repeat(3)}</p>`).join('\n');
const sample = (): Book =>
  bookOf(
    newMeta({ title: 'Steam & Iron', people: [{ name: 'Asha Rao', role: 'aut', fileAs: '' }], language: 'en', subjects: ['Engines'] }),
    [
      {
        title: 'Before Watt',
        body: `<h1>Before Watt</h1><p>Newcomen built one in <a href="page-002.xhtml#year">1712</a>.<sup><a epub:type="noteref" href="#n1">1</a></sup></p>${chapter(1)}<aside epub:type="footnote" id="n1"><p>In Staffordshire. <a href="#x" role="doc-backlink">↩</a></p></aside><p id="x">Ende.</p>`,
      },
      { title: 'Watt', body: `<h1>Watt</h1>${chapter(2)}<p id="year">In 1712 came the first of them, near Dudley.</p><h2>The Crème condenser</h2>${chapter(3)}` },
      { title: 'After', body: '<h1>After</h1><p>Nothing more.</p>' },
    ],
    [],
  );
const file = (name: string, data: Uint8Array | string, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.from(typeof data === 'string' ? strToU8(data) : data) });
type File3 = ReturnType<typeof file>;

async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopBook = null;
  });
  await page.goto('./#/tool/ebook-studio');
  const tool = page.locator('.es-studio');
  await expect(tool.getByTestId('es-empty')).toBeVisible();
  return tool;
}
async function add(page: Page, tool: Locator, files: File3[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await tool.getByRole('button', { name: 'Add books…' }).click();
  await (await chooser).setFiles(files);
}
const inBook = (tool: Locator): FrameLocator => tool.getByTestId('es-page').frameLocator('iframe');
const screen = async (tool: Locator): Promise<[number, number]> => ((await tool.getByTestId('es-page').getAttribute('data-screen')) ?? '0/0').split('/').map(Number) as [number, number];
/** Whether the words are on the screen that is shown now. */
const seen = (tool: Locator, words: string) =>
  inBook(tool)
    .getByText(words, { exact: false })
    .first()
    .evaluate((e) => {
      const d = e.ownerDocument.documentElement;
      return [...e.getClientRects()].some((r) => r.left >= -1 && r.left < d.clientWidth && r.top >= -1 && r.top < d.clientHeight);
    });
const saved = async (page: Page, click: () => Promise<void>): Promise<{ name: string; data: Buffer }> => {
  const waiting = page.waitForEvent('download');
  await click();
  const d = await waiting;
  return { name: d.suggestedFilename(), data: readFileSync(await d.path()) };
};
/** Selects words in the book.  Not with the mouse: Playwright waits for an answer that a frame without scripts never gives. */
async function select(tool: Locator, words: string): Promise<void> {
  await inBook(tool)
    .locator('body')
    .evaluate((b, t) => {
      const d = b.ownerDocument;
      const w = d.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
        const i = n.data.indexOf(t);
        if (i < 0) continue;
        d.getSelection()?.setBaseAndExtent(n, i, n, i + t.length);
        d.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        return;
      }
      throw new Error('no words');
    }, words);
}

test('a book is read: pages turn, the contents lead, and the place is kept', async ({ page }) => {
  const tool = await start(page);
  await add(page, tool, [file('Steam.epub', packEpub(sample()))]);
  const book = inBook(tool);
  await expect(book.getByRole('heading', { name: 'Before Watt' })).toBeVisible();
  await expect.poll(async () => (await screen(tool))[1]).toBeGreaterThan(1);
  const [, many] = await screen(tool);
  expect(await seen(tool, 'Newcomen built one')).toBe(true);
  expect(await seen(tool, 'Paragraph 1.14')).toBe(false);
  for (let i = 2; i <= many; i++) {
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => screen(tool)).toEqual([i, many]);
  }
  expect(await seen(tool, 'Ende.')).toBe(true);
  expect(await seen(tool, 'Newcomen built one')).toBe(false);
  // On to the next part, and back to the end of this one.
  await page.keyboard.press('ArrowRight');
  await expect(book.getByRole('heading', { name: 'Watt', exact: true })).toBeVisible();
  await expect.poll(async () => (await screen(tool))[0]).toBe(1);
  await page.keyboard.press('ArrowLeft');
  await expect(book.getByRole('heading', { name: 'Before Watt' })).toBeAttached();
  await expect.poll(() => screen(tool)).toEqual([many, many]);
  // A click on the right side turns too.
  const box = await tool.getByTestId('es-page').boundingBox();
  if (!box) throw new Error('no page');
  await page.mouse.click(box.x + box.width - 12, box.y + box.height - 10);
  await expect(book.getByRole('heading', { name: 'Watt', exact: true })).toBeAttached();
  await tool.getByRole('button', { name: 'After', exact: true }).click();
  await expect(book.getByText('Nothing more.')).toBeVisible();
  await expect(tool.locator('.es-foot')).toContainText('100 %');
  await tool.getByRole('button', { name: 'Back to where I was' }).click();
  await expect(book.getByRole('heading', { name: 'Watt', exact: true })).toBeAttached();
  // Larger letters need more screens, and the same words stay in sight.
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await screen(tool))[0]).toBe(2);
  const [, before] = await screen(tool);
  const first = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopBook.reading.offset);
  for (let i = 0; i < 5; i++) await page.keyboard.press('+');
  await expect.poll(async () => (await screen(tool))[1]).toBeGreaterThan(before);
  await expect.poll(async () => Math.abs((await page.evaluate(() => (globalThis as unknown as Hook).__benchtopBook.reading.offset)) - first)).toBeLessThan(900);
  await page.waitForTimeout(1200);
  const place = await screen(tool);
  await page.reload();
  await expect(book.getByRole('heading', { name: 'Watt', exact: true })).toBeAttached();
  await expect.poll(() => screen(tool)).toEqual(place);
  // Scrolling instead of turning, and dark paper.
  await tool.getByRole('button', { name: 'Look' }).click();
  await tool.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(() => book.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor)).toBe('rgb(21, 25, 27)');
  await tool
    .getByRole('radio', { name: 'Scroll' })
    .or(tool.getByRole('button', { name: 'Scroll' }))
    .first()
    .click();
  await expect.poll(() => book.locator('html').evaluate((h) => h.scrollHeight > h.clientHeight * 2)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => book.locator('html').evaluate((h) => h.scrollTop)).toBeGreaterThan(300);
});

test('words are marked and noted, notes open on the spot, and everything can be found', async ({ page }) => {
  const tool = await start(page);
  await add(page, tool, [file('Steam.epub', packEpub(sample()))]);
  const book = inBook(tool);
  await expect(book.getByRole('heading', { name: 'Before Watt' })).toBeVisible();
  await expect.poll(async () => (await screen(tool))[1]).toBeGreaterThan(1);
  await book.getByRole('link', { name: '1', exact: true }).click();
  await expect(tool.getByRole('note')).toContainText('In Staffordshire.');
  await expect(tool.getByRole('note')).not.toContainText('↩');
  await tool.getByRole('note').getByRole('button', { name: 'Close' }).click();
  await select(tool, 'Newcomen built one');
  await tool.getByRole('toolbar', { name: 'These words' }).getByRole('button', { name: 'Mark green' }).click();
  await expect(book.locator('mark[data-mark="green"]')).toHaveText('Newcomen built one');
  await select(tool, 'the beam rose and fell');
  await tool.getByRole('button', { name: 'Add a note…' }).click();
  await tool.getByRole('textbox', { name: 'Note' }).fill('Like a seesaw');
  await tool.getByRole('button', { name: 'Save the note' }).click();
  await page.keyboard.press('b');
  await tool.getByRole('button', { name: 'Marks (3)' }).click();
  await expect(tool.getByRole('list', { name: 'Marks and notes' })).toContainText('Like a seesaw');
  // The address leads into the other part, to the words themselves.
  await book.getByRole('link', { name: '1712' }).click();
  await expect(book.getByText('In 1712 came the first of them')).toBeVisible();
  await expect.poll(() => seen(tool, 'In 1712 came the first of them')).toBe(true);
  await page.waitForTimeout(1200);
  await page.reload();
  await tool.getByRole('button', { name: 'Marks (3)' }).click();
  await tool
    .getByRole('list', { name: 'Marks and notes' })
    .getByRole('button', { name: /^Newcomen/ })
    .click();
  await expect(book.locator('mark[data-mark="green"]')).toBeVisible();
  await book.locator('mark[data-mark="green"]').click();
  await tool.getByRole('toolbar', { name: 'These words' }).getByRole('button', { name: 'Remove' }).click();
  await expect(book.locator('mark[data-mark="green"]')).toHaveCount(0);
  // Letters without their accents are found as well.
  await page.keyboard.press('Control+f');
  await tool.getByRole('searchbox', { name: 'Search in the book' }).fill('creme cond');
  await page.keyboard.press('Enter');
  await expect(tool.getByText('One place')).toBeVisible();
  await tool.locator('.es-found').getByRole('button').click();
  await expect(book.locator('mark[data-mark="found"]')).toHaveText('Crème cond');
  await expect.poll(() => seen(tool, 'The Crème condenser')).toBe(true);
});

test('comics lie side by side, and a book reads itself aloud', async ({ page }) => {
  const tool = await start(page);
  const png = async (n: number) =>
    Buffer.from(
      await page.evaluate((k) => {
        const c = document.createElement('canvas');
        [c.width, c.height] = [200, 300];
        const g = c.getContext('2d') as CanvasRenderingContext2D;
        g.fillStyle = `hsl(${k * 70} 70% 60%)`;
        g.fillRect(0, 0, 200, 300);
        return c.toDataURL('image/png').split(',')[1];
      }, n),
      'base64',
    );
  const pages: Record<string, Uint8Array> = {};
  for (let i = 1; i <= 5; i++) pages[`p${i}.png`] = new Uint8Array(await png(i));
  await add(page, tool, [file('Tales.cbz', zipSync(pages))]);
  const view = tool.getByTestId('es-page');
  await expect(view.locator('iframe')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(view.locator('iframe')).toHaveCount(2);
  await expect(tool.locator('.es-foot')).toContainText('Page 2 and 3 of 5');
  await expect(view.frameLocator('iframe').first().getByRole('img')).toBeVisible();
  // A tone for each sentence, told by a SMIL file.
  const wav = Buffer.alloc(44 + 16000);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + 16000, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(16000, 40);
  wav.fill(128, 44);
  let b = bookOf(newMeta({ title: 'Spoken' }), [{ title: 'One', body: '<h1 id="a">One</h1><p id="b">Two words.</p>' }]);
  b = { ...b, items: [...b.items, newItem(b, 'audio/one.wav', { type: 'audio/wav', data: new Uint8Array(wav), text: null })] };
  const smil = newItem(b, 'one.smil', {
    text: '<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><par><text src="text/page-001.xhtml#a"/><audio src="audio/one.wav" clipBegin="0s" clipEnd="0:00:00.700"/></par><par><text src="text/page-001.xhtml#b"/><audio src="audio/one.wav" clipBegin="700ms" clipEnd="2s"/></par></body></smil>',
  });
  b = { ...b, items: [...b.items.map((i) => (i.path === 'text/page-001.xhtml' ? { ...i, overlay: smil.id } : i)), smil] };
  await tool.getByRole('tab', { name: 'Shelf' }).click();
  await add(page, tool, [file('Spoken.epub', packEpub(b))]);
  await tool.getByRole('button', { name: 'Read along' }).click();
  await expect(inBook(tool).locator('#a')).toHaveClass(/-bt-spoken/);
  await expect(inBook(tool).locator('#b')).toHaveClass(/-bt-spoken/);
  await expect(tool.getByRole('button', { name: 'Read along' })).toBeVisible({ timeout: 10_000 });
});

test('pages are changed as they look and as code, and every address follows', async ({ page }) => {
  const tool = await start(page);
  await add(page, tool, [file('Steam.epub', packEpub(sample()))]);
  await expect(inBook(tool).getByRole('heading', { name: 'Before Watt' })).toBeVisible();
  await tool.getByRole('tab', { name: 'Edit' }).click();
  const visual = tool.frameLocator('[data-testid="es-visual"]');
  const code = tool.getByTestId('es-code').locator('.cm-content');
  const text = (path: string): Promise<string> => page.evaluate((p) => (globalThis as unknown as Hook).__benchtopBook.book.items.find((i: { path: string }) => i.path === p)?.text ?? '', path);
  await expect(visual.getByRole('heading', { name: 'Before Watt' })).toBeVisible();
  // Typed on the page, seen in the code.
  await visual.getByRole('heading', { name: 'Before Watt' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' & Co');
  await expect.poll(() => text('text/page-001.xhtml')).toContain('<h1>Before Watt &amp; Co</h1>');
  await expect(code).toContainText('Before Watt &amp; Co');
  expect(await text('text/page-001.xhtml')).toContain('<a epub:type="noteref" href="#n1">1</a>');
  // Bold by its button, for words that are selected.
  await visual.getByText('Ende.').dblclick({ position: { x: 34, y: 8 } });
  await tool.getByRole('button', { name: 'Bold (Ctrl+B)' }).click();
  await expect.poll(() => text('text/page-001.xhtml')).toMatch(/<(b|strong)>Ende<\/(b|strong)>/);
  // Typed in the code, seen on the page.
  await tool.getByRole('list', { name: 'Pages' }).getByRole('button', { name: /After/ }).click();
  await expect(code).toContainText('Nothing more.');
  await code.getByText('Nothing more.').dblclick();
  await page.keyboard.press('End');
  // The editor closes the tag by itself.
  await page.keyboard.type('<p>But this.');
  await expect(visual.getByText('But this.')).toBeVisible();
  await tool.getByRole('button', { name: 'Rename' }).click();
  await tool.getByRole('textbox', { name: 'New name' }).fill('text/last.xhtml');
  await page.keyboard.press('Enter');
  await expect(tool.locator('.es-where')).toHaveText('text/last.xhtml');
  await tool
    .getByRole('list', { name: 'Pages' })
    .getByRole('button', { name: /^2\s*Watt/ })
    .click();
  await tool.getByRole('button', { name: 'Split at headings' }).click();
  await expect(tool.getByRole('list', { name: 'Pages' }).getByRole('button')).toHaveCount(4);
  await tool.getByRole('button', { name: 'Rename' }).click();
  await tool.getByRole('textbox', { name: 'New name' }).fill('text/watt.xhtml');
  await page.keyboard.press('Enter');
  await expect.poll(() => text('text/page-001.xhtml')).toContain('href="watt.xhtml#year"');
  // Contents, from the headings.
  await tool.getByRole('tab', { name: 'Contents' }).click();
  await tool.getByRole('button', { name: 'Make them' }).click();
  const toc = tool.getByRole('list', { name: 'Contents of the book' });
  await expect(toc.getByRole('button')).toHaveText(['Before Watt & Co', 'Watt', 'The Crème condenser', 'After']);
  await toc.getByRole('button', { name: 'After' }).click();
  await tool.getByRole('button', { name: 'Up', exact: true }).click();
  await expect(toc.getByRole('button')).toHaveText(['Before Watt & Co', 'After', 'Watt', 'The Crème condenser']);
  await page.keyboard.press('Control+z');
  await expect(toc.getByRole('button')).toHaveText(['Before Watt & Co', 'Watt', 'The Crème condenser', 'After']);
  // Find and replace in what people read.
  await page.keyboard.press('Control+f');
  await tool.getByRole('textbox', { name: 'Find', exact: true }).fill('beam');
  await tool.getByRole('textbox', { name: 'Replace by' }).fill('lever');
  await tool.getByRole('button', { name: 'Find all' }).click();
  await expect(tool.getByText('126 places')).toBeVisible();
  await tool.locator('.es-found').getByRole('button').first().click();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('beam');
  await tool.getByRole('button', { name: 'Replace all' }).click();
  await expect(page.getByText('Replaced 126 times.')).toBeVisible();
  // About the book.
  await tool.getByRole('tab', { name: 'About' }).click();
  await tool.getByRole('textbox', { name: 'Series' }).fill('Museum guides');
  await tool.getByRole('button', { name: 'Design one…' }).click();
  await page.getByTestId('es-cover').getByRole('button', { name: 'Put it on the book' }).click();
  await expect(tool.getByRole('list', { name: 'Pages' }).getByRole('button').first()).toContainText('Cover');
  const out = await saved(page, async () => {
    await page.keyboard.press('Control+Shift+E');
    await page.getByTestId('es-export').getByRole('button', { name: 'Export' }).click();
  });
  expect(out.name).toBe('Steam Iron - Asha Rao.epub');
  const files = unzipSync(new Uint8Array(out.data));
  expect(strFromU8(files['OEBPS/content.opf'])).toContain('<meta property="belongs-to-collection" id="series">Museum guides</meta>');
  expect(Object.keys(files)).toContain('OEBPS/images/cover.jpg');
  const checker = '/usr/share/java/epubcheck.jar';
  if (!existsSync(checker)) return;
  const dir = mkdtempSync(join(tmpdir(), 'bt-es-'));
  try {
    writeFileSync(join(dir, 'a.epub'), out.data);
    let said = '';
    try {
      said = execFileSync('sh', ['-c', 'java -jar "$1" "$2" 2>&1', 'sh', checker, join(dir, 'a.epub')], { encoding: 'utf8' });
    } catch (e) {
      said = String((e as { stdout?: string }).stdout);
    }
    expect(said).toContain('No errors or warnings detected');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mistakes are found and mended', async ({ page }) => {
  const tool = await start(page);
  const files = unzipSync(packEpub(sample()));
  files['OEBPS/text/page-003.xhtml'] = strToU8(
    strFromU8(files['OEBPS/text/page-003.xhtml']).replace('<p>Nothing more.</p>', '<p align="center">Nothing&nbsp;more.</p><p><a href="gone.xhtml">gone</a></p>'),
  );
  await add(page, tool, [file('Bad.epub', zipSync(files))]);
  await expect(inBook(tool).getByRole('heading', { name: 'Before Watt' })).toBeVisible();
  await tool.getByRole('tab', { name: 'Edit' }).click();
  await tool.getByRole('tab', { name: /^Check/ }).click();
  await expect(tool.getByText('&nbsp; is not known in XHTML', { exact: false })).toBeVisible();
  await tool.getByRole('button', { name: 'Mend all that can be mended' }).click();
  await expect(tool.getByText('is not known in XHTML', { exact: false })).toHaveCount(0);
  const left = tool.getByRole('button', { name: 'gone.xhtml leads to a file that is not in the book.' });
  await left.last().click();
  await expect(tool.locator('.es-where')).toHaveText('text/page-003.xhtml');
  const text = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopBook.book.items.find((i: { path: string }) => i.path.endsWith('page-003.xhtml')).text);
  expect(text).toContain('<p style="text-align: center">Nothing\u00a0more.</p>');
});

test('a new book is written, and goes out in other formats', async ({ page }) => {
  const tool = await start(page);
  await tool.getByRole('button', { name: 'Write a new one…' }).click();
  await page.getByTestId('es-new').getByLabel('Title').fill('Mill notes');
  await page.getByTestId('es-new').getByLabel('Author').fill('Asha Rao');
  await page.getByTestId('es-new').getByRole('button', { name: 'Begin' }).click();
  const visual = tool.frameLocator('[data-testid="es-visual"]');
  await visual.getByText('Begin here.').click({ clickCount: 3, position: { x: 34, y: 8 } });
  await page.keyboard.type('It turned slowly.');
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Hook).__benchtopBook.book.items.some((i: { text: string | null }) => i.text?.includes('It turned slowly.')))).toBe(true);
  const out = (label: RegExp) =>
    saved(page, async () => {
      await tool.getByRole('menuitem', { name: 'File' }).click();
      await page.getByRole('menuitem', { name: /^Export/ }).click();
      const d = page.getByTestId('es-export');
      const v = await d.getByRole('combobox', { name: 'As' }).locator('option').filter({ hasText: label }).getAttribute('value');
      await d.getByRole('combobox', { name: 'As' }).selectOption(v ?? '');
      await d.getByRole('button', { name: 'Export' }).click();
    });
  expect((await out(/^Plain text/)).data.toString()).toContain('Mill notes\nAsha Rao\n\nChapter 1\n\nIt turned slowly.');
  expect((await out(/^Markdown/)).data.toString()).toContain('# Chapter 1\n\nIt turned slowly.');
  expect((await out(/^One web page/)).data.toString()).toContain('<section class="book-part"');
  const docx = unzipSync(new Uint8Array((await out(/^Word/)).data));
  expect(strFromU8(docx['word/document.xml'])).toContain('It turned slowly.');
});

test('the shelf: search, order, deleting, and a catalogue for e-readers', async ({ page }) => {
  await page.addInitScript(() => {
    const put: Record<string, string> = {};
    (globalThis as unknown as { put: typeof put }).put = put;
    const state = {
      config: { port: 8090, lan: true, title: 'Benchtop', stopOnExit: false },
      server: { pid: 1, port: 8090, lan: true, started: 1, by: 'window', ready: true },
      autostart: false,
      lanAddress: '192.168.1.20',
      sites: [] as object[],
      feeds: [],
      log: '',
      folder: '/x',
    };
    let staged = {};
    (globalThis as unknown as { __benchtopHub: unknown }).__benchtopHub = async (command: string, args: Record<string, unknown>, headers?: Record<string, string>) => {
      if (command === 'hub_stage') {
        staged = args.site as object;
        return 'id';
      }
      if (command === 'hub_put') {
        const name = decodeURIComponent(headers?.['x-name'] ?? '');
        put[name] = /\.(xml|html)$/.test(name) ? new TextDecoder().decode(args as unknown as Uint8Array) : String((args as unknown as Uint8Array).length);
        return null;
      }
      if (command === 'hub_publish') state.sites = [{ ...staged, entries: 0 }];
      return structuredClone(state);
    };
  });
  const tool = await start(page);
  await add(page, tool, [
    file('Steam.epub', packEpub(sample())),
    file('Mill.txt', 'CHAPTER ONE\n\nThe wheel stood still.\n\nCHAPTER TWO\n\nThe steam came.'),
    file('Broken.epub', 'PK\u0003\u0004nothing'),
  ]);
  await expect(page.getByText(/Broken\.epub: /)).toBeVisible();
  const books = tool.getByRole('list', { name: 'Books' });
  await expect(books.getByRole('listitem')).toHaveCount(2);
  await tool.getByRole('combobox', { name: 'Sorted by' }).selectOption('title');
  await expect(books.getByRole('listitem').first()).toContainText('Mill');
  await tool.getByRole('searchbox', { name: 'Search the shelf' }).fill('asha');
  await expect(books.getByRole('listitem')).toHaveCount(1);
  await tool.getByRole('searchbox', { name: 'Search the shelf' }).fill('');
  await tool.getByRole('button', { name: 'For e-readers…' }).click();
  const net = page.getByTestId('es-net');
  await net.getByRole('button', { name: 'Put on it these 2 books' }).click();
  await expect(net.locator('.fs-live')).toContainText('http://192.168.1.20:8090/s/books/opds.xml');
  const put = await page.evaluate(() => (globalThis as unknown as { put: Record<string, string> }).put);
  expect(Object.keys(put).filter((n) => n.endsWith('.epub'))).toHaveLength(2);
  expect(put['opds.xml']).toContain('<title>Steam &amp; Iron</title>');
  expect(put['index.html']).toContain('Steam &amp; Iron');
  await net.getByRole('button', { name: 'Close' }).click();
  await tool.getByRole('checkbox', { name: 'Choose Mill' }).check();
  await tool.getByRole('button', { name: 'Delete' }).click();
  await tool.getByRole('button', { name: 'With its notes?' }).click();
  await expect(books.getByRole('listitem')).toHaveCount(1);
});

for (const theme of ['light', 'dark'])
  test(`has no serious accessibility problems (${theme})`, async ({ page }) => {
    const tool = await start(page);
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    const look = async (where: string) => {
      const results = await new AxeBuilder({ page }).include('.es-studio').exclude('iframe').analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${where}: ${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    };
    await look('empty');
    await add(page, tool, [file('Steam.epub', packEpub(sample()))]);
    await expect(inBook(tool).getByRole('heading', { name: 'Before Watt' })).toBeVisible();
    await tool.getByRole('button', { name: 'Look' }).click();
    await look('reading');
    await tool.getByRole('tab', { name: 'Edit' }).click();
    await expect(tool.frameLocator('[data-testid="es-visual"]').getByRole('heading', { name: 'Before Watt' })).toBeVisible();
    for (const t of ['About', 'Contents', 'Find', /^Check/]) {
      await tool.getByRole('tab', { name: t }).click();
      await look(String(t));
    }
    await tool.getByRole('tab', { name: 'Shelf' }).click();
    await look('shelf');
  });
