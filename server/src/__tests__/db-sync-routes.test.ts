import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';
import { PrismaClient as SqlitePrismaClient } from 'prisma-sqlite-client';
import { initDatabase, createSqliteClientWithTombstones } from '../lib/prisma.js';
import { DbSyncService } from '../services/dbSyncService.js';
import { DbSyncScheduler } from '../services/dbSyncScheduler.js';
import { createApp, type AppDependencies } from '../app.js';

describe('Admin Sync Routes & DbSyncScheduler', () => {
  const jwtSecret = 'test-jwt-secret-for-sync-routes-32bytes';
  const encryptionKey = 'test-enc-key-for-sync-routes-32bytes';
  let tmpDir: string;
  let localDbPath: string;
  let remoteDbPath: string;
  let localRaw: PrismaClient;
  let localTracked: PrismaClient;
  let remoteRaw: PrismaClient;
  let syncService: DbSyncService;
  let app: ReturnType<typeof createApp>;
  let adminToken: string;
  let userToken: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waku-sync-routes-'));
    localDbPath = path.join(tmpDir, 'local.db');
    remoteDbPath = path.join(tmpDir, 'remote.db');

    process.env.DATABASE_URL = `file:${localDbPath}`;
    localRaw = new SqlitePrismaClient({
      datasources: { db: { url: `file:${localDbPath}` } },
    }) as unknown as PrismaClient;
    remoteRaw = new SqlitePrismaClient({
      datasources: { db: { url: `file:${remoteDbPath}` } },
    }) as unknown as PrismaClient;

    await initDatabase(localRaw);
    await initDatabase(remoteRaw);
    localTracked = createSqliteClientWithTombstones(localRaw);

    await localRaw.user.create({
      data: {
        id: 'u-admin',
        username: 'admin',
        email: 'admin@test.local',
        name: 'Admin',
        passwordHash: bcrypt.hashSync('Admin123!', 4),
        role: 'ADMIN',
      },
    });
    await localRaw.user.create({
      data: {
        id: 'u-user',
        username: 'agent',
        email: 'agent@test.local',
        name: 'Agent',
        passwordHash: bcrypt.hashSync('Agent123!', 4),
        role: 'USER',
      },
    });

    syncService = new DbSyncService({
      localRawPrisma: localRaw,
      encryptionKey,
      isSqliteMode: true,
      createRemoteClient: () => ({
        client: remoteRaw,
        disconnect: async () => undefined,
        ensureSchema: async () => undefined,
      }),
    });

    app = createApp({
      prisma: localTracked,
      gowa: {} as AppDependencies['gowa'],
      jwtSecret,
      encryptionKey,
      dbSyncService: syncService,
    });

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: 'Admin123!' });
    adminToken = adminLogin.body.token;

    const userLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'agent', password: 'Agent123!' });
    userToken = userLogin.body.token;
  });

  afterEach(async () => {
    await localRaw.$disconnect();
    await remoteRaw.$disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated (401) and non-admin (403) requests to /api/admin/sync/*', async () => {
    await request(app).get('/api/admin/sync/config').expect(401);
    await request(app)
      .get('/api/admin/sync/config')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    await request(app)
      .post('/api/admin/sync/push')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('allows admin to save config, mask URL on GET, test connection, push, and pull', async () => {
    const putRes = await request(app)
      .put('/api/admin/sync/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        enabled: true,
        deviceRole: 'PRIMARY',
        remoteUrl: 'postgresql://pguser:PgPass99@10.0.0.1:5432/waku',
        scheduleMode: 'daily',
        dailyTime: '17:30',
      })
      .expect(200);

    expect(putRes.body.hasRemoteUrl).toBe(true);
    expect(putRes.body.remoteUrlMasked).toBe('postgresql://pguser:***@10.0.0.1:5432/waku');
    expect(putRes.body.dailyTime).toBe('17:30');

    // Invalid dailyTime rejected with 400
    await request(app)
      .put('/api/admin/sync/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ dailyTime: '25:99' })
      .expect(400);

    // Test connection
    const testRes = await request(app)
      .post('/api/admin/sync/test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(200);
    expect(testRes.body.ok).toBe(true);
    expect(testRes.body.schemaReady).toBe(true);

    // Push
    const pushRes = await request(app)
      .post('/api/admin/sync/push')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(pushRes.body.direction).toBe('PUSH');
    expect(await remoteRaw.user.count()).toBe(2);

    // Pull
    const pullRes = await request(app)
      .post('/api/admin/sync/pull')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(pullRes.body.direction).toBe('PULL');
  });

  it('returns 400 when app is not running in SQLite mode', async () => {
    const pgModeService = new DbSyncService({
      localRawPrisma: localRaw,
      encryptionKey,
      isSqliteMode: false,
    });
    const pgApp = createApp({
      prisma: localTracked,
      gowa: {} as AppDependencies['gowa'],
      jwtSecret,
      encryptionKey,
      dbSyncService: pgModeService,
    });

    const getRes = await request(pgApp)
      .get('/api/admin/sync/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getRes.body.isSqliteMode).toBe(false);

    await request(pgApp)
      .post('/api/admin/sync/push')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('DbSyncScheduler triggers PUSH for PRIMARY on interval/daily and never auto-pushes for SECONDARY', async () => {
    const runSpy = vi.spyOn(syncService, 'runSync');

    await syncService.updateConfig({
      enabled: true,
      deviceRole: 'PRIMARY',
      remoteUrl: 'postgresql://pguser:PgPass99@10.0.0.1:5432/waku',
      scheduleMode: 'daily',
      dailyTime: '17:30',
    });

    const scheduler = new DbSyncScheduler(syncService);
    // Before 17:30 -> no push
    await scheduler.tick(new Date(2026, 11, 1, 17, 29, 0));
    expect(runSpy).not.toHaveBeenCalled();

    // At 17:30 -> triggers PUSH once
    await scheduler.tick(new Date(2026, 11, 1, 17, 30, 0));
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(runSpy).toHaveBeenCalledWith('PUSH');

    // Same day 17:30 again -> does not duplicate
    await scheduler.tick(new Date(2026, 11, 1, 17, 30, 30));
    expect(runSpy).toHaveBeenCalledTimes(1);

    // Switch to SECONDARY -> tick never auto-pushes
    runSpy.mockClear();
    await syncService.updateConfig({
      deviceRole: 'SECONDARY',
      scheduleMode: 'interval',
      intervalMinutes: 5,
    });
    await scheduler.tick(new Date(2026, 11, 1, 19, 0, 0));
    expect(runSpy).not.toHaveBeenCalled();
  });
});
