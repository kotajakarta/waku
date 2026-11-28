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
  stage: 'downloading' | 'syncing_vault' | 'restarting';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
}

export interface WakuDesktopBridge {
  getVersion: () => Promise<{ version: string; isPortable: boolean; platform: string }>;
  checkForUpdates: () => Promise<DesktopUpdateInfo>;
  installUpdate: () => Promise<{ ok: boolean; error?: string }>;
  onUpdateProgress: (cb: (payload: DesktopUpdateProgress) => void) => () => void;
}

declare global {
  interface Window {
    wakuApp?: WakuDesktopBridge;
  }
}

interface UpdateModalProps {
  initialInfo: DesktopUpdateInfo | null;
  onUpdateInfo: (info: DesktopUpdateInfo) => void;
  onClose: () => void;
}

function formatMb(bytes = 0): string {
  if (!bytes) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateModal({ initialInfo, onUpdateInfo, onClose }: UpdateModalProps) {
  const [info, setInfo] = useState<DesktopUpdateInfo | null>(initialInfo);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<DesktopUpdateProgress | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const bridge = window.wakuApp;
    if (!bridge) return;
    const unsub = bridge.onUpdateProgress((p) => {
      setProgress(p);
    });
    if (!initialInfo) {
      void handleCheck();
    }
    return unsub;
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

  async function handleInstall(): Promise<void> {
    if (!window.wakuApp) return;
    setInstalling(true);
    setError('');
    setProgress({ stage: 'downloading', percent: 0 });
    try {
      const res = await window.wakuApp.installUpdate();
      if (!res.ok) {
        setError(res.error || 'Gagal memasang update.');
        setInstalling(false);
        setProgress(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memasang update.');
      setInstalling(false);
      setProgress(null);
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
            disabled={installing}
            onClick={onClose}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                Versi Terpasang
              </div>
              <div className="text-base font-semibold mt-0.5">
                v{info?.currentVersion || '1.2.0'}
              </div>
            </div>
            {info?.latestVersion && (
              <div className="text-right">
                <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                  Versi Terbaru
                </div>
                <div className="text-base font-semibold mt-0.5 text-[var(--primary)]">
                  v{info.latestVersion}
                </div>
              </div>
            )}
          </div>

          {checking ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Memeriksa rilis terbaru di GitHub...</span>
            </div>
          ) : info?.hasUpdate ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-3 text-xs space-y-1.5">
                <div className="font-semibold text-blue-700 dark:text-blue-300 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4" />
                  Data &amp; Vault Tetap Aman &amp; Sinkron
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Proses update hanya mengganti file <code>waku.exe</code> setelah database terenkripsi
                  (<code>data/waku.db.enc</code>) disimpan dengan aman. Seluruh akun, kontak, label,
                  dan konfigurasi server tetap utuh.
                </p>
              </div>

              {info.releaseNotes && (
                <div>
                  <div className="text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                    Catatan Rilis ({info.tagName || `v${info.latestVersion}`})
                  </div>
                  <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-secondary)] font-sans leading-relaxed">
                    {info.releaseNotes}
                  </pre>
                </div>
              )}

              {installing && progress && (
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
              disabled={checking || installing}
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

          {info?.hasUpdate && (
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstall()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {installing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{installing ? 'Memasang Update...' : 'Unduh & Pasang Update'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
