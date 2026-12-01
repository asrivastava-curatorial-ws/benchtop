import { ToolError } from '../../lib/errors';
import { maybeGunzip, readTar, type TarEntry } from '../../lib/tar';
import { defineTextTool, type Field } from '../types';

type Json = Record<string, unknown>;

const human = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} kB` : `${n} B`);

interface LayerReport {
  readonly digest: string;
  readonly size: number;
  readonly files: number;
  readonly added: number;
  readonly removed: string[];
  readonly command: string;
}

export interface ImageReport {
  readonly tags: string[];
  readonly config: Json;
  readonly layers: LayerReport[];
  readonly finalFiles: Map<string, { size: number; layer: number }>;
  readonly wasted: { path: string; size: number; layer: number; why: string }[];
  readonly notes: string[];
}

export async function inspectImage(bytes: Uint8Array): Promise<ImageReport> {
  const outer = new Map<string, Uint8Array>();
  for (const entry of readTar(await maybeGunzip(bytes))) if (entry.type === '0' || entry.type === '\0') outer.set(entry.name.replace(/^\.\//, ''), entry.data);
  const json = (name: string): Json => {
    const data = outer.get(name);
    if (!data) throw new ToolError(`The archive does not contain ${name}.`);
    return JSON.parse(new TextDecoder().decode(data)) as Json;
  };
  const blob = (digest: string): string => `blobs/${digest.replace(':', '/')}`;
  let configName = '';
  let layerNames: string[] = [];
  let tags: string[] = [];
  const notes: string[] = [];
  if (outer.has('manifest.json')) {
    const list = json('manifest.json') as unknown as Json[];
    const first = list[0] ?? {};
    configName = String(first.Config ?? '');
    layerNames = (first.Layers as string[] | undefined) ?? [];
    tags = (first.RepoTags as string[] | undefined) ?? [];
    if (list.length > 1) notes.push(`The archive holds ${list.length} images; showing the first.`);
  } else if (outer.has('index.json')) {
    const index = json('index.json');
    let manifest = (index.manifests as Json[] | undefined)?.[0];
    if (!manifest) throw new ToolError('index.json lists no manifests.');
    let body = json(blob(String(manifest.digest)));
    if (Array.isArray(body.manifests)) {
      const pick = (body.manifests as Json[]).find((m) => (m.platform as Json | undefined)?.architecture === 'amd64') ?? (body.manifests as Json[])[0];
      if (!pick) throw new ToolError('The image index is empty.');
      notes.push(`Multi-platform image; showing ${String((pick.platform as Json | undefined)?.os ?? '?')}/${String((pick.platform as Json | undefined)?.architecture ?? '?')}.`);
      manifest = pick;
      body = json(blob(String(pick.digest)));
    }
    tags = [String((manifest.annotations as Json | undefined)?.['org.opencontainers.image.ref.name'] ?? '')].filter(Boolean);
    configName = blob(String((body.config as Json).digest));
    layerNames = (body.layers as Json[]).map((l) => {
      if (String(l.mediaType).includes('zstd')) notes.push(`Layer ${String(l.digest).slice(7, 19)} is zstd-compressed and is not read.`);
      return blob(String(l.digest));
    });
  } else throw new ToolError('This is not a "docker save" or OCI image archive (no manifest.json or index.json).');
  const config = json(configName);
  const history = ((config.history as Json[] | undefined) ?? []).filter((h) => !h.empty_layer);
  const finalFiles = new Map<string, { size: number; layer: number }>();
  const wasted: ImageReport['wasted'] = [];
  const layers: LayerReport[] = [];
  for (const [index, name] of layerNames.entries()) {
    const raw = outer.get(name);
    const command = String(history[index]?.created_by ?? '')
      .replace(/^\/bin\/sh -c (#\(nop\) )?/, '')
      .trim();
    if (!raw) {
      layers.push({ digest: name, size: 0, files: 0, added: 0, removed: [], command });
      notes.push(`Layer ${name} is missing from the archive.`);
      continue;
    }
    let data: Uint8Array;
    try {
      data = await maybeGunzip(raw);
    } catch {
      layers.push({ digest: name, size: raw.length, files: 0, added: 0, removed: [], command });
      continue;
    }
    let files = 0;
    let added = 0;
    const removed: string[] = [];
    for (const entry of readTar(data) as Iterable<TarEntry>) {
      const path = `/${entry.name.replace(/^\.?\//, '').replace(/\/$/, '')}`;
      const base = path.split('/').pop() ?? '';
      if (base.startsWith('.wh.')) {
        const dir = path.slice(0, path.lastIndexOf('/'));
        if (base === '.wh..wh..opq') {
          for (const [p, f] of [...finalFiles])
            if (p.startsWith(`${dir}/`)) {
              wasted.push({ path: p, size: f.size, layer: f.layer, why: `folder replaced in layer ${index + 1}` });
              finalFiles.delete(p);
            }
          continue;
        }
        const target = `${dir}/${base.slice(4)}`;
        removed.push(target);
        for (const [p, f] of [...finalFiles])
          if (p === target || p.startsWith(`${target}/`)) {
            wasted.push({ path: p, size: f.size, layer: f.layer, why: `deleted in layer ${index + 1}` });
            finalFiles.delete(p);
          }
        continue;
      }
      if (entry.type !== '0' && entry.type !== '\0' && entry.type !== '7') continue;
      files++;
      added += entry.size;
      const old = finalFiles.get(path);
      if (old) wasted.push({ path, size: old.size, layer: old.layer, why: `overwritten in layer ${index + 1}` });
      finalFiles.set(path, { size: entry.size, layer: index + 1 });
    }
    layers.push({ digest: name.split('/').pop()?.slice(0, 12) ?? name, size: raw.length, files, added, removed, command });
  }
  return { tags, config, layers, finalFiles, wasted, notes };
}

export default defineTextTool({
  input: {
    label: 'Image archive (docker save or OCI layout, .tar or .tar.gz)',
    binary: true,
    accept: '.tar,.gz,.tgz',
    placeholder: 'Run "docker save -o image.tar name:tag" (or podman save, skopeo copy oci-archive:) and open the file here',
  },
  output: { label: 'Image' },
  options: [
    {
      key: 'view',
      label: 'Show',
      type: 'select',
      choices: [
        { value: 'layers', label: 'Layers and their commands' },
        { value: 'largest', label: 'Largest files' },
        { value: 'wasted', label: 'Wasted space' },
        { value: 'config', label: 'Configuration' },
      ],
      default: 'layers',
    },
    { key: 'top', label: 'Files to list', type: 'number', default: 30, min: 5, max: 1000, step: 5 },
  ],
  async run(_input, o, ctx) {
    if (!ctx.file) return { output: '', info: 'Open an image archive made with "docker save" or "podman save".' };
    const report = await inspectImage(ctx.file.bytes);
    const cfg = (report.config.config as Json | undefined) ?? {};
    const total = [...report.finalFiles.values()].reduce((s, f) => s + f.size, 0);
    const wastedBytes = report.wasted.reduce((s, w) => s + w.size, 0);
    const fields: Field[] = [
      { label: 'Tags', value: report.tags.join(', ') || '—' },
      { label: 'Platform', value: `${String(report.config.os ?? '?')}/${String(report.config.architecture ?? '?')}${report.config.variant ? `/${String(report.config.variant)}` : ''}` },
      { label: 'Layers', value: String(report.layers.length) },
      { label: 'Files in final image', value: report.finalFiles.size.toLocaleString('en') },
      { label: 'Content size', value: human(total) },
      { label: 'Wasted space', value: `${human(wastedBytes)}${total ? ` (${((wastedBytes / (total + wastedBytes)) * 100).toFixed(1)}%)` : ''}` },
    ];
    const warnings = [...report.notes];
    if (!cfg.User || cfg.User === 'root' || cfg.User === '0') warnings.push('The image runs as root (no USER set).');
    const secrets = [...report.finalFiles.keys()].filter(
      (p) => /(^|\/)(id_rsa|id_ed25519|\.env|\.npmrc|\.pypirc|credentials(\.json)?|\.git-credentials)$|\.(pem|key|p12|pfx)$/.test(p) && !p.startsWith('/etc/ssl/') && !p.startsWith('/usr/'),
    );
    if (secrets.length) warnings.push(`Files that may hold secrets: ${secrets.slice(0, 8).join(', ')}${secrets.length > 8 ? '…' : ''}`);
    const caches = [...report.finalFiles].filter(([p]) => /^\/var\/lib\/apt\/lists\/|^\/var\/cache\/(apk|apt|yum|dnf)\/|^\/root\/\.cache\/pip\/|^\/root\/\.npm\/_cacache\//.test(p));
    if (caches.length) warnings.push(`Package manager caches take ${human(caches.reduce((s, [, f]) => s + f.size, 0))}; clean them in the same RUN step that installs.`);
    let output: string;
    if (o.view === 'config') {
      output = [
        `Entrypoint: ${JSON.stringify(cfg.Entrypoint ?? null)}`,
        `Cmd: ${JSON.stringify(cfg.Cmd ?? null)}`,
        `User: ${String(cfg.User || 'root')}`,
        `WorkingDir: ${String(cfg.WorkingDir || '/')}`,
        `Exposed ports: ${Object.keys((cfg.ExposedPorts as Json | undefined) ?? {}).join(', ') || 'none'}`,
        `Volumes: ${Object.keys((cfg.Volumes as Json | undefined) ?? {}).join(', ') || 'none'}`,
        `Created: ${String(report.config.created ?? '?')}`,
        '',
        'Environment:',
        ...((cfg.Env as string[] | undefined) ?? []).map((e) => `  ${e.replace(/((?:PASSWORD|SECRET|TOKEN|KEY)[^=]*=).+/i, '$1••••')}`),
        '',
        'Labels:',
        ...Object.entries((cfg.Labels as Json | undefined) ?? {}).map(([k, v]) => `  ${k} = ${String(v)}`),
      ].join('\n');
    } else if (o.view === 'largest') {
      output = [...report.finalFiles]
        .sort((a, b) => b[1].size - a[1].size)
        .slice(0, o.top)
        .map(([p, f]) => `${human(f.size).padStart(10)}  layer ${String(f.layer).padStart(2)}  ${p}`)
        .join('\n');
    } else if (o.view === 'wasted') {
      output = report.wasted.length
        ? [...report.wasted]
            .sort((a, b) => b.size - a.size)
            .slice(0, o.top)
            .map((w) => `${human(w.size).padStart(10)}  ${w.path}  (added in layer ${w.layer}, ${w.why})`)
            .join('\n')
        : 'No file is overwritten or deleted by a later layer.';
    } else {
      output = report.layers
        .map(
          (l, i) =>
            `Layer ${i + 1}  ${human(l.size).padStart(9)} compressed  ${human(l.added).padStart(9)} content  ${String(l.files).padStart(6)} files${l.removed.length ? `  ${l.removed.length} deleted` : ''}\n    ${l.command || '(no history entry)'}`,
        )
        .join('\n');
    }
    return { output, fields, warnings };
  },
});
