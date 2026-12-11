import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createCrmRouter } from '../routes/crm.js';
import { buildXlsxBuffer, parseXlsxRows } from '../services/excelService.js';
import { normalizeCanonicalPhone } from '../lib/phone.js';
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
  updatedAt: Date;
  labelIds: string[];
}

interface MockLabel {
  id: string;
  deviceId: string;
  name: string;
  color: string;
}

const JWT_SECRET = 'test-secret-crm-xlsx-dedup';

function createTestApp() {
  const labels: MockLabel[] = [
    { id: 'lbl-1', deviceId: 'dev-db-1', name: 'Donatur', color: '#10b981' },
    { id: 'lbl-2', deviceId: 'dev-db-1', name: 'VIP', color: '#7c3aed' },
  ];

  const contacts: MockContact[] = [
    {
      id: 'c-1',
      deviceId: 'dev-db-1',
      jid: '628111111111@s.whatsapp.net',
      name: 'Budi Utama',
      sapaan: 'Bapak',
      namaBc: 'Budi Santoso',
      notes: null,
      updatedAt: new Date('2026-12-10T10:00:00Z'),
      labelIds: ['lbl-1'],
    },
    {
      id: 'c-2',
      deviceId: 'dev-db-1',
      jid: '08111111111@s.whatsapp.net',
      name: 'Budi Duplikat 08',
      sapaan: null,
      namaBc: null,
      notes: 'Catatan dari duplikat',
      updatedAt: new Date('2026-12-09T10:00:00Z'),
      labelIds: ['lbl-2'],
    },
    {
      id: 'c-3',
      deviceId: 'dev-db-1',
      jid: '628222222222@s.whatsapp.net',
      name: 'Siti Aminah',
      sapaan: 'Ibu',
      namaBc: 'Siti',
      notes: 'Rutin',
      updatedAt: new Date('2026-12-10T11:00:00Z'),
      labelIds: ['lbl-1'],
    },
  ];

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
      findMany: async ({ where }: { where: { deviceId: string } }) =>
        labels.filter((l) => l.deviceId === where.deviceId),
      upsert: async ({
        where,
        create,
      }: {
        where: { deviceId_name: { deviceId: string; name: string } };
        create: { deviceId: string; name: string; color: string };
      }) => {
        const existing = labels.find(
          (l) =>
            l.deviceId === where.deviceId_name.deviceId &&
            l.name.toLowerCase() === where.deviceId_name.name.toLowerCase()
        );
        if (existing) return existing;
        const created: MockLabel = {
          id: `lbl-${labels.length + 1}`,
          deviceId: create.deviceId,
          name: create.name,
          color: create.color,
        };
        labels.push(created);
        return created;
      },
    },
    savedContact: {
      findMany: async ({
        where,
      }: {
        where: { deviceId: string; labels?: { some: { labelId: string } } };
      }) =>
        contacts
          .filter((c) => {
            if (c.deviceId !== where.deviceId) return false;
            if (where.labels?.some?.labelId && !c.labelIds.includes(where.labels.some.labelId)) {
              return false;
            }
            return true;
          })
          .map(enrichContact),
      create: async ({
        data,
      }: {
        data: {
          deviceId: string;
          jid: string;
          name: string;
          sapaan?: string | null;
          namaBc?: string | null;
          notes?: string | null;
        };
      }) => {
        const created: MockContact = {
          id: `c-${contacts.length + 1}`,
          deviceId: data.deviceId,
          jid: data.jid,
          name: data.name,
          sapaan: data.sapaan ?? null,
          namaBc: data.namaBc ?? null,
          notes: data.notes ?? null,
          updatedAt: new Date(),
          labelIds: [],
        };
        contacts.push(created);
        return created;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<MockContact>;
      }) => {
        const target = contacts.find((c) => c.id === where.id);
        if (!target) throw new Error('Not found');
        if (data.jid !== undefined) target.jid = data.jid;
        if (data.name !== undefined) target.name = data.name;
        if (data.sapaan !== undefined) target.sapaan = data.sapaan;
        if (data.namaBc !== undefined) target.namaBc = data.namaBc;
        if (data.notes !== undefined) target.notes = data.notes;
        target.updatedAt = new Date();
        return target;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = contacts.findIndex((c) => c.id === where.id);
        if (idx >= 0) {
          const [removed] = contacts.splice(idx, 1);
          return removed;
        }
        throw new Error('Not found');
      },
    },
    savedContactLabel: {
      upsert: async ({
        create,
      }: {
        where: { contactId_labelId: { contactId: string; labelId: string } };
        create: { contactId: string; labelId: string };
      }) => {
        const c = contacts.find((x) => x.id === create.contactId);
        if (c && !c.labelIds.includes(create.labelId)) {
          c.labelIds.push(create.labelId);
        }
        return create;
      },
    },
  } as unknown as PrismaClient;

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/wa', createCrmRouter(prisma, {} as GowaClient, new SseHub(), JWT_SECRET));

  const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);
  return { app, token, contacts, labels };
}

describe('CRM Contacts XLSX Import/Export & Duplicate Detection/Merge', () => {
  let app: express.Express;
  let token: string;
  let contacts: MockContact[];

  beforeEach(() => {
    const setup = createTestApp();
    app = setup.app;
    token = setup.token;
    contacts = setup.contacts;
  });

  it('normalizes Indonesian phone variants into canonical 62-prefixed digits', () => {
    expect(normalizeCanonicalPhone('0812-3456-789')).toBe('628123456789');
    expect(normalizeCanonicalPhone('+62 812 3456 789')).toBe('628123456789');
    expect(normalizeCanonicalPhone('628123456789:15@s.whatsapp.net')).toBe('628123456789');
    expect(normalizeCanonicalPhone('8123456789')).toBe('628123456789');
  });

  it('flags duplicate contacts by canonical phone in GET /crm/contacts', async () => {
    const res = await request(app)
      .get('/api/wa/gowa-1/crm/contacts')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.duplicateSummary).toEqual({ groupCount: 1, extraContactCount: 1 });
    const budi1 = res.body.contacts.find((c: { id: string }) => c.id === 'c-1');
    const budi2 = res.body.contacts.find((c: { id: string }) => c.id === 'c-2');
    const siti = res.body.contacts.find((c: { id: string }) => c.id === 'c-3');
    expect(budi1.isDuplicate).toBe(true);
    expect(budi1.duplicateCount).toBe(2);
    expect(budi2.isDuplicate).toBe(true);
    expect(siti.isDuplicate).toBe(false);
  });

  it('deduplicates contacts while merging labels and missing notes into keeper', async () => {
    const res = await request(app)
      .post('/api/wa/gowa-1/crm/contacts/deduplicate')
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, mergedGroups: 1, removedCount: 1 });
    expect(contacts).toHaveLength(2);
    const keeper = contacts.find((c) => c.id === 'c-1');
    expect(keeper).toBeDefined();
    expect(keeper!.notes).toBe('Catatan dari duplikat');
    expect(keeper!.labelIds.sort()).toEqual(['lbl-1', 'lbl-2']);
  });

  it('exports contacts as valid .xlsx and round-trips rows', async () => {
    const res = await request(app)
      .get('/api/wa/gowa-1/crm/contacts/export')
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((resStream, cb) => {
        const chunks: Buffer[] = [];
        resStream.on('data', (chunk: Buffer) => chunks.push(chunk));
        resStream.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    const parsed = parseXlsxRows(res.body as Buffer);
    expect(parsed[0]).toEqual([
      'Nama',
      'Sapaan',
      'Nama Broadcast',
      'Nomor WA',
      'Catatan',
      'Label',
    ]);
    expect(parsed.length).toBe(4); // header + 3 contacts
  });

  it('imports contacts from .xlsx, normalizes phone, skips in-file duplicates, and rejects non-xlsx files', async () => {
    // Reject spoofed file (non-ZIP magic bytes)
    const badRes = await request(app)
      .post('/api/wa/gowa-1/crm/contacts/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('not-a-zip-file'), {
        filename: 'fake.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    expect(badRes.status).toBe(400);

    // Valid XLSX import with 1 new contact, 1 duplicate inside file, 1 update existing
    const xlsxBuf = buildXlsxBuffer(
      'Kontak',
      ['Nama', 'Sapaan', 'Nama Broadcast', 'Nomor WA', 'Catatan', 'Label'],
      [
        ['Ahmad Baru', 'Bapak', 'Ahmad', '0855-6677-8899', 'Donatur baru', 'Donatur, Ramadhan'],
        ['Ahmad Duplikat', 'Bapak', 'Ahmad', '+6285566778899', 'Duplikat', 'VIP'],
        ['Siti Aminah', 'Ibu', 'Siti Update', '628222222222', 'Update note', 'VIP'],
      ]
    );

    const res = await request(app)
      .post('/api/wa/gowa-1/crm/contacts/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', xlsxBuf, {
        filename: 'kontak.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(res.status).toBe(200);
    expect(res.body.created).toBe(1);
    expect(res.body.updated).toBe(1);
    expect(res.body.duplicateInFile).toBe(1);

    const added = contacts.find((c) => c.jid === '6285566778899@s.whatsapp.net');
    expect(added).toBeDefined();
    expect(added!.namaBc).toBe('Ahmad');
    expect(added!.sapaan).toBe('Bapak');
    expect(added!.labelIds.length).toBe(2); // Donatur + auto-created Ramadhan
  });
});
