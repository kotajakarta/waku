import type { DbSyncService } from './dbSyncService.js';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function localTimeHHMM(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export class DbSyncScheduler {
  private readonly service: DbSyncService;
  private timer: NodeJS.Timeout | null = null;
  private startupTimer: NodeJS.Timeout | null = null;
  private lastDailyRunDateKey: string | null = null;
  private lastIntervalRunMs = 0;

  constructor(service: DbSyncService) {
    this.service = service;
  }

  public start(): void {
    if (!this.service.isSqlite()) return;
    this.stop();

    // Check schedule every 60 seconds
    this.timer = setInterval(() => {
      void this.tick();
    }, 60_000);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    // Non-blocking startup auto-pull for SECONDARY role
    this.startupTimer = setTimeout(() => {
      void this.runStartupPullIfConfigured();
    }, 3_000);
    if (typeof this.startupTimer.unref === 'function') {
      this.startupTimer.unref();
    }
  }

  public reload(): void {
    // Reset in-memory daily key so updated daily_time can trigger if scheduled later today
    this.lastDailyRunDateKey = null;
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }

  private async runStartupPullIfConfigured(): Promise<void> {
    try {
      const cfg = await this.service.getConfig();
      if (
        cfg.isSqliteMode &&
        cfg.enabled &&
        cfg.hasRemoteUrl &&
        cfg.deviceRole === 'SECONDARY' &&
        cfg.autoPullOnStartup &&
        !this.service.isRunning()
      ) {
        await this.service.runSync('PULL');
      }
    } catch {
      // Errors are persisted to db_sync_configs.last_sync_error; never crash server
    }
  }

  public async tick(now: Date = new Date()): Promise<void> {
    if (!this.service.isSqlite() || this.service.isRunning()) return;

    try {
      const cfg = await this.service.getConfig();
      if (!cfg.enabled || !cfg.hasRemoteUrl) return;
      if (cfg.deviceRole !== 'PRIMARY') return;
      if (cfg.scheduleMode === 'manual') return;

      if (cfg.scheduleMode === 'daily') {
        const todayKey = localDateKey(now);
        const hhmm = localTimeHHMM(now);
        if (this.lastDailyRunDateKey === todayKey) return;
        if (hhmm >= cfg.dailyTime) {
          this.lastDailyRunDateKey = todayKey;
          await this.service.runSync('PUSH');
        }
        return;
      }

      if (cfg.scheduleMode === 'interval') {
        const intervalMs = Math.max(5, cfg.intervalMinutes) * 60_000;
        const lastSyncMs = cfg.lastSyncAt ? new Date(cfg.lastSyncAt).getTime() : 0;
        const baseline = Math.max(this.lastIntervalRunMs, lastSyncMs);
        if (now.getTime() - baseline >= intervalMs) {
          this.lastIntervalRunMs = now.getTime();
          await this.service.runSync('PUSH');
        }
      }
    } catch {
      // Non-blocking: error already persisted by DbSyncService
    }
  }
}
