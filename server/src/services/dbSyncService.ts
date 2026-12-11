import crypto from 'node:crypto';
import { PrismaClient, type UserRole } from '@prisma/client';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import {
  SYNCED_TABLE_NAMES,
  initRemotePostgresSchema,
  type SyncedTableName,
} from '../lib/prisma.js';

export type SyncDeviceRole = 'PRIMARY' | 'SECONDARY';
export type SyncScheduleMode = 'manual' | 'interval' | 'daily';
export type SyncDirection = 'PUSH' | 'PULL';
export type SyncStatus = 'IDLE' | 'RUNNING' | 'SUCCESS' | 'ERROR';

export interface SyncTableStateView {
  tableName: SyncedTableName;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastPushCount: number;
  lastPullCount: number;
}

export interface SafeSyncConfigResponse {
  isSqliteMode: boolean;
  enabled: boolean;
  deviceRole: SyncDeviceRole;
  hasRemoteUrl: boolean;
  remoteUrlMasked: string;
  scheduleMode: SyncScheduleMode;
  intervalMinutes: number;
  dailyTime: string;
  autoPullOnStartup: boolean;
  lastSyncAt: string | null;
  lastSyncDirection: SyncDirection | null;
  lastSyncStatus: SyncStatus;
  lastSyncSummary: SyncRunResult | null;
  lastSyncError: string | null;
  isRunning: boolean;
  tables: SyncTableStateView[];
}

export interface UpdateSyncConfigInput {
  enabled?: boolean;
  deviceRole?: SyncDeviceRole;
  remoteUrl?: string;
  clearRemoteUrl?: boolean;
  scheduleMode?: SyncScheduleMode;
  intervalMinutes?: number;
  dailyTime?: string;
  autoPullOnStartup?: boolean;
}

export interface SyncTableSummary {
  tableName: SyncedTableName;
  upserted: number;
  deleted: number;
}

export interface SyncRunResult {
  direction: SyncDirection;
  startedAt: string;
  finishedAt: string;
  totalUpserted: number;
  totalDeleted: number;
  tables: SyncTableSummary[];
}

export interface SyncTestResult {
  ok: boolean;
  latencyMs: number;
  schemaReady: boolean;
  error?: string;
}

export interface RemoteClientHandle {
  client: PrismaClient;
  disconnect: () => Promise<void>;
  ensureSchema: () => Promise<void>;
}

export interface DbSyncServiceOptions {
  localRawPrisma: PrismaClient;
  encryptionKey: string;
  isSqliteMode: boolean;
  createRemoteClient?: (remoteUrl: string) => RemoteClientHandle;
  batchSize?: number;
}

export class SyncInProgressError extends Error {
  constructor(message = 'Sinkronisasi sedang berjalan. Tunggu hingga selesai.') {
    super(message);
    this.name = 'SyncInProgressError';
  }
}

export class SyncConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncConfigurationError';
  }
}

interface RawConfigRow {
  id: string;
  enabled: boolean | number;
  device_role: string;
  remote_url_encrypted: string;
  schedule_mode: string;
  interval_minutes: number;
  daily_time: string;
  auto_pull_on_startup: boolean | number;
  last_sync_at: string | Date | null;
  last_sync_direction: string | null;
  last_sync_status: string;
  last_sync_summary: string | null;
  last_sync_error: string | null;
}

interface RawStateRow {
  table_name: string;
  last_push_at: string | Date | null;
  last_pull_at: string | Date | null;
  last_push_count: number;
  last_pull_count: number;
}

const WATERMARK_OVERLAP_MS = 5_000;
const DEFAULT_BATCH_SIZE = 500;

export function maskPostgresUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^(postgres(?:ql)?:\/\/)([^/?#]+)@(.+)$/i);
  if (!match) {
    return trimmed;
  }
  const scheme = match[1] ?? '';
  const userInfo = match[2] ?? '';
  const rest = match[3] ?? '';
  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) {
    return `${scheme}${userInfo}@${rest}`;
  }
  const user = userInfo.slice(0, colonIdx);
  return `${scheme}${user}:***@${rest}`;
}

export function sanitizeSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgresql://***')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const meaningful =
    cleaned.find((line) =>
      /can't reach database server|authentication failed|password authentication|does not exist|timeout|econnrefused|enotfound|ssl|tls|unique constraint|foreign key/i.test(
        line
      )
    ) ||
    cleaned[cleaned.length - 1] ||
    'Gagal menjalankan sinkronisasi database.';

  return meaningful.slice(0, 280);
}

function toIsoOrNull(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toDateOrNull(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function defaultCreateRemoteClient(remoteUrl: string): RemoteClientHandle {
  const client = new PrismaClient({
    datasources: { db: { url: remoteUrl } },
  });
  return {
    client,
    disconnect: () => client.$disconnect(),
    ensureSchema: () => initRemotePostgresSchema(client),
  };
}

function normalizeRole(role: string): UserRole {
  return role === 'ADMIN' ? 'ADMIN' : 'USER';
}

export class DbSyncService {
  private readonly localRaw: PrismaClient;
  private readonly encryptionKey: string;
  private readonly isSqliteMode: boolean;
  private readonly createRemoteClient: (remoteUrl: string) => RemoteClientHandle;
  private readonly batchSize: number;
  private running = false;

  constructor(options: DbSyncServiceOptions) {
    this.localRaw = options.localRawPrisma;
    this.encryptionKey = options.encryptionKey;
    this.isSqliteMode = options.isSqliteMode;
    this.createRemoteClient = options.createRemoteClient ?? defaultCreateRemoteClient;
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public isSqlite(): boolean {
    return this.isSqliteMode;
  }

  private async ensureConfigRow(): Promise<RawConfigRow> {
    await this.localRaw.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "db_sync_configs" ("id", "updated_at") VALUES ('default', CURRENT_TIMESTAMP);`
    );
    const rows = (await this.localRaw.$queryRawUnsafe(
      `SELECT * FROM "db_sync_configs" WHERE "id" = 'default' LIMIT 1;`
    )) as RawConfigRow[];
    const row = rows[0];
    if (!row) {
      throw new Error('Gagal menginisialisasi baris konfigurasi sinkronisasi.');
    }
    return row;
  }

  private async readSyncStates(): Promise<Map<SyncedTableName, RawStateRow>> {
    const rows = (await this.localRaw.$queryRawUnsafe(
      `SELECT "table_name", "last_push_at", "last_pull_at", "last_push_count", "last_pull_count" FROM "sync_states";`
    )) as RawStateRow[];
    const map = new Map<SyncedTableName, RawStateRow>();
    for (const row of rows) {
      map.set(row.table_name as SyncedTableName, row);
    }
    return map;
  }

  private decryptRemoteUrl(encrypted: string): string {
    if (!encrypted) return '';
    try {
      return decryptSecret(encrypted, this.encryptionKey);
    } catch {
      return '';
    }
  }

  public async getConfig(): Promise<SafeSyncConfigResponse> {
    if (!this.isSqliteMode) {
      return {
        isSqliteMode: false,
        enabled: false,
        deviceRole: 'PRIMARY',
        hasRemoteUrl: false,
        remoteUrlMasked: '',
        scheduleMode: 'manual',
        intervalMinutes: 30,
        dailyTime: '17:30',
        autoPullOnStartup: false,
        lastSyncAt: null,
        lastSyncDirection: null,
        lastSyncStatus: 'IDLE',
        lastSyncSummary: null,
        lastSyncError: null,
        isRunning: false,
        tables: SYNCED_TABLE_NAMES.map((tableName) => ({
          tableName,
          lastPushAt: null,
          lastPullAt: null,
          lastPushCount: 0,
          lastPullCount: 0,
        })),
      };
    }

    const row = await this.ensureConfigRow();
    const statesMap = await this.readSyncStates();
    const decryptedUrl = this.decryptRemoteUrl(row.remote_url_encrypted || '');

    let parsedSummary: SyncRunResult | null = null;
    if (row.last_sync_summary) {
      try {
        parsedSummary = JSON.parse(row.last_sync_summary) as SyncRunResult;
      } catch {
        parsedSummary = null;
      }
    }

    return {
      isSqliteMode: true,
      enabled: Boolean(row.enabled),
      deviceRole: row.device_role === 'SECONDARY' ? 'SECONDARY' : 'PRIMARY',
      hasRemoteUrl: Boolean(row.remote_url_encrypted),
      remoteUrlMasked: decryptedUrl ? maskPostgresUrl(decryptedUrl) : row.remote_url_encrypted ? 'postgresql://***' : '',
      scheduleMode:
        row.schedule_mode === 'manual' || row.schedule_mode === 'daily'
          ? row.schedule_mode
          : 'interval',
      intervalMinutes: Number(row.interval_minutes) || 30,
      dailyTime: row.daily_time || '17:30',
      autoPullOnStartup: Boolean(row.auto_pull_on_startup),
      lastSyncAt: toIsoOrNull(row.last_sync_at),
      lastSyncDirection:
        row.last_sync_direction === 'PUSH' || row.last_sync_direction === 'PULL'
          ? row.last_sync_direction
          : null,
      lastSyncStatus: this.running
        ? 'RUNNING'
        : ((row.last_sync_status as SyncStatus) || 'IDLE'),
      lastSyncSummary: parsedSummary,
      lastSyncError: row.last_sync_error ?? null,
      isRunning: this.running,
      tables: SYNCED_TABLE_NAMES.map((tableName) => {
        const st = statesMap.get(tableName);
        return {
          tableName,
          lastPushAt: toIsoOrNull(st?.last_push_at),
          lastPullAt: toIsoOrNull(st?.last_pull_at),
          lastPushCount: Number(st?.last_push_count ?? 0),
          lastPullCount: Number(st?.last_pull_count ?? 0),
        };
      }),
    };
  }

  public async updateConfig(input: UpdateSyncConfigInput): Promise<SafeSyncConfigResponse> {
    if (!this.isSqliteMode) {
      throw new SyncConfigurationError(
        'Sinkronisasi hanya tersedia saat aplikasi berjalan menggunakan SQLite lokal.'
      );
    }

    const current = await this.ensureConfigRow();
    const enabled = input.enabled !== undefined ? input.enabled : Boolean(current.enabled);
    const deviceRole = input.deviceRole ?? (current.device_role === 'SECONDARY' ? 'SECONDARY' : 'PRIMARY');
    const scheduleMode =
      input.scheduleMode ??
      (current.schedule_mode === 'manual' || current.schedule_mode === 'daily'
        ? current.schedule_mode
        : 'interval');
    const intervalMinutes = input.intervalMinutes ?? (Number(current.interval_minutes) || 30);
    const dailyTime = input.dailyTime ?? (current.daily_time || '17:30');
    const autoPullOnStartup =
      input.autoPullOnStartup !== undefined
        ? input.autoPullOnStartup
        : Boolean(current.auto_pull_on_startup);

    let remoteUrlEncrypted = current.remote_url_encrypted || '';
    if (input.clearRemoteUrl) {
      remoteUrlEncrypted = '';
    } else if (typeof input.remoteUrl === 'string' && input.remoteUrl.trim().length > 0) {
      const trimmed = input.remoteUrl.trim();
      if (!trimmed.startsWith('postgresql://') && !trimmed.startsWith('postgres://')) {
        throw new SyncConfigurationError(
          'URL PostgreSQL tidak valid (harus diawali postgresql:// atau postgres://).'
        );
      }
      remoteUrlEncrypted = encryptSecret(trimmed, this.encryptionKey);
    }

    await this.localRaw.$executeRawUnsafe(
      `UPDATE "db_sync_configs"
       SET "enabled" = ?,
           "device_role" = ?,
           "remote_url_encrypted" = ?,
           "schedule_mode" = ?,
           "interval_minutes" = ?,
           "daily_time" = ?,
           "auto_pull_on_startup" = ?,
           "updated_at" = CURRENT_TIMESTAMP
       WHERE "id" = 'default';`,
      enabled ? 1 : 0,
      deviceRole,
      remoteUrlEncrypted,
      scheduleMode,
      intervalMinutes,
      dailyTime,
      autoPullOnStartup ? 1 : 0
    );

    return this.getConfig();
  }

  private async resolveRemoteUrl(overrideUrl?: string): Promise<string> {
    if (overrideUrl && overrideUrl.trim()) {
      const trimmed = overrideUrl.trim();
      if (!trimmed.startsWith('postgresql://') && !trimmed.startsWith('postgres://')) {
        throw new SyncConfigurationError(
          'URL PostgreSQL tidak valid (harus diawali postgresql:// atau postgres://).'
        );
      }
      return trimmed;
    }

    const row = await this.ensureConfigRow();
    const decrypted = this.decryptRemoteUrl(row.remote_url_encrypted || '');
    if (!decrypted) {
      throw new SyncConfigurationError(
        'URL PostgreSQL belum dikonfigurasi. Simpan URL PostgreSQL terlebih dahulu.'
      );
    }
    return decrypted;
  }

  public async testConnection(overrideUrl?: string): Promise<SyncTestResult> {
    if (!this.isSqliteMode) {
      throw new SyncConfigurationError(
        'Sinkronisasi hanya tersedia saat aplikasi berjalan menggunakan SQLite lokal.'
      );
    }

    const remoteUrl = await this.resolveRemoteUrl(overrideUrl);
    const start = Date.now();
    const handle = this.createRemoteClient(remoteUrl);

    try {
      await handle.client.$queryRawUnsafe('SELECT 1');
      let schemaReady = false;
      try {
        await handle.ensureSchema();
        await handle.client.user.count();
        schemaReady = true;
      } catch {
        schemaReady = false;
      }
      return {
        ok: true,
        latencyMs: Date.now() - start,
        schemaReady,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        schemaReady: false,
        error: sanitizeSyncError(err),
      };
    } finally {
      await handle.disconnect().catch(() => undefined);
    }
  }

  public async runSync(direction: SyncDirection): Promise<SyncRunResult> {
    if (!this.isSqliteMode) {
      throw new SyncConfigurationError(
        'Sinkronisasi hanya tersedia saat aplikasi berjalan menggunakan SQLite lokal.'
      );
    }
    if (this.running) {
      throw new SyncInProgressError();
    }

    this.running = true;
    let handle: RemoteClientHandle | null = null;
    try {
      const remoteUrl = await this.resolveRemoteUrl();
      const startedAt = new Date();

      await this.localRaw.$executeRawUnsafe(
        `UPDATE "db_sync_configs"
         SET "last_sync_status" = 'RUNNING',
             "last_sync_direction" = ?,
             "last_sync_error" = NULL,
             "updated_at" = CURRENT_TIMESTAMP
         WHERE "id" = 'default';`,
        direction
      );

      handle = this.createRemoteClient(remoteUrl);
      await handle.ensureSchema();

      const source = direction === 'PUSH' ? this.localRaw : handle.client;
      const target = direction === 'PUSH' ? handle.client : this.localRaw;
      const statesMap = await this.readSyncStates();

      const summaries = new Map<SyncedTableName, SyncTableSummary>();
      for (const tableName of SYNCED_TABLE_NAMES) {
        summaries.set(tableName, { tableName, upserted: 0, deleted: 0 });
      }

      const getWatermark = (tableName: SyncedTableName): Date | null => {
        const st = statesMap.get(tableName);
        const rawDate = direction === 'PUSH' ? st?.last_push_at : st?.last_pull_at;
        const d = toDateOrNull(rawDate);
        return d ? new Date(d.getTime() - WATERMARK_OVERLAP_MS) : null;
      };

      // 1. Upsert all 15 tables in Parent -> Child order
      const upsertCounts = await this.syncAllTablesUpsert(source, target, getWatermark);
      for (const [tableName, count] of upsertCounts.entries()) {
        const entry = summaries.get(tableName);
        if (entry) entry.upserted = count;
      }

      // 2. Sync & apply tombstones in Child -> Parent order
      const tombstoneWatermark = this.computeGlobalWatermark(statesMap, direction);
      const deleteCounts = await this.syncTombstones(source, target, tombstoneWatermark);
      for (const [tableName, count] of deleteCounts.entries()) {
        const entry = summaries.get(tableName);
        if (entry) entry.deleted = count;
      }

      const finishedAt = new Date();
      const tables = SYNCED_TABLE_NAMES.map((name) => summaries.get(name)!);
      const totalUpserted = tables.reduce((acc, t) => acc + t.upserted, 0);
      const totalDeleted = tables.reduce((acc, t) => acc + t.deleted, 0);

      const result: SyncRunResult = {
        direction,
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        totalUpserted,
        totalDeleted,
        tables,
      };

      // Persist per-table sync_states
      for (const tableSummary of tables) {
        if (direction === 'PUSH') {
          await this.localRaw.$executeRawUnsafe(
            `INSERT INTO "sync_states" ("table_name", "last_push_at", "last_push_count", "updated_at")
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT("table_name") DO UPDATE SET
               "last_push_at" = excluded."last_push_at",
               "last_push_count" = excluded."last_push_count",
               "updated_at" = CURRENT_TIMESTAMP;`,
            tableSummary.tableName,
            finishedAt.toISOString(),
            tableSummary.upserted
          );
        } else {
          await this.localRaw.$executeRawUnsafe(
            `INSERT INTO "sync_states" ("table_name", "last_pull_at", "last_pull_count", "updated_at")
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT("table_name") DO UPDATE SET
               "last_pull_at" = excluded."last_pull_at",
               "last_pull_count" = excluded."last_pull_count",
               "updated_at" = CURRENT_TIMESTAMP;`,
            tableSummary.tableName,
            finishedAt.toISOString(),
            tableSummary.upserted
          );
        }
      }

      await this.localRaw.$executeRawUnsafe(
        `UPDATE "db_sync_configs"
         SET "last_sync_at" = ?,
             "last_sync_direction" = ?,
             "last_sync_status" = 'SUCCESS',
             "last_sync_summary" = ?,
             "last_sync_error" = NULL,
             "updated_at" = CURRENT_TIMESTAMP
         WHERE "id" = 'default';`,
        finishedAt.toISOString(),
        direction,
        JSON.stringify(result)
      );

      return result;
    } catch (err: unknown) {
      if (err instanceof SyncConfigurationError) {
        throw err;
      }
      const safeMsg = sanitizeSyncError(err);
      await this.localRaw.$executeRawUnsafe(
        `UPDATE "db_sync_configs"
         SET "last_sync_status" = 'ERROR',
             "last_sync_error" = ?,
             "updated_at" = CURRENT_TIMESTAMP
         WHERE "id" = 'default';`,
        safeMsg
      );
      throw new Error(safeMsg);
    } finally {
      this.running = false;
      if (handle) {
        await handle.disconnect().catch(() => undefined);
      }
    }
  }

  private computeGlobalWatermark(
    statesMap: Map<SyncedTableName, RawStateRow>,
    direction: SyncDirection
  ): Date | null {
    let minTime: number | null = null;
    for (const st of statesMap.values()) {
      const d = toDateOrNull(direction === 'PUSH' ? st.last_push_at : st.last_pull_at);
      if (d) {
        const t = d.getTime();
        if (minTime === null || t < minTime) {
          minTime = t;
        }
      }
    }
    return minTime !== null ? new Date(minTime - WATERMARK_OVERLAP_MS) : null;
  }

  private async syncAllTablesUpsert(
    source: PrismaClient,
    target: PrismaClient,
    getWatermark: (table: SyncedTableName) => Date | null
  ): Promise<Map<SyncedTableName, number>> {
    const counts = new Map<SyncedTableName, number>();

    // 1. users (LWW + natural key username/email reconciliation)
    const users = await source.user.findMany();
    let userCount = 0;
    for (const chunk of chunkArray(users, this.batchSize)) {
      for (const row of chunk) {
        const existingById = await target.user.findUnique({ where: { id: row.id } });
        if (existingById) {
          if (row.updatedAt.getTime() >= existingById.updatedAt.getTime()) {
            await target.user.update({
              where: { id: row.id },
              data: {
                username: row.username,
                email: row.email,
                name: row.name,
                passwordHash: row.passwordHash,
                role: normalizeRole(row.role),
                isActive: row.isActive,
                updatedAt: row.updatedAt,
              },
            });
            userCount++;
          }
          continue;
        }
        // Reconcile natural unique keys (username / email) if local seed created a different ID
        const conflict = await target.user.findFirst({
          where: { OR: [{ username: row.username }, { email: row.email }] },
        });
        if (conflict) {
          if (row.updatedAt.getTime() < conflict.updatedAt.getTime()) {
            continue;
          }
          await target.user.delete({ where: { id: conflict.id } });
        }
        await target.user.create({
          data: {
            id: row.id,
            username: row.username,
            email: row.email,
            name: row.name,
            passwordHash: row.passwordHash,
            role: normalizeRole(row.role),
            isActive: row.isActive,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        userCount++;
      }
    }
    counts.set('users', userCount);

    // 2. gowa_servers (LWW)
    const gowaServers = await source.gowaServer.findMany();
    let gowaCount = 0;
    for (const chunk of chunkArray(gowaServers, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.gowaServer.findUnique({ where: { id: row.id } });
        if (existing && row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
        await target.gowaServer.upsert({
          where: { id: row.id },
          update: {
            name: row.name,
            baseUrl: row.baseUrl,
            usernameEncrypted: row.usernameEncrypted,
            passwordEncrypted: row.passwordEncrypted,
            isActive: row.isActive,
            updatedAt: row.updatedAt,
          },
          create: {
            id: row.id,
            name: row.name,
            baseUrl: row.baseUrl,
            usernameEncrypted: row.usernameEncrypted,
            passwordEncrypted: row.passwordEncrypted,
            isActive: row.isActive,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        gowaCount++;
      }
    }
    counts.set('gowa_servers', gowaCount);

    // 3. devices (LWW + natural key gowaDeviceId reconciliation)
    const devices = await source.device.findMany();
    let deviceCount = 0;
    for (const chunk of chunkArray(devices, this.batchSize)) {
      for (const row of chunk) {
        const existingById = await target.device.findUnique({ where: { id: row.id } });
        if (existingById) {
          if (row.updatedAt.getTime() >= existingById.updatedAt.getTime()) {
            await target.device.update({
              where: { id: row.id },
              data: {
                gowaDeviceId: row.gowaDeviceId,
                label: row.label,
                phoneJid: row.phoneJid,
                updatedAt: row.updatedAt,
              },
            });
            deviceCount++;
          }
          continue;
        }
        const conflict = await target.device.findUnique({
          where: { gowaDeviceId: row.gowaDeviceId },
        });
        if (conflict) {
          if (row.updatedAt.getTime() < conflict.updatedAt.getTime()) continue;
          await target.device.delete({ where: { id: conflict.id } });
        }
        await target.device.create({
          data: {
            id: row.id,
            gowaDeviceId: row.gowaDeviceId,
            label: row.label,
            phoneJid: row.phoneJid,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        deviceCount++;
      }
    }
    counts.set('devices', deviceCount);

    // 4. user_device_access
    const accesses = await source.userDeviceAccess.findMany();
    let accessCount = 0;
    for (const chunk of chunkArray(accesses, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.userDeviceAccess.findUnique({ where: { id: row.id } });
        if (!existing) {
          const conflict = await target.userDeviceAccess.findUnique({
            where: { userId_deviceId: { userId: row.userId, deviceId: row.deviceId } },
          });
          if (conflict) {
            await target.userDeviceAccess.delete({ where: { id: conflict.id } });
          }
        }
        await target.userDeviceAccess.upsert({
          where: { id: row.id },
          update: { userId: row.userId, deviceId: row.deviceId, canSend: row.canSend },
          create: {
            id: row.id,
            userId: row.userId,
            deviceId: row.deviceId,
            canSend: row.canSend,
            createdAt: row.createdAt,
          },
        });
        accessCount++;
      }
    }
    counts.set('user_device_access', accessCount);

    // 5. contact_labels
    const labels = await source.contactLabel.findMany();
    let labelCount = 0;
    for (const chunk of chunkArray(labels, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.contactLabel.findUnique({ where: { id: row.id } });
        if (!existing) {
          const conflict = await target.contactLabel.findUnique({
            where: { deviceId_name: { deviceId: row.deviceId, name: row.name } },
          });
          if (conflict) {
            await target.contactLabel.delete({ where: { id: conflict.id } });
          }
        }
        await target.contactLabel.upsert({
          where: { id: row.id },
          update: { deviceId: row.deviceId, name: row.name, color: row.color },
          create: {
            id: row.id,
            deviceId: row.deviceId,
            name: row.name,
            color: row.color,
            createdAt: row.createdAt,
          },
        });
        labelCount++;
      }
    }
    counts.set('contact_labels', labelCount);

    // 6. saved_contacts (incremental via updatedAt + LWW)
    const contactsWm = getWatermark('saved_contacts');
    const contacts = await source.savedContact.findMany({
      where: contactsWm ? { updatedAt: { gte: contactsWm } } : undefined,
    });
    let contactCount = 0;
    for (const chunk of chunkArray(contacts, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.savedContact.findUnique({ where: { id: row.id } });
        if (existing) {
          if (row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
          await target.savedContact.update({
            where: { id: row.id },
            data: {
              deviceId: row.deviceId,
              jid: row.jid,
              name: row.name,
              sapaan: row.sapaan,
              namaBc: row.namaBc,
              notes: row.notes,
              updatedAt: row.updatedAt,
            },
          });
          contactCount++;
          continue;
        }
        const conflict = await target.savedContact.findUnique({
          where: { deviceId_jid: { deviceId: row.deviceId, jid: row.jid } },
        });
        if (conflict) {
          if (row.updatedAt.getTime() < conflict.updatedAt.getTime()) continue;
          await target.savedContact.delete({ where: { id: conflict.id } });
        }
        await target.savedContact.create({
          data: {
            id: row.id,
            deviceId: row.deviceId,
            jid: row.jid,
            name: row.name,
            sapaan: row.sapaan,
            namaBc: row.namaBc,
            notes: row.notes,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        contactCount++;
      }
    }
    counts.set('saved_contacts', contactCount);

    // 7. saved_contact_labels
    const contactLabels = await source.savedContactLabel.findMany();
    let clCount = 0;
    for (const chunk of chunkArray(contactLabels, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.savedContactLabel.findUnique({ where: { id: row.id } });
        if (!existing) {
          const conflict = await target.savedContactLabel.findUnique({
            where: { contactId_labelId: { contactId: row.contactId, labelId: row.labelId } },
          });
          if (conflict) {
            await target.savedContactLabel.delete({ where: { id: conflict.id } });
          }
        }
        await target.savedContactLabel.upsert({
          where: { id: row.id },
          update: { contactId: row.contactId, labelId: row.labelId },
          create: {
            id: row.id,
            contactId: row.contactId,
            labelId: row.labelId,
            createdAt: row.createdAt,
          },
        });
        clCount++;
      }
    }
    counts.set('saved_contact_labels', clCount);

    // 8. chat_templates (LWW)
    const templates = await source.chatTemplate.findMany();
    let tplCount = 0;
    for (const chunk of chunkArray(templates, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.chatTemplate.findUnique({ where: { id: row.id } });
        if (existing && row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
        await target.chatTemplate.upsert({
          where: { id: row.id },
          update: {
            deviceId: row.deviceId,
            createdByUserId: row.createdByUserId,
            title: row.title,
            category: row.category,
            content: row.content,
            updatedAt: row.updatedAt,
          },
          create: {
            id: row.id,
            deviceId: row.deviceId,
            createdByUserId: row.createdByUserId,
            title: row.title,
            category: row.category,
            content: row.content,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        tplCount++;
      }
    }
    counts.set('chat_templates', tplCount);

    // 9. chat_preferences (incremental via updatedAt + LWW)
    const prefsWm = getWatermark('chat_preferences');
    const prefs = await source.chatPreference.findMany({
      where: prefsWm ? { updatedAt: { gte: prefsWm } } : undefined,
    });
    let prefCount = 0;
    for (const chunk of chunkArray(prefs, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.chatPreference.findUnique({ where: { id: row.id } });
        if (existing) {
          if (row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
          await target.chatPreference.update({
            where: { id: row.id },
            data: {
              isPinned: row.isPinned,
              pinnedAt: row.pinnedAt,
              isArchived: row.isArchived,
              markedUnread: row.markedUnread,
              lastReadAt: row.lastReadAt,
              updatedAt: row.updatedAt,
            },
          });
          prefCount++;
          continue;
        }
        const conflict = await target.chatPreference.findUnique({
          where: {
            userId_deviceId_chatJid: {
              userId: row.userId,
              deviceId: row.deviceId,
              chatJid: row.chatJid,
            },
          },
        });
        if (conflict) {
          if (row.updatedAt.getTime() < conflict.updatedAt.getTime()) continue;
          await target.chatPreference.delete({ where: { id: conflict.id } });
        }
        await target.chatPreference.create({
          data: {
            id: row.id,
            userId: row.userId,
            deviceId: row.deviceId,
            chatJid: row.chatJid,
            isPinned: row.isPinned,
            pinnedAt: row.pinnedAt,
            isArchived: row.isArchived,
            markedUnread: row.markedUnread,
            lastReadAt: row.lastReadAt,
            updatedAt: row.updatedAt,
          },
        });
        prefCount++;
      }
    }
    counts.set('chat_preferences', prefCount);

    // 10. pinned_messages
    const pinned = await source.pinnedMessage.findMany();
    let pinnedCount = 0;
    for (const chunk of chunkArray(pinned, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.pinnedMessage.findUnique({ where: { id: row.id } });
        if (!existing) {
          const conflict = await target.pinnedMessage.findUnique({
            where: {
              deviceId_chatJid_messageId: {
                deviceId: row.deviceId,
                chatJid: row.chatJid,
                messageId: row.messageId,
              },
            },
          });
          if (conflict) {
            await target.pinnedMessage.delete({ where: { id: conflict.id } });
          }
        }
        await target.pinnedMessage.upsert({
          where: { id: row.id },
          update: {
            senderJid: row.senderJid,
            senderName: row.senderName,
            content: row.content,
            mediaType: row.mediaType,
            filename: row.filename,
            messageTime: row.messageTime,
            note: row.note,
            pinnedByUserId: row.pinnedByUserId,
            pinnedAt: row.pinnedAt,
          },
          create: {
            id: row.id,
            deviceId: row.deviceId,
            chatJid: row.chatJid,
            messageId: row.messageId,
            senderJid: row.senderJid,
            senderName: row.senderName,
            content: row.content,
            mediaType: row.mediaType,
            filename: row.filename,
            messageTime: row.messageTime,
            note: row.note,
            pinnedByUserId: row.pinnedByUserId,
            pinnedAt: row.pinnedAt,
          },
        });
        pinnedCount++;
      }
    }
    counts.set('pinned_messages', pinnedCount);

    // 11. broadcast_campaigns (incremental via updatedAt + LWW)
    const campWm = getWatermark('broadcast_campaigns');
    const campaigns = await source.broadcastCampaign.findMany({
      where: campWm ? { updatedAt: { gte: campWm } } : undefined,
    });
    const touchedCampaignIds: string[] = [];
    let campCount = 0;
    for (const chunk of chunkArray(campaigns, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.broadcastCampaign.findUnique({ where: { id: row.id } });
        if (existing && row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
        await target.broadcastCampaign.upsert({
          where: { id: row.id },
          update: {
            name: row.name,
            message: row.message,
            status: row.status,
            minDelaySec: row.minDelaySec,
            maxDelaySec: row.maxDelaySec,
            batchSize: row.batchSize,
            batchSizeMax: row.batchSizeMax,
            batchPauseSec: row.batchPauseSec,
            batchPauseMaxSec: row.batchPauseMaxSec,
            useInvisibleChars: row.useInvisibleChars,
            useSpintax: row.useSpintax,
            appendUniqueSuffix: row.appendUniqueSuffix,
            appendOptOutFooter: row.appendOptOutFooter,
            validateNumber: row.validateNumber,
            simulateTyping: row.simulateTyping,
            dailyLimit: row.dailyLimit,
            enforceQuietHours: row.enforceQuietHours,
            activeStartHour: row.activeStartHour,
            activeEndHour: row.activeEndHour,
            cooldownHours: row.cooldownHours,
            shuffleRecipients: row.shuffleRecipients,
            totalCount: row.totalCount,
            sentCount: row.sentCount,
            failedCount: row.failedCount,
            skippedCount: row.skippedCount,
            updatedAt: row.updatedAt,
            completedAt: row.completedAt,
          },
          create: {
            id: row.id,
            deviceId: row.deviceId,
            createdByUserId: row.createdByUserId,
            name: row.name,
            message: row.message,
            status: row.status,
            minDelaySec: row.minDelaySec,
            maxDelaySec: row.maxDelaySec,
            batchSize: row.batchSize,
            batchSizeMax: row.batchSizeMax,
            batchPauseSec: row.batchPauseSec,
            batchPauseMaxSec: row.batchPauseMaxSec,
            useInvisibleChars: row.useInvisibleChars,
            useSpintax: row.useSpintax,
            appendUniqueSuffix: row.appendUniqueSuffix,
            appendOptOutFooter: row.appendOptOutFooter,
            validateNumber: row.validateNumber,
            simulateTyping: row.simulateTyping,
            dailyLimit: row.dailyLimit,
            enforceQuietHours: row.enforceQuietHours,
            activeStartHour: row.activeStartHour,
            activeEndHour: row.activeEndHour,
            cooldownHours: row.cooldownHours,
            shuffleRecipients: row.shuffleRecipients,
            totalCount: row.totalCount,
            sentCount: row.sentCount,
            failedCount: row.failedCount,
            skippedCount: row.skippedCount,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            completedAt: row.completedAt,
          },
        });
        touchedCampaignIds.push(row.id);
        campCount++;
      }
    }
    counts.set('broadcast_campaigns', campCount);

    // 12. broadcast_recipients (for touched campaigns, or full on first sync)
    const recipWm = getWatermark('broadcast_recipients');
    const recipients =
      !recipWm
        ? await source.broadcastRecipient.findMany()
        : touchedCampaignIds.length > 0
          ? await source.broadcastRecipient.findMany({
              where: { campaignId: { in: touchedCampaignIds } },
            })
          : [];
    let recipCount = 0;
    for (const chunk of chunkArray(recipients, this.batchSize)) {
      for (const row of chunk) {
        await target.broadcastRecipient.upsert({
          where: { id: row.id },
          update: {
            jid: row.jid,
            name: row.name,
            sapaan: row.sapaan,
            status: row.status,
            renderedMessage: row.renderedMessage,
            errorMessage: row.errorMessage,
            sentAt: row.sentAt,
          },
          create: {
            id: row.id,
            campaignId: row.campaignId,
            jid: row.jid,
            name: row.name,
            sapaan: row.sapaan,
            status: row.status,
            renderedMessage: row.renderedMessage,
            errorMessage: row.errorMessage,
            sentAt: row.sentAt,
          },
        });
        recipCount++;
      }
    }
    counts.set('broadcast_recipients', recipCount);

    // 13. broadcast_blacklists
    const blacklists = await source.broadcastBlacklist.findMany();
    let blCount = 0;
    for (const chunk of chunkArray(blacklists, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.broadcastBlacklist.findUnique({ where: { id: row.id } });
        if (!existing) {
          const conflict = await target.broadcastBlacklist.findUnique({
            where: { deviceId_jid: { deviceId: row.deviceId, jid: row.jid } },
          });
          if (conflict) {
            await target.broadcastBlacklist.delete({ where: { id: conflict.id } });
          }
        }
        await target.broadcastBlacklist.upsert({
          where: { id: row.id },
          update: { reason: row.reason },
          create: {
            id: row.id,
            deviceId: row.deviceId,
            jid: row.jid,
            reason: row.reason,
            createdAt: row.createdAt,
          },
        });
        blCount++;
      }
    }
    counts.set('broadcast_blacklists', blCount);

    // 14. message_logs (incremental via createdAt, append-only)
    const msgWm = getWatermark('message_logs');
    const logs = await source.messageLog.findMany({
      where: msgWm ? { createdAt: { gte: msgWm } } : undefined,
    });
    let msgCount = 0;
    for (const chunk of chunkArray(logs, this.batchSize)) {
      for (const row of chunk) {
        await target.messageLog.upsert({
          where: { id: row.id },
          update: {
            gowaMessageId: row.gowaMessageId,
            messageType: row.messageType,
          },
          create: {
            id: row.id,
            userId: row.userId,
            deviceId: row.deviceId,
            chatJid: row.chatJid,
            gowaMessageId: row.gowaMessageId,
            messageType: row.messageType,
            createdAt: row.createdAt,
          },
        });
        msgCount++;
      }
    }
    counts.set('message_logs', msgCount);

    // 15. ai_cli_configs (LWW)
    const aiConfigs = await source.aiCliConfig.findMany();
    let aiCount = 0;
    for (const chunk of chunkArray(aiConfigs, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.aiCliConfig.findUnique({ where: { id: row.id } });
        if (existing && row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
        await target.aiCliConfig.upsert({
          where: { id: row.id },
          update: {
            name: row.name,
            preset: row.preset,
            connectionType: row.connectionType,
            command: row.command,
            argsJson: row.argsJson,
            systemPrompt: row.systemPrompt,
            useKnowledgeBase: row.useKnowledgeBase,
            knowledgeBase: row.knowledgeBase,
            sshHost: row.sshHost,
            sshPort: row.sshPort,
            sshUsername: row.sshUsername,
            sshAuthType: row.sshAuthType,
            sshSecretEncrypted: row.sshSecretEncrypted,
            sshPassphraseEncrypted: row.sshPassphraseEncrypted,
            timeoutSec: row.timeoutSec,
            isActive: row.isActive,
            updatedAt: row.updatedAt,
          },
          create: {
            id: row.id,
            name: row.name,
            preset: row.preset,
            connectionType: row.connectionType,
            command: row.command,
            argsJson: row.argsJson,
            systemPrompt: row.systemPrompt,
            useKnowledgeBase: row.useKnowledgeBase,
            knowledgeBase: row.knowledgeBase,
            sshHost: row.sshHost,
            sshPort: row.sshPort,
            sshUsername: row.sshUsername,
            sshAuthType: row.sshAuthType,
            sshSecretEncrypted: row.sshSecretEncrypted,
            sshPassphraseEncrypted: row.sshPassphraseEncrypted,
            timeoutSec: row.timeoutSec,
            isActive: row.isActive,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        aiCount++;
      }
    }
    counts.set('ai_cli_configs', aiCount);

    // 16. fundraising_programs (incremental via updatedAt + LWW)
    const fpWm = getWatermark('fundraising_programs');
    const programs = await source.fundraisingProgram.findMany({
      where: fpWm ? { updatedAt: { gte: fpWm } } : undefined,
    });
    let fpCount = 0;
    for (const chunk of chunkArray(programs, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.fundraisingProgram.findUnique({ where: { id: row.id } });
        if (existing && row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
        await target.fundraisingProgram.upsert({
          where: { id: row.id },
          update: {
            name: row.name,
            category: row.category,
            description: row.description,
            targetAmount: row.targetAmount,
            startDate: row.startDate,
            endDate: row.endDate,
            status: row.status,
            createdByUserId: row.createdByUserId,
            updatedAt: row.updatedAt,
          },
          create: {
            id: row.id,
            name: row.name,
            category: row.category,
            description: row.description,
            targetAmount: row.targetAmount,
            startDate: row.startDate,
            endDate: row.endDate,
            status: row.status,
            createdByUserId: row.createdByUserId,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        fpCount++;
      }
    }
    counts.set('fundraising_programs', fpCount);

    // 17. donation_records (incremental via updatedAt + LWW)
    const drWm = getWatermark('donation_records');
    const donations = await source.donationRecord.findMany({
      where: drWm ? { updatedAt: { gte: drWm } } : undefined,
    });
    let drCount = 0;
    for (const chunk of chunkArray(donations, this.batchSize)) {
      for (const row of chunk) {
        const existing = await target.donationRecord.findUnique({ where: { id: row.id } });
        if (existing && row.updatedAt.getTime() < existing.updatedAt.getTime()) continue;
        await target.donationRecord.upsert({
          where: { id: row.id },
          update: {
            programId: row.programId,
            canonicalPhone: row.canonicalPhone,
            donorName: row.donorName,
            donorSapaan: row.donorSapaan,
            sourceDeviceId: row.sourceDeviceId,
            amount: row.amount,
            donationDate: row.donationDate,
            paymentMethod: row.paymentMethod,
            status: row.status,
            receiptNo: row.receiptNo,
            notes: row.notes,
            createdByUserId: row.createdByUserId,
            updatedAt: row.updatedAt,
          },
          create: {
            id: row.id,
            programId: row.programId,
            canonicalPhone: row.canonicalPhone,
            donorName: row.donorName,
            donorSapaan: row.donorSapaan,
            sourceDeviceId: row.sourceDeviceId,
            amount: row.amount,
            donationDate: row.donationDate,
            paymentMethod: row.paymentMethod,
            status: row.status,
            receiptNo: row.receiptNo,
            notes: row.notes,
            createdByUserId: row.createdByUserId,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
        drCount++;
      }
    }
    counts.set('donation_records', drCount);

    return counts;
  }

  private async syncTombstones(
    source: PrismaClient,
    target: PrismaClient,
    watermark: Date | null
  ): Promise<Map<SyncedTableName, number>> {
    const deletedCounts = new Map<SyncedTableName, number>();
    const tombstones = await source.syncTombstone.findMany({
      where: watermark ? { deletedAt: { gte: watermark } } : undefined,
      orderBy: { deletedAt: 'asc' },
    });

    if (tombstones.length === 0) {
      return deletedCounts;
    }

    // Group by tableName
    const byTable = new Map<SyncedTableName, string[]>();
    for (const t of tombstones) {
      const table = t.tableName as SyncedTableName;
      if (!SYNCED_TABLE_NAMES.includes(table)) continue;
      const list = byTable.get(table) ?? [];
      list.push(t.recordId);
      byTable.set(table, list);

      // Replicate tombstone to target so other Secondary PCs also receive the deletion
      await target.syncTombstone.upsert({
        where: { tableName_recordId: { tableName: table, recordId: t.recordId } },
        update: { deletedAt: t.deletedAt },
        create: {
          id: t.id || crypto.randomUUID(),
          tableName: table,
          recordId: t.recordId,
          deletedAt: t.deletedAt,
        },
      });
    }

    // Apply deletes in Child -> Parent order (reverse of SYNCED_TABLE_NAMES)
    const reverseOrder = [...SYNCED_TABLE_NAMES].reverse();
    for (const table of reverseOrder) {
      const ids = byTable.get(table);
      if (!ids || ids.length === 0) continue;

      let totalForTable = 0;
      for (const batch of chunkArray(ids, this.batchSize)) {
        const res = await this.deleteTargetBatch(target, table, batch);
        totalForTable += res;
      }
      deletedCounts.set(table, totalForTable);
    }

    return deletedCounts;
  }

  private async deleteTargetBatch(
    target: PrismaClient,
    table: SyncedTableName,
    ids: string[]
  ): Promise<number> {
    const where = { id: { in: ids } };
    switch (table) {
      case 'donation_records':
        return (await target.donationRecord.deleteMany({ where })).count;
      case 'fundraising_programs':
        return (await target.fundraisingProgram.deleteMany({ where })).count;
      case 'ai_cli_configs':
        return (await target.aiCliConfig.deleteMany({ where })).count;
      case 'message_logs':
        return (await target.messageLog.deleteMany({ where })).count;
      case 'broadcast_blacklists':
        return (await target.broadcastBlacklist.deleteMany({ where })).count;
      case 'broadcast_recipients':
        return (await target.broadcastRecipient.deleteMany({ where })).count;
      case 'broadcast_campaigns':
        return (await target.broadcastCampaign.deleteMany({ where })).count;
      case 'pinned_messages':
        return (await target.pinnedMessage.deleteMany({ where })).count;
      case 'chat_preferences':
        return (await target.chatPreference.deleteMany({ where })).count;
      case 'chat_templates':
        return (await target.chatTemplate.deleteMany({ where })).count;
      case 'saved_contact_labels':
        return (await target.savedContactLabel.deleteMany({ where })).count;
      case 'saved_contacts':
        return (await target.savedContact.deleteMany({ where })).count;
      case 'contact_labels':
        return (await target.contactLabel.deleteMany({ where })).count;
      case 'user_device_access':
        return (await target.userDeviceAccess.deleteMany({ where })).count;
      case 'devices':
        return (await target.device.deleteMany({ where })).count;
      case 'gowa_servers':
        return (await target.gowaServer.deleteMany({ where })).count;
      case 'users':
        return (await target.user.deleteMany({ where })).count;
    }
  }
}
