import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { createRequireAuth, createRequireDeviceAccess } from '../middleware/auth.js';
import type { GowaClient } from '../services/gowaClient.js';
import type { SseHub } from '../services/sseHub.js';
import { BroadcastRunner, shuffleArray } from '../services/broadcastService.js';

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
  validateNumber: z.boolean().default(true),
  simulateTyping: z.boolean().default(true),
  dailyLimit: z.number().int().min(0).max(5000).default(40),
  enforceQuietHours: z.boolean().default(true),
  activeStartHour: z.number().int().min(0).max(23).default(8),
  activeEndHour: z.number().int().min(0).max(23).default(20),
  cooldownHours: z.number().int().min(0).max(720).default(24),
  shuffleRecipients: z.boolean().default(true),
});

const blacklistSchema = z.object({
  jid: z.string().trim().min(5).max(120),
  reason: z.string().trim().max(250).optional().nullable(),
});

function normalizeJid(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return trimmed;
  const digits = trimmed.replace(/[^\d]/g, '');
  return digits ? `${digits}@s.whatsapp.net` : trimmed;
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

      const list = savedContacts
        .map((c) => ({
          id: c.id,
          jid: c.jid,
          name: c.name,
          sapaan: c.sapaan ?? null,
          namaBc: c.namaBc ?? null,
          notes: c.notes,
          labels: c.labels.map((cl) => ({
            id: cl.label.id,
            name: cl.label.name,
            color: cl.label.color,
          })),
        }))
        .filter((c) =>
          search
            ? c.name.toLowerCase().includes(search) ||
              (c.namaBc ?? '').toLowerCase().includes(search) ||
              c.jid.toLowerCase().includes(search)
            : true
        );

      res.json({ contacts: list });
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
      runner.start(campaignId, req.deviceAccess!.gowaDeviceId);
      res.json({ ok: true });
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
