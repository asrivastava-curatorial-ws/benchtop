/** Games to begin with: small ones that work, to be changed. */
import { fileOf, type Game, type GameFile } from './project';
import emptyJs from './starters/empty/main.js?raw';
import emptyTs from './starters/empty/main.ts?raw';
import planetsMain from './starters/planets/main.js?raw';
import orbit from './starters/planets/orbit.js?raw';
import sky from './starters/planets/Sky.js?raw';
import pack from './starters/robot/asset-pack.json?raw';
import floor from './starters/robot/floor.png?inline';
import gear from './starters/robot/gear.png?inline';
import hall from './starters/robot/hall.png?inline';
import levelJs from './starters/robot/Level.js?raw';
import levelScene from './starters/robot/Level.scene?raw';
import robotMain from './starters/robot/main.js?raw';
import preload from './starters/robot/Preload.js?raw';
import robot from './starters/robot/robot.png?inline';
import apple from './starters/sorting/apple.svg?raw';
import banana from './starters/sorting/banana.svg?raw';
import bottle from './starters/sorting/bottle.svg?raw';
import carton from './starters/sorting/carton.svg?raw';
import jar from './starters/sorting/jar.svg?raw';
import sortingMain from './starters/sorting/main.js?raw';
import newspaper from './starters/sorting/newspaper.svg?raw';
import play from './starters/sorting/Play.js?raw';
import sorting from './starters/sorting/sorting.json?raw';
import spoon from './starters/sorting/spoon.svg?raw';
import tin from './starters/sorting/tin.svg?raw';
import welcome from './starters/sorting/Welcome.js?raw';

export interface Starter {
  readonly id: string;
  readonly name: string;
  readonly what: string;
  readonly game: () => Pick<Game, 'name' | 'phaser' | 'main' | 'files'>;
  /** Which file to look at first. */
  readonly open: string;
}
const text = (files: Readonly<Record<string, string>>): GameFile[] => Object.entries(files).map(([path, t]) => ({ path, text: t }));
const picture = (path: string, address: string): GameFile =>
  fileOf(
    path,
    Uint8Array.from(atob(address.slice(address.indexOf(',') + 1)), (c) => c.charCodeAt(0)),
  );
const pictures = { newspaper, carton, tin, spoon, bottle, jar, apple, banana };

export const STARTERS: readonly Starter[] = [
  { id: 'empty', name: 'Empty', what: 'One scene with a text, in JavaScript.', open: 'main.js', game: () => ({ name: 'My game', phaser: '4', main: 'main.js', files: text({ 'main.js': emptyJs }) }) },
  { id: 'empty-ts', name: 'Empty, in TypeScript', what: 'The same with types.', open: 'main.ts', game: () => ({ name: 'My game', phaser: '4', main: 'main.ts', files: text({ 'main.ts': emptyTs }) }) },
  {
    id: 'robot',
    name: 'Robot and gears',
    what: 'Run, jump and collect. Its hall is drawn in the scene editor.',
    open: 'main.js',
    game: () => ({
      name: 'Robot and gears',
      phaser: '3',
      main: 'main.js',
      files: [
        ...text({ 'main.js': robotMain, 'scenes/Preload.js': preload, 'scenes/Level.js': levelJs, 'scenes/Level.scene': levelScene, 'assets/asset-pack.json': pack }),
        picture('assets/hall.png', hall),
        picture('assets/floor.png', floor),
        picture('assets/robot.png', robot),
        picture('assets/gear.png', gear),
      ],
    }),
  },
  {
    id: 'planets',
    name: 'Planets',
    what: 'Pull and let go: gravity as something to try, for an exhibit too.',
    open: 'Sky.js',
    game: () => ({ name: 'Planets', phaser: '4', main: 'main.js', files: text({ 'main.js': planetsMain, 'Sky.js': sky, 'orbit.js': orbit }) }),
  },
  {
    id: 'sorting',
    name: 'Where does it belong?',
    what: 'Sorting on a touch screen in three languages. One file says what there is to sort.',
    open: 'sorting.json',
    game: () => ({
      name: 'Where does it belong',
      phaser: '4',
      main: 'main.js',
      files: [
        ...text({ 'main.js': sortingMain, 'sorting.json': sorting, 'scenes/Welcome.js': welcome, 'scenes/Play.js': play }),
        ...text(Object.fromEntries(Object.entries(pictures).map(([n, t]) => [`assets/${n}.svg`, t]))),
      ],
    }),
  },
];
/** What a new scene written in code begins with. */
export const newScene = (name: string, ts: boolean): string =>
  [
    'import Phaser from "phaser";',
    '',
    `export default class ${name} extends Phaser.Scene {`,
    '  constructor() {',
    `    super("${name}");`,
    '  }',
    '',
    `  preload()${ts ? ': void' : ''} {`,
    '  }',
    '',
    `  create()${ts ? ': void' : ''} {`,
    '  }',
    '',
    `  update(time${ts ? ': number' : ''}, delta${ts ? ': number' : ''})${ts ? ': void' : ''} {`,
    '  }',
    '}',
    '',
  ].join('\n');
