import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { encryptSecret, decryptSecret } from '../lib/crypto.js';
import { createApp, type AppDependencies } from '../app.js';

interface MockGowaServer {
  id: string;
  name: string;
  baseUrl: string;
  usernameEncrypted: string;
  passwordEncrypted: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

describe('Enterprise AES-256-GCM Crypto & GOWA Server Management API', () => {
  const secretKey = 'super-enterprise-secret-key-for-tests-32+bytes';

  it('encrypts and decrypts credentials with unique IVs and detects tampering', () => {
    const plain = 'my-super-secret-password!';
    const enc1 = encryptSecret(plain, secretKey);
    const enc2 = encryptSecret(plain, secretKey);

    expect(enc1).toMatch(/^v1:/);
    expect(enc1).not.toContain(plain);
    expect(enc1).not.toBe(enc2);
    expect(decryptSecret(enc1, secretKey)).toBe(plain);
    expect(decryptSecret(enc2, secretKey)).toBe(plain);

    const tampered = `${enc1.slice(0, -2)}AA`;
    expect(() => decryptSecret(tampered, secretKey)).toThrow();
  });

  let app: ReturnType<typeof createApp>;
  let servers: MockGowaServer[];
  let invalidatedCount: number;

  beforeEach(() => {
    const now = new Date();
    servers = [];
    invalidatedCount = 0;

    const users = [
      {
        id: 'u-admin',
        username: 'admin',
        email: 'admin@test.local',
        name: 'Admin',
        passwordHash: bcrypt.hashSync('Admin123!', 4),
        role: 'ADMIN' as const,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'u-user',
        username: 'agent',
        email: 'agent@test.local',
        name: 'Agent',
        passwordHash: bcrypt.hashSync('Agent123!', 4),
        role: 'USER' as const,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const prismaMock = {
      user: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          if (Array.isArray(where.OR)) {
            return (
              users.find((u) =>
                (where.OR as Array<Record<string, string>>).some(
                  (c) => (c.username && u.username === c.username) || (c.email && u.email === c.email)
                )
              ) ?? null
            );
          }
          return null;
        },
        findUnique: async ({ where }: { where: { id?: string } }) => {
          const u = users.find((x) => x.id === where.id);
          return u ? { ...u, deviceAccess: [] } : null;
        },
      },
      device: {
        findMany: async () => [],
      },
      gowaServer: {
        findMany: async () => [...servers],
        findUnique: async ({ where }: { where: { id: string } }) =>
          servers.find((s) => s.id === where.id) ?? null,
        updateMany: async ({ data }: { data: { isActive: boolean } }) => {
          for (const s of servers) s.isActive = data.isActive;
          return { count: servers.length };
        },
        create: async ({
          data,
        }: {
          data: Omit<MockGowaServer, 'id' | 'createdAt' | 'updatedAt'>;
        }) => {
          const created: MockGowaServer = {
            ...data,
            id: `srv-${servers.length + 1}`,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          servers.push(created);
          return created;
        },
        update: async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<MockGowaServer>;
        }) => {
          const idx = servers.findIndex((s) => s.id === where.id);
          if (idx === -1) throw new Error('Not found');
          servers[idx] = { ...servers[idx]!, ...data, updatedAt: new Date() };
          return servers[idx]!;
        },
        delete: async ({ where }: { where: { id: string } }) => {
          const idx = servers.findIndex((s) => s.id === where.id);
          if (idx === -1) throw new Error('Not found');
          const [removed] = servers.splice(idx, 1);
          return removed!;
        },
      },
    };

    app = createApp({
      prisma: prismaMock as unknown as AppDependencies['prisma'],
      gowa: { baseUrl: 'https://gowa.test' } as unknown as AppDependencies['gowa'],
      jwtSecret: secretKey,
      encryptionKey: secretKey,
      onGowaServerChanged: () => {
        invalidatedCount += 1;
      },
    });
  });

  async function loginAs(identifier: string, password: string): Promise<string> {
    const res = await request(app).post('/api/auth/login').send({ identifier, password });
    return res.body.token as string;
  }

  it('blocks non-admin from managing GOWA servers with 403', async () => {
    const token = await loginAs('agent', 'Agent123!');
    const res = await request(app)
      .get('/api/admin/servers')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('allows admin to add, edit, activate, and delete GOWA servers with encrypted credentials at rest', async () => {
    const token = await loginAs('admin', 'Admin123!');

    // Add server
    const createRes = await request(app)
      .post('/api/admin/servers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'GOWA Production',
        baseUrl: 'https://gowa.company.id/',
        username: 'gowaAdmin',
        password: 'UltraSecretPassword123',
        isActive: true,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.server.baseUrl).toBe('https://gowa.company.id');
    expect(createRes.body.server.password).toBeUndefined();
    expect(createRes.body.server.passwordEncrypted).toBeUndefined();
    expect(createRes.body.server.usernameEncrypted).toBeUndefined();
    expect(createRes.body.server.hasCredentials).toBe(true);
    expect(invalidatedCount).toBeGreaterThanOrEqual(1);

    // Verify encrypted at rest in DB
    expect(servers).toHaveLength(1);
    expect(servers[0]!.passwordEncrypted).toMatch(/^v1:/);
    expect(servers[0]!.passwordEncrypted).not.toContain('UltraSecretPassword123');
    expect(decryptSecret(servers[0]!.passwordEncrypted, secretKey)).toBe('UltraSecretPassword123');

    // Edit server without changing password
    const editRes = await request(app)
      .patch(`/api/admin/servers/${servers[0]!.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'GOWA Production Primary' });

    expect(editRes.status).toBe(200);
    expect(editRes.body.server.name).toBe('GOWA Production Primary');
    expect(decryptSecret(servers[0]!.passwordEncrypted, secretKey)).toBe('UltraSecretPassword123');

    // Delete server
    const delRes = await request(app)
      .delete(`/api/admin/servers/${servers[0]!.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(delRes.status).toBe(200);
    expect(servers).toHaveLength(0);
  });
});
