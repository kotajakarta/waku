import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createWaRouter } from '../routes/wa.js';
import { signAuthToken } from '../lib/jwt.js';
import { SseHub } from '../services/sseHub.js';
import type { GowaClient } from '../services/gowaClient.js';

const JWT_SECRET = 'test-secret-wa-status-newsletter';

function createWaTestApp(gowaOverrides: Partial<GowaClient> = {}) {
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id?: string } }) =>
        where.id === 'u-1'
          ? { id: 'u-1', username: 'admin', email: 'a@b.c', name: 'Admin', role: 'ADMIN', isActive: true }
          : null,
    },
    device: {
      findUnique: async ({ where }: { where: { gowaDeviceId?: string } }) =>
        where.gowaDeviceId === 'gowa-1'
          ? { id: 'dev-db-1', gowaDeviceId: 'gowa-1', label: 'Main' }
          : null,
    },
    chatPreference: {
      findMany: async () => [],
    },
    savedContact: {
      findMany: async () => [
        {
          id: 'sc-1',
          deviceId: 'dev-db-1',
          jid: '628111111111@s.whatsapp.net',
          name: 'Pak Budi (CRM)',
          notes: null,
        },
      ],
    },
  } as unknown as PrismaClient;

  const gowa = {
    baseUrl: 'http://gowa.local',
    getContacts: async () => ({
      data: [{ jid: '628222222222@s.whatsapp.net', name: 'Bu Siti' }],
    }),
    getGroups: async () => ({ data: [] }),
    getNewsletters: async () => ({
      data: [
        {
          id: '120363220467167996@newsletter',
          thread_metadata: { name: { text: 'Laznas Saya Peduli' } },
        },
      ],
    }),
    getChats: async () => ({
      data: [
        {
          jid: '120363220467167996@newsletter',
          name: 'Newsletter 120363220467167996',
          last_message_time: new Date().toISOString(),
        },
      ],
      pagination: { limit: 50, offset: 0, total: 1 },
    }),
    getChatMessages: async () => ({ data: [] }),
    ...gowaOverrides,
  } as unknown as GowaClient;

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/wa', createWaRouter(prisma, gowa, new SseHub(), JWT_SECRET));

  const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);
  return { app, token };
}

describe('Newsletter Name Resolution & WhatsApp Statuses Endpoint', () => {
  it('resolves newsletter names on cold start even when /user/my/newsletters takes >1.2s', async () => {
    const { app, token } = createWaTestApp({
      getNewsletters: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1400));
        return {
          data: [
            {
              id: '120363220467167996@newsletter',
              thread_metadata: { name: { text: 'Laznas Saya Peduli' } },
            },
          ],
        };
      },
    });

    const res = await request(app)
      .get('/api/wa/gowa-1/chats')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const chats = res.body.results.data as Array<{ jid: string; name: string }>;
    expect(chats[0]?.name).toBe('Laznas Saya Peduli');
  });

  it('groups WhatsApp statuses by sender, filters 24h window, orders slides oldest-to-newest, and enriches names', async () => {
    const now = Date.now();
    const tOlder = new Date(now - 3 * 60 * 60 * 1000).toISOString();
    const tNewer = new Date(now - 1 * 60 * 60 * 1000).toISOString();
    const tMine = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const tExpired = new Date(now - 30 * 60 * 60 * 1000).toISOString();

    const { app, token } = createWaTestApp({
      getChatMessages: async (_deviceId, chatJid) => {
        expect(chatJid).toBe('status@broadcast');
        return {
          data: [
            {
              id: 'st-2',
              chat_jid: 'status@broadcast',
              sender_jid: '628111111111@s.whatsapp.net',
              sender_display_name: 'Raw Budi',
              content: 'Slide kedua',
              timestamp: tNewer,
              is_from_me: false,
              media_type: 'image',
            },
            {
              id: 'st-1',
              chat_jid: 'status@broadcast',
              sender_jid: '628111111111@s.whatsapp.net',
              sender_display_name: 'Raw Budi',
              content: 'Slide pertama',
              timestamp: tOlder,
              is_from_me: false,
              media_type: 'video',
            },
            {
              id: 'st-me',
              chat_jid: 'status@broadcast',
              sender_jid: '628000000000@s.whatsapp.net',
              content: 'Status saya sendiri',
              timestamp: tMine,
              is_from_me: true,
            },
            {
              id: 'st-old',
              chat_jid: 'status@broadcast',
              sender_jid: '628222222222@s.whatsapp.net',
              content: 'Sudah lewat 24 jam',
              timestamp: tExpired,
              is_from_me: false,
            },
          ],
        };
      },
    });

    const res = await request(app)
      .get('/api/wa/gowa-1/statuses?hours=24')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.totalItems).toBe(3);
    expect(res.body.groups).toHaveLength(2);

    // Status saya always first
    expect(res.body.groups[0].is_from_me).toBe(true);
    expect(res.body.groups[0].sender_name).toBe('Status Saya');
    expect(res.body.groups[0].items).toHaveLength(1);

    // Contact group enriched from CRM savedContact, slides sorted oldest -> newest
    expect(res.body.groups[1].sender_name).toBe('Pak Budi (CRM)');
    expect(res.body.groups[1].items.map((i: { id: string }) => i.id)).toEqual(['st-1', 'st-2']);
    expect(res.body.groups[1].items[0].has_media).toBe(true);
  });

  it('clamps upstream getChatMessages limit to at most 100 even when caller requests limit > 100 or omits limit', async () => {
    const seenLimits: number[] = [];
    const { app, token } = createWaTestApp({
      getChatMessages: async (_deviceId, _chatJid, params) => {
        seenLimits.push(params.limit ?? -1);
        return { data: [] };
      },
    });

    const resDefault = await request(app)
      .get('/api/wa/gowa-1/statuses')
      .set('Authorization', `Bearer ${token}`);
    expect(resDefault.status).toBe(200);

    const resHigh = await request(app)
      .get('/api/wa/gowa-1/statuses?limit=150')
      .set('Authorization', `Bearer ${token}`);
    expect(resHigh.status).toBe(200);

    expect(seenLimits).toEqual([100, 100]);
  });

  it('rejects unauthenticated requests to /statuses with 401', async () => {
    const { app } = createWaTestApp();
    const res = await request(app).get('/api/wa/gowa-1/statuses');
    expect(res.status).toBe(401);
  });
});
