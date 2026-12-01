/** Visual Docker Compose editor: services as cards, live compose.yaml, checks and a dependency drawing. */
import { useMemo, useState } from 'preact/hooks';
import { type GraphEdge, type GraphNode, graphSvg } from '../../lib/graph-svg';
import { useDocument } from '../../lib/kv-store';
import { svgDataUrl } from '../../lib/markdown-doc';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

export interface Service {
  name: string;
  image: string;
  build: string;
  ports: string;
  volumes: string;
  environment: string;
  dependsOn: string;
  networks: string;
  restart: string;
  command: string;
  healthcheck: string;
}

const blankService = (name: string): Service => ({
  name,
  image: '',
  build: '',
  ports: '',
  volumes: '',
  environment: '',
  dependsOn: '',
  networks: '',
  restart: 'unless-stopped',
  command: '',
  healthcheck: '',
});

function starter(): Service[] {
  return [
    { ...blankService('web'), image: 'nginx:1.27-alpine', ports: '8080:80', volumes: './site:/usr/share/nginx/html:ro', dependsOn: 'api', networks: 'front' },
    {
      ...blankService('api'),
      build: './api',
      environment: 'DATABASE_URL=postgres://museum:secret@db/collection\nNODE_ENV=production',
      dependsOn: 'db',
      networks: 'front\nback',
      healthcheck: 'curl -f http://localhost:3000/health',
    },
    {
      ...blankService('db'),
      image: 'postgres:16',
      environment: 'POSTGRES_USER=museum\nPOSTGRES_PASSWORD=secret\nPOSTGRES_DB=collection',
      volumes: 'pgdata:/var/lib/postgresql/data',
      networks: 'back',
    },
  ];
}

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export function toCompose(services: Service[]): Record<string, unknown> {
  const namedVolumes = new Set<string>();
  const networks = new Set<string>();
  const out: Record<string, unknown> = {};
  for (const s of services) {
    const svc: Record<string, unknown> = {};
    if (s.image) svc.image = s.image;
    if (s.build) svc.build = s.build;
    if (s.command) svc.command = s.command;
    if (lines(s.ports).length) svc.ports = lines(s.ports);
    if (lines(s.volumes).length) {
      svc.volumes = lines(s.volumes);
      for (const v of lines(s.volumes)) {
        const source = v.split(':')[0] ?? '';
        if (source && !/^[./~]/.test(source) && !source.startsWith('$')) namedVolumes.add(source);
      }
    }
    if (lines(s.environment).length) svc.environment = Object.fromEntries(lines(s.environment).map((l) => [l.split('=')[0] ?? '', l.slice(l.indexOf('=') + 1)]));
    if (lines(s.dependsOn).length) svc.depends_on = lines(s.dependsOn);
    if (lines(s.networks).length) {
      svc.networks = lines(s.networks);
      for (const n of lines(s.networks)) networks.add(n);
    }
    if (s.restart) svc.restart = s.restart;
    if (s.healthcheck) svc.healthcheck = { test: ['CMD-SHELL', s.healthcheck], interval: '30s', timeout: '5s', retries: 3 };
    out[s.name] = svc;
  }
  return {
    services: out,
    ...(namedVolumes.size ? { volumes: Object.fromEntries([...namedVolumes].map((v) => [v, {}])) } : {}),
    ...(networks.size ? { networks: Object.fromEntries([...networks].map((n) => [n, {}])) } : {}),
  };
}

export function fromCompose(doc: Record<string, unknown>): Service[] {
  const services = (doc.services ?? {}) as Record<string, Record<string, unknown>>;
  const join = (v: unknown): string =>
    Array.isArray(v)
      ? v.map((x) => (typeof x === 'object' && x !== null ? `${(x as { published?: unknown }).published ?? ''}:${(x as { target?: unknown }).target ?? ''}` : String(x))).join('\n')
      : v && typeof v === 'object'
        ? Object.keys(v).join('\n')
        : String(v ?? '');
  return Object.entries(services).map(([name, s]) => ({
    ...blankService(name),
    image: String(s.image ?? ''),
    build: typeof s.build === 'string' ? s.build : s.build ? String((s.build as { context?: unknown }).context ?? '.') : '',
    ports: join(s.ports),
    volumes: join(s.volumes),
    environment: Array.isArray(s.environment)
      ? s.environment.join('\n')
      : s.environment
        ? Object.entries(s.environment as Record<string, unknown>)
            .map(([k, v]) => `${k}=${String(v ?? '')}`)
            .join('\n')
        : '',
    dependsOn: join(s.depends_on),
    networks: join(s.networks),
    restart: String(s.restart ?? ''),
    command: Array.isArray(s.command) ? s.command.join(' ') : String(s.command ?? ''),
    healthcheck:
      s.healthcheck && typeof s.healthcheck === 'object'
        ? Array.isArray((s.healthcheck as { test?: unknown }).test)
          ? (s.healthcheck as { test: string[] }).test.slice(1).join(' ')
          : String((s.healthcheck as { test?: unknown }).test ?? '')
        : '',
  }));
}

export function checkServices(services: Service[]): string[] {
  const problems: string[] = [];
  const names = new Set(services.map((s) => s.name));
  const hostPorts = new Map<string, string>();
  for (const s of services) {
    if (!s.image && !s.build) problems.push(`${s.name} needs an image or a build folder.`);
    if (!/^[a-z0-9][a-z0-9_.-]*$/.test(s.name)) problems.push(`"${s.name}" is not a valid service name (lower-case letters, digits, - _ .).`);
    for (const d of lines(s.dependsOn)) if (!names.has(d)) problems.push(`${s.name} depends on ${d}, which is not a service.`);
    for (const p of lines(s.ports)) {
      const host = p.includes(':') ? p.split(':').slice(0, -1).join(':') : '';
      if (host) {
        const owner = hostPorts.get(host);
        if (owner) problems.push(`Host port ${host} is published by both ${owner} and ${s.name}.`);
        hostPorts.set(host, s.name);
      }
    }
    if (/:latest$/.test(s.image) || (s.image && !s.image.includes(':') && !s.image.includes('@'))) problems.push(`${s.name} uses ${s.image} without a fixed version tag.`);
    for (const env of lines(s.environment))
      if (/(PASSWORD|SECRET|TOKEN|KEY)=.+/i.test(env) && !/=\$\{/.test(env)) problems.push(`${s.name} has ${env.split('=')[0]} written into the file; use an .env file or secrets instead.`);
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (name: string): void => {
    if (done.has(name)) return;
    if (visiting.has(name)) {
      problems.push(`depends_on goes round in a circle through ${name}.`);
      return;
    }
    visiting.add(name);
    for (const d of lines(services.find((s) => s.name === name)?.dependsOn ?? '')) visit(d);
    visiting.delete(name);
    done.add(name);
  };
  for (const s of services) visit(s.name);
  return problems;
}

function ComposeEditor() {
  const [services, setServices, ready] = useDocument<Service[]>('compose-editor', starter, (v) => (Array.isArray(v) ? (v as Service[]) : null));
  const [selected, setSelected] = useState(0);
  const [yaml, setYaml] = useState('');
  const current = services[selected];
  useMemo(() => {
    void import('yaml').then(({ stringify }) => setYaml(stringify(toCompose(services), { lineWidth: 0 })));
  }, [services]);
  const problems = useMemo(() => checkServices(services), [services]);
  const svg = useMemo(() => {
    const nodes: GraphNode[] = services.map((s) => ({ id: `s:${s.name}`, label: s.name, sub: s.image || `build ${s.build}`, group: 0 }));
    const edges: GraphEdge[] = services.flatMap((s) => lines(s.dependsOn).map((d) => ({ from: `s:${s.name}`, to: `s:${d}`, label: 'depends on' })));
    const nets = [...new Set(services.flatMap((s) => lines(s.networks)))];
    for (const n of nets) nodes.push({ id: `n:${n}`, label: n, sub: 'network', shape: 'ellipse', group: 1 });
    for (const s of services) for (const n of lines(s.networks)) edges.push({ from: `s:${s.name}`, to: `n:${n}`, dashed: true });
    const vols = [
      ...new Set(
        services.flatMap((s) =>
          lines(s.volumes)
            .map((v) => v.split(':')[0] ?? '')
            .filter((v) => v && !/^[./~$]/.test(v)),
        ),
      ),
    ];
    for (const v of vols) nodes.push({ id: `v:${v}`, label: v, sub: 'volume', shape: 'round', group: 2 });
    for (const s of services) for (const v of lines(s.volumes)) if (vols.includes(v.split(':')[0] ?? '')) edges.push({ from: `s:${s.name}`, to: `v:${v.split(':')[0]}`, dashed: true });
    return graphSvg(nodes, edges, { title: 'Services, networks and volumes', legend: ['service', 'network', 'volume'] });
  }, [services]);
  const update = (patch: Partial<Service>): void => setServices(services.map((s, i) => (i === selected ? { ...s, ...patch } : s)));
  const field = (key: keyof Service, label: string, multiline = false, placeholder = '') =>
    multiline ? (
      <label>
        {label}
        <textarea class="mono" rows={3} value={current?.[key] ?? ''} placeholder={placeholder} onInput={(e) => update({ [key]: e.currentTarget.value })} />
      </label>
    ) : (
      <label>
        {label}
        <input class="mono" value={current?.[key] ?? ''} placeholder={placeholder} onInput={(e) => update({ [key]: e.currentTarget.value })} />
      </label>
    );
  if (!ready) return <p class="ws-muted">Opening…</p>;
  return (
    <section class="ws" data-testid="compose-editor">
      <aside class="ws-side">
        <div class="ws-toolbar">
          <button
            type="button"
            class="button button-small"
            data-testid="compose-add"
            onClick={() => {
              setServices([...services, blankService(`service${services.length + 1}`)]);
              setSelected(services.length);
            }}
          >
            Add service
          </button>
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              void pickFile('.yml,.yaml').then(async (file) => {
                if (!file) return;
                const { parse } = await import('yaml');
                setServices(fromCompose(parse(await file.text()) as Record<string, unknown>));
                setSelected(0);
              })
            }
          >
            Open compose.yaml
          </button>
        </div>
        <div class="ws-tree">
          <ul>
            {services.map((s, i) => (
              <li key={`${s.name}-${i}`}>
                <button type="button" class={i === selected ? 'is-active' : ''} onClick={() => setSelected(i)}>
                  🐳 {s.name} <span class="ws-muted">{s.image || s.build}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {current && (
          <Sure
            class="button button-small button-quiet"
            sure={`Remove ${current.name}?`}
            onConfirm={() => {
              setServices(services.filter((_, i) => i !== selected));
              setSelected(0);
            }}
          >
            Remove service
          </Sure>
        )}
      </aside>
      <div class="ws-main">
        {current && (
          <div class="ws-grid2">
            {field('name', 'Service name')}
            {field('image', 'Image', false, 'nginx:1.27')}
            {field('build', 'Build folder (instead of an image)', false, './app')}
            {field('command', 'Command')}
            {field('ports', 'Ports (host:container, one per line)', true, '8080:80')}
            {field('volumes', 'Volumes (one per line)', true, 'data:/var/lib/data')}
            {field('environment', 'Environment (KEY=value, one per line)', true)}
            {field('dependsOn', 'Depends on (one per line)', true)}
            {field('networks', 'Networks (one per line)', true)}
            {field('healthcheck', 'Health check command')}
            <label>
              Restart
              <select value={current.restart} onChange={(e) => update({ restart: e.currentTarget.value })}>
                {['', 'no', 'always', 'on-failure', 'unless-stopped'].map((r) => (
                  <option key={r} value={r}>
                    {r || '(not set)'}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {problems.map((p) => (
          <p key={p} class="tool-note is-warning">
            {p}
          </p>
        ))}
        <div class="ws-grid2">
          <div>
            <div class="ws-toolbar">
              <strong>compose.yaml</strong>
              <span class="grow" />
              <button type="button" class="button button-small" onClick={() => void saveFile('compose.yaml', yaml, 'application/yaml')}>
                Save
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => void navigator.clipboard?.writeText(yaml)}>
                Copy
              </button>
            </div>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
            <pre class="mono" tabIndex={0} style={{ maxHeight: '420px', overflow: 'auto', background: 'var(--bg)', padding: '8px', borderRadius: '6px' }} data-testid="compose-yaml">
              {yaml}
            </pre>
          </div>
          <img src={svgDataUrl(svg)} alt="Diagram of services, networks and volumes" style={{ maxWidth: '100%', background: '#fff', borderRadius: '6px' }} />
        </div>
        <p class="ws-muted">Nothing is started: this only writes the file. Run it with "docker compose up -d" or "podman compose up -d".</p>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(ComposeEditor);
