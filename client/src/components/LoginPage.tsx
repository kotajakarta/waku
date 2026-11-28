import { useEffect, useState, type FormEvent } from 'react';
import {
  Lock,
  User as UserIcon,
  Loader2,
  Layers,
  ShieldCheck,
  ArrowRight,
  Server,
  UserPlus,
} from 'lucide-react';
import { api, setStoredToken } from '../lib/api';
import type { UserProfile } from '../types/wa';

interface LoginPageProps {
  onSuccess: (user: UserProfile) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checkingSetup, setCheckingSetup] = useState(true);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // First-time Admin & GOWA setup state
  const [setupName, setSetupName] = useState('Administrator');
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [gowaUrl, setGowaUrl] = useState('');
  const [gowaUser, setGowaUser] = useState('');
  const [gowaPassword, setGowaPassword] = useState('');
  const [gowaDeviceId, setGowaDeviceId] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api
      .getSetupStatus()
      .then((res) => setNeedsSetup(Boolean(res.needsSetup)))
      .catch(() => setNeedsSetup(false))
      .finally(() => setCheckingSetup(false));
  }, []);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(identifier, password);
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk');
    } finally {
      setLoading(false);
    }
  }

  async function handleSetupSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.initialSetup({
        name: setupName.trim(),
        username: setupUsername.trim(),
        email: setupEmail.trim() || undefined,
        password: setupPassword,
        gowa: gowaUrl.trim()
          ? {
              baseUrl: gowaUrl.trim(),
              username: gowaUser.trim() || undefined,
              password: gowaPassword || undefined,
              deviceId: gowaDeviceId.trim() || undefined,
            }
          : undefined,
      });
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun admin');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Enterprise Brand Panel */}
      <div className="hidden lg:flex lg:col-span-5 flex-col justify-between p-10 bg-[#0f172a] text-slate-100 border-r border-slate-800 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 h-72 w-72 rounded-full bg-blue-600/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-orange-500/15 blur-3xl pointer-events-none" />

        <div className="relative flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-[#ea580c] flex items-center justify-center text-white shadow-sm">
            <Layers className="h-5 w-5" />
          </div>
          <div>
            <div className="text-base font-semibold tracking-tight">WAKU</div>
            <div className="text-xs text-slate-400">Enterprise Messaging Workspace</div>
          </div>
        </div>

        <div className="relative space-y-4 max-w-md">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-500/15 border border-blue-400/25 text-blue-300 text-xs font-medium">
            <span className="h-1.5 w-1.5 rounded-full bg-orange-400" />
            Multi-User Shared Inbox
          </div>
          <h2 className="text-3xl font-semibold tracking-tight leading-snug text-white">
            Kelola seluruh percakapan tim dalam satu ruang kerja terpusat.
          </h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Terhubung langsung dengan server GOWA, dilengkapi kontrol akses per perangkat,
            pelacakan agen pengirim, dan manajemen kontak yang rapi.
          </p>
        </div>

        <div className="relative flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="h-4 w-4 text-blue-400" />
          <span>Autentikasi berbasis peran & kontrol akses perangkat aktif</span>
        </div>
      </div>

      {/* Right Login Form */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[400px] space-y-6">
          <div className="flex lg:hidden items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[#ea580c] flex items-center justify-center text-white">
              <Layers className="h-4 w-4" />
            </div>
            <span className="font-semibold text-base tracking-tight">WAKU</span>
          </div>

          {checkingSetup ? (
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-8 flex items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Memeriksa status workspace...</span>
            </div>
          ) : needsSetup ? (
            <>
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-orange-500/10 text-orange-600 dark:text-orange-400 text-xs font-medium mb-2">
                  <UserPlus className="h-3.5 w-3.5" />
                  Setup Pertama Kali
                </div>
                <h1 className="text-2xl font-semibold tracking-tight">Buat Akun Admin Baru</h1>
                <p className="text-sm text-[var(--text-muted)] mt-1">
                  Belum ada akun terdaftar. Buat akun admin dan opsional hubungkan server GOWA.
                </p>
              </div>

              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-6 shadow-xs">
                {error && (
                  <div className="mb-4 rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                    {error}
                  </div>
                )}

                <form onSubmit={handleSetupSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                        Nama Lengkap
                      </label>
                      <input
                        type="text"
                        required
                        value={setupName}
                        onChange={(e) => setSetupName(e.target.value)}
                        placeholder="Administrator"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-sm outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                        Username
                      </label>
                      <input
                        type="text"
                        required
                        value={setupUsername}
                        onChange={(e) => setSetupUsername(e.target.value)}
                        placeholder="admin"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-sm outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                        Email (opsional)
                      </label>
                      <input
                        type="email"
                        value={setupEmail}
                        onChange={(e) => setSetupEmail(e.target.value)}
                        placeholder="admin@waku.local"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-sm outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                        Password (min 6)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={setupPassword}
                        onChange={(e) => setSetupPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-sm outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--border-default)] space-y-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                      <Server className="h-3.5 w-3.5 text-blue-600" />
                      <span>Koneksi Server GOWA (Opsional)</span>
                    </div>
                    <input
                      type="url"
                      value={gowaUrl}
                      onChange={(e) => setGowaUrl(e.target.value)}
                      placeholder="URL API GOWA (cth: https://gowa.domain.com)"
                      className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-sm outline-none focus:border-[var(--primary)]"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={gowaUser}
                        onChange={(e) => setGowaUser(e.target.value)}
                        placeholder="User GOWA"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-2 text-xs outline-none focus:border-[var(--primary)]"
                      />
                      <input
                        type="password"
                        value={gowaPassword}
                        onChange={(e) => setGowaPassword(e.target.value)}
                        placeholder="Password GOWA"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-2 text-xs outline-none focus:border-[var(--primary)]"
                      />
                      <input
                        type="text"
                        value={gowaDeviceId}
                        onChange={(e) => setGowaDeviceId(e.target.value)}
                        placeholder="Device ID"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-2 text-xs outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] font-medium py-2.5 text-sm transition flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    {loading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <span>Buat Akun & Masuk</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              </div>
            </>
          ) : (
            <>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">Masuk ke Workspace</h1>
                <p className="text-sm text-[var(--text-muted)] mt-1">
                  Masukkan kredensial akun Anda untuk melanjutkan.
                </p>
              </div>

              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-6 shadow-xs">
                {error && (
                  <div className="mb-4 rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                    {error}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      Username atau Email
                    </label>
                    <div className="relative">
                      <UserIcon className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="text"
                        required
                        autoFocus
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="admin"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-9 pr-3 py-2 text-sm outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20 transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-9 pr-3 py-2 text-sm outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20 transition"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] font-medium py-2.5 text-sm transition flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    {loading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <span>Masuk</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
