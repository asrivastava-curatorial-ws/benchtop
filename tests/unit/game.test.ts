/** The Game Studio's library: what becomes of a game's files, what is said about mistakes, and the reference. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { phaserDocs } from '../../scripts/phaser-docs.mjs';
import { compile, served } from '../../src/lib/game/compile';
import { chainBefore, type DocsFile, firstOf, isCall, Reference, spread } from '../../src/lib/game/docs';
import { cleanPath, fileOf, freePath, type Game, type GameFile, gameFrom, loadLine, mainOf, openZip, packGame, placeFor, zipOf } from '../../src/lib/game/project';
import { asOnePage, forServer } from '../../src/lib/game/publish';
import { newScene, STARTERS } from '../../src/lib/game/starters';

const files = (all: Record<string, string>): GameFile[] => Object.entries(all).map(([path, text]) => ({ path, text }));
const game = (all: Record<string, string>, more: Partial<Game> = {}): Game => ({ id: 'x', name: 'Test', phaser: '4', main: mainOf(files(all)), files: files(all), changed: 0, ...more });
const said = async (all: Record<string, string>, more: Partial<Game> = {}) => (await compile(game(all, more))).messages.map((m) => `${m.file}:${m.line}: ${m.text}`);

describe('a game for the page', () => {
  it('leads every import to its file and leaves the lines where they are', async () => {
    const { page, messages } = await compile(
      game({
        'main.ts':
          'import Phaser, { Scene } from "phaser";\nimport { Level } from "./scenes/Level";\nimport words from "./words.json";\nimport logo from "./assets/logo.png";\nimport "./style.css";\n\ntype A = { a: number };\nconst x: A = { a: 1 };\nnew Phaser.Game({ scene: [Level, Scene as never] });\nconsole.log(words, logo, x);\n',
        'scenes/Level.js': 'import Phaser from "phaser";\nexport class Level extends Phaser.Scene {}\n',
        'words.json': '{ "hello": "नमस्ते" }',
        'style.css': 'body { background: url("assets/back.png"); }',
        'assets/logo.png': 'x',
      }),
    );
    expect(messages).toEqual([]);
    expect(page?.phaser).toBe('phaser4.min.js');
    expect(page?.scripts).toEqual([{ path: 'main.ts', module: true }]);
    const main = page?.modules.find((m) => m.path === 'main.ts')?.code ?? '';
    expect(main).toContain('from "game/phaser"');
    expect(main).toContain('from "game/scenes/Level.js"');
    expect(main).toContain('from "game/words.json"');
    expect(main.split('\n')[8]).toBe('new Phaser.Game({ scene: [Level, Scene ] });');
    expect(page?.modules.find((m) => m.path === 'words.json')?.code).toBe('export default {"hello":"नमस्ते"};\n');
    expect(page?.modules.find((m) => m.path === 'assets/logo.png')?.code).toBe('export default "assets/logo.png";\n');
    expect(page?.css).toContain('url("assets/back.png")');
    expect(page?.modules.filter((m) => m.path === 'phaser')).toHaveLength(1);
  });

  it('says what is wrong, where, and what would be right', async () => {
    expect(await said({ 'main.js': 'const a = 1;\nconst b = ;\n' })).toEqual(['main.js:2: Unexpected token']);
    expect(await said({ 'main.ts': 'const a: = 1;\n' })).toEqual([expect.stringMatching(/^main\.ts:1: /)]);
    expect(await said({ 'main.js': 'import "./Level.js";', 'level.js': '' })).toEqual(['main.js:1: There is no Level.js, but there is level.js: capital letters count.']);
    expect(await said({ 'main.js': 'import x from "./gone.js";' })).toEqual(['main.js:1: There is no file gone.js in the game.']);
    expect(await said({ 'main.js': 'import x from "level.js";', 'level.js': 'export default 1;' })).toEqual([expect.stringContaining('Write "./level.js" for this file')]);
    expect(await said({ 'main.js': 'import x from "lodash";' })).toEqual([expect.stringContaining('There is no library “lodash” here')]);
    expect(await said({ 'main.js': '\nimport { Levl } from "./level.js";', 'level.js': 'export class Level {}\nexport default 1;' })).toEqual([
      'main.js:2: level.js gives no “Levl”; it exports “Level”, a default (import it without { }).',
    ]);
    expect(await said({ 'main.js': 'import { Sprite } from "phaser";' })).toEqual([expect.stringMatching(/Phaser 4 has no “Sprite” at its top/)]);
    expect(await said({ 'main.js': 'import a from "./a.json";', 'a.json': '{ a: 1 }' })).toEqual([expect.stringMatching(/^a\.json:1: This is not JSON/)]);
    expect(await said({}, { main: 'main.js' })).toEqual([':0: There are no files yet.']);
  });

  it('takes files that name each other, and names of names', async () => {
    const { page, messages } = await compile(
      game({
        'main.js': 'import { a, b, c, d } from "./all.js"; console.log(a, b, c, d); const m = await import("./late.js");',
        'all.js': 'export * from "./one.js"; export { default as d } from "./two.js"; export const { c = 1 } = {};',
        'one.js': 'import "./two.js"; export let a = 1, b = 2;',
        'two.js': 'import "./one.js"; export default function two() {}',
        'late.js': 'export const late = 1;',
      }),
    );
    expect(messages).toEqual([]);
    expect(page?.modules.map((m) => m.path).sort()).toEqual(['all.js', 'late.js', 'main.js', 'one.js', 'two.js']);
  });

  it('runs a page that the game brings along', async () => {
    const old = game({
      'index.html':
        '<!doctype html><html><head><title>Old game</title>\n<script src="https://cdn.jsdelivr.net/npm/phaser@3.55.2/dist/phaser.js"></script>\n<link rel="stylesheet" href="css/look.css">\n</head><body>\n<div id="game"></div>\n<script src="js/game.js"></script>\n<script>\nvar a = 1;\nstart(;\n</script></body></html>',
      'css/look.css': '#game { background: url(../img/x.png) }',
      'js/game.js': 'function start() { new Phaser.Game({ parent: "game" }); }',
    });
    expect(old.main).toBe('index.html');
    expect((await compile(old)).messages).toEqual([{ file: 'index.html', line: 9, col: 7, kind: 'error', text: 'Unexpected token' }]);
    const right = { ...old, files: old.files.map((f) => (f.path === 'index.html' ? { ...f, text: f.text?.replace('start(;', 'start();') } : f)), phaser: '3' as const };
    const { page } = await compile(right);
    expect(page).toMatchObject({ phaser: 'phaser3.min.js', title: 'Old game', css: '#game { background: url(img/x.png) }', body: '<div id="game"></div>' });
    expect(page?.scripts.map((s) => s.path)).toEqual(['js/game.js', 'index.html']);
    // The way of today's tools: a page, a module, and a folder for everything that is served.
    const now = game({
      'index.html': '<body><script type="module" src="/src/main.ts"></script></body>',
      'src/main.ts': 'import { Game } from "phaser";\nif (import.meta.env.PROD) new Game();',
      'public/assets/a.json': '{}',
    });
    const made = await compile(now);
    expect(made.messages).toEqual([]);
    expect(made.page?.modules.find((m) => m.path === 'src/main.ts')?.code.split('\n')).toHaveLength(2);
    expect(served(now.files).map((f) => f.path)).toContain('assets/a.json');
    expect((await compile(game({ 'index.html': '<script src="https://example.org/a.js"></script>' }))).messages[0].text).toContain('is on the network');
  });
});

describe('files of a game', () => {
  it('come out of a zip as they went in', () => {
    const g = game(
      { 'main.js': 'import Phaser from "phaser";\n', 'scenes/A.scene': '{}' },
      { name: 'A name', phaser: '3', files: [...files({ 'main.js': 'import Phaser from "phaser";\n' }), fileOf('assets/a.png', Uint8Array.of(137, 80, 78, 71))] },
    );
    const back = openZip('other', packGame(g));
    expect(back).toEqual({ name: 'A name', phaser: '3', main: 'main.js', files: [...g.files].sort((a, b) => (a.path < b.path ? -1 : 1)) });
  });
  it('are understood without a word about them', () => {
    const enc = (all: Record<string, string>) => Object.entries(all).map(([path, t]) => ({ path, contents: new TextEncoder().encode(t) }));
    expect(gameFrom('Demo', enc({ 'demo-main/package.json': '{"dependencies":{"phaser":"^3.80.1"}}', 'demo-main/src/main.js': 'x', 'demo-main/node_modules/a/index.js': '' }))).toMatchObject({
      name: 'Demo',
      phaser: '3',
      main: 'src/main.js',
    });
    expect(gameFrom('Demo', enc({ 'a.js': '', 'b.js': 'const g = new Phaser.Game({})' }))).toMatchObject({ phaser: '4', main: 'b.js' });
    expect(gameFrom('Demo', enc({ 'game.js': '', 'a.scene': '{}' })).phaser).toBe('3');
    expect(() => gameFrom('Demo', enc({ 'a.txt': '' }))).toThrow('There is no game in it');
  });
  it('get names and places that every system takes', () => {
    expect(cleanPath(' assets\\my pic?.png ')).toBe('assets/my pic_.png');
    expect(cleanPath('../..')).toBeNull();
    expect(freePath('assets/a.png', (p) => p === 'assets/a.png' || p === 'assets/a-2.png')).toBe('assets/a-3.png');
    expect(placeFor('a.png', files({ 'public/x.txt': '' }))).toBe('public/assets/a.png');
    expect(placeFor('tool.ts', [])).toBe('tool.ts');
    expect(loadLine('public/assets/beep.mp3')).toBe('this.load.audio("beep", "assets/beep.mp3");');
    expect(loadLine('assets/asset-pack.json')).toBe('this.load.pack("asset-pack", "assets/asset-pack.json");');
  });
});

describe('finished games', () => {
  const parts = { phaser: '/* phaser */ window.Phaser = { a: "</script>" };', player: '(() => {})();', licence: 'MIT -- yes' };
  it('stand beside each other for a web server', async () => {
    const { made } = await forServer(
      {
        ...game({
          'src/main.ts': 'import Phaser from "phaser";\nimport A from "../scenes/A";\nimport w from "../w.json";\nconst n: number = 1;',
          'scenes/A.ts': 'export default class A {}',
          'scenes/A.scene': '{}',
          'w.json': '{"a":1}',
          'package.json': '{}',
        }),
        files: [
          ...files({
            'src/main.ts': 'import Phaser from "phaser";\nimport A from "../scenes/A";\nimport w from "../w.json";\nconsole.log(Phaser, A, w);',
            'scenes/A.ts': 'export default class A {}',
            'scenes/A.scene': '{}',
            'w.json': '{"a":1}',
            'package.json': '{}',
          }),
          fileOf('public/assets/a.png', Uint8Array.of(1, 2, 200)),
        ],
      },
      parts,
    );
    expect([...(made ?? new Map()).keys()].sort()).toEqual([
      'assets/a.png',
      'index.html',
      'phaser-LICENSE.txt',
      'phaser-module.js',
      'phaser.min.js',
      'scenes/A.js',
      'src/main.js',
      'w.json',
      'w.json.js',
    ]);
    const text = (p: string) => strFromU8(made?.get(p) ?? new Uint8Array());
    expect(text('src/main.js')).toBe('import Phaser from "phaser";\nimport A from "../scenes/A.js";\nimport w from "../w.json.js";\nconsole.log(Phaser, A, w);');
    expect(text('index.html')).toContain('<script type="module" src="src/main.js"></script>');
    expect(text('index.html')).toContain('"phaser": "./phaser-module.js"');
    expect(Object.keys(unzipSync(zipOf(made as Map<string, Uint8Array>)))).toHaveLength(9);
  });
  it('or are one page', async () => {
    const { made } = await asOnePage(game({ 'main.js': 'console.log("</script>");', 'a.txt': 'नमस्ते' }), parts);
    expect(made?.match(/<\/script>/g)).toHaveLength(3);
    expect(made).toContain('MIT == yes');
    const data = JSON.parse(/window\.GAME = (.*);<\/script>/.exec(made ?? '')?.[1] ?? '');
    expect(data.files).toEqual([{ path: 'a.txt', contents: Buffer.from('नमस्ते').toString('base64') }]);
    expect(data.scripts).toEqual([{ path: 'main.js', module: true }]);
  });
  it('the games to begin with are without mistakes', async () => {
    for (const s of STARTERS) {
      const g = { ...s.game(), id: s.id, changed: 0 };
      expect(g.files.some((f) => f.path === s.open)).toBe(true);
      const { page, messages } = await compile(g);
      expect([s.id, messages]).toEqual([s.id, []]);
      expect(page?.modules.length).toBeGreaterThan(1);
    }
    expect(await said({ 'main.ts': `import A from "./A";\nconsole.log(A);`, 'A.ts': newScene('A', true) })).toEqual([]);
  });
});

/** A small type file in the way Phaser's is written. */
const TYPES = `/// <reference types="./matter" />
declare namespace Phaser {
    /**
     * The version.
     */
    const VERSION: string;

    namespace GameObjects {
        /**
         * An Image Game Object.
         *
         * It shows a {@link Phaser.Textures.Texture picture}.
         */
        class Image extends Phaser.GameObjects.GameObject implements Phaser.GameObjects.Components.Alpha {
            /**
             *
             * @param scene The Scene.
             */
            constructor(scene: Phaser.Scene, x: number);

            /**
             * Sets the angle.undefined
             * @param degrees How far. Default 0.
             */
            setAngle(degrees?: number): this;

        }
        class GameObject {
            /**
             * The horizontal place.
             */
            x: number;
            private hidden: number;
            destroy(fromScene?: boolean): void;
        }
        class GameObjectFactory {
            /**
             * Shows a picture.
             */
            image(x: number, y: number, texture: string | Phaser.Textures.Texture): Phaser.GameObjects.Image;
            existing<G extends Phaser.GameObjects.GameObject>(child: G): G;
        }
    }
    namespace Physics.Arcade {
        class Factory {
            sprite(x: number, y: number, key: string): Phaser.Types.Physics.SpriteWithBody;
        }
        class ArcadePhysics {
            add: Phaser.Physics.Arcade.Factory;
        }
        class Body {
            velocity: Phaser.Math.Vector2;
        }
        class Sprite extends Phaser.GameObjects.Image {
            body: Phaser.Physics.Arcade.Body | null;
        }
    }
    namespace Math {
        /**
         * Two numbers.
         */
        class Vector2 {
            length(): number;
        }
        /**
         * Keeps a value between two others.
         */
        function Clamp(value: number, min: number, max: number): number;
    }
    namespace Types {
        namespace Physics {
            type SpriteWithBody = Phaser.Physics.Arcade.Sprite & {
                /**
                 * Not about the type.
                 */
                body: Phaser.Physics.Arcade.Body;
            };
        }
        namespace Core {
            /**
             * What a game is told.
             */
            type GameConfig = {
                /**
                 * The width.
                 */
                width?: number | string;
            };
        }
    }
    class Scene {
        add: Phaser.GameObjects.GameObjectFactory;
        physics: Phaser.Physics.Arcade.ArcadePhysics;
    }
}
`;
describe('the reference', () => {
  const at = join(mkdtempSync(join(tmpdir(), 'benchtop-docs-')), 'phaser.d.ts');
  writeFileSync(at, TYPES);
  const file = phaserDocs(at, '4.0') as unknown as DocsFile;
  const r = new Reference(file);
  const names = (text: string) => r.after(text)?.list.map((m) => m.name) ?? null;

  it('is read from the type file', () => {
    const image = r.type('Phaser.GameObjects.Image');
    expect(image).toMatchObject({ kind: 'class', above: 'Phaser.GameObjects.GameObject', text: 'An Image Game Object.\n\nIt shows a picture.' });
    expect(image?.members[1]).toMatchObject({ name: 'setAngle', how: 'setAngle(degrees?: number): this', text: 'Sets the angle.\n@param degrees How far. Default 0.' });
    expect(r.members('Phaser.GameObjects.Image').map((m) => m.name)).toEqual(['constructor', 'setAngle', 'x', 'destroy']);
    expect(r.type('Phaser.Types.Core.GameConfig')).toMatchObject({ kind: 'type', text: 'What a game is told.', members: [{ name: 'width', text: 'The width.' }] });
    expect(r.members('Phaser.Types.Physics').find((m) => m.name === 'SpriteWithBody')?.text).toBe('');
    expect(firstOf(image?.text ?? '')).toBe('An Image Game Object.');
    expect(isCall({ name: 'setAngle', how: 'setAngle(degrees?: number): this' })).toBe(true);
    expect(isCall({ name: 'x', how: 'x: number' })).toBe(false);
  });
  it('finds classes and members', () => {
    expect(r.find('image')[0]).toMatchObject({ type: 'Phaser.GameObjects.Image' });
    expect(r.find('Image.setAngle')[0]).toMatchObject({ type: 'Phaser.GameObjects.Image', member: 'setAngle' });
    expect(r.find('width')[0]).toMatchObject({ type: 'Phaser.Types.Core.GameConfig', member: 'width' });
    expect(r.find('')).toEqual([]);
  });
  it('knows what can follow a dot', () => {
    expect(chainBefore('x = this.add.image(1, (2 + 3), "a)")')).toEqual(['this', 'add', 'image()']);
    expect(chainBefore('new Phaser.Math.Vector2(1)')).toEqual(['Phaser', 'Math', 'Vector2']);
    expect(names('class A extends Phaser.Scene { create() { this.add.')).toEqual(['image', 'existing']);
    expect(names('this.physics.add.sprite(1, 2, "a").')).toEqual(['body', 'setAngle', 'x', 'destroy']);
    expect(names('const robot = this.physics.add.sprite(1, 2, "a").setAngle(3);\nrobot.body.velocity.le')).toEqual(['length']);
    expect(names('this.robot = this.physics.add.sprite(1, 2, "a");\n this.robot.')).toEqual(['body', 'setAngle', 'x', 'destroy']);
    expect(names('const v = new Phaser.Math.Vector2(1, 2);\nv.')).toEqual(['length']);
    expect(names('/** @type {Phaser.GameObjects.Image} */\n robot;\n go() { this.robot.')).toEqual(['setAngle', 'x', 'destroy']);
    expect(names('function f(p: Phaser.GameObjects.Image) { p.')).toEqual(['setAngle', 'x', 'destroy']);
    expect(names('Phaser.Math.')).toEqual(['Clamp', 'Vector2']);
    expect(names('other.')).toBeNull();
    expect(names('1 + 2')).toBeNull();
  });
  it('writes long types so that one can read them', () => {
    expect(spread('image(x: number): Phaser.GameObjects.Image')).toBe('image(x: number): Phaser.GameObjects.Image');
    expect(spread('sprite(x: number, y: number, key: string, more?: Record<string, number>): Phaser.Physics.Arcade.Sprite')).toBe(
      'sprite(\n  x: number,\n  y: number,\n  key: string,\n  more?: Record<string, number>\n): Phaser.Physics.Arcade.Sprite',
    );
  });
});
