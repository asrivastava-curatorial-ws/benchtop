#!/usr/bin/env node
/**
 * Fetches and builds the web applications Benchtop bundles (editors, studios and players)
 * into vendor-dist/apps/<id>/, from which the desktop app serves them on an origin of their
 * own (benchtopapp://) and the web build copies them to dist/apps/.
 *
 * Every source is pinned: git repositories by commit, npm packages and release files by the
 * checksums in vendor/apps-lock.json (written once with --update-lock, then checked on every
 * run).  Every page gets a content security policy that forbids the network.
 *
 *   node scripts/vendor-apps.mjs              # all apps (cached work is reused)
 *   node scripts/vendor-apps.mjs sculptgl     # one or more apps by id
 *   node scripts/vendor-apps.mjs --update-lock
 *   node scripts/vendor-apps.mjs --list
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { crateNotices, writeFontCatalog, writeIconStandIns } from '../vendor/graphite/build.mjs';
import { iconSubset, prepareHost, relativeAssets } from '../vendor/pascal-editor/build.mjs';
import { phaserDocs } from './phaser-docs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'vendor-dist', 'apps');
const CACHE = join(ROOT, '.vendor-cache');
const LOCK_FILE = join(ROOT, 'vendor', 'apps-lock.json');
const args = process.argv.slice(2);
const UPDATE_LOCK = args.includes('--update-lock');
const lock = existsSync(LOCK_FILE) ? JSON.parse(readFileSync(LOCK_FILE, 'utf8')) : {};
const require = createRequire(join(ROOT, 'package.json'));

/** What a bundled page may load: its own files and what it makes itself, never the network. */
export const APP_POLICY = [
  "default-src 'self' blob: data:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline' blob: data:",
  "img-src 'self' blob: data:",
  "font-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: data:",
  "form-action 'none'",
  "base-uri 'self'",
].join('; ');

/* ------------------------------------------------------------------ helpers -- */

function run(command, argv, options = {}) {
  // npm, npx and pnpm are batch files on Windows, which only a shell can start (the arguments
  // given to them here are plain words, so nothing needs quoting).
  const shell = process.platform === 'win32' && /^(npm|npx|pnpm)$/.test(command);
  execFileSync(command, argv, { stdio: ['ignore', 'inherit', 'inherit'], shell, ...options });
}

function sha(algorithm, bytes, encoding = 'hex') {
  return createHash(algorithm).update(bytes).digest(encoding);
}

/** Checks `bytes` against the lock entry `key`, or records it with --update-lock. */
function verify(key, bytes) {
  const actual = `sha512-${sha('sha512', bytes, 'base64')}`;
  if (lock[key] === actual) return;
  if (!lock[key] && UPDATE_LOCK) {
    lock[key] = actual;
    return;
  }
  throw new Error(lock[key] ? `${key} does not match vendor/apps-lock.json (got ${actual}); refusing to use it.` : `${key} is not in vendor/apps-lock.json: run with --update-lock to record it.`);
}

/** curl rather than fetch: it follows the machine's proxy settings, which Node's fetch does not. */
async function download(url) {
  const target = join(CACHE, 'download.tmp');
  mkdirSync(CACHE, { recursive: true });
  run('curl', ['-sSfL', '--retry', '3', '--max-time', '600', '-o', target, url]);
  const bytes = readFileSync(target);
  rmSync(target, { force: true });
  return bytes;
}

/** An npm package version, checked against the lock and unpacked once into the cache. */
async function npm(name, version) {
  const key = `npm:${name}@${version}`;
  const folder = join(CACHE, 'npm', `${name.replace('/', '__')}@${version}`);
  const tarball = `${folder}.tgz`;
  if (!existsSync(join(folder, 'package', 'package.json'))) {
    mkdirSync(dirname(folder), { recursive: true });
    const url = `https://registry.npmjs.org/${name}/-/${basename(name)}-${version}.tgz`;
    const bytes = existsSync(tarball) ? readFileSync(tarball) : await download(url);
    verify(key, bytes);
    writeFileSync(tarball, bytes);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    run('tar', ['-xzf', tarball, '-C', folder]);
  } else {
    verify(key, readFileSync(tarball));
  }
  return join(folder, 'package');
}

/** A file published at a fixed address (a release), checked against the lock. */
async function file(url, name = basename(new URL(url).pathname)) {
  const key = `url:${url}`;
  const target = join(CACHE, 'files', name);
  const bytes = existsSync(target) ? readFileSync(target) : await download(url);
  verify(key, bytes);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
  return target;
}

/** A GitHub repository at one commit (git checks every object against the commit hash). */
function git(repo, commit, sparse) {
  const folder = join(CACHE, 'git', `${repo.replace('/', '__')}-${commit.slice(0, 12)}`);
  const head = () => {
    try {
      return existsSync(join(folder, '.git')) ? execFileSync('git', ['-C', folder, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() : '';
    } catch {
      return '';
    }
  };
  if (head() === commit) return folder;
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const g = (...argv) => run('git', ['-C', folder, ...argv]);
  g('init', '-q');
  // The files exactly as committed, also where Git is set to turn line ends into CRLF (as on
  // GitHub's Windows runners), so the edits below find what they look for.
  g('config', 'core.autocrlf', 'false');
  g('remote', 'add', 'origin', `https://github.com/${repo}.git`);
  if (sparse) {
    g('config', 'core.sparseCheckout', 'true');
    g('sparse-checkout', 'set', '--no-cone', ...sparse);
  }
  g('fetch', '-q', '--depth', '1', ...(sparse ? ['--filter=blob:none'] : []), 'origin', commit);
  g('-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD');
  if (head() !== commit) throw new Error(`${repo}: checked out ${head()}, wanted ${commit}`);
  return folder;
}

function copy(from, to, skip = () => false) {
  cpSync(from, to, {
    recursive: true,
    dereference: true,
    filter: (source) => {
      const rel = relative(from, source).split('\\').join('/');
      return rel === '' || !skip(rel, source);
    },
  });
}

function edit(path, ...changes) {
  let text = readFileSync(path, 'utf8');
  for (const [from, to] of changes) {
    const next = typeof from === 'string' ? text.split(from).join(to) : text.replace(from, to);
    if (next === text) throw new Error(`${relative(ROOT, path)}: nothing to change for ${String(from).slice(0, 80)}`);
    text = next;
  }
  writeFileSync(path, text);
}

/** Puts the no-network policy (and a referrer policy) first in a page's head. */
function seal(html) {
  let text = readFileSync(html, 'utf8');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${APP_POLICY}"><meta name="referrer" content="no-referrer">`;
  if (text.includes('http-equiv="Content-Security-Policy"')) text = text.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '');
  text = /<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (head) => `${head}${meta}`) : `${meta}${text}`;
  writeFileSync(html, text);
}

function pagesIn(folder) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.html?$/i.test(name)) found.push(path);
    }
  };
  walk(folder);
  return found;
}

/** Every licence file in a package folder (LICENSE, LICENSE-MIT, COPYING.md…), joined. */
function licenceFrom(folder) {
  return readdirSync(folder)
    .filter((name) => /^(licen[cs]e|copying)([-_.][\w.-]*)?$/i.test(name) && statSync(join(folder, name)).isFile())
    .sort()
    .map((name) => readFileSync(join(folder, name), 'utf8').trim())
    .join('\n\n----------------------------------------------------------------\n\n');
}

async function vite(config) {
  const { build } = await import(require.resolve('vite'));
  await build({ configFile: false, logLevel: 'warn', ...config });
}

/** A Vite plugin that collects the folders of the npm packages whose code is in the bundle. */
function bundledPackages(found) {
  return {
    name: 'benchtop-bundled-packages',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const path = id.replace(/^\0/, '').split('?')[0].split('\\').join('/');
          const at = path.lastIndexOf('/node_modules/');
          if (at < 0) continue;
          const [first, second] = path.slice(at + 14).split('/');
          if (first) found.add(path.slice(0, at + 14) + (first.startsWith('@') ? `${first}/${second}` : first));
        }
      }
    },
  };
}

/** One notice per package: its name, version and licence, then its licence files. */
function packageNotices(folders) {
  return [...folders]
    .map((folder) => ({ folder, meta: JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) }))
    .sort((a, b) => a.meta.name.localeCompare(b.meta.name))
    .map(
      ({ folder, meta }) =>
        `${meta.name} ${meta.version} (${typeof meta.license === 'string' ? meta.license : (meta.license?.type ?? 'see below')})\n\n${licenceFrom(folder) || `Licensed under ${meta.license ?? 'the terms in its package'}.`}`,
    );
}

/* ------------------------------------------------------------------ the apps -- */

/**
 * Each app: what it is (shown in Benchtop's About strip and the licence notice), and how to
 * make vendor-dist/apps/<id>/.  `entry` is the page Benchtop opens.
 */
const APPS = [
  {
    id: 'audiomass',
    name: 'AudioMass',
    licence: 'MIT',
    homepage: 'https://github.com/pkalogiros/AudioMass',
    entry: 'index.html',
    async make(out) {
      const src = git('pkalogiros/AudioMass', '21f5ee1362a47be6f0dbe6e4969a15e43d21b044');
      copy(join(src, 'src'), out, (rel) => /^(about\/|mp3\/|audiomass-server\.|audiomass\.appcache|index-cache\.html|index-final\.html|.*\.br$)/.test(rel));
      // Its home-screen icon is fetched from audiomass.co, which the page may not reach.
      edit(join(out, 'index.html'), ['<link rel="apple-touch-icon" href="https://audiomass.co/icon-app.png">', '']);
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(src));
      return { commit: '21f5ee1362a47be6f0dbe6e4969a15e43d21b044' };
    },
  },
  {
    id: 'motionity',
    name: 'Motionity',
    licence: 'MIT',
    homepage: 'https://github.com/alyssaxuu/motionity',
    entry: 'index.html',
    async make(out) {
      const commit = '5843fa14c2fabc72d1bcabf442acf6062ce71387';
      const src = git('alyssaxuu/motionity', commit);
      // Not its sample music (Pixabay tracks, 42 MB): your own audio files are added as before.
      copy(join(src, 'src'), out, (rel) => rel.startsWith('assets/audio/') || rel === 'assets/audio.wav');
      edit(join(out, 'js', 'init.js'), [/var audio_items = \[[\s\S]*?\n\];/, 'var audio_items = [];']);
      // The libraries it took from CDNs, from npm at the same versions.
      const lib = join(out, 'js', 'vendor');
      mkdirSync(lib, { recursive: true });
      const take = async (name, version, path, as) => cpSync(join(await npm(name, version), path), join(lib, as));
      await take('lottie-web', '5.9.6', 'build/player/lottie.min.js', 'lottie.min.js');
      await take('@simonwep/selection-js', '1.7.1', 'dist/selection.min.js', 'selection.min.js');
      await take('jquery', '3.5.1', 'dist/jquery.min.js', 'jquery.min.js');
      await take('@simonwep/pickr', '1.10.3', 'dist/pickr.min.js', 'pickr.min.js');
      await take('@simonwep/pickr', '1.10.3', 'dist/themes/nano.min.css', 'nano.min.css');
      await take('fabric', '4.6.0', 'dist/fabric.min.js', 'fabric.min.js');
      edit(
        join(out, 'index.html'),
        ['<link rel="preconnect" href="https://fonts.gstatic.com">', ''],
        ['<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">', ''],
        ['https://cdn.jsdelivr.net/npm/@simonwep/pickr/dist/themes/nano.min.css', 'js/vendor/nano.min.css'],
        ['https://cdnjs.cloudflare.com/ajax/libs/bodymovin/5.9.6/lottie.min.js', 'js/vendor/lottie.min.js'],
        ['https://cdn.jsdelivr.net/npm/@simonwep/selection-js/lib/selection.min.js', 'js/vendor/selection.min.js'],
        ['https://ajax.googleapis.com/ajax/libs/jquery/3.5.1/jquery.min.js', 'js/vendor/jquery.min.js'],
        ['https://cdn.jsdelivr.net/npm/@simonwep/pickr/dist/pickr.min.js', 'js/vendor/pickr.min.js'],
        ['https://cdnjs.cloudflare.com/ajax/libs/fabric.js/460/fabric.min.js', 'js/vendor/fabric.min.js'],
        // Web fonts come from Google: a stand-in that reports every font as loaded (the local fallbacks are used).
        ['<script src="https://ajax.googleapis.com/ajax/libs/webfont/1.6.26/webfont.js"></script>', '<script src="js/vendor/webfont-offline.js"></script>'],
        ['href="/favicon.ico"', 'href="favicon.ico"'],
      );
      writeFileSync(
        join(lib, 'webfont-offline.js'),
        "window.WebFont={load:function(o){o=o||{};setTimeout(function(){(o.google&&o.google.families||[]).forEach(function(f){o.fontactive&&o.fontactive(String(f).split(':')[0],'n4')});o.active&&o.active()},0)}};\n",
      );
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(src));
      return { commit };
    },
  },
  {
    id: 'svg-edit',
    name: 'SVG-Edit',
    licence: 'MIT (bundled parts: Apache-2.0, ISC, LGPL-3.0, X11)',
    homepage: 'https://github.com/SVG-Edit/svgedit',
    entry: 'index.html',
    async make(out) {
      const pkg = await npm('svgedit', '7.4.2');
      copy(join(pkg, 'dist', 'editor'), out, (rel) => rel.endsWith('.map'));
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(pkg));
      return { version: '7.4.2' };
    },
  },
  {
    id: 'grapesjs',
    name: 'GrapesJS',
    licence: 'BSD-3-Clause',
    homepage: 'https://github.com/GrapesJS/grapesjs',
    entry: 'index.html',
    async make(out) {
      const parts = [
        [
          'grapesjs',
          '0.23.9',
          [
            ['dist/grapes.min.js', 'grapes.min.js'],
            ['dist/css/grapes.min.css', 'grapes.min.css'],
          ],
        ],
        ['grapesjs-preset-webpage', '1.0.3', [['dist/index.js', 'preset-webpage.js']]],
        ['grapesjs-blocks-basic', '1.0.2', [['dist/index.js', 'blocks-basic.js']]],
        ['grapesjs-plugin-forms', '2.0.6', [['dist/index.js', 'plugin-forms.js']]],
        ['grapesjs-plugin-export', '1.0.12', [['dist/index.js', 'plugin-export.js']]],
      ];
      mkdirSync(out, { recursive: true });
      let licence = '';
      for (const [name, version, files] of parts) {
        const pkg = await npm(name, version);
        for (const [from, to] of files) cpSync(join(pkg, from), join(out, to));
        licence += `${name} ${version}\n\n${licenceFrom(pkg)}\n\n`;
      }
      copy(join(ROOT, 'vendor', 'grapesjs'), out);
      writeFileSync(join(out, 'LICENSE.txt'), licence);
      return { version: '0.23.9' };
    },
  },
  {
    id: 'threejs-editor',
    name: 'three.js editor',
    licence: 'MIT',
    homepage: 'https://threejs.org/editor/',
    entry: 'editor/index.html',
    async make(out) {
      const commit = '7e89746a687bb88271253698fa108b1dd59825d0'; // r187, the version Benchtop's own 3D tools use
      const src = git('mrdoob/three.js', commit, ['/editor/', '/build/', '/examples/jsm/', '/examples/fonts/', '/files/favicon.ico', '/LICENSE']);
      for (const part of ['editor', 'build', join('examples', 'jsm'), join('examples', 'fonts'), 'files']) {
        copy(join(src, part), join(out, part), (rel) => rel.endsWith('.map'));
      }
      // The editor caches itself with a service worker for offline use; Benchtop already is offline.
      edit(
        join(out, 'editor', 'index.html'),
        [/if \( 'serviceWorker' in navigator \)[\s\S]*?\n\t\t\t}\n/, ''],
        // The Draco encoder for "Export DRC" is loaded from a CDN; without it that export is left out.
        ['\t\t<script src="https://cdn.jsdelivr.net/gh/google/draco@1.5.7/javascript/draco_encoder.js"></script>\n', ''],
        // The path tracer (Realistic render mode) is imported at start-up from a CDN, so without these
        // the editor does not start at all: the same versions from npm, beside the editor.
        ['"https://cdn.jsdelivr.net/npm/three-gpu-pathtracer@0.0.23/build/index.module.js"', '"./lib/three-gpu-pathtracer.module.js"'],
        ['"https://cdn.jsdelivr.net/npm/three-mesh-bvh@0.7.4/build/index.module.js"', '"./lib/three-mesh-bvh.module.js"'],
      );
      const tracer = await npm('three-gpu-pathtracer', '0.0.23');
      const bvh = await npm('three-mesh-bvh', '0.7.4');
      mkdirSync(join(out, 'editor', 'lib'), { recursive: true });
      cpSync(join(tracer, 'build', 'index.module.js'), join(out, 'editor', 'lib', 'three-gpu-pathtracer.module.js'));
      cpSync(join(bvh, 'build', 'index.module.js'), join(out, 'editor', 'lib', 'three-mesh-bvh.module.js'));
      edit(join(out, 'editor', 'js', 'Menubar.File.js'), [/\t\/\/ Export DRC\n[\s\S]*?fileExportSubmenu\.add\( option \);\n\n/, '']);
      writeFileSync(
        join(out, 'LICENSE.txt'),
        `${licenceFrom(src)}\n\nthree-gpu-pathtracer 0.0.23 (editor/lib)\n\n${licenceFrom(tracer)}\n\nthree-mesh-bvh 0.7.4 (editor/lib)\n\n${licenceFrom(bvh)}\n`,
      );
      return { commit, version: 'r187' };
    },
  },
  {
    id: 'sculptgl',
    name: 'SculptGL',
    licence: 'MIT',
    homepage: 'https://github.com/stephomi/sculptgl',
    entry: 'index.html',
    async make(out) {
      const commit = '8e45dafc0f7906e5238dfffc1a2df742bd25f29d';
      const src = git('stephomi/sculptgl', commit);
      // Its webpack setup resolves bare imports from src/, lib/ and node_modules/ and reads shaders as
      // text.  Its libraries (gl-matrix, hammerjs, yagui, file-saver) are Benchtop's devDependencies,
      // so nothing from the checkout is installed or run.
      const roots = [join(src, 'src'), join(src, 'lib'), join(ROOT, 'node_modules')];
      const resolver = {
        name: 'sculptgl-modules',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id.startsWith('.') || id.startsWith('/') || id.startsWith('\0') || !importer) return null;
          for (const root of roots) {
            for (const candidate of [join(root, id), `${join(root, id)}.js`, join(root, id, 'index.js')]) {
              if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
            }
          }
          return null;
        },
        load(id) {
          if (id.endsWith('.glsl')) return `export default ${JSON.stringify(readFileSync(id, 'utf8'))};`;
          // zip.js is a plain script that hangs itself on `this`, which webpack treats as the module.
          if (id.endsWith(`${join('lib', 'zip.js')}`)) {
            const code = readFileSync(id, 'utf8').replace(/\}\)\(this\);\s*$/, '})(zipHost);');
            return `const zipHost = {};\n${code}\nexport const zip = zipHost.zip;\n`;
          }
          return null;
        },
      };
      await vite({
        root: src,
        base: './',
        plugins: [resolver],
        build: {
          outDir: out,
          emptyOutDir: false,
          minify: true,
          lib: { entry: join(src, 'main.js'), name: 'sculptgl', formats: ['umd'], fileName: () => 'sculptgl.js' },
        },
      });
      copy(join(src, 'app'), out, (rel) => rel === 'sculptgl.js.LICENSE.txt' || rel === 'authSuccess.html');
      cpSync(join(src, 'tools', 'index.release.html'), join(out, 'index.html'));
      // Open Sans from Google Fonts; the system's sans-serif is used instead.
      edit(join(out, 'index.html'), ["<link href='https://fonts.googleapis.com/css?family=Open+Sans:400,600' rel='stylesheet' type='text/css'>", '']);
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(src));
      return { commit };
    },
  },
  {
    id: 'tsl-node-editor',
    name: 'TSL Node Editor',
    licence: 'MIT',
    homepage: 'https://github.com/takahirox/tsl-node-editor',
    entry: 'index.html',
    async make(out) {
      const commit = 'db5c817c71e87c62141d414a8751ea6574d02e3f';
      const src = git('takahirox/tsl-node-editor', commit);
      // Built with Benchtop's own Vite (its React, three.js and the two TSL glTF packages are
      // Benchtop devDependencies, found from the checkout inside the repository).
      await vite({
        root: src,
        base: './',
        publicDir: join(src, 'public'),
        build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 6000, rollupOptions: { input: { main: join(src, 'index.html'), viewer: join(src, 'viewer.html') } } },
      });
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(src));
      return { commit };
    },
  },
  {
    id: 'excalidraw',
    name: 'Excalidraw',
    licence: 'MIT',
    homepage: 'https://github.com/excalidraw/excalidraw',
    entry: 'index.html',
    async make(out) {
      // The package exports only its entry points, so its folder is found from node_modules.
      const pkg = join(ROOT, 'node_modules', '@excalidraw', 'excalidraw');
      await vite({
        root: join(ROOT, 'vendor', 'excalidraw'),
        base: './',
        resolve: { dedupe: ['react', 'react-dom'] },
        define: { 'process.env.NODE_ENV': '"production"', 'process.env.IS_PREACT': '"false"' },
        build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 6000 },
      });
      // Its fonts, read from window.EXCALIDRAW_ASSET_PATH instead of a CDN.
      copy(join(pkg, 'dist', 'prod', 'fonts'), join(out, 'fonts'));
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(pkg));
      return { version: JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version };
    },
  },
  {
    id: 'playgrounds',
    name: 'Code playgrounds (p5.js, Paper.js, Maker.js, JSCAD, JSXGraph, Blockly)',
    licence: 'LGPL-2.1 (p5.js), MIT (Paper.js, JSCAD), Apache-2.0 (Maker.js, Blockly), MIT OR LGPL-3.0 (JSXGraph)',
    homepage: 'https://github.com/asrivastava-curatorial-ws/benchtop',
    entry: 'index.html',
    async make(out) {
      // Benchtop's own page around the npm packages in package.json; the libraries are bundled, never fetched.
      const src = join(ROOT, 'vendor', 'playgrounds');
      await vite({
        root: src,
        base: './',
        build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 8000, rollupOptions: { input: { main: join(src, 'index.html'), run: join(src, 'run.html') } } },
      });
      copy(join(ROOT, 'node_modules', 'blockly', 'media'), join(out, 'media'));
      const versions = {};
      const notices = [];
      for (const name of ['p5', 'paper', 'makerjs', '@jscad/modeling', 'jsxgraph', 'blockly', 'three']) {
        const pkg = join(ROOT, 'node_modules', ...name.split('/'));
        const meta = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
        versions[name] = meta.version;
        notices.push(`${name} ${meta.version} (${meta.license})\n\n${licenceFrom(pkg)}`);
      }
      writeFileSync(join(out, 'LICENSE.txt'), notices.join('\n\n================================================================\n\n'));
      return {
        version: Object.entries(versions)
          .map(([k, v]) => `${k}@${v}`)
          .join(', '),
      };
    },
  },
  {
    id: 'ruffle',
    name: 'Ruffle',
    licence: 'MIT OR Apache-2.0',
    homepage: 'https://ruffle.rs',
    entry: 'player.html',
    async make(out) {
      const pkg = await npm('@ruffle-rs/ruffle', '0.8.0');
      copy(pkg, out, (rel) => rel.endsWith('.map') || rel === 'package.json' || rel.endsWith('.d.ts') || rel.startsWith('README'));
      copy(join(ROOT, 'vendor', 'ruffle'), out);
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(pkg));
      return { version: '0.8.0' };
    },
  },
  {
    id: 'phaser',
    name: 'Phaser',
    licence: 'MIT',
    homepage: 'https://phaser.io',
    entry: 'player.html',
    async make(out) {
      // Both generations: 4 for games written in code, 3 for those drawn in Phaser Editor 3.
      const notices = [];
      for (const [name, version] of [
        ['phaser4', '4.3.0'],
        ['phaser3', '3.90.0'],
      ]) {
        const pkg = await npm('phaser', version);
        cpSync(join(pkg, 'dist', 'phaser.min.js'), join(out, `${name}.min.js`));
        writeFileSync(join(out, `${name}.json`), JSON.stringify(phaserDocs(join(pkg, 'types', 'phaser.d.ts'), version)));
        notices.push(`Phaser ${version} (MIT)\n\n${licenceFrom(pkg)}`);
      }
      copy(join(ROOT, 'vendor', 'phaser'), out);
      // The frame of a game has no origin, and WebKit then allows none of the page's files: the script stands in the page.
      edit(join(out, 'player.html'), ['<script src="player.js"></script>', `<script>\n${readFileSync(join(out, 'player.js'), 'utf8')}</script>`]);
      writeFileSync(join(out, 'LICENSE.txt'), notices.join('\n\n================================================================\n\n'));
      return { version: '4.3.0 and 3.90.0' };
    },
  },
  {
    id: 'phaser-editor',
    name: 'Phaser Editor 2D v3 (open-source client)',
    licence: 'MIT',
    homepage: 'https://github.com/PhaserEditor2D/PhaserEditor2D-v3',
    entry: 'index.html',
    async make(out) {
      const commit = '88ed4d11ae15a10fea60be67d245d3a6059cf60e';
      const src = join(git('PhaserEditor2D/PhaserEditor2D-v3', commit), 'source', 'editor');
      // In the order in which they build on each other. Not the plugin for the desktop shell, and not
      // Spine, whose runtime is not free software: spine.js stands in for its names.
      const plugins = [
        'colibri',
        'colibri.inspector',
        ...['resources', 'blocks', 'outline', 'webContentTypes', 'files', 'ide', 'phaser', 'pack', 'scene', 'animations', 'codemirror', 'images'].map((p) => `phasereditor2d.${p}`),
      ];
      const styles = [];
      const scripts = [];
      for (const id of plugins) {
        const from = join(src, 'plugins', id);
        const plugin = JSON.parse(readFileSync(join(from, 'plugin.json'), 'utf8'));
        copy(from, join(out, 'plugins', id), (rel) => /^(src|scripts\/phaser\.js)(\/|$)|\.(map|d\.ts|tsbuildinfo)$/.test(rel));
        styles.push(...(plugin.styles ?? []).map((s) => `plugins/${id}/${s}`));
        scripts.push(...plugin.scripts.map((s) => `plugins/${id}/${s}`));
        if (id === 'colibri') scripts.push('bridge.js');
        if (id === 'phasereditor2d.phaser') scripts.push('spine.js');
      }
      const main = (id) => join(out, 'plugins', id, '_out', `${id}.js`);
      edit(main('colibri'), ['`/editor/app/plugins/', '`plugins/']);
      edit(
        main('phasereditor2d.ide'),
        [/async playProject\(startScene\) \{/, 'async playProject(startScene) {\n                return window.benchtopPlay(startScene);'],
        // biome-ignore lint/suspicious/noTemplateCurlyInString: words of the program that is changed
        ['${this.isLicenseActivated() ? "Premium" : "Free"}', 'in Benchtop'],
        // biome-ignore lint/suspicious/noTemplateCurlyInString: words of the program that is changed
        ['${activated ? "Premium" : "Free"}', 'in Benchtop: the open-source client, by Arian Fornaris, MIT'],
      );
      edit(main('phasereditor2d.scene'), ['scene_1.ui.sceneobjects.SpineExtension.getInstance(), ', ''], [/\n\s+scene_1\.SCENE_OBJECT_SPINE_CATEGORY,/, '']);
      copy(join(src, 'static'), join(out, 'static'));
      cpSync(join(src, 'product.json'), join(out, 'product.json'));
      copy(join(ROOT, 'vendor', 'phaser-editor'), out);
      writeFileSync(
        join(out, 'index.html'),
        [
          '<!DOCTYPE html>',
          '<html lang="en">',
          '<head>',
          '<meta charset="utf-8">',
          '<title>Phaser Editor</title>',
          '<link rel="icon" href="static/favicon.png">',
          ...styles.map((s) => `<link rel="stylesheet" href="${s}">`),
          ...scripts.map((s) => `<script src="${s}"></script>`),
          '</head>',
          '<body></body>',
          '</html>',
          '',
        ].join('\n'),
      );
      const text = (...path) => readFileSync(join(src, 'plugins', ...path), 'utf8').trim();
      writeFileSync(
        join(out, 'LICENSE.txt'),
        [
          `Phaser Editor 2D v3, the open-source client, by Arian Fornaris (commit ${commit.slice(0, 7)}).\nBenchtop takes it with these changes: its server is replaced by bridge.js (Benchtop's own), Spine is left out, and playing and links go to Benchtop.\n\n${licenceFrom(join(src, '..', '..'))}`,
          `CodeMirror 5.65.16 (MIT)\n\n${text('phasereditor2d.codemirror', 'codemirror-5.65.16', 'lib', 'codemirror.js').split('\n').slice(0, 3).join('\n')}\n\nMIT License. Copyright (C) 2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others.`,
          'It also contains vanilla-picker (ISC, Andreas Borgen), expr-eval (MIT, Matthew Crumley), Showdown (MIT, Showdown Js), localForage (Apache-2.0, Mozilla), filesize (BSD-3-Clause, Jason Mulligan) and Phaser (MIT, Phaser Studio Inc.), each with its notice in its file.',
        ].join('\n\n================================================================\n\n'),
      );
      return { commit, version: JSON.parse(readFileSync(join(src, 'product.json'), 'utf8')).version };
    },
  },
  {
    id: 'swagger-editor',
    name: 'Swagger Editor',
    licence: 'Apache-2.0',
    homepage: 'https://github.com/swagger-api/swagger-editor',
    entry: 'index.html',
    async make(out) {
      const pkg = await npm('swagger-editor-dist', '4.14.8');
      copy(pkg, out, (rel) => rel.endsWith('.map') || rel === 'package.json' || rel.startsWith('README') || rel === 'index.js' || rel === 'absolute-path.js');
      // A static editor: no "Try it out" requests, no code generators or converters (those are web services).
      edit(join(out, 'index.html'), [
        'queryConfigEnabled: false,',
        'queryConfigEnabled: false, supportedSubmitMethods: [], swagger2GeneratorUrl: null, oas3GeneratorUrl: null, swagger2ConverterUrl: null, validatorUrl: null,',
      ]);
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(pkg));
      return { version: '4.14.8' };
    },
  },
  {
    id: 'adminer',
    name: 'Adminer',
    licence: 'Apache-2.0 OR GPL-2.0-only',
    homepage: 'https://www.adminer.org',
    entry: 'index.php',
    php: true,
    async make(out) {
      const version = '5.5.1';
      const commit = 'be0b989473ec2b929f581234505aed487cbaa5a1'; // tag v5.5.1, for the plugins and drivers
      mkdirSync(out, { recursive: true });
      cpSync(await file(`https://github.com/vrana/adminer/releases/download/v${version}/adminer-${version}.php`), join(out, 'adminer.php'));
      const src = git('vrana/adminer', commit, ['/plugins/', '/LICENSE']);
      // Every database driver plugin, and the plugins that work offline and need no settings
      // (not the ones that load editors from CDNs, call web services or write files elsewhere).
      const plugins = join(out, 'adminer-plugins');
      mkdirSync(plugins, { recursive: true });
      for (const name of readdirSync(join(src, 'plugins', 'drivers'))) if (name.endsWith('.php')) cpSync(join(src, 'plugins', 'drivers', name), join(plugins, name));
      for (const name of [
        'login-password-less',
        'version-noverify',
        'tables-filter',
        'dump-json',
        'dump-xml',
        'dump-zip',
        'dump-date',
        'dump-alter',
        'json-column',
        'pretty-json-column',
        'row-numbers',
        'dark-switcher',
        'edit-textarea',
        'enum-option',
        'foreign-system',
        'table-indexes-structure',
        'table-structure',
        'backward-keys',
        'before-unload',
        'edit-foreign',
      ])
        cpSync(join(src, 'plugins', `${name}.php`), join(plugins, `${name}.php`));
      copy(join(ROOT, 'vendor', 'adminer'), out);
      writeFileSync(join(out, 'LICENSE.txt'), licenceFrom(src));
      return { version, commit };
    },
  },
  {
    id: 'graphite',
    name: 'Graphite (offline build with open icons)',
    licence: 'Apache-2.0 OR MIT; icons Apache-2.0 (Material Design Icons); fonts OFL-1.1',
    homepage: 'https://github.com/GraphiteEditor/Graphite',
    entry: 'index.html',
    async make(out) {
      const commit = '4f0d8c7f4c7fcf558793e7b3646939cde880a5e2';
      const src = git('GraphiteEditor/Graphite', commit);
      run('git', ['-C', src, 'checkout', '-q', '--', '.']); // the edits below, from an earlier run, undone
      const target = process.env.BENCHTOP_GRAPHITE_TARGET ?? join(CACHE, 'graphite-target');
      const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_PROFILE_RELEASE_DEBUG: '0', CARGO_NET_GIT_FETCH_WITH_CLI: 'true', CARGO_TERM_COLOR: 'never' };
      // The editor is Rust compiled to WebAssembly.  Without Rust's WebAssembly target installed
      // (rustup target add wasm32-unknown-unknown), its standard library is built from rust-src.
      const sysroot = execFileSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).trim();
      const build = ['build', '--lib', '--package', 'graphite-wasm-wrapper', '--target', 'wasm32-unknown-unknown', '--release', '--locked', '--ignore-rust-version'];
      if (!existsSync(join(sysroot, 'lib', 'rustlib', 'wasm32-unknown-unknown', 'lib'))) {
        if (!existsSync(join(sysroot, 'lib', 'rustlib', 'src', 'rust', 'library'))) throw new Error('Graphite needs Rust for WebAssembly: rustup target add wasm32-unknown-unknown');
        build.push('-Zbuild-std=std,panic_abort');
        env.RUSTC_BOOTSTRAP = '1';
      }
      run('cargo', build, { cwd: src, env });
      // wasm-bindgen at the version Graphite pins, compiled from crates.io.
      const tools = join(CACHE, 'tools');
      const bindgen = join(tools, 'bin', process.platform === 'win32' ? 'wasm-bindgen.exe' : 'wasm-bindgen');
      const pinned = /wasm-bindgen = "=([\d.]+)"/.exec(readFileSync(join(src, 'Cargo.toml'), 'utf8'))?.[1];
      if (!pinned) throw new Error('Graphite: no pinned wasm-bindgen version in Cargo.toml');
      if (!existsSync(bindgen) || !execFileSync(bindgen, ['--version'], { encoding: 'utf8' }).includes(pinned)) {
        run('cargo', ['install', 'wasm-bindgen-cli', '--version', pinned, '--locked', '--root', tools], { env: { ...env, CARGO_TARGET_DIR: join(CACHE, 'tools-target') } });
        rmSync(join(CACHE, 'tools-target'), { recursive: true, force: true });
      }
      const front = join(src, 'frontend');
      const wasm = join(target, 'wasm32-unknown-unknown', 'release', 'graphite_wasm_wrapper.wasm');
      run(bindgen, ['--target', 'web', '--out-name', 'graphite_wasm_wrapper', '--out-dir', join(front, 'wrapper', 'pkg'), '--no-demangle', wasm]);
      // Graphite's icons and logos may be shipped only inside unmodified official builds, so they
      // are not fetched at all; open-licensed drawings stand in for every one.
      rmSync(join(src, 'branding'), { recursive: true, force: true });
      const mdi = JSON.parse(readFileSync(join(await npm('@iconify-json/mdi', '1.2.3'), 'icons.json'), 'utf8'));
      const icons = writeIconStandIns(src, mdi);
      // The frontend, changed only where it needs a server or the network.
      run('npm', ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: front });
      edit(
        join(front, 'vite.config.ts'),
        ['\t\t\tmode !== "native" && thirdPartyLicenses(),\n', ''], // made below from the crates actually compiled in
        ['\t\t\tmode !== "native" && serviceWorker(),\n', ''], // Benchtop is offline already
        ['\t\t{ source: "../branding/favicons", urlPrefix: "" },\n', ''],
      );
      edit(join(front, 'src', 'App.svelte'), [
        'if (!import.meta.env.DEV && import.meta.env.MODE !== "native" && "serviceWorker" in navigator) registerServiceWorker();',
        'void registerServiceWorker;',
      ]);
      edit(join(front, 'src', 'utility-functions', 'network.ts'), ['new URL(`/demo-artwork/', 'new URL(`demo-artwork/']);
      edit(join(front, 'src', 'stores', 'dialog.ts'), ['fetch("/third-party-licenses.txt")', 'fetch("third-party-licenses.txt")']);
      // The font menu previews each family from a Google Fonts stylesheet; the bundled files instead.
      edit(join(front, 'src', 'components', 'floating-menus', 'MenuList.svelte'), ['href={entry.font}', 'href={globalThis.benchtopFontPreview(entry.font)}']);
      edit(
        join(front, 'index.html'),
        // Its favicons are branded: an empty icon, so the browser does not ask for /favicon.ico.
        [/\t\t<link rel="apple-touch-icon"[^\n]*\n/, '\t\t<link rel="icon" href="data:," />\n'],
        [/\t\t<link rel="(?:icon|manifest|mask-icon)" (?!href="data:,")[^\n]*\n/g, ''],
        ['<script type="module" src="src/main.ts"></script>', '<script src="./benchtop-offline.js"></script>\n\t\t<script type="module" src="src/main.ts"></script>'],
      );
      // Fonts for text, in place of Google Fonts: Lato (Graphite's default), Source Sans Pro, Source Code Pro.
      const publicDir = join(front, 'public');
      mkdirSync(publicDir, { recursive: true });
      cpSync(join(ROOT, 'vendor', 'graphite', 'benchtop-offline.js'), join(publicDir, 'benchtop-offline.js'));
      const lato = join(git('google/fonts', '3be84ecb1cb6f259e6766badc72d86fcb28f5232', ['/ofl/lato/']), 'ofl', 'lato');
      const ttf = (name) =>
        readdirSync(join(front, 'node_modules', name, 'TTF'))
          .filter((file) => file.endsWith('.ttf'))
          .sort()
          .map((file) => join(front, 'node_modules', name, 'TTF', file));
      writeFontCatalog(
        publicDir,
        [
          { family: 'Lato', files: ['Thin', 'Light', 'Regular', 'Italic', 'Medium', 'Bold', 'BoldItalic', 'Black'].map((style) => join(lato, `Lato-${style}.ttf`)) },
          { family: 'Source Sans Pro', files: ttf('source-sans-pro') },
          { family: 'Source Code Pro', files: ttf('source-code-pro') },
        ],
        'https://fonts.benchtop.invalid/', // as in benchtop-offline.js
      );
      run(process.execPath, [join(front, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--base', './', '--outDir', out, '--emptyOutDir'], {
        cwd: front,
        env: { ...process.env, NODE_ENV: 'production' },
      });
      // The notices: Graphite's licence, the icons', the fonts', the packages bundled into its
      // page and every crate compiled into the editor.
      const rule = '\n\n----------------------------------------------------------------\n\n';
      const mdiNotice = `Material Design Icons by Pictogrammers (${icons} icons, drawn from @iconify-json/mdi 1.2.3)\nhttps://github.com/Templarian/MaterialDesign\nThe icons are licensed under the Apache License, Version 2.0 (its text is in LICENSE.txt).`;
      const latoNotice = `Lato (fonts/Lato-*.ttf), from github.com/google/fonts at 3be84ecb1cb6\n\n${readFileSync(join(lato, 'OFL.txt'), 'utf8').trim()}`;
      const bundled = ['svelte', '@fontsource/stix-two-math', 'source-sans-pro', 'source-code-pro'].map((name) => {
        const folder = join(front, 'node_modules', name);
        const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
        return `${name} ${version} (npm, ${license})\n\n${licenceFrom(folder) || `Licensed under ${license}.`}`;
      });
      writeFileSync(join(out, 'third-party-licenses.txt'), [mdiNotice, latoNotice, ...bundled, ...crateNotices(src, 'graphite-wasm-wrapper', env)].join(rule));
      writeFileSync(
        join(out, 'LICENSE.txt'),
        [
          `Graphite, built by Benchtop from github.com/GraphiteEditor/Graphite at ${commit}.\nGraphite's own icons and logos may be shipped only inside unmodified official builds, so this build leaves them out: Material Design Icons and a few simple shapes drawn for Benchtop stand in for them.  The fonts for text (Lato, Source Sans Pro, Source Code Pro) are under the SIL Open Font License 1.1.\nThe notices of every package, font and Rust crate in this build are in third-party-licenses.txt.`,
          licenceFrom(src),
          mdiNotice,
        ].join(rule),
      );
      return { commit, version: commit.slice(0, 7) };
    },
  },
  {
    id: 'pascal-editor',
    name: 'Pascal Editor',
    licence: 'MIT; icons from Iconify sets (Apache-2.0, ISC, MIT); Geist fonts OFL-1.1; web-ifc MPL-2.0',
    homepage: 'https://github.com/pascalorg/editor',
    entry: 'index.html',
    async make(out) {
      // The editor's app (a Next.js site) from the tag's commit, with its packages from npm at
      // the same version; Benchtop's own page (vendor/pascal-editor) stands in for Next.js and
      // for the server: scenes are kept in this browser's storage.
      const commit = '8b6c30a28a4e965a53b365dd855cc06a7ab46417';
      const src = git('pascalorg/editor', commit, ['/apps/editor/', '/LICENSE']);
      const hostSource = join(ROOT, 'vendor', 'pascal-editor');
      for (const name of ['package.json', 'pnpm-lock.yaml', '.npmrc']) cpSync(join(hostSource, name), join(src, name));
      run('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts', '--reporter=append-only'], { cwd: src });
      const host = prepareHost(src, hostSource);
      const iconSets = iconSubset(src, host);
      const req = createRequire(join(src, 'package.json'));
      const tailwind = req('@tailwindcss/postcss');
      const shim = (name) => join(host, 'shims', name);
      const packages = new Set();
      await vite({
        root: host,
        base: './',
        publicDir: join(src, 'apps', 'editor', 'public'),
        resolve: {
          alias: [
            { find: '@/lib/local-artifact-store', replacement: join(host, 'artifact-store.ts') },
            { find: /^@\//, replacement: `${join(src, 'apps', 'editor')}/` },
            { find: /^next\/image$/, replacement: shim('next-image.tsx') },
            { find: /^next\/link$/, replacement: shim('next-link.tsx') },
            { find: /^next\/navigation$/, replacement: shim('next-navigation.ts') },
            { find: /^next\/dist\/shared\/lib\/image-config-context\.shared-runtime$/, replacement: shim('next-image-config-context.ts') },
            { find: /^next\/dist\/shared\/lib\/image-config$/, replacement: shim('next-image-config.ts') },
            { find: /^next\/dist\/shared\/lib\/match-remote-pattern$/, replacement: shim('next-match-remote-pattern.ts') },
            { find: /^@webxr\/plugin(\/pascal-editor)?$/, replacement: shim('webxr.tsx') },
            { find: /^@pascal-app\/plugin-pool$/, replacement: shim('pool.tsx') },
            { find: /^\.\/share-panel$/, replacement: shim('share-panel.tsx') },
            { find: /^blob-stream$/, replacement: shim('blob-stream.ts') },
          ],
          dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@react-three/drei', 'zustand', '@iconify/react'],
        },
        plugins: [relativeAssets(), bundledPackages(packages)],
        css: { postcss: { plugins: [tailwind({ base: src })] } },
        define: { 'process.env.__NEXT_IMAGE_OPTS': 'undefined' },
        build: {
          outDir: out,
          emptyOutDir: true,
          chunkSizeWarningLimit: 50000,
          target: 'es2022',
          reportCompressedSize: false,
          rollupOptions: {
            // Next.js's "use client" markers mean nothing in a page built once.
            onwarn(warning, warn) {
              if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
            },
          },
        },
      });
      cpSync(join(src, 'apps', 'editor', 'app', 'favicon.ico'), join(out, 'favicon.ico'));
      // Decoders three.js loads for compressed models and textures, from the same package.
      const three = join(src, 'node_modules', 'three');
      cpSync(join(three, 'examples', 'jsm', 'libs', 'draco'), join(out, 'decoders', 'draco'), { recursive: true });
      cpSync(join(three, 'examples', 'jsm', 'libs', 'basis'), join(out, 'decoders', 'basis'), { recursive: true });
      const rule = '\n\n----------------------------------------------------------------\n\n';
      const geist = git('vercel/geist-font', 'ef2597cfc42f4797676df105517ccc0a1cfa6569', ['/LICENSE.txt']);
      const icons = iconSets.map((set) => {
        const folder = join(src, 'node_modules', '@iconify-json', set);
        const info = JSON.parse(readFileSync(join(folder, 'info.json'), 'utf8'));
        return `Icons: ${info.name} (Iconify set "${set}"), by ${info.author?.name ?? 'its authors'}, ${info.license?.title ?? info.license?.spdx}\n${info.license?.url ?? ''}`.trim();
      });
      writeFileSync(
        join(out, 'LICENSE.txt'),
        [
          `Pascal Editor, built by Benchtop from github.com/pascalorg/editor at ${commit} with its packages from npm.\nBenchtop's page stands in for the Next.js server: projects are kept in this app's storage on this computer, and sharing (which needs Pascal's servers) is left out.`,
          licenceFrom(src),
          `Geist and Geist Mono (fonts/)\n\n${readFileSync(join(geist, 'LICENSE.txt'), 'utf8').trim()}`,
          ...icons,
          'Draco and Basis Universal decoders (decoders/), from three.js: Apache-2.0, by Google and Binomial.',
          ...packageNotices(packages),
        ].join(rule),
      );
      return { commit, version: '1.1.6' };
    },
  },
  {
    id: 'opencut',
    name: 'OpenCut Classic',
    licence: 'MIT (bundled packages: see LICENSE.txt)',
    homepage: 'https://github.com/opencut-app/opencut-classic',
    entry: 'index.html',
    async make(out) {
      // The editor (a Next.js site) with Benchtop's page standing in for Next.js and its
      // server: sign-in, feedback, the blog and sound search need OpenCut's servers and are
      // left out; projects and media are kept in this app's storage.
      const commit = 'cf5e79e919144200294fb9fed22a222592a0aeea';
      const src = git('opencut-app/opencut-classic', commit, ['/apps/web/', '/LICENSE']);
      const hostSource = join(ROOT, 'vendor', 'opencut');
      for (const name of ['package.json', 'pnpm-lock.yaml', '.npmrc']) cpSync(join(hostSource, name), join(src, name));
      run('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts', '--reporter=append-only'], { cwd: src });
      const web = join(src, 'apps', 'web');
      const host = join(web, 'benchtop');
      rmSync(host, { recursive: true, force: true });
      cpSync(hostSource, host, { recursive: true, filter: (path) => !/(^|[\\/])(package\.json|pnpm-lock\.yaml|\.npmrc)$/.test(path) });
      const req = createRequire(join(src, 'package.json'));
      const tailwind = req('@tailwindcss/postcss');
      // Site-absolute paths to the editor's own files (flags, logos, shapes, fonts…) are made
      // relative: it is served from a folder.
      const names = readdirSync(join(web, 'public')).map((name) => name.replace(/[.]/g, '\\.'));
      const PUBLIC = new RegExp(`(["'\`])\\/(${names.join('|')})(?=[/"'\`?#])`, 'g');
      const relativeAssets = {
        name: 'benchtop-relative-assets',
        transform(code, id) {
          if (!/\.(m?[jt]sx?)$/.test(id.split('?')[0]) || id.includes('node_modules')) return null;
          PUBLIC.lastIndex = 0;
          if (!PUBLIC.test(code)) return null;
          PUBLIC.lastIndex = 0;
          return { code: code.replace(PUBLIC, '$1./$2'), map: null };
        },
      };
      const shim = (name) => join(host, 'shims', name);
      const packages = new Set();
      await vite({
        root: host,
        base: './',
        publicDir: join(web, 'public'),
        resolve: {
          alias: [
            { find: '@/feedback/components/feedback-popover', replacement: shim('empty.tsx') },
            { find: '@/changelog/components/changelog-notification', replacement: shim('empty.tsx') },
            { find: /^@\//, replacement: `${join(web, 'src')}/` },
            { find: /^next\/link$/, replacement: shim('next-link.tsx') },
            { find: /^next\/image$/, replacement: shim('next-image.tsx') },
            { find: /^next\/navigation$/, replacement: shim('next-navigation.ts') },
            { find: /^next\/script$/, replacement: shim('empty.tsx') },
            { find: /^next\/font\/google$/, replacement: shim('next-font-google.ts') },
            { find: /^@huggingface\/transformers$/, replacement: shim('transformers.ts') },
          ],
          dedupe: ['react', 'react-dom'],
        },
        plugins: [relativeAssets, bundledPackages(packages)],
        css: { postcss: { plugins: [tailwind({ base: web })] } },
        worker: { format: 'es', plugins: () => [relativeAssets] },
        build: {
          outDir: out,
          emptyOutDir: true,
          chunkSizeWarningLimit: 50000,
          target: 'es2022',
          reportCompressedSize: false,
          rollupOptions: {
            onwarn(warning, warn) {
              if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
            },
          },
        },
      });
      // Files for its web site rather than the editor.
      for (const name of ['_headers', 'browserconfig.xml', 'manifest.json', 'open-graph', 'landing-page-dark.png']) rmSync(join(out, name), { recursive: true, force: true });
      const rule = '\n\n----------------------------------------------------------------\n\n';
      writeFileSync(
        join(out, 'LICENSE.txt'),
        [
          `OpenCut Classic, built by Benchtop from github.com/opencut-app/opencut-classic at ${commit} with its packages from npm.\nBenchtop's page stands in for the Next.js server: projects and media are kept in this app's storage on this computer. Sign-in, feedback, sound search and automatic captions need OpenCut's servers or models from the internet and are left out.`,
          licenceFrom(src),
          ...packageNotices(packages),
        ].join(rule),
      );
      return { commit, version: commit.slice(0, 7) };
    },
  },
  {
    id: 'treegen',
    name: 'TreeGen Studio (ProcThreeTree)',
    licence: 'MIT (code), Apache-2.0 (its English tree model), CC BY 4.0 (its field reference data)',
    homepage: 'https://github.com/SamG-Coder/ProcThreeTree',
    entry: 'index.html',
    async make(out) {
      // TreeGen Studio and its ThreeJSTreeGen library, built from the source with Benchtop's own Vite
      // (three.js and fflate are Benchtop's; the editor's other packages come from npm, pinned in the lock).
      const commit = '8623be33d626b3e7d13900bdd4e1e981b9b01407'; // tag v2.19.0
      const src = git('SamG-Coder/ProcThreeTree', commit, ['/editor/', '/src/', '/docs/phenology/', '/LICENSE', '/README.md', '/package.json']);
      const packages = {
        lucide: await npm('lucide', '1.90.0'),
        '@comfyorg/fbx-exporter-three': await npm('@comfyorg/fbx-exporter-three', '1.0.2'),
        '@fontsource-variable/inter': await npm('@fontsource-variable/inter', '5.3.1'),
        '@fontsource-variable/noto-sans-bengali': await npm('@fontsource-variable/noto-sans-bengali', '5.3.1'),
        '@fontsource-variable/noto-sans-devanagari': await npm('@fontsource-variable/noto-sans-devanagari', '5.3.2'),
        '@fontsource/ibm-plex-mono': await npm('@fontsource/ibm-plex-mono', '5.3.2'),
      };
      const entryOf = (folder) => {
        const meta = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
        const dot = meta.exports?.['.'];
        const entry = (typeof dot === 'string' ? dot : (dot?.import?.default ?? dot?.import ?? dot?.default)) ?? meta.module ?? meta.main ?? 'index.js';
        return join(folder, typeof entry === 'string' ? entry : 'index.js');
      };
      const alias = Object.entries(packages).flatMap(([name, folder]) => {
        const quoted = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
        return [
          { find: new RegExp(`^${quoted}$`), replacement: entryOf(folder) },
          { find: new RegExp(`^${quoted}/`), replacement: `${folder}/` },
        ];
      });
      const { version } = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
      await vite({
        root: join(src, 'editor'),
        base: './',
        resolve: { alias },
        plugins: [{ name: 'treegen-version', transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('TREEGEN_VERSION_TOKEN', version) } }],
        build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 100000, chunkSizeWarningLimit: 60000, reportCompressedSize: false },
      });
      const rule = '\n\n----------------------------------------------------------------\n\n';
      const three = join(ROOT, 'node_modules', 'three');
      const fflate = join(ROOT, 'node_modules', 'fflate');
      writeFileSync(
        join(out, 'LICENSE.txt'),
        [
          `TreeGen Studio and ThreeJSTreeGen ${version} (${commit.slice(0, 7)}), https://github.com/SamG-Coder/ProcThreeTree, built by Benchtop from that source.`,
          licenceFrom(src),
          readFileSync(join(src, 'editor', 'tree-prompt', 'NOTICE.md'), 'utf8'),
          readFileSync(join(src, 'editor', 'tree-prompt', 'LICENSE-2.0.txt'), 'utf8'),
          readFileSync(join(src, 'src', 'studies', 'NOTICE.md'), 'utf8'),
          packageNotices([...Object.values(packages), three, fflate]),
        ]
          .flat()
          .join(rule),
      );
      return { commit, version };
    },
  },
  {
    id: 'office-editor',
    name: 'ranuts/document (ONLYOFFICE)',
    licence: 'AGPL-3.0',
    homepage: 'https://github.com/ranuts/document',
    entry: 'editor.html',
    async make(out) {
      // ranuts/document: the ONLYOFFICE word, spreadsheet and presentation editors running
      // entirely in the page, with the x2t converter in WebAssembly. Built here from its
      // source with Benchtop's own Vite (its build script also makes a web site, a service
      // worker and analytics, none of which belong here); the editors themselves come as the
      // compiled ONLYOFFICE 9.3 build the project ships under public/.
      const commit = 'cf4e9a7f10fd8581740f453c33c01900e94dbfdf'; // tag v0.0.9
      const src = git('ranuts/document', commit, [
        '/public/',
        '/lib/',
        '/packages/',
        '/styles/',
        '/types/',
        '/patches/',
        '/index.ts',
        '/editor.html',
        '/package.json',
        '/pnpm-lock.yaml',
        '/pnpm-workspace.yaml',
        '/tsconfig.json',
        '/vite-env.d.ts',
        '/LICENSE',
        '/NOTICE',
      ]);
      run('git', ['-C', src, 'checkout', '-q', '--', '.']);
      run('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts', '--reporter=append-only'], { cwd: src, env: { ...process.env, NODE_ENV: 'development' } });
      edit(
        join(src, 'index.ts'),
        // No service worker: Benchtop serves the files itself, offline.
        ["if ('serviceWorker' in navigator) {", 'if (false) {'],
        // No AI assistant: it needs model downloads or web services, which the page may not reach.
        ["import { createAgentEntry } from './lib/agent-entry';", 'const createAgentEntry = () => ({ toggle: () => {} });'],
        // No "install this web app" prompt (it also asks for a manifest that is not there).
        ["import('@khmyznikov/pwa-install').then(initPwaInstall, () => {});", 'void initPwaInstall;'],
      );
      edit(
        join(src, 'lib', 'embed-api.ts'),
        // Benchtop's toolbar asks for blank documents too, not only files to open.
        [
          "      case 'document:set-readonly':",
          "      case 'document:new':\n        await window.onCreateNew(String(payload.ext || '.docx'));\n        postToParent('document:opened', { readonly: getReadonlyMode() }, message.id);\n        break;\n\n      case 'document:set-readonly':",
        ],
        // And the open document's name, to offer the formats it can be saved in.
        ["postToParent('document:opened', { readonly: getReadonlyMode() }", "postToParent('document:opened', { readonly: getReadonlyMode(), fileName: getDocmentObj()?.fileName }"],
        [
          '{ readonly: getReadonlyMode(), hasDocument: Boolean(window.editor), dirty: hasUnsavedChanges() }',
          '{ readonly: getReadonlyMode(), hasDocument: Boolean(window.editor), dirty: hasUnsavedChanges(), fileName: getDocmentObj()?.fileName }',
        ],
      );
      // The editors' own frames start the converter's worker, so its address is made absolute
      // from this page's (the site serves it from its root; Benchtop from a folder).
      // The editors' own Save and "Download as" hand the file to Benchtop, which asks where to put it.
      edit(join(src, 'lib', 'onlyoffice', 'save-stream.ts'), [
        "    console.warn('Local save is disabled in iframe embed mode. Use document:save from the parent page.');\n    return;",
        "    window.parent.postMessage({ type: 'document:export', payload: { file, fileName: file.name, mimeType: file.type, size: file.size } }, '*');\n    return;",
      ]);
      edit(join(src, 'lib', 'onlyoffice', 'guards', 'x2t-worker.ts'), ["'/sdkjs/common/wasm/x2t/x2t.worker.js'", "new URL('./sdkjs/common/wasm/x2t/x2t.worker.js', document.baseURI).href"]);
      // The converter as plain WebAssembly: a page served by Benchtop gets no brotli decoding.
      const x2t = join(src, 'public', 'sdkjs', 'common', 'wasm', 'x2t');
      edit(join(x2t, 'x2t_helper.js'), ["x2t/x2t.wasm.br'", "x2t/x2t.wasm'"]);
      edit(join(x2t, 'x2t.worker.js'), ["new URL('x2t.wasm.br', self.location.href)", "new URL('x2t.wasm', self.location.href)"]);
      edit(join(src, 'editor.html'), ['    <link rel="manifest" href="manifest.json" />\n', ''], [/ (href|src)="\/(?!\/)/g, ' $1="./']);
      const packages = new Set();
      const aliases = [];
      for (const name of readdirSync(join(src, 'packages'))) {
        const manifest = JSON.parse(readFileSync(join(src, 'packages', name, 'package.json'), 'utf8'));
        for (const [subpath, entry] of Object.entries(manifest.exports ?? {})) {
          const specifier = manifest.name + (subpath === '.' ? '' : subpath.slice(1));
          const source = join(src, 'packages', name, entry.import.replace('./dist/', './src/').replace(/\.js$/, '.ts'));
          const pattern = specifier
            .split('*')
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('(.+)');
          aliases.push({ find: new RegExp(`^${pattern}$`), replacement: source.replace('*', '$1') });
        }
      }
      await vite({
        root: src,
        base: './',
        publicDir: join(src, 'public'),
        resolve: { alias: aliases },
        plugins: [bundledPackages(packages)],
        build: {
          outDir: out,
          emptyOutDir: true,
          chunkSizeWarningLimit: 50000,
          target: 'es2022',
          reportCompressedSize: false,
          rollupOptions: { input: join(src, 'editor.html') },
        },
      });
      // What only the web site uses: its pages, service workers, install manifest and crawler files.
      for (const name of readdirSync(join(src, 'public'))) {
        const keep = ['app-tokens.css', 'fonts', 'icons', 'libs', 'plugins.json', 'ran-fonts', 'ran-tokens.css', 'ranui-iife', 'sdkjs', 'theme-presentation.js', 'themes.json', 'web-apps'];
        if (!keep.includes(name)) rmSync(join(out, name), { recursive: true, force: true });
      }
      const wasm = join(out, 'sdkjs', 'common', 'wasm', 'x2t');
      writeFileSync(join(wasm, 'x2t.wasm'), brotliDecompressSync(readFileSync(join(wasm, 'x2t.wasm.br'))));
      rmSync(join(wasm, 'x2t.wasm.br'));
      const rule = '\n\n----------------------------------------------------------------\n\n';
      writeFileSync(
        join(out, 'LICENSE.txt'),
        [
          `ranuts/document ${commit.slice(0, 7)} (v0.0.9), https://github.com/ranuts/document, with the ONLYOFFICE editors (sdkjs, web-apps) 9.3 it ships.\nBenchtop builds it from that source with these changes: no service worker, no AI assistant, a "document:new" message for blank documents, and the x2t WebAssembly stored uncompressed.`,
          readFileSync(join(src, 'NOTICE'), 'utf8'),
          readFileSync(join(src, 'LICENSE'), 'utf8'),
          packageNotices(packages),
        ].join(rule),
      );
      return { commit, version: '0.0.9' };
    },
  },
];

/* --------------------------------------------------------------------- main -- */

async function main() {
  if (args.includes('--list')) {
    for (const app of APPS) console.log(`${app.id.padEnd(18)} ${app.name} (${app.licence})`);
    return;
  }
  const wanted = args.filter((a) => !a.startsWith('--'));
  const unknown = wanted.filter((id) => !APPS.some((app) => app.id === id));
  if (unknown.length) throw new Error(`Unknown app: ${unknown.join(', ')}`);
  mkdirSync(OUT, { recursive: true });
  for (const app of APPS) {
    if (wanted.length && !wanted.includes(app.id)) continue;
    const out = join(OUT, app.id);
    const marker = join(out, '.benchtop.json');
    console.log(`== ${app.id}`);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const source = await app.make(out);
    if (!app.php) for (const page of pagesIn(out)) seal(page);
    writeFileSync(
      marker,
      `${JSON.stringify({ id: app.id, name: app.name, licence: app.licence, homepage: app.homepage, entry: app.entry, ...source, licenceFile: existsSync(join(out, 'LICENSE.txt')) ? 'LICENSE.txt' : undefined }, null, 2)}\n`,
    );
  }
  if (UPDATE_LOCK) writeFileSync(LOCK_FILE, `${JSON.stringify(Object.fromEntries(Object.entries(lock).sort()), null, 2)}\n`);
  // The list the app reads to know what is bundled.
  const index = readdirSync(OUT)
    .filter((id) => existsSync(join(OUT, id, '.benchtop.json')))
    .map((id) => JSON.parse(readFileSync(join(OUT, id, '.benchtop.json'), 'utf8')));
  writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
