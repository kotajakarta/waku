import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp, type AppDependencies } from '../app.js';

interface MockUser {
  id: string;
  username: string;
  email: string;
  name: string;
  passwordHash: string;
  role: 'ADMIN' | 'USER';
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface MockDevice {
  id: string;
  gowaDeviceId: string;
  label: string;
  phoneJid: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockAccess {
  id: string;
  userId: string;
  deviceId: string;
  canSend: boolean;
  createdAt: Date;
}

function createFakeDeps(): {
  deps: AppDependencies;
  users: MockUser[];
  devices: MockDevice[];
  accesses: MockAccess[];
} {
  const now = new Date();
  const users: MockUser[] = [
    {
      id: 'u-admin',
      username: 'admin',
      email: 'admin@test.local',
      name: 'Admin User',
      passwordHash: bcrypt.hashSync('Admin123!', 4),
      role: 'ADMIN',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'u-agent',
      username: 'agent1',
      email: 'agent1@test.local',
      name: 'Agent One',
      passwordHash: bcrypt.hashSync('Agent123!', 4),
      role: 'USER',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'u-disabled',
      username: 'disabled',
      email: 'disabled@test.local',
      name: 'Disabled User',
      passwordHash: bcrypt.hashSync('Disabled123!', 4),
      role: 'USER',
      isActive: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const devices: MockDevice[] = [
    {
      id: 'd-1',
      gowaDeviceId: 'dev-main',
      label: 'Main Device',
      phoneJid: '628111111111@s.whatsapp.net',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const accesses: MockAccess[] = [
    { id: 'a-1', userId: 'u-agent', deviceId: 'd-1', canSend: true, createdAt: now },
  ];

  const prismaMock = {
    user: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const excludeId =
          typeof where.NOT === 'object' && where.NOT !== null
            ? (where.NOT as { id?: string }).id
            : undefined;
        if (Array.isArray(where.OR)) {
          return (
            users.find(
              (u) =>
                u.id !== excludeId &&
                (where.OR as Array<Record<string, string>>).some(
                  (cond) =>
                    (cond.username && u.username === cond.username) ||
                    (cond.email && u.email === cond.email)
                )
            ) ?? null
          );
        }
        return null;
      },
      findUnique: async ({ where }: { where: { id?: string; username?: string; email?: string } }) => {
        const found = users.find(
          (u) =>
            (where.id && u.id === where.id) ||
            (where.username && u.username === where.username) ||
            (where.email && u.email === where.email)
        );
        if (!found) return null;
        return {
          ...found,
          deviceAccess: accesses
            .filter((a) => a.userId === found.id)
            .map((a) => ({
              ...a,
              device: devices.find((d) => d.id === a.deviceId)!,
            })),
        };
      },
      findMany: async () =>
        users.map((u) => ({
          ...u,
          deviceAccess: accesses
            .filter((a) => a.userId === u.id)
            .map((a) => ({
              ...a,
              device: devices.find((d) => d.id === a.deviceId)!,
            })),
        })),
      create: async ({ data }: { data: Omit<MockUser, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const created: MockUser = {
          ...data,
          id: `u-${users.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        users.push(created);
        return { ...created, deviceAccess: [] };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MockUser> }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error('Not found');
        users[idx] = { ...users[idx]!, ...data, updatedAt: new Date() };
        return {
          ...users[idx]!,
          deviceAccess: accesses
            .filter((a) => a.userId === where.id)
            .map((a) => ({
              ...a,
              device: devices.find((d) => d.id === a.deviceId)!,
            })),
        };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error('Not found');
        const [removed] = users.splice(idx, 1);
        return removed!;
      },
    },
    device: {
      findMany: async () => devices,
      findUnique: async ({ where }: { where: { id?: string; gowaDeviceId?: string } }) =>
        devices.find(
          (d) =>
            (where.id && d.id === where.id) ||
            (where.gowaDeviceId && d.gowaDeviceId === where.gowaDeviceId)
        ) ?? null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { gowaDeviceId: string };
        create: { gowaDeviceId: string; label: string; phoneJid?: string | null };
        update: { label?: string; phoneJid?: string | null };
      }) => {
        const existing = devices.find((d) => d.gowaDeviceId === where.gowaDeviceId);
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const created: MockDevice = {
          id: `d-${devices.length + 1}`,
          gowaDeviceId: create.gowaDeviceId,
          label: create.label,
          phoneJid: create.phoneJid ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        devices.push(created);
        return created;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = devices.findIndex((d) => d.id === where.id);
        if (idx === -1) throw new Error('Not found');
        const [removed] = devices.splice(idx, 1);
        return removed!;
      },
    },
    userDeviceAccess: {
      findUnique: async ({
        where,
      }: {
        where: { userId_deviceId: { userId: string; deviceId: string } };
      }) =>
        accesses.find(
          (a) =>
            a.userId === where.userId_deviceId.userId &&
            a.deviceId === where.userId_deviceId.deviceId
        ) ?? null,
      deleteMany: async ({ where }: { where: { userId: string } }) => {
        for (let i = accesses.length - 1; i >= 0; i--) {
          if (accesses[i]!.userId === where.userId) accesses.splice(i, 1);
        }
        return { count: 1 };
      },
      createMany: async ({ data }: { data: Array<{ userId: string; deviceId: string; canSend: boolean }> }) => {
        for (const item of data) {
          accesses.push({
            id: `a-${accesses.length + 1}`,
            userId: item.userId,
            deviceId: item.deviceId,
            canSend: item.canSend,
            createdAt: new Date(),
          });
        }
        return { count: data.length };
      },
    },
    messageLog: {
      create: async () => ({ id: 'ml-1' }),
      findMany: async () => [],
    },
  };

  const gowaMock = {
    baseUrl: 'https://gowa.example.test',
    listDevices: async () => [{ id: 'dev-main', display_name: 'Main', state: 'logged_in', jid: '628111111111@s.whatsapp.net' }],
    createDevice: async (id: string) => ({ id, display_name: id, state: 'logged_out' }),
    deleteDevice: async () => ({ ok: true }),
    getDeviceStatus: async () => ({ device_id: 'dev-main', is_connected: true, is_logged_in: true }),
    getLoginQr: async () => ({ qr_link: 'https://gowa.example.test/qr.png', qr_duration: 30 }),
    logoutDevice: async () => ({ ok: true }),
    reconnectDevice: async () => ({ ok: true }),
    getChats: async () => ({ data: [], pagination: { limit: 50, offset: 0, total: 0 } }),
    getChatMessages: async () => ({ data: [], pagination: { limit: 50, offset: 0, total: 0 } }),
    sendMessage: async () => ({ message_id: 'msg-1', status: 'sent' }),
    sendImage: async () => ({ message_id: 'img-1', status: 'sent' }),
    sendFile: async () => ({ message_id: 'file-1', status: 'sent' }),
    reactMessage: async () => ({ status: 'ok' }),
    revokeMessage: async () => ({ status: 'ok' }),
    markMessageRead: async () => ({ status: 'ok' }),
    getContacts: async () => ({ data: [] }),
    getGroups: async () => ({ data: [] }),
    getAvatar: async () => ({ url: 'https://pps.whatsapp.net/avatar.jpg' }),
    updateAvatar: async () => ({ status: 'ok' }),
    fetchMedia: async () => ({ contentType: 'image/jpeg', buffer: Buffer.from('img') }),
  };

  return {
    deps: {
      prisma: prismaMock as unknown as AppDependencies['prisma'],
      gowa: gowaMock as unknown as AppDependencies['gowa'],
      jwtSecret: 'test-jwt-secret-key-at-least-32-chars!!',
    },
    users,
    devices,
    accesses,
  };
}

describe('Auth & Multi-User Admin API', () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const { deps } = createFakeDeps();
    app = createApp(deps);
  });

  it('logs in with valid credentials and returns user profile without passwordHash', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: 'Admin123!' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.user.username).toBe('admin');
    expect(res.body.user.role).toBe('ADMIN');
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('rejects login for deactivated user with 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'disabled', password: 'Disabled123!' });

    expect(res.status).toBe(401);
  });

  it('rejects non-admin user accessing /api/admin/users with 403', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'agent1', password: 'Agent123!' });

    const res = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${login.body.token as string}`);

    expect(res.status).toBe(403);
  });

  it('allows admin to create user and assign device access', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: 'Admin123!' });
    const token = login.body.token as string;

    const created = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: 'cs2',
        email: 'cs2@test.local',
        name: 'CS Dua',
        password: 'Password123!',
        role: 'USER',
      });

    expect(created.status).toBe(201);
    expect(created.body.user.username).toBe('cs2');
    expect(created.body.user.passwordHash).toBeUndefined();

    const assign = await request(app)
      .put(`/api/admin/users/${created.body.user.id as string}/devices`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        devices: [{ deviceId: 'd-1', canSend: false }],
      });

    expect(assign.status).toBe(200);
    expect(assign.body.user.deviceAccess).toHaveLength(1);
    expect(assign.body.user.deviceAccess[0].canSend).toBe(false);
  });

  it('allows authenticated user to update profile (name, username, email) and rejects duplicate username', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'agent1', password: 'Agent123!' });
    const token = login.body.token as string;

    const dup = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Agent One', username: 'admin', email: 'agent1@test.local' });
    expect(dup.status).toBe(409);

    const ok = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Agent Updated', username: 'agent_new', email: 'agent_new@test.local' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.username).toBe('agent_new');
    expect(ok.body.user.email).toBe('agent_new@test.local');
    expect(ok.body.user.name).toBe('Agent Updated');
    expect(ok.body.token).toBeTypeOf('string');
  });
});
