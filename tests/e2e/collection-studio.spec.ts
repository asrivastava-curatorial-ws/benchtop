import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { toBuffer } from 'bwip-js/node';

/** What the studio holds, looked at from the page. */
// biome-ignore lint/suspicious/noExplicitAny: read by the test alone
const look = <T>(page: Page, f: (d: any) => T): Promise<T> => page.evaluate(`(${f.toString()})(globalThis.__benchtopCollection)`) as Promise<T>;
async function open(page: Page, example = true): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as { __benchtopCollection?: unknown }).__benchtopCollection = null;
  });
  await page.goto('/#/tool/collection-studio');
  const tool = page.getByTestId('tool');
  await expect(tool.getByText('This collection is empty')).toBeVisible({ timeout: 30_000 });
  if (example) {
    await menu(page, 'File', 'New or open a collection…');
    await page.getByRole('button', { name: 'Try the example' }).click();
    await expect(tool.getByText('20 records')).toBeVisible();
  }
  return tool;
}
async function menu(page: Page, top: string, item: string): Promise<void> {
  await page.getByTestId('tool').getByRole('menuitem', { name: top, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
}
const tab = (tool: Locator, name: string) => tool.getByRole('tab', { name, exact: true }).click();
const file = (name: string, text: string | Buffer, mimeType = 'text/plain') => ({ name, mimeType, buffer: typeof text === 'string' ? Buffer.from(text) : text });

test('writes records down, finds them, and puts them back', async ({ page }) => {
  const tool = await open(page, false);
  await tool.getByRole('button', { name: 'New record…' }).click();
  await page.getByRole('button', { name: 'Book', exact: true }).click();
  const record = tool.getByRole('region', { name: 'The open record' });
  await record.getByLabel('Title', { exact: true }).fill('Molecular Diffraction of Light');
  await record.getByLabel('Authors', { exact: true }).fill('Raman, C. V.');
  await record.getByLabel('Authors', { exact: true }).press('Enter');
  await record.getByLabel('Another: authors').fill('Krishnan, K. S.');
  await record.getByLabel('Year', { exact: true }).fill('1922');
  await record.getByLabel('Class number', { exact: true }).fill('535.4');
  await record.getByLabel('Languages', { exact: true }).fill('English, kn');
  await record.getByLabel('Languages', { exact: true }).press('Tab');
  await expect
    .poll(() => look(page, (d) => d.item.values))
    .toEqual({ title: 'Molecular Diffraction of Light', authors: ['Raman, C. V.', 'Krishnan, K. S.'], year: '1922', class: '535.4', language: ['eng', 'kan'] });
  // Its copy has a number already; a place is made on the way.
  await expect(record.getByLabel('Number', { exact: true })).toHaveValue('00001');
  await record.getByLabel('Place', { exact: true }).last().selectOption('+');
  await record.getByLabel('Place, new').fill('Library › Shelf 1');
  await record.getByLabel('Place, new').press('Enter');
  await record.getByText('More about this copy').click();
  await record.getByRole('button', { name: 'Make the call number' }).click();
  await expect(record.getByLabel('Call number', { exact: true })).toHaveValue('535.4 RAM');
  // A picture.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), record.getByRole('button', { name: 'Add pictures…' }).click()]);
  await chooser.setFiles(file('cover.png', await toBuffer({ bcid: 'qrcode', text: 'cover', scale: 8 }), 'image/png'));
  await expect(record.getByRole('button', { name: 'Picture: cover.png' })).toBeVisible();

  await page.waitForTimeout(1000);
  await page.reload();
  const again = page.getByTestId('tool');
  await expect(again.getByText('1 record', { exact: true })).toBeVisible();
  await again.getByTestId('cl-search').fill('krishnan year:1920-1930 in:"shelf 1"');
  await again.getByRole('row').filter({ hasText: 'Molecular' }).click();
  await expect(again.getByRole('button', { name: 'Picture: cover.png' }).locator('img')).toBeVisible();
  await again.getByTestId('cl-search').fill('author:newton');
  await expect(again.getByText('0 of 1 records')).toBeVisible();

  // Deleted, and there again.
  await again.getByTestId('cl-search').fill('');
  await menu(page, 'Edit', 'Delete the record…');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(again.getByText('This collection is empty')).toBeVisible();
  await menu(page, 'Edit', 'Undo delete a record');
  await expect(again.getByRole('row').filter({ hasText: 'Molecular' })).toBeVisible();
});

test('the list is chosen from, ordered and changed all at once', async ({ page }) => {
  const tool = await open(page);
  const list = tool.getByRole('grid', { name: 'Records' });
  await tool.getByLabel('Exhibits').check();
  await expect(tool.getByText('2 of 20 records')).toBeVisible();
  await tool.getByLabel('Exhibits').uncheck();
  await tool.getByRole('button', { name: 'Gallery 2' }).click();
  await expect(tool.getByText('3 of 20 records')).toBeVisible();
  await tool.getByRole('button', { name: 'Everywhere' }).click();
  await list.getByRole('button', { name: 'Year' }).click();
  await expect(list.getByRole('row').nth(1)).toContainText('Micrographia');
  await list.getByRole('button', { name: /^Year/ }).click();
  await expect(list.getByRole('row').nth(1)).toContainText('Bernoulli ball');
  // With the keys alone.
  await list.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(tool.getByText('20 records, 2 chosen')).toBeVisible();
  await menu(page, 'Edit', 'Change 2 records…');
  const many = page.getByRole('dialog', { name: 'Change 2 records' });
  await many.getByLabel('Topics', { exact: true }).last().fill('For the festival');
  await many.getByRole('button', { name: 'Change', exact: true }).click();
  await many.getByRole('button', { name: 'Close' }).click();
  await tool.getByTestId('cl-search').fill('festival');
  await expect(tool.getByText('2 of 20 records')).toBeVisible();

  // Two ways of writing a name become one.
  await page.keyboard.press('Escape');
  await tool.getByTestId('cl-search').fill('');
  await menu(page, 'Edit', 'Names and words…');
  const names = page.getByRole('dialog', { name: 'Names and words' });
  await names.getByLabel('Faraday, Michael (2)').check();
  await names.getByLabel('The chosen ones become').fill('Faraday, M.');
  await names.getByRole('button', { name: 'Write them all like this' }).click();
  await expect(names.getByLabel('Faraday, M. (2)')).toBeVisible();
  await names.getByRole('button', { name: 'Close' }).click();

  // A field of one's own.
  await menu(page, 'Edit', 'Kinds and fields…');
  const kinds = page.getByRole('dialog', { name: 'Kinds and fields' });
  await kinds.getByRole('button', { name: 'Another field' }).click();
  await kinds
    .getByRole('textbox', { name: /^Name of field/ })
    .last()
    .fill('Shelf mark of 1950');
  await kinds.getByRole('button', { name: 'Close' }).click();
  await tool.getByTestId('cl-search').fill('opticks');
  await list.getByRole('row').nth(1).click();
  await tool.getByLabel('Shelf mark of 1950').fill('A 12');
  await tool.getByLabel('Shelf mark of 1950').press('Enter');
  await tool.getByTestId('cl-search').fill('"a 12"');
  await expect(tool.getByText('1 of 20 records')).toBeVisible();
});

test('lends, takes back, reminds and keeps for the next one', async ({ page }) => {
  const tool = await open(page);
  await tab(tool, 'Lending');
  const desk = tool.getByRole('region', { name: 'Lending desk' });
  const read = async (t: string) => {
    await desk.getByRole('textbox').first().fill(t);
    await page.keyboard.press('Enter');
  };
  await read('M0002');
  await expect(tool.getByTestId('cl-person')).toContainText('Reader Two');
  await read('00003');
  await expect(desk).toContainText('Micrographia (00003) to Reader Two, due on');
  await desk.getByRole('button', { name: 'Next person' }).click();
  await read('00009');
  await expect(desk).toContainText('The Voyage of the Beagle (00009) is not lent');
  // The late one comes back: there is something to pay, and somebody waits for it.
  await read('00002');
  await expect(desk).toContainText(/Opticks \(00002\) is back from Reader One\. ₹16 for being late\. Keep it for Reader Two until/);
  await read('M0001');
  await expect(tool.getByTestId('cl-person')).toContainText('Owes ₹16');
  await tool.getByRole('button', { name: 'Paid' }).click();
  await expect(tool.getByTestId('cl-person')).not.toContainText('Owes');
  // It is kept for the other: a question comes first.
  await read('00002');
  const question = page.getByRole('dialog', { name: 'Opticks (00002)' });
  await expect(question).toContainText('It is kept for Reader Two.');
  await question.getByRole('button', { name: 'Do not lend it' }).click();

  // A loan to a school, with its agreement.
  await read('M0003');
  await tool.getByRole('button', { name: 'Loan with an agreement…' }).click();
  const loan = page.getByRole('dialog', { name: 'Loan to A school nearby' });
  await loan.getByLabel('Number of an object').fill('EX.001');
  await page.keyboard.press('Enter');
  await loan.getByLabel('Back on').fill('2030-01-31');
  await loan.getByLabel('For what: the exhibition, the course').fill('Light week');
  await loan.getByRole('button', { name: 'Lend 1 and print the agreement' }).click();
  const paper = page.getByTestId('cl-print').frameLocator('iframe');
  await expect(paper.getByRole('heading', { name: 'Loan agreement' })).toBeVisible();
  await expect(paper.getByText('₹40,000')).toBeVisible();
  await page.getByTestId('cl-print').getByRole('button', { name: 'Close' }).click();
  expect(await look(page, (d) => d.c.loans.filter((l: { back?: string }) => !l.back).length)).toBe(3);
});

test('counts the shelves, moves things and remembers it', async ({ page }) => {
  const tool = await open(page);
  await tab(tool, 'Places and care');
  await expect(tool.getByRole('row').filter({ has: page.getByLabel('Name of Reading room') })).toContainText('13');
  await tab(tool, 'Move things');
  await tool.getByLabel('Things now go to').selectOption({ label: '\u00a0\u00a0Store' });
  await tool.getByLabel(/^Read each thing/).fill('EX.001');
  await page.keyboard.press('Enter');
  await expect(tool.getByText('Brass compound microscope (EX.001): Museum › Gallery 1 › Case 2 → Museum › Store')).toBeVisible();

  await tab(tool, 'Stock-taking');
  await tool.getByLabel('Only in one place').selectOption({ label: '\u00a0\u00a0\u00a0\u00a0Shelf A' });
  await tool.getByRole('button', { name: 'Start counting' }).click();
  for (const n of ['00001', '00004', '00002', '99999']) {
    await tool.getByLabel(/^Read each thing/).fill(n);
    await page.keyboard.press('Enter');
  }
  await expect(tool.getByRole('status').filter({ hasText: 'nobody knows this number' })).toBeVisible();
  const fact = (name: string) => tool.locator('.cl-facts > div').filter({ hasText: name }).locator('dd');
  await expect(fact('Found')).toHaveText('2');
  await expect(fact('Missing')).toHaveText('3');
  await expect(fact('Unknown')).toHaveText('1');
  await tool.getByRole('button', { name: 'Print the result…' }).click();
  await expect(page.getByTestId('cl-print').frameLocator('iframe').getByText('Missing: 3', { exact: true })).toBeVisible();
  await page.getByTestId('cl-print').getByRole('button', { name: 'Close' }).click();

  // The exhibit that is due for its check.
  await tab(tool, 'Care');
  const wheel = tool.getByRole('row').filter({ hasText: 'Momentum wheel' });
  await expect(wheel).toBeVisible();
  await wheel.getByRole('button', { name: 'In order' }).click();
  await expect(wheel).toBeHidden();
});

test('brings lists in and hands them on', async ({ page }) => {
  const tool = await open(page, false);
  const bring = async (f: ReturnType<typeof file>) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+O')]);
    await chooser.setFiles(f);
  };
  await bring(
    file(
      'register.csv',
      'Accn. No.,Date of Accession,Author,Title,Publisher,Year,Price,Location\n201,05/11/2024,"Bose, J. C.",Plant Response,Longmans,1906,250,Library > Rack 2\n202,05/11/2024,"Bose, J. C.",Plant Response,Longmans,1906,250,Library > Rack 2\n203,,"Ray, P. C.",Life and Experiences,,1932,,\n',
      'text/csv',
    ),
  );
  const dialog = page.getByTestId('cl-bring');
  await expect(dialog.getByLabel('Accn. No. becomes')).toHaveValue('#');
  await expect(dialog.getByLabel('Date of Accession becomes')).toHaveValue('#got');
  await expect(dialog.getByRole('status')).toHaveText('2 new records, 3 numbers.');
  await dialog.getByRole('button', { name: 'Add 2 records' }).click();
  await expect(tool.getByText('2 records', { exact: true })).toBeVisible();

  await bring(file('more.ris', 'TY  - BOOK\nTI  - Optics in Kannada\nAU  - Rao, S.\nPY  - 1990\nER  - \n'));
  await dialog.getByRole('button', { name: 'Add 1 record' }).click();
  await expect(tool.getByText('3 records', { exact: true })).toBeVisible();

  // Out as MARC and in again: the same three, and nothing new.
  await menu(page, 'File', 'Save a list…');
  const [marc] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'MARC 21', exact: true }).click()]);
  const bytes = readFileSync(await marc.path());
  expect(String(bytes.subarray(0, 5))).toMatch(/^\d{5}$/);
  const [sheet] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel', exact: true }).click()]);
  expect(
    readFileSync(await sheet.path())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK');
  await page.getByRole('dialog', { name: 'Save a list' }).getByRole('button', { name: 'Close' }).click();
  await bring(file('back.mrc', bytes, 'application/marc'));
  await expect(dialog.getByRole('status')).toHaveText('0 new records, 0 numbers.');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Everything as one file, opened beside this one.
  const [whole] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Save everything as one file…')]);
  await bring(file('all.benchtop-collection', readFileSync(await whole.path()), 'application/zip'));
  await expect.poll(() => look(page, (d) => `${d.c.settings.name}: ${d.c.items.length}`)).toBe('My collection (from file): 3');
});

test('looks books up by their ISBN', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.__benchtopHub = (async (command: string, args: Record<string, unknown>) => {
      if (command !== 'hub_fetch') throw new Error('stopped');
      const url = String(args.url);
      if (url.includes('openlibrary'))
        return { url, status: 200, kind: '', etag: '', modified: '', text: JSON.stringify({ 'ISBN:9780306406157': { title: 'Error Coding', authors: [{ name: 'Jane Doe' }], publish_date: '1981' } }) };
      return {
        url,
        status: 200,
        kind: '',
        etag: '',
        modified: '',
        text: '<r><record xmlns="http://www.loc.gov/MARC21/slim"><leader>01142cam a2200301 a 4500</leader><datafield tag="245" ind1="1" ind2="0"><subfield code="a">Error coding /</subfield></datafield><datafield tag="082" ind1="0" ind2="0"><subfield code="a">621.38</subfield></datafield></record></r>',
      };
    }) as never;
  });
  const tool = await open(page, false);
  await tool.getByRole('button', { name: 'Books by ISBN…' }).click();
  const dialog = page.getByTestId('cl-lookup');
  await dialog.getByLabel('ISBN, or words of the title and the author').fill('0-306-40615-2');
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Take', exact: true }).click();
  await expect(dialog.getByText('added as 00001')).toBeVisible();
  // The class number came from the second library, and with it the call number.
  expect(await look(page, (d) => [d.item.values.class, d.item.values.authors, d.item.copies[0].call])).toEqual(['621.38', ['Doe, Jane'], '621.38 DOE']);
  await dialog.getByLabel('ISBN, or words of the title and the author').fill('9780306406158');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('This ISBN cannot be right')).toBeVisible();
});

test('prints labels and registers, and shows visitors a catalogue', async ({ page }) => {
  const tool = await open(page);
  await menu(page, 'File', 'Labels…');
  const labels = page.getByTestId('cl-labels');
  await expect(labels.frameLocator('iframe').locator('.label')).toHaveCount(21);
  await labels.getByRole('button', { name: 'Go on with 21 labels' }).click();
  const paper = page.getByTestId('cl-print');
  await expect(paper.frameLocator('iframe').locator('.bars svg').first()).toBeVisible();
  await paper.getByRole('button', { name: 'Close' }).click();
  await tab(tool, 'Reports');
  await tool.getByRole('button', { name: 'Accession register of the library…' }).click();
  await expect(paper.frameLocator('iframe').getByText('All together: 13')).toBeVisible();
  await paper.getByRole('button', { name: 'Close' }).click();

  await tab(tool, 'For visitors');
  const visitors = tool.frameLocator('iframe');
  await visitors.getByRole('searchbox').fill('candle');
  await expect(visitors.getByText('1 entry')).toBeVisible();
  await visitors.getByRole('link', { name: /The Chemical History of a Candle/ }).click();
  await expect(visitors.getByText(/Lent until/)).toBeVisible();
  await visitors.getByLabel('Language').selectOption('hi');
  await expect(visitors.getByRole('button', { name: 'मेरी सूची में रखें' })).toBeVisible();

  // The same as a file of its own, opened from the disk.
  const [saved] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: 'Save as one web page…' }).click()]);
  const html = readFileSync(await saved.path(), 'utf8');
  expect(html).not.toContain('40000');
  const own = await page.context().newPage();
  await own.setContent(html);
  await expect(own.getByText('20 entries')).toBeVisible();
  await own.getByLabel('Kind').selectOption('exhibit');
  await expect(own.getByText('2 entries')).toBeVisible();
  const { violations } = await new AxeBuilder({ page: own }).analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0].html.slice(0, 160)}`)).toEqual([]);
});

test('reads a barcode with the camera', async ({ page }) => {
  // A camera that sees the label of one book.
  const label = await toBuffer({ bcid: 'code128', text: '00005', scale: 4, height: 18, padding: 12, backgroundcolor: 'FFFFFF' });
  await page.addInitScript(
    (src) => {
      const make = async () => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [1280, 720];
        const g = canvas.getContext('2d') as CanvasRenderingContext2D;
        let n = 0;
        setInterval(() => {
          g.fillStyle = '#777';
          g.fillRect(0, 0, 1280, 720);
          g.setTransform(1, 0.05, -0.05, 1, 380 + (n++ % 8), 260);
          g.drawImage(image, 0, 0);
          g.setTransform(1, 0, 0, 1, 0, 0);
        }, 60);
        return canvas.captureStream(15);
      };
      navigator.mediaDevices.getUserMedia = make;
    },
    `data:image/png;base64,${label.toString('base64')}`,
  );
  const tool = await open(page);
  await tab(tool, 'Lending');
  await tool.getByRole('textbox').first().fill('M0002');
  await page.keyboard.press('Enter');
  await tool.getByRole('button', { name: 'Camera…' }).click();
  await expect(tool.getByText('A Treatise on Electricity and Magnetism (00005) to Reader Two')).toBeAttached({ timeout: 20_000 });
});

test('has no barriers', async ({ page }) => {
  const tool = await open(page);
  await tool.getByRole('row').filter({ hasText: 'Brass compound' }).click();
  for (const name of ['Records', 'Lending', 'Members', 'Places and care', 'Reports', 'For visitors']) {
    await tab(tool, name);
    await page.waitForTimeout(400);
    const { violations } = await new AxeBuilder({ page }).include('.cl-studio').exclude('iframe').analyze();
    expect(violations.map((v) => `${name}: ${v.id} ${v.nodes[0].html.slice(0, 200)}`)).toEqual([]);
  }
});
