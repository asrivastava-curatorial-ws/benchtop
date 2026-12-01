import { ToolError } from '../../lib/errors';
import { type GraphEdge, type GraphNode, graphSvg, toDot, toMermaid } from '../../lib/graph-svg';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata: { name: gallery }
spec:
  rules:
    - host: gallery.example.org
      http:
        paths:
          - path: /
            pathType: Prefix
            backend: { service: { name: web, port: { number: 80 } } }
          - path: /api
            pathType: Prefix
            backend: { service: { name: api, port: { number: 8080 } } }
---
apiVersion: v1
kind: Service
metadata: { name: web }
spec:
  selector: { app: web }
  ports: [{ port: 80, targetPort: 8080 }]
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: web }
spec:
  replicas: 2
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      containers:
        - name: web
          image: nginx:1.27
          ports: [{ containerPort: 8080 }]
          envFrom: [{ configMapRef: { name: web-config } }]
          resources: { requests: { cpu: 100m, memory: 128Mi }, limits: { memory: 256Mi } }
          readinessProbe: { httpGet: { path: /, port: 8080 } }
---
apiVersion: v1
kind: Service
metadata: { name: api }
spec:
  selector: { app: api }
  ports: [{ port: 8080 }]
---
apiVersion: apps/v1
kind: StatefulSet
metadata: { name: api }
spec:
  serviceName: api
  selector: { matchLabels: { app: api } }
  template:
    metadata: { labels: { app: api } }
    spec:
      containers:
        - name: api
          image: museum/api:latest
          env:
            - name: DB_PASSWORD
              valueFrom: { secretKeyRef: { name: db-secret, key: password } }
          volumeMounts: [{ name: data, mountPath: /data }]
      volumes:
        - name: data
          persistentVolumeClaim: { claimName: api-data }
---
apiVersion: v1
kind: ConfigMap
metadata: { name: web-config }
data: { THEME: dark }
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: { name: api-data }
spec: { accessModes: [ReadWriteOnce], resources: { requests: { storage: 5Gi } } }
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata: { name: web }
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: web }
  minReplicas: 2
  maxReplicas: 6
`;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const get = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((at, key) => (isObj(at) ? at[key] : undefined), o);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

const WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'Pod']);
const GROUPS = ['Ingress', 'Service', 'Workload', 'Config', 'Storage', 'Other'];
const groupOf = (kind: string): number =>
  kind === 'Ingress' || kind === 'HTTPRoute' || kind === 'Gateway'
    ? 0
    : kind === 'Service'
      ? 1
      : WORKLOADS.has(kind)
        ? 2
        : kind === 'ConfigMap' || kind === 'Secret' || kind === 'ServiceAccount'
          ? 3
          : kind === 'PersistentVolumeClaim' || kind === 'PersistentVolume' || kind === 'StorageClass'
            ? 4
            : 5;

interface Resource {
  readonly kind: string;
  readonly name: string;
  readonly ns: string;
  readonly doc: Obj;
}

const key = (r: { kind: string; name: string; ns: string }): string => `${r.kind}/${r.ns}/${r.name}`;

function podSpec(r: Resource): Obj | undefined {
  if (r.kind === 'Pod') return get(r.doc, 'spec') as Obj | undefined;
  if (r.kind === 'CronJob') return get(r.doc, 'spec.jobTemplate.spec.template.spec') as Obj | undefined;
  return get(r.doc, 'spec.template.spec') as Obj | undefined;
}

function podLabels(r: Resource): Obj {
  if (r.kind === 'Pod') return (get(r.doc, 'metadata.labels') as Obj) ?? {};
  if (r.kind === 'CronJob') return (get(r.doc, 'spec.jobTemplate.spec.template.metadata.labels') as Obj) ?? {};
  return (get(r.doc, 'spec.template.metadata.labels') as Obj) ?? {};
}

const matches = (selector: Obj | undefined, labels: Obj): boolean => Boolean(selector && Object.keys(selector).length && Object.entries(selector).every(([k, v]) => String(labels[k]) === String(v)));

export function analyse(docs: Obj[]): { resources: Resource[]; edges: GraphEdge[]; warnings: string[] } {
  const resources: Resource[] = docs
    .filter((d) => typeof d.kind === 'string')
    .flatMap((d) => (d.kind === 'List' ? list(d.items) : [d]))
    .map((d) => ({ kind: String(d.kind), name: String(get(d, 'metadata.name') ?? '(unnamed)'), ns: String(get(d, 'metadata.namespace') ?? 'default'), doc: d }));
  const index = new Map(resources.map((r) => [key(r), r]));
  const find = (kind: string, name: string, ns: string): Resource | undefined => index.get(key({ kind, name, ns }));
  const edges: GraphEdge[] = [];
  const warnings: string[] = [];
  const link = (from: Resource, kind: string, name: string, label?: string, optional = false): void => {
    const target = find(kind, name, from.ns);
    if (target) edges.push({ from: key(from), to: key(target), ...(label ? { label } : {}) });
    else if (!optional) warnings.push(`${from.kind} ${from.name} refers to ${kind} ${name}, which is not in these manifests.`);
  };
  for (const r of resources) {
    if (r.kind === 'Service') {
      const selector = get(r.doc, 'spec.selector') as Obj | undefined;
      const targets = resources.filter((w) => WORKLOADS.has(w.kind) && w.ns === r.ns && matches(selector, podLabels(w)));
      if (selector && targets.length === 0) warnings.push(`Service ${r.name} selects ${JSON.stringify(selector)} but no workload has those pod labels.`);
      for (const w of targets) {
        edges.push({
          from: key(r),
          to: key(w),
          label: list(get(r.doc, 'spec.ports'))
            .map((p) => `${p.port}→${p.targetPort ?? p.port}`)
            .join(', '),
        });
        const containerPorts = list(podSpec(w)?.containers).flatMap((c) => list(c.ports).map((p) => [p.containerPort, p.name]));
        for (const port of list(get(r.doc, 'spec.ports'))) {
          const target = port.targetPort ?? port.port;
          if (containerPorts.length && !containerPorts.some(([n, name]) => String(n) === String(target) || name === target))
            warnings.push(`Service ${r.name} sends to port ${String(target)}, which ${w.kind} ${w.name} does not declare.`);
        }
      }
    }
    if (r.kind === 'Ingress') {
      const backends = [
        get(r.doc, 'spec.defaultBackend'),
        ...list(get(r.doc, 'spec.rules')).flatMap((rule) =>
          list(get(rule, 'http.paths')).map((path) => ({ ...(isObj(path.backend) ? path.backend : {}), __label: `${rule.host ?? '*'}${path.path ?? ''}` })),
        ),
      ];
      for (const b of backends) {
        if (!isObj(b)) continue;
        const name = (get(b, 'service.name') ?? b.serviceName) as string | undefined;
        if (name) link(r, 'Service', name, String(b.__label ?? ''));
      }
    }
    if (r.kind === 'HTTPRoute') for (const rule of list(get(r.doc, 'spec.rules'))) for (const ref of list(rule.backendRefs)) link(r, String(ref.kind ?? 'Service'), String(ref.name));
    if (r.kind === 'HorizontalPodAutoscaler') {
      const target = get(r.doc, 'spec.scaleTargetRef') as Obj | undefined;
      if (target) link(r, String(target.kind), String(target.name), `${get(r.doc, 'spec.minReplicas') ?? 1}–${get(r.doc, 'spec.maxReplicas') ?? '?'}`);
    }
    if (r.kind === 'NetworkPolicy') {
      const selector = get(r.doc, 'spec.podSelector.matchLabels') as Obj | undefined;
      for (const w of resources.filter((x) => WORKLOADS.has(x.kind) && x.ns === r.ns && (selector && Object.keys(selector).length ? matches(selector, podLabels(x)) : true)))
        edges.push({ from: key(r), to: key(w), dashed: true, label: 'policy' });
    }
    const spec = WORKLOADS.has(r.kind) ? podSpec(r) : undefined;
    if (!spec) continue;
    const seen = new Set<string>();
    const once = (kind: string, name: string, label?: string, optional = false): void => {
      if (seen.has(`${kind}/${name}`)) return;
      seen.add(`${kind}/${name}`);
      link(r, kind, name, label, optional);
    };
    for (const v of list(spec.volumes)) {
      if (get(v, 'configMap.name')) once('ConfigMap', String(get(v, 'configMap.name')), 'volume', get(v, 'configMap.optional') === true);
      if (get(v, 'secret.secretName')) once('Secret', String(get(v, 'secret.secretName')), 'volume', get(v, 'secret.optional') === true);
      if (get(v, 'persistentVolumeClaim.claimName')) once('PersistentVolumeClaim', String(get(v, 'persistentVolumeClaim.claimName')), 'volume');
    }
    if (typeof spec.serviceAccountName === 'string') once('ServiceAccount', spec.serviceAccountName, undefined, true);
    for (const c of [...list(spec.containers), ...list(spec.initContainers)]) {
      for (const from of list(c.envFrom)) {
        if (get(from, 'configMapRef.name')) once('ConfigMap', String(get(from, 'configMapRef.name')), 'env', get(from, 'configMapRef.optional') === true);
        if (get(from, 'secretRef.name')) once('Secret', String(get(from, 'secretRef.name')), 'env', get(from, 'secretRef.optional') === true);
      }
      for (const env of list(c.env)) {
        if (get(env, 'valueFrom.configMapKeyRef.name')) once('ConfigMap', String(get(env, 'valueFrom.configMapKeyRef.name')), 'env');
        if (get(env, 'valueFrom.secretKeyRef.name')) once('Secret', String(get(env, 'valueFrom.secretKeyRef.name')), 'env');
      }
      const image = String(c.image ?? '');
      const name = `${r.kind} ${r.name}, container ${String(c.name ?? '?')}`;
      if (!image) warnings.push(`${name} has no image.`);
      else if (!/[:@]/.test(image.split('/').pop() ?? '') || /:latest$/.test(image)) warnings.push(`${name} uses ${image}; pin a version tag or digest so rollouts are repeatable.`);
      if (!get(c, 'resources.requests')) warnings.push(`${name} sets no resource requests, so the scheduler cannot place it well.`);
      if (!get(c, 'resources.limits.memory')) warnings.push(`${name} has no memory limit.`);
      if (['Deployment', 'StatefulSet', 'DaemonSet'].includes(r.kind) && !c.readinessProbe) warnings.push(`${name} has no readiness probe, so traffic may reach it before it is ready.`);
      if (get(c, 'securityContext.privileged') === true) warnings.push(`${name} runs privileged.`);
    }
  }
  return { resources, edges, warnings };
}

export default defineTextTool({
  input: { label: 'Kubernetes manifests (YAML, several documents)', language: 'yaml', sample: SAMPLE, accept: '.yaml,.yml,.json' },
  output: { label: 'Topology' },
  options: [
    {
      key: 'format',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'report', label: 'Report' },
        { value: 'dot', label: 'Graphviz DOT' },
        { value: 'mermaid', label: 'Mermaid' },
      ],
      default: 'report',
    },
    { key: 'checks', label: 'Best-practice checks', type: 'toggle', default: true },
  ],
  async run(input, o) {
    const { parseAllDocuments } = await import('yaml');
    const docs = parseAllDocuments(input);
    const errors = docs.flatMap((d) => d.errors);
    if (errors[0]) throw new ToolError(`The YAML is not valid: ${errors[0].message}`);
    const objects = docs.map((d) => d.toJS() as unknown).filter(isObj);
    const { resources, edges, warnings } = analyse(objects);
    if (resources.length === 0) return { output: '', info: 'No Kubernetes objects (with a "kind") were found.' };
    const nodes: GraphNode[] = resources.map((r) => ({
      id: key(r),
      label: r.name,
      sub: `${r.kind}${r.ns !== 'default' ? ` · ${r.ns}` : ''}`,
      group: groupOf(r.kind),
      shape: r.kind === 'Service' ? 'round' : r.kind === 'Ingress' ? 'diamond' : 'box',
    }));
    const counts = new Map<string, number>();
    for (const r of resources) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
    const fields: Field[] = [
      { label: 'Objects', value: String(resources.length) },
      { label: 'Kinds', value: [...counts].map(([k, n]) => `${k} ×${n}`).join(', ') },
      { label: 'Links', value: String(edges.length) },
      { label: 'Namespaces', value: [...new Set(resources.map((r) => r.ns))].join(', ') },
    ];
    let output: string;
    if (o.format === 'dot') output = toDot(nodes, edges, 'cluster');
    else if (o.format === 'mermaid') output = toMermaid(nodes, edges);
    else {
      const byId = new Map(resources.map((r) => [key(r), r]));
      const name = (id: string): string => {
        const r = byId.get(id);
        return r ? `${r.kind} ${r.name}` : id;
      };
      output = resources
        .map((r) => {
          const out = edges.filter((e) => e.from === key(r)).map((e) => `    → ${name(e.to)}${e.label ? `  (${e.label})` : ''}`);
          const replicas = get(r.doc, 'spec.replicas');
          return `${r.kind} ${r.name}${r.ns !== 'default' ? ` [${r.ns}]` : ''}${replicas !== undefined ? ` ×${String(replicas)}` : ''}${out.length ? `\n${out.join('\n')}` : ''}`;
        })
        .join('\n');
    }
    const shown = o.checks ? warnings : warnings.filter((w) => /refers to|selects|sends to port/.test(w));
    return { output, fields, warnings: shown, preview: { kind: 'svg', svg: graphSvg(nodes, edges, { title: 'Kubernetes topology', legend: GROUPS }) } };
  },
});
