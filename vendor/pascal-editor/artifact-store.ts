/**
 * Geometry artifacts (an authored object's script, a scan) kept in IndexedDB for this
 * computer, in place of the standalone app's /api/artifacts store.
 */
import { type ArtifactStore, configureArtifactStore, getArtifactStore } from '@pascal-app/core';
import { entries, get, set } from 'idb-keyval';
import { useEffect } from 'react';
import { artifacts } from './local-api';

const urls = new Map<string, string>();

function remember(sha256: string, blob: Blob): void {
  const old = urls.get(sha256);
  if (old) URL.revokeObjectURL(old);
  urls.set(sha256, URL.createObjectURL(blob));
}

/** Makes every stored artifact loadable by URL; called once before the app renders. */
export async function loadArtifacts(): Promise<void> {
  for (const [sha256, blob] of await entries<string, Blob>(artifacts)) remember(sha256, blob);
}

const localArtifactStore: ArtifactStore = {
  url: (sha256) => urls.get(sha256) ?? null,
  put: async (sha256, bytes, mimeType) => {
    const blob = new Blob([bytes instanceof Uint8Array ? bytes.slice() : bytes], { type: mimeType });
    await set(sha256, blob, artifacts);
    remember(sha256, blob);
    return sha256;
  },
  text: async (sha256) => {
    const blob = await get<Blob>(sha256, artifacts);
    return blob ? blob.text() : null;
  },
};

export function useLocalArtifactStore(): void {
  if (getArtifactStore() !== localArtifactStore) configureArtifactStore(localArtifactStore);
  useEffect(() => {
    configureArtifactStore(localArtifactStore);
    return () => {
      if (getArtifactStore() === localArtifactStore) configureArtifactStore(null);
    };
  }, []);
}
