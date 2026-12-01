/**
 * Durable documents for the workspace tools (notebooks, boards, decks…):
 * one IndexedDB store keyed by name, with an in-memory fallback when
 * IndexedDB is unavailable (for example in a private window).
 */
import { useEffect, useRef, useState } from 'preact/hooks';

const DB = 'benchtop-documents';
const memory = new Map<string, unknown>();
let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('docs')) request.result.createObjectStore('docs');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return opening;
}

export async function loadDocument<T>(key: string): Promise<T | undefined> {
  const db = await open();
  if (!db) return memory.get(key) as T | undefined;
  return new Promise<T | undefined>((resolve) => {
    const request = db.transaction('docs', 'readonly').objectStore('docs').get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => resolve(memory.get(key) as T | undefined);
  });
}

export async function saveDocument<T>(key: string, value: T): Promise<void> {
  memory.set(key, value);
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction('docs', 'readwrite');
    tx.objectStore('docs').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

/**
 * A document that loads once and saves itself a moment after each change.
 * `ready` is false until the stored copy (if any) has been read.
 */
export function useDocument<T>(key: string, initial: () => T, validate: (stored: unknown) => T | null = (v) => v as T): [T, (next: T | ((previous: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  const latest = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void loadDocument<unknown>(key).then((stored) => {
      if (!live) return;
      const valid = stored === undefined ? null : validate(stored);
      if (valid !== null) {
        latest.current = valid;
        setValue(valid);
      }
      setReady(true);
    });
    return () => {
      live = false;
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
        void saveDocument(key, latest.current);
      }
    };
  }, [key]);
  const update = (next: T | ((previous: T) => T)): void => {
    latest.current = typeof next === 'function' ? (next as (previous: T) => T)(latest.current) : next;
    setValue(latest.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void saveDocument(key, latest.current);
    }, 300);
  };
  return [value, update, ready];
}

export const uid = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
