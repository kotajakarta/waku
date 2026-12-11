import { useCallback, useEffect, useState } from 'react';
import {
  HeartHandshake,
  Plus,
  Download,
  RefreshCw,
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  Users,
  Receipt,
  Wallet,
  Target,
  Search,
  Pencil,
  Trash2,
  CheckCircle2,
  MessageSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import type {
  ContactSapaan,
  DonationRecordItem,
  FundraisingDashboardData,
  FundraisingDonorItem,
  FundraisingProgramItem,
} from '../../types/wa';
import { DonationTrendChart, PaymentMethodBreakdown } from './FundraisingCharts';
import { DonationFormModal } from './DonationFormModal';
import { ProgramFormModal } from './ProgramFormModal';
import {
  formatCompactRupiah,
  formatDonorDisplay,
  formatNumber,
  formatRupiah,
  formatShortDate,
} from './formatters';

type FundraisingTab = 'dashboard' | 'donations' | 'donors' | 'programs';
type DatePreset = 'this_month' | '30d' | 'this_year' | 'all' | 'custom';

function computeDateRange(preset: DatePreset): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  if (preset === 'this_month') {
    const from = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
    return { from, to };
  }
  if (preset === '30d') {
    const start = new Date(now.getTime() - 29 * 24 * 3600 * 1000);
    return { from: start.toISOString().slice(0, 10), to };
  }
  if (preset === 'this_year') {
    return { from: `${now.getUTCFullYear()}-01-01`, to };
  }
  return { from: '', to: '' };
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'VERIFIED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        Terverifikasi
      </span>
    );
  }
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300">
        Pending
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/15 text-rose-700 dark:text-rose-400">
      Dibatalkan
    </span>
  );
}

function RetentionBadge({ status }: { status: FundraisingDonorItem['retentionStatus'] }) {
  if (status === 'RUTIN') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        Donatur Rutin
      </span>
    );
  }
  if (status === 'PASIF') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300">
        Pasif (&gt;90h)
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--primary-soft)] text-[var(--primary)]">
      Baru
    </span>
  );
}

interface FundraisingWorkspaceProps {
  activeDeviceId?: string | null;
  initialPrefill?: { name: string; sapaan?: ContactSapaan | null; phone: string } | null;
  onClearPrefill?: () => void;
  onBackToInbox: () => void;
  onOpenChatWithPhone: (phone: string, name: string) => void;
}

export function FundraisingWorkspace({
  activeDeviceId,
  initialPrefill,
  onClearPrefill,
  onBackToInbox,
  onOpenChatWithPhone,
}: FundraisingWorkspaceProps) {
  const [tab, setTab] = useState<FundraisingTab>('dashboard');
  const [preset, setPreset] = useState<DatePreset>('this_month');
  const [dateFrom, setDateFrom] = useState(() => computeDateRange('this_month').from);
  const [dateTo, setDateTo] = useState(() => computeDateRange('this_month').to);
  const [selectedProgramFilter, setSelectedProgramFilter] = useState('');

  const [programs, setPrograms] = useState<FundraisingProgramItem[]>([]);
  const [dashboard, setDashboard] = useState<FundraisingDashboardData | null>(null);
  const [donations, setDonations] = useState<DonationRecordItem[]>([]);
  const [donationsPage, setDonationsPage] = useState(1);
  const [donationsTotalPages, setDonationsTotalPages] = useState(1);
  const [donationsTotalCount, setDonationsTotalCount] = useState(0);
  const [donationsFilteredAmount, setDonationsFilteredAmount] = useState(0);
  const [txSearch, setTxSearch] = useState('');
  const [txStatusFilter, setTxStatusFilter] = useState('');
  const [txMethodFilter, setTxMethodFilter] = useState('');

  const [donors, setDonors] = useState<FundraisingDonorItem[]>([]);
  const [donorSearch, setDonorSearch] = useState('');
  const [donorRetention, setDonorRetention] = useState('ALL');
  const [selectedDonorDetail, setSelectedDonorDetail] = useState<{
    donor: {
      canonicalPhone: string;
      donorName: string;
      donorSapaan: ContactSapaan | null;
      totalAmount: number;
      txCount: number;
    };
    donations: DonationRecordItem[];
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Modals
  const [showDonationModal, setShowDonationModal] = useState(Boolean(initialPrefill));
  const [editingDonation, setEditingDonation] = useState<DonationRecordItem | null>(null);
  const [donationPrefill, setDonationPrefill] = useState(initialPrefill ?? null);

  const [showProgramModal, setShowProgramModal] = useState(false);
  const [editingProgram, setEditingProgram] = useState<FundraisingProgramItem | null>(null);

  useEffect(() => {
    if (initialPrefill) {
      setDonationPrefill(initialPrefill);
      setEditingDonation(null);
      setShowDonationModal(true);
      onClearPrefill?.();
    }
  }, [initialPrefill, onClearPrefill]);

  const loadProgramsAndDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [pRes, dRes] = await Promise.all([
        api.listFundraisingPrograms(),
        api.getFundraisingDashboard({
          from: dateFrom || undefined,
          to: dateTo || undefined,
          programId: selectedProgramFilter || undefined,
        }),
      ]);
      setPrograms(pRes.programs);
      setDashboard(dRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data fundraising');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, selectedProgramFilter]);

  const loadDonations = useCallback(async () => {
    try {
      const res = await api.listDonations({
        search: txSearch.trim() || undefined,
        programId: selectedProgramFilter || undefined,
        status: txStatusFilter || undefined,
        paymentMethod: txMethodFilter || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
        page: donationsPage,
        limit: 20,
      });
      setDonations(res.donations);
      setDonationsTotalPages(res.pagination.totalPages);
      setDonationsTotalCount(res.pagination.total);
      setDonationsFilteredAmount(res.summary.totalAmountFiltered);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat transaksi donasi');
    }
  }, [
    txSearch,
    selectedProgramFilter,
    txStatusFilter,
    txMethodFilter,
    dateFrom,
    dateTo,
    donationsPage,
  ]);

  const loadDonors = useCallback(async () => {
    try {
      const res = await api.listDonors({
        search: donorSearch.trim() || undefined,
        retention: donorRetention,
      });
      setDonors(res.donors);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar donatur');
    }
  }, [donorSearch, donorRetention]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadProgramsAndDashboard(), loadDonations(), loadDonors()]);
  }, [loadProgramsAndDashboard, loadDonations, loadDonors]);

  useEffect(() => {
    void loadProgramsAndDashboard();
  }, [loadProgramsAndDashboard]);

  useEffect(() => {
    if (tab === 'donations') {
      void loadDonations();
    }
  }, [tab, loadDonations]);

  useEffect(() => {
    if (tab === 'donors') {
      void loadDonors();
    }
  }, [tab, loadDonors]);

  function handlePresetChange(next: DatePreset): void {
    setPreset(next);
    if (next !== 'custom') {
      const range = computeDateRange(next);
      setDateFrom(range.from);
      setDateTo(range.to);
      setDonationsPage(1);
    }
  }

  async function handleExportXlsx(): Promise<void> {
    setExporting(true);
    setError('');
    try {
      await api.exportDonationsXlsx({
        programId: selectedProgramFilter || undefined,
        status: txStatusFilter || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      setNotice('Laporan donasi (.xlsx) berhasil diunduh.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengekspor laporan');
    } finally {
      setExporting(false);
    }
  }

  async function handleVerifyDonation(d: DonationRecordItem): Promise<void> {
    try {
      await api.updateDonation(d.id, { status: 'VERIFIED' });
      setNotice(`Donasi dari ${d.donorName} berhasil diverifikasi.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memverifikasi donasi');
    }
  }

  async function handleDeleteDonation(d: DonationRecordItem): Promise<void> {
    if (
      !window.confirm(
        `Hapus transaksi donasi ${formatRupiah(d.amount)} dari ${d.donorName}?`
      )
    ) {
      return;
    }
    try {
      await api.deleteDonation(d.id);
      setNotice('Transaksi donasi dihapus.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus transaksi');
    }
  }

  async function handleDeleteProgram(p: FundraisingProgramItem): Promise<void> {
    if (
      !window.confirm(
        `Hapus program "${p.name}"? Transaksi donasi yang sudah tercatat tetap aman sebagai Donasi Umum.`
      )
    ) {
      return;
    }
    try {
      await api.deleteFundraisingProgram(p.id);
      setNotice(`Program "${p.name}" dihapus.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus program');
    }
  }

  async function openDonorDetail(phone: string): Promise<void> {
    try {
      const res = await api.getDonorDetail(phone);
      if (res.donor) {
        setSelectedDonorDetail({ donor: res.donor, donations: res.donations });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat riwayat donatur');
    }
  }

  const kpi = dashboard?.kpi;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-[var(--bg-canvas)] overflow-hidden">
      {/* Top Header */}
      <header className="px-6 py-4 bg-[var(--bg-surface)] border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToInbox}
            className="p-1.5 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            title="Kembali ke Inbox Chat"
            aria-label="Kembali ke Inbox Chat"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <HeartHandshake className="h-4 w-4 text-[var(--primary)] shrink-0" />
              <h1 className="text-base font-semibold truncate">
                Fundraising &amp; Manajemen Donasi
              </h1>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Rekap gabungan lintas semua perangkat WhatsApp
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshAll()}
            title="Segarkan data"
            aria-label="Segarkan data fundraising"
            className="p-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportXlsx()}
            className="px-3 py-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Export XLSX</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingDonation(null);
              setDonationPrefill(null);
              setShowDonationModal(true);
            }}
            className="px-3.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Catat Donasi</span>
          </button>
        </div>
      </header>

      {/* Navigation Tabs + Global Period Filter */}
      <div className="px-6 py-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <nav className="flex items-center gap-1" aria-label="Navigasi modul fundraising">
          {(
            [
              { id: 'dashboard', label: 'Dashboard' },
              { id: 'donations', label: 'Transaksi Donasi' },
              { id: 'donors', label: 'Donatur' },
              { id: 'programs', label: 'Program & Campaign' },
            ] as Array<{ id: FundraisingTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                tab === item.id
                  ? 'bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {(tab === 'dashboard' || tab === 'donations') && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'this_month', label: 'Bulan Ini' },
                { id: '30d', label: '30 Hari' },
                { id: 'this_year', label: 'Tahun Ini' },
                { id: 'all', label: 'Semua' },
              ] as Array<{ id: DatePreset; label: string }>
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePresetChange(p.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer transition ${
                  preset === p.id
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {p.label}
              </button>
            ))}
            <input
              type="date"
              value={dateFrom}
              aria-label="Tanggal mulai"
              onChange={(e) => {
                setPreset('custom');
                setDateFrom(e.target.value);
                setDonationsPage(1);
              }}
              className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2 py-1 text-[11px] outline-none focus:border-[var(--primary)]"
            />
            <span className="text-[11px] text-[var(--text-muted)]">–</span>
            <input
              type="date"
              value={dateTo}
              aria-label="Tanggal akhir"
              onChange={(e) => {
                setPreset('custom');
                setDateTo(e.target.value);
                setDonationsPage(1);
              }}
              className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2 py-1 text-[11px] outline-none focus:border-[var(--primary)]"
            />
          </div>
        )}
      </div>

      {/* Alerts */}
      {error && (
        <div className="mx-6 mt-3 rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="mx-6 mt-3 rounded-md bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* ==================== TAB: DASHBOARD ==================== */}
        {tab === 'dashboard' && (
          <>
            {/* KPI Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Total Donasi Terverifikasi</span>
                  <Wallet className="h-4 w-4 text-[var(--primary)]" />
                </div>
                <div className="text-xl font-bold tabular-nums text-[var(--text-primary)]">
                  {formatRupiah(kpi?.totalAmount ?? 0)}
                </div>
                <div className="text-[11px] flex items-center gap-1">
                  {kpi?.growthPercent !== null && kpi?.growthPercent !== undefined ? (
                    <>
                      {kpi.growthPercent >= 0 ? (
                        <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <TrendingDown className="h-3.5 w-3.5 text-rose-600" />
                      )}
                      <span
                        className={
                          kpi.growthPercent >= 0
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium tabular-nums'
                            : 'text-rose-600 dark:text-rose-400 font-medium tabular-nums'
                        }
                      >
                        {kpi.growthPercent >= 0 ? '+' : ''}
                        {kpi.growthPercent}%
                      </span>
                      <span className="text-[var(--text-muted)]">vs periode sebelumnya</span>
                    </>
                  ) : (
                    <span className="text-[var(--text-muted)]">Semua periode terpilih</span>
                  )}
                </div>
              </div>

              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Transaksi Terverifikasi</span>
                  <Receipt className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                </div>
                <div className="text-xl font-bold tabular-nums text-[var(--text-primary)]">
                  {formatNumber(kpi?.transactionCount ?? 0)}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                  <Clock className="h-3 w-3 text-amber-500" />
                  <span>
                    Pending: <strong className="tabular-nums">{kpi?.pendingCount ?? 0}</strong> (
                    {formatCompactRupiah(kpi?.pendingAmount ?? 0)})
                  </span>
                </div>
              </div>

              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Donatur Aktif (Unik)</span>
                  <Users className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                </div>
                <div className="text-xl font-bold tabular-nums text-[var(--text-primary)]">
                  {formatNumber(kpi?.uniqueDonors ?? 0)}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Terkonsolidasi lintas semua perangkat
                </div>
              </div>

              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Rata-rata Donasi</span>
                  <Target className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                </div>
                <div className="text-xl font-bold tabular-nums text-[var(--text-primary)]">
                  {formatRupiah(kpi?.averageDonation ?? 0)}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Per transaksi terverifikasi
                </div>
              </div>
            </div>

            {/* Chart + Payment Methods */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Tren Penghimpunan Donasi</h2>
                  <select
                    value={selectedProgramFilter}
                    onChange={(e) => setSelectedProgramFilter(e.target.value)}
                    aria-label="Filter program dashboard"
                    className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2 py-1 text-xs outline-none focus:border-[var(--primary)]"
                  >
                    <option value="">Semua Program</option>
                    {programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <DonationTrendChart data={dashboard?.trend ?? []} />
              </div>

              <div className="lg:col-span-4 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-3">
                <h2 className="text-sm font-semibold">Metode Pembayaran</h2>
                <PaymentMethodBreakdown items={dashboard?.byPaymentMethod ?? []} />
              </div>
            </div>

            {/* Programs Progress + Top Donors */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Realisasi per Program &amp; Campaign</h2>
                  <button
                    type="button"
                    onClick={() => setTab('programs')}
                    className="text-xs text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Kelola Program
                  </button>
                </div>
                {(dashboard?.byProgram ?? []).length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                    Belum ada program fundraising.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {(dashboard?.byProgram ?? []).slice(0, 6).map((p) => (
                      <div key={p.programId} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium truncate">
                            {p.name}{' '}
                            <span className="text-[10px] text-[var(--text-muted)]">
                              ({p.category})
                            </span>
                          </span>
                          <span className="tabular-nums font-semibold shrink-0">
                            {formatRupiah(p.collectedAmount)}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all"
                            style={{
                              width: `${p.targetAmount > 0 ? Math.min(100, p.progressPercent) : 100}%`,
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                          <span>
                            {p.donorCount} donatur · {p.txCount} transaksi
                          </span>
                          <span className="tabular-nums">
                            {p.targetAmount > 0
                              ? `${p.progressPercent}% dari ${formatCompactRupiah(p.targetAmount)}`
                              : 'Tanpa target'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Top Donatur</h2>
                  <button
                    type="button"
                    onClick={() => setTab('donors')}
                    className="text-xs text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Lihat Semua Donatur
                  </button>
                </div>
                {(dashboard?.topDonors ?? []).length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                    Belum ada donatur terverifikasi pada periode ini.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-default)]/70">
                    {(dashboard?.topDonors ?? []).slice(0, 6).map((d, idx) => (
                      <div
                        key={d.canonicalPhone}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 h-5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-medium truncate">
                              {formatDonorDisplay(d.donorName, d.donorSapaan)}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] font-mono">
                              {d.canonicalPhone} · {d.txCount}x
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-semibold tabular-nums">
                            {formatRupiah(d.totalAmount)}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {formatShortDate(d.lastDonationDate)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Recent Activity */}
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Transaksi Terbaru</h2>
                <button
                  type="button"
                  onClick={() => setTab('donations')}
                  className="text-xs text-[var(--primary)] hover:underline cursor-pointer"
                >
                  Lihat Semua Transaksi
                </button>
              </div>
              {(dashboard?.recentDonations ?? []).length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                  Belum ada transaksi donasi. Klik &ldquo;Catat Donasi&rdquo; untuk memulai.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] text-left text-[11px] text-[var(--text-muted)]">
                        <th className="py-2 pr-3 font-medium">Tanggal</th>
                        <th className="py-2 pr-3 font-medium">Donatur</th>
                        <th className="py-2 pr-3 font-medium">Program</th>
                        <th className="py-2 pr-3 font-medium">Metode</th>
                        <th className="py-2 pr-3 font-medium text-right">Nominal</th>
                        <th className="py-2 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]/60">
                      {(dashboard?.recentDonations ?? []).map((d) => (
                        <tr key={d.id} className="hover:bg-[var(--bg-hover)]/50">
                          <td className="py-2 pr-3 whitespace-nowrap text-[var(--text-secondary)]">
                            {formatShortDate(d.donationDate)}
                          </td>
                          <td className="py-2 pr-3 font-medium">
                            {formatDonorDisplay(d.donorName, d.donorSapaan)}
                          </td>
                          <td className="py-2 pr-3 text-[var(--text-secondary)]">
                            {d.programName ?? 'Donasi Umum'}
                          </td>
                          <td className="py-2 pr-3 text-[var(--text-secondary)]">
                            {d.paymentMethod}
                          </td>
                          <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                            {formatRupiah(d.amount)}
                          </td>
                          <td className="py-2 text-right">
                            <StatusBadge status={d.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* ==================== TAB: TRANSAKSI DONASI ==================== */}
        {tab === 'donations' && (
          <div className="space-y-4">
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-3.5 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={txSearch}
                  onChange={(e) => {
                    setTxSearch(e.target.value);
                    setDonationsPage(1);
                  }}
                  placeholder="Cari nama donatur, nomor, kuitansi, catatan..."
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>
              <select
                value={selectedProgramFilter}
                onChange={(e) => {
                  setSelectedProgramFilter(e.target.value);
                  setDonationsPage(1);
                }}
                aria-label="Filter program transaksi"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="">Semua Program</option>
                <option value="general">Donasi Umum</option>
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                value={txStatusFilter}
                onChange={(e) => {
                  setTxStatusFilter(e.target.value);
                  setDonationsPage(1);
                }}
                aria-label="Filter status transaksi"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="">Semua Status</option>
                <option value="VERIFIED">Terverifikasi</option>
                <option value="PENDING">Pending</option>
                <option value="CANCELLED">Dibatalkan</option>
              </select>
              <select
                value={txMethodFilter}
                onChange={(e) => {
                  setTxMethodFilter(e.target.value);
                  setDonationsPage(1);
                }}
                aria-label="Filter metode transaksi"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="">Semua Metode</option>
                <option value="TRANSFER">Transfer Bank</option>
                <option value="QRIS">QRIS</option>
                <option value="CASH">Tunai</option>
                <option value="EWALLET">E-Wallet</option>
                <option value="LAINNYA">Lainnya</option>
              </select>
            </div>

            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Menampilkan <strong className="tabular-nums">{donations.length}</strong> dari{' '}
                  <strong className="tabular-nums">{donationsTotalCount}</strong> transaksi
                </span>
                <span className="font-semibold tabular-nums text-[var(--primary)]">
                  Total Terverifikasi (filter): {formatRupiah(donationsFilteredAmount)}
                </span>
              </div>

              {donations.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Tidak ada transaksi donasi yang cocok dengan filter ini.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-left text-[11px] text-[var(--text-muted)]">
                        <th className="py-2.5 px-3 font-medium">Tanggal</th>
                        <th className="py-2.5 px-3 font-medium">Donatur</th>
                        <th className="py-2.5 px-3 font-medium">Program</th>
                        <th className="py-2.5 px-3 font-medium">Metode</th>
                        <th className="py-2.5 px-3 font-medium text-right">Nominal</th>
                        <th className="py-2.5 px-3 font-medium">Status</th>
                        <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]/60">
                      {donations.map((d) => (
                        <tr key={d.id} className="hover:bg-[var(--bg-hover)]/50">
                          <td className="py-2.5 px-3 whitespace-nowrap text-[var(--text-secondary)]">
                            <div>{formatShortDate(d.donationDate)}</div>
                            {d.receiptNo && (
                              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                                #{d.receiptNo}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium">
                              {formatDonorDisplay(d.donorName, d.donorSapaan)}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)]">
                              {d.canonicalPhone}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                            <div>{d.programName ?? 'Donasi Umum'}</div>
                            {d.notes && (
                              <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[200px]">
                                {d.notes}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                            {d.paymentMethod}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                            {formatRupiah(d.amount)}
                          </td>
                          <td className="py-2.5 px-3">
                            <StatusBadge status={d.status} />
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {d.status === 'PENDING' && (
                                <button
                                  type="button"
                                  onClick={() => void handleVerifyDonation(d)}
                                  title="Verifikasi donasi"
                                  aria-label={`Verifikasi donasi ${d.donorName}`}
                                  className="p-1.5 rounded hover:bg-emerald-500/15 text-emerald-600 cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenChatWithPhone(
                                    d.canonicalPhone,
                                    formatDonorDisplay(d.donorName, d.donorSapaan)
                                  )
                                }
                                title="Buka Chat WA"
                                aria-label={`Chat WA ${d.donorName}`}
                                className="p-1.5 rounded hover:bg-[var(--primary-soft)] text-[var(--primary)] cursor-pointer"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDonation(d);
                                  setDonationPrefill(null);
                                  setShowDonationModal(true);
                                }}
                                title="Edit transaksi"
                                aria-label={`Edit transaksi ${d.donorName}`}
                                className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteDonation(d)}
                                title="Hapus transaksi"
                                aria-label={`Hapus transaksi ${d.donorName}`}
                                className="p-1.5 rounded hover:bg-rose-500/15 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {donationsTotalPages > 1 && (
                <div className="px-4 py-2.5 border-t border-[var(--border-default)] flex items-center justify-between text-xs">
                  <span className="text-[var(--text-muted)] tabular-nums">
                    Halaman {donationsPage} dari {donationsTotalPages}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={donationsPage <= 1}
                      onClick={() => setDonationsPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded border border-[var(--border-default)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={donationsPage >= donationsTotalPages}
                      onClick={() =>
                        setDonationsPage((p) => Math.min(donationsTotalPages, p + 1))
                      }
                      className="p-1.5 rounded border border-[var(--border-default)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB: DONATUR ==================== */}
        {tab === 'donors' && (
          <div className="space-y-4">
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-3.5 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={donorSearch}
                  onChange={(e) => setDonorSearch(e.target.value)}
                  placeholder="Cari nama atau nomor donatur..."
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>
              <select
                value={donorRetention}
                onChange={(e) => setDonorRetention(e.target.value)}
                aria-label="Filter retensi donatur"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="ALL">Semua Retensi</option>
                <option value="RUTIN">Donatur Rutin (≥2x)</option>
                <option value="BARU">Donatur Baru</option>
                <option value="PASIF">Pasif (&gt;90 hari)</option>
              </select>
            </div>

            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] overflow-hidden">
              {donors.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Belum ada data donatur terverifikasi.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-left text-[11px] text-[var(--text-muted)]">
                        <th className="py-2.5 px-3 font-medium">Donatur</th>
                        <th className="py-2.5 px-3 font-medium">Retensi</th>
                        <th className="py-2.5 px-3 font-medium text-right">Frekuensi</th>
                        <th className="py-2.5 px-3 font-medium text-right">Total Donasi</th>
                        <th className="py-2.5 px-3 font-medium">Donasi Terakhir</th>
                        <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]/60">
                      {donors.map((d) => (
                        <tr key={d.canonicalPhone} className="hover:bg-[var(--bg-hover)]/50">
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={() => void openDonorDetail(d.canonicalPhone)}
                              className="text-left hover:underline cursor-pointer"
                            >
                              <div className="font-semibold text-[var(--text-primary)]">
                                {formatDonorDisplay(d.donorName, d.donorSapaan)}
                              </div>
                              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                                {d.canonicalPhone}
                              </div>
                            </button>
                          </td>
                          <td className="py-2.5 px-3">
                            <RetentionBadge status={d.retentionStatus} />
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{d.txCount}x</td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                            {formatRupiah(d.totalAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                            {formatShortDate(d.lastDonationDate)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDonation(null);
                                  setDonationPrefill({
                                    name: d.donorName,
                                    sapaan: d.donorSapaan,
                                    phone: d.canonicalPhone,
                                  });
                                  setShowDonationModal(true);
                                }}
                                className="px-2 py-1 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[11px] font-medium cursor-pointer"
                              >
                                + Donasi
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenChatWithPhone(
                                    d.canonicalPhone,
                                    formatDonorDisplay(d.donorName, d.donorSapaan)
                                  )
                                }
                                className="px-2 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <MessageSquare className="h-3 w-3" />
                                Chat
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB: PROGRAM & CAMPAIGN ==================== */}
        {tab === 'programs' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">Daftar Program &amp; Campaign</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Kelola target dana dan pantau realisasi tiap program lembaga
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingProgram(null);
                  setShowProgramModal(true);
                }}
                className="px-3.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Program</span>
              </button>
            </div>

            {programs.length === 0 ? (
              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] py-12 text-center text-xs text-[var(--text-muted)]">
                Belum ada program fundraising. Klik &ldquo;Tambah Program&rdquo; untuk membuat program pertama.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {programs.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="inline-block px-2 py-0.5 rounded bg-[var(--primary-soft)] text-[var(--primary)] text-[10px] font-semibold mb-1">
                            {p.category}
                          </span>
                          <h3 className="text-sm font-semibold truncate">{p.name}</h3>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                            p.status === 'ACTIVE'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                              : p.status === 'COMPLETED'
                                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                                : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                          }`}
                        >
                          {p.status === 'ACTIVE'
                            ? 'Aktif'
                            : p.status === 'COMPLETED'
                              ? 'Selesai'
                              : 'Arsip'}
                        </span>
                      </div>
                      {p.description && (
                        <p className="text-xs text-[var(--text-muted)] line-clamp-2">
                          {p.description}
                        </p>
                      )}
                      <div className="space-y-1 pt-1">
                        <div className="flex items-baseline justify-between text-xs">
                          <span className="font-bold tabular-nums text-[var(--text-primary)]">
                            {formatRupiah(p.collectedAmount)}
                          </span>
                          <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                            {p.targetAmount > 0
                              ? `${p.progressPercent}% dari ${formatCompactRupiah(p.targetAmount)}`
                              : 'Tanpa target'}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{
                              width: `${p.targetAmount > 0 ? Math.min(100, p.progressPercent) : 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[var(--border-default)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>
                        {p.donorCount} donatur · {p.txCount} transaksi
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingProgram(p);
                            setShowProgramModal(true);
                          }}
                          title={`Edit program ${p.name}`}
                          aria-label={`Edit program ${p.name}`}
                          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteProgram(p)}
                          title={`Hapus program ${p.name}`}
                          aria-label={`Hapus program ${p.name}`}
                          className="p-1.5 rounded hover:bg-rose-500/15 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Donor History Drawer/Modal */}
      {selectedDonorDetail && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[85vh]">
            <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">
                  Riwayat Donasi:{' '}
                  {formatDonorDisplay(
                    selectedDonorDetail.donor.donorName,
                    selectedDonorDetail.donor.donorSapaan
                  )}
                </h3>
                <p className="text-[11px] font-mono text-[var(--text-muted)]">
                  {selectedDonorDetail.donor.canonicalPhone} · Total Terverifikasi:{' '}
                  <strong className="text-[var(--primary)]">
                    {formatRupiah(selectedDonorDetail.donor.totalAmount)}
                  </strong>{' '}
                  ({selectedDonorDetail.donor.txCount}x)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDonorDetail(null)}
                className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto divide-y divide-[var(--border-default)]/70">
              {selectedDonorDetail.donations.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium">{d.programName ?? 'Donasi Umum'}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {formatShortDate(d.donationDate)} · {d.paymentMethod}
                      {d.notes ? ` · ${d.notes}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="font-semibold tabular-nums">{formatRupiah(d.amount)}</div>
                    <StatusBadge status={d.status} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showDonationModal && (
        <DonationFormModal
          programs={programs}
          editing={editingDonation}
          prefill={donationPrefill}
          sourceDeviceId={activeDeviceId}
          onClose={() => {
            setShowDonationModal(false);
            setEditingDonation(null);
            setDonationPrefill(null);
          }}
          onSaved={() => {
            setNotice(
              editingDonation
                ? 'Transaksi donasi berhasil diperbarui.'
                : 'Transaksi donasi berhasil dicatat.'
            );
            void refreshAll();
          }}
        />
      )}

      {showProgramModal && (
        <ProgramFormModal
          editing={editingProgram}
          onClose={() => {
            setShowProgramModal(false);
            setEditingProgram(null);
          }}
          onSaved={() => {
            setNotice(
              editingProgram
                ? 'Program fundraising diperbarui.'
                : 'Program fundraising berhasil dibuat.'
            );
            void refreshAll();
          }}
        />
      )}
    </div>
  );
}
