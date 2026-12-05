import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createCrmRouter } from '../routes/crm.js';
import { signAuthToken } from '../lib/jwt.js';
import { SseHub } from '../services/sseHub.js';
import type { GowaClient } from '../services/gowaClient.js';

interface MockLabel {
  id: string;
  deviceId: string;
  name: string;
  color: string;
  contactCount: number;
}

const JWT_SECRET = 'test-secret-crm-labels';

function createTestApp() {
  const labels: MockLabel[] = [
    { id: 'lbl-1', deviceId: 'dev-db-1', name: 'Donatur', color: '#10b981', contactCount: 3 },
    { id: 'lbl-2', deviceId: 'dev-db-1', name: 'Pengurus', color: '#ea580c', contactCount: 1 },
    { id: 'lbl-other', deviceId: 'dev-db-2', name: 'VIP', color: '#7c3aed', contactCount: 2 },
  ];

  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id?: string } }) =>
        where.id === 'u-1'
          ? { id: 'u-1', username: 'admin', email: 'a@b.c', name: 'Admin', role: 'ADMIN', isActive: true }
          : null,
    },
    device: {
      findUnique: async ({ where }: { where: { gowaDeviceId?: string } }) => {
        if (where.gowaDeviceId === 'gowa-1') {
          return { id: 'dev-db-1', gowaDeviceId: 'gowa-1', label: 'Main' };
        }
        if (where.gowaDeviceId === 'gowa-2') {
          return { id: 'dev-db-2', gowaDeviceId: 'gowa-2', label: 'Other' };
        }
        return null;
      },
    },
    contactLabel: {
      findFirst: async ({ where }: { where: { id?: string; deviceId?: string } }) =>
        labels.find((l) => l.id === where.id && l.deviceId === where.deviceId) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { name: string; color: string };
      }) => {
        const target = labels.find((l) => l.id === where.id);
        if (!target) throw new Error('Not found');
        const duplicate = labels.find(
          (l) => l.id !== target.id && l.deviceId === target.deviceId && l.name === data.name
        );
        if (duplicate) {
          const err = new Error('Unique constraint failed') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        target.name = data.name;
        target.color = data.color;
        return {
          id: target.id,
          deviceId: target.deviceId,
          name: target.name,
          color: target.color,
          _count: { contacts: target.contactCount },
        };
      },
    },
  } as unknown as PrismaClient;

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/wa', createCrmRouter(prisma, {} as GowaClient, new SseHub(), JWT_SECRET));

  const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);
  return { app, token, labels };
}

describe('CRM Labels PATCH endpoint', () => {
  let app: express.Express;
  let token: string;

  beforeEach(() => {
    const setup = createTestApp();
    app = setup.app;
    token = setup.token;
  });

  it('updates both label name and color and returns contactCount', async () => {
    const res = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-1')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Donatur Tetap', color: '#7c3aed' });

    expect(res.status).toBe(200);
    expect(res.body.label).toEqual({
      id: 'lbl-1',
      name: 'Donatur Tetap',
      color: '#7c3aed',
      contactCount: 3,
    });
  });

  it('preserves existing color when only name is updated', async () => {
    const res = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-1')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Donatur Baru' });

    expect(res.status).toBe(200);
    expect(res.body.label).toEqual({
      id: 'lbl-1',
      name: 'Donatur Baru',
      color: '#10b981',
      contactCount: 3,
    });
  });

  it('preserves existing name when only color is updated', async () => {
    const res = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-1')
      .set('Authorization', `Bearer ${token}`)
      .send({ color: '#e11d48' });

    expect(res.status).toBe(200);
    expect(res.body.label).toEqual({
      id: 'lbl-1',
      name: 'Donatur',
      color: '#e11d48',
      contactCount: 3,
    });
  });

  it('returns 409 when renaming to an existing label name on the same device', async () => {
    const res = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-1')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Pengurus', color: '#10b981' });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('sudah ada');
  });

  it('returns 400 for invalid hex color or empty payload', async () => {
    const invalidColor = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-1')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Valid', color: 'red' });
    expect(invalidColor.status).toBe(400);

    const emptyPayload = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-1')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(emptyPayload.status).toBe(400);
  });

  it('returns 404 when trying to edit a label belonging to another device (IDOR protection)', async () => {
    const res = await request(app)
      .patch('/api/wa/gowa-1/labels/lbl-other')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Hijacked', color: '#000000' });

    expect(res.status).toBe(404);
  });
});
