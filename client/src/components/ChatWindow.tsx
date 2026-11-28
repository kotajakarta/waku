import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  Send,
  Paperclip,
  Image as ImageIcon,
  FileText,
  Smile,
  Reply,
  Trash2,
  X,
  Search,
  RefreshCw,
  CheckCheck,
  ArrowLeft,
  Download,
  Loader2,
  Copy,
  PanelRight,
  Inbox,
  UserPlus,
  Eye,
  Sparkles,
  BookTemplate,
} from 'lucide-react';
import type { ChatItem, MessageItem, SenderAgentMap, UserDevice } from '../types/wa';
import {
  api,
  buildMessageMediaUrl,
  formatDateDivider,
  formatJidLabel,
  formatMessageTime,
  getSenderColor,
} from '../lib/api';
import { Avatar } from './Avatar';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const EMOJI_GRID = [
  '😀', '😂', '🥰', '😎', '🤔', '😅', '🙌', '👏',
  '👍', '❤️', '🔥', '🎉', '✅', '🙏', '😢', '😮',
  '💯', '🚀', '📌', '📞', '📎', '✨', '🤝', '👌',
];

interface ChatWindowProps {
  activeDevice: UserDevice | null;
  chat: ChatItem | null;
  messages: MessageItem[];
  senderMap: SenderAgentMap;
  loading: boolean;
  showInspector: boolean;
  onToggleInspector: () => void;
  onSaveContact: (jid: string, name: string, notes?: string | null) => Promise<void>;
  onOpenTemplates: () => void;
  externalDraft?: string;
  onConsumeExternalDraft?: () => void;
  onRefreshMessages: () => void;
  onMessageSent: () => void;
  onBackMobile: () => void;
}

export function ChatWindow({
  activeDevice,
  chat,
  messages,
  senderMap,
  loading,
  showInspector,
  onToggleInspector,
  onSaveContact,
  onOpenTemplates,
  externalDraft,
  onConsumeExternalDraft,
  onRefreshMessages,
  onMessageSent,
  onBackMobile,
}: ChatWindowProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [pendingFile, setPendingFile] = useState<{
    file: File;
    kind: 'image' | 'file';
    previewUrl?: string;
  } | null>(null);
  const [caption, setCaption] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [lightboxMedia, setLightboxMedia] = useState<{
    src: string;
    downloadSrc: string;
    filename?: string;
  } | null>(null);
  const [activeReactionMsgId, setActiveReactionMsgId] = useState<string | null>(null);
  const [msgContextMenu, setMsgContextMenu] = useState<{
    msg: MessageItem;
    downloadSrc: string;
    x: number;
    y: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [quickSaveOpen, setQuickSaveOpen] = useState(false);
  const [quickSaveName, setQuickSaveName] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const orderedMessages = useMemo(() => {
    const sorted = [...messages].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    if (!searchText.trim()) return sorted;
    const q = searchText.trim().toLowerCase();
    return sorted.filter(
      (m) =>
        m.content?.toLowerCase().includes(q) ||
        m.sender_display_name?.toLowerCase().includes(q) ||
        m.filename?.toLowerCase().includes(q)
    );
  }, [messages, searchText]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat?.jid, orderedMessages.length]);

  useEffect(() => {
    if (!externalDraft || !chat) return;
    const contactName = formatJidLabel(chat.jid, chat.name);
    const phone = chat.jid.replace(/@.+$/, '');
    const filled = externalDraft
      .replace(/\{\{\s*nama\s*\}\}/gi, contactName)
      .replace(/\{\{\s*nomor\s*\}\}/gi, phone);
    setText((prev) => (prev ? `${prev}\n${filled}` : filled));
    onConsumeExternalDraft?.();
  }, [externalDraft, chat, onConsumeExternalDraft]);

  useEffect(() => {
    setReplyTo(null);
    setPendingFile(null);
    setCaption('');
    setSearchOpen(false);
    setSearchText('');
    setMsgContextMenu(null);
    setQuickSaveOpen(false);
    setQuickSaveName('');
    setErrorMsg('');
  }, [chat?.jid]);

  useEffect(() => {
    if (!msgContextMenu) return;
    const close = (): void => setMsgContextMenu(null);
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') setMsgContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [msgContextMenu]);

  function handleMessageContextMenu(
    e: MouseEvent<HTMLDivElement>,
    msg: MessageItem,
    downloadSrc: string
  ): void {
    e.preventDefault();
    const menuWidth = 230;
    const menuHeight = 240;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setActiveReactionMsgId(null);
    setMsgContextMenu({ msg, downloadSrc, x: Math.max(8, x), y: Math.max(8, y) });
  }

  if (!activeDevice || !chat) {
    return (
      <section className="hidden md:flex flex-1 flex-col items-center justify-center bg-[var(--bg-thread)] text-center px-8">
        <div className="h-14 w-14 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary-border)] flex items-center justify-center mb-4">
          <Inbox className="h-7 w-7 text-[var(--primary)]" />
        </div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          Pilih Percakapan
        </h2>
        <p className="max-w-sm text-xs text-[var(--text-muted)] mt-1.5 leading-relaxed">
          Pilih percakapan dari panel sebelah kiri untuk membaca riwayat pesan, mengunduh dokumen,
          atau membalas pelanggan secara langsung.
        </p>
      </section>
    );
  }

  const chatTitle = formatJidLabel(chat.jid, chat.name);
  const isGroup = chat.jid.endsWith('@g.us');
  const isNewsletter = chat.jid.endsWith('@newsletter');
  const canSend = activeDevice.canSend;

  async function handleSendText(): Promise<void> {
    if (!activeDevice || !chat || !canSend) return;
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setErrorMsg('');
    try {
      await api.sendMessage(activeDevice.gowaDeviceId, {
        phone: chat.jid,
        message: trimmed,
        reply_message_id: replyTo?.id,
      });
      setText('');
      setReplyTo(null);
      setShowEmoji(false);
      onMessageSent();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim pesan');
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendText();
    }
  }

  function handleFileSelected(e: ChangeEvent<HTMLInputElement>, kind: 'image' | 'file'): void {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setShowAttachMenu(false);
    const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined;
    setPendingFile({ file, kind, previewUrl });
    setCaption('');
  }

  async function handleSendPendingFile(): Promise<void> {
    if (!activeDevice || !chat || !pendingFile || sending) return;
    setSending(true);
    setErrorMsg('');
    try {
      if (pendingFile.kind === 'image') {
        await api.sendImage(
          activeDevice.gowaDeviceId,
          chat.jid,
          pendingFile.file,
          caption || undefined
        );
      } else {
        await api.sendFile(
          activeDevice.gowaDeviceId,
          chat.jid,
          pendingFile.file,
          caption || undefined
        );
      }
      if (pendingFile.previewUrl) URL.revokeObjectURL(pendingFile.previewUrl);
      setPendingFile(null);
      setCaption('');
      onMessageSent();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim media');
    } finally {
      setSending(false);
    }
  }

  async function handleReact(messageId: string, emoji: string): Promise<void> {
    if (!activeDevice || !chat || !canSend) return;
    setActiveReactionMsgId(null);
    try {
      await api.reactMessage(activeDevice.gowaDeviceId, messageId, chat.jid, emoji);
      onRefreshMessages();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memberi reaksi');
    }
  }

  async function handleRevoke(messageId: string): Promise<void> {
    if (!activeDevice || !chat || !canSend) return;
    if (!window.confirm('Hapus pesan ini untuk semua orang?')) return;
    try {
      await api.revokeMessage(activeDevice.gowaDeviceId, messageId, chat.jid);
      onRefreshMessages();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus pesan');
    }
  }

  async function handleAiDraftReply(): Promise<void> {
    if (!chat || aiDrafting) return;
    setAiDrafting(true);
    setErrorMsg('');
    try {
      const recent = orderedMessages
        .slice(-8)
        .filter((m) => m.content)
        .map((m) => ({
          sender: m.is_from_me ? 'Admin' : m.sender_display_name || chatTitle,
          text: m.content,
        }));
      const res = await api.generateAi({
        mode: text.trim() ? 'rewrite' : 'reply',
        prompt: text.trim()
          ? text.trim()
          : `Buat balasan sopan dan ringkas untuk ${chatTitle} berdasarkan pesan terakhir.`,
        contextMessages: recent,
      });
      setText(res.output);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat draf AI');
    } finally {
      setAiDrafting(false);
    }
  }

  let lastDateKey = '';

  return (
    <section className="flex-1 flex flex-col h-full min-w-0 bg-[var(--bg-thread)] relative">
      {/* Thread Header */}
      <header className="h-[56px] px-4 flex items-center justify-between bg-[var(--bg-surface)] border-b border-[var(--border-default)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Kembali ke daftar percakapan"
            className="md:hidden p-1.5 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <Avatar deviceId={activeDevice.gowaDeviceId} jid={chat.jid} name={chatTitle} size="sm" />
          <div className="min-w-0">
            <div className="font-semibold text-sm truncate flex items-center gap-2">
              <span className="truncate">{chatTitle}</span>
              <span className="hidden sm:inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-default)]">
                {isGroup ? 'Grup' : isNewsletter ? 'Newsletter' : 'Kontak'}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] font-mono truncate">
              {chat.jid.replace(/@.+$/, '')}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {!isGroup && !isNewsletter && !chat.is_saved_contact && (
            <button
              type="button"
              onClick={() => {
                setQuickSaveName(chatTitle === chat.jid.replace(/@.+$/, '') ? '' : chatTitle);
                setQuickSaveOpen((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white text-xs font-medium transition cursor-pointer mr-1"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Simpan Kontak</span>
            </button>
          )}
          {searchOpen ? (
            <div className="flex items-center bg-[var(--bg-subtle)] rounded-md px-2.5 py-1 border border-[var(--border-default)]">
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)] mr-1.5" />
              <input
                type="text"
                autoFocus
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Cari pesan..."
                className="bg-transparent text-xs outline-none w-36"
              />
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchText('');
                }}
                className="ml-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Cari dalam percakapan"
              title="Cari pesan"
              className="p-2 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onRefreshMessages}
            aria-label="Muat ulang pesan"
            title="Muat ulang pesan"
            className="p-2 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onToggleInspector}
            aria-label="Toggle detail percakapan"
            title={showInspector ? 'Sembunyikan detail' : 'Tampilkan detail'}
            className={`hidden xl:flex p-2 rounded-md transition cursor-pointer ${
              showInspector
                ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <PanelRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {quickSaveOpen && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quickSaveName.trim()) return;
            setQuickSaving(true);
            try {
              await onSaveContact(chat.jid, quickSaveName.trim());
              setQuickSaveOpen(false);
            } finally {
              setQuickSaving(false);
            }
          }}
          className="px-4 py-2.5 bg-[var(--accent-soft)] border-b border-[var(--accent-border)] flex flex-wrap items-center gap-2"
        >
          <span className="text-xs font-medium text-[var(--accent)]">
            Simpan {chat.jid.replace(/@.+$/, '')} sebagai:
          </span>
          <input
            type="text"
            required
            autoFocus
            value={quickSaveName}
            onChange={(e) => setQuickSaveName(e.target.value)}
            placeholder="Masukkan nama kontak..."
            className="flex-1 min-w-[180px] rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1 text-xs outline-none focus:border-[var(--primary)]"
          />
          <button
            type="submit"
            disabled={quickSaving}
            className="px-3 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {quickSaving ? 'Menyimpan...' : 'Simpan'}
          </button>
          <button
            type="button"
            onClick={() => setQuickSaveOpen(false)}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      {errorMsg && (
        <div className="bg-rose-500/10 border-b border-rose-500/25 px-4 py-2 text-xs text-rose-600 dark:text-rose-400 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Messages Stream (Clean Enterprise Canvas) */}
      <div
        className="flex-1 overflow-y-auto px-4 md:px-8 py-5 space-y-2"
        onScroll={() => setMsgContextMenu(null)}
      >
        {loading && orderedMessages.length === 0 ? (
          <div className="flex justify-center py-10">
            <span className="px-3.5 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] text-xs text-[var(--text-muted)]">
              Memuat pesan...
            </span>
          </div>
        ) : orderedMessages.length === 0 ? (
          <div className="flex justify-center py-10">
            <span className="px-3.5 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] text-xs text-[var(--text-muted)]">
              Belum ada pesan di percakapan ini.
            </span>
          </div>
        ) : (
          orderedMessages.map((msg) => {
            const dateKey = new Date(msg.timestamp).toDateString();
            const showDate = dateKey !== lastDateKey;
            lastDateKey = dateKey;

            const isOut = Boolean(msg.is_from_me);
            const senderLabel = msg.sender_display_name || msg.sender_jid?.replace(/@.+$/, '') || '';
            const agent = senderMap[msg.id];
            const mediaType = (msg.media_type || '').toLowerCase();
            const hasMedia = Boolean(mediaType || msg.url);
            const targetChatJid = msg.chat_jid || chat.jid;
            const mediaSrc = hasMedia
              ? buildMessageMediaUrl(activeDevice.gowaDeviceId, msg.id, targetChatJid, {
                  filename: msg.filename,
                })
              : '';
            const downloadSrc = hasMedia
              ? buildMessageMediaUrl(activeDevice.gowaDeviceId, msg.id, targetChatJid, {
                  filename: msg.filename,
                  download: true,
                })
              : '';

            return (
              <div key={msg.id}>
                {showDate && (
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 h-px bg-[var(--border-default)]" />
                    <span className="text-[11px] font-medium text-[var(--text-muted)] uppercase tracking-wider">
                      {formatDateDivider(msg.timestamp)}
                    </span>
                    <div className="flex-1 h-px bg-[var(--border-default)]" />
                  </div>
                )}

                <div className={`flex group ${isOut ? 'justify-end' : 'justify-start'} mb-1.5`}>
                  <div className="relative max-w-[82%] md:max-w-[68%]">
                    {/* Hover quick actions */}
                    {canSend && (
                      <div
                        className={`opacity-0 group-hover:opacity-100 transition-opacity absolute top-1 z-10 flex items-center gap-0.5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-md px-1 py-0.5 shadow-sm ${
                          isOut ? '-left-24' : '-right-20'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setReplyTo(msg)}
                          title="Balas"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                        >
                          <Reply className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveReactionMsgId(activeReactionMsgId === msg.id ? null : msg.id)
                          }
                          title="Reaksi"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                        >
                          <Smile className="h-3.5 w-3.5" />
                        </button>
                        {isOut && (
                          <button
                            type="button"
                            onClick={() => void handleRevoke(msg.id)}
                            title="Hapus untuk semua"
                            className="p-1 rounded hover:bg-rose-500/15 text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {/* Quick Reaction Bar */}
                    {activeReactionMsgId === msg.id && (
                      <div
                        className={`absolute -top-10 z-20 flex items-center gap-1 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-full px-2 py-1 shadow-lg ${
                          isOut ? 'right-0' : 'left-0'
                        }`}
                      >
                        {QUICK_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void handleReact(msg.id, emoji)}
                            className="text-base hover:scale-125 transition cursor-pointer"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Modern Enterprise Message Card */}
                    <div
                      onContextMenu={(e) => handleMessageContextMenu(e, msg, downloadSrc)}
                      className={`rounded-lg px-3.5 py-2 text-[13.8px] leading-[1.45] break-words ${
                        isOut
                          ? 'bg-[var(--bubble-out)] text-[var(--bubble-out-fg)] shadow-xs'
                          : 'bg-[var(--bubble-in)] text-[var(--text-primary)] border border-[var(--bubble-in-border)]'
                      }`}
                    >
                      {!isOut && isGroup && senderLabel && (
                        <div
                          className="text-xs font-semibold mb-1 truncate"
                          style={{ color: getSenderColor(msg.sender_jid || senderLabel) }}
                        >
                          {senderLabel}
                        </div>
                      )}

                      {/* Media Rendering */}
                      {mediaSrc && mediaType.includes('once') && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxMedia({
                              src: mediaSrc,
                              downloadSrc,
                              filename: msg.filename || 'view-once.jpg',
                            })
                          }
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-md mb-1.5 text-xs font-medium border transition cursor-pointer ${
                            isOut
                              ? 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                              : 'bg-[var(--accent-soft)] hover:bg-[var(--accent)]/20 border-[var(--accent-border)] text-[var(--accent)]'
                          }`}
                        >
                          <Eye className="h-4 w-4 shrink-0" />
                          <span>Foto Sekali Lihat — Klik untuk membuka</span>
                        </button>
                      )}

                      {mediaSrc &&
                        !mediaType.includes('once') &&
                        (mediaType.includes('image') || mediaType === 'sticker') && (
                        <img
                          src={mediaSrc}
                          alt={msg.filename || 'media'}
                          onClick={() =>
                            setLightboxMedia({
                              src: mediaSrc,
                              downloadSrc,
                              filename: msg.filename,
                            })
                          }
                          className="max-h-72 rounded-md mb-1.5 cursor-pointer object-contain bg-black/10"
                        />
                      )}

                      {mediaSrc && !mediaType.includes('once') && mediaType.includes('video') && (
                        <video
                          src={mediaSrc}
                          controls
                          className="max-h-72 rounded-md mb-1.5 bg-black"
                        />
                      )}

                      {mediaSrc && !mediaType.includes('once') && mediaType.includes('audio') && (
                        <audio src={mediaSrc} controls className="max-w-full mb-1.5" />
                      )}

                      {mediaSrc &&
                        mediaType &&
                        !mediaType.includes('once') &&
                        !mediaType.includes('image') &&
                        mediaType !== 'sticker' &&
                        !mediaType.includes('video') &&
                        !mediaType.includes('audio') && (
                          <a
                            href={downloadSrc}
                            download={msg.filename || true}
                            className={`flex items-center gap-2.5 p-2.5 rounded-md mb-1.5 transition border ${
                              isOut
                                ? 'bg-white/10 hover:bg-white/20 border-white/15'
                                : 'bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border-[var(--border-default)]'
                            }`}
                          >
                            <FileText
                              className={`h-5 w-5 shrink-0 ${
                                isOut ? 'text-orange-300' : 'text-[var(--accent)]'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium truncate">
                                {msg.filename || 'Dokumen'}
                              </div>
                              {msg.file_length ? (
                                <div
                                  className={`text-[10px] tabular-nums ${
                                    isOut ? 'text-[var(--bubble-out-muted)]' : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  {(msg.file_length / 1024).toFixed(1)} KB
                                </div>
                              ) : null}
                            </div>
                            <Download className="h-4 w-4 shrink-0 opacity-80" />
                          </a>
                        )}

                      {/* Text Content */}
                      {msg.content && (
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      )}

                      {/* Footer: Agent Tag + Time */}
                      <div className="flex items-center justify-end gap-1.5 mt-1 select-none">
                        {agent && (
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                              isOut
                                ? 'bg-white/15 text-blue-100'
                                : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            }`}
                          >
                            {agent.name}
                          </span>
                        )}
                        <span
                          className={`text-[10.5px] tabular-nums ${
                            isOut ? 'text-[var(--bubble-out-muted)]' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {formatMessageTime(msg.timestamp)}
                        </span>
                        {isOut && <CheckCheck className="h-3.5 w-3.5 text-orange-300" />}
                      </div>
                    </div>

                    {/* Reactions */}
                    {msg.reactions && msg.reactions.length > 0 && (
                      <div
                        className={`flex gap-1 -mt-1.5 px-1.5 ${
                          isOut ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] px-1.5 py-0.5 text-xs shadow-xs">
                          {msg.reactions.map((r, idx) => (
                            <span
                              key={`${r.emoji}-${idx}`}
                              title={r.sender_display_name || r.sender_jid}
                            >
                              {r.emoji}
                            </span>
                          ))}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Pending File Bar */}
      {pendingFile && (
        <div className="mx-4 mb-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3 flex items-center gap-3 shadow-xs">
          {pendingFile.previewUrl ? (
            <img
              src={pendingFile.previewUrl}
              alt="preview"
              className="h-12 w-12 rounded-md object-cover border border-[var(--border-default)]"
            />
          ) : (
            <div className="h-12 w-12 rounded-md bg-[var(--accent-soft)] flex items-center justify-center">
              <FileText className="h-5 w-5 text-[var(--accent)]" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="text-xs font-medium truncate mb-1">{pendingFile.file.name}</div>
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Tambahkan keterangan (opsional)..."
              className="w-full rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] px-2.5 py-1 text-xs outline-none focus:border-[var(--primary)]"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              if (pendingFile.previewUrl) URL.revokeObjectURL(pendingFile.previewUrl);
              setPendingFile(null);
            }}
            className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => void handleSendPendingFile()}
            className="px-3.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-medium text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Kirim
          </button>
        </div>
      )}

      {/* Enterprise Slack/Linear-style Composer */}
      {canSend ? (
        <div className="px-4 pb-3 pt-2 bg-[var(--bg-surface)] border-t border-[var(--border-default)] relative">
          {showEmoji && (
            <div className="absolute bottom-24 left-4 z-30 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-lg p-2.5 shadow-xl grid grid-cols-8 gap-1">
              {EMOJI_GRID.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setText((prev) => prev + em)}
                  className="h-8 w-8 rounded hover:bg-[var(--bg-hover)] text-lg flex items-center justify-center cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </div>
          )}

          {showAttachMenu && (
            <div className="absolute bottom-24 left-12 z-30 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-lg py-1.5 shadow-xl w-44">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="w-full px-3.5 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <ImageIcon className="h-4 w-4 text-[var(--primary)]" />
                <span>Foto / Gambar</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full px-3.5 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <FileText className="h-4 w-4 text-[var(--accent)]" />
                <span>Dokumen / File</span>
              </button>
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => handleFileSelected(e, 'image')}
          />
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => handleFileSelected(e, 'file')}
          />

          <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary)]/15 transition overflow-hidden">
            {replyTo && (
              <div className="px-3 py-2 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] flex items-center justify-between gap-3">
                <div className="border-l-2 border-[var(--accent)] pl-2.5 min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-[var(--accent)]">
                    Membalas{' '}
                    {replyTo.is_from_me ? 'Anda' : replyTo.sender_display_name || replyTo.sender_jid}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] truncate">
                    {replyTo.content || replyTo.filename || '[Media]'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <textarea
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Tulis balasan... (Enter kirim, Shift+Enter baris baru)"
              className="w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-sm outline-none max-h-32 leading-5 placeholder:text-[var(--text-muted)]"
            />

            <div className="px-2.5 py-1.5 flex items-center justify-between border-t border-[var(--border-default)]/60 bg-[var(--bg-subtle)]/40">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmoji((v) => !v);
                    setShowAttachMenu(false);
                  }}
                  aria-label="Emoji"
                  className="p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Smile className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAttachMenu((v) => !v);
                    setShowEmoji(false);
                  }}
                  aria-label="Lampirkan file"
                  className="p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onOpenTemplates}
                  title="Sisipkan Template Chat"
                  className="px-2 py-1 rounded-md text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <BookTemplate className="h-3.5 w-3.5 text-[var(--primary)]" />
                  <span className="hidden sm:inline">Template</span>
                </button>
                <button
                  type="button"
                  disabled={aiDrafting}
                  onClick={() => void handleAiDraftReply()}
                  title={text.trim() ? 'Rapikan pesan dengan AI CLI' : 'Buat draf balasan dengan AI CLI'}
                  className="px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                >
                  {aiDrafting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {text.trim() ? 'Rapikan AI' : 'Bantu AI'}
                  </span>
                </button>
              </div>

              <button
                type="button"
                disabled={sending || !text.trim()}
                onClick={() => void handleSendText()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium transition disabled:opacity-40 cursor-pointer"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>Kirim</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="px-4 py-3 bg-[var(--bg-surface)] border-t border-[var(--border-default)] text-center text-xs text-[var(--text-muted)]">
          Mode baca saja (Read-only). Hubungi Admin untuk izin mengirim pesan pada perangkat ini.
        </div>
      )}

      {/* Message Right-Click Context Menu */}
      {msgContextMenu && (
        <div
          style={{ top: msgContextMenu.y, left: msgContextMenu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl py-1.5 text-xs select-none"
        >
          {canSend && (
            <div className="px-2.5 py-1.5 flex items-center justify-between border-b border-[var(--border-default)] mb-1">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    void handleReact(msgContextMenu.msg.id, emoji);
                    setMsgContextMenu(null);
                  }}
                  className="text-base hover:scale-125 transition cursor-pointer p-0.5"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {canSend && (
            <button
              type="button"
              onClick={() => {
                setReplyTo(msgContextMenu.msg);
                setMsgContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
            >
              <Reply className="h-3.5 w-3.5 text-[var(--primary)]" />
              <span>Balas pesan</span>
            </button>
          )}

          {msgContextMenu.msg.content && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(msgContextMenu.msg.content);
                setMsgContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>Salin teks</span>
            </button>
          )}

          {msgContextMenu.downloadSrc && (
            <a
              href={msgContextMenu.downloadSrc}
              download={msgContextMenu.msg.filename || true}
              onClick={() => setMsgContextMenu(null)}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Unduh media</span>
            </a>
          )}

          {canSend && msgContextMenu.msg.is_from_me && (
            <>
              <div className="my-1 border-t border-[var(--border-default)]" />
              <button
                type="button"
                onClick={() => {
                  const targetId = msgContextMenu.msg.id;
                  setMsgContextMenu(null);
                  void handleRevoke(targetId);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 transition cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus untuk semua</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Lightbox */}
      {lightboxMedia && (
        <div
          onClick={() => setLightboxMedia(null)}
          className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col items-center justify-center p-6 cursor-zoom-out gap-4"
        >
          <img
            src={lightboxMedia.src}
            alt={lightboxMedia.filename || 'preview'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-[90vw] rounded-lg object-contain cursor-default"
          />
          <a
            href={lightboxMedia.downloadSrc}
            download={lightboxMedia.filename || true}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-xs transition"
          >
            <Download className="h-4 w-4" />
            Unduh {lightboxMedia.filename || 'Media'}
          </a>
        </div>
      )}
    </section>
  );
}
