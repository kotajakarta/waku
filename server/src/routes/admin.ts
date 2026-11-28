import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { createRequireAuth, requireAdmin } from '../middleware/auth.js';
import { createGowaClient, type GowaClient } from '../services/gowaClient.js';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/crypto.js';

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(50).regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(6).max(128),
  role: z.enum(['ADMIN', 'USER']).default('USER'),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().email().optional(),
  role: z.enum(['ADMIN', 'USER']).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).max(128).optional(),
});

const assignDevicesSchema = z.object({
  devices: z.array(
    z.object({
      deviceId: z.string().min(1),
      canSend: z.boolean().default(true),
    })
  ),
});

const createDeviceSchema = z.object({
  gowaDeviceId: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  label: z.string().trim().min(1).max(100),
});

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((u) => u.startsWith('http://') || u.startsWith('https://'), {
    message: 'URL must start with http:// or https://',
  });

const createGowaServerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  baseUrl: httpUrlSchema,
  username: z.string().trim().max(128).default(''),
  password: z.string().max(256).default(''),
  isActive: z.boolean().default(false),
});

const updateGowaServerSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  baseUrl: httpUrlSchema.optional(),
  username: z.string().trim().max(128).optional(),
  password: z.string().max(256).optional(),
  isActive: z.boolean().optional(),
});

function sanitizeUser<T extends { passwordHash?: string }>(user: T): Omit<T, 'passwordHash'> {
  const copy = { ...user };
  delete copy.passwordHash;
  return copy;
}

interface SafeGowaServer {
  id: string;
  name: string;
  baseUrl: string;
  usernameMasked: string;
  hasCredentials: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function sanitizeGowaServer(
  server: {
    id: string;
    name: string;
    baseUrl: string;
    usernameEncrypted: string;
    passwordEncrypted: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  },
  encryptionKey: string
): SafeGowaServer {
  let usernameMasked = '';
  if (server.usernameEncrypted) {
    try {
      usernameMasked = maskSecret(decryptSecret(server.usernameEncrypted, encryptionKey));
    } catch {
      usernameMasked = '***';
    }
  }
  return {
    id: server.id,
    name: server.name,
    baseUrl: server.baseUrl,
    usernameMasked,
    hasCredentials: Boolean(server.usernameEncrypted && server.passwordEncrypted),
    isActive: server.isActive,
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
  };
}

export function createAdminRouter(
  prisma: PrismaClient,
  gowa: GowaClient,
  jwtSecret: string,
  options: { encryptionKey?: string; onGowaServerChanged?: () => void } = {}
): Router {
  const encryptionKey = options.encryptionKey ?? jwtSecret;
  const notifyServerChanged = options.onGowaServerChanged ?? (() => undefined);
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);

  router.use(requireAuth, requireAdmin);

  router.get('/users', async (_req: Request, res: Response): Promise<void> => {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        deviceAccess: {
          include: { device: true },
        },
      },
    });
    res.json({ users: users.map((u) => sanitizeUser(u)) });
  });

  router.post('/users', async (req: Request, res: Response): Promise<void> => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user payload', details: parsed.error.flatten() });
      return;
    }

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ username: parsed.data.username }, { email: parsed.data.email }],
      },
    });
    if (existing) {
      res.status(409).json({ error: 'Username or email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    const created = await prisma.user.create({
      data: {
        username: parsed.data.username,
        email: parsed.data.email,
        name: parsed.data.name,
        passwordHash,
        role: parsed.data.role,
        isActive: true,
      },
      include: {
        deviceAccess: { include: { device: true } },
      },
    });

    res.status(201).json({ user: sanitizeUser(created) });
  });

  router.patch('/users/:id', async (req: Request, res: Response): Promise<void> => {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload', details: parsed.error.flatten() });
      return;
    }

    const targetId = String(req.params.id ?? '');
    if (targetId === req.authUser!.id && parsed.data.isActive === false) {
      res.status(400).json({ error: 'Cannot deactivate your own account' });
      return;
    }

    const updateData: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) updateData.name = parsed.data.name;
    if (parsed.data.email !== undefined) updateData.email = parsed.data.email;
    if (parsed.data.role !== undefined) updateData.role = parsed.data.role;
    if (parsed.data.isActive !== undefined) updateData.isActive = parsed.data.isActive;
    if (parsed.data.password !== undefined) {
      updateData.passwordHash = await bcrypt.hash(parsed.data.password, 10);
    }

    const updated = await prisma.user.update({
      where: { id: targetId },
      data: updateData,
      include: { deviceAccess: { include: { device: true } } },
    });

    res.json({ user: sanitizeUser(updated) });
  });

  router.delete('/users/:id', async (req: Request, res: Response): Promise<void> => {
    const targetId = String(req.params.id ?? '');
    if (targetId === req.authUser!.id) {
      res.status(400).json({ error: 'Cannot delete your own account' });
      return;
    }

    await prisma.user.delete({ where: { id: targetId } });
    res.json({ ok: true });
  });

  router.put('/users/:userId/devices', async (req: Request, res: Response): Promise<void> => {
    const parsed = assignDevicesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid device assignment payload' });
      return;
    }

    const userId = String(req.params.userId ?? '');
    const targetUser = await prisma.user.findUnique({ where: { id: userId } });
    if (!targetUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    await prisma.userDeviceAccess.deleteMany({ where: { userId } });
    if (parsed.data.devices.length > 0) {
      await prisma.userDeviceAccess.createMany({
        data: parsed.data.devices.map((item) => ({
          userId,
          deviceId: item.deviceId,
          canSend: item.canSend,
        })),
      });
    }

    const updated = await prisma.user.findUnique({
      where: { id: userId },
      include: { deviceAccess: { include: { device: true } } },
    });

    res.json({ user: updated ? sanitizeUser(updated) : null });
  });

  router.get('/devices', async (_req: Request, res: Response): Promise<void> => {
    try {
      const remote = (await gowa.listDevices()) as Array<{
        id?: string;
        display_name?: string;
        jid?: string;
        state?: string;
      }>;
      if (Array.isArray(remote)) {
        for (const item of remote) {
          if (item.id) {
            await prisma.device.upsert({
              where: { gowaDeviceId: item.id },
              update: {
                phoneJid: item.jid ?? null,
              },
              create: {
                gowaDeviceId: item.id,
                label: item.display_name || item.id,
                phoneJid: item.jid ?? null,
              },
            });
          }
        }
      }
    } catch {
      // Keep local devices list available even if GOWA is temporarily unreachable
    }

    const devices = await prisma.device.findMany({ orderBy: { createdAt: 'asc' } });
    res.json({ devices });
  });

  router.post('/devices', async (req: Request, res: Response): Promise<void> => {
    const parsed = createDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid device payload', details: parsed.error.flatten() });
      return;
    }

    await gowa.createDevice(parsed.data.gowaDeviceId);

    const device = await prisma.device.upsert({
      where: { gowaDeviceId: parsed.data.gowaDeviceId },
      update: { label: parsed.data.label },
      create: {
        gowaDeviceId: parsed.data.gowaDeviceId,
        label: parsed.data.label,
      },
    });

    res.status(201).json({ device });
  });

  router.delete('/devices/:id', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const device = await prisma.device.findUnique({ where: { id } });
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    try {
      await gowa.deleteDevice(device.gowaDeviceId);
    } catch {
      // Proceed to remove local DB record even if already removed in GOWA
    }

    await prisma.device.delete({ where: { id: device.id } });
    res.json({ ok: true });
  });

  // Enterprise GOWA Server Management (AES-256-GCM encrypted credentials)
  router.get('/servers', async (_req: Request, res: Response): Promise<void> => {
    const list = await prisma.gowaServer.findMany({ orderBy: { createdAt: 'asc' } });
    res.json({ servers: list.map((s) => sanitizeGowaServer(s, encryptionKey)) });
  });

  router.post('/servers', async (req: Request, res: Response): Promise<void> => {
    const parsed = createGowaServerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid GOWA server payload', details: parsed.error.flatten() });
      return;
    }

    const existing = await prisma.gowaServer.findMany();
    const shouldActivate = parsed.data.isActive || existing.length === 0;
    if (shouldActivate) {
      await prisma.gowaServer.updateMany({ data: { isActive: false } });
    }

    const normalizedUrl = parsed.data.baseUrl.replace(/\/+$/, '');
    const created = await prisma.gowaServer.create({
      data: {
        name: parsed.data.name,
        baseUrl: normalizedUrl,
        usernameEncrypted: parsed.data.username
          ? encryptSecret(parsed.data.username, encryptionKey)
          : '',
        passwordEncrypted: parsed.data.password
          ? encryptSecret(parsed.data.password, encryptionKey)
          : '',
        isActive: shouldActivate,
      },
    });

    notifyServerChanged();
    res.status(201).json({ server: sanitizeGowaServer(created, encryptionKey) });
  });

  router.patch('/servers/:id', async (req: Request, res: Response): Promise<void> => {
    const parsed = updateGowaServerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid GOWA server update payload' });
      return;
    }

    const id = String(req.params.id ?? '');
    const current = await prisma.gowaServer.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    if (parsed.data.isActive === true) {
      await prisma.gowaServer.updateMany({ data: { isActive: false } });
    }

    const updateData: {
      name?: string;
      baseUrl?: string;
      usernameEncrypted?: string;
      passwordEncrypted?: string;
      isActive?: boolean;
    } = {};

    if (parsed.data.name !== undefined) updateData.name = parsed.data.name;
    if (parsed.data.baseUrl !== undefined) {
      updateData.baseUrl = parsed.data.baseUrl.replace(/\/+$/, '');
    }
    if (parsed.data.username !== undefined && parsed.data.username.length > 0) {
      updateData.usernameEncrypted = encryptSecret(parsed.data.username, encryptionKey);
    }
    if (parsed.data.password !== undefined && parsed.data.password.length > 0) {
      updateData.passwordEncrypted = encryptSecret(parsed.data.password, encryptionKey);
    }
    if (parsed.data.isActive !== undefined) {
      updateData.isActive = parsed.data.isActive;
    }

    const updated = await prisma.gowaServer.update({
      where: { id },
      data: updateData,
    });

    notifyServerChanged();
    res.json({ server: sanitizeGowaServer(updated, encryptionKey) });
  });

  router.post('/servers/:id/activate', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const current = await prisma.gowaServer.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    await prisma.gowaServer.updateMany({ data: { isActive: false } });
    const updated = await prisma.gowaServer.update({
      where: { id },
      data: { isActive: true },
    });

    notifyServerChanged();
    res.json({ server: sanitizeGowaServer(updated, encryptionKey) });
  });

  router.post('/servers/:id/test', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const server = await prisma.gowaServer.findUnique({ where: { id } });
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    try {
      const username = server.usernameEncrypted
        ? decryptSecret(server.usernameEncrypted, encryptionKey)
        : '';
      const password = server.passwordEncrypted
        ? decryptSecret(server.passwordEncrypted, encryptionKey)
        : '';
      const testClient = createGowaClient({
        baseUrl: server.baseUrl,
        username,
        password,
      });
      const devices = await testClient.listDevices();
      const count = Array.isArray(devices) ? devices.length : 0;
      res.json({ ok: true, deviceCount: count, message: `Terhubung (${count} perangkat ditemukan)` });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal terhubung ke server GOWA',
      });
    }
  });

  router.delete('/servers/:id', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const current = await prisma.gowaServer.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    await prisma.gowaServer.delete({ where: { id } });

    if (current.isActive) {
      const remaining = await prisma.gowaServer.findMany({ orderBy: { createdAt: 'asc' } });
      if (remaining[0]) {
        await prisma.gowaServer.update({
          where: { id: remaining[0].id },
          data: { isActive: true },
        });
      }
    }

    notifyServerChanged();
    res.json({ ok: true });
  });

  return router;
}
