/** Version ordering for the package ecosystems that OSV advisories use. */

type Part = number | string;

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function compareSemver(a: string, b: string): number | null {
  const x = SEMVER.exec(a.trim());
  const y = SEMVER.exec(b.trim());
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d !== 0) return Math.sign(d);
  }
  const pa = x[4];
  const pb = y[4];
  if (pa === undefined && pb === undefined) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  const sa = pa.split('.');
  const sb = pb.split('.');
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
    const u = sa[i];
    const w = sb[i];
    if (u === undefined) return -1;
    if (w === undefined) return 1;
    const nu = /^\d+$/.test(u);
    const nw = /^\d+$/.test(w);
    if (nu && nw) {
      const d = Number(u) - Number(w);
      if (d !== 0) return Math.sign(d);
    } else if (nu !== nw) return nu ? -1 : 1;
    else if (u !== w) return u < w ? -1 : 1;
  }
  return 0;
}

interface Pep {
  readonly epoch: number;
  readonly release: number[];
  /** [-1, 0] for a bare dev release, [0..2, n] for a/b/rc, [3, 0] for a final release. */
  readonly pre: [number, number];
  /** -1 without a post-release. */
  readonly post: number;
  /** Infinity without a dev release. */
  readonly dev: number;
}

function pep440(version: string): Pep | null {
  const v = version.trim().toLowerCase().replace(/^v/, '');
  const m = /^(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(a|b|c|rc|alpha|beta|pre|preview)[-_.]?(\d*))?(?:-(\d+)|[-_.]?(post|rev|r)[-_.]?(\d*))?(?:[-_.]?(dev)[-_.]?(\d*))?(?:\+.*)?$/.exec(v);
  if (!m) return null;
  const kinds: Record<string, number> = { a: 0, alpha: 0, b: 1, beta: 1, c: 2, rc: 2, pre: 2, preview: 2 };
  const hasPost = m[5] !== undefined || m[6] !== undefined;
  const hasDev = m[8] !== undefined;
  const pre: [number, number] = m[3] ? [kinds[m[3]] ?? 2, Number(m[4] || 0)] : hasDev && !hasPost ? [-1, 0] : [3, 0];
  return {
    epoch: Number(m[1] ?? 0),
    release: (m[2] ?? '0').split('.').map(Number),
    pre,
    post: hasPost ? Number(m[5] ?? m[7] ?? 0) || 0 : -1,
    dev: hasDev ? Number(m[9] || 0) : Number.POSITIVE_INFINITY,
  };
}

function comparePep440(a: string, b: string): number {
  const x = pep440(a);
  const y = pep440(b);
  if (!x || !y) return compareGeneric(a, b);
  if (x.epoch !== y.epoch) return Math.sign(x.epoch - y.epoch);
  for (let i = 0; i < Math.max(x.release.length, y.release.length); i++) {
    const d = (x.release[i] ?? 0) - (y.release[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  for (const [u, w] of [
    [x.pre[0], y.pre[0]],
    [x.pre[1], y.pre[1]],
    [x.post, y.post],
  ] as const)
    if (u !== w) return Math.sign(u - w);
  if (x.dev !== y.dev) return x.dev < y.dev ? -1 : 1;
  return 0;
}

const QUALIFIERS: Record<string, number> = {
  alpha: -5,
  a: -5,
  beta: -4,
  b: -4,
  milestone: -3,
  m: -3,
  rc: -2,
  cr: -2,
  pre: -2,
  preview: -2,
  snapshot: -1,
  dev: -6,
  '': 0,
  ga: 0,
  final: 0,
  release: 0,
  sp: 1,
  patch: 1,
  p: 1,
};

function parts(version: string): Part[] {
  return version
    .trim()
    .toLowerCase()
    .replace(/^v/, '')
    .split(/[.\-_+~]|(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)/)
    .filter((p) => p !== '')
    .map((p) => (/^\d+$/.test(p) ? Number(p) : p));
}

/** Generic ordering (Maven, RubyGems, Packagist, NuGet, Pub): numbers numerically, pre-release words before the release. */
function compareGeneric(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const u = x[i] ?? (typeof y[i] === 'string' ? '' : 0);
    const w = y[i] ?? (typeof x[i] === 'string' ? '' : 0);
    if (typeof u === 'number' && typeof w === 'number') {
      if (u !== w) return Math.sign(u - w);
      continue;
    }
    if (typeof u === 'number') return QUALIFIERS[w as string] !== undefined && (QUALIFIERS[w as string] ?? 0) > 0 ? -1 : 1;
    if (typeof w === 'number') return QUALIFIERS[u] !== undefined && (QUALIFIERS[u] ?? 0) > 0 ? 1 : -1;
    const qu = QUALIFIERS[u];
    const qw = QUALIFIERS[w];
    if (qu !== undefined && qw !== undefined) {
      if (qu !== qw) return Math.sign(qu - qw);
    } else if (u !== w) return u < w ? -1 : 1;
  }
  return 0;
}

export function compareVersions(ecosystem: string, a: string, b: string): number {
  if (a === b) return 0;
  if (ecosystem === 'PyPI') return comparePep440(a, b);
  if (ecosystem === 'npm' || ecosystem === 'crates.io' || ecosystem === 'Go' || ecosystem === 'SEMVER') {
    const result = compareSemver(a, b);
    if (result !== null) return result;
  }
  return compareGeneric(a, b);
}

export interface OsvEvent {
  readonly introduced?: string;
  readonly fixed?: string;
  readonly last_affected?: string;
  readonly limit?: string;
}

/** Whether `version` falls inside an OSV range, following the OSV schema's evaluation rules. */
export function inOsvRange(ecosystem: string, version: string, events: readonly OsvEvent[], type: string): boolean {
  const cmp = (a: string, b: string): number => (a === '0' ? (b === '0' ? 0 : -1) : b === '0' ? 1 : compareVersions(type === 'SEMVER' ? 'SEMVER' : ecosystem, a, b));
  const sorted = events
    .map((event) => ({
      kind: event.introduced !== undefined ? 'introduced' : event.fixed !== undefined ? 'fixed' : event.last_affected !== undefined ? 'last_affected' : 'limit',
      at: event.introduced ?? event.fixed ?? event.last_affected ?? event.limit ?? '0',
    }))
    .filter((event) => event.kind !== 'limit')
    .sort((x, y) => cmp(x.at, y.at));
  let affected = false;
  for (const event of sorted) {
    const order = cmp(event.at, version);
    if (event.kind === 'introduced' && order <= 0) affected = true;
    else if (event.kind === 'fixed' && order <= 0) affected = false;
    else if (event.kind === 'last_affected' && order < 0) affected = false;
  }
  return affected;
}
