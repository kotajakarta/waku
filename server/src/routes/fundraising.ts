import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { createRequireAuth } from '../middleware/auth.js';
import { normalizeCanonicalPhone } from '../lib/phone.js';
import { buildXlsxBuffer } from '../services/excelService.js';

const PROGRAM_CATEGORIES = [
  'Zakat',
  'Infaq',
  'Sedekah',
  'Wakaf',
  'Kemanusiaan',
  'Operasional',
  'Lainnya',
] as const;

const PROGRAM_STATUSES = ['ACTIVE', 'COMPLETED', 'ARCHIVED'] as const;
const PAYMENT_METHODS = ['TRANSFER', 'QRIS', 'CASH', 'EWALLET', 'LAINNYA'] as const;
const DONATION_STATUSES = ['VERIFIED', 'PENDING', 'CANCELLED'] as const;

const sapaanSchema = z.preprocess(
  (val) => {
    if (typeof val === 'string') {
      const t = val.trim();
      return t.length === 0 ? null : t;
    }
    return val;
  },
  z.enum(['Bapak', 'Ibu']).nullable().optional()
);

const optionalDateSchema = z.preprocess(
  (val) => {
    if (val === '' || val === null || val === undefined) return null;
    return val;
  },
  z.coerce.date().nullable().optional()
);

const createProgramSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(PROGRAM_CATEGORIES).default('Infaq'),
  description: z.string().trim().max(1000).optional().nullable(),
  targetAmount: z.number().min(0).max(1e15).default(0),
  startDate: optionalDateSchema,
  endDate: optionalDateSchema,
  status: z.enum(PROGRAM_STATUSES).default('ACTIVE'),
});

const updateProgramSchema = createProgramSchema.partial();

const createDonationSchema = z.object({
  programId: z.string().trim().min(1).optional().nullable(),
  phone: z.string().trim().min(5).max(80),
  donorName: z.string().trim().min(1).max(120),
  donorSapaan: sapaanSchema,
  sourceDeviceId: z.string().trim().max(100).optional().nullable(),
  amount: z.number().positive().max(1e15),
  donationDate: z.coerce.date(),
  paymentMethod: z.enum(PAYMENT_METHODS).default('TRANSFER'),
  status: z.enum(DONATION_STATUSES).default('VERIFIED'),
  receiptNo: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const updateDonationSchema = createDonationSchema.partial();

function parseDateParam(raw: unknown, endOfDay = false): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
    : new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDateKey(date: Date, monthly: boolean): string {
  const iso = date.toISOString();
  return monthly ? iso.slice(0, 7) : iso.slice(0, 10);
}

export function createFundraisingRouter(prisma: PrismaClient, jwtSecret: string): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);

  router.use(requireAuth);

  // ==================== DASHBOARD ====================
  router.get('/dashboard', async (req: Request, res: Response): Promise<void> => {
    const fromDate = parseDateParam(req.query.from, false);
    const toDate = parseDateParam(req.query.to, true);
    const programId =
      typeof req.query.programId === 'string' && req.query.programId.trim()
        ? req.query.programId.trim()
        : undefined;

    const dateFilter =
      fromDate || toDate
        ? {
            ...(fromDate ? { gte: fromDate } : {}),
            ...(toDate ? { lte: toDate } : {}),
          }
        : undefined;

    const [donations, programs] = await Promise.all([
      prisma.donationRecord.findMany({
        where: {
          ...(programId ? { programId } : {}),
          ...(dateFilter ? { donationDate: dateFilter } : {}),
        },
        include: { program: { select: { id: true, name: true, category: true } } },
        orderBy: { donationDate: 'desc' },
      }),
      prisma.fundraisingProgram.findMany({
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const verified = donations.filter((d) => d.status === 'VERIFIED');
    const pending = donations.filter((d) => d.status === 'PENDING');

    const totalAmount = verified.reduce((sum, d) => sum + d.amount, 0);
    const pendingAmount = pending.reduce((sum, d) => sum + d.amount, 0);
    const donorSet = new Set(verified.map((d) => d.canonicalPhone));
    const averageDonation = verified.length > 0 ? totalAmount / verified.length : 0;

    // Growth vs previous period of equal length
    let growthPercent: number | null = null;
    if (fromDate && toDate && toDate.getTime() > fromDate.getTime()) {
      const spanMs = toDate.getTime() - fromDate.getTime() + 1;
      const prevTo = new Date(fromDate.getTime() - 1);
      const prevFrom = new Date(prevTo.getTime() - spanMs + 1);
      const prevDonations = await prisma.donationRecord.findMany({
        where: {
          status: 'VERIFIED',
          ...(programId ? { programId } : {}),
          donationDate: { gte: prevFrom, lte: prevTo },
        },
        select: { amount: true },
      });
      const prevTotal = prevDonations.reduce((s, d) => s + d.amount, 0);
      if (prevTotal > 0) {
        growthPercent = Math.round(((totalAmount - prevTotal) / prevTotal) * 1000) / 10;
      } else if (totalAmount > 0) {
        growthPercent = 100;
      } else {
        growthPercent = 0;
      }
    }

    // Trend grouping
    const spanDays =
      fromDate && toDate
        ? Math.ceil((toDate.getTime() - fromDate.getTime()) / (24 * 3600 * 1000))
        : 365;
    const useMonthly = spanDays > 62;
    const trendMap = new Map<string, { period: string; totalAmount: number; count: number }>();
    for (const d of verified) {
      const key = formatDateKey(d.donationDate, useMonthly);
      const entry = trendMap.get(key) ?? { period: key, totalAmount: 0, count: 0 };
      entry.totalAmount += d.amount;
      entry.count += 1;
      trendMap.set(key, entry);
    }
    const trend = Array.from(trendMap.values()).sort((a, b) => a.period.localeCompare(b.period));

    // Breakdown by program
    const programAgg = new Map<
      string,
      { collectedAmount: number; txCount: number; donors: Set<string> }
    >();
    let generalCollected = 0;
    let generalTx = 0;
    const generalDonors = new Set<string>();
    for (const d of verified) {
      if (d.programId) {
        const agg = programAgg.get(d.programId) ?? {
          collectedAmount: 0,
          txCount: 0,
          donors: new Set<string>(),
        };
        agg.collectedAmount += d.amount;
        agg.txCount += 1;
        agg.donors.add(d.canonicalPhone);
        programAgg.set(d.programId, agg);
      } else {
        generalCollected += d.amount;
        generalTx += 1;
        generalDonors.add(d.canonicalPhone);
      }
    }

    const byProgram = programs
      .filter((p) => (!programId ? true : p.id === programId))
      .map((p) => {
        const agg = programAgg.get(p.id);
        const collectedAmount = agg?.collectedAmount ?? 0;
        const progressPercent =
          p.targetAmount > 0 ? Math.min(999, Math.round((collectedAmount / p.targetAmount) * 1000) / 10) : 0;
        return {
          programId: p.id,
          name: p.name,
          category: p.category,
          status: p.status,
          targetAmount: p.targetAmount,
          collectedAmount,
          progressPercent,
          txCount: agg?.txCount ?? 0,
          donorCount: agg?.donors.size ?? 0,
        };
      })
      .sort((a, b) => b.collectedAmount - a.collectedAmount);

    if (!programId && generalTx > 0) {
      byProgram.push({
        programId: 'general',
        name: 'Donasi Umum (Tanpa Program)',
        category: 'Infaq',
        status: 'ACTIVE',
        targetAmount: 0,
        collectedAmount: generalCollected,
        progressPercent: 0,
        txCount: generalTx,
        donorCount: generalDonors.size,
      });
    }

    // Breakdown by payment method
    const methodMap = new Map<string, { method: string; totalAmount: number; count: number }>();
    for (const d of verified) {
      const m = methodMap.get(d.paymentMethod) ?? {
        method: d.paymentMethod,
        totalAmount: 0,
        count: 0,
      };
      m.totalAmount += d.amount;
      m.count += 1;
      methodMap.set(d.paymentMethod, m);
    }
    const byPaymentMethod = Array.from(methodMap.values()).sort(
      (a, b) => b.totalAmount - a.totalAmount
    );

    // Top 10 Donors
    const donorMap = new Map<
      string,
      {
        canonicalPhone: string;
        donorName: string;
        donorSapaan: string | null;
        totalAmount: number;
        txCount: number;
        lastDonationDate: Date;
      }
    >();
    for (const d of verified) {
      const existing = donorMap.get(d.canonicalPhone);
      if (!existing) {
        donorMap.set(d.canonicalPhone, {
          canonicalPhone: d.canonicalPhone,
          donorName: d.donorName,
          donorSapaan: d.donorSapaan ?? null,
          totalAmount: d.amount,
          txCount: 1,
          lastDonationDate: d.donationDate,
        });
      } else {
        existing.totalAmount += d.amount;
        existing.txCount += 1;
        if (d.donationDate > existing.lastDonationDate) {
          existing.lastDonationDate = d.donationDate;
          existing.donorName = d.donorName;
          if (d.donorSapaan) existing.donorSapaan = d.donorSapaan;
        }
      }
    }
    const topDonors = Array.from(donorMap.values())
      .sort((a, b) => b.totalAmount - a.totalAmount)
      .slice(0, 10);

    const recentDonations = donations.slice(0, 10).map((d) => ({
      id: d.id,
      programId: d.programId,
      programName: d.program?.name ?? null,
      canonicalPhone: d.canonicalPhone,
      donorName: d.donorName,
      donorSapaan: d.donorSapaan ?? null,
      amount: d.amount,
      donationDate: d.donationDate,
      paymentMethod: d.paymentMethod,
      status: d.status,
      receiptNo: d.receiptNo ?? null,
      notes: d.notes ?? null,
    }));

    res.json({
      kpi: {
        totalAmount,
        transactionCount: verified.length,
        uniqueDonors: donorSet.size,
        averageDonation,
        pendingAmount,
        pendingCount: pending.length,
        growthPercent,
      },
      trend,
      byProgram,
      byPaymentMethod,
      topDonors,
      recentDonations,
    });
  });

  // ==================== PROGRAMS ====================
  router.get('/programs', async (_req: Request, res: Response): Promise<void> => {
    const [programs, verifiedDonations] = await Promise.all([
      prisma.fundraisingProgram.findMany({
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      }),
      prisma.donationRecord.findMany({
        where: { status: 'VERIFIED', programId: { not: null } },
        select: { programId: true, amount: true, canonicalPhone: true },
      }),
    ]);

    const aggMap = new Map<string, { total: number; count: number; donors: Set<string> }>();
    for (const d of verifiedDonations) {
      if (!d.programId) continue;
      const entry = aggMap.get(d.programId) ?? { total: 0, count: 0, donors: new Set<string>() };
      entry.total += d.amount;
      entry.count += 1;
      entry.donors.add(d.canonicalPhone);
      aggMap.set(d.programId, entry);
    }

    res.json({
      programs: programs.map((p) => {
        const agg = aggMap.get(p.id);
        const collectedAmount = agg?.total ?? 0;
        const progressPercent =
          p.targetAmount > 0 ? Math.min(999, Math.round((collectedAmount / p.targetAmount) * 1000) / 10) : 0;
        return {
          ...p,
          collectedAmount,
          txCount: agg?.count ?? 0,
          donorCount: agg?.donors.size ?? 0,
          progressPercent,
        };
      }),
    });
  });

  router.post('/programs', async (req: Request, res: Response): Promise<void> => {
    const parsed = createProgramSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data program fundraising tidak valid' });
      return;
    }

    const program = await prisma.fundraisingProgram.create({
      data: {
        name: parsed.data.name,
        category: parsed.data.category,
        description: parsed.data.description ?? null,
        targetAmount: parsed.data.targetAmount,
        startDate: parsed.data.startDate ?? null,
        endDate: parsed.data.endDate ?? null,
        status: parsed.data.status,
        createdByUserId: req.authUser!.id,
      },
    });
    res.status(201).json({
      program: {
        ...program,
        collectedAmount: 0,
        txCount: 0,
        donorCount: 0,
        progressPercent: 0,
      },
    });
  });

  router.patch('/programs/:id', async (req: Request, res: Response): Promise<void> => {
    const parsed = updateProgramSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data pembaruan program tidak valid' });
      return;
    }
    const id = String(req.params.id ?? '');
    const existing = await prisma.fundraisingProgram.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Program tidak ditemukan' });
      return;
    }

    const program = await prisma.fundraisingProgram.update({
      where: { id },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.category !== undefined ? { category: parsed.data.category } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.targetAmount !== undefined ? { targetAmount: parsed.data.targetAmount } : {}),
        ...(parsed.data.startDate !== undefined ? { startDate: parsed.data.startDate } : {}),
        ...(parsed.data.endDate !== undefined ? { endDate: parsed.data.endDate } : {}),
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      },
    });
    res.json({ program });
  });

  router.delete('/programs/:id', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const existing = await prisma.fundraisingProgram.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Program tidak ditemukan' });
      return;
    }
    await prisma.fundraisingProgram.delete({ where: { id } });
    res.json({ ok: true });
  });

  // ==================== DONATIONS ====================
  router.get('/donations', async (req: Request, res: Response): Promise<void> => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const programId =
      typeof req.query.programId === 'string' && req.query.programId.trim()
        ? req.query.programId.trim()
        : undefined;
    const status =
      typeof req.query.status === 'string' && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : undefined;
    const paymentMethod =
      typeof req.query.paymentMethod === 'string' && req.query.paymentMethod.trim()
        ? req.query.paymentMethod.trim().toUpperCase()
        : undefined;
    const fromDate = parseDateParam(req.query.from, false);
    const toDate = parseDateParam(req.query.to, true);
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(5, Number.parseInt(String(req.query.limit ?? '25'), 10) || 25));

    const allRows = await prisma.donationRecord.findMany({
      where: {
        ...(programId === 'general' ? { programId: null } : programId ? { programId } : {}),
        ...(status ? { status } : {}),
        ...(paymentMethod ? { paymentMethod } : {}),
        ...(fromDate || toDate
          ? {
              donationDate: {
                ...(fromDate ? { gte: fromDate } : {}),
                ...(toDate ? { lte: toDate } : {}),
              },
            }
          : {}),
      },
      include: { program: { select: { id: true, name: true, category: true } } },
      orderBy: [{ donationDate: 'desc' }, { createdAt: 'desc' }],
    });

    const filtered = search
      ? allRows.filter(
          (d) =>
            d.donorName.toLowerCase().includes(search) ||
            d.canonicalPhone.includes(search) ||
            (d.receiptNo ?? '').toLowerCase().includes(search) ||
            (d.notes ?? '').toLowerCase().includes(search) ||
            (d.program?.name ?? '').toLowerCase().includes(search)
        )
      : allRows;

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const items = filtered.slice(offset, offset + limit).map((d) => ({
      id: d.id,
      programId: d.programId,
      programName: d.program?.name ?? null,
      programCategory: d.program?.category ?? null,
      canonicalPhone: d.canonicalPhone,
      donorName: d.donorName,
      donorSapaan: d.donorSapaan ?? null,
      sourceDeviceId: d.sourceDeviceId ?? null,
      amount: d.amount,
      donationDate: d.donationDate,
      paymentMethod: d.paymentMethod,
      status: d.status,
      receiptNo: d.receiptNo ?? null,
      notes: d.notes ?? null,
      createdAt: d.createdAt,
    }));

    const totalAmountFiltered = filtered
      .filter((d) => d.status === 'VERIFIED')
      .reduce((s, d) => s + d.amount, 0);

    res.json({
      donations: items,
      pagination: { page, limit, total, totalPages },
      summary: { totalAmountFiltered, totalCount: total },
    });
  });

  router.get('/donations/export', async (req: Request, res: Response): Promise<void> => {
    const programId =
      typeof req.query.programId === 'string' && req.query.programId.trim()
        ? req.query.programId.trim()
        : undefined;
    const status =
      typeof req.query.status === 'string' && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : undefined;
    const fromDate = parseDateParam(req.query.from, false);
    const toDate = parseDateParam(req.query.to, true);

    const rows = await prisma.donationRecord.findMany({
      where: {
        ...(programId === 'general' ? { programId: null } : programId ? { programId } : {}),
        ...(status ? { status } : {}),
        ...(fromDate || toDate
          ? {
              donationDate: {
                ...(fromDate ? { gte: fromDate } : {}),
                ...(toDate ? { lte: toDate } : {}),
              },
            }
          : {}),
      },
      include: { program: { select: { name: true, category: true } } },
      orderBy: { donationDate: 'desc' },
    });

    const headers = [
      'Tanggal',
      'Sapaan',
      'Nama Donatur',
      'Nomor WA',
      'Program',
      'Kategori',
      'Nominal (IDR)',
      'Metode',
      'Status',
      'No. Kuitansi',
      'Catatan',
    ];
    const dataRows = rows.map((d) => [
      d.donationDate.toISOString().slice(0, 10),
      d.donorSapaan ?? '',
      d.donorName,
      d.canonicalPhone,
      d.program?.name ?? 'Donasi Umum',
      d.program?.category ?? 'Infaq',
      d.amount,
      d.paymentMethod,
      d.status,
      d.receiptNo ?? '',
      d.notes ?? '',
    ]);

    const buffer = buildXlsxBuffer('Laporan Donasi', headers, dataRows);
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="laporan-donasi-waku-${dateStamp}.xlsx"`
    );
    res.send(buffer);
  });

  router.post('/donations', async (req: Request, res: Response): Promise<void> => {
    const parsed = createDonationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data transaksi donasi tidak valid' });
      return;
    }

    const canonicalPhone = normalizeCanonicalPhone(parsed.data.phone);
    if (!canonicalPhone || canonicalPhone.length < 8) {
      res.status(400).json({ error: 'Nomor WhatsApp donatur tidak valid (minimal 8 digit)' });
      return;
    }

    if (parsed.data.programId) {
      const prog = await prisma.fundraisingProgram.findUnique({
        where: { id: parsed.data.programId },
        select: { id: true },
      });
      if (!prog) {
        res.status(404).json({ error: 'Program fundraising tidak ditemukan' });
        return;
      }
    }

    const donation = await prisma.donationRecord.create({
      data: {
        programId: parsed.data.programId ?? null,
        canonicalPhone,
        donorName: parsed.data.donorName,
        donorSapaan: parsed.data.donorSapaan ?? null,
        sourceDeviceId: parsed.data.sourceDeviceId ?? null,
        amount: parsed.data.amount,
        donationDate: parsed.data.donationDate,
        paymentMethod: parsed.data.paymentMethod,
        status: parsed.data.status,
        receiptNo: parsed.data.receiptNo?.trim() || null,
        notes: parsed.data.notes?.trim() || null,
        createdByUserId: req.authUser!.id,
      },
      include: { program: { select: { id: true, name: true, category: true } } },
    });

    res.status(201).json({
      donation: {
        ...donation,
        programName: donation.program?.name ?? null,
      },
    });
  });

  router.patch('/donations/:id', async (req: Request, res: Response): Promise<void> => {
    const parsed = updateDonationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data pembaruan donasi tidak valid' });
      return;
    }
    const id = String(req.params.id ?? '');
    const existing = await prisma.donationRecord.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Transaksi donasi tidak ditemukan' });
      return;
    }

    let nextPhone: string | undefined;
    if (parsed.data.phone !== undefined) {
      nextPhone = normalizeCanonicalPhone(parsed.data.phone);
      if (!nextPhone || nextPhone.length < 8) {
        res.status(400).json({ error: 'Nomor WhatsApp donatur tidak valid' });
        return;
      }
    }

    const donation = await prisma.donationRecord.update({
      where: { id },
      data: {
        ...(parsed.data.programId !== undefined ? { programId: parsed.data.programId } : {}),
        ...(nextPhone !== undefined ? { canonicalPhone: nextPhone } : {}),
        ...(parsed.data.donorName !== undefined ? { donorName: parsed.data.donorName } : {}),
        ...(parsed.data.donorSapaan !== undefined ? { donorSapaan: parsed.data.donorSapaan } : {}),
        ...(parsed.data.amount !== undefined ? { amount: parsed.data.amount } : {}),
        ...(parsed.data.donationDate !== undefined ? { donationDate: parsed.data.donationDate } : {}),
        ...(parsed.data.paymentMethod !== undefined ? { paymentMethod: parsed.data.paymentMethod } : {}),
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.receiptNo !== undefined
          ? { receiptNo: parsed.data.receiptNo?.trim() || null }
          : {}),
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes?.trim() || null } : {}),
      },
      include: { program: { select: { id: true, name: true, category: true } } },
    });

    res.json({
      donation: {
        ...donation,
        programName: donation.program?.name ?? null,
      },
    });
  });

  router.delete('/donations/:id', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id ?? '');
    const existing = await prisma.donationRecord.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Transaksi donasi tidak ditemukan' });
      return;
    }
    await prisma.donationRecord.delete({ where: { id } });
    res.json({ ok: true });
  });

  // ==================== DONORS (CROSS-DEVICE) ====================
  router.get('/donors', async (req: Request, res: Response): Promise<void> => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const retention =
      typeof req.query.retention === 'string' ? req.query.retention.trim().toUpperCase() : 'ALL';

    const verified = await prisma.donationRecord.findMany({
      where: { status: 'VERIFIED' },
      orderBy: { donationDate: 'desc' },
    });

    const nowMs = Date.now();
    const ninetyDaysMs = 90 * 24 * 3600 * 1000;

    const map = new Map<
      string,
      {
        canonicalPhone: string;
        donorName: string;
        donorSapaan: string | null;
        totalAmount: number;
        txCount: number;
        firstDonationDate: Date;
        lastDonationDate: Date;
      }
    >();

    for (const d of verified) {
      const existing = map.get(d.canonicalPhone);
      if (!existing) {
        map.set(d.canonicalPhone, {
          canonicalPhone: d.canonicalPhone,
          donorName: d.donorName,
          donorSapaan: d.donorSapaan ?? null,
          totalAmount: d.amount,
          txCount: 1,
          firstDonationDate: d.donationDate,
          lastDonationDate: d.donationDate,
        });
      } else {
        existing.totalAmount += d.amount;
        existing.txCount += 1;
        if (d.donationDate < existing.firstDonationDate) {
          existing.firstDonationDate = d.donationDate;
        }
        if (d.donationDate > existing.lastDonationDate) {
          existing.lastDonationDate = d.donationDate;
          existing.donorName = d.donorName;
          if (d.donorSapaan) existing.donorSapaan = d.donorSapaan;
        }
      }
    }

    const donors = Array.from(map.values())
      .map((d) => {
        const daysSinceLast = Math.floor((nowMs - d.lastDonationDate.getTime()) / (24 * 3600 * 1000));
        const retentionStatus: 'BARU' | 'RUTIN' | 'PASIF' =
          nowMs - d.lastDonationDate.getTime() > ninetyDaysMs
            ? 'PASIF'
            : d.txCount >= 2
              ? 'RUTIN'
              : 'BARU';
        return {
          ...d,
          averageAmount: d.txCount > 0 ? d.totalAmount / d.txCount : 0,
          daysSinceLast: Math.max(0, daysSinceLast),
          retentionStatus,
        };
      })
      .filter((d) => (retention !== 'ALL' ? d.retentionStatus === retention : true))
      .filter((d) =>
        search
          ? d.donorName.toLowerCase().includes(search) || d.canonicalPhone.includes(search)
          : true
      )
      .sort((a, b) => b.totalAmount - a.totalAmount);

    res.json({ donors });
  });

  router.get('/donors/:phone', async (req: Request, res: Response): Promise<void> => {
    const canonicalPhone = normalizeCanonicalPhone(String(req.params.phone ?? ''));
    if (!canonicalPhone) {
      res.status(400).json({ error: 'Nomor donatur tidak valid' });
      return;
    }

    const donations = await prisma.donationRecord.findMany({
      where: { canonicalPhone },
      include: { program: { select: { id: true, name: true, category: true } } },
      orderBy: { donationDate: 'desc' },
    });

    const verified = donations.filter((d) => d.status === 'VERIFIED');
    const latest = donations[0];

    res.json({
      donor: latest
        ? {
            canonicalPhone,
            donorName: latest.donorName,
            donorSapaan: latest.donorSapaan ?? null,
            totalAmount: verified.reduce((s, d) => s + d.amount, 0),
            txCount: verified.length,
          }
        : null,
      donations: donations.map((d) => ({
        id: d.id,
        programId: d.programId,
        programName: d.program?.name ?? null,
        amount: d.amount,
        donationDate: d.donationDate,
        paymentMethod: d.paymentMethod,
        status: d.status,
        receiptNo: d.receiptNo ?? null,
        notes: d.notes ?? null,
      })),
    });
  });

  // ==================== CONTACTS LOOKUP (CROSS-DEVICE) ====================
  router.get('/contacts-lookup', async (req: Request, res: Response): Promise<void> => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const authUser = req.authUser!;

    let allowedDeviceDbIds: string[] | undefined;
    if (authUser.role !== 'ADMIN') {
      const access = await prisma.userDeviceAccess.findMany({
        where: { userId: authUser.id },
        select: { deviceId: true },
      });
      allowedDeviceDbIds = access.map((a) => a.deviceId);
      if (allowedDeviceDbIds.length === 0) {
        res.json({ contacts: [] });
        return;
      }
    }

    const savedContacts = await prisma.savedContact.findMany({
      where: allowedDeviceDbIds ? { deviceId: { in: allowedDeviceDbIds } } : undefined,
      orderBy: { name: 'asc' },
      take: 1000,
    });

    const dedupMap = new Map<
      string,
      { canonicalPhone: string; name: string; sapaan: string | null; namaBc: string | null }
    >();
    for (const c of savedContacts) {
      const canonical = normalizeCanonicalPhone(c.jid);
      if (!canonical) continue;
      const existing = dedupMap.get(canonical);
      if (!existing) {
        dedupMap.set(canonical, {
          canonicalPhone: canonical,
          name: c.name,
          sapaan: c.sapaan ?? null,
          namaBc: c.namaBc ?? null,
        });
      } else {
        if (!existing.sapaan && c.sapaan) existing.sapaan = c.sapaan;
        if (!existing.namaBc && c.namaBc) existing.namaBc = c.namaBc;
      }
    }

    const list = Array.from(dedupMap.values())
      .filter((c) =>
        search
          ? c.name.toLowerCase().includes(search) ||
            (c.namaBc ?? '').toLowerCase().includes(search) ||
            c.canonicalPhone.includes(search)
          : true
      )
      .slice(0, 50);

    res.json({ contacts: list });
  });

  return router;
}
