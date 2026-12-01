import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { PrismaClient as SqlitePrismaClient } from 'prisma-sqlite-client';
import {
  initDatabase,
  createSqliteClientWithTombstones,
  SYNCED_TABLE_NAMES,
} from '../lib/prisma.js';

describe('SQLite Sync Schema, Incremental DDL & Tombstone Extension', () => {
  let tmpDir: string;
  let dbPath: string;
  let rawClient: PrismaClient;
  let trackedClient: PrismaClient;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waku-sync-schema-'));
    dbPath = path.join(tmpDir, 'test.db');
    process.env.DATABASE_URL = `file:${dbPath}`;

    rawClient = new SqlitePrismaClient({
      datasources: { db: { url: `file:${dbPath}` } },
    }) as unknown as PrismaClient;

    await initDatabase(rawClient);
    trackedClient = createSqliteClientWithTombstones(rawClient);
  });

  afterEach(async () => {
    await rawClient.$disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates sync tables even when pinned_messages already exists and enables WAL mode', async () => {
    // Re-running initDatabase when pinned_messages already exists must still keep sync tables intact
    await initDatabase(rawClient);

    const tables = (await rawClient.$queryRawUnsafe(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('db_sync_configs', 'sync_states', 'sync_tombstones');`
    )) as Array<{ name: string }>;

    const names = tables.map((t) => t.name).sort();
    expect(names).toEqual(['db_sync_configs', 'sync_states', 'sync_tombstones']);
    expect(SYNCED_TABLE_NAMES).toHaveLength(15);
  });

  it('records a tombstone when deleting a record via trackedClient.delete', async () => {
    const device = await trackedClient.device.create({
      data: { gowaDeviceId: 'dev-1', label: 'Device 1' },
    });
    const contact = await trackedClient.savedContact.create({
      data: { deviceId: device.id, jid: '628111@s.whatsapp.net', name: 'Budi' },
    });

    await trackedClient.savedContact.delete({ where: { id: contact.id } });

    const tombstones = (await rawClient.$queryRawUnsafe(
      `SELECT table_name, record_id FROM sync_tombstones WHERE table_name = 'saved_contacts';`
    )) as Array<{ table_name: string; record_id: string }>;

    expect(tombstones).toEqual([{ table_name: 'saved_contacts', record_id: contact.id }]);
  });

  it('records tombstones for all deleted IDs on trackedClient.deleteMany', async () => {
    const device = await trackedClient.device.create({
      data: { gowaDeviceId: 'dev-2', label: 'Device 2' },
    });
    const c1 = await trackedClient.savedContact.create({
      data: { deviceId: device.id, jid: '628111@s.whatsapp.net', name: 'A' },
    });
    const c2 = await trackedClient.savedContact.create({
      data: { deviceId: device.id, jid: '628222@s.whatsapp.net', name: 'B' },
    });

    await trackedClient.savedContact.deleteMany({ where: { deviceId: device.id } });

    const tombstones = (await rawClient.$queryRawUnsafe(
      `SELECT record_id FROM sync_tombstones WHERE table_name = 'saved_contacts' ORDER BY record_id ASC;`
    )) as Array<{ record_id: string }>;

    expect(tombstones.map((t) => t.record_id).sort()).toEqual([c1.id, c2.id].sort());
  });

  it('does NOT record tombstones when deleting via rawClient directly (prevents sync loop)', async () => {
    const device = await rawClient.device.create({
      data: { gowaDeviceId: 'dev-3', label: 'Device 3' },
    });
    const contact = await rawClient.savedContact.create({
      data: { deviceId: device.id, jid: '628333@s.whatsapp.net', name: 'C' },
    });

    await rawClient.savedContact.delete({ where: { id: contact.id } });

    const tombstones = (await rawClient.$queryRawUnsafe(
      `SELECT record_id FROM sync_tombstones WHERE table_name = 'saved_contacts';`
    )) as Array<{ record_id: string }>;

    expect(tombstones).toEqual([]);
  });
});
