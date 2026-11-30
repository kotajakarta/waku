const MEDIA_DB_NAME = 'waku_media_cache_v1';
const MEDIA_DB_VERSION = 1;
const STORE_MEDIA = 'media';

export const MAX_MEDIA_CACHE_BYTES = 250 * 1024 * 1024; // 250 MB hard cap
export const MAX_SINGLE_MEDIA_BYTES = 40 * 1024 * 1024; // 40 MB per file
const MEDIA_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MIN_FREE_QUOTA_BUFFER_BYTES = 50 * 1024 * 1024; // Keep at least 50 MB free headroom

interface StoredMediaRecord {
  key: string; // `${userId}:${deviceId}:${messageId}`
  blob: Blob;
  mimeType: string;
  size: number;
  createdAt: number;
  lastAccessedAt: number;
}

export interface MediaCacheStats {
  count: number;
  totalBytes: number;
  maxBytes: number;
}

let mediaDbPromise: Promise<IDBDatabase | null> | null = null;

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (mediaDbPromise) return mediaDbPromise;

  mediaDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          const store = db.createObjectStore(STORE_MEDIA, { keyPath: 'key' });
          store.createIndex('by_last_accessed', 'lastAccessedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return mediaDbPromise;
}

export function buildMediaCacheKey(
  userId: string,
  deviceId: string,
  messageId: string
): string {
  return `${userId}:${deviceId}:${messageId}`;
}

export async function getCachedMediaBlob(key: string): Promise<Blob | null> {
  const db = await openMediaDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredMediaRecord | undefined;
        if (!rec || !(rec.blob instanceof Blob)) {
          resolve(null);
          return;
        }
        const now = Date.now();
        if (now - rec.lastAccessedAt > MEDIA_CACHE_TTL_MS) {
          try {
            store.delete(key);
          } catch {
            // ignore delete failure
          }
          resolve(null);
          return;
        }
        // Refresh LRU timestamp
        try {
          store.put({ ...rec, lastAccessedAt: now });
        } catch {
          // ignore touch failure
        }
        resolve(rec.blob);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function hasSufficientDeviceQuota(incomingBytes: number): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const { quota, usage } = await navigator.storage.estimate();
      if (typeof quota === 'number' && typeof usage === 'number' && quota > 0) {
        const remaining = quota - usage;
        if (remaining < incomingBytes + MIN_FREE_QUOTA_BUFFER_BYTES) {
          return false;
        }
      }
    }
  } catch {
    // If estimate fails, fall back to our hard cap
  }
  return true;
}

async function pruneMediaCache(db: IDBDatabase, targetMaxBytes: number): Promise<void> {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      const store = tx.objectStore(STORE_MEDIA);
      const index = store.index('by_last_accessed');
      const entries: Array<{ key: string; size: number; lastAccessedAt: number }> = [];
      const now = Date.now();

      const cursorReq = index.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const rec = cursor.value as StoredMediaRecord;
          if (!rec || now - rec.lastAccessedAt > MEDIA_CACHE_TTL_MS) {
            cursor.delete();
          } else {
            entries.push({
              key: rec.key,
              size: rec.size || rec.blob?.size || 0,
              lastAccessedAt: rec.lastAccessedAt,
            });
          }
          cursor.continue();
          return;
        }

        // Cursor finished: entries are already sorted oldest -> newest by index
        let total = entries.reduce((sum, item) => sum + item.size, 0);
        for (const item of entries) {
          if (total <= targetMaxBytes) break;
          store.delete(item.key);
          total -= item.size;
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveCachedMediaBlob(
  key: string,
  blob: Blob,
  mimeType?: string
): Promise<boolean> {
  if (blob.size <= 0 || blob.size > MAX_SINGLE_MEDIA_BYTES) {
    return false;
  }

  const db = await openMediaDb();
  if (!db) return false;

  const quotaOk = await hasSufficientDeviceQuota(blob.size);
  if (!quotaOk) {
    // Try freeing space down to half cap first, then re-check
    await pruneMediaCache(db, Math.floor(MAX_MEDIA_CACHE_BYTES / 2));
    const recheck = await hasSufficientDeviceQuota(blob.size);
    if (!recheck) return false;
  }

  // Ensure space within hard cap before inserting
  await pruneMediaCache(db, Math.max(0, MAX_MEDIA_CACHE_BYTES - blob.size));

  const saved = await new Promise<boolean>((resolve) => {
    try {
      const now = Date.now();
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      const record: StoredMediaRecord = {
        key,
        blob,
        mimeType: mimeType || blob.type || 'application/octet-stream',
        size: blob.size,
        createdAt: now,
        lastAccessedAt: now,
      };
      tx.objectStore(STORE_MEDIA).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (saved) {
    void pruneMediaCache(db, MAX_MEDIA_CACHE_BYTES);
  }
  return saved;
}

export async function getMediaCacheStats(): Promise<MediaCacheStats> {
  const db = await openMediaDb();
  if (!db) {
    return { count: 0, totalBytes: 0, maxBytes: MAX_MEDIA_CACHE_BYTES };
  }

  return new Promise<MediaCacheStats>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      let count = 0;
      let totalBytes = 0;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const rec = cursor.value as StoredMediaRecord;
          count += 1;
          totalBytes += rec?.size || rec?.blob?.size || 0;
          cursor.continue();
        } else {
          resolve({ count, totalBytes, maxBytes: MAX_MEDIA_CACHE_BYTES });
        }
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0, maxBytes: MAX_MEDIA_CACHE_BYTES });
    } catch {
      resolve({ count: 0, totalBytes: 0, maxBytes: MAX_MEDIA_CACHE_BYTES });
    }
  });
}

export async function clearAllMediaCache(): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      tx.objectStore(STORE_MEDIA).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function formatMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
