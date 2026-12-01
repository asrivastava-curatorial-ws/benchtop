/**
 * API Client: the workspace it keeps (collections of requests in folders, environments,
 * globals, history and cookies), in a shape close to Postman's so collections move between
 * the two without loss.
 */

export interface Pair {
  readonly key: string;
  readonly value: string;
  readonly enabled: boolean;
  readonly description?: string;
  /** Shown as dots (tokens, passwords). */
  readonly secret?: boolean;
}

export interface FormPart extends Pair {
  readonly type: 'text' | 'file';
  readonly fileName?: string;
  /** The file's bytes, Base64. */
  readonly fileBase64?: string;
  readonly contentType?: string;
}

export type BodyMode = 'none' | 'json' | 'text' | 'xml' | 'urlencoded' | 'formdata' | 'binary' | 'graphql';

export interface Body {
  readonly mode: BodyMode;
  /** JSON, text or XML. */
  readonly text: string;
  /** URL-encoded or multipart form fields. */
  readonly form: readonly FormPart[];
  readonly file?: { readonly name: string; readonly base64: string; readonly type: string };
  readonly graphql: { readonly query: string; readonly variables: string };
}

export type AuthType = 'inherit' | 'none' | 'basic' | 'bearer' | 'apikey' | 'digest' | 'oauth2' | 'awsv4';
export type OAuthGrant = 'client_credentials' | 'password' | 'authorization_code' | 'manual';

export interface Auth {
  readonly type: AuthType;
  readonly username?: string;
  readonly password?: string;
  readonly token?: string;
  /** What comes before the token in the Authorization header (Bearer). */
  readonly prefix?: string;
  /** API key: its name and value, and where it goes. */
  readonly key?: string;
  readonly value?: string;
  readonly in?: 'header' | 'query';
  // OAuth 2.0
  readonly grant?: OAuthGrant;
  readonly authUrl?: string;
  readonly tokenUrl?: string;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly scope?: string;
  readonly audience?: string;
  readonly redirectUri?: string;
  readonly pkce?: boolean;
  /** Send the client's id and secret as Basic auth (header) or in the form (body). */
  readonly clientAuth?: 'header' | 'body';
  readonly accessToken?: string;
  readonly refreshToken?: string;
  /** When the access token runs out (milliseconds since 1970). */
  readonly expiresAt?: number;
  /** PKCE: the verifier kept between opening the sign-in page and exchanging the code. */
  readonly verifier?: string;
  readonly state?: string;
  // AWS Signature Version 4
  readonly accessKey?: string;
  readonly secretKey?: string;
  readonly sessionToken?: string;
  readonly region?: string;
  readonly service?: string;
}

export interface Scripts {
  /** Runs before the request is sent. */
  readonly pre: string;
  /** Runs after the response arrives (tests). */
  readonly test: string;
}

export interface RequestSettings {
  readonly follow: boolean;
  /** Seconds. */
  readonly timeout: number;
  readonly insecure: boolean;
}

export interface RequestItem {
  readonly kind: 'request';
  readonly id: string;
  readonly name: string;
  readonly method: string;
  /** The address as typed, with its enabled query parameters and {{variables}}. */
  readonly url: string;
  /** Query parameters switched off: kept here, left out of the address. */
  readonly paramsOff: readonly Pair[];
  /** Values for :name parts of the path. */
  readonly pathVars: readonly Pair[];
  readonly headers: readonly Pair[];
  readonly body: Body;
  readonly auth: Auth;
  readonly scripts: Scripts;
  readonly description: string;
  readonly settings: RequestSettings;
}

export interface Folder {
  readonly kind: 'folder';
  readonly id: string;
  readonly name: string;
  readonly items: readonly Item[];
  readonly auth: Auth;
  readonly scripts: Scripts;
  readonly description: string;
}

export type Item = RequestItem | Folder;

export interface Collection {
  readonly id: string;
  readonly name: string;
  readonly items: readonly Item[];
  readonly auth: Auth;
  readonly scripts: Scripts;
  readonly variables: readonly Pair[];
  readonly description: string;
  /**
   * Whether its scripts run.  Scripts in an imported collection are JavaScript someone else
   * wrote, which can read your variables and send requests, so they start switched off.
   */
  readonly scriptsAllowed: boolean;
}

export interface Environment {
  readonly id: string;
  readonly name: string;
  readonly variables: readonly Pair[];
}

export interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  /** Milliseconds since 1970; none for a session cookie. */
  readonly expires?: number;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  /** Sent only to the host that set it (no Domain attribute). */
  readonly hostOnly: boolean;
}

export interface HistoryEntry {
  readonly id: string;
  readonly at: number;
  readonly status: number;
  readonly ms: number;
  readonly size: number;
  readonly request: RequestItem;
}

export interface Workspace {
  readonly version: 1;
  readonly collections: readonly Collection[];
  readonly environments: readonly Environment[];
  readonly globals: readonly Pair[];
  readonly activeEnvironment: string | null;
  readonly history: readonly HistoryEntry[];
  readonly cookies: readonly Cookie[];
}

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
/** How many requests the history keeps (the oldest go first). */
export const HISTORY_LIMIT = 200;

let counter = 0;
/** A short id, unique within this workspace. */
export function newId(): string {
  counter = (counter + 1) % 1679616;
  return `${Date.now().toString(36)}${counter.toString(36).padStart(4, '0')}${Math.floor(Math.random() * 1296)
    .toString(36)
    .padStart(2, '0')}`;
}

export const emptyBody = (): Body => ({ mode: 'none', text: '', form: [], graphql: { query: '', variables: '' } });
export const emptyScripts = (): Scripts => ({ pre: '', test: '' });
export const defaultSettings = (): RequestSettings => ({ follow: true, timeout: 30, insecure: false });

export function newRequest(fields: Partial<Omit<RequestItem, 'kind'>> = {}): RequestItem {
  return {
    kind: 'request',
    id: newId(),
    name: 'New request',
    method: 'GET',
    url: '',
    paramsOff: [],
    pathVars: [],
    headers: [],
    body: emptyBody(),
    auth: { type: 'inherit' },
    scripts: emptyScripts(),
    description: '',
    settings: defaultSettings(),
    ...fields,
  };
}

export function newFolder(fields: Partial<Omit<Folder, 'kind'>> = {}): Folder {
  return { kind: 'folder', id: newId(), name: 'New folder', items: [], auth: { type: 'inherit' }, scripts: emptyScripts(), description: '', ...fields };
}

export function newCollection(fields: Partial<Collection> = {}): Collection {
  return { id: newId(), name: 'New collection', items: [], auth: { type: 'none' }, scripts: emptyScripts(), variables: [], description: '', scriptsAllowed: true, ...fields };
}

export const emptyWorkspace = (): Workspace => ({ version: 1, collections: [], environments: [], globals: [], activeEnvironment: null, history: [], cookies: [] });

/* ------------------------------------------------------------------ the tree -- */

export interface Located {
  readonly collection: Collection;
  /** Folders from the collection down to the item's parent. */
  readonly folders: readonly Folder[];
  readonly item: Item;
}

/** Finds an item by id, with the collection and folders above it. */
export function locate(workspace: Workspace, id: string): Located | null {
  for (const collection of workspace.collections) {
    const walk = (items: readonly Item[], folders: readonly Folder[]): Located | null => {
      for (const item of items) {
        if (item.id === id) return { collection, folders, item };
        if (item.kind === 'folder') {
          const found = walk(item.items, [...folders, item]);
          if (found) return found;
        }
      }
      return null;
    };
    const found = walk(collection.items, []);
    if (found) return found;
  }
  return null;
}

/** Every request under some items, in order (depth first), as the runner sends them. */
export function requestsIn(items: readonly Item[]): RequestItem[] {
  return items.flatMap((item) => (item.kind === 'request' ? [item] : requestsIn(item.items)));
}

/** The items with one changed (by id), wherever it is. */
export function mapItems(items: readonly Item[], id: string, change: (item: Item) => Item | null): Item[] {
  const out: Item[] = [];
  for (const item of items) {
    if (item.id === id) {
      const next = change(item);
      if (next) out.push(next);
    } else if (item.kind === 'folder') out.push({ ...item, items: mapItems(item.items, id, change) });
    else out.push(item);
  }
  return out;
}

/** The workspace with one item changed (or removed when `change` returns null). */
export function updateItem(workspace: Workspace, id: string, change: (item: Item) => Item | null): Workspace {
  return { ...workspace, collections: workspace.collections.map((c) => ({ ...c, items: mapItems(c.items, id, change) })) };
}

/** Adds an item into a collection or folder (by id), at the end. */
export function addItem(workspace: Workspace, parentId: string, item: Item): Workspace {
  return {
    ...workspace,
    collections: workspace.collections.map((c) => {
      if (c.id === parentId) return { ...c, items: [...c.items, item] };
      const add = (items: readonly Item[]): Item[] => items.map((i) => (i.kind === 'folder' ? (i.id === parentId ? { ...i, items: [...i.items, item] } : { ...i, items: add(i.items) }) : i));
      return { ...c, items: add(c.items) };
    }),
  };
}

/** A copy of an item with new ids throughout. */
export function cloneItem<T extends Item>(item: T): T {
  if (item.kind === 'request') return { ...item, id: newId() };
  return { ...item, id: newId(), items: item.items.map((child) => cloneItem(child)) } as T;
}

/** The auth that applies to a request: its own, or the nearest folder's or collection's. */
export function effectiveAuth(located: Located): Auth {
  if (located.item.kind === 'request' && located.item.auth.type !== 'inherit') return located.item.auth;
  for (let index = located.folders.length - 1; index >= 0; index--) {
    const folder = located.folders[index] as Folder;
    if (folder.auth.type !== 'inherit') return folder.auth;
  }
  return located.collection.auth.type === 'inherit' ? { type: 'none' } : located.collection.auth;
}

/* ------------------------------------------------------- query string <-> table -- */

/** The query parameters written in an address (variables left as they are). */
export function queryOf(url: string): Pair[] {
  const at = url.indexOf('?');
  if (at < 0) return [];
  const query = url.slice(at + 1).split('#')[0] ?? '';
  if (!query) return [];
  return query.split('&').map((part) => {
    const eq = part.indexOf('=');
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? '' : part.slice(eq + 1);
    return { key: decodeLoose(key), value: decodeLoose(value), enabled: true };
  });
}

/** Decodes %xx where it can, leaving {{variables}} and stray % signs as typed. */
function decodeLoose(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

/** Keeps characters that are safe in a query, and {{variables}}, as typed. */
function encodeLoose(text: string): string {
  return text
    .split(/(\{\{[^{}]*\}\})/)
    .map((piece, index) => (index % 2 === 1 ? piece : encodeURIComponent(piece).replace(/%2C/gi, ',').replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%40/gi, '@').replace(/%24/g, '$')))
    .join('');
}

/** The address with its query rewritten from a table of parameters. */
export function withQuery(url: string, params: readonly Pair[]): string {
  const hash = url.indexOf('#');
  const fragment = hash >= 0 ? url.slice(hash) : '';
  const base = (hash >= 0 ? url.slice(0, hash) : url).split('?')[0] ?? '';
  const query = params
    .filter((p) => p.enabled && p.key !== '')
    .map((p) => (p.value === '' ? encodeLoose(p.key) : `${encodeLoose(p.key)}=${encodeLoose(p.value)}`))
    .join('&');
  return `${base}${query ? `?${query}` : ''}${fragment}`;
}

/** The :name parts of an address's path, in order. */
export function pathVariableNames(url: string): string[] {
  const path = (url.split(/[?#]/)[0] ?? '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
  return [...path.matchAll(/(?:^|\/):([A-Za-z_][\w.-]*)/g)].map((m) => m[1] as string);
}

/** Keeps the table of path variables in step with the address: new names added, gone ones dropped. */
export function syncPathVars(url: string, current: readonly Pair[]): Pair[] {
  return pathVariableNames(url).map((key) => current.find((p) => p.key === key) ?? { key, value: '', enabled: true });
}
