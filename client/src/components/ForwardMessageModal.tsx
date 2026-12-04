import { useMemo, useState } from 'react';
import { Check, Forward, Loader2, Search, Send, Users, X } from 'lucide-react';
import type { ChatItem, MessageItem } from '../types/wa';
import { api, buildMessageMediaUrl, formatJidLabel, isCallMediaType } from '../lib/api';
import { Avatar } from './Avatar';

interface ForwardMessageModalProps {
  deviceId: string;
  chats: ChatItem[];
  messages: MessageItem[];
  onClose: () => void;
  onForwarded: () => void;
}

export function ForwardMessageModal({
  deviceId,
  chats,
  messages,
  onClose,
  onForwarded,
}: ForwardMessageModalProps) {
  const [search, setSearch] = useState('');
  const [selectedJids, setSelectedJids] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const filteredChats = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chats.filter((c) => {
      if (c.jid === 'status@broadcast') return false;
      if (!q) return true;
      const label = formatJidLabel(c.jid, c.name).toLowerCase();
      return label.includes(q) || c.jid.toLowerCase().includes(q);
    });
  }, [chats, search]);

  function toggleJid(jid: string): void {
    setSelectedJids((prev) =>
      prev.includes(jid) ? prev.filter((item) => item !== jid) : [...prev, jid]
    );
  }

  async function handleForward(): Promise<void> {
    if (selectedJids.length === 0 || messages.length === 0 || sending) return;
    setSending(true);
    setError('');
    try {
      // Cache downloaded media files once if forwarding to multiple chats
      const mediaFileCache = new Map<string, { file: File; isImage: boolean }>();

      for (const msg of messages) {
        const mediaType = (msg.media_type || '').toLowerCase();
        const hasMedia = !isCallMediaType(msg.media_type) && Boolean(mediaType || msg.url);
        if (hasMedia && !mediaFileCache.has(msg.id)) {
          const url = buildMessageMediaUrl(deviceId, msg.id, msg.chat_jid, {
            filename: msg.filename,
          });
          const res = await fetch(url, { credentials: 'include' });
          if (res.ok) {
            const blob = await res.blob();
            const isImage =
              mediaType.includes('image') || blob.type.toLowerCase().startsWith('image/');
            const filename = msg.filename || (isImage ? 'forwarded-image.jpg' : 'forwarded-file');
            mediaFileCache.set(msg.id, {
              file: new File([blob], filename, { type: blob.type || 'application/octet-stream' }),
              isImage,
            });
          }
        }
      }

      for (const targetJid of selectedJids) {
        for (const msg of messages) {
          const cachedMedia = mediaFileCache.get(msg.id);
          if (cachedMedia) {
            if (cachedMedia.isImage) {
              await api.sendImage(deviceId, targetJid, cachedMedia.file, msg.content || undefined);
            } else {
              await api.sendFile(deviceId, targetJid, cachedMedia.file, msg.content || undefined);
            }
          } else if (msg.content?.trim()) {
            await api.sendMessage(deviceId, {
              phone: targetJid,
              message: msg.content,
            });
          }
        }
      }

      onForwarded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal meneruskan pesan');
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
      >
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Forward className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">
              Teruskan {messages.length} Pesan
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-3 border-b border-[var(--border-default)] space-y-2">
          <div className="relative flex items-center">
            <Search className="h-3.5 w-3.5 absolute left-3 text-[var(--text-muted)]" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kontak atau grup tujuan..."
              className="w-full rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)] truncate">
            {messages.length === 1
              ? messages[0]!.content || messages[0]!.filename || '[Media]'
              : `${messages.length} pesan dipilih untuk diteruskan`}
          </div>

          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-2.5 py-1.5 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-default)]/50">
          {filteredChats.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)]">
              Tidak ada percakapan ditemukan.
            </div>
          ) : (
            filteredChats.map((chat) => {
              const checked = selectedJids.includes(chat.jid);
              const label = formatJidLabel(chat.jid, chat.name);
              const isGroup = chat.jid.endsWith('@g.us');
              return (
                <button
                  key={chat.jid}
                  type="button"
                  onClick={() => toggleJid(chat.jid)}
                  className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition cursor-pointer ${
                    checked ? 'bg-[var(--primary-soft)]' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span
                    className={`h-4.5 w-4.5 rounded border flex items-center justify-center shrink-0 transition ${
                      checked
                        ? 'bg-[var(--primary)] border-[var(--primary)] text-white'
                        : 'border-[var(--border-default)] bg-[var(--bg-input)]'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                  <Avatar deviceId={deviceId} jid={chat.jid} name={label} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate flex items-center gap-1.5">
                      {isGroup && <Users className="h-3 w-3 text-[var(--primary)] shrink-0" />}
                      <span className="truncate">{label}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                      {chat.jid.replace(/@.+$/, '')}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-3 border-t border-[var(--border-default)] flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/40">
          <span className="text-xs text-[var(--text-muted)]">
            {selectedJids.length} tujuan dipilih
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-[var(--border-default)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={selectedJids.length === 0 || sending}
              onClick={() => void handleForward()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>Teruskan</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
