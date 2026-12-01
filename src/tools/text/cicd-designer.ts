import { ToolError } from '../../lib/errors';
import { cycles, type GraphEdge, type GraphNode, graphSvg, toMermaid } from '../../lib/graph-svg';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `name: CI
on:
  push:
    branches: [main]
  pull_request:
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run lint
  test:
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest]
        node: [20, 22]
    steps:
      - uses: actions/checkout@main
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - run: npm ci && npm test
  build:
    needs: [lint, test]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: echo "Building \${{ github.event.pull_request.title }}"
      - run: npm run build
  deploy:
    needs: build
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    environment: production
    steps:
      - run: ./deploy.sh
`;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v === undefined || v === null ? [] : [String(v)]);

interface Job {
  readonly id: string;
  readonly stage?: string;
  readonly needs: string[];
  readonly commands: string[];
  readonly uses: string[];
  readonly image?: string;
  readonly runsOn?: string;
  readonly matrix: number;
  readonly raw: Json;
}

const GITLAB_KEYWORDS = new Set(['stages', 'variables', 'default', 'include', 'workflow', 'image', 'services', 'before_script', 'after_script', 'cache', 'pages']);

export function readPipeline(doc: Json): { kind: 'github' | 'gitlab'; jobs: Job[]; stages: string[]; problems: string[] } {
  const problems: string[] = [];
  if (isObj(doc.jobs) && (doc.on !== undefined || doc.true !== undefined)) {
    const jobs: Job[] = Object.entries(doc.jobs).map(([id, raw]) => {
      const j = isObj(raw) ? raw : {};
      const steps = Array.isArray(j.steps) ? (j.steps as Json[]) : [];
      const matrix =
        isObj(j.strategy) && isObj((j.strategy as Json).matrix)
          ? Object.entries((j.strategy as Json).matrix as Json)
              .filter(([k]) => k !== 'include' && k !== 'exclude')
              .reduce((n, [, v]) => n * (Array.isArray(v) ? v.length : 1), 1)
          : 1;
      if (!j['runs-on'] && !j.uses) problems.push(`Job ${id} has no runs-on.`);
      if (!j.uses && steps.length === 0) problems.push(`Job ${id} has no steps.`);
      steps.forEach((step, i) => {
        if (!step.run && !step.uses) problems.push(`Job ${id}, step ${i + 1} has neither run nor uses.`);
        const uses = String(step.uses ?? '');
        if (/@(main|master|HEAD)$/.test(uses)) problems.push(`Job ${id} uses ${uses}; pin a release tag or commit so the workflow cannot change under you.`);
        if (uses && !uses.includes('@') && !uses.startsWith('./') && !uses.startsWith('docker://')) problems.push(`Job ${id} uses ${uses} without a version.`);
        const run = String(step.run ?? '');
        if (/\$\{\{\s*github\.event\.(issue|pull_request|comment|review|head_commit)\.(title|body|message|head\.ref)/.test(run))
          problems.push(
            `Job ${id}, step ${i + 1} puts user-controlled text (${/github\.event\.[\w.]+/.exec(run)?.[0]}) straight into a shell command; pass it through env: instead to avoid script injection.`,
          );
        if (/\$\{\{\s*secrets\./.test(run)) problems.push(`Job ${id}, step ${i + 1} expands a secret inside run:; pass it through env: so it is not written into the script.`);
      });
      if (!j['timeout-minutes']) problems.push(`Job ${id} has no timeout-minutes (the default is 6 hours).`);
      return {
        id,
        needs: list(j.needs),
        commands: steps.map((s) => String(s.run ?? '')).filter(Boolean),
        uses: steps.map((s) => String(s.uses ?? '')).filter(Boolean),
        ...(isObj(j.container) || typeof j.container === 'string' ? { image: String(isObj(j.container) ? (j.container as Json).image : j.container) } : {}),
        runsOn: String(j['runs-on'] ?? ''),
        matrix,
        raw: j,
      };
    });
    if (!doc.permissions) problems.push('No top-level permissions: block; the token gets the repository default, which may allow writing. Add "permissions: contents: read".');
    return { kind: 'github', jobs, stages: [], problems };
  }
  const stages = list(doc.stages).length ? list(doc.stages) : ['build', 'test', 'deploy'];
  const jobs: Job[] = Object.entries(doc)
    .filter(([key, v]) => !GITLAB_KEYWORDS.has(key) && !key.startsWith('.') && isObj(v))
    .map(([id, raw]) => {
      const j = raw as Json;
      const stage = String(j.stage ?? 'test');
      if (!stages.includes(stage)) problems.push(`Job ${id} is in stage "${stage}", which is not listed in stages.`);
      if (!j.script && !j.trigger && !j.extends) problems.push(`Job ${id} has no script.`);
      const needs = Array.isArray(j.needs) ? (j.needs as unknown[]).map((n) => (isObj(n) ? String(n.job) : String(n))) : [];
      return {
        id,
        stage,
        needs,
        commands: [...list(j.before_script), ...list(j.script)],
        uses: [],
        ...(j.image ? { image: String(isObj(j.image) ? (j.image as Json).name : j.image) } : {}),
        matrix: isObj(j.parallel) && Array.isArray((j.parallel as Json).matrix) ? ((j.parallel as Json).matrix as Json[]).length : 1,
        raw: j,
      };
    });
  if (jobs.length === 0) throw new ToolError('No jobs were found. Paste a GitHub Actions workflow or a .gitlab-ci.yml.');
  return { kind: 'gitlab', jobs, stages, problems };
}

/** Dependency level of each job: 0 for jobs that need nothing. */
function levels(jobs: Job[]): Map<string, number> {
  const out = new Map<string, number>();
  const visit = (id: string, depth: number): number => {
    if (depth > jobs.length) return 0;
    const known = out.get(id);
    if (known !== undefined) return known;
    const job = jobs.find((j) => j.id === id);
    const level = job?.needs.length ? Math.max(...job.needs.map((n) => visit(n, depth + 1))) + 1 : 0;
    out.set(id, level);
    return level;
  };
  for (const j of jobs) visit(j.id, 0);
  return out;
}

export function toGitLab(jobs: Job[]): string {
  const lv = levels(jobs);
  const max = Math.max(0, ...lv.values());
  const stageNames = Array.from({ length: max + 1 }, (_, i) => `stage${i + 1}`);
  const lines = ['# Converted from GitHub Actions by Benchtop; review images and secrets.', 'stages:', ...stageNames.map((s) => `  - ${s}`), ''];
  for (const j of jobs) {
    lines.push(`${j.id}:`, `  stage: ${stageNames[lv.get(j.id) ?? 0]}`, `  image: ${j.image ?? (/windows/.test(j.runsOn ?? '') ? 'mcr.microsoft.com/windows/servercore:ltsc2022' : 'node:22')}`);
    if (j.needs.length) lines.push(`  needs: [${j.needs.join(', ')}]`);
    lines.push('  script:');
    for (const u of j.uses) lines.push(`    # was: uses ${u}`);
    for (const c of j.commands) for (const line of c.split('\n').filter(Boolean)) lines.push(`    - ${JSON.stringify(line)}`);
    if (j.commands.length === 0) lines.push('    - echo "nothing to run"');
    if (isObj(j.raw.if)) lines.push('  rules:', '    - when: on_success');
    lines.push('');
  }
  return lines.join('\n');
}

export function toGitHub(jobs: Job[], stages: string[]): string {
  const lines = ['# Converted from GitLab CI by Benchtop; review runners and secrets.', 'name: CI', 'on:', '  push:', '  pull_request:', 'permissions:', '  contents: read', 'jobs:'];
  for (const j of jobs) {
    const stageIndex = stages.indexOf(j.stage ?? '');
    const previous = j.needs.length ? j.needs : jobs.filter((k) => stages.indexOf(k.stage ?? '') === stageIndex - 1).map((k) => k.id);
    lines.push(`  ${j.id.replace(/[^\w-]/g, '-')}:`, '    runs-on: ubuntu-latest', '    timeout-minutes: 30');
    if (j.image) lines.push(`    container: ${j.image}`);
    if (previous.length) lines.push(`    needs: [${previous.map((p) => p.replace(/[^\w-]/g, '-')).join(', ')}]`);
    lines.push('    steps:', '      - uses: actions/checkout@v4');
    for (const c of j.commands) lines.push(`      - run: ${JSON.stringify(c)}`);
  }
  return `${lines.join('\n')}\n`;
}

export default defineTextTool({
  input: { label: 'GitHub Actions workflow or .gitlab-ci.yml', language: 'yaml', sample: SAMPLE, accept: '.yml,.yaml' },
  output: { label: 'Pipeline' },
  options: [
    {
      key: 'output',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'report', label: 'Report' },
        { value: 'convert', label: 'Convert (GitHub ⇄ GitLab)' },
        { value: 'mermaid', label: 'Mermaid' },
      ],
      default: 'report',
    },
  ],
  async run(input, o) {
    const { parse } = await import('yaml');
    let doc: unknown;
    try {
      doc = parse(input);
    } catch (error) {
      throw new ToolError(`The YAML is not valid: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!isObj(doc)) throw new ToolError('A pipeline file is a YAML mapping.');
    const p = readPipeline(doc);
    const ids = new Set(p.jobs.map((j) => j.id));
    for (const j of p.jobs) for (const n of j.needs) if (!ids.has(n)) p.problems.unshift(`Job ${j.id} needs ${n}, which does not exist.`);
    const edges: GraphEdge[] = [];
    for (const j of p.jobs) {
      if (j.needs.length) for (const n of j.needs) if (ids.has(n)) edges.push({ from: n, to: j.id });
      if (p.kind === 'gitlab' && !j.needs.length) {
        const index = p.stages.indexOf(j.stage ?? '');
        for (const k of p.jobs) if (p.stages.indexOf(k.stage ?? '') === index - 1) edges.push({ from: k.id, to: j.id, dashed: true });
      }
    }
    const loops = cycles([...ids], edges);
    for (const loop of loops) p.problems.unshift(`Jobs wait for each other in a circle: ${loop.join(' → ')}.`);
    const stageList = p.kind === 'gitlab' ? p.stages : [];
    const nodes: GraphNode[] = p.jobs.map((j) => ({
      id: j.id,
      label: j.id,
      sub: p.kind === 'gitlab' ? `${j.stage}${j.matrix > 1 ? ` ×${j.matrix}` : ''}` : `${j.runsOn ?? ''}${j.matrix > 1 ? ` ×${j.matrix}` : ''}`,
      group: p.kind === 'gitlab' ? Math.max(0, stageList.indexOf(j.stage ?? '')) : 0,
    }));
    const lv = levels(p.jobs);
    const fields: Field[] = [
      { label: 'System', value: p.kind === 'github' ? 'GitHub Actions' : 'GitLab CI' },
      { label: 'Jobs', value: String(p.jobs.length) },
      { label: 'Runs including matrix', value: String(p.jobs.reduce((s, j) => s + j.matrix, 0)) },
      { label: 'Longest chain', value: `${Math.max(0, ...lv.values()) + 1} job(s)` },
    ];
    let output: string;
    if (o.output === 'convert') output = p.kind === 'github' ? toGitLab(p.jobs) : toGitHub(p.jobs, p.stages);
    else if (o.output === 'mermaid') output = toMermaid(nodes, edges);
    else
      output = p.jobs
        .map(
          (j) =>
            `${j.id}${j.stage ? ` [${j.stage}]` : ''}${j.needs.length ? ` ← ${j.needs.join(', ')}` : ''}${j.matrix > 1 ? `  (matrix ×${j.matrix})` : ''}\n${[...j.uses.map((u) => `    uses ${u}`), ...j.commands.map((c) => `    $ ${c.split('\n')[0]}${c.includes('\n') ? ' …' : ''}`)].join('\n')}`,
        )
        .join('\n');
    return {
      output,
      ...(o.output === 'convert' ? { language: 'yaml' as const } : {}),
      fields,
      warnings: p.problems,
      preview: {
        kind: 'svg',
        svg: graphSvg(nodes, edges, { title: p.kind === 'github' ? 'Jobs and needs' : 'Stages and jobs', direction: 'right', ...(stageList.length ? { legend: stageList.slice(0, 8) } : {}) }),
      },
    };
  },
});
