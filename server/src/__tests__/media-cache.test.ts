import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp, type AppDependencies } from '../app.js';
import { MediaDiskCache } from '../services/mediaCache.js';

describe('MediaDiskCache', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waku-media-cache-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('caches media on disk and serves subsequent calls without re-fetching', async () => {
    const cache = new MediaDiskCache({
      cacheDir: tempDir,
      maxBytes: 1024 * 1024,
      ttlMs: 60_000,
    });

    let fetchCount = 0;
    const loader = async () => {
      fetchCount += 1;
      return {
        buffer: Buffer.from('hello-video-bytes'),
        contentType: 'video/mp4',
        filename: 'clip.mp4',
      };
    };

    const first = await cache.getOrLoad('dev-1:msg-1', loader);
    const second = await cache.getOrLoad('dev-1:msg-1', loader);

    expect(fetchCount).toBe(1);
    expect(first.size).toBe(17);
    expect(second.filePath).toBe(first.filePath);
    expect(second.contentType).toBe('video/mp4');
    expect(second.filename).toBe('clip.mp4');
    expect(second.etag).toBeTruthy();

    const onDisk = await fs.readFile(second.filePath);
    expect(onDisk.toString('utf8')).toBe('hello-video-bytes');
  });

  it('deduplicates concurrent in-flight loads for the same key', async () => {
    const cache = new MediaDiskCache({
      cacheDir: tempDir,
      maxBytes: 1024 * 1024,
      ttlMs: 60_000,
    });

    let fetchCount = 0;
    const loader = async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 40));
      return {
        buffer: Buffer.from('concurrent-video-data'),
        contentType: 'video/mp4',
        filename: 'test.mp4',
      };
    };

    const [a, b, c] = await Promise.all([
      cache.getOrLoad('dev-1:msg-concurrent', loader),
      cache.getOrLoad('dev-1:msg-concurrent', loader),
      cache.getOrLoad('dev-1:msg-concurrent', loader),
    ]);

    expect(fetchCount).toBe(1);
    expect(a.filePath).toBe(b.filePath);
    expect(b.filePath).toBe(c.filePath);
  });

  it('evicts least-recently-used entries when maxBytes is exceeded', async () => {
    const cache = new MediaDiskCache({
      cacheDir: tempDir,
      maxBytes: 25,
      ttlMs: 60_000,
    });

    const entryA = await cache.getOrLoad('k-a', async () => ({
      buffer: Buffer.alloc(10, 1),
      contentType: 'video/mp4',
      filename: 'a.mp4',
    }));

    await new Promise((r) => setTimeout(r, 15));

    const entryB = await cache.getOrLoad('k-b', async () => ({
      buffer: Buffer.alloc(10, 2),
      contentType: 'video/mp4',
      filename: 'b.mp4',
    }));

    await new Promise((r) => setTimeout(r, 15));

    // Touch A so B becomes least-recently-used
    await cache.getOrLoad('k-a', async () => {
      throw new Error('should be served from cache');
    });

    await new Promise((r) => setTimeout(r, 15));

    // Adding C (10 bytes) pushes total to 30 > 25, so B should be evicted
    const entryC = await cache.getOrLoad('k-c', async () => ({
      buffer: Buffer.alloc(10, 3),
      contentType: 'video/mp4',
      filename: 'c.mp4',
    }));

    await cache.prune();

    const exists = async (p: string) =>
      fs
        .access(p)
        .then(() => true)
        .catch(() => false);

    expect(await exists(entryA.filePath)).toBe(true);
    expect(await exists(entryB.filePath)).toBe(false);
    expect(await exists(entryC.filePath)).toBe(true);
  });

  it('removes expired entries based on ttlMs', async () => {
    const cache = new MediaDiskCache({
      cacheDir: tempDir,
      maxBytes: 1024 * 1024,
      ttlMs: 30,
    });

    const entry = await cache.getOrLoad('k-expire', async () => ({
      buffer: Buffer.from('short-lived'),
      contentType: 'video/mp4',
      filename: 'exp.mp4',
    }));

    await new Promise((r) => setTimeout(r, 60));
    await cache.prune();

    let reloaded = false;
    await cache.getOrLoad('k-expire', async () => {
      reloaded = true;
      return {
        buffer: Buffer.from('reloaded'),
        contentType: 'video/mp4',
        filename: 'exp.mp4',
      };
    });

    expect(reloaded).toBe(true);
    const data = await fs.readFile(entry.filePath);
    expect(data.toString('utf8')).toBe('reloaded');
  });

  it('serves multiple Range requests from disk cache while calling GOWA only once and enforces auth', async () => {
    const now = new Date();
    const users = [
      {
        id: 'u-admin',
        username: 'admin',
        email: 'admin@test.local',
        name: 'Admin',
        passwordHash: bcrypt.hashSync('Admin123!', 4),
        role: 'ADMIN' as const,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'u-outsider',
        username: 'outsider',
        email: 'outsider@test.local',
        name: 'Outsider',
        passwordHash: bcrypt.hashSync('Outsider123!', 4),
        role: 'USER' as const,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const devices = [
      {
        id: 'd-1',
        gowaDeviceId: 'dev-main',
        label: 'Main',
        phoneJid: '628111111111@s.whatsapp.net',
        createdAt: now,
        updatedAt: now,
      },
    ];

    const prismaMock = {
      user: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          if (Array.isArray(where.OR)) {
            return (
              users.find((u) =>
                (where.OR as Array<Record<string, string>>).some(
                  (c) => (c.username && u.username === c.username) || (c.email && u.email === c.email)
                )
              ) ?? null
            );
          }
          return null;
        },
        findUnique: async ({ where }: { where: { id?: string } }) => {
          const found = users.find((u) => u.id === where.id);
          return found ? { ...found, deviceAccess: [] } : null;
        },
      },
      device: {
        findMany: async () => devices,
        findUnique: async ({ where }: { where: { id?: string; gowaDeviceId?: string } }) =>
          devices.find(
            (d) =>
              (where.id && d.id === where.id) ||
              (where.gowaDeviceId && d.gowaDeviceId === where.gowaDeviceId)
          ) ?? null,
      },
      userDeviceAccess: {
        findUnique: async () => null,
      },
    } as unknown as AppDependencies['prisma'];

    let downloadCalls = 0;
    let fetchCalls = 0;
    const videoPayload = Buffer.from('0000ftypisom-0123456789abcdefghijklmnopqrstuvwxyz');

    const gowaMock = {
      baseUrl: 'http://gowa.internal:3000',
      downloadMessageMedia: async () => {
        downloadCalls += 1;
        return {
          file_url: 'http://gowa.internal:3000/statics/media/sample.mp4',
          filename: 'sample.mp4',
        };
      },
      fetchMedia: async () => {
        fetchCalls += 1;
        return {
          buffer: videoPayload,
          contentType: 'video/mp4',
        };
      },
    } as unknown as AppDependencies['gowa'];

    const mediaCache = new MediaDiskCache({
      cacheDir: tempDir,
      maxBytes: 1024 * 1024,
      ttlMs: 60_000,
    });

    const app = createApp({
      prisma: prismaMock,
      gowa: gowaMock,
      jwtSecret: 'test-jwt-secret-media-cache',
      mediaCache,
    });

    const loginAdmin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: 'Admin123!' });
    const adminToken = loginAdmin.body.token as string;

    const loginOutsider = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'outsider', password: 'Outsider123!' });
    const outsiderToken = loginOutsider.body.token as string;

    const url = '/api/wa/dev-main/messages/msg-vid-1/media?phone=628123456789@s.whatsapp.net';

    // First range request populates disk cache
    const range1 = await request(app)
      .get(url)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Range', 'bytes=0-11');
    expect(range1.status).toBe(206);
    expect(range1.headers['content-range']).toBe(`bytes 0-11/${videoPayload.length}`);
    expect(range1.headers['cache-control']).toBe('private, max-age=86400, immutable');
    expect(range1.headers.etag).toBeTruthy();

    // Second range request must hit disk cache (no extra GOWA calls)
    const range2 = await request(app)
      .get(url)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Range', 'bytes=12-23');
    expect(range2.status).toBe(206);
    expect(range2.headers['content-range']).toBe(`bytes 12-23/${videoPayload.length}`);

    // Conditional ETag request returns 304
    const notModified = await request(app)
      .get(url)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('If-None-Match', range1.headers.etag as string);
    expect(notModified.status).toBe(304);

    expect(downloadCalls).toBe(1);
    expect(fetchCalls).toBe(1);

    // Unauthorized user must still be rejected even when file is cached on disk
    const forbidden = await request(app)
      .get(url)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(forbidden.status).toBe(403);
  });
});
