import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp, type AppDependencies } from '../app.js';

function setupGowaTestApp(): {
  app: ReturnType<typeof createApp>;
  sentMessages: Array<{ deviceId: string; phone: string; message: string }>;
  sentMediaReplies: Array<{ kind: string; phone: string; replyMessageId?: string }>;
  updatedAvatars: Array<{ deviceId: string; filename: string; mimetype: string; size: number }>;
} {
  const now = new Date();
  const sentMessages: Array<{ deviceId: string; phone: string; message: string }> = [];
  const sentMediaReplies: Array<{ kind: string; phone: string; replyMessageId?: string }> = [];
  const updatedAvatars: Array<{ deviceId: string; filename: string; mimetype: string; size: number }> = [];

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
      id: 'u-readonly',
      username: 'viewer',
      email: 'viewer@test.local',
      name: 'Viewer',
      passwordHash: bcrypt.hashSync('Viewer123!', 4),
      role: 'USER' as const,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'u-noaccess',
      username: 'outsider',
      email: 'outsider@test.local',
      name: 'Outsider',
      passwordHash: bcrypt.hashSync('Outsider123!', 4),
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
    { id: 'a-ro', userId: 'u-readonly', deviceId: 'd-1', canSend: false, createdAt: now },
  ];

  const chatPrefs: Array<{
    id: string;
    userId: string;
    deviceId: string;
    chatJid: string;
    isPinned: boolean;
    pinnedAt: Date | null;
    isArchived: boolean;
    markedUnread: boolean;
    lastReadAt: Date | null;
    updatedAt: Date;
  }> = [];

  const savedContacts: Array<{
    id: string;
    deviceId: string;
    jid: string;
    name: string;
    notes: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  const pinnedMessages: Array<{
    id: string;
    deviceId: string;
    chatJid: string;
    messageId: string;
    senderJid: string;
    senderName: string;
    content: string;
    mediaType: string | null;
    filename: string | null;
    messageTime: Date | null;
    note: string | null;
    pinnedByUserId: string;
    pinnedAt: Date;
  }> = [];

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
      findMany: async () => [],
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
      findMany: async () => [],
    },
    chatPreference: {
      findMany: async ({ where }: { where: { userId: string; deviceId: string } }) =>
        chatPrefs.filter((p) => p.userId === where.userId && p.deviceId === where.deviceId),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { userId_deviceId_chatJid: { userId: string; deviceId: string; chatJid: string } };
        create: {
          userId: string;
          deviceId: string;
          chatJid: string;
          isPinned?: boolean;
          pinnedAt?: Date | null;
          isArchived?: boolean;
          markedUnread?: boolean;
          lastReadAt?: Date | null;
        };
        update: {
          isPinned?: boolean;
          pinnedAt?: Date | null;
          isArchived?: boolean;
          markedUnread?: boolean;
          lastReadAt?: Date | null;
        };
      }) => {
        const key = where.userId_deviceId_chatJid;
        const existing = chatPrefs.find(
          (p) => p.userId === key.userId && p.deviceId === key.deviceId && p.chatJid === key.chatJid
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const created = {
          id: `cp-${chatPrefs.length + 1}`,
          userId: create.userId,
          deviceId: create.deviceId,
          chatJid: create.chatJid,
          isPinned: create.isPinned ?? false,
          pinnedAt: create.pinnedAt ?? null,
          isArchived: create.isArchived ?? false,
          markedUnread: create.markedUnread ?? false,
          lastReadAt: create.lastReadAt ?? null,
          updatedAt: new Date(),
        };
        chatPrefs.push(created);
        return created;
      },
    },
    savedContact: {
      findMany: async ({ where }: { where: { deviceId: string } }) =>
        savedContacts.filter((c) => c.deviceId === where.deviceId),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { deviceId_jid: { deviceId: string; jid: string } };
        create: { deviceId: string; jid: string; name: string; notes?: string | null };
        update: { name: string; notes?: string | null };
      }) => {
        const key = where.deviceId_jid;
        const existing = savedContacts.find(
          (c) => c.deviceId === key.deviceId && c.jid === key.jid
        );
        if (existing) {
          existing.name = update.name;
          if (update.notes !== undefined) existing.notes = update.notes;
          existing.updatedAt = new Date();
          return existing;
        }
        const created = {
          id: `sc-${savedContacts.length + 1}`,
          deviceId: create.deviceId,
          jid: create.jid,
          name: create.name,
          notes: create.notes ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        savedContacts.push(created);
        return created;
      },
      deleteMany: async ({ where }: { where: { deviceId: string; jid: string } }) => {
        for (let i = savedContacts.length - 1; i >= 0; i--) {
          if (savedContacts[i]!.deviceId === where.deviceId && savedContacts[i]!.jid === where.jid) {
            savedContacts.splice(i, 1);
          }
        }
        return { count: 1 };
      },
    },
    pinnedMessage: {
      findMany: async ({
        where,
      }: {
        where: { deviceId: string; chatJid: string };
      }) =>
        pinnedMessages
          .filter((p) => p.deviceId === where.deviceId && p.chatJid === where.chatJid)
          .sort((a, b) => b.pinnedAt.getTime() - a.pinnedAt.getTime())
          .map((p) => {
            const u = users.find((user) => user.id === p.pinnedByUserId);
            return {
              ...p,
              pinnedByUser: u
                ? { id: u.id, name: u.name, username: u.username }
                : { id: p.pinnedByUserId, name: 'Unknown', username: 'unknown' },
            };
          }),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { deviceId_chatJid_messageId: { deviceId: string; chatJid: string; messageId: string } };
        create: {
          deviceId: string;
          chatJid: string;
          messageId: string;
          senderJid?: string;
          senderName?: string;
          content?: string;
          mediaType?: string | null;
          filename?: string | null;
          messageTime?: Date | null;
          note?: string | null;
          pinnedByUserId: string;
        };
        update: {
          senderJid?: string;
          senderName?: string;
          content?: string;
          mediaType?: string | null;
          filename?: string | null;
          messageTime?: Date | null;
          note?: string | null;
          pinnedByUserId?: string;
          pinnedAt?: Date;
        };
      }) => {
        const key = where.deviceId_chatJid_messageId;
        const existing = pinnedMessages.find(
          (p) =>
            p.deviceId === key.deviceId &&
            p.chatJid === key.chatJid &&
            p.messageId === key.messageId
        );
        const attachUser = (rec: (typeof pinnedMessages)[number]) => {
          const u = users.find((user) => user.id === rec.pinnedByUserId);
          return {
            ...rec,
            pinnedByUser: u
              ? { id: u.id, name: u.name, username: u.username }
              : { id: rec.pinnedByUserId, name: 'Unknown', username: 'unknown' },
          };
        };
        if (existing) {
          Object.assign(existing, update, { pinnedAt: update.pinnedAt ?? new Date() });
          return attachUser(existing);
        }
        const created = {
          id: `pm-${pinnedMessages.length + 1}`,
          deviceId: create.deviceId,
          chatJid: create.chatJid,
          messageId: create.messageId,
          senderJid: create.senderJid ?? '',
          senderName: create.senderName ?? '',
          content: create.content ?? '',
          mediaType: create.mediaType ?? null,
          filename: create.filename ?? null,
          messageTime: create.messageTime ?? null,
          note: create.note ?? null,
          pinnedByUserId: create.pinnedByUserId,
          pinnedAt: new Date(),
        };
        pinnedMessages.push(created);
        return attachUser(created);
      },
      deleteMany: async ({
        where,
      }: {
        where: { deviceId: string; chatJid: string; messageId: string };
      }) => {
        let count = 0;
        for (let i = pinnedMessages.length - 1; i >= 0; i--) {
          const p = pinnedMessages[i]!;
          if (
            p.deviceId === where.deviceId &&
            p.chatJid === where.chatJid &&
            p.messageId === where.messageId
          ) {
            pinnedMessages.splice(i, 1);
            count += 1;
          }
        }
        return { count };
      },
    },
  };

  const staleFutureChatTime = new Date(Date.now() + 15_000).toISOString();
  const gowaMock = {
    baseUrl: 'https://gowa.example.test',
    listDevices: async () => [],
    createDevice: async (id: string) => ({ id }),
    deleteDevice: async () => ({ ok: true }),
    getDeviceStatus: async () => ({ device_id: 'dev-main', is_connected: true, is_logged_in: true }),
    getLoginQr: async () => ({ qr_link: 'https://gowa.example.test/qr.png', qr_duration: 30 }),
    logoutDevice: async () => ({ ok: true }),
    reconnectDevice: async () => ({ ok: true }),
    getChats: async () => ({
      data: [
        { jid: '628123456@s.whatsapp.net', name: 'Ait Hendi', last_message_time: '2026-11-28T02:00:00Z' },
        {
          jid: '628999000111@s.whatsapp.net',
          name: 'Stale Unread Contact',
          last_message_time: staleFutureChatTime,
          unread_count: 3,
        },
        { jid: '120363367494139018@g.us', name: 'Group 120363367494139018', last_message_time: '2026-11-28T01:50:00Z' },
        { jid: '120363170549284924@newsletter', name: 'Newsletter 120363170549284924', last_message_time: '2026-11-28T01:40:00Z' },
      ],
      pagination: { limit: 50, offset: 0, total: 4 },
    }),
    getChatMessages: async (_deviceId: string, chatJid: string) => {
      if (chatJid === '120363367494139018@g.us') {
        return {
          data: [
            {
              id: 'm-orig-1',
              chat_jid: chatJid,
              sender_jid: '628123456@s.whatsapp.net',
              content: 'Pesan asli yang dibalas',
              is_from_me: false,
            },
            {
              id: 'm-reply-1',
              chat_jid: chatJid,
              sender_jid: '628999@s.whatsapp.net',
              content: 'Siap, diterima',
              is_from_me: true,
              context_metadata: JSON.stringify({
                replied_to_id: 'm-orig-1',
                replied_to_sender: '628123456@s.whatsapp.net',
              }),
            },
          ],
          pagination: { limit: 50, offset: 0, total: 2 },
        };
      }
      return {
        data: [{ id: 'm1', chat_jid: '628123456@s.whatsapp.net', sender_jid: '628123456@s.whatsapp.net', content: 'Halo', is_from_me: false }],
        pagination: { limit: 50, offset: 0, total: 1 },
      };
    },
    sendMessage: async (deviceId: string, payload: { phone: string; message: string }) => {
      sentMessages.push({ deviceId, phone: payload.phone, message: payload.message });
      return { message_id: 'm-sent-1', status: 'sent' };
    },
    sendImage: async (_deviceId: string, payload: { phone: string; replyMessageId?: string }) => {
      sentMediaReplies.push({ kind: 'image', phone: payload.phone, replyMessageId: payload.replyMessageId });
      return { message_id: 'img-1', status: 'sent' };
    },
    sendFile: async (_deviceId: string, payload: { phone: string; replyMessageId?: string }) => {
      sentMediaReplies.push({ kind: 'file', phone: payload.phone, replyMessageId: payload.replyMessageId });
      return { message_id: 'file-1', status: 'sent' };
    },
    sendVideo: async (_deviceId: string, payload: { phone: string; replyMessageId?: string }) => {
      sentMediaReplies.push({ kind: 'video', phone: payload.phone, replyMessageId: payload.replyMessageId });
      return { message_id: 'vid-1', status: 'sent' };
    },
    reactMessage: async () => ({ status: 'ok' }),
    revokeMessage: async () => ({ status: 'ok' }),
    markMessageRead: async () => ({ status: 'ok' }),
    sendChatPresence: async () => ({ status: 'ok' }),
    getContacts: async () => ({
      data: [{ jid: '628123456@s.whatsapp.net', name: 'Hc Lukman H. SIT' }],
    }),
    getGroups: async () => ({
      data: [{ JID: '120363367494139018@g.us', Name: 'PONTREN Jakarta Timur' }],
    }),
    getNewsletters: async () => ({
      data: [
        {
          id: '120363170549284924@newsletter',
          thread_metadata: { name: { text: 'PERSIB' } },
        },
      ],
    }),
    getAvatar: async () => ({ url: 'https://pps.whatsapp.net/pic.jpg' }),
    updateAvatar: async (
      deviceId: string,
      payload: { file: Buffer; filename: string; mimetype: string }
    ) => {
      updatedAvatars.push({
        deviceId,
        filename: payload.filename,
        mimetype: payload.mimetype,
        size: payload.file.length,
      });
      return { status: 'ok', message: 'Avatar updated' };
    },
    downloadMessageMedia: async (_deviceId: string, messageId: string, _phone: string) => {
      if (messageId === 'm-video-1') {
        return {
          message_id: messageId,
          file_url: 'https://gowa.example.test/statics/media/clip-demo.mp4',
          file_path: 'statics/media/clip-demo.mp4',
          filename: 'clip-demo.mp4',
          media_type: 'video',
        };
      }
      return {
        message_id: messageId,
        file_url: 'https://gowa.example.test/statics/media/decrypted-doc-no-ext',
        file_path: 'statics/media/decrypted-doc-no-ext',
      };
    },
    fetchMedia: async (url: string) => {
      if (url.includes('clip-demo.mp4')) {
        // Real GOWA returns application/octet-stream for MP4 files with ftypmp42 header
        const mp4Bytes = Buffer.concat([
          Buffer.from('00000018667479706d70343200000000', 'hex'),
          Buffer.from('0123456789abcdef'),
        ]);
        return { contentType: 'application/octet-stream', buffer: mp4Bytes };
      }
      if (url.includes('doc-no-ext')) {
        return { contentType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
      }
      return { contentType: 'image/png', buffer: Buffer.from('PNG') };
    },
  };

  const app = createApp({
    prisma: prismaMock as unknown as AppDependencies['prisma'],
    gowa: gowaMock as unknown as AppDependencies['gowa'],
    jwtSecret: 'test-jwt-secret-key-at-least-32-chars!!',
  });

  return { app, sentMessages, sentMediaReplies, updatedAvatars };
}

describe('GOWA Proxy, IDOR & SSRF Guards', () => {
  let app: ReturnType<typeof createApp>;
  let sentMessages: Array<{ deviceId: string; phone: string; message: string }>;
  let sentMediaReplies: Array<{ kind: string; phone: string; replyMessageId?: string }>;
  let updatedAvatars: Array<{ deviceId: string; filename: string; mimetype: string; size: number }>;

  beforeEach(() => {
    const setup = setupGowaTestApp();
    app = setup.app;
    sentMessages = setup.sentMessages;
    sentMediaReplies = setup.sentMediaReplies;
    updatedAvatars = setup.updatedAvatars;
  });

  async function loginAs(identifier: string, password: string): Promise<string> {
    const res = await request(app).post('/api/auth/login').send({ identifier, password });
    return res.body.token as string;
  }

  it('blocks user without device access (IDOR) with 403', async () => {
    const token = await loginAs('outsider', 'Outsider123!');
    const res = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('allows read-only user to view chats but blocks sending message with 403', async () => {
    const token = await loginAs('viewer', 'Viewer123!');

    const chatsRes = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    expect(chatsRes.status).toBe(200);
    expect(chatsRes.body.results.data).toHaveLength(4);

    const sendRes = await request(app)
      .post('/api/wa/dev-main/send/message')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '628123456@s.whatsapp.net', message: 'Test' });
    expect(sendRes.status).toBe(403);
    expect(sentMessages).toHaveLength(0);
  });

  it('allows admin to send message through GOWA', async () => {
    const token = await loginAs('admin', 'Admin123!');
    const res = await request(app)
      .post('/api/wa/dev-main/send/message')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '628123456@s.whatsapp.net', message: 'Halo dunia' });

    expect(res.status).toBe(200);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]?.message).toBe('Halo dunia');
  });

  it('rejects SSRF media proxy URLs outside allowed hosts with 400', async () => {
    const token = await loginAs('admin', 'Admin123!');
    const res = await request(app)
      .get('/api/wa/dev-main/media')
      .query({ url: 'http://169.254.169.254/latest/meta-data/' })
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });

  it('sets Content-Disposition with preserved filename and inferred extension when downloading media', async () => {
    const token = await loginAs('admin', 'Admin123!');

    const withExt = await request(app)
      .get('/api/wa/dev-main/media')
      .query({
        url: 'https://gowa.example.test/statics/media/abc123',
        download: '1',
        filename: 'Laporan Keuangan.pdf',
      })
      .set('Authorization', `Bearer ${token}`);

    expect(withExt.status).toBe(200);
    expect(withExt.headers['content-disposition']).toContain('attachment;');
    expect(withExt.headers['content-disposition']).toContain('filename="Laporan Keuangan.pdf"');

    const inferredExt = await request(app)
      .get('/api/wa/dev-main/media')
      .query({
        url: 'https://gowa.example.test/statics/media/doc-no-ext',
        download: '1',
        filename: '../surat_resmi',
      })
      .set('Authorization', `Bearer ${token}`);

    expect(inferredExt.status).toBe(200);
    expect(inferredExt.headers['content-disposition']).toContain('filename="surat_resmi.pdf"');
  });

  it('downloads decrypted message media via GOWA /message/:id/download with preserved PDF filename', async () => {
    const token = await loginAs('admin', 'Admin123!');

    const res = await request(app)
      .get('/api/wa/dev-main/messages/m-pdf-1/media')
      .query({
        phone: '628123456@s.whatsapp.net',
        filename: 'Laporan_2026.pdf',
        download: '1',
      })
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('attachment;');
    expect(res.headers['content-disposition']).toContain('filename="Laporan_2026.pdf"');
    expect(Buffer.from(res.body).toString('utf8')).toBe('%PDF-1.4');
  });

  it('serves PDF media inline with CSP allowing self/blob frames for in-app preview', async () => {
    const token = await loginAs('admin', 'Admin123!');

    const res = await request(app)
      .get('/api/wa/dev-main/messages/m-pdf-1/media')
      .query({
        phone: '628123456@s.whatsapp.net',
        filename: 'Laporan_2026.pdf',
      })
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('inline;');
    expect(res.headers['content-security-policy']).toContain("frame-src 'self' blob:");
  });

  it('enriches chat names from GOWA contacts, groups, and newsletters', async () => {
    const token = await loginAs('admin', 'Admin123!');

    const res = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const byJid = new Map<string, string>(
      (res.body.results.data as Array<{ jid: string; name: string }>).map((c) => [c.jid, c.name])
    );
    expect(byJid.get('628123456@s.whatsapp.net')).toBe('Hc Lukman H. SIT');
    expect(byJid.get('120363367494139018@g.us')).toBe('PONTREN Jakarta Timur');
    expect(byJid.get('120363170549284924@newsletter')).toBe('PERSIB');
  });

  it('pins a chat and returns pinned chats first in GET /chats', async () => {
    const token = await loginAs('admin', 'Admin123!');

    const pinRes = await request(app)
      .patch('/api/wa/dev-main/chats/120363170549284924%40newsletter/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ isPinned: true });

    expect(pinRes.status).toBe(200);
    expect(pinRes.body.preference.isPinned).toBe(true);

    const chatsRes = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);

    expect(chatsRes.status).toBe(200);
    const list = chatsRes.body.results.data as Array<{ jid: string; is_pinned?: boolean }>;
    expect(list[0]?.jid).toBe('120363170549284924@newsletter');
    expect(list[0]?.is_pinned).toBe(true);
  });

  it('tracks unread state via lastReadAt and markRead preference', async () => {
    const token = await loginAs('admin', 'Admin123!');

    // Mark chat as read at an older timestamp than its last_message_time (2026-11-28T02:00:00Z)
    const oldReadRes = await request(app)
      .patch('/api/wa/dev-main/chats/628123456%40s.whatsapp.net/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ lastReadAt: '2026-11-28T01:00:00Z', markedUnread: false });
    expect(oldReadRes.status).toBe(200);

    const beforeOpen = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    const unreadChat = (beforeOpen.body.results.data as Array<{ jid: string; is_unread?: boolean; unread_count?: number }>).find(
      (c) => c.jid === '628123456@s.whatsapp.net'
    );
    expect(unreadChat?.is_unread).toBe(true);
    expect(unreadChat?.unread_count).toBeGreaterThanOrEqual(1);

    // Mark as read now
    const readNowRes = await request(app)
      .patch('/api/wa/dev-main/chats/628123456%40s.whatsapp.net/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ markRead: true });
    expect(readNowRes.status).toBe(200);

    const afterOpen = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    const readChat = (afterOpen.body.results.data as Array<{ jid: string; is_unread?: boolean; unread_count?: number }>).find(
      (c) => c.jid === '628123456@s.whatsapp.net'
    );
    expect(readChat?.is_unread).toBe(false);
    expect(readChat?.unread_count).toBe(0);
  });

  it('saves a new contact and prioritizes saved contact name in GET /chats and GET /contacts', async () => {
    const token = await loginAs('admin', 'Admin123!');

    const saveRes = await request(app)
      .post('/api/wa/dev-main/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        jid: '628123456@s.whatsapp.net',
        name: 'Budi VIP Client',
        notes: 'PIC Pengadaan',
      });

    expect(saveRes.status).toBe(201);
    expect(saveRes.body.contact.name).toBe('Budi VIP Client');

    const chatsRes = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    const found = (
      chatsRes.body.results.data as Array<{
        jid: string;
        name: string;
        is_saved_contact?: boolean;
        contact_notes?: string | null;
      }>
    ).find((c) => c.jid === '628123456@s.whatsapp.net');
    expect(found?.name).toBe('Budi VIP Client');
    expect(found?.is_saved_contact).toBe(true);
    expect(found?.contact_notes).toBe('PIC Pengadaan');

    const contactsRes = await request(app)
      .get('/api/wa/dev-main/contacts')
      .set('Authorization', `Bearer ${token}`);
    const inDir = (contactsRes.body.results.data as Array<{ jid: string; name: string }>).find(
      (c) => c.jid === '628123456@s.whatsapp.net'
    );
    expect(inDir?.name).toBe('Budi VIP Client');
  });

  it('sends typing presence for authorized sender and blocks read-only user or invalid action', async () => {
    const adminToken = await loginAs('admin', 'Admin123!');
    const viewerToken = await loginAs('viewer', 'Viewer123!');

    const okRes = await request(app)
      .post('/api/wa/dev-main/send/presence')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phone: '628123456@s.whatsapp.net', action: 'start' });
    expect(okRes.status).toBe(200);

    const badRes = await request(app)
      .post('/api/wa/dev-main/send/presence')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phone: '628123456@s.whatsapp.net', action: 'invalid' });
    expect(badRes.status).toBe(400);

    const forbiddenRes = await request(app)
      .post('/api/wa/dev-main/send/presence')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ phone: '628123456@s.whatsapp.net', action: 'start' });
    expect(forbiddenRes.status).toBe(403);
  });

  it('allows blob: URLs in CSP img-src and media-src for local media previews', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    const csp = String(res.headers['content-security-policy'] ?? '');
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("media-src 'self' data: blob:");
  });

  it('does not mark a chat as unread after sending an outgoing message', async () => {
    const token = await loginAs('admin', 'Admin123!');

    // Previously read at an older timestamp
    await request(app)
      .patch('/api/wa/dev-main/chats/628123456%40s.whatsapp.net/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ lastReadAt: '2026-11-28T01:00:00Z', markedUnread: false });

    // Send outgoing message
    const sendRes = await request(app)
      .post('/api/wa/dev-main/send/message')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '628123456@s.whatsapp.net', message: 'Halo balik' });
    expect(sendRes.status).toBe(200);

    // Chat must NOT appear unread due to our own outgoing message
    const chatsRes = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    const chat = (
      chatsRes.body.results.data as Array<{ jid: string; is_unread?: boolean; unread_count?: number }>
    ).find((c) => c.jid === '628123456@s.whatsapp.net');
    expect(chat?.is_unread).toBe(false);
    expect(chat?.unread_count).toBe(0);
  });

  it('infers video/mp4 Content-Type and supports HTTP Range requests (206/416) for video playback', async () => {
    const token = await loginAs('admin', 'Admin123!');

    // Full request: should infer video/mp4 instead of application/octet-stream and advertise Accept-Ranges
    const fullRes = await request(app)
      .get('/api/wa/dev-main/messages/m-video-1/media')
      .query({ phone: '628123456@s.whatsapp.net', filename: 'clip-demo.mp4' })
      .set('Authorization', `Bearer ${token}`);

    expect(fullRes.status).toBe(200);
    expect(fullRes.headers['content-type']).toContain('video/mp4');
    expect(fullRes.headers['accept-ranges']).toBe('bytes');
    expect(fullRes.headers['content-length']).toBe('32');

    // Partial Range request (bytes=0-7)
    const partialRes = await request(app)
      .get('/api/wa/dev-main/messages/m-video-1/media')
      .query({ phone: '628123456@s.whatsapp.net', filename: 'clip-demo.mp4' })
      .set('Authorization', `Bearer ${token}`)
      .set('Range', 'bytes=0-7');

    expect(partialRes.status).toBe(206);
    expect(partialRes.headers['content-type']).toContain('video/mp4');
    expect(partialRes.headers['accept-ranges']).toBe('bytes');
    expect(partialRes.headers['content-range']).toBe('bytes 0-7/32');
    expect(partialRes.headers['content-length']).toBe('8');
    expect(Buffer.from(partialRes.body).toString('hex')).toBe('0000001866747970');

    // Open-ended Range request (bytes=16-)
    const openRes = await request(app)
      .get('/api/wa/dev-main/messages/m-video-1/media')
      .query({ phone: '628123456@s.whatsapp.net', filename: 'clip-demo.mp4' })
      .set('Authorization', `Bearer ${token}`)
      .set('Range', 'bytes=16-');

    expect(openRes.status).toBe(206);
    expect(openRes.headers['content-range']).toBe('bytes 16-31/32');
    expect(openRes.headers['content-length']).toBe('16');
    expect(Buffer.from(openRes.body).toString('utf8')).toBe('0123456789abcdef');

    // Unsatisfiable Range request
    const badRangeRes = await request(app)
      .get('/api/wa/dev-main/messages/m-video-1/media')
      .query({ phone: '628123456@s.whatsapp.net', filename: 'clip-demo.mp4' })
      .set('Authorization', `Bearer ${token}`)
      .set('Range', 'bytes=9999-');

    expect(badRangeRes.status).toBe(416);
    expect(badRangeRes.headers['content-range']).toBe('bytes */32');
  });

  it('allows authorized user to update WhatsApp profile photo and enforces permission & magic-byte validation', async () => {
    const adminToken = await loginAs('admin', 'Admin123!');
    const readOnlyToken = await loginAs('viewer', 'Viewer123!');

    // Valid PNG magic bytes header
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);

    // Read-only agent must be rejected (403)
    const forbiddenRes = await request(app)
      .post('/api/wa/dev-main/avatar')
      .set('Authorization', `Bearer ${readOnlyToken}`)
      .attach('avatar', validPng, { filename: 'photo.png', contentType: 'image/png' });
    expect(forbiddenRes.status).toBe(403);

    // Missing file must be rejected (400)
    const missingRes = await request(app)
      .post('/api/wa/dev-main/avatar')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(missingRes.status).toBe(400);

    // Spoofed file (HTML disguised as .png) must be rejected by magic bytes check (400)
    const spoofedRes = await request(app)
      .post('/api/wa/dev-main/avatar')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('avatar', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'evil.png',
        contentType: 'image/png',
      });
    expect(spoofedRes.status).toBe(400);

    // Valid PNG upload succeeds and forwards to GOWA
    const okRes = await request(app)
      .post('/api/wa/dev-main/avatar')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('avatar', validPng, { filename: 'my-photo.png', contentType: 'image/png' });
    expect(okRes.status).toBe(200);
    expect(updatedAvatars).toHaveLength(1);
    expect(updatedAvatars[0]).toMatchObject({
      deviceId: 'dev-main',
      mimetype: 'image/png',
      size: validPng.length,
    });
  });

  it('keeps chat read even when GOWA still reports stale unread_count or slight future clock skew', async () => {
    const token = await loginAs('admin', 'Admin123!');

    // Initial fetch: GOWA reports unread_count: 3 with timestamp slightly ahead of local clock
    const beforeRes = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    const beforeChat = (
      beforeRes.body.results.data as Array<{
        jid: string;
        last_message_time: string;
        is_unread?: boolean;
        unread_count?: number;
      }>
    ).find((c) => c.jid === '628999000111@s.whatsapp.net');
    expect(beforeChat?.is_unread).toBe(true);
    expect(beforeChat?.unread_count).toBe(3);

    // User reads the chat (sends markRead + lastReadAt matching the chat's last_message_time)
    const markRes = await request(app)
      .patch('/api/wa/dev-main/chats/628999000111%40s.whatsapp.net/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        markRead: true,
        markedUnread: false,
        lastReadAt: beforeChat!.last_message_time,
      });
    expect(markRes.status).toBe(200);

    // Subsequent poll: GOWA still returns stale unread_count: 3, but chat must remain read
    const afterRes = await request(app)
      .get('/api/wa/dev-main/chats')
      .set('Authorization', `Bearer ${token}`);
    const afterChat = (
      afterRes.body.results.data as Array<{
        jid: string;
        is_unread?: boolean;
        unread_count?: number;
      }>
    ).find((c) => c.jid === '628999000111@s.whatsapp.net');
    expect(afterChat?.is_unread).toBe(false);
    expect(afterChat?.unread_count).toBe(0);
  });

  it('supports pinning, listing, and unpinning important messages per chat with device authorization', async () => {
    const adminToken = await loginAs('admin', 'Admin123!');
    const viewerToken = await loginAs('viewer', 'Viewer123!');
    const outsiderToken = await loginAs('outsider', 'Outsider123!');
    const chatJidEncoded = encodeURIComponent('120363000111@g.us');

    // Outsider without device access must be rejected (403)
    const deniedList = await request(app)
      .get(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(deniedList.status).toBe(403);

    const deniedCreate = await request(app)
      .post(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ messageId: 'm-1', content: 'Penting' });
    expect(deniedCreate.status).toBe(403);

    // Invalid payload (missing messageId) must be rejected (400)
    const invalidRes = await request(app)
      .post(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ messageId: '', content: 'Tidak valid' });
    expect(invalidRes.status).toBe(400);

    // Admin pins two important messages in a group
    const pin1 = await request(app)
      .post(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        messageId: 'm-important-1',
        senderJid: '628111111111@s.whatsapp.net',
        senderName: 'Budi',
        content: 'Nomor rekening proyek: 1234567890',
        messageTime: '2026-11-29T10:00:00.000Z',
        note: 'Rekening transfer',
      });
    expect(pin1.status).toBe(201);
    expect(pin1.body.pin.messageId).toBe('m-important-1');
    expect(pin1.body.pin.pinnedByUser.username).toBe('admin');

    const pin2 = await request(app)
      .post(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        messageId: 'm-important-2',
        senderJid: '628222222222@s.whatsapp.net',
        senderName: 'Siti',
        content: 'Jadwal meeting Senin jam 09:00 WIB',
        mediaType: 'image',
        filename: 'jadwal.png',
      });
    expect(pin2.status).toBe(201);
    expect(pin2.body.pin.pinnedByUser.username).toBe('viewer');

    // Shared across users on the same device: viewer sees both pins
    const listRes = await request(app)
      .get(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.pins).toHaveLength(2);
    expect(listRes.body.pins.map((p: { messageId: string }) => p.messageId)).toContain(
      'm-important-1'
    );
    expect(listRes.body.pins.map((p: { messageId: string }) => p.messageId)).toContain(
      'm-important-2'
    );

    // Unpin one message
    const delRes = await request(app)
      .delete(`/api/wa/dev-main/chats/${chatJidEncoded}/pins/m-important-1`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const afterDel = await request(app)
      .get(`/api/wa/dev-main/chats/${chatJidEncoded}/pins`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterDel.status).toBe(200);
    expect(afterDel.body.pins).toHaveLength(1);
    expect(afterDel.body.pins[0].messageId).toBe('m-important-2');
  });

  it('extracts quoted_message_id and quoted_sender metadata from GOWA context_metadata', async () => {
    const adminToken = await loginAs('admin', 'Admin123!');
    const groupJid = encodeURIComponent('120363367494139018@g.us');

    const res = await request(app)
      .get(`/api/wa/dev-main/chats/${groupJid}/messages`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    const msgs = res.body.results.data as Array<Record<string, unknown>>;
    const replyMsg = msgs.find((m) => m.id === 'm-reply-1');
    expect(replyMsg).toBeDefined();
    expect(replyMsg?.quoted_message_id).toBe('m-orig-1');
    expect(replyMsg?.quoted_sender_jid).toBe('628123456@s.whatsapp.net');
    expect(replyMsg?.quoted_sender_name).toBe('Hc Lukman H. SIT');
  });

  it('forwards reply_message_id on send/image, send/file, and send/video', async () => {
    const adminToken = await loginAs('admin', 'Admin123!');

    const imgRes = await request(app)
      .post('/api/wa/dev-main/send/image')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('phone', '628123456@s.whatsapp.net')
      .field('reply_message_id', 'm-reply-target-img')
      .attach('image', Buffer.from('fake-img'), { filename: 'foto.jpg', contentType: 'image/jpeg' });
    expect(imgRes.status).toBe(200);

    const fileRes = await request(app)
      .post('/api/wa/dev-main/send/file')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('phone', '120363367494139018@g.us')
      .field('reply_message_id', 'm-reply-target-file')
      .attach('file', Buffer.from('fake-pdf'), { filename: 'doc.pdf', contentType: 'application/pdf' });
    expect(fileRes.status).toBe(200);

    const vidRes = await request(app)
      .post('/api/wa/dev-main/send/video')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('phone', '120363367494139018@g.us')
      .field('reply_message_id', 'm-reply-target-vid')
      .attach('video', Buffer.from('fake-mp4'), { filename: 'clip.mp4', contentType: 'video/mp4' });
    expect(vidRes.status).toBe(200);

    expect(sentMediaReplies).toEqual([
      { kind: 'image', phone: '628123456@s.whatsapp.net', replyMessageId: 'm-reply-target-img' },
      { kind: 'file', phone: '120363367494139018@g.us', replyMessageId: 'm-reply-target-file' },
      { kind: 'video', phone: '120363367494139018@g.us', replyMessageId: 'm-reply-target-vid' },
    ]);
  });
});
