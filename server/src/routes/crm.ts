import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { createRequireAuth, createRequireDeviceAccess } from '../middleware/auth.js';
import type { GowaClient } from '../services/gowaClient.js';
import type { SseHub } from '../services/sseHub.js';
import { BroadcastRunner, shuffleArray } from '../services/broadcastService.js';
import { normalizeCanonicalPhone, toCanonicalWhatsAppJid } from '../lib/phone.js';
import {
  buildXlsxBuffer,
  isValidXlsxMagicBytes,
  parseXlsxRows,
} from '../services/excelService.js';

const xlsxUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const CONTACT_XLSX_HEADERS = [
  'Nama',
  'Sapaan',
  'Nama Broadcast',
  'Nomor WA',
  'Catatan',
  'Label',
];

const deduplicateSchema = z.object({
  canonicalPhone: z.string().trim().max(30).optional(),
});

const labelSchema = z.object({
  name: z.string().trim().min(1).max(50),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#1d4ed8'),
});

const updateLabelSchema = z
  .object({
    name: z.string().trim().min(1).max(50).optional(),
    color: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
  })
  .refine((data) => data.name !== undefined || data.color !== undefined, {
    message: 'Minimal nama atau warna label harus diisi',
  });

const sapaanSchema = z.preprocess(
  (val) => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length === 0 ? null : trimmed;
    }
    return val;
  },
  z.enum(['Bapak', 'Ibu']).nullable().optional()
);

const assignContactLabelsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  sapaan: sapaanSchema,
  namaBc: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  labelIds: z.array(z.string().min(1)).max(20),
});

const bulkAddContactsToLabelSchema = z.object({
  contacts: z
    .array(
      z.object({
        jid: z.string().trim().min(5).max(120),
        name: z.string().trim().max(120).optional(),
      })
    )
    .min(1)
    .max(200),
});

const templateSchema = z.object({
  title: z.string().trim().min(1).max(100),
  category: z.string().trim().min(1).max(50).default('Umum'),
  content: z.string().trim().min(1).max(10000),
});

const createBroadcastSchema = z.object({
  name: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(10000),
  labelIds: z.array(z.string().min(1)).default([]),
  manualRecipients: z
    .array(
      z.object({
        jid: z.string().trim().min(5),
        name: z.string().trim().max(120).default(''),
      })
    )
    .default([]),
  minDelaySec: z.number().int().min(1).max(120).default(15),
  maxDelaySec: z.number().int().min(1).max(300).default(40),
  batchSize: z.number().int().min(1).max(200).default(10),
  batchSizeMax: z.number().int().min(1).max(200).default(15),
  batchPauseSec: z.number().int().min(5).max(3600).default(300),
  batchPauseMaxSec: z.number().int().min(5).max(3600).default(600),
  useInvisibleChars: z.boolean().default(true),
  useSpintax: z.boolean().default(true),
  appendUniqueSuffix: z.boolean().default(false),
  appendOptOutFooter: z.boolean().default(true),
  validateNumber: z.boolean().default(true),
  simulateTyping: z.boolean().default(true),
  dailyLimit: z.number().int().min(0).max(5000).default(40),
  enforceQuietHours: z.boolean().default(true),
  activeStartHour: z.number().int().min(0).max(23).default(8),
  activeEndHour: z.number().int().min(0).max(23).default(20),
  cooldownHours: z.number().int().min(0).max(720).default(24),
  shuffleRecipients: z.boolean().default(true),
});

const updateBroadcastSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    message: z.string().trim().min(1).max(10000).optional(),
    appendOptOutFooter: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.name !== undefined || d.message !== undefined || d.appendOptOutFooter !== undefined,
    { message: 'Minimal satu field harus diperbarui' }
  );

const blacklistSchema = z.object({
  jid: z.string().trim().min(5).max(120),
  reason: z.string().trim().max(250).optional().nullable(),
});

function normalizeJid(raw: string): string {
  return toCanonicalWhatsAppJid(raw);
}

function normalizeSapaanValue(raw: string): 'Bapak' | 'Ibu' | null {
  const lower = raw.trim().toLowerCase();
  if (lower === 'bapak' || lower === 'pak' || lower === 'bpk') return 'Bapak';
  if (lower === 'ibu' || lower === 'bu') return 'Ibu';
  return null;
}

export function createCrmRouter(
  prisma: PrismaClient,
  gowa: GowaClient,
  sseHub: SseHub,
  jwtSecret: string
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  const requireReadAccess = createRequireDeviceAccess(prisma, { requireSend: false });
  const requireSendAccess = createRequireDeviceAccess(prisma, { requireSend: true });
  const runner = new BroadcastRunner(prisma, gowa, sseHub);

  router.use(requireAuth);

  // ==================== LABELS ====================
  router.get('/:deviceId/labels', requireReadAccess, async (req: Request, res: Response): Promise<void> => {
    const labels = await prisma.contactLabel.findMany({
      where: { deviceId: req.deviceAccess!.deviceDbId },
      include: { _count: { select: { contacts: true } } },
      orderBy: { name: 'asc' },
    });
    res.json({
      labels: labels.map((l) => ({
        id: l.id,
        name: l.name,
        color: l.color,
        contactCount: l._count.contacts,
      })),
    });
  });

  router.post('/:deviceId/labels', requireReadAccess, async (req: Request, res: Response): Promise<void> => {
    const parsed = labelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Nama label dan warna hex valid wajib diisi' });
      return;
    }

    try {
      const label = await prisma.contactLabel.create({
        data: {
          deviceId: req.deviceAccess!.deviceDbId,
          name: parsed.data.name,
          color: parsed.data.color,
        },
      });
      res.status(201).json({ label: { ...label, contactCount: 0 } });
    } catch {
      res.status(409).json({ error: 'Label dengan nama tersebut sudah ada' });
    }
  });

  router.patch(
    '/:deviceId/labels/:labelId',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = updateLabelSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Nama label dan warna hex valid wajib diisi' });
        return;
      }

      const labelId = String(req.params.labelId ?? '');
      const existing = await prisma.contactLabel.findFirst({
        where: { id: labelId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Label tidak ditemukan' });
        return;
      }

      try {
        const label = await prisma.contactLabel.update({
          where: { id: labelId },
          data: {
            name: parsed.data.name ?? existing.name,
            color: parsed.data.color ?? existing.color,
          },
          include: { _count: { select: { contacts: true } } },
        });
        res.json({
          label: {
            id: label.id,
            name: label.name,
            color: label.color,
            contactCount: label._count.contacts,
          },
        });
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === 'P2002') {
          res.status(409).json({ error: 'Label dengan nama tersebut sudah ada' });
          return;
        }
        throw err;
      }
    }
  );

  router.delete(
    '/:deviceId/labels/:labelId',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const labelId = String(req.params.labelId ?? '');
      await prisma.contactLabel.deleteMany({
        where: { id: labelId, deviceId: req.deviceAccess!.deviceDbId },
      });
      res.json({ ok: true });
    }
  );

  router.post(
    '/:deviceId/labels/:labelId/contacts',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = bulkAddContactsToLabelSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal 1 kontak valid untuk ditambahkan ke label' });
        return;
      }

      const labelId = String(req.params.labelId ?? '');
      const deviceDbId = req.deviceAccess!.deviceDbId;
      const label = await prisma.contactLabel.findFirst({
        where: { id: labelId, deviceId: deviceDbId },
      });
      if (!label) {
        res.status(404).json({ error: 'Label tidak ditemukan' });
        return;
      }

      let added = 0;
      for (const item of parsed.data.contacts) {
        const jid = normalizeJid(item.jid);
        if (!jid) continue;
        const fallbackName = item.name?.trim() || jid.replace(/@.+$/, '');
        const contact = await prisma.savedContact.upsert({
          where: { deviceId_jid: { deviceId: deviceDbId, jid } },
          update: item.name?.trim() ? { name: item.name.trim() } : {},
          create: {
            deviceId: deviceDbId,
            jid,
            name: fallbackName,
          },
        });

        await prisma.savedContactLabel.upsert({
          where: {
            contactId_labelId: {
              contactId: contact.id,
              labelId: label.id,
            },
          },
          update: {},
          create: {
            contactId: contact.id,
            labelId: label.id,
          },
        });
        added += 1;
      }

      res.status(201).json({ ok: true, added });
    }
  );

  // ==================== CRM CONTACTS + LABELS ====================
  router.get(
    '/:deviceId/crm/contacts',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const labelId = typeof req.query.labelId === 'string' ? req.query.labelId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const onlyDuplicates = req.query.onlyDuplicates === 'true';

      const savedContacts = await prisma.savedContact.findMany({
        where: {
          deviceId: req.deviceAccess!.deviceDbId,
          ...(labelId ? { labels: { some: { labelId } } } : {}),
        },
        include: {
          labels: { include: { label: true } },
        },
        orderBy: { name: 'asc' },
      });

      const phoneCounts = new Map<string, number>();
      for (const c of savedContacts) {
        const canonical = normalizeCanonicalPhone(c.jid);
        if (canonical) {
          phoneCounts.set(canonical, (phoneCounts.get(canonical) ?? 0) + 1);
        }
      }

      let groupCount = 0;
      let extraContactCount = 0;
      for (const count of phoneCounts.values()) {
        if (count > 1) {
          groupCount += 1;
          extraContactCount += count - 1;
        }
      }

      const list = savedContacts
        .map((c) => {
          const canonicalPhone = normalizeCanonicalPhone(c.jid);
          const dupCount = canonicalPhone ? (phoneCounts.get(canonicalPhone) ?? 1) : 1;
          return {
            id: c.id,
            jid: c.jid,
            canonicalPhone,
            isDuplicate: dupCount > 1,
            duplicateCount: dupCount,
            name: c.name,
            sapaan: c.sapaan ?? null,
            namaBc: c.namaBc ?? null,
            notes: c.notes,
            labels: c.labels.map((cl) => ({
              id: cl.label.id,
              name: cl.label.name,
              color: cl.label.color,
            })),
          };
        })
        .filter((c) => (onlyDuplicates ? c.isDuplicate : true))
        .filter((c) =>
          search
            ? c.name.toLowerCase().includes(search) ||
              (c.namaBc ?? '').toLowerCase().includes(search) ||
              c.jid.toLowerCase().includes(search) ||
              c.canonicalPhone.includes(search)
            : true
        );

      res.json({
        contacts: list,
        duplicateSummary: { groupCount, extraContactCount },
      });
    }
  );

  router.get(
    '/:deviceId/crm/contacts/export',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const labelId = typeof req.query.labelId === 'string' ? req.query.labelId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      const savedContacts = await prisma.savedContact.findMany({
        where: {
          deviceId: req.deviceAccess!.deviceDbId,
          ...(labelId ? { labels: { some: { labelId } } } : {}),
        },
        include: { labels: { include: { label: true } } },
        orderBy: { name: 'asc' },
      });

      const filtered = savedContacts.filter((c) => {
        if (!search) return true;
        const canonical = normalizeCanonicalPhone(c.jid);
        return (
          c.name.toLowerCase().includes(search) ||
          (c.namaBc ?? '').toLowerCase().includes(search) ||
          c.jid.toLowerCase().includes(search) ||
          canonical.includes(search)
        );
      });

      const rows = filtered.map((c) => [
        c.name,
        c.sapaan ?? '',
        c.namaBc ?? '',
        normalizeCanonicalPhone(c.jid) || c.jid.replace(/@.+$/, ''),
        c.notes ?? '',
        c.labels.map((cl) => cl.label.name).join(', '),
      ]);

      const buffer = buildXlsxBuffer('Kontak WAKU', CONTACT_XLSX_HEADERS, rows);
      const dateStamp = new Date().toISOString().slice(0, 10);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="kontak-waku-${dateStamp}.xlsx"`);
      res.send(buffer);
    }
  );

  router.get(
    '/:deviceId/crm/contacts/import-template',
    requireReadAccess,
    (_req: Request, res: Response): void => {
      const buffer = buildXlsxBuffer('Template Kontak', CONTACT_XLSX_HEADERS, [
        ['Budi - Reseller', 'Bapak', 'Budi Santoso', '6281234567890', 'Donatur tetap', 'Donatur, VIP'],
      ]);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="template-kontak-waku.xlsx"');
      res.send(buffer);
    }
  );

  router.post(
    '/:deviceId/crm/contacts/import',
    requireReadAccess,
    xlsxUpload.single('file'),
    async (req: Request, res: Response): Promise<void> => {
      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: 'File Excel (.xlsx) wajib diunggah' });
        return;
      }
      if (!isValidXlsxMagicBytes(file.buffer)) {
        res.status(400).json({ error: 'File tidak valid. Pastikan berformat Excel (.xlsx)' });
        return;
      }

      let rows: string[][];
      try {
        rows = parseXlsxRows(file.buffer, 5000);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Gagal membaca file Excel (.xlsx)',
        });
        return;
      }

      if (rows.length < 2) {
        res.status(400).json({ error: 'File Excel kosong atau hanya berisi header' });
        return;
      }

      const headers = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
      const findCol = (aliases: string[]): number =>
        headers.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));

      const nameCol = findCol(['nama kontak', 'nama', 'name']);
      const sapaanCol = findCol(['sapaan', 'title', 'panggilan']);
      const namaBcCol = findCol(['nama broadcast', 'nama_bc', 'namabc', 'bc']);
      const phoneCol = findCol(['nomor wa', 'nomor', 'no hp', 'no. hp', 'phone', 'hp', 'wa', 'telepon']);
      const notesCol = findCol(['catatan', 'notes', 'note', 'keterangan']);
      const labelCol = findCol(['label', 'labels', 'tag']);

      if (phoneCol < 0) {
        res.status(400).json({
          error: 'Kolom Nomor WA / Phone tidak ditemukan pada baris header Excel',
        });
        return;
      }

      const deviceDbId = req.deviceAccess!.deviceDbId;
      const existingContacts = await prisma.savedContact.findMany({
        where: { deviceId: deviceDbId },
        include: { labels: { include: { label: true } } },
      });

      const byCanonical = new Map<string, (typeof existingContacts)[number]>();
      for (const c of existingContacts) {
        const canonical = normalizeCanonicalPhone(c.jid);
        if (canonical && !byCanonical.has(canonical)) {
          byCanonical.set(canonical, c);
        }
      }

      const labelCache = new Map<string, string>();
      const existingLabels = await prisma.contactLabel.findMany({
        where: { deviceId: deviceDbId },
      });
      for (const l of existingLabels) {
        labelCache.set(l.name.toLowerCase(), l.id);
      }

      const seenInFile = new Set<string>();
      let created = 0;
      let updated = 0;
      let skipped = 0;
      let duplicateInFile = 0;
      const errors: string[] = [];

      for (let i = 1; i < rows.length; i++) {
        const row = rows[i] ?? [];
        const rawPhone = (row[phoneCol] ?? '').trim();
        const canonical = normalizeCanonicalPhone(rawPhone);
        if (!canonical || canonical.length < 8) {
          skipped += 1;
          if (errors.length < 15) {
            errors.push(`Baris ${i + 1}: nomor "${rawPhone}" tidak valid`);
          }
          continue;
        }
        if (seenInFile.has(canonical)) {
          duplicateInFile += 1;
          continue;
        }
        seenInFile.add(canonical);

        const rawName = (nameCol >= 0 ? row[nameCol] : '')?.trim() || canonical;
        const parsedSapaan = sapaanCol >= 0 ? normalizeSapaanValue(row[sapaanCol] ?? '') : null;
        const rawNamaBc = namaBcCol >= 0 ? (row[namaBcCol] ?? '').trim().slice(0, 120) : '';
        const rawNotes = notesCol >= 0 ? (row[notesCol] ?? '').trim().slice(0, 500) : '';
        const rawLabels = labelCol >= 0 ? (row[labelCol] ?? '').trim() : '';

        const existing = byCanonical.get(canonical);
        let contactId: string;
        if (existing) {
          await prisma.savedContact.update({
            where: { id: existing.id },
            data: {
              name: rawName.slice(0, 120) || existing.name,
              ...(parsedSapaan ? { sapaan: parsedSapaan } : {}),
              ...(rawNamaBc ? { namaBc: rawNamaBc } : {}),
              ...(rawNotes ? { notes: rawNotes } : {}),
            },
          });
          contactId = existing.id;
          updated += 1;
        } else {
          const jid = `${canonical}@s.whatsapp.net`;
          const createdContact = await prisma.savedContact.create({
            data: {
              deviceId: deviceDbId,
              jid,
              name: rawName.slice(0, 120),
              sapaan: parsedSapaan,
              namaBc: rawNamaBc || null,
              notes: rawNotes || null,
            },
          });
          contactId = createdContact.id;
          created += 1;
        }

        if (rawLabels) {
          const labelNames = rawLabels
            .split(/[,;|]/)
            .map((s) => s.trim().slice(0, 50))
            .filter(Boolean);
          for (const lblName of labelNames) {
            const key = lblName.toLowerCase();
            let lblId = labelCache.get(key);
            if (!lblId) {
              const upsertedLabel = await prisma.contactLabel.upsert({
                where: { deviceId_name: { deviceId: deviceDbId, name: lblName } },
                update: {},
                create: { deviceId: deviceDbId, name: lblName, color: '#1d4ed8' },
              });
              lblId = upsertedLabel.id;
              labelCache.set(key, lblId);
            }
            await prisma.savedContactLabel.upsert({
              where: { contactId_labelId: { contactId, labelId: lblId } },
              update: {},
              create: { contactId, labelId: lblId },
            });
          }
        }
      }

      res.json({
        ok: true,
        created,
        updated,
        skipped,
        duplicateInFile,
        errors,
      });
    }
  );

  router.post(
    '/:deviceId/crm/contacts/deduplicate',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = deduplicateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Parameter deduplikasi tidak valid' });
        return;
      }

      const targetCanonical = parsed.data.canonicalPhone
        ? normalizeCanonicalPhone(parsed.data.canonicalPhone)
        : '';
      const deviceDbId = req.deviceAccess!.deviceDbId;

      const allContacts = await prisma.savedContact.findMany({
        where: { deviceId: deviceDbId },
        include: { labels: { include: { label: true } } },
      });

      const groups = new Map<string, typeof allContacts>();
      for (const c of allContacts) {
        const canonical = normalizeCanonicalPhone(c.jid);
        if (!canonical) continue;
        if (targetCanonical && canonical !== targetCanonical) continue;
        const arr = groups.get(canonical) ?? [];
        arr.push(c);
        groups.set(canonical, arr);
      }

      let mergedGroups = 0;
      let removedCount = 0;

      for (const [canonical, items] of groups.entries()) {
        if (items.length <= 1) continue;
        const canonicalJid = `${canonical}@s.whatsapp.net`;

        const scoreContact = (c: (typeof items)[number]): number => {
          let score = 0;
          if (c.jid === canonicalJid) score += 100;
          if (c.namaBc?.trim()) score += 10;
          if (c.sapaan?.trim()) score += 5;
          if (c.notes?.trim()) score += 3;
          score += c.labels.length * 2;
          return score;
        };

        const sorted = [...items].sort((a, b) => {
          const diff = scoreContact(b) - scoreContact(a);
          if (diff !== 0) return diff;
          return (b.updatedAt?.getTime?.() ?? 0) - (a.updatedAt?.getTime?.() ?? 0);
        });

        const keeper = sorted[0]!;
        const duplicates = sorted.slice(1);

        let mergedSapaan = keeper.sapaan;
        let mergedNamaBc = keeper.namaBc;
        let mergedNotes = keeper.notes;
        const labelIdsToAttach = new Set<string>();

        for (const dup of duplicates) {
          if (!mergedSapaan && dup.sapaan) mergedSapaan = dup.sapaan;
          if (!mergedNamaBc && dup.namaBc) mergedNamaBc = dup.namaBc;
          if (!mergedNotes && dup.notes) mergedNotes = dup.notes;
          for (const cl of dup.labels) {
            labelIdsToAttach.add(cl.label.id);
          }
          await prisma.savedContact.delete({ where: { id: dup.id } });
          removedCount += 1;
        }

        for (const lblId of labelIdsToAttach) {
          await prisma.savedContactLabel.upsert({
            where: { contactId_labelId: { contactId: keeper.id, labelId: lblId } },
            update: {},
            create: { contactId: keeper.id, labelId: lblId },
          });
        }

        await prisma.savedContact.update({
          where: { id: keeper.id },
          data: {
            ...(keeper.jid !== canonicalJid ? { jid: canonicalJid } : {}),
            sapaan: mergedSapaan,
            namaBc: mergedNamaBc,
            notes: mergedNotes,
          },
        });

        mergedGroups += 1;
      }

      res.json({ ok: true, mergedGroups, removedCount });
    }
  );

  router.put(
    '/:deviceId/contacts/:jid/labels',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = assignContactLabelsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid contact labels payload' });
        return;
      }

      const jid = normalizeJid(String(req.params.jid ?? ''));
      const deviceDbId = req.deviceAccess!.deviceDbId;
      const normalizedNamaBc =
        parsed.data.namaBc === undefined
          ? undefined
          : parsed.data.namaBc && parsed.data.namaBc.trim().length > 0
            ? parsed.data.namaBc.trim()
            : null;

      const normalizedSapaan = parsed.data.sapaan;

      const contact = await prisma.savedContact.upsert({
        where: { deviceId_jid: { deviceId: deviceDbId, jid } },
        update: {
          ...(parsed.data.name ? { name: parsed.data.name } : {}),
          ...(normalizedSapaan !== undefined ? { sapaan: normalizedSapaan } : {}),
          ...(normalizedNamaBc !== undefined ? { namaBc: normalizedNamaBc } : {}),
          ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
        },
        create: {
          deviceId: deviceDbId,
          jid,
          name: parsed.data.name || jid.replace(/@.+$/, ''),
          sapaan: normalizedSapaan ?? null,
          namaBc: normalizedNamaBc ?? null,
          notes: parsed.data.notes ?? null,
        },
      });

      const validLabels = await prisma.contactLabel.findMany({
        where: {
          deviceId: deviceDbId,
          id: { in: parsed.data.labelIds },
        },
        select: { id: true },
      });

      await prisma.savedContactLabel.deleteMany({ where: { contactId: contact.id } });
      if (validLabels.length > 0) {
        await prisma.savedContactLabel.createMany({
          data: validLabels.map((l) => ({ contactId: contact.id, labelId: l.id })),
        });
      }

      const updated = await prisma.savedContact.findUnique({
        where: { id: contact.id },
        include: { labels: { include: { label: true } } },
      });

      res.json({
        contact: updated
          ? {
              id: updated.id,
              jid: updated.jid,
              name: updated.name,
              sapaan: updated.sapaan ?? null,
              namaBc: updated.namaBc ?? null,
              notes: updated.notes,
              labels: updated.labels.map((cl) => ({
                id: cl.label.id,
                name: cl.label.name,
                color: cl.label.color,
              })),
            }
          : null,
      });
    }
  );

  // ==================== CHAT TEMPLATES ====================
  router.get(
    '/:deviceId/templates',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const templates = await prisma.chatTemplate.findMany({
        where: { deviceId: req.deviceAccess!.deviceDbId },
        orderBy: [{ category: 'asc' }, { title: 'asc' }],
      });
      res.json({ templates });
    }
  );

  router.post(
    '/:deviceId/templates',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = templateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Judul dan isi template wajib diisi' });
        return;
      }

      const template = await prisma.chatTemplate.create({
        data: {
          deviceId: req.deviceAccess!.deviceDbId,
          createdByUserId: req.authUser!.id,
          title: parsed.data.title,
          category: parsed.data.category,
          content: parsed.data.content,
        },
      });
      res.status(201).json({ template });
    }
  );

  router.patch(
    '/:deviceId/templates/:templateId',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = templateSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid template update payload' });
        return;
      }

      const templateId = String(req.params.templateId ?? '');
      const existing = await prisma.chatTemplate.findFirst({
        where: { id: templateId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Template tidak ditemukan' });
        return;
      }

      const template = await prisma.chatTemplate.update({
        where: { id: templateId },
        data: {
          title: parsed.data.title ?? existing.title,
          category: parsed.data.category ?? existing.category,
          content: parsed.data.content ?? existing.content,
        },
      });
      res.json({ template });
    }
  );

  router.delete(
    '/:deviceId/templates/:templateId',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const templateId = String(req.params.templateId ?? '');
      await prisma.chatTemplate.deleteMany({
        where: { id: templateId, deviceId: req.deviceAccess!.deviceDbId },
      });
      res.json({ ok: true });
    }
  );

  // ==================== BROADCAST ANTI-BAN ====================
  router.get(
    '/:deviceId/broadcasts',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const campaigns = await prisma.broadcastCampaign.findMany({
        where: { deviceId: req.deviceAccess!.deviceDbId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });
      res.json({ campaigns });
    }
  );

  // ==================== BROADCAST BLACKLIST ====================
  router.get(
    '/:deviceId/broadcasts/blacklist',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const items = await prisma.broadcastBlacklist.findMany({
        where: { deviceId: req.deviceAccess!.deviceDbId },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ blacklist: items });
    }
  );

  router.post(
    '/:deviceId/broadcasts/blacklist',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = blacklistSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Nomor/JID blacklist tidak valid' });
        return;
      }

      const jid = normalizeJid(parsed.data.jid);
      const item = await prisma.broadcastBlacklist.upsert({
        where: {
          deviceId_jid: {
            deviceId: req.deviceAccess!.deviceDbId,
            jid,
          },
        },
        update: { reason: parsed.data.reason ?? null },
        create: {
          deviceId: req.deviceAccess!.deviceDbId,
          jid,
          reason: parsed.data.reason ?? null,
        },
      });
      res.status(201).json({ item });
    }
  );

  router.delete(
    '/:deviceId/broadcasts/blacklist/:id',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const id = String(req.params.id ?? '');
      await prisma.broadcastBlacklist.deleteMany({
        where: { id, deviceId: req.deviceAccess!.deviceDbId },
      });
      res.json({ ok: true });
    }
  );

  router.get(
    '/:deviceId/broadcasts/:campaignId',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const campaignId = String(req.params.campaignId ?? '');
      const campaign = await prisma.broadcastCampaign.findFirst({
        where: { id: campaignId, deviceId: req.deviceAccess!.deviceDbId },
        include: {
          recipients: { orderBy: { id: 'asc' }, take: 500 },
        },
      });
      if (!campaign) {
        res.status(404).json({ error: 'Campaign tidak ditemukan' });
        return;
      }
      res.json({ campaign });
    }
  );

  router.post(
    '/:deviceId/broadcasts',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = createBroadcastSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Konfigurasi broadcast tidak valid', details: parsed.error.flatten() });
        return;
      }

      const deviceDbId = req.deviceAccess!.deviceDbId;
      const recipientMap = new Map<string, { jid: string; name: string; sapaan: string | null }>();

      if (parsed.data.labelIds.length > 0) {
        const labeledContacts = await prisma.savedContact.findMany({
          where: {
            deviceId: deviceDbId,
            labels: { some: { labelId: { in: parsed.data.labelIds } } },
          },
        });
        for (const c of labeledContacts) {
          recipientMap.set(c.jid, {
            jid: c.jid,
            name: c.namaBc?.trim() || c.name,
            sapaan: c.sapaan ?? null,
          });
        }
      }

      const normalizedManual = parsed.data.manualRecipients
        .map((item) => ({
          jid: normalizeJid(item.jid),
          name: item.name.trim(),
        }))
        .filter((item) => Boolean(item.jid));

      const lookupJids = normalizedManual
        .filter((item) => !item.name && !recipientMap.has(item.jid))
        .map((item) => item.jid);

      const savedManualMap = new Map<string, { name: string; sapaan: string | null }>();
      if (lookupJids.length > 0) {
        const matchedSaved = await prisma.savedContact.findMany({
          where: {
            deviceId: deviceDbId,
            jid: { in: lookupJids },
          },
        });
        for (const c of matchedSaved) {
          savedManualMap.set(c.jid, {
            name: c.namaBc?.trim() || c.name,
            sapaan: c.sapaan ?? null,
          });
        }
      }

      for (const item of normalizedManual) {
        const existingRecip = recipientMap.get(item.jid);
        const savedRecip = savedManualMap.get(item.jid);
        recipientMap.set(item.jid, {
          jid: item.jid,
          name:
            item.name ||
            existingRecip?.name ||
            savedRecip?.name ||
            item.jid.replace(/@.+$/, ''),
          sapaan: existingRecip?.sapaan ?? savedRecip?.sapaan ?? null,
        });
      }

      const rawRecipients = Array.from(recipientMap.values());
      if (rawRecipients.length === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 penerima (dari label atau daftar nomor)' });
        return;
      }

      const recipients = parsed.data.shuffleRecipients
        ? shuffleArray(rawRecipients)
        : rawRecipients;

      const maxDelay = Math.max(parsed.data.minDelaySec, parsed.data.maxDelaySec);
      const maxBatchSize = Math.max(parsed.data.batchSize, parsed.data.batchSizeMax);
      const maxBatchPause = Math.max(parsed.data.batchPauseSec, parsed.data.batchPauseMaxSec);
      const campaign = await prisma.broadcastCampaign.create({
        data: {
          deviceId: deviceDbId,
          createdByUserId: req.authUser!.id,
          name: parsed.data.name,
          message: parsed.data.message,
          status: 'RUNNING',
          minDelaySec: parsed.data.minDelaySec,
          maxDelaySec: maxDelay,
          batchSize: parsed.data.batchSize,
          batchSizeMax: maxBatchSize,
          batchPauseSec: parsed.data.batchPauseSec,
          batchPauseMaxSec: maxBatchPause,
          useInvisibleChars: parsed.data.useInvisibleChars,
          useSpintax: parsed.data.useSpintax,
          appendUniqueSuffix: parsed.data.appendUniqueSuffix,
          appendOptOutFooter: parsed.data.appendOptOutFooter,
          validateNumber: parsed.data.validateNumber,
          simulateTyping: parsed.data.simulateTyping,
          dailyLimit: parsed.data.dailyLimit,
          enforceQuietHours: parsed.data.enforceQuietHours,
          activeStartHour: parsed.data.activeStartHour,
          activeEndHour: parsed.data.activeEndHour,
          cooldownHours: parsed.data.cooldownHours,
          shuffleRecipients: parsed.data.shuffleRecipients,
          totalCount: recipients.length,
          recipients: {
            create: recipients.map((r) => ({
              jid: r.jid,
              name: r.name,
              sapaan: r.sapaan,
              status: 'PENDING',
            })),
          },
        },
      });

      runner.start(campaign.id, req.deviceAccess!.gowaDeviceId);
      res.status(201).json({ campaign });
    }
  );

  router.patch(
    '/:deviceId/broadcasts/:campaignId',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = updateBroadcastSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Isi pesan broadcast tidak valid' });
        return;
      }

      const campaignId = String(req.params.campaignId ?? '');
      const existing = await prisma.broadcastCampaign.findFirst({
        where: { id: campaignId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Campaign tidak ditemukan' });
        return;
      }

      if (existing.status === 'RUNNING' || runner.isRunning(campaignId)) {
        res.status(409).json({
          error: 'Pause atau Stop campaign terlebih dahulu sebelum mengedit isi pesan',
        });
        return;
      }

      const updated = await prisma.broadcastCampaign.update({
        where: { id: campaignId },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.message !== undefined ? { message: parsed.data.message } : {}),
          ...(parsed.data.appendOptOutFooter !== undefined
            ? { appendOptOutFooter: parsed.data.appendOptOutFooter }
            : {}),
        },
      });
      res.json({ campaign: updated });
    }
  );

  router.post(
    '/:deviceId/broadcasts/:campaignId/pause',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const campaignId = String(req.params.campaignId ?? '');
      const existing = await prisma.broadcastCampaign.findFirst({
        where: { id: campaignId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Campaign tidak ditemukan' });
        return;
      }
      await runner.pause(campaignId);
      res.json({ ok: true });
    }
  );

  router.post(
    '/:deviceId/broadcasts/:campaignId/resume',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const campaignId = String(req.params.campaignId ?? '');
      const existing = await prisma.broadcastCampaign.findFirst({
        where: { id: campaignId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Campaign tidak ditemukan' });
        return;
      }

      const pendingCount = await prisma.broadcastRecipient.count({
        where: { campaignId, status: 'PENDING' },
      });
      if (pendingCount === 0) {
        res.status(400).json({ error: 'Tidak ada sisa penerima yang belum terkirim pada campaign ini' });
        return;
      }

      await prisma.broadcastCampaign.update({
        where: { id: campaignId },
        data: { status: 'RUNNING', completedAt: null },
      });
      runner.start(campaignId, req.deviceAccess!.gowaDeviceId);
      res.json({ ok: true, pendingCount });
    }
  );

  router.post(
    '/:deviceId/broadcasts/:campaignId/retry-failed',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const campaignId = String(req.params.campaignId ?? '');
      const existing = await prisma.broadcastCampaign.findFirst({
        where: { id: campaignId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Campaign tidak ditemukan' });
        return;
      }

      const reset = await prisma.broadcastRecipient.updateMany({
        where: { campaignId, status: 'FAILED' },
        data: { status: 'PENDING', errorMessage: null },
      });
      if (reset.count === 0) {
        res.status(400).json({ error: 'Tidak ada penerima gagal untuk dikirim ulang' });
        return;
      }

      await prisma.broadcastCampaign.update({
        where: { id: campaignId },
        data: { status: 'RUNNING', failedCount: 0, completedAt: null },
      });
      runner.start(campaignId, req.deviceAccess!.gowaDeviceId);
      res.json({ ok: true, retriedCount: reset.count });
    }
  );

  router.post(
    '/:deviceId/broadcasts/:campaignId/cancel',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const campaignId = String(req.params.campaignId ?? '');
      const existing = await prisma.broadcastCampaign.findFirst({
        where: { id: campaignId, deviceId: req.deviceAccess!.deviceDbId },
      });
      if (!existing) {
        res.status(404).json({ error: 'Campaign tidak ditemukan' });
        return;
      }
      await runner.cancel(campaignId);
      res.json({ ok: true });
    }
  );

  return router;
}
