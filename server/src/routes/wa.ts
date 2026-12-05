import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import {
  createRequireAuth,
  createRequireDeviceAccess,
  requireAdmin,
} from '../middleware/auth.js';
import { isAllowedMediaUrl, type GowaClient } from '../services/gowaClient.js';
import {
  createDefaultMediaCache,
  type CachedMediaEntry,
  type MediaDiskCache,
} from '../services/mediaCache.js';
import type { SseHub } from '../services/sseHub.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { searchMessagesAcrossChats } from '../services/messageSearch.js';

class MediaNotFoundError extends Error {}
class MediaBadRequestError extends Error {}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const sendMessageSchema = z.object({
  phone: z.string().trim().min(3),
  message: z.string().min(1).max(10000),
  reply_message_id: z.string().trim().optional(),
});

const reactSchema = z.object({
  phone: z.string().trim().min(3),
  emoji: z.string().max(16),
});

const phoneOnlySchema = z.object({
  phone: z.string().trim().min(3),
});

const globalSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
});

const GLOBAL_SEARCH_CHAT_LIMIT = 40;
const GLOBAL_SEARCH_CONCURRENCY = 6;
const GLOBAL_SEARCH_PER_CHAT = 5;
const GLOBAL_SEARCH_MAX_RESULTS = 50;

const editMessageSchema = z.object({
  phone: z.string().trim().min(3),
  message: z.string().trim().min(1).max(10000),
});

const presenceSchema = z.object({
  phone: z.string().trim().min(3),
  action: z.enum(['start', 'stop']),
});

const chatPreferencesSchema = z.object({
  isPinned: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  markedUnread: z.boolean().optional(),
  markRead: z.boolean().optional(),
  lastReadAt: z.string().datetime().optional(),
});

const saveContactSchema = z.object({
  jid: z.string().trim().min(5).max(120),
  name: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(500).optional().nullable(),
});

const pinMessageSchema = z.object({
  messageId: z.string().trim().min(1).max(200),
  senderJid: z.string().trim().max(160).optional().default(''),
  senderName: z.string().trim().max(160).optional().default(''),
  content: z.string().max(10000).optional().default(''),
  mediaType: z.string().trim().max(64).optional().nullable(),
  filename: z.string().trim().max(260).optional().nullable(),
  messageTime: z.string().datetime().optional().nullable(),
  note: z.string().trim().max(240).optional().nullable(),
});

function normalizeContactJid(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return trimmed;
  const digits = trimmed.replace(/[^\d]/g, '');
  return digits ? `${digits}@s.whatsapp.net` : trimmed;
}

function normalizeDisplayName(raw: string): string {
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  const words = trimmed.split(' ');
  if (words.length >= 2 && words.length % 2 === 0) {
    const half = words.length / 2;
    const firstHalf = words.slice(0, half).join(' ');
    const secondHalf = words.slice(half).join(' ');
    if (firstHalf.toLowerCase() === secondHalf.toLowerCase()) {
      return firstHalf;
    }
  }
  return trimmed;
}

function parseContextMetadata(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function extractQuotedMetadata(
  msg: Record<string, unknown>,
  nameDirectory: Map<string, string>
): Record<string, unknown> {
  const existingQuotedId =
    typeof msg.quoted_message_id === 'string' ? msg.quoted_message_id.trim() : '';
  const ctx = parseContextMetadata(msg.context_metadata);
  if (!existingQuotedId && !ctx) return {};

  const ctxId =
    (typeof ctx?.replied_to_id === 'string' && ctx.replied_to_id.trim()) ||
    (typeof ctx?.quoted_message_id === 'string' && ctx.quoted_message_id.trim()) ||
    (typeof ctx?.stanza_id === 'string' && ctx.stanza_id.trim()) ||
    '';
  const quotedMessageId = existingQuotedId || ctxId;

  const ctxSender =
    (typeof ctx?.replied_to_sender === 'string' && ctx.replied_to_sender.trim()) ||
    (typeof ctx?.quoted_sender_jid === 'string' && ctx.quoted_sender_jid.trim()) ||
    (typeof msg.quoted_sender_jid === 'string' && msg.quoted_sender_jid.trim()) ||
    '';
  const ctxContent =
    (typeof ctx?.quoted_body === 'string' && ctx.quoted_body.trim()) ||
    (typeof ctx?.quoted_content === 'string' && ctx.quoted_content.trim()) ||
    '';

  const patch: Record<string, unknown> = {};
  if (quotedMessageId) {
    patch.quoted_message_id = quotedMessageId;
  }
  if (ctxSender) {
    patch.quoted_sender_jid = ctxSender;
    const resolvedName = nameDirectory.get(ctxSender);
    if (resolvedName) {
      patch.quoted_sender_name = resolvedName;
    }
  }
  if (ctxContent) {
    patch.quoted_content = ctxContent;
  }
  return patch;
}

export function createWaRouter(
  prisma: PrismaClient,
  gowa: GowaClient,
  sseHub: SseHub,
  jwtSecret: string,
  mediaCache: MediaDiskCache = createDefaultMediaCache()
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  const requireReadAccess = createRequireDeviceAccess(prisma, { requireSend: false });
  const requireSendAccess = createRequireDeviceAccess(prisma, { requireSend: true });

  const directoryCache = new Map<string, { expiresAt: number; names: Map<string, string> }>();
  const directoryInFlight = new Map<string, Promise<Map<string, string>>>();
  const lastOutgoingAt = new Map<string, number>();

  function recordOutgoingRead(userId: string, deviceDbId: string, chatJid: string): void {
    const readUntil = Date.now() + 5000;
    lastOutgoingAt.set(`${deviceDbId}:${chatJid}`, readUntil);
    const readDate = new Date(readUntil);
    void prisma.chatPreference
      .upsert({
        where: {
          userId_deviceId_chatJid: {
            userId,
            deviceId: deviceDbId,
            chatJid,
          },
        },
        update: {
          markedUnread: false,
          lastReadAt: readDate,
        },
        create: {
          userId,
          deviceId: deviceDbId,
          chatJid,
          isPinned: false,
          isArchived: false,
          markedUnread: false,
          lastReadAt: readDate,
        },
      })
      .catch(() => undefined);
  }

  function extractNewsletterEntries(raw: unknown): Array<{
    id?: string;
    jid?: string;
    name?: string;
    thread_metadata?: { name?: { text?: string } };
  }> {
    if (Array.isArray(raw)) {
      return raw as Array<{
        id?: string;
        jid?: string;
        name?: string;
        thread_metadata?: { name?: { text?: string } };
      }>;
    }
    if (raw && typeof raw === 'object') {
      const obj = raw as {
        data?: unknown;
        results?: { data?: unknown };
      };
      if (Array.isArray(obj.data)) return obj.data as Array<{
        id?: string;
        jid?: string;
        name?: string;
        thread_metadata?: { name?: { text?: string } };
      }>;
      if (obj.results && Array.isArray(obj.results.data)) {
        return obj.results.data as Array<{
          id?: string;
          jid?: string;
          name?: string;
          thread_metadata?: { name?: { text?: string } };
        }>;
      }
    }
    return [];
  }

  function refreshNameDirectory(deviceId: string): Promise<Map<string, string>> {
    const existing = directoryInFlight.get(deviceId);
    if (existing) return existing;

    const promise = (async (): Promise<Map<string, string>> => {
      const prevNames = directoryCache.get(deviceId)?.names;
      const names = new Map<string, string>(prevNames ? prevNames.entries() : []);
      const [contactsRes, groupsRes, newslettersRes] = await Promise.allSettled([
        gowa.getContacts(deviceId),
        gowa.getGroups(deviceId),
        gowa.getNewsletters ? gowa.getNewsletters(deviceId) : Promise.resolve({ data: [] }),
      ]);

      if (contactsRes.status === 'fulfilled') {
        const data = (contactsRes.value as { data?: Array<{ jid?: string; name?: string }> })?.data;
        if (Array.isArray(data)) {
          for (const c of data) {
            if (c.jid && c.name) {
              const clean = normalizeDisplayName(c.name);
              if (clean) names.set(c.jid, clean);
            }
          }
        }
      }

      if (groupsRes.status === 'fulfilled') {
        const data = (groupsRes.value as { data?: Array<{ JID?: string; jid?: string; Name?: string; name?: string }> })?.data;
        if (Array.isArray(data)) {
          for (const g of data) {
            const jid = g.JID || g.jid;
            const name = g.Name || g.name;
            if (jid && name) {
              const clean = normalizeDisplayName(name);
              if (clean) names.set(jid, clean);
            }
          }
        }
      }

      if (newslettersRes.status === 'fulfilled') {
        const data = extractNewsletterEntries(newslettersRes.value);
        for (const n of data) {
          const jid = n.id || n.jid;
          const name = n.thread_metadata?.name?.text || n.name;
          if (jid && name) {
            const clean = normalizeDisplayName(name);
            if (clean) names.set(jid, clean);
          }
        }
      }

      const anyFailed =
        contactsRes.status === 'rejected' ||
        groupsRes.status === 'rejected' ||
        newslettersRes.status === 'rejected';
      const ttlMs = anyFailed ? 15_000 : 5 * 60 * 1000;

      directoryCache.set(deviceId, {
        expiresAt: Date.now() + ttlMs,
        names,
      });
      return names;
    })().finally(() => {
      directoryInFlight.delete(deviceId);
    });

    directoryInFlight.set(deviceId, promise);
    return promise;
  }

  async function getNameDirectory(deviceId: string): Promise<Map<string, string>> {
    const cached = directoryCache.get(deviceId);
    if (cached) {
      if (cached.expiresAt <= Date.now()) {
        // Stale-while-revalidate: return cached names immediately, refresh in background
        void refreshNameDirectory(deviceId).catch(() => undefined);
      }
      return cached.names;
    }

    // Cold cache: wait up to 3.5s so slower upstream calls (e.g. /user/my/newsletters) resolve on first load
    const refreshPromise = refreshNameDirectory(deviceId);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    try {
      return await Promise.race([
        refreshPromise,
        new Promise<Map<string, string>>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve(new Map());
          }, 3500);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (timedOut) {
        void refreshPromise
          .then((resolved) => {
            if (resolved.size > 0) {
              sseHub.broadcast(deviceId, 'chat_update', { event: 'directory_ready' });
            }
          })
          .catch(() => undefined);
      }
    }
  }

  router.use(requireAuth);

  router.get('/:deviceId/events', requireReadAccess, (req: Request, res: Response): void => {
    const deviceId = req.deviceAccess!.gowaDeviceId;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const clientId = crypto.randomUUID();
    sseHub.addClient({ id: clientId, res, deviceId });
    res.write(`event: connected\ndata: ${JSON.stringify({ deviceId })}\n\n`);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseHub.removeClient(clientId);
    });
  });

  router.get('/:deviceId/status', requireReadAccess, async (req: Request, res: Response): Promise<void> => {
    const results = await gowa.getDeviceStatus(req.deviceAccess!.gowaDeviceId);
    res.json({ results });
  });

  router.get('/:deviceId/statuses', requireReadAccess, async (req: Request, res: Response): Promise<void> => {
    const deviceId = req.deviceAccess!.gowaDeviceId;
    const rawHours = req.query.hours !== undefined ? Number(req.query.hours) : 24;
    const hours = Number.isFinite(rawHours) ? Math.min(Math.max(rawHours, 0), 168) : 24;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 150;
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 200) : 150;

    const [rawResults, nameDirectory, savedContacts] = await Promise.all([
      gowa.getChatMessages(deviceId, 'status@broadcast', { limit, offset: 0 }),
      getNameDirectory(deviceId),
      prisma.savedContact.findMany({
        where: { deviceId: req.deviceAccess!.deviceDbId },
      }),
    ]);

    const savedMap = new Map(savedContacts.map((c) => [c.jid, c.name]));
    const cutoffMs = hours > 0 ? Date.now() - hours * 60 * 60 * 1000 : 0;

    const typed = rawResults as { data?: Array<Record<string, unknown>> };
    const rows = Array.isArray(typed.data) ? typed.data : [];

    interface StatusItemOut {
      id: string;
      sender_jid: string;
      sender_name: string;
      content: string;
      timestamp: string;
      is_from_me: boolean;
      media_type?: string;
      filename?: string;
      has_media: boolean;
    }

    const groupMap = new Map<
      string,
      {
        sender_jid: string;
        sender_name: string;
        latest_timestamp: string;
        latest_ms: number;
        is_from_me: boolean;
        items: Array<StatusItemOut & { _ts: number }>;
      }
    >();

    let totalItems = 0;

    for (const msg of rows) {
      const id = typeof msg.id === 'string' ? msg.id.trim() : '';
      if (!id) continue;

      const isFromMe = Boolean(msg.is_from_me);
      const rawSenderJid = typeof msg.sender_jid === 'string' ? msg.sender_jid.trim() : '';
      const senderJid = rawSenderJid || (isFromMe ? 'me' : '');
      if (!senderJid) continue;

      const timestamp = typeof msg.timestamp === 'string' ? msg.timestamp : '';
      const tsMs = timestamp ? new Date(timestamp).getTime() : 0;
      if (cutoffMs > 0 && tsMs > 0 && tsMs < cutoffMs) {
        continue;
      }

      const content = typeof msg.content === 'string' ? msg.content.trim() : '';
      const mediaType =
        typeof msg.media_type === 'string' && msg.media_type.trim()
          ? msg.media_type.trim().toLowerCase()
          : undefined;
      const filename =
        typeof msg.filename === 'string' && msg.filename.trim() ? msg.filename.trim() : undefined;
      const hasMedia = Boolean(mediaType || (typeof msg.url === 'string' && msg.url.trim()));

      if (!content && !hasMedia) continue;

      const rawDisplay =
        typeof msg.sender_display_name === 'string'
          ? normalizeDisplayName(msg.sender_display_name)
          : '';
      const senderName = isFromMe
        ? 'Status Saya'
        : savedMap.get(senderJid) ||
          nameDirectory.get(senderJid) ||
          rawDisplay ||
          senderJid.replace(/@.+$/, '');

      const item: StatusItemOut & { _ts: number } = {
        id,
        sender_jid: senderJid,
        sender_name: senderName,
        content,
        timestamp,
        is_from_me: isFromMe,
        media_type: mediaType,
        filename,
        has_media: hasMedia,
        _ts: Number.isNaN(tsMs) ? 0 : tsMs,
      };

      const existingGroup = groupMap.get(senderJid);
      if (existingGroup) {
        existingGroup.items.push(item);
        if (item._ts > existingGroup.latest_ms) {
          existingGroup.latest_ms = item._ts;
          existingGroup.latest_timestamp = timestamp;
        }
      } else {
        groupMap.set(senderJid, {
          sender_jid: senderJid,
          sender_name: senderName,
          latest_timestamp: timestamp,
          latest_ms: item._ts,
          is_from_me: isFromMe,
          items: [item],
        });
      }
      totalItems += 1;
    }

    const groups = Array.from(groupMap.values())
      .map((g) => ({
        sender_jid: g.sender_jid,
        sender_name: g.sender_name,
        latest_timestamp: g.latest_timestamp,
        is_from_me: g.is_from_me,
        items: g.items
          .sort((a, b) => a._ts - b._ts)
          .map(({ _ts: _ignored, ...rest }) => rest),
      }))
      .sort((a, b) => {
        if (a.is_from_me !== b.is_from_me) return a.is_from_me ? -1 : 1;
        const tA = a.latest_timestamp ? new Date(a.latest_timestamp).getTime() : 0;
        const tB = b.latest_timestamp ? new Date(b.latest_timestamp).getTime() : 0;
        return tB - tA;
      });

    res.json({ groups, totalItems });
  });

  router.get('/:deviceId/login/qr', requireReadAccess, async (req: Request, res: Response): Promise<void> => {
    const results = await gowa.getLoginQr(req.deviceAccess!.gowaDeviceId);
    res.json({ results });
  });

  router.post(
    '/:deviceId/logout',
    requireAdmin,
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const results = await gowa.logoutDevice(req.deviceAccess!.gowaDeviceId);
      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/reconnect',
    requireAdmin,
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const results = await gowa.reconnectDevice(req.deviceAccess!.gowaDeviceId);
      res.json({ results });
    }
  );

  router.get('/:deviceId/chats', requireReadAccess, async (req: Request, res: Response): Promise<void> => {
    const deviceId = req.deviceAccess!.gowaDeviceId;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const archived =
      req.query.archived === 'true' ? true : req.query.archived === 'false' ? false : undefined;

    const [rawResults, nameDirectory, prefs, savedContacts] = await Promise.all([
      gowa.getChats(deviceId, {
        limit: search ? 100 : limit,
        offset: search ? 0 : offset,
        search: undefined,
        archived,
      }),
      getNameDirectory(deviceId),
      prisma.chatPreference.findMany({
        where: {
          userId: req.authUser!.id,
          deviceId: req.deviceAccess!.deviceDbId,
        },
      }),
      prisma.savedContact.findMany({
        where: {
          deviceId: req.deviceAccess!.deviceDbId,
        },
      }),
    ]);

    const prefMap = new Map(prefs.map((p) => [p.chatJid, p]));
    const savedMap = new Map(savedContacts.map((c) => [c.jid, c]));

    const typed = rawResults as {
      data?: Array<Record<string, unknown>>;
      pagination?: { limit: number; offset: number; total: number };
    };

    const enriched: Array<Record<string, unknown>> = (typed.data ?? []).map((chat) => {
      const jid = typeof chat.jid === 'string' ? chat.jid : '';
      const saved = savedMap.get(jid);
      const resolvedName = saved?.name || nameDirectory.get(jid);
      const existingName = typeof chat.name === 'string' ? normalizeDisplayName(chat.name) : '';
      const pref = prefMap.get(jid);
      const baseUnread = typeof chat.unread_count === 'number' ? chat.unread_count : 0;
      const lastMsgMs =
        typeof chat.last_message_time === 'string'
          ? new Date(chat.last_message_time).getTime()
          : 0;
      const outgoingReadMs = lastOutgoingAt.get(`${req.deviceAccess!.deviceDbId}:${jid}`) ?? 0;
      const effectiveLastReadMs = Math.max(pref?.lastReadAt?.getTime() ?? 0, outgoingReadMs);
      const isLastFromMe = Boolean(chat.last_message_from_me);
      const alreadyReadUpToLast = Boolean(
        effectiveLastReadMs > 0 && (lastMsgMs === 0 || lastMsgMs <= effectiveLastReadMs)
      );
      const hasGowaUnread = Boolean(!isLastFromMe && baseUnread > 0 && !alreadyReadUpToLast);
      const hasNewerMessage = Boolean(
        !isLastFromMe &&
          effectiveLastReadMs > 0 &&
          lastMsgMs > 0 &&
          lastMsgMs > effectiveLastReadMs
      );
      const isUnread = Boolean(pref?.markedUnread || hasGowaUnread || hasNewerMessage);

      return {
        ...chat,
        name: resolvedName || existingName,
        is_saved_contact: Boolean(saved),
        contact_notes: saved?.notes ?? null,
        is_pinned: pref ? pref.isPinned : false,
        pinned_at: pref?.pinnedAt ? pref.pinnedAt.toISOString() : null,
        archived: pref ? pref.isArchived : Boolean(chat.archived),
        marked_unread: pref ? pref.markedUnread : false,
        is_unread: isUnread,
        unread_count: isUnread ? Math.max(baseUnread, 1) : 0,
      };
    });

    enriched.sort((a, b) => {
      const pinA = Boolean(a.is_pinned);
      const pinB = Boolean(b.is_pinned);
      if (pinA !== pinB) return pinA ? -1 : 1;
      if (pinA && pinB) {
        const tA = typeof a.pinned_at === 'string' ? new Date(a.pinned_at).getTime() : 0;
        const tB = typeof b.pinned_at === 'string' ? new Date(b.pinned_at).getTime() : 0;
        if (tA !== tB) return tB - tA;
      }
      const mA = typeof a.last_message_time === 'string' ? new Date(a.last_message_time).getTime() : 0;
      const mB = typeof b.last_message_time === 'string' ? new Date(b.last_message_time).getTime() : 0;
      return mB - mA;
    });

    if (search) {
      const q = search.toLowerCase();
      const filtered = enriched.filter((chat) => {
        const name = typeof chat.name === 'string' ? chat.name.toLowerCase() : '';
        const jid = typeof chat.jid === 'string' ? chat.jid.toLowerCase() : '';
        return name.includes(q) || jid.includes(q);
      });
      res.json({
        results: {
          data: filtered.slice(offset, offset + limit),
          pagination: { limit, offset, total: filtered.length },
        },
      });
      return;
    }

    res.json({
      results: {
        ...typed,
        data: enriched,
      },
    });
  });

  router.patch(
    '/:deviceId/chats/:jid/preferences',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = chatPreferencesSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid chat preferences payload' });
        return;
      }

      const chatJid = String(req.params.jid ?? '').trim();
      if (!chatJid) {
        res.status(400).json({ error: 'chatJid is required' });
        return;
      }

      const updateData: {
        isPinned?: boolean;
        pinnedAt?: Date | null;
        isArchived?: boolean;
        markedUnread?: boolean;
        lastReadAt?: Date | null;
      } = {};

      if (parsed.data.isPinned !== undefined) {
        updateData.isPinned = parsed.data.isPinned;
        updateData.pinnedAt = parsed.data.isPinned ? new Date() : null;
      }
      if (parsed.data.isArchived !== undefined) {
        updateData.isArchived = parsed.data.isArchived;
      }
      if (parsed.data.markedUnread !== undefined) {
        updateData.markedUnread = parsed.data.markedUnread;
      }
      const requestedLastReadAt = parsed.data.lastReadAt ? new Date(parsed.data.lastReadAt) : null;
      const resolvedMarkReadAt = parsed.data.markRead
        ? new Date(
            Math.max(
              Date.now(),
              requestedLastReadAt && !Number.isNaN(requestedLastReadAt.getTime())
                ? requestedLastReadAt.getTime()
                : 0
            )
          )
        : null;

      if (requestedLastReadAt && !Number.isNaN(requestedLastReadAt.getTime())) {
        updateData.lastReadAt = requestedLastReadAt;
      }
      if (resolvedMarkReadAt) {
        updateData.markedUnread = false;
        updateData.lastReadAt = resolvedMarkReadAt;
      }

      const preference = await prisma.chatPreference.upsert({
        where: {
          userId_deviceId_chatJid: {
            userId: req.authUser!.id,
            deviceId: req.deviceAccess!.deviceDbId,
            chatJid,
          },
        },
        update: updateData,
        create: {
          userId: req.authUser!.id,
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid,
          isPinned: parsed.data.isPinned ?? false,
          pinnedAt: parsed.data.isPinned ? new Date() : null,
          isArchived: parsed.data.isArchived ?? false,
          markedUnread: parsed.data.markRead ? false : (parsed.data.markedUnread ?? false),
          lastReadAt: resolvedMarkReadAt ?? requestedLastReadAt,
        },
      });

      res.json({ preference });
    }
  );

  router.get(
    '/:deviceId/chats/:jid/pins',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const chatJid = String(req.params.jid ?? '').trim();
      if (!chatJid) {
        res.status(400).json({ error: 'chatJid is required' });
        return;
      }

      const pins = await prisma.pinnedMessage.findMany({
        where: {
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid,
        },
        include: {
          pinnedByUser: { select: { id: true, name: true, username: true } },
        },
        orderBy: { pinnedAt: 'desc' },
      });

      res.json({ pins });
    }
  );

  router.post(
    '/:deviceId/chats/:jid/pins',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const chatJid = String(req.params.jid ?? '').trim();
      if (!chatJid) {
        res.status(400).json({ error: 'chatJid is required' });
        return;
      }

      const parsed = pinMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid pin message payload' });
        return;
      }

      const data = parsed.data;
      const parsedMessageTime = data.messageTime ? new Date(data.messageTime) : null;
      const validMessageTime =
        parsedMessageTime && !Number.isNaN(parsedMessageTime.getTime()) ? parsedMessageTime : null;

      const pin = await prisma.pinnedMessage.upsert({
        where: {
          deviceId_chatJid_messageId: {
            deviceId: req.deviceAccess!.deviceDbId,
            chatJid,
            messageId: data.messageId,
          },
        },
        update: {
          senderJid: data.senderJid,
          senderName: data.senderName,
          content: data.content,
          mediaType: data.mediaType ?? null,
          filename: data.filename ?? null,
          messageTime: validMessageTime,
          note: data.note ?? null,
          pinnedByUserId: req.authUser!.id,
          pinnedAt: new Date(),
        },
        create: {
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid,
          messageId: data.messageId,
          senderJid: data.senderJid,
          senderName: data.senderName,
          content: data.content,
          mediaType: data.mediaType ?? null,
          filename: data.filename ?? null,
          messageTime: validMessageTime,
          note: data.note ?? null,
          pinnedByUserId: req.authUser!.id,
        },
        include: {
          pinnedByUser: { select: { id: true, name: true, username: true } },
        },
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'pins.updated', {
        chatJid,
        action: 'pinned',
        messageId: data.messageId,
      });

      res.status(201).json({ pin });
    }
  );

  router.delete(
    '/:deviceId/chats/:jid/pins/:messageId',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const chatJid = String(req.params.jid ?? '').trim();
      const messageId = String(req.params.messageId ?? '').trim();
      if (!chatJid || !messageId) {
        res.status(400).json({ error: 'chatJid and messageId are required' });
        return;
      }

      await prisma.pinnedMessage.deleteMany({
        where: {
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid,
          messageId,
        },
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'pins.updated', {
        chatJid,
        action: 'unpinned',
        messageId,
      });

      res.json({ deleted: true });
    }
  );

  const globalSearchLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyFn: (req) => req.authUser?.id ?? req.ip ?? 'anonymous',
  });

  router.get(
    '/:deviceId/search/messages',
    globalSearchLimiter,
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = globalSearchQuerySchema.safeParse({ q: req.query.q });
      if (!parsed.success) {
        res.status(400).json({ error: 'Search query must be 2-100 characters' });
        return;
      }
      const deviceId = req.deviceAccess!.gowaDeviceId;
      const query = parsed.data.q;

      const [rawChats, nameDirectory, savedContacts] = await Promise.all([
        gowa.getChats(deviceId, { limit: GLOBAL_SEARCH_CHAT_LIMIT, offset: 0 }),
        getNameDirectory(deviceId),
        prisma.savedContact.findMany({
          where: { deviceId: req.deviceAccess!.deviceDbId },
        }),
      ]);
      const savedMap = new Map(savedContacts.map((c) => [c.jid, c.name]));

      const chatRows = ((rawChats as { data?: Array<Record<string, unknown>> }).data ?? [])
        .map((chat) => {
          const jid = typeof chat.jid === 'string' ? chat.jid : '';
          const rawName = typeof chat.name === 'string' ? normalizeDisplayName(chat.name) : '';
          return { jid, name: savedMap.get(jid) || nameDirectory.get(jid) || rawName };
        })
        .filter((chat) => chat.jid && chat.jid !== 'status@broadcast')
        .slice(0, GLOBAL_SEARCH_CHAT_LIMIT);

      const hits = await searchMessagesAcrossChats({
        chats: chatRows,
        query,
        fetchMessages: async (jid) => {
          const raw = (await gowa.getChatMessages(deviceId, jid, {
            limit: 20,
            offset: 0,
            search: query,
          })) as { data?: Array<Record<string, unknown>> };
          return (raw.data ?? []).map((msg) => {
            const senderJid = typeof msg.sender_jid === 'string' ? msg.sender_jid : '';
            const contactName = nameDirectory.get(senderJid);
            return contactName ? { ...msg, sender_display_name: contactName } : msg;
          });
        },
        concurrency: GLOBAL_SEARCH_CONCURRENCY,
        perChat: GLOBAL_SEARCH_PER_CHAT,
        maxResults: GLOBAL_SEARCH_MAX_RESULTS,
      });

      res.json({ results: hits });
    }
  );

  router.get(
    '/:deviceId/chats/:jid/messages',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const deviceId = req.deviceAccess!.gowaDeviceId;
      const chatJid = String(req.params.jid ?? '');
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
      const offset = Math.max(Number(req.query.offset) || 0, 0);
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;

      const [rawResults, nameDirectory, logs] = await Promise.all([
        gowa.getChatMessages(deviceId, chatJid, {
          limit,
          offset,
          search,
        }),
        getNameDirectory(deviceId),
        prisma.messageLog.findMany({
          where: {
            deviceId: req.deviceAccess!.deviceDbId,
            chatJid,
          },
          include: {
            user: { select: { id: true, name: true, username: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
      ]);

      const typed = rawResults as {
        data?: Array<Record<string, unknown>>;
        pagination?: unknown;
      };
      const enrichedMessages = (typed.data ?? []).map((msg) => {
        const senderJid = typeof msg.sender_jid === 'string' ? msg.sender_jid : '';
        const contactName = nameDirectory.get(senderJid);
        const quotedPatch = extractQuotedMetadata(msg, nameDirectory);
        if (contactName) {
          return { ...msg, ...quotedPatch, sender_display_name: contactName };
        }
        if (typeof msg.sender_display_name === 'string' && msg.sender_display_name) {
          return {
            ...msg,
            ...quotedPatch,
            sender_display_name: normalizeDisplayName(msg.sender_display_name),
          };
        }
        return Object.keys(quotedPatch).length > 0 ? { ...msg, ...quotedPatch } : msg;
      });

      const senderMap: Record<string, { name: string; username: string }> = {};
      for (const log of logs) {
        if (log.gowaMessageId && log.user) {
          senderMap[log.gowaMessageId] = {
            name: log.user.name,
            username: log.user.username,
          };
        }
      }

      res.json({
        results: { ...typed, data: enrichedMessages },
        senderMap,
      });
    }
  );

  router.post(
    '/:deviceId/send/message',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = sendMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid message payload' });
        return;
      }

      const results = (await gowa.sendMessage(
        req.deviceAccess!.gowaDeviceId,
        parsed.data
      )) as Record<string, unknown>;

      const gowaMessageId =
        typeof results?.message_id === 'string' ? results.message_id : null;

      recordOutgoingRead(req.authUser!.id, req.deviceAccess!.deviceDbId, parsed.data.phone);

      void prisma.messageLog
        .create({
          data: {
            userId: req.authUser!.id,
            deviceId: req.deviceAccess!.deviceDbId,
            chatJid: parsed.data.phone,
            gowaMessageId,
            messageType: 'text',
          },
        })
        .catch(() => undefined);

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'chat_update', {
        chatJid: parsed.data.phone,
        messageId: gowaMessageId,
      });

      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/send/image',
    requireSendAccess,
    upload.single('image'),
    async (req: Request, res: Response): Promise<void> => {
      const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
      const caption = typeof req.body.caption === 'string' ? req.body.caption : undefined;
      const replyMessageId =
        typeof req.body.reply_message_id === 'string' && req.body.reply_message_id.trim()
          ? req.body.reply_message_id.trim()
          : undefined;
      if (!phone || !req.file) {
        res.status(400).json({ error: 'phone and image file are required' });
        return;
      }

      const results = (await gowa.sendImage(req.deviceAccess!.gowaDeviceId, {
        phone,
        caption,
        file: req.file.buffer,
        filename: req.file.originalname || 'image.jpg',
        mimetype: req.file.mimetype || 'image/jpeg',
        replyMessageId,
      })) as Record<string, unknown>;

      const gowaMessageId =
        typeof results?.message_id === 'string' ? results.message_id : null;

      recordOutgoingRead(req.authUser!.id, req.deviceAccess!.deviceDbId, phone);

      await prisma.messageLog.create({
        data: {
          userId: req.authUser!.id,
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid: phone,
          gowaMessageId,
          messageType: 'image',
        },
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'chat_update', {
        chatJid: phone,
        messageId: gowaMessageId,
      });

      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/send/file',
    requireSendAccess,
    upload.single('file'),
    async (req: Request, res: Response): Promise<void> => {
      const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
      const caption = typeof req.body.caption === 'string' ? req.body.caption : undefined;
      const replyMessageId =
        typeof req.body.reply_message_id === 'string' && req.body.reply_message_id.trim()
          ? req.body.reply_message_id.trim()
          : undefined;
      if (!phone || !req.file) {
        res.status(400).json({ error: 'phone and file are required' });
        return;
      }

      const results = (await gowa.sendFile(req.deviceAccess!.gowaDeviceId, {
        phone,
        caption,
        file: req.file.buffer,
        filename: req.file.originalname || 'document',
        mimetype: req.file.mimetype || 'application/octet-stream',
        replyMessageId,
      })) as Record<string, unknown>;

      const gowaMessageId =
        typeof results?.message_id === 'string' ? results.message_id : null;

      recordOutgoingRead(req.authUser!.id, req.deviceAccess!.deviceDbId, phone);

      await prisma.messageLog.create({
        data: {
          userId: req.authUser!.id,
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid: phone,
          gowaMessageId,
          messageType: 'file',
        },
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'chat_update', {
        chatJid: phone,
        messageId: gowaMessageId,
      });

      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/send/video',
    requireSendAccess,
    upload.single('video'),
    async (req: Request, res: Response): Promise<void> => {
      const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
      const caption = typeof req.body.caption === 'string' ? req.body.caption : undefined;
      const replyMessageId =
        typeof req.body.reply_message_id === 'string' && req.body.reply_message_id.trim()
          ? req.body.reply_message_id.trim()
          : undefined;
      if (!phone || !req.file) {
        res.status(400).json({ error: 'phone and video are required' });
        return;
      }
      const mime = (req.file.mimetype || '').toLowerCase();
      if (!mime.startsWith('video/')) {
        res.status(400).json({ error: 'Uploaded file must be a video' });
        return;
      }

      const results = (await gowa.sendVideo(req.deviceAccess!.gowaDeviceId, {
        phone,
        caption,
        file: req.file.buffer,
        filename: req.file.originalname || 'video.mp4',
        mimetype: req.file.mimetype || 'video/mp4',
        replyMessageId,
      })) as Record<string, unknown>;

      const gowaMessageId =
        typeof results?.message_id === 'string' ? results.message_id : null;

      recordOutgoingRead(req.authUser!.id, req.deviceAccess!.deviceDbId, phone);

      await prisma.messageLog.create({
        data: {
          userId: req.authUser!.id,
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid: phone,
          gowaMessageId,
          messageType: 'video',
        },
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'chat_update', {
        chatJid: phone,
        messageId: gowaMessageId,
      });

      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/send/audio',
    requireSendAccess,
    upload.single('audio'),
    async (req: Request, res: Response): Promise<void> => {
      const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
      if (!phone || !req.file) {
        res.status(400).json({ error: 'phone and audio are required' });
        return;
      }
      const rawMime = (req.file.mimetype || '').toLowerCase();
      const baseMime = rawMime.split(';')[0]?.trim() || '';
      if (!baseMime.startsWith('audio/') && baseMime !== 'video/webm') {
        res.status(400).json({ error: 'Uploaded file must be an audio recording' });
        return;
      }
      if (!req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({ error: 'Audio recording is empty' });
        return;
      }

      const ptt = req.body.ptt === 'false' || req.body.ptt === false ? false : true;
      const replyMessageId =
        typeof req.body.reply_message_id === 'string' && req.body.reply_message_id.trim()
          ? req.body.reply_message_id.trim()
          : undefined;

      const results = (await gowa.sendAudio(req.deviceAccess!.gowaDeviceId, {
        phone,
        file: req.file.buffer,
        filename: req.file.originalname || 'voice-note.ogg',
        mimetype: baseMime === 'video/webm' ? 'audio/webm' : baseMime || 'audio/ogg',
        ptt,
        replyMessageId,
      })) as Record<string, unknown>;

      const gowaMessageId =
        typeof results?.message_id === 'string' ? results.message_id : null;

      recordOutgoingRead(req.authUser!.id, req.deviceAccess!.deviceDbId, phone);

      await prisma.messageLog.create({
        data: {
          userId: req.authUser!.id,
          deviceId: req.deviceAccess!.deviceDbId,
          chatJid: phone,
          gowaMessageId,
          messageType: 'audio',
        },
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'chat_update', {
        chatJid: phone,
        messageId: gowaMessageId,
      });

      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/messages/:messageId/edit',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = editMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'phone and non-empty message are required' });
        return;
      }

      const results = await gowa.editMessage(
        req.deviceAccess!.gowaDeviceId,
        String(req.params.messageId ?? ''),
        parsed.data
      );

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'chat_update', {
        chatJid: parsed.data.phone,
        messageId: String(req.params.messageId ?? ''),
      });

      res.json({ results });
    }
  );

  router.get(
    '/:deviceId/groups/:groupJid/info',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const groupJid = decodeURIComponent(String(req.params.groupJid ?? '')).trim();
      if (!groupJid || !groupJid.endsWith('@g.us')) {
        res.status(400).json({ error: 'Valid group JID is required' });
        return;
      }

      const [infoRes, names] = await Promise.all([
        gowa.getGroupInfo(req.deviceAccess!.gowaDeviceId, groupJid),
        getNameDirectory(req.deviceAccess!.gowaDeviceId),
      ]);

      const raw = (infoRes as { results?: Record<string, unknown> })?.results ?? infoRes ?? {};
      const record = raw as Record<string, unknown>;
      const rawParticipants = Array.isArray(record.Participants)
        ? record.Participants
        : Array.isArray(record.participants)
          ? record.participants
          : [];

      const participants = rawParticipants.map((p: unknown) => {
        const item = (p ?? {}) as Record<string, unknown>;
        const jid = String(item.JID ?? item.jid ?? item.PhoneNumber ?? '').trim();
        const phoneKey = jid.replace(/@.+$/, '');
        const resolvedName =
          names.get(jid) ||
          names.get(phoneKey) ||
          String(item.DisplayName ?? item.Name ?? item.name ?? '').trim() ||
          phoneKey;
        return {
          jid,
          name: resolvedName,
          isAdmin: Boolean(item.IsAdmin ?? item.is_admin ?? false),
          isSuperAdmin: Boolean(item.IsSuperAdmin ?? item.is_super_admin ?? false),
        };
      });

      res.json({
        group: {
          jid: groupJid,
          name: String(record.Name ?? record.name ?? ''),
          topic: String(record.Topic ?? record.topic ?? ''),
          participantCount: participants.length,
          participants,
        },
      });
    }
  );

  router.post(
    '/:deviceId/messages/:messageId/react',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = reactSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid reaction payload' });
        return;
      }

      const results = await gowa.reactMessage(
        req.deviceAccess!.gowaDeviceId,
        String(req.params.messageId ?? ''),
        parsed.data
      );
      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/messages/:messageId/revoke',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = phoneOnlySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'phone is required' });
        return;
      }

      const results = await gowa.revokeMessage(
        req.deviceAccess!.gowaDeviceId,
        String(req.params.messageId ?? ''),
        parsed.data
      );
      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/messages/:messageId/read',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = phoneOnlySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'phone is required' });
        return;
      }

      const results = await gowa.markMessageRead(
        req.deviceAccess!.gowaDeviceId,
        String(req.params.messageId ?? ''),
        parsed.data
      );
      res.json({ results });
    }
  );

  router.post(
    '/:deviceId/send/presence',
    requireSendAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = presenceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'phone and valid action (start|stop) are required' });
        return;
      }

      const results = await gowa.sendChatPresence(
        req.deviceAccess!.gowaDeviceId,
        parsed.data.phone,
        parsed.data.action
      );
      res.json({ results });
    }
  );

  router.get(
    '/:deviceId/contacts',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const [raw, savedContacts] = await Promise.all([
        gowa.getContacts(req.deviceAccess!.gowaDeviceId) as Promise<{
          data?: Array<{ jid?: string; name?: string }>;
        }>,
        prisma.savedContact.findMany({
          where: { deviceId: req.deviceAccess!.deviceDbId },
        }),
      ]);

      const merged = new Map<string, { jid: string; name: string; saved?: boolean; notes?: string | null }>();
      for (const c of raw.data ?? []) {
        if (c.jid) {
          merged.set(c.jid, {
            jid: c.jid,
            name: typeof c.name === 'string' ? normalizeDisplayName(c.name) : '',
          });
        }
      }
      for (const sc of savedContacts) {
        merged.set(sc.jid, {
          jid: sc.jid,
          name: sc.name,
          saved: true,
          notes: sc.notes,
        });
      }

      res.json({ results: { ...raw, data: Array.from(merged.values()) } });
    }
  );

  router.post(
    '/:deviceId/contacts',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = saveContactSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid contact payload' });
        return;
      }

      const jid = normalizeContactJid(parsed.data.jid);
      const contact = await prisma.savedContact.upsert({
        where: {
          deviceId_jid: {
            deviceId: req.deviceAccess!.deviceDbId,
            jid,
          },
        },
        update: {
          name: parsed.data.name,
          notes: parsed.data.notes ?? null,
        },
        create: {
          deviceId: req.deviceAccess!.deviceDbId,
          jid,
          name: parsed.data.name,
          notes: parsed.data.notes ?? null,
        },
      });

      directoryCache.delete(req.deviceAccess!.gowaDeviceId);
      res.status(201).json({ contact });
    }
  );

  router.delete(
    '/:deviceId/contacts/:jid',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const jid = normalizeContactJid(String(req.params.jid ?? ''));
      await prisma.savedContact.deleteMany({
        where: {
          deviceId: req.deviceAccess!.deviceDbId,
          jid,
        },
      });
      directoryCache.delete(req.deviceAccess!.gowaDeviceId);
      res.json({ ok: true });
    }
  );

  router.get(
    '/:deviceId/groups',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const results = await gowa.getGroups(req.deviceAccess!.gowaDeviceId);
      res.json({ results });
    }
  );

  router.get(
    '/:deviceId/avatar',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const rawPhone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
      if (!rawPhone) {
        res.status(400).json({ error: 'phone query parameter is required' });
        return;
      }
      const phone = rawPhone.replace(/:\d+(@s\.whatsapp\.net)$/i, '$1');
      try {
        const results = await gowa.getAvatar(req.deviceAccess!.gowaDeviceId, phone);
        res.json({ results });
      } catch {
        res.json({ results: { url: '' } });
      }
    }
  );

  const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

  router.post(
    '/:deviceId/avatar',
    requireSendAccess,
    upload.single('avatar'),
    async (req: Request, res: Response): Promise<void> => {
      if (!req.file || req.file.buffer.length === 0) {
        res.status(400).json({ error: 'File foto profil wajib diunggah' });
        return;
      }

      if (req.file.buffer.length > MAX_AVATAR_BYTES) {
        res.status(400).json({ error: 'Ukuran foto profil maksimal 5 MB' });
        return;
      }

      const detectedMime = detectMimeFromMagicBytes(req.file.buffer);
      if (!detectedMime || !ALLOWED_AVATAR_MIMES.has(detectedMime)) {
        res.status(400).json({
          error: 'Format foto tidak valid. Gunakan gambar JPEG, PNG, atau WebP.',
        });
        return;
      }

      const ext = MIME_EXT_MAP[detectedMime] ?? '.jpg';
      const safeFilename = `avatar-${crypto.randomBytes(6).toString('hex')}${ext}`;

      const results = await gowa.updateAvatar(req.deviceAccess!.gowaDeviceId, {
        file: req.file.buffer,
        filename: safeFilename,
        mimetype: detectedMime,
      });

      sseHub.broadcast(req.deviceAccess!.gowaDeviceId, 'avatar_update', {
        updatedAt: Date.now(),
      });

      res.json({ results });
    }
  );

const MIME_EXT_MAP: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/3gpp': '.3gp',
  'video/x-matroska': '.mkv',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
  'audio/aac': '.aac',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/zip': '.zip',
  'application/x-rar-compressed': '.rar',
  'application/vnd.rar': '.rar',
  'application/x-7z-compressed': '.7z',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/json': '.json',
};

const EXT_MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.3gp': 'video/3gpp',
  '.mkv': 'video/x-matroska',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

function detectMimeFromMagicBytes(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;

  // ISO Base Media File Format (MP4, MOV, 3GP, M4A): "ftyp" at byte offset 4
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand.startsWith('3gp')) return 'video/3gpp';
    if (brand === 'M4A ') return 'audio/mp4';
    return 'video/mp4';
  }

  // WebM / Matroska EBML header
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return 'video/webm';
  }

  // Ogg container
  if (buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return 'audio/ogg';
  }

  // MP3 (ID3 tag or MPEG audio frame sync)
  if (
    buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buffer[0] === 0xff && (buffer[1] === 0xfb || buffer[1] === 0xf3 || buffer[1] === 0xf2))
  ) {
    return 'audio/mpeg';
  }

  // RIFF container (WEBP / WAV)
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    const fourcc = buffer.subarray(8, 12).toString('ascii');
    if (fourcc === 'WEBP') return 'image/webp';
    if (fourcc === 'WAVE') return 'audio/wav';
  }

  // PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }

  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF
  if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }

  // PDF
  if (buffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'application/pdf';
  }

  return null;
}

function resolveMediaContentType(
  rawContentType: string,
  filename: string,
  resolvedUrl: string,
  buffer: Buffer
): string {
  const normalized = (rawContentType.split(';')[0] ?? '').trim().toLowerCase();
  const isGeneric =
    !normalized ||
    normalized === 'application/octet-stream' ||
    normalized === 'binary/octet-stream';

  if (!isGeneric) {
    return rawContentType;
  }

  const fromMagic = detectMimeFromMagicBytes(buffer);
  if (fromMagic) {
    return fromMagic;
  }

  const extFromName = path.posix.extname(filename).toLowerCase();
  if (extFromName && EXT_MIME_MAP[extFromName]) {
    return EXT_MIME_MAP[extFromName];
  }

  try {
    const pathname = new URL(resolvedUrl).pathname;
    const extFromUrl = path.posix.extname(pathname).toLowerCase();
    if (extFromUrl && EXT_MIME_MAP[extFromUrl]) {
      return EXT_MIME_MAP[extFromUrl];
    }
  } catch {
    // ignore invalid URL
  }

  return 'application/octet-stream';
}

function sendCachedMediaResponse(
  req: Request,
  res: Response,
  options: {
    entry: CachedMediaEntry;
    finalFilename: string;
    isDownload: boolean;
  }
): void {
  const { entry, finalFilename, isDownload } = options;
  const asciiFallback = finalFilename.replace(/[^\x20-\x7e]/g, '_');
  const disposition = isDownload ? 'attachment' : 'inline';
  const total = entry.size;

  res.setHeader('Content-Type', entry.contentType);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(finalFilename)}`
  );
  res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('ETag', entry.etag);

  const rangeHeader = req.headers.range;
  const ifNoneMatch = req.headers['if-none-match'];
  if (!rangeHeader && typeof ifNoneMatch === 'string' && ifNoneMatch === entry.etag) {
    res.status(304).end();
    return;
  }

  let streamOptions: { start?: number; end?: number } | undefined;

  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=') && total > 0) {
    const spec = rangeHeader.slice(6).split(',')[0]?.trim() ?? '';
    const dashIdx = spec.indexOf('-');
    if (dashIdx === -1) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }

    const startPart = spec.slice(0, dashIdx).trim();
    const endPart = spec.slice(dashIdx + 1).trim();

    let start: number;
    let end: number;

    if (!startPart && endPart) {
      // Suffix byte range: bytes=-<suffixLength>
      const suffixLen = Number.parseInt(endPart, 10);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      start = Math.max(total - suffixLen, 0);
      end = total - 1;
    } else {
      start = Number.parseInt(startPart, 10);
      end = endPart ? Number.parseInt(endPart, 10) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      end = Math.min(end, total - 1);
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    streamOptions = { start, end };
  } else {
    res.setHeader('Content-Length', String(total));
  }

  const stream = fs.createReadStream(entry.filePath, streamOptions);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to read cached media' });
    } else {
      res.end();
    }
  });
  res.on('close', () => {
    stream.destroy();
  });
  stream.pipe(res);
}

function sanitizeFilename(input: string): string {
  const base = path.posix.basename(input.replace(/\\/g, '/'));
  return base.replace(/[\r\n"<>|:*?/\x00-\x1f]/g, '_').trim();
}

function resolveDownloadFilename(
  requestedName: string,
  resolvedUrl: string,
  contentType: string
): string {
  const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  const mimeExt = MIME_EXT_MAP[mime] ?? '';

  let urlBase = '';
  let urlExt = '';
  try {
    const pathname = new URL(resolvedUrl).pathname;
    urlBase = sanitizeFilename(decodeURIComponent(path.posix.basename(pathname)));
    urlExt = path.posix.extname(urlBase);
  } catch {
    urlBase = '';
  }

  let name = requestedName ? sanitizeFilename(requestedName) : '';
  if (!name || name === '.' || name === '..') {
    name = urlBase && urlBase !== 'media' ? urlBase : 'download';
  }

  const currentExt = path.posix.extname(name);
  if (!currentExt) {
    const inferredExt = urlExt || mimeExt;
    if (inferredExt) {
      name = `${name}${inferredExt}`;
    }
  }

  return name;
}

  router.get(
    '/:deviceId/messages/:messageId/media',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const messageId = String(req.params.messageId ?? '').trim();
      const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
      if (!messageId || !phone) {
        res.status(400).json({ error: 'messageId and phone query parameter are required' });
        return;
      }

      const gowaDeviceId = req.deviceAccess!.gowaDeviceId;
      const requestedFilename =
        typeof req.query.filename === 'string' && req.query.filename.trim()
          ? req.query.filename.trim()
          : '';
      const isDownload = req.query.download === '1' || req.query.download === 'true';

      const cacheKey = `msg:${gowaDeviceId}:${messageId}`;
      const entry = await mediaCache.getOrLoad(cacheKey, async () => {
        const downloaded = await gowa.downloadMessageMedia(gowaDeviceId, messageId, phone);

        const rawTarget =
          downloaded.file_url ||
          (downloaded.file_path ? `/${downloaded.file_path.replace(/^\/+/, '')}` : '');

        if (!rawTarget) {
          throw new MediaNotFoundError('Decrypted media URL not returned by GOWA');
        }

        const resolved = rawTarget.startsWith('/') ? `${gowa.baseUrl}${rawTarget}` : rawTarget;
        if (!isAllowedMediaUrl(resolved, gowa.baseUrl)) {
          throw new MediaBadRequestError('Media URL host is not allowed');
        }

        const media = await gowa.fetchMedia(resolved);
        const rawName = requestedFilename || downloaded.filename || '';
        const resolvedContentType = resolveMediaContentType(
          media.contentType,
          rawName,
          resolved,
          media.buffer
        );
        const finalFilename = resolveDownloadFilename(rawName, resolved, resolvedContentType);

        return {
          buffer: media.buffer,
          contentType: resolvedContentType,
          filename: finalFilename,
        };
      }).catch((err: unknown) => {
        if (err instanceof MediaNotFoundError) {
          res.status(404).json({ error: err.message });
          return null;
        }
        if (err instanceof MediaBadRequestError) {
          res.status(400).json({ error: err.message });
          return null;
        }
        throw err;
      });

      if (!entry) return;

      const finalFilename = requestedFilename
        ? resolveDownloadFilename(requestedFilename, '', entry.contentType)
        : entry.filename;

      sendCachedMediaResponse(req, res, {
        entry,
        finalFilename,
        isDownload,
      });
    }
  );

  router.get(
    '/:deviceId/media',
    requireReadAccess,
    async (req: Request, res: Response): Promise<void> => {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'url query parameter is required' });
        return;
      }

      const resolved = rawUrl.startsWith('/') ? `${gowa.baseUrl}${rawUrl}` : rawUrl;
      if (!isAllowedMediaUrl(resolved, gowa.baseUrl)) {
        res.status(400).json({ error: 'Media URL host is not allowed' });
        return;
      }

      const requestedFilename =
        typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
      const isDownload = req.query.download === '1' || req.query.download === 'true';

      const cacheKey = `url:${req.deviceAccess!.gowaDeviceId}:${resolved}`;
      const entry = await mediaCache.getOrLoad(cacheKey, async () => {
        const media = await gowa.fetchMedia(resolved);
        const resolvedContentType = resolveMediaContentType(
          media.contentType,
          requestedFilename,
          resolved,
          media.buffer
        );
        const finalFilename = resolveDownloadFilename(
          requestedFilename,
          resolved,
          resolvedContentType
        );
        return {
          buffer: media.buffer,
          contentType: resolvedContentType,
          filename: finalFilename,
        };
      });

      const finalFilename = requestedFilename
        ? resolveDownloadFilename(requestedFilename, resolved, entry.contentType)
        : entry.filename;

      sendCachedMediaResponse(req, res, {
        entry,
        finalFilename,
        isDownload,
      });
    }
  );

  return router;
}
