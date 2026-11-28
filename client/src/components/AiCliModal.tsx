import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  X,
  Terminal,
  Sparkles,
  Plus,
  Pencil,
  Trash2,
  Power,
  CheckCircle2,
  Loader2,
  Copy,
  Check,
  BookOpen,
  Zap,
  Upload,
  FileJson,
  Server,
  ShieldCheck,
  Activity,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AiCliConfigRecord, AiCliPresetRecord } from '../types/wa';

interface AiCliModalProps {
  isAdmin: boolean;
  onClose: () => void;
}

export function AiCliModal({ isAdmin, onClose }: AiCliModalProps) {
  const [tab, setTab] = useState<'playground' | 'configs'>(isAdmin ? 'configs' : 'playground');
  const [presets, setPresets] = useState<AiCliPresetRecord[]>([]);
  const [configs, setConfigs] = useState<AiCliConfigRecord[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Config form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [presetId, setPresetId] = useState('agy');
  const [connectionType, setConnectionType] = useState<'local' | 'ssh'>('local');
  const [name, setName] = useState('Antigravity CLI (agy — Cepat)');
  const [command, setCommand] = useState('agy');
  const [argsText, setArgsText] = useState('--disable-slash-commands --effort low -p');
  const [systemPrompt, setSystemPrompt] = useState(
    'Anda adalah asisten customer service profesional WAKU yang menjawab sopan dan singkat dalam Bahasa Indonesia.'
  );
  const [useKnowledgeBase, setUseKnowledgeBase] = useState(false);
  const [knowledgeBase, setKnowledgeBase] = useState('');
  const [kbFileName, setKbFileName] = useState('');
  const [sshHost, setSshHost] = useState('');
  const [sshPort, setSshPort] = useState(22);
  const [sshUsername, setSshUsername] = useState('');
  const [sshAuthType, setSshAuthType] = useState<'password' | 'private_key'>('password');
  const [sshSecret, setSshSecret] = useState('');
  const [sshPassphrase, setSshPassphrase] = useState('');
  const [testingSshId, setTestingSshId] = useState<string | null>(null);
  const [timeoutSec, setTimeoutSec] = useState(45);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // Playground
  const [prompt, setPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [providerName, setProviderName] = useState('');
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);

  async function loadAll(): Promise<void> {
    setError('');
    try {
      const [pRes, cRes] = await Promise.all([api.getAiPresets(), api.listAiConfigs()]);
      setPresets(pRes.presets);
      setConfigs(cRes.configs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat konfigurasi AI CLI');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function applyPreset(id: string): void {
    setPresetId(id);
    const p = presets.find((x) => x.id === id);
    if (p) {
      setName(p.label);
      setCommand(p.command);
      setArgsText(p.defaultArgs.join(' '));
    }
  }

  function resetForm(): void {
    setEditingId(null);
    setPresetId('agy');
    setConnectionType('local');
    setName('Antigravity CLI (agy — Cepat)');
    setCommand('agy');
    setArgsText('--disable-slash-commands --effort low -p');
    setSystemPrompt(
      'Anda adalah asisten customer service profesional WAKU yang menjawab sopan dan singkat dalam Bahasa Indonesia.'
    );
    setUseKnowledgeBase(false);
    setKnowledgeBase('');
    setKbFileName('');
    setSshHost('');
    setSshPort(22);
    setSshUsername('');
    setSshAuthType('password');
    setSshSecret('');
    setSshPassphrase('');
    setTimeoutSec(45);
    setIsActive(true);
  }

  async function handleJsonUpload(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError('');
    setNotice('');

    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      setError('File harus berformat .json');
      return;
    }
    if (file.size > 200 * 1024) {
      setError('Ukuran file JSON terlalu besar (maksimal 200 KB).');
      return;
    }

    try {
      const raw = await file.text();
      const parsed: unknown = JSON.parse(raw);
      const formatted = JSON.stringify(parsed, null, 2);
      if (formatted.length > 30000) {
        setError(
          `Isi JSON melebihi batas 30.000 karakter (${formatted.length.toLocaleString('id-ID')} karakter). Ringkas file JSON terlebih dahulu.`
        );
        return;
      }
      setKnowledgeBase(formatted);
      setKbFileName(file.name);
      setUseKnowledgeBase(true);
      setNotice(`File "${file.name}" berhasil dimuat ke Knowledge Base. Klik Simpan untuk menerapkan.`);
    } catch (err) {
      setError(
        `Format JSON tidak valid: ${err instanceof Error ? err.message : 'gagal parsing file'}`
      );
    }
  }

  function handleFillSampleJson(): void {
    const sample = {
      organisasi: 'Yayasan Contoh',
      jam_layanan: 'Senin - Jumat, 08.00 - 16.00 WIB',
      rekening_donasi: [{ bank: 'BSI', nomor: '7123456789', atas_nama: 'Yayasan Contoh' }],
      faq: [
        {
          tanya: 'Bagaimana cara berdonasi?',
          jawab: 'Transfer ke rekening BSI 7123456789 lalu kirim bukti transfer di chat ini.',
        },
      ],
    };
    setKnowledgeBase(JSON.stringify(sample, null, 2));
    setKbFileName('contoh-knowledge-base.json');
    setUseKnowledgeBase(true);
  }

  function startEdit(cfg: AiCliConfigRecord): void {
    setEditingId(cfg.id);
    setPresetId(cfg.preset);
    setConnectionType(cfg.connectionType === 'ssh' ? 'ssh' : 'local');
    setName(cfg.name);
    setCommand(cfg.command);
    setArgsText(cfg.args.join(' '));
    setSystemPrompt(cfg.systemPrompt);
    setUseKnowledgeBase(cfg.useKnowledgeBase);
    setKnowledgeBase(cfg.knowledgeBase);
    setSshHost(cfg.sshHost ?? '');
    setSshPort(cfg.sshPort || 22);
    setSshUsername(cfg.sshUsername ?? '');
    setSshAuthType(cfg.sshAuthType === 'private_key' ? 'private_key' : 'password');
    setSshSecret('');
    setSshPassphrase('');
    setTimeoutSec(cfg.timeoutSec);
    setIsActive(cfg.isActive);
    setError('');
    setNotice('');
  }

  async function handleSaveConfig(e: FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const args = argsText
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const payload = {
        name: name.trim(),
        preset: presetId,
        connectionType,
        command: command.trim(),
        args,
        systemPrompt: systemPrompt.trim(),
        useKnowledgeBase,
        knowledgeBase: knowledgeBase.trim(),
        sshHost: connectionType === 'ssh' ? sshHost.trim() : null,
        sshPort: connectionType === 'ssh' ? sshPort : 22,
        sshUsername: connectionType === 'ssh' ? sshUsername.trim() : null,
        sshAuthType,
        sshSecret: connectionType === 'ssh' && sshSecret ? sshSecret : undefined,
        sshPassphrase: connectionType === 'ssh' && sshPassphrase ? sshPassphrase : undefined,
        timeoutSec,
        isActive,
      };
      if (editingId) {
        await api.updateAiConfig(editingId, payload);
        setNotice('Profil AI CLI berhasil diperbarui.');
      } else {
        await api.createAiConfig(payload);
        setNotice('Profil AI CLI berhasil disimpan.');
      }
      resetForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan profil AI CLI');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestSsh(id: string): Promise<void> {
    setTestingSshId(id);
    setError('');
    setNotice('');
    try {
      const res = await api.testAiSsh(id);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tes koneksi SSH gagal');
    } finally {
      setTestingSshId(null);
    }
  }

  async function handleRunPlayground(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!prompt.trim()) return;
    setRunning(true);
    setError('');
    setOutput('');
    try {
      const res = await api.generateAi({ prompt: prompt.trim(), mode: 'custom' });
      setOutput(res.output);
      setProviderName(res.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menjalankan AI CLI');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">AI Assistant via Terminal (CLI)</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-[var(--border-default)] flex gap-4">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setTab('configs')}
              className={`pb-2.5 text-xs font-medium border-b-2 transition cursor-pointer ${
                tab === 'configs'
                  ? 'border-[var(--primary)] text-[var(--primary)]'
                  : 'border-transparent text-[var(--text-muted)]'
              }`}
            >
              Pengaturan CLI ({configs.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('playground')}
            className={`pb-2.5 text-xs font-medium border-b-2 transition cursor-pointer ${
              tab === 'playground'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)]'
            }`}
          >
            Uji Prompt AI
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-md bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'configs' && isAdmin ? (
            <>
              {/* Detected local CLIs */}
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition inline-flex items-center gap-1.5 cursor-pointer ${
                      presetId === p.id
                        ? 'bg-[var(--primary-soft)] border-[var(--primary-border)] text-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        p.available ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    <span>{p.command}</span>
                    <span className="text-[10px] opacity-75">
                      ({p.available ? 'Terdeteksi' : 'Belum terpasang'})
                    </span>
                  </button>
                ))}
              </div>

              <form
                onSubmit={handleSaveConfig}
                className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    {editingId ? (
                      <>
                        <Pencil className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>Edit Profil AI CLI</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4 text-[var(--accent)]" />
                        <span>Tambah Profil AI CLI</span>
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

                {/* Connection Mode: Local vs Remote SSH */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConnectionType('local')}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer transition ${
                      connectionType === 'local'
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)]'
                    }`}
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    <span>Terminal Lokal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConnectionType('ssh')}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer transition ${
                      connectionType === 'ssh'
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)]'
                    }`}
                  >
                    <Server className="h-3.5 w-3.5" />
                    <span>Remote SSH (Terenkripsi AES-256-GCM)</span>
                  </button>
                </div>

                {connectionType === 'ssh' && (
                  <div className="rounded-md bg-[var(--bg-surface)] border border-[var(--primary-border)] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-[var(--primary)] flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Konfigurasi Server SSH (Kredensial dienkripsi AES-256-GCM)</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        required
                        value={sshHost}
                        onChange={(e) => setSshHost(e.target.value)}
                        placeholder="Host / IP (misal 100.106.18.101)"
                        className="sm:col-span-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                      />
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        required
                        value={sshPort}
                        onChange={(e) => setSshPort(Number(e.target.value) || 22)}
                        placeholder="Port (22)"
                        className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono tabular-nums outline-none focus:border-[var(--primary)]"
                      />
                      <input
                        type="text"
                        required
                        value={sshUsername}
                        onChange={(e) => setSshUsername(e.target.value)}
                        placeholder="SSH Username"
                        className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                      />
                    </div>

                    <div className="flex items-center gap-3 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="sshAuthType"
                          checked={sshAuthType === 'password'}
                          onChange={() => setSshAuthType('password')}
                        />
                        <span>Password SSH</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="sshAuthType"
                          checked={sshAuthType === 'private_key'}
                          onChange={() => setSshAuthType('private_key')}
                        />
                        <span>SSH Private Key (PEM/OpenSSH)</span>
                      </label>
                    </div>

                    {sshAuthType === 'password' ? (
                      <input
                        type="password"
                        required={!editingId}
                        value={sshSecret}
                        onChange={(e) => setSshSecret(e.target.value)}
                        placeholder={
                          editingId
                            ? 'Kosongkan untuk mempertahankan password SSH lama'
                            : 'Password SSH'
                        }
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                      />
                    ) : (
                      <div className="space-y-2">
                        <textarea
                          rows={3}
                          required={!editingId}
                          value={sshSecret}
                          onChange={(e) => setSshSecret(e.target.value)}
                          placeholder={
                            editingId
                              ? 'Kosongkan untuk mempertahankan Private Key lama, atau tempel key baru...'
                              : '-----BEGIN OPENSSH PRIVATE KEY----- ...'
                          }
                          className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                        />
                        <input
                          type="password"
                          value={sshPassphrase}
                          onChange={(e) => setSshPassphrase(e.target.value)}
                          placeholder="Passphrase Private Key (opsional)"
                          className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Nama Profil
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Perintah CLI (Allowlist)
                    </label>
                    <input
                      type="text"
                      required
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="agy / claude / gemini / ollama / codex"
                      className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Argumen Default
                    </label>
                    <input
                      type="text"
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      placeholder="--disable-slash-commands --effort low -p"
                      className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                    System Prompt Dasar
                  </label>
                  <textarea
                    rows={2}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                  />
                </div>

                {/* Knowledge Base / Rujukan Informasi Toggle */}
                <div className="rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] p-3 space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="flex items-center gap-2 text-xs font-medium">
                      <BookOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>Jawab sesuai informasi rujukan yang diberikan (Knowledge Base)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={useKnowledgeBase}
                      onChange={(e) => setUseKnowledgeBase(e.target.checked)}
                    />
                  </label>

                  {useKnowledgeBase ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            ref={jsonFileInputRef}
                            type="file"
                            accept=".json,application/json"
                            className="hidden"
                            onChange={(e) => void handleJsonUpload(e)}
                          />
                          <button
                            type="button"
                            onClick={() => jsonFileInputRef.current?.click()}
                            className="px-2.5 py-1 rounded-md bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)] hover:bg-[var(--primary)] hover:text-white text-[11px] font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <Upload className="h-3 w-3" />
                            <span>Upload File JSON</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleFillSampleJson}
                            className="px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] inline-flex items-center gap-1 transition cursor-pointer"
                          >
                            <FileJson className="h-3 w-3 text-[var(--accent)]" />
                            <span>Contoh JSON</span>
                          </button>
                        </div>

                        <span className="text-[10.5px] text-[var(--text-muted)] tabular-nums">
                          {kbFileName ? `${kbFileName} • ` : ''}
                          {knowledgeBase.length.toLocaleString('id-ID')} / 30.000 karakter
                        </span>
                      </div>

                      <textarea
                        rows={6}
                        value={knowledgeBase}
                        onChange={(e) => setKnowledgeBase(e.target.value)}
                        placeholder='Upload file .json atau tempel teks/JSON informasi rujukan di sini (misal: {"jam_layanan": "...", "faq": [...]})'
                        className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                      <Zap className="h-3 w-3 text-emerald-500" />
                      <span>
                        Mode Cepat aktif: AI menjawab langsung tanpa membaca rujukan/file agar respons
                        secepat mungkin.
                      </span>
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={(e) => setIsActive(e.target.checked)}
                      />
                      <span>Aktifkan sekarang</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <span className="text-[var(--text-muted)]">Timeout (detik, saran 30–60):</span>
                      <input
                        type="number"
                        min={5}
                        max={120}
                        value={timeoutSec}
                        onChange={(e) => setTimeoutSec(Number(e.target.value) || 45)}
                        className="w-16 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 py-0.5 text-xs tabular-nums"
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {editingId ? 'Simpan Perubahan' : 'Simpan Profil'}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {configs.map((cfg) => (
                  <div
                    key={cfg.id}
                    className={`rounded-lg border p-3 flex flex-wrap items-center justify-between gap-2 ${
                      cfg.isActive
                        ? 'bg-[var(--primary-soft)] border-[var(--primary-border)]'
                        : 'bg-[var(--bg-subtle)] border-[var(--border-default)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-xs">{cfg.name}</span>
                        {cfg.isActive && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--primary)] text-white">
                            AKTIF
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-secondary)]">
                          {cfg.connectionType === 'ssh'
                            ? `SSH: ${cfg.sshUsername ?? ''}@${cfg.sshHost ?? ''}:${cfg.sshPort}`
                            : 'Lokal'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                            cfg.useKnowledgeBase
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                          }`}
                        >
                          {cfg.useKnowledgeBase ? 'Pakai Info Rujukan' : 'Mode Cepat (Tanpa Rujukan)'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                        $ {cfg.command} {cfg.args.join(' ')} &lt;prompt&gt; (timeout {cfg.timeoutSec}s)
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {cfg.connectionType === 'ssh' && (
                        <button
                          type="button"
                          disabled={testingSshId === cfg.id}
                          onClick={() => void handleTestSsh(cfg.id)}
                          className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          {testingSshId === cfg.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Activity className="h-3 w-3 text-[var(--primary)]" />
                          )}
                          <span>Tes SSH</span>
                        </button>
                      )}
                      {!cfg.isActive && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.activateAiConfig(cfg.id);
                            await loadAll();
                          }}
                          className="px-2.5 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Power className="h-3 w-3" /> Aktifkan
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEdit(cfg)}
                        title="Edit profil"
                        className="p-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteAiConfig(cfg.id);
                          if (editingId === cfg.id) resetForm();
                          await loadAll();
                        }}
                        className="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <form onSubmit={handleRunPlayground} className="space-y-3">
              <textarea
                rows={4}
                required
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ketik instruksi untuk AI CLI lokal (misal: Buatkan draf ucapan terima kasih untuk donatur)..."
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={running}
                  className="px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {running ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{running ? 'Memproses via CLI...' : 'Jalankan AI'}</span>
                </button>
              </div>

              {output && (
                <div className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>Hasil dari {providerName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(output);
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-[var(--primary)] cursor-pointer"
                    >
                      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copied ? 'Disalin' : 'Salin'}</span>
                    </button>
                  </div>
                  <div className="text-xs whitespace-pre-wrap leading-relaxed">{output}</div>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
