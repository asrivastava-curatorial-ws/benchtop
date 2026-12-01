/**
 * Moving collections in and out: Postman collections (v2.0 and v2.1) and environments,
 * Insomnia exports (v4 JSON and v5 YAML), cURL commands, OpenAPI 3 and Swagger 2
 * documents and HAR files in; Postman v2.1, Insomnia v4, cURL and code out.
 */
import { parse as parseYaml } from 'yaml';
import { curlToFetch, parseCurl } from '../curl';
import { type CurlLanguage, curlToCode } from '../curl-code';
import { deref, isObject, operations } from '../openapi';
import type { Auth, Body, Collection, Environment, FormPart, Item, Pair, RequestItem, Scripts } from './model';
import { emptyBody, emptyScripts, newCollection, newFolder, newId, newRequest, queryOf, syncPathVars, withQuery } from './model';

type Json = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);

export interface Imported {
  readonly collections: Collection[];
  readonly environments: Environment[];
  /** What could not be carried over. */
  readonly notes: string[];
}

/* ------------------------------------------------------------------- Postman -- */

const pair = (p: Json): Pair => ({
  key: str(p.key),
  value: str(p.value),
  enabled: p.disabled !== true,
  description: typeof p.description === 'string' ? p.description : undefined,
  secret: p.type === 'secret' || undefined,
});

function postmanAuth(auth: unknown): Auth {
  if (!isObject(auth)) return { type: 'inherit' };
  const type = str(auth.type);
  // v2.1 keeps the settings as [{key, value}], v2.0 as an object.
  const raw = auth[type];
  const get = (key: string): string => {
    if (Array.isArray(raw)) return str(list(raw).find((p) => p.key === key)?.value);
    if (isObject(raw)) return str(raw[key]);
    return '';
  };
  switch (type) {
    case 'noauth':
      return { type: 'none' };
    case 'basic':
      return { type: 'basic', username: get('username'), password: get('password') };
    case 'bearer':
      return { type: 'bearer', token: get('token') };
    case 'apikey':
      return { type: 'apikey', key: get('key'), value: get('value'), in: get('in') === 'query' ? 'query' : 'header' };
    case 'digest':
      return { type: 'digest', username: get('username'), password: get('password') };
    case 'awsv4':
      return { type: 'awsv4', accessKey: get('accessKey'), secretKey: get('secretKey'), sessionToken: get('sessionToken'), region: get('region'), service: get('service') };
    case 'oauth2': {
      const grant = get('grant_type');
      return {
        type: 'oauth2',
        grant:
          grant === 'password'
            ? 'password'
            : grant === 'authorization_code' || grant === 'authorization_code_with_pkce'
              ? 'authorization_code'
              : grant === 'client_credentials'
                ? 'client_credentials'
                : 'manual',
        accessToken: get('accessToken'),
        tokenUrl: get('accessTokenUrl'),
        authUrl: get('authUrl'),
        clientId: get('clientId'),
        clientSecret: get('clientSecret'),
        scope: get('scope'),
        redirectUri: get('redirect_uri'),
        pkce: grant === 'authorization_code_with_pkce',
        username: get('username'),
        password: get('password'),
        clientAuth: get('client_authentication') === 'body' ? 'body' : 'header',
        prefix: get('headerPrefix') || undefined,
      };
    }
    default:
      return { type: 'none' };
  }
}

function postmanScripts(events: unknown): Scripts {
  const out = { pre: '', test: '' };
  for (const event of list(events)) {
    const script = isObject(event.script) ? event.script : {};
    const exec = Array.isArray(script.exec) ? script.exec.map(str).join('\n') : str(script.exec);
    if (event.listen === 'prerequest') out.pre = exec;
    else if (event.listen === 'test') out.test = exec;
  }
  return out;
}

function postmanUrl(url: unknown): string {
  if (typeof url === 'string') return url;
  if (!isObject(url)) return '';
  if (typeof url.raw === 'string') return url.raw;
  const host = Array.isArray(url.host) ? url.host.map(str).join('.') : str(url.host);
  const path = Array.isArray(url.path) ? url.path.map(str).join('/') : str(url.path);
  const query = list(url.query)
    .filter((q) => q.disabled !== true)
    .map((q) => `${str(q.key)}=${str(q.value)}`)
    .join('&');
  return `${url.protocol ? `${str(url.protocol)}://` : ''}${host}${path ? `/${path}` : ''}${query ? `?${query}` : ''}`;
}

function postmanBody(body: unknown, notes: string[], name: string): Body {
  if (!isObject(body)) return emptyBody();
  const mode = str(body.mode);
  const base = emptyBody();
  if (mode === 'raw') {
    const language = isObject(body.options) && isObject(body.options.raw) ? str(body.options.raw.language) : '';
    const text = str(body.raw);
    return { ...base, mode: language === 'json' || (!language && /^\s*[{[]/.test(text)) ? 'json' : language === 'xml' ? 'xml' : 'text', text };
  }
  if (mode === 'urlencoded') return { ...base, mode: 'urlencoded', form: list(body.urlencoded).map((p) => ({ ...pair(p), type: 'text' as const })) };
  if (mode === 'formdata') {
    const form = list(body.formdata).map((p): FormPart => {
      if (p.type === 'file') notes.push(`"${name}": the file for form field "${str(p.key)}" is a path on the computer it came from; choose the file again.`);
      return {
        ...pair(p),
        type: p.type === 'file' ? 'file' : 'text',
        fileName: p.type === 'file' ? str(p.src).split(/[\\/]/).pop() : undefined,
        contentType: typeof p.contentType === 'string' ? p.contentType : undefined,
      };
    });
    return { ...base, mode: 'formdata', form };
  }
  if (mode === 'graphql' && isObject(body.graphql)) return { ...base, mode: 'graphql', graphql: { query: str(body.graphql.query), variables: str(body.graphql.variables) } };
  if (mode === 'file') {
    notes.push(`"${name}": its body is a file on the computer it came from; choose the file again.`);
    return { ...base, mode: 'binary' };
  }
  return base;
}

function postmanItems(items: unknown, notes: string[]): Item[] {
  return list(items).map((item): Item => {
    const name = str(item.name) || 'Untitled';
    if (Array.isArray(item.item))
      return newFolder({ name, items: postmanItems(item.item, notes), auth: postmanAuth(item.auth), scripts: postmanScripts(item.event), description: str(item.description) });
    const request = isObject(item.request) ? item.request : typeof item.request === 'string' ? { url: item.request, method: 'GET' } : {};
    const rawUrl = postmanUrl(request.url);
    const disabled = isObject(request.url)
      ? list(request.url.query)
          .filter((q) => q.disabled === true)
          .map(pair)
      : [];
    const variables = isObject(request.url) ? list(request.url.variable).map(pair) : [];
    const url = rawUrl;
    return newRequest({
      name,
      method: str(request.method || 'GET').toUpperCase(),
      url,
      paramsOff: disabled,
      pathVars: syncPathVars(url, variables),
      headers: list(request.header).map(pair),
      body: postmanBody(request.body, notes, name),
      auth: postmanAuth(request.auth),
      scripts: postmanScripts(item.event),
      description: str(request.description ?? item.description),
    });
  });
}

function fromPostman(data: Json, notes: string[]): Collection {
  const info = isObject(data.info) ? data.info : {};
  const scripts = postmanScripts(data.event);
  const items = postmanItems(data.item, notes);
  return newCollection({
    name: str(info.name) || 'Postman collection',
    description: str(info.description),
    items,
    auth: data.auth ? postmanAuth(data.auth) : { type: 'none' },
    scripts,
    variables: list(data.variable).map(pair),
    scriptsAllowed: !hasScripts(scripts, items),
  });
}

function hasScripts(scripts: Scripts, items: readonly Item[]): boolean {
  return (
    !!(scripts.pre.trim() || scripts.test.trim()) || items.some((item) => !!(item.scripts.pre.trim() || item.scripts.test.trim()) || (item.kind === 'folder' && hasScripts(emptyScripts(), item.items)))
  );
}

/* ------------------------------------------------------------------- Insomnia -- */

/** Insomnia's {{ _.name }} and a few of its tags, in the {{name}} form. */
function fromNunjucks(text: string, notes: Set<string>): string {
  return text
    .replace(/\{\{\s*_\.([\w.-]+)\s*\}\}/g, '{{$1}}')
    .replace(/\{%\s*uuid\s*'v4'\s*%\}|\{%\s*uuid\s*%\}/g, '{{$guid}}')
    .replace(/\{%\s*now\s*'millis'\s*%\}/g, '{{$timestamp}}')
    .replace(/\{%\s*now\s*'iso-8601'\s*%\}|\{%\s*now\s*%\}/g, '{{$isoTimestamp}}')
    .replace(/\{%[^%]*%\}/g, (tag) => {
      notes.add(`Insomnia template tags such as ${tag.slice(0, 40)} are left as written; replace them with variables or a pre-request script.`);
      return tag;
    });
}

function insomniaAuth(auth: unknown, tags: Set<string>): Auth {
  if (!isObject(auth) || auth.disabled === true) return { type: 'inherit' };
  const t = (v: unknown) => fromNunjucks(str(v), tags);
  switch (str(auth.type)) {
    case 'basic':
      return { type: 'basic', username: t(auth.username), password: t(auth.password) };
    case 'bearer':
      return { type: 'bearer', token: t(auth.token), prefix: str(auth.prefix) || undefined };
    case 'apikey':
      return { type: 'apikey', key: t(auth.key), value: t(auth.value), in: auth.addTo === 'queryParams' ? 'query' : 'header' };
    case 'digest':
      return { type: 'digest', username: t(auth.username), password: t(auth.password) };
    case 'iam':
      return { type: 'awsv4', accessKey: t(auth.accessKeyId), secretKey: t(auth.secretAccessKey), sessionToken: t(auth.sessionToken), region: t(auth.region), service: t(auth.service) };
    case 'oauth2':
      return {
        type: 'oauth2',
        grant: auth.grantType === 'password' ? 'password' : auth.grantType === 'authorization_code' ? 'authorization_code' : auth.grantType === 'client_credentials' ? 'client_credentials' : 'manual',
        tokenUrl: t(auth.accessTokenUrl),
        authUrl: t(auth.authorizationUrl),
        clientId: t(auth.clientId),
        clientSecret: t(auth.clientSecret),
        scope: t(auth.scope),
        redirectUri: t(auth.redirectUrl),
        pkce: auth.usePkce === true,
        username: t(auth.username),
        password: t(auth.password),
        clientAuth: auth.credentialsInBody === true ? 'body' : 'header',
      };
    case 'none':
      return { type: 'none' };
    default:
      return { type: 'inherit' };
  }
}

function insomniaBody(body: unknown, tags: Set<string>, notes: string[], name: string): Body {
  if (!isObject(body)) return emptyBody();
  const mime = str(body.mimeType);
  const base = emptyBody();
  const t = (v: unknown) => fromNunjucks(str(v), tags);
  if (mime === 'application/x-www-form-urlencoded')
    return { ...base, mode: 'urlencoded', form: list(body.params).map((p) => ({ key: t(p.name), value: t(p.value), enabled: p.disabled !== true, type: 'text' as const })) };
  if (mime === 'multipart/form-data')
    return {
      ...base,
      mode: 'formdata',
      form: list(body.params).map((p): FormPart => {
        if (p.type === 'file') notes.push(`"${name}": the file for form field "${str(p.name)}" is on the computer it came from; choose the file again.`);
        return {
          key: t(p.name),
          value: t(p.value),
          enabled: p.disabled !== true,
          type: p.type === 'file' ? 'file' : 'text',
          fileName: p.type === 'file' ? str(p.fileName).split(/[\\/]/).pop() : undefined,
        };
      }),
    };
  if (mime === 'application/graphql') {
    try {
      const data = JSON.parse(str(body.text)) as Json;
      return { ...base, mode: 'graphql', graphql: { query: t(data.query), variables: data.variables ? JSON.stringify(data.variables, null, 2) : '' } };
    } catch {
      return { ...base, mode: 'graphql', graphql: { query: t(body.text), variables: '' } };
    }
  }
  if (mime === 'application/octet-stream') {
    notes.push(`"${name}": its body is a file on the computer it came from; choose the file again.`);
    return { ...base, mode: 'binary' };
  }
  if (body.text === undefined) return base;
  return { ...base, mode: /json/.test(mime) ? 'json' : /xml/.test(mime) ? 'xml' : 'text', text: t(body.text) };
}

function insomniaRequest(r: Json, tags: Set<string>, notes: string[]): RequestItem {
  const t = (v: unknown) => fromNunjucks(str(v), tags);
  const name = str(r.name) || 'Untitled';
  const params = list(r.parameters).map((p) => ({ key: t(p.name), value: t(p.value), enabled: p.disabled !== true }));
  const url = withQuery(t(r.url), [...queryOf(t(r.url)), ...params.filter((p) => p.enabled)]);
  const scripts = { pre: str(r.preRequestScript), test: str(r.afterResponseScript) };
  return newRequest({
    name,
    method: str(r.method || 'GET').toUpperCase(),
    url,
    paramsOff: params.filter((p) => !p.enabled),
    pathVars: syncPathVars(
      url,
      list(r.pathParameters).map((p) => ({ key: str(p.name), value: t(p.value), enabled: true })),
    ),
    headers: list(r.headers).map((h) => ({ key: t(h.name), value: t(h.value), enabled: h.disabled !== true })),
    body: insomniaBody(r.body, tags, notes, name),
    auth: insomniaAuth(r.authentication, tags),
    scripts,
    description: str(r.description),
  });
}

/** Insomnia v4: a flat list of resources, each pointing at its parent. */
function fromInsomnia4(data: Json, notes: string[]): Imported {
  const tags = new Set<string>();
  const resources = list(data.resources);
  const workspaces = resources.filter((r) => r._type === 'workspace');
  const children = (parent: string): Item[] =>
    resources
      .filter((r) => r.parentId === parent && (r._type === 'request' || r._type === 'request_group'))
      .sort((a, b) => Number(a.metaSortKey ?? 0) - Number(b.metaSortKey ?? 0))
      .map((r): Item => {
        if (r._type === 'request_group') {
          return newFolder({
            name: str(r.name) || 'Folder',
            items: children(str(r._id)),
            auth: insomniaAuth(r.authentication, tags),
            scripts: { pre: str(r.preRequestScript), test: str(r.afterResponseScript) },
            description: str(r.description),
          });
        }
        return insomniaRequest(r, tags, notes);
      });
  const collections = (workspaces.length ? workspaces : [{ _id: '__root', name: 'Insomnia' }]).map((w) => {
    const items = workspaces.length ? children(str(w._id)) : resources.filter((r) => r._type === 'request').map((r) => insomniaRequest(r, tags, notes));
    const base = resources.find((r) => r._type === 'environment' && r.parentId === w._id);
    const variables = base && isObject(base.data) ? Object.entries(base.data).map(([key, value]) => ({ key, value: fromNunjucks(str(value), tags), enabled: true })) : [];
    return newCollection({ name: str(w.name) || 'Insomnia workspace', description: str(w.description), items, variables, scriptsAllowed: !hasScripts(emptyScripts(), items) });
  });
  const baseIds = new Set(resources.filter((r) => r._type === 'environment' && workspaces.some((w) => w._id === r.parentId)).map((r) => r._id));
  const environments = resources
    .filter((r) => r._type === 'environment' && baseIds.has(r.parentId))
    .map((r) => ({
      id: newId(),
      name: str(r.name) || 'Environment',
      variables: isObject(r.data) ? Object.entries(r.data).map(([key, value]) => ({ key, value: fromNunjucks(str(value), tags), enabled: true })) : [],
    }));
  notes.push(...tags);
  return { collections, environments, notes };
}

/** Insomnia v5 (YAML): a nested collection. */
function fromInsomnia5(data: Json, notes: string[]): Imported {
  const tags = new Set<string>();
  const walk = (items: unknown): Item[] =>
    list(items).map((entry): Item => {
      if (Array.isArray(entry.children)) {
        const scripts = isObject(entry.scripts) ? { pre: str(entry.scripts.preRequest), test: str(entry.scripts.afterResponse) } : emptyScripts();
        return newFolder({ name: str(entry.name) || 'Folder', items: walk(entry.children), auth: insomniaAuth(entry.authentication, tags), scripts, description: str(entry.description) });
      }
      const scripts = isObject(entry.scripts) ? entry.scripts : {};
      return insomniaRequest({ ...entry, preRequestScript: scripts.preRequest, afterResponseScript: scripts.afterResponse }, tags, notes);
    });
  const items = walk(data.collection);
  const environments = isObject(data.environments) ? data.environments : {};
  const toPairs = (values: unknown) => (isObject(values) ? Object.entries(values).map(([key, value]) => ({ key, value: fromNunjucks(str(value), tags), enabled: true })) : []);
  const collection = newCollection({ name: str(data.name) || 'Insomnia collection', items, variables: toPairs(environments.data), scriptsAllowed: !hasScripts(emptyScripts(), items) });
  const subs = list(environments.subEnvironments).map((e) => ({ id: newId(), name: str(e.name) || 'Environment', variables: toPairs(e.data) }));
  notes.push(...tags);
  return { collections: [collection], environments: subs, notes };
}

/* ------------------------------------------------------------- OpenAPI and HAR -- */

function exampleOf(spec: Json, schema: unknown, depth = 0): unknown {
  const s = deref(spec, schema);
  if (!isObject(s) || depth > 6) return null;
  if (s.example !== undefined) return s.example;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.allOf)) return Object.assign({}, ...s.allOf.map((part) => exampleOf(spec, part, depth + 1)).filter(isObject));
  if (Array.isArray(s.oneOf) && s.oneOf.length) return exampleOf(spec, s.oneOf[0], depth + 1);
  if (Array.isArray(s.anyOf) && s.anyOf.length) return exampleOf(spec, s.anyOf[0], depth + 1);
  switch (s.type) {
    case 'object': {
      const out: Json = {};
      for (const [key, value] of Object.entries(isObject(s.properties) ? s.properties : {})) out[key] = exampleOf(spec, value, depth + 1);
      return out;
    }
    case 'array':
      return [exampleOf(spec, s.items, depth + 1)];
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return true;
    case 'string':
      return s.format === 'date-time' ? '2026-01-01T00:00:00Z' : s.format === 'date' ? '2026-01-01' : s.format === 'email' ? 'name@example.org' : s.format === 'uuid' ? '{{$guid}}' : 'string';
    default:
      return isObject(s.properties) ? exampleOf(spec, { ...s, type: 'object' }, depth) : null;
  }
}

function fromOpenApi(spec: Json, notes: string[]): Collection {
  const info = isObject(spec.info) ? spec.info : {};
  const v2 = typeof spec.swagger === 'string';
  let base = '';
  if (v2) base = `${Array.isArray(spec.schemes) && spec.schemes.length ? str(spec.schemes[0]) : 'https'}://${str(spec.host) || 'localhost'}${str(spec.basePath)}`;
  else {
    const server = list(spec.servers)[0];
    base = server ? str(server.url).replace(/\{([^}]+)\}/g, (_, name: string) => str(isObject(server.variables) && isObject(server.variables[name]) ? server.variables[name].default : name)) : '';
  }
  const folders = new Map<string, Item[]>();
  for (const op of operations(spec)) {
    const tag = Array.isArray(op.op.tags) && op.op.tags.length ? str(op.op.tags[0]) : '';
    const params = op.params.map((p) => deref(spec, p) as Json);
    const query = params
      .filter((p) => p.in === 'query')
      .map((p) => ({ key: str(p.name), value: str(p.example ?? (isObject(p.schema) ? (p.schema.example ?? p.schema.default) : p.default) ?? ''), enabled: p.required === true }));
    const headers = params.filter((p) => p.in === 'header').map((p) => ({ key: str(p.name), value: str(p.example ?? ''), enabled: p.required === true }));
    const path = op.path.replace(/\{([^}]+)\}/g, ':$1');
    const url = withQuery(
      `{{baseUrl}}${path}`,
      query.filter((q) => q.enabled),
    );
    let body = emptyBody();
    const requestBody = v2 ? params.find((p) => p.in === 'body') : (deref(spec, op.op.requestBody) as Json | undefined);
    if (requestBody) {
      const content = v2 ? { 'application/json': { schema: requestBody.schema } } : isObject(requestBody.content) ? requestBody.content : {};
      const [type, media] = Object.entries(content)[0] ?? [];
      const mediaObject = isObject(media) ? media : {};
      const example = mediaObject.example ?? exampleOf(spec, mediaObject.schema);
      if (type && /json/.test(type)) body = { ...body, mode: 'json', text: JSON.stringify(example, null, 2) };
      else if (type === 'application/x-www-form-urlencoded' && isObject(example))
        body = { ...body, mode: 'urlencoded', form: Object.entries(example).map(([key, value]) => ({ key, value: str(value), enabled: true, type: 'text' as const })) };
      else if (type === 'multipart/form-data' && isObject(example))
        body = { ...body, mode: 'formdata', form: Object.entries(example).map(([key, value]) => ({ key, value: str(value), enabled: true, type: 'text' as const })) };
      else if (type) body = { ...body, mode: /xml/.test(type) ? 'xml' : 'text', text: typeof example === 'string' ? example : '' };
    }
    const request = newRequest({
      name: str(op.op.summary) || str(op.op.operationId) || `${op.method} ${op.path}`,
      method: op.method,
      url,
      paramsOff: query.filter((q) => !q.enabled),
      pathVars: syncPathVars(
        url,
        params.filter((p) => p.in === 'path').map((p) => ({ key: str(p.name), value: str(p.example ?? ''), enabled: true })),
      ),
      headers,
      body,
      description: str(op.op.description),
    });
    folders.set(tag, [...(folders.get(tag) ?? []), request]);
  }
  const items: Item[] = [];
  for (const [tag, requests] of folders) {
    if (tag) items.push(newFolder({ name: tag, items: requests }));
    else items.push(...requests);
  }
  if (!items.length) notes.push('The document describes no operations.');
  return newCollection({ name: str(info.title) || 'OpenAPI', description: str(info.description), items, variables: [{ key: 'baseUrl', value: base, enabled: true }] });
}

function fromHar(data: Json): Collection {
  const log = isObject(data.log) ? data.log : {};
  const items = list(log.entries).map((entry) => {
    const r = isObject(entry.request) ? entry.request : {};
    const post = isObject(r.postData) ? r.postData : {};
    const mime = str(post.mimeType);
    let body = emptyBody();
    if (mime.startsWith('application/x-www-form-urlencoded') && Array.isArray(post.params))
      body = { ...body, mode: 'urlencoded', form: list(post.params).map((p) => ({ key: str(p.name), value: str(p.value), enabled: true, type: 'text' as const })) };
    else if (post.text !== undefined) body = { ...body, mode: /json/.test(mime) ? 'json' : /xml/.test(mime) ? 'xml' : 'text', text: str(post.text) };
    const url = str(r.url);
    return newRequest({
      name: `${str(r.method) || 'GET'} ${url.replace(/^https?:\/\/[^/]+/, '') || '/'}`,
      method: str(r.method || 'GET').toUpperCase(),
      url,
      headers: list(r.headers)
        .filter((h) => !str(h.name).startsWith(':') && !/^(content-length|host|connection)$/i.test(str(h.name)))
        .map((h) => ({ key: str(h.name), value: str(h.value), enabled: true })),
      body,
    });
  });
  return newCollection({ name: 'HAR import', items });
}

/** A cURL command as a request. */
export function requestFromCurl(command: string): RequestItem {
  const parsed = parseCurl(command);
  let body = emptyBody();
  if (parsed.form?.length)
    body = {
      ...body,
      mode: 'formdata',
      form: parsed.form.map((part) => ({
        key: part.name,
        value: part.file ? '' : part.value,
        enabled: true,
        type: part.file ? 'file' : 'text',
        fileName: part.file ? part.value.split(/[\\/]/).pop() : undefined,
        contentType: part.type,
      })),
    };
  else if (parsed.body !== undefined) {
    const type = parsed.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
    if (/x-www-form-urlencoded/.test(type) || (!type && /^[^{[<\s][^=\s]*=/.test(parsed.body)))
      body = {
        ...body,
        mode: 'urlencoded',
        form: parsed.body.split('&').map((part) => {
          const at = part.indexOf('=');
          const decode = (t: string) => {
            try {
              return decodeURIComponent(t.replace(/\+/g, ' '));
            } catch {
              return t;
            }
          };
          return { key: decode(at < 0 ? part : part.slice(0, at)), value: decode(at < 0 ? '' : part.slice(at + 1)), enabled: true, type: 'text' as const };
        }),
      };
    else body = { ...body, mode: /json/.test(type) || /^\s*[{[]/.test(parsed.body) ? 'json' : /xml/.test(type) ? 'xml' : 'text', text: parsed.body };
  }
  const headers = parsed.headers.filter(
    ([k]) => !(body.mode === 'urlencoded' && k.toLowerCase() === 'content-type' && /x-www-form-urlencoded/.test(parsed.headers.find(([h]) => h.toLowerCase() === 'content-type')?.[1] ?? '')),
  );
  return newRequest({
    name: `${parsed.method} ${parsed.url.replace(/^https?:\/\/[^/]+/, '') || '/'}`,
    method: parsed.method,
    url: parsed.url,
    headers: headers.map(([key, value]) => ({ key, value, enabled: true })),
    body,
    settings: { follow: parsed.followRedirects, timeout: parsed.timeoutSeconds ?? 30, insecure: /(^|\s)(-k|--insecure)(\s|$)/.test(command) },
  });
}

/** Reads any of the supported files (or a pasted cURL command). */
export function importText(text: string): Imported {
  const notes: string[] = [];
  const trimmed = text.trim();
  if (/^curl\s/i.test(trimmed)) {
    const request = requestFromCurl(trimmed);
    return { collections: [newCollection({ name: 'cURL import', items: [request] })], environments: [], notes };
  }
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    try {
      data = parseYaml(trimmed);
    } catch {
      throw new Error('This is not JSON, YAML or a cURL command.');
    }
  }
  if (!isObject(data)) throw new Error('The file does not hold a collection.');
  if (isObject(data.info) && Array.isArray(data.item)) return { collections: [fromPostman(data, notes)], environments: [], notes };
  if (Array.isArray(data.values) && (data._postman_variable_scope === 'environment' || data._postman_variable_scope === 'globals' || typeof data.name === 'string'))
    return {
      collections: [],
      environments: [
        {
          id: newId(),
          name: str(data.name) || 'Environment',
          variables: list(data.values).map((v) => ({ key: str(v.key), value: str(v.value), enabled: v.enabled !== false, secret: v.type === 'secret' || undefined })),
        },
      ],
      notes,
    };
  if (data._type === 'export' && Array.isArray(data.resources)) return fromInsomnia4(data, notes);
  if (typeof data.type === 'string' && /^collection\.insomnia\.rest\/5/.test(data.type)) return fromInsomnia5(data, notes);
  if ((typeof data.openapi === 'string' || typeof data.swagger === 'string') && isObject(data.paths)) return { collections: [fromOpenApi(data, notes)], environments: [], notes };
  if (isObject(data.log) && Array.isArray(data.log.entries)) return { collections: [fromHar(data)], environments: [], notes };
  throw new Error('Not a format the API Client reads: Postman collections and environments, Insomnia exports, OpenAPI and Swagger documents, HAR files and cURL commands are.');
}

/* --------------------------------------------------------------------- export -- */

function toPostmanAuth(auth: Auth): Json | undefined {
  const kv = (fields: Record<string, string | undefined>) =>
    Object.entries(fields)
      .filter(([, v]) => v !== undefined)
      .map(([key, value]) => ({ key, value, type: 'string' }));
  switch (auth.type) {
    case 'inherit':
      return undefined;
    case 'none':
      return { type: 'noauth' };
    case 'basic':
      return { type: 'basic', basic: kv({ username: auth.username, password: auth.password }) };
    case 'bearer':
      return { type: 'bearer', bearer: kv({ token: auth.token }) };
    case 'apikey':
      return { type: 'apikey', apikey: kv({ key: auth.key, value: auth.value, in: auth.in ?? 'header' }) };
    case 'digest':
      return { type: 'digest', digest: kv({ username: auth.username, password: auth.password }) };
    case 'awsv4':
      return { type: 'awsv4', awsv4: kv({ accessKey: auth.accessKey, secretKey: auth.secretKey, sessionToken: auth.sessionToken, region: auth.region, service: auth.service }) };
    case 'oauth2':
      return {
        type: 'oauth2',
        oauth2: kv({
          grant_type: auth.grant === 'authorization_code' && auth.pkce !== false ? 'authorization_code_with_pkce' : auth.grant === 'manual' ? undefined : auth.grant,
          accessToken: auth.accessToken,
          accessTokenUrl: auth.tokenUrl,
          authUrl: auth.authUrl,
          clientId: auth.clientId,
          clientSecret: auth.clientSecret,
          scope: auth.scope,
          redirect_uri: auth.redirectUri,
          headerPrefix: auth.prefix,
        }),
      };
  }
}

const toPostmanEvents = (scripts: Scripts): Json[] | undefined => {
  const events = (['pre', 'test'] as const)
    .filter((k) => scripts[k].trim())
    .map((k) => ({ listen: k === 'pre' ? 'prerequest' : 'test', script: { type: 'text/javascript', exec: scripts[k].split('\n') } }));
  return events.length ? events : undefined;
};
const toPostmanPair = (p: Pair) => ({
  key: p.key,
  value: p.value,
  ...(p.enabled ? {} : { disabled: true }),
  ...(p.description ? { description: p.description } : {}),
  ...(p.secret ? { type: 'secret' } : {}),
});

function toPostmanBody(body: Body): Json | undefined {
  switch (body.mode) {
    case 'none':
      return undefined;
    case 'json':
    case 'text':
    case 'xml':
      return { mode: 'raw', raw: body.text, options: { raw: { language: body.mode === 'text' ? 'text' : body.mode } } };
    case 'urlencoded':
      return { mode: 'urlencoded', urlencoded: body.form.map(toPostmanPair) };
    case 'formdata':
      return {
        mode: 'formdata',
        formdata: body.form.map((p) => (p.type === 'file' ? { key: p.key, type: 'file', src: p.fileName ?? '', ...(p.enabled ? {} : { disabled: true }) } : { ...toPostmanPair(p), type: 'text' })),
      };
    case 'binary':
      return { mode: 'file', file: { src: body.file?.name ?? '' } };
    case 'graphql':
      return { mode: 'graphql', graphql: { query: body.graphql.query, variables: body.graphql.variables } };
  }
}

function toPostmanItem(item: Item): Json {
  if (item.kind === 'folder')
    return { name: item.name, description: item.description || undefined, item: item.items.map(toPostmanItem), auth: toPostmanAuth(item.auth), event: toPostmanEvents(item.scripts) };
  const query = queryOf(item.url).map(toPostmanPair);
  return {
    name: item.name,
    event: toPostmanEvents(item.scripts),
    request: {
      method: item.method,
      header: item.headers.map(toPostmanPair),
      body: toPostmanBody(item.body),
      auth: toPostmanAuth(item.auth),
      description: item.description || undefined,
      url: { raw: item.url, query: [...query, ...item.paramsOff.map((p) => ({ ...toPostmanPair(p), disabled: true }))], variable: item.pathVars.map(toPostmanPair) },
    },
  };
}

/** A collection as a Postman v2.1 file. */
export function toPostman(collection: Collection): string {
  return JSON.stringify(
    {
      info: { _postman_id: collection.id, name: collection.name, description: collection.description || undefined, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: collection.items.map(toPostmanItem),
      auth: toPostmanAuth(collection.auth),
      event: toPostmanEvents(collection.scripts),
      variable: collection.variables.map(toPostmanPair),
    },
    null,
    2,
  );
}

/** An environment as a Postman environment file. */
export function toPostmanEnvironment(environment: Environment): string {
  return JSON.stringify(
    {
      id: environment.id,
      name: environment.name,
      values: environment.variables.map((v) => ({ key: v.key, value: v.value, enabled: v.enabled, type: v.secret ? 'secret' : 'default' })),
      _postman_variable_scope: 'environment',
    },
    null,
    2,
  );
}

const toNunjucks = (text: string) => text.replace(/\{\{\s*([^${}][^{}]*?)\s*\}\}/g, '{{ _.$1 }}');

/** A collection (and environments) as an Insomnia v4 export. */
export function toInsomnia(collection: Collection, environments: readonly Environment[] = []): string {
  const resources: Json[] = [];
  const workspace = `wrk_${collection.id}`;
  resources.push({ _id: workspace, _type: 'workspace', name: collection.name, description: collection.description, scope: 'collection' });
  const base = `env_${collection.id}`;
  resources.push({
    _id: base,
    _type: 'environment',
    parentId: workspace,
    name: 'Base Environment',
    data: Object.fromEntries(collection.variables.filter((v) => v.enabled).map((v) => [v.key, v.value])),
  });
  for (const env of environments)
    resources.push({ _id: `env_${env.id}`, _type: 'environment', parentId: base, name: env.name, data: Object.fromEntries(env.variables.filter((v) => v.enabled).map((v) => [v.key, v.value])) });
  const auth = (a: Auth): Json => {
    switch (a.type) {
      case 'basic':
        return { type: 'basic', username: toNunjucks(a.username ?? ''), password: toNunjucks(a.password ?? '') };
      case 'bearer':
        return { type: 'bearer', token: toNunjucks(a.token ?? ''), prefix: a.prefix ?? '' };
      case 'apikey':
        return { type: 'apikey', key: a.key ?? '', value: toNunjucks(a.value ?? ''), addTo: a.in === 'query' ? 'queryParams' : 'header' };
      case 'digest':
        return { type: 'digest', username: toNunjucks(a.username ?? ''), password: toNunjucks(a.password ?? '') };
      case 'awsv4':
        return { type: 'iam', accessKeyId: a.accessKey ?? '', secretAccessKey: a.secretKey ?? '', sessionToken: a.sessionToken ?? '', region: a.region ?? '', service: a.service ?? '' };
      case 'oauth2':
        return {
          type: 'oauth2',
          grantType: a.grant ?? 'client_credentials',
          accessTokenUrl: a.tokenUrl ?? '',
          authorizationUrl: a.authUrl ?? '',
          clientId: a.clientId ?? '',
          clientSecret: a.clientSecret ?? '',
          scope: a.scope ?? '',
          redirectUrl: a.redirectUri ?? '',
          usePkce: a.pkce !== false,
        };
      case 'none':
        return { type: 'none' };
      default:
        return {};
    }
  };
  let sort = 0;
  const walk = (items: readonly Item[], parentId: string) => {
    for (const item of items) {
      sort += 1;
      if (item.kind === 'folder') {
        const id = `fld_${item.id}`;
        resources.push({
          _id: id,
          _type: 'request_group',
          parentId,
          name: item.name,
          description: item.description,
          authentication: auth(item.auth),
          preRequestScript: item.scripts.pre,
          afterResponseScript: item.scripts.test,
          metaSortKey: sort,
        });
        walk(item.items, id);
        continue;
      }
      const body = item.body;
      const mimeType = {
        none: undefined,
        json: 'application/json',
        text: 'text/plain',
        xml: 'application/xml',
        urlencoded: 'application/x-www-form-urlencoded',
        formdata: 'multipart/form-data',
        binary: 'application/octet-stream',
        graphql: 'application/graphql',
      }[body.mode];
      const insomniaBody: Json =
        body.mode === 'urlencoded' || body.mode === 'formdata'
          ? { mimeType, params: body.form.map((p) => ({ name: p.key, value: toNunjucks(p.value), disabled: !p.enabled, ...(p.type === 'file' ? { type: 'file', fileName: p.fileName ?? '' } : {}) })) }
          : body.mode === 'graphql'
            ? { mimeType, text: JSON.stringify({ query: body.graphql.query, variables: body.graphql.variables ? safeJson(body.graphql.variables) : undefined }) }
            : body.mode === 'none' || body.mode === 'binary'
              ? {}
              : { mimeType, text: toNunjucks(body.text) };
      resources.push({
        _id: `req_${item.id}`,
        _type: 'request',
        parentId,
        name: item.name,
        description: item.description,
        method: item.method,
        url: toNunjucks(item.url.split('?')[0] ?? ''),
        parameters: [...queryOf(item.url).map((p) => ({ name: p.key, value: toNunjucks(p.value) })), ...item.paramsOff.map((p) => ({ name: p.key, value: toNunjucks(p.value), disabled: true }))],
        pathParameters: item.pathVars.map((p) => ({ name: p.key, value: toNunjucks(p.value) })),
        headers: item.headers.map((h) => ({ name: h.key, value: toNunjucks(h.value), disabled: !h.enabled })),
        body: insomniaBody,
        authentication: auth(item.auth),
        preRequestScript: item.scripts.pre,
        afterResponseScript: item.scripts.test,
        metaSortKey: sort,
      });
    }
  };
  walk(collection.items, workspace);
  return JSON.stringify({ _type: 'export', __export_format: 4, __export_date: new Date().toISOString(), __export_source: 'benchtop.api-client', resources }, null, 2);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/* ---------------------------------------------------------------- code snippets -- */

const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** A request (as it will be sent) as a cURL command. */
export function toCurl(request: { method: string; url: string; headers: readonly (readonly [string, string])[]; body: Uint8Array | string; insecure?: boolean; follow?: boolean }): string {
  const parts = [`curl${request.method !== 'GET' ? ` -X ${request.method}` : ''}`, shellQuote(request.url)];
  for (const [k, v] of request.headers) {
    if (/^(user-agent|accept-encoding)$/i.test(k) && /Benchtop|gzip, deflate/.test(v)) continue;
    parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  }
  const body = typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body);
  if (body) parts.push(`--data-raw ${shellQuote(body)}`);
  if (request.follow) parts.push('-L');
  if (request.insecure) parts.push('-k');
  return parts.join(' \\\n  ');
}

export type SnippetLanguage = 'curl' | 'fetch' | CurlLanguage;

export const SNIPPET_LANGUAGES: readonly { readonly id: SnippetLanguage; readonly label: string }[] = [
  { id: 'curl', label: 'cURL' },
  { id: 'fetch', label: 'JavaScript (fetch)' },
  { id: 'python', label: 'Python (requests)' },
  { id: 'go', label: 'Go (net/http)' },
  { id: 'java', label: 'Java (HttpClient)' },
  { id: 'csharp', label: 'C# (HttpClient)' },
  { id: 'php', label: 'PHP (cURL)' },
  { id: 'rust', label: 'Rust (reqwest)' },
  { id: 'powershell', label: 'PowerShell' },
];

/** Code that sends the same request. */
export function snippet(curl: string, language: SnippetLanguage): string {
  if (language === 'curl') return curl;
  if (language === 'fetch') return curlToFetch(curl, { style: 'await', indent: '  ' }).code;
  return curlToCode(curl, language).code;
}
