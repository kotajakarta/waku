import { useEffect, useState, type FormEvent } from 'react';
import { X, QrCode, RefreshCw, LogOut, Plus, Wifi, WifiOff, Loader2, Smartphone } from 'lucide-react';
import { api, buildMediaProxyUrl } from '../lib/api';
import type { DeviceStatus, UserDevice } from '../types/wa';

interface DeviceModalProps {
  device: UserDevice | null;
  isAdmin: boolean;
  onClose: () => void;
  onDevicesChanged: () => void;
}

export function DeviceModal({ device, isAdmin, onClose, onDevicesChanged }: DeviceModalProps) {
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [qrLink, setQrLink] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [newDeviceId, setNewDeviceId] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [creating, setCreating] = useState(false);

  async function refreshStatus(): Promise<void> {
    if (!device) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getDeviceStatus(device.gowaDeviceId);
      setStatus(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal cek status device');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.gowaDeviceId]);

  async function handleFetchQr(): Promise<void> {
    if (!device) return;
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await api.getLoginQr(device.gowaDeviceId);
      if (res.results?.qr_link) {
        setQrLink(buildMediaProxyUrl(device.gowaDeviceId, res.results.qr_link));
      } else {
        setMessage(res.results?.message || 'Perangkat mungkin sudah login.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengambil QR');
    } finally {
      setLoading(false);
    }
  }

  async function handleReconnect(): Promise<void> {
    if (!device) return;
    setLoading(true);
    setError('');
    try {
      await api.reconnectDevice(device.gowaDeviceId);
      setMessage('Perintah reconnect dikirim ke server GOWA.');
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal reconnect');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogoutDevice(): Promise<void> {
    if (!device) return;
    if (!window.confirm(`Putuskan sesi untuk perangkat "${device.gowaDeviceId}"?`)) return;
    setLoading(true);
    setError('');
    try {
      await api.logoutDevice(device.gowaDeviceId);
      setQrLink('');
      setMessage('Sesi perangkat berhasil diputuskan.');
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memutuskan sesi');
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateDevice(e: FormEvent): Promise<void> {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      await api.createDevice(newDeviceId.trim(), newLabel.trim());
      setNewDeviceId('');
      setNewLabel('');
      setMessage('Perangkat baru berhasil ditambahkan.');
      onDevicesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah perangkat');
    } finally {
      setCreating(false);
    }
  }

  const connected = Boolean(status?.is_connected && status?.is_logged_in);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Perangkat & Koneksi GOWA</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {message && (
            <div className="rounded-md bg-[var(--primary-soft)] border border-[var(--primary-border)] px-3 py-2 text-xs text-[var(--primary)]">
              {message}
            </div>
          )}

          {device ? (
            <div className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-sm">{device.label}</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    Device ID: <span className="font-mono">{device.gowaDeviceId}</span>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                    connected
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                  {connected ? 'Terhubung' : 'Belum Login'}
                </span>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void refreshStatus()}
                  className="px-3 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Cek Status
                </button>

                {!connected && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleFetchQr()}
                    className="px-3 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    Tampilkan QR Login
                  </button>
                )}

                {isAdmin && (
                  <>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleReconnect()}
                      className="px-3 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs font-medium cursor-pointer"
                    >
                      Reconnect
                    </button>
                    {connected && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void handleLogoutDevice()}
                        className="px-3 py-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Putuskan Sesi
                      </button>
                    )}
                  </>
                )}
              </div>

              {qrLink && (
                <div className="pt-3 flex flex-col items-center">
                  <img
                    src={qrLink}
                    alt="QR Code Login"
                    className="h-56 w-56 rounded-lg bg-white p-2 border border-[var(--border-default)]"
                  />
                  <p className="text-xs text-[var(--text-muted)] mt-2">
                    Pindai kode QR melalui menu Perangkat Tertaut di aplikasi ponsel.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">Belum ada perangkat yang dipilih.</div>
          )}

          {isAdmin && (
            <form
              onSubmit={handleCreateDevice}
              className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-4 space-y-3"
            >
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Plus className="h-4 w-4 text-[var(--accent)]" />
                Tambah Perangkat Baru di GOWA
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={newDeviceId}
                  onChange={(e) => setNewDeviceId(e.target.value)}
                  placeholder="ID device (misal cs-jakarta)"
                  className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                />
                <input
                  type="text"
                  required
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Label tampilan (misal CS Jakarta)"
                  className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>
              <button
                type="submit"
                disabled={creating}
                className="px-3.5 py-2 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Tambah Perangkat
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
