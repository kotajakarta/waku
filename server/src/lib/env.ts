import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

const candidateEnvPaths = [
  process.env.WAKU_ENV_PATH,
  path.resolve(path.dirname(process.execPath), '.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../.env'),
].filter((p): p is string => Boolean(p));

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

export interface AppEnv {
  port: number;
  gowaBaseUrl: string;
  gowaUser: string;
  gowaPassword: string;
  defaultDeviceId: string;
  databaseUrl: string;
  jwtSecret: string;
  encryptionKey: string;
  corsOrigin: string;
  webhookSecret: string;
}

export function loadEnv(): AppEnv {
  const gowaBaseUrl = (process.env.URL_API ?? '').replace(/\/+$/, '');
  const gowaUser = process.env.SERVICE_USER_GOWA ?? '';
  const gowaPassword = process.env.SERVICE_PASSWORD_GOWA ?? '';
  const defaultDeviceId = process.env.DEVICE_ID?.trim() || 'default';
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const port = Number(process.env.PORT || 3001);
  const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
  const webhookSecret = process.env.GOWA_WEBHOOK_SECRET || '';

  let jwtSecret = process.env.JWT_SECRET?.trim() || '';
  if (!jwtSecret) {
    // Derive a stable dev secret from runtime env without logging any secret value
    jwtSecret = crypto
      .createHash('sha256')
      .update(`${databaseUrl}:${gowaBaseUrl}:wa-gowa-webapp-v1`)
      .digest('hex');
  }

  const encryptionKey =
    process.env.APP_ENCRYPTION_KEY?.trim() ||
    crypto.createHash('sha256').update(`${jwtSecret}:waku-enc-v1`).digest('hex');

  return {
    port,
    gowaBaseUrl,
    gowaUser,
    gowaPassword,
    defaultDeviceId,
    databaseUrl,
    jwtSecret,
    encryptionKey,
    corsOrigin,
    webhookSecret,
  };
}
