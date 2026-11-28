import { useEffect, useState, type FormEvent } from 'react';
import {
  X,
  FileText,
  Plus,
  Copy,
  Check,
  Pencil,
  Trash2,
  Send,
  Loader2,
} from 'lucide-react';
import { api } from '../lib/api';
import type { ChatTemplateRecord } from '../types/wa';

interface TemplatesModalProps {
  deviceId: string;
  onClose: () => void;
  onUseTemplate?: (content: string) => void;
}

export function TemplatesModal({ deviceId, onClose, onUseTemplate }: TemplatesModalProps) {
  const [templates, setTemplates] = useState<ChatTemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Umum');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  async function loadTemplates(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const res = await api.listTemplates(deviceId);
      setTemplates(res.templates);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat template');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  function resetForm(): void {
    setEditingId(null);
    setTitle('');
    setCategory('Umum');
    setContent('');
  }

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (editingId) {
        await api.updateTemplate(deviceId, editingId, {
          title: title.trim(),
          category: category.trim() || 'Umum',
          content: content.trim(),
        });
      } else {
        await api.createTemplate(deviceId, {
          title: title.trim(),
          category: category.trim() || 'Umum',
          content: content.trim(),
        });
      }
      resetForm();
      await loadTemplates();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan template');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(tpl: ChatTemplateRecord): Promise<void> {
    if (!window.confirm(`Hapus template "${tpl.title}"?`)) return;
    await api.deleteTemplate(deviceId, tpl.id);
    if (editingId === tpl.id) resetForm();
    await loadTemplates();
  }

  function handleCopy(tpl: ChatTemplateRecord): void {
    void navigator.clipboard?.writeText(tpl.content);
    setCopiedId(tpl.id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[86vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Template Chat</h3>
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

          {/* Form */}
          <form
            onSubmit={handleSubmit}
            className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Plus className="h-4 w-4 text-[var(--accent)]" />
                <span>{editingId ? 'Edit Template' : 'Buat Template Baru'}</span>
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Judul template (misal Sapaan Donatur)"
                className="sm:col-span-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Kategori (Umum/Donatur/Undangan)"
                className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>

            <div>
              <textarea
                rows={4}
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Contoh: {Assalamualaikum|Halo} {{nama}}, kami mengundang Bapak/Ibu pada acara..."
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2 text-xs outline-none focus:border-[var(--primary)]"
              />
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Mendukung variabel <code className="font-mono">{'{{nama}}'}</code>,{' '}
                <code className="font-mono">{'{{nomor}}'}</code>, dan spintax anti-ban{' '}
                <code className="font-mono">{'{Halo|Assalamualaikum|Selamat pagi}'}</code>.
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingId ? 'Simpan Perubahan' : 'Simpan Template'}
              </button>
            </div>
          </form>

          {/* List */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Daftar Template ({templates.length})
            </h4>

            {loading ? (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">Memuat...</div>
            ) : templates.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                Belum ada template chat.
              </div>
            ) : (
              templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-xs">{tpl.title}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]">
                        {tpl.category}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCopy(tpl)}
                        className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === tpl.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-500" />
                            <span>Disalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>

                      {onUseTemplate && (
                        <button
                          type="button"
                          onClick={() => {
                            onUseTemplate(tpl.content);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="h-3 w-3" />
                          <span>Pakai</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(tpl.id);
                          setTitle(tpl.title);
                          setCategory(tpl.category);
                          setContent(tpl.content);
                        }}
                        className="p-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(tpl)}
                        className="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
                    {tpl.content}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
