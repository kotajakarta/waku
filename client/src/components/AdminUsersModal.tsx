import { useEffect, useState, type FormEvent } from 'react';
import { X, UserPlus, Shield, Trash2, Check, Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import type { AdminUserRecord, DeviceRecord } from '../types/wa';

interface AdminUsersModalProps {
  currentUserId: string;
  onClose: () => void;
  onChanged: () => void;
}

export function AdminUsersModal({ currentUserId, onClose, onChanged }: AdminUsersModalProps) {
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'USER' | 'ADMIN'>('USER');
  const [submitting, setSubmitting] = useState(false);

  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [draftAccess, setDraftAccess] = useState<
    Record<string, { enabled: boolean; canSend: boolean }>
  >({});

  async function loadAll(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const [uRes, dRes] = await Promise.all([api.listUsers(), api.listDevices()]);
      setUsers(uRes.users);
      setDevices(dRes.devices);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data tim');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateUser(e: FormEvent): Promise<void> {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await api.createUser({ username, email, name, password, role });
      setUsername('');
      setEmail('');
      setName('');
      setPassword('');
      setRole('USER');
      setNotice('Anggota tim berhasil ditambahkan.');
      await loadAll();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat user');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(user: AdminUserRecord): Promise<void> {
    setError('');
    try {
      await api.updateUser(user.id, { isActive: !user.isActive });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal ubah status user');
    }
  }

  async function handleDeleteUser(user: AdminUserRecord): Promise<void> {
    if (!window.confirm(`Hapus user "${user.username}"?`)) return;
    setError('');
    try {
      await api.deleteUser(user.id);
      await loadAll();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus user');
    }
  }

  function openDeviceEditor(user: AdminUserRecord): void {
    const map: Record<string, { enabled: boolean; canSend: boolean }> = {};
    for (const d of devices) {
      const found = user.deviceAccess.find((a) => a.deviceId === d.id);
      map[d.id] = {
        enabled: Boolean(found),
        canSend: found ? found.canSend : true,
      };
    }
    setDraftAccess(map);
    setEditingUserId(user.id);
  }

  async function saveDeviceAccess(userId: string): Promise<void> {
    setError('');
    const payload = Object.entries(draftAccess)
      .filter(([, cfg]) => cfg.enabled)
      .map(([deviceId, cfg]) => ({ deviceId, canSend: cfg.canSend }));

    try {
      await api.assignUserDevices(userId, payload);
      setEditingUserId(null);
      setNotice('Hak akses perangkat diperbarui.');
      await loadAll();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan akses perangkat');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Tim & Kontrol Akses Perangkat</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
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
            <div className="rounded-md bg-[var(--primary-soft)] border border-[var(--primary-border)] px-3 py-2 text-xs text-[var(--primary)]">
              {notice}
            </div>
          )}

          {/* Create User Form */}
          <form
            onSubmit={handleCreateUser}
            className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-4 space-y-3"
          >
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <UserPlus className="h-4 w-4 text-[var(--accent)]" />
              Tambah Anggota Baru
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nama lengkap"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username (tanpa spasi)"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min. 6 karakter)"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'USER' | 'ADMIN')}
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none"
              >
                <option value="USER">Role: USER (Agent)</option>
                <option value="ADMIN">Role: ADMIN</option>
              </select>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-medium text-xs px-4 py-2 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Simpan User
              </button>
            </div>
          </form>

          {/* Users List */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Daftar Anggota ({users.length})
            </h4>

            {loading ? (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">Memuat...</div>
            ) : (
              users.map((u) => {
                const isSelf = u.id === currentUserId;
                const isEditing = editingUserId === u.id;

                return (
                  <div
                    key={u.id}
                    className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3.5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm">{u.name}</span>
                          <span className="text-xs font-mono text-[var(--text-muted)]">
                            @{u.username}
                          </span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                              u.role === 'ADMIN'
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]'
                                : 'bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]'
                            }`}
                          >
                            {u.role}
                          </span>
                          {!u.isActive && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 font-semibold">
                              NON-AKTIF
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] mt-0.5">
                          {u.email} •{' '}
                          {u.role === 'ADMIN'
                            ? 'Akses penuh ke semua perangkat'
                            : u.deviceAccess.length === 0
                              ? 'Belum ada akses perangkat'
                              : u.deviceAccess
                                  .map(
                                    (a) =>
                                      `${a.device.gowaDeviceId} (${a.canSend ? 'Kirim' : 'Baca saja'})`
                                  )
                                  .join(', ')}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {u.role !== 'ADMIN' && (
                          <button
                            type="button"
                            onClick={() =>
                              isEditing ? setEditingUserId(null) : openDeviceEditor(u)
                            }
                            className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs cursor-pointer"
                          >
                            {isEditing ? 'Tutup' : 'Atur Perangkat'}
                          </button>
                        )}
                        {!isSelf && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(u)}
                              className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs cursor-pointer"
                            >
                              {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteUser(u)}
                              title="Hapus user"
                              className="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-2.5 border-t border-[var(--border-default)] space-y-2">
                        <div className="text-xs font-medium text-[var(--text-secondary)]">
                          Pilih perangkat GOWA untuk @{u.username}:
                        </div>
                        <div className="space-y-1.5">
                          {devices.map((d) => {
                            const cfg = draftAccess[d.id] ?? { enabled: false, canSend: true };
                            return (
                              <div
                                key={d.id}
                                className="flex items-center justify-between rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-3 py-2 text-xs"
                              >
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={cfg.enabled}
                                    onChange={(e) =>
                                      setDraftAccess((prev) => ({
                                        ...prev,
                                        [d.id]: { ...cfg, enabled: e.target.checked },
                                      }))
                                    }
                                  />
                                  <span className="font-medium">{d.label}</span>
                                  <span className="font-mono text-[var(--text-muted)]">
                                    ({d.gowaDeviceId})
                                  </span>
                                </label>

                                {cfg.enabled && (
                                  <label className="flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={cfg.canSend}
                                      onChange={(e) =>
                                        setDraftAccess((prev) => ({
                                          ...prev,
                                          [d.id]: { ...cfg, canSend: e.target.checked },
                                        }))
                                      }
                                    />
                                    <span>Boleh kirim pesan</span>
                                  </label>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => void saveDeviceAccess(u.id)}
                          className="px-3 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-medium text-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Simpan Akses
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
