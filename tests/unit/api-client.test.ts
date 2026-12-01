import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { awsV4Headers, codeFrom, digestHeader, parseDigestChallenge, parseTokenAnswer } from '../../src/lib/api/auth';
import { importText, requestFromCurl, snippet, toCurl, toInsomnia, toPostman } from '../../src/lib/api/formats';
import { newCollection, newFolder, newRequest, pathVariableNames, queryOf, requestsIn, syncPathVars, withQuery } from '../../src/lib/api/model';
import { workerSource } from '../../src/lib/api/scripts';
import { cookiesFor, finalUrl, mergeCookies, parseSetCookie, prepare, send } from '../../src/lib/api/send';
import { emptyScopes, resolve } from '../../src/lib/api/vars';
import { toBase64, utf8Decode, utf8Encode } from '../../src/lib/bytes';
import type { HttpRequest, HttpResponse, NetTransport } from '../../src/platform/net';

const scopes = (over: Partial<ReturnType<typeof emptyScopes>> = {}) => ({ ...emptyScopes(), ...over });

describe('variables', () => {
  it('takes the nearest scope, fills nested names and leaves unknown ones', () => {
    const s = scopes({ globals: { host: 'g.example', who: 'global' }, collection: { who: 'collection' }, environment: { who: 'env', base: 'https://{{host}}' }, local: {} });
    expect(resolve('{{base}}/{{who}}/{{nope}}', s)).toEqual({ text: 'https://g.example/env/{{nope}}', missing: ['nope'] });
    expect(resolve('{{who}}', { ...s, local: { who: 'local' } }).text).toBe('local');
    expect(resolve('{{who}}', { ...s, data: { who: 'row' } }).text).toBe('row');
  });

  it('makes dynamic values', () => {
    expect(resolve('{{$guid}}', scopes()).text).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(Number(resolve('{{$timestamp}}', scopes()).text)).toBeGreaterThan(1.7e9);
    expect(resolve('{{$randomEmail}}', scopes()).text).toMatch(/^[a-z.]+\d*@example\.(org|com|net)$/);
  });
});

describe('addresses', () => {
  it('turns the query into a table and back, keeping variables', () => {
    expect(queryOf('https://x.org/a?q=hello%20world&id={{id}}&flag')).toEqual([
      { key: 'q', value: 'hello world', enabled: true },
      { key: 'id', value: '{{id}}', enabled: true },
      { key: 'flag', value: '', enabled: true },
    ]);
    expect(
      withQuery('https://x.org/a?old=1#top', [
        { key: 'q', value: 'a b', enabled: true },
        { key: 'off', value: '1', enabled: false },
        { key: 'id', value: '{{id}}', enabled: true },
      ]),
    ).toBe('https://x.org/a?q=a%20b&id={{id}}#top');
  });

  it('finds :path variables and fills them in', () => {
    expect(pathVariableNames('{{base}}/users/:userId/posts/:post.id?x=:no')).toEqual(['userId', 'post.id']);
    expect(
      syncPathVars('https://x.org/users/:id', [
        { key: 'gone', value: '1', enabled: true },
        { key: 'id', value: '7', enabled: true },
      ]),
    ).toEqual([{ key: 'id', value: '7', enabled: true }]);
    const item = newRequest({ url: 'api.example.org:8080/users/:id/items?sort=:keep', pathVars: [{ key: 'id', value: '{{user}}', enabled: true }] });
    expect(finalUrl(item, scopes({ environment: { user: 'a b' } })).url).toBe('http://api.example.org:8080/users/a%20b/items?sort=:keep');
  });
});

describe('preparing requests', () => {
  it('applies Basic auth, JSON content type, defaults and cookies', () => {
    const item = newRequest({
      method: 'post',
      url: '{{base}}/login',
      headers: [
        { key: 'X-Trace', value: '{{trace}}', enabled: true },
        { key: 'X-Off', value: '1', enabled: false },
      ],
      body: { mode: 'json', text: '{"user":"{{user}}"}', form: [], graphql: { query: '', variables: '' } },
    });
    const jar = [{ name: 'sid', value: 'abc', domain: 'api.example.org', path: '/', secure: false, httpOnly: true, hostOnly: true }];
    const p = prepare(item, { type: 'basic', username: '{{user}}', password: 'pa:ss' }, scopes({ environment: { base: 'https://api.example.org', user: 'asha', trace: 't1' } }), jar);
    expect(p.method).toBe('POST');
    expect(p.url).toBe('https://api.example.org/login');
    expect(utf8Decode(p.body)).toBe('{"user":"asha"}');
    const h = Object.fromEntries(p.headers.map(([k, v]) => [k.toLowerCase(), v]));
    expect(h['x-trace']).toBe('t1');
    expect(h['x-off']).toBeUndefined();
    expect(h['content-type']).toBe('application/json');
    expect(h.authorization).toBe(`Basic ${toBase64(utf8Encode('asha:pa:ss'))}`);
    expect(h.cookie).toBe('sid=abc');
    expect(p.missing).toEqual([]);
  });

  it('encodes forms, multipart parts, GraphQL and API keys in the query', () => {
    const form = prepare(
      newRequest({
        method: 'POST',
        url: 'https://x.org/f',
        body: {
          mode: 'urlencoded',
          text: '',
          form: [
            { key: 'a b', value: 'c&d', enabled: true, type: 'text' },
            { key: 'skip', value: '1', enabled: false, type: 'text' },
          ],
          graphql: { query: '', variables: '' },
        },
      }),
      { type: 'apikey', key: 'api_key', value: 'K', in: 'query' },
      scopes(),
      [],
    );
    expect(utf8Decode(form.body)).toBe('a+b=c%26d');
    expect(form.url).toBe('https://x.org/f?api_key=K');
    const multi = prepare(
      newRequest({
        method: 'POST',
        url: 'https://x.org/u',
        body: {
          mode: 'formdata',
          text: '',
          form: [
            { key: 'title', value: 'Hello', enabled: true, type: 'text' },
            { key: 'file', value: '', enabled: true, type: 'file', fileName: 'a.txt', fileBase64: toBase64(utf8Encode('DATA')), contentType: 'text/plain' },
          ],
          graphql: { query: '', variables: '' },
        },
      }),
      { type: 'none' },
      scopes(),
      [],
    );
    const type = multi.headers.find(([k]) => k === 'Content-Type')?.[1] ?? '';
    const boundary = /boundary=(.+)$/.exec(type)?.[1];
    expect(boundary).toBeTruthy();
    const text = utf8Decode(multi.body);
    expect(text).toContain(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nHello\r\n`);
    expect(text).toContain('Content-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nDATA\r\n');
    expect(text.endsWith(`--${boundary}--\r\n`)).toBe(true);
    const gql = prepare(
      newRequest({ method: 'POST', url: 'https://x.org/graphql', body: { mode: 'graphql', text: '', form: [], graphql: { query: 'query { me { id } }', variables: '{"n": {{n}}}' } } }),
      { type: 'bearer', token: 'T' },
      scopes({ environment: { n: '3' } }),
      [],
    );
    expect(JSON.parse(utf8Decode(gql.body))).toEqual({ query: 'query { me { id } }', variables: { n: 3 } });
    expect(gql.headers.find(([k]) => k === 'Authorization')?.[1]).toBe('Bearer T');
  });

  it('signs with AWS Signature Version 4 (the get-vanilla case of AWS’s test suite)', () => {
    const headers = awsV4Headers({
      method: 'GET',
      url: 'https://example.amazonaws.com/',
      headers: [],
      body: new Uint8Array(0),
      accessKey: 'AKIDEXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 'service',
      now: new Date('2015-08-30T12:36:00Z'),
    });
    expect(headers).toContainEqual(['X-Amz-Date', '20150830T123600Z']);
    expect(headers.find(([k]) => k === 'Authorization')?.[1]).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });

  it('answers Digest challenges (the example in RFC 2617)', () => {
    const challenge = parseDigestChallenge('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"');
    expect(challenge).toMatchObject({ realm: 'testrealm@host.com', qop: 'auth,auth-int', algorithm: 'MD5' });
    const value = digestHeader({
      challenge: challenge as NonNullable<typeof challenge>,
      username: 'Mufasa',
      password: 'Circle Of Life',
      method: 'GET',
      uri: '/dir/index.html',
      cnonce: '0a4f113b',
      nc: 1,
    });
    expect(value).toContain('response="6629fae49393a05397450978507c4ef1"');
    expect(value).toContain('opaque="5ccc069c403ebaf9f0171e9517f40e41"');
  });

  it('reads OAuth token answers and pasted sign-in results', () => {
    expect(parseTokenAnswer('{"access_token":"A","token_type":"bearer","expires_in":60,"refresh_token":"R"}', 1000)).toEqual({
      accessToken: 'A',
      tokenType: 'bearer',
      expiresAt: 61000,
      refreshToken: 'R',
      scope: undefined,
    });
    expect(parseTokenAnswer('access_token=B&scope=repo').accessToken).toBe('B');
    expect(() => parseTokenAnswer('{"error":"invalid_client","error_description":"Bad secret"}')).toThrow('Bad secret');
    expect(codeFrom('https://app.example.org/cb?code=xyz&state=s1')).toEqual({ code: 'xyz', state: 's1', error: undefined });
    expect(codeFrom('plaincode').code).toBe('plaincode');
  });
});

describe('cookies', () => {
  it('keeps cookies by domain and path and sends them back', () => {
    const now = Date.UTC(2026, 0, 1);
    const a = parseSetCookie('sid=1; Path=/api; HttpOnly', 'https://www.example.org/api/login', now);
    const b = parseSetCookie('theme=dark; Domain=example.org; Max-Age=60', 'https://www.example.org/', now);
    expect(parseSetCookie('evil=1; Domain=other.org', 'https://www.example.org/')).toBeNull();
    const jar = mergeCookies(
      [],
      [a, b].filter((c) => c !== null),
      now,
    );
    expect(cookiesFor(jar, 'https://www.example.org/api/items', now).map((c) => c.name)).toEqual(['sid', 'theme']);
    expect(cookiesFor(jar, 'https://cdn.example.org/', now).map((c) => c.name)).toEqual(['theme']);
    expect(cookiesFor(jar, 'https://www.example.org/api/items', now + 120_000).map((c) => c.name)).toEqual(['sid']);
    expect(mergeCookies(jar, [{ ...(b as NonNullable<typeof b>), expires: now - 1 }], now).map((c) => c.name)).toEqual(['sid']);
  });
});

describe('sending', () => {
  const response = (status: number, headers: [string, string][], body = ''): HttpResponse => ({
    url: '',
    status,
    reason: status === 200 ? 'OK' : status === 302 ? 'Found' : 'Unauthorized',
    version: 'HTTP/1.1',
    headers,
    body: toBase64(utf8Encode(body)),
    bodySize: body.length,
    truncated: false,
    remoteAddr: null,
    headersMs: 1,
    elapsedMs: 2,
    peerCertificate: null,
  });
  const transport = (answer: (request: HttpRequest, index: number) => HttpResponse): NetTransport & { seen: HttpRequest[] } => {
    const seen: HttpRequest[] = [];
    return {
      seen,
      http: async (request) => {
        seen.push(request);
        return answer(request, seen.length - 1);
      },
      tls: () => Promise.reject(new Error('no')),
      dns: () => Promise.reject(new Error('no')),
      whois: () => Promise.reject(new Error('no')),
      probe: () => Promise.reject(new Error('no')),
    };
  };
  const settings = { follow: true, timeout: 5, insecure: false };

  it('follows redirects, keeping the cookies each hop sets', async () => {
    const t = transport((request, index) =>
      index === 0
        ? response(302, [
            ['location', '/next'],
            ['set-cookie', 'step=1; Path=/'],
          ])
        : response(200, [['content-type', 'application/json']], `{"cookie":"${request.headers?.find(([k]) => k === 'Cookie')?.[1] ?? ''}"}`),
    );
    const prepared = prepare(newRequest({ url: 'https://x.org/start' }), { type: 'none' }, scopes(), []);
    const sent = await send(t, prepared, { settings, auth: { type: 'none' }, scopes: scopes(), jar: [] });
    expect(sent.hops.map((h) => h.status)).toEqual([302, 200]);
    expect(t.seen[1]?.url).toBe('https://x.org/next');
    expect(JSON.parse(sent.text ?? '')).toEqual({ cookie: 'step=1' });
    expect(sent.cookies.map((c) => c.name)).toEqual(['step']);
  });

  it('answers a Digest challenge once', async () => {
    const t = transport((_, index) => (index === 0 ? response(401, [['www-authenticate', 'Digest realm="r", nonce="n", qop="auth"']]) : response(200, [['content-type', 'text/plain']], 'in')));
    const auth = { type: 'digest' as const, username: 'u', password: 'p' };
    const prepared = prepare(newRequest({ url: 'https://x.org/secret?a=1' }), auth, scopes(), []);
    const sent = await send(t, prepared, { settings, auth, scopes: scopes(), jar: [] });
    expect(sent.response.status).toBe(200);
    expect(t.seen[1]?.headers?.find(([k]) => k === 'Authorization')?.[1]).toMatch(
      /^Digest username="u", realm="r", nonce="n", uri="\/secret\?a=1", algorithm=MD5, qop=auth, nc=00000001, cnonce="[0-9a-f]+", response="[0-9a-f]{32}"$/,
    );
  });
});

describe('formats', () => {
  const postman = {
    info: { name: 'Shop', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
    variable: [{ key: 'base', value: 'https://shop.example.org' }],
    event: [{ listen: 'test', script: { exec: ['pm.test("ok", () => pm.response.to.have.status(200));'] } }],
    item: [
      {
        name: 'Orders',
        item: [
          {
            name: 'List orders',
            request: {
              method: 'GET',
              header: [{ key: 'Accept', value: 'application/json' }],
              url: {
                raw: '{{base}}/orders?page=1',
                host: ['{{base}}'],
                path: ['orders'],
                query: [
                  { key: 'page', value: '1' },
                  { key: 'debug', value: 'true', disabled: true },
                ],
              },
            },
          },
          { name: 'Get order', request: { method: 'GET', url: { raw: '{{base}}/orders/:id', variable: [{ key: 'id', value: '42' }] } } },
        ],
      },
      {
        name: 'Create',
        request: {
          method: 'POST',
          url: '{{base}}/orders',
          body: { mode: 'raw', raw: '{"sku":"A1"}', options: { raw: { language: 'json' } } },
          auth: {
            type: 'basic',
            basic: [
              { key: 'username', value: 'u' },
              { key: 'password', value: 'p' },
            ],
          },
        },
      },
    ],
  };

  it('reads Postman collections, with imported scripts switched off', () => {
    const { collections } = importText(JSON.stringify(postman));
    const c = collections[0] as NonNullable<(typeof collections)[0]>;
    expect(c.name).toBe('Shop');
    expect(c.scriptsAllowed).toBe(false);
    expect(c.auth).toEqual({ type: 'bearer', token: '{{token}}' });
    expect(c.variables).toEqual([{ key: 'base', value: 'https://shop.example.org', enabled: true }]);
    const all = requestsIn(c.items);
    expect(all.map((r) => `${r.method} ${r.url}`)).toEqual(['GET {{base}}/orders?page=1', 'GET {{base}}/orders/:id', 'POST {{base}}/orders']);
    expect(all[0]?.paramsOff).toEqual([{ key: 'debug', value: 'true', enabled: false }]);
    expect(all[1]?.pathVars).toEqual([{ key: 'id', value: '42', enabled: true }]);
    expect(all[2]?.body).toMatchObject({ mode: 'json', text: '{"sku":"A1"}' });
    expect(all[2]?.auth).toEqual({ type: 'basic', username: 'u', password: 'p' });
    expect(c.scripts.test).toContain('pm.test');
  });

  it('writes Postman v2.1 and Insomnia files that read back the same', () => {
    const c = importText(JSON.stringify(postman)).collections[0] as NonNullable<ReturnType<typeof importText>['collections'][0]>;
    const again = importText(toPostman(c)).collections[0];
    expect(requestsIn(again?.items ?? []).map((r) => [r.name, r.method, r.url, r.body.mode])).toEqual(requestsIn(c.items).map((r) => [r.name, r.method, r.url, r.body.mode]));
    const insomnia = importText(toInsomnia(c, [{ id: 'e1', name: 'Staging', variables: [{ key: 'base', value: 'https://staging.example.org', enabled: true }] }]));
    expect(insomnia.environments.map((e) => e.name)).toEqual(['Staging']);
    expect(requestsIn(insomnia.collections[0]?.items ?? []).map((r) => [r.method, r.url])).toEqual(requestsIn(c.items).map((r) => [r.method, r.url]));
  });

  it('reads Insomnia v4 exports, converting template variables', () => {
    const data = {
      _type: 'export',
      __export_format: 4,
      resources: [
        { _id: 'wrk_1', _type: 'workspace', name: 'Museum API' },
        { _id: 'env_1', _type: 'environment', parentId: 'wrk_1', name: 'Base Environment', data: { base: 'https://api.museum.example' } },
        { _id: 'env_2', _type: 'environment', parentId: 'env_1', name: 'Local', data: { base: 'http://localhost:3000' } },
        { _id: 'fld_1', _type: 'request_group', parentId: 'wrk_1', name: 'Exhibits', metaSortKey: 1 },
        {
          _id: 'req_1',
          _type: 'request',
          parentId: 'fld_1',
          name: 'List',
          method: 'GET',
          url: '{{ _.base }}/exhibits',
          parameters: [{ name: 'q', value: 'steam' }],
          headers: [{ name: 'X-Id', value: "{% uuid 'v4' %}" }],
          body: {},
          authentication: { type: 'bearer', token: '{{ _.token }}' },
        },
      ],
    };
    const result = importText(JSON.stringify(data));
    const c = result.collections[0];
    expect(c?.variables).toEqual([{ key: 'base', value: 'https://api.museum.example', enabled: true }]);
    expect(result.environments.map((e) => e.name)).toEqual(['Local']);
    const r = requestsIn(c?.items ?? [])[0];
    expect(r?.url).toBe('{{base}}/exhibits?q=steam');
    expect(r?.headers[0]?.value).toBe('{{$guid}}');
    expect(r?.auth).toMatchObject({ type: 'bearer', token: '{{token}}' });
  });

  it('reads Insomnia v5 YAML collections', () => {
    const yaml = [
      'type: collection.insomnia.rest/5.0',
      'name: Gallery',
      'collection:',
      '  - name: Items',
      '    children:',
      '      - name: Get item',
      '        method: GET',
      '        url: "{{ _.base }}/items/1"',
      '        scripts:',
      '          afterResponse: insomnia.test("ok", () => {});',
      'environments:',
      '  name: Base Environment',
      '  data:',
      '    base: https://gallery.example',
      '  subEnvironments:',
      '    - name: Prod',
      '      data:',
      '        base: https://prod.gallery.example',
    ].join('\n');
    const result = importText(yaml);
    expect(result.collections[0]?.name).toBe('Gallery');
    expect(result.collections[0]?.scriptsAllowed).toBe(false);
    expect(requestsIn(result.collections[0]?.items ?? [])[0]?.url).toBe('{{base}}/items/1');
    expect(result.environments[0]?.variables).toEqual([{ key: 'base', value: 'https://prod.gallery.example', enabled: true }]);
  });

  it('turns OpenAPI operations into requests with example bodies', () => {
    const spec = {
      openapi: '3.0.0',
      info: { title: 'Pets' },
      servers: [{ url: 'https://pets.example.org/v1' }],
      paths: {
        '/pets/{petId}': {
          get: {
            tags: ['pets'],
            summary: 'Get a pet',
            parameters: [
              { name: 'petId', in: 'path', required: true, schema: { type: 'string' } },
              { name: 'fields', in: 'query', schema: { type: 'string' } },
            ],
          },
        },
        '/pets': { post: { tags: ['pets'], summary: 'Add a pet', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } } } } },
      },
      components: { schemas: { Pet: { type: 'object', properties: { name: { type: 'string', example: 'Tom' }, age: { type: 'integer' } } } } },
    };
    const c = importText(JSON.stringify(spec)).collections[0];
    expect(c?.variables).toEqual([{ key: 'baseUrl', value: 'https://pets.example.org/v1', enabled: true }]);
    const all = requestsIn(c?.items ?? []);
    const get = all.find((r) => r.name === 'Get a pet');
    expect(get?.url).toBe('{{baseUrl}}/pets/:petId');
    expect(get?.paramsOff.map((p) => p.key)).toEqual(['fields']);
    expect(JSON.parse(all.find((r) => r.name === 'Add a pet')?.body.text ?? '')).toEqual({ name: 'Tom', age: 0 });
  });

  it('reads cURL commands and HAR files, and writes code', () => {
    const r = requestFromCurl(`curl -X POST 'https://api.example.org/items' -H 'Content-Type: application/json' -H 'X-Key: 1' --data-raw '{"a":1}' -k`);
    expect(r).toMatchObject({ method: 'POST', url: 'https://api.example.org/items', body: { mode: 'json', text: '{"a":1}' }, settings: { insecure: true } });
    const har = {
      log: {
        entries: [
          {
            request: {
              method: 'POST',
              url: 'https://x.org/form',
              headers: [
                { name: ':authority', value: 'x.org' },
                { name: 'Accept', value: '*/*' },
              ],
              postData: { mimeType: 'application/x-www-form-urlencoded', params: [{ name: 'a', value: '1' }] },
            },
          },
        ],
      },
    };
    const h = requestsIn(importText(JSON.stringify(har)).collections[0]?.items ?? [])[0];
    expect(h?.headers).toEqual([{ key: 'Accept', value: '*/*', enabled: true }]);
    expect(h?.body.form[0]).toMatchObject({ key: 'a', value: '1' });
    const curl = toCurl({ method: 'POST', url: 'https://api.example.org/items', headers: [['Content-Type', 'application/json']], body: '{"a":1}' });
    expect(curl).toBe("curl -X POST \\\n  'https://api.example.org/items' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw '{\"a\":1}'");
    expect(snippet(curl, 'python')).toContain('requests.post(');
    expect(snippet(curl, 'fetch')).toContain("method: 'POST'");
  });

  it('builds a tree that the runner walks in order', () => {
    const c = newCollection({ items: [newRequest({ name: 'a' }), newFolder({ items: [newRequest({ name: 'b' }), newFolder({ items: [newRequest({ name: 'c' })] })] }), newRequest({ name: 'd' })] });
    expect(requestsIn(c.items).map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
  });
});

/** Runs a script in the sandbox's code inside a Node VM, standing in for the worker. */
function sandbox(script: string, context: Record<string, unknown>, answers: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const { source } = workerSource(script);
  return new Promise((done) => {
    const self: Record<string, unknown> = {};
    const posted = (message: Record<string, unknown>) => {
      if (message.type === 'done') done(message);
      if (message.type === 'send')
        setTimeout(() => (self.onmessage as (e: unknown) => void)({ data: { type: 'sent', id: message.id, response: answers[(message.request as { url: string }).url] } }), 1);
    };
    Object.assign(self, {
      self,
      postMessage: posted,
      setTimeout,
      clearTimeout,
      console: {},
      crypto: globalThis.crypto,
      URL,
      TextEncoder,
      TextDecoder,
      Promise,
      JSON,
      Object,
      Array,
      Math,
      Date,
      Error,
      RegExp,
      String,
      Number,
      Boolean,
      Symbol,
      Blob,
      ArrayBuffer,
      Uint8Array,
      DOMException,
    });
    runInNewContext(source, self);
    (self.onmessage as (e: unknown) => void)({ data: { type: 'context', offset: 0, ...context } });
  });
}

describe('script sandbox', () => {
  const base = {
    scopes: { local: {}, data: { row: '1' }, environment: { token: 'old' }, collection: {}, globals: {} },
    request: { id: 'r1', name: 'Get', method: 'GET', url: 'https://x.org/a', headers: [['Accept', '*/*']], body: '' },
    info: { iteration: 0, iterationCount: 1, requestName: 'Get', requestId: 'r1', environmentName: 'Dev' },
    cookies: [{ name: 'sid', value: 's' }],
  };
  const response = {
    code: 201,
    status: 'Created',
    headers: [
      ['content-type', 'application/json'],
      ['x-id', '9'],
    ],
    body: '{"id":9,"tags":["a","b"],"user":{"name":"Asha"}}',
    responseTime: 12,
    responseSize: 40,
  };

  it('runs Postman-style tests and records passes and failures', async () => {
    const result = await sandbox(
      `pm.test('status', () => pm.response.to.have.status(201));
       pm.test('json', () => { const b = pm.response.json(); pm.expect(b.id).to.equal(9); pm.expect(b.tags).to.include('b').and.have.lengthOf(2); pm.expect(b).to.have.property('user').that.has.property('name', 'Asha'); });
       pm.test('header', () => pm.response.to.have.header('X-Id', '9'));
       pm.test('fails', () => pm.expect(pm.response.code).to.be.below(200));
       pm.test.skip('later');
       tests['legacy'] = responseCode.code === 201;
       pm.environment.set('token', pm.response.json().id);
       pm.variables.set('local', 'yes');
       console.log('row', pm.iterationData.get('row'), pm.cookies.get('sid'));`,
      { ...base, response },
    );
    const tests = result.tests as { name: string; passed: boolean; skipped: boolean; error?: string }[];
    expect(tests.map((t) => [t.name, t.passed, t.skipped])).toEqual([
      ['status', true, false],
      ['json', true, false],
      ['header', true, false],
      ['fails', false, false],
      ['later', true, true],
      ['legacy', true, false],
    ]);
    expect(tests[3]?.error).toBe('expected 201 to be below 200');
    expect((result.scopes as { environment: Record<string, string>; local: Record<string, string> }).environment.token).toBe('9');
    expect((result.scopes as { local: Record<string, string> }).local.local).toBe('yes');
    expect(result.logs).toEqual([{ level: 'log', text: 'row 1 s' }]);
    expect(result.error).toBeNull();
  });

  it('lets pre-request scripts change the request and send requests of their own', async () => {
    const result = await sandbox(
      `pm.request.headers.upsert({ key: 'Accept', value: 'application/json' });
       pm.request.headers.add({ key: 'X-Sig', value: CryptoJS.HmacSHA256('msg', 'key').toString() });
       pm.request.url.query.add({ key: 'v', value: '2' });
       const res = await pm.sendRequest('https://auth.example.org/token');
       pm.environment.set('token', res.json().access_token);
       pm.sendRequest({ url: 'https://auth.example.org/token', method: 'POST' }, (err, r) => { pm.globals.set('second', String(r.code)); });
       pm.execution.setNextRequest('Last');`,
      base,
      { 'https://auth.example.org/token': { code: 200, status: 'OK', headers: [], body: '{"access_token":"new"}', responseTime: 1, responseSize: 22 } },
    );
    const request = result.request as { url: string; headers: [string, string][] };
    expect(request.url).toBe('https://x.org/a?v=2');
    expect(request.headers).toEqual([
      ['Accept', 'application/json'],
      ['X-Sig', '2d93cbc1be167bcb1637a4a23cbff01a7878f0c50ee833954ea5221bb1b8c628'],
    ]);
    const s = result.scopes as { environment: Record<string, string>; globals: Record<string, string> };
    expect(s.environment.token).toBe('new');
    expect(s.globals.second).toBe('200');
    expect(result.nextRequest).toBe('Last');
  });

  it('reports errors with the line they happened on, and keeps no network', async () => {
    const result = await sandbox('const a = 1;\nnotDefined();\n', base);
    expect(result.error).toMatchObject({ message: expect.stringContaining('notDefined') });
    const network = await sandbox(
      "pm.test('no fetch', () => pm.expect(typeof fetch).to.equal('undefined'));\npm.test('no require', () => pm.expect(() => require('fs')).to.satisfy((f) => { try { f(); return false; } catch (e) { return true; } }));",
      base,
    );
    expect((network.tests as { passed: boolean }[]).every((t) => t.passed)).toBe(true);
  });
});
