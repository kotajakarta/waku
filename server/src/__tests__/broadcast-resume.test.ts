import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createCrmRouter } from '../routes/crm.js';
import { BroadcastRunner, recoverInterruptedBroadcasts } from '../services/broadcastService.js';
import { signAuthToken } from '../lib/jwt.js';
import { SseHub } from '../services/sseHub.js';
import type { GowaClient } from '../services/gowaClient.js';

interface MockRecipient {
  id: string;
  campaignId: string;
  jid: string;
  name: string;
  sapaan: string | null;
  status: string;
  renderedMessage: string | null;
  errorMessage: string | null;
  sentAt: Date | null;
}

interface MockCampaign {
  id: string;
  deviceId: string;
  createdByUserId: string;
  name: string;
  message: string;
  status: string;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchSizeMax: number;
  batchPauseSec: number;
  batchPauseMaxSec: number;
  useInvisibleChars: boolean;
  useSpintax: boolean;
  appendUniqueSuffix: boolean;
  appendOptOutFooter: boolean;
  validateNumber: boolean;
  simulateTyping: boolean;
  dailyLimit: number;
  enforceQuietHours: boolean;
  activeStartHour: number;
  activeEndHour: number;
  cooldownHours: number;
  shuffleRecipients: boolean;
  totalCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  completedAt: Date | null;
}

const JWT_SECRET = 'test-secret-broadcast-resume';

function createMockEnv(sendImpl?: (phone: string) => Promise<Record<string, unknown>>) {
  const campaigns: MockCampaign[] = [];
  const recipients: MockRecipient[] = [];
  const sentPhones: string[] = [];
  const sentMessages: Array<{ phone: string; message: string }> = [];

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
    broadcastBlacklist: {
      findMany: async () => [],
    },
    messageLog: {
      count: async () => 0,
      create: async () => ({ id: 'ml-1' }),
    },
    broadcastCampaign: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const c = campaigns.find((x) => x.id === where.id);
        if (!c) return null;
        return {
          ...c,
          recipients: recipients.filter((r) => r.campaignId === c.id && r.status === 'PENDING'),
        };
      },
      findFirst: async ({ where }: { where: { id: string; deviceId: string } }) =>
        campaigns.find((x) => x.id === where.id && x.deviceId === where.deviceId) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const c = campaigns.find((x) => x.id === where.id);
        if (!c) throw new Error('Campaign not found');
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === 'object' && 'increment' in v) {
            (c as unknown as Record<string, number>)[k] =
              ((c as unknown as Record<string, number>)[k] ?? 0) +
              (v as { increment: number }).increment;
          } else {
            (c as unknown as Record<string, unknown>)[k] = v;
          }
        }
        return c;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { status?: string };
        data: Partial<MockCampaign>;
      }) => {
        let count = 0;
        for (const c of campaigns) {
          if (where.status && c.status !== where.status) continue;
          Object.assign(c, data);
          count += 1;
        }
        return { count };
      },
    },
    broadcastRecipient: {
      count: async ({ where }: { where: { campaignId?: string; status?: string } }) =>
        recipients.filter(
          (r) =>
            (!where.campaignId || r.campaignId === where.campaignId) &&
            (!where.status || r.status === where.status)
        ).length,
      findFirst: async () => null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<MockRecipient>;
      }) => {
        const r = recipients.find((x) => x.id === where.id);
        if (!r) throw new Error('Recipient not found');
        Object.assign(r, data);
        return r;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id?: string; campaignId?: string; status?: string };
        data: Partial<MockRecipient>;
      }) => {
        let count = 0;
        for (const r of recipients) {
          if (where.id && r.id !== where.id) continue;
          if (where.campaignId && r.campaignId !== where.campaignId) continue;
          if (where.status && r.status !== where.status) continue;
          Object.assign(r, data);
          count += 1;
        }
        return { count };
      },
    },
  } as unknown as PrismaClient;

  const gowa = {
    sendMessage: async (_devId: string, payload: { phone: string; message: string }) => {
      sentPhones.push(payload.phone);
      sentMessages.push({ phone: payload.phone, message: payload.message });
      if (sendImpl) return sendImpl(payload.phone);
      return { message_id: `msg-${sentPhones.length}` };
    },
  } as unknown as GowaClient;

  return { prisma, gowa, campaigns, recipients, sentPhones, sentMessages };
}

function seedCampaign(
  campaigns: MockCampaign[],
  recipients: MockRecipient[],
  overrides: Partial<MockCampaign> = {}
) {
  const c: MockCampaign = {
    id: 'camp-1',
    deviceId: 'dev-db-1',
    createdByUserId: 'u-1',
    name: 'Test BC',
    message: 'Halo {{nama}}',
    status: 'PENDING',
    minDelaySec: 60, // long delay to prove instant abort on pause
    maxDelaySec: 60,
    batchSize: 10,
    batchSizeMax: 10,
    batchPauseSec: 300,
    batchPauseMaxSec: 300,
    useInvisibleChars: false,
    useSpintax: false,
    appendUniqueSuffix: false,
    appendOptOutFooter: false,
    validateNumber: false,
    simulateTyping: false,
    dailyLimit: 0,
    enforceQuietHours: false,
    activeStartHour: 0,
    activeEndHour: 23,
    cooldownHours: 0,
    shuffleRecipients: false,
    totalCount: 3,
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    completedAt: null,
    ...overrides,
  };
  campaigns.push(c);
  recipients.push(
    {
      id: 'r-1',
      campaignId: c.id,
      jid: '628111@s.whatsapp.net',
      name: 'Satu',
      sapaan: null,
      status: 'PENDING',
      renderedMessage: null,
      errorMessage: null,
      sentAt: null,
    },
    {
      id: 'r-2',
      campaignId: c.id,
      jid: '628222@s.whatsapp.net',
      name: 'Dua',
      sapaan: null,
      status: 'PENDING',
      renderedMessage: null,
      errorMessage: null,
      sentAt: null,
    },
    {
      id: 'r-3',
      campaignId: c.id,
      jid: '628333@s.whatsapp.net',
      name: 'Tiga',
      sapaan: null,
      status: 'PENDING',
      renderedMessage: null,
      errorMessage: null,
      sentAt: null,
    }
  );
  return c;
}

describe('Broadcast Pause/Stop/Resume & Anti-Duplicate Send', () => {
  beforeEach(() => {
    // fresh env per test
  });

  it('aborts delay immediately on pause and resumes only remaining PENDING recipients without resending SENT', async () => {
    let firstSentResolve!: () => void;
    const firstSent = new Promise<void>((r) => {
      firstSentResolve = r;
    });

    const { prisma, gowa, campaigns, recipients, sentPhones } = createMockEnv(async (phone) => {
      if (phone === '628111@s.whatsapp.net') {
        firstSentResolve();
      }
      return { message_id: `ok-${phone}` };
    });

    const c = seedCampaign(campaigns, recipients);
    const runner = new BroadcastRunner(prisma, gowa, new SseHub());

    runner.start(c.id, 'gowa-1');
    await firstSent;
    // Wait a tick so r-1 is marked SENT and runner enters 60s sleep
    await new Promise((r) => setTimeout(r, 25));

    const t0 = Date.now();
    await runner.pause(c.id);
    // Pause must abort the 60s sleep immediately (< 500ms)
    expect(Date.now() - t0).toBeLessThan(500);
    expect(c.status).toBe('PAUSED');
    expect(sentPhones).toEqual(['628111@s.whatsapp.net']);

    // Lower delay to 0/1ms-like? minDelaySec=1 is 1000ms, let's check atomic skip & resume:
    // Mark r-2 as already SENT before resume to verify only r-3 is sent
    recipients[1]!.status = 'SENT';
    c.sentCount = 2;

    runner.start(c.id, 'gowa-1');
    await new Promise((r) => setTimeout(r, 80));

    // Only r-3 should be sent; r-1 and r-2 must NEVER be sent again
    expect(sentPhones).toEqual(['628111@s.whatsapp.net', '628333@s.whatsapp.net']);
    expect(c.status).toBe('COMPLETED');
  });

  it('allows resuming a CANCELLED campaign and retrying only FAILED recipients via API', async () => {
    const { prisma, gowa, campaigns, recipients, sentPhones } = createMockEnv();
    const c = seedCampaign(campaigns, recipients, {
      status: 'CANCELLED',
      sentCount: 1,
      failedCount: 1,
    });
    recipients[0]!.status = 'SENT';
    recipients[1]!.status = 'FAILED';
    recipients[1]!.errorMessage = 'Network error';
    recipients[2]!.status = 'PENDING';

    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/wa', createCrmRouter(prisma, gowa, new SseHub(), JWT_SECRET));
    const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);

    // 1. Resume CANCELLED -> sends only r-3 (PENDING), never r-1 (SENT) or r-2 (FAILED)
    const resumeRes = await request(app)
      .post(`/api/wa/gowa-1/broadcasts/${c.id}/resume`)
      .set('Authorization', `Bearer ${token}`);
    expect(resumeRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 60));
    expect(sentPhones).toEqual(['628333@s.whatsapp.net']);

    // 2. Retry FAILED -> sends only r-2 (FAILED), never r-1 or r-3 (SENT)
    const retryRes = await request(app)
      .post(`/api/wa/gowa-1/broadcasts/${c.id}/retry-failed`)
      .set('Authorization', `Bearer ${token}`);
    expect(retryRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 60));
    expect(sentPhones).toEqual(['628333@s.whatsapp.net', '628222@s.whatsapp.net']);
    expect(c.failedCount).toBe(0);
  });

  it('recovers interrupted RUNNING campaigns and SENDING recipients on startup', async () => {
    const { prisma, campaigns, recipients } = createMockEnv();
    const c = seedCampaign(campaigns, recipients, { status: 'RUNNING', sentCount: 1 });
    recipients[0]!.status = 'SENT';
    recipients[1]!.status = 'SENDING';
    recipients[2]!.status = 'PENDING';

    const recovered = await recoverInterruptedBroadcasts(prisma);
    expect(recovered).toBe(1);
    expect(c.status).toBe('PAUSED');
    expect(recipients[0]!.status).toBe('SENT');
    expect(recipients[1]!.status).toBe('PENDING');
    expect(recipients[2]!.status).toBe('PENDING');
  });

  it('allows editing message of PAUSED/CANCELLED campaign before resume and rejects editing RUNNING campaign', async () => {
    const { prisma, gowa, campaigns, recipients, sentMessages } = createMockEnv();
    const c = seedCampaign(campaigns, recipients, {
      status: 'RUNNING',
      sentCount: 1,
      message: 'Pesan Lama {{nama}}',
    });
    recipients[0]!.status = 'SENT';
    recipients[1]!.status = 'SENT';
    c.sentCount = 2;
    recipients[2]!.status = 'PENDING';

    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/wa', createCrmRouter(prisma, gowa, new SseHub(), JWT_SECRET));
    const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);

    // 1. Reject editing while RUNNING (409)
    const blockedRes = await request(app)
      .patch(`/api/wa/gowa-1/broadcasts/${c.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Pesan Baru {{nama}}' });
    expect(blockedRes.status).toBe(409);

    // 2. Switch to PAUSED, edit message & appendOptOutFooter
    c.status = 'PAUSED';
    const editRes = await request(app)
      .patch(`/api/wa/gowa-1/broadcasts/${c.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Pesan Revisi {{nama}}', appendOptOutFooter: false });
    expect(editRes.status).toBe(200);
    expect(editRes.body.campaign.message).toBe('Pesan Revisi {{nama}}');

    // 3. Resume sends ONLY to r-3 with the updated message
    const resumeRes = await request(app)
      .post(`/api/wa/gowa-1/broadcasts/${c.id}/resume`)
      .set('Authorization', `Bearer ${token}`);
    expect(resumeRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 60));

    expect(sentMessages).toEqual([
      { phone: '628333@s.whatsapp.net', message: 'Pesan Revisi Tiga' },
    ]);
  });
});
