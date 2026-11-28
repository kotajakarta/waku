import { useEffect, useState } from 'react';
import {
  X,
  RefreshCw,
  Download,
  CheckCircle2,
  ShieldCheck,
  ExternalLink,
  Loader2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';

export interface DesktopUpdateInfo {
  ok: boolean;
  currentVersion: string;
  latestVersion?: string;
  tagName?: string;
  hasUpdate?: boolean;
  releaseUrl?: string;
  releaseNotes?: string;
  assetSize?: number;
  expectedSha256?: string | null;
  error?: string;
}

export interface DesktopUpdateProgress {
  stage: 'idle' | 'downloading' | 'ready' | 'syncing_vault' | 'restarting' | 'error';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  version?: string | null;
  error?: string | null;
}

export interface WakuDesktopBridge {
  getVersion: () => Promise<{ version: string; isPortable: boolean; platform: string }>;
  checkForUpdates: () => Promise<DesktopUpdateInfo>;
  getUpdateStatus: () => Promise<DesktopUpdateProgress>;
  downloadUpdate: () => Promise<{
    ok: boolean;
    started?: boolean;
    inProgress?: boolean;
    alreadyReady?: boolean;
    version?: string | null;
    error?: string;
  }>;
  applyUpdate: () => Promise<{ ok: boolean; error?: string }>;
  onUpdateProgress: (cb: (payload: DesktopUpdateProgress) => void) => () => void;
}

declare global {
  interface Window {
    wakuApp?: WakuDesktopBridge;
  }
}

interface UpdateModalProps {
  initialInfo: DesktopUpdateInfo | null;
  progress: DesktopUpdateProgress | null;
  onUpdateInfo: (info: DesktopUpdateInfo) => void;
  onStartDownload: () => Promise<{ ok: boolean; error?: string }>;
  onApplyUpdate: () => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

function formatMb(bytes = 0): string {
  if (!bytes) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateModal({
  initialInfo,
  progress,
  onUpdateInfo,
  onStartDownload,
  onApplyUpdate,
  onClose,
}: UpdateModalProps) {
  const [info, setInfo] = useState<DesktopUpdateInfo | null>(initialInfo);
  const [checking, setChecking] = useState(false);
  const [startingDownload, setStartingDownload] = useState(false);
  const [error, setError] = useState('');

  const isDownloading = progress?.stage === 'downloading';
  const isReady = progress?.stage === 'ready';
  const isApplying = progress?.stage === 'syncing_vault' || progress?.stage === 'restarting';
  const displayError = error || (progress?.stage === 'error' ? progress.error || '' : '');

  useEffect(() => {
    if (!initialInfo) {
      void handleCheck();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCheck(): Promise<void> {
    if (!window.wakuApp) return;
    setChecking(true);
    setError('');
    try {
      const res = await window.wakuApp.checkForUpdates();
      setInfo(res);
      onUpdateInfo(res);
      if (!res.ok && res.error) {
        setError(res.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memeriksa pembaruan.');
    } finally {
      setChecking(false);
    }
  }

  async function handleDownload(): Promise<void> {
    setStartingDownload(true);
    setError('');
    try {
      const res = await onStartDownload();
      if (!res.ok) {
        setError(res.error || 'Gagal memulai unduhan update.');
      } else {
        // Tutup modal agar user bisa langsung melanjutkan aktivitas saat download berjalan di background
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulai unduhan update.');
    } finally {
      setStartingDownload(false);
    }
  }

  async function handleApply(): Promise<void> {
    setError('');
    try {
      const res = await onApplyUpdate();
      if (!res.ok) {
        setError(res.error || 'Gagal memasang update.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memasang update.');
    }
  }

  const stageLabel =
    progress?.stage === 'syncing_vault'
      ? 'Menyimpan & mengenkripsi database sebelum restart...'
      : progress?.stage === 'restarting'
        ? 'Memasang versi baru & membuka ulang WAKU...'
        : `Mengunduh waku.exe (${progress?.percent ?? 0}%)${
            progress?.totalBytes
              ? ` — ${formatMb(progress.downloadedBytes)} / ${formatMb(progress.totalBytes)}`
              : ''
          }`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Pembaruan Aplikasi WAKU</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Sumber resmi: GitHub Releases (kotajakarta/waku)
            </p>
          </div>
          <button
            type="button"
            disabled={isApplying}
            onClick={onClose}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {displayError && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                Versi Terpasang
              </div>
              <div className="text-base font-semibold mt-0.5">
                v{info?.currentVersion || '1.3.3'}
              </div>
            </div>
            {(info?.latestVersion || progress?.version) && (
              <div className="text-right">
                <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                  Versi Terbaru
                </div>
                <div className="text-base font-semibold mt-0.5 text-[var(--primary)]">
                  v{info?.latestVersion || progress?.version}
                </div>
              </div>
            )}
          </div>

          {checking ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Memeriksa rilis terbaru di GitHub...</span>
            </div>
          ) : info?.hasUpdate || isDownloading || isReady || isApplying ? (
            <div className="space-y-3">
              {isReady ? (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs space-y-1">
                  <div className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    Unduhan v{progress?.version || info?.latestVersion} Selesai &amp; Terverifikasi
                  </div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    File update sudah siap dipasang. Klik <strong>Restart untuk Update</strong> kapan
                    saja untuk menyimpan database dengan aman dan membuka versi baru.
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-blue-700 dark:text-blue-300 flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" />
                    Unduh di Background — Data &amp; Vault Tetap Aman
                  </div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Unduhan berjalan di latar belakang sehingga aplikasi tetap dapat digunakan
                    normal. Setelah selesai, notifikasi akan muncul untuk restart dan mengganti{' '}
                    <code>waku.exe</code> secara aman.
                  </p>
                </div>
              )}

              {info?.releaseNotes && (
                <div>
                  <div className="text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                    Catatan Rilis ({info.tagName || `v${info.latestVersion}`})
                  </div>
                  <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-secondary)] font-sans leading-relaxed">
                    {info.releaseNotes}
                  </pre>
                </div>
              )}

              {(isDownloading || isApplying) && progress && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <span>{stageLabel}</span>
                    <span className="font-semibold tabular-nums">{progress.percent}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--primary)] transition-all duration-200"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  {isDownloading && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Anda dapat menutup jendela ini dan tetap menggunakan aplikasi saat unduhan
                      berjalan.
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : info?.ok ? (
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4 flex items-center gap-3 text-xs">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
              <div>
                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                  Aplikasi Sudah Versi Terbaru
                </div>
                <div className="text-[var(--text-muted)] mt-0.5">
                  Anda sudah menggunakan WAKU v{info.currentVersion}.
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--border-default)] flex items-center justify-between gap-2 bg-[var(--bg-canvas)]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={checking || isDownloading || isApplying}
              onClick={() => void handleCheck()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--border-default)] text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>Cek Ulang</span>
            </button>
            {info?.releaseUrl && (
              <a
                href={info.releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>GitHub</span>
              </a>
            )}
          </div>

          {isReady ? (
            <button
              type="button"
              disabled={isApplying}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restart untuk Update</span>
            </button>
          ) : isDownloading ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] text-xs font-semibold cursor-pointer"
            >
              <span>Lanjutkan di Background</span>
            </button>
          ) : isApplying ? (
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold opacity-60"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Memasang Update...</span>
            </button>
          ) : info?.hasUpdate ? (
            <button
              type="button"
              disabled={startingDownload}
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {startingDownload ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{startingDownload ? 'Memulai Unduhan...' : 'Unduh Update'}</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
