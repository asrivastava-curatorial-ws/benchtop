import { Validator } from '@cfworker/json-schema';
import { ToolError } from '../../lib/errors';
import { deref, isObject, type Operation, operations, serverPrefixes, toJsonSchema } from '../../lib/openapi';
import { defineTextTool, type Field } from '../types';

const SPEC = `openapi: 3.0.3
info: { title: Exhibits API, version: 1.0.0 }
servers: [{ url: https://museum.example/api/v1 }]
paths:
  /exhibits/{id}:
    get:
      parameters:
        - { name: id, in: path, required: true, schema: { type: integer, minimum: 1 } }
        - { name: lang, in: query, schema: { type: string, enum: [en, hi, kn] } }
      responses:
        '200':
          description: One exhibit
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Exhibit' }
        '404': { description: Not found }
  /exhibits:
    post:
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/Exhibit' }
      responses:
        '201': { description: Created }
components:
  schemas:
    Exhibit:
      type: object
      required: [id, title]
      properties:
        id: { type: integer }
        title: { type: string, minLength: 1 }
        gallery: { type: string, nullable: true }
        year: { type: integer, minimum: 1000 }
`;

const FIXTURES = `[
  { "method": "GET", "url": "/api/v1/exhibits/12?lang=en", "status": 200,
    "response": { "id": 12, "title": "Steam engine", "gallery": null, "year": 1890 } },
  { "method": "GET", "url": "/api/v1/exhibits/abc", "status": 200,
    "response": { "id": 3 } },
  { "method": "POST", "url": "/api/v1/exhibits", "status": 201,
    "request": { "id": 40, "title": "Telegraph key", "year": 1870 } },
  { "method": "DELETE", "url": "/api/v1/exhibits/12", "status": 204 }
]`;

interface Exchange {
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly requestType?: string;
  readonly request?: string;
  readonly responseType?: string;
  readonly response?: string;
  readonly label: string;
}

const text = (value: unknown): string | undefined => (value === undefined || value === null ? undefined : typeof value === 'string' ? value : JSON.stringify(value));

export function readExchanges(raw: string): Exchange[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new ToolError(`The recorded exchanges are not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (isObject(data) && isObject(data.log) && Array.isArray(data.log.entries)) {
    return (data.log.entries as Record<string, unknown>[]).map((entry, i) => {
      const req = isObject(entry.request) ? entry.request : {};
      const res = isObject(entry.response) ? entry.response : {};
      const post = isObject(req.postData) ? req.postData : {};
      const content = isObject(res.content) ? res.content : {};
      const body = typeof content.text === 'string' && content.encoding === 'base64' ? atob(content.text) : text(content.text);
      return {
        method: String(req.method ?? 'GET').toUpperCase(),
        url: String(req.url ?? ''),
        status: Number(res.status ?? 0),
        ...(post.mimeType ? { requestType: String(post.mimeType) } : {}),
        ...(post.text !== undefined ? { request: String(post.text) } : {}),
        ...(content.mimeType ? { responseType: String(content.mimeType) } : {}),
        ...(body !== undefined && body !== '' ? { response: body } : {}),
        label: `#${i + 1}`,
      };
    });
  }
  const list = Array.isArray(data) ? data : isObject(data) ? [data] : [];
  return (list as Record<string, unknown>[]).map((item, i) => ({
    method: String(item.method ?? 'GET').toUpperCase(),
    url: String(item.url ?? item.path ?? '/'),
    status: Number(item.status ?? 200),
    ...(item.requestType ? { requestType: String(item.requestType) } : {}),
    ...(text(item.request ?? item.requestBody ?? item.body) !== undefined ? { request: text(item.request ?? item.requestBody ?? item.body) } : {}),
    ...(item.responseType ? { responseType: String(item.responseType) } : {}),
    ...(text(item.response ?? item.responseBody) !== undefined ? { response: text(item.response ?? item.responseBody) } : {}),
    label: String(item.name ?? `#${i + 1}`),
  }));
}

function pickContent(content: unknown, type: string | undefined): { type: string; schema: unknown } | null {
  if (!isObject(content)) return null;
  const entries = Object.entries(content).filter(([, v]) => isObject(v));
  const base = (type ?? 'application/json').split(';')[0]?.trim().toLowerCase() ?? '';
  const hit =
    entries.find(([k]) => k.toLowerCase() === base) ??
    entries.find(([k]) => k.endsWith('/*') && base.startsWith(k.slice(0, -1))) ??
    entries.find(([k]) => k === '*/*') ??
    (type ? undefined : entries.find(([k]) => k.includes('json')));
  return hit ? { type: hit[0], schema: (hit[1] as Record<string, unknown>).schema } : null;
}

export default defineTextTool({
  input: { label: 'OpenAPI document (YAML or JSON)', language: 'yaml', sample: SPEC, accept: '.yaml,.yml,.json' },
  input2: { label: 'Recorded requests and responses (HAR or JSON list)', language: 'json', sample: FIXTURES, accept: '.har,.json' },
  output: { label: 'Contract check' },
  options: [{ key: 'strict', label: 'Fail responses whose status the document does not list', type: 'toggle', default: true }],
  async run(input, o, ctx) {
    if (!input.trim() || !ctx.input2.trim()) return { output: '', info: 'Paste the OpenAPI document on the left and recorded exchanges (HAR or JSON) on the right.' };
    const { parse } = await import('yaml');
    let spec: unknown;
    try {
      spec = parse(input);
    } catch (error) {
      throw new ToolError(`The OpenAPI document is not valid YAML or JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!isObject(spec) || (!spec.openapi && !spec.swagger)) throw new ToolError('This does not look like an OpenAPI document (no "openapi" field).');
    const v30 = String(spec.openapi ?? spec.swagger).startsWith('3.0') || String(spec.swagger ?? '').startsWith('2');
    const ops = operations(spec);
    const prefixes = serverPrefixes(spec);
    const exchanges = readExchanges(ctx.input2);
    const used = new Set<Operation>();
    const lines: string[] = [];
    let passed = 0;
    const check = (schema: unknown, value: unknown, where: string, problems: string[]): void => {
      if (schema === undefined) return;
      const json = toJsonSchema(deref(spec, schema), v30) as object;
      const result = new Validator(json, '2020-12', false).validate(value);
      for (const error of result.errors.filter((e) => e.keyword !== 'properties' && e.keyword !== 'items' && e.keyword !== 'allOf' && e.keyword !== '$ref'))
        problems.push(`${where}${error.instanceLocation.replace(/^#/, '') || ''}: ${error.error}`);
    };
    for (const ex of exchanges) {
      const problems: string[] = [];
      let url: URL;
      try {
        url = new URL(ex.url, 'http://localhost');
      } catch {
        lines.push(`✗ ${ex.label} ${ex.method} ${ex.url}\n    the URL is not valid`);
        continue;
      }
      let path = decodeURIComponent(url.pathname);
      for (const prefix of prefixes)
        if (path.startsWith(`${prefix}/`) || path === prefix) {
          path = path.slice(prefix.length) || '/';
          break;
        }
      const candidates = ops.filter((op) => op.regex.test(path));
      const op = candidates.find((c) => c.method === ex.method);
      if (!op) {
        lines.push(
          `✗ ${ex.label} ${ex.method} ${url.pathname} (${ex.status})\n    ${candidates.length ? `the document has no ${ex.method} for ${candidates[0]?.path} (it has ${candidates.map((c) => c.method).join(', ')})` : 'no path in the document matches this URL'}`,
        );
        continue;
      }
      used.add(op);
      const values = op.regex.exec(path)?.slice(1) ?? [];
      for (const param of op.params) {
        const name = String(param.name ?? '');
        const where = `${String(param.in)} parameter "${name}"`;
        let raw: string | null = null;
        if (param.in === 'path') raw = values[op.names.indexOf(name)] ?? null;
        else if (param.in === 'query') raw = url.searchParams.get(name);
        else continue;
        if (raw === null) {
          if (param.required) problems.push(`${where} is required but missing`);
          continue;
        }
        const schema = deref(spec, param.schema) as Record<string, unknown> | undefined;
        const type = isObject(schema) ? schema.type : undefined;
        const value =
          type === 'integer' || type === 'number'
            ? raw.trim() !== '' && !Number.isNaN(Number(raw))
              ? Number(raw)
              : raw
            : type === 'boolean'
              ? raw === 'true'
                ? true
                : raw === 'false'
                  ? false
                  : raw
              : raw;
        check(schema, value, where, problems);
      }
      if (ex.method !== 'GET' && ex.method !== 'HEAD') {
        const body = isObject(op.op.requestBody) ? (deref(spec, op.op.requestBody) as Record<string, unknown>) : null;
        if (body?.required && !ex.request) problems.push('the request body is required but missing');
        if (body && ex.request) {
          const content = pickContent(body.content, ex.requestType);
          if (!content) problems.push(`the document does not accept a ${ex.requestType ?? 'JSON'} request body here`);
          else if (content.type.includes('json')) {
            try {
              check(content.schema, JSON.parse(ex.request), 'request body', problems);
            } catch (error) {
              if (error instanceof SyntaxError) problems.push('the request body is not valid JSON');
              else throw error;
            }
          }
        }
      }
      const responses = isObject(op.op.responses) ? op.op.responses : {};
      const status = String(ex.status);
      const declared = responses[status] ?? responses[`${status.charAt(0)}XX`] ?? responses[`${status.charAt(0)}xx`] ?? responses.default;
      if (declared === undefined) {
        if (o.strict) problems.push(`status ${status} is not listed (listed: ${Object.keys(responses).join(', ') || 'none'})`);
      } else if (ex.response !== undefined) {
        const response = deref(spec, declared) as Record<string, unknown>;
        const content = pickContent(response.content, ex.responseType);
        if (!content && response.content) problems.push(`the document does not describe a ${ex.responseType ?? 'JSON'} body for ${status}`);
        else if (!content && ex.response.trim()) problems.push(`status ${status} should have no body`);
        else if (content?.type.includes('json')) {
          let body: unknown;
          try {
            body = JSON.parse(ex.response);
          } catch {
            problems.push('the response body is not valid JSON');
          }
          if (body !== undefined) check(content.schema, body, 'response body', problems);
        }
      }
      if (problems.length === 0) passed++;
      lines.push(`${problems.length ? '✗' : '✓'} ${ex.label} ${ex.method} ${url.pathname}${url.search} (${status}) → ${op.method} ${op.path}${problems.map((p) => `\n    ${p}`).join('')}`);
    }
    const untested = ops.filter((op) => !used.has(op));
    if (untested.length) lines.push('', `Operations no exchange exercised (${untested.length}):`, ...untested.map((op) => `  ${op.method} ${op.path}`));
    const fields: Field[] = [
      { label: 'Exchanges', value: String(exchanges.length) },
      { label: 'Passed', value: String(passed) },
      { label: 'Failed', value: String(exchanges.length - passed) },
      { label: 'Operations covered', value: `${used.size} of ${ops.length}` },
    ];
    return { output: lines.join('\n'), fields };
  },
});
