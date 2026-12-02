/** IndexedDB 持久化：工程文档（含修订）与媒体 Blob。 */
import type { ProjectDoc } from '../core/types';

const DB_NAME = 'subtitle-workbench';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_BLOB = 'blobs';
const PROJECT_KEY = 'current-project';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_BLOB)) db.createObjectStore(STORE_BLOB, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function saveProjectDoc(doc: ProjectDoc): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.put({ key: PROJECT_KEY, doc, savedAt: Date.now() }));
}

export async function loadProjectDoc(): Promise<ProjectDoc | null> {
  const rec = await tx<{ key: string; doc: ProjectDoc } | undefined>(STORE_KV, 'readonly', (s) =>
    s.get(PROJECT_KEY) as IDBRequest<{ key: string; doc: ProjectDoc } | undefined>,
  );
  return rec?.doc ?? null;
}

export async function clearProjectDoc(): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.delete(PROJECT_KEY));
}

export async function saveMediaBlob(key: string, blob: Blob): Promise<void> {
  await tx(STORE_BLOB, 'readwrite', (s) => s.put({ key, blob }));
}

export async function loadMediaBlob(key: string): Promise<Blob | null> {
  const rec = await tx<{ key: string; blob: Blob } | undefined>(STORE_BLOB, 'readonly', (s) =>
    s.get(key) as IDBRequest<{ key: string; blob: Blob } | undefined>,
  );
  return rec?.blob ?? null;
}

export async function deleteMediaBlob(key: string): Promise<void> {
  await tx(STORE_BLOB, 'readwrite', (s) => s.delete(key));
}
