import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { createRequireAuth, requireAdmin } from '../middleware/auth.js';
import {
  SyncConfigurationError,
  SyncInProgressError,
  type DbSyncService,
} from '../services/dbSyncService.js';

const postgresUrlSchema = z
  .string()
  .trim()
  .refine((u) => u.startsWith('postgresql://') || u.startsWith('postgres://'), {
    message: 'URL PostgreSQL harus diawali postgresql:// atau postgres://',
  });

const updateSyncConfigSchema = z.object({
  enabled: z.boolean().optional(),
  deviceRole: z.enum(['PRIMARY', 'SECONDARY']).optional(),
  remoteUrl: postgresUrlSchema.optional(),
  clearRemoteUrl: z.boolean().optional(),
  scheduleMode: z.enum(['manual', 'interval', 'daily']).optional(),
  intervalMinutes: z.number().int().min(5).max(1440).optional(),
  dailyTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:mm (00:00 - 23:59)')
    .optional(),
  autoPullOnStartup: z.boolean().optional(),
});

const testSyncSchema = z.object({
  remoteUrl: postgresUrlSchema.optional(),
});

function handleSyncRouteError(res: Response, err: unknown): void {
  if (err instanceof SyncInProgressError) {
    res.status(409).json({ error: err.message });
    return;
  }
  if (err instanceof SyncConfigurationError) {
    res.status(400).json({ error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : 'Gagal menjalankan sinkronisasi database.';
  res.status(502).json({ error: message });
}

export function createSyncRouter(
  prisma: PrismaClient,
  syncService: DbSyncService,
  jwtSecret: string,
  options: { onConfigChanged?: () => void } = {}
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  const onConfigChanged = options.onConfigChanged ?? (() => undefined);

  router.use(requireAuth, requireAdmin);

  router.get('/config', async (_req: Request, res: Response): Promise<void> => {
    try {
      const config = await syncService.getConfig();
      res.json(config);
    } catch (err: unknown) {
      handleSyncRouteError(res, err);
    }
  });

  router.put('/config', async (req: Request, res: Response): Promise<void> => {
    const parsed = updateSyncConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Konfigurasi sync tidak valid',
        details: parsed.error.flatten(),
      });
      return;
    }

    try {
      const updated = await syncService.updateConfig(parsed.data);
      onConfigChanged();
      res.json(updated);
    } catch (err: unknown) {
      handleSyncRouteError(res, err);
    }
  });

  router.post('/test', async (req: Request, res: Response): Promise<void> => {
    const parsed = testSyncSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'URL PostgreSQL tidak valid',
        details: parsed.error.flatten(),
      });
      return;
    }

    try {
      const result = await syncService.testConnection(parsed.data.remoteUrl);
      res.json(result);
    } catch (err: unknown) {
      handleSyncRouteError(res, err);
    }
  });

  router.post('/push', async (_req: Request, res: Response): Promise<void> => {
    try {
      const result = await syncService.runSync('PUSH');
      res.json(result);
    } catch (err: unknown) {
      handleSyncRouteError(res, err);
    }
  });

  router.post('/pull', async (_req: Request, res: Response): Promise<void> => {
    try {
      const result = await syncService.runSync('PULL');
      res.json(result);
    } catch (err: unknown) {
      handleSyncRouteError(res, err);
    }
  });

  return router;
}
