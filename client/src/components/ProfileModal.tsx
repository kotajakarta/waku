import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { X, User, Lock, Loader2, CheckCircle2, Settings, Camera, Smartphone, HardDrive, Trash2 } from 'lucide-react';
import { api, normalizePhoneNumber, setStoredToken } from '../lib/api';
import {
  clearAllMediaCache,
  formatMediaBytes,
  getMediaCacheStats,
  type MediaCacheStats,
} from '../lib/mediaCache';
import type { UserDevice, UserProfile } from '../types/wa';
import { Avatar, invalidateAvatarCache } from './Avatar';

interface ProfileModalProps {
  user: UserProfile;
  activeDevice?: UserDevice | null;
  onClose: () => void;
  onUpdated: (updatedUser: UserProfile) => void;
}

export function ProfileModal({ user, activeDevice, onClose, onUpdated }: ProfileModalProps) {
  const [tab, setTab] = useState<'profile' | 'whatsapp' | 'password'>('profile');

  // Profile state
  const [name, setName] = useState(user.name);
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [savingProfile, setSavingProfile] = useState(false);

  // WhatsApp Avatar state
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [savingAvatar, setSavingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mediaStats, setMediaStats] = useState<MediaCacheStats | null>(null);
  const [clearingMedia, setClearingMedia] = useState(false);

  useEffect(() => {
    void getMediaCacheStats().then(setMediaStats);
  }, []);

  async function handleClearMediaCache(): Promise<void> {
    setError('');
    setNotice('');
    setClearingMedia(true);
    try {
      await clearAllMediaCache();
      const updated = await getMediaCacheStats();
      setMediaStats(updated);
      setNotice('Cache media lokal berhasil dibersihkan.');
    } catch {
      setError('Gagal membersihkan cache media lokal.');
    } finally {
      setClearingMedia(false);
    }
  }

  useEffect(() => {
    return () => {
      if (avatarPreview) {
        URL.revokeObjectURL(avatarPreview);
      }
    };
  }, [avatarPreview]);

  function handlePickWaAvatar(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError('');
    setNotice('');

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setError('Format foto tidak valid. Gunakan gambar JPEG, PNG, atau WebP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Ukuran foto profil maksimal 5 MB.');
      return;
    }

    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  function handleCancelWaAvatar(): void {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(null);
    setAvatarPreview('');
    setError('');
  }

  async function handleSaveWaAvatar(): Promise<void> {
    if (!activeDevice || !avatarFile) return;
    setError('');
    setNotice('');
    setSavingAvatar(true);
    try {
      await api.updateAvatar(activeDevice.gowaDeviceId, avatarFile);
      invalidateAvatarCache(activeDevice.gowaDeviceId, activeDevice.phoneJid ?? undefined);
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarFile(null);
      setAvatarPreview('');
      setNotice('Foto profil WhatsApp berhasil diperbarui.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui foto profil WhatsApp');
    } finally {
      setSavingAvatar(false);
    }
  }

  async function handleSaveProfile(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError('');
    setNotice('');
    setSavingProfile(true);
    try {
      const res = await api.updateProfile({
        name: name.trim(),
        username: username.trim(),
        email: email.trim(),
      });
      if (res.token) setStoredToken(res.token);
      onUpdated(res.user);
      setNotice('Profil akun berhasil diperbarui.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui profil');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError('');
    setNotice('');

    if (newPassword !== confirmPassword) {
      setError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    if (newPassword.length < 6) {
      setError('Kata sandi baru minimal 6 karakter.');
      return;
    }

    setSavingPassword(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice('Kata sandi berhasil diperbarui.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengganti kata sandi');
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Pengaturan Akun</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan akun"
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-[var(--border-default)] flex gap-3">
          <button
            type="button"
            onClick={() => {
              setTab('profile');
              setError('');
              setNotice('');
            }}
            className={`pb-2.5 px-1 text-xs font-medium border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
              tab === 'profile'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <User className="h-3.5 w-3.5" />
            <span>Profil & Username</span>
          </button>
          {activeDevice && (
            <button
              type="button"
              onClick={() => {
                setTab('whatsapp');
                setError('');
                setNotice('');
              }}
              className={`pb-2.5 px-1 text-xs font-medium border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
                tab === 'whatsapp'
                  ? 'border-[var(--primary)] text-[var(--primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Foto Profil WA</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTab('password');
              setError('');
              setNotice('');
            }}
            className={`pb-2.5 px-1 text-xs font-medium border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
              tab === 'password'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            <span>Ganti Sandi</span>
          </button>
        </div>

        <div className="p-5 space-y-4">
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

          {tab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Username
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  pattern="[a-zA-Z0-9._-]+"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs font-mono outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15"
                />
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  Hanya huruf, angka, titik, garis bawah, atau tanda hubung (tanpa spasi).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-md border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {savingProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Simpan Perubahan
                </button>
              </div>

              <div className="pt-3 border-t border-[var(--border-default)]">
                <div className="flex items-center justify-between gap-3 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <HardDrive className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />
                      <span>Cache Media Lokal</span>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {mediaStats
                        ? `${mediaStats.count} file · ${formatMediaBytes(mediaStats.totalBytes)} / ${formatMediaBytes(mediaStats.maxBytes)}`
                        : 'Menghitung ukuran cache...'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={clearingMedia || !mediaStats || mediaStats.count === 0}
                    onClick={() => void handleClearMediaCache()}
                    className="px-2.5 py-1.5 rounded-md border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-rose-600 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                  >
                    {clearingMedia ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>Bersihkan</span>
                  </button>
                </div>
              </div>
            </form>
          ) : tab === 'whatsapp' && activeDevice ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center py-2">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePickWaAvatar}
                  className="hidden"
                />
                <div className="relative group">
                  <button
                    type="button"
                    disabled={!activeDevice.canSend || savingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    title={
                      activeDevice.canSend
                        ? 'Klik untuk mengganti foto profil WhatsApp'
                        : 'Akun Anda hanya memiliki izin baca untuk perangkat ini'
                    }
                    className="relative rounded-full overflow-hidden h-24 w-24 border-2 border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
                  >
                    {avatarPreview ? (
                      <img
                        src={avatarPreview}
                        alt="Pratinjau foto profil WhatsApp"
                        className="h-24 w-24 object-cover"
                      />
                    ) : activeDevice.phoneJid ? (
                      <div className="[&_img]:!h-24 [&_img]:!w-24 [&_img]:!rounded-full [&_div]:!h-24 [&_div]:!w-24 [&_div]:!rounded-full [&_div]:!text-xl">
                        <Avatar
                          deviceId={activeDevice.gowaDeviceId}
                          jid={activeDevice.phoneJid}
                          name={activeDevice.label}
                          size="lg"
                        />
                      </div>
                    ) : (
                      <Smartphone className="h-9 w-9 text-[var(--text-muted)]" />
                    )}
                    {activeDevice.canSend && (
                      <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover:opacity-100 transition flex flex-col items-center justify-center text-white text-[11px] font-medium gap-1">
                        {savingAvatar ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <>
                            <Camera className="h-5 w-5" />
                            <span>Ubah Foto</span>
                          </>
                        )}
                      </div>
                    )}
                  </button>
                  {activeDevice.canSend && (
                    <button
                      type="button"
                      disabled={savingAvatar}
                      onClick={() => avatarInputRef.current?.click()}
                      aria-label="Pilih foto profil WhatsApp"
                      className="absolute bottom-0 right-0 h-8 w-8 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white shadow flex items-center justify-center border-2 border-[var(--bg-surface)] transition cursor-pointer disabled:opacity-60"
                    >
                      <Camera className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="mt-3 font-semibold text-sm">{activeDevice.label}</div>
                <div className="text-xs text-[var(--text-muted)] font-mono">
                  {normalizePhoneNumber(activeDevice.phoneJid) || activeDevice.gowaDeviceId}
                </div>
                <p className="mt-2 text-[11px] text-[var(--text-muted)] max-w-xs">
                  Foto ini akan mengganti foto profil akun WhatsApp pada perangkat aktif (format JPEG, PNG, atau WebP, maks. 5 MB).
                </p>
              </div>

              {!activeDevice.canSend && (
                <div className="rounded-md bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                  Anda tidak memiliki izin ubah/kirim untuk perangkat ini.
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                {avatarFile ? (
                  <>
                    <button
                      type="button"
                      disabled={savingAvatar}
                      onClick={handleCancelWaAvatar}
                      className="px-3.5 py-2 rounded-md border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-60"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={savingAvatar}
                      onClick={() => void handleSaveWaAvatar()}
                      className="px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {savingAvatar && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Simpan Foto Profil
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-3.5 py-2 rounded-md border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      Tutup
                    </button>
                    {activeDevice.canSend && (
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        className="px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Pilih Foto Baru
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Kata Sandi Saat Ini
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Kata Sandi Baru
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Konfirmasi Kata Sandi Baru
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-md border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="px-4 py-2 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {savingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Perbarui Sandi
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
