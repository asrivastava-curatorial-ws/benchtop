import { findFunctions } from '../../lib/code-functions';
import { ToolError } from '../../lib/errors';
import { cycles, type GraphEdge, type GraphNode, graphSvg, toDot, toMermaid } from '../../lib/graph-svg';
import { readSources } from '../../lib/source-files';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `==> app.js <==
function main(args) {
  const config = parseArgs(args);
  const data = load(config.path);
  report(summarise(data));
}

function parseArgs(args) {
  return { path: args[0] || 'data.csv' };
}

function load(path) {
  return parseCsv(readText(path));
}

function summarise(rows) {
  return rows.reduce((acc, row) => merge(acc, row), {});
}

function merge(a, b) {
  return typeof b === 'object' ? merge({ ...a }, Object.entries(b)) : a;
}

==> io.js <==
function readText(path) { return fs.readFileSync(path, 'utf8'); }
function parseCsv(text) { return text.split('\\n').map(splitLine); }
function splitLine(line) { return line.split(','); }
function report(summary) { console.log(format(summary)); }
function format(value) { return JSON.stringify(value, null, 2); }
`;

const IGNORE = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'sizeof', 'new', 'await', 'print', 'len', 'super', 'elif', 'and', 'or', 'not']);

export default defineTextTool({
  input: { label: 'Project ZIP, a source file, or files with ==> path <== headers', binary: true, accept: '.zip,.js,.ts,.py,.c,.cpp,.java,.go,.rs,.cs,.php', sample: SAMPLE },
  output: { label: 'Calls' },
  options: [
    { key: 'root', label: 'Start from function', type: 'text', default: '', placeholder: 'Every function', mono: true },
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
    { key: 'files', label: 'Show file names in boxes', type: 'toggle', default: true },
  ],
  async run(input, o, ctx) {
    const bytes = ctx.file?.bytes ?? null;
    let files = await readSources(input, bytes);
    if (files.length === 1 && ctx.file && !(bytes && bytes[0] === 0x50 && bytes[1] === 0x4b)) files = [{ path: ctx.file.name, text: files[0]?.text ?? '' }];
    const functions = files.flatMap((file) => findFunctions(file.path, file.text));
    if (functions.length === 0) return { output: '', info: 'No functions were found.' };
    const id = (fn: { name: string; file: string; line: number }): string => `${fn.file}:${fn.line}:${fn.name}`;
    const byName = new Map<string, typeof functions>();
    for (const fn of functions) {
      const short = fn.name.split(/::|\./).pop() ?? fn.name;
      byName.set(short, [...(byName.get(short) ?? []), fn]);
    }
    const edges = new Map<string, GraphEdge>();
    const callCounts = new Map<string, number>();
    for (const fn of functions) {
      const body = fn.ownBody.slice(fn.ownBody.indexOf('{') + 1 || fn.ownBody.indexOf(':') + 1);
      for (const m of body.matchAll(/(?<![\w$.])(?:this\.|self\.)?([A-Za-z_$][\w$]*)\s*\(/g)) {
        const name = m[1] ?? '';
        if (IGNORE.has(name)) continue;
        const targets = byName.get(name);
        if (!targets?.length) continue;
        const target = targets.find((t) => t.file === fn.file) ?? targets[0];
        if (!target) continue;
        const key = `${id(fn)}→${id(target)}`;
        edges.set(key, { from: id(fn), to: id(target) });
        callCounts.set(id(target), (callCounts.get(id(target)) ?? 0) + 1);
      }
    }
    let ids = functions.map(id);
    let edgeList = [...edges.values()];
    const wanted = o.root.trim();
    if (wanted) {
      const start = functions.filter((fn) => fn.name === wanted || fn.name.endsWith(`.${wanted}`) || fn.name.endsWith(`::${wanted}`));
      if (start.length === 0) throw new ToolError(`No function called ${wanted} was found.`);
      const seen = new Set(start.map(id));
      const queue = [...seen];
      while (queue.length) {
        const at = queue.shift() ?? '';
        for (const e of edgeList)
          if (e.from === at && !seen.has(e.to)) {
            seen.add(e.to);
            queue.push(e.to);
          }
      }
      ids = ids.filter((i) => seen.has(i));
      edgeList = edgeList.filter((e) => seen.has(e.from) && seen.has(e.to));
    }
    const loops = cycles(ids, edgeList);
    const inLoop = new Set(loops.flat());
    const fileNames = [...new Set(functions.map((fn) => fn.file))];
    const nodes: GraphNode[] = functions
      .filter((fn) => ids.includes(id(fn)))
      .map((fn) => ({
        id: id(fn),
        label: fn.name,
        ...(o.files ? { sub: `${fn.file.split('/').pop() ?? fn.file}:${fn.line}` } : {}),
        group: fileNames.indexOf(fn.file),
        highlight: inLoop.has(id(fn)),
      }));
    const marked = edgeList.map((e) => (loops.some((c) => c.includes(e.from) && c.includes(e.to)) ? { ...e, highlight: true } : e));
    const entry = nodes.filter((n) => !edgeList.some((e) => e.to === n.id && e.from !== n.id));
    const leaves = nodes.filter((n) => !edgeList.some((e) => e.from === n.id && e.to !== n.id));
    const fields: Field[] = [
      { label: 'Functions', value: String(nodes.length) },
      { label: 'Call links', value: String(edgeList.length) },
      { label: 'Entry points', value: String(entry.length) },
      { label: 'Recursive groups', value: String(loops.length) },
    ];
    const warnings = loops.map((loop) => `Recursion: ${loop.map((l) => l.split(':').pop()).join(' → ')}${loop.length > 1 ? ` → ${loop[0]?.split(':').pop()}` : ' calls itself'}`);
    const preview =
      nodes.length <= 140
        ? { kind: 'svg' as const, svg: graphSvg(nodes, marked, { title: wanted ? `Calls reachable from ${wanted}` : 'Call graph', legend: fileNames.slice(0, 8).map((f) => f.split('/').pop() ?? f) }) }
        : undefined;
    let output: string;
    if (o.format === 'dot') output = toDot(nodes, marked, 'calls');
    else if (o.format === 'mermaid') output = toMermaid(nodes, marked);
    else {
      const name = (i: string): string => {
        const parts = i.split(':');
        return `${parts.slice(2).join(':')} (${parts[0]}:${parts[1]})`;
      };
      output = [
        `Entry points — nothing calls them (${entry.length}):`,
        ...entry.map((n) => `  ${name(n.id)}`),
        '',
        `Leaves — they call nothing here (${leaves.length}):`,
        ...leaves.map((n) => `  ${name(n.id)}`),
        '',
        'Calls:',
        ...nodes.map((n) => {
          const out = edgeList.filter((e) => e.from === n.id).map((e) => e.to.split(':').slice(2).join(':'));
          return `  ${n.label} → ${out.length ? out.join(', ') : '—'}`;
        }),
      ].join('\n');
    }
    return { output, fields, warnings, ...(preview ? { preview } : {}) };
  },
});
