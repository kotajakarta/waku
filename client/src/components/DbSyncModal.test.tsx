// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type DbSyncConfigResponse } from '../lib/api';
import { DbSyncModal } from './DbSyncModal';

const baseConfig: DbSyncConfigResponse = {
  isSqliteMode: true,
  enabled: true,
  deviceRole: 'PRIMARY',
  hasRemoteUrl: true,
  remoteUrlMasked: 'postgresql://sync:***@10.0.0.5:5432/waku',
  scheduleMode: 'interval',
  intervalMinutes: 30,
  dailyTime: '17:30',
  autoPullOnStartup: false,
  lastSyncAt: '2026-12-01T08:00:00.000Z',
  lastSyncDirection: 'PUSH',
  lastSyncStatus: 'SUCCESS',
  lastSyncSummary: null,
  lastSyncError: null,
  isRunning: false,
  tables: [
    {
      tableName: 'users',
      lastPushAt: '2026-12-01T08:00:00.000Z',
      lastPullAt: null,
      lastPushCount: 2,
      lastPullCount: 0,
    },
  ],
};

describe('DbSyncModal', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders SQLite sync status, masked URL, and triggers Test, Push, and Pull actions', async () => {
    vi.spyOn(api, 'getDbSyncConfig').mockResolvedValue(baseConfig);
    const testSpy = vi
      .spyOn(api, 'testDbSyncConnection')
      .mockResolvedValue({ ok: true, latencyMs: 42, schemaReady: true });
    const pushSpy = vi.spyOn(api, 'runDbSyncPush').mockResolvedValue({
      direction: 'PUSH',
      startedAt: '2026-12-01T09:00:00.000Z',
      finishedAt: '2026-12-01T09:00:01.000Z',
      totalUpserted: 14,
      totalDeleted: 1,
      tables: [],
    });
    const pullSpy = vi.spyOn(api, 'runDbSyncPull').mockResolvedValue({
      direction: 'PULL',
      startedAt: '2026-12-01T09:01:00.000Z',
      finishedAt: '2026-12-01T09:01:01.000Z',
      totalUpserted: 5,
      totalDeleted: 0,
      tables: [],
    });

    const container = document.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(createElement(DbSyncModal, { onClose: vi.fn() }));
    });

    expect(container.textContent).toContain('SQLite Lokal');
    expect(container.textContent).toContain('postgresql://sync:***@10.0.0.5:5432/waku');
    const dialogPanel = container.querySelector('[role="dialog"] > div');
    expect(dialogPanel?.className).toContain('bg-[var(--bg-surface)]');
    expect(container.innerHTML).not.toContain('--bg-panel');
    expect(container.innerHTML).not.toContain('--border-subtle');

    const findButton = (label: string): HTMLButtonElement | undefined =>
      Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes(label)
      );

    await act(async () => {
      findButton('Test Koneksi')?.click();
    });
    expect(testSpy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('42 ms');

    await act(async () => {
      findButton('Push ke PostgreSQL')?.click();
    });
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('14');

    await act(async () => {
      findButton('Pull dari PostgreSQL')?.click();
    });
    expect(pullSpy).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('shows notice and disables sync actions when not running in SQLite mode', async () => {
    vi.spyOn(api, 'getDbSyncConfig').mockResolvedValue({
      ...baseConfig,
      isSqliteMode: false,
    });

    const container = document.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(createElement(DbSyncModal, { onClose: vi.fn() }));
    });

    expect(container.textContent).toContain('PostgreSQL Langsung');
    const pushBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Push ke PostgreSQL')
    );
    expect(pushBtn?.disabled).toBe(true);

    act(() => root.unmount());
  });
});
