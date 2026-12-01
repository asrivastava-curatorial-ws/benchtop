/** Reads dependency lockfiles and manifests from the common package ecosystems. */
import { ToolError } from './errors';

export type Ecosystem = 'npm' | 'crates.io' | 'PyPI' | 'Go' | 'Packagist' | 'RubyGems' | 'Maven' | 'NuGet' | 'Pub';

export interface Package {
  readonly ecosystem: Ecosystem;
  readonly name: string;
  readonly version: string;
  readonly licence?: string;
  readonly dev?: boolean;
  readonly source: string;
}

export const LOCKFILE_NAMES =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|requirements[\w.-]*\.txt|poetry\.lock|Pipfile\.lock|uv\.lock|go\.sum|go\.mod|composer\.lock|Gemfile\.lock|pom\.xml|packages\.lock\.json|pubspec\.lock)$/;

const pep503 = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');

export function purl(pkg: Package): string {
  const v = encodeURIComponent(pkg.version);
  switch (pkg.ecosystem) {
    case 'npm':
      return `pkg:npm/${pkg.name.startsWith('@') ? `%40${pkg.name.slice(1)}` : pkg.name}@${v}`;
    case 'crates.io':
      return `pkg:cargo/${pkg.name}@${v}`;
    case 'PyPI':
      return `pkg:pypi/${pep503(pkg.name)}@${v}`;
    case 'Go':
      return `pkg:golang/${pkg.name}@${v}`;
    case 'Packagist':
      return `pkg:composer/${pkg.name}@${v}`;
    case 'RubyGems':
      return `pkg:gem/${pkg.name}@${v}`;
    case 'Maven': {
      const [group, artifact] = pkg.name.split(':');
      return `pkg:maven/${group}/${artifact}@${v}`;
    }
    case 'NuGet':
      return `pkg:nuget/${pkg.name}@${v}`;
    case 'Pub':
      return `pkg:pub/${pkg.name}@${v}`;
  }
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

function npmLock(data: Json, source: string): Package[] {
  const out: Package[] = [];
  if (isObject(data.packages)) {
    for (const [path, info] of Object.entries(data.packages)) {
      if (!path || !isObject(info) || info.link) continue;
      const name = typeof info.name === 'string' ? info.name : path.slice(path.lastIndexOf('node_modules/') + 13);
      if (!info.version) continue;
      out.push({ ecosystem: 'npm', name, version: String(info.version), ...(typeof info.license === 'string' ? { licence: info.license } : {}), ...(info.dev ? { dev: true } : {}), source });
    }
    return out;
  }
  const walk = (deps: unknown): void => {
    if (!isObject(deps)) return;
    for (const [name, info] of Object.entries(deps)) {
      if (!isObject(info)) continue;
      out.push({ ecosystem: 'npm', name, version: String(info.version ?? ''), ...(info.dev ? { dev: true } : {}), source });
      walk(info.dependencies);
    }
  };
  walk(data.dependencies);
  return out;
}

function yarnLock(text: string, source: string): Package[] {
  const out: Package[] = [];
  const blocks = text.split(/\n(?=\S)/);
  for (const block of blocks) {
    const head = block.split('\n')[0] ?? '';
    if (head.startsWith('#') || head.startsWith('__metadata') || !head.trim()) continue;
    const firstSpec = head.replace(/:$/, '').split(',')[0]?.trim().replace(/^"|"$/g, '') ?? '';
    const at = firstSpec.lastIndexOf('@');
    const name = at > 0 ? firstSpec.slice(0, at) : firstSpec;
    const version = /\n\s+version:?\s+"?([^"\n]+)"?/.exec(block)?.[1];
    if (name && version && !/@(workspace|patch|link|portal|file):/.test(firstSpec)) out.push({ ecosystem: 'npm', name: name.replace(/@npm$/, ''), version, source });
  }
  return out;
}

function pnpmLock(text: string, source: string): Package[] {
  const out: Package[] = [];
  const seen = new Set<string>();
  const section = /^(packages|snapshots):\s*$/m.exec(text);
  if (!section) return out;
  const body = text.slice(section.index);
  for (const m of body.matchAll(/^ {2}'?\/?((?:@[^/@\s]+\/)?[^/@\s(]+)[@/]([^:(\s']+)(?:\([^)]*\))*'?:\s*$/gm)) {
    const key = `${m[1]}@${m[2]}`;
    if (seen.has(key) || !m[1] || !m[2]) continue;
    seen.add(key);
    out.push({ ecosystem: 'npm', name: m[1], version: m[2], source });
  }
  return out;
}

function tomlPackages(text: string, ecosystem: Ecosystem, source: string): Package[] {
  const out: Package[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const src = /^source\s*=\s*(?:"([^"]+)"|\{[^}]*\})/m.exec(block);
    if (!name || !version) continue;
    if (ecosystem === 'crates.io' && !src) continue;
    const category = /^category\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    out.push({ ecosystem, name, version, ...(category === 'dev' ? { dev: true } : {}), source });
  }
  return out;
}

function requirements(text: string, source: string): Package[] {
  const out: Package[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*===?\s*([^\s;,\\]+)/.exec(line);
    if (m?.[1] && m[2]) out.push({ ecosystem: 'PyPI', name: m[1], version: m[2], source });
  }
  return out;
}

function goModules(text: string, source: string, sum: boolean): Package[] {
  const out = new Map<string, Package>();
  if (sum) {
    for (const m of text.matchAll(/^(\S+)\s+(v[^\s/]+)(?:\/go\.mod)?\s+h1:/gm)) if (m[1] && m[2]) out.set(`${m[1]}@${m[2]}`, { ecosystem: 'Go', name: m[1], version: m[2], source });
  } else {
    const blocks = [...text.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)].map((m) => m[1] ?? '');
    for (const m of text.matchAll(/^require\s+(\S+)\s+(v\S+)/gm)) blocks.push(`${m[1]} ${m[2]}`);
    for (const block of blocks)
      for (const m of block.matchAll(/^\s*(\S+)\s+(v[^\s]+)/gm)) if (m[1] && m[2] && m[1] !== '//') out.set(`${m[1]}@${m[2]}`, { ecosystem: 'Go', name: m[1], version: m[2], source });
  }
  return [...out.values()];
}

function gemfileLock(text: string, source: string): Package[] {
  const out: Package[] = [];
  const specs = /^\s{2}specs:\s*$([\s\S]*?)^(?=\S)/gm;
  for (const block of text.matchAll(specs))
    for (const m of (block[1] ?? '').matchAll(/^ {4}([\w.-]+) \(([^)]+)\)\s*$/gm)) if (m[1] && m[2]) out.push({ ecosystem: 'RubyGems', name: m[1], version: m[2].split('-')[0] ?? m[2], source });
  return out;
}

function pomXml(text: string, source: string): Package[] {
  const props = new Map<string, string>();
  for (const m of text.matchAll(/<properties>([\s\S]*?)<\/properties>/g))
    for (const p of (m[1] ?? '').matchAll(/<([\w.-]+)>([^<]*)<\/\1>/g)) if (p[1] && p[2] !== undefined) props.set(p[1], p[2].trim());
  const out: Package[] = [];
  for (const m of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const block = m[1] ?? '';
    const get = (tag: string): string | undefined => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(block)?.[1]?.trim();
    const group = get('groupId');
    const artifact = get('artifactId');
    let version = get('version');
    if (version?.startsWith('${')) version = props.get(version.slice(2, -1));
    if (group && artifact && version) out.push({ ecosystem: 'Maven', name: `${group}:${artifact}`, version, ...(get('scope') === 'test' ? { dev: true } : {}), source });
  }
  return out;
}

/** Reads one lockfile; the file name decides the format when given. */
export function readLockfile(text: string, name = ''): Package[] {
  const base = name.split('/').pop() ?? name;
  const trimmed = text.trim();
  const json = (): Json => {
    try {
      return JSON.parse(trimmed) as Json;
    } catch (error) {
      throw new ToolError(`${base || 'The lockfile'} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  if (/package-lock\.json|npm-shrinkwrap\.json/.test(base) || (!base && trimmed.startsWith('{') && /"lockfileVersion"/.test(trimmed))) return npmLock(json(), base || 'package-lock.json');
  if (/composer\.lock/.test(base) || (!base && trimmed.startsWith('{') && /"packages"\s*:\s*\[/.test(trimmed) && /"content-hash"/.test(trimmed))) {
    const data = json();
    const list = [
      ...(Array.isArray(data.packages) ? data.packages : []),
      ...(Array.isArray(data['packages-dev']) ? (data['packages-dev'] as Json[]).map((p) => ({ ...(p as Json), __dev: true })) : []),
    ] as Json[];
    return list.map((p) => ({
      ecosystem: 'Packagist' as const,
      name: String(p.name),
      version: String(p.version).replace(/^v/, ''),
      ...(Array.isArray(p.license) ? { licence: (p.license as string[]).join(' OR ') } : {}),
      ...(p.__dev ? { dev: true } : {}),
      source: base || 'composer.lock',
    }));
  }
  if (/Pipfile\.lock/.test(base) || (!base && trimmed.startsWith('{') && /"_meta"/.test(trimmed) && /"default"/.test(trimmed))) {
    const data = json();
    const out: Package[] = [];
    for (const [group, dev] of [
      ['default', false],
      ['develop', true],
    ] as const) {
      const deps = isObject(data[group]) ? (data[group] as Json) : {};
      for (const [pkg, info] of Object.entries(deps))
        if (isObject(info) && typeof info.version === 'string')
          out.push({ ecosystem: 'PyPI', name: pkg, version: info.version.replace(/^==/, ''), ...(dev ? { dev: true } : {}), source: base || 'Pipfile.lock' });
    }
    return out;
  }
  if (/packages\.lock\.json/.test(base)) {
    const data = json();
    const out: Package[] = [];
    for (const deps of Object.values(isObject(data.dependencies) ? data.dependencies : {}))
      for (const [pkg, info] of Object.entries(isObject(deps) ? deps : {}))
        if (isObject(info) && info.resolved) out.push({ ecosystem: 'NuGet', name: pkg, version: String(info.resolved), source: base });
    return out;
  }
  if (/yarn\.lock/.test(base) || (!base && /^# yarn lockfile|^__metadata:/m.test(trimmed))) return yarnLock(text, base || 'yarn.lock');
  if (/pnpm-lock\.yaml/.test(base) || (!base && /^lockfileVersion:/m.test(trimmed))) return pnpmLock(text, base || 'pnpm-lock.yaml');
  if (/Cargo\.lock/.test(base) || (!base && /^\[\[package\]\]/m.test(trimmed) && /^source = "registry\+/m.test(trimmed))) return tomlPackages(text, 'crates.io', base || 'Cargo.lock');
  if (/poetry\.lock|uv\.lock/.test(base) || (!base && /^\[\[package\]\]/m.test(trimmed))) return tomlPackages(text, 'PyPI', base || 'poetry.lock');
  if (/go\.sum/.test(base) || (!base && /\sh1:[A-Za-z0-9+/=]+$/m.test(trimmed))) return goModules(text, base || 'go.sum', true);
  if (/go\.mod/.test(base) || (!base && /^module\s+\S+/m.test(trimmed))) return goModules(text, base || 'go.mod', false);
  if (/Gemfile\.lock/.test(base) || (!base && /^GEM\s*$/m.test(trimmed))) return gemfileLock(text, base || 'Gemfile.lock');
  if (/pom\.xml/.test(base) || (!base && /<project[\s>]/.test(trimmed) && /<dependency>/.test(trimmed))) return pomXml(text, base || 'pom.xml');
  if (/pubspec\.lock/.test(base)) {
    const out: Package[] = [];
    for (const m of text.matchAll(/^ {2}([\w-]+):\n(?:\s{4}.*\n)*?\s{4}version: "([^"]+)"/gm)) if (m[1] && m[2]) out.push({ ecosystem: 'Pub', name: m[1], version: m[2], source: base });
    return out;
  }
  if (/requirements/.test(base) || /^[A-Za-z0-9][\w.-]*\s*==/m.test(trimmed)) return requirements(text, base || 'requirements.txt');
  throw new ToolError(
    'This does not look like a supported lockfile (package-lock.json, yarn.lock, pnpm-lock.yaml, Cargo.lock, requirements.txt, poetry.lock, Pipfile.lock, uv.lock, go.sum, go.mod, composer.lock, Gemfile.lock, pom.xml).',
  );
}

/** Lockfiles inside a ZIP archive, or the pasted text as one lockfile. */
export async function readDependencies(text: string, bytes: Uint8Array | null, fileName = ''): Promise<Package[]> {
  if (bytes && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { unzipSync } = await import('fflate');
    const entries = unzipSync(bytes, { filter: (file) => LOCKFILE_NAMES.test(file.name) && !/node_modules\//.test(file.name) });
    const decoder = new TextDecoder();
    const all: Package[] = [];
    for (const [name, data] of Object.entries(entries)) {
      try {
        all.push(...readLockfile(decoder.decode(data), name));
      } catch {
        // A file with a lockfile name that is not one (for example an empty requirements.txt).
      }
    }
    if (all.length === 0) throw new ToolError('No supported lockfiles were found in the ZIP file.');
    return all;
  }
  return readLockfile(bytes ? new TextDecoder().decode(bytes) : text, fileName);
}

export function dedupe(packages: readonly Package[]): Package[] {
  const seen = new Map<string, Package>();
  for (const pkg of packages) {
    const key = `${pkg.ecosystem}|${pkg.name}|${pkg.version}`;
    const old = seen.get(key);
    if (!old || (old.dev && !pkg.dev)) seen.set(key, pkg);
  }
  return [...seen.values()].sort((a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

export const normaliseName = (ecosystem: string, name: string): string => (ecosystem === 'PyPI' ? pep503(name) : ecosystem === 'Packagist' || ecosystem === 'NuGet' ? name.toLowerCase() : name);
