import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

interface Node {
  readonly type: string;
  readonly start?: number;
  readonly end?: number;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
const SKIP = new Set(['type', 'start', 'end', 'loc', 'range', 'raw']);

function lineCol(source: string, offset: number): string {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return `${line}:${offset - last}`;
}

function summary(node: Node): string {
  const bits: string[] = [];
  for (const key of ['name', 'operator', 'kind', 'value', 'computed', 'async', 'generator', 'prefix', 'method', 'shorthand', 'static']) {
    const value = node[key];
    if (value === undefined || value === null || value === false || typeof value === 'object') continue;
    bits.push(key === 'name' || key === 'value' ? JSON.stringify(value) : `${key}=${String(value)}`);
  }
  return bits.join(' ');
}

/** An indented outline: one line per node with its key, type, notable values and position. */
export function outline(root: Node, source: string, showPositions: boolean): { text: string; count: number; depth: number } {
  const lines: string[] = [];
  let count = 0;
  let depth = 0;
  const walk = (node: Node, key: string, level: number): void => {
    count++;
    depth = Math.max(depth, level);
    const position = showPositions && node.start !== undefined && node.end !== undefined ? `  [${lineCol(source, node.start)}–${lineCol(source, node.end)}]` : '';
    const extra = summary(node);
    lines.push(`${'  '.repeat(level)}${key ? `${key}: ` : ''}${node.type}${extra ? ` ${extra}` : ''}${position}`);
    for (const [childKey, value] of Object.entries(node)) {
      if (SKIP.has(childKey)) continue;
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          if (isNode(item)) walk(item, `${childKey}[${index}]`, level + 1);
        });
      } else if (isNode(value)) {
        walk(value, childKey, level + 1);
      }
    }
  };
  walk(root, '', 0);
  return { text: lines.join('\n'), count, depth };
}

interface JsonNode {
  type: 'Object' | 'Array' | 'String' | 'Number' | 'Boolean' | 'Null';
  start: number;
  end: number;
  value?: unknown;
  members?: { type: 'Property'; key: string; start: number; end: number; value: JsonNode }[];
  elements?: JsonNode[];
}

/** A small JSON parser that keeps positions, so JSON gets the same outline as JavaScript. */
export function parseJsonAst(text: string): JsonNode {
  let i = 0;
  const fail = (what: string): never => {
    throw new ToolError(`${what} at ${lineCol(text, i)}.`);
  };
  const space = (): void => {
    while (i < text.length && /\s/.test(text.charAt(i))) i++;
  };
  const string = (): string => {
    const start = i;
    i++;
    while (i < text.length && text.charAt(i) !== '"') i += text.charAt(i) === '\\' ? 2 : 1;
    if (i >= text.length) fail('Unterminated string');
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const value = (): JsonNode => {
    space();
    const start = i;
    const c = text.charAt(i);
    if (c === '{') {
      i++;
      const members: NonNullable<JsonNode['members']> = [];
      space();
      if (text.charAt(i) === '}') {
        i++;
        return { type: 'Object', start, end: i, members };
      }
      for (;;) {
        space();
        const keyStart = i;
        if (text.charAt(i) !== '"') fail('Expected a property name');
        const key = string();
        space();
        if (text.charAt(i) !== ':') fail('Expected ":"');
        i++;
        const item = value();
        members.push({ type: 'Property', key, start: keyStart, end: item.end, value: item });
        space();
        if (text.charAt(i) === ',') {
          i++;
          continue;
        }
        if (text.charAt(i) === '}') {
          i++;
          return { type: 'Object', start, end: i, members };
        }
        fail('Expected "," or "}"');
      }
    }
    if (c === '[') {
      i++;
      const elements: JsonNode[] = [];
      space();
      if (text.charAt(i) === ']') {
        i++;
        return { type: 'Array', start, end: i, elements };
      }
      for (;;) {
        elements.push(value());
        space();
        if (text.charAt(i) === ',') {
          i++;
          continue;
        }
        if (text.charAt(i) === ']') {
          i++;
          return { type: 'Array', start, end: i, elements };
        }
        fail('Expected "," or "]"');
      }
    }
    if (c === '"') {
      const parsed = string();
      return { type: 'String', start, end: i, value: parsed };
    }
    const literal = /^(true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!literal?.[1]) return fail('Unexpected character');
    i += literal[1].length;
    const parsed = JSON.parse(literal[1]) as unknown;
    return { type: parsed === null ? 'Null' : typeof parsed === 'boolean' ? 'Boolean' : 'Number', start, end: i, value: parsed };
  };
  const root = value();
  space();
  if (i < text.length) fail('Unexpected text after the JSON value');
  return root;
}

export default defineTextTool({
  input: {
    label: 'Source',
    language: 'javascript',
    sample: `import { readFile } from 'node:fs/promises';

export async function wordCount(path) {
  const text = await readFile(path, 'utf8');
  return text.split(/\\s+/).filter(Boolean).length;
}
`,
  },
  output: { label: 'Syntax tree' },
  options: [
    {
      key: 'language',
      label: 'Language',
      type: 'segmented',
      choices: [
        { value: 'js', label: 'JavaScript' },
        { value: 'json', label: 'JSON' },
      ],
      default: 'js',
    },
    {
      key: 'sourceType',
      label: 'Source type',
      type: 'segmented',
      choices: [
        { value: 'module', label: 'Module' },
        { value: 'script', label: 'Script' },
      ],
      default: 'module',
      showIf: (v) => v.language === 'js',
    },
    {
      key: 'view',
      label: 'Show',
      type: 'segmented',
      choices: [
        { value: 'outline', label: 'Outline' },
        { value: 'json', label: 'ESTree JSON' },
      ],
      default: 'outline',
    },
    { key: 'positions', label: 'Line and column of each node', type: 'toggle', default: true },
  ],
  async run(input, o) {
    let root: Node;
    if (o.language === 'json') {
      root = parseJsonAst(input) as unknown as Node;
    } else {
      const { parse } = await import('acorn');
      try {
        root = parse(input, { ecmaVersion: 'latest', sourceType: o.sourceType === 'script' ? 'script' : 'module', allowHashBang: true }) as unknown as Node;
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : String(error));
      }
    }
    const tree = outline(root, input, o.positions);
    const fields: Field[] = [
      { label: 'Nodes', value: String(tree.count) },
      { label: 'Deepest level', value: String(tree.depth) },
    ];
    if (o.view === 'json') {
      const json = JSON.stringify(root, (key, value: unknown) => (!o.positions && (key === 'start' || key === 'end') ? undefined : value), 2);
      return { output: json, language: 'json', fields };
    }
    return { output: tree.text, fields };
  },
});
