import { type GraphEdge, type GraphNode, graphSvg, toDot, toMermaid } from '../../lib/graph-svg';
import { readSources } from '../../lib/source-files';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `variable "region" {
  type    = string
  default = "ap-south-1"
}

provider "aws" {
  region = var.region
}

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
  tags = { Name = "museum" }
}

resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.1.0/24"
}

resource "aws_security_group" "web" {
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "kiosk_api" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = "t3.small"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web.id]
  user_data              = "db=\${aws_db_instance.collection.address}"
}

resource "aws_db_instance" "collection" {
  engine            = "postgres"
  instance_class    = "db.t3.micro"
  allocated_storage = 20
  password          = "change-me"
}

data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"]
}

output "api_ip" {
  value = aws_instance.kiosk_api.public_ip
}
`;

export interface Block {
  readonly kind: string;
  readonly labels: string[];
  readonly body: string;
  readonly line: number;
  readonly file: string;
}

/** Comments removed; quoted text kept only inside ${…} interpolations. */
function refsText(body: string): string {
  let out = '';
  let i = 0;
  while (i < body.length) {
    const c = body.charAt(i);
    if (c === '#' || body.startsWith('//', i)) {
      while (i < body.length && body.charAt(i) !== '\n') i++;
    } else if (body.startsWith('/*', i)) {
      const end = body.indexOf('*/', i + 2);
      i = end === -1 ? body.length : end + 2;
    } else if (body.startsWith('<<', i) && /^<<-?([A-Z_]+)\n/.test(body.slice(i))) {
      const tag = /^<<-?([A-Z_]+)\n/.exec(body.slice(i))?.[1] ?? 'EOF';
      const end = body.indexOf(`\n${tag}`, i);
      const chunk = body.slice(i, end === -1 ? body.length : end);
      out += ` ${(chunk.match(/\$\{[^}]*\}/g) ?? []).join(' ')} `;
      i = end === -1 ? body.length : end + tag.length + 1;
    } else if (c === '"') {
      let j = i + 1;
      let chunk = '';
      while (j < body.length && body.charAt(j) !== '"') {
        if (body.charAt(j) === '\\') {
          j += 2;
          continue;
        }
        chunk += body.charAt(j);
        j++;
      }
      out += ` ${(chunk.match(/\$\{[^}]*\}/g) ?? []).join(' ')} `;
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export function parseBlocks(text: string, file: string): Block[] {
  const blocks: Block[] = [];
  const spans: [number, number][] = [];
  const clean = text;
  const re = /^[ \t]*(resource|data|module|variable|output|provider|locals|terraform|moved|import|check)\b((?:\s+"[^"\n]*"|\s+[A-Za-z_][\w-]*)*)\s*\{/gm;
  for (const m of clean.matchAll(re)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    let depth = 0;
    let end = open;
    let inString = false;
    for (let i = open; i < clean.length; i++) {
      const c = clean.charAt(i);
      if (c === '"' && clean.charAt(i - 1) !== '\\') inString = !inString;
      if (inString) continue;
      if (c === '#') {
        while (i < clean.length && clean.charAt(i) !== '\n') i++;
        continue;
      }
      if (c === '{') depth++;
      if (c === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const before = clean.slice(0, m.index ?? 0);
    if (spans.some(([a, b]) => (m.index ?? 0) > a && (m.index ?? 0) < b)) continue;
    spans.push([open, end]);
    blocks.push({
      kind: m[1] ?? '',
      labels: [...(m[2] ?? '').matchAll(/"([^"]*)"|([A-Za-z_][\w-]*)/g)].map((x) => x[1] ?? x[2] ?? ''),
      body: clean.slice(open + 1, end),
      line: (before.match(/\n/g) ?? []).length + 1,
      file,
    });
  }
  return blocks;
}

export function idOf(block: Block): string {
  switch (block.kind) {
    case 'resource':
      return `${block.labels[0]}.${block.labels[1]}`;
    case 'data':
      return `data.${block.labels[0]}.${block.labels[1]}`;
    case 'module':
      return `module.${block.labels[0]}`;
    case 'variable':
      return `var.${block.labels[0]}`;
    case 'output':
      return `output.${block.labels[0]}`;
    case 'provider':
      return `provider.${block.labels[0]}${block.body.match(/^\s*alias\s*=\s*"([^"]+)"/m) ? `.${block.body.match(/^\s*alias\s*=\s*"([^"]+)"/m)?.[1]}` : ''}`;
    default:
      return block.kind;
  }
}

export function references(body: string): string[] {
  const text = refsText(body);
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\w.])(data\.[a-z][\w-]*\.[\w-]+|module\.[\w-]+|var\.[\w-]+|local\.[\w-]+|[a-z][a-z0-9]*_[\w-]+\.[\w-]+)(?=[\s.[\]),}*]|$)/g)) {
    const ref = m[1] ?? '';
    if (/^(each|count|path|self|terraform)\./.test(ref)) continue;
    out.add(ref);
  }
  return [...out];
}

/** terraform fmt-style: two-space indent and aligned "=" in runs of attributes. */
export function formatHcl(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let depth = 0;
  let heredoc: string | null = null;
  for (const raw of lines) {
    if (heredoc) {
      out.push(raw);
      if (raw.trim() === heredoc) heredoc = null;
      continue;
    }
    const line = raw.trim();
    const hd = /<<-?([A-Z_]+)\s*$/.exec(line);
    const closes = /^[}\])]/.test(line) ? 1 : 0;
    const indent = '  '.repeat(Math.max(0, depth - closes));
    out.push(line ? indent + line : '');
    const stripped = refsText(line).replace(/\$\{[^}]*\}/g, '');
    depth += (stripped.match(/[{[(]/g) ?? []).length - (stripped.match(/[}\])]/g) ?? []).length;
    if (hd?.[1]) heredoc = hd[1];
  }
  // Align "=" across consecutive single-line attributes at the same indent.
  const result: string[] = [];
  let run: string[] = [];
  const flush = (): void => {
    if (run.length) {
      const width = Math.max(...run.map((l) => l.indexOf('=')));
      for (const l of run) {
        const at = l.indexOf('=');
        const left = l.slice(0, at).trimEnd();
        result.push(`${left.padEnd(Math.max(width, left.length + 1) - 1)} = ${l.slice(at + 1).trim()}`);
      }
    }
    run = [];
  };
  for (const l of out) {
    const attr = /^(\s*)[\w-]+\s*=(?!=)/.exec(l);
    const prev = run[0];
    if (attr && (!prev || /^\s*/.exec(prev)?.[0] === attr[1])) run.push(l);
    else {
      flush();
      if (attr) run.push(l);
      else result.push(l);
    }
  }
  flush();
  return `${result
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}

export default defineTextTool({
  input: { label: 'Terraform / OpenTofu files (.tf, a ZIP, or files with ==> path <== headers)', binary: true, accept: '.tf,.zip', sample: SAMPLE },
  output: { label: 'Architecture' },
  options: [
    {
      key: 'format',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'report', label: 'Report' },
        { value: 'fmt', label: 'Formatted code' },
        { value: 'dot', label: 'Graphviz DOT' },
        { value: 'mermaid', label: 'Mermaid' },
      ],
      default: 'report',
    },
    { key: 'vars', label: 'Show variables and outputs in the drawing', type: 'toggle', default: false },
  ],
  async run(input, o, ctx) {
    const bytes = ctx.file?.bytes ?? null;
    let files: { path: string; text: string }[];
    if (bytes && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const { unzipSync } = await import('fflate');
      const entries = unzipSync(bytes, { filter: (f) => /\.tf$/.test(f.name) && !/\.terraform\//.test(f.name) });
      files = Object.entries(entries).map(([path, data]) => ({ path, text: new TextDecoder().decode(data) }));
    } else {
      const text = bytes ? new TextDecoder().decode(bytes) : input;
      files = /^==>/m.test(text) ? await readSources(text, null) : [{ path: ctx.file?.name ?? 'main.tf', text }];
    }
    if (o.format === 'fmt') return { output: files.map((f) => (files.length > 1 ? `==> ${f.path} <==\n${formatHcl(f.text)}` : formatHcl(f.text))).join('\n') };
    const blocks = files.flatMap((f) => parseBlocks(f.text, f.path));
    const locals = new Set(blocks.filter((b) => b.kind === 'locals').flatMap((b) => [...b.body.matchAll(/^\s*([\w-]+)\s*=/gm)].map((m) => `local.${m[1]}`)));
    const ids = new Map(blocks.filter((b) => !['locals', 'terraform', 'moved', 'import', 'check'].includes(b.kind)).map((b) => [idOf(b), b]));
    const warnings: string[] = [];
    const edges: GraphEdge[] = [];
    for (const [id, block] of ids) {
      const refs = references(block.body);
      for (const dep of [...block.body.matchAll(/depends_on\s*=\s*\[([^\]]*)\]/g)].flatMap((m) =>
        (m[1] ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ))
        if (!refs.includes(dep)) refs.push(dep);
      for (const ref of refs) {
        if (ref.startsWith('local.')) {
          if (!locals.has(ref)) warnings.push(`${id} (${block.file}:${block.line}) uses ${ref}, which no locals block defines.`);
          continue;
        }
        const target = ids.has(ref) ? ref : [...ids.keys()].find((k) => ref.startsWith(`${k}.`));
        if (!target) {
          if (/^(var|module|data)\./.test(ref) || /_/.test(ref.split('.')[0] ?? '')) warnings.push(`${id} (${block.file}:${block.line}) refers to ${ref}, which is not declared in these files.`);
          continue;
        }
        if (target !== id) edges.push({ from: id, to: target, dashed: block.body.includes('depends_on') && !references(block.body.replace(/depends_on\s*=\s*\[[^\]]*\]/g, '')).includes(ref) });
      }
      if (block.kind === 'variable' && !/^\s*type\s*=/m.test(block.body)) warnings.push(`${id} has no type constraint.`);
      if (block.kind === 'variable' && !/^\s*description\s*=/m.test(block.body)) warnings.push(`${id} has no description.`);
      for (const m of block.body.matchAll(/^\s*(password|secret|secret_key|access_key|token|api_key|private_key)\s*=\s*"([^"$]+)"/gim))
        warnings.push(`${id} has a literal ${m[1]} ("${(m[2] ?? '').slice(0, 3)}…"); pass it in as a sensitive variable instead.`);
      if (block.kind === 'resource' && /^aws_(instance|vpc|subnet|s3_bucket|db_instance|security_group)$/.test(block.labels[0] ?? '') && !/^\s*tags\s*=/m.test(block.body))
        warnings.push(`${id} has no tags.`);
      if (block.kind === 'resource' && /cidr_blocks\s*=\s*\[\s*"0\.0\.0\.0\/0"/.test(block.body) && /from_port\s*=\s*22\b/.test(block.body))
        warnings.push(`${id} opens SSH (port 22) to the whole internet.`);
    }
    const providers = [...new Set([...ids.values()].filter((b) => b.kind === 'resource' || b.kind === 'data').map((b) => (b.labels[0] ?? '').split('_')[0] ?? ''))];
    const shownIds = [...ids.keys()].filter((id) => o.vars || !(id.startsWith('var.') || id.startsWith('output.') || id.startsWith('provider.')));
    const nodes: GraphNode[] = shownIds.map((id) => {
      const b = ids.get(id);
      const label = b?.kind === 'resource' ? (b.labels[1] ?? id) : b?.kind === 'data' ? (b.labels[1] ?? id) : id;
      const sub = b?.kind === 'resource' ? (b.labels[0] ?? '') : b?.kind === 'data' ? `data ${b.labels[0] ?? ''}` : (b?.kind ?? '');
      const provider = b && (b.kind === 'resource' || b.kind === 'data') ? providers.indexOf((b.labels[0] ?? '').split('_')[0] ?? '') : providers.length;
      return { id, label, sub, group: provider, shape: b?.kind === 'data' ? 'ellipse' : b?.kind === 'module' ? 'round' : 'box' };
    });
    const shown = new Set(shownIds);
    const visible = edges.filter((e) => shown.has(e.from) && shown.has(e.to));
    const counts = new Map<string, number>();
    for (const b of blocks) counts.set(b.kind, (counts.get(b.kind) ?? 0) + 1);
    const fields: Field[] = [
      { label: 'Files', value: String(files.length) },
      ...[...counts].map(([kind, n]) => ({ label: kind.charAt(0).toUpperCase() + kind.slice(1), value: String(n) })),
      { label: 'Providers', value: providers.join(', ') || '—' },
    ];
    let output: string;
    if (o.format === 'dot') output = toDot(nodes, visible, 'terraform');
    else if (o.format === 'mermaid') output = toMermaid(nodes, visible);
    else {
      const order: string[] = [];
      const done = new Set<string>();
      const visit = (id: string, stack: Set<string>): void => {
        if (done.has(id) || stack.has(id)) return;
        stack.add(id);
        for (const e of edges.filter((x) => x.from === id)) visit(e.to, stack);
        stack.delete(id);
        done.add(id);
        order.push(id);
      };
      for (const id of ids.keys()) visit(id, new Set());
      output = [
        'Creation order (dependencies first):',
        ...order
          .filter((id) => !id.startsWith('var.') && !id.startsWith('output.'))
          .map(
            (id, i) =>
              `  ${String(i + 1).padStart(3)}. ${id}${
                edges.some((e) => e.from === id)
                  ? `  ← ${edges
                      .filter((e) => e.from === id)
                      .map((e) => e.to)
                      .join(', ')}`
                  : ''
              }`,
          ),
      ].join('\n');
    }
    return {
      output,
      fields,
      warnings,
      preview: { kind: 'svg', svg: graphSvg(nodes, visible, { title: 'Infrastructure dependencies', legend: [...providers, ...(o.vars ? ['inputs and outputs'] : [])] }) },
    };
  },
});
