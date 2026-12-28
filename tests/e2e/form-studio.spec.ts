/** Form & Survey Studio: building, trying, sharing (with a stand-in for the server), a file of its own, paper, and answers. */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import jsQR from 'jsqr';
import type { Form } from '../../src/lib/form/model';
import { type Measure, PAGE, type Sheet, sheetsOf } from '../../src/lib/form/paper';

interface Hook {
  // biome-ignore lint/suspicious/noExplicitAny: the studio as it is inside the page
  __benchtopForm: any;
}
test.use({ viewport: { width: 1440, height: 960 } });

async function start(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (globalThis as unknown as Hook).__benchtopForm = null;
    const g = globalThis as unknown as Record<string, unknown>;
    const state = {
      config: { port: 8090, lan: true, title: 'Benchtop', stopOnExit: false },
      server: { pid: 1, port: 8090, lan: true, started: 1, by: 'window', ready: true } as unknown,
      autostart: false,
      lanAddress: '192.168.1.20',
      sites: [] as Record<string, unknown>[],
      feeds: [],
      log: '',
      folder: '/x',
    };
    const inbox: Record<string, unknown>[] = [];
    let staged: Record<string, unknown> = {};
    g.hub = { state, inbox, page: '' };
    g.__benchtopHub = async (command: string, args: Record<string, unknown>) => {
      const status = () => structuredClone(state);
      switch (command) {
        case 'hub_status':
          for (const s of state.sites) s.entries = inbox.length;
          return status();
        case 'hub_stage':
          staged = args.site as Record<string, unknown>;
          return 'id1';
        case 'hub_put':
          (g.hub as { page: string }).page = new TextDecoder().decode(args as unknown as Uint8Array);
          return null;
        case 'hub_publish':
          state.sites = [{ ...staged, entries: inbox.length, at: Date.now() }];
          return status();
        case 'hub_unpublish':
          state.sites = [];
          return status();
        case 'hub_inbox':
          return structuredClone(inbox);
        case 'hub_inbox_file':
          return new Uint8Array([137, 80, 78, 71]).buffer;
        default:
          return status();
      }
    };
  });
  await page.goto('./#/tool/form-studio');
  const tool = page.locator('.fs-studio');
  await expect(tool.getByRole('list', { name: 'Questions' })).toContainText('How did you like it?');
  return tool;
}
const formOf = (page: Page): Promise<Form> => page.evaluate(() => (globalThis as unknown as Hook).__benchtopForm.form);
/** Answers as people would give them, straight into the studio. */
const fill = (page: Page, n: number) =>
  page.evaluate(async (many) => {
    const desk = (globalThis as unknown as Hook).__benchtopForm;
    const [rate, seen, parts, who, again, why, recommend, remarks] = desk.form.items;
    const list = Array.from({ length: many }, (_, i) => ({
      id: `a${i}`,
      at: new Date(2026, 11, 1 + (i % 9), 10, i % 60).getTime(),
      source: 'server',
      data: {
        [rate.id]: String(1 + ((i * 7) % 5)),
        [seen.id]: i % 3 ? [seen.choices[0].id, seen.choices[i % 6].id] : ['other:The robot'],
        [parts.id]: Object.fromEntries(parts.rows.map((r: { id: string }, k: number) => [r.id, parts.choices[(i + k) % 4].id])),
        [who.id]: who.choices[i % 2].id,
        // Those who came alone come again more often.
        [again.id]: i % 2 ? (i % 6 === 1 ? 'yes' : 'no') : i % 10 === 0 ? 'no' : 'yes',
        ...(i % 2 && i % 6 !== 1 ? { [why.id]: 'The queue at the tickets was long' } : {}),
        [recommend.id]: String(i % 11),
        ...(i % 4 ? {} : { [remarks.id]: i % 8 ? 'Loved the steam engine' : 'The engine was loud' }),
      },
      files: [],
      lang: i % 5 ? 'en' : 'kn',
      seconds: 60 + i,
      score: null,
    }));
    await desk.takeIn(list);
  }, n);
const saved = async (page: Page, click: () => Promise<void>): Promise<{ name: string; data: Buffer }> => {
  const waiting = page.waitForEvent('download');
  await click();
  const d = await waiting;
  return { name: d.suggestedFilename(), data: readFileSync(await d.path()) };
};

test('questions are added, changed, moved and taken back, and the form shows it at once', async ({ page }) => {
  const tool = await start(page);
  const list = tool.getByRole('list', { name: 'Questions' });
  const paper = tool.getByTestId('fs-paper');
  await expect(paper).toContainText('What was in your way?');
  await expect(paper).toContainText('Shown only if “Would you come again?” is No');
  await list.getByRole('button', { name: /Who are you here with/ }).click();
  await tool.getByRole('button', { name: 'Add a question' }).click();
  await page
    .getByTestId('fs-add')
    .getByRole('button', { name: /^One choice/ })
    .click();
  await tool.getByRole('textbox', { name: 'Question', exact: true }).fill('How did you come?');
  // Enter adds the next choice, and several lines can be pasted.
  await tool.getByRole('textbox', { name: 'Choice 1' }).fill('By bus');
  await tool.getByRole('textbox', { name: 'Choice 1' }).press('Enter');
  await expect(tool.getByRole('textbox', { name: 'Choice 2' })).toBeFocused();
  await tool.getByRole('textbox', { name: 'Choice 2' }).evaluate((e) => {
    const d = new DataTransfer();
    d.setData('text/plain', 'By metro\n- By car\n3) On foot');
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  });
  let form = await formOf(page);
  const own = form.items[4];
  expect(own.choices.map((c) => c.text)).toEqual(['By bus', 'By metro', 'By car', 'On foot', 'Second', 'Third']);
  await expect(paper).toContainText('By metro');
  // The last two go, with the keyboard and with the mouse.
  await tool.getByRole('button', { name: 'Remove Third' }).click();
  await tool.getByRole('button', { name: 'Remove Second' }).click();
  await tool.getByRole('checkbox', { name: 'Must be answered' }).check();
  await tool.getByRole('button', { name: 'Move the question up' }).click();
  form = await formOf(page);
  expect(form.items[3]).toMatchObject({ title: 'How did you come?', required: true });
  await page.keyboard.press('Control+z');
  expect((await formOf(page)).items[4].title).toBe('How did you come?');
  // A click on the form chooses the question that is there.
  const box = await paper.evaluate((h) => {
    const r = [...(h.shadowRoot?.querySelectorAll('[data-q]') ?? [])][0].getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + 12 };
  });
  await tool.locator('.fs-stage').evaluate((e) => e.scrollTo(0, 0));
  await page.waitForTimeout(100);
  const first = await paper.evaluate((h) => {
    const r = [...(h.shadowRoot?.querySelectorAll('[data-q]') ?? [])][0].getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + 12 };
  });
  expect(box.x).toBeCloseTo(first.x, 0);
  await page.mouse.click(first.x, first.y);
  await expect(tool.getByRole('textbox', { name: 'Question', exact: true })).toHaveValue('How did you like it?');
  // Moving with the mouse in the list.
  await list.getByRole('button', { name: /How did you come/ }).dragTo(list.getByRole('button', { name: /What did you see/ }), { targetPosition: { x: 40, y: 3 } });
  expect((await formOf(page)).items[1].title).toBe('How did you come?');
});

test('conditions, a quiz and questions from a text', async ({ page }) => {
  const tool = await start(page);
  await tool.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'New or open…' }).click();
  await page
    .getByTestId('fs-forms')
    .getByRole('button', { name: /^Empty form/ })
    .click();
  await tool.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByRole('menuitem', { name: 'Questions from a text…' }).click();
  await page
    .getByTestId('fs-text')
    .getByRole('textbox', { name: 'Text' })
    .fill('1. Which planet is the hottest?\nA. Mars\nB. Venus\nANSWER: B\n\n2. Is sound faster in water?\n( ) Yes\n( ) No\n\n3. Why?');
  await page.getByTestId('fs-text').getByRole('button', { name: 'Add 3 questions' }).click();
  let form = await formOf(page);
  expect(form.quiz).toBe(true);
  expect(form.items.map((q) => q.kind)).toEqual(['one', 'yesno', 'text']);
  await tool.getByRole('button', { name: 'Only under a condition…' }).click();
  await tool.getByRole('combobox', { name: 'Value of condition 1' }).selectOption('no');
  form = await formOf(page);
  expect(form.items[2].show).toEqual({ how: 'all', rules: [{ q: form.items[1].id, how: 'is', value: 'no' }] });
  await tool.getByRole('button', { name: /Is sound faster/ }).click();
  await tool.getByRole('combobox', { name: 'What is right' }).selectOption('yes');
  await tool
    .getByRole('radio', { name: 'Try it' })
    .or(tool.getByRole('button', { name: 'Try it' }))
    .first()
    .click();
  const paper = tool.getByTestId('fs-paper');
  await expect(paper.getByText('Why?')).toHaveCount(0);
  await paper.getByText('Mars').click();
  await paper.getByText('No', { exact: true }).click();
  await expect(paper.getByText('Why?')).toBeVisible();
  await paper.getByText('Yes', { exact: true }).click();
  await expect(paper.getByText('Why?')).toHaveCount(0);
  await paper.getByRole('button', { name: 'Send' }).click();
  await expect(paper.getByText('1 of 2 points')).toBeVisible();
  await expect(paper.getByText('Not right. Right would be: Venus')).toBeVisible();
  // Trying it leaves no answer behind.
  await expect(tool.getByRole('tab', { name: 'Answers', exact: true })).toBeVisible();
});

test('goes to the server, and what people send comes back as answers', async ({ page, context }) => {
  const tool = await start(page);
  await tool.getByRole('tab', { name: /^Share/ }).click();
  await tool.getByLabel('Code that is needed').fill('gallery');
  await tool.getByLabel('Code that is needed').press('Tab');
  await tool.getByRole('button', { name: 'Put it on the server' }).click();
  const live = tool.getByTestId('fs-live');
  await expect(live).toContainText('http://192.168.1.20:8090/s/how-was-your-visit/?code=gallery');
  await expect(live.getByRole('img', { name: /QR code/ })).toBeVisible();
  const { site, html } = await page.evaluate(() => {
    const h = (globalThis as unknown as { hub: { state: { sites: Record<string, unknown>[] }; page: string } }).hub;
    return { site: h.state.sites[0], html: h.page };
  });
  expect(site).toMatchObject({ slug: 'how-was-your-visit', kind: 'form', inbox: true, code: 'gallery', maxMb: 6 });

  // The page as people get it, on an address of its own.
  const sent: Record<string, unknown>[] = [];
  const visitor = await context.newPage();
  let refuse = true;
  await visitor.route('http://form.test/**', (r) => {
    if (r.request().url().endsWith('/send')) {
      if (refuse) {
        refuse = false;
        return r.fulfill({ status: 403, body: 'This form is closed.' });
      }
      sent.push(r.request().postDataJSON());
      return r.fulfill({ status: 200, body: 'ok' });
    }
    return r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'",
      },
      body: html,
    });
  });
  await visitor.goto('http://form.test/s/how-was-your-visit/?code=gallery');
  await visitor.getByRole('button', { name: 'Send' }).click();
  await expect(visitor.getByText('Please answer this question.').first()).toBeVisible();
  await visitor.getByRole('radio', { name: '4 / 5' }).check({ force: true });
  await visitor.getByText('Electronics').click();
  await visitor.getByRole('textbox', { name: 'Other' }).fill('The robot');
  await visitor.getByRole('radio', { name: 'The exhibits: Very good' }).check();
  await visitor.getByText('No', { exact: true }).click();
  await visitor.getByRole('textbox', { name: 'What was in your way?' }).fill('The stairs');
  // What one is typing in stays when something else appears or goes.
  await visitor.getByRole('radio', { name: '9', exact: true }).check({ force: true });
  await visitor.getByRole('button', { name: 'Send' }).click();
  await expect(visitor.getByText('It could not be sent: This form is closed.')).toBeVisible();
  // What was typed is there again after a reload.
  await visitor.reload();
  await expect(visitor.getByRole('textbox', { name: 'What was in your way?' })).toHaveValue('The stairs');
  await visitor.getByRole('button', { name: 'Send' }).click();
  await expect(visitor.getByRole('heading', { name: 'Thank you.' })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].code).toBe('gallery');
  const results = await new AxeBuilder({ page: visitor }).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  await visitor.close();

  // The server tells of it, and it is here.
  await page.evaluate((e) => {
    (globalThis as unknown as { hub: { inbox: unknown[] } }).hub.inbox.push({ id: 'e1', received: Date.now(), token: (e as { token: string }).token, data: (e as { data: unknown }).data, files: [] });
  }, sent[0]);
  await expect(tool.getByRole('tab', { name: 'Answers (1)' })).toBeVisible({ timeout: 12_000 });
  await tool.getByRole('tab', { name: 'Answers (1)' }).click();
  await tool
    .getByRole('radio', { name: 'One by one' })
    .or(tool.getByRole('button', { name: 'One by one' }))
    .first()
    .click();
  await expect(tool.locator('.fs-single')).toContainText('Electronics, The robot');
  await expect(tool.locator('.fs-single')).toContainText('The exhibits: Very good');
  await expect(tool.locator('.fs-single')).toContainText('The stairs');
  // Published once, changed since.
  await tool.getByRole('tab', { name: /^Share/ }).click();
  await expect(tool.getByRole('button', { name: 'Update it on the server' })).toBeVisible();
  await expect(tool.getByLabel('Address')).toBeDisabled();
});

test('a file of its own keeps answers, which are brought in later', async ({ page, context }) => {
  const tool = await start(page);
  await tool.getByRole('tab', { name: /^Share/ }).click();
  const file = await saved(page, () => tool.getByRole('button', { name: 'Save the page' }).click());
  expect(file.name).toBe('How was your visit.html');
  const tablet = await context.newPage();
  const errors: string[] = [];
  tablet.on('pageerror', (e) => errors.push(e.message));
  await tablet.route('http://tablet.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: file.data }));
  await tablet.goto('http://tablet.test/form.html');
  for (let i = 0; i < 2; i++) {
    await tablet.getByRole('radio', { name: `${i + 3} / 5` }).check({ force: true });
    await tablet.getByText('Yes', { exact: true }).click();
    await tablet.getByRole('button', { name: 'Send' }).click();
    await expect(tablet.getByRole('heading', { name: 'Thank you.' })).toBeVisible();
    await tablet.reload();
  }
  await tablet.goto('http://tablet.test/form.html#answers');
  await tablet.reload();
  await expect(tablet.getByText('2 answers are on this device.')).toBeVisible();
  const answers = await saved(tablet, () => tablet.getByRole('button', { name: 'Save the answers' }).click());
  expect(errors).toEqual([]);
  await tablet.close();
  await tool.getByRole('tab', { name: 'Answers', exact: true }).click();
  const open = async () => {
    const chooser = page.waitForEvent('filechooser');
    await tool.getByRole('button', { name: 'Open a file with answers…' }).click();
    await (await chooser).setFiles([{ name: answers.name, mimeType: 'application/json', buffer: answers.data }]);
  };
  await open();
  await expect(tool.getByRole('tab', { name: 'Answers (2)' })).toBeVisible();
  // The same file again brings nothing twice.
  await open();
  await expect(page.getByText('All of these answers were here already.')).toBeVisible();
  await expect(tool.locator('.fsr-tiles')).toContainText('2');
});

test('charts, filters, table, comparison and files', async ({ page }) => {
  const tool = await start(page);
  await fill(page, 120);
  await tool.getByRole('tab', { name: 'Answers (120)' }).click();
  const who = tool.getByRole('region', { name: 'With' });
  await expect(who.getByRole('row', { name: /^Alone/ })).toContainText('60');
  await expect(tool.getByRole('region', { name: 'Recommend' })).toContainText('Net Promoter Score');
  await expect(tool.getByRole('region', { name: 'Remarks' })).toContainText('engine 30');
  await who.getByRole('button', { name: 'Family' }).click();
  await expect(tool.locator('.fs-filters')).toContainText('60 of 120');
  await expect(tool.getByRole('region', { name: 'Would you come again?' }).getByRole('row', { name: /^No/ })).toContainText('40');
  const again = await saved(page, async () => {
    await tool.getByRole('button', { name: 'Save…' }).click();
    await page.getByTestId('fs-save').getByRole('combobox', { name: 'As' }).selectOption('html');
    await page.getByTestId('fs-save').getByRole('button', { name: 'Save', exact: true }).click();
  });
  const report = again.data.toString();
  expect(report).toContain('60 answers, 2026-12-01 to 2026-12-09. Only: With: Family.');
  expect(report).not.toContain('<script');
  expect(report).toContain('.fsr-bars');
  await tool.getByRole('button', { name: 'All answers' }).click();
  await tool
    .getByRole('radio', { name: 'Compare' })
    .or(tool.getByRole('button', { name: 'Compare' }))
    .first()
    .click();
  await tool.getByRole('combobox', { name: 'Rows' }).selectOption({ label: 'With' });
  await tool.getByRole('combobox', { name: 'Columns' }).selectOption({ label: 'Would you come again?' });
  const cross = tool.getByRole('region', { name: 'Compared' });
  await expect(cross.getByRole('row', { name: /^Alone/ })).toContainText('80 % 48');
  await expect(cross.getByRole('row', { name: /^Family/ })).toContainText('33 % 20');
  await expect(tool.locator('.fs-compare')).toContainText(
    'The answers go together clearly: if they had nothing to do with each other, chance alone would give a difference like this in less than one of 10,000 cases.',
  );
  await tool
    .getByRole('radio', { name: 'Table' })
    .or(tool.getByRole('button', { name: 'Table', exact: true }))
    .first()
    .click();
  await expect(tool.getByRole('region', { name: 'Answers as a table' }).locator('tbody tr')).toHaveCount(100);
  await tool.getByRole('button', { name: 'Older' }).click();
  await expect(tool.getByRole('region', { name: 'Answers as a table' }).locator('tbody tr')).toHaveCount(20);
  const book = await saved(page, async () => {
    await tool.getByRole('button', { name: 'Save…' }).click();
    await page
      .getByTestId('fs-save')
      .getByRole('checkbox', { name: /a column of 1 and 0/ })
      .check();
    await page.getByTestId('fs-save').getByRole('button', { name: 'Save', exact: true }).click();
  });
  expect(book.name).toBe('How was your visit, answers.xlsx');
  const parts = unzipSync(new Uint8Array(book.data));
  const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']);
  expect(sheet.match(/<row /g)?.length).toBe(121);
  // Deleting asks first.
  await tool.getByRole('checkbox', { name: 'Choose all on this page' }).check();
  await tool.getByRole('button', { name: 'Delete 20' }).click();
  await tool.getByRole('button', { name: 'Really delete?' }).click();
  await expect(tool.getByRole('tab', { name: 'Answers (100)' })).toBeVisible();
});

test('typing in, correcting, other languages', async ({ page }) => {
  const tool = await start(page);
  await tool.getByRole('menuitem', { name: 'Form' }).click();
  await page.getByRole('menuitem', { name: 'Languages and translations…' }).click();
  const dialog = page.getByTestId('fs-languages');
  await dialog.getByRole('checkbox', { name: 'ಕನ್ನಡ' }).check();
  await dialog.getByRole('textbox', { name: 'How was your visit?, in ಕನ್ನಡ' }).fill('ನಿಮ್ಮ ಭೇಟಿ ಹೇಗಿತ್ತು?');
  const csv = await saved(page, () => dialog.getByRole('button', { name: 'Save for a translator (.csv)' }).click());
  const text = csv.data.toString('utf8').replace(/(rating|Rating)?/g, (x) => x);
  expect(text.split('\r\n')[1]).toBe('title,Title,How was your visit?,ನಿಮ್ಮ ಭೇಟಿ ಹೇಗಿತ್ತು?');
  const done = text.replace(/(\.title,[^,]*,How did you like it\?),/, '$1,ನಿಮಗೆ ಇಷ್ಟವಾಯಿತೇ?');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Read it back' }).click();
  await (await chooser).setFiles([{ name: 'kn.csv', mimeType: 'text/csv', buffer: Buffer.from(done) }]);
  await expect(page.getByText('2 translations read.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await tool.getByRole('toolbar').getByRole('combobox', { name: 'Language' }).selectOption('kn');
  await expect(tool.getByTestId('fs-paper')).toContainText('ನಿಮಗೆ ಇಷ್ಟವಾಯಿತೇ?');
  await expect(tool.getByTestId('fs-paper')).toContainText('ಕಳುಹಿಸಿ');
  await tool.getByRole('tab', { name: 'Answers', exact: true }).click();
  await tool.getByRole('button', { name: 'Type in…' }).click();
  const type = page.getByTestId('fs-type');
  await type.getByRole('radio', { name: '2 / 5' }).check({ force: true });
  await type.getByText('Yes', { exact: true }).click();
  await type.getByRole('button', { name: 'Send' }).click();
  await expect(type.getByText('1 answer typed in.')).toBeVisible();
  await type.getByRole('button', { name: 'Close' }).click();
  await tool
    .getByRole('radio', { name: 'One by one' })
    .or(tool.getByRole('button', { name: 'One by one' }))
    .first()
    .click();
  await tool.getByRole('button', { name: 'Correct…' }).click();
  await expect(type.getByRole('radio', { name: '2 / 5' })).toBeChecked();
  await type.getByRole('radio', { name: '5 / 5' }).check({ force: true });
  await type.getByRole('button', { name: 'Send' }).click();
  await expect(type).toHaveCount(0);
  await expect(tool.locator('.fs-single dd').first()).toHaveText('5');
});

test('paper: sheets are printed, filled in and read back; the poster can be scanned', async ({ page }) => {
  test.skip(!existsSync('/usr/bin/pdftoppm'), 'needs poppler');
  const tool = await start(page);
  await tool.getByRole('tab', { name: /^Share/ }).click();
  await expect(tool.locator('.fs-sheet canvas')).toHaveCount(2);
  const pdf = await saved(page, () => tool.getByRole('button', { name: 'Save 2 sheets as PDF' }).click());
  expect(pdf.data.length).toBeLessThan(400_000);
  const dir = mkdtempSync(join(tmpdir(), 'bt-form-'));
  try {
    writeFileSync(join(dir, 'a.pdf'), pdf.data);
    execFileSync('/usr/bin/pdftoppm', ['-r', '150', '-png', join(dir, 'a.pdf'), join(dir, 'p')]);
    const form = await formOf(page);
    // The same words get the same places: widths are measured in the page, with its letters.
    const widths = new Map<string, number>();
    let sheets: Sheet[] = [];
    for (let turn = 0; turn < 12; turn++) {
      const wanted: [string, number, boolean][] = [];
      const measure: Measure = (t, size, bold) => {
        const w = widths.get(`${t}|${size}|${bold}`);
        if (w === undefined) wanted.push([t, size, bold]);
        return w ?? t.length * size * 0.5;
      };
      sheets = sheetsOf(form, 'en', measure);
      if (!wanted.length) break;
      const got = await page.evaluate((list) => {
        const g = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        return list.map(([t, size, bold]) => {
          g.font = `${bold ? 700 : 400} ${(size as number) * 10}px "Benchtop Sans", "Noto Sans", system-ui, sans-serif`;
          return g.measureText(t as string).width / 10;
        });
      }, wanted);
      wanted.forEach(([t, size, bold], i) => {
        widths.set(`${t}|${size}|${bold}`, got[i]);
      });
    }
    const [rate, seen, parts, who, again] = form.items;
    const marks: Record<string, string | string[] | Record<string, string>> = {
      [rate.id]: '3',
      [seen.id]: [seen.choices[0].id, seen.choices[4].id],
      [parts.id]: Object.fromEntries(parts.rows.map((r, i) => [r.id, parts.choices[(i + 1) % 4].id])),
      [who.id]: who.choices[2].id,
      [again.id]: 'yes',
    };
    const files = [];
    for (const [i, s] of sheets.entries()) {
      const places = s.bubbles
        .filter((b) => {
          const v = marks[b.q];
          const own = b.row ? (v as Record<string, string>)?.[b.row] : v;
          return Array.isArray(own) ? own.includes(b.value) : own === b.value;
        })
        .map((b) => [b.x / PAGE.w, b.y / PAGE.h]);
      const png = readFileSync(join(dir, `p-${i + 1}.png`)).toString('base64');
      // Filled in with a blue pen, and photographed a little askew on a table.
      const url = await page.evaluate(
        async ([src, dots]) => {
          const img = new Image();
          img.src = `data:image/png;base64,${src}`;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = 1500;
          c.height = 2000;
          const g = c.getContext('2d') as CanvasRenderingContext2D;
          g.fillStyle = '#7a5c3e';
          g.fillRect(0, 0, 1500, 2000);
          g.translate(750, 1000);
          g.rotate(0.05);
          g.scale(1.03, 1.03);
          g.translate(-img.width / 2, -img.height / 2);
          g.drawImage(img, 0, 0);
          g.fillStyle = '#20408c';
          for (const [x, y] of dots as [number, number][]) {
            g.beginPath();
            g.arc(x * img.width, y * img.height, 11, 0, 7);
            g.fill();
          }
          return c.toDataURL('image/jpeg', 0.8).split(',')[1];
        },
        [png, places] as const,
      );
      files.push({ name: `sheet ${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(url, 'base64') });
    }
    await tool.getByRole('button', { name: 'Read filled sheets…' }).click();
    const read = page.getByTestId('fs-read');
    const chooser = page.waitForEvent('filechooser');
    await read.getByRole('button', { name: 'Choose pictures or a PDF…' }).click();
    await (await chooser).setFiles(files);
    await expect(read.getByRole('button', { name: 'Take in one answer' })).toBeEnabled({ timeout: 30_000 });
    await expect(read.getByText('Answer 1 of 1')).toBeVisible();
    await expect(read.getByRole('group', { name: 'How did you like it?' }).getByRole('combobox')).toHaveValue('3');
    await read.getByRole('button', { name: 'Take in one answer' }).click();
    await expect(tool.getByRole('tab', { name: 'Answers (1)' })).toBeVisible();
    const [answer] = await page.evaluate(() => (globalThis as unknown as Hook).__benchtopForm.answers);
    expect(answer.data).toEqual(marks);
    expect(answer.source).toBe('paper');

    // The poster's codes say what they should.
    await tool.getByRole('tab', { name: /^Share/ }).click();
    await tool.getByRole('button', { name: 'Put it on the server' }).click();
    await tool.getByRole('button', { name: 'Poster with the code…' }).click();
    const poster = page.getByTestId('fs-poster');
    await poster.getByRole('checkbox', { name: /joins the Wi-Fi/ }).check();
    await poster.getByLabel('Name of the Wi-Fi').fill('Museum; guests');
    await poster.getByLabel('Its password').fill('steam1903');
    await expect(poster.locator('canvas')).toBeVisible();
    const sheet = await saved(page, () => poster.getByRole('button', { name: 'Save as PDF' }).click());
    writeFileSync(join(dir, 'poster.pdf'), sheet.data);
    execFileSync('/usr/bin/pdftoppm', ['-r', '110', '-png', '-singlefile', join(dir, 'poster.pdf'), join(dir, 'poster')]);
    const png = readFileSync(join(dir, 'poster.png')).toString('base64');
    const halves = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await img.decode();
      return [0, 1].map((k) => {
        const c = document.createElement('canvas');
        c.width = Math.floor(img.width / 2);
        c.height = img.height;
        const g = c.getContext('2d') as CanvasRenderingContext2D;
        g.drawImage(img, -k * c.width, 0);
        return { w: c.width, h: c.height, data: [...g.getImageData(0, 0, c.width, c.height).data] };
      });
    }, png);
    const codes = halves.map((h) => jsQR(new Uint8ClampedArray(h.data), h.w, h.h)?.data);
    expect(codes).toEqual(['WIFI:T:WPA;S:Museum\\; guests;P:steam1903;;', 'http://192.168.1.20:8090/s/how-was-your-visit/']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a form with its answers goes to another computer', async ({ page }) => {
  const tool = await start(page);
  await fill(page, 5);
  await tool.getByRole('tab', { name: 'Answers (5)' }).click();
  const file = await saved(page, async () => {
    await tool.getByRole('button', { name: 'Save…' }).click();
    await page.getByTestId('fs-save').getByRole('combobox', { name: 'As' }).selectOption('json');
    await page.getByTestId('fs-save').getByRole('button', { name: 'Save', exact: true }).click();
  });
  expect(file.name).toBe('How was your visit.benchtop-form');
  await page.evaluate(() => indexedDB.databases().then((l) => Promise.all(l.map((d) => new Promise((ok) => Object.assign(indexedDB.deleteDatabase(d.name ?? ''), { onsuccess: ok, onblocked: ok }))))));
  await page.reload();
  await expect(tool.getByRole('tab', { name: 'Answers', exact: true })).toBeVisible();
  await tool.getByRole('menuitem', { name: 'File' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: /^Open a file/ }).click();
  await (await chooser).setFiles([{ name: file.name, mimeType: 'application/json', buffer: file.data }]);
  await expect(tool.getByRole('tab', { name: 'Answers (5)' })).toBeVisible();
});

for (const theme of ['light', 'dark'])
  test(`has no serious accessibility problems (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
    const tool = await start(page);
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await fill(page, 40);
    const look = async (where: string) => {
      const results = await new AxeBuilder({ page }).include('.fs-studio').analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${where}: ${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    };
    await look('the form');
    for (const q of [/How did you like/, /What did you see/, /How did you find/, /What was in your way/, /Would you recommend/]) {
      await tool.getByRole('list', { name: 'Questions' }).getByRole('button', { name: q }).click();
      await look(String(q));
    }
    await tool.getByRole('tab', { name: /^Share/ }).click();
    await look('share');
    await tool.getByRole('tab', { name: /^Answers/ }).click();
    for (const v of ['Summary', 'Table', 'One by one', 'Compare']) {
      await tool
        .getByRole('radio', { name: v })
        .or(tool.getByRole('button', { name: v, exact: true }))
        .first()
        .click();
      await look(v);
    }
  });
