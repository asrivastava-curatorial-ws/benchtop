/**
 * Turning a request into bytes on the wire and back: variables filled in, the body encoded
 * (JSON, form, multipart with files, binary, GraphQL), auth applied, cookies from the jar,
 * redirects followed hop by hop (each hop's cookies kept), Digest answered.
 */

import type { HttpRequest, HttpResponse, NetTransport } from '../../platform/net';
import { fromBase64, toBase64, utf8Decode, utf8Encode } from '../bytes';
import { ToolError } from '../errors';
import { bodyBytes, header, headerAll, isRedirect } from '../net/http';
import { authorizationUrl, awsV4Headers, basicHeader, digestHeader, parseDigestChallenge, parseTokenAnswer, pkcePair, type TokenAnswer } from './auth';
import type { Auth, Body, Cookie, Pair, RequestItem, RequestSettings } from './model';
import { fill, resolve, type Scopes } from './vars';

export interface Prepared {
  readonly method: string;
  readonly url: string;
  readonly headers: readonly (readonly [string, string])[];
  /** The body's bytes (empty for none). */
  readonly body: Uint8Array;
  /** Names used but given no value. */
  readonly missing: readonly string[];
}

export interface Hop {
  readonly url: string;
  readonly status: number;
  readonly reason: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly ms: number;
}

export interface Sent {
  readonly request: Prepared;
  readonly hops: readonly Hop[];
  readonly response: HttpResponse;
  /** The body, decompressed. */
  readonly bytes: Uint8Array;
  /** The body as text when it is text. */
  readonly text: string | null;
  readonly contentType: string;
  readonly ms: number;
  readonly cookies: readonly Cookie[];
  /** Why redirects stopped early, if they did. */
  readonly problem?: string;
}

const hasScheme = (url: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(url);
const has = (headers: readonly (readonly [string, string])[], name: string) => headers.some(([key]) => key.toLowerCase() === name.toLowerCase());

/** The address with variables filled in, :path values put in, and http:// when no scheme was typed. */
export function finalUrl(item: RequestItem, scopes: Scopes): { url: string; missing: string[] } {
  const filled = resolve(item.url.trim(), scopes);
  const missing = [...filled.missing];
  const values = new Map(item.pathVars.filter((p) => p.enabled).map((p) => [p.key, p.value]));
  const path = filled.text.split(/[?#]/)[0] ?? '';
  let url =
    path.replace(/\/:([A-Za-z_][\w.-]*)(?=\/|$)/g, (whole, name: string) => {
      const value = values.get(name);
      if (value === undefined) return whole;
      const r = resolve(value, scopes);
      missing.push(...r.missing);
      return `/${encodeURIComponent(r.text)}`;
    }) + filled.text.slice(path.length);
  if (url && !hasScheme(url)) url = `http://${url}`;
  return { url, missing };
}

function contentTypeFor(mode: Body['mode']): string | undefined {
  return { json: 'application/json', text: 'text/plain; charset=utf-8', xml: 'application/xml', urlencoded: 'application/x-www-form-urlencoded', graphql: 'application/json' }[mode as string];
}

const formEncode = (text: string) => encodeURIComponent(text).replace(/%20/g, '+');

/** The body's bytes and the Content-Type it needs (null to leave the headers alone). */
export function encodeBody(body: Body, scopes: Scopes, missing: string[]): { bytes: Uint8Array; contentType: string | null } {
  const text = (value: string) => {
    const r = resolve(value, scopes);
    missing.push(...r.missing);
    return r.text;
  };
  switch (body.mode) {
    case 'none':
      return { bytes: new Uint8Array(0), contentType: null };
    case 'json':
    case 'text':
    case 'xml':
      return { bytes: utf8Encode(text(body.text)), contentType: contentTypeFor(body.mode) ?? null };
    case 'urlencoded':
      return {
        bytes: utf8Encode(
          body.form
            .filter((p) => p.enabled && p.key !== '')
            .map((p) => `${formEncode(text(p.key))}=${formEncode(text(p.value))}`)
            .join('&'),
        ),
        contentType: 'application/x-www-form-urlencoded',
      };
    case 'formdata': {
      const boundary = `----BenchtopFormBoundary${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const chunks: Uint8Array[] = [];
      const quote = (value: string) => value.replace(/"/g, '%22').replace(/\r|\n/g, ' ');
      for (const part of body.form) {
        if (!part.enabled || part.key === '') continue;
        if (part.type === 'file') {
          chunks.push(
            utf8Encode(
              `--${boundary}\r\nContent-Disposition: form-data; name="${quote(text(part.key))}"; filename="${quote(part.fileName ?? 'file')}"\r\nContent-Type: ${part.contentType || 'application/octet-stream'}\r\n\r\n`,
            ),
          );
          chunks.push(part.fileBase64 ? fromBase64(part.fileBase64) : new Uint8Array(0));
          chunks.push(utf8Encode('\r\n'));
        } else {
          chunks.push(
            utf8Encode(
              `--${boundary}\r\nContent-Disposition: form-data; name="${quote(text(part.key))}"\r\n${part.contentType ? `Content-Type: ${part.contentType}\r\n` : ''}\r\n${text(part.value)}\r\n`,
            ),
          );
        }
      }
      chunks.push(utf8Encode(`--${boundary}--\r\n`));
      const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return { bytes, contentType: `multipart/form-data; boundary=${boundary}` };
    }
    case 'binary':
      return { bytes: body.file ? fromBase64(body.file.base64) : new Uint8Array(0), contentType: body.file?.type || 'application/octet-stream' };
    case 'graphql': {
      let variables: unknown;
      const raw = text(body.graphql.variables).trim();
      if (raw) {
        try {
          variables = JSON.parse(raw);
        } catch {
          throw new ToolError('The GraphQL variables are not valid JSON.');
        }
      }
      return { bytes: utf8Encode(JSON.stringify(variables === undefined ? { query: text(body.graphql.query) } : { query: text(body.graphql.query), variables })), contentType: 'application/json' };
    }
  }
}

/* --------------------------------------------------------------------- cookies -- */

/** A Set-Cookie header, as the jar keeps it. */
export function parseSetCookie(value: string, requestUrl: string, now = Date.now()): Cookie | null {
  const [pair, ...attributes] = value.split(';');
  const eq = (pair ?? '').indexOf('=');
  if (eq <= 0) return null;
  const url = new URL(requestUrl);
  let domain = url.hostname.toLowerCase();
  let hostOnly = true;
  let path = url.pathname.replace(/\/[^/]*$/, '') || '/';
  let expires: number | undefined;
  let secure = false;
  let httpOnly = false;
  for (const attribute of attributes) {
    const at = attribute.indexOf('=');
    const name = (at < 0 ? attribute : attribute.slice(0, at)).trim().toLowerCase();
    const val = at < 0 ? '' : attribute.slice(at + 1).trim();
    if (name === 'domain' && val) {
      const wanted = val.replace(/^\./, '').toLowerCase();
      // A server may only set cookies for its own domain or a parent of it.
      if (domain !== wanted && !domain.endsWith(`.${wanted}`)) return null;
      domain = wanted;
      hostOnly = false;
    } else if (name === 'path' && val.startsWith('/')) path = val;
    else if (name === 'max-age' && /^-?\d+$/.test(val)) expires = now + Number(val) * 1000;
    else if (name === 'expires' && expires === undefined) {
      const time = Date.parse(val);
      if (!Number.isNaN(time)) expires = time;
    } else if (name === 'secure') secure = true;
    else if (name === 'httponly') httpOnly = true;
  }
  return { name: (pair as string).slice(0, eq).trim(), value: (pair as string).slice(eq + 1).trim(), domain, path, expires, secure, httpOnly, hostOnly };
}

/** The jar with new cookies put in (replacing ones of the same name, domain and path; expired ones removed). */
export function mergeCookies(jar: readonly Cookie[], cookies: readonly Cookie[], now = Date.now()): Cookie[] {
  const out = jar.filter((c) => !cookies.some((n) => n.name === c.name && n.domain === c.domain && n.path === c.path));
  for (const cookie of cookies) if (cookie.expires === undefined || cookie.expires > now) out.push(cookie);
  return out.filter((c) => c.expires === undefined || c.expires > now);
}

/** The cookies to send to an address. */
export function cookiesFor(jar: readonly Cookie[], requestUrl: string, now = Date.now()): Cookie[] {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return [];
  }
  const host = url.hostname.toLowerCase();
  return jar.filter(
    (c) =>
      (c.expires === undefined || c.expires > now) &&
      (c.hostOnly ? host === c.domain : host === c.domain || host.endsWith(`.${c.domain}`)) &&
      (url.pathname === c.path || url.pathname.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`)) &&
      (!c.secure || url.protocol === 'https:'),
  );
}

/* ------------------------------------------------------------------ preparing -- */

/**
 * The request as it will be sent: variables filled in, the body encoded, auth applied
 * (Digest, which needs the server's challenge, is added by send()), and the jar's cookies.
 */
export function prepare(item: RequestItem, auth: Auth, scopes: Scopes, jar: readonly Cookie[]): Prepared {
  const { url: address, missing } = finalUrl(item, scopes);
  if (!address) throw new ToolError('Enter the address to send the request to.');
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new ToolError(`"${address}" is not a valid address.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ToolError('The API Client sends HTTP and HTTPS requests; use the WebSocket and SSE Client for ws:// and wss:// addresses.');
  const headers: [string, string][] = [];
  for (const pair of item.headers) {
    if (!pair.enabled || pair.key.trim() === '') continue;
    const name = resolve(pair.key.trim(), scopes);
    const value = resolve(pair.value, scopes);
    missing.push(...name.missing, ...value.missing);
    headers.push([name.text, value.text]);
  }
  const method = (item.method || 'GET').toUpperCase();
  const encoded = encodeBody(item.body, scopes, missing);
  if (encoded.contentType && encoded.bytes.length > 0 && !has(headers, 'content-type')) headers.push(['Content-Type', encoded.contentType]);
  const value = (text: string | undefined) => fill(text ?? '', scopes);
  switch (auth.type) {
    case 'basic':
      if (!has(headers, 'authorization')) headers.push(['Authorization', basicHeader(value(auth.username), value(auth.password))]);
      break;
    case 'bearer':
      if (!has(headers, 'authorization') && value(auth.token)) headers.push(['Authorization', `${value(auth.prefix) || 'Bearer'} ${value(auth.token)}`]);
      break;
    case 'oauth2':
      if (!has(headers, 'authorization') && value(auth.accessToken)) headers.push(['Authorization', `${value(auth.prefix) || 'Bearer'} ${value(auth.accessToken)}`]);
      break;
    case 'apikey': {
      const key = value(auth.key);
      if (key) {
        if (auth.in === 'query') url.searchParams.append(key, value(auth.value));
        else if (!has(headers, key)) headers.push([key, value(auth.value)]);
      }
      break;
    }
    default:
      break;
  }
  const sentUrl = url.href;
  if (!has(headers, 'cookie')) {
    const cookies = cookiesFor(jar, sentUrl);
    if (cookies.length) headers.push(['Cookie', cookies.map((c) => `${c.name}=${c.value}`).join('; ')]);
  }
  if (!has(headers, 'accept')) headers.push(['Accept', '*/*']);
  if (!has(headers, 'user-agent')) headers.push(['User-Agent', 'Benchtop-API-Client']);
  if (!has(headers, 'accept-encoding')) headers.push(['Accept-Encoding', 'gzip, deflate']);
  if (auth.type === 'awsv4') {
    const access = value(auth.accessKey);
    const secret = value(auth.secretKey);
    if (!access || !secret) throw new ToolError('AWS Signature needs an access key and a secret key.');
    headers.push(
      ...awsV4Headers({
        method,
        url: sentUrl,
        headers,
        body: encoded.bytes,
        accessKey: access,
        secretKey: secret,
        sessionToken: value(auth.sessionToken) || undefined,
        region: value(auth.region) || 'us-east-1',
        service: value(auth.service) || 'execute-api',
      }),
    );
  }
  return { method, url: sentUrl, headers, body: encoded.bytes, missing: [...new Set(missing)] };
}

/* -------------------------------------------------------------------- sending -- */

const toHttp = (prepared: Prepared, settings: RequestSettings): HttpRequest => ({
  url: prepared.url,
  method: prepared.method,
  headers: prepared.headers,
  bodyBase64: prepared.body.length ? toBase64(prepared.body) : undefined,
  timeoutMs: Math.max(1, settings.timeout) * 1000,
  maxBody: 8 * 1024 * 1024,
  insecure: settings.insecure,
});

const TEXTUAL = /text|json|xml|javascript|ecmascript|yaml|csv|html|svg|x-www-form-urlencoded|graphql/i;

/** Whether the bytes look like text (no NUL bytes, valid UTF-8, mostly printable). */
function looksTextual(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 4096);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample.length === bytes.length ? sample : sample.subarray(0, Math.max(0, sample.length - 4)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a prepared request: follows redirects (when allowed), keeps every hop's cookies,
 * sends the jar's cookies again on each hop, and answers one Digest challenge.
 */
export async function send(transport: NetTransport, prepared: Prepared, options: { settings: RequestSettings; auth: Auth; scopes: Scopes; jar: readonly Cookie[] }): Promise<Sent> {
  const started = performance.now();
  const hops: Hop[] = [];
  let jar = [...options.jar];
  const gained: Cookie[] = [];
  let current = prepared;
  let problem: string | undefined;
  let digestTried = false;
  const seen = new Set<string>();
  for (;;) {
    const response = await transport.http(toHttp(current, options.settings));
    hops.push({ url: current.url, status: response.status, reason: response.reason, headers: response.headers, ms: response.elapsedMs });
    const fresh = headerAll(response, 'set-cookie')
      .map((value) => parseSetCookie(value, current.url))
      .filter((c): c is Cookie => c !== null);
    if (fresh.length) {
      jar = mergeCookies(jar, fresh);
      gained.push(...fresh);
    }
    // Digest: answer the server's challenge once.
    if (response.status === 401 && options.auth.type === 'digest' && !digestTried) {
      const challenge = parseDigestChallenge(header(response, 'www-authenticate') ?? '');
      if (challenge) {
        digestTried = true;
        const url = new URL(current.url);
        const authorization = digestHeader({
          challenge,
          username: fill(options.auth.username ?? '', options.scopes),
          password: fill(options.auth.password ?? '', options.scopes),
          method: current.method,
          uri: `${url.pathname}${url.search}`,
          body: current.body,
        });
        current = { ...current, headers: [...current.headers.filter(([k]) => k.toLowerCase() !== 'authorization'), ['Authorization', authorization]] };
        continue;
      }
    }
    const location = header(response, 'location');
    if (!options.settings.follow || !isRedirect(response.status) || location === undefined) return finish(response);
    let next: string;
    try {
      next = new URL(location, current.url).href;
    } catch {
      problem = `The redirect target "${location}" is not a valid address.`;
      return finish(response);
    }
    if (!/^https?:/i.test(next)) {
      problem = `The redirect goes to "${next}", which is not a web address.`;
      return finish(response);
    }
    seen.add(current.url);
    if (seen.has(next) || hops.length > 10) {
      problem = hops.length > 10 ? 'Stopped after 10 redirects.' : 'The redirects loop back to an address already visited.';
      return finish(response);
    }
    const toGet = response.status === 303 || ((response.status === 301 || response.status === 302) && current.method === 'POST');
    const sameOrigin = new URL(next).origin === new URL(current.url).origin;
    // Credentials and the old cookies stay behind when the redirect leaves the server.
    const headers = current.headers.filter(([k]) => {
      const key = k.toLowerCase();
      if (key === 'cookie') return false;
      if (!sameOrigin && key === 'authorization') return false;
      if (toGet && (key === 'content-type' || key === 'content-length')) return false;
      return true;
    });
    const cookies = cookiesFor(jar, next);
    if (cookies.length) headers.push(['Cookie', cookies.map((c) => `${c.name}=${c.value}`).join('; ')]);
    current = { ...current, url: next, method: toGet ? 'GET' : current.method, headers, body: toGet ? new Uint8Array(0) : current.body };
  }

  function finish(response: HttpResponse): Sent {
    const bytes = bodyBytes(response);
    const contentType = header(response, 'content-type') ?? '';
    const textual = bytes.length === 0 || TEXTUAL.test(contentType) || (!/image|audio|video|octet-stream|zip|pdf|font/i.test(contentType) && looksTextual(bytes));
    let text: string | null = null;
    if (textual) {
      const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
      try {
        text = new TextDecoder(charset ?? 'utf-8').decode(bytes);
      } catch {
        text = utf8Decode(bytes);
      }
    }
    return { request: current, hops, response, bytes, text, contentType, ms: Math.round(performance.now() - started), cookies: gained, problem };
  }
}

/* ---------------------------------------------------------------- OAuth tokens -- */

/** Starts the authorization-code grant: the sign-in address to open, with what to keep until the code comes back. */
export function startAuthorization(auth: Auth, scopes: Scopes): { url: string; verifier?: string; state: string } {
  const value = (text: string | undefined) => fill(text ?? '', scopes);
  if (!value(auth.authUrl) || !value(auth.clientId)) throw new ToolError('The authorization-code grant needs the sign-in address and the client ID.');
  const state = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  const pkce = auth.pkce !== false ? pkcePair() : undefined;
  return {
    url: authorizationUrl({
      authUrl: value(auth.authUrl),
      clientId: value(auth.clientId),
      redirectUri: value(auth.redirectUri),
      scope: value(auth.scope),
      audience: value(auth.audience),
      state,
      challenge: pkce?.challenge,
    }),
    verifier: pkce?.verifier,
    state,
  };
}

/**
 * Asks the token endpoint for an access token: client credentials, password, an
 * authorization code (with the PKCE verifier), or a refresh token.
 */
export async function requestToken(transport: NetTransport, auth: Auth, scopes: Scopes, extra: { code?: string; refresh?: boolean } = {}): Promise<TokenAnswer> {
  const value = (text: string | undefined) => fill(text ?? '', scopes);
  const tokenUrl = value(auth.tokenUrl);
  if (!tokenUrl) throw new ToolError('Enter the token address (the token endpoint).');
  const form = new URLSearchParams();
  if (extra.refresh) {
    if (!auth.refreshToken) throw new ToolError('There is no refresh token yet.');
    form.set('grant_type', 'refresh_token');
    form.set('refresh_token', auth.refreshToken);
  } else if (auth.grant === 'password') {
    form.set('grant_type', 'password');
    form.set('username', value(auth.username));
    form.set('password', value(auth.password));
  } else if (auth.grant === 'authorization_code') {
    if (!extra.code) throw new ToolError('Paste the code (or the whole address the sign-in page went to).');
    form.set('grant_type', 'authorization_code');
    form.set('code', extra.code);
    if (value(auth.redirectUri)) form.set('redirect_uri', value(auth.redirectUri));
    if (auth.verifier) form.set('code_verifier', auth.verifier);
  } else form.set('grant_type', 'client_credentials');
  if (value(auth.scope) && !extra.code) form.set('scope', value(auth.scope));
  if (value(auth.audience)) form.set('audience', value(auth.audience));
  const headers: [string, string][] = [
    ['Content-Type', 'application/x-www-form-urlencoded'],
    ['Accept', 'application/json'],
  ];
  if (auth.clientAuth === 'body') {
    form.set('client_id', value(auth.clientId));
    if (value(auth.clientSecret)) form.set('client_secret', value(auth.clientSecret));
  } else if (value(auth.clientId)) headers.push(['Authorization', basicHeader(encodeURIComponent(value(auth.clientId)), encodeURIComponent(value(auth.clientSecret)))]);
  const response = await transport.http({ url: tokenUrl, method: 'POST', headers, body: form.toString(), timeoutMs: 30000, maxBody: 1024 * 1024 });
  const text = utf8Decode(bodyBytes(response));
  if (response.status >= 400 && !/error/.test(text)) throw new ToolError(`The token server answered ${response.status} ${response.reason}.`);
  return parseTokenAnswer(text);
}

/** The headers as name: value lines, for showing and copying. */
export const headerLines = (headers: readonly (readonly [string, string])[]): string => headers.map(([k, v]) => `${k}: ${v}`).join('\n');

/** Pairs from name/value tuples (all enabled). */
export const pairsOf = (headers: readonly (readonly [string, string])[]): Pair[] => headers.map(([key, value]) => ({ key, value, enabled: true }));
