/** A finished game: a folder for a web server, or one page that opens by a double click. */
import { compile, type Page, servedAs } from './compile';
import { contentsOf, extOf, type Game, kindOf, type Message, PHASER } from './project';

/** What comes from the Phaser that is bundled with Benchtop. */
export interface Parts {
  readonly phaser: string;
  readonly player: string;
  readonly licence: string;
}
type Made<T> = { readonly made: T | null; readonly messages: readonly Message[] };
const enc = new TextEncoder();
const html = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Text inside <script> must not end it. */
const inScript = (code: string): string => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const PLAIN = 'html, body { margin: 0; height: 100%; overflow: hidden; background: #000; touch-action: none; }';
const head = (page: Page, more: string): string =>
  [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="utf-8">',
    '    <meta name="viewport" content="width=device-width, initial-scale=1">',
    `    <title>${html(page.title)}</title>`,
    `    <style>\n${(page.css || PLAIN).replace(/<\/style/gi, '')}\n    </style>`,
    ...(more ? [more] : []),
    '  </head>',
    '  <body>',
    ...(page.body ? [page.body] : []),
  ].join('\n');
/** Files for writing the game, which a player never needs. */
const FOR_MAKERS =
  /(?:^|\/)(?:publicroot|package\.json|tsconfig[^/]*\.json|jsconfig\.json|vite\.config\.\w+|\.[^/]+|README[^/]*|benchtop-game\.json)$|\.(?:scene|components|d\.ts|psd|kra|xcf|aseprite)$/i;

/** Files beside each other, as a web server gives them out. */
export async function forServer(game: Game, parts: Parts): Promise<Made<Map<string, Uint8Array>>> {
  const { page, messages } = await compile(game, 'site');
  if (!page) return { made: null, messages };
  const files = new Map<string, Uint8Array>();
  for (const m of page.modules) files.set(m.path, enc.encode(m.code));
  for (const s of page.scripts) if ('code' in s && s.path !== game.main) files.set(s.path, enc.encode(s.code));
  const written = [...page.modules.map((m) => m.code), ...page.scripts.map((s) => ('code' in s ? s.code : '')), ...game.files.filter((f) => extOf(f.path) === 'json').map((f) => f.text ?? '')].join(
    '\n',
  );
  for (const f of game.files) {
    const at = servedAs(f.path);
    if (files.has(at) || f.path === game.main || FOR_MAKERS.test(f.path)) continue;
    // Scripts that the game itself loads, such as plugins, stay as they are.
    if (kindOf(f.path) === 'code' && !written.includes(at)) continue;
    files.set(at, contentsOf(f));
  }
  if (page.phaser) {
    files.set('phaser.min.js', enc.encode(parts.phaser));
    files.set('phaser-LICENSE.txt', enc.encode(parts.licence));
  }
  const map = page.modules.some((m) => m.path === 'phaser-module.js') ? '    <script type="importmap">{ "imports": { "phaser": "./phaser-module.js" } }</script>' : '';
  const scripts = page.scripts.map((s) =>
    'module' in s ? `    <script type="module" src="${html(s.path)}"></script>` : s.path === game.main ? `    <script>${inScript(s.code)}</script>` : `    <script src="${html(s.path)}"></script>`,
  );
  files.set('index.html', enc.encode([head(page, map), ...(page.phaser ? ['    <script src="phaser.min.js"></script>'] : []), ...scripts, '  </body>', '</html>', ''].join('\n')));
  return { made: files, messages };
}

function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x6000) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  return out;
}
/** Everything in one page: it needs no server and no network. */
export async function asOnePage(game: Game, parts: Parts): Promise<Made<string>> {
  const { page, messages } = await compile(game, 'run');
  if (!page) return { made: null, messages };
  const used = game.files.filter((f) => !FOR_MAKERS.test(f.path) && f.path !== game.main && !(kindOf(f.path) === 'code' && page.modules.some((m) => m.path === f.path)));
  const data = {
    phaser: null,
    files: used.map((f) => ({ path: servedAs(f.path), contents: base64(contentsOf(f)) })),
    modules: page.modules,
    scripts: page.scripts,
    css: '',
    body: '',
  };
  return {
    made: [
      head(page, page.phaser ? `    <!--\n${parts.licence.replace(/--+/g, '==')}\n    -->\n    <script>${inScript(parts.phaser)}</script>` : ''),
      `    <script>window.GAME = ${JSON.stringify(data).replace(/</g, '\\u003c')};</script>`,
      `    <script>${inScript(parts.player)}</script>`,
      '  </body>',
      '</html>',
      '',
    ].join('\n'),
    messages,
  };
}
export const phaserFiles = (g: Pick<Game, 'phaser'>): string[] => [PHASER[g.phaser].file, 'player.js', 'LICENSE.txt'];
