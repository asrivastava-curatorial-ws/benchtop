/**
 * Pascal's standalone app keeps projects behind a small HTTP API on its own server
 * (/api/scenes, /api/artifacts).  Benchtop has no server for it, so the same requests are
 * answered here, in the page, from IndexedDB: projects stay on this computer.
 */
import { countGraphNodes, isEmptyGraphOverwrite } from '@/lib/empty-graph-guard';
import { createStore, del, entries, get, set } from 'idb-keyval';

export interface SceneMeta {
  id: string;
  name: string;
  projectId: string | null;
  thumbnailUrl: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  ownerId: string | null;
  sizeBytes: number;
  nodeCount: number;
}

interface StoredScene extends SceneMeta {
  graph: unknown;
}

const scenes = createStore('benchtop-pascal-scenes', 'scenes');
const thumbnails = createStore('benchtop-pascal-thumbnails', 'thumbnails');
export const artifacts = createStore('benchtop-pascal-artifacts', 'artifacts');

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** An id like the server's: 21 characters from a URL-safe alphabet. */
export function newId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
  return Array.from(crypto.getRandomValues(new Uint8Array(21)), (n) => alphabet[n & 63]).join('');
}

const thumbnailUrls = new Map<string, string>();

async function thumbnailFor(id: string): Promise<string | null> {
  const known = thumbnailUrls.get(id);
  if (known) return known;
  const blob = await get<Blob>(id, thumbnails);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  thumbnailUrls.set(id, url);
  return url;
}

function metaOf(scene: StoredScene): SceneMeta {
  const { graph: _graph, ...meta } = scene;
  return meta;
}

async function withThumbnail(meta: SceneMeta): Promise<SceneMeta> {
  return { ...meta, thumbnailUrl: meta.thumbnailUrl ?? (await thumbnailFor(meta.id)) };
}

async function store(scene: Omit<StoredScene, 'sizeBytes' | 'nodeCount' | 'updatedAt'>): Promise<SceneMeta> {
  const text = JSON.stringify(scene.graph ?? {});
  const stored: StoredScene = {
    ...scene,
    updatedAt: new Date().toISOString(),
    sizeBytes: new TextEncoder().encode(text).length,
    nodeCount: countGraphNodes(scene.graph as { nodes?: Record<string, unknown> }),
  };
  await set(stored.id, stored, scenes);
  return metaOf(stored);
}

async function readJson(body: () => Promise<ArrayBuffer>): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(new TextDecoder().decode(await body())) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function expected(headers: Headers, body: Record<string, unknown>): number | undefined {
  const match = /^(?:W\/)?"?(\d+)"?$/.exec(headers.get('if-match')?.trim() ?? '');
  if (match) return Number(match[1]);
  return typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined;
}

export async function listScenes(): Promise<SceneMeta[]> {
  const all = (await entries<string, StoredScene>(scenes)).map(([, scene]) => metaOf(scene));
  all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return Promise.all(all.map(withThumbnail));
}

export async function loadScene(id: string): Promise<(SceneMeta & { graph: unknown }) | null> {
  const scene = await get<StoredScene>(id, scenes);
  return scene ? { ...scene, thumbnailUrl: scene.thumbnailUrl ?? (await thumbnailFor(id)) } : null;
}

async function scenesApi(method: string, id: string | undefined, sub: string | undefined, body: () => Promise<ArrayBuffer>, headers: Headers): Promise<Response> {
  if (!id) {
    if (method === 'GET') return reply({ scenes: await listScenes() });
    if (method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
    const input = await readJson(body);
    if (!input || typeof input.name !== 'string') return reply({ error: 'invalid_request' }, 400);
    const now = new Date().toISOString();
    const id = typeof input.id === 'string' && input.id ? input.id : newId();
    const meta = await store({
      id,
      name: input.name,
      projectId: typeof input.projectId === 'string' ? input.projectId : null,
      thumbnailUrl: typeof input.thumbnailUrl === 'string' ? input.thumbnailUrl : null,
      version: 1,
      createdAt: now,
      ownerId: null,
      graph: input.graph ?? { nodes: {}, rootNodeIds: [] },
    });
    return reply(meta, 201, { location: `/project/${meta.id}` });
  }
  const existing = await get<StoredScene>(id, scenes);
  if (sub === 'thumbnail') {
    if (method === 'GET') {
      const blob = await get<Blob>(id, thumbnails);
      return blob ? new Response(blob, { headers: { 'content-type': blob.type || 'image/webp' } }) : reply({ error: 'not_found' }, 404);
    }
    if (!existing) return reply({ error: 'not_found' }, 404);
    const blob = new Blob([await body()], { type: headers.get('content-type') ?? 'image/webp' });
    await set(id, blob, thumbnails);
    const old = thumbnailUrls.get(id);
    if (old) URL.revokeObjectURL(old);
    thumbnailUrls.delete(id);
    return reply({ ok: true, thumbnailUrl: await thumbnailFor(id) });
  }
  if (sub === 'share') return reply({ error: 'not_available', message: "Public links need Pascal's server." }, 501);
  if (sub) return reply({ error: 'not_found' }, 404);
  if (!existing) return reply({ error: 'not_found' }, 404);
  if (method === 'GET') return reply({ ...existing, thumbnailUrl: existing.thumbnailUrl ?? (await thumbnailFor(id)) }, 200, { etag: `"${existing.version}"` });
  if (method === 'DELETE') {
    await del(id, scenes);
    await del(id, thumbnails);
    return new Response(null, { status: 204 });
  }
  const input = await readJson(body);
  if (!input) return reply({ error: 'invalid_request' }, 400);
  const version = expected(headers, input);
  if (version !== undefined && version !== existing.version) return reply({ error: 'version_conflict', currentVersion: existing.version }, 409);
  if (method === 'PATCH') {
    if (typeof input.name !== 'string' || !input.name.trim()) return reply({ error: 'invalid_request' }, 400);
    const meta = await store({ ...existing, name: input.name.trim(), version: existing.version + 1 });
    return reply(meta, 200, { etag: `"${meta.version}"` });
  }
  if (method !== 'PUT') return reply({ error: 'method_not_allowed' }, 405);
  if (!input.force && isEmptyGraphOverwrite(countGraphNodes(input.graph as { nodes?: Record<string, unknown> }), existing.nodeCount)) {
    return reply(
      {
        error: 'empty_graph_rejected',
        details: `Refusing to overwrite ${existing.nodeCount} nodes with an empty graph. Pass "force": true to overwrite intentionally.`,
        currentVersion: existing.version,
        currentNodeCount: existing.nodeCount,
      },
      409,
    );
  }
  const meta = await store({
    ...existing,
    name: typeof input.name === 'string' ? input.name : existing.name,
    thumbnailUrl: input.thumbnailUrl === undefined ? existing.thumbnailUrl : (input.thumbnailUrl as string | null),
    graph: input.graph,
    version: existing.version + 1,
  });
  return reply(meta, 200, { etag: `"${meta.version}"` });
}

async function artifactsApi(method: string, sha: string | undefined, body: () => Promise<ArrayBuffer>, headers: Headers): Promise<Response> {
  if (!sha) return reply({ error: 'not_found' }, 404);
  if (method === 'PUT' || method === 'POST') {
    await set(sha, new Blob([await body()], { type: headers.get('content-type') ?? 'application/octet-stream' }), artifacts);
    return reply({ sha256: sha }, 201);
  }
  const blob = await get<Blob>(sha, artifacts);
  return blob ? new Response(blob, { headers: { 'content-type': blob.type } }) : reply({ error: 'not_found' }, 404);
}

/** The /api path of a request the page makes, or null for anything else. */
function apiPath(url: string): string | null {
  if (url.startsWith('/api/')) return url;
  try {
    const parsed = new URL(url, location.href);
    return parsed.origin === location.origin && parsed.pathname.startsWith('/api/') ? `${parsed.pathname}${parsed.search}` : null;
  } catch {
    return null;
  }
}

/** Old event-stream connections (another session saved first) never fire here: there is one session. */
class LocalEventSource extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;
  readyState = 1;
  readonly withCredentials = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(readonly url: string) {
    super();
  }
  close(): void {
    this.readyState = 2;
  }
}

export function installLocalApi(): void {
  const network = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = apiPath(url);
    if (!path) return network(input, init);
    const request = input instanceof Request ? input : null;
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers ?? request?.headers);
    const body = async (): Promise<ArrayBuffer> => {
      if (init?.body !== undefined && init.body !== null) return new Response(init.body).arrayBuffer();
      return request ? request.clone().arrayBuffer() : new ArrayBuffer(0);
    };
    const [, area, id, sub] = (path.split('?')[0] as string).split('/').filter(Boolean);
    try {
      if (area === 'scenes') return await scenesApi(method, id && decodeURIComponent(id), sub, body, headers);
      if (area === 'artifacts') return await artifactsApi(method, id, body, headers);
      return reply({ error: 'not_found' }, 404);
    } catch (error) {
      return reply({ error: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500);
    }
  };
  (window as unknown as { EventSource: unknown }).EventSource = LocalEventSource;
}
