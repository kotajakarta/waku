import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './lib/env.js';
import { getPrisma, initDatabase } from './lib/prisma.js';
import { encryptSecret } from './lib/crypto.js';
import { createDynamicGowaClient } from './services/gowaManager.js';
import { createApp } from './app.js';

function resolveStaticDir(): string | undefined {
  const candidates = [
    process.env.CLIENT_DIST_DIR,
    path.resolve(path.dirname(process.execPath), 'public'),
    path.resolve(process.cwd(), 'public'),
    path.resolve(process.cwd(), '../client/dist'),
  ].filter((p): p is string => Boolean(p));

  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));
}

function configurePackagedPrismaEngine(): void {
  if (process.env.PRISMA_QUERY_ENGINE_LIBRARY) return;
  const execDir = path.dirname(process.execPath);
  const candidates = [
    path.join(execDir, 'query_engine-windows.dll.node'),
    path.join(process.cwd(), 'query_engine-windows.dll.node'),
  ];
  const found = candidates.find((file) => fs.existsSync(file));
  if (found) {
    process.env.PRISMA_QUERY_ENGINE_LIBRARY = found;
  }
}

async function bootstrap(): Promise<void> {
  configurePackagedPrismaEngine();
  const env = loadEnv();
  const prisma = getPrisma();
  await initDatabase(prisma);

  // Bootstrap default GOWA server from .env into encrypted PostgreSQL store if none exists
  const existingServers = await prisma.gowaServer.count();
  if (existingServers === 0 && env.gowaBaseUrl) {
    await prisma.gowaServer.create({
      data: {
        name: 'Primary GOWA (.env)',
        baseUrl: env.gowaBaseUrl,
        usernameEncrypted: env.gowaUser ? encryptSecret(env.gowaUser, env.encryptionKey) : '',
        passwordEncrypted: env.gowaPassword
          ? encryptSecret(env.gowaPassword, env.encryptionKey)
          : '',
        isActive: true,
      },
    });
  }

  const gowa = createDynamicGowaClient(prisma, env.encryptionKey, {
    baseUrl: env.gowaBaseUrl,
    username: env.gowaUser,
    password: env.gowaPassword,
  });

  // Ensure default device from .env exists in PostgreSQL when DEVICE_ID is configured
  if (process.env.DEVICE_ID?.trim()) {
    await prisma.device.upsert({
      where: { gowaDeviceId: env.defaultDeviceId },
      update: {},
      create: {
        gowaDeviceId: env.defaultDeviceId,
        label: env.defaultDeviceId,
      },
    });
  }

  const staticDir = resolveStaticDir();
  const app = createApp({
    prisma,
    gowa,
    jwtSecret: env.jwtSecret,
    encryptionKey: env.encryptionKey,
    onGowaServerChanged: () => gowa.invalidate(),
    corsOrigin: env.corsOrigin,
    webhookSecret: env.webhookSecret,
    staticDir,
  });

  app.listen(env.port, () => {
    console.log(`WA-GOWA WebApp listening on http://localhost:${env.port}`);
    if (staticDir) {
      console.log(`Serving frontend static files from ${staticDir}`);
    }
  });
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
