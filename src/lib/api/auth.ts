/**
 * Signing requests: Basic, Digest (RFC 7616: MD5, SHA-256 and their -sess forms, qop auth
 * and auth-int), AWS Signature Version 4, and the pieces of OAuth 2.0 (PKCE, the sign-in
 * address and the token request's form).
 */
import { hmac } from '@noble/hashes/hmac.js';
import { md5 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { toBase64, utf8Encode } from '../bytes';

export const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export const basicHeader = (username: string, password: string): string => `Basic ${toBase64(utf8Encode(`${username}:${password}`))}`;

/* ------------------------------------------------------------------- Digest -- */

export interface DigestChallenge {
  readonly realm: string;
  readonly nonce: string;
  readonly qop?: string;
  readonly algorithm: string;
  readonly opaque?: string;
}

/** The Digest challenge in a WWW-Authenticate header, if it has one. */
export function parseDigestChallenge(header: string): DigestChallenge | null {
  const at = header.search(/digest\s/i);
  if (at < 0) return null;
  const params: Record<string, string> = {};
  for (const m of header.slice(at + 7).matchAll(/([a-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]*))/gi))
    params[(m[1] as string).toLowerCase()] = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? '');
  if (params.nonce === undefined) return null;
  return { realm: params.realm ?? '', nonce: params.nonce, qop: params.qop, algorithm: params.algorithm ?? 'MD5', opaque: params.opaque };
}

/** The Authorization header answering a Digest challenge. */
export function digestHeader(options: {
  readonly challenge: DigestChallenge;
  readonly username: string;
  readonly password: string;
  readonly method: string;
  /** The path and query, as sent. */
  readonly uri: string;
  readonly body?: Uint8Array;
  readonly cnonce?: string;
  readonly nc?: number;
}): string {
  const { challenge, username, password, method, uri } = options;
  const algorithm = challenge.algorithm.toUpperCase();
  const hash = (text: string | Uint8Array) => hexOf((algorithm.startsWith('SHA-256') ? sha256 : md5)(typeof text === 'string' ? utf8Encode(text) : text));
  const qops = (challenge.qop ?? '').split(',').map((q) => q.trim().toLowerCase());
  const qop = qops.includes('auth') ? 'auth' : qops.includes('auth-int') ? 'auth-int' : '';
  const cnonce = options.cnonce ?? hexOf(crypto.getRandomValues(new Uint8Array(8)));
  const nc = (options.nc ?? 1).toString(16).padStart(8, '0');
  let ha1 = hash(`${username}:${challenge.realm}:${password}`);
  if (algorithm.endsWith('-SESS')) ha1 = hash(`${ha1}:${challenge.nonce}:${cnonce}`);
  const ha2 = qop === 'auth-int' ? hash(`${method}:${uri}:${hash(options.body ?? new Uint8Array(0))}`) : hash(`${method}:${uri}`);
  const response = qop ? hash(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : hash(`${ha1}:${challenge.nonce}:${ha2}`);
  const quote = (text: string) => `"${text.replace(/(["\\])/g, '\\$1')}"`;
  const parts = [`username=${quote(username)}`, `realm=${quote(challenge.realm)}`, `nonce=${quote(challenge.nonce)}`, `uri=${quote(uri)}`, `algorithm=${challenge.algorithm}`];
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce=${quote(cnonce)}`);
  parts.push(`response=${quote(response)}`);
  if (challenge.opaque !== undefined) parts.push(`opaque=${quote(challenge.opaque)}`);
  return `Digest ${parts.join(', ')}`;
}

/* ------------------------------------------------------------ AWS Signature 4 -- */

/** RFC 3986 encoding, as AWS asks for it. */
const awsEncode = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The headers that sign a request with AWS Signature Version 4: X-Amz-Date, the
 * Authorization header, and X-Amz-Security-Token and X-Amz-Content-Sha256 when they apply.
 */
export function awsV4Headers(options: {
  readonly method: string;
  readonly url: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: Uint8Array;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly sessionToken?: string;
  readonly region: string;
  readonly service: string;
  readonly now?: Date;
}): [string, string][] {
  const url = new URL(options.url);
  const amzDate = (options.now ?? new Date())
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8);
  const payloadHash = hexOf(sha256(options.body));
  const added: [string, string][] = [['X-Amz-Date', amzDate]];
  if (options.sessionToken) added.push(['X-Amz-Security-Token', options.sessionToken]);
  if (options.service === 's3') added.push(['X-Amz-Content-Sha256', payloadHash]);
  const all = new Map<string, string[]>();
  const put = (name: string, value: string) => {
    const key = name.toLowerCase();
    all.set(key, [...(all.get(key) ?? []), value.trim().replace(/\s+/g, ' ')]);
  };
  put('host', url.host);
  for (const [name, value] of [...options.headers, ...added]) if (name.toLowerCase() !== 'host' && name.toLowerCase() !== 'authorization') put(name, value);
  const names = [...all.keys()].sort();
  const canonicalHeaders = names.map((name) => `${name}:${(all.get(name) ?? []).join(',')}\n`).join('');
  const signedHeaders = names.join(';');
  const segments = url.pathname.split('/').map((segment) => {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      // keep as written
    }
    const once = awsEncode(decoded);
    return options.service === 's3' ? once : awsEncode(once);
  });
  const canonicalUri = segments.join('/') || '/';
  const query = [...url.searchParams.entries()].map(([k, v]) => [awsEncode(k), awsEncode(v)] as const).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  const canonicalQuery = query.map(([k, v]) => `${k}=${v}`).join('&');
  const canonicalRequest = [options.method.toUpperCase(), canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${date}/${options.region}/${options.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, hexOf(sha256(utf8Encode(canonicalRequest)))].join('\n');
  const sign = (key: Uint8Array, text: string) => hmac(sha256, key, utf8Encode(text));
  const signingKey = sign(sign(sign(sign(utf8Encode(`AWS4${options.secretKey}`), date), options.region), options.service), 'aws4_request');
  const signature = hexOf(sign(signingKey, stringToSign));
  added.push(['Authorization', `AWS4-HMAC-SHA256 Credential=${options.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`]);
  return added;
}

/* ------------------------------------------------------------------ OAuth 2.0 -- */

/** A PKCE verifier and its S256 challenge (RFC 7636). */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = toBase64(crypto.getRandomValues(new Uint8Array(32)), { urlSafe: true, pad: false });
  return { verifier, challenge: toBase64(sha256(utf8Encode(verifier)), { urlSafe: true, pad: false }) };
}

/** The sign-in page's address for the authorization-code grant. */
export function authorizationUrl(options: { authUrl: string; clientId: string; redirectUri: string; scope?: string; state: string; challenge?: string; audience?: string }): string {
  const url = new URL(options.authUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', options.clientId);
  if (options.redirectUri) url.searchParams.set('redirect_uri', options.redirectUri);
  if (options.scope) url.searchParams.set('scope', options.scope);
  if (options.audience) url.searchParams.set('audience', options.audience);
  url.searchParams.set('state', options.state);
  if (options.challenge) {
    url.searchParams.set('code_challenge', options.challenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url.href;
}

/** The code in what the sign-in page sent back: the whole address it went to, or just the code. */
export function codeFrom(pasted: string): { code: string; state?: string; error?: string } {
  const text = pasted.trim();
  if (!/[?#&]/.test(text) && !text.includes('=')) return { code: text };
  const query = new URLSearchParams(text.replace(/^[^?#]*[?#]/, '').replace('#', '&'));
  return { code: query.get('code') ?? '', state: query.get('state') ?? undefined, error: query.get('error_description') ?? query.get('error') ?? undefined };
}

export interface TokenAnswer {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly tokenType?: string;
  readonly expiresAt?: number;
  readonly scope?: string;
}

/** Reads a token endpoint's answer (JSON, or a form for older servers such as GitHub's). */
export function parseTokenAnswer(text: string, now = Date.now()): TokenAnswer {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = Object.fromEntries(new URLSearchParams(text));
  }
  if (typeof data.error === 'string') throw new Error(`The token server said: ${typeof data.error_description === 'string' ? data.error_description : data.error}`);
  const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
  if (!accessToken) throw new Error('The token server answered without an access token.');
  const seconds = Number(data.expires_in);
  return {
    accessToken,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    tokenType: typeof data.token_type === 'string' ? data.token_type : undefined,
    expiresAt: Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : undefined,
    scope: typeof data.scope === 'string' ? data.scope : undefined,
  };
}
