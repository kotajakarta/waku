import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { createRequireAuth, requireAdmin } from '../middleware/auth.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import {
  AI_CLI_PRESETS,
  buildAiPrompt,
  detectAvailableAiClis,
  runAiCliPrompt,
  runAiCliViaSsh,
  testAiSshConnection,
  validateAiCliArgs,
  validateAiCliCommand,
} from '../services/aiCliService.js';

const createAiConfigSchema = z.object({
  name: z.string().trim().min(1).max(100),
  preset: z.string().trim().min(1).max(40).default('agy'),
  connectionType: z.enum(['local', 'ssh']).default('local'),
  command: z.string().trim().min(1).max(120),
  args: z.array(z.string().trim()).max(10).default([]),
  systemPrompt: z.string().max(2000).default(''),
  useKnowledgeBase: z.boolean().default(false),
  knowledgeBase: z.string().max(30000).default(''),
  sshHost: z.string().trim().max(255).optional().nullable(),
  sshPort: z.number().int().min(1).max(65535).default(22),
  sshUsername: z.string().trim().max(100).optional().nullable(),
  sshAuthType: z.enum(['password', 'private_key']).default('password'),
  sshSecret: z.string().max(16384).optional(),
  sshPassphrase: z.string().max(512).optional(),
  timeoutSec: z.number().int().min(5).max(120).default(45),
  isActive: z.boolean().default(false),
});

const updateAiConfigSchema = createAiConfigSchema.partial();

const generateAiSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  mode: z.enum(['reply', 'rewrite', 'spintax', 'custom']).default('reply'),
  contextMessages: z
    .array(
      z.object({
        sender: z.string().max(80),
        text: z.string().max(1000),
      })
    )
    .max(15)
    .default([]),
  configId: z.string().optional(),
});

function sanitizeAiConfig(c: {
  id: string;
  name: string;
  preset: string;
  connectionType: string;
  command: string;
  argsJson: string;
  systemPrompt: string;
  useKnowledgeBase: boolean;
  knowledgeBase: string;
  sshHost: string | null;
  sshPort: number;
  sshUsername: string | null;
  sshAuthType: string;
  sshSecretEncrypted: string;
  sshPassphraseEncrypted: string;
  timeoutSec: number;
  isActive: boolean;
}): Record<string, unknown> {
  return {
    id: c.id,
    name: c.name,
    preset: c.preset,
    connectionType: c.connectionType,
    command: c.command,
    args: JSON.parse(c.argsJson || '[]') as string[],
    systemPrompt: c.systemPrompt,
    useKnowledgeBase: c.useKnowledgeBase,
    knowledgeBase: c.knowledgeBase,
    sshHost: c.sshHost,
    sshPort: c.sshPort,
    sshUsername: c.sshUsername,
    sshAuthType: c.sshAuthType,
    hasSshSecret: Boolean(c.sshSecretEncrypted),
    hasSshPassphrase: Boolean(c.sshPassphraseEncrypted),
    timeoutSec: c.timeoutSec,
    isActive: c.isActive,
  };
}

export function createAiRouter(
  prisma: PrismaClient,
  jwtSecret: string,
  encryptionKey?: string
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  const encKey = encryptionKey ?? jwtSecret;

  router.use(requireAuth);

  router.get('/presets', async (_req: Request, res: Response): Promise<void> => {
    const detected = await detectAvailableAiClis();
    const availMap = new Map(detected.map((d) => [d.command, d.available]));
    res.json({
      presets: AI_CLI_PRESETS.map((p) => ({
        ...p,
        available: Boolean(availMap.get(p.command)),
      })),
    });
  });

  router.get('/configs', async (_req: Request, res: Response): Promise<void> => {
    const configs = await prisma.aiCliConfig.findMany({ orderBy: { createdAt: 'asc' } });
    res.json({
      configs: configs.map((c) => sanitizeAiConfig(c)),
    });
  });

  router.post('/configs', requireAdmin, async (req: Request, res: Response): Promise<void> => {
    const parsed = createAiConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Konfigurasi AI CLI tidak valid' });
      return;
    }

    const cmdCheck = validateAiCliCommand(parsed.data.command);
    if (!cmdCheck.ok) {
      res.status(400).json({ error: cmdCheck.reason });
      return;
    }
    const argsCheck = validateAiCliArgs(parsed.data.args);
    if (!argsCheck.ok) {
      res.status(400).json({ error: argsCheck.reason });
      return;
    }

    if (parsed.data.connectionType === 'ssh') {
      if (!parsed.data.sshHost || !parsed.data.sshUsername || !parsed.data.sshSecret) {
        res.status(400).json({
          error: 'Host SSH, Username SSH, dan Password/Private Key wajib diisi untuk mode Remote SSH',
        });
        return;
      }
    }

    const existing = await prisma.aiCliConfig.findMany();
    const shouldActivate = parsed.data.isActive || existing.length === 0;
    if (shouldActivate) {
      await prisma.aiCliConfig.updateMany({ data: { isActive: false } });
    }

    const created = await prisma.aiCliConfig.create({
      data: {
        name: parsed.data.name,
        preset: parsed.data.preset,
        connectionType: parsed.data.connectionType,
        command: parsed.data.command,
        argsJson: JSON.stringify(parsed.data.args),
        systemPrompt: parsed.data.systemPrompt,
        useKnowledgeBase: parsed.data.useKnowledgeBase,
        knowledgeBase: parsed.data.knowledgeBase,
        sshHost: parsed.data.sshHost ?? null,
        sshPort: parsed.data.sshPort,
        sshUsername: parsed.data.sshUsername ?? null,
        sshAuthType: parsed.data.sshAuthType,
        sshSecretEncrypted: parsed.data.sshSecret
          ? encryptSecret(parsed.data.sshSecret, encKey)
          : '',
        sshPassphraseEncrypted: parsed.data.sshPassphrase
          ? encryptSecret(parsed.data.sshPassphrase, encKey)
          : '',
        timeoutSec: parsed.data.timeoutSec,
        isActive: shouldActivate,
      },
    });

    res.status(201).json({ config: sanitizeAiConfig(created) });
  });

  router.patch('/configs/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
    const parsed = updateAiConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payload update AI CLI tidak valid' });
      return;
    }

    const id = String(req.params.id ?? '');
    const current = await prisma.aiCliConfig.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Konfigurasi AI tidak ditemukan' });
      return;
    }

    if (parsed.data.command !== undefined) {
      const cmdCheck = validateAiCliCommand(parsed.data.command);
      if (!cmdCheck.ok) {
        res.status(400).json({ error: cmdCheck.reason });
        return;
      }
    }
    if (parsed.data.args !== undefined) {
      const argsCheck = validateAiCliArgs(parsed.data.args);
      if (!argsCheck.ok) {
        res.status(400).json({ error: argsCheck.reason });
        return;
      }
    }

    if (parsed.data.isActive === true) {
      await prisma.aiCliConfig.updateMany({ data: { isActive: false } });
    }

    const updated = await prisma.aiCliConfig.update({
      where: { id },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.preset !== undefined ? { preset: parsed.data.preset } : {}),
        ...(parsed.data.connectionType !== undefined
          ? { connectionType: parsed.data.connectionType }
          : {}),
        ...(parsed.data.command !== undefined ? { command: parsed.data.command } : {}),
        ...(parsed.data.args !== undefined ? { argsJson: JSON.stringify(parsed.data.args) } : {}),
        ...(parsed.data.systemPrompt !== undefined ? { systemPrompt: parsed.data.systemPrompt } : {}),
        ...(parsed.data.useKnowledgeBase !== undefined
          ? { useKnowledgeBase: parsed.data.useKnowledgeBase }
          : {}),
        ...(parsed.data.knowledgeBase !== undefined
          ? { knowledgeBase: parsed.data.knowledgeBase }
          : {}),
        ...(parsed.data.sshHost !== undefined ? { sshHost: parsed.data.sshHost } : {}),
        ...(parsed.data.sshPort !== undefined ? { sshPort: parsed.data.sshPort } : {}),
        ...(parsed.data.sshUsername !== undefined ? { sshUsername: parsed.data.sshUsername } : {}),
        ...(parsed.data.sshAuthType !== undefined ? { sshAuthType: parsed.data.sshAuthType } : {}),
        ...(parsed.data.sshSecret !== undefined && parsed.data.sshSecret.length > 0
          ? { sshSecretEncrypted: encryptSecret(parsed.data.sshSecret, encKey) }
          : {}),
        ...(parsed.data.sshPassphrase !== undefined && parsed.data.sshPassphrase.length > 0
          ? { sshPassphraseEncrypted: encryptSecret(parsed.data.sshPassphrase, encKey) }
          : {}),
        ...(parsed.data.timeoutSec !== undefined ? { timeoutSec: parsed.data.timeoutSec } : {}),
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
      },
    });

    res.json({ config: sanitizeAiConfig(updated) });
  });

  router.post(
    '/configs/:id/test-ssh',
    requireAdmin,
    async (req: Request, res: Response): Promise<void> => {
      const id = String(req.params.id ?? '');
      const cfg = await prisma.aiCliConfig.findUnique({ where: { id } });
      if (!cfg) {
        res.status(404).json({ error: 'Konfigurasi AI tidak ditemukan' });
        return;
      }
      if (cfg.connectionType !== 'ssh' || !cfg.sshHost || !cfg.sshUsername || !cfg.sshSecretEncrypted) {
        res.status(400).json({ error: 'Konfigurasi SSH belum lengkap' });
        return;
      }

      try {
        const secret = decryptSecret(cfg.sshSecretEncrypted, encKey);
        const passphrase = cfg.sshPassphraseEncrypted
          ? decryptSecret(cfg.sshPassphraseEncrypted, encKey)
          : undefined;
        const result = await testAiSshConnection({
          host: cfg.sshHost,
          port: cfg.sshPort,
          username: cfg.sshUsername,
          authType: cfg.sshAuthType === 'private_key' ? 'private_key' : 'password',
          secret,
          passphrase,
          command: cfg.command,
        });
        res.json({
          ok: true,
          message: `SSH terhubung! Binary ditemukan di ${result.binaryPath}`,
          binaryPath: result.binaryPath,
        });
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Gagal terhubung via SSH',
        });
      }
    }
  );

  router.post('/configs/:id/activate', requireAdmin, async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const found = await prisma.aiCliConfig.findUnique({ where: { id } });
    if (!found) {
      res.status(404).json({ error: 'Konfigurasi AI tidak ditemukan' });
      return;
    }
    await prisma.aiCliConfig.updateMany({ data: { isActive: false } });
    const updated = await prisma.aiCliConfig.update({
      where: { id },
      data: { isActive: true },
    });
    res.json({ config: sanitizeAiConfig(updated) });
  });

  router.delete('/configs/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    await prisma.aiCliConfig.deleteMany({ where: { id } });
    res.json({ ok: true });
  });

  router.post('/generate', async (req: Request, res: Response): Promise<void> => {
    const parsed = generateAiSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Prompt tidak valid' });
      return;
    }

    const activeConfig = parsed.data.configId
      ? await prisma.aiCliConfig.findUnique({ where: { id: parsed.data.configId } })
      : await prisma.aiCliConfig.findFirst({ where: { isActive: true } });

    if (!activeConfig) {
      res.status(400).json({
        error: 'Belum ada profil AI CLI yang aktif. Atur terlebih dahulu di menu AI Terminal (Admin).',
      });
      return;
    }

    const fullPrompt = buildAiPrompt({
      mode: parsed.data.mode,
      prompt: parsed.data.prompt,
      systemPrompt: activeConfig.systemPrompt,
      useKnowledgeBase: activeConfig.useKnowledgeBase,
      knowledgeBase: activeConfig.knowledgeBase,
      contextMessages: parsed.data.contextMessages,
    });
    const args = JSON.parse(activeConfig.argsJson || '[]') as string[];

    try {
      let output: string;
      if (activeConfig.connectionType === 'ssh') {
        if (!activeConfig.sshHost || !activeConfig.sshUsername || !activeConfig.sshSecretEncrypted) {
          res.status(400).json({ error: 'Konfigurasi kredensial SSH pada profil aktif belum lengkap' });
          return;
        }
        const secret = decryptSecret(activeConfig.sshSecretEncrypted, encKey);
        const passphrase = activeConfig.sshPassphraseEncrypted
          ? decryptSecret(activeConfig.sshPassphraseEncrypted, encKey)
          : undefined;

        output = await runAiCliViaSsh({
          host: activeConfig.sshHost,
          port: activeConfig.sshPort,
          username: activeConfig.sshUsername,
          authType: activeConfig.sshAuthType === 'private_key' ? 'private_key' : 'password',
          secret,
          passphrase,
          command: activeConfig.command,
          args,
          prompt: fullPrompt,
          timeoutSec: activeConfig.timeoutSec,
        });
      } else {
        output = await runAiCliPrompt({
          command: activeConfig.command,
          args,
          prompt: fullPrompt,
          timeoutSec: activeConfig.timeoutSec,
        });
      }
      res.json({ output, provider: activeConfig.name });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Gagal menjalankan AI CLI',
      });
    }
  });

  return router;
}
