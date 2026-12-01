import { ToolError } from '../../lib/errors';
import { dedupe, type Package, purl, readDependencies } from '../../lib/lockfiles';
import { defineTextTool, type Field } from '../types';

export const SAMPLE_LOCK = `{
  "name": "gallery-kiosk",
  "version": "2.1.0",
  "lockfileVersion": 3,
  "packages": {
    "": { "name": "gallery-kiosk", "version": "2.1.0", "dependencies": { "express": "^4.18.2", "lodash": "^4.17.20" } },
    "node_modules/express": { "version": "4.18.2", "license": "MIT" },
    "node_modules/lodash": { "version": "4.17.20", "license": "MIT" },
    "node_modules/minimist": { "version": "1.2.5", "license": "MIT" },
    "node_modules/qs": { "version": "6.11.0", "license": "BSD-3-Clause" },
    "node_modules/vitest": { "version": "1.6.0", "license": "MIT", "dev": true }
  }
}`;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Components listed in an existing CycloneDX or SPDX JSON document. */
export function readSbom(data: Json): { format: string; rows: { name: string; version: string; licence: string; purl: string }[] } | null {
  if (data.bomFormat === 'CycloneDX') {
    const rows: { name: string; version: string; licence: string; purl: string }[] = [];
    const walk = (list: unknown): void => {
      if (!Array.isArray(list)) return;
      for (const c of list as Json[]) {
        const licences = Array.isArray(c.licenses)
          ? (c.licenses as Json[])
              .map((l) => (isObject(l.license) ? String(l.license.id ?? l.license.name ?? '') : String(l.expression ?? '')))
              .filter(Boolean)
              .join(' AND ')
          : '';
        rows.push({ name: `${c.group ? `${String(c.group)}/` : ''}${String(c.name ?? '')}`, version: String(c.version ?? ''), licence: licences, purl: String(c.purl ?? '') });
        walk(c.components);
      }
    };
    walk(data.components);
    return { format: `CycloneDX ${String(data.specVersion ?? '')}`, rows };
  }
  if (typeof data.spdxVersion === 'string') {
    const rows = (Array.isArray(data.packages) ? (data.packages as Json[]) : []).map((p) => ({
      name: String(p.name ?? ''),
      version: String(p.versionInfo ?? ''),
      licence: String(p.licenseConcluded && p.licenseConcluded !== 'NOASSERTION' ? p.licenseConcluded : (p.licenseDeclared ?? '')),
      purl: String((Array.isArray(p.externalRefs) ? (p.externalRefs as Json[]).find((r) => r.referenceType === 'purl')?.referenceLocator : '') ?? ''),
    }));
    return { format: data.spdxVersion, rows };
  }
  return null;
}

function cycloneDx(packages: readonly Package[], name: string, version: string): Json {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      tools: { components: [{ type: 'application', name: 'Benchtop SBOM generator' }] },
      component: { type: 'application', name, version, 'bom-ref': 'root' },
    },
    components: packages.map((pkg) => ({
      type: 'library',
      'bom-ref': purl(pkg),
      name: pkg.ecosystem === 'Maven' ? (pkg.name.split(':')[1] ?? pkg.name) : pkg.name,
      ...(pkg.ecosystem === 'Maven' ? { group: pkg.name.split(':')[0] } : {}),
      version: pkg.version,
      purl: purl(pkg),
      ...(pkg.licence ? { licenses: [/\s(AND|OR|WITH)\s/.test(pkg.licence) ? { expression: pkg.licence } : { license: { id: pkg.licence } }] } : {}),
      ...(pkg.dev ? { scope: 'optional' } : {}),
      properties: [{ name: 'benchtop:source', value: pkg.source }],
    })),
    dependencies: [{ ref: 'root', dependsOn: packages.filter((p) => !p.dev).map(purl) }],
  };
}

function spdx(packages: readonly Package[], name: string, version: string): Json {
  const id = (pkg: Package, i: number): string => `SPDXRef-Package-${i}-${pkg.name.replace(/[^A-Za-z0-9.-]/g, '-')}`;
  return {
    spdxVersion: 'SPDX-2.3',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: `${name}-${version}`,
    documentNamespace: `https://spdx.org/spdxdocs/${encodeURIComponent(name)}-${crypto.randomUUID()}`,
    creationInfo: { created: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), creators: ['Tool: Benchtop SBOM generator'] },
    packages: [
      {
        name,
        SPDXID: 'SPDXRef-Root',
        versionInfo: version,
        downloadLocation: 'NOASSERTION',
        filesAnalyzed: false,
        licenseConcluded: 'NOASSERTION',
        licenseDeclared: 'NOASSERTION',
        copyrightText: 'NOASSERTION',
      },
      ...packages.map((pkg, i) => ({
        name: pkg.name,
        SPDXID: id(pkg, i),
        versionInfo: pkg.version,
        downloadLocation: 'NOASSERTION',
        filesAnalyzed: false,
        licenseConcluded: 'NOASSERTION',
        licenseDeclared: pkg.licence ?? 'NOASSERTION',
        copyrightText: 'NOASSERTION',
        externalRefs: [{ referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: purl(pkg) }],
      })),
    ],
    relationships: [
      { spdxElementId: 'SPDXRef-DOCUMENT', relationshipType: 'DESCRIBES', relatedSpdxElement: 'SPDXRef-Root' },
      ...packages
        .map((pkg, i) => ({ spdxElementId: 'SPDXRef-Root', relationshipType: pkg.dev ? 'DEV_DEPENDENCY_OF' : 'DEPENDS_ON', relatedSpdxElement: id(pkg, i) }))
        .map((r) => (r.relationshipType === 'DEV_DEPENDENCY_OF' ? { spdxElementId: r.relatedSpdxElement, relationshipType: r.relationshipType, relatedSpdxElement: 'SPDXRef-Root' } : r)),
    ],
  };
}

export default defineTextTool({
  input: { label: 'Lockfile, project ZIP, or an SBOM to view', binary: true, accept: '.json,.lock,.yaml,.txt,.mod,.sum,.xml,.zip', sample: SAMPLE_LOCK },
  output: { label: 'Software bill of materials' },
  options: [
    {
      key: 'format',
      label: 'Write as',
      type: 'segmented',
      choices: [
        { value: 'cyclonedx', label: 'CycloneDX 1.5' },
        { value: 'spdx', label: 'SPDX 2.3' },
        { value: 'csv', label: 'CSV table' },
      ],
      default: 'cyclonedx',
    },
    { key: 'dev', label: 'Include development dependencies', type: 'toggle', default: false },
    { key: 'name', label: 'Product name', type: 'text', default: '', placeholder: 'From the lockfile' },
    { key: 'version', label: 'Product version', type: 'text', default: '' },
  ],
  async run(input, o, ctx) {
    const bytes = ctx.file?.bytes ?? null;
    const text = bytes && !(bytes[0] === 0x50 && bytes[1] === 0x4b) ? new TextDecoder().decode(bytes) : input;
    if (!bytes && !text.trim()) return '';
    if (text.trim().startsWith('{')) {
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      const sbom = isObject(data) ? readSbom(data) : null;
      if (sbom) {
        const licences = new Map<string, number>();
        for (const row of sbom.rows) licences.set(row.licence || '(none)', (licences.get(row.licence || '(none)') ?? 0) + 1);
        return {
          output: ['name,version,licence,purl', ...sbom.rows.map((r) => [r.name, r.version, r.licence, r.purl].map((v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(','))].join('\n'),
          fields: [
            { label: 'Format', value: sbom.format },
            { label: 'Components', value: String(sbom.rows.length) },
            {
              label: 'Licences',
              value: [...licences]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 6)
                .map(([l, n]) => `${l} ×${n}`)
                .join(', '),
            },
          ],
        };
      }
    }
    const all = dedupe(await readDependencies(text, bytes, ctx.file?.name ?? ''));
    const packages = o.dev ? all : all.filter((p) => !p.dev);
    if (packages.length === 0) throw new ToolError('No packages were found in the lockfile.');
    let name = o.name.trim();
    let version = o.version.trim();
    if (!name && text.trim().startsWith('{')) {
      try {
        const data = JSON.parse(text) as Json;
        name = String(data.name ?? '');
        version ||= String(data.version ?? '');
      } catch {
        // Not JSON: keep the defaults.
      }
    }
    name ||= 'project';
    version ||= '0.0.0';
    const ecosystems = [...new Set(packages.map((p) => p.ecosystem))];
    const fields: Field[] = [
      { label: 'Components', value: String(packages.length) },
      { label: 'Ecosystems', value: ecosystems.join(', ') },
      { label: 'With a licence', value: String(packages.filter((p) => p.licence).length) },
      { label: 'Development only', value: String(all.filter((p) => p.dev).length) },
    ];
    if (o.format === 'csv')
      return {
        output: [
          'ecosystem,name,version,licence,purl,dev',
          ...packages.map((p) => [p.ecosystem, p.name, p.version, p.licence ?? '', purl(p), p.dev ? 'yes' : 'no'].map((v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')),
        ].join('\n'),
        fields,
      };
    const doc = o.format === 'spdx' ? spdx(packages, name, version) : cycloneDx(packages, name, version);
    return { output: JSON.stringify(doc, null, 2), language: 'json', fields, filename: o.format === 'spdx' ? `${name}.spdx.json` : `${name}.cdx.json` };
  },
});
