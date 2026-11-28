import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { signAuthToken } from '../lib/jwt.js';
import { encryptSecret } from '../lib/crypto.js';
import { createRequireAuth } from '../middleware/auth.js';

const loginSchema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1),
});

const initialSetupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  username: z.string().trim().min(3).max(50).regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(6).max(128),
  gowa: z
    .object({
      name: z.string().trim().max(100).optional(),
      baseUrl: z
        .string()
        .trim()
        .url()
        .refine((val) => val.startsWith('http://') || val.startsWith('https://'), {
          message: 'URL GOWA harus diawali http:// atau https://',
        }),
      username: z.string().trim().max(120).optional(),
      password: z.string().max(256).optional(),
      deviceId: z.string().trim().max(120).optional(),
    })
    .optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6).max(128),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  username: z.string().trim().min(3).max(50).regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email(),
});

export interface AuthRouterOptions {
  encryptionKey?: string;
  onGowaServerChanged?: () => void;
}

interface SafeUserResponse {
  id: string;
  username: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'USER';
  isActive: boolean;
  devices: Array<{
    id: string;
    gowaDeviceId: string;
    label: string;
    phoneJid: string | null;
    canSend: boolean;
  }>;
}

export function createAuthRouter(
  prisma: PrismaClient,
  jwtSecret: string,
  options: AuthRouterOptions = {}
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  const encryptionKey = options.encryptionKey || jwtSecret;

  async function buildUserProfile(userId: string): Promise<SafeUserResponse | null> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        deviceAccess: {
          include: { device: true },
        },
      },
    });
    if (!user) return null;

    let devices: SafeUserResponse['devices'];
    if (user.role === 'ADMIN') {
      const allDevices = await prisma.device.findMany({ orderBy: { createdAt: 'asc' } });
      devices = allDevices.map((d) => ({
        id: d.id,
        gowaDeviceId: d.gowaDeviceId,
        label: d.label,
        phoneJid: d.phoneJid,
        canSend: true,
      }));
    } else {
      devices = user.deviceAccess.map((a) => ({
        id: a.device.id,
        gowaDeviceId: a.device.gowaDeviceId,
        label: a.device.label,
        phoneJid: a.device.phoneJid,
        canSend: a.canSend,
      }));
    }

    return {
      id: user.id,
      username: user.username,
      email: user.email,
      name: user.name,
      role: user.role,
      isActive: user.isActive,
      devices,
    };
  }

  router.get('/setup-status', async (_req: Request, res: Response): Promise<void> => {
    const userCount = await prisma.user.count();
    res.json({ needsSetup: userCount === 0 });
  });

  router.post('/setup', async (req: Request, res: Response): Promise<void> => {
    const existingUsers = await prisma.user.count();
    if (existingUsers > 0) {
      res.status(403).json({ error: 'Setup awal sudah selesai. Silakan login dengan akun yang ada.' });
      return;
    }

    const parsed = initialSetupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nama, username (min 3 karakter tanpa spasi), dan password (min 6 karakter) wajib diisi',
      });
      return;
    }

    const { name, username, password, gowa } = parsed.data;
    const email = parsed.data.email?.trim() || `${username}@waku.local`;
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        name,
        username,
        email,
        passwordHash,
        role: 'ADMIN',
        isActive: true,
      },
    });

    if (gowa?.baseUrl) {
      const normalizedUrl = gowa.baseUrl.replace(/\/+$/, '');
      await prisma.gowaServer.updateMany({ data: { isActive: false } });
      await prisma.gowaServer.create({
        data: {
          name: gowa.name?.trim() || 'Primary GOWA',
          baseUrl: normalizedUrl,
          usernameEncrypted: gowa.username ? encryptSecret(gowa.username, encryptionKey) : '',
          passwordEncrypted: gowa.password ? encryptSecret(gowa.password, encryptionKey) : '',
          isActive: true,
        },
      });
      options.onGowaServerChanged?.();

      if (gowa.deviceId?.trim()) {
        await prisma.device.upsert({
          where: { gowaDeviceId: gowa.deviceId.trim() },
          update: {},
          create: {
            gowaDeviceId: gowa.deviceId.trim(),
            label: gowa.deviceId.trim(),
          },
        });
      }
    }

    const token = signAuthToken(
      { sub: user.id, username: user.username, role: user.role },
      jwtSecret
    );

    res.cookie('wa_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const profile = await buildUserProfile(user.id);
    res.status(201).json({ token, user: profile });
  });

  router.post('/login', async (req: Request, res: Response): Promise<void> => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username/email and password are required' });
      return;
    }

    const { identifier, password } = parsed.data;
    const user = await prisma.user.findFirst({
      where: {
        OR: [{ username: identifier }, { email: identifier }],
      },
    });

    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Invalid credentials or inactive account' });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials or inactive account' });
      return;
    }

    const token = signAuthToken(
      { sub: user.id, username: user.username, role: user.role },
      jwtSecret
    );

    res.cookie('wa_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const profile = await buildUserProfile(user.id);
    res.json({ token, user: profile });
  });

  router.get('/me', requireAuth, async (req: Request, res: Response): Promise<void> => {
    const profile = await buildUserProfile(req.authUser!.id);
    if (!profile) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ user: profile });
  });

  router.post('/logout', (_req: Request, res: Response): void => {
    res.clearCookie('wa_token');
    res.json({ ok: true });
  });

  router.patch('/profile', requireAuth, async (req: Request, res: Response): Promise<void> => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nama, username (min 3 karakter tanpa spasi), dan email valid wajib diisi',
      });
      return;
    }

    const userId = req.authUser!.id;
    const conflict = await prisma.user.findFirst({
      where: {
        NOT: { id: userId },
        OR: [{ username: parsed.data.username }, { email: parsed.data.email }],
      },
    });
    if (conflict) {
      res.status(409).json({ error: 'Username atau email sudah digunakan oleh akun lain' });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        name: parsed.data.name,
        username: parsed.data.username,
        email: parsed.data.email,
      },
    });

    const token = signAuthToken(
      { sub: updated.id, username: updated.username, role: updated.role },
      jwtSecret
    );

    res.cookie('wa_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const profile = await buildUserProfile(updated.id);
    res.json({ token, user: profile });
  });

  router.patch('/password', requireAuth, async (req: Request, res: Response): Promise<void> => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'New password must be at least 6 characters' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: req.authUser!.id } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!valid) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    res.json({ ok: true });
  });

  return router;
}
