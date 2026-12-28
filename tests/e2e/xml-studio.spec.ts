/** XML & JSON Studio, from opening files to what it makes of them. */
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

test.describe.configure({ timeout: 90_000 });

async function open(page: Page, example?: RegExp): Promise<Locator> {
  await page.goto('./#/tool/xml-studio');
  const tool = page.getByTestId('tool');
  await expect(tool.getByRole('button', { name: /Open files, or drop them here/ })).toBeVisible();
  if (example) await tool.getByRole('button', { name: example }).click();
  return tool;
}
const ORDER = /^An order in XML/;
const view = (tool: Locator, name: string) => tool.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name, exact: true }).click();
const file = (tool: Locator, name: string) => tool.getByRole('complementary', { name: 'Files' }).getByRole('button', { name, exact: true }).click();
const tab = (tool: Locator, name: string) => tool.getByRole('group', { name: 'Open files' }).getByRole('button', { name, exact: true });
const verdict = (tool: Locator) => tool.getByTestId('xj-verdict');
/** All the text of an editor, also what is scrolled out of sight. */
const textIn = (tool: Locator, id: string) =>
  tool.getByTestId(id).evaluate((host) => {
    const content = host.querySelector('.cm-content') as
      | (HTMLElement & { cmView?: { view: { state: { doc: { toString(): string } } } }; cmTile?: { view: { state: { doc: { toString(): string } } } } })
      | null;
    return (content?.cmTile ?? content?.cmView)?.view.state.doc.toString() ?? '';
  });
async function write(page: Page, tool: Locator, text: string, id = 'xj-editor') {
  await tool.getByTestId(id).locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}
async function choose(page: Page, tool: Locator, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await tool.getByRole('button', { name: 'Open', exact: true }).click();
  await (await chooser).setFiles(files);
}
async function saved(page: Page, button: Locator): Promise<{ name: string; bytes: Uint8Array }> {
  const download = page.waitForEvent('download');
  await button.click();
  const got = await download;
  return { name: got.suggestedFilename(), bytes: new Uint8Array(readFileSync(await got.path())) };
}
function noProblems(page: Page): string[] {
  const list: string[] = [];
  page.on('pageerror', (e) => list.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('about:srcdoc') && list.push(m.text()));
  return list;
}

test('checks XML against its schema, points at mistakes, and offers what may come next', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await expect(verdict(tool)).toHaveText('It fits order.xsd.');
  const whole = await textIn(tool, 'xj-editor');
  await write(page, tool, whole.replace('<quantity>3</quantity>', '<quantity>-3</quantity>').replace('MAG-0007', 'magnet'));
  await expect(verdict(tool)).toHaveText(/problems/);
  const list = tool.getByRole('region', { name: 'Problems' });
  await expect(list).toContainText("The value 'magnet' is not accepted by the pattern");
  await list
    .getByRole('button', { name: /quantity/ })
    .first()
    .click();
  await expect(tool.getByText(/^Line 19, column/)).toBeVisible();
  await expect(tool.locator('.xj-path')).toHaveText('/order/line/quantity');
  await write(page, tool, whole.replace('</order>', '</odrer>'));
  await expect(list).toContainText('odrer');
  await write(page, tool, whole);
  await expect(verdict(tool)).toHaveText('It fits order.xsd.');

  // What may stand after the note, and the values of an attribute.
  await write(page, tool, '<order xmlns="urn:museum:shop" id="a" date="2026-01-01">\n  <buyer><name>A</name></buyer>\n  ');
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('<');
  const hints = page.locator('.cm-tooltip-autocomplete');
  await expect(hints).toContainText('pickup');
  await expect(hints).toContainText('delivery');
  await page.keyboard.type('del');
  await expect(hints.locator('li[aria-selected]')).toContainText('delivery');
  // The editor takes no choice in the first moments after a list opens.
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await expect.poll(() => textIn(tool, 'xj-editor')).toContain('<delivery></delivery>');
  await write(page, tool, '<order xmlns="urn:museum:shop" status=""');
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Control+Space');
  await expect(hints).toContainText('sent');
  expect(problems).toEqual([]);
});

test('changes XML and JSON in the grid', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await view(tool, 'Grid');
  const cell = tool.getByRole('textbox', { name: 'quantity of line 2' });
  await expect(cell).toHaveValue('3');
  await cell.fill('0');
  await cell.press('Enter');
  await expect(verdict(tool)).toHaveText('1 problem');
  await cell.fill('4');
  await cell.press('Enter');
  await expect(verdict(tool)).toHaveText('It fits order.xsd.');
  await tool.getByRole('button', { name: 'line 2', exact: true }).click();
  await tool.getByRole('button', { name: 'Duplicate' }).click();
  await expect(tool.getByRole('button', { name: 'line 4', exact: true })).toBeVisible();
  await tool.getByRole('button', { name: 'Move up' }).click();
  await expect(tool.getByRole('textbox', { name: 'title of line 1' })).toHaveValue('Magnet set');
  await tool.getByRole('button', { name: 'buyer', exact: true }).click();
  await tool.getByLabel('Name for what is added or renamed').fill('vip');
  await tool.getByRole('button', { name: 'Add attribute' }).click();
  await expect(tool.getByRole('textbox', { name: '@vip' })).toBeVisible();
  await expect(tool.getByRole('region', { name: 'Problems' })).toContainText('vip');
  await tool.getByRole('button', { name: 'Undo' }).click();
  await tool.getByRole('button', { name: 'Undo' }).click();
  await tool.getByRole('button', { name: 'Undo' }).click();
  await view(tool, 'Text');
  await expect.poll(() => textIn(tool, 'xj-editor')).not.toBe('');
  const text = await textIn(tool, 'xj-editor');
  expect(text).toContain('<quantity>4</quantity>');
  expect(text.match(/<line /g)).toHaveLength(3);
  expect(text).toContain('xsi:schemaLocation="urn:museum:shop order.xsd"');

  await tool.getByRole('button', { name: 'New', exact: true }).click();
  await tool.getByRole('button', { name: /^Members in JSON/ }).click();
  await expect(verdict(tool)).toHaveText('It fits members.schema.json.');
  await view(tool, 'Grid');
  const level = tool.getByRole('combobox', { name: 'level of item 2' });
  await level.fill('captain');
  await level.press('Enter');
  await expect(tool.getByRole('region', { name: 'Problems' })).toContainText('"captain" is not one of "junior", "senior", "patron".');
  await level.fill('senior');
  await level.press('Enter');
  await expect(verdict(tool)).toHaveText('It fits members.schema.json.');
  await tool.getByRole('button', { name: 'item 1', exact: true }).click();
  await tool.getByRole('button', { name: 'Delete' }).click();
  await view(tool, 'Text');
  await expect.poll(async () => JSON.parse((await textIn(tool, 'xj-editor')) || '{}').members).toEqual([{ id: 2, name: 'Ravi Kumar', level: 'senior', since: '2025-06-10', visits: [] }]);
  expect(problems).toEqual([]);
});

test('draws schemas and changes them in the drawing', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await file(tool, 'order.xsd');
  await view(tool, 'Diagram');
  const box = (name: RegExp) => tool.locator('.xj-canvas').getByRole('button', { name });
  await box(/^note, xs:string, 0..1, optional$/).click();
  const side = tool.getByRole('complementary', { name: 'What is chosen' });
  await expect(side.getByLabel('What it is')).toHaveValue('Anything the packer should know.');
  await side.getByLabel('At least', { exact: true }).fill('1');
  await side.getByLabel('At least', { exact: true }).press('Enter');
  await expect(box(/^note, xs:string$/)).toBeVisible();
  await side.getByText('Limits', { exact: true }).click();
  await side.getByLabel('Characters, at most').fill('20');
  await side.getByLabel('Characters, at most').press('Enter');
  await box(/^@status/).click();
  await tool.getByRole('button', { name: 'Show Status' }).click();
  await box(/^Status/).click();
  await side.getByLabel(/Values it may have/).fill('new\npaid\nsent\nlost');
  await side.getByLabel(/Values it may have/).blur();
  await expect(verdict(tool)).toHaveText('The schema can be used.');
  await tool.getByLabel('Name of a new element or type').fill('receipt');
  await tool.getByRole('button', { name: 'New element' }).click();
  await box(/^receipt/).click();
  await side.getByRole('button', { name: 'Add attribute' }).click();
  await expect(box(/^@new, xs:string, optional$/)).toBeVisible();
  await view(tool, 'Text');
  await expect.poll(() => textIn(tool, 'xj-editor')).not.toBe('');
  const text = await textIn(tool, 'xj-editor');
  expect(text).toContain('<xs:enumeration value="lost"/>');
  expect(text).toMatch(/<xs:element name="note">[\s\S]*?<xs:maxLength value="20"\/>/);
  expect(text).toContain('<xs:element name="receipt">');
  // The document no longer fits: its note is longer than that.
  await file(tool, 'order.xml');
  await expect(verdict(tool)).toHaveText('1 problem');

  await tool.getByRole('button', { name: 'New', exact: true }).click();
  await tool.getByRole('button', { name: /^Members in JSON/ }).click();
  await file(tool, 'members.schema.json');
  await view(tool, 'Diagram');
  await tool.getByLabel('Show').selectOption('visit');
  await box(/^guests, integer, optional$/).click();
  await side.getByLabel('Has to be there').check();
  await side.getByLabel('Name').fill('people');
  await side.getByLabel('Name').press('Enter');
  await box(/^visit, object/).click();
  await side.getByRole('button', { name: 'Add property' }).click();
  await expect(box(/^new, string, optional$/)).toBeVisible();
  await view(tool, 'Text');
  await expect.poll(() => textIn(tool, 'xj-editor')).toContain('people');
  const schema = JSON.parse(await textIn(tool, 'xj-editor'));
  expect(schema.$defs.visit).toMatchObject({ required: ['on', 'people'], properties: { people: { type: 'integer', maximum: 10 }, new: { type: 'string' } } });
  expect(problems).toEqual([]);
});

test('runs a stylesheet, stops in it, and says where its time goes', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await file(tool, 'order-page.xsl');
  await expect.poll(() => textIn(tool, 'xj-result')).toContain('Rs 2,409.50');
  await tool.getByLabel('$currency').fill('INR');
  await expect.poll(() => textIn(tool, 'xj-result')).toContain('INR 2,409.50');
  const show = (name: string) => tool.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name });
  await show('As a page').click();
  await expect(page.frameLocator('[data-testid="xj-page"]').getByRole('heading', { name: 'Order o-1042' })).toBeVisible();
  await show('Time').click();
  await expect(tool.getByRole('row', { name: /name="total"/ })).toContainText('4');
  await show('Debugger').click();
  await tool.getByRole('button', { name: 'Start, step by step' }).click();
  await expect(tool.getByTestId('xj-stopped')).toContainText('<html> at line 7');
  await tool.getByRole('button', { name: 'Step over' }).click();
  await expect(tool.getByTestId('xj-debug-result')).toContainText('INR 2,409.50');
  // A stop inside the template that adds up.
  const line = tool.locator('.xj-text .cm-lineNumbers .cm-gutterElement', { hasText: /^48$/ });
  await tool.locator('.xj-text .cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  const at = await line.boundingBox();
  const gutter = await tool.locator('.xj-dots').boundingBox();
  if (!at || !gutter) throw new Error('The line is not on screen.');
  await page.mouse.click(gutter.x + gutter.width / 2, at.y + at.height / 2);
  await expect(tool.getByText('Stops at line 48.')).toBeVisible();
  await tool.getByRole('button', { name: 'Run to the first stop' }).click();
  await expect(tool.getByTestId('xj-stopped')).toContainText('line 48');
  await expect(tool.getByRole('row', { name: /\$sum/ })).toContainText('0');
  await tool.getByLabel('Work out an XPath here').fill('count($lines)');
  await expect(tool.locator('.xj-debug > code')).toHaveText('3');
  await tool.getByRole('button', { name: 'Run on' }).click();
  await expect(tool.getByRole('row', { name: /\$sum/ })).toContainText('1450');
  await tool.getByRole('button', { name: 'Step out' }).click();
  await tool.getByRole('button', { name: 'End' }).click();
  await write(page, tool, (await textIn(tool, 'xj-editor')).replace('select="$cost"', 'select="$cots"').replace('format-number($cost', 'format-number($cots'));
  await show('Result').click();
  await expect(tool.locator('.xj-out').getByRole('alert')).toContainText('There is no variable $cots');
  expect(problems).toEqual([]);
});

test('runs XQuery and Schematron rules', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await file(tool, 'bought.xq');
  await expect.poll(() => textIn(tool, 'xj-result')).toMatch(/KIT-0031[\s\S]*BUK-0110[\s\S]*MAG-0007/);
  await write(page, tool, 'delete node //*[local-name() = "note"]');
  await tool.getByRole('button', { name: 'Put it in order.xml' }).click();
  await file(tool, 'order-rules.sch');
  await expect(tool.getByTestId('xj-rules')).toContainText('Every check holds.');
  await expect(tool.locator('.xj-findings')).toContainText('The order comes to 2409.5, so delivery is charged.');
  await file(tool, 'order.xml');
  await expect.poll(() => textIn(tool, 'xj-editor')).toContain('MAG-0007');
  const text = await textIn(tool, 'xj-editor');
  expect(text).not.toContain('<note>');
  await write(page, tool, text.replace('MAG-0007', 'KIT-0031'));
  await file(tool, 'order-rules.sch');
  await expect(tool.getByTestId('xj-rules')).toContainText('2 checks fail.');
  await tool
    .getByRole('button', { name: /^order\.xml, line/ })
    .first()
    .click();
  await expect(tab(tool, 'order.xml')).toHaveAttribute('aria-current', 'true');
  expect(problems).toEqual([]);
});

test('maps one kind of data to another by drawing lines', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await file(tool, 'order-to-invoice.map.json');
  await expect.poll(() => textIn(tool, 'xj-result')).toContain('"total": 2409.5');
  await expect(tool.getByRole('radio', { name: 'Problems (0)' })).toBeVisible();
  await tool.getByRole('button', { name: 'Clear' }).click();
  await expect(tool.getByRole('radio', { name: 'Problems (0)' })).toHaveCount(0);
  const from = (path: string) => tool.getByRole('group', { name: 'Source' }).locator(`[data-path="${path}"]`);
  const to = (path: string) => tool.getByRole('group', { name: 'Target' }).locator(`[data-path="${path}"]`);
  await from('/n1:order/n1:line/n1:title').click();
  await to('/root/invoice/items/text').click();
  await from('/n1:order/n1:buyer/n1:name').dragTo(to('/root/invoice/customer/name'));
  await expect(tool.locator('.xj-lines path')).toHaveCount(3);
  await to('/root/invoice/items/amount').click();
  const rule = tool.getByRole('region', { name: 'Rule for amount' });
  await rule.getByLabel('What stands in it').fill('{/n1:order/n1:line/n1:price} * 2');
  await rule.getByLabel('What stands in it').press('Enter');
  await to('/root/invoice/items').click();
  await tool.getByLabel('In the order of').fill('{/n1:order/n1:line/n1:price}');
  await tool.getByLabel('In the order of').press('Enter');
  await expect
    .poll(async () => JSON.parse(await textIn(tool, 'xj-result')))
    .toEqual({
      invoice: {
        customer: { name: 'Asha Rao' },
        items: [
          { text: 'Magnet set', amount: 241 },
          { text: 'The Sky Above Bengaluru', amount: 598 },
          { text: 'Steam engine kit', amount: 2900 },
        ],
      },
    });
  await tool.getByRole('radio', { name: 'Stylesheet' }).click();
  expect(await textIn(tool, 'xj-xslt')).toContain('<xsl:for-each select="n1:order/n1:line">');
  // To CSV, matched by name.
  await choose(page, tool, [{ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,title,price\nA,B,1\n') }]);
  await file(tool, 'order-to-invoice.map.json');
  await tool.getByRole('button', { name: 'Clear' }).click();
  await tool.getByRole('combobox', { name: /^To/ }).selectOption('list.csv');
  await tool.getByRole('button', { name: 'Match names' }).click();
  await tool.getByRole('radio', { name: 'Result' }).click();
  await expect.poll(() => textIn(tool, 'xj-result')).toBe('sku,title,price\nKIT-0031,Steam engine kit,1450.00\nMAG-0007,Magnet set,120.50\nBUK-0110,The Sky Above Bengaluru,299.00\n');
  expect(problems).toEqual([]);
});

test('makes samples, schemas, JSON, code, documentation and comparisons', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  const make = (name: string) => tool.getByRole('radiogroup', { name: 'What to make' }).getByRole('radio', { name, exact: true }).click();
  await view(tool, 'Make');
  await make('As JSON');
  await expect.poll(async () => JSON.parse((await textIn(tool, 'xj-made')) || '{}').order?.line?.[1]?.price).toBe(120.5);
  await make('Schema from this');
  await tool.getByRole('button', { name: 'Keep in the project' }).click();
  // The schema that was there is not touched.
  await expect(tab(tool, 'order-2.xsd')).toBeVisible();
  await expect(verdict(tool)).toHaveText('The schema can be used.');
  await file(tool, 'order.xml');
  await tool.getByLabel('Schema').selectOption({ label: 'order-2.xsd' });
  await expect(verdict(tool)).toHaveText('It fits order-2.xsd.');
  await make('As a table (CSV)');
  await expect.poll(() => textIn(tool, 'xj-made')).toContain('KIT-0031,Steam engine kit,1,1450.00');

  await file(tool, 'order.xsd');
  await view(tool, 'Make');
  await make('Sample document');
  await tool.getByRole('button', { name: 'Keep in the project' }).click();
  await expect(tab(tool, 'order-sample.xml')).toBeVisible();
  await expect(verdict(tool)).toHaveText(/^It fits order(-2)?\.xsd\.$|problem/);
  await tool.getByLabel('Schema').selectOption({ label: 'order.xsd' });
  await expect(verdict(tool)).toHaveText('It fits order.xsd.');
  await file(tool, 'order.xsd');
  await make('Classes in code');
  await tool.getByLabel('Language').selectOption('python');
  await expect.poll(() => textIn(tool, 'xj-made')).toContain('class Order:');
  await make('Documentation');
  await expect(page.frameLocator('[data-testid="xj-page"]').getByRole('heading', { name: 'Sku simple type' })).toBeAttached();
  const page1 = await saved(page, tool.locator('.xj-result').getByRole('button', { name: 'Save' }));
  expect(page1.name).toBe('order-documentation.html');
  expect(strFromU8(page1.bytes)).toContain('<svg');

  await file(tool, 'order.xml');
  await view(tool, 'Make');
  await make('Compare with…');
  await tool.getByLabel('With').selectOption({ label: 'order-sample.xml' });
  await expect.poll(() => textIn(tool, 'xj-made')).toContain('/order/@id: o-1042 -> ');
  await make('Canonical form');
  await expect.poll(() => textIn(tool, 'xj-made')).toMatch(/^<order xmlns="urn:museum:shop" xmlns:xsi="[^"]+" date="2026-12-26" id="o-1042"/);
  const all = await saved(page, tool.getByRole('button', { name: 'Save all' }));
  const names = Object.keys(unzipSync(all.bytes));
  expect(names).toEqual(expect.arrayContaining(['order.xml', 'order-2.xsd', 'order-sample.xml']));
  expect(problems).toEqual([]);
});

test('asks questions of XML and JSON', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page, ORDER);
  await view(tool, 'Query');
  const ask = tool.getByRole('textbox', { name: 'Question' });
  await ask.fill('//line[price > 200]/title');
  await expect(tool.getByTestId('xj-count')).toHaveText('2 results');
  await ask.fill('sum(//line/(quantity * price))');
  await expect(tool.getByTestId('xj-count')).toHaveText('One value');
  await expect(tool.locator('.xj-hits')).toHaveText('2409.5');
  await ask.fill('//line[');
  await expect(tool.getByRole('alert')).toBeVisible();
  await tool.getByRole('radio', { name: 'XPath 1.0' }).click();
  await ask.fill('//*[local-name() = "pin"]');
  await tool.getByRole('button', { name: /^\/order\/delivery\/pin, line 10$/ }).click();
  await expect(tool.getByText(/^Line 10, column/)).toBeVisible();

  await tool.getByRole('button', { name: 'New', exact: true }).click();
  await tool.getByRole('button', { name: /^Members in JSON/ }).click();
  await view(tool, 'Query');
  await ask.fill('$.members[?(@.level=="patron")].name');
  await expect(tool.locator('.xj-hits')).toContainText('"Asha Rao"');
  await tool.getByRole('radio', { name: 'JSONata' }).click();
  await ask.fill('$sum(members.visits.guests)');
  await expect(tool.locator('.xj-hits')).toHaveText('2');
  await tool.getByRole('radio', { name: 'jq' }).click();
  await ask.fill('[.members[].id]');
  await expect(tool.locator('.xj-hits')).toContainText('1');
  await tool.getByRole('radio', { name: 'Pointer' }).click();
  await ask.fill('/members/1/name');
  await expect(tool.locator('.xj-hits')).toContainText('"Ravi Kumar"');
  expect(problems).toEqual([]);
});

test('sends a SOAP request and checks the reply', async ({ page }) => {
  await page.addInitScript(() => {
    const no = async () => {
      throw new Error('not in this test');
    };
    (globalThis as { __benchtopNetTransport?: unknown; sent?: unknown }).__benchtopNetTransport = {
      http: async (request: { url: string; body?: string; headers?: [string, string][] }) => {
        (globalThis as { sent?: unknown }).sent = request;
        const wrong = (request.body ?? '').includes('2026-01-01');
        const inside = wrong
          ? '<s:Fault><faultcode>s:Client</faultcode><faultstring>Closed that day</faultstring></s:Fault>'
          : '<HoursReply xmlns="urn:museum:clock:types"><opens>09:30:00</opens><closes>18:00:00</closes></HoursReply>';
        return {
          url: request.url,
          status: wrong ? 500 : 200,
          reason: wrong ? 'Internal Server Error' : 'OK',
          version: 'HTTP/1.1',
          headers: [['content-type', 'text/xml; charset=utf-8']],
          body: btoa(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${inside}</s:Body></s:Envelope>`),
          bodySize: 200,
          truncated: false,
          remoteAddr: null,
          headersMs: 1,
          elapsedMs: 3,
          peerCertificate: null,
        };
      },
      tls: no,
      dns: no,
      whois: no,
      probe: no,
    };
  });
  const problems = noProblems(page);
  const tool = await open(page, /^A web service/);
  await expect(tool.getByText('When the museum is open on a day.')).toBeVisible();
  const request = await textIn(tool, 'xj-request');
  expect(request).toMatch(/<HoursRequest xmlns="urn:museum:clock:types">\s*<day>2026-\d\d-\d\d<\/day>/);
  await write(page, tool, request.replace(/<day>[^<]*/, '<day>2026-08-15'), 'xj-request');
  await tool.getByLabel('Sign in').selectOption('wsse');
  await tool.getByLabel('User name').fill('asha');
  await tool.getByLabel('Password').fill('p<w');
  await tool.getByRole('button', { name: 'Send' }).click();
  await expect(tool.getByText('The reply fits its schema.')).toBeVisible();
  await expect(tool.getByText('200 OK')).toBeVisible();
  const sent = await page.evaluate(() => (globalThis as unknown as { sent: { url: string; body: string; headers: [string, string][] } }).sent);
  expect(sent.url).toBe('http://localhost:8080/clock');
  expect(sent.headers).toContainEqual(['SOAPAction', '"urn:museum:clock/Hours"']);
  expect(sent.body).toContain('<wsse:Username>asha</wsse:Username>');
  expect(sent.body).toContain('p&lt;w');
  await write(page, tool, request.replace(/<day>[^<]*/, '<day>2026-01-01'), 'xj-request');
  await tool.getByRole('button', { name: 'Send' }).click();
  await expect(tool.getByText(/The service refused: Closed that day/)).toBeVisible();
  expect(problems).toEqual([]);
});

test('opens a project from a ZIP, and reads a file of 24 MB in pieces', async ({ page }) => {
  const problems = noProblems(page);
  const tool = await open(page);
  const zip = Buffer.from(
    zipSync({
      'in/a.xml': strToU8('<a xmlns="urn:a"><b/></a>'),
      'in/a.xsd': strToU8(
        '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:a" elementFormDefault="qualified"><xs:element name="a"><xs:complexType><xs:sequence><xs:element name="b"/></xs:sequence></xs:complexType></xs:element></xs:schema>',
      ),
      'readme.bin': strToU8('x'),
    }),
  );
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<?xml version="1.0" encoding="UTF-16"?><ಊರು>ಬೆಂಗಳೂರು</ಊರು>', 'utf16le')]);
  await choose(page, tool, [
    { name: 'project.zip', mimeType: 'application/zip', buffer: zip },
    { name: 'town.xml', mimeType: 'text/xml', buffer: utf16 },
  ]);
  await expect(verdict(tool)).toHaveText('It fits in/a.xsd.');
  await file(tool, 'town.xml');
  await expect(verdict(tool)).toHaveText('It is well-formed.');
  expect(await textIn(tool, 'xj-editor')).toContain('ಬೆಂಗಳೂರು');

  const items = Array.from({ length: 260_000 }, (_, i) => `<book id="b${i}" lang="${i % 5 ? 'en' : 'kn'}"><title>Title number ${i}</title><price>${(i * 7) % 500}</price></book>`);
  const big = Buffer.from(`<?xml version="1.0"?>\n<library xmlns="urn:lib">\n${items.join('\n')}\n</library>\n`);
  expect(big.length).toBeGreaterThan(20_000_000);
  await choose(page, tool, [{ name: 'library.xml', mimeType: 'text/xml', buffer: big }]);
  await expect(tool.getByText('Well-formed: every part was read.')).toBeVisible({ timeout: 60_000 });
  await expect(tool.getByTestId('xj-records')).toHaveText('of 2,60,000');
  await tool.getByRole('spinbutton', { name: 'Record', exact: true }).fill('150001');
  await tool.getByRole('spinbutton', { name: 'Record', exact: true }).press('Enter');
  await expect.poll(() => textIn(tool, 'xj-record')).toContain('Title number 150000');
  await tool.getByLabel('Records in each file').fill('100000');
  await tool.getByLabel('Records in each file').press('Enter');
  const parts = await saved(page, tool.getByRole('button', { name: 'Split the file' }));
  const inside = unzipSync(parts.bytes);
  expect(Object.keys(inside)).toEqual(['library-1.xml', 'library-2.xml', 'library-3.xml']);
  expect(strFromU8(inside['library-2.xml'])).toMatch(/^<\?xml[^>]*>\n<library xmlns="urn:lib">\n {2}<book id="b100000"/);
  await tool.getByRole('button', { name: 'Keep in the project' }).click();
  await expect(tab(tool, 'record-150001.xml')).toBeVisible();
  expect(problems).toEqual([]);
});

for (const theme of ['light', 'dark'] as const)
  test(`every view can be used by everyone (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const tool = await open(page);
    const scan = async (where: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const found = violations.flatMap((v) => v.nodes.map((n) => `${where}: ${v.id} ${n.target.join(' ')} ${n.failureSummary?.split('\n')[1] ?? ''}`));
      expect(found).toEqual([]);
    };
    await scan('home');
    await tool.getByRole('button', { name: ORDER }).click();
    await expect(verdict(tool)).toHaveText('It fits order.xsd.');
    await scan('text');
    for (const v of ['Grid', 'Query', 'Make']) {
      await view(tool, v);
      await page.waitForTimeout(500);
      await scan(v);
    }
    await file(tool, 'order.xsd');
    await view(tool, 'Diagram');
    await tool.locator('.xj-canvas').getByRole('button', { name: /^note/ }).click();
    await scan('Diagram');
    await file(tool, 'order-page.xsl');
    await expect.poll(() => textIn(tool, 'xj-result')).toContain('2,409.50');
    await scan('XSLT');
    await tool.getByRole('radio', { name: 'Debugger' }).click();
    await tool.getByRole('button', { name: 'Start, step by step' }).click();
    await expect(tool.getByTestId('xj-stopped')).toBeVisible();
    await scan('Debugger');
    await file(tool, 'order-rules.sch');
    await scan('Rules');
    await file(tool, 'order-to-invoice.map.json');
    await tool.getByRole('group', { name: 'Target' }).locator('[data-path="/root/invoice/items"]').click();
    await scan('Map');
    await tool.getByRole('button', { name: 'New', exact: true }).click();
    await tool.getByRole('button', { name: /^A web service/ }).click();
    await scan('Service');
  });
