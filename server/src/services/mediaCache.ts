import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface MediaCachePayload {
  buffer: Buffer;
  contentType: string;
  filename: string;
}

export interface CachedMediaEntry {
  filePath: string;
  contentType: string;
  filename: string;
  size: number;
  etag: string;
  lastAccessedAt: number;
  createdAt: number;
}

interface StoredMeta {
  contentType: string;
  filename: string;
  size: number;
  etag: string;
  lastAccessedAt: number;
  createdAt: number;
}

export interface MediaDiskCacheOptions {
  cacheDir?: string;
  maxBytes?: number;
  ttlMs?: number;
}

const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function hashCacheKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function defaultCacheDir(): string {
  const fromEnv = process.env.MEDIA_CACHE_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(os.tmpdir(), 'waku-media-cache');
}

export class MediaDiskCache {
  private readonly cacheDir: string;
  private readonly maxBytes: number;
  private readonly ttlMs: number;
  private readonly inFlight = new Map<string, Promise<CachedMediaEntry>>();
  private dirReadyPromise: Promise<void> | null = null;
  private pruneInFlight: Promise<void> | null = null;

  constructor(options: MediaDiskCacheOptions = {}) {
    this.cacheDir = options.cacheDir ?? defaultCacheDir();
    this.maxBytes =
      options.maxBytes ??
      Math.max(
        10 * 1024 * 1024,
        Number(process.env.MEDIA_CACHE_MAX_MB || 1024) * 1024 * 1024
      );
    this.ttlMs =
      options.ttlMs ??
      Math.max(
        60_000,
        Number(process.env.MEDIA_CACHE_TTL_HOURS || 24 * 7) * 60 * 60 * 1000
      );
  }

  private ensureDir(): Promise<void> {
    if (!this.dirReadyPromise) {
      this.dirReadyPromise = fs
        .mkdir(this.cacheDir, { recursive: true })
        .then(() => undefined);
    }
    return this.dirReadyPromise;
  }

  private pathsFor(hash: string): { binPath: string; metaPath: string } {
    return {
      binPath: path.join(this.cacheDir, `${hash}.bin`),
      metaPath: path.join(this.cacheDir, `${hash}.json`),
    };
  }

  private async readExisting(hash: string): Promise<CachedMediaEntry | null> {
    const { binPath, metaPath } = this.pathsFor(hash);
    try {
      const [metaRaw, stat] = await Promise.all([
        fs.readFile(metaPath, 'utf8'),
        fs.stat(binPath),
      ]);
      const meta = JSON.parse(metaRaw) as StoredMeta;
      if (!meta || typeof meta.size !== 'number' || stat.size !== meta.size) {
        return null;
      }

      const now = Date.now();
      if (now - meta.lastAccessedAt > this.ttlMs) {
        await this.removeHash(hash);
        return null;
      }

      // Refresh LRU timestamp asynchronously (throttled to avoid excessive writes)
      if (now - meta.lastAccessedAt > 5) {
        meta.lastAccessedAt = now;
        void this.writeMetaAtomic(metaPath, meta).catch(() => undefined);
      }

      return {
        filePath: binPath,
        contentType: meta.contentType,
        filename: meta.filename,
        size: meta.size,
        etag: meta.etag,
        lastAccessedAt: meta.lastAccessedAt,
        createdAt: meta.createdAt,
      };
    } catch {
      return null;
    }
  }

  private async writeMetaAtomic(metaPath: string, meta: StoredMeta): Promise<void> {
    const tmpPath = `${metaPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(meta), 'utf8');
    await fs.rename(tmpPath, metaPath);
  }

  private async writeEntryAtomic(
    hash: string,
    payload: MediaCachePayload
  ): Promise<CachedMediaEntry> {
    await this.ensureDir();
    const { binPath, metaPath } = this.pathsFor(hash);
    const tmpBin = `${binPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const now = Date.now();
    const etag = `"${crypto.createHash('sha256').update(payload.buffer).digest('hex').slice(0, 24)}"`;
    const meta: StoredMeta = {
      contentType: payload.contentType,
      filename: payload.filename,
      size: payload.buffer.length,
      etag,
      lastAccessedAt: now,
      createdAt: now,
    };

    try {
      await fs.writeFile(tmpBin, payload.buffer);
      await fs.rename(tmpBin, binPath);
      await this.writeMetaAtomic(metaPath, meta);
    } catch (err) {
      await fs.unlink(tmpBin).catch(() => undefined);
      throw err;
    }

    return {
      filePath: binPath,
      ...meta,
    };
  }

  private async removeHash(hash: string): Promise<void> {
    const { binPath, metaPath } = this.pathsFor(hash);
    await Promise.all([
      fs.unlink(binPath).catch(() => undefined),
      fs.unlink(metaPath).catch(() => undefined),
    ]);
  }

  public async getOrLoad(
    key: string,
    loader: () => Promise<MediaCachePayload>
  ): Promise<CachedMediaEntry> {
    await this.ensureDir();
    const hash = hashCacheKey(key);

    const cached = await this.readExisting(hash);
    if (cached) {
      return cached;
    }

    const existingPromise = this.inFlight.get(hash);
    if (existingPromise) {
      return existingPromise;
    }

    const loadPromise = (async (): Promise<CachedMediaEntry> => {
      const payload = await loader();
      const entry = await this.writeEntryAtomic(hash, payload);
      // Trigger background LRU prune so storage stays bounded
      void this.prune().catch(() => undefined);
      return entry;
    })();

    this.inFlight.set(hash, loadPromise);
    try {
      return await loadPromise;
    } finally {
      this.inFlight.delete(hash);
    }
  }

  public async prune(): Promise<void> {
    if (this.pruneInFlight) {
      return this.pruneInFlight;
    }

    this.pruneInFlight = this.runPrune().finally(() => {
      this.pruneInFlight = null;
    });
    return this.pruneInFlight;
  }

  private async runPrune(): Promise<void> {
    await this.ensureDir();
    let files: string[];
    try {
      files = await fs.readdir(this.cacheDir);
    } catch {
      return;
    }

    const now = Date.now();
    const entries: Array<{ hash: string; size: number; lastAccessedAt: number }> = [];

    for (const file of files) {
      if (file.endsWith('.tmp')) {
        // Clean up orphaned temporary files older than 5 minutes
        const full = path.join(this.cacheDir, file);
        const st = await fs.stat(full).catch(() => null);
        if (st && now - st.mtimeMs > 5 * 60 * 1000) {
          await fs.unlink(full).catch(() => undefined);
        }
        continue;
      }
      if (!file.endsWith('.json')) continue;

      const hash = file.slice(0, -5);
      const { binPath, metaPath } = this.pathsFor(hash);
      try {
        const [metaRaw, stat] = await Promise.all([
          fs.readFile(metaPath, 'utf8'),
          fs.stat(binPath),
        ]);
        const meta = JSON.parse(metaRaw) as StoredMeta;
        if (!meta || now - meta.lastAccessedAt > this.ttlMs) {
          await this.removeHash(hash);
          continue;
        }
        entries.push({
          hash,
          size: stat.size,
          lastAccessedAt: meta.lastAccessedAt,
        });
      } catch {
        await this.removeHash(hash);
      }
    }

    let totalBytes = entries.reduce((sum, item) => sum + item.size, 0);
    if (totalBytes <= this.maxBytes) {
      return;
    }

    // Evict least-recently-used entries first until totalBytes <= maxBytes
    entries.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    for (const entry of entries) {
      if (totalBytes <= this.maxBytes) break;
      await this.removeHash(entry.hash);
      totalBytes -= entry.size;
    }
  }
}

export function createDefaultMediaCache(): MediaDiskCache {
  return new MediaDiskCache({
    maxBytes: Number(process.env.MEDIA_CACHE_MAX_MB || 1024) * 1024 * 1024 || DEFAULT_MAX_BYTES,
    ttlMs: Number(process.env.MEDIA_CACHE_TTL_HOURS || 24 * 7) * 60 * 60 * 1000 || DEFAULT_TTL_MS,
  });
}
