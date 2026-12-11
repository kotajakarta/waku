import { useEffect, useState, type FormEvent } from 'react';
import { X, Loader2, Search, HeartHandshake } from 'lucide-react';
import { api } from '../../lib/api';
import type {
  ContactSapaan,
  DonationPaymentMethod,
  DonationRecordItem,
  DonationStatus,
  FundraisingContactLookupItem,
  FundraisingProgramItem,
} from '../../types/wa';

const AMOUNT_PRESETS = [50_000, 100_000, 250_000, 500_000, 1_000_000];

interface DonationFormModalProps {
  programs: FundraisingProgramItem[];
  editing?: DonationRecordItem | null;
  prefill?: { name: string; sapaan?: ContactSapaan | null; phone: string } | null;
  sourceDeviceId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}

export function DonationFormModal({
  programs,
  editing,
  prefill,
  sourceDeviceId,
  onClose,
  onSaved,
}: DonationFormModalProps) {
  const [phone, setPhone] = useState(editing?.canonicalPhone ?? prefill?.phone ?? '');
  const [donorName, setDonorName] = useState(editing?.donorName ?? prefill?.name ?? '');
  const [donorSapaan, setDonorSapaan] = useState<'' | ContactSapaan>(
    editing?.donorSapaan ?? prefill?.sapaan ?? ''
  );
  const [programId, setProgramId] = useState(editing?.programId ?? '');
  const [amountStr, setAmountStr] = useState(editing ? String(editing.amount) : '');
  const [donationDate, setDonationDate] = useState(
    editing
      ? editing.donationDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10)
  );
  const [paymentMethod, setPaymentMethod] = useState<DonationPaymentMethod>(
    (editing?.paymentMethod as DonationPaymentMethod) || 'TRANSFER'
  );
  const [status, setStatus] = useState<DonationStatus>(
    (editing?.status as DonationStatus) || 'VERIFIED'
  );
  const [receiptNo, setReceiptNo] = useState(editing?.receiptNo ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResults, setLookupResults] = useState<FundraisingContactLookupItem[]>([]);
  const [showLookup, setShowLookup] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!showLookup) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.lookupFundraisingContacts(lookupQuery);
        if (!cancelled) setLookupResults(res.contacts);
      } catch {
        if (!cancelled) setLookupResults([]);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [lookupQuery, showLookup]);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    const numericAmount = Number(amountStr.replace(/[^\d]/g, ''));
    if (!donorName.trim() || phone.replace(/[^\d]/g, '').length < 8) {
      setError('Nama donatur dan nomor WA valid (minimal 8 digit) wajib diisi.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Nominal donasi harus lebih dari 0.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      if (editing) {
        await api.updateDonation(editing.id, {
          programId: programId || null,
          phone: phone.trim(),
          donorName: donorName.trim(),
          donorSapaan: donorSapaan || null,
          amount: numericAmount,
          donationDate: `${donationDate}T12:00:00.000Z`,
          paymentMethod,
          status,
          receiptNo: receiptNo.trim() || null,
          notes: notes.trim() || null,
        });
      } else {
        await api.createDonation({
          programId: programId || null,
          phone: phone.trim(),
          donorName: donorName.trim(),
          donorSapaan: donorSapaan || null,
          sourceDeviceId: sourceDeviceId ?? null,
          amount: numericAmount,
          donationDate: `${donationDate}T12:00:00.000Z`,
          paymentMethod,
          status,
          receiptNo: receiptNo.trim() || null,
          notes: notes.trim() || null,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan transaksi donasi');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <HeartHandshake className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">
              {editing ? 'Edit Transaksi Donasi' : 'Catat Transaksi Donasi'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form donasi"
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}

          {/* Cross-device contact quick lookup */}
          {!editing && (
            <div className="rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Pilih dari Kontak Tersimpan (Semua Perangkat)
                </span>
                <button
                  type="button"
                  onClick={() => setShowLookup((v) => !v)}
                  className="text-[11px] font-medium text-[var(--primary)] hover:underline cursor-pointer"
                >
                  {showLookup ? 'Tutup' : 'Cari Kontak'}
                </button>
              </div>
              {showLookup && (
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={lookupQuery}
                      onChange={(e) => setLookupQuery(e.target.value)}
                      placeholder="Ketik nama, nama_bc, atau nomor..."
                      className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-8 pr-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-[var(--border-default)]/60 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)]">
                    {lookupResults.length === 0 ? (
                      <div className="p-2.5 text-[11px] text-[var(--text-muted)] text-center">
                        Kontak tidak ditemukan.
                      </div>
                    ) : (
                      lookupResults.map((c) => (
                        <button
                          key={c.canonicalPhone}
                          type="button"
                          onClick={() => {
                            setPhone(c.canonicalPhone);
                            setDonorName(c.namaBc?.trim() || c.name);
                            setDonorSapaan(c.sapaan ?? '');
                            setShowLookup(false);
                          }}
                          className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate font-medium">
                            {c.sapaan ? `${c.sapaan} ` : ''}
                            {c.namaBc?.trim() || c.name}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                            {c.canonicalPhone}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Donor identity */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Sapaan
              </label>
              <select
                value={donorSapaan}
                onChange={(e) => setDonorSapaan(e.target.value as '' | ContactSapaan)}
                aria-label="Sapaan donatur"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="">Tanpa</option>
                <option value="Bapak">Bapak</option>
                <option value="Ibu">Ibu</option>
              </select>
            </div>
            <div className="sm:col-span-5">
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Nama Donatur *
              </label>
              <input
                type="text"
                required
                value={donorName}
                onChange={(e) => setDonorName(e.target.value)}
                placeholder="misal Budi Santoso"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Nomor WA *
              </label>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="62812..."
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
              />
            </div>
          </div>

          {/* Amount + presets */}
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Nominal Donasi (IDR) *
            </label>
            <input
              type="number"
              required
              min={1}
              step={1}
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="Contoh: 500000"
              className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-sm font-semibold tabular-nums outline-none focus:border-[var(--primary)]"
            />
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {AMOUNT_PRESETS.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setAmountStr(String(val))}
                  className="px-2 py-0.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[11px] tabular-nums text-[var(--text-secondary)] cursor-pointer"
                >
                  +Rp {(val / 1000).toLocaleString('id-ID')}rb
                </button>
              ))}
            </div>
          </div>

          {/* Program & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Program / Campaign
              </label>
              <select
                value={programId}
                onChange={(e) => setProgramId(e.target.value)}
                aria-label="Program donasi"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="">Donasi Umum (Tanpa Program)</option>
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.category}] {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Tanggal Donasi *
              </label>
              <input
                type="date"
                required
                value={donationDate}
                onChange={(e) => setDonationDate(e.target.value)}
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>
          </div>

          {/* Method, Status, Receipt */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Metode Bayar
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as DonationPaymentMethod)}
                aria-label="Metode pembayaran"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="TRANSFER">Transfer Bank</option>
                <option value="QRIS">QRIS</option>
                <option value="CASH">Tunai</option>
                <option value="EWALLET">E-Wallet</option>
                <option value="LAINNYA">Lainnya</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as DonationStatus)}
                aria-label="Status donasi"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="VERIFIED">Terverifikasi</option>
                <option value="PENDING">Pending</option>
                <option value="CANCELLED">Dibatalkan</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                No. Kuitansi / Ref
              </label>
              <input
                type="text"
                value={receiptNo}
                onChange={(e) => setReceiptNo(e.target.value)}
                placeholder="Opsional"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Catatan / Doa Donatur
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan tambahan (opsional)"
              className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-default)]">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3.5 py-1.5 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs font-medium cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{editing ? 'Simpan Perubahan' : 'Simpan Donasi'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
