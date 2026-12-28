/** Checks JSON against a JSON Schema and says what is wrong in plain words, at the place it is wrong. */
import { Validator } from '@cfworker/json-schema';
import type { JSONPath } from 'jsonc-parser';
import { readJson } from './jschema';
import type { TextFile } from './xsd';

export interface Wrong {
  message: string;
  path: JSONPath;
  /** The name of the property is what is wrong, not its value. */
  onName?: boolean;
}

/** These only say that something further in did not fit. */
const OUTER = new Set([
  'properties',
  'patternProperties',
  'items',
  'prefixItems',
  'additionalItems',
  'allOf',
  '$ref',
  '$dynamicRef',
  '$recursiveRef',
  'dependentSchemas',
  'then',
  'else',
  'false',
  'unevaluatedItems',
]);

const draftOf = (schema: unknown): '4' | '7' | '2019-09' | '2020-12' => {
  const said = typeof schema === 'object' && schema !== null ? String((schema as { $schema?: unknown }).$schema ?? '') : '';
  return /draft-0[34]/.test(said) ? '4' : /draft-0[67]/.test(said) ? '7' : /2019-09/.test(said) ? '2019-09' : '2020-12';
};

const steps = (pointer: string): string[] =>
  pointer
    .replace(/^#/, '')
    .split('/')
    .slice(1)
    .map((p) => decodeURIComponent(p).replace(/~1/g, '/').replace(/~0/g, '~'));

const at = (value: unknown, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>((v, k) => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[k as string] : undefined), value);

/** A pointer as a path with numbers where lists are. */
function pathOf(value: unknown, pointer: string): JSONPath {
  const out: JSONPath = [];
  let v = value;
  for (const s of steps(pointer)) {
    const k = Array.isArray(v) ? Number(s) : s;
    out.push(k);
    v = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[s] : undefined;
  }
  return out;
}

export function validateJson(value: unknown, schema: TextFile, files: readonly TextFile[] = []): Wrong[] {
  const root = readJson(schema.text, schema.name).value;
  const validator = new Validator(root as object, draftOf(root), false);
  for (const f of files) {
    if (f.name === schema.name || !/\.json$/i.test(f.name) || !schema.text.includes(f.name.split('/').pop() ?? f.name)) continue;
    try {
      const other = readJson(f.text, f.name).value;
      if (typeof other === 'object' && other) validator.addSchema(other as object, f.name);
    } catch {
      // A broken neighbour is shown where it is.
    }
  }
  const { errors, valid } = validator.validate(value);
  if (valid) return [];
  const inner = errors.filter((e) => !OUTER.has(e.keyword));
  const out: Wrong[] = [];
  for (const e of inner.length ? inner : errors) {
    const path = pathOf(value, e.instanceLocation);
    const said = say(e.keyword, e.error, at(root, keywordPath(root, e.keywordLocation)), at(value, path));
    let where = path;
    let onName = false;
    if (e.keyword === 'additionalProperties' || e.keyword === 'unevaluatedProperties') {
      const name = /"([^"]*)"/.exec(e.error)?.[1];
      if (name !== undefined && typeof at(value, path) === 'object' && Object.hasOwn(at(value, path) as object, name)) {
        where = [...path, name];
        onName = true;
      }
    }
    if (!out.some((o) => o.message === said && JSON.stringify(o.path) === JSON.stringify(where))) out.push({ message: said, path: where, onName });
  }
  // Every way of a choice complains; the choice itself says it better.
  return out;
}

/** Where a keyword stands in the schema: references on the way are followed by the validator, so only the plain ones resolve. */
function keywordPath(root: unknown, location: string): JSONPath {
  const parts = steps(location);
  let path: string[] = [];
  let node: unknown = root;
  for (const p of parts) {
    if (p === '$ref' && typeof node === 'object' && node !== null) {
      const ref = String((node as { $ref?: unknown }).$ref ?? '');
      if (!ref.startsWith('#')) return ['\u0000'];
      path = steps(ref);
      node = at(root, path);
      continue;
    }
    path.push(p);
    node = typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[p] : undefined;
  }
  return path;
}

function say(keyword: string, given: string, wanted: unknown, value: unknown): string {
  const show = (v: unknown) => {
    const t = JSON.stringify(v) ?? 'nothing';
    return t.length > 60 ? `${t.slice(0, 57)}...` : t;
  };
  const known = wanted !== undefined;
  switch (keyword) {
    case 'required': {
      const name = /"([^"]*)"/.exec(given)?.[1];
      return name === undefined ? given : `"${name}" is missing.`;
    }
    case 'additionalProperties':
    case 'unevaluatedProperties': {
      const name = /"([^"]*)"/.exec(given)?.[1];
      return name === undefined ? given : `"${name}" does not belong here.`;
    }
    case 'type':
      return known
        ? `This has to be ${Array.isArray(wanted) ? wanted.join(' or ') : wanted}, not ${value === null ? 'null' : Array.isArray(value) ? 'an array' : `${typeof value} (${show(value)})`}.`
        : given;
    case 'enum':
      return known && Array.isArray(wanted) ? `${show(value)} is not one of ${wanted.map(show).join(', ')}.` : given;
    case 'const':
      return known ? `This has to be ${show(wanted)}.` : given;
    case 'minimum':
    case 'exclusiveMinimum':
      return known ? `${show(value)} is too small: ${keyword === 'minimum' ? 'at least' : 'more than'} ${wanted}.` : given;
    case 'maximum':
    case 'exclusiveMaximum':
      return known ? `${show(value)} is too large: ${keyword === 'maximum' ? 'at most' : 'less than'} ${wanted}.` : given;
    case 'multipleOf':
      return known ? `${show(value)} is not a multiple of ${wanted}.` : given;
    case 'minLength':
      return known ? `${show(value)} is too short: at least ${wanted} characters.` : given;
    case 'maxLength':
      return known ? `${show(value)} is too long: at most ${wanted} characters.` : given;
    case 'pattern':
      return known ? `${show(value)} does not match ${wanted}.` : given;
    case 'format':
      return known ? `${show(value)} is not a ${wanted}.` : given;
    case 'minItems':
      return known ? `There are too few items: at least ${wanted}.` : given;
    case 'maxItems':
      return known ? `There are too many items: at most ${wanted}.` : given;
    case 'uniqueItems':
      return 'An item is there twice.';
    case 'minProperties':
      return known ? `There are too few properties: at least ${wanted}.` : given;
    case 'maxProperties':
      return known ? `There are too many properties: at most ${wanted}.` : given;
    case 'oneOf':
      return 'This has to fit exactly one of the ways the schema gives.';
    case 'anyOf':
      return 'This fits none of the ways the schema gives.';
    case 'not':
      return 'This is just what the schema rules out.';
    default:
      return given;
  }
}
