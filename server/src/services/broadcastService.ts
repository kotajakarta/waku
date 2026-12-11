import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { GowaClient } from './gowaClient.js';
import type { SseHub } from './sseHub.js';

const ZERO_WIDTH_ALPHABET = ['\u200B', '\u200C', '\u200D', '\uFEFF'];
export const BROADCAST_OPT_OUT_FOOTER = "Abaikan atau 'Berhenti' menerima pesan seperti ini.";

export interface AntiBanRenderOptions {
  name: string;
  sapaan?: string | null;
  phone: string;
  useSpintax: boolean;
  useInvisibleChars: boolean;
  appendUniqueSuffix: boolean;
  appendOptOutFooter?: boolean;
  recipientIndex: number;
}

function resolveSpintax(text: string): string {
  // Only match single-brace spintax groups containing '|' so {{nama}}, {{sapaan}}, {{nomor}} stay untouched
  return text.replace(/(?<!\{)\{([^{}]+\|[^{}]+)\}(?!\})/g, (_match, group: string) => {
    const options = group.split('|').filter((s) => s.length > 0);
    if (options.length === 0) return '';
    const idx = crypto.randomInt(0, options.length);
    return options[idx] ?? options[0] ?? '';
  });
}

function buildInvisibleFingerprint(index: number): string {
  const nonce = crypto.randomBytes(2).readUInt16BE(0);
  const seed = (index + 1) * 7919 + nonce;
  let num = seed;
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += ZERO_WIDTH_ALPHABET[num % ZERO_WIDTH_ALPHABET.length] ?? '\u200B';
    num = Math.floor(num / 4);
  }
  return out;
}

const COMBINED_SAPAAN_PATTERN =
  '(?:(?:bapak|bpk\\.?|bp\\.?|pak)\\s*\\/\\s*(?:ibu|bu)|(?:ibu|bu)\\s*\\/\\s*(?:bapak|bpk\\.?|bp\\.?|pak))';
const SINGLE_SAPAAN_PATTERN = '(?:bapak|bpk\\.?|bp\\.?|pak|ibu|bu)';

export function renderAntiBanMessage(template: string, opts: AntiBanRenderOptions): string {
  const sapaan = opts.sapaan?.trim() || '';
  const trimmedName = opts.name.trim();
  const baseName = trimmedName || opts.phone;

  // 1. Resolve spintax FIRST so {Bapak/Ibu|Pak/Bu} before {{nama}} becomes plain text before sapaan cleanup
  let result = opts.useSpintax ? resolveSpintax(template) : template;

  const hasSapaanPlaceholder = /\{\{\s*sapaan\s*\}\}/i.test(result);

  let effectiveName = baseName;
  if (!hasSapaanPlaceholder && sapaan && trimmedName) {
    const alreadyPrefixed = /^(?:bapak|bpk\.?|bp\.?|pak|ibu|bu)\b/i.test(trimmedName);
    effectiveName = alreadyPrefixed ? trimmedName : `${sapaan} ${trimmedName}`;
  }

  if (sapaan) {
    // Remove redundant sapaan (combined like Bapak/Ibu, Pak/Bu, or single like Bapak/Ibu/Pak/Bu)
    // right before {{sapaan}}, {{nama}}, or {{nama_bc}} (even with WhatsApp bold/italic markers * _ ~)
    const beforePlaceholderRegex = new RegExp(
      `(?:[*_~]+)?\\b(?:${COMBINED_SAPAAN_PATTERN}|${SINGLE_SAPAAN_PATTERN})(?:[*_~]+)?\\s+(?=(?:[*_~]+)?\\{\\{\\s*(?:sapaan|nama(?:_bc)?)\\s*\\}\\})`,
      'gi'
    );
    const anyCombinedRegex = new RegExp(`\\b${COMBINED_SAPAAN_PATTERN}\\b`, 'gi');

    result = result.replace(beforePlaceholderRegex, '').replace(anyCombinedRegex, sapaan);
  }

  result = result
    .replace(/\{\{\s*sapaan\s*\}\}/gi, sapaan)
    .replace(/\{\{\s*nama(?:_bc)?\s*\}\}/gi, effectiveName)
    .replace(/\{\{\s*nomor\s*\}\}/gi, opts.phone);

  if (sapaan) {
    // Final guard against consecutive duplicate sapaan (e.g. "Bapak Bapak Budi" or "Bapak *Bapak Budi*")
    const escapedSapaan = sapaan.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const dupSapaanRegex = new RegExp(
      `\\b${escapedSapaan}\\s+(?=(?:[*_~]+)?${escapedSapaan}\\b)`,
      'gi'
    );
    result = result.replace(dupSapaanRegex, '');
  }

  if (hasSapaanPlaceholder && !sapaan) {
    result = result.replace(/ {2,}/g, ' ').replace(/^ +/gm, '');
  }

  if (opts.appendUniqueSuffix) {
    const code = crypto.randomBytes(2).toString('hex').toUpperCase();
    result = `${result}\n\n[Ref #${code}]`;
  }

  if (opts.appendOptOutFooter !== false && !result.trimEnd().endsWith(BROADCAST_OPT_OUT_FOOTER)) {
    result = `${result.trimEnd()}\n\n${BROADCAST_OPT_OUT_FOOTER}`;
  }

  if (opts.useInvisibleChars) {
    result = `${result}${buildInvisibleFingerprint(opts.recipientIndex)}`;
  }

  return result;
}

export function computeRandomDelayMs(minSec: number, maxSec: number): number {
  const safeMin = Math.max(1, Math.floor(minSec));
  const safeMax = Math.max(safeMin, Math.floor(maxSec));
  const minMs = safeMin * 1000;
  const maxMs = safeMax * 1000;
  if (minMs === maxMs) return minMs;
  return crypto.randomInt(minMs, maxMs + 1);
}

export function computeRandomBatchSize(minSize: number, maxSize: number): number {
  const safeMin = Math.max(1, Math.floor(minSize));
  const safeMax = Math.max(safeMin, Math.floor(maxSize));
  if (safeMin === safeMax) return safeMin;
  return crypto.randomInt(safeMin, safeMax + 1);
}

export function isWithinActiveHours(hour: number, startHour: number, endHour: number): boolean {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const s = ((Math.floor(startHour) % 24) + 24) % 24;
  const e = ((Math.floor(endHour) % 24) + 24) % 24;
  if (s === e) return true;
  if (s < e) {
    return h >= s && h < e;
  }
  // Overnight window (e.g., 22..6)
  return h >= s || h < e;
}

export function computeTypingDurationMs(messageLength: number): number {
  const scaled = 1200 + Math.min(Math.max(messageLength, 0), 230) * 10;
  return Math.min(Math.max(scaled, 1200), 3500);
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function cancellableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function recoverInterruptedBroadcasts(prisma: PrismaClient): Promise<number> {
  await prisma.broadcastRecipient.updateMany({
    where: { status: 'SENDING' },
    data: { status: 'PENDING' },
  });
  const res = await prisma.broadcastCampaign.updateMany({
    where: { status: 'RUNNING' },
    data: { status: 'PAUSED' },
  });
  return res.count;
}

export class BroadcastRunner {
  private readonly activeFlags = new Map<string, 'RUNNING' | 'PAUSED' | 'CANCELLED'>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly runTokens = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly gowa: GowaClient,
    private readonly sseHub: SseHub
  ) {}

  public isRunning(campaignId: string): boolean {
    return this.activeFlags.get(campaignId) === 'RUNNING';
  }

  public start(campaignId: string, gowaDeviceId: string): void {
    if (this.activeFlags.get(campaignId) === 'RUNNING') return;
    const prevController = this.controllers.get(campaignId);
    if (prevController) prevController.abort();

    const controller = new AbortController();
    const runId = (this.runTokens.get(campaignId) ?? 0) + 1;
    this.runTokens.set(campaignId, runId);
    this.controllers.set(campaignId, controller);
    this.activeFlags.set(campaignId, 'RUNNING');
    void this.runLoop(campaignId, gowaDeviceId, runId, controller.signal);
  }

  public async pause(campaignId: string): Promise<void> {
    this.activeFlags.set(campaignId, 'PAUSED');
    this.controllers.get(campaignId)?.abort();
    await this.prisma.broadcastCampaign.update({
      where: { id: campaignId },
      data: { status: 'PAUSED' },
    });
  }

  public async cancel(campaignId: string): Promise<void> {
    this.activeFlags.set(campaignId, 'CANCELLED');
    this.controllers.get(campaignId)?.abort();
    await this.prisma.broadcastCampaign.update({
      where: { id: campaignId },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
  }

  private async markSkipped(campaignId: string, recipientId: string, reason: string): Promise<void> {
    await this.prisma.broadcastRecipient.update({
      where: { id: recipientId },
      data: {
        status: 'SKIPPED',
        errorMessage: reason,
      },
    });
    await this.prisma.broadcastCampaign.update({
      where: { id: campaignId },
      data: { skippedCount: { increment: 1 } },
    });
  }

  private async runLoop(
    campaignId: string,
    gowaDeviceId: string,
    runId: number,
    signal: AbortSignal
  ): Promise<void> {
    const isStopped = (): boolean =>
      signal.aborted ||
      this.runTokens.get(campaignId) !== runId ||
      this.activeFlags.get(campaignId) !== 'RUNNING';

    try {
      const campaign = await this.prisma.broadcastCampaign.findUnique({
        where: { id: campaignId },
        include: {
          recipients: {
            where: { status: 'PENDING' },
            orderBy: { id: 'asc' },
          },
        },
      });

      if (!campaign || isStopped()) {
        if (this.runTokens.get(campaignId) === runId) {
          this.activeFlags.delete(campaignId);
        }
        return;
      }

      await this.prisma.broadcastCampaign.update({
        where: { id: campaignId },
        data: { status: 'RUNNING', completedAt: null },
      });

      const blacklistedRows = await this.prisma.broadcastBlacklist.findMany({
        where: { deviceId: campaign.deviceId },
        select: { jid: true },
      });
      const blacklistSet = new Set(blacklistedRows.map((b) => b.jid));

      let sentInBatch = 0;
      let currentBatchTarget =
        campaign.batchSize > 0
          ? computeRandomBatchSize(
              campaign.batchSize,
              Math.max(campaign.batchSize, campaign.batchSizeMax)
            )
          : 0;
      let idx = 0;

      for (const recipient of campaign.recipients) {
        if (isStopped()) {
          return;
        }

        // 1. Quiet Hours guard
        if (campaign.enforceQuietHours) {
          while (!isWithinActiveHours(new Date().getHours(), campaign.activeStartHour, campaign.activeEndHour)) {
            if (isStopped()) return;
            const woke = await cancellableSleep(60_000, signal);
            if (!woke || isStopped()) return;
          }
        }

        // 2. Daily Limit guard
        if (campaign.dailyLimit > 0) {
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          const sentToday = await this.prisma.messageLog.count({
            where: {
              deviceId: campaign.deviceId,
              messageType: 'broadcast',
              createdAt: { gte: startOfDay },
            },
          });
          if (sentToday >= campaign.dailyLimit) {
            await this.pause(campaignId);
            this.sseHub.broadcast(gowaDeviceId, 'broadcast_update', {
              campaignId,
              status: 'PAUSED',
              reason: 'daily_limit_reached',
            });
            return;
          }
        }

        // 3. Blacklist / Opt-Out guard
        if (blacklistSet.has(recipient.jid)) {
          await this.markSkipped(campaignId, recipient.id, 'Masuk daftar Blacklist / Opt-Out');
          this.sseHub.broadcast(gowaDeviceId, 'broadcast_update', { campaignId });
          idx += 1;
          continue;
        }

        // 4. Cooldown per-recipient guard
        if (campaign.cooldownHours > 0) {
          const cutoff = new Date(Date.now() - campaign.cooldownHours * 3600 * 1000);
          const recentlySent = await this.prisma.broadcastRecipient.findFirst({
            where: {
              jid: recipient.jid,
              status: 'SENT',
              sentAt: { gte: cutoff },
              campaign: { deviceId: campaign.deviceId },
            },
            select: { id: true },
          });
          if (recentlySent) {
            await this.markSkipped(
              campaignId,
              recipient.id,
              `Cooldown aktif (sudah dikirimi dalam ${campaign.cooldownHours} jam terakhir)`
            );
            this.sseHub.broadcast(gowaDeviceId, 'broadcast_update', { campaignId });
            idx += 1;
            continue;
          }
        }

        // 5. WhatsApp Number Validation (/user/check)
        if (campaign.validateNumber && typeof this.gowa.checkUserOnWhatsApp === 'function') {
          try {
            const check = await this.gowa.checkUserOnWhatsApp(gowaDeviceId, recipient.jid);
            if (!check.is_on_whatsapp) {
              await this.markSkipped(campaignId, recipient.id, 'Nomor tidak terdaftar di WhatsApp');
              this.sseHub.broadcast(gowaDeviceId, 'broadcast_update', { campaignId });
              idx += 1;
              continue;
            }
          } catch {
            // If check endpoint fails transiently, proceed with send
          }
        }

        const phoneClean = recipient.jid.replace(/@.+$/, '');
        const rendered = renderAntiBanMessage(campaign.message, {
          name: recipient.name || phoneClean,
          sapaan: recipient.sapaan ?? null,
          phone: phoneClean,
          useSpintax: campaign.useSpintax,
          useInvisibleChars: campaign.useInvisibleChars,
          appendUniqueSuffix: campaign.appendUniqueSuffix,
          appendOptOutFooter: campaign.appendOptOutFooter,
          recipientIndex: idx,
        });
        idx += 1;

        // 6. Human-like Typing Simulation
        if (campaign.simulateTyping && typeof this.gowa.sendChatPresence === 'function') {
          try {
            await this.gowa.sendChatPresence(gowaDeviceId, recipient.jid, 'start');
            const woke = await cancellableSleep(computeTypingDurationMs(rendered.length), signal);
            await this.gowa.sendChatPresence(gowaDeviceId, recipient.jid, 'stop');
            if (!woke || isStopped()) return;
          } catch {
            // Non-fatal if presence fails
          }
        }

        if (isStopped()) return;

        // Atomic claim in DB to guarantee zero duplicate sends even under race conditions
        const claimed = await this.prisma.broadcastRecipient.updateMany({
          where: { id: recipient.id, status: 'PENDING' },
          data: { status: 'SENDING' },
        });
        if (claimed.count === 0) {
          continue;
        }

        try {
          const result = (await this.gowa.sendMessage(gowaDeviceId, {
            phone: recipient.jid,
            message: rendered,
          })) as Record<string, unknown>;

          await this.prisma.broadcastRecipient.update({
            where: { id: recipient.id },
            data: {
              status: 'SENT',
              renderedMessage: rendered,
              sentAt: new Date(),
            },
          });

          await this.prisma.broadcastCampaign.update({
            where: { id: campaignId },
            data: { sentCount: { increment: 1 } },
          });

          const gowaMessageId =
            typeof result?.message_id === 'string' ? result.message_id : null;
          await this.prisma.messageLog.create({
            data: {
              userId: campaign.createdByUserId,
              deviceId: campaign.deviceId,
              chatJid: recipient.jid,
              gowaMessageId,
              messageType: 'broadcast',
            },
          });
        } catch (err) {
          await this.prisma.broadcastRecipient.update({
            where: { id: recipient.id },
            data: {
              status: 'FAILED',
              renderedMessage: rendered,
              errorMessage: err instanceof Error ? err.message : 'Gagal mengirim pesan',
            },
          });

          await this.prisma.broadcastCampaign.update({
            where: { id: campaignId },
            data: { failedCount: { increment: 1 } },
          });
        }

        this.sseHub.broadcast(gowaDeviceId, 'broadcast_update', { campaignId });

        sentInBatch += 1;
        const isLast = idx >= campaign.recipients.length;
        if (!isLast) {
          if (currentBatchTarget > 0 && sentInBatch >= currentBatchTarget) {
            sentInBatch = 0;
            currentBatchTarget = computeRandomBatchSize(
              campaign.batchSize,
              Math.max(campaign.batchSize, campaign.batchSizeMax)
            );
            const pauseMax = Math.max(campaign.batchPauseSec, campaign.batchPauseMaxSec);
            const woke = await cancellableSleep(
              computeRandomDelayMs(campaign.batchPauseSec, pauseMax),
              signal
            );
            if (!woke || isStopped()) return;
          } else {
            const woke = await cancellableSleep(
              computeRandomDelayMs(campaign.minDelaySec, campaign.maxDelaySec),
              signal
            );
            if (!woke || isStopped()) return;
          }
        }
      }

      if (!isStopped()) {
        await this.prisma.broadcastCampaign.update({
          where: { id: campaignId },
          data: { status: 'COMPLETED', completedAt: new Date() },
        });
        this.sseHub.broadcast(gowaDeviceId, 'broadcast_update', {
          campaignId,
          status: 'COMPLETED',
        });
      }
    } finally {
      if (this.runTokens.get(campaignId) === runId) {
        this.controllers.delete(campaignId);
        if (this.activeFlags.get(campaignId) === 'RUNNING') {
          this.activeFlags.delete(campaignId);
        }
      }
    }
  }
}
