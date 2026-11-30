import { describe, it, expect } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp, type AppDependencies } from '../app.js';

function createDesktopFeaturesTestApp() {
  const now = new Date();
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
      id: 'u-viewer',
      username: 'viewer',
      email: 'viewer@test.local',
      name: 'Viewer',
      passwordHash: bcrypt.hashSync('Viewer123!', 4),
      role: 'USER' as const,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const devices = [
    {
      id: 'd-1',
      gowaDeviceId: 'dev-main',
      label: 'Main',
      phoneJid: '628111111111@s.whatsapp.net',
      createdAt: now,
      updatedAt: now,
    },
  ];
  const accesses = [
    { id: 'a-1', userId: 'u-viewer', deviceId: 'd-1', canSend: false, createdAt: now },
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
        const found = users.find((u) => u.id === where.id);
        if (!found) return null;
        return {
          ...found,
          deviceAccess: accesses
            .filter((a) => a.userId === found.id)
            .map((a) => ({ ...a, device: devices.find((d) => d.id === a.deviceId)! })),
        };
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
    },
    messageLog: {
      create: async () => ({ id: 'ml-1' }),
    },
    chatPreference: {
      upsert: async () => ({}),
    },
    savedContact: {
      findMany: async () => [],
    },
  } as unknown as AppDependencies['prisma'];

  const calls: string[] = [];

  const gowaMock = {
    baseUrl: 'http://gowa.internal:3000',
    sendVideo: async (_deviceId: string, payload: { phone: string; filename: string }) => {
      calls.push(`video:${payload.phone}:${payload.filename}`);
      return { message_id: 'vid-1' };
    },
    sendAudio: async (_deviceId: string, payload: { phone: string; filename: string }) => {
      calls.push(`audio:${payload.phone}:${payload.filename}`);
      return { message_id: 'aud-1' };
    },
    editMessage: async (
      _deviceId: string,
      messageId: string,
      payload: { phone: string; message: string }
    ) => {
      calls.push(`edit:${messageId}:${payload.message}`);
      return { ok: true };
    },
    getGroupInfo: async (_deviceId: string, groupId: string) => ({
      results: {
        JID: groupId,
        Name: 'Tim Proyek',
        Topic: 'Koordinasi harian',
        Participants: [
          { JID: '628111111111@s.whatsapp.net', DisplayName: 'Budi', IsAdmin: true },
          { JID: '628222222222@s.whatsapp.net', DisplayName: 'Siti', IsAdmin: false },
        ],
      },
    }),
    getChats: async () => ({
      data: [
        { jid: '628123456789@s.whatsapp.net', name: 'Budi', last_message_time: '2026-11-30T09:00:00Z' },
        { jid: '120363000111@g.us', name: 'Tim Proyek', last_message_time: '2026-11-30T08:00:00Z' },
      ],
    }),
    getChatMessages: async (_deviceId: string, chatJid: string, params: { search?: string }) => {
      calls.push(`search:${chatJid}:${params.search ?? ''}`);
      if (chatJid.endsWith('@g.us')) {
        return {
          data: [
            {
              id: 'g-1',
              content: 'Invoice proyek sudah dikirim',
              timestamp: '2026-11-30T08:30:00Z',
              sender_jid: '628222222222@s.whatsapp.net',
              sender_display_name: 'Siti',
              is_from_me: false,
            },
          ],
        };
      }
      return {
        data: [
          {
            id: 'p-1',
            content: 'Tolong cek invoice',
            timestamp: '2026-11-30T09:00:00Z',
            sender_jid: '628123456789@s.whatsapp.net',
            is_from_me: true,
          },
          {
            id: 'p-2',
            content: 'Tidak relevan',
            timestamp: '2026-11-30T09:01:00Z',
            sender_jid: '628123456789@s.whatsapp.net',
            is_from_me: false,
          },
        ],
      };
    },
    getContacts: async () => ({ results: { data: [] } }),
    getGroups: async () => ({ results: { data: [] } }),
    getNewsletters: async () => ({ results: { data: [] } }),
  } as unknown as AppDependencies['gowa'];

  const app = createApp({
    prisma: prismaMock,
    gowa: gowaMock,
    jwtSecret: 'test-jwt-secret-desktop-features',
  });

  return { app, calls };
}

describe('WhatsApp Desktop Feature Endpoints', () => {
  it('supports sendVideo, sendAudio, editMessage (with send auth), and getGroupInfo', async () => {
    const { app, calls } = createDesktopFeaturesTestApp();

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: 'Admin123!' });
    const adminToken = adminLogin.body.token as string;

    const viewerLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'viewer', password: 'Viewer123!' });
    const viewerToken = viewerLogin.body.token as string;

    // Read-only viewer cannot edit message or send video/audio
    const deniedEdit = await request(app)
      .post('/api/wa/dev-main/messages/m-1/edit')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ phone: '628123456789@s.whatsapp.net', message: 'Revisi' });
    expect(deniedEdit.status).toBe(403);

    // Invalid non-video MIME rejected
    const badVideo = await request(app)
      .post('/api/wa/dev-main/send/video')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('phone', '628123456789@s.whatsapp.net')
      .attach('video', Buffer.from('not-a-video'), {
        filename: 'test.txt',
        contentType: 'text/plain',
      });
    expect(badVideo.status).toBe(400);

    // Valid video upload
    const okVideo = await request(app)
      .post('/api/wa/dev-main/send/video')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('phone', '628123456789@s.whatsapp.net')
      .field('caption', 'Demo')
      .attach('video', Buffer.from('0000ftypmp42'), {
        filename: 'demo.mp4',
        contentType: 'video/mp4',
      });
    expect(okVideo.status).toBe(200);

    // Valid voice note upload
    const okAudio = await request(app)
      .post('/api/wa/dev-main/send/audio')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('phone', '628123456789@s.whatsapp.net')
      .attach('audio', Buffer.from('OggS-audio-data'), {
        filename: 'vn.ogg',
        contentType: 'audio/ogg',
      });
    expect(okAudio.status).toBe(200);

    // Edit message
    const okEdit = await request(app)
      .post('/api/wa/dev-main/messages/m-1/edit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phone: '628123456789@s.whatsapp.net', message: 'Halo revisi' });
    expect(okEdit.status).toBe(200);

    // Group info accessible to read-only viewer
    const groupRes = await request(app)
      .get(`/api/wa/dev-main/groups/${encodeURIComponent('120363000111@g.us')}/info`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(groupRes.status).toBe(200);
    expect(groupRes.body.group.participantCount).toBe(2);
    expect(groupRes.body.group.participants[0].isAdmin).toBe(true);

    // Invalid group JID rejected
    const badGroup = await request(app)
      .get(`/api/wa/dev-main/groups/${encodeURIComponent('628111111111@s.whatsapp.net')}/info`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(badGroup.status).toBe(400);

    expect(calls).toEqual([
      'video:628123456789@s.whatsapp.net:demo.mp4',
      'audio:628123456789@s.whatsapp.net:vn.ogg',
      'edit:m-1:Halo revisi',
    ]);
  });

  it('searches messages across chats with validation, auth, and rate limit', async () => {
    const { app, calls } = createDesktopFeaturesTestApp();
    const viewerLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'viewer', password: 'Viewer123!' });
    const viewerToken = viewerLogin.body.token as string;

    const unauth = await request(app).get('/api/wa/dev-main/search/messages?q=invoice');
    expect(unauth.status).toBe(401);

    const tooShort = await request(app)
      .get('/api/wa/dev-main/search/messages?q=a')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(tooShort.status).toBe(400);

    const tooLong = await request(app)
      .get(`/api/wa/dev-main/search/messages?q=${'x'.repeat(101)}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(tooLong.status).toBe(400);

    const ok = await request(app)
      .get('/api/wa/dev-main/search/messages?q=Invoice')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body.results.map((r: { messageId: string }) => r.messageId)).toEqual(['p-1', 'g-1']);
    expect(ok.body.results[0]).toMatchObject({
      chatJid: '628123456789@s.whatsapp.net',
      chatName: 'Budi',
      senderName: 'Anda',
      isFromMe: true,
    });
    expect(ok.body.results[1]).toMatchObject({ chatName: 'Tim Proyek', senderName: 'Siti' });
    expect(calls).toContain('search:120363000111@g.us:Invoice');

    // 30 requests/minute per user: 3 already used above (invalid ones count too)
    let lastStatus = 0;
    for (let i = 0; i < 30; i += 1) {
      const r = await request(app)
        .get('/api/wa/dev-main/search/messages?q=invoice')
        .set('Authorization', `Bearer ${viewerToken}`);
      lastStatus = r.status;
    }
    expect(lastStatus).toBe(429);
  });
});
