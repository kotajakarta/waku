import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  X,
  Pin,
  PinOff,
  Archive,
  ArchiveRestore,
  Mail,
  MailOpen,
  Copy,
  Check,
  FileText,
  Image as ImageIcon,
  Download,
  UserCheck,
  Radio,
  Users,
  User,
  UserPlus,
  Pencil,
  Loader2,
  Tag,
  Camera,
} from 'lucide-react';
import type {
  ChatItem,
  ContactLabelItem,
  GroupInfoRecord,
  MessageItem,
  SenderAgentMap,
  UserDevice,
} from '../types/wa';
import {
  api,
  buildMessageMediaUrl,
  formatChatTime,
  formatJidLabel,
  isCallMediaType,
  isSameWhatsAppUser,
} from '../lib/api';
import { Avatar, invalidateAvatarCache } from './Avatar';

interface ContactInspectorProps {
  activeDevice: UserDevice;
  chat: ChatItem;
  messages: MessageItem[];
  senderMap: SenderAgentMap;
  onClose: () => void;
  onSaveContact: (jid: string, name: string, notes?: string | null) => Promise<void>;
  onUpdateChatPref: (
    chatJid: string,
    payload: { isPinned?: boolean; isArchived?: boolean; markedUnread?: boolean; markRead?: boolean }
  ) => void;
}

export function ContactInspector({
  activeDevice,
  chat,
  messages,
  senderMap,
  onClose,
  onSaveContact,
  onUpdateChatPref,
}: ContactInspectorProps) {
  const [copied, setCopied] = useState(false);
  const [editingContact, setEditingContact] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactNotes, setContactNotes] = useState('');
  const [savingContact, setSavingContact] = useState(false);
  const [allLabels, setAllLabels] = useState<ContactLabelItem[]>([]);
  const [assignedLabelIds, setAssignedLabelIds] = useState<string[]>([]);
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [pendingAvatarPreview, setPendingAvatarPreview] = useState<string>('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const [avatarNotice, setAvatarNotice] = useState('');
  const [groupInfo, setGroupInfo] = useState<GroupInfoRecord | null>(null);
  const [groupLoading, setGroupLoading] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const displayName = formatJidLabel(chat.jid, chat.name);
  const rawId = chat.jid.replace(/@.+$/, '');
  const isDirect = chat.jid.endsWith('@s.whatsapp.net');
  const isGroup = chat.jid.endsWith('@g.us');
  const isSelfContact = isDirect && isSameWhatsAppUser(chat.jid, activeDevice.phoneJid);
  const canChangeSelfAvatar = isSelfContact && activeDevice.canSend;

  useEffect(() => {
    if (!isGroup) {
      setGroupInfo(null);
      return;
    }
    let active = true;
    setGroupLoading(true);
    void api
      .getGroupInfo(activeDevice.gowaDeviceId, chat.jid)
      .then((res) => {
        if (active) setGroupInfo(res.group ?? null);
      })
      .catch(() => {
        if (active) setGroupInfo(null);
      })
      .finally(() => {
        if (active) setGroupLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeDevice.gowaDeviceId, chat.jid, isGroup]);

  useEffect(() => {
    setEditingContact(false);
    setContactName(displayName === rawId ? '' : displayName);
    setContactNotes(chat.contact_notes ?? '');
    setAvatarError('');
    setAvatarNotice('');
    setPendingAvatarFile(null);
    setPendingAvatarPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
  }, [chat.jid, displayName, rawId, chat.contact_notes]);

  useEffect(() => {
    return () => {
      if (pendingAvatarPreview) {
        URL.revokeObjectURL(pendingAvatarPreview);
      }
    };
  }, [pendingAvatarPreview]);

  function handleSelectAvatarFile(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAvatarError('');
    setAvatarNotice('');

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setAvatarError('Gunakan gambar JPEG, PNG, atau WebP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError('Ukuran foto maksimal 5 MB.');
      return;
    }

    if (pendingAvatarPreview) {
      URL.revokeObjectURL(pendingAvatarPreview);
    }
    setPendingAvatarFile(file);
    setPendingAvatarPreview(URL.createObjectURL(file));
  }

  function handleCancelAvatar(): void {
    if (pendingAvatarPreview) {
      URL.revokeObjectURL(pendingAvatarPreview);
    }
    setPendingAvatarFile(null);
    setPendingAvatarPreview('');
    setAvatarError('');
  }

  async function handleUploadAvatar(): Promise<void> {
    if (!pendingAvatarFile) return;
    setUploadingAvatar(true);
    setAvatarError('');
    setAvatarNotice('');
    try {
      await api.updateAvatar(activeDevice.gowaDeviceId, pendingAvatarFile);
      invalidateAvatarCache(activeDevice.gowaDeviceId, chat.jid);
      if (pendingAvatarPreview) {
        URL.revokeObjectURL(pendingAvatarPreview);
      }
      setPendingAvatarFile(null);
      setPendingAvatarPreview('');
      setAvatarNotice('Foto profil WhatsApp berhasil diperbarui.');
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Gagal mengganti foto profil');
    } finally {
      setUploadingAvatar(false);
    }
  }

  useEffect(() => {
    if (!isDirect) {
      setAllLabels([]);
      setAssignedLabelIds([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      api.listLabels(activeDevice.gowaDeviceId),
      api.listCrmContacts(activeDevice.gowaDeviceId, { search: rawId }),
    ])
      .then(([lRes, cRes]) => {
        if (cancelled) return;
        setAllLabels(lRes.labels);
        const found = cRes.contacts.find((c) => c.jid === chat.jid);
        setAssignedLabelIds(found ? found.labels.map((l) => l.id) : []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeDevice.gowaDeviceId, chat.jid, isDirect, rawId]);

  async function handleToggleLabel(labelId: string): Promise<void> {
    const has = assignedLabelIds.includes(labelId);
    const nextIds = has
      ? assignedLabelIds.filter((id) => id !== labelId)
      : [...assignedLabelIds, labelId];
    setAssignedLabelIds(nextIds);
    try {
      await api.assignContactLabels(activeDevice.gowaDeviceId, chat.jid, {
        name: displayName,
        notes: chat.contact_notes ?? null,
        labelIds: nextIds,
      });
    } catch {
      setAssignedLabelIds(assignedLabelIds);
    }
  }

  async function handleSubmitContact(e: FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = contactName.trim();
    if (!trimmed) return;
    setSavingContact(true);
    try {
      await onSaveContact(chat.jid, trimmed, contactNotes.trim() || null);
      setEditingContact(false);
    } finally {
      setSavingContact(false);
    }
  }
  const channelType = chat.jid.endsWith('@g.us')
    ? 'Grup'
    : chat.jid.endsWith('@newsletter')
      ? 'Newsletter'
      : 'Kontak Langsung';

  const sharedMedia = useMemo(() => {
    return messages
      .filter((m) => !isCallMediaType(m.media_type) && Boolean(m.media_type || m.url))
      .slice(-12)
      .reverse();
  }, [messages]);

  const activeAgents = useMemo(() => {
    const map = new Map<string, { name: string; username: string; count: number }>();
    for (const msg of messages) {
      const agent = senderMap[msg.id];
      if (agent) {
        const existing = map.get(agent.username);
        if (existing) {
          existing.count += 1;
        } else {
          map.set(agent.username, { ...agent, count: 1 });
        }
      }
    }
    return Array.from(map.values());
  }, [messages, senderMap]);

  const isUnread =
    Boolean(chat.is_unread) || Boolean(chat.marked_unread) || (chat.unread_count ?? 0) > 0;

  function handleCopy(): void {
    void navigator.clipboard?.writeText(rawId);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <aside className="hidden xl:flex w-[300px] shrink-0 flex-col bg-[var(--bg-surface)] border-l border-[var(--border-default)] h-full overflow-hidden">
      {/* Header */}
      <div className="h-[56px] px-4 flex items-center justify-between border-b border-[var(--border-default)] shrink-0">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Detail Percakapan
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel detail"
          className="p-1.5 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Identity Card */}
        <div className="flex flex-col items-center text-center pb-4 border-b border-[var(--border-default)]">
          {canChangeSelfAvatar ? (
            <div className="relative group">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleSelectAvatarFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => avatarInputRef.current?.click()}
                title="Ganti foto profil WhatsApp"
                aria-label="Ganti foto profil WhatsApp"
                className="relative rounded-lg overflow-hidden cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--primary)] disabled:opacity-60"
              >
                {pendingAvatarPreview ? (
                  <img
                    src={pendingAvatarPreview}
                    alt="Pratinjau foto profil"
                    className="h-14 w-14 shrink-0 rounded-lg object-cover bg-[var(--bg-subtle)] border border-[var(--primary)]"
                  />
                ) : (
                  <Avatar
                    deviceId={activeDevice.gowaDeviceId}
                    jid={chat.jid}
                    name={displayName}
                    size="lg"
                  />
                )}
                <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover:opacity-100 transition flex flex-col items-center justify-center text-white text-[10px] font-medium gap-0.5">
                  {uploadingAvatar ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <Camera className="h-4 w-4" />
                      <span>Ubah</span>
                    </>
                  )}
                </div>
              </button>
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => avatarInputRef.current?.click()}
                title="Ganti foto profil WhatsApp"
                aria-label="Pilih foto profil baru"
                className="absolute -bottom-1.5 -right-1.5 h-6 w-6 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white shadow flex items-center justify-center border-2 border-[var(--bg-surface)] transition cursor-pointer disabled:opacity-60"
              >
                <Camera className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <Avatar deviceId={activeDevice.gowaDeviceId} jid={chat.jid} name={displayName} size="lg" />
          )}

          {canChangeSelfAvatar && pendingAvatarFile && (
            <div className="mt-2.5 flex items-center justify-center gap-1.5">
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={handleCancelAvatar}
                className="px-2.5 py-1 rounded-md border border-[var(--border-default)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => void handleUploadAvatar()}
                className="px-3 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                {uploadingAvatar && <Loader2 className="h-3 w-3 animate-spin" />}
                Simpan Foto
              </button>
            </div>
          )}

          {avatarError && (
            <div className="mt-2 w-full rounded-md bg-rose-500/10 border border-rose-500/25 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-400">
              {avatarError}
            </div>
          )}

          {avatarNotice && (
            <div className="mt-2 w-full rounded-md bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              {avatarNotice}
            </div>
          )}

          <h3 className="mt-3 font-semibold text-[15px] leading-snug break-words max-w-full">
            {displayName}
          </h3>
          <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]">
            {channelType === 'Grup' ? (
              <Users className="h-3 w-3" />
            ) : channelType === 'Newsletter' ? (
              <Radio className="h-3 w-3" />
            ) : (
              <User className="h-3 w-3" />
            )}
            <span>{isSelfContact ? 'Kontak Sendiri (Anda)' : channelType}</span>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-xs font-mono text-[var(--text-secondary)] transition cursor-pointer"
          >
            <span className="truncate max-w-[180px]">{rawId}</span>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
            )}
          </button>

          {isDirect && !editingContact && (
            <button
              type="button"
              onClick={() => setEditingContact(true)}
              className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition cursor-pointer"
            >
              {chat.is_saved_contact ? (
                <>
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit Kontak</span>
                </>
              ) : (
                <>
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Simpan Kontak</span>
                </>
              )}
            </button>
          )}

          {isDirect && editingContact && (
            <form
              onSubmit={handleSubmitContact}
              className="mt-3 w-full text-left space-y-2 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] p-2.5"
            >
              <input
                type="text"
                required
                autoFocus
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Nama kontak..."
                className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
              <textarea
                rows={2}
                value={contactNotes}
                onChange={(e) => setContactNotes(e.target.value)}
                placeholder="Catatan (opsional, misal perusahaan/jabatan)"
                className="w-full resize-none rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingContact(false)}
                  className="px-2.5 py-1 rounded-md text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingContact}
                  className="px-3 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  {savingContact && <Loader2 className="h-3 w-3 animate-spin" />}
                  Simpan
                </button>
              </div>
            </form>
          )}

          {chat.contact_notes && !editingContact && (
            <div className="mt-2.5 w-full text-left rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] px-2.5 py-2 text-xs text-[var(--text-secondary)]">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-0.5">
                Catatan
              </span>
              {chat.contact_notes}
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
            Tindakan Cepat
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateChatPref(chat.jid, { isPinned: !chat.is_pinned })}
              className={`flex flex-col items-center gap-1 p-2 rounded-md border text-[11px] font-medium transition cursor-pointer ${
                chat.is_pinned
                  ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {chat.is_pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
              <span>{chat.is_pinned ? 'Unpin' : 'Sematkan'}</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateChatPref(chat.jid, { isArchived: !chat.archived })}
              className={`flex flex-col items-center gap-1 p-2 rounded-md border text-[11px] font-medium transition cursor-pointer ${
                chat.archived
                  ? 'bg-[var(--primary-soft)] border-[var(--primary-border)] text-[var(--primary)]'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {chat.archived ? (
                <ArchiveRestore className="h-4 w-4" />
              ) : (
                <Archive className="h-4 w-4" />
              )}
              <span>{chat.archived ? 'Buka Arsip' : 'Arsipkan'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateChatPref(
                  chat.jid,
                  isUnread ? { markRead: true, markedUnread: false } : { markedUnread: true }
                )
              }
              className={`flex flex-col items-center gap-1 p-2 rounded-md border text-[11px] font-medium transition cursor-pointer ${
                isUnread
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {isUnread ? <MailOpen className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
              <span>{isUnread ? 'Dibaca' : 'Unread'}</span>
            </button>
          </div>
        </div>

        {/* Contact Labels */}
        {isDirect && (
          <div className="space-y-2 pt-1 border-t border-[var(--border-default)]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Label Kontak</span>
            </div>
            {allLabels.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)]">
                Belum ada label. Buat label di menu Kontak &amp; Label.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {allLabels.map((l) => {
                  const active = assignedLabelIds.includes(l.id);
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => void handleToggleLabel(l.id)}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                        active
                          ? 'text-white border-transparent'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                      }`}
                      style={active ? { backgroundColor: l.color } : undefined}
                    >
                      {active ? '✓ ' : '+ '}
                      {l.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Metadata */}
        <div className="space-y-2 pt-1 border-t border-[var(--border-default)]">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Informasi
          </div>
          <dl className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Perangkat</dt>
              <dd className="font-medium truncate">{activeDevice.label}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Aktivitas Terakhir</dt>
              <dd className="font-medium tabular-nums">{formatChatTime(chat.last_message_time)}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Total Pesan Dimuat</dt>
              <dd className="font-medium tabular-nums">{messages.length}</dd>
            </div>
          </dl>
        </div>

        {/* Group Participants */}
        {isGroup && (
          <div className="space-y-2 pt-2 border-t border-[var(--border-default)]">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-[var(--primary)]" />
                <span>Peserta Grup</span>
              </span>
              {groupInfo && (
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {groupInfo.participantCount}
                </span>
              )}
            </div>

            {groupInfo?.topic && (
              <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-subtle)] rounded-md px-2.5 py-2 whitespace-pre-wrap break-words">
                {groupInfo.topic}
              </p>
            )}

            {groupLoading ? (
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] py-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Memuat daftar peserta...</span>
              </div>
            ) : groupInfo && groupInfo.participants.length > 0 ? (
              <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                {groupInfo.participants.map((p) => (
                  <div
                    key={p.jid}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-subtle)] text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{p.name}</div>
                      <div className="text-[10.5px] text-[var(--text-muted)] font-mono truncate">
                        {p.jid.replace(/@.+$/, '')}
                      </div>
                    </div>
                    {(p.isSuperAdmin || p.isAdmin) && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold shrink-0">
                        {p.isSuperAdmin ? 'Pemilik' : 'Admin'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-[var(--text-muted)] py-1">
                Daftar peserta belum tersedia dari GOWA.
              </div>
            )}
          </div>
        )}

        {/* Active Agents */}
        {activeAgents.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[var(--border-default)]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <UserCheck className="h-3.5 w-3.5 text-[var(--primary)]" />
              <span>Agen yang Membalas</span>
            </div>
            <div className="space-y-1.5">
              {activeAgents.map((agent) => (
                <div
                  key={agent.username}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-[var(--bg-subtle)] text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{agent.name}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">@{agent.username}</div>
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-[var(--primary-soft)] text-[var(--primary)] font-semibold tabular-nums text-[11px]">
                    {agent.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Shared Media & Files */}
        <div className="space-y-2 pt-2 border-t border-[var(--border-default)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Media & Dokumen
            </span>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {sharedMedia.length}
            </span>
          </div>

          {sharedMedia.length === 0 ? (
            <div className="text-xs text-[var(--text-muted)] py-2">
              Belum ada media di pesan yang dimuat.
            </div>
          ) : (
            <div className="space-y-1.5">
              {sharedMedia.map((m) => {
                const targetJid = m.chat_jid || chat.jid;
                const dlUrl = buildMessageMediaUrl(activeDevice.gowaDeviceId, m.id, targetJid, {
                  filename: m.filename,
                  download: true,
                });
                const isImg = (m.media_type || '').toLowerCase().includes('image');
                return (
                  <a
                    key={m.id}
                    href={dlUrl}
                    download={m.filename || true}
                    className="flex items-center gap-2.5 px-2.5 py-2 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-transparent hover:border-[var(--border-default)] transition"
                  >
                    <div className="h-7 w-7 rounded bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
                      {isImg ? (
                        <ImageIcon className="h-3.5 w-3.5" />
                      ) : (
                        <FileText className="h-3.5 w-3.5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">
                        {m.filename || m.media_type || 'Media'}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                        {formatChatTime(m.timestamp)}
                      </div>
                    </div>
                    <Download className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                  </a>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
