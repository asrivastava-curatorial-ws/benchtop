import { ToolError } from '../../lib/errors';
import { dedupe, normaliseName, type Package, readLockfile } from '../../lib/lockfiles';
import { compareVersions, inOsvRange, type OsvEvent } from '../../lib/versions';
import { defineTextTool, type Field } from '../types';
import { SAMPLE_LOCK } from './sbom';

const SAMPLE_OSV = `[
  {
    "id": "GHSA-35jh-r3h4-6jhm",
    "aliases": ["CVE-2021-23337"],
    "summary": "Command injection in lodash template",
    "database_specific": { "severity": "HIGH" },
    "affected": [{ "package": { "ecosystem": "npm", "name": "lodash" },
      "ranges": [{ "type": "SEMVER", "events": [{ "introduced": "0" }, { "fixed": "4.17.21" }] }] }]
  },
  {
    "id": "GHSA-xvch-5gv4-984h",
    "aliases": ["CVE-2021-44906"],
    "summary": "Prototype pollution in minimist",
    "database_specific": { "severity": "CRITICAL" },
    "affected": [{ "package": { "ecosystem": "npm", "name": "minimist" },
      "ranges": [{ "type": "SEMVER", "events": [{ "introduced": "0" }, { "fixed": "0.2.4" }, { "introduced": "1.0.0" }, { "fixed": "1.2.6" }] }] }]
  }
]`;

interface Advisory {
  readonly id: string;
  readonly aliases?: string[];
  readonly summary?: string;
  readonly details?: string;
  readonly withdrawn?: string;
  readonly severity?: { type: string; score: string }[];
  readonly database_specific?: { severity?: string };
  readonly affected?: {
    readonly package?: { ecosystem?: string; name?: string };
    readonly versions?: string[];
    readonly ranges?: { type: string; events: OsvEvent[] }[];
    readonly database_specific?: { severity?: string };
  }[];
}

export interface Finding {
  readonly pkg: Package;
  readonly advisory: Advisory;
  readonly fixed: string[];
}

const baseEcosystem = (ecosystem: string): string => ecosystem.split(':')[0] ?? ecosystem;

export function affects(advisory: Advisory, pkg: Package): { hit: boolean; fixed: string[] } {
  const fixed: string[] = [];
  let hit = false;
  if (advisory.withdrawn) return { hit, fixed };
  for (const entry of advisory.affected ?? []) {
    if (baseEcosystem(entry.package?.ecosystem ?? '') !== pkg.ecosystem) continue;
    if (normaliseName(pkg.ecosystem, entry.package?.name ?? '') !== normaliseName(pkg.ecosystem, pkg.name)) continue;
    if (entry.versions?.includes(pkg.version)) hit = true;
    for (const range of entry.ranges ?? []) {
      if (range.type === 'GIT') continue;
      if (inOsvRange(pkg.ecosystem, pkg.version, range.events, range.type)) hit = true;
      for (const event of range.events) if (event.fixed) fixed.push(event.fixed);
    }
  }
  const later = fixed.filter((v) => compareVersions(pkg.ecosystem, v, pkg.version) > 0).sort((a, b) => compareVersions(pkg.ecosystem, a, b));
  return { hit, fixed: [...new Set(later)] };
}

function severity(advisory: Advisory): string {
  const named = advisory.database_specific?.severity ?? advisory.affected?.find((a) => a.database_specific?.severity)?.database_specific?.severity;
  if (named) return named.toUpperCase() === 'MODERATE' ? 'MEDIUM' : named.toUpperCase();
  const cvss = advisory.severity?.find((s) => s.type.startsWith('CVSS'))?.score;
  if (cvss) {
    const numeric = Number(cvss);
    if (Number.isFinite(numeric)) return numeric >= 9 ? 'CRITICAL' : numeric >= 7 ? 'HIGH' : numeric >= 4 ? 'MEDIUM' : 'LOW';
    return cvss;
  }
  return 'UNKNOWN';
}

const RANK: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, UNKNOWN: 4 };

/** Advisories from an OSV ZIP (each entry one JSON file) or JSON, keeping only those naming our packages. */
async function advisories(bytes: Uint8Array, names: Set<string>): Promise<{ list: Advisory[]; scanned: number }> {
  const decoder = new TextDecoder();
  const list: Advisory[] = [];
  let scanned = 0;
  const consider = (text: string): void => {
    scanned++;
    let hit = false;
    for (const name of names) {
      if (text.includes(`"${name}"`)) {
        hit = true;
        break;
      }
    }
    if (!hit) return;
    try {
      list.push(JSON.parse(text) as Advisory);
    } catch {
      // Skip a damaged entry.
    }
  };
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { Unzip, UnzipInflate } = await import('fflate');
    const unzip = new Unzip((file) => {
      if (!file.name.endsWith('.json')) return;
      const chunks: Uint8Array[] = [];
      file.ondata = (error, data, final) => {
        if (error) return;
        chunks.push(data);
        if (final) {
          const size = chunks.reduce((s, c) => s + c.length, 0);
          const all = new Uint8Array(size);
          let at = 0;
          for (const c of chunks) {
            all.set(c, at);
            at += c.length;
          }
          consider(decoder.decode(all));
        }
      };
      file.start();
    });
    unzip.register(UnzipInflate);
    unzip.push(bytes, true);
    return { list, scanned };
  }
  const text = decoder.decode(bytes);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ToolError(`The advisory data is not valid JSON or a ZIP file: ${error instanceof Error ? error.message : String(error)}`);
  }
  const items = Array.isArray(data) ? data : typeof data === 'object' && data !== null && Array.isArray((data as { vulns?: unknown[] }).vulns) ? (data as { vulns: unknown[] }).vulns : [data];
  for (const item of items) consider(JSON.stringify(item));
  return { list, scanned };
}

export default defineTextTool({
  input: { label: 'OSV advisory database (ZIP or JSON)', binary: true, accept: '.zip,.json', sample: SAMPLE_OSV, placeholder: 'Open an OSV export such as npm/all.zip' },
  input2: { label: 'Lockfile (package-lock.json, Cargo.lock, requirements.txt, go.sum…)', sample: SAMPLE_LOCK },
  output: { label: 'Vulnerable packages' },
  options: [
    { key: 'dev', label: 'Include development dependencies', type: 'toggle', default: true },
    { key: 'min', label: 'Report from severity', type: 'select', choices: ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'UNKNOWN' },
  ],
  async run(input, o, ctx) {
    if (!ctx.input2.trim()) return { output: '', info: 'Paste a lockfile on the right; open or paste OSV advisories on the left.' };
    const packages = dedupe(readLockfile(ctx.input2)).filter((p) => o.dev || !p.dev);
    const bytes = ctx.file?.bytes ?? new TextEncoder().encode(input);
    if (bytes.length === 0) return { output: '', info: 'Open an OSV database export (ZIP) or paste advisories as JSON on the left.' };
    const { list, scanned } = await advisories(bytes, new Set(packages.map((p) => p.name)));
    const findings: Finding[] = [];
    for (const pkg of packages) {
      for (const advisory of list) {
        const { hit, fixed } = affects(advisory, pkg);
        if (hit) findings.push({ pkg, advisory, fixed });
      }
    }
    const floor = RANK[o.min] ?? 4;
    const shown = findings
      .filter((f) => (RANK[severity(f.advisory)] ?? 4) <= floor)
      .sort((a, b) => (RANK[severity(a.advisory)] ?? 4) - (RANK[severity(b.advisory)] ?? 4) || a.pkg.name.localeCompare(b.pkg.name));
    const counts = new Map<string, number>();
    for (const f of shown) counts.set(severity(f.advisory), (counts.get(severity(f.advisory)) ?? 0) + 1);
    const fields: Field[] = [
      { label: 'Packages checked', value: String(packages.length) },
      { label: 'Advisories scanned', value: scanned.toLocaleString('en') },
      { label: 'Findings', value: String(shown.length) },
      { label: 'Vulnerable packages', value: String(new Set(shown.map((f) => `${f.pkg.name}@${f.pkg.version}`)).size) },
      ...['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].filter((s) => counts.get(s)).map((s) => ({ label: s.charAt(0) + s.slice(1).toLowerCase(), value: String(counts.get(s)) })),
    ];
    if (shown.length === 0)
      return {
        output: `No advisories in this database match these ${packages.length} packages.`,
        fields,
        info: 'A clean result only covers the advisories you loaded; refresh the OSV export regularly.',
      };
    const output = shown
      .map((f) => {
        const ids = [f.advisory.id, ...(f.advisory.aliases ?? [])].join(', ');
        return `[${severity(f.advisory)}] ${f.pkg.name} ${f.pkg.version} (${f.pkg.ecosystem}${f.pkg.dev ? ', dev' : ''})\n    ${ids}\n    ${f.advisory.summary ?? (f.advisory.details ?? '').split('\n')[0]?.slice(0, 160) ?? ''}\n    ${f.fixed.length ? `fixed in ${f.fixed.join(', ')}` : 'no fixed version listed'}`;
      })
      .join('\n\n');
    return { output, fields };
  },
});
