import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { PrismaClient as SqlitePrismaClient } from 'prisma-sqlite-client';
import { initDatabase, createSqliteClientWithTombstones } from '../lib/prisma.js';
import {
  DbSyncService,
  SyncInProgressError,
  maskPostgresUrl,
  sanitizeSyncError,
} from '../services/dbSyncService.js';

describe('DbSyncService core engine', () => {
  const encryptionKey = 'test-encryption-key-for-db-sync-service-32bytes';
  let tmpDir: string;
  let localDbPath: string;
  let remoteDbPath: string;
  let localRaw: PrismaClient;
  let localTracked: PrismaClient;
  let remoteRaw: PrismaClient;
  let service: DbSyncService;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waku-sync-svc-'));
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

    service = new DbSyncService({
      localRawPrisma: localRaw,
      encryptionKey,
      isSqliteMode: true,
      createRemoteClient: () => ({
        client: remoteRaw,
        disconnect: async () => undefined,
        ensureSchema: async () => undefined,
      }),
    });

    await service.updateConfig({
      enabled: true,
      deviceRole: 'PRIMARY',
      remoteUrl: 'postgresql://syncuser:SuperSecret!123@db.example.com:5432/waku?sslmode=require',
      scheduleMode: 'interval',
      intervalMinutes: 15,
    });
  });

  afterEach(async () => {
    await localRaw.$disconnect();
    await remoteRaw.$disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('masks PostgreSQL URL credentials safely including special characters or no password', () => {
    expect(
      maskPostgresUrl('postgresql://admin:MyP@ss!word@10.0.0.5:5432/wakudb?sslmode=require')
    ).toBe('postgresql://admin:***@10.0.0.5:5432/wakudb?sslmode=require');

    expect(maskPostgresUrl('postgres://readonly@localhost:5432/waku')).toBe(
      'postgres://readonly@localhost:5432/waku'
    );

    expect(maskPostgresUrl('')).toBe('');
    expect(
      sanitizeSyncError(
        new Error('connect failed for postgresql://admin:secret123@10.0.0.5:5432/waku')
      )
    ).not.toContain('secret123');
  });

  it('encrypts remoteUrl in DB and returns only masked URL from getConfig', async () => {
    const cfg = await service.getConfig();
    expect(cfg.hasRemoteUrl).toBe(true);
    expect(cfg.remoteUrlMasked).toContain('***');
    expect(cfg.remoteUrlMasked).not.toContain('SuperSecret!123');

    const rawRow = (await localRaw.$queryRawUnsafe(
      `SELECT remote_url_encrypted FROM db_sync_configs WHERE id = 'default';`
    )) as Array<{ remote_url_encrypted: string }>;
    expect(rawRow[0]?.remote_url_encrypted).toMatch(/^v1:/);
    expect(rawRow[0]?.remote_url_encrypted).not.toContain('SuperSecret!123');
  });

  it('pushes relational data across tables in Parent -> Child order and pulls back cleanly', async () => {
    const user = await localTracked.user.create({
      data: {
        username: 'kantor',
        email: 'kantor@example.com',
        name: 'Admin Kantor',
        passwordHash: 'hash-1',
        role: 'ADMIN',
      },
    });
    const device = await localTracked.device.create({
      data: { gowaDeviceId: 'wa-kantor', label: 'WA Kantor' },
    });
    await localTracked.userDeviceAccess.create({
      data: { userId: user.id, deviceId: device.id, canSend: true },
    });
    const contact = await localTracked.savedContact.create({
      data: {
        deviceId: device.id,
        jid: '62812345@s.whatsapp.net',
        name: 'Pak Budi - Toko',
        sapaan: 'Bapak',
        namaBc: 'Budi',
      },
    });
    const label = await localTracked.contactLabel.create({
      data: { deviceId: device.id, name: 'VIP', color: '#ff0000' },
    });
    await localTracked.savedContactLabel.create({
      data: { contactId: contact.id, labelId: label.id },
    });
    await localTracked.messageLog.create({
      data: {
        userId: user.id,
        deviceId: device.id,
        chatJid: '62812345@s.whatsapp.net',
        gowaMessageId: 'msg-1',
        messageType: 'text',
      },
    });
    const campaign = await localTracked.broadcastCampaign.create({
      data: {
        deviceId: device.id,
        createdByUserId: user.id,
        name: 'Promo Des',
        message: 'Halo!',
        totalCount: 1,
      },
    });
    await localTracked.broadcastRecipient.create({
      data: {
        campaignId: campaign.id,
        jid: '62812345@s.whatsapp.net',
        name: 'Pak Budi',
        status: 'SENT',
      },
    });

    const pushResult = await service.runSync('PUSH');
    expect(pushResult.direction).toBe('PUSH');
    expect(pushResult.totalUpserted).toBeGreaterThanOrEqual(9);

    expect(await remoteRaw.user.count()).toBe(1);
    expect(await remoteRaw.savedContact.count()).toBe(1);
    const pushedContact = await remoteRaw.savedContact.findUnique({ where: { id: contact.id } });
    expect(pushedContact?.sapaan).toBe('Bapak');
    expect(pushedContact?.namaBc).toBe('Budi');
    expect(await remoteRaw.savedContactLabel.count()).toBe(1);
    expect(await remoteRaw.messageLog.count()).toBe(1);
    expect(await remoteRaw.broadcastRecipient.count()).toBe(1);

    // Modify contact on remote with newer updatedAt, then PULL
    await remoteRaw.savedContact.update({
      where: { id: contact.id },
      data: {
        name: 'Pak Budi Updated',
        sapaan: 'Ibu',
        namaBc: 'Budi Santoso',
        updatedAt: new Date(Date.now() + 60_000),
      },
    });

    const pullResult = await service.runSync('PULL');
    expect(pullResult.direction).toBe('PULL');
    const updatedLocal = await localRaw.savedContact.findUnique({ where: { id: contact.id } });
    expect(updatedLocal?.name).toBe('Pak Budi Updated');
    expect(updatedLocal?.sapaan).toBe('Ibu');
    expect(updatedLocal?.namaBc).toBe('Budi Santoso');
  });

  it('enforces Last-Write-Wins so older source rows do not overwrite newer target rows', async () => {
    const older = new Date('2026-01-01T10:00:00.000Z');
    const newer = new Date('2026-01-01T12:00:00.000Z');

    const device = await localTracked.device.create({
      data: { id: 'dev-lww', gowaDeviceId: 'lww-1', label: 'Old Label', updatedAt: older },
    });
    await remoteRaw.device.create({
      data: { id: device.id, gowaDeviceId: 'lww-1', label: 'Newer Remote Label', updatedAt: newer },
    });

    await service.runSync('PUSH');
    const remoteDevice = await remoteRaw.device.findUnique({ where: { id: device.id } });
    expect(remoteDevice?.label).toBe('Newer Remote Label');
  });

  it('syncs tombstones on PUSH and applies remote tombstones on PULL without looping', async () => {
    const device = await localTracked.device.create({
      data: { gowaDeviceId: 'dev-del', label: 'Dev Delete' },
    });
    const contact = await localTracked.savedContact.create({
      data: { deviceId: device.id, jid: '628999@s.whatsapp.net', name: 'To Delete' },
    });

    await service.runSync('PUSH');
    expect(await remoteRaw.savedContact.count()).toBe(1);

    // Delete locally (trackedClient records tombstone)
    await localTracked.savedContact.delete({ where: { id: contact.id } });
    const pushRes = await service.runSync('PUSH');
    expect(pushRes.totalDeleted).toBeGreaterThanOrEqual(1);
    expect(await remoteRaw.savedContact.count()).toBe(0);

    // Now test PULL tombstone: create another contact on both, delete on remote + insert remote tombstone
    const c2 = await localTracked.savedContact.create({
      data: { deviceId: device.id, jid: '628888@s.whatsapp.net', name: 'Remote Deleted' },
    });
    await service.runSync('PUSH');

    await remoteRaw.savedContact.delete({ where: { id: c2.id } });
    await remoteRaw.syncTombstone.create({
      data: { tableName: 'saved_contacts', recordId: c2.id, deletedAt: new Date(Date.now() + 5000) },
    });

    const pullRes = await service.runSync('PULL');
    expect(pullRes.totalDeleted).toBeGreaterThanOrEqual(1);
    expect(await localRaw.savedContact.findUnique({ where: { id: c2.id } })).toBeNull();
  });

  it('handles natural unique key mismatch on PULL (fresh Secondary PC with local seed)', async () => {
    // Local Secondary PC has its own local seed admin with different ID but same username/email
    await localRaw.user.create({
      data: {
        id: 'local-seed-admin',
        username: 'admin',
        email: 'admin@waku.local',
        name: 'Local Seed Admin',
        passwordHash: 'local-hash',
        role: 'ADMIN',
        updatedAt: new Date('2026-01-01T08:00:00.000Z'),
      },
    });
    await localRaw.device.create({
      data: {
        id: 'local-seed-dev',
        gowaDeviceId: 'default',
        label: 'Local Default',
        updatedAt: new Date('2026-01-01T08:00:00.000Z'),
      },
    });

    // Remote Primary PC has canonical IDs with same username/email and gowaDeviceId
    await remoteRaw.user.create({
      data: {
        id: 'primary-admin-id',
        username: 'admin',
        email: 'admin@waku.local',
        name: 'Primary Office Admin',
        passwordHash: 'primary-hash',
        role: 'ADMIN',
        updatedAt: new Date('2026-01-01T10:00:00.000Z'),
      },
    });
    await remoteRaw.device.create({
      data: {
        id: 'primary-dev-id',
        gowaDeviceId: 'default',
        label: 'Office Primary WA',
        updatedAt: new Date('2026-01-01T10:00:00.000Z'),
      },
    });

    await expect(service.runSync('PULL')).resolves.toMatchObject({ direction: 'PULL' });

    const pulledUser = await localRaw.user.findUnique({ where: { username: 'admin' } });
    expect(pulledUser?.name).toBe('Primary Office Admin');
    const pulledDevice = await localRaw.device.findUnique({ where: { gowaDeviceId: 'default' } });
    expect(pulledDevice?.label).toBe('Office Primary WA');
  });

  it('rejects concurrent sync runs with SyncInProgressError', async () => {
    const slowService = new DbSyncService({
      localRawPrisma: localRaw,
      encryptionKey,
      isSqliteMode: true,
      createRemoteClient: () => ({
        client: remoteRaw,
        disconnect: async () => undefined,
        ensureSchema: async () => {
          await new Promise((r) => setTimeout(r, 80));
        },
      }),
    });

    const first = slowService.runSync('PUSH');
    await expect(slowService.runSync('PUSH')).rejects.toBeInstanceOf(SyncInProgressError);
    await first;
  });
});
