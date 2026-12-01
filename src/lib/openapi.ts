/** OpenAPI 3.x helpers: $ref resolution, schema conversion and path matching. */
import { ToolError } from './errors';

type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export function pointer(root: unknown, ref: string): unknown {
  if (!ref.startsWith('#')) throw new ToolError(`Only references inside the document are supported (${ref}).`);
  let at: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    if (!raw) continue;
    const key = decodeURIComponent(raw.replace(/~1/g, '/').replace(/~0/g, '~'));
    at = isObject(at) ? at[key] : Array.isArray(at) ? at[Number(key)] : undefined;
  }
  if (at === undefined) throw new ToolError(`The reference ${ref} points to nothing.`);
  return at;
}

/** Inlines every local $ref; a reference back into itself becomes an open schema. */
export function deref(root: unknown, value: unknown, stack: string[] = []): unknown {
  if (Array.isArray(value)) return value.map((item) => deref(root, item, stack));
  if (!isObject(value)) return value;
  if (typeof value.$ref === 'string') {
    const ref = value.$ref;
    if (stack.includes(ref) || stack.length > 32) return {};
    return deref(root, pointer(root, ref), [...stack, ref]);
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deref(root, v, stack)]));
}

/** OpenAPI 3.0 schema → JSON Schema (nullable, example and friends). 3.1 schemas pass through. */
export function toJsonSchema(schema: unknown, v30: boolean): unknown {
  if (Array.isArray(schema)) return schema.map((s) => toJsonSchema(s, v30));
  if (!isObject(schema)) return schema;
  const out: Json = {};
  for (const [k, v] of Object.entries(schema)) {
    if (['example', 'xml', 'externalDocs', 'discriminator', 'readOnly', 'writeOnly', 'deprecated'].includes(k)) continue;
    if (k === 'nullable') continue;
    out[k] =
      ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'].includes(k) && isObject(v)
        ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toJsonSchema(pv, v30)]))
        : toJsonSchema(v, v30);
  }
  if (v30 && schema.nullable === true) {
    if (typeof out.type === 'string') out.type = [out.type, 'null'];
    else if (Array.isArray(out.enum)) out.enum = [...out.enum, null];
    else if (!out.type) return { anyOf: [out, { type: 'null' }] };
  }
  if (v30 && typeof out.exclusiveMinimum === 'boolean') {
    if (out.exclusiveMinimum) out.exclusiveMinimum = out.minimum;
    else delete out.exclusiveMinimum;
    if (out.exclusiveMinimum !== undefined) delete out.minimum;
  }
  if (v30 && typeof out.exclusiveMaximum === 'boolean') {
    if (out.exclusiveMaximum) out.exclusiveMaximum = out.maximum;
    else delete out.exclusiveMaximum;
    if (out.exclusiveMaximum !== undefined) delete out.maximum;
  }
  return out;
}

export interface Operation {
  readonly method: string;
  readonly path: string;
  readonly op: Json;
  readonly params: Json[];
  readonly regex: RegExp;
  readonly names: string[];
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

export function operations(spec: Json): Operation[] {
  const paths = isObject(spec.paths) ? spec.paths : {};
  const out: Operation[] = [];
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = deref(spec, rawItem) as Json;
    const shared = Array.isArray(item.parameters) ? (item.parameters as Json[]) : [];
    const names: string[] = [];
    const pattern = path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{([^}]+)\}/g, (_, name: string) => {
      names.push(name);
      return '([^/]+)';
    });
    for (const method of METHODS) {
      const op = item[method];
      if (!isObject(op)) continue;
      const own = Array.isArray(op.parameters) ? (op.parameters as Json[]) : [];
      const params = [...shared.filter((p) => !own.some((q) => q.name === p.name && q.in === p.in)), ...own];
      out.push({ method: method.toUpperCase(), path, op, params, regex: new RegExp(`^${pattern}/?$`), names });
    }
  }
  // Literal paths win over templated ones, as OpenAPI requires.
  return out.sort((a, b) => a.names.length - b.names.length);
}

export function serverPrefixes(spec: Json): string[] {
  const servers = Array.isArray(spec.servers) ? (spec.servers as Json[]) : [];
  const prefixes = servers
    .map((s) => String(s.url ?? ''))
    .map((url) => {
      try {
        return new URL(url.replace(/\{[^}]+\}/g, 'x'), 'http://localhost').pathname.replace(/\/$/, '');
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  if (typeof spec.basePath === 'string') prefixes.push(spec.basePath.replace(/\/$/, ''));
  return [...new Set(prefixes)].sort((a, b) => b.length - a.length);
}
