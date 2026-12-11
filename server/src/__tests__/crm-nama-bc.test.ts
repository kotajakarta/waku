import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createCrmRouter } from '../routes/crm.js';
import { BROADCAST_OPT_OUT_FOOTER, renderAntiBanMessage } from '../services/broadcastService.js';
import { signAuthToken } from '../lib/jwt.js';
import { SseHub } from '../services/sseHub.js';
import type { GowaClient } from '../services/gowaClient.js';

interface MockContact {
  id: string;
  deviceId: string;
  jid: string;
  name: string;
  sapaan: string | null;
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
  appendOptOutFooter?: boolean;
  recipients: Array<{ jid: string; name: string; sapaan?: string | null; status: string }>;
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
      sapaan: 'Bapak',
      namaBc: 'Budi Santoso',
      notes: 'Pelanggan lama',
      labelIds: ['lbl-1'],
    },
    {
      id: 'c-2',
      deviceId: 'dev-db-1',
      jid: '628222222222@s.whatsapp.net',
      name: 'Siti Aminah',
      sapaan: null,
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
        update: { name?: string; sapaan?: string | null; namaBc?: string | null; notes?: string | null };
        create: {
          deviceId: string;
          jid: string;
          name: string;
          sapaan?: string | null;
          namaBc?: string | null;
          notes?: string | null;
        };
      }) => {
        const existing = contacts.find(
          (c) => c.deviceId === where.deviceId_jid.deviceId && c.jid === where.deviceId_jid.jid
        );
        if (existing) {
          if (update.name !== undefined) existing.name = update.name;
          if (update.sapaan !== undefined) existing.sapaan = update.sapaan;
          if (update.namaBc !== undefined) existing.namaBc = update.namaBc;
          if (update.notes !== undefined) existing.notes = update.notes;
          return existing;
        }
        const created: MockContact = {
          id: `c-${contacts.length + 1}`,
          deviceId: create.deviceId,
          jid: create.jid,
          name: create.name,
          sapaan: create.sapaan ?? null,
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
          appendOptOutFooter?: boolean;
          recipients: { create: Array<{ jid: string; name: string; sapaan?: string | null; status: string }> };
        };
      }) => {
        const record: CreatedCampaignRecord = {
          id: `camp-${createdCampaigns.length + 1}`,
          name: data.name,
          appendOptOutFooter: data.appendOptOutFooter,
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

  it('returns namaBc and sapaan on GET /crm/contacts and matches search by namaBc', async () => {
    const res = await request(app)
      .get('/api/wa/gowa-1/crm/contacts?search=santoso')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.contacts).toHaveLength(1);
    expect(res.body.contacts[0]).toMatchObject({
      jid: '628111111111@s.whatsapp.net',
      name: 'Budi - Reseller Bandung',
      sapaan: 'Bapak',
      namaBc: 'Budi Santoso',
    });
  });

  it('saves, clears, and validates sapaan and namaBc via PUT /contacts/:jid/labels', async () => {
    const updateRes = await request(app)
      .put('/api/wa/gowa-1/contacts/628222222222@s.whatsapp.net/labels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Siti Aminah',
        sapaan: 'Ibu',
        namaBc: 'Siti',
        notes: null,
        labelIds: ['lbl-1'],
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.contact.sapaan).toBe('Ibu');
    expect(updateRes.body.contact.namaBc).toBe('Siti');

    // Empty/whitespace string should normalize to null
    const clearRes = await request(app)
      .put('/api/wa/gowa-1/contacts/628222222222@s.whatsapp.net/labels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Siti Aminah',
        sapaan: '',
        namaBc: '   ',
        labelIds: ['lbl-1'],
      });

    expect(clearRes.status).toBe(200);
    expect(clearRes.body.contact.sapaan).toBeNull();
    expect(clearRes.body.contact.namaBc).toBeNull();

    // Invalid sapaan value rejected
    const invalidRes = await request(app)
      .put('/api/wa/gowa-1/contacts/628222222222@s.whatsapp.net/labels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Siti Aminah',
        sapaan: 'Mas',
        labelIds: ['lbl-1'],
      });
    expect(invalidRes.status).toBe(400);
  });

  it('uses namaBc with fallback to name and stores sapaan when creating broadcast from labels', async () => {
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
        name: 'Budi Santoso',
        sapaan: 'Bapak',
        status: 'PENDING',
      },
      {
        jid: '628222222222@s.whatsapp.net',
        name: 'Siti Aminah',
        sapaan: null,
        status: 'PENDING',
      },
    ]);
  });

  it('resolves saved namaBc and sapaan for manual recipients when manual name is empty', async () => {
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
        name: 'Budi Santoso',
        sapaan: 'Bapak',
        status: 'PENDING',
      },
      {
        jid: '628333333333@s.whatsapp.net',
        name: 'Override Manual',
        sapaan: null,
        status: 'PENDING',
      },
    ]);
  });

  it('auto-prepends sapaan to {{nama}}, prevents duplicate prefix, and supports {{sapaan}}', () => {
    // 1. Only {{nama}} -> auto-prepends sapaan
    const autoCombined = renderAntiBanMessage('Halo {{nama}}, semoga sehat.', {
      name: 'Budi Santoso',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    expect(autoCombined).toContain('Halo Bapak Budi Santoso, semoga sehat.');

    // 2. Does not duplicate if name already starts with Bapak/Ibu
    const noDuplicate = renderAntiBanMessage('Halo {{nama}}!', {
      name: 'Bapak Budi Santoso',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    expect(noDuplicate).toContain('Halo Bapak Budi Santoso!');
    expect(noDuplicate).not.toContain('Bapak Bapak');

    // 3. Explicit {{sapaan}} + {{nama}} -> no duplicate sapaan
    const explicitBoth = renderAntiBanMessage('Yth. {{sapaan}} {{nama}},', {
      name: 'Siti Aminah',
      sapaan: 'Ibu',
      phone: '628222222222',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    expect(explicitBoth).toContain('Yth. Ibu Siti Aminah,');
    expect(explicitBoth).not.toContain('Ibu Ibu');

    // 4. Explicit {{sapaan}} when sapaan is null -> collapses extra space cleanly
    const emptySapaan = renderAntiBanMessage('Yth. {{sapaan}} {{nama}},', {
      name: 'Siti Aminah',
      sapaan: null,
      phone: '628222222222',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    expect(emptySapaan).toContain('Yth. Siti Aminah,');

    // 5. Alias {{nama_bc}} also works with sapaan
    const aliasRendered = renderAntiBanMessage('Halo {{nama_bc}}!', {
      name: 'Budi Santoso',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    expect(aliasRendered).toContain('Halo Bapak Budi Santoso!');
    expect(aliasRendered).not.toContain('{{nama_bc}}');
  });

  it('replaces or removes redundant Bapak/Ibu text when contact sapaan is filled, and keeps it when empty', () => {
    const template = 'Assalamualaikum Bapak/Ibu {{nama}}, semoga Bpk/Ibu selalu sehat.';

    // Sapaan = Bapak -> no "Bapak/Ibu" left and no duplicate "Bapak Bapak"
    const withBapak = renderAntiBanMessage(template, {
      name: 'Budi Santoso',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(withBapak).toBe('Assalamualaikum Bapak Budi Santoso, semoga Bapak selalu sehat.');

    // Sapaan = Ibu
    const withIbu = renderAntiBanMessage(template, {
      name: 'Siti Aminah',
      sapaan: 'Ibu',
      phone: '628222222222',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(withIbu).toBe('Assalamualaikum Ibu Siti Aminah, semoga Ibu selalu sehat.');

    // Sapaan empty -> keeps Bapak/Ibu intact
    const withoutSapaan = renderAntiBanMessage(template, {
      name: 'Andi',
      sapaan: null,
      phone: '628333333333',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(withoutSapaan).toBe('Assalamualaikum Bapak/Ibu Andi, semoga Bpk/Ibu selalu sehat.');
  });

  it('makes opt-out footer optional via appendOptOutFooter flag in render and POST /broadcasts', async () => {
    const withoutFooter = renderAntiBanMessage('Halo {{nama}}', {
      name: 'Budi',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(withoutFooter).toBe('Halo Bapak Budi');
    expect(withoutFooter).not.toContain(BROADCAST_OPT_OUT_FOOTER);

    const res = await request(app)
      .post('/api/wa/gowa-1/broadcasts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Tanpa Footer',
        message: 'Halo Bapak/Ibu {{nama}}',
        labelIds: ['lbl-1'],
        appendOptOutFooter: false,
        shuffleRecipients: false,
      });

    expect(res.status).toBe(201);
    expect(createdCampaigns[0]!.appendOptOutFooter).toBe(false);
  });

  it('prevents double sapaan across spintax, bold/italic formatting, Pak/Bu variants, and prefixed names', () => {
    // 1. Spintax containing Bapak/Ibu before {{nama}}
    const spintaxCase = renderAntiBanMessage(
      '{Assalamualaikum|Halo} {Bapak/Ibu|Pak/Bu} {{nama}}, semoga {Bapak/Ibu|Pak/Bu} sehat.',
      {
        name: 'Budi Santoso',
        sapaan: 'Bapak',
        phone: '628111111111',
        useSpintax: true,
        useInvisibleChars: false,
        appendUniqueSuffix: false,
        appendOptOutFooter: false,
        recipientIndex: 0,
      }
    );
    expect(spintaxCase).toMatch(/^(Assalamualaikum|Halo) Bapak Budi Santoso, semoga Bapak sehat\.$/);

    // 2. Bold formatting around {{nama}} or Bapak/Ibu
    const boldCase = renderAntiBanMessage('Yth. Bapak/Ibu *{{nama}}*', {
      name: 'Siti Aminah',
      sapaan: 'Ibu',
      phone: '628222222222',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(boldCase).toBe('Yth. *Ibu Siti Aminah*');

    // 3. Name already prefixed with Pak / Bu / Bpk
    const pakPrefixed = renderAntiBanMessage('Halo {{nama}}', {
      name: 'Pak Budi',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(pakPrefixed).toBe('Halo Pak Budi');

    // 4. Single sapaan word in template before {{nama}}
    const singleBeforeNama = renderAntiBanMessage('Halo Bapak {{nama}} dan Ibu/Bapak semua', {
      name: 'Budi',
      sapaan: 'Bapak',
      phone: '628111111111',
      useSpintax: false,
      useInvisibleChars: false,
      appendUniqueSuffix: false,
      appendOptOutFooter: false,
      recipientIndex: 0,
    });
    expect(singleBeforeNama).toBe('Halo Bapak Budi dan Bapak semua');
  });
});
