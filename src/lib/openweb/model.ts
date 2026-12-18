/**
 * OpenWeb Directory: shared data types and URL normalisation.
 *
 * Ported from the author's OpenWeb Directory (Rust, src/model.rs), which he
 * offers under MIT inside Benchtop; the standalone app stays GPL-3.0.
 */

export const DEFAULT_CATEGORY = 'Unsorted';
export const DEFAULT_SECTION = 'General';
/** Joins the names of nested folders in a section. */
export const PATH_SEP = ' › ';

/** A link in the library. */
export interface Link {
  readonly id: number;
  readonly url: string;
  /** De-duplication key (see urlKey). */
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly section: string;
  readonly tags: readonly string[];
  readonly broken: boolean;
  /** Unix seconds. */
  readonly addedAt: number;
}

/** A link about to be added (from an import or the "Add link" form). */
export interface NewLink {
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly section: string;
  readonly tags: readonly string[];
  readonly broken: boolean;
}

export const newLink = (fields: Partial<NewLink> = {}): NewLink => ({ url: '', title: '', description: '', category: '', section: '', tags: [], broken: false, ...fields });

const squash = (s: string) => s.split(/\s+/).filter(Boolean).join(' ');

/** Fills an empty category or section with the defaults and trims whitespace everywhere. */
export function tidy(link: NewLink, defaultCategory = DEFAULT_CATEGORY, defaultSection = DEFAULT_SECTION): NewLink {
  const category = squash(link.category);
  const section = squash(link.section);
  return {
    url: link.url.trim(),
    title: squash(link.title),
    description: squash(link.description),
    category: category || defaultCategory,
    section: section || defaultSection,
    tags: link.tags.map(squash).filter(Boolean),
    broken: link.broken,
  };
}

/** Which links an export or a removal applies to: the union of everything listed. */
export interface Scope {
  readonly all?: boolean;
  readonly categories?: readonly string[];
  /** Pairs of [category, section]. */
  readonly sections?: readonly (readonly [string, string])[];
  readonly ids?: readonly number[];
}

export const scopeIsEmpty = (s: Scope): boolean => !s.all && !s.categories?.length && !s.sections?.length && !s.ids?.length;

const TRACKING = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref_src', 'igshid', 'si']);

/** Query parameters that carry credentials, removed so exports never share someone's keys. */
const CREDENTIALS = new Set([
  'access_token',
  'token',
  'api_key',
  'apikey',
  'auth',
  'auth_token',
  'client_secret',
  'secret',
  'signature',
  'sig',
  'password',
  'passwd',
  'casa_token',
  'jwt',
  'session',
  'sessionid',
  'sid',
]);

/** Prefixes of well-known API keys and signed tokens (Mapbox, Google, AWS, GitHub, Slack, Stripe, GitLab). */
const SECRET_PREFIXES = ['sk.eyJ', 'pk.eyJ', 'tk.eyJ', 'AIza', 'AKIA', 'ghp_', 'gho_', 'ghs_', 'ghu_', 'ghr_', 'xoxb-', 'xoxp-', 'sk_live_', 'rk_live_', 'glpat-'];

/** Values shaped like an API key or a JSON web token. */
export function looksSecret(value: string): boolean {
  return SECRET_PREFIXES.some((p) => value.startsWith(p)) || (value.startsWith('eyJ') && value.split('.').length === 3);
}

const SCHEMES = new Set(['http:', 'https:', 'ftp:', 'ftps:', 'gopher:', 'gemini:', 'ipfs:', 'ipns:']);

const encodePairs = (pairs: readonly (readonly [string, string])[]) => new URLSearchParams(pairs as [string, string][]).toString();

/**
 * Parses and normalises a URL: the clean address to keep, and a key for finding duplicates that
 * ignores the scheme, a leading "www.", a trailing slash, the fragment, tracking parameters and
 * the order of query parameters.  Credentials in the query are dropped from both.
 */
export function urlKey(raw: string): { readonly clean: string; readonly key: string } | null {
  const text = raw.trim();
  if (!text || /^(javascript|place|data):/i.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    if (text.includes(' ') || !text.includes('.')) return null;
    try {
      url = new URL(`https://${text}`);
    } catch {
      return null;
    }
  }
  if (!SCHEMES.has(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  if (!host) return null;
  const pairs: [string, string][] = [];
  for (const [k, v] of url.searchParams) {
    const lower = k.toLowerCase();
    if (!TRACKING.has(lower) && !CREDENTIALS.has(lower) && !looksSecret(v)) pairs.push([k, v]);
  }
  url.search = pairs.length ? encodePairs(pairs) : '';
  url.hash = '';
  const clean = url.toString();
  const path = url.pathname.replace(/\/+$/, '').toLowerCase();
  const bare = host.replace(/^(www\.)+/, '');
  let key = url.port ? `${bare}:${url.port}${path}` : `${bare}${path}`;
  if (pairs.length) {
    const sorted = [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    key += `?${encodePairs(sorted).toLowerCase()}`;
  }
  return { clean, key };
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);
