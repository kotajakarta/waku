import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  X,
  Tag,
  Plus,
  Trash2,
  Search,
  UserPlus,
  MessageSquare,
  Loader2,
  Users,
  Check,
  UserCheck,
  Pencil,
} from 'lucide-react';
import { api, formatJidLabel } from '../lib/api';
import type {
  ChatItem,
  ContactItem,
  ContactLabelItem,
  ContactSapaan,
  CrmContactRecord,
} from '../types/wa';

const LABEL_COLORS = [
  '#1d4ed8',
  '#ea580c',
  '#10b981',
  '#7c3aed',
  '#e11d48',
  '#0891b2',
  '#ca8a04',
  '#475569',
];

interface ContactsCrmModalProps {
  deviceId: string;
  onClose: () => void;
  onStartChat: (chat: ChatItem) => void;
  onContactsChanged: () => void;
}

export function ContactsCrmModal({
  deviceId,
  onClose,
  onStartChat,
  onContactsChanged,
}: ContactsCrmModalProps) {
  const [labels, setLabels] = useState<ContactLabelItem[]>([]);
  const [contacts, setContacts] = useState<CrmContactRecord[]>([]);
  const [selectedLabelId, setSelectedLabelId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // New label
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState(LABEL_COLORS[0]!);

  // Edit label
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [editLabelName, setEditLabelName] = useState('');
  const [editLabelColor, setEditLabelColor] = useState(LABEL_COLORS[0]!);
  const [updatingLabel, setUpdatingLabel] = useState(false);

  // New contact
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newSapaan, setNewSapaan] = useState<'' | ContactSapaan>('');
  const [newNamaBc, setNewNamaBc] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newContactLabelIds, setNewContactLabelIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Quick edit contact inline (name, sapaan, namaBc, notes)
  const [editingContactJid, setEditingContactJid] = useState<string | null>(null);
  const [editContactName, setEditContactName] = useState('');
  const [editContactSapaan, setEditContactSapaan] = useState<'' | ContactSapaan>('');
  const [editContactNamaBc, setEditContactNamaBc] = useState('');
  const [editContactNotes, setEditContactNotes] = useState('');
  const [updatingContact, setUpdatingContact] = useState(false);

  // Pick existing contacts (GOWA + saved) into active label
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gowaContacts, setGowaContacts] = useState<ContactItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickedJids, setPickedJids] = useState<string[]>([]);
  const [addingPicked, setAddingPicked] = useState(false);

  const activeLabel = useMemo(
    () => labels.find((l) => l.id === selectedLabelId) ?? null,
    [labels, selectedLabelId]
  );

  async function loadData(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const [lRes, cRes] = await Promise.all([
        api.listLabels(deviceId),
        api.listCrmContacts(deviceId, {
          labelId: selectedLabelId || undefined,
          search: search.trim() || undefined,
        }),
      ]);
      setLabels(lRes.labels);
      setContacts(cRes.contacts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat kontak & label');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, selectedLabelId, search]);

  // Auto-preselect active label in "Tambah Kontak Baru" form
  useEffect(() => {
    if (selectedLabelId) {
      setNewContactLabelIds([selectedLabelId]);
    } else {
      setNewContactLabelIds([]);
      setPickerOpen(false);
    }
  }, [selectedLabelId]);

  async function openExistingPicker(targetLabelId?: string): Promise<void> {
    if (targetLabelId) setSelectedLabelId(targetLabelId);
    setPickerOpen(true);
    setPickedJids([]);
    setPickerQuery('');
    if (gowaContacts.length > 0) return;

    setPickerLoading(true);
    try {
      const res = await api.getContacts(deviceId);
      const list = (res.results?.data ?? []).filter((c) => c.jid.endsWith('@s.whatsapp.net'));
      setGowaContacts(list);
    } catch {
      setGowaContacts([]);
    } finally {
      setPickerLoading(false);
    }
  }

  const filteredGowaContacts = useMemo(() => {
    const existingInLabel = new Set(contacts.map((c) => c.jid));
    const q = pickerQuery.trim().toLowerCase();
    return gowaContacts
      .filter((c) => !existingInLabel.has(c.jid))
      .filter((c) =>
        q
          ? c.name.toLowerCase().includes(q) || c.jid.toLowerCase().includes(q)
          : true
      )
      .slice(0, 100);
  }, [gowaContacts, contacts, pickerQuery]);

  async function handleAddPickedToLabel(): Promise<void> {
    if (!activeLabel || pickedJids.length === 0) return;
    setAddingPicked(true);
    setError('');
    setNotice('');
    try {
      const map = new Map(gowaContacts.map((c) => [c.jid, c.name]));
      const payload = pickedJids.map((jid) => ({
        jid,
        name: formatJidLabel(jid, map.get(jid)),
      }));
      const res = await api.addContactsToLabel(deviceId, activeLabel.id, payload);
      setPickedJids([]);
      setPickerOpen(false);
      setNotice(`${res.added} kontak ditambahkan ke label "${activeLabel.name}".`);
      await loadData();
      onContactsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan kontak ke label');
    } finally {
      setAddingPicked(false);
    }
  }

  async function handleCreateLabel(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!newLabelName.trim()) return;
    setError('');
    try {
      await api.createLabel(deviceId, { name: newLabelName.trim(), color: newLabelColor });
      setNewLabelName('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat label');
    }
  }

  function startEditLabel(label: ContactLabelItem): void {
    setEditingLabelId(label.id);
    setEditLabelName(label.name);
    setEditLabelColor(label.color);
    setError('');
    setNotice('');
  }

  function cancelEditLabel(): void {
    setEditingLabelId(null);
    setEditLabelName('');
    setEditLabelColor(LABEL_COLORS[0]!);
  }

  async function handleUpdateLabel(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!editingLabelId) return;
    const trimmedName = editLabelName.trim();
    if (!trimmedName) {
      setError('Nama label wajib diisi.');
      return;
    }
    setUpdatingLabel(true);
    setError('');
    setNotice('');
    try {
      await api.updateLabel(deviceId, editingLabelId, {
        name: trimmedName,
        color: editLabelColor,
      });
      cancelEditLabel();
      setNotice('Label berhasil diperbarui.');
      await loadData();
      onContactsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui label');
    } finally {
      setUpdatingLabel(false);
    }
  }

  async function handleDeleteLabel(label: ContactLabelItem): Promise<void> {
    if (!window.confirm(`Hapus label "${label.name}"?`)) return;
    await api.deleteLabel(deviceId, label.id);
    if (selectedLabelId === label.id) setSelectedLabelId('');
    if (editingLabelId === label.id) cancelEditLabel();
    await loadData();
    onContactsChanged();
  }

  async function handleCreateContact(e: FormEvent): Promise<void> {
    e.preventDefault();
    const cleaned = newPhone.replace(/[^\d]/g, '');
    if (cleaned.length < 8 || !newName.trim()) {
      setError('Masukkan nomor WhatsApp valid (min 8 digit) dan nama kontak.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const jid = `${cleaned}@s.whatsapp.net`;
      await api.assignContactLabels(deviceId, jid, {
        name: newName.trim(),
        sapaan: newSapaan || null,
        namaBc: newNamaBc.trim() || null,
        notes: newNotes.trim() || null,
        labelIds: newContactLabelIds,
      });
      setNewPhone('');
      setNewName('');
      setNewSapaan('');
      setNewNamaBc('');
      setNewNotes('');
      setNewContactLabelIds(selectedLabelId ? [selectedLabelId] : []);
      setNotice('Kontak berhasil disimpan.');
      await loadData();
      onContactsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan kontak');
    } finally {
      setSaving(false);
    }
  }

  function startEditContact(contact: CrmContactRecord): void {
    setEditingContactJid(contact.jid);
    setEditContactName(contact.name);
    setEditContactSapaan(contact.sapaan ?? '');
    setEditContactNamaBc(contact.namaBc ?? '');
    setEditContactNotes(contact.notes ?? '');
    setError('');
    setNotice('');
  }

  function cancelEditContact(): void {
    setEditingContactJid(null);
    setEditContactName('');
    setEditContactSapaan('');
    setEditContactNamaBc('');
    setEditContactNotes('');
  }

  async function handleUpdateContact(e: FormEvent, contact: CrmContactRecord): Promise<void> {
    e.preventDefault();
    const trimmedName = editContactName.trim();
    if (!trimmedName) {
      setError('Nama kontak wajib diisi.');
      return;
    }
    setUpdatingContact(true);
    setError('');
    setNotice('');
    try {
      await api.assignContactLabels(deviceId, contact.jid, {
        name: trimmedName,
        sapaan: editContactSapaan || null,
        namaBc: editContactNamaBc.trim() || null,
        notes: editContactNotes.trim() || null,
        labelIds: contact.labels.map((l) => l.id),
      });
      cancelEditContact();
      setNotice('Kontak berhasil diperbarui.');
      await loadData();
      onContactsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui kontak');
    } finally {
      setUpdatingContact(false);
    }
  }

  async function toggleContactLabel(contact: CrmContactRecord, labelId: string): Promise<void> {
    const has = contact.labels.some((l) => l.id === labelId);
    const nextIds = has
      ? contact.labels.filter((l) => l.id !== labelId).map((l) => l.id)
      : [...contact.labels.map((l) => l.id), labelId];
    await api.assignContactLabels(deviceId, contact.jid, {
      name: contact.name,
      sapaan: contact.sapaan ?? null,
      namaBc: contact.namaBc ?? null,
      notes: contact.notes,
      labelIds: nextIds,
    });
    await loadData();
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-5xl rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col h-[88vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Manajemen Kontak & Pelabelan</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
            {error}
          </div>
        )}
        {notice && (
          <div className="mx-5 mt-3 rounded-md bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400">
            {notice}
          </div>
        )}

        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-0 overflow-hidden">
          {/* Left: Labels Column */}
          <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-[var(--border-default)] p-4 flex flex-col min-h-0 overflow-y-auto space-y-4">
            <form
              onSubmit={handleCreateLabel}
              className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3 space-y-2.5"
            >
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Buat Label Baru</span>
              </div>
              <input
                type="text"
                required
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                placeholder="misal Donatur, Pengurus, Pejabat"
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {LABEL_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewLabelColor(c)}
                      aria-label={`Pilih warna ${c}`}
                      className={`h-5 w-5 rounded-full cursor-pointer transition ${
                        newLabelColor.toLowerCase() === c.toLowerCase()
                          ? 'ring-2 ring-offset-1 ring-[var(--text-primary)] scale-110'
                          : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <input
                    type="color"
                    value={newLabelColor}
                    onChange={(e) => setNewLabelColor(e.target.value)}
                    title="Pilih warna kustom"
                    aria-label="Warna kustom label baru"
                    className="h-5 w-5 rounded-full border border-[var(--border-default)] bg-transparent cursor-pointer p-0"
                  />
                </div>
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah
                </button>
              </div>
            </form>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setSelectedLabelId('')}
                className={`w-full px-3 py-2 rounded-md text-xs font-medium flex items-center justify-between transition cursor-pointer ${
                  selectedLabelId === ''
                    ? 'bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
                }`}
              >
                <span>Semua Kontak Tersimpan</span>
                <span className="tabular-nums text-[11px]">{contacts.length}</span>
              </button>

              {labels.map((label) =>
                editingLabelId === label.id ? (
                  <form
                    key={label.id}
                    onSubmit={handleUpdateLabel}
                    className="rounded-md bg-[var(--bg-subtle)] border border-[var(--primary-border)] p-2.5 space-y-2"
                  >
                    <input
                      type="text"
                      required
                      maxLength={50}
                      autoFocus
                      value={editLabelName}
                      onChange={(e) => setEditLabelName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelEditLabel();
                        }
                      }}
                      aria-label="Edit nama label"
                      placeholder="Nama label"
                      className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {LABEL_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setEditLabelColor(c)}
                          aria-label={`Pilih warna edit ${c}`}
                          className={`h-5 w-5 rounded-full cursor-pointer transition ${
                            editLabelColor.toLowerCase() === c.toLowerCase()
                              ? 'ring-2 ring-offset-1 ring-[var(--text-primary)] scale-110'
                              : ''
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                      <input
                        type="color"
                        value={editLabelColor}
                        onChange={(e) => setEditLabelColor(e.target.value)}
                        title="Pilih warna kustom"
                        aria-label="Warna kustom edit label"
                        className="h-5 w-5 rounded-full border border-[var(--border-default)] bg-transparent cursor-pointer p-0"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={cancelEditLabel}
                        disabled={updatingLabel}
                        className="px-2 py-1 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={updatingLabel || !editLabelName.trim()}
                        className="px-2.5 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {updatingLabel ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Check className="h-3 w-3" />
                        )}
                        <span>Simpan</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    key={label.id}
                    className={`flex items-center justify-between rounded-md px-3 py-2 text-xs transition ${
                      selectedLabelId === label.id
                        ? 'bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]'
                        : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedLabelId(label.id)}
                      className="flex items-center gap-2 flex-1 text-left cursor-pointer min-w-0"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: label.color }}
                      />
                      <span className="font-medium truncate">{label.name}</span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums mr-1">
                        {label.contactCount ?? 0}
                      </span>
                      <button
                        type="button"
                        onClick={() => void openExistingPicker(label.id)}
                        title={`Tambahkan kontak yang ada ke label ${label.name}`}
                        className="p-1 rounded hover:bg-[var(--primary)]/15 text-[var(--primary)] cursor-pointer"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditLabel(label)}
                        title={`Edit label ${label.name}`}
                        aria-label={`Edit label ${label.name}`}
                        className="p-1 rounded hover:bg-[var(--primary)]/15 text-[var(--text-muted)] hover:text-[var(--primary)] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteLabel(label)}
                        title="Hapus label"
                        className="p-1 rounded hover:bg-rose-500/15 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Right: Contacts Column */}
          <div className="md:col-span-8 p-4 flex flex-col min-h-0 overflow-hidden space-y-3">
            {/* Active Label Banner + Add Existing Contacts Button */}
            {activeLabel && (
              <div className="rounded-lg bg-[var(--primary-soft)] border border-[var(--primary-border)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: activeLabel.color }}
                  />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Label: {activeLabel.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => (pickerOpen ? setPickerOpen(false) : void openExistingPicker())}
                  className="px-3 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>{pickerOpen ? 'Tutup Pemilih Kontak' : 'Pilih dari Kontak yang Ada'}</span>
                </button>
              </div>
            )}

            {/* Existing Contacts Multi-Picker for Active Label */}
            {activeLabel && pickerOpen && (
              <div className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--primary-border)] p-3 space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[var(--primary)]">
                    Pilih Kontak GOWA untuk dimasukkan ke "{activeLabel.name}"
                  </div>
                  <button
                    type="button"
                    disabled={pickedJids.length === 0 || addingPicked}
                    onClick={() => void handleAddPickedToLabel()}
                    className="px-3 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {addingPicked ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    <span>Tambahkan ({pickedJids.length})</span>
                  </button>
                </div>

                <div className="relative">
                  <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="Cari nama atau nomor di daftar kontak GOWA..."
                    className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                  />
                </div>

                <div className="max-h-44 overflow-y-auto divide-y divide-[var(--border-default)]/60 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)]">
                  {pickerLoading ? (
                    <div className="p-4 text-center text-xs text-[var(--text-muted)]">
                      Memuat daftar kontak GOWA...
                    </div>
                  ) : filteredGowaContacts.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[var(--text-muted)]">
                      Tidak ada kontak lain yang cocok.
                    </div>
                  ) : (
                    filteredGowaContacts.map((c) => {
                      const checked = pickedJids.includes(c.jid);
                      const labelText = formatJidLabel(c.jid, c.name);
                      return (
                        <label
                          key={c.jid}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setPickedJids((prev) =>
                                  e.target.checked
                                    ? [...prev, c.jid]
                                    : prev.filter((id) => id !== c.jid)
                                )
                              }
                            />
                            <span className="font-medium truncate">{labelText}</span>
                          </span>
                          <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
                            {c.jid.replace(/@.+$/, '')}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Add New Contact Form */}
            <form
              onSubmit={handleCreateContact}
              className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3 space-y-2.5 shrink-0"
            >
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <UserPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>
                  {activeLabel
                    ? `Tambah Kontak Baru ke Label "${activeLabel.name}"`
                    : 'Tambah / Simpan Kontak Baru'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nama kontak"
                  className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                />
                <div className="flex items-center gap-1.5">
                  <select
                    value={newSapaan}
                    onChange={(e) => setNewSapaan(e.target.value as '' | ContactSapaan)}
                    aria-label="Sapaan kontak baru"
                    className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2 py-1.5 text-xs outline-none focus:border-[var(--primary)] shrink-0"
                  >
                    <option value="">Sapaan</option>
                    <option value="Bapak">Bapak</option>
                    <option value="Ibu">Ibu</option>
                  </select>
                  <input
                    type="text"
                    value={newNamaBc}
                    onChange={(e) => setNewNamaBc(e.target.value)}
                    maxLength={120}
                    aria-label="Nama broadcast kontak baru"
                    placeholder="Nama broadcast / nama_bc (opsional)"
                    className="min-w-0 flex-1 rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="Nomor WA (628...)"
                  className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[var(--primary)]"
                />
                <input
                  type="text"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Catatan (opsional)"
                  className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {labels.map((l) => {
                    const active = newContactLabelIds.includes(l.id);
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() =>
                          setNewContactLabelIds((prev) =>
                            active ? prev.filter((id) => id !== l.id) : [...prev, l.id]
                          )
                        }
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                          active
                            ? 'text-white border-transparent'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)]'
                        }`}
                        style={active ? { backgroundColor: l.color } : undefined}
                      >
                        {l.name}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Simpan Kontak
                </button>
              </div>
            </form>

            {/* Search */}
            <div className="relative shrink-0">
              <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, nama broadcast, atau nomor..."
                className="w-full rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:bg-[var(--bg-input)] focus:border-[var(--primary)]"
              />
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {loading ? (
                <div className="text-xs text-[var(--text-muted)] py-8 text-center">Memuat...</div>
              ) : contacts.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-8 text-center">
                  Belum ada kontak pada filter ini.
                </div>
              ) : (
                contacts.map((c) =>
                  editingContactJid === c.jid ? (
                    <form
                      key={c.id}
                      onSubmit={(e) => void handleUpdateContact(e, c)}
                      className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--primary-border)] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                        <span className="font-semibold text-[var(--primary)]">Edit Kontak</span>
                        <span className="font-mono">{c.jid.replace(/@.+$/, '')}</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={editContactName}
                          onChange={(e) => setEditContactName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEditContact();
                            }
                          }}
                          aria-label="Edit nama kontak"
                          placeholder="Nama kontak"
                          className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                        />
                        <div className="flex items-center gap-1.5">
                          <select
                            value={editContactSapaan}
                            onChange={(e) =>
                              setEditContactSapaan(e.target.value as '' | ContactSapaan)
                            }
                            aria-label="Edit sapaan kontak"
                            className="rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2 py-1.5 text-xs outline-none focus:border-[var(--primary)] shrink-0"
                          >
                            <option value="">Sapaan</option>
                            <option value="Bapak">Bapak</option>
                            <option value="Ibu">Ibu</option>
                          </select>
                          <input
                            type="text"
                            autoFocus
                            maxLength={120}
                            value={editContactNamaBc}
                            onChange={(e) => setEditContactNamaBc(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelEditContact();
                              }
                            }}
                            aria-label="Edit nama broadcast"
                            placeholder="Nama broadcast / nama_bc (opsional)"
                            className="min-w-0 flex-1 rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                          />
                        </div>
                        <input
                          type="text"
                          maxLength={500}
                          value={editContactNotes}
                          onChange={(e) => setEditContactNotes(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEditContact();
                            }
                          }}
                          aria-label="Edit catatan kontak"
                          placeholder="Catatan (opsional)"
                          className="sm:col-span-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={cancelEditContact}
                          disabled={updatingContact}
                          className="px-2.5 py-1 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          disabled={updatingContact || !editContactName.trim()}
                          className="px-2.5 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {updatingContact ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Check className="h-3 w-3" />
                          )}
                          <span>Simpan</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div
                      key={c.id}
                      className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-xs truncate">{c.name}</span>
                          {(c.sapaan || c.namaBc) && (
                            <span
                              title="Sapaan & nama asli khusus broadcast"
                              className="px-1.5 py-0.5 rounded bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)] text-[10px] font-medium"
                            >
                              {c.namaBc
                                ? `BC: ${c.sapaan ? `${c.sapaan} ` : ''}${c.namaBc}`
                                : `Sapaan: ${c.sapaan}`}
                            </span>
                          )}
                          <span className="text-[11px] font-mono text-[var(--text-muted)]">
                            {c.jid.replace(/@.+$/, '')}
                          </span>
                        </div>
                        {c.notes && (
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{c.notes}</div>
                        )}
                        <div className="flex flex-wrap gap-1 mt-2">
                          {labels.map((l) => {
                            const assigned = c.labels.some((cl) => cl.id === l.id);
                            return (
                              <button
                                key={l.id}
                                type="button"
                                onClick={() => void toggleContactLabel(c, l.id)}
                                title={assigned ? `Lepas label ${l.name}` : `Pasang label ${l.name}`}
                                className={`px-2 py-0.5 rounded-full text-[10px] font-medium border transition cursor-pointer ${
                                  assigned
                                    ? 'text-white border-transparent'
                                    : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-default)] opacity-60 hover:opacity-100'
                                }`}
                                style={assigned ? { backgroundColor: l.color } : undefined}
                              >
                                {assigned ? '✓ ' : '+ '}
                                {l.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditContact(c)}
                          title={`Edit kontak & nama broadcast ${c.name}`}
                          aria-label={`Edit kontak ${c.name}`}
                          className="p-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--primary)] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onStartChat({
                              jid: c.jid,
                              name: c.name,
                              last_message_time: new Date().toISOString(),
                              is_saved_contact: true,
                              contact_notes: c.notes,
                            });
                            onClose();
                          }}
                          className="px-2.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Chat
                        </button>
                      </div>
                    </div>
                  )
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
