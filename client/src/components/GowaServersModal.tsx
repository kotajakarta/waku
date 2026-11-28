import { useEffect, useState, type FormEvent } from 'react';
import {
  X,
  Server,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  ShieldCheck,
  Loader2,
  Activity,
  Power,
} from 'lucide-react';
import { api } from '../lib/api';
import type { GowaServerRecord } from '../types/wa';

interface GowaServersModalProps {
  onClose: () => void;
  onChanged: () => void;
}

export function GowaServersModal({ onClose, onChanged }: GowaServersModalProps) {
  const [servers, setServers] = useState<GowaServerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Form state (create or edit)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);

  async function loadServers(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const res = await api.listGowaServers();
      setServers(res.servers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar server GOWA');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadServers();
  }, []);

  function resetForm(): void {
    setEditingId(null);
    setName('');
    setBaseUrl('');
    setUsername('');
    setPassword('');
    setIsActive(servers.length === 0);
  }

  function startEdit(srv: GowaServerRecord): void {
    setEditingId(srv.id);
    setName(srv.name);
    setBaseUrl(srv.baseUrl);
    setUsername('');
    setPassword('');
    setIsActive(srv.isActive);
    setError('');
    setNotice('');
  }

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      if (editingId) {
        await api.updateGowaServer(editingId, {
          name: name.trim(),
          baseUrl: baseUrl.trim(),
          username: username.trim() || undefined,
          password: password || undefined,
          isActive,
        });
        setNotice('Konfigurasi server GOWA berhasil diperbarui (terenkripsi AES-256-GCM).');
      } else {
        await api.createGowaServer({
          name: name.trim(),
          baseUrl: baseUrl.trim(),
          username: username.trim(),
          password,
          isActive,
        });
        setNotice('Server GOWA baru berhasil ditambahkan (kredensial terenkripsi AES-256-GCM).');
      }
      resetForm();
      await loadServers();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan server GOWA');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleActivate(id: string): Promise<void> {
    setError('');
    setNotice('');
    try {
      await api.activateGowaServer(id);
      setNotice('Server GOWA aktif berhasil diganti.');
      await loadServers();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengaktifkan server');
    }
  }

  async function handleTest(id: string): Promise<void> {
    setTestingId(id);
    setError('');
    setNotice('');
    try {
      const res = await api.testGowaServer(id);
      setNotice(res.message || 'Koneksi ke server GOWA berhasil.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghubungi server GOWA');
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete(srv: GowaServerRecord): Promise<void> {
    if (!window.confirm(`Hapus server GOWA "${srv.name}"?`)) return;
    setError('');
    setNotice('');
    try {
      await api.deleteGowaServer(srv.id);
      if (editingId === srv.id) resetForm();
      setNotice('Server GOWA dihapus.');
      await loadServers();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus server');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Manajemen Server GOWA</h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
              <ShieldCheck className="h-3 w-3" />
              AES-256-GCM
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup manajemen server GOWA"
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-md bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* Add / Edit Form */}
          <form
            onSubmit={handleSubmit}
            className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                {editingId ? (
                  <>
                    <Pencil className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span>Edit Server GOWA</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4 text-[var(--accent)]" />
                    <span>Tambah Server GOWA</span>
                  </>
                )}
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Batal Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Nama Server
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="misal GOWA Utama"
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  URL API GOWA
                </label>
                <input
                  type="url"
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://gowa.domain.com"
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs font-mono outline-none focus:border-[var(--primary)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Username Basic Auth {editingId && '(kosongkan jika tetap)'}
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={editingId ? 'Biarkan kosong untuk mempertahankan' : 'Username GOWA'}
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Password Basic Auth {editingId && '(kosongkan jika tetap)'}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={editingId ? 'Biarkan kosong untuk mempertahankan' : 'Password GOWA'}
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Jadikan server aktif sekarang</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingId ? 'Simpan Perubahan' : 'Simpan Server'}
              </button>
            </div>
          </form>

          {/* Servers List */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Daftar Server Terdaftar ({servers.length})
            </h4>

            {loading ? (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">Memuat...</div>
            ) : servers.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                Belum ada server GOWA tersimpan di database. Tambahkan server di atas.
              </div>
            ) : (
              servers.map((srv) => (
                <div
                  key={srv.id}
                  className={`rounded-lg border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                    srv.isActive
                      ? 'bg-[var(--primary-soft)] border-[var(--primary-border)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-default)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm truncate">{srv.name}</span>
                      {srv.isActive && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--primary)] text-white">
                          AKTIF
                        </span>
                      )}
                      {srv.hasCredentials && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                          Terenkripsi
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono text-[var(--text-secondary)] mt-0.5 truncate">
                      {srv.baseUrl}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Auth: {srv.usernameMasked ? `${srv.usernameMasked} / ••••••••` : 'Tanpa Basic Auth'}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={testingId === srv.id}
                      onClick={() => void handleTest(srv.id)}
                      className="px-2.5 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {testingId === srv.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Activity className="h-3.5 w-3.5 text-[var(--primary)]" />
                      )}
                      <span>Tes</span>
                    </button>

                    {!srv.isActive && (
                      <button
                        type="button"
                        onClick={() => void handleActivate(srv.id)}
                        className="px-2.5 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Power className="h-3.5 w-3.5" />
                        <span>Aktifkan</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => startEdit(srv)}
                      title="Edit server"
                      className="p-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDelete(srv)}
                      title="Hapus server"
                      className="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
