/** JSON Schema visual designer: build the schema as a tree of fields, or infer it from an example, then get the schema, an example document, TypeScript types and validation. */
import { Validator } from '@cfworker/json-schema';
import { useMemo, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';

export type SType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';

export interface SNode {
  id: string;
  name: string;
  type: SType;
  required: boolean;
  description: string;
  format: string;
  enumValues: string;
  minimum: string;
  maximum: string;
  pattern: string;
  children: SNode[];
  items: SNode | null;
}

let counter = 0;
const nid = (): string => `s${Date.now().toString(36)}${(counter++).toString(36)}`;
export const field = (name: string, type: SType, extra: Partial<SNode> = {}): SNode => ({
  id: nid(),
  name,
  type,
  required: false,
  description: '',
  format: '',
  enumValues: '',
  minimum: '',
  maximum: '',
  pattern: '',
  children: [],
  items: type === 'array' ? field('item', 'string') : null,
  ...extra,
});

function starter(): SNode {
  return field('Exhibit', 'object', {
    description: 'A museum exhibit record',
    children: [
      field('id', 'string', { required: true, pattern: '^EX-[0-9]{4}$' }),
      field('title', 'string', { required: true }),
      field('gallery', 'string', { enumValues: 'Engines, Electricity, Space, Biotech' }),
      field('year', 'integer', { minimum: '1800', maximum: '2100' }),
      field('interactive', 'boolean'),
      field('tags', 'array', { items: field('tag', 'string') }),
      field('dimensions', 'object', { children: [field('width_cm', 'number', { required: true, minimum: '0' }), field('height_cm', 'number', { required: true, minimum: '0' })] }),
    ],
  });
}

const enumList = (n: SNode): unknown[] =>
  n.enumValues
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (n.type === 'number' || n.type === 'integer' ? Number(s) : s));

export function toSchema(n: SNode, root = true): Record<string, unknown> {
  const s: Record<string, unknown> = root ? { $schema: 'https://json-schema.org/draft/2020-12/schema', title: n.name } : {};
  s.type = n.type;
  if (n.description) s.description = n.description;
  if (n.format && n.type === 'string') s.format = n.format;
  if (n.enumValues.trim()) s.enum = enumList(n);
  if (n.pattern && n.type === 'string') s.pattern = n.pattern;
  const lo = n.minimum.trim();
  const hi = n.maximum.trim();
  if (n.type === 'string') {
    if (lo) s.minLength = Number(lo);
    if (hi) s.maxLength = Number(hi);
  } else if (n.type === 'array') {
    if (lo) s.minItems = Number(lo);
    if (hi) s.maxItems = Number(hi);
  } else if (n.type === 'number' || n.type === 'integer') {
    if (lo) s.minimum = Number(lo);
    if (hi) s.maximum = Number(hi);
  }
  if (n.type === 'object') {
    s.properties = Object.fromEntries(n.children.map((c) => [c.name, toSchema(c, false)]));
    const req = n.children.filter((c) => c.required).map((c) => c.name);
    if (req.length) s.required = req;
    s.additionalProperties = false;
  }
  if (n.type === 'array' && n.items) s.items = toSchema(n.items, false);
  return s;
}

export function example(n: SNode): unknown {
  const e = enumList(n);
  if (e.length) return e[0];
  switch (n.type) {
    case 'object':
      return Object.fromEntries(n.children.map((c) => [c.name, example(c)]));
    case 'array':
      return n.items ? [example(n.items)] : [];
    case 'number':
    case 'integer': {
      const lo = n.minimum ? Number(n.minimum) : 0;
      const hi = n.maximum ? Number(n.maximum) : lo + 10;
      return n.type === 'integer' ? Math.round((lo + hi) / 2) : (lo + hi) / 2;
    }
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      if (n.format === 'date') return '2026-01-31';
      if (n.format === 'date-time') return '2026-01-31T10:00:00Z';
      if (n.format === 'email') return 'curator@example.org';
      if (n.format === 'uri') return 'https://example.org/';
      if (n.format === 'uuid') return '123e4567-e89b-42d3-a456-426614174000';
      if (n.pattern === '^EX-[0-9]{4}$') return 'EX-0001';
      return n.name;
  }
}

const pascal = (s: string): string => s.replace(/(^|[^A-Za-z0-9])([A-Za-z0-9])/g, (_, __, c: string) => c.toUpperCase()).replace(/^[^A-Za-z]/, 'T') || 'Item';

export function toTypeScript(root: SNode): string {
  const out: string[] = [];
  const typeOf = (n: SNode, hint: string): string => {
    const e = enumList(n);
    if (e.length) return e.map((v) => JSON.stringify(v)).join(' | ');
    if (n.type === 'object') return emit(n, pascal(hint));
    if (n.type === 'array') return `${n.items ? wrap(typeOf(n.items, `${hint}Item`)) : 'unknown'}[]`;
    return n.type === 'integer' ? 'number' : n.type;
  };
  const wrap = (t: string) => (t.includes('|') ? `(${t})` : t);
  const emit = (n: SNode, name: string): string => {
    const lines = n.children.map(
      (c) => `${c.description ? `  /** ${c.description} */\n` : ''}  ${/^[A-Za-z_$][\w$]*$/.test(c.name) ? c.name : JSON.stringify(c.name)}${c.required ? '' : '?'}: ${typeOf(c, c.name)};`,
    );
    out.push(`export interface ${name} {\n${lines.join('\n')}\n}`);
    return name;
  };
  typeOf(root, root.name);
  return out.join('\n\n');
}

/** Builds a tree from an example document. */
export function infer(value: unknown, name = 'Root'): SNode {
  if (Array.isArray(value)) return field(name, 'array', { items: value.length ? infer(value[0], 'item') : field('item', 'string') });
  if (value === null) return field(name, 'null');
  if (typeof value === 'object') return field(name, 'object', { children: Object.entries(value as Record<string, unknown>).map(([k, v]) => ({ ...infer(v, k), required: true })) });
  if (typeof value === 'number') return field(name, Number.isInteger(value) ? 'integer' : 'number');
  if (typeof value === 'boolean') return field(name, 'boolean');
  const s = String(value);
  return field(name, 'string', {
    format: /^\d{4}-\d{2}-\d{2}$/.test(s) ? 'date' : /^\d{4}-\d{2}-\d{2}T/.test(s) ? 'date-time' : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? 'email' : /^https?:\/\//.test(s) ? 'uri' : '',
  });
}

const mapTree = (n: SNode, id: string, change: (x: SNode) => SNode | null): SNode | null => {
  if (n.id === id) return change(n);
  return {
    ...n,
    children: n.children.map((c) => mapTree(c, id, change)).filter((c): c is SNode => c !== null),
    items: n.items ? (mapTree(n.items, id, change) ?? n.items) : null,
  };
};

const find = (n: SNode, id: string): SNode | null => {
  if (n.id === id) return n;
  for (const c of n.children) {
    const f = find(c, id);
    if (f) return f;
  }
  return n.items ? find(n.items, id) : null;
};

const TYPES: SType[] = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];

function Row({ node, depth, selected, onSelect, isItem }: { node: SNode; depth: number; selected: string; onSelect: (id: string) => void; isItem?: boolean }) {
  return (
    <>
      <li style={{ paddingLeft: `${depth * 16}px` }}>
        <button type="button" class={node.id === selected ? 'is-active' : ''} onClick={() => onSelect(node.id)}>
          <span class="mono">{isItem ? '[ ]' : node.name}</span> <span class="ws-muted">{node.type}</span>
          {node.required ? ' *' : ''}
        </button>
      </li>
      {node.type === 'object' && node.children.map((c) => <Row key={c.id} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} />)}
      {node.type === 'array' && node.items && <Row node={node.items} depth={depth + 1} selected={selected} onSelect={onSelect} isItem />}
    </>
  );
}

function SchemaDesigner() {
  const [root, setRoot, ready] = useDocument<SNode>('schema-designer', starter, (v) => (v && typeof (v as SNode).type === 'string' ? (v as SNode) : null));
  const [selected, setSelected] = useState('');
  const [view, setView] = useState<'schema' | 'example' | 'ts' | 'validate'>('schema');
  const [sampleText, setSampleText] = useState('');
  const [inferText, setInferText] = useState('');
  const schema = useMemo(() => toSchema(root), [root]);
  const output = useMemo(
    () => (view === 'schema' ? JSON.stringify(schema, null, 2) : view === 'example' ? JSON.stringify(example(root), null, 2) : view === 'ts' ? toTypeScript(root) : ''),
    [root, schema, view],
  );
  const verdict = useMemo(() => {
    if (view !== 'validate' || !sampleText.trim()) return null;
    try {
      const r = new Validator(schema as never, '2020-12', false).validate(JSON.parse(sampleText));
      return r.valid ? ['Valid.'] : r.errors.filter((e) => e.keyword !== 'properties').map((e) => `${e.instanceLocation || '#'}: ${e.error}`);
    } catch (e) {
      return [e instanceof Error ? e.message : String(e)];
    }
  }, [schema, sampleText, view]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const node = find(root, selected) ?? root;
  const update = (patch: Partial<SNode>): void =>
    setRoot(mapTree(root, node.id, (x) => ({ ...x, ...patch, items: patch.type === 'array' && !x.items ? field('item', 'string') : (patch.items ?? x.items) })) ?? root);
  return (
    <section class="ws-main" data-testid="schema-designer">
      <div class="ws-grid2">
        <div class="ws-col">
          <ul class="ws-tree" data-testid="sd-tree">
            <Row node={root} depth={0} selected={node.id} onSelect={setSelected} />
          </ul>
          <div class="ws-toolbar">
            <button
              type="button"
              class="button button-small"
              data-testid="sd-add"
              disabled={node.type !== 'object'}
              onClick={() => {
                const c = field(`field${node.children.length + 1}`, 'string');
                setRoot(mapTree(root, node.id, (x) => ({ ...x, children: [...x.children, c] })) ?? root);
                setSelected(c.id);
              }}
            >
              Add field to {node.type === 'object' ? node.name : '…'}
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              disabled={node.id === root.id}
              onClick={() => {
                setRoot(mapTree(root, node.id, () => null) ?? root);
                setSelected(root.id);
              }}
            >
              Remove
            </button>
          </div>
          <label>
            Name
            <input class="mono" value={node.name} onInput={(e) => update({ name: e.currentTarget.value })} data-testid="sd-name" />
          </label>
          <div class="ws-toolbar">
            <select value={node.type} aria-label="Type" onChange={(e) => update({ type: e.currentTarget.value as SType })}>
              {TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <label class="ws-toolbar">
              <input type="checkbox" checked={node.required} onChange={(e) => update({ required: e.currentTarget.checked })} /> Required
            </label>
          </div>
          <label>
            Description
            <input value={node.description} onInput={(e) => update({ description: e.currentTarget.value })} />
          </label>
          {node.type === 'string' && (
            <div class="ws-toolbar">
              <select value={node.format} aria-label="Format" onChange={(e) => update({ format: e.currentTarget.value })}>
                {['', 'date', 'date-time', 'time', 'email', 'uri', 'uuid', 'ipv4', 'hostname'].map((f) => (
                  <option key={f} value={f}>
                    {f || '(any format)'}
                  </option>
                ))}
              </select>
              <input class="mono grow" value={node.pattern} placeholder="pattern (regex)" aria-label="Pattern" onInput={(e) => update({ pattern: e.currentTarget.value })} />
            </div>
          )}
          {node.type !== 'object' && node.type !== 'boolean' && node.type !== 'null' && (
            <div class="ws-toolbar">
              <input
                class="mono"
                size={8}
                value={node.minimum}
                placeholder={node.type === 'string' ? 'min length' : node.type === 'array' ? 'min items' : 'minimum'}
                aria-label="Minimum"
                onInput={(e) => update({ minimum: e.currentTarget.value })}
              />
              <input
                class="mono"
                size={8}
                value={node.maximum}
                placeholder={node.type === 'string' ? 'max length' : node.type === 'array' ? 'max items' : 'maximum'}
                aria-label="Maximum"
                onInput={(e) => update({ maximum: e.currentTarget.value })}
              />
              {node.type !== 'array' && (
                <input class="grow" value={node.enumValues} placeholder="allowed values, comma-separated" aria-label="Allowed values" onInput={(e) => update({ enumValues: e.currentTarget.value })} />
              )}
            </div>
          )}
          <details>
            <summary>Start from an example document</summary>
            <textarea class="mono" rows={6} value={inferText} placeholder='{"id": "EX-0001", "title": "Steam engine"}' onInput={(e) => setInferText(e.currentTarget.value)} />
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                try {
                  const r = infer(JSON.parse(inferText), root.name);
                  setRoot(r);
                  setSelected(r.id);
                } catch (e) {
                  setInferText(`// ${e instanceof Error ? e.message : String(e)}\n${inferText}`);
                }
              }}
            >
              Replace the tree
            </button>
          </details>
        </div>
        <div class="ws-col">
          <div class="ws-toolbar">
            <Segmented
              value={view}
              onChange={setView}
              label="Output"
              choices={[
                { value: 'schema', label: 'Schema' },
                { value: 'example', label: 'Example' },
                { value: 'ts', label: 'TypeScript' },
                { value: 'validate', label: 'Validate' },
              ]}
            />
            <span class="grow" />
            {view !== 'validate' && (
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => void saveFile(view === 'ts' ? 'types.ts' : view === 'schema' ? `${root.name}.schema.json` : 'example.json', output, view === 'ts' ? 'text/plain' : 'application/json')}
              >
                Save
              </button>
            )}
          </div>
          {view === 'validate' ? (
            <>
              <textarea
                class="mono"
                rows={12}
                value={sampleText}
                placeholder="Paste a JSON document to check against the schema"
                onInput={(e) => setSampleText(e.currentTarget.value)}
                data-testid="sd-sample"
              />
              <div data-testid="sd-verdict">
                {verdict?.map((v) => (
                  <p key={v} class={`tool-note${v === 'Valid.' ? '' : ' is-warning'}`}>
                    {v}
                  </p>
                ))}
              </div>
            </>
          ) : (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard
            <pre class="mono" tabIndex={0} style={{ maxHeight: '520px', overflow: 'auto', background: 'var(--bg)', padding: '8px', borderRadius: '6px', margin: 0 }} data-testid="sd-output">
              {output}
            </pre>
          )}
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(SchemaDesigner);
