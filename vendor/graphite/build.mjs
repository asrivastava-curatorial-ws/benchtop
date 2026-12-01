/**
 * Steps of Benchtop's build of Graphite (scripts/vendor-apps.mjs runs them): open-licensed
 * stand-ins for its icons, a font list for the fonts bundled beside it, and the licence
 * notices of the Rust crates compiled into it.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { MDI, NODE_COLOURS, NODE_FALLBACK, NODES, OWN } from './icons.mjs';

const svg = (body, viewBox = '0 0 24 24') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>\n`;

/** The colour class Graphite gives a node's icon. */
function colourOf(node) {
  for (const [colour, names] of Object.entries(NODE_COLOURS)) if (names.includes(node)) return `color-${colour}`;
  return 'color-general';
}

/**
 * Writes <src>/branding/assets/… for every icon the frontend imports, from Material Design
 * Icons (`mdi` is its icons.json) and Benchtop's own shapes.  Returns how many were written.
 */
export function writeIconStandIns(src, mdi) {
  const icons = readFileSync(join(src, 'frontend', 'src', 'icons.ts'), 'utf8');
  const wanted = [...icons.matchAll(/from "\/\.\.\/branding\/(assets\/[^"]+\.svg)"/g)].map((m) => m[1]);
  const extra = readdirSync(join(src, 'frontend', 'src'), { recursive: true })
    .filter((name) => /\.(svelte|ts)$/.test(name))
    .flatMap((name) => [...readFileSync(join(src, 'frontend', 'src', name), 'utf8').matchAll(/\/\.\.\/branding\/(assets\/[^"'?]+\.svg)/g)].map((m) => m[1]));
  const files = [...new Set([...wanted, ...extra])];
  const body = (name) => {
    const icon = mdi.icons[name] ?? mdi.icons[mdi.aliases?.[name]?.parent];
    if (!icon) throw new Error(`Material Design Icons has no "${name}"`);
    return icon.body;
  };
  for (const file of files) {
    const [, folder, name] = /^assets\/(?:([^/]+)\/)?([^/]+)\.svg$/.exec(file) ?? [];
    let out;
    if (name in OWN) out = name === 'graphite-logotype' ? svg(OWN[name], '0 0 80 24') : svg(OWN[name]);
    else if (/^empty/.test(name)) out = svg('');
    else if (folder === '16x16-nodes') {
      const node = name.replace(/^node-/, '');
      out = svg(body(NODES[node] ?? NODE_FALLBACK).replace(/<path /g, `<path class="${colourOf(node)}" `));
    } else {
      const key = `${folder}/${name}`;
      if (!MDI[key]) throw new Error(`No stand-in for Graphite's icon ${key}`);
      out = svg(body(MDI[key]));
    }
    const target = join(src, 'branding', file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, out);
  }
  return files.length;
}

/** Weight and italic of a font file named like Lato-BoldItalic.ttf or SourceSansPro-SemiboldIt.ttf. */
function styleOf(file) {
  const style = basename(file, '.ttf').split('-').pop() ?? 'Regular';
  const italic = /It(alic)?$/.test(style);
  const weightName = style.replace(/It(alic)?$/, '') || 'Regular';
  const weights = { Thin: 100, ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, Semibold: 600, SemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 };
  return { weight: weights[weightName] ?? 400, italic };
}

/**
 * Copies the bundled fonts into <public>/fonts and writes the list Graphite would fetch from
 * api.graphite.art (the Google Fonts API's shape), pointing at them.  The editor takes only
 * absolute addresses for font files (and turns http:// into https://), so each file is given
 * one under `host`, which benchtop-offline.js maps back to the folder.
 */
export function writeFontCatalog(publicDir, families, host) {
  const folder = join(publicDir, 'fonts');
  mkdirSync(folder, { recursive: true });
  const items = families.map(({ family, files }) => {
    const entry = { family, variants: [], files: {} };
    for (const file of files) {
      const { weight, italic } = styleOf(file);
      const variant = weight === 400 ? (italic ? 'italic' : 'regular') : `${weight}${italic ? 'italic' : ''}`;
      cpSync(file, join(folder, basename(file)));
      entry.variants.push(variant);
      entry.files[variant] = `${host}fonts/${basename(file)}`;
    }
    return entry;
  });
  writeFileSync(join(folder, 'font-list.json'), JSON.stringify({ items }));
}

/** Licence notices of every crate compiled into the editor's WebAssembly, for third-party-licenses.txt. */
export function crateNotices(src, packageName, env) {
  const meta = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'wasm32-unknown-unknown'], { cwd: src, env, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }),
  );
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const root = meta.packages.find((p) => p.name === packageName);
  const seen = new Set();
  const stack = [root.id];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id)?.deps ?? []) if (dep.dep_kinds.some((k) => k.kind === null || k.kind === 'normal')) stack.push(dep.pkg);
  }
  // One notice per distinct licence text, naming the crates it covers: most share the same
  // Apache-2.0 text, which would otherwise be repeated hundreds of times.
  const groups = new Map();
  for (const id of [...seen].sort()) {
    const pkg = byId.get(id);
    if (!pkg || pkg.source === null) continue; // Graphite's own crates: its licence
    const folder = dirname(pkg.manifest_path);
    const texts = readdirSync(folder)
      .filter((name) => /^(licen[cs]e|copying|notice)([-_.][\w.-]*)?$/i.test(name) && statSync(join(folder, name)).isFile())
      .sort()
      .map((name) => readFileSync(join(folder, name), 'utf8').trim());
    for (const text of texts.length ? texts : [`Licensed under ${pkg.license ?? 'the terms its authors published with it'}.`]) {
      if (!groups.has(text)) groups.set(text, []);
      groups.get(text).push(`${pkg.name} ${pkg.version}`);
    }
  }
  return [...groups].map(([text, crates]) => `Rust crates: ${crates.join(', ')}\n\n${text}`);
}
