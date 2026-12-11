import { useEffect, useState, type FormEvent } from 'react';
import {
  X,
  Megaphone,
  ShieldAlert,
  Play,
  Pause,
  Square,
  Sparkles,
  Loader2,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Ban,
  Trash2,
  Plus,
  SkipForward,
  Pencil,
  Check,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  BroadcastBlacklistRecord,
  BroadcastCampaignRecord,
  ChatTemplateRecord,
  ContactLabelItem,
} from '../types/wa';

interface BroadcastModalProps {
  deviceId: string;
  canSend: boolean;
  onClose: () => void;
}

export function BroadcastModal({ deviceId, canSend, onClose }: BroadcastModalProps) {
  const [tab, setTab] = useState<'create' | 'history' | 'blacklist'>('create');
  const [labels, setLabels] = useState<ContactLabelItem[]>([]);
  const [templates, setTemplates] = useState<ChatTemplateRecord[]>([]);
  const [campaigns, setCampaigns] = useState<BroadcastCampaignRecord[]>([]);
  const [blacklist, setBlacklist] = useState<BroadcastBlacklistRecord[]>([]);
  const [activeDetail, setActiveDetail] = useState<BroadcastCampaignRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create form
  const [name, setName] = useState('');
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [manualText, setManualText] = useState('');
  const [message, setMessage] = useState('');

  // Basic & Advanced Anti-Ban Settings
  const [minDelaySec, setMinDelaySec] = useState(15);
  const [maxDelaySec, setMaxDelaySec] = useState(40);
  const [batchSize, setBatchSize] = useState(10);
  const [batchSizeMax, setBatchSizeMax] = useState(15);
  const [batchPauseSec, setBatchPauseSec] = useState(300);
  const [batchPauseMaxSec, setBatchPauseMaxSec] = useState(600);
  const [useInvisibleChars, setUseInvisibleChars] = useState(true);
  const [useSpintax, setUseSpintax] = useState(true);
  const [appendUniqueSuffix, setAppendUniqueSuffix] = useState(false);
  const [appendOptOutFooter, setAppendOptOutFooter] = useState(true);

  const [validateNumber, setValidateNumber] = useState(true);
  const [simulateTyping, setSimulateTyping] = useState(true);
  const [shuffleRecipients, setShuffleRecipients] = useState(true);
  const [dailyLimit, setDailyLimit] = useState(40);
  const [cooldownHours, setCooldownHours] = useState(24);
  const [enforceQuietHours, setEnforceQuietHours] = useState(true);
  const [activeStartHour, setActiveStartHour] = useState(8);
  const [activeEndHour, setActiveEndHour] = useState(20);

  // Blacklist form
  const [blPhone, setBlPhone] = useState('');
  const [blReason, setBlReason] = useState('');
  const [addingBl, setAddingBl] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  // Edit campaign message before resume
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [editCampaignMessage, setEditCampaignMessage] = useState('');
  const [editCampaignOptOut, setEditCampaignOptOut] = useState(true);
  const [savingCampaignEdit, setSavingCampaignEdit] = useState(false);

  async function loadAll(): Promise<void> {
    setLoading(true);
    try {
      const [lRes, tRes, bRes, blRes] = await Promise.all([
        api.listLabels(deviceId),
        api.listTemplates(deviceId),
        api.listBroadcasts(deviceId),
        api.listBroadcastBlacklist(deviceId),
      ]);
      setLabels(lRes.labels);
      setTemplates(tRes.templates);
      setCampaigns(bRes.campaigns);
      setBlacklist(blRes.blacklist);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data broadcast');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  useEffect(() => {
    if (tab !== 'history') return;
    const timer = window.setInterval(() => {
      void api
        .listBroadcasts(deviceId)
        .then((r) => setCampaigns(r.campaigns))
        .catch(() => undefined);
      if (activeDetail) {
        void api
          .getBroadcastDetail(deviceId, activeDetail.id)
          .then((r) => setActiveDetail(r.campaign))
          .catch(() => undefined);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [tab, deviceId, activeDetail]);

  function parseManualRecipients(): Array<{ jid: string; name: string }> {
    return manualText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [rawPhone, ...nameParts] = line.split(/[,\t;]/);
        const digits = (rawPhone ?? '').replace(/[^\d]/g, '');
        return {
          jid: digits ? `${digits}@s.whatsapp.net` : '',
          name: nameParts.join(' ').trim(),
        };
      })
      .filter((r) => r.jid.length > 0);
  }

  async function handleAiSpintax(): Promise<void> {
    if (!message.trim()) return;
    setAiLoading(true);
    setError('');
    try {
      const res = await api.generateAi({
        prompt: message,
        mode: 'spintax',
      });
      setMessage(res.output);
      setUseSpintax(true);
      setNotice(`Variasi spintax dibuat oleh ${res.provider}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat variasi AI');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleStartBroadcast(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!canSend) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const res = await api.createBroadcast(deviceId, {
        name: name.trim(),
        message: message.trim(),
        labelIds: selectedLabelIds,
        manualRecipients: parseManualRecipients(),
        minDelaySec,
        maxDelaySec: Math.max(minDelaySec, maxDelaySec),
        batchSize,
        batchSizeMax: Math.max(batchSize, batchSizeMax),
        batchPauseSec,
        batchPauseMaxSec: Math.max(batchPauseSec, batchPauseMaxSec),
        useInvisibleChars,
        useSpintax,
        appendUniqueSuffix,
        appendOptOutFooter,
        validateNumber,
        simulateTyping,
        dailyLimit,
        enforceQuietHours,
        activeStartHour,
        activeEndHour,
        cooldownHours,
        shuffleRecipients,
      });
      setName('');
      setMessage('');
      setSelectedLabelIds([]);
      setManualText('');
      setNotice(`Broadcast "${res.campaign.name}" dimulai (${res.campaign.totalCount} penerima).`);
      await loadAll();
      setTab('history');
      const detail = await api.getBroadcastDetail(deviceId, res.campaign.id);
      setActiveDetail(detail.campaign);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulai broadcast');
    } finally {
      setSubmitting(false);
    }
  }

  function startEditCampaign(c: BroadcastCampaignRecord): void {
    setEditingCampaignId(c.id);
    setEditCampaignMessage(c.message);
    setEditCampaignOptOut(c.appendOptOutFooter !== false);
    setError('');
    setNotice('');
  }

  function cancelEditCampaign(): void {
    setEditingCampaignId(null);
    setEditCampaignMessage('');
  }

  async function handleSaveCampaignEdit(
    c: BroadcastCampaignRecord,
    andResume: boolean
  ): Promise<void> {
    const trimmed = editCampaignMessage.trim();
    if (!trimmed) {
      setError('Isi pesan broadcast tidak boleh kosong.');
      return;
    }
    setSavingCampaignEdit(true);
    setError('');
    setNotice('');
    try {
      await api.updateBroadcast(deviceId, c.id, {
        message: trimmed,
        appendOptOutFooter: editCampaignOptOut,
      });
      cancelEditCampaign();
      if (andResume) {
        const res = await api.controlBroadcast(deviceId, c.id, 'resume');
        setNotice(
          `Pesan diperbarui & melanjutkan sisa ${res.pendingCount ?? ''} penerima yang belum terkirim.`
        );
      } else {
        setNotice('Isi pesan broadcast berhasil diperbarui. Siap dilanjutkan kapan saja.');
      }
      await loadAll();
      if (activeDetail?.id === c.id) {
        const detail = await api.getBroadcastDetail(deviceId, c.id);
        setActiveDetail(detail.campaign);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui isi pesan broadcast');
    } finally {
      setSavingCampaignEdit(false);
    }
  }

  async function handleControl(
    campaignId: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry-failed'
  ): Promise<void> {
    setError('');
    setNotice('');
    try {
      const res = await api.controlBroadcast(deviceId, campaignId, action);
      if (action === 'pause') {
        setNotice('Broadcast dijeda. Penerima yang sudah terkirim tidak akan dikirim ulang saat dilanjutkan.');
      } else if (action === 'cancel') {
        setNotice('Broadcast dihentikan. Anda tetap dapat melanjutkan sisa penerima yang belum terkirim kapan saja.');
      } else if (action === 'resume') {
        setNotice(`Melanjutkan sisa ${res.pendingCount ?? ''} penerima yang belum terkirim.`);
      } else if (action === 'retry-failed') {
        setNotice(`Mengirim ulang ${res.retriedCount ?? ''} penerima yang gagal (penerima terkirim tidak diulang).`);
      }
      await loadAll();
      if (activeDetail?.id === campaignId) {
        const detail = await api.getBroadcastDetail(deviceId, campaignId);
        setActiveDetail(detail.campaign);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status broadcast');
    }
  }

  async function handleAddBlacklist(e: FormEvent): Promise<void> {
    e.preventDefault();
    const cleaned = blPhone.replace(/[^\d]/g, '');
    if (cleaned.length < 8) {
      setError('Masukkan nomor WhatsApp valid (min 8 digit).');
      return;
    }
    setAddingBl(true);
    setError('');
    try {
      await api.addBroadcastBlacklist(deviceId, {
        jid: `${cleaned}@s.whatsapp.net`,
        reason: blReason.trim() || 'Opt-out / Tidak ingin menerima broadcast',
      });
      setBlPhone('');
      setBlReason('');
      setNotice('Nomor ditambahkan ke daftar Blacklist Broadcast.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah blacklist');
    } finally {
      setAddingBl(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="text-sm font-semibold">Broadcast Massal & Anti-Banned Enterprise</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-[var(--border-default)] flex gap-4">
          <button
            type="button"
            onClick={() => setTab('create')}
            className={`pb-2.5 text-xs font-medium border-b-2 transition cursor-pointer ${
              tab === 'create'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)]'
            }`}
          >
            Buat Broadcast Baru
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`pb-2.5 text-xs font-medium border-b-2 transition cursor-pointer ${
              tab === 'history'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)]'
            }`}
          >
            Monitor & Riwayat ({campaigns.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('blacklist')}
            className={`pb-2.5 text-xs font-medium border-b-2 transition cursor-pointer inline-flex items-center gap-1.5 ${
              tab === 'blacklist'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)]'
            }`}
          >
            <Ban className="h-3.5 w-3.5" />
            <span>Blacklist / Opt-Out ({blacklist.length})</span>
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-md bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400">
              {notice}
            </div>
          )}

          {tab === 'create' ? (
            <form onSubmit={handleStartBroadcast} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Nama Kampanye
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="misal Info Kegiatan Donatur Bulan Ini"
                    className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Ambil dari Template Chat (opsional)
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const found = templates.find((t) => t.id === e.target.value);
                      if (found) setMessage(found.content);
                    }}
                    className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                  >
                    <option value="">-- Pilih template --</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        [{t.category}] {t.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Target Recipients */}
              <div className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3.5 space-y-3">
                <div className="text-xs font-semibold">Target Penerima</div>

                <div>
                  <div className="text-[11px] text-[var(--text-muted)] mb-1.5">
                    Pilih berdasarkan Label Kontak:
                  </div>
                  {labels.length === 0 ? (
                    <div className="text-xs text-[var(--text-muted)]">
                      Belum ada label. Buat label di menu Kontak &amp; Label.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {labels.map((l) => {
                        const active = selectedLabelIds.includes(l.id);
                        return (
                          <button
                            key={l.id}
                            type="button"
                            onClick={() =>
                              setSelectedLabelIds((prev) =>
                                active ? prev.filter((id) => id !== l.id) : [...prev, l.id]
                              )
                            }
                            className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                              active
                                ? 'text-white border-transparent'
                                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)]'
                            }`}
                            style={active ? { backgroundColor: l.color } : undefined}
                          >
                            {l.name} ({l.contactCount ?? 0})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Tambahan nomor manual (satu per baris, format: <code>628123456789,Nama</code>):
                  </label>
                  <textarea
                    rows={3}
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                    placeholder={'628123456789,Pak Ahmad\n628987654321,Bu Siti'}
                    className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs font-mono outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>

              {/* Message Body */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Isi Pesan Broadcast
                  </label>
                  <button
                    type="button"
                    disabled={aiLoading || !message.trim()}
                    onClick={() => void handleAiSpintax()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)] text-[11px] font-medium hover:bg-[var(--primary)] hover:text-white transition cursor-pointer disabled:opacity-50"
                  >
                    {aiLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>Buat Variasi Spintax AI</span>
                  </button>
                </div>
                <textarea
                  rows={4}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="{Assalamualaikum|Halo|Selamat pagi} {{nama}}, kami menginformasikan..."
                  className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                />
                <div className="mt-1.5 space-y-1.5 text-[11px] text-[var(--text-muted)]">
                  <div>
                    Variabel <span className="font-mono text-[var(--text-secondary)]">{'{{nama}}'}</span>{' '}
                    otomatis memakai <span className="font-medium text-[var(--text-secondary)]">Sapaan (Bapak/Ibu) + Nama Broadcast (nama_bc)</span> jika diisi (teks <span className="font-mono">Bapak/Ibu</span> otomatis disesuaikan agar tidak dobel), lalu fallback ke nama kontak.
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={appendOptOutFooter}
                      onChange={(e) => setAppendOptOutFooter(e.target.checked)}
                    />
                    <span>
                      Tambahkan teks opt-out di akhir pesan:{' '}
                      <span className="italic text-[var(--text-secondary)]">
                        &quot;Abaikan atau &apos;Berhenti&apos; menerima pesan seperti ini.&quot;
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {/* Anti-Ban Settings (Complete Enterprise Suite) */}
              <div className="rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] p-4 space-y-3.5">
                <div className="text-xs font-semibold text-[var(--accent)] flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4" />
                  <span>Pengaturan Anti-Banned Lanjutan</span>
                </div>

                {/* Row 1: Delay & Batch (Random Range) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Jeda Min – Max (detik)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={120}
                        aria-label="Jeda Min (detik)"
                        value={minDelaySec}
                        onChange={(e) => setMinDelaySec(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                      />
                      <span className="text-xs text-[var(--text-muted)]">–</span>
                      <input
                        type="number"
                        min={1}
                        max={300}
                        aria-label="Jeda Max (detik)"
                        value={maxDelaySec}
                        onChange={(e) => setMaxDelaySec(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Istirahat tiap (pesan, acak)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={200}
                        aria-label="Istirahat tiap min (pesan)"
                        value={batchSize}
                        onChange={(e) => setBatchSize(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                      />
                      <span className="text-xs text-[var(--text-muted)]">–</span>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        aria-label="Istirahat tiap max (pesan)"
                        value={batchSizeMax}
                        onChange={(e) => setBatchSizeMax(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Durasi Istirahat (detik, acak)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={5}
                        max={3600}
                        aria-label="Durasi Istirahat min (detik)"
                        value={batchPauseSec}
                        onChange={(e) => setBatchPauseSec(Math.max(5, Number(e.target.value) || 5))}
                        className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                      />
                      <span className="text-xs text-[var(--text-muted)]">–</span>
                      <input
                        type="number"
                        min={5}
                        max={3600}
                        aria-label="Durasi Istirahat max (detik)"
                        value={batchPauseMaxSec}
                        onChange={(e) => setBatchPauseMaxSec(Math.max(5, Number(e.target.value) || 5))}
                        className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Row 2: Daily Cap, Cooldown, Quiet Hours */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 border-t border-[var(--accent-border)]/60">
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Kuota Maks / Hari (0=bebas)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={dailyLimit}
                      onChange={(e) => setDailyLimit(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                    <div className="flex flex-wrap gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() => setDailyLimit(40)}
                        className={`px-1.5 py-0.5 rounded text-[10px] border transition cursor-pointer ${
                          dailyLimit >= 30 && dailyLimit <= 50
                            ? 'bg-[var(--primary)] text-white border-transparent'
                            : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-default)]'
                        }`}
                      >
                        Nomor Baru (30–50)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDailyLimit(120)}
                        className={`px-1.5 py-0.5 rounded text-[10px] border transition cursor-pointer ${
                          dailyLimit >= 100 && dailyLimit <= 150
                            ? 'bg-[var(--primary)] text-white border-transparent'
                            : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-default)]'
                        }`}
                      >
                        Nomor Lama (100–150)
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Cooldown / Nomor (jam)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={720}
                      value={cooldownHours}
                      onChange={(e) => setCooldownHours(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Jam Mulai (0–23)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      disabled={!enforceQuietHours}
                      value={activeStartHour}
                      onChange={(e) =>
                        setActiveStartHour(Math.min(23, Math.max(0, Number(e.target.value) || 0)))
                      }
                      className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Jam Selesai (0–23)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      disabled={!enforceQuietHours}
                      value={activeEndHour}
                      onChange={(e) =>
                        setActiveEndHour(Math.min(23, Math.max(0, Number(e.target.value) || 0)))
                      }
                      className="w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs tabular-nums disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Row 3: Protection Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs text-[var(--text-primary)]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={validateNumber}
                      onChange={(e) => setValidateNumber(e.target.checked)}
                    />
                    <span>Validasi nomor aktif WA sebelum kirim (auto-skip)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={simulateTyping}
                      onChange={(e) => setSimulateTyping(e.target.checked)}
                    />
                    <span>Simulasi mengetik (typing 1–3 detik sebelum kirim)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shuffleRecipients}
                      onChange={(e) => setShuffleRecipients(e.target.checked)}
                    />
                    <span>Acak urutan penerima (Shuffle)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enforceQuietHours}
                      onChange={(e) => setEnforceQuietHours(e.target.checked)}
                    />
                    <span>
                      Batasi hanya pada jam operasional (
                      {String(activeStartHour).padStart(2, '0')}.00–
                      {String(activeEndHour).padStart(2, '0')}.00)
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useInvisibleChars}
                      onChange={(e) => setUseInvisibleChars(e.target.checked)}
                    />
                    <span>Sisipkan karakter invisible unik (anti-pesan identik)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useSpintax}
                      onChange={(e) => setUseSpintax(e.target.checked)}
                    />
                    <span>Aktifkan variasi Spintax {'{A|B|C}'}</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={appendUniqueSuffix}
                      onChange={(e) => setAppendUniqueSuffix(e.target.checked)}
                    />
                    <span>Tambahkan kode referensi unik ([Ref #XXXX])</span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-md border border-[var(--border-default)] text-xs font-medium cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={submitting || !canSend}
                  className="px-4 py-2 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>Mulai Broadcast</span>
                </button>
              </div>
            </form>
          ) : tab === 'history' ? (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void loadAll()}
                  className="px-2.5 py-1 rounded-md border border-[var(--border-default)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {campaigns.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-8 text-center">
                  Belum ada riwayat broadcast.
                </div>
              ) : (
                campaigns.map((c) => {
                  const skipped = c.skippedCount ?? 0;
                  const processed = c.sentCount + c.failedCount + skipped;
                  const pending = Math.max(0, c.totalCount - processed);
                  const pct = c.totalCount > 0 ? Math.round((processed / c.totalCount) * 100) : 0;
                  return (
                    <div
                      key={c.id}
                      className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-2">
                            <span>{c.name}</span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--primary-soft)] text-[var(--primary)]">
                              {c.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
                            Terkirim: {c.sentCount}/{c.totalCount} • Sisa: {pending} • Dilewati:{' '}
                            {skipped} • Gagal: {c.failedCount} • Jeda {c.minDelaySec}-{c.maxDelaySec}d
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {c.status === 'RUNNING' && (
                            <button
                              type="button"
                              onClick={() => void handleControl(c.id, 'pause')}
                              className="px-2.5 py-1 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pause className="h-3 w-3" /> Pause
                            </button>
                          )}
                          {(c.status === 'PAUSED' || c.status === 'CANCELLED') &&
                            (pending > 0 || c.failedCount > 0) && (
                              <button
                                type="button"
                                onClick={() =>
                                  editingCampaignId === c.id
                                    ? cancelEditCampaign()
                                    : startEditCampaign(c)
                                }
                                title="Edit isi pesan sebelum melanjutkan pengiriman sisa"
                                className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-xs inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3 text-[var(--primary)]" /> Edit Pesan
                              </button>
                            )}
                          {(c.status === 'PAUSED' || c.status === 'CANCELLED') && pending > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleControl(c.id, 'resume')}
                              title="Lanjutkan hanya penerima yang belum terkirim (yang sudah SENT tidak dikirim ulang)"
                              className="px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Play className="h-3 w-3" /> Lanjut Sisa ({pending})
                            </button>
                          )}
                          {c.status !== 'RUNNING' && c.failedCount > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleControl(c.id, 'retry-failed')}
                              title="Kirim ulang khusus penerima yang gagal tanpa mengulang yang sudah terkirim"
                              className="px-2.5 py-1 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-400 text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Play className="h-3 w-3" /> Ulangi Gagal ({c.failedCount})
                            </button>
                          )}
                          {(c.status === 'RUNNING' || c.status === 'PAUSED') && (
                            <button
                              type="button"
                              onClick={() => void handleControl(c.id, 'cancel')}
                              className="px-2.5 py-1 rounded-md bg-rose-500/15 text-rose-500 text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Square className="h-3 w-3" /> Stop
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              const d = await api.getBroadcastDetail(deviceId, c.id);
                              setActiveDetail(d.campaign);
                            }}
                            className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] text-xs cursor-pointer"
                          >
                            Rincian
                          </button>
                        </div>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-[var(--border-default)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--primary)] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      {editingCampaignId === c.id && (
                        <div className="pt-2.5 border-t border-[var(--border-default)] space-y-2">
                          <div className="text-[11px] font-medium text-[var(--primary)]">
                            Edit Isi Pesan (berlaku untuk sisa penerima yang belum terkirim)
                          </div>
                          <textarea
                            rows={4}
                            value={editCampaignMessage}
                            onChange={(e) => setEditCampaignMessage(e.target.value)}
                            aria-label="Edit isi pesan broadcast"
                            className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
                          />
                          <label className="flex items-center gap-2 text-[11px] text-[var(--text-primary)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editCampaignOptOut}
                              onChange={(e) => setEditCampaignOptOut(e.target.checked)}
                            />
                            <span>
                              Tambahkan teks opt-out:{' '}
                              <span className="italic text-[var(--text-secondary)]">
                                &quot;Abaikan atau &apos;Berhenti&apos; menerima pesan seperti ini.&quot;
                              </span>
                            </span>
                          </label>
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={savingCampaignEdit}
                              onClick={cancelEditCampaign}
                              className="px-2.5 py-1 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs cursor-pointer disabled:opacity-50"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={savingCampaignEdit || !editCampaignMessage.trim()}
                              onClick={() => void handleSaveCampaignEdit(c, false)}
                              className="px-3 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {savingCampaignEdit ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Check className="h-3 w-3" />
                              )}
                              <span>Simpan Pesan</span>
                            </button>
                            {pending > 0 && canSend && (
                              <button
                                type="button"
                                disabled={savingCampaignEdit || !editCampaignMessage.trim()}
                                onClick={() => void handleSaveCampaignEdit(c, true)}
                                className="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Play className="h-3 w-3" />
                                <span>Simpan &amp; Lanjut Sisa ({pending})</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {activeDetail?.id === c.id && activeDetail.recipients && (
                        <div className="pt-2 border-t border-[var(--border-default)] max-h-48 overflow-y-auto space-y-1">
                          {activeDetail.recipients.map((r) => (
                            <div
                              key={r.id}
                              className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded bg-[var(--bg-surface)]"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-medium">{r.name}</span>{' '}
                                <span className="font-mono text-[var(--text-muted)]">
                                  ({r.jid.replace(/@.+$/, '')})
                                </span>
                                {r.errorMessage && (
                                  <span className="ml-2 text-[10px] text-[var(--text-muted)]">
                                    — {r.errorMessage}
                                  </span>
                                )}
                              </div>
                              <span className="inline-flex items-center gap-1 shrink-0 font-medium">
                                {r.status === 'SENT' ? (
                                  <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                                ) : r.status === 'FAILED' ? (
                                  <XCircle className="h-3 w-3 text-rose-500" />
                                ) : r.status === 'SKIPPED' ? (
                                  <SkipForward className="h-3 w-3 text-amber-500" />
                                ) : null}
                                {r.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <form
                onSubmit={handleAddBlacklist}
                className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3.5 space-y-2.5"
              >
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Ban className="h-3.5 w-3.5 text-rose-500" />
                  <span>Tambah Nomor ke Blacklist / Opt-Out</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={blPhone}
                    onChange={(e) => setBlPhone(e.target.value)}
                    placeholder="Nomor WA (628...)"
                    className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                  />
                  <input
                    type="text"
                    value={blReason}
                    onChange={(e) => setBlReason(e.target.value)}
                    placeholder="Alasan (misal: Minta berhenti / STOP)"
                    className="sm:col-span-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={addingBl}
                    className="px-3.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {addingBl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    <span>Blokir dari Broadcast</span>
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {blacklist.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                    Belum ada nomor di daftar blacklist.
                  </div>
                ) : (
                  blacklist.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold">
                          {item.jid.replace(/@.+$/, '')}
                        </div>
                        {item.reason && (
                          <div className="text-[11px] text-[var(--text-muted)]">{item.reason}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteBroadcastBlacklist(deviceId, item.id);
                          await loadAll();
                        }}
                        title="Hapus dari blacklist"
                        className="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
