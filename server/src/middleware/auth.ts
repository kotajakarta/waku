import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import { verifyAuthToken } from '../lib/jwt.js';

export interface AuthenticatedUser {
  id: string;
  username: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'USER';
  isActive: boolean;
}

export interface DeviceAccessContext {
  deviceDbId: string;
  gowaDeviceId: string;
  canSend: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      deviceAccess?: DeviceAccessContext;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = req.cookies?.wa_token as unknown;
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  const queryToken = req.query.token;
  if (typeof queryToken === 'string' && queryToken.length > 0) {
    return queryToken;
  }
  return null;
}

export function createRequireAuth(prisma: PrismaClient, jwtSecret: string): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    try {
      const claims = verifyAuthToken(token, jwtSecret);
      const user = await prisma.user.findUnique({ where: { id: claims.sub } });
      if (!user || !user.isActive) {
        res.status(401).json({ error: 'Account inactive or not found' });
        return;
      }

      req.authUser = {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        role: user.role,
        isActive: user.isActive,
      };
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.authUser.role !== 'ADMIN') {
    res.status(403).json({ error: 'Admin role required' });
    return;
  }
  next();
}

export function createRequireDeviceAccess(
  prisma: PrismaClient,
  options: { requireSend?: boolean } = {}
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const gowaDeviceId = String(req.params.deviceId ?? '').trim();
    if (!gowaDeviceId) {
      res.status(400).json({ error: 'deviceId is required' });
      return;
    }

    const device = await prisma.device.findUnique({ where: { gowaDeviceId } });
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    if (req.authUser.role === 'ADMIN') {
      req.deviceAccess = {
        deviceDbId: device.id,
        gowaDeviceId: device.gowaDeviceId,
        canSend: true,
      };
      next();
      return;
    }

    const access = await prisma.userDeviceAccess.findUnique({
      where: {
        userId_deviceId: {
          userId: req.authUser.id,
          deviceId: device.id,
        },
      },
    });

    if (!access) {
      res.status(403).json({ error: 'You do not have access to this device' });
      return;
    }

    if (options.requireSend && !access.canSend) {
      res.status(403).json({ error: 'You do not have permission to send messages on this device' });
      return;
    }

    req.deviceAccess = {
      deviceDbId: device.id,
      gowaDeviceId: device.gowaDeviceId,
      canSend: access.canSend,
    };
    next();
  };
}
