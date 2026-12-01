/**
 * Steps of Benchtop's build of Pascal Editor (scripts/vendor-apps.mjs runs them): the icons
 * the editor names, taken from the installed Iconify sets so none is fetched from
 * api.iconify.design, and the files its Tailwind styles and TypeScript settings expect.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Icons newer than the installed sets, drawn with the nearest one the set has. */
const STAND_INS = { 'lucide:scribble': ['line-squiggle', 'pencil-line'] };

/** Files of this folder that are not part of the page Benchtop builds. */
const BUILD_FILES = new Set(['build.mjs', 'package.json', 'pnpm-lock.yaml', '.npmrc']);

/**
 * Writes <host>/iconify-icons.json with every icon "set:name" the editor's sources mention.
 * Returns the sets used, for the licence notices.
 */
export function iconSubset(src, host) {
  const setsDir = join(src, 'node_modules', '@iconify-json');
  const sets = readdirSync(setsDir);
  const pattern = new RegExp(`['"\`](${sets.map((s) => s.replace(/-/g, '\\-')).join('|')}):([a-z0-9]+(?:-[a-z0-9]+)*)['"\`]`, 'g');
  const roots = [
    'node_modules/@pascal-app/editor/src',
    'node_modules/@pascal-app/viewer/dist',
    'node_modules/@pascal-app/nodes/dist',
    'node_modules/@pascal-app/core/dist',
    'apps/editor/components',
    'apps/editor/lib',
    'apps/editor/app',
  ].map((root) => join(src, root));
  const wanted = new Map();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(tsx?|jsx?|mjs)$/.test(name)) for (const m of readFileSync(path, 'utf8').matchAll(pattern)) wanted.set(`${m[1]}:${m[2]}`, [m[1], m[2]]);
    }
  };
  for (const root of roots) if (existsSync(root)) walk(root);
  const out = new Map();
  const missing = [];
  for (const [prefix, name] of wanted.values()) {
    const data = JSON.parse(readFileSync(join(setsDir, prefix, 'icons.json'), 'utf8'));
    let entry = data.icons[name];
    let alias = null;
    if (!entry && data.aliases?.[name]) {
      alias = data.aliases[name];
      entry = data.icons[alias.parent];
    }
    if (!entry) {
      const stand = (STAND_INS[`${prefix}:${name}`] ?? []).find((other) => data.icons[other]);
      if (!stand) {
        missing.push(`${prefix}:${name}`);
        continue;
      }
      alias = { parent: stand };
      entry = data.icons[stand];
    }
    const set = out.get(prefix) ?? { prefix, icons: {}, aliases: {}, width: data.width, height: data.height };
    if (alias) {
      set.icons[alias.parent] = entry;
      set.aliases[name] = alias;
    } else set.icons[name] = entry;
    out.set(prefix, set);
  }
  if (missing.length) throw new Error(`Pascal Editor names icons the installed Iconify sets lack: ${missing.join(', ')}`);
  writeFileSync(join(host, 'iconify-icons.json'), JSON.stringify([...out.values()]));
  return [...out.keys()].sort();
}

/**
 * Puts Benchtop's page for the editor (this folder) in <src>/benchtop, with the editor's
 * styles (its Tailwind sources pointed at the published packages) and fonts, and the
 * TypeScript settings its files extend.  Returns the page's folder.
 */
export function prepareHost(src, hostSource) {
  const host = join(src, 'benchtop');
  rmSync(host, { recursive: true, force: true });
  cpSync(hostSource, host, { recursive: true, filter: (path) => !BUILD_FILES.has(path.split(/[\\/]/).pop()) });
  const sources = ['../node_modules/@pascal-app/viewer/dist', '../node_modules/@pascal-app/editor/src', '../node_modules/@pascal-app/nodes/dist', '../apps/editor/components', '../apps/editor/lib', './'];
  const css = readFileSync(join(src, 'apps', 'editor', 'app', 'globals.css'), 'utf8').replace(/^@source .*\n/gm, '');
  const theme = '@import "@pascal-app/viewer/ui/theme.css";';
  if (!css.includes(theme)) throw new Error('Pascal Editor: globals.css no longer imports the viewer theme');
  writeFileSync(join(host, 'pascal.css'), css.replace(theme, `${theme}\n${sources.map((s) => `@source "${s}";`).join('\n')}`));
  cpSync(join(src, 'apps', 'editor', 'app', 'fonts'), join(host, 'fonts'), { recursive: true });
  // The editor's tsconfig files extend the monorepo's own settings package, which is not
  // published, and point at its packages; the published ones are used here.
  const settings = join(src, 'node_modules', '@pascal', 'typescript-config');
  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'package.json'), JSON.stringify({ name: '@pascal/typescript-config', private: true }));
  const options = {
    compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', isolatedModules: true, esModuleInterop: true, resolveJsonModule: true, allowJs: true, strict: true, skipLibCheck: true },
  };
  for (const name of ['base', 'nextjs', 'react-library']) writeFileSync(join(settings, `${name}.json`), JSON.stringify(options));
  writeFileSync(join(src, 'apps', 'editor', 'tsconfig.json'), JSON.stringify({ extends: '@pascal/typescript-config/nextjs.json', compilerOptions: { baseUrl: '.', paths: { '@/*': ['./*'] } } }));
  writeFileSync(join(host, 'tsconfig.json'), JSON.stringify({ extends: '@pascal/typescript-config/react-library.json' }));
  return host;
}

/** Site-absolute paths to the editor's own files, made relative: it is served from a folder. */
export function relativeAssets() {
  const PUBLIC = /(["'`])\/(icons|items|material|hdri|audios|demos|fonts)\//g;
  return {
    name: 'benchtop-relative-assets',
    transform(code, id) {
      if (!/\.(m?[jt]sx?)$/.test(id.split('?')[0])) return null;
      PUBLIC.lastIndex = 0;
      if (!PUBLIC.test(code)) return null;
      PUBLIC.lastIndex = 0;
      return { code: code.replace(PUBLIC, '$1./$2/'), map: null };
    },
  };
}
