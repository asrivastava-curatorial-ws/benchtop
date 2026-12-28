/** RSS Studio, with a stand-in for the desktop app's server and network. */

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

const item = (n: number, more = '') =>
  `<item><title>Story ${n}${n === 2 ? ' about steam' : ''}</title><link>https://m.example/s/${n}</link><guid>https://m.example/s/${n}</guid><pubDate>${new Date(Date.UTC(2026, 11, 20 + n, 6)).toUTCString()}</pubDate><dc:creator>Asha Rao</dc:creator><description><![CDATA[<p>Text of story ${n}. <a href="/more">More</a><script>window.bad = 1</script></p><img src="/p${n}.png" alt="Picture ${n}">]]></description>${more}</item>`;
const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Museum News</title><link>https://m.example/</link><description>News</description>${item(3, '<enclosure url="https://m.example/talk.mp3" length="2500000" type="audio/mpeg"/>')}${item(2)}${item(1)}</channel></rss>`;
const LONG = 'The engine was built in 1903, and it ran, with short pauses, for sixty years in a mill near the river. ';
const card = (n: number) =>
  `<li class="entry"><h3><a href="/n/${n}">Notice number ${n} of the science centre</a></h3><time datetime="2026-12-0${n}">${n} December</time><p>What notice ${n} says.</p></li>`;
const PAGES: Record<string, { kind: string; text: string }> = {
  'https://m.example/': {
    kind: 'text/html',
    text: '<html><head><title>Museum</title><link rel="alternate" type="application/rss+xml" title="Museum News" href="/feed.xml"></head><body></body></html>',
  },
  'https://m.example/feed.xml': { kind: 'application/rss+xml', text: FEED },
  'https://m.example/s/3': {
    kind: 'text/html',
    text: `<html><head><title>Story 3</title></head><body><nav><a href="/">Home</a></nav><article><p>${LONG.repeat(4)}</p><p>${LONG.repeat(2)}</p></article></body></html>`,
  },
  'https://plain.example/notices': {
    kind: 'text/html',
    text: `<html><head><title>Notices</title><style>h3{color:#234}</style></head><body><main><ul>${[5, 4, 3, 2, 1].map(card).join('')}</ul></main><script>document.title = 'ran'</script></body></html>`,
  },
};

async function open(page: Page): Promise<Locator> {
  await page.addInitScript((pages) => {
    const g = globalThis as unknown as Record<string, unknown>;
    const state = {
      config: { port: 8090, lan: false, title: 'Benchtop', stopOnExit: false },
      server: null as unknown,
      autostart: false,
      lanAddress: '192.168.1.20',
      sites: [] as unknown[],
      feeds: [],
      log: '',
      folder: '/x',
    };
    const calls: [string, unknown][] = [];
    g.hubCalls = calls;
    let staged: Record<string, unknown> = {};
    g.__benchtopHub = async (command: string, args: Record<string, unknown>, headers?: Record<string, string>) => {
      calls.push([command, args instanceof Uint8Array ? { name: headers?.['x-name'], text: new TextDecoder().decode(args) } : structuredClone(args)]);
      const status = () => structuredClone(state);
      switch (command) {
        case 'hub_status':
          return status();
        case 'hub_start':
          state.server = { pid: 1, port: state.config.port, lan: state.config.lan, started: 1, by: 'window', ready: true };
          return status();
        case 'hub_stop':
          state.server = null;
          return status();
        case 'hub_configure':
          state.config = args.config as typeof state.config;
          if (state.server) state.server = { ...(state.server as object), lan: state.config.lan, port: state.config.port };
          return status();
        case 'hub_autostart':
          state.autostart = args.on as boolean;
          return status();
        case 'hub_fetch': {
          const got = (pages as Record<string, { kind: string; text: string }>)[args.url as string];
          return got ? { url: args.url, status: 200, kind: got.kind, text: got.text, etag: '', modified: '' } : { url: args.url, status: 404, kind: 'text/html', text: 'no', etag: '', modified: '' };
        }
        case 'hub_make': {
          const recipe = args.recipe as { sources: { name: string; url: string }[] };
          return {
            feed: {
              title: 'x',
              link: '',
              description: '',
              image: '',
              items: [
                {
                  id: '1',
                  title: 'Steam again',
                  link: 'https://m.example/s/2',
                  date: Date.UTC(2026, 11, 22),
                  author: 'Asha',
                  summary: '',
                  content: '<p>x</p>',
                  categories: [],
                  enclosures: [],
                  image: '',
                  source: recipe.sources[0].name || 'Museum News',
                  sourceUrl: recipe.sources[0].url,
                },
              ],
            },
            at: Date.now(),
            problems: ['other.example could not be reached'],
          };
        }
        case 'hub_stage':
          staged = args.site as Record<string, unknown>;
          return 'id1';
        case 'hub_publish':
          state.sites = [{ ...staged, entries: 0 }];
          return status();
        default:
          return null;
      }
    };
    g.__benchtopNetTransport = {
      http: async () => ({
        url: '',
        status: 200,
        reason: 'OK',
        version: 'HTTP/1.1',
        headers: [['content-type', 'image/png']],
        body: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        bodySize: 70,
        truncated: false,
        remoteAddr: null,
        headersMs: 1,
        elapsedMs: 1,
        peerCertificate: null,
      }),
    };
  }, PAGES);
  await page.goto('./#/tool/rss-studio');
  const tool = page.getByTestId('tool');
  await expect(tool.locator('.rs')).toBeVisible();
  return tool;
}
const view = (tool: Locator, name: string) => tool.getByRole('radiogroup', { name: 'Part' }).getByRole('radio', { name, exact: true }).click();
async function subscribe(tool: Locator) {
  await tool.getByRole('button', { name: 'Add a feed' }).click();
  await tool.getByLabel('Address of a site or a feed').fill('m.example');
  await tool.getByLabel('Folder').fill('Museums');
  await tool.getByRole('button', { name: 'Find feeds' }).click();
  await tool.getByRole('button', { name: 'Add Museum News' }).click();
  await expect(tool.getByRole('button', { name: /^Story 3/ })).toBeVisible();
}
async function saved(page: Page, button: Locator): Promise<{ name: string; bytes: Uint8Array }> {
  const download = page.waitForEvent('download');
  await button.click();
  const got = await download;
  return { name: got.suggestedFilename(), bytes: new Uint8Array(readFileSync(await got.path())) };
}
const noProblems = (page: Page): string[] => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  return problems;
};

test('finds a feed, reads it, and keeps what was done with it', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await subscribe(tool);
  const feeds = tool.getByRole('navigation', { name: 'Feeds' });
  await expect(feeds.getByRole('button', { name: /^Everything 3/ })).toBeVisible();
  await expect(feeds.getByRole('button', { name: /^Museums 3/ })).toBeVisible();
  await tool.getByRole('button', { name: /^Story 3/ }).click();
  const article = tool.getByRole('region', { name: 'Article', exact: true });
  await expect(article.getByRole('heading', { name: 'Story 3' })).toBeVisible();
  await expect(article.locator('.rs-body')).toContainText('Text of story 3.');
  // Nothing of the feed runs, pictures come through the app, links open outside.
  expect(await page.evaluate(() => (globalThis as { bad?: number }).bad)).toBeUndefined();
  await expect(article.getByRole('img', { name: 'Picture 3' })).toHaveAttribute('src', /^blob:/);
  await expect(article.getByRole('link', { name: 'More' })).toHaveAttribute('data-link', 'https://m.example/more');
  await expect(article.getByRole('button', { name: 'Play talk.mp3' })).toBeVisible();
  await expect(feeds.getByRole('button', { name: /^Everything 2/ })).toBeVisible();
  await article.getByRole('button', { name: 'Whole article' }).click();
  await expect(article.locator('.rs-body')).toContainText('for sixty years');
  await article.getByLabel('Add a tag').fill('engines');
  await article.getByLabel('Add a tag').press('Enter');
  await expect(feeds.getByRole('button', { name: '# engines' })).toBeVisible();
  await article.getByLabel('Note').fill('Ask for the plans');
  await article.getByLabel('Note').blur();
  // Keys, as in other readers.
  await article.getByRole('heading', { name: 'Story 3' }).click();
  await tool.locator('.rs-item[aria-current]').focus();
  await page.keyboard.press('j');
  await expect(article.getByRole('heading', { name: 'Story 2 about steam' })).toBeVisible();
  await page.keyboard.press('s');
  await expect(article.getByRole('button', { name: '★ Starred' })).toBeVisible();
  await tool.getByLabel('Search').fill('steam is:star');
  await expect(tool.locator('.rs-item')).toHaveCount(1);
  await tool.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(feeds.getByRole('button', { name: 'steam is:star' })).toBeVisible();
  await feeds.getByRole('button', { name: /^Everything/ }).click();
  await tool.getByRole('button', { name: 'Mark all read' }).click();
  await expect(feeds.getByRole('button', { name: 'Everything', exact: true })).toBeVisible();
  const opml = await saved(page, feeds.getByRole('button', { name: 'Export' }));
  expect(strFromU8(opml.bytes)).toMatch(/<outline text="Museums"[\s\S]*xmlUrl="https:\/\/m\.example\/feed\.xml"/);
  await page.waitForTimeout(900);
  await page.reload();
  await feeds.getByRole('button', { name: '# engines' }).click();
  await tool.getByRole('button', { name: /^Story 3/ }).click();
  await expect(article.getByLabel('Note')).toHaveValue('Ask for the plans');
  await feeds.getByRole('button', { name: /^Museum News/ }).click();
  await tool.getByRole('button', { name: 'Settings' }).click();
  await tool.getByRole('button', { name: 'Unsubscribe' }).click();
  await tool.getByRole('button', { name: 'Remove it and its articles?' }).click();
  await expect(tool.getByRole('heading', { name: 'Nothing to read yet' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('makes feeds: joined, from a page, and by hand', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await view(tool, 'Make feeds');
  await tool.getByRole('button', { name: 'Join and filter feeds' }).click();
  await tool.getByLabel('Title', { exact: true }).fill('Steam');
  await tool.getByLabel('Title', { exact: true }).blur();
  await tool.getByRole('button', { name: 'Add a feed' }).click();
  await tool.getByLabel('Feed', { exact: true }).fill('m.example/feed.xml');
  await tool.getByLabel('Feed', { exact: true }).blur();
  await tool.getByRole('button', { name: 'Add a rule' }).click();
  await tool.getByLabel('Rule 1: words').fill('steam');
  await tool.getByRole('button', { name: 'Try it' }).click();
  await expect(tool.getByTestId('rs-preview')).toContainText('Steam again');
  await expect(tool.getByText('other.example could not be reached')).toBeVisible();
  await tool.getByRole('button', { name: 'Go to the server' }).click();
  await tool.getByRole('button', { name: 'Start the server' }).click();
  await expect(tool.getByText('The server is running for this computer.')).toBeVisible();
  await tool.getByLabel('Other computers and phones on the network may use it').check();
  await expect(tool.getByText('http://192.168.1.20:8090/', { exact: true })).toBeVisible();
  await view(tool, 'Make feeds');
  await expect(tool.getByText('http://192.168.1.20:8090/feeds/steam.xml')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (globalThis as unknown as { hubCalls: [string, { recipes?: { slug: string; rules: unknown[]; sources: { url: string }[] }[] }][] }).hubCalls
            .filter(([c]) => c === 'hub_save_recipes')
            .pop()?.[1].recipes?.[0],
      ),
    )
    .toMatchObject({ slug: 'steam', rules: [{ action: 'keep', value: 'steam' }], sources: [{ url: 'https://m.example/feed.xml' }] });

  await tool.getByRole('button', { name: 'From a page without a feed' }).click();
  await tool.getByLabel('Page', { exact: true }).fill('https://plain.example/notices');
  await tool.getByLabel('Page', { exact: true }).blur();
  await tool.getByRole('button', { name: 'Look at the page' }).click();
  await expect(tool.getByTestId('rs-page-items')).toContainText('Notice number 5 of the science centre');
  await expect(tool.getByTestId('rs-page-items')).toContainText('5 items in all.');
  await expect(tool.getByLabel('Title', { exact: true })).toHaveValue('Notices');
  const inside = page.frameLocator('.rs-pickframe');
  await expect(inside.locator('.rs-pick-item')).toHaveCount(5);
  await tool.getByRole('radio', { name: 'Title' }).click();
  await inside.getByText('What notice 4 says.').click();
  await expect(tool.getByLabel('Title in it')).toHaveValue('p');
  await expect(tool.getByTestId('rs-page-items')).toContainText('What notice 5 says.');
  await tool.getByRole('radio', { name: 'Item' }).click();
  await inside.getByText('Notice number 2 of the science centre').click();
  await expect(tool.getByLabel('Items (CSS selector)')).toHaveValue('li.entry');
  expect(
    await page
      .frames()
      .find((f) => f.parentFrame())
      ?.title(),
  ).not.toBe('ran');

  await tool.getByRole('button', { name: 'Write one by hand' }).click();
  await tool.getByLabel('Title', { exact: true }).fill('Our Museum');
  await tool.getByLabel('Title', { exact: true }).blur();
  await tool.getByLabel('Its web page').fill('https://our.example/');
  await tool.getByRole('button', { name: 'New article' }).click();
  await tool.getByLabel('Title of the article').fill('The new gallery');
  await tool.getByLabel('Text (Markdown)').fill('It opens **today**.');
  await tool.getByLabel('Link', { exact: true }).fill('https://our.example/gallery');
  const file = await saved(page, tool.getByRole('button', { name: 'Save', exact: true }));
  expect(file.name).toBe('our-museum.xml');
  expect(strFromU8(file.bytes)).toContain('<p>It opens <strong>today</strong>.</p>');
  await tool.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(tool.getByTestId('rs-verdict')).toContainText('RSS 2.0, 1 item. No mistakes.');
  await expect
    .poll(() =>
      page.evaluate(
        () => (globalThis as unknown as { hubCalls: [string, { slug?: string; files?: Record<string, string> }][] }).hubCalls.filter(([c]) => c === 'hub_write_feed').pop()?.[1].files?.json,
      ),
    )
    .toContain('{{base}}/feeds/our-museum.json');
  expect(problems).toEqual([]);
});

test('checks a feed, points at its mistakes, and writes it anew', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await view(tool, 'Check');
  await tool.getByRole('button', { name: 'Example' }).click();
  await expect(tool.getByTestId('rs-verdict')).toContainText(/RSS 2\.0, 1 item\. \d+ mistakes\./);
  await tool.getByRole('button', { name: /An “&” stands alone/ }).click();
  await expect(tool.locator('.cm-activeLine')).toContainText('Night sky watching');
  const anew = await saved(page, tool.getByRole('button', { name: 'Atom', exact: true }));
  expect(anew.name).toBe('example.atom.xml');
  expect(strFromU8(anew.bytes)).toMatch(/<title>Night sky watching &amp; telescope making<\/title>[\s\S]*<updated>2026-12-26T00:00:00Z<\/updated>/);
  await tool.getByLabel('Or its address').fill('m.example/feed.xml');
  await tool.getByRole('button', { name: 'Fetch' }).click();
  await expect(tool.getByTestId('rs-verdict')).toContainText('RSS 2.0, 3 items. No mistakes.');
  expect(problems).toEqual([]);
});

test('makes a digest and a wall', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await subscribe(tool);
  await view(tool, 'Digest');
  await tool.getByLabel('From the last').selectOption('0');
  await tool.getByLabel('Title', { exact: true }).fill('Our week');
  await tool.getByLabel(/^Story 1/).uncheck();
  const book = await saved(page, tool.getByRole('button', { name: 'Make it from 2 articles' }));
  expect(book.name).toBe('Our week.epub');
  const inside = unzipSync(book.bytes);
  const text = Object.entries(inside)
    .filter(([k]) => k.endsWith('.xhtml'))
    .map(([, v]) => strFromU8(v))
    .join('\n');
  expect(text).toContain('Text of story 3.');
  expect(text).not.toContain('Text of story 1.');
  expect(Object.keys(inside)).toContain('OEBPS/images/1.png');
  await tool.getByRole('radio', { name: /^Table/ }).check();
  expect(strFromU8((await saved(page, tool.getByRole('button', { name: 'Make it from 2 articles' }))).bytes)).toContain('Story 2 about steam,Museum News,Asha Rao');

  await view(tool, 'News wall');
  await tool.getByLabel('Heading').fill('What is new');
  await tool.getByRole('button', { name: 'Show it' }).click();
  const wall = page.getByRole('dialog', { name: 'What is new' });
  await expect(wall.getByRole('heading', { name: 'Story 3' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(wall.getByRole('heading', { name: 'Story 2 about steam' })).toBeVisible();
  await wall.getByRole('button', { name: 'End' }).click();
  await expect(wall).toHaveCount(0);
  await tool.getByRole('button', { name: 'Make one' }).click();
  await tool.getByRole('button', { name: 'Write one by hand' }).click();
  await tool.getByLabel('Title', { exact: true }).fill('Notices');
  await tool.getByLabel('Title', { exact: true }).blur();
  await view(tool, 'News wall');
  await tool.getByRole('button', { name: 'Put it on the server' }).click();
  await expect(tool.getByRole('button', { name: 'Put it on the server again' })).toBeVisible();
  // The published page runs without the app: it reads the feed and draws its own codes.
  const source = await page.evaluate(() => (globalThis as unknown as { hubCalls: [string, { text?: string }][] }).hubCalls.find(([c]) => c === 'hub_put')?.[1].text ?? '');
  await page.route('http://wall.example/**', (route) =>
    route.request().url().endsWith('.json')
      ? route.fulfill({ json: { items: [{ id: '1', title: 'On the wall', url: 'https://m.example/s/1', content_html: '<p>Some words</p>', date_published: '2026-12-20T00:00:00Z' }] } })
      : route.fulfill({ contentType: 'text/html', body: source }),
  );
  await page.goto('http://wall.example/s/wall-notices/');
  await expect(page.getByRole('heading', { name: 'On the wall' })).toBeVisible();
  await expect(page.locator('#code svg')).toBeVisible();
  expect(problems).toEqual([]);
});

for (const theme of ['light', 'dark'] as const)
  test(`every part can be used by everyone (${theme})`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.emulateMedia({ colorScheme: theme });
    const tool = await open(page);
    const scan = async (where: string) => {
      const found = await new AxeBuilder({ page }).include('[data-testid=tool]').exclude('iframe').analyze();
      expect(found.violations.map((v) => `${where}: ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    };
    await scan('start');
    await subscribe(tool);
    await tool.getByRole('button', { name: /^Story 3/ }).click();
    await expect(tool.locator('.rs-body')).toContainText('Text of story 3.');
    await scan('reader');
    await tool.getByRole('button', { name: 'Rules' }).click();
    await tool.getByRole('button', { name: 'Add a rule' }).click();
    await scan('rules');
    await tool.getByRole('button', { name: 'Done' }).click();
    await view(tool, 'Make feeds');
    await scan('nothing made');
    await tool.getByRole('button', { name: 'From a page without a feed' }).click();
    await tool.getByLabel('Page', { exact: true }).fill('https://plain.example/notices');
    await tool.getByLabel('Page', { exact: true }).blur();
    await tool.getByRole('button', { name: 'Look at the page' }).click();
    await expect(tool.getByTestId('rs-page-items')).toContainText('5 items');
    await scan('from a page');
    await tool.getByRole('button', { name: 'Write one by hand' }).click();
    await tool.getByRole('button', { name: 'New article' }).click();
    await scan('by hand');
    await view(tool, 'Check');
    await tool.getByRole('button', { name: 'Example' }).click();
    await scan('check');
    await view(tool, 'Digest');
    await scan('digest');
    await view(tool, 'News wall');
    await scan('wall');
    await view(tool, 'Server');
    await tool.getByRole('button', { name: 'Start the server' }).click();
    await scan('server');
  });
