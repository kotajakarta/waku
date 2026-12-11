import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createAuthRouter } from './routes/auth.js';
import { createAdminRouter } from './routes/admin.js';
import { createWaRouter } from './routes/wa.js';
import { createCrmRouter } from './routes/crm.js';
import { createFundraisingRouter } from './routes/fundraising.js';
import { createAiRouter } from './routes/ai.js';
import { createWebhookRouter } from './routes/webhook.js';
import { createSyncRouter } from './routes/sync.js';
import { GowaApiError, type GowaClient } from './services/gowaClient.js';
import { createDefaultMediaCache, type MediaDiskCache } from './services/mediaCache.js';
import { SseHub } from './services/sseHub.js';
import { DbSyncService } from './services/dbSyncService.js';
import { isSqliteDatabaseUrl } from './lib/prisma.js';

export interface AppDependencies {
  prisma: PrismaClient;
  rawPrisma?: PrismaClient;
  gowa: GowaClient;
  jwtSecret: string;
  encryptionKey?: string;
  onGowaServerChanged?: () => void;
  onSyncConfigChanged?: () => void;
  dbSyncService?: DbSyncService;
  corsOrigin?: string;
  webhookSecret?: string;
  sseHub?: SseHub;
  mediaCache?: MediaDiskCache;
  staticDir?: string;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  const sseHub = deps.sseHub ?? new SseHub();
  const mediaCache = deps.mediaCache ?? createDefaultMediaCache();
  const dbSyncService =
    deps.dbSyncService ??
    new DbSyncService({
      localRawPrisma: deps.rawPrisma ?? deps.prisma,
      encryptionKey: deps.encryptionKey ?? deps.jwtSecret,
      isSqliteMode: isSqliteDatabaseUrl(),
    });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'blob:'],
          'media-src': ["'self'", 'data:', 'blob:'],
          'frame-src': ["'self'", 'blob:'],
          'object-src': ["'self'", 'blob:'],
        },
      },
    })
  );
  app.use(
    cors({
      origin: deps.corsOrigin ?? true,
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response): void => {
    res.json({ status: 'ok', service: 'wa-gowa-webapp' });
  });

  app.use(
    '/api/auth',
    createAuthRouter(deps.prisma, deps.jwtSecret, {
      encryptionKey: deps.encryptionKey,
      onGowaServerChanged: deps.onGowaServerChanged,
    })
  );
  app.use(
    '/api/admin/sync',
    createSyncRouter(deps.prisma, dbSyncService, deps.jwtSecret, {
      onConfigChanged: deps.onSyncConfigChanged,
    })
  );
  app.use(
    '/api/admin',
    createAdminRouter(deps.prisma, deps.gowa, deps.jwtSecret, {
      encryptionKey: deps.encryptionKey,
      onGowaServerChanged: deps.onGowaServerChanged,
    })
  );
  app.use('/api/wa', createWaRouter(deps.prisma, deps.gowa, sseHub, deps.jwtSecret, mediaCache));
  app.use('/api/wa', createCrmRouter(deps.prisma, deps.gowa, sseHub, deps.jwtSecret));
  app.use('/api/fundraising', createFundraisingRouter(deps.prisma, deps.jwtSecret));
  app.use('/api/ai', createAiRouter(deps.prisma, deps.jwtSecret, deps.encryptionKey));
  app.use('/api/webhook', createWebhookRouter(sseHub, deps.webhookSecret));

  if (deps.staticDir && fs.existsSync(deps.staticDir)) {
    const indexHtml = path.join(deps.staticDir, 'index.html');
    app.use(express.static(deps.staticDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req: Request, res: Response, next: NextFunction): void => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
        return;
      }
      next();
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof GowaApiError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
