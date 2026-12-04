import { useEffect, useState } from 'react';
import {
  X,
  Database,
  Upload,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  ShieldCheck,
  Plug,
} from 'lucide-react';
import {
  api,
  type DbSyncConfigResponse,
  type DbSyncRunResult,
  type DbSyncTestResult,
} from '../lib/api';

interface DbSyncModalProps {
  onClose: () => void;
  onDataPulled?: () => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Belum pernah';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Belum pernah';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DbSyncModal({ onClose, onDataPulled }: DbSyncModalProps) {
  const [config, setConfig] = useState<DbSyncConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState<'PUSH' | 'PULL' | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [deviceRole, setDeviceRole] = useState<'PRIMARY' | 'SECONDARY'>('PRIMARY');
  const [remoteUrlInput, setRemoteUrlInput] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'manual' | 'interval' | 'daily'>('interval');
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [dailyTime, setDailyTime] = useState('17:30');
  const [autoPullOnStartup, setAutoPullOnStartup] = useState(false);

  const [showTables, setShowTables] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [testResult, setTestResult] = useState<DbSyncTestResult | null>(null);
  const [lastRunResult, setLastRunResult] = useState<DbSyncRunResult | null>(null);

  async function loadConfig(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const data = await api.getDbSyncConfig();
      setConfig(data);
      setEnabled(data.enabled);
      setDeviceRole(data.deviceRole);
      setScheduleMode(data.scheduleMode);
      setIntervalMinutes(data.intervalMinutes);
      setDailyTime(data.dailyTime);
      setAutoPullOnStartup(data.autoPullOnStartup);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat konfigurasi sync');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadConfig();
  }, []);

  async function handleSave(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload: Parameters<typeof api.updateDbSyncConfig>[0] = {
        enabled,
        deviceRole,
        scheduleMode,
        intervalMinutes,
        dailyTime,
        autoPullOnStartup,
      };
      if (remoteUrlInput.trim()) {
        payload.remoteUrl = remoteUrlInput.trim();
      }
      const updated = await api.updateDbSyncConfig(payload);
      setConfig(updated);
      setRemoteUrlInput('');
      setNotice('Konfigurasi sinkronisasi berhasil disimpan.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi sync');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection(): Promise<void> {
    setTesting(true);
    setError('');
    setTestResult(null);
    try {
      const res = await api.testDbSyncConnection(remoteUrlInput.trim() || undefined);
      setTestResult(res);
      if (!res.ok && res.error) {
        setError(res.error);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal menguji koneksi PostgreSQL');
    } finally {
      setTesting(false);
    }
  }

  async function handleRunSync(direction: 'PUSH' | 'PULL'): Promise<void> {
    setSyncing(direction);
    setError('');
    setNotice('');
    setLastRunResult(null);
    try {
      const res =
        direction === 'PUSH' ? await api.runDbSyncPush() : await api.runDbSyncPull();
      setLastRunResult(res);
      setNotice(
        direction === 'PUSH'
          ? `Push selesai: ${res.totalUpserted} data disinkronkan, ${res.totalDeleted} dihapus.`
          : `Pull selesai: ${res.totalUpserted} data ditarik ke SQLite lokal, ${res.totalDeleted} dihapus.`
      );
      await loadConfig();
      if (direction === 'PULL' && onDataPulled) {
        onDataPulled();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Gagal menjalankan ${direction}`);
    } finally {
      setSyncing(null);
    }
  }

  const isSqliteMode = config?.isSqliteMode ?? true;
  const canSync = Boolean(isSqliteMode && config?.hasRemoteUrl && !syncing && !saving);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sinkronisasi Database Terencana"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Sinkronisasi Database Terencana
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Harian pakai SQLite lokal, sinkron terjadwal ke PostgreSQL remote
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading && !config ? (
            <div className="py-10 text-center text-[var(--text-muted)] flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin" />
              Memuat konfigurasi sinkronisasi...
            </div>
          ) : (
            <>
              {/* Mode & Last Sync Status Banner */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)]">
                  <div className="text-[11px] text-[var(--text-muted)] mb-1">Mode Database Aktif</div>
                  <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isSqliteMode ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {isSqliteMode ? 'SQLite Lokal (Siap Sync)' : 'PostgreSQL Langsung'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)]">
                  <div className="text-[11px] text-[var(--text-muted)] mb-1">Status Terakhir</div>
                  <div className="font-semibold text-[var(--text-primary)] flex items-center justify-between gap-2">
                    <span>
                      {config?.lastSyncStatus === 'SUCCESS'
                        ? `Sukses (${config.lastSyncDirection ?? '-'})`
                        : config?.lastSyncStatus === 'ERROR'
                          ? 'Gagal'
                          : config?.lastSyncStatus === 'RUNNING'
                            ? 'Sedang berjalan...'
                            : 'Belum pernah sync'}
                    </span>
                    <span className="text-[11px] font-normal text-[var(--text-muted)]">
                      {formatDateTime(config?.lastSyncAt ?? null)}
                    </span>
                  </div>
                </div>
              </div>

              {!isSqliteMode && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <div>
                    Aplikasi saat ini terhubung langsung ke <strong>PostgreSQL Langsung</strong>.
                    Untuk memakai sinkronisasi terencana, jalankan aplikasi dengan SQLite lokal
                    (`DATABASE_URL=file:...`).
                  </div>
                </div>
              )}

              {error && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {notice && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
              )}

              {testResult && testResult.ok && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Koneksi PostgreSQL berhasil ({testResult.latencyMs} ms) — Skema{' '}
                    {testResult.schemaReady ? 'siap' : 'akan diinisialisasi otomatis'}.
                  </span>
                </div>
              )}

              {lastRunResult && (
                <div className="p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] text-[var(--text-secondary)]">
                  Ringkasan {lastRunResult.direction}:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {lastRunResult.totalUpserted} baris
                  </strong>{' '}
                  disinkronkan,{' '}
                  <strong className="text-[var(--text-primary)]">
                    {lastRunResult.totalDeleted} baris
                  </strong>{' '}
                  dihapus.
                </div>
              )}

              {/* Config Form */}
              <form onSubmit={handleSave} className="space-y-4">
                {/* Peran Perangkat */}
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                    Peran Perangkat Ini
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={!isSqliteMode}
                      onClick={() => setDeviceRole('PRIMARY')}
                      className={`p-3 rounded-lg border text-left transition cursor-pointer disabled:opacity-50 ${
                        deviceRole === 'PRIMARY'
                          ? 'border-emerald-500 bg-emerald-500/10 text-[var(--text-primary)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="font-semibold">Primary (PC Kantor)</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        Auto-Push terjadwal dari SQLite lokal ke PostgreSQL.
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={!isSqliteMode}
                      onClick={() => setDeviceRole('SECONDARY')}
                      className={`p-3 rounded-lg border text-left transition cursor-pointer disabled:opacity-50 ${
                        deviceRole === 'SECONDARY'
                          ? 'border-emerald-500 bg-emerald-500/10 text-[var(--text-primary)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="font-semibold">Secondary (PC Rumah)</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        Pull data dari PostgreSQL untuk cek chat (tanpa auto-push).
                      </div>
                    </button>
                  </div>
                </div>

                {/* Remote PostgreSQL URL */}
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    URL Koneksi PostgreSQL Remote
                  </label>
                  {config?.hasRemoteUrl && (
                    <div className="text-[11px] text-[var(--text-muted)] mb-1.5 font-mono truncate">
                      Tersimpan: {config.remoteUrlMasked}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="password"
                      disabled={!isSqliteMode}
                      value={remoteUrlInput}
                      onChange={(e) => setRemoteUrlInput(e.target.value)}
                      placeholder={
                        config?.hasRemoteUrl
                          ? 'Kosongkan jika tidak ingin mengganti URL...'
                          : 'postgresql://user:password@host:5432/dbname'
                      }
                      className="flex-1 px-3 py-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] text-[var(--text-primary)] text-xs focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={!isSqliteMode || testing || (!remoteUrlInput.trim() && !config?.hasRemoteUrl)}
                      onClick={() => void handleTestConnection()}
                      className="px-3 py-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <Plug className="w-3.5 h-3.5" />
                      {testing ? 'Menguji...' : 'Test Koneksi'}
                    </button>
                  </div>
                </div>

                {/* Jadwal */}
                <div className="p-3.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] space-y-3">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-emerald-500" />
                      Aktifkan Sinkronisasi Terjadwal
                    </span>
                    <input
                      type="checkbox"
                      disabled={!isSqliteMode}
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                      className="accent-emerald-500 w-4 h-4"
                    />
                  </label>

                  {deviceRole === 'PRIMARY' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          Mode Jadwal Auto-Push
                        </label>
                        <select
                          disabled={!isSqliteMode}
                          value={scheduleMode}
                          onChange={(e) =>
                            setScheduleMode(e.target.value as 'manual' | 'interval' | 'daily')
                          }
                          className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)] text-xs"
                        >
                          <option value="interval">Interval (setiap X menit)</option>
                          <option value="daily">Harian (jam tertentu)</option>
                          <option value="manual">Manual saja</option>
                        </select>
                      </div>

                      {scheduleMode === 'interval' && (
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            Interval (menit, 5–1440)
                          </label>
                          <input
                            type="number"
                            min={5}
                            max={1440}
                            disabled={!isSqliteMode}
                            value={intervalMinutes}
                            onChange={(e) => setIntervalMinutes(Number(e.target.value) || 30)}
                            className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)] text-xs"
                          />
                        </div>
                      )}

                      {scheduleMode === 'daily' && (
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            Jam Sync Harian (WIB/lokal)
                          </label>
                          <input
                            type="time"
                            disabled={!isSqliteMode}
                            value={dailyTime}
                            onChange={(e) => setDailyTime(e.target.value)}
                            className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)] text-xs"
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        Auto-Pull dari PostgreSQL saat aplikasi dibuka di PC Rumah
                      </span>
                      <input
                        type="checkbox"
                        disabled={!isSqliteMode}
                        checked={autoPullOnStartup}
                        onChange={(e) => setAutoPullOnStartup(e.target.checked)}
                        className="accent-emerald-500 w-4 h-4"
                      />
                    </label>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!canSync}
                      onClick={() => void handleRunSync('PUSH')}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {syncing === 'PUSH' ? 'Pushing...' : 'Push ke PostgreSQL'}
                    </button>
                    <button
                      type="button"
                      disabled={!canSync}
                      onClick={() => void handleRunSync('PULL')}
                      className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {syncing === 'PULL' ? 'Pulling...' : 'Pull dari PostgreSQL'}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={!isSqliteMode || saving}
                    className="px-4 py-2 rounded-lg bg-[var(--bg-hover)] hover:bg-emerald-500/20 border border-[var(--border-default)] text-[var(--text-primary)] font-semibold transition cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
                  </button>
                </div>
              </form>

              {/* Encryption Note */}
              <div className="p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] text-[11px] text-[var(--text-muted)] flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-500 mt-0.5" />
                <div>
                  Pastikan nilai <code className="text-[var(--text-primary)]">APP_ENCRYPTION_KEY</code>{' '}
                  (atau <code className="text-[var(--text-primary)]">JWT_SECRET</code>) di file{' '}
                  <code className="text-[var(--text-primary)]">.env</code> PC Kantor dan PC Rumah
                  sama agar kredensial GOWA Server &amp; AI CLI ikut terbaca setelah Pull.
                </div>
              </div>

              {/* Per-Table Status (Collapsible) */}
              {config && config.tables.length > 0 && (
                <div className="border border-[var(--border-default)] rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowTables((v) => !v)}
                    className="w-full px-3.5 py-2.5 bg-[var(--bg-input)] flex items-center justify-between text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                  >
                    <span>Detail Status 15 Tabel</span>
                    {showTables ? (
                      <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                    )}
                  </button>
                  {showTables && (
                    <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-default)]">
                      {config.tables.map((t) => (
                        <div
                          key={t.tableName}
                          className="px-3.5 py-2 flex items-center justify-between text-[11px]"
                        >
                          <span className="font-mono text-[var(--text-primary)]">{t.tableName}</span>
                          <span className="text-[var(--text-muted)]">
                            Push: {t.lastPushCount} ({formatDateTime(t.lastPushAt)}) · Pull:{' '}
                            {t.lastPullCount} ({formatDateTime(t.lastPullAt)})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
