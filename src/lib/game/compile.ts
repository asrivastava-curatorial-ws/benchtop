/**
 * Makes a game ready for the page it runs in: TypeScript becomes JavaScript, every import is led to
 * the file it means, and what cannot work is said with its file and line before anything starts.
 */
import type { Node } from 'acorn';
import { contentsOf, extOf, folderOf, type Game, type GameFile, kindOf, type Message, PHASER, tidy, type Version } from './project';

/** What a page consists of. Modules know each other by "game/" and their path. */
export interface Page {
  /** The file with the Phaser that belongs to it; null when the game brings its own or uses none. */
  readonly phaser: string | null;
  readonly title: string;
  readonly modules: readonly { readonly path: string; readonly code: string }[];
  readonly scripts: readonly ({ readonly path: string; readonly module: true } | { readonly path: string; readonly code: string })[];
  readonly css: string;
  readonly body: string;
}
/** How an import is written: for the player inside Benchtop, or for files beside each other on a web server. */
export type Target = 'run' | 'site';

const NAMES =
  'AUTO Actions Animations BlendModes CANVAS Cache Cameras Class Core Curves DOM DOWN Data Display Events FOREVER Game GameObjects Geom HEADLESS Input LEFT LOG_VERSION Loader Math NONE Physics Plugins RIGHT Renderer Scale ScaleModes Scene Scenes Sound Structs Textures Tilemaps Time Tweens UP Utils VERSION WEBGL';
const PHASER_NAMES: Readonly<Record<Version, readonly string[]>> = { '3': `${NAMES} Create FX`.split(' '), '4': `${NAMES} Filters TintModes`.split(' ') };
/** import … from "phaser" gives what the script Phaser has put on the page. */
export const phaserModule = (v: Version): string => `const Phaser = window.Phaser;\nexport default Phaser;\nexport const { ${PHASER_NAMES[v].join(', ')} } = Phaser;\n`;

type Any = Node & Record<string, unknown>;
type Named = { readonly name: string; readonly line: number; readonly col: number };
interface Import {
  readonly spec: string;
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly col: number;
  readonly names: readonly Named[];
}
interface Read {
  readonly code: string;
  readonly imports: readonly Import[];
  readonly exports: ReadonlySet<string>;
  /** "export * from" another file: its names are not all known here. */
  readonly open: boolean;
  readonly meta: boolean;
}
class Wrong extends Error {
  constructor(
    text: string,
    readonly line: number,
    readonly col: number,
  ) {
    super(text);
  }
}
const nameIn = (n: Any): string => String((n.name as string | undefined) ?? (n.value as string | undefined) ?? '');
/** The names a pattern such as { a, b: [c] } declares. */
function declared(p: Any | null, into: Set<string>): void {
  if (!p) return;
  if (p.type === 'Identifier') into.add(nameIn(p));
  else if (p.type === 'ObjectPattern') for (const x of p.properties as Any[]) declared((x.type === 'RestElement' ? x.argument : x.value) as Any, into);
  else if (p.type === 'ArrayPattern') for (const x of p.elements as (Any | null)[]) declared(x, into);
  else if (p.type === 'AssignmentPattern') declared(p.left as Any, into);
  else if (p.type === 'RestElement') declared(p.argument as Any, into);
}

/** One file as JavaScript; its lines stay where they are. */
async function readCode(path: string, source: string, module: boolean): Promise<Read> {
  let code = source;
  const ext = extOf(path);
  if (ext === 'ts' || ext === 'tsx' || ext === 'jsx') {
    const { transform } = await import('sucrase');
    try {
      code = transform(source, {
        transforms: [...(ext === 'jsx' ? [] : ['typescript' as const]), ...(ext === 'ts' ? [] : ['jsx' as const])],
        disableESTransforms: true,
        production: true,
      }).code;
    } catch (e) {
      const m = /^(?:Error transforming [^:]*: )?([\s\S]*?)\s*\((\d+):(\d+)\)$/.exec(e instanceof Error ? e.message : String(e));
      throw new Wrong(m ? m[1] : String(e), Number(m?.[2] ?? 1), Number(m?.[3] ?? 1));
    }
  }
  const { parse } = await import('acorn');
  let tree: Any;
  try {
    tree = parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', locations: true, allowHashBang: true }) as unknown as Any;
  } catch (e) {
    const at = (e as { loc?: { line: number; column: number } }).loc;
    throw new Wrong((e instanceof Error ? e.message : String(e)).replace(/\s*\(\d+:\d+\)$/, ''), at?.line ?? 1, (at?.column ?? 0) + 1);
  }
  const imports: Import[] = [];
  const exports = new Set<string>();
  let open = false;
  let meta = false;
  const place = (n: Any) => ({ line: n.loc?.start.line ?? 1, col: (n.loc?.start.column ?? 0) + 1 });
  const from = (source: Any, names: Named[]) => imports.push({ spec: String(source.value), start: source.start, end: source.end, ...place(source), names });
  for (const n of tree.body as Any[]) {
    if (n.type === 'ImportDeclaration')
      from(
        n.source as Any,
        (n.specifiers as Any[]).flatMap((s) =>
          s.type === 'ImportSpecifier' ? [{ name: nameIn(s.imported as Any), ...place(s) }] : s.type === 'ImportDefaultSpecifier' ? [{ name: 'default', ...place(s) }] : [],
        ),
      );
    else if (n.type === 'ExportAllDeclaration') {
      if (n.exported) exports.add(nameIn(n.exported as Any));
      else open = true;
      from(n.source as Any, []);
    } else if (n.type === 'ExportDefaultDeclaration') exports.add('default');
    else if (n.type === 'ExportNamedDeclaration') {
      for (const s of n.specifiers as Any[]) exports.add(nameIn(s.exported as Any));
      if (n.source)
        from(
          n.source as Any,
          (n.specifiers as Any[]).map((s) => ({ name: nameIn(s.local as Any), ...place(s) })),
        );
      const d = n.declaration as Any | null;
      if (d?.type === 'VariableDeclaration') for (const v of d.declarations as Any[]) declared(v.id as Any, exports);
      else if (d) exports.add(nameIn(d.id as Any));
    }
  }
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object' && typeof (v as Any).type === 'string') {
      const n = v as Any;
      if (n.type === 'ImportExpression' && (n.source as Any).type === 'Literal') from(n.source as Any, []);
      if (n.type === 'MetaProperty') meta = true;
      for (const k in n) if (k !== 'loc') walk(n[k]);
    }
  };
  if (/\bimport\s*[(.]/.test(code)) walk(tree.body);
  return { code, imports, exports, open, meta };
}

/** What a web server calls the folder "public" is the game's own place. */
export const servedAs = (path: string): string => path.replace(/^(?:public|static)\//, '');
const jsName = (path: string): string => (extOf(path) === 'js' || extOf(path) === 'mjs' ? path : /\.(?:[cm]?[jt]sx?)$/i.test(path) ? path.replace(/\.[^.]+$/, '.js') : `${path}.js`);
/** "../a/b.js" as seen from another file. */
function relative(from: string, to: string): string {
  const a = folderOf(from).split('/').filter(Boolean);
  const b = to.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  return `${a.length ? '../'.repeat(a.length) : './'}${b.join('/')}`;
}
const outward = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
/** Addresses in a style sheet as seen from the page. */
const cssFor = (css: string, folder: string): string =>
  css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g, (all, q: string, u: string) => {
    if (outward.test(u) || u.startsWith('#')) return all;
    const t = tidy(u.startsWith('/') ? u : `${folder}/${u}`);
    return t ? `url(${q}${servedAs(t)}${q})` : all;
  });

/* ---------------------------------------------------------------------- a page of its own -- */

interface Tag {
  readonly line: number;
  readonly attrs: ReadonlyMap<string, string>;
  readonly inside: string;
  /** The line on which what is inside begins. */
  readonly at: number;
}
const lineAt = (text: string, i: number): number => text.slice(0, i).split('\n').length;
function attrsOf(text: string): Map<string, string> {
  const all = new Map<string, string>();
  for (const m of text.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) all.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
  return all;
}
function readPage(html: string): { title: string; scripts: Tag[]; styles: Tag[]; links: Tag[]; body: string } {
  const plain = html.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const tags = (name: string): Tag[] =>
    [...plain.matchAll(new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)</${name}\\s*>`, 'gi'))].map((m) => ({
      line: lineAt(plain, m.index),
      attrs: attrsOf(m[1]),
      inside: m[2],
      at: lineAt(plain, m.index + m[0].indexOf('>') + 1),
    }));
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body|$)/i.exec(plain)?.[1] ?? (/<(?:html|head)\b/i.test(plain) ? '' : plain);
  return {
    title: (tags('title')[0]?.inside ?? '').trim(),
    scripts: tags('script'),
    styles: tags('style'),
    links: [...plain.matchAll(/<link\b([^>]*)>/gi)].map((m) => ({ line: lineAt(plain, m.index), attrs: attrsOf(m[1]), inside: '', at: 0 })),
    body: body
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<link\b[^>]*>/gi, '')
      .trim(),
  };
}

/* ------------------------------------------------------------------------------ all of it -- */

export async function compile(game: Pick<Game, 'name' | 'files' | 'main' | 'phaser'>, target: Target = 'run'): Promise<{ page: Page | null; messages: Message[] }> {
  const messages: Message[] = [];
  const say = (file: string, line: number, text: string, kind: Message['kind'] = 'error', col?: number) => messages.push({ file, line, kind, text, ...(col ? { col } : {}) });
  const files = new Map(game.files.map((f) => [f.path, f]));
  const modules: { path: string; code: string }[] = [];
  const scripts: Page['scripts'][number][] = [];
  /** What has been read; files may name each other, so names are looked at when all are here. */
  const read = new Map<string, Read | null>();
  const waiting: string[] = [];
  const named: { readonly from: string; readonly i: Import; readonly to: string }[] = [];
  const styles: string[] = [];
  /** Names a page gives to addresses itself. */
  const known = new Map<string, string>();
  let phaser: Version | 'own' | null = null;
  const out = (path: string) => (target === 'run' ? path : jsName(path));
  const address = (from: string, to: string) => (target === 'run' ? `game/${to}` : to === 'phaser' ? 'phaser' : relative(from, out(to)));

  const lookFor = (path: string): string | null => {
    const tries = [
      path,
      ...['ts', 'tsx', 'js', 'mjs', 'jsx', 'json'].map((e) => `${path}.${e}`),
      path.replace(/\.js$/, '.ts'),
      path.replace(/\.jsx?$/, '.tsx'),
      `${path}/index.ts`,
      `${path}/index.js`,
      `public/${path}`,
    ];
    return tries.find((p) => files.has(p)) ?? null;
  };
  /** The file an import means; says so when there is none. */
  const resolve = (from: string, i: Import): string | null => {
    const spec = i.spec.replace(/[?#].*$/, '');
    const wrong = (text: string) => {
      say(from, i.line, text, 'error', i.col);
      return null;
    };
    if (i.spec === 'phaser') return 'phaser';
    if (/^phaser\//.test(i.spec)) return wrong(`“${i.spec}” is one part of Phaser: here Phaser comes in one piece, so write from "phaser".`);
    if (outward.test(spec)) return wrong('A game runs without the network here: save this file into the game and import it with "./" and its name.');
    if (known.has(spec)) return known.get(spec) as string;
    if (!/^\.{0,2}\//.test(spec)) {
      const near = lookFor(spec);
      return wrong(
        near
          ? `Write "${relative(from, near)}" for this file: names without "./" in front are for libraries.`
          : `There is no library “${spec}” here: only "phaser" is built in. Put the library’s file into the game and import it with "./" and its name.`,
      );
    }
    const path = tidy(spec.startsWith('/') ? spec : `${folderOf(from)}/${spec}`);
    const found = path && lookFor(path);
    if (found) return found;
    const other = path && [...files.keys()].find((p) => p.toLowerCase().replace(/\.[^./]+$/, '') === path.toLowerCase().replace(/\.[^./]+$/, ''));
    return wrong(other ? `There is no ${path}, but there is ${other}: capital letters count.` : `There is no file ${path ?? spec} in the game.`);
  };
  /** A module will be there, once. */
  const need = (path: string): void => {
    if (read.has(path)) return;
    read.set(path, null);
    waiting.push(path);
  };
  const add = async (path: string, source: string): Promise<Read | null> => {
    let r: Read;
    try {
      r = await readCode(path, source, true);
    } catch (e) {
      if (!(e instanceof Wrong)) throw e;
      say(path, e.line, e.message, 'error', e.col);
      return null;
    }
    // From the last to the first, so that the places before stay right.
    let code = r.code;
    for (const i of [...r.imports].sort((a, b) => b.start - a.start)) {
      const file = resolve(path, i);
      if (!file) continue;
      const to = file + (/\?(?:raw|url)$/.exec(i.spec)?.[0] ?? '');
      code = `${code.slice(0, i.start)}${JSON.stringify(address(path, to))}${code.slice(i.end)}`;
      if (to === 'phaser') phaser ??= game.phaser;
      need(to);
      named.push({ from: path, i, to });
    }
    // What the tools for web pages put there.
    if (r.meta && /\bimport\.meta\.env\b/.test(code)) code = `import.meta.env ??= { DEV: false, PROD: true, MODE: "production", BASE_URL: "./" };${code}`;
    modules.push({ path: out(path), code });
    return r;
  };
  const constant = (path: string, value: string): Read => {
    modules.push({ path: out(path), code: `export default ${value};\n` });
    return { code: '', imports: [], exports: new Set(['default']), open: false, meta: false };
  };
  const take = async (path: string): Promise<Read | null> => {
    if (path === 'phaser') {
      modules.push({ path: target === 'run' ? 'phaser' : 'phaser-module.js', code: phaserModule(phaser === '3' || phaser === '4' ? phaser : game.phaser) });
      return null;
    }
    const m = /^(.*)\?(raw|url)$/.exec(path);
    const f = files.get(m?.[1] ?? path) as GameFile;
    if (m) return constant(path, m[2] === 'raw' ? JSON.stringify(f.text ?? '') : JSON.stringify(servedAs(f.path)));
    if (kindOf(path) === 'code') return add(path, f.text ?? '');
    if (extOf(path) === 'json')
      try {
        return constant(path, JSON.stringify(JSON.parse(f.text ?? '')));
      } catch (e) {
        say(path, 1, `This is not JSON: ${e instanceof Error ? e.message : e}`);
        return null;
      }
    if (extOf(path) === 'css') {
      styles.push(cssFor(f.text ?? '', folderOf(path)));
      return constant(path, '""');
    }
    // A picture or a sound imported by a script stands for its address.
    return constant(path, JSON.stringify(servedAs(path)));
  };
  /** Names that are imported and not there. */
  const check = ({ from, i, to }: (typeof named)[number]) => {
    const all = to === 'phaser' ? (phaser === 'own' || !phaser ? null : new Set(['default', ...PHASER_NAMES[phaser]])) : read.get(to)?.open ? null : read.get(to)?.exports;
    if (!all) return;
    for (const n of i.names) {
      if (all.has(n.name)) continue;
      const what =
        to === 'phaser'
          ? `Phaser ${phaser} has no “${n.name}” at its top: it may be inside Phaser.GameObjects, Phaser.Math, Phaser.Physics or another part.`
          : all.size
            ? `${to} gives no “${n.name}”; it exports ${[...all].map((x) => (x === 'default' ? 'a default (import it without { })' : `“${x}”`)).join(', ')}.`
            : `${to} exports nothing: write export in front of what other files need.`;
      say(from, n.line, what, 'error', n.col);
    }
  };
  /** A script of the old kind: no imports, everything it declares is everybody's. */
  const classic = async (path: string, source: string) => {
    try {
      const r = await readCode(path, source, false);
      scripts.push({ path: out(path), code: r.code });
      if (/\bPhaser\b/.test(r.code)) phaser ??= game.phaser;
    } catch (e) {
      if (!(e instanceof Wrong)) throw e;
      const module = /'import' and 'export' may appear only/.test(e.message);
      say(path, e.line, module ? 'Scripts with import or export are modules: write type="module" in the page’s <script>.' : e.message, 'error', e.col);
    }
  };

  /** Modules written in the page itself. */
  const inPage = new Set<string>();
  let title = game.name;
  let body = '';
  const main = files.get(game.main);
  if (!main) say('', 0, game.files.length ? 'Choose the script with which the game begins: Files, “The game begins with this file”.' : 'There are no files yet.');
  else if (extOf(game.main) === 'html') {
    const page = readPage(main.text ?? '');
    const folder = folderOf(game.main);
    const own = (src: string) => {
      const t = tidy(src.startsWith('/') ? src.slice(1) : `${folder}/${src.replace(/[?#].*$/, '')}`);
      return t ? lookFor(t) : null;
    };
    title = page.title || title;
    body = page.body;
    for (const l of page.links) {
      if (!/\bstylesheet\b/i.test(l.attrs.get('rel') ?? '')) continue;
      const href = l.attrs.get('href') ?? '';
      const f = outward.test(href) ? null : own(href);
      if (f) styles.push(cssFor(files.get(f)?.text ?? '', folderOf(f)));
      else say(game.main, l.line, outward.test(href) ? `${href} is left out: a game runs without the network here.` : `There is no ${href} in the game.`, 'warning');
    }
    for (const s of page.styles) styles.push(cssFor(s.inside, folder));
    for (const s of page.scripts)
      if (s.attrs.get('type') === 'importmap')
        try {
          for (const [name, to] of Object.entries((JSON.parse(s.inside) as { imports?: Record<string, string> }).imports ?? {})) {
            const f = outward.test(to) ? null : own(to);
            if (f && name !== 'phaser') known.set(name, f);
          }
        } catch {
          say(game.main, s.line, 'This import map is not JSON.', 'warning');
        }
    let n = 0;
    for (const s of page.scripts) {
      const type = s.attrs.get('type') ?? '';
      const src = s.attrs.get('src');
      const module = type === 'module';
      if (type && !module && !/javascript|ecmascript/i.test(type)) continue;
      if (src !== undefined) {
        const f = outward.test(src) ? null : own(src);
        if (f && /(?:^|\/)phaser[^/]*\.js$/i.test(f)) {
          // The game's own Phaser goes before the ones that come with Benchtop.
          phaser = 'own';
          scripts.push({ path: out(f), code: files.get(f)?.text ?? '' });
        } else if (f && module) {
          need(f);
          scripts.push({ path: out(f), module: true });
        } else if (f) await classic(f, files.get(f)?.text ?? '');
        else if (/phaser[^/]*\.js|phaser@/i.test(src)) phaser = game.phaser;
        else say(game.main, s.line, outward.test(src) ? `${src} is on the network: save it into the game and name it here.` : `There is no ${src} in the game.`);
        continue;
      }
      // Its lines are counted as they stand in the page.
      const code = '\n'.repeat(s.at - 1) + s.inside;
      if (!module) await classic(game.main, code);
      else {
        const path = n++ ? `${game.main}.${n}.js` : `${game.main}.js`;
        inPage.add(path);
        await add(path, code);
        scripts.push({ path: out(path), module: true });
      }
    }
    if (!scripts.length) say(game.main, 1, 'This page has no script: the game would never begin.');
  } else {
    need(game.main);
    phaser ??= game.phaser;
    scripts.push({ path: out(game.main), module: true });
  }
  for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) read.set(path, await take(path));
  named.forEach(check);
  messages.forEach((m, i) => {
    if (inPage.has(m.file)) messages[i] = { ...m, file: game.main };
  });
  messages.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'error' ? -1 : 1));
  if (messages.some((m) => m.kind === 'error')) return { page: null, messages };
  return {
    page: { phaser: phaser === 'own' || !phaser ? null : PHASER[phaser as Version].file, title, modules, scripts, css: styles.join('\n'), body },
    messages,
  };
}

/** The files a running game may ask for, by the address it uses. */
export const served = (files: readonly GameFile[]): { path: string; contents: Uint8Array }[] => {
  const all = new Map<string, Uint8Array>();
  for (const f of files) all.set(f.path, contentsOf(f));
  for (const f of files) if (servedAs(f.path) !== f.path) all.set(servedAs(f.path), contentsOf(f));
  return [...all].map(([path, contents]) => ({ path, contents }));
};
