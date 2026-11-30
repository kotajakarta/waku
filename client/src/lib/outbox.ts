import { ApiError } from './api';

export type OutboxStatus = 'queued' | 'failed';

export interface OutboxItem {
  id: string;
  chatJid: string;
  message: string;
  replyMessageId?: string;
  createdAt: string;
  status: OutboxStatus;
  error?: string;
}

const KEY_PREFIX = 'waku_outbox';

export function outboxKey(userId: string, deviceId: string): string {
  return `${KEY_PREFIX}:${userId}:${deviceId}`;
}

function isOutboxItem(value: unknown): value is OutboxItem {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.chatJid === 'string' &&
    typeof v.message === 'string' &&
    typeof v.createdAt === 'string' &&
    (v.status === 'queued' || v.status === 'failed') &&
    (v.replyMessageId === undefined || typeof v.replyMessageId === 'string') &&
    (v.error === undefined || typeof v.error === 'string')
  );
}

export function loadOutbox(storage: Pick<Storage, 'getItem'>, key: string): OutboxItem[] {
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isOutboxItem);
  } catch {
    return [];
  }
}

export function saveOutbox(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  key: string,
  items: OutboxItem[]
): void {
  try {
    if (items.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(items));
    }
  } catch {
    // Storage full or unavailable: keep in-memory state only
  }
}

/** Network failures, timeouts, throttling, and server errors are worth retrying later. */
export function isRetryableSendError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return err instanceof TypeError;
}

/**
 * Sends queued items sequentially in creation order. Stops at the first
 * retryable failure (connection still down) so ordering is preserved; marks
 * non-retryable failures as `failed` and continues. Returns remaining items.
 */
export async function flushOutbox(
  items: OutboxItem[],
  send: (item: OutboxItem) => Promise<void>
): Promise<OutboxItem[]> {
  const ordered = [...items].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
  const remaining: OutboxItem[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const current = ordered[i];
    if (!current) continue;
    if (current.status === 'failed') {
      remaining.push(current);
      continue;
    }
    try {
      await send(current);
    } catch (err) {
      if (isRetryableSendError(err)) {
        remaining.push(...ordered.slice(i));
        return remaining;
      }
      remaining.push({
        ...current,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Gagal mengirim pesan',
      });
    }
  }
  return remaining;
}
