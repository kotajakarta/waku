import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaClient as SqlitePrismaClient } from 'prisma-sqlite-client';

let rawPrismaInstance: PrismaClient | null = null;
let prismaInstance: PrismaClient | null = null;

export const SYNCED_TABLE_NAMES = [
  'users',
  'gowa_servers',
  'devices',
  'user_device_access',
  'contact_labels',
  'saved_contacts',
  'saved_contact_labels',
  'chat_templates',
  'chat_preferences',
  'pinned_messages',
  'broadcast_campaigns',
  'broadcast_recipients',
  'broadcast_blacklists',
  'message_logs',
  'ai_cli_configs',
  'fundraising_programs',
  'donation_records',
] as const;

export type SyncedTableName = (typeof SYNCED_TABLE_NAMES)[number];

const MODEL_TO_TABLE_NAME: Record<string, SyncedTableName> = {
  User: 'users',
  GowaServer: 'gowa_servers',
  Device: 'devices',
  UserDeviceAccess: 'user_device_access',
  ContactLabel: 'contact_labels',
  SavedContact: 'saved_contacts',
  SavedContactLabel: 'saved_contact_labels',
  ChatTemplate: 'chat_templates',
  ChatPreference: 'chat_preferences',
  PinnedMessage: 'pinned_messages',
  BroadcastCampaign: 'broadcast_campaigns',
  BroadcastRecipient: 'broadcast_recipients',
  BroadcastBlacklist: 'broadcast_blacklists',
  MessageLog: 'message_logs',
  AiCliConfig: 'ai_cli_configs',
  FundraisingProgram: 'fundraising_programs',
  DonationRecord: 'donation_records',
};

const MODEL_TO_DELEGATE_PROP: Record<string, string> = {
  User: 'user',
  GowaServer: 'gowaServer',
  Device: 'device',
  UserDeviceAccess: 'userDeviceAccess',
  ContactLabel: 'contactLabel',
  SavedContact: 'savedContact',
  SavedContactLabel: 'savedContactLabel',
  ChatTemplate: 'chatTemplate',
  ChatPreference: 'chatPreference',
  PinnedMessage: 'pinnedMessage',
  BroadcastCampaign: 'broadcastCampaign',
  BroadcastRecipient: 'broadcastRecipient',
  BroadcastBlacklist: 'broadcastBlacklist',
  MessageLog: 'messageLog',
  AiCliConfig: 'aiCliConfig',
  FundraisingProgram: 'fundraisingProgram',
  DonationRecord: 'donationRecord',
};

export function isSqliteDatabaseUrl(url = process.env.DATABASE_URL): boolean {
  return Boolean(url && url.trim().startsWith('file:'));
}

async function recordTombstones(
  rawClient: PrismaClient,
  tableName: SyncedTableName,
  recordIds: string[]
): Promise<void> {
  if (recordIds.length === 0) return;
  const now = new Date();
  for (const recordId of recordIds) {
    if (!recordId) continue;
    try {
      await rawClient.syncTombstone.upsert({
        where: { tableName_recordId: { tableName, recordId } },
        update: { deletedAt: now },
        create: {
          id: crypto.randomUUID(),
          tableName,
          recordId,
          deletedAt: now,
        },
      });
    } catch {
      // Best-effort tombstone recording; never break application delete flow
    }
  }
}

export function createSqliteClientWithTombstones(rawClient: PrismaClient): PrismaClient {
  const extended = rawClient.$extends({
    query: {
      $allModels: {
        async delete({ model, args, query }) {
          const tableName = MODEL_TO_TABLE_NAME[model];
          const result = (await query(args)) as { id?: unknown } | null;
          if (tableName && result && typeof result.id === 'string') {
            await recordTombstones(rawClient, tableName, [result.id]);
          }
          return result;
        },
        async deleteMany({ model, args, query }) {
          const tableName = MODEL_TO_TABLE_NAME[model];
          const delegateProp = MODEL_TO_DELEGATE_PROP[model];
          let idsToDelete: string[] = [];

          if (tableName && delegateProp) {
            const delegate = (rawClient as unknown as Record<string, unknown>)[delegateProp] as
              | { findMany?: (q: { where?: unknown; select: { id: true } }) => Promise<Array<{ id: string }>> }
              | undefined;
            if (delegate?.findMany) {
              try {
                const rows = await delegate.findMany({
                  where: (args as { where?: unknown })?.where,
                  select: { id: true },
                });
                idsToDelete = rows.map((r) => r.id).filter((id): id is string => typeof id === 'string');
              } catch {
                idsToDelete = [];
              }
            }
          }

          const result = await query(args);
          if (tableName && idsToDelete.length > 0) {
            await recordTombstones(rawClient, tableName, idsToDelete);
          }
          return result;
        },
      },
    },
  });

  return extended as unknown as PrismaClient;
}

export function getRawPrisma(): PrismaClient {
  if (!rawPrismaInstance) {
    if (isSqliteDatabaseUrl()) {
      rawPrismaInstance = new SqlitePrismaClient() as unknown as PrismaClient;
    } else {
      rawPrismaInstance = new PrismaClient();
    }
  }
  return rawPrismaInstance;
}

export function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    const raw = getRawPrisma();
    prismaInstance = isSqliteDatabaseUrl() ? createSqliteClientWithTombstones(raw) : raw;
  }
  return prismaInstance;
}

const SQLITE_DDL_STATEMENTS: string[] = [
  `PRAGMA foreign_keys = ON;`,
  `CREATE TABLE IF NOT EXISTS "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "users_username_key" ON "users"("username");`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "users"("email");`,
  `CREATE TABLE IF NOT EXISTS "devices" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "gowa_device_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "phone_jid" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "devices_gowa_device_id_key" ON "devices"("gowa_device_id");`,
  `CREATE TABLE IF NOT EXISTS "user_device_access" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "can_send" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_device_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_device_access_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "user_device_access_user_id_device_id_key" ON "user_device_access"("user_id", "device_id");`,
  `CREATE TABLE IF NOT EXISTS "message_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "chat_jid" TEXT NOT NULL,
    "gowa_message_id" TEXT,
    "message_type" TEXT NOT NULL DEFAULT 'text',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "message_logs_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "message_logs_device_id_chat_jid_idx" ON "message_logs"("device_id", "chat_jid");`,
  `CREATE TABLE IF NOT EXISTS "chat_preferences" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "chat_jid" TEXT NOT NULL,
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "pinned_at" DATETIME,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "marked_unread" BOOLEAN NOT NULL DEFAULT false,
    "last_read_at" DATETIME,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chat_preferences_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "chat_preferences_user_id_device_id_chat_jid_key" ON "chat_preferences"("user_id", "device_id", "chat_jid");`,
  `CREATE INDEX IF NOT EXISTS "chat_preferences_user_id_device_id_idx" ON "chat_preferences"("user_id", "device_id");`,
  `CREATE TABLE IF NOT EXISTS "saved_contacts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sapaan" TEXT,
    "nama_bc" TEXT,
    "notes" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "saved_contacts_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "saved_contacts_device_id_jid_key" ON "saved_contacts"("device_id", "jid");`,
  `CREATE INDEX IF NOT EXISTS "saved_contacts_device_id_idx" ON "saved_contacts"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "contact_labels" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#1d4ed8',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contact_labels_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "contact_labels_device_id_name_key" ON "contact_labels"("device_id", "name");`,
  `CREATE INDEX IF NOT EXISTS "contact_labels_device_id_idx" ON "contact_labels"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "saved_contact_labels" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contact_id" TEXT NOT NULL,
    "label_id" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "saved_contact_labels_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "saved_contacts" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "saved_contact_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "contact_labels" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "saved_contact_labels_contact_id_label_id_key" ON "saved_contact_labels"("contact_id", "label_id");`,
  `CREATE TABLE IF NOT EXISTS "chat_templates" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Umum',
    "content" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_templates_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "chat_templates_device_id_idx" ON "chat_templates"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "broadcast_campaigns" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "min_delay_sec" INTEGER NOT NULL DEFAULT 15,
    "max_delay_sec" INTEGER NOT NULL DEFAULT 40,
    "batch_size" INTEGER NOT NULL DEFAULT 10,
    "batch_size_max" INTEGER NOT NULL DEFAULT 15,
    "batch_pause_sec" INTEGER NOT NULL DEFAULT 300,
    "batch_pause_max_sec" INTEGER NOT NULL DEFAULT 600,
    "use_invisible_chars" BOOLEAN NOT NULL DEFAULT true,
    "use_spintax" BOOLEAN NOT NULL DEFAULT true,
    "append_unique_suffix" BOOLEAN NOT NULL DEFAULT false,
    "append_opt_out_footer" BOOLEAN NOT NULL DEFAULT true,
    "validate_number" BOOLEAN NOT NULL DEFAULT true,
    "simulate_typing" BOOLEAN NOT NULL DEFAULT true,
    "daily_limit" INTEGER NOT NULL DEFAULT 40,
    "enforce_quiet_hours" BOOLEAN NOT NULL DEFAULT true,
    "active_start_hour" INTEGER NOT NULL DEFAULT 8,
    "active_end_hour" INTEGER NOT NULL DEFAULT 20,
    "cooldown_hours" INTEGER NOT NULL DEFAULT 24,
    "shuffle_recipients" BOOLEAN NOT NULL DEFAULT true,
    "total_count" INTEGER NOT NULL DEFAULT 0,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" DATETIME,
    CONSTRAINT "broadcast_campaigns_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "broadcast_campaigns_device_id_idx" ON "broadcast_campaigns"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaign_id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sapaan" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rendered_message" TEXT,
    "error_message" TEXT,
    "sent_at" DATETIME,
    CONSTRAINT "broadcast_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "broadcast_campaigns" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "broadcast_recipients_campaign_id_idx" ON "broadcast_recipients"("campaign_id");`,
  `CREATE TABLE IF NOT EXISTS "broadcast_blacklists" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "broadcast_blacklists_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_blacklists_device_id_jid_key" ON "broadcast_blacklists"("device_id", "jid");`,
  `CREATE INDEX IF NOT EXISTS "broadcast_blacklists_device_id_idx" ON "broadcast_blacklists"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "ai_cli_configs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "preset" TEXT NOT NULL DEFAULT 'claude',
    "connection_type" TEXT NOT NULL DEFAULT 'local',
    "command" TEXT NOT NULL,
    "args_json" TEXT NOT NULL DEFAULT '[]',
    "system_prompt" TEXT NOT NULL DEFAULT '',
    "use_knowledge_base" BOOLEAN NOT NULL DEFAULT false,
    "knowledge_base" TEXT NOT NULL DEFAULT '',
    "ssh_host" TEXT,
    "ssh_port" INTEGER NOT NULL DEFAULT 22,
    "ssh_username" TEXT,
    "ssh_auth_type" TEXT NOT NULL DEFAULT 'password',
    "ssh_secret_encrypted" TEXT NOT NULL DEFAULT '',
    "ssh_passphrase_encrypted" TEXT NOT NULL DEFAULT '',
    "timeout_sec" INTEGER NOT NULL DEFAULT 45,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS "gowa_servers" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "username_encrypted" TEXT NOT NULL,
    "password_encrypted" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS "pinned_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "chat_jid" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "sender_jid" TEXT NOT NULL DEFAULT '',
    "sender_name" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL DEFAULT '',
    "media_type" TEXT,
    "filename" TEXT,
    "message_time" DATETIME,
    "note" TEXT,
    "pinned_by_user_id" TEXT NOT NULL,
    "pinned_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pinned_messages_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "pinned_messages_pinned_by_user_id_fkey" FOREIGN KEY ("pinned_by_user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "pinned_messages_device_id_chat_jid_message_id_key" ON "pinned_messages"("device_id", "chat_jid", "message_id");`,
  `CREATE INDEX IF NOT EXISTS "pinned_messages_device_id_chat_jid_idx" ON "pinned_messages"("device_id", "chat_jid");`,
];

const SQLITE_SYNC_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "db_sync_configs" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "device_role" TEXT NOT NULL DEFAULT 'PRIMARY',
    "remote_url_encrypted" TEXT NOT NULL DEFAULT '',
    "schedule_mode" TEXT NOT NULL DEFAULT 'interval',
    "interval_minutes" INTEGER NOT NULL DEFAULT 30,
    "daily_time" TEXT NOT NULL DEFAULT '17:30',
    "auto_pull_on_startup" BOOLEAN NOT NULL DEFAULT false,
    "last_sync_at" DATETIME,
    "last_sync_direction" TEXT,
    "last_sync_status" TEXT NOT NULL DEFAULT 'IDLE',
    "last_sync_summary" TEXT,
    "last_sync_error" TEXT,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS "sync_states" (
    "table_name" TEXT NOT NULL PRIMARY KEY,
    "last_push_at" DATETIME,
    "last_pull_at" DATETIME,
    "last_push_count" INTEGER NOT NULL DEFAULT 0,
    "last_pull_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS "sync_tombstones" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "table_name" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "deleted_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "sync_tombstones_table_name_record_id_key" ON "sync_tombstones"("table_name", "record_id");`,
  `CREATE INDEX IF NOT EXISTS "sync_tombstones_deleted_at_idx" ON "sync_tombstones"("deleted_at");`,
  `CREATE TABLE IF NOT EXISTS "fundraising_programs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Infaq',
    "description" TEXT,
    "target_amount" REAL NOT NULL DEFAULT 0,
    "start_date" DATETIME,
    "end_date" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_by_user_id" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE INDEX IF NOT EXISTS "fundraising_programs_status_idx" ON "fundraising_programs"("status");`,
  `CREATE TABLE IF NOT EXISTS "donation_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "program_id" TEXT,
    "canonical_phone" TEXT NOT NULL,
    "donor_name" TEXT NOT NULL,
    "donor_sapaan" TEXT,
    "source_device_id" TEXT,
    "amount" REAL NOT NULL,
    "donation_date" DATETIME NOT NULL,
    "payment_method" TEXT NOT NULL DEFAULT 'TRANSFER',
    "status" TEXT NOT NULL DEFAULT 'VERIFIED',
    "receipt_no" TEXT,
    "notes" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "donation_records_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "fundraising_programs" ("id") ON DELETE SET NULL ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "donation_records_donation_date_idx" ON "donation_records"("donation_date");`,
  `CREATE INDEX IF NOT EXISTS "donation_records_canonical_phone_idx" ON "donation_records"("canonical_phone");`,
  `CREATE INDEX IF NOT EXISTS "donation_records_program_id_idx" ON "donation_records"("program_id");`,
  `CREATE INDEX IF NOT EXISTS "donation_records_status_idx" ON "donation_records"("status");`,
];

const PG_INCREMENTAL_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "pinned_messages" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "chat_jid" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "sender_jid" TEXT NOT NULL DEFAULT '',
    "sender_name" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL DEFAULT '',
    "media_type" TEXT,
    "filename" TEXT,
    "message_time" TIMESTAMP(3),
    "note" TEXT,
    "pinned_by_user_id" TEXT NOT NULL,
    "pinned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pinned_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pinned_messages_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "pinned_messages_pinned_by_user_id_fkey" FOREIGN KEY ("pinned_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "pinned_messages_device_id_chat_jid_message_id_key" ON "pinned_messages"("device_id", "chat_jid", "message_id");`,
  `CREATE INDEX IF NOT EXISTS "pinned_messages_device_id_chat_jid_idx" ON "pinned_messages"("device_id", "chat_jid");`,
  `CREATE TABLE IF NOT EXISTS "sync_tombstones" (
    "id" TEXT NOT NULL,
    "table_name" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "deleted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sync_tombstones_pkey" PRIMARY KEY ("id")
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "sync_tombstones_table_name_record_id_key" ON "sync_tombstones"("table_name", "record_id");`,
  `CREATE INDEX IF NOT EXISTS "sync_tombstones_deleted_at_idx" ON "sync_tombstones"("deleted_at");`,
  `ALTER TABLE "broadcast_campaigns" ADD COLUMN IF NOT EXISTS "batch_size_max" INTEGER NOT NULL DEFAULT 15;`,
  `ALTER TABLE "broadcast_campaigns" ADD COLUMN IF NOT EXISTS "batch_pause_max_sec" INTEGER NOT NULL DEFAULT 600;`,
  `ALTER TABLE "broadcast_campaigns" ADD COLUMN IF NOT EXISTS "append_opt_out_footer" BOOLEAN NOT NULL DEFAULT true;`,
  `ALTER TABLE "saved_contacts" ADD COLUMN IF NOT EXISTS "nama_bc" TEXT;`,
  `ALTER TABLE "saved_contacts" ADD COLUMN IF NOT EXISTS "sapaan" TEXT;`,
  `ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "sapaan" TEXT;`,
  `CREATE TABLE IF NOT EXISTS "fundraising_programs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Infaq',
    "description" TEXT,
    "target_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fundraising_programs_pkey" PRIMARY KEY ("id")
  );`,
  `CREATE INDEX IF NOT EXISTS "fundraising_programs_status_idx" ON "fundraising_programs"("status");`,
  `CREATE TABLE IF NOT EXISTS "donation_records" (
    "id" TEXT NOT NULL,
    "program_id" TEXT,
    "canonical_phone" TEXT NOT NULL,
    "donor_name" TEXT NOT NULL,
    "donor_sapaan" TEXT,
    "source_device_id" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "donation_date" TIMESTAMP(3) NOT NULL,
    "payment_method" TEXT NOT NULL DEFAULT 'TRANSFER',
    "status" TEXT NOT NULL DEFAULT 'VERIFIED',
    "receipt_no" TEXT,
    "notes" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "donation_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "donation_records_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "fundraising_programs"("id") ON DELETE SET NULL ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "donation_records_donation_date_idx" ON "donation_records"("donation_date");`,
  `CREATE INDEX IF NOT EXISTS "donation_records_canonical_phone_idx" ON "donation_records"("canonical_phone");`,
  `CREATE INDEX IF NOT EXISTS "donation_records_program_id_idx" ON "donation_records"("program_id");`,
  `CREATE INDEX IF NOT EXISTS "donation_records_status_idx" ON "donation_records"("status");`,
];

const PG_FULL_DDL_STATEMENTS: string[] = [
  `DO $$ BEGIN CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'USER'); EXCEPTION WHEN duplicate_object THEN null; END $$;`,
  `CREATE TABLE IF NOT EXISTS "users" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "users_username_key" ON "users"("username");`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "users"("email");`,
  `CREATE TABLE IF NOT EXISTS "devices" (
    "id" TEXT NOT NULL,
    "gowa_device_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "phone_jid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "devices_gowa_device_id_key" ON "devices"("gowa_device_id");`,
  `CREATE TABLE IF NOT EXISTS "user_device_access" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "can_send" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_device_access_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_device_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_device_access_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "user_device_access_user_id_device_id_key" ON "user_device_access"("user_id", "device_id");`,
  `CREATE TABLE IF NOT EXISTS "message_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "chat_jid" TEXT NOT NULL,
    "gowa_message_id" TEXT,
    "message_type" TEXT NOT NULL DEFAULT 'text',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "message_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "message_logs_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "message_logs_device_id_chat_jid_idx" ON "message_logs"("device_id", "chat_jid");`,
  `CREATE TABLE IF NOT EXISTS "chat_preferences" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "chat_jid" TEXT NOT NULL,
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "pinned_at" TIMESTAMP(3),
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "marked_unread" BOOLEAN NOT NULL DEFAULT false,
    "last_read_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_preferences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chat_preferences_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "chat_preferences_user_id_device_id_chat_jid_key" ON "chat_preferences"("user_id", "device_id", "chat_jid");`,
  `CREATE INDEX IF NOT EXISTS "chat_preferences_user_id_device_id_idx" ON "chat_preferences"("user_id", "device_id");`,
  `CREATE TABLE IF NOT EXISTS "saved_contacts" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sapaan" TEXT,
    "nama_bc" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "saved_contacts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "saved_contacts_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "saved_contacts_device_id_jid_key" ON "saved_contacts"("device_id", "jid");`,
  `CREATE INDEX IF NOT EXISTS "saved_contacts_device_id_idx" ON "saved_contacts"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "contact_labels" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#1d4ed8',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contact_labels_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_labels_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "contact_labels_device_id_name_key" ON "contact_labels"("device_id", "name");`,
  `CREATE INDEX IF NOT EXISTS "contact_labels_device_id_idx" ON "contact_labels"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "saved_contact_labels" (
    "id" TEXT NOT NULL,
    "contact_id" TEXT NOT NULL,
    "label_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "saved_contact_labels_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "saved_contact_labels_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "saved_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "saved_contact_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "contact_labels"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "saved_contact_labels_contact_id_label_id_key" ON "saved_contact_labels"("contact_id", "label_id");`,
  `CREATE TABLE IF NOT EXISTS "chat_templates" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Umum',
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_templates_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "chat_templates_device_id_idx" ON "chat_templates"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "broadcast_campaigns" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "min_delay_sec" INTEGER NOT NULL DEFAULT 15,
    "max_delay_sec" INTEGER NOT NULL DEFAULT 40,
    "batch_size" INTEGER NOT NULL DEFAULT 10,
    "batch_size_max" INTEGER NOT NULL DEFAULT 15,
    "batch_pause_sec" INTEGER NOT NULL DEFAULT 300,
    "batch_pause_max_sec" INTEGER NOT NULL DEFAULT 600,
    "use_invisible_chars" BOOLEAN NOT NULL DEFAULT true,
    "use_spintax" BOOLEAN NOT NULL DEFAULT true,
    "append_unique_suffix" BOOLEAN NOT NULL DEFAULT false,
    "append_opt_out_footer" BOOLEAN NOT NULL DEFAULT true,
    "validate_number" BOOLEAN NOT NULL DEFAULT true,
    "simulate_typing" BOOLEAN NOT NULL DEFAULT true,
    "daily_limit" INTEGER NOT NULL DEFAULT 40,
    "enforce_quiet_hours" BOOLEAN NOT NULL DEFAULT true,
    "active_start_hour" INTEGER NOT NULL DEFAULT 8,
    "active_end_hour" INTEGER NOT NULL DEFAULT 20,
    "cooldown_hours" INTEGER NOT NULL DEFAULT 24,
    "shuffle_recipients" BOOLEAN NOT NULL DEFAULT true,
    "total_count" INTEGER NOT NULL DEFAULT 0,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    CONSTRAINT "broadcast_campaigns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "broadcast_campaigns_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "broadcast_campaigns_device_id_idx" ON "broadcast_campaigns"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sapaan" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rendered_message" TEXT,
    "error_message" TEXT,
    "sent_at" TIMESTAMP(3),
    CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "broadcast_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "broadcast_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "broadcast_recipients_campaign_id_idx" ON "broadcast_recipients"("campaign_id");`,
  `CREATE TABLE IF NOT EXISTS "broadcast_blacklists" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "broadcast_blacklists_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "broadcast_blacklists_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_blacklists_device_id_jid_key" ON "broadcast_blacklists"("device_id", "jid");`,
  `CREATE INDEX IF NOT EXISTS "broadcast_blacklists_device_id_idx" ON "broadcast_blacklists"("device_id");`,
  `CREATE TABLE IF NOT EXISTS "ai_cli_configs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "preset" TEXT NOT NULL DEFAULT 'claude',
    "connection_type" TEXT NOT NULL DEFAULT 'local',
    "command" TEXT NOT NULL,
    "args_json" TEXT NOT NULL DEFAULT '[]',
    "system_prompt" TEXT NOT NULL DEFAULT '',
    "use_knowledge_base" BOOLEAN NOT NULL DEFAULT false,
    "knowledge_base" TEXT NOT NULL DEFAULT '',
    "ssh_host" TEXT,
    "ssh_port" INTEGER NOT NULL DEFAULT 22,
    "ssh_username" TEXT,
    "ssh_auth_type" TEXT NOT NULL DEFAULT 'password',
    "ssh_secret_encrypted" TEXT NOT NULL DEFAULT '',
    "ssh_passphrase_encrypted" TEXT NOT NULL DEFAULT '',
    "timeout_sec" INTEGER NOT NULL DEFAULT 45,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_cli_configs_pkey" PRIMARY KEY ("id")
  );`,
  `CREATE TABLE IF NOT EXISTS "gowa_servers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "username_encrypted" TEXT NOT NULL,
    "password_encrypted" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gowa_servers_pkey" PRIMARY KEY ("id")
  );`,
  ...PG_INCREMENTAL_DDL_STATEMENTS,
];

export async function initRemotePostgresSchema(remotePrisma: PrismaClient): Promise<void> {
  for (const sql of PG_FULL_DDL_STATEMENTS) {
    await remotePrisma.$executeRawUnsafe(sql);
  }
}

export async function initDatabase(prisma: PrismaClient): Promise<void> {
  if (!isSqliteDatabaseUrl()) {
    for (const sql of PG_INCREMENTAL_DDL_STATEMENTS) {
      await prisma.$executeRawUnsafe(sql);
    }
    return;
  }
  await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON;');
  await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;').catch(() => undefined);
  await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;').catch(() => undefined);

  const existing = (await prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pinned_messages' LIMIT 1;`
  )) as Array<{ name?: string }>;

  if (!Array.isArray(existing) || existing.length === 0) {
    for (const sql of SQLITE_DDL_STATEMENTS) {
      await prisma.$executeRawUnsafe(sql);
    }
  }

  for (const sql of SQLITE_SYNC_DDL_STATEMENTS) {
    await prisma.$executeRawUnsafe(sql);
  }

  const campaignCols = (await prisma.$queryRawUnsafe(
    `PRAGMA table_info("broadcast_campaigns");`
  )) as Array<{ name?: string }>;
  const colNames = new Set(campaignCols.map((c) => c.name));
  if (colNames.size > 0 && !colNames.has('batch_size_max')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "broadcast_campaigns" ADD COLUMN "batch_size_max" INTEGER NOT NULL DEFAULT 15;`
    );
  }
  if (colNames.size > 0 && !colNames.has('batch_pause_max_sec')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "broadcast_campaigns" ADD COLUMN "batch_pause_max_sec" INTEGER NOT NULL DEFAULT 600;`
    );
  }
  if (colNames.size > 0 && !colNames.has('append_opt_out_footer')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "broadcast_campaigns" ADD COLUMN "append_opt_out_footer" BOOLEAN NOT NULL DEFAULT true;`
    );
  }

  const savedContactCols = (await prisma.$queryRawUnsafe(
    `PRAGMA table_info("saved_contacts");`
  )) as Array<{ name?: string }>;
  const savedContactColNames = new Set(savedContactCols.map((c) => c.name));
  if (savedContactColNames.size > 0 && !savedContactColNames.has('nama_bc')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "saved_contacts" ADD COLUMN "nama_bc" TEXT;`
    );
  }
  if (savedContactColNames.size > 0 && !savedContactColNames.has('sapaan')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "saved_contacts" ADD COLUMN "sapaan" TEXT;`
    );
  }

  const recipientCols = (await prisma.$queryRawUnsafe(
    `PRAGMA table_info("broadcast_recipients");`
  )) as Array<{ name?: string }>;
  const recipientColNames = new Set(recipientCols.map((c) => c.name));
  if (recipientColNames.size > 0 && !recipientColNames.has('sapaan')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "broadcast_recipients" ADD COLUMN "sapaan" TEXT;`
    );
  }
}
