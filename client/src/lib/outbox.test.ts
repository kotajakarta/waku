import { describe, it, expect } from 'vitest';
import { ApiError } from './api';
import {
  flushOutbox,
  isRetryableSendError,
  loadOutbox,
  outboxKey,
  saveOutbox,
  type OutboxItem,
} from './outbox';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string): string | null => data.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      data.set(k, v);
    },
    removeItem: (k: string): void => {
      data.delete(k);
    },
    data,
  };
}

function item(id: string, overrides: Partial<OutboxItem> = {}): OutboxItem {
  return {
    id,
    chatJid: '628123@s.whatsapp.net',
    message: `pesan ${id}`,
    createdAt: `2026-11-30T10:00:0${id}Z`,
    status: 'queued',
    ...overrides,
  };
}

describe('outbox storage', () => {
  it('builds a per user+device key', () => {
    expect(outboxKey('u1', 'dev-a')).toBe('waku_outbox:u1:dev-a');
  });

  it('returns [] for corrupt or foreign JSON', () => {
    const key = outboxKey('u1', 'd1');
    expect(loadOutbox(memoryStorage({ [key]: '{not json' }), key)).toEqual([]);
    expect(loadOutbox(memoryStorage({ [key]: '{"a":1}' }), key)).toEqual([]);
    expect(
      loadOutbox(memoryStorage({ [key]: JSON.stringify([{ id: 1 }, item('1')]) }), key)
    ).toEqual([item('1')]);
  });

  it('round-trips and removes key when empty', () => {
    const key = outboxKey('u1', 'd1');
    const store = memoryStorage();
    saveOutbox(store, key, [item('1'), item('2', { replyMessageId: 'r1' })]);
    expect(loadOutbox(store, key)).toEqual([item('1'), item('2', { replyMessageId: 'r1' })]);
    saveOutbox(store, key, []);
    expect(store.data.has(key)).toBe(false);
  });
});

describe('isRetryableSendError', () => {
  it('classifies network and server errors as retryable', () => {
    expect(isRetryableSendError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isRetryableSendError(new ApiError('offline', 0))).toBe(true);
    expect(isRetryableSendError(new ApiError('timeout', 408))).toBe(true);
    expect(isRetryableSendError(new ApiError('slow down', 429))).toBe(true);
    expect(isRetryableSendError(new ApiError('bad gateway', 502))).toBe(true);
    expect(isRetryableSendError(new ApiError('down', 503))).toBe(true);
  });

  it('classifies client errors as non-retryable', () => {
    expect(isRetryableSendError(new ApiError('bad', 400))).toBe(false);
    expect(isRetryableSendError(new ApiError('forbidden', 403))).toBe(false);
    expect(isRetryableSendError(new Error('random'))).toBe(false);
    expect(isRetryableSendError('string')).toBe(false);
  });
});

describe('flushOutbox', () => {
  it('sends queued items in createdAt order and removes sent ones', async () => {
    const sent: string[] = [];
    const remaining = await flushOutbox([item('2'), item('1')], async (it) => {
      sent.push(it.id);
    });
    expect(sent).toEqual(['1', '2']);
    expect(remaining).toEqual([]);
  });

  it('stops at first retryable failure and keeps order', async () => {
    const sent: string[] = [];
    const remaining = await flushOutbox([item('1'), item('2'), item('3')], async (it) => {
      if (it.id === '2') throw new TypeError('Failed to fetch');
      sent.push(it.id);
    });
    expect(sent).toEqual(['1']);
    expect(remaining.map((r) => r.id)).toEqual(['2', '3']);
    expect(remaining.every((r) => r.status === 'queued')).toBe(true);
  });

  it('marks non-retryable failures as failed and continues', async () => {
    const sent: string[] = [];
    const remaining = await flushOutbox([item('1'), item('2')], async (it) => {
      if (it.id === '1') throw new ApiError('No send access', 403);
      sent.push(it.id);
    });
    expect(sent).toEqual(['2']);
    expect(remaining).toEqual([item('1', { status: 'failed', error: 'No send access' })]);
  });

  it('skips failed items without sending them', async () => {
    const sent: string[] = [];
    const failed = item('1', { status: 'failed', error: 'x' });
    const remaining = await flushOutbox([failed, item('2')], async (it) => {
      sent.push(it.id);
    });
    expect(sent).toEqual(['2']);
    expect(remaining).toEqual([failed]);
  });
});
