import { PrismaClient } from '@prisma/client';
import { PrismaClient as SqlitePrismaClient } from 'prisma-sqlite-client';

let prismaInstance: PrismaClient | null = null;

export function isSqliteDatabaseUrl(url = process.env.DATABASE_URL): boolean {
  return Boolean(url && url.trim().startsWith('file:'));
}

export function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    if (isSqliteDatabaseUrl()) {
      prismaInstance = new SqlitePrismaClient() as unknown as PrismaClient;
    } else {
      prismaInstance = new PrismaClient();
    }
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
    "min_delay_sec" INTEGER NOT NULL DEFAULT 4,
    "max_delay_sec" INTEGER NOT NULL DEFAULT 9,
    "batch_size" INTEGER NOT NULL DEFAULT 15,
    "batch_pause_sec" INTEGER NOT NULL DEFAULT 45,
    "use_invisible_chars" BOOLEAN NOT NULL DEFAULT true,
    "use_spintax" BOOLEAN NOT NULL DEFAULT true,
    "append_unique_suffix" BOOLEAN NOT NULL DEFAULT false,
    "validate_number" BOOLEAN NOT NULL DEFAULT true,
    "simulate_typing" BOOLEAN NOT NULL DEFAULT true,
    "daily_limit" INTEGER NOT NULL DEFAULT 150,
    "enforce_quiet_hours" BOOLEAN NOT NULL DEFAULT false,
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
];

export async function initDatabase(prisma: PrismaClient): Promise<void> {
  if (!isSqliteDatabaseUrl()) {
    for (const sql of PG_INCREMENTAL_DDL_STATEMENTS) {
      await prisma.$executeRawUnsafe(sql);
    }
    return;
  }
  await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON;');
  const existing = (await prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pinned_messages' LIMIT 1;`
  )) as Array<{ name?: string }>;
  if (Array.isArray(existing) && existing.length > 0) {
    return;
  }
  for (const sql of SQLITE_DDL_STATEMENTS) {
    await prisma.$executeRawUnsafe(sql);
  }
}
