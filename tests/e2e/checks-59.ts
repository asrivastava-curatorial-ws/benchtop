/** Smoke checks for the tools added in Benchtop 5.9 (merged into CUSTOM_CHECKS in smoke.spec.ts). */

import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** In a browser the server cannot run; the tool says so. */
const languagetool: Check = async (_page, tool) => {
  await expect(tool).toContainText('desktop app');
};

export const CHECKS_59: Record<string, Check> = { languagetool };

/**
 * Stands in for the desktop app's LanguageTool commands (run with page.addInitScript): Tauri's
 * invoke and events, with a server that starts at once and a checker that finds the sample's
 * mistakes.
 */
export function fakeLanguageToolDesktop(): void {
  type Lang = { code: string; name: string; variants: [string, string][]; size: number; required: boolean };
  const languages: Lang[] = [
    { code: 'ca', name: 'Catalan', variants: [['ca-ES', 'Catalan (Spain)']], size: 11_300_000, required: true },
    {
      code: 'de',
      name: 'German',
      variants: [
        ['de-AT', 'German (Austria)'],
        ['de-DE', 'German (Germany)'],
      ],
      size: 22_800_000,
      required: false,
    },
    {
      code: 'en',
      name: 'English',
      variants: [
        ['en-GB', 'English (GB)'],
        ['en-US', 'English (US)'],
      ],
      size: 17_500_000,
      required: true,
    },
    { code: 'es', name: 'Spanish', variants: [['es-ES', 'Spanish (Spain)']], size: 3_600_000, required: true },
    {
      code: 'pt',
      name: 'Portuguese',
      variants: [
        ['pt-BR', 'Portuguese (Brazil)'],
        ['pt-PT', 'Portuguese (Portugal)'],
      ],
      size: 6_400_000,
      required: true,
    },
    { code: 'ta', name: 'Tamil', variants: [['ta-IN', 'Tamil (India)']], size: 100_000, required: false },
  ];
  const calls: { cmd: string; args: unknown }[] = [];
  const state = {
    installed: [] as string[],
    server: null as null | Record<string, unknown>,
    autostart: false,
    config: { port: 8081, lan: false, origins: '*', memoryMb: 1024, ngrams: '', java: '', folder: '', mirror: '', stopOnExit: false, maxTextLength: 0 },
  };
  const status = () => ({
    version: '6.8',
    languages: languages.map((l) => ({
      ...l,
      installed: state.installed.includes(l.code) || (l.required && state.installed.length > 0),
      chosen: state.installed.includes(l.code),
    })),
    coreSize: 101_000_000,
    installed: [...state.installed],
    java: state.installed.length ? { path: '/home/me/.local/share/app.benchtop.desktop/languagetool/java/jdk-21.0.13+9/jdk-21.0.13+9-jre/bin/java', version: 21, source: 'Benchtop' } : null,
    javaProblem: state.installed.length ? null : 'No Java 17 or later was found.',
    javaDownload: 52_181_297,
    javaName: 'Eclipse Temurin 21.0.13+9',
    javaLicence: 'GPL-2.0-with-classpath-exception',
    server: state.server,
    missing: 0,
    otherServer: false,
    config: { ...state.config },
    autostart: state.autostart,
    lanAddress: '192.168.1.20',
    folder: '/home/me/.local/share/app.benchtop.desktop/languagetool',
    log: '',
  });
  const callbacks = new Map<number, (payload: unknown) => void>();
  const listening = new Map<string, number[]>();
  let next = 1;
  const emit = (event: string, payload: unknown) => {
    for (const id of listening.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
  };
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const answer = (text: string) => {
    const found = (word: string, fixes: string[], issueType: string, category: string, message: string) => {
      const offset = text.indexOf(word);
      return offset < 0
        ? []
        : [
            {
              message,
              offset,
              length: word.length,
              replacements: fixes.map((value) => ({ value })),
              rule: { id: `RULE_${word.toUpperCase()}`, issueType, category: { id: category, name: category === 'TYPOS' ? 'Possible Typo' : 'Grammar' } },
            },
          ];
    };
    return {
      language: { name: 'English (US)', code: 'en-US', detectedLanguage: { name: 'English (US)', code: 'en-US' } },
      matches: [
        ...found('are', ['is'], 'grammar', 'GRAMMAR', 'The verb does not agree with "This".'),
        ...found('eror', ['error', 'Eros'], 'misspelling', 'TYPOS', 'Possible spelling mistake found.'),
        ...found('wich', ['which', 'wish'], 'misspelling', 'TYPOS', 'Possible spelling mistake found.'),
      ],
    };
  };
  const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
    lt_status: () => status(),
    lt_configure: (args) => {
      state.config = args.config as typeof state.config;
      return status();
    },
    lt_install: async (args) => {
      const add = args.languages as string[];
      for (const received of [10_000_000, 60_000_000, 120_000_000]) {
        emit('languagetool-download', { stage: 'downloading', received, total: 120_000_000, file: 'languagetool-core-6.8.jar', message: null });
        await pause(150);
      }
      state.installed = [...new Set([...state.installed, ...add])].sort();
      emit('languagetool-download', { stage: 'done', received: 120_000_000, total: 120_000_000, file: '', message: null });
      return status();
    },
    lt_remove: (args) => {
      state.installed = state.installed.filter((c) => !(args.languages as string[]).includes(c));
      return status();
    },
    lt_start: async () => {
      await pause(200);
      state.server = { pid: 41, javaPid: 42, port: state.config.port, lan: state.config.lan, started: Date.now(), by: 'window', version: '6.8', ready: true };
      return status();
    },
    lt_stop: () => {
      state.server = null;
      return status();
    },
    lt_autostart: (args) => {
      state.autostart = args.on === true;
      return status();
    },
    lt_check: (args) => answer((args.params as Record<string, string>).text),
    lt_languages: () => [{ name: 'English (GB)', code: 'en', longCode: 'en-GB' }],
    'plugin:event|listen': (args) => {
      const ids = listening.get(args.event as string) ?? [];
      listening.set(args.event as string, [...ids, args.handler as number]);
      return args.handler;
    },
    'plugin:event|unlisten': () => null,
  };
  const internals = {
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      calls.push({ cmd, args });
      const run = commands[cmd];
      return run ? run(args) : null;
    },
    transformCallback: (callback: (payload: unknown) => void) => {
      const id = next++;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: (id: number) => callbacks.delete(id),
    convertFileSrc: (path: string) => path,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
  };
  Object.assign(window, {
    __TAURI_INTERNALS__: internals,
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
    __ltCalls: calls,
  });
}

/** The LanguageTool Server tool with the stand-in desktop app: install, start, open to the network, check text. */
export async function languagetoolDesktop(page: Page, tool: Locator): Promise<void> {
  await expect(tool.getByTestId('lt-server-state')).toHaveText('Stopped.');
  await expect(tool.getByTestId('lt-start')).toBeDisabled();
  await expect(tool.getByTestId('lt-java')).toContainText('Installing a language also downloads Java (Eclipse Temurin 21.0.13+9, 52 MB)');
  const languages = tool.getByTestId('lt-languages');
  await expect(languages.getByRole('listitem').filter({ hasText: 'English' })).toContainText('comes with any language');
  await languages.getByRole('checkbox', { name: 'Tamil' }).check();
  // Tamil itself is small; the first language brings LanguageTool's core and Java.
  await expect(tool.getByTestId('lt-install')).toHaveText('Install the language (153 MB)');
  await tool.getByTestId('lt-install').click();
  await expect(tool.getByTestId('lt-progress')).toBeVisible();
  await expect(languages.getByRole('listitem').filter({ hasText: 'Tamil' })).toContainText('installed');
  await expect(languages.getByRole('listitem').filter({ hasText: 'English' })).toContainText('needed by LanguageTool');
  await expect(languages.getByRole('button', { name: 'Remove English' })).toHaveCount(0);
  await expect(tool.getByTestId('lt-java')).toContainText("Java 21 (Benchtop's own)");

  await tool.getByTestId('lt-start').click();
  await expect(tool.getByTestId('lt-server-state')).toHaveText('Running LanguageTool 6.8 on port 8081, for this computer only.');
  await expect(tool.getByTestId('lt-addresses')).toContainText('http://localhost:8081/v2');
  await expect(tool.getByTestId('lt-addresses')).not.toContainText('192.168.1.20');

  await tool.getByRole('radio', { name: 'Local network too' }).click();
  await tool.getByTestId('lt-port').fill('8090');
  await expect(tool).toContainText('Anyone on your network can then send it text');
  await tool.getByTestId('lt-save').click();
  await expect(tool.getByTestId('lt-server-state')).toHaveText('Running LanguageTool 6.8 on port 8090, for this computer and the local network.');
  await expect(tool.getByTestId('lt-addresses')).toContainText('http://192.168.1.20:8090/v2');
  await expect(tool.getByTestId('lt-clients').getByRole('row', { name: /LibreOffice/ })).toContainText('http://192.168.1.20:8090/v2');
  await tool.getByTestId('lt-autostart').check();
  await expect(tool.getByTestId('lt-autostart')).toBeChecked();
  const calls = await page.evaluate(() => (window as unknown as { __ltCalls: { cmd: string; args: unknown }[] }).__ltCalls.map((c) => c.cmd));
  expect(calls).toEqual(expect.arrayContaining(['lt_install', 'lt_start', 'lt_configure', 'lt_stop', 'lt_autostart']));

  // Check the sample text: apply one suggestion, add a word to the dictionary.
  await tool.getByTestId('lt-check').click();
  const results = tool.getByTestId('lt-results');
  await expect(results).toContainText('3 issues (English (US), detected as English (US))');
  await results.getByRole('button', { name: 'is', exact: true }).click();
  await expect(tool.getByTestId('lt-text')).toHaveValue(/This is an example with a eror/);
  await expect(results).toContainText('2 issues');
  await results
    .getByRole('listitem')
    .filter({ has: page.locator('mark', { hasText: /^wich$/ }) })
    .getByRole('button', { name: 'Add to dictionary' })
    .click();
  await expect(results).toContainText('1 issue');
  await expect(tool.getByRole('button', { name: 'Remove wich from the dictionary' })).toBeVisible();
  await results.getByRole('button', { name: 'error', exact: true }).click();
  await expect(tool.getByTestId('lt-text')).toHaveValue('LanguageTool checks grammar, style and spelling. This is an example with a error or two, wich it will find.');
  await expect(results).toContainText('No issues found.');
  const check = await page.evaluate(
    () => (window as unknown as { __ltCalls: { cmd: string; args: { server: string; params: Record<string, string> } }[] }).__ltCalls.find((c) => c.cmd === 'lt_check')?.args,
  );
  expect(check?.server).toBe('localhost:8090');
  expect(check?.params.language).toBe('auto');

  await tool.getByTestId('lt-stop').click();
  await expect(tool.getByTestId('lt-server-state')).toHaveText('Stopped.');
}
