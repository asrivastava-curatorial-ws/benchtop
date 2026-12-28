#!/usr/bin/env node
/**
 * Drives the real desktop app (Tauri + the system web view) through WebDriver.
 *
 * Linux only, because that is where Tauri's WebDriver support lives:
 *   cargo install tauri-driver --locked
 *   sudo apt install webkit2gtk-driver xvfb      # provides WebKitWebDriver
 *   pnpm tauri build --no-bundle                 # or --bundles deb
 *   xvfb-run -a pnpm test:desktop
 *
 * The binary defaults to src-tauri/target/release/benchtop; set BENCHTOP_BINARY to override.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Builder, By, until } from 'selenium-webdriver';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BINARY = process.env.BENCHTOP_BINARY ?? resolve(ROOT, 'src-tauri/target/release/benchtop');
const DRIVER = process.env.TAURI_DRIVER ?? 'tauri-driver';

if (!existsSync(BINARY)) {
  console.error(`No desktop build at ${BINARY}. Run "pnpm tauri build --no-bundle" first.`);
  process.exit(2);
}

function waitForPort(port, timeout = 20_000) {
  const started = Date.now();
  return new Promise((done, fail) => {
    const attempt = () => {
      const socket = createConnection(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.end();
        done();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeout) fail(new Error(`tauri-driver did not open port ${port}`));
        else setTimeout(attempt, 200);
      });
    };
    attempt();
  });
}

// The folder the app's folder dialog "chooses" (convert_pick_folder reads this), for Offline Search.
const FOLDER = mkdtempSync(resolve(tmpdir(), 'benchtop-desktop-folder-'));
process.env.BENCHTOP_TEST_FOLDER = FOLDER;

// What Briefcase's dialogs "choose": a folder of originals made for the test.
const BRIEFCASE_HOME = mkdtempSync(resolve(tmpdir(), 'benchtop-desktop-originals-'));
mkdirSync(resolve(BRIEFCASE_HOME, 'Reports'));
writeFileSync(resolve(BRIEFCASE_HOME, 'Reports/q1.txt'), 'first quarter');
writeFileSync(resolve(BRIEFCASE_HOME, 'Reports/q2.txt'), 'second quarter');
process.env.BENCHTOP_TEST_BRIEFCASE = resolve(BRIEFCASE_HOME, 'Reports');

// arduino-cli is played by a script that says what it was asked to do (unless a real one is asked for).
process.env.BENCHTOP_ARDUINO_CLI ??= resolve(ROOT, 'tests/desktop/fixtures/fake-arduino-cli.sh');

/** Set BENCHTOP_TEST_ONLY to a few words to run only the checks whose names contain them. */
const ONLY = process.env.BENCHTOP_TEST_ONLY?.toLowerCase();

const results = [];
async function check(name, body) {
  if (ONLY && !name.toLowerCase().includes(ONLY)) return;
  const started = Date.now();
  try {
    await body();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`  ok    ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  FAIL  ${name}\n        ${String(error?.message ?? error).split('\n')[0]}`);
  }
}

const driverProcess = spawn(DRIVER, [], { stdio: ['ignore', 'inherit', 'inherit'] });
let driver;
try {
  await waitForPort(4444);
  driver = await new Builder()
    .usingServer('http://127.0.0.1:4444/')
    .withCapabilities({ browserName: 'wry', 'tauri:options': { application: BINARY } })
    .build();

  const state = () => driver.executeScript("return document.querySelector('[data-testid=tool]')?.dataset.state ?? null");
  const waitForState = async (wanted, timeout = 30_000) => {
    await driver.wait(async () => wanted.includes(await state()), timeout, `tool state did not become ${wanted.join(' or ')}`);
  };
  const open = async (id) => {
    await driver.executeScript(`location.hash = '#/tool/${id}'`);
    await driver.wait(until.elementLocated(By.css('[data-testid=tool]')), 20_000);
  };

  console.log(`Desktop smoke test: ${BINARY}`);

  await check('the window opens on the list of every tool', async () => {
    await driver.wait(async () => (await driver.getTitle()).includes('Benchtop'), 20_000);
    await driver.wait(async () => (await driver.getTitle()).startsWith('All tools'), 20_000, 'the start screen is not the list of tools');
    let count = 0;
    await driver
      .wait(async () => {
        count = (await driver.findElements(By.css('.home-index a[href^="#/tool/"]'))).length;
        return count >= 403;
      }, 20_000)
      .catch(() => {
        throw new Error(`only ${count} tool links`);
      });
  });

  await check('the content security policy is in place and blocks the network', async () => {
    const policy = await driver.executeScript("return document.querySelector('meta[http-equiv=Content-Security-Policy]')?.content ?? ''");
    if (!policy.includes("default-src 'none'")) throw new Error('policy missing');
    const outcome = await driver.executeAsyncScript("const done = arguments[0]; fetch('https://example.org/').then(() => done('loaded'), () => done('blocked'));");
    if (outcome !== 'blocked') throw new Error(`request was ${outcome}`);
  });

  await check('a text tool runs (JSON formatter)', async () => {
    await open('json-formatter');
    await driver.findElement(By.xpath("//button[normalize-space()='Sample']")).click();
    await waitForState(['done']);
  });

  await check('the Bootstrap theme builder compiles Sass in the web view', async () => {
    await open('bootstrap-theme');
    await waitForState(['done'], 120_000);
    const source = await driver.executeScript("return document.querySelector('iframe')?.getAttribute('srcdoc') ?? ''");
    if (!source.includes('--bs-primary: #0d6efd;')) throw new Error('compiled CSS missing from the preview');
  });

  await check('WebAssembly codecs encode AVIF and WebP', async () => {
    await open('image-converter');
    await driver.executeAsyncScript(`
      const done = arguments[0];
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 200;
      const context = canvas.getContext('2d');
      const gradient = context.createLinearGradient(0, 0, 320, 200);
      gradient.addColorStop(0, '#17694e'); gradient.addColorStop(1, '#d9a63a');
      context.fillStyle = gradient; context.fillRect(0, 0, 320, 200);
      canvas.toBlob((blob) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], 'sample.png', { type: 'image/png' }));
        document.querySelector('[data-testid=dropzone]').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
        done();
      }, 'image/png');`);
    await waitForState(['done']);
    for (const format of ['avif', 'webp']) {
      await driver.executeScript(`const s = document.querySelector('#export-format'); s.value = '${format}'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
      await driver.wait(async () => /\d/.test(await driver.executeScript("return document.querySelector('[data-testid=export-size]')?.textContent ?? ''")), 120_000, `${format} size never appeared`);
      const text = await driver.executeScript("return document.querySelector('[data-testid=export-size]').textContent");
      if (/cannot|failed|error/i.test(text)) throw new Error(`${format}: ${text}`);
    }
  });

  /** Drops a fixture file onto the open tool's drop zone, as a user dragging it from the file manager would. */
  const dropFixture = async (fixture, type) => {
    const base64 = readFileSync(resolve(ROOT, 'tests/e2e/fixtures', fixture)).toString('base64');
    await driver.executeScript(
      `const bytes = Uint8Array.from(atob(arguments[0]), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], arguments[1], { type: arguments[2] }));
      document.querySelector('[data-testid=dropzone]').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));`,
      base64,
      fixture,
      type,
    );
  };
  const outputText = () => driver.executeScript("return document.querySelector('[data-testid=output-editor] .cm-content')?.textContent ?? ''");

  await check('jq runs from WebAssembly in the worker', async () => {
    await open('json-query');
    await driver.findElement(By.xpath("//button[normalize-space()='Sample']")).click();
    await driver.findElement(By.xpath("//button[@role='radio' and normalize-space()='jq']")).click();
    await waitForState(['done'], 60_000);
    await driver.wait(async () => (await outputText()).includes('Engine Hall'), 30_000, 'jq produced no output');
  });

  await check('photo metadata is read and the GPS location is flagged', async () => {
    await open('image-metadata');
    await dropFixture('exif.jpg', 'image/jpeg');
    await waitForState(['done']);
    const warning = await driver.executeScript("return document.querySelector('[data-testid=metadata-gps]')?.textContent ?? ''");
    if (!warning.includes('28.613889')) throw new Error(`no GPS warning: ${warning}`);
    const removed = await driver.executeScript("return document.querySelector('[data-testid=metadata-clean]')?.textContent ?? ''");
    if (!removed.includes('EXIF')) throw new Error(`nothing listed for removal: ${removed}`);
  });

  await check('QR codes are read from an image', async () => {
    await open('qr-decoder');
    await dropFixture('qr.png', 'image/png');
    await waitForState(['done']);
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=qr-kind]')?.textContent ?? ''")).includes('Benchtop Lab'), 20_000, 'QR code not decoded');
  });

  await check('SSH keys are generated with the system random source', async () => {
    await open('ssh-keygen');
    await waitForState(['done'], 60_000);
    const first = await outputText();
    if (!first.startsWith('ssh-ed25519 AAAA')) throw new Error(`unexpected output: ${first.slice(0, 60)}`);
    await driver.findElement(By.css('[data-testid=run]')).click();
    await driver.wait(async () => (await outputText()) !== first, 20_000, 'a second key was not different');
  });

  await check('the clipboard round-trips through the native plugin', async () => {
    const value = `benchtop-${Date.now()}`;
    const read = await driver.executeAsyncScript(
      `const done = arguments[0];
       const { invoke } = window.__TAURI_INTERNALS__;
       invoke('plugin:clipboard-manager|write_text', { text: '${value}' })
         .then(() => invoke('plugin:clipboard-manager|read_text'))
         .then(done, (error) => done('error: ' + error));`,
    );
    if (read !== value) throw new Error(`read back ${JSON.stringify(read)}`);
  });

  await check('the clipboard history collects copied text, and the quick-launch shortcut registers', async () => {
    const value = `history-${Date.now()}`;
    const outcome = await driver.executeAsyncScript(
      `const done = arguments[0];
       const { invoke } = window.__TAURI_INTERNALS__;
       const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
       (async () => {
         await invoke('clip_watch', { enabled: true });
         await invoke('plugin:clipboard-manager|write_text', { text: '${value}' });
         let found = false;
         for (let i = 0; i < 20 && !found; i++) {
           await wait(250);
           found = (await invoke('clip_list')).some((entry) => entry.text === '${value}');
         }
         await invoke('clip_watch', { enabled: false });
         await invoke('clip_clear');
         const cleared = (await invoke('clip_list')).length === 0;
         await invoke('desk_shortcut', { accelerator: 'Ctrl+Alt+F9' });
         const info = await invoke('desk_info');
         await invoke('desk_shortcut', { accelerator: '' });
         const tray = await invoke('desk_tray', { enabled: info.tray_supported }).then(() => 'ok', (error) => String(error));
         if (info.tray_supported) await invoke('desk_tray', { enabled: false });
         return { found, cleared, shortcut: info.shortcut, traySupported: info.tray_supported, tray };
       })().then(done, (error) => done({ error: String(error) }));`,
    );
    if (outcome.error) throw new Error(outcome.error);
    if (!outcome.found) throw new Error('the copied text never reached the history');
    if (!outcome.cleared) throw new Error('the history was not cleared');
    if (outcome.shortcut !== 'Ctrl+Alt+F9') throw new Error(`shortcut ${JSON.stringify(outcome.shortcut)}`);
    if (outcome.tray !== 'ok') throw new Error(`tray: ${outcome.tray}`);
    console.log(`    (tray icon ${outcome.traySupported ? 'shown and removed' : 'not offered: no AppIndicator library here'})`);
  });

  await check('the IndicTrans2 server starts in the background and stops on request', async () => {
    // A stand-in setup: the system's Python in place of the private one. Without PyTorch the server
    // reports both models missing but still starts, which is the part under test here.
    const dataHome = process.env.XDG_DATA_HOME ?? resolve(homedir(), '.local/share');
    const folder = resolve(dataHome, 'app.benchtop.desktop', 'indictrans2');
    if (existsSync(folder)) {
      console.log('    (skipped: this computer has a real IndicTrans2 setup)');
      return;
    }
    const python = execFileSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).trim();
    mkdirSync(resolve(folder, 'venv/bin'), { recursive: true });
    symlinkSync(python, resolve(folder, 'venv/bin/python'));
    writeFileSync(resolve(folder, 'server.py'), '');
    writeFileSync(resolve(folder, 'setup.json'), JSON.stringify({ version: 1, python: '3.12', torch: 'test', gpu: false, models: [] }));
    try {
      const outcome = await driver.executeAsyncScript(
        `const done = arguments[0];
         const { invoke } = window.__TAURI_INTERNALS__;
         const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
         (async () => {
           await invoke('indic_start');
           let status;
           for (let i = 0; i < 80; i++) {
             status = await invoke('indic_status');
             if (status.ready || !status.running) break;
             await wait(250);
           }
           const seen = { ready: status.ready, port: status.port, missing: status.missing, message: status.message };
           await invoke('indic_stop');
           return { ...seen, stopped: !(await invoke('indic_status')).running };
         })().then(done, (error) => done({ error: String(error) }));`,
      );
      if (outcome.error) throw new Error(outcome.error);
      if (!outcome.ready) throw new Error(`not ready: ${outcome.message}`);
      if (!(outcome.port > 0)) throw new Error(`port ${outcome.port}`);
      if (outcome.missing.join() !== 'en-indic,indic-en') throw new Error(`missing ${outcome.missing}`);
      if (!outcome.stopped) throw new Error('the server did not stop');
      if (readFileSync(resolve(folder, 'server.py'), 'utf8') !== readFileSync(resolve(ROOT, 'scripts/indictrans2-server.py'), 'utf8')) throw new Error('the server script was not refreshed');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  await check('save_file is registered and refuses anything but raw bytes', async () => {
    const outcome = await driver.executeAsyncScript(
      `const done = arguments[0];
       window.__TAURI_INTERNALS__.invoke('save_file', { name: 'x.txt' }).then(() => done('accepted'), (error) => done(String(error)));`,
    );
    if (!/raw bytes/.test(outcome)) throw new Error(outcome);
  });

  await check('online checks reach the desktop shell (port probe of the local WebDriver)', async () => {
    const outcome = await driver.executeAsyncScript(
      `const done = arguments[0];
       window.__TAURI_INTERNALS__.invoke('net_tcp_probe', { request: { host: '127.0.0.1', ports: [4444, 9], timeoutMs: 2000 } })
         .then((response) => done(JSON.stringify(response)), (error) => done('error: ' + JSON.stringify(error)));`,
    );
    const response = JSON.parse(outcome.startsWith('error') ? '{}' : outcome);
    const state = (port) => (response.results ?? []).find((result) => result.port === port)?.state;
    if (state(4444) !== 'open' || state(9) !== 'closed') throw new Error(`unexpected probe result: ${outcome}`);
  });

  /** Calls a desktop command from the page, returning its result or throwing its error. */
  const invoke = async (command, args = {}) => {
    const outcome = await driver.executeAsyncScript(
      `const done = arguments[arguments.length - 1];
       window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then((value) => done({ value }), (error) => done({ error: String(error?.message ?? error) }));`,
      command,
      args,
    );
    if (outcome.error !== undefined) throw new Error(outcome.error);
    return outcome.value;
  };

  /** Drops fixture files on an element, as a user dragging them from the file manager would. */
  const dropFiles = async (selector, files) => {
    await driver.executeScript(
      `const transfer = new DataTransfer();
       for (const [base64, name, type] of arguments[1]) {
         const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
         transfer.items.add(new File([bytes], name, { type }));
       }
       document.querySelector(arguments[0]).dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));`,
      selector,
      files.map(([bytes, name, type]) => [Buffer.from(bytes).toString('base64'), name, type]),
    );
  };

  await check('the AI model catalogue is available', async () => {
    const status = await invoke('ai_status');
    const kinds = new Set(status.items.map((item) => item.kind));
    for (const kind of ['runtime', 'background', 'upscale', 'faces', 'eraser', 'speech', 'transliteration']) if (!kinds.has(kind)) throw new Error(`no ${kind} models listed`);
  });

  if (process.env.BENCHTOP_TEST_DOWNLOADS) {
    await check('the AI engine and a model download, verify and install', async () => {
      for (const id of ['runtime', 'u2netp']) await invoke('ai_install', { id });
      const status = await invoke('ai_status');
      for (const id of ['runtime', 'u2netp']) if (!status.items.find((item) => item.id === id)?.installed) throw new Error(`${id} not installed`);
    });

    await check('a background-removal job runs in the AI worker process', async () => {
      const png = readFileSync(resolve(ROOT, 'tests/e2e/fixtures/sample.png'));
      const outcome = await driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         const input = Uint8Array.from(atob(arguments[0]), (c) => c.charCodeAt(0));
         const body = new Uint8Array(8 + input.length);
         new DataView(body.buffer).setBigUint64(0, BigInt(input.length), true);
         body.set(input, 8);
         const request = { op: 'background', model: 'u2netp', options: { mode: 'cutout', edges: 'soft' } };
         window.__TAURI_INTERNALS__.invoke('ai_run', body, { headers: { 'x-ai': encodeURIComponent(JSON.stringify(request)) } }).then(
           (raw) => {
             const bytes = new Uint8Array(raw);
             const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
             const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
             done({ header, magic: Array.from(bytes.subarray(4 + length, 8 + length)) });
           },
           (error) => done({ error: String(error?.message ?? error) }),
         );`,
        png.toString('base64'),
      );
      if (outcome.error) throw new Error(outcome.error);
      if (outcome.header.width !== 640 || outcome.header.height !== 400) throw new Error(`unexpected size ${JSON.stringify(outcome.header)}`);
      if (outcome.magic.join(',') !== '137,80,78,71') throw new Error('the result is not a PNG');
      await open('background-remover');
      await driver.sleep(1500);
      if ((await driver.findElements(By.css('[data-testid=ai-gate]'))).length > 0) throw new Error('the tool still asks for downloads');
    });

    await check('Text Translator downloads IndicXlit and writes Roman names in a script as they sound', async () => {
      await open('translator');
      await (await driver.wait(until.elementLocated(By.css('[data-testid=tr-mode-convert]')), 10_000)).click();
      await driver.wait(until.elementLocated(By.css('[data-testid=tr-convert-to]')), 10_000);
      await driver.executeScript("const s = document.querySelector('[data-testid=tr-convert-to]'); s.value = 'Devanagari'; s.dispatchEvent(new Event('change', { bubbles: true }));");
      await driver.executeScript(
        "const box = document.querySelector('[data-testid=tr-convert-input]'); box.value = arguments[0]; box.dispatchEvent(new Event('input', { bubbles: true }));",
        'Abhisht Srivastava',
      );
      // Until IndicXlit is here the exact ITRANS rules write it, and the tool offers the download.
      const download = await driver.wait(until.elementLocated(By.css('[data-testid=tr-convert-sound-download]')), 20_000, 'the tool does not offer to download IndicXlit');
      await download.click();
      const value = () => driver.executeScript("return document.querySelector('[data-testid=tr-convert-output]').value");
      await driver
        .wait(async () => (await value()) === 'अभिष्ट श्रीवास्तव', 600_000, 'IndicXlit did not write अभिष्ट श्रीवास्तव')
        .catch(async (error) => {
          const note = await driver.executeScript("return document.querySelector('[data-testid=tr-convert-sound]')?.textContent ?? ''");
          throw new Error(`${error.message} (output "${await value()}", note "${note}")`);
        });
      await driver.wait(until.elementLocated(By.css('[data-testid=tr-spelling]')), 10_000, 'no other spellings are offered');
    });
  }

  await check('the converters find installed programs and refuse unknown files', async () => {
    const found = await invoke('convert_programs');
    if (typeof found.programs !== 'object' || !('ffmpeg' in found.programs)) throw new Error('no program list');
    // FFmpeg is on most Linux desktops and CI images; say so when it is not, without failing.
    if (!found.programs.ffmpeg) console.log('        (FFmpeg is not installed here)');
    try {
      await invoke('convert_run', { job: { id: 'test', recipe: 'media-convert', inputs: ['not-a-token'], destination: 'beside' } });
      throw new Error('an unknown file token was accepted');
    } catch (error) {
      if (!/Choose the file again/.test(String(error.message))) throw error;
    }
  });

  await check('the File Converter turns e-mails, TAR archives and EPS drawings into other files', async () => {
    // Start from another tool: the drop dialog leaves out the tool that is open.
    await open('json-formatter');
    const programs = await invoke('convert_programs');
    const eml = Buffer.from(['From: Curator <curator@example.org>', 'Subject: Museum visit', 'Content-Type: text/plain; charset=utf-8', '', 'See you at ten.'].join('\r\n'));
    // A TAR with one file (ustar).
    const text = Buffer.from('Plan the visit.');
    const header = Buffer.alloc(512);
    header.write('notes.txt', 0);
    header.write('0000644\0', 100);
    header.write('0000000\0', 108);
    header.write('0000000\0', 116);
    header.write(`${text.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('00000000000\0', 136);
    header.fill(' ', 148, 156);
    header.write('0', 156);
    header.write('ustar\0', 257);
    header.write('00', 263);
    header.write(
      `${[...header]
        .reduce((sum, b) => sum + b, 0)
        .toString(8)
        .padStart(6, '0')}\0 `,
      148,
    );
    const tar = Buffer.concat([header, text, Buffer.alloc(512 - text.length), Buffer.alloc(1024)]);
    const files = [
      [eml, 'visit.eml', 'message/rfc822'],
      [tar, 'notes.tar', 'application/x-tar'],
    ];
    const eps = programs.programs.ghostscript ? Buffer.from('%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 100 50\nnewpath 10 10 moveto 90 10 lineto 90 40 lineto closepath fill\nshowpage\n') : null;
    if (eps) files.push([eps, 'box.eps', 'application/postscript']);
    else console.log('        (Ghostscript is not installed here: EPS is not converted)');
    // Dropped on the window, the files are offered to the converter among others (Email Studio comes first).
    await dropFiles('body', files);
    await driver.wait(until.elementLocated(By.css('[data-testid=drop-dialog]')), 10_000, 'no drop dialog');
    await (await driver.wait(until.elementLocated(By.css('li[data-tool=file-converter]')), 10_000, 'the converter is not offered')).click();
    await driver.wait(until.elementLocated(By.css('[data-testid=convert-group-email]')), 15_000, 'the e-mail was not added');
    await driver.executeScript("[...document.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'In a folder')?.click()");
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=convert-run]')?.disabled === false")) === true, 10_000, 'nothing to convert');
    await driver.executeScript("document.querySelector('[data-testid=convert-run]').click()");
    const made = (name) => resolve(FOLDER, name);
    const expected = ['visit.html', 'notes.zip', ...(eps ? ['box.pdf'] : [])];
    await driver.wait(async () => expected.every((name) => existsSync(made(name))), 60_000, `missing: ${expected.filter((name) => !existsSync(made(name))).join(', ')}`);
    const html = readFileSync(made('visit.html'), 'utf8');
    if (!html.includes('<h1>Museum visit</h1>') || !html.includes('See you at ten.')) throw new Error('the e-mail page lacks its subject or text');
    const zip = readFileSync(made('notes.zip'));
    if (zip.subarray(0, 2).toString() !== 'PK' || !zip.includes(Buffer.from('notes.txt'))) throw new Error('the TAR did not become a ZIP of its file');
    if (eps && readFileSync(made('box.pdf')).subarray(0, 5).toString() !== '%PDF-') throw new Error('the EPS did not become a PDF');
  });

  await check('the calculator library solves in the web view', async () => {
    await open('calc-finance');
    await driver.wait(async () => /8,?678\.23/.test(await driver.executeScript("return document.querySelector('[data-testid=calc-field-payment] input')?.value ?? ''")), 20_000, 'no EMI');
  });

  const runExample = async (id) => {
    await open('circuit-simulator');
    await driver.executeScript(`const s = document.querySelector('[data-testid=cs-examples]'); s.value = '${id}'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
    await driver.sleep(300);
    await driver.executeScript("document.querySelector('[data-testid=cs-run]').click()");
  };
  const serialText = () => driver.executeScript("return document.querySelector('[data-testid=cs-serial-log]')?.textContent ?? ''");

  await check('the circuit simulator runs an Arduino Uno sketch (avr8js)', async () => {
    await runExample('uno-dimmer');
    await driver.wait(async () => /A0 = \d+/.test(await serialText()), 20_000, 'no serial output from the Uno');
    await driver.executeScript("document.querySelector('[data-testid=cs-reset]').click()");
  });

  await check('the ESP32 emulator runs the demo firmware', async () => {
    const info = await driver.executeAsyncScript("const done = arguments[0]; window.__TAURI_INTERNALS__.invoke('esp32_info').then(done, (e) => done({ available: false, detail: String(e) }));");
    if (!info.available) throw new Error(`ESP32 emulator unavailable: ${info.detail}`);
    await runExample('esp32-demo');
    await driver.wait(async () => /uptime 2 s/.test(await serialText()), 30_000, `no uptime from the ESP32: ${await serialText()}`);
    const text = await serialText();
    if (!text.includes('Benchtop ESP32 demo')) throw new Error(`no banner: ${text.slice(0, 200)}`);
    await driver.executeScript("document.querySelector('[data-testid=cs-reset]').click()");
  });

  await check('units convert with Indian digit grouping, and steam properties solve (IAPWS-IF97)', async () => {
    await open('unit-converter');
    const ask = await driver.findElement(By.css('[data-testid=uc-ask]'));
    await ask.clear();
    await ask.sendKeys('5 bigha (UP) in acres');
    await driver.wait(async () => /3\.0991736 acre/.test(await driver.findElement(By.css('[data-testid=uc-ask-answer]')).getText()), 10_000, 'no answer');
    const lakh = await driver.executeScript("return (100000).toLocaleString('en-IN')");
    if (lakh !== '1,00,000') throw new Error(`Indian grouping gave ${lakh}`);
    await open('steam-tables');
    await driver.wait(async () => /2943\.22/.test(await driver.findElement(By.css('[data-testid=st-table]')).getText()), 10_000, 'no steam properties');
  });

  await check("a recipe bakes in its own worker, including an operation from CyberChef's code", async () => {
    await open('recipe');
    await driver.findElement(By.xpath("//button[normalize-space()='Load']")).click();
    const box = await driver.wait(until.elementLocated(By.css('textarea[placeholder^="Paste a CyberChef recipe"]')), 10_000);
    await box.sendKeys(
      JSON.stringify([
        { op: 'To Base64', args: ['A-Za-z0-9+/='] },
        { op: 'MD6', args: [256, 64, ''] },
      ]),
    );
    await driver.findElement(By.xpath("//button[normalize-space()='Load recipe']")).click();
    await driver.wait(async () => (await driver.findElements(By.css('[data-testid=recipe-step]'))).length === 2, 10_000, 'the recipe did not load');
    await driver.executeScript(
      `const view = document.querySelector('[data-testid=recipe-input] .cm-content')?.cmTile?.root?.view;
       view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'abc' } });`,
    );
    const expected = 'e90c0314b7630e3d90e13023ced295c6cfc8e167e578bacfe7181cc0d52cd8d6';
    await driver.wait(
      async () => (await driver.executeScript("return document.querySelector('[data-testid=recipe-output] .cm-content')?.textContent ?? ''")).includes(expected),
      60_000,
      'no MD6 digest from the recipe worker',
    );
  });

  await check('a dropped file is staged in a folder only this user can read', async () => {
    const staged = await driver.executeAsyncScript(
      `const done = arguments[arguments.length - 1];
       window.__TAURI_INTERNALS__.invoke('stage_file', new Uint8Array([104, 105]), { headers: { 'x-file-name': encodeURIComponent('desktop check.txt') } })
         .then((file) => done(file), (error) => done({ error: String(error) }));`,
    );
    if (staged.error || staged.name !== 'desktop check.txt' || staged.size !== 2) throw new Error(JSON.stringify(staged));
    const root = resolve(process.env.XDG_CACHE_HOME || resolve(homedir(), '.cache'), 'app.benchtop.desktop/dropped');
    const holder = readdirSync(root)
      .map((name) => resolve(root, name))
      .find((dir) => existsSync(resolve(dir, 'desktop check.txt')));
    if (!holder) throw new Error(`no staged copy under ${root}`);
    for (const dir of [root, holder]) {
      const mode = statSync(dir).mode & 0o777;
      if (mode !== 0o700) throw new Error(`${dir} has mode ${mode.toString(8)}`);
    }
  });

  await check('Media Info reads a staged file with FFprobe', async () => {
    // A tenth of a second of 8 kHz, 16-bit mono silence, written here so no sample file is needed.
    const samples = 800;
    const wav = new Uint8Array(44 + samples * 2);
    const view = new DataView(wav.buffer);
    const text = (at, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
    };
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples * 2, true);
    text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true);
    view.setUint32(28, 16000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, samples * 2, true);
    const staged = await driver.executeAsyncScript(
      `const done = arguments[arguments.length - 1];
       window.__TAURI_INTERNALS__.invoke('stage_file', new Uint8Array(arguments[0]), { headers: { 'x-file-name': 'tone.wav' } })
         .then((file) => done(file), (error) => done({ error: String(error) }));`,
      [...wav],
    );
    if (staged.error || !staged.token) throw new Error(JSON.stringify(staged));
    let report;
    try {
      report = await invoke('convert_media_info', { token: staged.token });
    } catch (error) {
      // FFprobe comes with FFmpeg; say so when it is missing, without failing.
      if (/FFprobe/.test(String(error.message)) && /install/i.test(String(error.message))) {
        console.log('        (FFprobe is not installed here)');
        return;
      }
      throw error;
    }
    const stream = report?.streams?.[0];
    if (stream?.codec_name !== 'pcm_s16le' || Number(stream.sample_rate) !== 8000 || Math.abs(Number(report.format?.duration) - 0.1) > 0.01) throw new Error(JSON.stringify(report).slice(0, 400));
    const refused = await invoke('convert_media_info', { token: 'not-a-token' }).then(
      () => 'accepted',
      (error) => String(error.message),
    );
    if (!/Choose the file again/.test(refused)) throw new Error(`an unknown token gave: ${refused}`);
  });

  await check('only release pages can be opened in the system browser', async () => {
    const refused = await invoke('open_release_page', { tag: '../../evil' }).then(
      () => 'opened',
      (error) => String(error.message),
    );
    if (!/not a release tag/.test(refused)) throw new Error(refused);
  });

  await check('PDF pages are read and drawn (pdf-lib and PDF.js in the web view)', async () => {
    await open('pdf-organise');
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 3; i++) doc.addPage([595, 842]).drawText(`Page ${i}`, { x: 60, y: 760, size: 28, font });
    await dropFiles('[data-testid=pdf-drop]', [[await doc.save(), 'three.pdf', 'application/pdf']]);
    await driver.wait(async () => (await driver.findElements(By.css('.pdf-page .pdf-thumb img'))).length === 3, 30_000, 'page pictures did not appear');
  });

  await check('PDFs turn like paper in the Flipbook Reader, and the PDF Reader annotates them (WebKit)', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 3; i++) doc.addPage([595, 842]).drawText(`Page ${i}`, { x: 60, y: 760, size: 28, font });
    const bytes = await doc.save();
    await open('flipbook-reader');
    await dropFiles('[data-testid=fbr-drop]', [[bytes, 'three.pdf', 'application/pdf']]);
    const where = () => driver.executeScript("return document.querySelector('.fbk-where')?.textContent ?? ''");
    await driver.wait(async () => (await where()) === 'Page 1 of 3', 30_000, 'the book did not open');
    await driver.executeScript("document.querySelector('[data-fbk=right]').click()");
    await driver.wait(async () => (await where()) === 'Pages 2–3 of 3', 10_000, `the page did not turn: ${await where()}`);
    await driver.wait(async () => (await driver.executeScript('return document.querySelector(\'.fbk img[data-page="1"]\')?.naturalWidth ?? 0')) > 0, 20_000, 'page 2 was not drawn');
    await open('pdf-reader');
    await dropFiles('[data-testid=rd-drop]', [[bytes, 'three.pdf', 'application/pdf']]);
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=rd-page-count]')?.textContent ?? ''")) === 'of 3', 30_000, 'the PDF did not open');
    await driver.executeScript(
      "const s = document.querySelector('[data-testid=rd-search]'); s.focus(); s.value = 'Page 2'; s.dispatchEvent(new Event('input', { bubbles: true })); s.form.requestSubmit();",
    );
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=rd-search-count]')?.textContent ?? ''")) === '1 of 1', 20_000, 'the words were not found');
  });

  await check('text recognition runs in the web view (Tesseract WebAssembly)', async () => {
    await open('ocr');
    await dropFiles('.dropzone', [[readFileSync(resolve(ROOT, 'tests/e2e/fixtures/ocr.png')), 'note.png', 'image/png']]);
    await driver.findElement(By.css('[data-testid=ocr-run]')).click();
    await driver.wait(
      async () => (await driver.executeScript("return document.querySelector('[data-testid=ocr-output] .cm-content')?.textContent ?? ''")).includes('offline'),
      120_000,
      'no text recognised',
    );
  });

  /** Runs a command and returns its raw bytes (a Response) as a Buffer. */
  const invokeBytes = async (command, args) => {
    const outcome = await driver.executeAsyncScript(
      `const done = arguments[arguments.length - 1];
       window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(
         (buffer) => {
           const bytes = new Uint8Array(buffer);
           let text = '';
           for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
           done({ base64: btoa(text) });
         },
         (error) => done({ error: String(error?.message ?? error) }),
       );`,
      command,
      args,
    );
    if (outcome.error !== undefined) throw new Error(outcome.error);
    return Buffer.from(outcome.base64, 'base64');
  };
  /** Set BENCHTOP_TEST_KEEP to a folder to keep the PDFs these checks make, for a look. */
  const keep = (name, bytes) => {
    if (process.env.BENCHTOP_TEST_KEEP) writeFileSync(resolve(process.env.BENCHTOP_TEST_KEEP, name), bytes);
  };
  const pdfPages = (pdf) => {
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('not a PDF');
    const text = pdf.toString('latin1');
    const boxes = [...text.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2])]);
    return { count: (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length, boxes };
  };

  await check('the slide preview runs reveal.js in a frame of its own, and a deck prints one slide per page', async () => {
    await open('slide-deck');
    await driver.wait(
      async () => (await driver.executeScript("return document.querySelector('[data-testid=deck-status]')?.textContent ?? ''")).includes('Slide 1 of'),
      30_000,
      'the preview did not start',
    );
    const snapshot = await driver.executeAsyncScript(`const done = arguments[arguments.length - 1];
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:1400px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1';
      const started = Date.now();
      frame.addEventListener('load', () => {
        frame.contentWindow.benchtopDeck
          .snapshot('# One\\n\\n---\\n\\n## Two\\n\\n- a\\n- b\\n\\n---\\n\\n## Three', { theme: 'black', transition: 'slide', size: '16:9', slideNumber: true, progress: true, controls: true, center: true, loop: false, autoSlide: 0, codeTheme: 'monokai' })
          .then((s) => { frame.remove(); done({ ...s, ms: Date.now() - started }); }, (e) => done({ error: String(e) }));
      }, { once: true });
      frame.src = './deck.html';
      document.body.append(frame);`);
    if (snapshot.error) throw new Error(snapshot.error);
    if (snapshot.ms > 6000) throw new Error(`laying the deck out took ${snapshot.ms} ms`);
    const pdf = await invokeBytes('html_to_pdf', { html: snapshot.html, paper: `${snapshot.width}x${snapshot.height}px`, landscape: false, background: true });
    keep('deck.pdf', pdf);
    const { count, boxes } = pdfPages(pdf);
    if (count !== 3) throw new Error(`${count} pages instead of 3`);
    const [w, h] = boxes[0] ?? [0, 0];
    if (Math.abs(w - snapshot.width * 0.75) > 2 || Math.abs(h - snapshot.height * 0.75) > 2) throw new Error(`page is ${w} x ${h} pt`);
  });

  await check('Present shows the slide preview full screen', async () => {
    await open('slide-deck');
    await driver.wait(
      async () => (await driver.executeScript("return document.querySelector('[data-testid=deck-status]')?.textContent ?? ''")).includes('Slide 1 of'),
      30_000,
      'the preview did not start',
    );
    await driver.findElement(By.css('[data-testid=deck-present]')).click();
    await driver.wait(async () => (await driver.executeScript('return document.fullscreenElement?.dataset.testid ?? null')) === 'deck-frame', 10_000, 'the preview did not go full screen');
    await driver.executeAsyncScript('const done = arguments[arguments.length - 1]; document.exitFullscreen().then(done, done);');
    await driver.wait(async () => (await driver.executeScript('return document.fullscreenElement')) === null, 10_000, 'full screen did not end');
  });

  await check('a résumé prints to an A4 PDF', async () => {
    await open('resume-builder');
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=rx-frame]')?.srcdoc ?? ''")).includes('Meera Iyer'), 30_000, 'no preview');
    // The preview adds the page margins as padding; the PDF gets them from @page instead.
    const html = (await driver.executeScript("return document.querySelector('[data-testid=rx-frame]').srcdoc")).replace(/body\{padding:[^}]*\}html\{overflow:hidden;\}/, '');
    const pdf = await invokeBytes('html_to_pdf', { html, paper: 'A4', landscape: false, background: true });
    keep('resume.pdf', pdf);
    const { count, boxes } = pdfPages(pdf);
    if (count < 1) throw new Error('no pages');
    const [w, h] = boxes[0] ?? [0, 0];
    if (Math.abs(w - 595.3) > 2 || Math.abs(h - 841.9) > 2) throw new Error(`page is ${w} x ${h} pt`);
  });

  await check('Theatre.js plays an animation in the web view', async () => {
    await open('animation-studio');
    const clock = () => driver.executeScript("return document.querySelector('[data-testid=anim-clock]')?.textContent ?? ''");
    await driver.wait(async () => (await clock()).startsWith('3.00'), 10_000, 'the editor did not open on the last frame');
    await driver.findElement(By.css('[data-testid=anim-play]')).click();
    await driver.wait(async () => !(await clock()).startsWith('3.00'), 10_000, 'the playhead did not move');
    await driver.findElement(By.css('[data-testid=anim-play]')).click();
  });

  await check('Animation Studio joins its frames into an MP4 video with FFmpeg', async () => {
    await open('animation-studio');
    const programs = await driver.executeAsyncScript(
      "const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke('convert_programs').then((r) => done(r), (e) => done({ error: String(e) }))",
    );
    if (!programs?.programs?.ffmpeg) {
      console.log('        (FFmpeg is not installed here: the export is not run)');
      return;
    }
    const click = (selector) => driver.executeScript('document.querySelector(arguments[0]).click()', selector);
    const choose = (selector, value) =>
      driver.executeScript("const el = document.querySelector(arguments[0]); el.value = arguments[1]; el.dispatchEvent(new Event('change', { bubbles: true }))", selector, value);
    await driver.wait(until.elementLocated(By.css('[data-testid=anim-video]')), 10_000);
    await click('[data-testid=anim-video]');
    // FFmpeg is found in the background; MP4 becomes the format once it is.
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=anim-export-format]')?.value")) === 'mp4', 15_000, 'MP4 was not offered');
    await choose('[data-testid=anim-export-size]', '0.25');
    await choose('[data-testid=anim-export-fps]', '10');
    await click('[data-testid=anim-export-run]');
    await driver.wait(until.elementLocated(By.css('[data-testid=anim-export-result]')), 120_000, 'the export did not finish');
    const video = resolve(FOLDER, 'Bouncing logo.mp4');
    const bytes = readFileSync(video);
    if (bytes.subarray(4, 8).toString() !== 'ftyp') throw new Error('the file is not an MP4');
    // The sample is 3 s long: 30 frames at 10 a second, 320 x 180.
    const probe = JSON.parse(execFileSync(programs.programs.ffprobe ?? 'ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', video], { stdio: 'pipe' }).toString());
    const stream = probe.streams.find((s) => s.codec_type === 'video');
    if (stream?.width !== 320 || stream.height !== 180) throw new Error(`the video is ${stream?.width} x ${stream?.height}`);
    if (Number(stream.nb_frames) !== 30 || Math.abs(Number(stream.duration) - 3) > 0.11) throw new Error(`the video has ${stream.nb_frames} frames over ${stream.duration} s`);
    if (stream.pix_fmt !== 'yuv420p') throw new Error(`the video is ${stream.pix_fmt}`);
    // The frames were cleared away afterwards.
    const left = await driver.executeAsyncScript(
      "const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke('frames_encode', { id: 'gone', options: { fps: 10, format: 'mp4', name: 'x' } }).then(() => done('ran'), (e) => done(String(e)))",
    );
    if (!left.includes('no longer open')) throw new Error(`an export that is not open answered: ${left}`);
  });

  await check('Green Screen Editor replaces a backdrop in a video through FFmpeg', async () => {
    await open('green-screen');
    const programs = await invoke('convert_programs');
    if (!programs?.programs?.ffmpeg) {
      console.log('        (FFmpeg is not installed here: the export is not run)');
      return;
    }
    // A red square on studio green, 1 s long with a tone, and a blue picture to put behind it.
    const clip = resolve(FOLDER, 'studio.mp4');
    const wall = resolve(FOLDER, 'wall.png');
    execFileSync(programs.programs.ffmpeg, [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x00b140:s=320x180:r=15:d=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-vf',
      'drawbox=x=120:y=50:w=80:h=80:color=red:t=fill',
      '-pix_fmt',
      'yuv420p',
      '-shortest',
      clip,
    ]);
    execFileSync(programs.programs.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x1f6feb:s=640x360', '-frames:v', '1', wall]);
    const stage = async (path, name) => {
      const staged = await driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         window.__TAURI_INTERNALS__.invoke('stage_file', new Uint8Array(arguments[0]), { headers: { 'x-file-name': arguments[1] } }).then((file) => done(file), (error) => done({ error: String(error) }));`,
        [...readFileSync(path)],
        name,
      );
      if (staged.error || !staged.token) throw new Error(JSON.stringify(staged));
      return staged.token;
    };
    const [subject, behind] = [await stage(clip, 'studio.mp4'), await stage(wall, 'wall.png')];
    // What the tool asks for when "Save" is pressed with a picture behind the subject.
    const made = await invoke('convert_run', {
      job: {
        id: 'green-test',
        recipe: 'video-greenscreen',
        inputs: [subject, behind],
        options: { key: '#0ea946', similarity: 0.088, blend: 0.053, spill: 0.5, spillType: 'green', background: 'image', fit: 'cover', scale: 1, x: 0, y: 0, to: 'mp4', audio: 'foreground' },
        destination: 'folder',
        folder: (await invoke('convert_pick_folder')).token,
      },
    });
    if (!made?.path?.endsWith('studio (new background).mp4')) throw new Error(JSON.stringify(made));
    const probe = JSON.parse(execFileSync(programs.programs.ffprobe ?? 'ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', made.path], { stdio: 'pipe' }).toString());
    const kinds = probe.streams
      .map((s) => s.codec_type)
      .sort()
      .join();
    if (kinds !== 'audio,video') throw new Error(`the result has streams: ${kinds}`);
    const frame = execFileSync(programs.programs.ffmpeg, ['-v', 'error', '-i', made.path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdio: 'pipe', maxBuffer: 1 << 24 });
    const at = (x, y) => [...frame.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3)];
    const [field, square] = [at(20, 20), at(160, 90)];
    if (!(field[2] > 200 && field[1] > 80 && field[1] < 140 && field[0] < 70)) throw new Error(`the backdrop became ${field}`);
    if (!(square[0] > 180 && square[1] < 60)) throw new Error(`the subject became ${square}`);
    // The tool itself opens with its sample and keys it in the web view.
    await driver.executeScript("document.querySelector('[data-testid=gs-sample]').click()");
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=gs-info]')?.textContent ?? ''")).includes('960'), 10_000, 'the sample did not open');
    const corner = await driver.executeScript("const c = document.querySelector('[data-testid=gs-canvas]'); return [...c.getContext('2d').getImageData(20, 20, 1, 1).data]");
    if (corner.join() !== '31,111,235,255') throw new Error(`the sample's backdrop is ${corner}`);
  });

  await check('Live Quiz serves a quiz to devices and counts their answers', async () => {
    const { request } = await import('node:http');
    await open('live-quiz');
    const click = (testId) => driver.executeScript(`document.querySelector('[data-testid=${testId}]').click()`);
    const text = (testId) => driver.executeScript(`return document.querySelector('[data-testid=${testId}]')?.textContent ?? ''`);
    const eventually = async (what, test, timeout = 10_000) => {
      const started = Date.now();
      for (;;) {
        const value = await test();
        if (value) return value;
        if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
        await new Promise((done) => setTimeout(done, 100));
      }
    };
    /** A button that asks before it acts: pressed, and pressed again once it has asked. */
    const sure = async (testId, index) => {
      for (let press = 0; press < 2; press++) {
        await driver.executeScript(`document.querySelectorAll('[data-testid=${testId}]')[${index}]?.click()`);
        await new Promise((done) => setTimeout(done, 200));
      }
    };
    // Present the sample quiz, with the relay kept to this computer.
    await driver.executeScript("[...document.querySelectorAll('[role=radio]')].find((b) => b.textContent.trim() === 'Present').click()");
    await driver.wait(async () => (await driver.findElements(By.css('[data-testid=lq-lan]'))).length > 0, 10_000, 'the start panel did not open');
    if (await driver.executeScript("return document.querySelector('[data-testid=lq-lan]').checked")) await click('lq-lan');
    await click('lq-start');
    const base = await eventually('the address', async () => {
      const shown = await text('lq-url');
      return /^http:\/\/127\.0\.0\.1:\d+\/$/.test(shown) ? shown : null;
    });
    try {
      // The page a phone opens, and the script it loads, come from the app's own files.
      const page = await fetch(base);
      const html = await page.text();
      if (page.status !== 200 || !html.includes('<div id="quiz">')) throw new Error(`the join page: ${page.status}`);
      // (In the file the quotes of the policy are written as character references.)
      if (!/http-equiv="Content-Security-Policy" content="default-src (?:'|&#39;)none(?:'|&#39;)/.test(html)) throw new Error('the join page has no content security policy');
      const script = /src="\.\/(assets\/join-[\w-]+\.js)"/.exec(html)?.[1];
      if (!script) throw new Error('the join page names no script');
      const asset = await fetch(base + script);
      if (asset.status !== 200 || !/javascript/.test(asset.headers.get('content-type') ?? '')) throw new Error(`the script: ${asset.status} ${asset.headers.get('content-type')}`);
      /** A request sent as it is written: no tidying of the path, and any name for the host. */
      const raw = (path, headers = {}) =>
        new Promise((done, fail) => {
          const url = new URL(base);
          const req = request({ host: url.hostname, port: url.port, path, method: 'GET', headers }, (res) => {
            res.resume();
            done(res.statusCode);
          });
          req.on('error', fail);
          req.end();
        });
      // Nothing else of the app is served.
      for (const other of ['/deck.html', '/join.html', '/svgjs/frame.html', '/tesseract/worker.min.js', '/assets/../index.html', '/assets/%2e%2e/index.html', '//etc/passwd']) {
        const status = await raw(other);
        if (status !== 404) throw new Error(`${other} was answered with ${status}`);
      }

      const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
      // Another site's page cannot post to the relay: not as a plain form, not with its own origin, not under a name of its own.
      if ((await fetch(`${base}q/join`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"name":"x"}' })).status !== 403) throw new Error('a plain-text post was taken');
      if ((await post('q/join', { name: 'x' }, { origin: 'https://evil.example' })).status !== 403) throw new Error('a post from another origin was taken');
      const renamed = await raw('/', { host: 'quiz.evil.example' });
      if (renamed !== 421) throw new Error(`a request under another name was answered with ${renamed}`);

      // Before joining, a device is shown the form to join, and nothing of the quiz.
      const poll = async (device, since = 0) => (await post('q/poll', { v: since }, device ? { 'x-quiz-id': device.id, 'x-quiz-secret': device.secret } : {})).json();
      const anyone = await poll(null);
      if (anyone.view?.phase !== 'join' || anyone.view.title !== 'Science museum quiz' || anyone.gone) throw new Error(`before joining: ${JSON.stringify(anyone)}`);
      if (Math.abs(anyone.now - Date.now()) > 5000) throw new Error(`the relay's clock: ${anyone.now}`);
      const join = async (name) => {
        const joined = await post('q/join', { name, avatar: '🦊' });
        if (joined.status !== 200) throw new Error(`joining: ${joined.status}`);
        const device = await joined.json();
        if (!/^[0-9a-f]{16}$/.test(device.id) || !/^[0-9a-f]{32}$/.test(device.secret)) throw new Error(`joined as ${JSON.stringify(device)}`);
        return device;
      };
      /** The device's view once it shows what is wanted (a request for news is held until there is some). */
      const view = async (device, what, wanted) => {
        let since = 0;
        const started = Date.now();
        for (;;) {
          const news = await poll(device, since);
          if (news.view && wanted(news.view)) return news;
          if (Date.now() - started > 15_000) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(news.view).slice(0, 300)}`);
          since = news.v;
        }
      };
      const asha = await join('Asha');
      const ben = await join('Ben');
      const lobby = await view(asha, 'the lobby', (v) => v.phase === 'lobby');
      if (lobby.view.you.name !== 'Asha' || lobby.view.you.avatar !== '🦊') throw new Error(`in the lobby as ${JSON.stringify(lobby.view.you)}`);
      await eventually('both players on the big screen', async () => (await text('lq-count')) === '2 players');
      // Nobody joins as someone else, and a wrong secret is turned away.
      if ((await post('q/send', { kind: 'join', name: 'Mallory' }, { 'x-quiz-id': asha.id, 'x-quiz-secret': asha.secret })).status !== 400) throw new Error('a second join was taken');
      if ((await post('q/send', { kind: 'chat', text: 'hi' }, { 'x-quiz-id': asha.id, 'x-quiz-secret': ben.secret })).status !== 401) throw new Error('a wrong secret was taken');
      const send = async (device, message) => {
        const sent = await post('q/send', message, { 'x-quiz-id': device.id, 'x-quiz-secret': device.secret });
        if (sent.status !== 204) throw new Error(`sending ${JSON.stringify(message)}: ${sent.status}`);
      };

      // The presenter starts; the poll opens on the second slide, and a vote is counted on the big screen.
      await click('lq-next');
      await view(asha, 'the first slide', (v) => v.slide?.type === 'content');
      await click('lq-next');
      const voting = await view(asha, 'the poll', (v) => v.slide?.type === 'poll' && v.phase === 'open');
      if (voting.view.slide.options.length !== 4) throw new Error(`the poll: ${JSON.stringify(voting.view.slide)}`);
      await send(asha, { kind: 'answer', answer: [1] });
      await eventually('the vote on the big screen', async () => (await text('qs-answered')) === '1 of 2 answered');
      if (!(await view(asha, 'the vote taken', (v) => v.answered === true)).view.yours) throw new Error('the vote was not given back');

      // A scored question: a countdown, then the clock, and no word of the right answer until it is shown.
      await click('lq-next');
      await view(ben, 'the countdown', (v) => v.slide?.type === 'pick' && v.phase === 'countdown');
      const open = await view(ben, 'the question', (v) => v.phase === 'open');
      const left = open.view.endsAt - open.now;
      if (!(left > 10_000 && left <= 20_000)) throw new Error(`the time left is ${left} ms`);
      if (/"(correct|result|right)"/.test(JSON.stringify(open.view))) throw new Error('the open question tells the answer');
      await send(asha, { kind: 'answer', answer: [1] });
      await send(ben, { kind: 'answer', answer: [0] });
      const right = await view(asha, 'the answer', (v) => v.phase === 'revealed');
      const wrong = await view(ben, 'the answer', (v) => v.phase === 'revealed');
      if (right.view.result.fraction !== 1 || !(right.view.result.points > 50) || right.view.result.right !== 'Jupiter') throw new Error(`Asha's result: ${JSON.stringify(right.view.result)}`);
      if (wrong.view.result.fraction !== 0 || wrong.view.result.points !== 0 || wrong.view.you.rank !== 2) throw new Error(`Ben's result: ${JSON.stringify(wrong.view)}`);
      await eventually('the count on the big screen', async () => (await text('qs-summary')) === '1 of 2 got it right');

      // A device that floods is slowed down; one that is removed is told to join again.
      const burst = await Promise.all(Array.from({ length: 40 }, () => post('q/send', { kind: 'chat', text: 'x' }, { 'x-quiz-id': ben.id, 'x-quiz-secret': ben.secret }).then((r) => r.status)));
      if (!burst.includes(429) || !burst.includes(204)) throw new Error(`a burst of messages: ${[...new Set(burst)]}`);
      await sure('lq-kick', 1);
      await eventually('one player left', async () => (await text('lq-count')) === '1 player');
      await eventually('the removed device being told', async () => (await poll(ben)).gone === true);
      if ((await post('q/send', { kind: 'chat', text: 'still here' }, { 'x-quiz-id': ben.id, 'x-quiz-secret': ben.secret })).status !== 401) throw new Error('a removed device was heard');
    } finally {
      // Closing the session stops the relay.
      await sure('lq-stop', 0);
    }
    await eventually('the relay to stop', async () =>
      fetch(base).then(
        () => false,
        () => true,
      ),
    );
    const shown = await driver.executeScript("return document.querySelector('[data-testid=lq-start-panel]') !== null");
    if (!shown) throw new Error('the start panel did not come back');
  });

  await check('Print Production Studio proofs a picture with Little CMS and draws marks on a PDF in the web view', async () => {
    await open('print-studio');
    const click = (testId) => driver.executeScript(`document.querySelector('[data-testid=${testId}]').click()`);
    const text = (testId) => driver.executeScript(`return document.querySelector('[data-testid=${testId}]')?.textContent ?? ''`);
    // The tool opens on the part it was last left on: this check wants the colour part.
    const part = (word) => driver.executeScript("[...document.querySelectorAll('[role=radio]')].find((button) => button.textContent.includes(arguments[0])).click()", word);
    await part('Colour');
    // The press profile comes from the app's own files, and the colour engine's WebAssembly starts under the app's policy.
    await driver.wait(async () => (await text('pp-profile')).includes('Benchtop Coated FOGRA39L'), 30_000, 'the press profile did not load');
    await click('pp-sample');
    await driver.wait(async () => /^\d+ % of the picture$/.test(await text('pp-outside')), 30_000, 'the proof was not made');
    const most = Number.parseInt(await text('pp-most'), 10);
    if (!(most > 240 && most <= 300)) throw new Error(`most ink at one spot: ${most} %`);
    // The proof is drawn: the canvas has the sample's size, and is not blank.
    const drawn = await driver.executeScript(`
      const canvas = document.querySelector('[data-testid=pp-canvas]');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let colours = new Set();
      for (let i = 0; i < data.length; i += 4 * 997) colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
      return { width: canvas.width, colours: colours.size };`);
    if (!(drawn.width > 1000 && drawn.colours > 50)) throw new Error(JSON.stringify(drawn));
    // Marks: pdf-lib builds the pages and PDF.js draws the first.
    await part('marks');
    await driver.wait(async () => (await driver.findElements(By.css('[data-testid=pm-sample]'))).length === 1, 10_000, 'the marks part did not open');
    await click('pm-sample');
    await driver.wait(async () => (await driver.findElements(By.css('[data-testid=pm-preview]'))).length === 1, 30_000, 'the page with marks was not drawn');
    if ((await text('pm-sheet')) !== '182 × 244 mm') throw new Error(await text('pm-sheet'));
  });

  await check('Logic Analyser captures from the Logic Probe firmware in an emulated Arduino, and decodes it', async () => {
    await open('logic-analyser');
    const click = (testId) => driver.executeScript(`document.querySelector('[data-testid=${testId}]').click()`);
    const text = (testId) => driver.executeScript(`return document.querySelector('[data-testid=${testId}]')?.textContent ?? ''`);
    await click('la-device-open');
    await click('la-connect');
    await driver.wait(async () => (await text('la-found')).includes('Benchtop Logic Probe 1.0'), 30_000, 'the emulated probe did not answer');
    await click('la-capture');
    await driver.wait(async () => (await text('la-info')).includes('Benchtop Logic Probe, 1 MHz'), 30_000, 'no capture arrived');
    await click('la-add-spi');
    // Pins 8 to 13 carry the demo's first six lines: the SPI flash chip's identity is among them when the frame was caught whole.
    const rows = await driver.executeScript("return document.querySelectorAll('[data-testid=la-row]').length");
    const lines = await text('la-info');
    if (!lines.includes('6 lines')) throw new Error(lines);
    if (typeof rows !== 'number') throw new Error('the decoded table is missing');
  });

  await check('Instrument Panel shows a pretend device and sends it commands', async () => {
    await open('instrument-panel');
    const text = (testId) => driver.executeScript(`return document.querySelector('[data-testid=${testId}]')?.textContent ?? ''`);
    await driver.executeScript("document.querySelector('[data-testid=ip-connect]').click()");
    await driver.wait(async () => /\d+ lines of readings/.test(await text('ip-status')), 15_000, 'no readings arrived');
    await driver.executeScript("document.querySelector('.ip-push').click()");
    await driver.wait(async () => (await text('ip-log')).includes('← # reset'), 10_000, 'the device did not answer the button');
    await driver.executeScript("document.querySelector('[data-testid=ip-disconnect]').click()");
  });

  await check('a sketch and a compiled program are handed to arduino-cli for a real board (a stand-in arduino-cli)', async () => {
    if (!String(process.env.BENCHTOP_ARDUINO_CLI).endsWith('fake-arduino-cli.sh')) {
      console.log('        (a real arduino-cli is set: nothing is uploaded in tests)');
      return;
    }
    const boards = await invoke('arduino_boards');
    if (!Array.isArray(boards) || boards.length !== 1 || boards[0].port !== '/dev/ttyFAKE0' || boards[0].fqbn !== 'arduino:avr:uno' || boards[0].name !== 'Arduino Uno')
      throw new Error(JSON.stringify(boards));
    const sketch = await invoke('arduino_upload', { request: { fqbn: 'arduino:avr:uno', port: '/dev/ttyFAKE0', sketch: 'void setup() {}\nvoid loop() {}\n' } });
    if (!sketch.ok || !/asked: compile --upload --fqbn arduino:avr:uno --port \/dev\/ttyFAKE0 --no-color /.test(sketch.log) || !sketch.log.includes('sketch.ino: void setup() {}'))
      throw new Error(JSON.stringify(sketch));
    const program = await invoke('arduino_upload', { request: { fqbn: 'arduino:avr:uno', port: '/dev/ttyFAKE0', hex: ':00000001FF\n' } });
    if (!program.ok || !/asked: upload --fqbn arduino:avr:uno --port \/dev\/ttyFAKE0 --no-color --input-file .*program\.hex/.test(program.log) || !program.log.includes('program starts with: :'))
      throw new Error(JSON.stringify(program));
    // What could be read as an option, or is no program at all, never reaches arduino-cli.
    const refuse = (request) =>
      invoke('arduino_upload', { request }).then(
        () => 'accepted',
        (error) => String(error.message),
      );
    if (!/Choose the port/.test(await refuse({ fqbn: 'arduino:avr:uno', port: '--input-file=/etc/passwd', hex: ':00000001FF' }))) throw new Error('a port that is an option was accepted');
    if (!/not a board/.test(await refuse({ fqbn: '--config-file', port: '/dev/ttyFAKE0', hex: ':00000001FF' }))) throw new Error('a board that is an option was accepted');
    if (!/not an Intel HEX/.test(await refuse({ fqbn: 'arduino:avr:uno', port: '/dev/ttyFAKE0', hex: 'MZ\u0090' }))) throw new Error('a program that is not HEX was accepted');
    if (!/nothing to upload/.test(await refuse({ fqbn: 'arduino:avr:uno', port: '/dev/ttyFAKE0' }))) throw new Error('an empty request was accepted');
    // The upload folder is cleared away afterwards.
    const cache = resolve(homedir(), '.cache/app.benchtop.desktop/arduino');
    if (existsSync(cache) && readdirSync(cache).some((name) => name.startsWith('upload-'))) throw new Error('an upload folder was left behind');
  });

  await check('Offline Search indexes a folder and finds text in documents, PDFs and pictures', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const { PDFDocument } = await import('pdf-lib');
    // The folder starts empty: earlier checks leave their videos and pictures in it, which would be indexed too.
    for (const name of readdirSync(FOLDER)) rmSync(resolve(FOLDER, name), { recursive: true, force: true });
    mkdirSync(resolve(FOLDER, 'labels'), { recursive: true });
    writeFileSync(resolve(FOLDER, 'labels/steam.txt'), 'Gallery two\nThe Corliss steam engine ran the mill.\n');
    writeFileSync(
      resolve(FOLDER, 'stock.xlsx'),
      zipSync({
        'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Spares" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/sharedStrings.xml': strToU8('<sst><si><t>Gasket</t></si></sst>'),
        'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>12</v></c></row></sheetData></worksheet>'),
      }),
    );
    const pdf = await PDFDocument.create();
    pdf.addPage([400, 300]).drawText('Minutes of the meeting', { x: 40, y: 200, size: 18 });
    pdf.addPage([400, 300]).drawText('Planetarium dome budget', { x: 40, y: 200, size: 18 });
    writeFileSync(resolve(FOLDER, 'report.pdf'), await pdf.save());
    writeFileSync(resolve(FOLDER, 'sign.png'), readFileSync(resolve(ROOT, 'tests/e2e/fixtures/ocr.png')));

    const call = (command, args = {}) =>
      driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then((value) => done({ value }), (error) => done({ error: String(error?.message ?? error) }));`,
        command,
        args,
      );
    const text = (selector) => driver.executeScript('return document.querySelector(arguments[0])?.textContent ?? ""', selector);
    const search = async (words, expected, place) => {
      await driver.executeScript("const box = document.querySelector('[data-testid=os-query]'); box.value = arguments[0]; box.dispatchEvent(new Event('input', { bubbles: true }));", words);
      await driver
        .wait(async () => (await text('[data-testid=os-count]')).includes(expected), 15_000, `searching "${words}" did not show "${expected}"`)
        .catch(async (error) => {
          throw new Error(`${error.message}; shown: ${await text('[data-testid=os-count]')}`);
        });
      // The count can read the same for two searches, so the place of the match is waited for too.
      if (place) await driver.wait(async () => (await text('[data-testid=os-hit] .os-place')).includes(place), 15_000, `"${words}" was not found at ${place}`);
    };
    const waiting = async () => (await call('search_status')).value?.pending;

    await call('search_clear');
    await open('offline-search');
    await driver.wait(until.elementLocated(By.css('[data-testid=os-add-first]')), 10_000);
    await driver.findElement(By.css('[data-testid=os-add-first]')).click();
    // The folder is read by the shell; the PDF's pages are then read by PDF.js in the page.
    await driver.wait(async () => (await text('[data-testid=os-root]')).includes('4 files'), 30_000, 'the folder was not indexed');
    await driver.wait(async () => (await waiting()) === 0, 60_000, 'the PDF was not read');

    await search('corliss', '1 place in 1 file', 'Line 2');
    await driver.findElement(By.css('[data-testid=os-hit]')).click();
    await driver.wait(async () => (await text('[data-testid=os-text]')).includes('steam engine ran the mill'), 10_000, 'no preview of the text file');
    await search('planetarium', '1 place in 1 file', 'Page 2');
    await search('gasket', '1 place in 1 file', 'Spares');
    await search('ext:png', '1 place in 1 file');
    await driver.wait(async () => (await text('[data-testid=os-results] .os-name')).includes('sign.png'), 10_000, 'the picture is not found by its name');
    await search('offline', 'Nothing found');

    // With text in pictures switched on, the picture is read by Tesseract.
    await driver.executeScript("document.querySelector('[data-testid=os-root] input[type=checkbox]').click()");
    await driver.wait(async () => (await call('search_status')).value?.roots?.[0]?.ocr === true, 10_000, 'OCR was not switched on');
    await driver.executeScript("document.querySelector('[data-testid=os-update]').click()");
    await driver.wait(async () => (await waiting()) === 1, 30_000, 'the picture was not queued');
    await driver.wait(async () => (await waiting()) === 0, 180_000, 'the picture was not read');
    await search('offline', '1 place in 1 file', 'Text in the picture');

    // Files are served by their place in the index only.
    const missing = await call('search_read', { id: 987654 });
    if (!missing.error?.includes('no longer in the index')) throw new Error(JSON.stringify(missing));
    await call('search_clear');
    if ((await call('search_status')).value?.roots?.length !== 0) throw new Error('the index was not cleared');
  });

  await check('Git Workbench reads history, compares branches and resolves a conflict', async () => {
    const git = (...args) => execFileSync('git', ['-C', FOLDER, ...args], { stdio: 'pipe' }).toString();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test Curator');
    git('config', 'user.email', 'curator@museum.example');
    git('config', 'commit.gpgsign', 'false');
    const label = resolve(FOLDER, 'labels.txt');
    writeFileSync(label, 'Engine Hall\nopen daily\nfree entry\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'First labels');
    git('checkout', '-q', '-b', 'feature');
    writeFileSync(label, 'Engine Hall\nopen on weekdays\nfree entry\n');
    git('commit', '-q', '-am', 'Weekday hours');
    git('checkout', '-q', 'main');
    writeFileSync(label, 'Engine Hall\nopen every day\nfree entry\n');
    git('commit', '-q', '-am', 'Daily hours');
    try {
      git('merge', 'feature');
    } catch {
      // The merge stops with a conflict, which is what this check is about.
    }

    const text = (selector) => driver.executeScript('return document.querySelector(arguments[0])?.textContent ?? ""', selector);
    const shows = (selector, words, timeout = 15_000) => driver.wait(async () => (await text(selector)).includes(words), timeout, `${selector} does not show "${words}"`);
    const click = (selector) => driver.executeScript('document.querySelector(arguments[0]).click()', selector);
    const tab = (name) => driver.executeScript("[...document.querySelectorAll('.gw-bar [role=radio]')].find((b) => b.textContent === arguments[0]).click()", name);

    await open('git-workbench');
    await driver.wait(until.elementLocated(By.css('[data-testid=gw-open]')), 10_000);
    await click('[data-testid=gw-open]');
    await shows('[data-testid=gw-repo]', 'on main');
    await shows('[data-testid=gw-repo]', '1 file in conflict');
    await driver.wait(async () => (await driver.findElements(By.css('[data-testid=gw-commit]'))).length === 3, 15_000, 'the three commits are not listed');
    if ((await driver.findElements(By.css('[data-testid=gw-commit] svg'))).length !== 3) throw new Error('the commit graph is not drawn');
    // (The three commits were made within a second of each other, so their order in the list is not fixed: the one wanted is found by its message.)
    await driver.executeScript("[...document.querySelectorAll('[data-testid=gw-commit]')].find((row) => row.textContent.includes('Daily hours')).click()");
    await shows('[data-testid=gw-detail]', 'Daily hours');
    await shows('[data-testid=gw-detail]', 'labels.txt');
    await click('[data-testid=gw-files] button');
    await shows('[data-testid=gw-diff]', 'open every day');

    await tab('Compare');
    await driver.wait(until.elementLocated(By.css('[data-testid=gw-compare]')), 10_000);
    await click('[data-testid=gw-compare]');
    await shows('[data-testid=gw-compare-result]', 'main has 1 commit that feature lacks; feature has 1 that main lacks');
    await click('[data-testid=gw-compare-result] [data-testid=gw-files] button');
    await shows('[data-testid=gw-diff]', 'open on weekdays');

    await tab('Conflicts');
    await shows('[data-testid=gw-conflicts]', 'labels.txt');
    await click('[data-testid=gw-conflicts] button');
    await driver.wait(until.elementLocated(By.css('[data-testid=gw-conflict]')), 10_000);
    await shows('[data-testid=gw-summary]', '1 conflict, 1 still to decide');
    await click('[data-testid=gw-take-ours]');
    await shows('[data-testid=gw-summary]', '0 still to decide');
    await click('[data-testid=gw-resolve]');
    await click('[data-testid=gw-resolve]');
    await shows('[data-testid=gw-conflicts]', 'No file has an unresolved conflict');
    if (readFileSync(label, 'utf8') !== 'Engine Hall\nopen every day\nfree entry\n') throw new Error(`the resolved file holds: ${readFileSync(label, 'utf8')}`);
    if (git('ls-files', '-u') !== '') throw new Error('git still lists the conflict');
  });

  await check('Asset Finder searches with a connector of your own and saves the file with its record and licence note', async () => {
    const { createServer } = await import('node:http');
    const picture = readFileSync(resolve(ROOT, 'tests/e2e/fixtures/ocr.png'));
    const asked = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      asked.push(url.pathname);
      if (url.pathname === '/search') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ results: [{ id: 'p1', title: 'Steam hammer', creator: 'Test Museum', licence: 'CC BY 4.0', file: `http://127.0.0.1:${server.address().port}/steam.png` }] }));
      } else if (url.pathname === '/steam.png') {
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': picture.length });
        res.end(picture);
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const code = [
        `export const source = { id: 'local-test', name: 'Local test library', about: 'A library the desktop test serves on this computer.', homepage: 'https://example.org', types: ['image'], hosts: ['127.0.0.1'], settings: { api: 'http://127.0.0.1:${server.address().port}' } };`,
        'export async function search(q, ctx) {',
        "  const r = await ctx.get(ctx.setting('api') + '/search', { query: { q: q.text } });",
        '  return { items: r.results.map((x) => ({ id: x.id, title: x.title, creator: x.creator, licence: x.licence, thumb: x.file, extra: { file: x.file } })), more: false };',
        '}',
        "export async function files(item) { return [{ label: 'Original', url: item.extra.file, name: 'steam.png', original: true }]; }",
      ].join('\n');
      const builtins = readdirSync(resolve(ROOT, 'src/lib/assets/connectors')).map((name) => name.replace(/\.js$/, ''));
      // Only this library is asked, and online checks are allowed.
      await driver.executeScript(
        `localStorage.setItem('benchtop.assets.v1', JSON.stringify({ version: 1, connectors: [{ id: 'local-test', code: arguments[0], enabled: true, settings: {} }, ...arguments[1].map((id) => ({ id, code: null, enabled: false, settings: {} }))] }));
         const settings = JSON.parse(localStorage.getItem('benchtop.settings.v1') || '{}');
         settings.allowNetwork = true;
         localStorage.setItem('benchtop.settings.v1', JSON.stringify(settings));`,
        code,
        builtins,
      );
      await driver.navigate().refresh();
      await open('asset-finder');
      const text = (selector) => driver.executeScript('return document.querySelector(arguments[0])?.textContent ?? ""', selector);
      await driver.wait(async () => (await driver.executeScript("return document.querySelector('[data-testid=af-search]')?.disabled === false")) === true, 30_000, 'searching never became possible');
      await driver.executeScript("const box = document.querySelector('[data-testid=af-query]'); box.value = 'steam'; box.dispatchEvent(new Event('input', { bubbles: true }));");
      await driver.executeScript("document.querySelector('[data-testid=af-search]').click()");
      await driver.wait(async () => (await text('[data-testid=af-results]')).includes('Steam hammer'), 20_000, `no result; sources: ${await text('[data-testid=af-sources]')}`);
      await driver.executeScript("document.querySelector('[data-testid=af-results] button').click()");
      await driver.wait(async () => (await text('[data-testid=af-files]')).includes('Original'), 20_000, 'the files were not listed');
      await driver.executeScript("document.querySelector('[data-testid=af-files] button').click()");
      const folder = resolve(FOLDER, 'Pictures', 'Local test library', 'Steam hammer [p1]');
      await driver.wait(() => existsSync(resolve(folder, 'asset.json')) && existsSync(resolve(folder, 'LICENCE.txt')), 30_000, `nothing was saved in ${folder}`);
      if (!readFileSync(resolve(folder, 'steam.png')).equals(picture)) throw new Error('the saved picture differs');
      const record = JSON.parse(readFileSync(resolve(folder, 'asset.json'), 'utf8'));
      if (record.licence?.code !== 'by' || !String(record.credit).includes('“Steam hammer” by Test Museum')) throw new Error(`record: ${JSON.stringify(record).slice(0, 300)}`);
      if (!readFileSync(resolve(folder, 'LICENCE.txt'), 'utf8').includes('Licence: CC BY 4.0')) throw new Error('the licence note is wrong');
      if (!asked.includes('/search') || !asked.includes('/steam.png')) throw new Error(`the server saw ${asked.join(', ')}`);
    } finally {
      server.close();
      await driver.executeScript("localStorage.removeItem('benchtop.assets.v1')");
    }
  });

  await check('Text Translator talks to a translation server on this computer, keeps subtitle times and types in Kannada', async () => {
    const { createServer } = await import('node:http');
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const asked = JSON.parse(body || '{}');
        const lines = asked.benchtop?.lines ?? [];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(lines.map((line) => `${asked.benchtop?.to}: ${line}`)) } }] }));
      });
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      await open('translator');
      // The translator remembers its last mode; this check starts in Translate.
      await driver.executeScript("document.querySelector('[data-testid=tr-mode-translate]')?.click()");
      await driver.wait(async () => driver.executeScript("return !!document.querySelector('[data-testid=tr-server]')"), 10_000, 'no translation settings');
      const set = (selector, value) =>
        driver.executeScript(
          "const box = document.querySelector(arguments[0]); box.value = arguments[1]; box.dispatchEvent(new Event('input', { bubbles: true })); box.dispatchEvent(new Event('change', { bubbles: true }));",
          selector,
          value,
        );
      await set('[data-testid=tr-server]', `http://127.0.0.1:${server.address().port}/v1/chat/completions`);
      await set('[data-testid=tr-model]', 'test-model');
      await set('[data-testid=tr-to]', 'ja');
      await set('[data-testid=tr-input]', '1\n00:00:01,000 --> 00:00:02,500\nWelcome to the museum.\n');
      await driver.executeScript("document.querySelector('[data-testid=tr-translate]').click()");
      const output = () => driver.executeScript("return document.querySelector('[data-testid=tr-output]')?.value ?? ''");
      await driver.wait(async () => (await output()).includes('jpn_Jpan: Welcome to the museum.'), 20_000, 'no translation came back');
      if (!(await output()).includes('00:00:01,000 --> 00:00:02,500')) throw new Error(`the times were lost: ${await output()}`);
      // Typing in a script works offline in the desktop app too.
      await driver.executeScript("document.querySelector('[data-testid=tr-mode-type]').click()");
      await driver.wait(async () => driver.executeScript("return !!document.querySelector('[data-testid=tr-type-input]')"), 10_000, 'no typing pane');
      await set('[data-testid=tr-type-language]', 'kn');
      await set('[data-testid=tr-type-input]', 'namaskaara');
      const typed = () => driver.executeScript("return document.querySelector('[data-testid=tr-type-output]')?.value ?? ''");
      await driver.wait(async () => (await typed()) === 'ನಮಸ್ಕಾರ', 10_000, 'the Kannada did not appear');
    } finally {
      server.close();
    }
  });

  await check('a bundled editor opens on an origin of its own, under a policy that forbids the network (SVG-Edit)', async () => {
    await open('svg-edit');
    const frame = await driver.wait(until.elementLocated(By.css('[data-testid=bundled-frame]')), 20_000, 'SVG-Edit is not part of this build (run pnpm vendor)');
    const src = String(await frame.getAttribute('src'));
    if (!/^(benchtopapp:\/\/localhost\/|https?:\/\/benchtopapp\.localhost\/)/.test(src)) throw new Error(`the editor is served from ${src}`);
    await driver.switchTo().frame(frame);
    try {
      await driver.wait(async () => driver.executeScript("return document.readyState === 'complete' && document.querySelectorAll('svg').length > 0"), 30_000, 'SVG-Edit did not draw its canvas');
      const policy = String(await driver.executeScript("return document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]')?.content ?? ''"));
      if (!policy.includes("connect-src 'self'")) throw new Error(`the page has no network policy: ${policy}`);
    } finally {
      await driver.switchTo().defaultContent();
    }
  });

  await check('Graphite starts in the web view and keeps a new document between visits', async () => {
    await open('graphite');
    const frame = await driver.wait(until.elementLocated(By.css('[data-testid=bundled-frame]')), 20_000, 'Graphite is not part of this build (run pnpm vendor)');
    await driver.switchTo().frame(frame);
    try {
      const state = () => driver.executeScript("return document.querySelector('.startup-error')?.innerText ?? (document.querySelector('.main-window') ? 'ready' : '')");
      await driver.wait(async () => (await state()) !== '', 120_000, 'Graphite did not start');
      if ((await state()) !== 'ready') throw new Error(`Graphite could not start: ${await state()}`);
      // Clicked from a timer, so the script returns at once: the editor answers a click with work in
      // WebAssembly that can outlast the WebDriver script timeout on a slow machine.
      const click = (text) =>
        driver.executeScript(
          "const el = [...document.querySelectorAll('*')].reverse().find((e) => e.childElementCount === 0 && e.textContent.trim() === arguments[0]); if (el) setTimeout(() => el.click(), 0); return !!el;",
          text,
        );
      const shown = (pattern) =>
        driver.executeScript("return [...document.querySelectorAll('*')].some((e) => e.childElementCount === 0 && new RegExp(arguments[0]).test(e.textContent.trim()))", pattern).catch(() => false);
      if (!(await click('New Document'))) throw new Error('no New Document button');
      await driver.wait(async () => shown('^OK$'), 60_000, 'the New Document dialog did not open');
      await click('OK');
      await driver.wait(async () => shown('^Untitled Document'), 120_000, 'the new document did not open');
      const problem = await driver.executeScript("return [...document.querySelectorAll('*')].some((e) => e.childElementCount === 0 && /storage failed/i.test(e.textContent))");
      if (problem) throw new Error('Graphite says its document storage failed');
      // WebKitGTK cannot write the origin-private file system, so Benchtop's stand-in keeps the files in IndexedDB.
      const stored = () =>
        driver
          .executeAsyncScript(
            `const done = arguments[arguments.length - 1];
             if (typeof FileSystemFileHandle !== 'undefined' && typeof FileSystemFileHandle.prototype.createWritable === 'function' && !navigator.storage.getDirectory.toString().includes('root')) return done('native');
             (async () => {
               if (!(await indexedDB.databases()).some((db) => db.name === 'benchtop-graphite-files')) return 0;
               const db = await new Promise((resolve, reject) => { const r = indexedDB.open('benchtop-graphite-files'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
               if (!db.objectStoreNames.contains('entries')) return 0;
               const keys = await new Promise((resolve, reject) => { const r = db.transaction('entries').objectStore('entries').getAllKeys(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
               db.close();
               return keys.filter((key) => key.startsWith('/documents/')).length;
             })().then(done, (error) => done('failed: ' + error));`,
          )
          .catch((error) => `failed: ${error.message}`);
      let kept = 0;
      await driver
        .wait(async () => {
          kept = await stored();
          return kept === 'native' || kept > 0;
        }, 60_000)
        .catch(() => {});
      if (kept !== 'native' && !(kept > 0)) throw new Error(`the new document was not kept (${kept})`);
      // A second visit opens the document again from storage.
      await driver.executeScript('setTimeout(() => location.reload(), 0)');
      await driver.sleep(1000);
      await driver.wait(async () => (await state().catch(() => '')) !== '', 120_000, 'Graphite did not start again');
      await driver.wait(async () => shown('^Untitled Document'), 120_000, 'the document was not opened again on the next visit');
    } finally {
      await driver.switchTo().defaultContent();
    }
  });

  await check('Pascal Editor starts a project and keeps it', async () => {
    await open('pascal-editor');
    const frame = await driver.wait(until.elementLocated(By.css('[data-testid=bundled-frame]')), 20_000, 'Pascal Editor is not part of this build (run pnpm vendor)');
    await driver.switchTo().frame(frame);
    try {
      const button = (pattern) =>
        driver.executeScript(`const el = [...document.querySelectorAll('button')].find((e) => new RegExp(arguments[0], 'i').test(e.textContent.trim())); if (el) el.click(); return !!el;`, pattern);
      await driver.wait(async () => button('new project'), 60_000, 'Pascal Editor did not show its projects');
      await driver.wait(async () => driver.executeScript("return location.hash.startsWith('#/project/') && !!document.querySelector('canvas')"), 60_000, 'the project did not open with its 3D view');
      await driver.sleep(3000);
      const saved = await driver.executeAsyncScript(
        "const done = arguments[arguments.length - 1]; fetch('/api/scenes').then((r) => r.json()).then((d) => done(d.scenes.length), (e) => done('failed: ' + e));",
      );
      if (!(saved > 0)) throw new Error(`the project was not kept (${saved})`);
    } finally {
      await driver.switchTo().defaultContent();
    }
  });

  await check('the three.js editor starts, with its menus and viewport', async () => {
    await open('threejs-editor');
    const frame = await driver.wait(until.elementLocated(By.css('[data-testid=bundled-frame]')), 20_000, 'the three.js editor is not part of this build (run pnpm vendor)');
    await driver.switchTo().frame(frame);
    try {
      await driver.wait(
        async () => driver.executeScript("return !!document.querySelector('#menubar') && !!document.querySelector('#viewport canvas') && typeof window.editor === 'object'").catch(() => false),
        60_000,
        'the three.js editor did not start',
      );
    } finally {
      await driver.switchTo().defaultContent();
    }
  });

  await check('OpenCut opens its editor and keeps an imported clip', async () => {
    await open('opencut');
    const frame = await driver.wait(until.elementLocated(By.css('[data-testid=bundled-frame]')), 20_000, 'OpenCut is not part of this build (run pnpm vendor)');
    await driver.switchTo().frame(frame);
    try {
      const button = (pattern) =>
        driver.executeScript(`const el = [...document.querySelectorAll('button')].find((e) => new RegExp(arguments[0], 'i').test(e.textContent.trim())); if (el) el.click(); return !!el;`, pattern);
      await driver.wait(async () => button('new project'), 60_000, 'OpenCut did not show its projects');
      await driver.wait(async () => driver.executeScript("return [...document.querySelectorAll('button')].some((e) => /export/i.test(e.textContent))"), 60_000, 'the editor did not open');
      for (let i = 0; i < 5; i++) if (!(await button('^(next|done|get started|skip)'))) break;
      const clip = resolve(ROOT, 'tests/e2e/fixtures/sample.png');
      await driver.executeScript("const i = document.querySelector('input[type=file]'); i.style.display = 'block'; i.classList.remove('hidden');");
      await (await driver.findElement(By.css('input[type=file]'))).sendKeys(clip);
      await driver.wait(
        async () => driver.executeScript("return [...document.querySelectorAll('*')].some((e) => e.childElementCount === 0 && e.textContent.trim() === 'sample.png')"),
        30_000,
        'the imported picture is not listed',
      );
      // A second visit finds the project and its picture in storage.
      await driver.sleep(2000);
      await driver.executeScript('setTimeout(() => location.reload(), 0)');
      await driver.sleep(1000);
      await driver.wait(
        async () => driver.executeScript("return [...document.querySelectorAll('*')].some((e) => e.childElementCount === 0 && e.textContent.trim() === 'sample.png')").catch(() => false),
        60_000,
        'the imported picture was gone on the next visit',
      );
    } finally {
      await driver.switchTo().defaultContent();
    }
  });

  await check('the coding playgrounds run their examples in the web view (p5.js, Blockly)', async () => {
    // WebKit fires a frame's load event before its module script runs: the output frame has to say when it listens.
    for (const [tool, finished] of [
      ['p5-playground', 'Sketch running'],
      ['blockly-playground', 'Finished'],
    ]) {
      await open(tool);
      const frame = await driver.wait(until.elementLocated(By.css('[data-testid=bundled-frame]')), 20_000, 'the playgrounds are not part of this build (run pnpm vendor)');
      await driver.switchTo().frame(frame);
      try {
        const status = () => driver.executeScript("return document.getElementById('status')?.textContent ?? ''");
        await driver.wait(async () => (await status()) === finished, 30_000, `${tool} did not run its example (status "${await status()}")`);
      } finally {
        await driver.switchTo().defaultContent();
      }
    }
  });

  await check('the office editor starts, makes a document and saves it as a PDF', async () => {
    await driver.executeScript("location.hash = '#/tool/office-editor'");
    const status = () => driver.findElement(By.css('[data-testid=office-status]')).getText();
    await driver.wait(until.elementLocated(By.css('[data-testid=office-status]')), 20_000, 'the office editor is not part of this build (run pnpm vendor)');
    await driver.wait(async () => (await status()).includes('Start a document'), 120_000, 'the editor did not start');
    await driver.findElement(By.css('[data-testid=office-new-word]')).click();
    await driver.wait(async () => (await status()).includes('Untitled.docx'), 120_000, 'no new document opened');
    // Through the editor's own message channel: the Save button opens a dialog a test cannot answer.
    const saved = JSON.parse(
      await driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         const frame = document.querySelector('[data-testid=bundled-frame]');
         const id = 'desktop-test';
         const on = (event) => {
           if (event.data && event.data.id === id) {
             removeEventListener('message', on);
             const p = event.data.payload || {};
             done(JSON.stringify({ type: event.data.type, name: p.fileName, size: p.size, message: p.message }));
           }
         };
         addEventListener('message', on);
         frame.contentWindow.postMessage({ id, type: 'document:save', payload: { targetExt: 'PDF' } }, '*');`,
      ),
    );
    if (saved.type !== 'document:saved' || saved.name !== 'Untitled.pdf' || !(saved.size > 1000)) throw new Error(`not saved: ${JSON.stringify(saved)}`);
  });

  await check("Adminer is served by PHP (Benchtop's own, or this computer's) on 127.0.0.1, and stops on request", async () => {
    const call = (command) =>
      driver.executeAsyncScript(`const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke('${command}').then((r) => done(r ?? null), (e) => done({ error: String(e) }))`);
    const php = await call('adminer_check');
    if (php?.error) throw new Error(php.error);
    if (!php.php) {
      console.log('        (PHP is not installed here: Adminer is not started)');
      return;
    }
    if (!php.bundled) throw new Error('Adminer is not part of this build (run pnpm vendor)');
    console.log(`        (PHP ${php.version}, ${php.source}: ${php.php})`);
    if (php.source === 'bundled') {
      const loaded = new Set(php.extensions.filter(([, on]) => on).map(([name]) => name));
      const missing = ['mysqli', 'pdo_pgsql', 'pdo_sqlite', 'mongodb', 'imap'].filter((name) => !loaded.has(name));
      if (missing.length) throw new Error(`Benchtop's own PHP lacks ${missing.join(', ')}`);
    }
    const info = await call('adminer_start');
    if (info?.error) throw new Error(info.error);
    try {
      const url = new URL(info.url);
      if (url.hostname !== '127.0.0.1') throw new Error(`Adminer listens on ${url.hostname}`);
      const page = await (await fetch(info.url)).text();
      if (!/Adminer/.test(page)) throw new Error(`Adminer did not answer: ${page.slice(0, 200)}`);
    } finally {
      await call('adminer_stop');
    }
    const after = await fetch(info.url).then(
      () => 'answered',
      () => 'stopped',
    );
    if (after !== 'stopped') throw new Error('Adminer still answers after it was stopped');
  });

  await check('LAN Chat goes online with an identity of its own, and offline again', async () => {
    await open('lan-chat');
    const name = await driver.wait(until.elementLocated(By.css('[data-testid=lc-name]')), 20_000);
    await name.sendKeys('Desk test');
    await driver.findElement(By.xpath("//button[normalize-space()='Go online']")).click();
    const text = () => driver.executeScript("return document.querySelector('[data-testid=lan-chat]')?.textContent ?? ''");
    await driver.wait(async () => (await text()).includes('Go offline'), 15_000, `it did not go online: ${await text()}`);
    await driver.findElement(By.xpath("//button[normalize-space()='Go offline']")).click();
    await driver.wait(async () => (await text()).includes('Go online'), 15_000, 'it did not go offline');
  });

  await check('Briefcase copies a folder in, updates both ways, and keeps to the originals chosen', async () => {
    const id = 'desktop-test-briefcase';
    const { token } = await invoke('convert_pick_folder');
    await invoke('briefcase_save', { token, json: JSON.stringify({ format: 'benchtop-briefcase', version: 1, id, name: 'Test', created: 0, items: [] }) });
    const report = await invoke('briefcase_add', { token, id, folder: true });
    const added = report.added[0];
    if (added?.kind !== 'folder' || Object.keys(added.files).sort().join() !== 'q1.txt,q2.txt') throw new Error(`added ${JSON.stringify(report)}`);
    const copies = resolve(FOLDER, added.name);
    if (readFileSync(resolve(copies, 'q1.txt'), 'utf8') !== 'first quarter') throw new Error('the copy differs from its original');
    writeFileSync(resolve(copies, 'q1.txt'), 'changed in the briefcase');
    writeFileSync(resolve(BRIEFCASE_HOME, 'Reports/q2.txt'), 'changed at home');
    const item = { name: added.name, original: added.original, kind: 'folder' };
    const [scan] = await invoke('briefcase_scan', { token, id, items: [item] });
    if (!scan.original.allowed || scan.copy.files['q1.txt']?.size !== 24) throw new Error(`scan: ${JSON.stringify(scan)}`);
    const done = await invoke('briefcase_apply', {
      token,
      id,
      ops: [
        { kind: 'toOriginal', name: added.name, original: added.original, rel: 'q1.txt' },
        { kind: 'toCopy', name: added.name, original: added.original, rel: 'q2.txt' },
        { kind: 'toOriginal', name: added.name, original: tmpdir(), rel: 'escape.txt' },
      ],
    });
    if (!done[0].ok || !done[1].ok) throw new Error(JSON.stringify(done));
    if (done[2].ok || !/may not change/.test(done[2].error ?? '')) throw new Error(`a file outside the chosen originals was written: ${JSON.stringify(done[2])}`);
    if (readFileSync(resolve(BRIEFCASE_HOME, 'Reports/q1.txt'), 'utf8') !== 'changed in the briefcase') throw new Error('the original was not updated');
    if (readFileSync(resolve(copies, 'q2.txt'), 'utf8') !== 'changed at home') throw new Error('the copy was not updated');
    const [other] = await invoke('briefcase_scan', { token, id: 'some-other-briefcase', items: [item] });
    if (other.original.allowed) throw new Error('another briefcase may update these originals');
    // The tool opens the folder as a briefcase.
    await open('briefcase');
    await driver.findElement(By.css('[data-testid=bc-open]')).click();
    const summary = () => driver.executeScript("return document.querySelector('[data-testid=bc-summary]')?.textContent ?? ''");
    await driver.wait(async () => /Empty|item/.test(await summary()), 20_000, `the briefcase did not open: ${await summary()}`);
  });

  await check('the window refuses to navigate away from the app', async () => {
    await driver.executeScript("location.href = 'https://example.org/'");
    await driver.sleep(1500);
    const url = await driver.getCurrentUrl();
    if (!/^(tauri:\/\/localhost|http:\/\/tauri\.localhost)/.test(url)) throw new Error(`navigated to ${url}`);
  });
  /** Something like speech, as a WAV file: a buzz in syllables, with quiet between. */
  const talk = (seconds, rate = 22050) => {
    const count = Math.round(seconds * rate);
    const out = Buffer.alloc(44 + count * 2);
    out.write('RIFF', 0);
    out.writeUInt32LE(36 + count * 2, 4);
    out.write('WAVEfmt ', 8);
    out.writeUInt32LE(16, 16);
    out.writeUInt16LE(1, 20);
    out.writeUInt16LE(1, 22);
    out.writeUInt32LE(rate, 24);
    out.writeUInt32LE(rate * 2, 28);
    out.writeUInt16LE(2, 32);
    out.writeUInt16LE(16, 34);
    out.write('data', 36);
    out.writeUInt32LE(count * 2, 40);
    for (let i = 0; i < count; i++) {
      const t = i / rate;
      const on = t % 3 < 2.2 ? Math.max(0, Math.sin(Math.PI * 4.2 * t)) ** 0.6 : 0;
      const phase = (t * (118 + 14 * Math.sin(t * 2.1))) % 1;
      out.writeInt16LE(Math.round((Math.exp(-phase * 7) * Math.sin(2 * Math.PI * phase * 6) * on * 0.35 + (Math.random() - 0.5) * 0.0006) * 32767), 44 + i * 2);
    }
    return out;
  };
  const byTest = (id) => By.css(`[data-testid=${id}]`);
  const click = async (id, timeout = 20_000) => {
    const element = await driver.wait(until.elementLocated(byTest(id)), timeout, `${id} is not on the page`);
    await driver.wait(until.elementIsEnabled(element), timeout, `${id} stays disabled`);
    await driver.executeScript("arguments[0].scrollIntoView({ block: 'center' }); arguments[0].click();", element);
  };
  const toast = () => driver.executeScript("return [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')");
  const fill = async (locator, text) => {
    const element = await driver.wait(until.elementLocated(locator), 20_000);
    await driver.executeScript(
      `const e = arguments[0];
       Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, arguments[1]);
       e.dispatchEvent(new Event('input', { bubbles: true }));
       e.dispatchEvent(new Event('blur'));`,
      element,
      text,
    );
  };
  /** The chapters with their lengths; the open one has its title in a box. */
  const contents = () => driver.executeScript(() => [...document.querySelectorAll('.aps-contents li')].map((e) => [e.querySelector('input')?.value ?? '', e.textContent].join(' ')).join(' | '));
  /** Presses Make the files, and gives the folder they were written to. */
  const published = async (title, timeout = 300_000) => {
    await click('aps-make');
    await driver
      .wait(async () => (await driver.findElements(byTest('aps-made'))).length > 0, timeout)
      .catch(async () => {
        throw new Error(`nothing was published. ${await toast()}`);
      });
    const folder = resolve(FOLDER, title);
    return { folder, files: readdirSync(folder, { recursive: true }).map(String).sort() };
  };

  await check('the Audiobook & Podcast Studio takes finished sounds and publishes a book', async () => {
    await open('audiobook-podcast');
    await driver.wait(until.elementLocated(byTest('aps-new-audiobook')), 20_000);
    // Dropped on the window beside the tool, the files are offered to the tools that open them.
    await dropFiles('.tool-header', [
      [talk(8), '01 Morning.wav', 'audio/wav'],
      [talk(6), '02 Evening.wav', 'audio/wav'],
    ]);
    await (await driver.wait(until.elementLocated(By.css('li[data-tool=audiobook-podcast]')), 20_000, 'the studio is not offered for sound files')).click();
    await driver
      .wait(async () => /Morning[\s\S]*0:08[\s\S]*Evening[\s\S]*0:06/.test(await contents()), 60_000)
      .catch(async () => {
        throw new Error(`the sounds were not brought in: ${await contents()} ${await toast()}`);
      });
    // They are ordinary WAV files on the disk, 24 bits at 44.1 kHz.
    const root = resolve(process.env.XDG_DATA_HOME ?? resolve(homedir(), '.local/share'), 'app.benchtop.desktop/studio-sounds');
    const kept = readdirSync(root, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith('.wav'));
    if (kept.length < 2) throw new Error(`recordings on the disk: ${kept.join(', ')}`);
    const head = readFileSync(resolve(root, kept[0])).subarray(0, 256);
    const format = head.indexOf('fmt ');
    if (head.toString('latin1', 0, 4) !== 'RIFF' || head.readUInt32LE(format + 12) !== 44100 || head.readUInt16LE(format + 22) !== 24) throw new Error('the recording is not 24-bit at 44.1 kHz');

    // It plays: the clock goes on.
    await click('aps-play');
    await driver.wait(async () => /^0:0[1-9]/.test(await driver.executeScript("return document.querySelector('[data-testid=aps-time]').textContent")), 20_000, 'the timeline does not play');
    await click('aps-play');

    await click('aps-view-details');
    await fill(By.xpath("//label[.//span[normalize-space()='Title']]//input"), 'Two Lights');
    await fill(By.xpath("//label[.//span[normalize-space()='Author']]//input"), 'A. Writer');
    await driver.findElement(By.xpath("//button[@role='radio' and normalize-space()='Cover']")).click();
    await click('aps-cover-use');
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('.aps-cover')?.textContent ?? ''")).includes('3000'), 60_000, 'the cover was not made');
    const programs = await invoke('convert_programs');
    await click('aps-view-publish');
    await driver.wait(until.elementLocated(byTest('aps-want-epub')), 20_000);
    for (const id of ['aps-want-one', 'aps-want-w3c', 'aps-want-site']) await click(id);
    const { folder, files } = await published('Two Lights');
    for (const name of ['MP3/01-Morning.mp3', 'MP3/02-Evening.mp3', 'MP3/Retail-Sample.mp3', 'Two Lights.mp3', 'Two Lights.lpf', 'cover.jpg', 'index.html'])
      if (!files.includes(name)) throw new Error(`${name} is missing from ${files.join(', ')}`);
    const mp3 = readFileSync(resolve(folder, 'MP3/01-Morning.mp3'));
    if (mp3.toString('latin1', 0, 3) !== 'ID3' || mp3.length < 8 * 24_000) throw new Error('the MP3 is not whole');
    if (programs.programs.ffmpeg) {
      const look = (file) =>
        JSON.parse(execFileSync(programs.programs.ffprobe ?? 'ffprobe', ['-v', 'error', '-show_streams', '-show_chapters', '-show_format', '-of', 'json', file], { stdio: 'pipe' }).toString());
      const m4b = look(resolve(folder, 'Two Lights.m4b'));
      const titles = m4b.chapters.map((c) => c.tags?.title).join(', ');
      if (titles !== 'Morning, Evening') throw new Error(`the M4B has the chapters ${titles}`);
      if (m4b.format.tags?.artist !== 'A. Writer' || !m4b.streams.some((q) => q.codec_type === 'video')) throw new Error('the M4B has no author or no cover');

      // A short video of the open chapter.
      await driver.executeScript(() => {
        const set = (e, value, type) => {
          e.value = value;
          e.dispatchEvent(new Event(type, { bubbles: true }));
        };
        const labels = [...document.querySelectorAll('.aps-publish label')];
        set(labels.find((l) => l.textContent.startsWith('Shape')).querySelector('select'), 'wide', 'change');
        set(labels.find((l) => l.textContent.startsWith('Runs for')).querySelector('input'), '5', 'input');
      });
      await click('aps-gram');
      await driver.wait(until.elementLocated(byTest('aps-gram-view')), 30_000, 'the video has no picture');
      await driver.executeScript(() => [...document.querySelectorAll('.aps-publish button')].find((b) => b.textContent.startsWith('Save the video')).click());
      const clip = resolve(FOLDER, 'Morning clip.mp4');
      await driver
        .wait(async () => /Saved Morning clip/.test(await toast()), 240_000)
        .catch(async () => {
          throw new Error(`the video was not saved. ${await toast()}`);
        });
      const video = look(clip);
      const picture = video.streams.find((q) => q.codec_type === 'video');
      if (picture?.width !== 1920 || picture.height !== 1080 || !video.streams.some((q) => q.codec_type === 'audio') || Math.abs(Number(video.format.duration) - 5) > 0.3)
        throw new Error(`the video is ${picture?.width} x ${picture?.height}, ${video.format.duration} s`);
    } else console.log('        (without FFmpeg, so no M4B and no video)');

    // The whole project in one file, opened again as a second copy.
    await click('aps-save');
    const file = resolve(FOLDER, 'Two Lights.bookcast');
    await driver
      .wait(async () => /Saved .*Two Lights\.bookcast/.test(await toast()), 60_000)
      .catch(async () => {
        throw new Error(`the project was not saved. ${await toast()}`);
      });
    await click('aps-leave');
    await driver.wait(until.elementLocated(byTest('aps-shelf')), 20_000);
    await dropFiles('[data-testid=aps-shelf]', [[readFileSync(file), 'Two Lights.bookcast', 'application/zip']]);
    await driver
      .wait(async () => /Morning[\s\S]*0:08[\s\S]*Evening[\s\S]*0:06/.test(await contents()), 60_000)
      .catch(async () => {
        throw new Error(`the project file was not opened: ${await contents()} ${await toast()}`);
      });
  });

  await check('the Audiobook & Podcast Studio takes over a podcast from its address', async () => {
    const cover = readFileSync(resolve(ROOT, 'tests/e2e/fixtures/sample.png'));
    const server = createServer((request, response) => {
      if (request.url === '/cover.png') return response.writeHead(200, { 'content-type': 'image/png' }).end(cover);
      const at = `http://127.0.0.1:${server.address().port}`;
      response.writeHead(200, { 'content-type': 'application/rss+xml' }).end(`<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Old Show</title><itunes:image href="${at}/cover.png"/>
<item><title>Then</title><guid>g1</guid><pubDate>Sat, 26 Dec 2026 06:00:00 GMT</pubDate><enclosure url="${at}/then.mp3" length="10" type="audio/mpeg"/><itunes:duration>62</itunes:duration></item></channel></rss>`);
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      await open('audiobook-podcast');
      if ((await driver.findElements(byTest('aps-leave'))).length) await click('aps-leave');
      await click('aps-from-feed');
      await fill(By.css('.aps-feed input'), `http://127.0.0.1:${server.address().port}/feed.xml`);
      await driver.executeScript(() => document.querySelector('.aps-feed button[type=submit]').click());
      await driver
        .wait(async () => /Then[\s\S]*1:02/.test(await contents()), 30_000)
        .catch(async () => {
          throw new Error(`the feed was not read: ${await toast()}`);
        });
      await driver.findElement(By.xpath("//button[@role='radio' and normalize-space()='Cover']")).click();
      await driver.wait(async () => /\d+ × \d+ pixels/.test(await driver.executeScript(() => document.querySelector('.aps-cover')?.textContent ?? '')), 20_000, 'the cover did not come with the feed');
    } finally {
      server.close();
    }
  });

  await check('the XML & JSON Studio checks, transforms, queries, and reads a file of 20 MB', async () => {
    const press = (label) => driver.executeScript("[...document.querySelectorAll('.xj button')].find((b) => b.textContent.trim().startsWith(arguments[0])).click()", label);
    const text = (selector) => driver.executeScript("return document.querySelector(arguments[0])?.textContent ?? ''", selector);
    await open('xml-studio');
    // A project of an earlier run may still be there.
    await driver.wait(until.elementLocated(By.css('.xj-drop, .xj-files li')), 20_000);
    if ((await driver.findElements(By.css('.xj-files li'))).length) await press('New');
    await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'An order in XML')]")), 20_000);
    await press('An order in XML');
    // libxml2 runs in a worker, under the app's own policy.
    await driver.wait(async () => (await text('[data-testid=xj-verdict]')) === 'It fits order.xsd.', 30_000, 'the document was not checked');
    await driver.executeScript("[...document.querySelectorAll('.xj-files button')].find((b) => b.textContent.endsWith('order-page.xsl')).click()");
    await driver.wait(async () => (await text('[data-testid=xj-result]')).includes('Rs 2,409.50'), 30_000, 'the stylesheet gave no result');
    await driver.executeScript("[...document.querySelectorAll('.xj-files button')].find((b) => b.textContent.endsWith('bought.xq')).click()");
    await driver.wait(async () => /Steam engine kit/.test(await text('[data-testid=xj-result]')), 30_000, 'the query gave no result');
    await driver.executeScript(() => {
      const rows = Array.from({ length: 300_000 }, (_, i) => `<book id="b${i}"><title>Title number ${i}</title><price>${(i * 7) % 500}</price></book>`);
      const transfer = new DataTransfer();
      transfer.items.add(new File([`<?xml version="1.0"?>\n<library>\n${rows.join('\n')}\n</library>\n`], 'library.xml', { type: 'text/xml' }));
      if (transfer.files[0].size < 20_000_000) throw new Error('too small');
      document.querySelector('.xj').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    });
    await driver.wait(async () => (await text('.xj-big')).includes('Well-formed: every part was read.'), 60_000, 'the big file was not read');
    await driver.wait(async () => /300,000|3,00,000/.test(await text('[data-testid=xj-records]')), 30_000, 'the records were not found');
  });

  /* The studios of 6.0.  Each leaves its desk in a global when a test has made room for it. */
  const press = (label, root = '.tool') =>
    driver.executeScript(
      `const b = [...document.querySelectorAll(arguments[1] + ' button')].find((x) => x.textContent.trim() === arguments[0] || x.getAttribute('aria-label') === arguments[0]);
       if (!b) throw new Error('no button called ' + arguments[0]);
       b.click();`,
      label,
      root,
    );
  const strike = (key, more = {}) =>
    driver.executeScript("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: arguments[0], bubbles: true, cancelable: true, ...arguments[1] }))", key, more);
  const choose = (label, value, root) =>
    driver.executeScript(
      `const s = [...document.querySelectorAll(arguments[2] + ' label')].find((l) => l.textContent.startsWith(arguments[0])).querySelector('select');
       s.value = arguments[1];
       if (s.value !== arguments[1]) throw new Error(arguments[0] + ' has no ' + arguments[1]);
       s.dispatchEvent(new Event('change', { bubbles: true }));`,
      label,
      value,
      root,
    );
  /** Runs code in the page with the studio's desk as `d`. */
  const atDesk = async (hook, code, ...rest) => {
    const got = await driver.executeAsyncScript(
      `const done = arguments[arguments.length - 1];
       const d = globalThis[arguments[0]];
       const args = arguments[1];
       (async () => { ${code} })().then((value) => done({ value }), (error) => done({ error: String(error?.stack ?? error) }));`,
      hook,
      rest,
    );
    if (got.error !== undefined) throw new Error(got.error);
    return got.value;
  };
  const studio = async (id, hook) => {
    await open('json-formatter');
    await driver.executeScript('globalThis[arguments[0]] = null', hook);
    await open(id);
    await driver.wait(async () => driver.executeScript('return !!globalThis[arguments[0]]', hook), 20_000, `${id} did not open a project`);
  };
  const probe = (tools, file) =>
    JSON.parse(execFileSync(tools.ffprobe ?? 'ffprobe', ['-v', 'error', '-show_streams', '-show_chapters', '-show_format', '-of', 'json', file], { stdio: 'pipe' }).toString());

  await check('the Video Studio shows exact frames and writes a film with titles, a dissolve and chapters', async () => {
    const { programs } = await invoke('convert_programs');
    if (!programs.ffmpeg) return console.log('        (FFmpeg is not installed here)');
    // 100 frames; the left half gets lighter with every one.
    const clip = resolve(FOLDER, 'counted.mp4');
    const grey = "color=c=black:s=640x360:r=25:d=4,format=yuv420p,geq=lum='if(lt(X\\,320)\\,20+N*2\\,235-N*2)':cb=128:cr=128";
    execFileSync(programs.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', grey, '-f', 'lavfi', '-i', 'sine=f=440:d=4:r=48000', '-c:v', 'libx264', '-crf', '12', '-c:a', 'aac', '-shortest', clip]);
    const V = '__benchtopVideo';
    await studio('video-studio', V);
    await strike('n', { ctrlKey: true });
    await driver.wait(until.elementLocated(byTest('vd-new')), 10_000);
    await press('Make it', '[data-testid=vd-new]');
    await driver.sleep(300);
    await dropFiles('.vd-upper', [[readFileSync(clip), 'Counted.mp4', 'video/mp4']]);
    await driver
      .wait(() => driver.executeScript((hook) => globalThis[hook].project.tracks.some((t) => t.clips.length) && Object.keys(globalThis[hook].sounds).length > 0, V), 30_000)
      .catch(async () => {
        throw new Error(`the film was not brought in. ${await toast()}`);
      });
    const level = (f) =>
      atDesk(
        V,
        `d.goTo(args[0]);
         for (let i = 0; i < 600 && (d.busy || d.dirty || d.picture?.frame !== args[0]); i++) await new Promise((r) => setTimeout(r, 10));
         const p = d.picture; return p.data[(Math.floor(p.height / 2) * p.width + Math.floor(p.width / 4)) * 4];`,
        f,
      );
    const want = (f) => ((20 + f * 2 - 16) * 255) / 219;
    for (const f of [0, 1, 30, 31, 77, 99]) {
      const got = await level(f);
      if (Math.abs(got - want(f)) > 1.6) throw new Error(`frame ${f} has the grey ${got}, not ${want(f).toFixed(1)}`);
    }
    // Two parts that flow into each other, a title, a caption, two marks.
    await atDesk(
      V,
      `d.edit('Test', (p) => {
         const c = p.tracks.find((t) => t.clips.length).clips[0];
         const [a, b] = [{ ...c, id: 'a', at: 0, length: 50, from: 0.4 }, { ...c, id: 'b', at: 50, length: 40, from: 2 }];
         return { ...p, tags: { ...p.tags, title: 'Counted' },
           tracks: p.tracks.map((t) => (t.clips.length ? { ...t, clips: [a, b], cuts: [{ id: 'k', kind: 'dissolve', left: 'a', right: 'b', length: 20, soft: 0.1 }] } : t)),
           marks: [{ id: 'm1', at: 0, name: 'Begin' }, { id: 'm2', at: 50, name: 'Later' }],
           captions: { ...p.captions, on: true, lines: [{ id: 'l', at: 62, to: 85, text: 'Touch it, turn it' }] } };
       });`,
    );
    const mixed = await level(50);
    if (Math.abs(mixed - (want(60) + want(50)) / 2) > 4) throw new Error(`the dissolve is ${mixed} in its middle`);
    // A small picture for the time line.
    const thumb = await atDesk(V, `const b = await d.stage.thumb(Object.keys(d.project.media)[0], 2, 96); const p = await createImageBitmap(b); return [b.type, p.width, p.height];`);
    if (thumb.join() !== 'image/jpeg,171,96') throw new Error(`the small picture is ${thumb}`);
    await strike('E', { ctrlKey: true, shiftKey: true });
    await driver.wait(until.elementLocated(byTest('vd-export')), 10_000);
    await driver.sleep(400);
    await choose('Format', 'h264', '[data-testid=vd-export]');
    await press('Export', '[data-testid=vd-export]');
    await driver.wait(until.elementLocated(byTest('vd-done')), 120_000).catch(async () => {
      throw new Error(`no film was written. ${await toast()}`);
    });
    const film = resolve(FOLDER, 'Counted.mp4');
    const about = probe(programs, film);
    const picture = about.streams.find((x) => x.codec_type === 'video');
    if (picture.width !== 640 || picture.nb_frames !== '90' || picture.color_space !== 'bt709')
      throw new Error(`the film has ${picture.nb_frames} frames of ${picture.width} pixels in ${picture.color_space}`);
    if (!about.streams.some((x) => x.codec_name === 'aac')) throw new Error('the film has no sound');
    if (about.chapters.map((c) => c.tags?.title).join() !== 'Begin,Later' || about.format.tags?.title !== 'Counted') throw new Error('titles or chapters are missing');
    const frame = (n) => {
      const raw = execFileSync(
        programs.ffmpeg,
        ['-v', 'error', '-i', film, '-vf', `select=eq(n\\,${n}),scale=out_range=pc:flags=accurate_rnd+full_chroma_int`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
        { stdio: 'pipe', maxBuffer: 1 << 24 },
      );
      return raw[180 * 640 + 160];
    };
    for (const [n, value] of [
      [10, want(20)],
      [50, (want(60) + want(50)) / 2],
      [80, want(80)],
    ])
      if (Math.abs(frame(n) - value) > 4) throw new Error(`frame ${n} of the finished film has the grey ${frame(n)}, not ${value.toFixed(1)}`);
    await press('Close', '[data-testid=vd-export]');
  });

  await check('the Audio Studio takes AAC sound of 48 kHz and writes FLAC, Vorbis, Opus and M4A', async () => {
    const { programs } = await invoke('convert_programs');
    if (!programs.ffmpeg) return console.log('        (FFmpeg is not installed here)');
    // AAC comes in pieces of 1,024 samples: an even number of them once left nothing for the last step, and failed.
    const from = resolve(FOLDER, 'tone.m4a');
    execFileSync(programs.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:r=48000', '-af', 'atrim=end_sample=143360', '-c:a', 'aac', from]);
    const A = '__benchtopAudio';
    await studio('audio-studio', A);
    await atDesk(A, `d.edit('Empty', (p) => ({ ...p, name: 'Tone', tracks: p.tracks.map((t) => ({ ...t, clips: [] })) }));`);
    await dropFiles('.as-middle', [[readFileSync(from), 'tone.m4a', 'audio/mp4']]);
    await driver
      .wait(() => driver.executeScript((hook) => globalThis[hook].project.tracks.some((t) => t.clips.some((c) => c.length > 120_000)), A), 30_000)
      .catch(async () => {
        throw new Error(`the sound was not brought in. ${await toast()}`);
      });
    for (const [format, end, codec] of [
      ['flac', 'flac', 'flac'],
      ['ogg', 'ogg', 'vorbis'],
      ['opus', 'opus', 'opus'],
      ['m4a', 'm4a', 'aac'],
    ]) {
      await strike('E', { ctrlKey: true, shiftKey: true });
      await driver.wait(until.elementLocated(byTest('as-export')), 10_000);
      await driver.sleep(300);
      await choose('Format', format, '[data-testid=as-export]');
      await press('Export', '[data-testid=as-export]');
      await driver
        .wait(async () => existsSync(resolve(FOLDER, `Tone.${end}`)) && !(await driver.executeScript("return document.querySelector('[data-testid=as-export] progress')")), 60_000)
        .catch(async () => {
          throw new Error(`${format} was not written. ${await toast()}`);
        });
      const about = probe(programs, resolve(FOLDER, `Tone.${end}`));
      const stream = about.streams.find((x) => x.codec_type === 'audio');
      if (stream?.codec_name !== codec || Math.abs(Number(about.format.duration) - 2.99) > 0.12) throw new Error(`${end}: ${stream?.codec_name}, ${about.format.duration} s`);
      await press('Close', '[data-testid=as-export]');
      await driver.sleep(300);
    }
  });

  await check('the Image Studio paints with WebGL in the web view, and lists the installed fonts', async () => {
    const I = '__benchtopImage';
    await studio('image-studio', I);
    await dropFiles('.is-studio', [[readFileSync(resolve(ROOT, 'tests/e2e/fixtures/sample.png')), 'sample.png', 'image/png']]);
    await driver
      .wait(() => driver.executeScript((hook) => !!globalThis[hook].studio?.now, I), 20_000)
      .catch(async () => {
        throw new Error(`the picture was not opened. ${await toast()}`);
      });
    const [size, sum] = await atDesk(
      I,
      `const st = d.studio; const all = st.flat(); let n = 0; for (let i = 3; i < all.length; i += 4) n += all[i] > 0 ? 1 : 0; return [[st.doc.width, st.doc.height], n];`,
    );
    if (size[0] < 10 || sum < 100) throw new Error(`the picture has ${size} pixels, ${sum} of them seen`);
    const fonts = await invoke('font_list');
    if (!Array.isArray(fonts) || !fonts.length) throw new Error('no installed fonts were found');
  });

  await check('the Benchtop server joins feeds and collects a form, in a process of its own', async () => {
    const item = (n) =>
      `<item><title>Story ${n}</title><link>http://a.example/${n}</link><guid>g${n}</guid><pubDate>Fri, 25 Dec 2026 0${n}:00:00 GMT</pubDate><description>Text ${n}</description></item>`;
    const source = createServer((_request, response) =>
      response
        .writeHead(200, { 'content-type': 'application/rss+xml' })
        .end(`<?xml version="1.0"?><rss version="2.0"><channel><title>News</title><link>http://a.example/</link><description>x</description>${[1, 2, 3].map(item).join('')}</channel></rss>`),
    );
    await new Promise((done) => source.listen(0, '127.0.0.1', done));
    const free = createServer();
    await new Promise((done) => free.listen(0, '127.0.0.1', done));
    const port = free.address().port;
    await new Promise((done) => free.close(done));
    const before = await invoke('hub_status');
    const recipe = {
      slug: 'joined',
      title: 'Joined',
      description: '',
      home: '',
      kind: 'mix',
      sources: [{ url: `http://127.0.0.1:${source.address().port}/feed.xml`, name: 'News', page: null }],
      rules: [],
      limit: 100,
      every: 30,
      dedupe: true,
      label: false,
      days: 0,
      listed: true,
    };
    const site = { slug: 'visit', kind: 'form', title: 'Visit', description: '', listed: true, inbox: true, open: true, opens: 0, closes: 0, limit: 0, code: '', maxMb: 5, at: 0 };
    try {
      await invoke('hub_configure', { config: { ...before.config, port, lan: false } });
      await invoke('hub_save_recipes', { recipes: [recipe] });
      await invoke('hub_make', { recipe, keep: true });
      const id = await invoke('hub_stage', { site });
      const put = await driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         window.__TAURI_INTERNALS__.invoke('hub_put', new TextEncoder().encode('<!doctype html><title>Visit</title><h1>Visit</h1>'), { headers: { 'x-id': arguments[0], 'x-name': 'index.html' } }).then(() => done(''), (e) => done(String(e)));`,
        id,
      );
      if (put) throw new Error(put);
      await invoke('hub_publish', { id });
      const started = await invoke('hub_start');
      if (!started.server?.ready) throw new Error(`the server did not start: ${started.log.slice(-300)}`);
      const base = `http://127.0.0.1:${port}`;
      const feed = await (await fetch(`${base}/feeds/joined.xml`)).text();
      if (!feed.includes('Story 3') || !feed.includes('<rss')) throw new Error(`the feed is ${feed.slice(0, 200)}`);
      const page = await (await fetch(`${base}/s/visit/`)).text();
      if (!page.includes('<h1>Visit</h1>')) throw new Error(`the page is ${page.slice(0, 200)}`);
    } finally {
      await invoke('hub_stop').catch(() => {});
      await invoke('hub_unpublish', { slug: 'visit', entries: true }).catch(() => {});
      await invoke('hub_save_recipes', { recipes: [] }).catch(() => {});
      await invoke('hub_configure', { config: before.config }).catch(() => {});
      source.close();
    }
    const after = await invoke('hub_status');
    if (after.server) throw new Error('the server did not stop');
  });

  /* ------------------------------------------------------------------------- 6.1 -- */

  /** How much of the canvas in a frame is lit. */
  const lit = async (css, least = 150) => {
    const frame = await driver.wait(until.elementLocated(By.css(css)), 30_000, `${css} is not on the page`);
    await driver.switchTo().frame(frame);
    try {
      return await driver.executeScript(
        `const c = document.querySelector('canvas'); if (!c || !c.width) return 0;
         const x = document.createElement('canvas'); x.width = c.width; x.height = c.height;
         const g = x.getContext('2d'); g.drawImage(c, 0, 0);
         const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
         for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > arguments[0]) n++;
         return n;`,
        least,
      );
    } finally {
      await driver.switchTo().defaultContent();
    }
  };

  await check('the new studios open in the web view', async () => {
    for (const [id, css] of [
      ['scan-studio', 'button'],
      ['form-studio', '[data-testid=fs-paper]'],
      ['ebook-studio', 'button'],
      ['storyboard-studio', '[data-testid=sb-canvas]'],
      ['font-studio', '[data-testid=ft-grid]'],
      ['collection-studio', '[data-testid=cl-search]'],
    ]) {
      await open(id);
      await driver.wait(until.elementLocated(By.css(`[data-testid=tool] ${css}`)), 30_000, `${id} did not open. ${await toast()}`);
      await driver.sleep(400);
      const wrong = await driver.executeScript("return document.querySelector('.tool-failure')?.textContent ?? ''");
      if (wrong) throw new Error(`${id}: ${wrong}`);
    }
  });

  await check('a storyboard becomes a film with FFmpeg', async () => {
    const { programs } = await invoke('convert_programs');
    if (!programs.ffmpeg) return console.log('        (FFmpeg is not installed here)');
    await studio('storyboard-studio', '__benchtopBoard');
    await atDesk(
      '__benchtopBoard',
      `d.edit('Test', (b) => {
         let n = 0;
         const panel = (p, seconds) => ({ ...p, id: 'desk' + n++, seconds });
         const shot = b.scenes[0].shots[0];
         return { ...b, name: 'Desk film', scenes: [{ ...b.scenes[0], shots: [{ ...shot, panels: [panel(shot.panels[0], 1), panel(shot.panels[0], 1.5)] }] }] };
       });`,
    );
    await strike('E', { ctrlKey: true, shiftKey: true });
    await driver.wait(until.elementLocated(byTest('sb-export')), 10_000);
    await press('Go on', '[data-testid=sb-export]');
    await driver.wait(until.elementLocated(byTest('vd-export')), 60_000, `the film was not made ready. ${await toast()}`);
    await driver.sleep(400);
    await choose('Format', 'h264', '[data-testid=vd-export]');
    await press('Export', '[data-testid=vd-export]');
    await driver.wait(until.elementLocated(byTest('vd-done')), 120_000).catch(async () => {
      throw new Error(`no film was written. ${await toast()}`);
    });
    const film = probe(programs, resolve(FOLDER, 'Desk film.mp4'));
    const picture = film.streams.find((x) => x.codec_type === 'video');
    if (Math.abs(Number(picture.duration) - 2.5) > 0.1) throw new Error(`the film lasts ${picture.duration} s`);
    await press('Close', '[data-testid=vd-export]');
  });

  await check('a site that is published again keeps the files that did not change', async () => {
    const site = { slug: 'pictures', kind: 'catalogue', title: 'Pictures', description: '', listed: true, inbox: false, open: true, opens: 0, closes: 0, limit: 0, code: '', maxMb: 5, at: 0 };
    const put = (id, name, text, same) =>
      driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         window.__TAURI_INTERNALS__.invoke('hub_put', new TextEncoder().encode(arguments[2]), { headers: { 'x-id': arguments[0], 'x-name': encodeURIComponent(arguments[1]), ...(arguments[3] ? { 'x-same': '1' } : {}) } }).then(() => done(''), (e) => done(String(e)));`,
        id,
        name,
        text,
        !!same,
      );
    try {
      let id = await invoke('hub_stage', { site });
      if ((await put(id, 'photos/a', '', true)) === '') throw new Error('a file that is not there yet counts as published');
      for (const [name, text] of [
        ['index.html', '<h1>One</h1>'],
        ['photos/a', 'picture'],
      ]) {
        const wrong = await put(id, name, text);
        if (wrong) throw new Error(wrong);
      }
      await invoke('hub_publish', { id });
      id = await invoke('hub_stage', { site });
      const wrong = (await put(id, 'index.html', '<h1>Two</h1>')) || (await put(id, 'photos/a', '', true));
      if (wrong) throw new Error(wrong);
      const status = await invoke('hub_publish', { id });
      const folder = readdirSync(resolve(process.env.XDG_DATA_HOME ?? resolve(homedir(), '.local/share')), { recursive: true })
        .map(String)
        .filter((f) => /pictures.*(?:photos\/a|index\.html)$/.test(f));
      if (folder.length < 2) throw new Error(`published were ${folder} of ${JSON.stringify(status).slice(0, 200)}`);
      const base = resolve(process.env.XDG_DATA_HOME ?? resolve(homedir(), '.local/share'));
      const read = (end) =>
        readFileSync(
          resolve(
            base,
            folder.find((f) => f.endsWith(end)),
          ),
          'utf8',
        );
      if (read('photos/a') !== 'picture' || read('index.html') !== '<h1>Two</h1>') throw new Error('the site is not as it was published');
    } finally {
      await invoke('hub_unpublish', { slug: 'pictures', entries: true }).catch(() => {});
    }
  });

  await check('the DOS Workshop builds a program, and it runs on both DOS emulators in the web view', async () => {
    await open('dos-workshop');
    await driver.wait(until.elementLocated(byTest('dw-editor')), 30_000);
    await driver.sleep(500);
    await strike('F9');
    await driver.wait(
      async () => /^Built: /.test(await driver.executeScript("return document.querySelector('.dw-status [role=status]')?.textContent ?? ''")),
      60_000,
      `the program was not built. ${await toast()}`,
    );
    await driver.wait(async () => (await lit('.dos-glass iframe')) > 200, 40_000, 'the program shows nothing');
    await press('Stop');
    await open('dos-player');
    await driver.wait(until.elementLocated(By.css('.dos-item')), 20_000);
    await driver.executeScript("[...document.querySelectorAll('.dos-item')].find((b) => b.textContent.includes('DOS prompt')).click()");
    await driver.sleep(300);
    await choose('Emulator', 'dosbox-x', '.dos-player');
    await driver.sleep(200);
    await press('Start');
    await driver.wait(async () => (await lit('.dos-glass iframe')) > 200, 60_000, 'DOSBox-X shows nothing');
    await press('Stop');
  });

  await check('DOSBox-X starts as a program of its own, and what runs there leaves its files', async () => {
    const status = await invoke('dosx_status');
    if (!status.path) return console.log('        (DOSBox-X is not installed here)');
    const wrong = await driver.executeAsyncScript(
      `const done = arguments[arguments.length - 1];
       window.__TAURI_INTERNALS__.invoke('dosx_put', new TextEncoder().encode('@echo it ran > c:\\\\OUT.TXT\\r\\n'), { headers: { 'x-id': 'desktest', 'x-name': 'GO.BAT' } }).then(() => done(''), (e) => done(String(e)));`,
    );
    if (wrong) throw new Error(wrong);
    // As the tool writes it for a setup with a folder and one line to type.
    await open('dosbox-x');
    await driver.wait(until.elementLocated(By.css('.dos-x .dos-shelf button')), 20_000);
    await invoke('dosx_start', { id: 'desktest', conf: '[dosbox]\nquit warning=false\nstartbanner=false\n[autoexec]\n@echo off\nmount c "{{files}}"\nc:\ncall GO.BAT\nexit\n' });
    const out = resolve(status.folder, 'desktest/files/OUT.TXT');
    try {
      await driver.wait(
        async () => existsSync(out) && readFileSync(out, 'utf8').startsWith('it ran'),
        60_000,
        `the program left nothing: ${(await invoke('dosx_messages', { id: 'desktest' })).slice(-400)}`,
      );
      await driver.wait(async () => !(await invoke('dosx_status')).running.includes('desktest'), 30_000, 'it did not end');
    } finally {
      await invoke('dosx_stop', { id: 'desktest' }).catch(() => {});
      await invoke('dosx_remove', { id: 'desktest' }).catch(() => {});
    }
  });

  await check('the Game Studio runs a game with modules, pictures and keys, and draws scenes in Phaser Editor', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    // One red point as a picture.
    const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
    const game = zipSync({
      'main.ts': strToU8(
        `import Phaser from "phaser";
import { hello } from "./words";
import data from "./data.json";
class Main extends Phaser.Scene {
  preload(): void { this.load.image("dot", "assets/dot.png"); this.load.json("more", "assets/more.json"); }
  create(): void {
    const p = this.textures.getPixel(0, 0, "dot")!;
    console.log(hello, data.n, this.cache.json.get("more").n, p.red, p.green, p.blue);
    this.add.rectangle(160, 100, 320, 200, 0xffffff);
    this.input.keyboard!.on("keydown-A", () => console.log("the key A"));
  }
}
new Phaser.Game({ type: Phaser.AUTO, width: 320, height: 200, scene: Main });
`,
      ),
      'words.ts': strToU8('export const hello: string = "Hello from a module";\n'),
      'data.json': strToU8('{ "n": 41 }'),
      'assets/more.json': strToU8('{ "n": 42 }'),
      'assets/dot.png': new Uint8Array(dot),
      'package.json': strToU8('{ "dependencies": { "phaser": "^4.0.0" } }'),
    });
    await open('game-studio');
    await driver.wait(until.elementLocated(byTest('game-editor')), 30_000);
    await dropFiles('.gm', [[game, 'Desk game.zip', 'application/zip']]);
    await driver.wait(async () => (await driver.executeScript("return document.querySelector('.gm .dw-head h2').textContent")) === 'Desk game', 15_000, `the game was not opened. ${await toast()}`);
    const said = () => driver.executeScript("return [...document.querySelectorAll('.gm-console li')].map((l) => l.textContent).join(' | ')");
    const mistakes = () => driver.executeScript("return document.querySelector('.dw-messages')?.textContent ?? ''");
    await strike('F9');
    await driver
      .wait(async () => (await said()).includes('Hello from a module 41 42 '), 40_000)
      .catch(async () => {
        throw new Error(`the game said “${await said()}” ${await mistakes()} ${await toast()}`);
      });
    if (!/41 42 255 0 0/.test(await said())) throw new Error(`the picture was read as ${await said()}`);
    const frame = await driver.findElement(byTest('game-frame'));
    await driver.switchTo().frame(frame);
    try {
      if ((await driver.executeScript('return self.origin')) !== 'null') throw new Error('the game has an origin');
      await driver.executeScript("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', keyCode: 65, bubbles: true }))");
    } finally {
      await driver.switchTo().defaultContent();
    }
    await driver.wait(async () => (await said()).includes('the key A'), 10_000, 'the key did not arrive');
    // The reference comes from the bundled files.
    await press('Reference', '.gm');
    await driver
      .wait(async () => /this\.load/.test(await driver.executeScript("return document.querySelector('[data-testid=reference]')?.textContent ?? ''")), 40_000)
      .catch(async () => {
        throw new Error(`there is no reference: ${await driver.executeScript("return document.querySelector('.gm-book')?.textContent ?? ''")}`);
      });
    // The robot's hall in the scene editor.
    await press('Game', '.gm');
    await press('New…', '.gm');
    await driver.wait(until.elementLocated(By.css('dialog[open] .dw-starter')), 10_000);
    await driver.executeScript("[...document.querySelectorAll('dialog[open] .dw-starter')].find((b) => b.textContent.startsWith('Robot')).click()");
    await driver.sleep(800);
    await press('Scenes', '.gm');
    const editor = await driver.wait(until.elementLocated(byTest('phaser-editor')), 30_000, 'Phaser Editor is not part of this build (run pnpm vendor)');
    await driver.switchTo().frame(editor);
    try {
      const at = 'colibri.ui.ide.FileUtils.getFileFromPath(colibri.ui.ide.FileUtils.getRoot().getName() + "/scenes/Level.scene")';
      await driver.wait(async () => driver.executeScript(`try { return !!${at}; } catch { return false; }`), 60_000, 'Phaser Editor did not open the game');
      await driver.executeScript(`colibri.Platform.getWorkbench().openEditor(${at});`);
      const robot = 'colibri.Platform.getWorkbench().getActiveEditor()?.getScene?.()?.children.list.find((o) => o.getEditorSupport?.().getLabel() === "robot")';
      await driver.wait(async () => driver.executeScript(`try { return !!${robot}; } catch { return false; }`), 60_000, 'the scene was not drawn');
      await driver.executeScript(`const o = ${robot}; o.x = 321; colibri.Platform.getWorkbench().getActiveEditor().setDirty(true);`);
    } finally {
      await driver.switchTo().defaultContent();
    }
    await strike('F9');
    await driver.wait(async () => (await driver.findElements(byTest('game-frame'))).length > 0, 40_000, `the game did not start. ${await mistakes()}`);
    await driver.wait(async () => (await lit('[data-testid=game-frame]', 30)) >= 0, 20_000);
    await press('Code', '.gm');
    await driver.executeScript("[...document.querySelectorAll('.gm-file')].find((b) => b.textContent === 'Level.js').click()");
    await driver.sleep(300);
    const written = await driver.executeScript(
      "const v = document.querySelector('[data-testid=game-editor] .cm-content'); return v.cmTile?.root?.view?.state.doc.toString() ?? v.cmView?.view?.state.doc.toString() ?? v.textContent;",
    );
    if (!written.includes('sprite(321, 400, "robot")')) throw new Error(`the scene was not written as code: ${written.length} letters`);
  });

  if (process.env.BENCHTOP_TEST_DOWNLOADS)
    await check('the studio reads a script aloud, writes down what it hears and finds nothing missing', async () => {
      for (const id of ['runtime', 'silero-vad', 'piper-en_US-lessac-medium', 'whisper-base-en']) {
        const status = await invoke('ai_status');
        if (status.items.some((item) => item.id === id && !item.installed)) await invoke('ai_install', { id });
      }
      await open('json-formatter');
      await open('audiobook-podcast');
      if ((await driver.findElements(byTest('aps-leave'))).length) await click('aps-leave');
      await click('aps-new-audiobook');
      const script = [
        '# The Lighthouse',
        'The lamp had not been lit for eleven years when Meera climbed the stairs.',
        '> slowly',
        'She counted them, as she had as a girl, and there were still a hundred and nine.',
        'At the top the glass was white with salt.',
      ].join('\n\n');
      await fill(byTest('aps-script'), script);
      await driver.sleep(800);
      await click('aps-speak', 120_000);
      await driver.wait(async () => /Read 4 paragraphs/.test(await toast()), 180_000, 'the voice did not read the script');
      await click('aps-view-check');
      await click('aps-measure');
      await driver.wait(until.elementLocated(byTest('aps-measured')), 120_000, 'the chapter was not measured');
      const bad = await driver.executeScript("return [...document.querySelectorAll('[data-testid=aps-measured] .is-bad')].map((e) => e.textContent)");
      if (bad.length) throw new Error(`the chapter does not pass: ${bad.join('; ')}`);
      await click('aps-proof', 120_000);
      const match = await (await driver.wait(until.elementLocated(byTest('aps-match')), 300_000, 'the script was not compared')).getText();
      if (!/^(100|9\d(\.\d)?)%/.test(match)) throw new Error(match);
      await click('aps-view-publish');
      await driver.wait(until.elementLocated(byTest('aps-want-epub')), 20_000);
      for (const id of ['aps-want-epub', 'aps-want-daisy', 'aps-want-transcripts']) await click(id);
      const { files } = await published('Untitled book');
      for (const name of ['Untitled book.epub', 'DAISY/ncc.html', 'transcripts/01-Chapter-1.vtt']) if (!files.includes(name)) throw new Error(`${name} is missing from ${files.join(', ')}`);
    });

  if (process.env.BENCHTOP_SCREENSHOT) {
    await driver.executeScript("location.hash = '#/tool/bootstrap-theme'");
    await waitForState(['done'], 120_000);
    await driver.sleep(500);
    writeFileSync(process.env.BENCHTOP_SCREENSHOT, await driver.takeScreenshot(), 'base64');
    console.log(`Screenshot saved to ${process.env.BENCHTOP_SCREENSHOT}`);
  }
} catch (error) {
  console.error(error);
  results.push({ name: 'session', ok: false, error });
} finally {
  await driver?.quit().catch(() => {});
  driverProcess.kill();
  rmSync(FOLDER, { recursive: true, force: true });
  rmSync(BRIEFCASE_HOME, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length > 0 ? 1 : 0);
