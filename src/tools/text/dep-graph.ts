import { cycles, type GraphEdge, type GraphNode, graphSvg, toDot, toMermaid } from '../../lib/graph-svg';
import { dirname, joinPath, language, readSources, type SourceFile } from '../../lib/source-files';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `==> src/main.ts <==
import { loadConfig } from './config';
import { startServer } from './server/http';
import chalk from 'chalk';
startServer(loadConfig());

==> src/config.ts <==
import { readFileSync } from 'node:fs';
import { log } from './util/log';
export const loadConfig = () => JSON.parse(readFileSync('config.json', 'utf8'));

==> src/server/http.ts <==
import { routes } from './routes';
import { log } from '../util/log';
export const startServer = (config) => log('listening', routes, config);

==> src/server/routes.ts <==
import { startServer } from './http';
export const routes = ['/'];

==> src/util/log.ts <==
export const log = (...args) => console.log(...args);
`;

const JS_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs'];

/** The modules a file imports, as written. */
export function importsOf(file: SourceFile): string[] {
  const lang = language(file.path);
  const text = file.text;
  const found: string[] = [];
  const add = (re: RegExp, group = 1): void => {
    for (const match of text.matchAll(re)) {
      const spec = match[group];
      if (spec) found.push(spec);
    }
  };
  switch (lang) {
    case 'js':
      add(/(?:^|[;\s}])(?:import|export)\s[^'"`;]*?\sfrom\s*['"]([^'"]+)['"]/gm);
      add(/(?:^|[;\s])import\s*['"]([^'"]+)['"]/gm);
      add(/\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g);
      break;
    case 'python':
      add(/^\s*from\s+(\.+[\w.]*|[\w.]+)\s+import\b/gm);
      for (const match of text.matchAll(/^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)/gm))
        for (const part of (match[1] ?? '').split(',')) found.push(part.trim().split(/\s+/)[0] ?? '');
      break;
    case 'go': {
      add(/^\s*import\s+(?:\w+\s+)?"([^"]+)"/gm);
      for (const block of text.matchAll(/^\s*import\s*\(([\s\S]*?)\)/gm)) for (const m of (block[1] ?? '').matchAll(/"([^"]+)"/g)) if (m[1]) found.push(m[1]);
      break;
    }
    case 'rust':
      add(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm);
      for (const m of text.matchAll(/^\s*(?:pub\s+)?use\s+((?:crate|super|self)(?:::\w+)+|\w+)/gm)) if (m[1]) found.push(m[1]);
      break;
    case 'c':
      add(/^\s*#\s*include\s*([<"][^>"]+[>"])/gm);
      break;
    case 'java':
      add(/^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?/gm);
      break;
    case 'css':
      add(/@(?:import|use|forward)\s+(?:url\()?['"]([^'"]+)['"]/g);
      break;
    case 'csharp':
      add(/^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm);
      break;
    case 'php':
      add(/\b(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/g);
      add(/^\s*use\s+([\w\\]+)/gm);
      break;
    case 'ruby':
      add(/\brequire(?:_relative)?\s+['"]([^'"]+)['"]/g);
      break;
    case 'lua':
      add(/\brequire\s*\(?\s*['"]([^'"]+)['"]/g);
      break;
    default:
      break;
  }
  return [...new Set(found.filter(Boolean))];
}

export interface Resolution {
  readonly target: string | null;
  readonly external?: string;
}

export function resolver(files: readonly SourceFile[]) {
  const paths = new Set(files.map((f) => f.path));
  const byBase = new Map<string, string[]>();
  for (const path of paths) {
    const base = path.split('/').pop() ?? path;
    byBase.set(base, [...(byBase.get(base) ?? []), path]);
  }
  const roots = ['', 'src', 'lib', 'app', 'source'];
  return (from: string, spec: string): Resolution => {
    const lang = language(from);
    const dir = dirname(from);
    if (lang === 'js' || lang === 'css') {
      if (spec.startsWith('.') || spec.startsWith('/')) {
        const base = spec.startsWith('/') ? spec.slice(1) : joinPath(dir, spec);
        const exts = lang === 'css' ? ['', '.css', '.scss', '.less', '/_index.scss'] : JS_EXT;
        for (const ext of exts) {
          if (paths.has(base + ext)) return { target: base + ext };
          if (lang === 'css') {
            const partial = joinPath(dirname(base), `_${base.split('/').pop() ?? ''}${ext}`);
            if (paths.has(partial)) return { target: partial };
          }
        }
        return { target: null };
      }
      const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : (spec.split('/')[0] ?? spec);
      for (const alias of ['@/', '~/']) {
        if (spec.startsWith(alias)) for (const root of roots) for (const ext of JS_EXT) if (paths.has(joinPath(root, spec.slice(2)) + ext)) return { target: joinPath(root, spec.slice(2)) + ext };
      }
      return { target: null, external: pkg };
    }
    if (lang === 'python') {
      let base: string;
      if (spec.startsWith('.')) {
        const dots = /^\.+/.exec(spec)?.[0].length ?? 1;
        let pkg = dir;
        for (let i = 1; i < dots; i++) pkg = dirname(pkg);
        base = joinPath(pkg, spec.slice(dots).replace(/\./g, '/'));
      } else base = spec.replace(/\./g, '/');
      const candidates = spec.startsWith('.') ? [base] : roots.map((root) => joinPath(root, base));
      for (const candidate of candidates) {
        for (let cut = candidate; cut; cut = dirname(cut)) {
          if (paths.has(`${cut}.py`)) return { target: `${cut}.py` };
          if (paths.has(`${cut}/__init__.py`)) return { target: `${cut}/__init__.py` };
        }
      }
      return spec.startsWith('.') ? { target: null } : { target: null, external: spec.split('.')[0] ?? spec };
    }
    if (lang === 'c') {
      const name = spec.slice(1, -1);
      const local = joinPath(dir, name);
      if (paths.has(local)) return { target: local };
      for (const root of ['', 'include', 'src', 'inc']) if (paths.has(joinPath(root, name))) return { target: joinPath(root, name) };
      const twins = byBase.get(name.split('/').pop() ?? name) ?? [];
      const twin = twins.find((p) => p.endsWith(name));
      if (twin) return { target: twin };
      return { target: null, external: spec.startsWith('<') ? name : undefined };
    }
    if (lang === 'rust') {
      if (/^\w+$/.test(spec) && !['std', 'core', 'alloc', 'crate', 'super', 'self'].includes(spec)) {
        const base = from.endsWith('mod.rs') || from.endsWith('lib.rs') || from.endsWith('main.rs') ? dir : joinPath(dir, (from.split('/').pop() ?? '').replace(/\.rs$/, ''));
        for (const candidate of [`${joinPath(base, spec)}.rs`, `${joinPath(base, spec)}/mod.rs`]) if (paths.has(candidate)) return { target: candidate };
        return { target: null, external: spec };
      }
      const parts = spec.split('::');
      if (parts[0] === 'crate') {
        const src = [...paths].find((p) => /(^|\/)(lib|main)\.rs$/.test(p));
        const root = src ? dirname(src) : 'src';
        for (let n = parts.length; n > 1; n--) {
          const rel = parts.slice(1, n).join('/');
          for (const candidate of [`${joinPath(root, rel)}.rs`, `${joinPath(root, rel)}/mod.rs`]) if (paths.has(candidate)) return { target: candidate };
        }
      }
      return { target: null, external: parts[0] === 'crate' || parts[0] === 'super' || parts[0] === 'self' ? undefined : parts[0] };
    }
    if (lang === 'go') {
      const hits = [...paths].filter((p) => p.endsWith('.go') && dirname(p) !== '' && spec.endsWith(dirname(p)));
      if (hits[0]) return { target: hits[0] };
      return { target: null, external: spec };
    }
    if (lang === 'java' || lang === 'csharp') {
      const rel = spec.replace(/\./g, '/');
      const hit = [...paths].find((p) => p.replace(/\.(java|kt|kts|scala|cs)$/, '').endsWith(rel));
      return hit ? { target: hit } : { target: null, external: spec.split('.').slice(0, 2).join('.') };
    }
    if (lang === 'ruby' || lang === 'lua' || lang === 'php') {
      const rel = joinPath(dir, spec.replace(/\./g, lang === 'lua' ? '/' : '.'));
      for (const ext of ['', '.rb', '.lua', '.php']) if (paths.has(rel + ext)) return { target: rel + ext };
      return { target: null, external: spec };
    }
    return { target: null };
  };
}

export default defineTextTool({
  input: { label: 'Project ZIP, or files pasted with ==> path <== headers', binary: true, accept: '.zip', sample: SAMPLE },
  output: { label: 'Dependencies' },
  options: [
    {
      key: 'format',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'report', label: 'Report' },
        { value: 'dot', label: 'Graphviz DOT' },
        { value: 'mermaid', label: 'Mermaid' },
        { value: 'json', label: 'JSON' },
      ],
      default: 'report',
    },
    { key: 'external', label: 'Show outside packages', type: 'toggle', default: false },
    { key: 'folders', label: 'Group files by folder', type: 'toggle', default: false },
  ],
  async run(input, o, ctx) {
    const files = await readSources(input, ctx.file?.bytes ?? null);
    if (files.length === 0) return { output: '', info: 'Open a ZIP of the project, or paste files separated by "==> path <==" lines.' };
    const resolve = resolver(files);
    const edges = new Map<string, Set<string>>();
    const external = new Map<string, Set<string>>();
    const unresolved: string[] = [];
    for (const file of files) {
      const targets = new Set<string>();
      for (const spec of importsOf(file)) {
        const hit = resolve(file.path, spec);
        if (hit.target && hit.target !== file.path) targets.add(hit.target);
        else if (hit.external) external.set(hit.external, (external.get(hit.external) ?? new Set()).add(file.path));
        else if (!hit.target) unresolved.push(`${file.path}: ${spec}`);
      }
      edges.set(file.path, targets);
    }
    const key = (path: string): string => (o.folders ? dirname(path) || '(root)' : path);
    const nodeIds = new Set(files.map((f) => key(f.path)));
    const edgeSet = new Map<string, GraphEdge>();
    for (const [from, targets] of edges) {
      for (const to of targets) {
        const a = key(from);
        const b = key(to);
        if (a !== b) edgeSet.set(`${a}→${b}`, { from: a, to: b });
      }
    }
    if (o.external) {
      for (const [pkg, users] of external) {
        nodeIds.add(`pkg:${pkg}`);
        for (const user of users) edgeSet.set(`${key(user)}→pkg:${pkg}`, { from: key(user), to: `pkg:${pkg}`, dashed: true });
      }
    }
    const edgeList = [...edgeSet.values()];
    const loops = cycles([...nodeIds], edgeList);
    const inLoop = new Set(loops.flat());
    const marked = edgeList.map((e) => (inLoop.has(e.from) && inLoop.has(e.to) && loops.some((c) => c.includes(e.from) && c.includes(e.to)) ? { ...e, highlight: true } : e));
    const folders = [...new Set([...nodeIds].map((id) => (id.startsWith('pkg:') ? 'packages' : (id.split('/')[0] ?? ''))))];
    const nodes: GraphNode[] = [...nodeIds].map((id) => ({
      id,
      label: id.startsWith('pkg:') ? id.slice(4) : o.folders ? id : (id.split('/').pop() ?? id),
      ...(!id.startsWith('pkg:') && !o.folders && dirname(id) ? { sub: dirname(id) } : {}),
      group: folders.indexOf(id.startsWith('pkg:') ? 'packages' : (id.split('/')[0] ?? '')),
      shape: id.startsWith('pkg:') ? ('ellipse' as const) : ('box' as const),
      highlight: inLoop.has(id),
    }));
    const incoming = new Map<string, number>();
    for (const e of edgeList) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
    const orphans = nodes.filter((n) => !n.id.startsWith('pkg:') && !edgeList.some((e) => e.from === n.id || e.to === n.id));
    const fields: Field[] = [
      { label: 'Files', value: String(files.length) },
      { label: 'Internal links', value: String(edgeList.filter((e) => !e.to.startsWith('pkg:')).length) },
      { label: 'Outside packages', value: String(external.size) },
      { label: 'Cycles', value: String(loops.length) },
      { label: 'Unresolved imports', value: String(unresolved.length) },
    ];
    const warnings = loops.map((loop) => `Cycle: ${[...loop, loop[0]].join(' → ')}`);
    const preview =
      nodes.length <= 160 ? { kind: 'svg' as const, svg: graphSvg(nodes, marked, { title: o.folders ? 'Folder dependencies' : 'File dependencies', legend: folders.slice(0, 8) }) } : undefined;
    let output: string;
    if (o.format === 'dot') output = toDot(nodes, marked, 'dependencies');
    else if (o.format === 'mermaid') output = toMermaid(nodes, marked);
    else if (o.format === 'json')
      output = JSON.stringify(
        { modules: [...nodeIds], dependencies: edgeList.map((e) => ({ from: e.from, to: e.to })), external: Object.fromEntries([...external].map(([k, v]) => [k, [...v]])), cycles: loops, unresolved },
        null,
        2,
      );
    else {
      const most = [...incoming]
        .filter(([id]) => !id.startsWith('pkg:'))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10);
      output = [
        'Most depended on:',
        ...most.map(([id, n]) => `  ${String(n).padStart(4)}  ${id}`),
        '',
        `Outside packages (${external.size}):`,
        ...[...external]
          .sort((a, b) => b[1].size - a[1].size)
          .slice(0, 30)
          .map(([pkg, users]) => `  ${pkg}  (used by ${users.size} file${users.size === 1 ? '' : 's'})`),
        '',
        `Files nothing imports and that import nothing (${orphans.length}):`,
        ...orphans.slice(0, 30).map((n) => `  ${n.id}`),
        ...(unresolved.length ? ['', `Imports that point to missing files (${unresolved.length}):`, ...unresolved.slice(0, 40).map((u) => `  ${u}`)] : []),
      ].join('\n');
    }
    return { output, fields, warnings, ...(preview ? { preview } : {}) };
  },
});
