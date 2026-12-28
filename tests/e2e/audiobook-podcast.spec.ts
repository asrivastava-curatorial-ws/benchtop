/** Audiobook & Podcast Studio, from the microphone to the finished files. */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { readId3 } from '../../src/lib/audio/id3';
import { encodePcm, wavHeader } from '../../src/lib/audio/wav';
import { openZip } from '../../src/lib/podcast/zip';

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ timeout: 120_000 });

const RATE = 44100;

/** Something like speech: a buzz through moving formants, in syllables, with quiet between the sentences. */
function speech(parts: readonly { from: number; to: number }[], seconds: number, channels = 1): Buffer {
  const x = new Float32Array(Math.round(seconds * RATE));
  let noise = 12345;
  for (let i = 0; i < x.length; i++) {
    noise = (Math.imul(noise, 1103515245) + 12345) & 0x7fffffff;
    x[i] = (noise / 0x7fffffff - 0.5) * 0.0006;
  }
  for (const p of parts)
    for (let i = Math.round(p.from * RATE); i < Math.min(x.length, Math.round(p.to * RATE)); i++) {
      const t = i / RATE;
      const syllable = Math.max(0, Math.sin(Math.PI * 4.2 * (t - p.from))) ** 0.6;
      const phase = (t * (118 + 14 * Math.sin(t * 2.1))) % 1;
      const buzz = Math.exp(-phase * 7) * Math.sin(2 * Math.PI * phase * (5 + 2 * Math.sin(t * 3)));
      x[i] += buzz * syllable * 0.35;
    }
  const sound = Array.from({ length: channels }, () => x);
  return Buffer.concat([wavHeader({ rate: RATE, channels, bits: 16, frames: x.length }), encodePcm(sound, 16)]);
}
const TALK = speech(
  [
    { from: 0.2, to: 2 },
    { from: 2.6, to: 5.4 },
    { from: 8, to: 10.5 },
  ],
  11.5,
);
const SUBTITLES = `1
00:00:00,200 --> 00:00:02,000
The lamp was, um, lit.

2
00:00:02,600 --> 00:00:05,400
She counted counted the stairs.

3
00:00:08,000 --> 00:00:10,500
Then she saw the ship.
`;

async function open(page: Page): Promise<Locator> {
  await page.goto('./#/tool/audiobook-podcast');
  const tool = page.getByTestId('tool');
  await expect(tool.getByTestId('aps-new-audiobook')).toBeVisible();
  return tool;
}
async function choose(page: Page, trigger: Locator, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles(files);
}
const wav = (name: string, buffer = TALK) => ({ name, mimeType: 'audio/wav', buffer });
async function saved(page: Page, button: Locator): Promise<Uint8Array> {
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await button.click();
  return new Uint8Array(readFileSync(await (await download).path()));
}
const list = async (bytes: Uint8Array) => {
  const entries = await openZip(new Blob([bytes as BlobPart]));
  return new Map(entries.map((e) => [e.name.replace(/^[^/]+\//, ''), e]));
};
const text = async (files: Awaited<ReturnType<typeof list>>, name: string) => new TextDecoder().decode(await files.get(name)?.bytes());
/** Length in seconds of an MP3 with a constant bit rate, from its size. */
const lengthOf = (mp3: Uint8Array, kbit: number) => ((mp3.length - (mp3[0] === 0x49 ? 10 + ((mp3[6] << 21) | (mp3[7] << 14) | (mp3[8] << 7) | mp3[9]) : 0)) * 8) / (kbit * 1000);
const seconds = async (tool: Locator) => {
  const t = (await tool.getByTestId('aps-time').textContent()) ?? '';
  const [m, s] = (/\/ (\d+):(\d+)/.exec(t) ?? []).slice(1).map(Number);
  return m * 60 + s;
};
function noProblems(page: Page): string[] {
  const list: string[] = [];
  page.on('pageerror', (e) => list.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('about:srcdoc') && list.push(m.text()));
  return list;
}

test('records a script paragraph by paragraph, and reads one again', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await tool.getByTestId('aps-new-audiobook').click();
  await tool.getByTestId('aps-script').fill('# One\n\nThe first paragraph.\n\n> slowly\n\nThe second paragraph.');
  await tool.getByTestId('aps-view-record').click();
  const prompt = tool.getByTestId('aps-prompt');
  await tool.getByTestId('aps-record').click();
  await expect(tool.getByTestId('aps-stop')).toBeVisible();
  await page.waitForTimeout(1500);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(1500);
  await page.keyboard.press('ArrowDown');
  await expect(prompt.locator('.is-now')).toHaveText('The second paragraph.');
  await page.waitForTimeout(1500);
  await tool.getByTestId('aps-stop').click();
  await expect(prompt.locator('.is-done')).toHaveCount(3);

  // One clip for each paragraph. Reading the middle one again replaces only that.
  await tool.getByTestId('aps-view-edit').click();
  const before = await seconds(tool);
  expect(before).toBeGreaterThanOrEqual(3);
  await tool.getByTestId('aps-view-record').click();
  await prompt.getByRole('button', { name: 'The first paragraph.' }).click();
  await tool.getByTestId('aps-again').click();
  await expect(tool.getByTestId('aps-stop')).toBeVisible();
  // The words before it are heard first, so the take starts later.
  await expect(tool.getByRole('timer')).toHaveText(/^0:0[2-9]$/, { timeout: 15_000 });
  await page.keyboard.press('r');
  await expect(tool.getByTestId('aps-record')).toBeVisible();
  await expect(prompt.locator('.is-done')).toHaveCount(3);
  await tool.getByTestId('aps-view-edit').click();
  expect(Math.abs((await seconds(tool)) - before)).toBeLessThanOrEqual(3);
  await tool.getByTestId('aps-undo').click();
  await expect.poll(() => seconds(tool)).toBe(before);

  // It is all there after the tool was closed.
  await page.reload();
  await tool
    .getByTestId('aps-shelf')
    .getByRole('button', { name: /Untitled book/ })
    .first()
    .click();
  await tool.getByRole('button', { name: /Chapter 1/ }).click();
  await tool.getByTestId('aps-view-edit').click();
  await expect.poll(() => seconds(tool)).toBe(before);
  expect(problems).toEqual([]);
});

test('edits by the text, checks and publishes an audiobook', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await tool.getByTestId('aps-new-audiobook').click();
  await tool.getByTestId('aps-script').fill('The lamp was lit.\n\nShe counted the stairs.\n\nThen she saw the ship.');
  await tool.getByTestId('aps-title').fill('The Lamp');
  await tool.getByTestId('aps-view-details').click();
  await tool.getByLabel('Title', { exact: true }).fill('Tide');
  await tool.getByLabel('Author', { exact: true }).fill('A. Writer');
  await tool.getByLabel('Narrator', { exact: true }).fill('B. Reader');
  await tool.getByTestId('aps-view-edit').click();
  await choose(page, tool.getByTestId('aps-add-first'), [wav('take.wav')]);
  await expect.poll(() => seconds(tool)).toBe(12);
  await choose(page, tool.getByTestId('aps-subtitles'), [{ name: 'take.srt', mimeType: 'text/plain', buffer: Buffer.from(SUBTITLES) }]);
  const said = tool.getByTestId('aps-words');
  await expect(said).toContainText('was, um, lit.');
  await tool.getByTestId('aps-fillers').click();
  await expect(said).not.toContainText('um');
  await tool.getByRole('button', { name: 'Take out 1 repeated word' }).click();
  await expect(said).toContainText('She counted the stairs.');
  await tool.getByTestId('aps-pauses').click();
  await expect(tool.getByTestId('aps-pauses')).toHaveText('No long pauses');
  await expect.poll(() => seconds(tool)).toBeLessThan(11);

  // Words picked in the text are cut out of the sound.
  await said.getByText('Then', { exact: false }).last().click();
  const long = await seconds(tool);
  await page.keyboard.press('Delete');
  await expect(said).not.toContainText('Then');
  await tool.getByTestId('aps-undo').click();
  await expect(said).toContainText('Then she saw the ship.');
  expect(await seconds(tool)).toBe(long);

  await tool.getByTestId('aps-view-check').click();
  await tool.getByTestId('aps-measure').click();
  await expect(tool.getByTestId('aps-measured').locator('.is-bad')).toHaveCount(0, { timeout: 60_000 });
  await expect(tool.getByTestId('aps-measured')).toContainText('dB RMS');
  await expect(tool.getByTestId('aps-match')).toContainText('100%');

  await tool.getByTestId('aps-view-details').click();
  await tool.getByRole('radio', { name: 'Cover' }).click();
  await tool.getByTestId('aps-cover-use').click();
  await expect(tool).toContainText('3000 × 3000 pixels', { timeout: 30_000 });
  await tool.getByTestId('aps-view-publish').click();
  for (const k of ['one', 'epub', 'daisy', 'w3c', 'site', 'transcripts']) await tool.getByTestId(`aps-want-${k}`).check();
  await expect(tool.getByTestId('aps-want-m4b')).toBeDisabled();
  const files = await list(await saved(page, tool.getByTestId('aps-make')));
  await expect(tool.getByTestId('aps-made')).toBeVisible();
  expect([...files.keys()].sort()).toEqual(
    expect.arrayContaining([
      'cover.jpg',
      'MP3/01-The-Lamp.mp3',
      'MP3/Retail-Sample.mp3',
      'MP3/playlist.m3u8',
      'Tide.mp3',
      'Tide.cue',
      'Tide.epub',
      'Tide.lpf',
      'DAISY/ncc.html',
      'index.html',
      'player.js',
      'transcripts/01-The-Lamp.vtt',
    ]),
  );
  const chapter = (await files.get('MP3/01-The-Lamp.mp3')?.bytes()) as Uint8Array;
  expect(readId3(chapter)).toMatchObject({ title: 'The Lamp', artist: 'A. Writer', album: 'Tide' });
  // One second of quiet before, three after, at 192 kbit/s.
  const finished = lengthOf(chapter, 192);
  expect(finished).toBeGreaterThan(long + 1);
  expect(finished).toBeLessThan(long + 5);
  const epub = await list((await files.get('Tide.epub')?.bytes()) as Uint8Array);
  const inside = await openZip(new Blob([(await files.get('Tide.epub')?.bytes()) as BlobPart]));
  expect(inside[0].name).toBe('mimetype');
  expect(epub.size).toBeGreaterThan(6);
  // The words in the captions are where they are in the finished file: one second later than on the timeline.
  expect(await text(files, 'transcripts/01-The-Lamp.vtt')).toMatch(/^WEBVTT\n\n00:00:01\.[0-3]/);
  expect(problems).toEqual([]);
});

test('makes a podcast with music and its feed, and takes one over from a feed', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await tool.getByTestId('aps-new-podcast').click();
  await tool.getByTestId('aps-view-details').click();
  await tool.getByLabel('Name', { exact: true }).fill('Salt & Light');
  await tool.getByLabel('Address of the finished folder').fill('https://example.org/show/');
  await tool.getByTestId('aps-category').selectOption('Science');
  await tool.getByRole('radio', { name: 'This episode' }).click();
  await tool.getByLabel('Title', { exact: true }).fill('Lighthouses');
  await tool.getByLabel('Show notes').fill('With **Meera**');
  await tool.getByTestId('aps-view-edit').click();
  await choose(page, tool.getByTestId('aps-add'), [wav('host.wav')]);
  await expect.poll(() => seconds(tool)).toBe(12);
  await choose(page, tool.getByTestId('aps-add'), [wav('tune.wav', speech([{ from: 0, to: 14 }], 14, 2))]);
  // The voice went to the first empty voice track, the stereo tune to the music track.
  await expect.poll(() => seconds(tool)).toBe(14);
  await expect(tool.locator('.aps-head')).toHaveCount(3);
  // A chapter at eight seconds.
  await tool.getByTestId('aps-timeline').focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('m');
  await tool.getByRole('radio', { name: 'Clip' }).click();
  await tool.getByLabel('Title at 0:08').fill('The keeper');
  await tool.getByTestId('aps-view-publish').click();
  const files = await list(await saved(page, tool.getByTestId('aps-make')));
  const audio = [...files.keys()].find((n) => /^audio\/.*Lighthouses\.mp3$/.test(n)) as string;
  const tags = readId3((await files.get(audio)?.bytes()) as Uint8Array);
  expect(tags?.chapters.map((c) => c.title)).toEqual(['Lighthouses', 'The keeper']);
  const feed = await text(files, 'feed.xml');
  expect(feed).toContain('<title>Salt &amp; Light</title>');
  expect(feed).toContain(`length="${files.get(audio)?.size}"`);
  expect(feed).toContain('<itunes:category text="Science"/>');
  expect(feed).toMatch(/<podcast:chapters url="https:\/\/example\.org\/show\/chapters\/[^"]+" type="application\/json\+chapters"\/>/);
  const guid = /<podcast:guid>([^<]+)</.exec(feed)?.[1];
  expect([...files.keys()].some((n) => /^episodes\/.*\.html$/.test(n))).toBe(true);

  // Made again without a change, the feed is the same and the sound is left out; with another title the file keeps its name.
  await tool.getByTestId('aps-want-changed').check();
  const second = await list(await saved(page, tool.getByTestId('aps-make')));
  await expect(tool.getByTestId('aps-made')).toContainText('1 episode had not changed.');
  expect([...second.keys()].filter((n) => n.startsWith('audio/'))).toEqual([]);
  const plain = (xml: string) => xml.replace(/<lastBuildDate>.*?<\/lastBuildDate>/, '');
  expect(plain(await text(second, 'feed.xml'))).toBe(plain(feed));
  await tool.getByTestId('aps-title').fill('The lighthouses');
  const third = await list(await saved(page, tool.getByTestId('aps-make')));
  expect([...third.keys()]).toContain(audio);
  expect(await text(third, 'feed.xml')).toContain('<title>The lighthouses</title>');
  await tool.getByTestId('aps-title').fill('Lighthouses');

  // Somebody else's Benchtop opens the feed: the episode stays where it is.
  await tool.getByTestId('aps-leave').click();
  await tool.getByTestId('aps-from-feed').click();
  await choose(page, tool.getByTestId('aps-feed-file'), [{ name: 'feed.xml', mimeType: 'text/xml', buffer: Buffer.from(feed) }]);
  await expect(tool.getByTestId('aps-title')).toHaveValue('Lighthouses');
  await tool.getByLabel('Address of the finished folder').fill('https://new.example/');
  await tool.getByTestId('aps-view-publish').click();
  const again = await text(await list(await saved(page, tool.getByTestId('aps-make'))), 'feed.xml');
  expect(again).toContain(`https://example.org/show/${encodeURI(audio)}`);
  expect(again).toContain(guid as string);
  // Another recording takes its place.
  await tool.getByTestId('aps-view-edit').click();
  await expect(tool).toContainText('This episode is out already');
  await choose(page, tool.getByTestId('aps-add-first'), [wav('new.wav')]);
  await expect.poll(() => seconds(tool)).toBe(12);
  await tool.getByTestId('aps-view-publish').click();
  const replaced = await text(await list(await saved(page, tool.getByTestId('aps-make'))), 'feed.xml');
  expect(replaced).toMatch(/<enclosure url="https:\/\/new\.example\/audio\/[^"]+Lighthouses\.mp3"/);
  expect(problems).toEqual([]);
});

test('brings in a manuscript, and keeps a whole project in one file', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  const chapter = (title: string, body: string) => strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`);
  const epub = zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ),
    'c.opf': strToU8(
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">x</dc:identifier><dc:title>The River</dc:title><dc:creator>Asha Rao</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    ),
    'a.xhtml': chapter('Rain', 'It began with rain.'),
    'b.xhtml': chapter('Flood', 'Then the water came.'),
  });
  await choose(page, tool.getByTestId('aps-from-manuscript'), [{ name: 'river.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(epub) }]);
  await expect(tool.getByTestId('aps-title')).toHaveValue('Rain');
  await expect(tool.getByTestId('aps-script')).toHaveValue('# Rain\n\nIt began with rain.');
  await tool.getByRole('button', { name: /Opening credits/ }).click();
  await expect(tool.getByTestId('aps-script')).toHaveValue(/The River\.\n\nWritten by Asha Rao\./);
  await tool.getByTestId('aps-view-edit').click();
  await choose(page, tool.getByTestId('aps-add-first'), [wav('credits.wav')]);
  await expect.poll(() => seconds(tool)).toBe(12);
  const file = await saved(page, tool.getByTestId('aps-save'));
  const entries = await openZip(new Blob([file as BlobPart]));
  expect(entries.map((e) => e.name).filter((n) => n.startsWith('sounds/'))).toHaveLength(1);

  await tool.getByTestId('aps-leave').click();
  await tool.getByRole('button', { name: 'Remove The River' }).click();
  await tool.getByRole('button', { name: 'Remove it and its recordings' }).click();
  await expect(tool.getByTestId('aps-shelf')).toHaveCount(0);
  await choose(page, tool.getByTestId('aps-open-file'), [{ name: 'The River.bookcast', mimeType: 'application/zip', buffer: Buffer.from(file) }]);
  await expect(tool.getByTestId('aps-title')).toHaveValue('Opening credits');
  await tool.getByTestId('aps-view-edit').click();
  await expect.poll(() => seconds(tool)).toBe(12);
  await tool.getByTestId('aps-play').click();
  await expect(tool.getByTestId('aps-time')).toHaveText(/^0:0[1-9]/);
  await tool.getByTestId('aps-play').click();
  expect(problems).toEqual([]);
});

test('makes an audio guide with labels for the exhibits', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await tool.getByTestId('aps-new-guide').click();
  await tool.getByTestId('aps-script').fill('Welcome to the hall.');
  await tool.getByTestId('aps-view-edit').click();
  await choose(page, tool.getByTestId('aps-add-first'), [wav('one.wav')]);
  await tool.getByTestId('aps-add-item').click();
  await tool.getByTestId('aps-title').fill('The dynamo');
  await choose(page, tool.getByTestId('aps-add-first'), [wav('two.wav')]);
  await expect.poll(() => seconds(tool)).toBe(12);
  await tool.getByTestId('aps-view-publish').click();
  await expect(tool.getByTestId('aps-want-labels')).toBeDisabled();
  await tool.getByTestId('aps-view-details').click();
  await tool.getByLabel('Address of the finished folder').fill('https://museum.example/hall/');
  await tool.getByTestId('aps-view-publish').click();
  const files = await list(await saved(page, tool.getByTestId('aps-make')));
  const index = await text(files, 'index.html');
  expect(index).toContain('data-number="2"');
  expect(index).toContain('Welcome to the hall.');
  const labels = await text(files, 'labels.html');
  expect(labels.match(/<svg/g)).toHaveLength(2);
  expect(labels).toContain('The dynamo');
  expect(problems).toEqual([]);

  // On a visitor's phone: the number keys play a stop, and once saved the guide needs no network.
  const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', mp3: 'audio/mpeg', jpg: 'image/jpeg', webmanifest: 'application/manifest+json' };
  const contents = new Map(await Promise.all([...files].map(async ([name, e]) => [name, Buffer.from(await e.bytes())] as const)));
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname.slice(1)) || 'index.html';
    const body = contents.get(name);
    response.writeHead(body ? 200 : 404, { 'content-type': types[name.split('.').pop() ?? ''] ?? 'application/octet-stream' }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const visitor = await page.context().newPage();
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await visitor.goto(`${address}?n=2`);
    await expect(visitor.locator('.playing')).toHaveText('The dynamo');
    await visitor.getByRole('button', { name: '1', exact: true }).click();
    await expect(visitor.locator('.playing')).not.toHaveText('The dynamo');
    await expect.poll(() => visitor.evaluate(() => (document.querySelector('audio') as HTMLAudioElement).currentTime)).toBeGreaterThan(0.3);
    await visitor.getByText('Read it').first().click();
    await expect(visitor.getByText('Welcome to the hall.')).toBeVisible();
    await visitor.getByRole('button', { name: 'Save for use without a network' }).click();
    await expect(visitor.getByRole('button', { name: 'Saved on this phone' })).toBeVisible({ timeout: 30_000 });
    await new Promise((done) => server.close(done).closeAllConnections());
    await visitor.reload();
    await visitor.getByRole('button', { name: '2', exact: true }).click();
    await expect.poll(() => visitor.evaluate(() => (document.querySelector('audio') as HTMLAudioElement).currentTime)).toBeGreaterThan(0.3);
    await visitor.close();
  } finally {
    server.close();
  }
});

test('lines up two recordings, cleans one and saves a short video', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  await tool.getByTestId('aps-new-podcast').click();
  await tool.getByTestId('aps-view-edit').click();
  // The guest's own recorder was started 1.3 seconds later, and heard everything more quietly.
  const words = [
    { from: 2, to: 3.1 },
    { from: 3.5, to: 6.2 },
    { from: 7.9, to: 8.6 },
    { from: 9.3, to: 12.4 },
  ];
  const early = speech(words, 14);
  const samples = (early.length - 44) / 2;
  const late = Buffer.concat([wavHeader({ rate: RATE, channels: 1, bits: 16, frames: samples - Math.round(1.3 * RATE) }), early.subarray(44 + Math.round(1.3 * RATE) * 2)]);
  await choose(page, tool.getByTestId('aps-add'), [wav('host.wav', early)]);
  await expect.poll(() => seconds(tool)).toBe(14);
  await choose(page, tool.getByTestId('aps-add'), [wav('guest.wav', late)]);
  await expect.poll(async () => (await tool.getByTestId('aps-timeline').getAttribute('aria-valuemax')) ?? '').toBe('14');
  await tool.getByTestId('aps-sound-1').click();
  await tool.getByRole('button', { name: 'Line up with Host' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Moved' })).toHaveText(/Moved “Guest” by 1\.30 s\./);

  await tool.getByTestId('aps-clean').click();
  await expect(tool.getByRole('button', { name: 'Back to the original' })).toBeVisible({ timeout: 60_000 });
  await tool.getByRole('button', { name: 'Back to the original' }).click();
  await expect(tool.getByRole('button', { name: 'Back to the original' })).toHaveCount(0);

  await tool.getByTestId('aps-view-publish').click();
  await tool.getByLabel('Shape').selectOption('wide');
  await tool.getByRole('slider', { name: /^Runs for/ }).fill('5');
  await tool.getByTestId('aps-gram').click();
  const video = await saved(page, tool.getByRole('button', { name: 'Save the video…' }));
  expect(video.length).toBeGreaterThan(20_000);
  const head = Buffer.from(video.subarray(0, 64)).toString('latin1');
  expect(head.includes('webm') || head.includes('ftyp')).toBe(true);
  expect(problems).toEqual([]);
});

test('turns finished sound files into chapters', async ({ page }) => {
  const tool = await open(page);
  await choose(page, tool.getByTestId('aps-from-sounds'), [wav('10 - The_End.wav'), wav('2 - Middle.wav'), wav('1 Opening Credits.wav')]);
  const chapters = tool.getByRole('navigation', { name: 'Chapters' });
  await expect(tool.getByTestId('aps-title')).toHaveValue('Opening Credits');
  await expect(chapters.getByRole('listitem').nth(1)).toContainText('Middle');
  await expect(chapters.getByRole('listitem').nth(2)).toContainText('The End');
  await expect(chapters).toContainText('0:35 in all', { timeout: 30_000 });

  // A sound let go on the studio goes on the timeline of the open chapter.
  await page.evaluate(
    (bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], 'More.wav', { type: 'audio/wav' }));
      document.querySelector('[data-testid=aps-timeline]')?.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    [...TALK],
  );
  await expect(tool.locator('.aps-head')).toHaveCount(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const)
  test(`every step is accessible in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    const tool = await open(page);
    const audit = async (where: string) => {
      const results = await new AxeBuilder({ page }).include('[data-testid=tool]').exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(
        results.violations
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => `${where}: ${v.id} ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.failureSummary?.split('\n')[1] ?? ''}`)}`),
      ).toEqual([]);
    };
    await audit('home');
    await tool.getByTestId('aps-new-podcast').click();
    await tool.getByTestId('aps-view-write').click();
    await tool.getByTestId('aps-script').fill('# Hello\n\nShe counted the stairs.\n\n> a note\n\nMore.');
    await audit('write');
    await tool.getByTestId('aps-view-edit').click();
    await choose(page, tool.getByTestId('aps-add'), [wav('host.wav')]);
    await expect.poll(() => seconds(tool)).toBe(12);
    await choose(page, tool.getByTestId('aps-subtitles'), [{ name: 'a.srt', mimeType: 'text/plain', buffer: Buffer.from(SUBTITLES) }]);
    await expect(tool.getByTestId('aps-words')).toBeVisible();
    await tool.getByTestId('aps-words').getByText('lit.').click();
    await audit('edit by text');
    await tool.getByTestId('aps-sound-0').click();
    await audit('voice');
    await tool.getByTestId('aps-timeline').focus();
    await page.keyboard.press('m');
    await page.keyboard.press('Enter');
    await expect(tool.getByRole('heading', { name: 'Clip' })).toBeVisible();
    await audit('clip');
    await tool.getByTestId('aps-view-record').click();
    await tool.getByTestId('aps-mic').click();
    await expect(tool.getByRole('img', { name: 'Level of Host' })).toBeVisible();
    // Only the host is recorded until somebody else is ticked; two on one input would record the same.
    await expect(tool.getByRole('img', { name: 'Level of Guest' })).toHaveCount(0);
    await tool.getByRole('checkbox', { name: 'Guest' }).check();
    await expect(tool).toContainText('Host and Guest listen to the same input');
    await tool.getByLabel('Channel of Guest').selectOption('1');
    await expect(tool).not.toContainText('listen to the same input');
    await audit('record');
    await tool.getByTestId('aps-view-check').click();
    await tool.getByTestId('aps-measure').click();
    await expect(tool.getByTestId('aps-measured')).toBeVisible({ timeout: 60_000 });
    await audit('check');
    await tool.getByTestId('aps-view-details').click();
    await audit('details of the show');
    await tool.getByRole('radio', { name: 'This episode' }).click();
    await tool.getByLabel('Show notes').fill('Hello');
    await tool.getByRole('button', { name: 'Add a person' }).click();
    await audit('details of the episode');
    await tool.getByRole('radio', { name: 'Cover' }).click();
    await audit('cover');
    await tool.getByTestId('aps-view-publish').click();
    await tool.getByTestId('aps-gram').click();
    await expect(tool.getByTestId('aps-gram-view')).toBeVisible();
    await audit('publish');
  });
