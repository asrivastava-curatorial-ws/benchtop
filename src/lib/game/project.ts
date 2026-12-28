/** A game in the Game Studio: its files, how it begins, and how it goes in and out as a .zip. */
import { strToU8, unzipSync, type Zippable, zipSync } from 'fflate';

export interface GameFile {
  readonly path: string;
  /** Files one can read are kept as text, the others as bytes. */
  readonly text?: string;
  readonly bytes?: Uint8Array;
}
export type Version = '3' | '4';
export interface Game {
  readonly id: string;
  readonly name: string;
  readonly phaser: Version;
  /** The first script, or index.html where the game has a page of its own. */
  readonly main: string;
  readonly files: readonly GameFile[];
  readonly changed: number;
}
export interface Message {
  readonly file: string;
  readonly line: number;
  readonly col?: number;
  readonly kind: 'error' | 'warning';
  readonly text: string;
}
/** The versions that come with Benchtop. */
export const PHASER: Readonly<Record<Version, { readonly version: string; readonly file: string; readonly docs: string }>> = {
  '4': { version: '4.3.0', file: 'phaser4.min.js', docs: 'phaser4.json' },
  '3': { version: '3.90.0', file: 'phaser3.min.js', docs: 'phaser3.json' },
};

export const extOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '';
export const nameOf = (path: string): string => path.split('/').at(-1) ?? path;
export const folderOf = (path: string): string => path.split('/').slice(0, -1).join('/');
/** a/./b/../c → a/c, without a slash in front; null when it leads out of the game. */
export function tidy(path: string): string | null {
  const out: string[] = [];
  for (const p of path.replaceAll('\\', '/').split('/')) {
    if (p === '..') {
      if (!out.length) return null;
      out.pop();
    } else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}

export type Kind = 'code' | 'text' | 'picture' | 'sound' | 'video' | 'font' | 'other';
const KINDS: Readonly<Record<string, Kind>> = Object.fromEntries(
  (
    [
      ['code', 'js mjs cjs jsx ts tsx'],
      ['text', 'json scene components txt md html htm css xml fnt atlas glsl frag vert csv svg yml yaml tmx pack ini'],
      ['picture', 'png jpg jpeg webp gif bmp avif'],
      ['sound', 'mp3 ogg wav m4a aac flac opus'],
      ['video', 'mp4 webm'],
      ['font', 'ttf otf woff woff2'],
    ] as const
  ).flatMap(([kind, all]) => all.split(' ').map((e) => [e, kind])),
);
export const kindOf = (path: string): Kind => KINDS[extOf(path)] ?? (/^(?:publicroot|license|readme|\.\w+)$/i.test(nameOf(path)) ? 'text' : 'other');

const enc = new TextEncoder();
export function fileOf(path: string, contents: Uint8Array): GameFile {
  const kind = kindOf(path);
  if (kind === 'code' || kind === 'text')
    try {
      return { path, text: new TextDecoder('utf-8', { fatal: true }).decode(contents).replace(/\r\n?/g, '\n') };
    } catch {
      // Not text after all.
    }
  return { path, bytes: contents };
}
export const contentsOf = (f: GameFile): Uint8Array => f.bytes ?? enc.encode(f.text ?? '');
export const sizeOf = (f: GameFile): number => f.bytes?.length ?? enc.encode(f.text ?? '').length;
/** Files with these take the place of the ones of the same name. */
export const withFiles = (all: readonly GameFile[], more: readonly GameFile[]): GameFile[] => {
  const names = new Set(more.map((f) => f.path));
  return [...all.filter((f) => !names.has(f.path)), ...more].sort((a, b) => (a.path < b.path ? -1 : 1));
};

/* --------------------------------------------------------------------------- names -- */

/** A path as every system and address takes it; null when nothing is left of it. */
export function cleanPath(path: string): string | null {
  const t = tidy(
    path
      .trim()
      .replaceAll('\\', '/')
      .split('/')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters in names are exactly what is taken out
      .map((p) => p.trim().replace(/[<>:"|?*\u0000-\u001f#%]/g, '_'))
      .join('/'),
  );
  return t || null;
}
/** hall.png, hall-2.png … */
export function freePath(path: string, taken: (p: string) => boolean): string {
  if (!taken(path)) return path;
  const [, stem, ext] = /^(.*?)((?:\.[^./]+)?)$/.exec(path) as RegExpExecArray;
  let n = 2;
  while (taken(`${stem}-${n}${ext}`)) n++;
  return `${stem}-${n}${ext}`;
}
/** Where a file from the computer goes by itself. */
export function placeFor(name: string, files: readonly GameFile[]): string {
  const kind = kindOf(name);
  const assets = files.some((f) => f.path.startsWith('public/')) ? 'public/assets/' : 'assets/';
  return kind === 'code' || /\.(?:html?|md)$/i.test(name) ? name : extOf(name) === 'scene' ? `scenes/${name}` : assets + name;
}
/** The line that loads a file, as it is written in a scene. */
export function loadLine(path: string, size?: readonly [number, number]): string {
  const key = nameOf(path).replace(/\.[^.]+$/, '');
  const at = path.replace(/^(?:public|static)\//, '');
  const kind = kindOf(path);
  const how = { picture: 'image', sound: 'audio', video: 'video', font: 'font' }[kind as 'picture'];
  if (how === 'font') return `this.load.font(${JSON.stringify(key)}, ${JSON.stringify(at)}, "truetype");`;
  if (how) return `this.load.${how}(${JSON.stringify(key)}, ${JSON.stringify(at)});`;
  if (extOf(path) === 'svg') return `this.load.svg(${JSON.stringify(key)}, ${JSON.stringify(at)}${size ? `, { width: ${size[0]}, height: ${size[1]} }` : ''});`;
  if (/asset-pack|pack\.json$/i.test(path)) return `this.load.pack(${JSON.stringify(key)}, ${JSON.stringify(at)});`;
  return `this.load.${extOf(path) === 'json' ? 'json' : 'text'}(${JSON.stringify(key)}, ${JSON.stringify(at)});`;
}

/* ------------------------------------------------------------------- in and out of a zip -- */

const OWN = 'benchtop-game.json';
const LEFT_OUT = /(?:^|\/)(?:node_modules|\.git|\.vscode|\.idea|__MACOSX|\.DS_Store|Thumbs\.db|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)(?:\/|$)/;

/** Which file begins, when nothing says it. */
export function mainOf(files: readonly GameFile[]): string {
  const has = (p: string) => files.some((f) => f.path === p);
  if (has('index.html')) return 'index.html';
  const names = ['main', 'src/main', 'index', 'src/index', 'game', 'src/game', 'js/main', 'js/game', 'scripts/main'];
  for (const n of names) for (const e of ['ts', 'js', 'mjs', 'tsx', 'jsx']) if (has(`${n}.${e}`)) return `${n}.${e}`;
  const code = files.filter((f) => kindOf(f.path) === 'code');
  return (code.find((f) => /new\s+(?:Phaser\s*\.\s*)?Game\s*\(/.test(f.text ?? '')) ?? code[0])?.path ?? '';
}
function versionOf(files: readonly GameFile[]): Version {
  const text = (p: string) => files.find((f) => f.path === p)?.text ?? '';
  const m = /"phaser"\s*:\s*"[^\d"]*(\d+)/.exec(text('package.json')) ?? /phaser(?:@|\/|-|\.v?)(\d+)(?:\.\d+)*/i.exec(text('index.html'));
  if (m) return m[1] === '4' ? '4' : '3';
  // Scenes drawn in the editor are for Phaser 3.
  return files.some((f) => extOf(f.path) === 'scene') ? '3' : '4';
}

/** Files of a game as they come from the computer; one folder around everything is taken off. */
export function gameFrom(name: string, given: readonly { readonly path: string; readonly contents: Uint8Array }[]): Omit<Game, 'id' | 'changed'> {
  let all = given.map((f) => ({ ...f, path: tidy(f.path) ?? '' })).filter((f) => f.path && !LEFT_OUT.test(f.path));
  const top = all[0]?.path.split('/')[0];
  if (top && all.every((f) => f.path.startsWith(`${top}/`)) && !/^(?:assets|public|src|scenes|scripts|js)$/i.test(top)) all = all.map((f) => ({ ...f, path: f.path.slice(top.length + 1) }));
  const files = all.map((f) => fileOf(f.path, f.contents)).sort((a, b) => (a.path < b.path ? -1 : 1));
  if (!files.some((f) => kindOf(f.path) === 'code' || f.path === 'index.html')) throw new Error('There is no game in it: a game has at least one .js or .ts file.');
  let told: { name?: unknown; phaser?: unknown; main?: unknown } = {};
  try {
    told = JSON.parse(files.find((f) => f.path === OWN)?.text ?? '{}');
  } catch {
    // Without it the files say enough themselves.
  }
  const rest = files.filter((f) => f.path !== OWN);
  return {
    name: typeof told.name === 'string' && told.name ? told.name : name,
    phaser: told.phaser === '3' || told.phaser === '4' ? told.phaser : versionOf(rest),
    main: typeof told.main === 'string' && rest.some((f) => f.path === told.main) ? told.main : mainOf(rest),
    files: rest,
  };
}
export const openZip = (name: string, zip: Uint8Array): Omit<Game, 'id' | 'changed'> =>
  gameFrom(
    name,
    Object.entries(unzipSync(zip))
      .filter(([path]) => !path.endsWith('/'))
      .map(([path, contents]) => ({ path, contents })),
  );
/** Pictures and sounds are packed already. */
export const zipOf = (files: ReadonlyMap<string, Uint8Array>): Uint8Array => {
  const z: Zippable = {};
  for (const [path, contents] of files) z[path] = [contents, { level: /^(?:picture|sound|video)$/.test(kindOf(path)) ? 0 : 6 }];
  return zipSync(z);
};
export const packGame = (g: Game): Uint8Array =>
  zipOf(new Map([...g.files.map((f) => [f.path, contentsOf(f)] as const), [OWN, strToU8(`${JSON.stringify({ name: g.name, phaser: g.phaser, main: g.main }, null, 2)}\n`)]]));
