import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { createFundraisingRouter } from '../routes/fundraising.js';
import { parseXlsxRows } from '../services/excelService.js';
import { signAuthToken } from '../lib/jwt.js';

interface MockProgram {
  id: string;
  name: string;
  category: string;
  description: string | null;
  targetAmount: number;
  startDate: Date | null;
  endDate: Date | null;
  status: string;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

interface MockDonation {
  id: string;
  programId: string | null;
  canonicalPhone: string;
  donorName: string;
  donorSapaan: string | null;
  sourceDeviceId: string | null;
  amount: number;
  donationDate: Date;
  paymentMethod: string;
  status: string;
  receiptNo: string | null;
  notes: string | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

const JWT_SECRET = 'test-secret-fundraising';

function createTestApp() {
  const programs: MockProgram[] = [];
  const donations: MockDonation[] = [];

  const savedContacts = [
    {
      id: 'sc-1',
      deviceId: 'dev-1',
      jid: '628111111111@s.whatsapp.net',
      name: 'Budi - CS1',
      sapaan: 'Bapak',
      namaBc: 'Budi Santoso',
    },
    {
      id: 'sc-2',
      deviceId: 'dev-2',
      jid: '08111111111@s.whatsapp.net',
      name: 'Budi - CS2',
      sapaan: null,
      namaBc: null,
    },
  ];

  const attachProgram = (d: MockDonation) => ({
    ...d,
    program: d.programId
      ? (() => {
          const p = programs.find((x) => x.id === d.programId);
          return p ? { id: p.id, name: p.name, category: p.category } : null;
        })()
      : null,
  });

  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id?: string } }) =>
        where.id === 'u-1'
          ? { id: 'u-1', username: 'admin', email: 'a@b.c', name: 'Admin', role: 'ADMIN', isActive: true }
          : null,
    },
    userDeviceAccess: {
      findMany: async () => [],
    },
    savedContact: {
      findMany: async () => savedContacts,
    },
    fundraisingProgram: {
      findMany: async () => [...programs],
      findUnique: async ({ where }: { where: { id: string } }) =>
        programs.find((p) => p.id === where.id) ?? null,
      create: async ({ data }: { data: Omit<MockProgram, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const now = new Date();
        const created: MockProgram = {
          id: `prog-${programs.length + 1}`,
          ...data,
          createdAt: now,
          updatedAt: now,
        };
        programs.push(created);
        return created;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MockProgram> }) => {
        const target = programs.find((p) => p.id === where.id);
        if (!target) throw new Error('Not found');
        Object.assign(target, data, { updatedAt: new Date() });
        return target;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = programs.findIndex((p) => p.id === where.id);
        if (idx < 0) throw new Error('Not found');
        const [removed] = programs.splice(idx, 1);
        for (const d of donations) {
          if (d.programId === where.id) d.programId = null;
        }
        return removed;
      },
    },
    donationRecord: {
      findMany: async ({
        where,
      }: {
        where?: {
          programId?: string | null | { not: null };
          status?: string;
          paymentMethod?: string;
          canonicalPhone?: string;
          donationDate?: { gte?: Date; lte?: Date };
        };
      } = {}) => {
        return donations
          .filter((d) => {
            if (where?.canonicalPhone && d.canonicalPhone !== where.canonicalPhone) return false;
            if (where?.status && d.status !== where.status) return false;
            if (where?.paymentMethod && d.paymentMethod !== where.paymentMethod) return false;
            if (where?.programId !== undefined) {
              if (where.programId === null) {
                if (d.programId !== null) return false;
              } else if (typeof where.programId === 'object' && 'not' in where.programId) {
                if (d.programId === null) return false;
              } else if (d.programId !== where.programId) {
                return false;
              }
            }
            if (where?.donationDate?.gte && d.donationDate < where.donationDate.gte) return false;
            if (where?.donationDate?.lte && d.donationDate > where.donationDate.lte) return false;
            return true;
          })
          .sort((a, b) => b.donationDate.getTime() - a.donationDate.getTime())
          .map(attachProgram);
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        donations.find((d) => d.id === where.id) ?? null,
      create: async ({ data }: { data: Omit<MockDonation, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const now = new Date();
        const created: MockDonation = {
          id: `don-${donations.length + 1}`,
          ...data,
          createdAt: now,
          updatedAt: now,
        };
        donations.push(created);
        return attachProgram(created);
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MockDonation> }) => {
        const target = donations.find((d) => d.id === where.id);
        if (!target) throw new Error('Not found');
        Object.assign(target, data, { updatedAt: new Date() });
        return attachProgram(target);
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = donations.findIndex((d) => d.id === where.id);
        if (idx < 0) throw new Error('Not found');
        const [removed] = donations.splice(idx, 1);
        return removed;
      },
    },
  } as unknown as PrismaClient;

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/fundraising', createFundraisingRouter(prisma, JWT_SECRET));

  const token = signAuthToken({ sub: 'u-1', username: 'admin', role: 'ADMIN' }, JWT_SECRET);
  return { app, token, programs, donations };
}

describe('Enterprise Fundraising API (/api/fundraising)', () => {
  let app: express.Express;
  let token: string;

  beforeEach(() => {
    const setup = createTestApp();
    app = setup.app;
    token = setup.token;
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(app).get('/api/fundraising/dashboard');
    expect(res.status).toBe(401);
  });

  it('supports program CRUD, large Rupiah donations (>2.14B), KPI dashboard, donor aggregation, and XLSX export', async () => {
    // 1. Create program with target 5 Billion IDR
    const progRes = await request(app)
      .post('/api/fundraising/programs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Wakaf Pembangunan Masjid',
        category: 'Wakaf',
        targetAmount: 5_000_000_000,
        status: 'ACTIVE',
      });
    expect(progRes.status).toBe(201);
    const programId = progRes.body.program.id as string;

    // 2. Record 3 donations (2 verified from same donor in different phone formats, 1 pending)
    const d1 = await request(app)
      .post('/api/fundraising/donations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        programId,
        phone: '0811-1111-111',
        donorName: 'Budi Santoso',
        donorSapaan: 'Bapak',
        amount: 2_500_000_000,
        donationDate: '2026-12-01T08:00:00Z',
        paymentMethod: 'TRANSFER',
        status: 'VERIFIED',
      });
    expect(d1.status).toBe(201);
    expect(d1.body.donation.canonicalPhone).toBe('628111111111');

    const d2 = await request(app)
      .post('/api/fundraising/donations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        programId,
        phone: '+62 811 1111 111',
        donorName: 'Budi Santoso',
        donorSapaan: 'Bapak',
        amount: 500_000_000,
        donationDate: '2026-12-10T09:00:00Z',
        paymentMethod: 'QRIS',
        status: 'VERIFIED',
      });
    expect(d2.status).toBe(201);

    const d3 = await request(app)
      .post('/api/fundraising/donations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        programId,
        phone: '628222222222',
        donorName: 'Siti Aminah',
        donorSapaan: 'Ibu',
        amount: 1_000_000,
        donationDate: '2026-12-11T09:00:00Z',
        paymentMethod: 'TRANSFER',
        status: 'PENDING',
      });
    expect(d3.status).toBe(201);

    // 3. Dashboard KPI excludes PENDING from totalAmount, tracks pending separately
    const dashRes = await request(app)
      .get('/api/fundraising/dashboard?from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.kpi.totalAmount).toBe(3_000_000_000);
    expect(dashRes.body.kpi.transactionCount).toBe(2);
    expect(dashRes.body.kpi.uniqueDonors).toBe(1);
    expect(dashRes.body.kpi.pendingCount).toBe(1);
    expect(dashRes.body.kpi.pendingAmount).toBe(1_000_000);
    expect(dashRes.body.byProgram[0].progressPercent).toBe(60);

    // 4. Donors endpoint merges both transactions under 1 canonical phone and marks RUTIN
    const donorsRes = await request(app)
      .get('/api/fundraising/donors')
      .set('Authorization', `Bearer ${token}`);
    expect(donorsRes.status).toBe(200);
    expect(donorsRes.body.donors).toHaveLength(1);
    expect(donorsRes.body.donors[0]).toMatchObject({
      canonicalPhone: '628111111111',
      totalAmount: 3_000_000_000,
      txCount: 2,
      retentionStatus: 'RUTIN',
    });

    // 5. Cross-device contacts lookup deduplicates by canonical phone
    const lookupRes = await request(app)
      .get('/api/fundraising/contacts-lookup?search=budi')
      .set('Authorization', `Bearer ${token}`);
    expect(lookupRes.status).toBe(200);
    expect(lookupRes.body.contacts).toHaveLength(1);
    expect(lookupRes.body.contacts[0].namaBc).toBe('Budi Santoso');

    // 6. Export XLSX returns valid workbook
    const expRes = await request(app)
      .get('/api/fundraising/donations/export')
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((stream, cb) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(expRes.status).toBe(200);
    const rows = parseXlsxRows(expRes.body as Buffer);
    expect(rows.length).toBe(4); // header + 3 donations

    // 7. Deleting program keeps donations intact (programId -> null)
    const delProg = await request(app)
      .delete(`/api/fundraising/programs/${programId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delProg.status).toBe(200);

    const listAfterDel = await request(app)
      .get('/api/fundraising/donations')
      .set('Authorization', `Bearer ${token}`);
    expect(listAfterDel.body.donations).toHaveLength(3);
    expect(listAfterDel.body.donations[0].programId).toBeNull();
  });
});
