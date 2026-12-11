import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createCrmRouter } from '../routes/crm.js';
import { renderAntiBanMessage } from '../services/broadcastService.js';
import { signAuthToken } from '../lib/jwt.js';
import { SseHub } from '../services/sseHub.js';
import type { GowaClient } from '../services/gowaClient.js';

interface MockContact {
  id: string;
  deviceId: string;
  jid: string;
  name: string;
  namaBc: string | null;
  notes: string | null;
  labelIds: string[];
}

interface MockLabel {
  id: string;
  deviceId: string;
  name: string;
  color: string;
}

interface CreatedCampaignRecord {
  id: string;
  name: string;
  recipients: Array<{ jid: string; name: string; status: string }>;
}

const JWT_SECRET = 'test-secret-crm-nama-bc';

function createTestApp() {
  const labels: MockLabel[] = [
    { id: 'lbl-1', deviceId: 'dev-db-1', name: 'Donatur', color: '#10b981' },
  ];

  const contacts: MockContact[] = [
    {
      id: 'c-1',
      deviceId: 'dev-db-1',
      jid: '628111111111@s.whatsapp.net',
      name: 'Budi - Reseller Bandung',
      namaBc: 'Pak Budi Santoso',
      notes: 'Pelanggan lama',
      labelIds: ['lbl-1'],
    },
    {
      id: 'c-2',
      deviceId: 'dev-db-1',
      jid: '628222222222@s.whatsapp.net',
      name: 'Siti Aminah',
      namaBc: null,
      notes: null,
      labelIds: ['lbl-1'],
    },
  ];

  const createdCampaigns: CreatedCampaignRecord[] = [];

  function enrichContact(c: MockContact) {
    return {
      ...c,
      labels: c.labelIds
        .map((lid) => labels.find((l) => l.id === lid))
        .filter((l): l is MockLabel => Boolean(l))
        .map((label) => ({ label })),
    };
  }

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
    contactLabel: {
      findMany: async ({
        where,
      }: {
        where: { deviceId: string; id?: { in: string[] } };
      }) =>
        labels.filter(
          (l) =>
            l.deviceId === where.deviceId &&
            (!where.id?.in || where.id.in.includes(l.id))
        ),
    },
    savedContact: {
      findMany: async ({
        where,
      }: {
        where: {
          deviceId: string;
          jid?: { in: string[] };
          labels?: { some: { labelId: string | { in: string[] } } };
        };
      }) => {
        return contacts
          .filter((c) => {
            if (c.deviceId !== where.deviceId) return false;
            if (where.jid?.in && !where.jid.in.includes(c.jid)) return false;
            const labelFilter = where.labels?.some?.labelId;
            if (typeof labelFilter === 'string') {
              if (!c.labelIds.includes(labelFilter)) return false;
            } else if (labelFilter && 'in' in labelFilter) {
              if (!c.labelIds.some((lid) => labelFilter.in.includes(lid))) return false;
            }
            return true;
          })
          .map(enrichContact);
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = contacts.find((c) => c.id === where.id);
        return found ? enrichContact(found) : null;
      },
      upsert: async ({
        where,
        update,
        create,
      }: {
        where: { deviceId_jid: { deviceId: string; jid: string } };
        update: { name?: string; namaBc?: string | null; notes?: string | null };
        create: {
          deviceId: string;
          jid: string;
          name: string;
          namaBc?: string | null;
          notes?: string | null;
        };
      }) => {
        const existing = contacts.find(
          (c) => c.deviceId === where.deviceId_jid.deviceId && c.jid === where.deviceId_jid.jid
        );
        if (existing) {
          if (update.name !== undefined) existing.name = update.name;
          if (update.namaBc !== undefined) existing.namaBc = update.namaBc;
          if (update.notes !== undefined) existing.notes = update.notes;
          return existing;
        }
        const created: MockContact = {
          id: `c-${contacts.length + 1}`,
          deviceId: create.deviceId,
          jid: create.jid,
          name: create.name,
          namaBc: create.namaBc ?? null,
          notes: create.notes ?? null,
          labelIds: [],
        };
        contacts.push(created);
        return created;
      },
    },
    savedContactLabel: {
      deleteMany: async ({ where }: { where: { contactId: string } }) => {
        const target = contacts.find((c) => c.id === where.contactId);
        if (target) target.labelIds = [];
        return { count: 0 };
      },
      createMany: async ({
        data,
      }: {
        data: Array<{ contactId: string; labelId: string }>;
      }) => {
        for (const item of data) {
          const target = contacts.find((c) => c.id === item.contactId);
          if (target && !target.labelIds.includes(item.labelId)) {
            target.labelIds.push(item.labelId);
          }
        }
        return { count: data.length };
      },
    },
    broadcastCampaign: {
      create: async ({
        data,
      }: {
        data: {
          name: string;
          recipients: { create: Array<{ jid: string; name: string; status: string }> };
        };
      }) => {
        const record: CreatedCampaignRecord = {
          id: `camp-${createdCampaigns.length + 1}`,
          name: data.name,
          recipients: data.recipients.create,
        };
        createdCampaigns.push(record);
        return record;
      },
      findUnique: async () => null,
    },
    broadcastBlacklist: {
      findMany: async () => [],
    },
  } as unknown as PrismaClient;

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/wa', createCrmRouter(prisma, {} as GowaClient, new SseHub(), JWT_SECRET));

  const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);
  return { app, token, contacts, createdCampaigns };
}

describe('CRM nama_bc (Nama Broadcast) & Broadcast fallback', () => {
  let app: express.Express;
  let token: string;
  let createdCampaigns: CreatedCampaignRecord[];

  beforeEach(() => {
    const setup = createTestApp();
    app = setup.app;
    token = setup.token;
    createdCampaigns = setup.createdCampaigns;
  });

  it('returns namaBc on GET /crm/contacts and matches search by namaBc', async () => {
    const res = await request(app)
      .get('/api/wa/gowa-1/crm/contacts?search=santoso')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.contacts).toHaveLength(1);
    expect(res.body.contacts[0]).toMatchObject({
      jid: '628111111111@s.whatsapp.net',
      name: 'Budi - Reseller Bandung',
      namaBc: 'Pak Budi Santoso',
    });
  });

  it('saves and clears namaBc via PUT /contacts/:jid/labels', async () => {
    const updateRes = await request(app)
      .put('/api/wa/gowa-1/contacts/628222222222@s.whatsapp.net/labels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Siti Aminah',
        namaBc: 'Bu Siti',
        notes: null,
        labelIds: ['lbl-1'],
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.contact.namaBc).toBe('Bu Siti');

    // Empty/whitespace string should normalize to null
    const clearRes = await request(app)
      .put('/api/wa/gowa-1/contacts/628222222222@s.whatsapp.net/labels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Siti Aminah',
        namaBc: '   ',
        labelIds: ['lbl-1'],
      });

    expect(clearRes.status).toBe(200);
    expect(clearRes.body.contact.namaBc).toBeNull();
  });

  it('uses namaBc with fallback to name when creating broadcast from labels', async () => {
    const res = await request(app)
      .post('/api/wa/gowa-1/broadcasts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Promo Ramadhan',
        message: 'Halo {{nama}}',
        labelIds: ['lbl-1'],
        shuffleRecipients: false,
      });

    expect(res.status).toBe(201);
    expect(createdCampaigns).toHaveLength(1);
    expect(createdCampaigns[0]!.recipients).toEqual([
      {
        jid: '628111111111@s.whatsapp.net',
        name: 'Pak Budi Santoso',
        status: 'PENDING',
      },
      {
        jid: '628222222222@s.whatsapp.net',
        name: 'Siti Aminah',
        status: 'PENDING',
      },
    ]);
  });

  it('resolves saved namaBc for manual recipients when manual name is empty', async () => {
    const res = await request(app)
      .post('/api/wa/gowa-1/broadcasts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Manual BC',
        message: 'Halo {{nama}}',
        labelIds: [],
        manualRecipients: [
          { jid: '628111111111', name: '' },
          { jid: '628333333333', name: 'Override Manual' },
        ],
        shuffleRecipients: false,
      });

    expect(res.status).toBe(201);
    expect(createdCampaigns[0]!.recipients).toEqual([
      {
        jid: '628111111111@s.whatsapp.net',
        name: 'Pak Budi Santoso',
        status: 'PENDING',
      },
      {
        jid: '628333333333@s.whatsapp.net',
        name: 'Override Manual',
        status: 'PENDING',
      },
    ]);
  });

  it('supports {{nama_bc}} alias in renderAntiBanMessage', () => {
    const rendered = renderAntiBanMessage('Halo {{nama_bc}}!', {
      name: 'Pak Budi Santoso',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    expect(rendered).toContain('Halo Pak Budi Santoso!');
    expect(rendered).not.toContain('{{nama_bc}}');
  });
});
