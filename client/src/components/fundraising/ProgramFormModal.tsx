import { useState, type FormEvent } from 'react';
import { X, Loader2, Target } from 'lucide-react';
import { api } from '../../lib/api';
import type {
  FundraisingCategory,
  FundraisingProgramItem,
  FundraisingProgramStatus,
} from '../../types/wa';

const CATEGORIES: FundraisingCategory[] = [
  'Zakat',
  'Infaq',
  'Sedekah',
  'Wakaf',
  'Kemanusiaan',
  'Operasional',
  'Lainnya',
];

interface ProgramFormModalProps {
  editing?: FundraisingProgramItem | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ProgramFormModal({ editing, onClose, onSaved }: ProgramFormModalProps) {
  const [name, setName] = useState(editing?.name ?? '');
  const [category, setCategory] = useState<FundraisingCategory>(
    (editing?.category as FundraisingCategory) || 'Infaq'
  );
  const [targetAmount, setTargetAmount] = useState(
    editing ? String(editing.targetAmount) : ''
  );
  const [startDate, setStartDate] = useState(editing?.startDate?.slice(0, 10) ?? '');
  const [endDate, setEndDate] = useState(editing?.endDate?.slice(0, 10) ?? '');
  const [status, setStatus] = useState<FundraisingProgramStatus>(
    (editing?.status as FundraisingProgramStatus) || 'ACTIVE'
  );
  const [description, setDescription] = useState(editing?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!name.trim()) {
      setError('Nama program wajib diisi.');
      return;
    }
    const target = Number(targetAmount.replace(/[^\d]/g, '') || '0');
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        category,
        targetAmount: Number.isFinite(target) && target >= 0 ? target : 0,
        startDate: startDate ? `${startDate}T00:00:00.000Z` : null,
        endDate: endDate ? `${endDate}T23:59:59.000Z` : null,
        status,
        description: description.trim() || null,
      };
      if (editing) {
        await api.updateFundraisingProgram(editing.id, payload);
      } else {
        await api.createFundraisingProgram(payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan program');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">
              {editing ? 'Edit Program / Campaign' : 'Buat Program / Campaign Baru'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form program"
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-3.5">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Nama Program / Campaign *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="misal Wakaf Renovasi Masjid, Zakat Fitrah 1448H"
              className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Kategori
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FundraisingCategory)}
                aria-label="Kategori program"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as FundraisingProgramStatus)}
                aria-label="Status program"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              >
                <option value="ACTIVE">Aktif</option>
                <option value="COMPLETED">Selesai</option>
                <option value="ARCHIVED">Arsip</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Target Dana (IDR, 0 jika tanpa target)
            </label>
            <input
              type="number"
              min={0}
              step={1}
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              placeholder="Contoh: 100000000"
              className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Tanggal Mulai (opsional)
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Tanggal Selesai (opsional)
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Deskripsi Singkat
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Tujuan & rincian program (opsional)"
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
              <span>{editing ? 'Simpan Program' : 'Buat Program'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
