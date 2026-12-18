/**
 * The OpenWeb Directory starter collection: about 79,500 links in 89 categories, kept in the
 * OpenWeb Directory repository and attached to each Benchtop release as a separate download
 * (it is not built into Benchtop).  Here: reading a downloaded copy, and fetching it in the
 * desktop app.
 */
import { gunzipSync } from 'fflate';
import { net } from '../../platform/net';
import { bodyBytes } from '../net/http';

export const STARTER = {
  /** The collection as kept in its repository. */
  url: 'https://raw.githubusercontent.com/asrivastava-curatorial-ws/openweb-directory/main/data/openweb-directory.json',
  repository: 'https://github.com/asrivastava-curatorial-ws/openweb-directory',
  /** The copy attached to each Benchtop release. */
  releaseAsset: 'openweb-directory-starter.json',
  releases: 'https://github.com/asrivastava-curatorial-ws/benchtop/releases/latest',
  links: 79505,
  categories: 89,
} as const;

/** Commands that download the collection, for people who prefer a terminal. */
export const STARTER_COMMANDS = [`curl -L -o openweb-directory.json ${STARTER.url}`, `wget -O openweb-directory.json ${STARTER.url}`] as const;

/** Text of a downloaded file, unpacked when it is gzip-compressed (.json.gz). */
export function decodeDownload(bytes: Uint8Array): string {
  const raw = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  return new TextDecoder('utf-8').decode(raw);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Checks that a text is an OpenWeb Directory collection and counts its links. */
export function checkCollection(text: string): { readonly links: number; readonly categories: number; readonly title: string } {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('The download is not JSON.');
  }
  const d = doc as { format?: unknown; categories?: unknown; title?: unknown };
  if (d.format !== 'openweb-directory' || !Array.isArray(d.categories)) throw new Error('The download is not an OpenWeb Directory collection.');
  let links = 0;
  for (const c of d.categories as { sections?: { links?: unknown[] }[]; links?: unknown[] }[]) {
    for (const s of c.sections ?? []) links += s.links?.length ?? 0;
    links += c.links?.length ?? 0;
  }
  return { links, categories: d.categories.length, title: typeof d.title === 'string' ? d.title : 'OpenWeb Directory' };
}

/** Fetches the starter collection through the desktop app (compressed on the way: about 3 MB). */
export async function downloadStarter(): Promise<{ readonly text: string; readonly sha256: string; readonly bytes: number }> {
  const response = await net().http({ url: STARTER.url, headers: [['accept-encoding', 'gzip']], timeoutMs: 120_000, maxBody: 8 * 1024 * 1024 });
  if (response.status !== 200) throw new Error(`GitHub answered ${response.status} ${response.reason}.`);
  if (response.truncated) throw new Error('The download was cut short. Download the file from the release page instead.');
  const bytes = bodyBytes(response);
  const text = new TextDecoder('utf-8').decode(bytes);
  checkCollection(text);
  return { text, sha256: await sha256Hex(bytes), bytes: bytes.length };
}
