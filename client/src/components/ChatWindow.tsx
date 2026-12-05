import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type WheelEvent,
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
  ArrowDown,
  Download,
  Loader2,
  Copy,
  PanelRight,
  Inbox,
  UserPlus,
  Eye,
  Sparkles,
  BookTemplate,
  Forward,
  CheckSquare,
  Check,
  Clock,
  Upload,
  Pin,
  PinOff,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Film,
  Mic,
  Pencil,
  AlertCircle,
  RotateCcw,
  RotateCw,
  PhoneIncoming,
  PhoneOutgoing,
  Pause,
  Play,
  Square,
  Maximize2,
} from 'lucide-react';
import type {
  ChatItem,
  GroupParticipantItem,
  MessageItem,
  PinnedMessageRecord,
  SenderAgentMap,
  TypingPresenceState,
  UserDevice,
} from '../types/wa';
import {
  api,
  buildMessageMediaUrl,
  formatDateDivider,
  formatJidLabel,
  formatMessageTime,
  getSenderColor,
  isCallMediaType,
} from '../lib/api';
import { renderWhatsAppText } from '../lib/whatsappFormat';
import { isRetryableSendError, type OutboxItem } from '../lib/outbox';
import { buildMediaCacheKey } from '../lib/mediaCache';
import {
  extractWaveformPeaks,
  fallbackWaveformBars,
  formatAudioDuration,
  normalizeVoiceNoteBlob,
} from '../lib/audioUtils';
import { Avatar } from './Avatar';
import { CachedAudioPlayer } from './CachedAudioPlayer';
import { CachedImage } from './CachedImage';
import { CachedVideoPlayer } from './CachedVideoPlayer';
import { EmojiPicker } from './EmojiPicker';
import {
  PdfPreviewModal,
  formatFileSize,
  isPdfDocument,
  type PdfPreviewTarget,
} from './PdfPreviewModal';
import { ForwardMessageModal } from './ForwardMessageModal';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_PENDING_FILES = 10;

interface PendingAttachment {
  id: string;
  file: File;
  kind: 'image' | 'video' | 'file';
  previewUrl?: string;
}

interface ChatWindowProps {
  currentUserId: string;
  activeDevice: UserDevice | null;
  chats: ChatItem[];
  chat: ChatItem | null;
  messages: MessageItem[];
  senderMap: SenderAgentMap;
  loading: boolean;
  hasMoreMessages?: boolean;
  loadingOlder?: boolean;
  onLoadOlderMessages?: () => void;
  showInspector: boolean;
  onToggleInspector: () => void;
  onSaveContact: (jid: string, name: string, notes?: string | null) => Promise<void>;
  onOpenTemplates: () => void;
  externalDraft?: string;
  onConsumeExternalDraft?: () => void;
  onRefreshMessages: () => void;
  onMessageSent: () => void;
  onOptimisticMessage?: (msg: MessageItem) => void;
  onOptimisticRevert?: (tempId: string) => void;
  outboxItems?: OutboxItem[];
  onEnqueueOutbox?: (item: OutboxItem) => void;
  onRetryOutbox?: (id: string) => void;
  onDiscardOutbox?: (id: string) => void;
  typingState?: TypingPresenceState;
  receiptMap?: Record<string, 'sent' | 'delivered' | 'read'>;
  jumpToMessageId?: string | null;
  onConsumeJumpToMessage?: () => void;
  onBackMobile: () => void;
}

function getDraftKey(deviceId: string, chatJid: string): string {
  return `waku_draft:${deviceId}:${chatJid}`;
}

function loadDraft(deviceId: string, chatJid: string): string {
  try {
    return localStorage.getItem(getDraftKey(deviceId, chatJid)) ?? '';
  } catch {
    return '';
  }
}

function saveDraft(deviceId: string, chatJid: string, value: string): void {
  try {
    const key = getDraftKey(deviceId, chatJid);
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
    window.dispatchEvent(
      new CustomEvent('waku:draft-changed', {
        detail: { deviceId, chatJid, value },
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function ChatWindow({
  currentUserId,
  activeDevice,
  chats,
  chat,
  messages,
  senderMap,
  loading,
  hasMoreMessages = false,
  loadingOlder = false,
  onLoadOlderMessages,
  showInspector,
  onToggleInspector,
  onSaveContact,
  onOpenTemplates,
  externalDraft,
  onConsumeExternalDraft,
  onRefreshMessages,
  onMessageSent,
  onOptimisticMessage,
  onOptimisticRevert,
  outboxItems,
  onEnqueueOutbox,
  onRetryOutbox,
  onDiscardOutbox,
  typingState,
  receiptMap,
  jumpToMessageId,
  onConsumeJumpToMessage,
  onBackMobile,
}: ChatWindowProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageItem | null>(null);
  const [groupParticipants, setGroupParticipants] = useState<GroupParticipantItem[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordingLevels, setRecordingLevels] = useState<number[]>(() =>
    Array.from({ length: 24 }, () => 0.18)
  );
  const [voiceDraft, setVoiceDraft] = useState<{
    blob: Blob;
    ext: string;
    url: string;
    durationSec: number;
    bars: number[];
  } | null>(null);
  const [voiceDraftPlaying, setVoiceDraftPlaying] = useState(false);
  const [voiceDraftCurrentTime, setVoiceDraftCurrentTime] = useState(0);
  const voiceDraftRef = useRef<typeof voiceDraft>(null);
  voiceDraftRef.current = voiceDraft;
  const voiceDraftAudioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingAnalyserRef = useRef<AnalyserNode | null>(null);
  const recordingAudioCtxRef = useRef<AudioContext | null>(null);
  const recordingRafRef = useRef<number | null>(null);
  const recordingPausedRef = useRef(false);
  recordingPausedRef.current = recordingPaused;
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [caption, setCaption] = useState('');
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    percent: number;
    filename: string;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [lightboxMedia, setLightboxMedia] = useState<{
    messageId?: string;
    src: string;
    downloadSrc: string;
    filename?: string;
  } | null>(null);
  const [pdfPreview, setPdfPreview] = useState<PdfPreviewTarget | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxRotation, setLightboxRotation] = useState(0);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanningLightbox, setIsPanningLightbox] = useState(false);
  const lightboxViewportRef = useRef<HTMLDivElement | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const panMovedRef = useRef(false);

  const clampLightboxPan = useCallback(
    (nextX: number, nextY: number, zoom: number): { x: number; y: number } => {
      if (zoom <= 1) return { x: 0, y: 0 };
      const viewport = lightboxViewportRef.current;
      const img = lightboxImgRef.current;
      if (!viewport || !img) return { x: nextX, y: nextY };
      const vw = viewport.clientWidth;
      const vh = viewport.clientHeight;
      const iw = img.offsetWidth;
      const ih = img.offsetHeight;
      if (vw <= 0 || vh <= 0 || iw <= 0 || ih <= 0) {
        return { x: nextX, y: nextY };
      }
      const isRotatedQuarter = Math.abs(lightboxRotation) % 180 === 90;
      const effectiveW = isRotatedQuarter ? ih : iw;
      const effectiveH = isRotatedQuarter ? iw : ih;
      const maxX = Math.max(0, (effectiveW * zoom - vw) / 2);
      const maxY = Math.max(0, (effectiveH * zoom - vh) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, nextX)),
        y: Math.min(maxY, Math.max(-maxY, nextY)),
      };
    },
    [lightboxRotation]
  );

  const resetLightboxTransform = useCallback((): void => {
    setLightboxZoom(1);
    setLightboxRotation(0);
    setLightboxPan({ x: 0, y: 0 });
    setIsPanningLightbox(false);
    panStartRef.current = null;
    panMovedRef.current = false;
  }, []);

  const rotateLightbox = useCallback((deltaDeg: number): void => {
    setLightboxRotation((prev) => prev + deltaDeg);
    setLightboxPan({ x: 0, y: 0 });
  }, []);

  const updateLightboxZoom = useCallback(
    (nextZoom: number): void => {
      const clamped = Math.min(4, Math.max(1, Number(nextZoom.toFixed(2))));
      setLightboxZoom(clamped);
      if (clamped <= 1) {
        setLightboxPan({ x: 0, y: 0 });
        setIsPanningLightbox(false);
        panStartRef.current = null;
      } else {
        setLightboxPan((prev) => clampLightboxPan(prev.x, prev.y, clamped));
      }
    },
    [clampLightboxPan]
  );

  const handleLightboxPointerDown = useCallback(
    (e: PointerEvent<HTMLImageElement>): void => {
      if (lightboxZoom <= 1) return;
      if (e.button !== 0 && e.pointerType !== 'touch') return;
      e.preventDefault();
      e.stopPropagation();
      panStartRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: lightboxPan.x,
        originY: lightboxPan.y,
      };
      panMovedRef.current = false;
      setIsPanningLightbox(true);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    [lightboxPan.x, lightboxPan.y, lightboxZoom]
  );

  const handleLightboxPointerMove = useCallback(
    (e: PointerEvent<HTMLImageElement>): void => {
      const start = panStartRef.current;
      if (!start || start.pointerId !== e.pointerId) return;
      const dx = e.clientX - start.startX;
      const dy = e.clientY - start.startY;
      if (Math.hypot(dx, dy) > 4) {
        panMovedRef.current = true;
      }
      setLightboxPan(clampLightboxPan(start.originX + dx, start.originY + dy, lightboxZoom));
    },
    [clampLightboxPan, lightboxZoom]
  );

  const handleLightboxPointerEnd = useCallback((e: PointerEvent<HTMLImageElement>): void => {
    if (panStartRef.current?.pointerId === e.pointerId) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      panStartRef.current = null;
      setIsPanningLightbox(false);
    }
  }, []);

  const handleLightboxWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>): void => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.5 : -0.5;
      updateLightboxZoom(lightboxZoom + delta);
    },
    [lightboxZoom, updateLightboxZoom]
  );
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
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());
  const [forwardMessages, setForwardMessages] = useState<MessageItem[] | null>(null);
  const [pinnedMessages, setPinnedMessages] = useState<PinnedMessageRecord[]>([]);
  const [pinnedDrawerOpen, setPinnedDrawerOpen] = useState(false);
  const [pinnedSearch, setPinnedSearch] = useState('');
  const [activePinIndex, setActivePinIndex] = useState(0);
  const [pinningMsgId, setPinningMsgId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const streamContentRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);
  const isNearBottomRef = useRef(true);
  const prevChatJidRef = useRef<string | null>(null);
  const prevMessagesRef = useRef<MessageItem[] | null>(null);
  const pendingInitialScrollRef = useRef<string | null>(null);
  const loadingOlderRef = useRef(loadingOlder);
  loadingOlderRef.current = loadingOlder;
  const jumpToMessageIdRef = useRef(jumpToMessageId);
  jumpToMessageIdRef.current = jumpToMessageId;
  const lastScrollTopRef = useRef(0);
  const autoScrollingUntilRef = useRef(0);
  const typingActiveRef = useRef(false);
  const lastTypingSentRef = useRef(0);
  const typingStopTimerRef = useRef<number | null>(null);
  const pendingFilesRef = useRef<PendingAttachment[]>([]);
  pendingFilesRef.current = pendingFiles;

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

  const chatOutbox = useMemo(
    () =>
      chat
        ? (outboxItems ?? [])
            .filter((item) => item.chatJid === chat.jid)
            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        : [],
    [outboxItems, chat]
  );

  const messagesById = useMemo(() => {
    const map = new Map<string, MessageItem>();
    for (const m of messages) {
      map.set(m.id, m);
    }
    return map;
  }, [messages]);

  const stopTypingPresence = useCallback(
    (deviceId?: string, chatJid?: string): void => {
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (typingActiveRef.current && deviceId && chatJid) {
        typingActiveRef.current = false;
        void api.sendChatPresence(deviceId, chatJid, 'stop').catch(() => undefined);
      }
    },
    []
  );

  const revokeAllPendingFiles = useCallback((items: PendingAttachment[]): void => {
    for (const item of items) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
  }, []);

  const firstMessageId = orderedMessages[0]?.id ?? null;
  const lastMessageId = orderedMessages[orderedMessages.length - 1]?.id ?? null;

  const scrollToBottomInstant = useCallback((): void => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  // Scroll to bottom when switching chat, after initial messages arrive, or when new messages arrive while user is near bottom
  useLayoutEffect(() => {
    const currentJid = chat?.jid ?? null;
    const chatChanged = prevChatJidRef.current !== currentJid;
    const messagesRefChanged = prevMessagesRef.current !== messages;
    prevChatJidRef.current = currentJid;
    prevMessagesRef.current = messages;

    if (!currentJid) {
      pendingInitialScrollRef.current = null;
      return;
    }

    if (chatChanged) {
      pendingInitialScrollRef.current = jumpToMessageId ? null : currentJid;
      isNearBottomRef.current = true;
      setShowScrollBottom(false);
    }

    if (jumpToMessageId) {
      pendingInitialScrollRef.current = null;
      return;
    }

    if (pendingInitialScrollRef.current === currentJid) {
      scrollToBottomInstant();
      const hasFreshMessagesForChat =
        !loading && orderedMessages.length > 0 && (!chatChanged || messagesRefChanged);
      if (hasFreshMessagesForChat) {
        pendingInitialScrollRef.current = null;
      }
      return;
    }

    if (isNearBottomRef.current && !loadingOlder) {
      autoScrollingUntilRef.current = Date.now() + 450;
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [
    chat?.jid,
    messages,
    firstMessageId,
    lastMessageId,
    orderedMessages.length,
    chatOutbox.length,
    loading,
    loadingOlder,
    jumpToMessageId,
    scrollToBottomInstant,
  ]);

  // Keep viewport pinned to bottom when async media (images/videos) finishes loading and expands content height
  useEffect(() => {
    const contentEl = streamContentRef.current;
    if (!contentEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (
        !isNearBottomRef.current ||
        loadingOlderRef.current ||
        jumpToMessageIdRef.current
      ) {
        return;
      }
      scrollToBottomInstant();
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [chat?.jid, activeDevice?.gowaDeviceId, scrollToBottomInstant]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [text]);

  // Apply external template draft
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

  // Reset per-chat state & restore saved draft when changing active chat
  useEffect(() => {
    const deviceId = activeDevice?.gowaDeviceId;
    const chatJid = chat?.jid;

    revokeAllPendingFiles(pendingFilesRef.current);
    setPendingFiles([]);
    handleCancelRecording();
    clearVoiceDraft();
    setCaption('');
    setReplyTo(null);
    setSearchOpen(false);
    setSearchText('');
    setMsgContextMenu(null);
    setQuickSaveOpen(false);
    setQuickSaveName('');
    setErrorMsg('');
    setSelectMode(false);
    setSelectedMsgIds(new Set());
    setPinnedDrawerOpen(false);
    setPinnedSearch('');
    setActivePinIndex(0);
    setIsDragging(false);
    dragCounterRef.current = 0;

    if (deviceId && chatJid) {
      setText(loadDraft(deviceId, chatJid));
    } else {
      setText('');
    }

    return () => {
      if (deviceId && chatJid) {
        stopTypingPresence(deviceId, chatJid);
      }
    };
  }, [activeDevice?.gowaDeviceId, chat?.jid, revokeAllPendingFiles, stopTypingPresence]);

  // Load pinned messages for active chat
  useEffect(() => {
    setMentionQuery(null);
    if (!activeDevice || !chat || !chat.jid.endsWith('@g.us')) {
      setGroupParticipants([]);
      return;
    }
    let active = true;
    void api
      .getGroupInfo(activeDevice.gowaDeviceId, chat.jid)
      .then((res) => {
        if (active) setGroupParticipants(res.group?.participants ?? []);
      })
      .catch(() => {
        if (active) setGroupParticipants([]);
      });
    return () => {
      active = false;
    };
  }, [activeDevice?.gowaDeviceId, chat?.jid]);

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null || !chat?.jid.endsWith('@g.us')) return [];
    // Merge fetched participants with recent senders from loaded messages as fallback
    const map = new Map<string, GroupParticipantItem>();
    for (const p of groupParticipants) {
      if (p.jid) map.set(p.jid, p);
    }
    for (const m of messages) {
      if (!m.is_from_me && m.sender_jid && !map.has(m.sender_jid)) {
        map.set(m.sender_jid, {
          jid: m.sender_jid,
          name: m.sender_display_name || m.sender_jid.replace(/@.+$/, ''),
          isAdmin: false,
          isSuperAdmin: false,
        });
      }
    }
    const q = mentionQuery.toLowerCase();
    return Array.from(map.values())
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.jid.replace(/@.+$/, '').toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
  }, [mentionQuery, groupParticipants, messages, chat?.jid]);

  function handleSelectMention(participant: GroupParticipantItem): void {
    const mentionTag = `@${participant.jid.replace(/@.+$/, '')} `;
    setText((prev) => prev.replace(/(^|\s)@[^\s@]*$/, `$1${mentionTag}`));
    setMentionQuery(null);
    textareaRef.current?.focus();
  }

  const fetchPinnedMessages = useCallback(async () => {
    const deviceId = activeDevice?.gowaDeviceId;
    const chatJid = chat?.jid;
    if (!deviceId || !chatJid) {
      setPinnedMessages([]);
      return;
    }
    try {
      const res = await api.listPinnedMessages(deviceId, chatJid);
      setPinnedMessages(res.pins ?? []);
    } catch {
      setPinnedMessages([]);
    }
  }, [activeDevice?.gowaDeviceId, chat?.jid]);

  useEffect(() => {
    void fetchPinnedMessages();
  }, [fetchPinnedMessages]);

  const pinnedMsgIdSet = useMemo(
    () => new Set(pinnedMessages.map((p) => p.messageId)),
    [pinnedMessages]
  );

  const filteredPinnedMessages = useMemo(() => {
    const q = pinnedSearch.trim().toLowerCase();
    if (!q) return pinnedMessages;
    return pinnedMessages.filter((p) =>
      `${p.content} ${p.senderName} ${p.filename ?? ''} ${p.note ?? ''}`.toLowerCase().includes(q)
    );
  }, [pinnedMessages, pinnedSearch]);

  // Persist draft on text change
  useEffect(() => {
    if (!activeDevice?.gowaDeviceId || !chat?.jid) return;
    saveDraft(activeDevice.gowaDeviceId, chat.jid, text);
  }, [activeDevice?.gowaDeviceId, chat?.jid, text]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      revokeAllPendingFiles(pendingFilesRef.current);
    };
  }, [revokeAllPendingFiles]);

  // Close context menu / emoji picker on outside click or Escape
  useEffect(() => {
    if (!msgContextMenu && !showEmoji && !showAttachMenu) return;
    const close = (): void => {
      setMsgContextMenu(null);
      setShowEmoji(false);
      setShowAttachMenu(false);
    };
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [msgContextMenu, showEmoji, showAttachMenu]);

  function handleMessageContextMenu(
    e: MouseEvent<HTMLDivElement>,
    msg: MessageItem,
    downloadSrc: string
  ): void {
    e.preventDefault();
    const menuWidth = 230;
    const menuHeight = 290;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setActiveReactionMsgId(null);
    setMsgContextMenu({ msg, downloadSrc, x: Math.max(8, x), y: Math.max(8, y) });
  }

  function handleStreamScroll(): void {
    setMsgContextMenu(null);
    const el = streamRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUp = el.scrollTop < lastScrollTopRef.current - 2;
    lastScrollTopRef.current = el.scrollTop;

    if (scrolledUp) {
      pendingInitialScrollRef.current = null;
      autoScrollingUntilRef.current = 0;
    }

    if (!scrolledUp && Date.now() < autoScrollingUntilRef.current) {
      return;
    }

    const nearBottom = distFromBottom < 200;
    isNearBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom);
  }

  function jumpToMessage(targetId: string): boolean {
    const el = document.getElementById(`msg-bubble-${targetId}`);
    if (!el) return false;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    window.setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
    }, 2200);
    return true;
  }

  useEffect(() => {
    if (!jumpToMessageId || !chat) return;
    const timer = window.setTimeout(() => {
      if (jumpToMessage(jumpToMessageId)) {
        onConsumeJumpToMessage?.();
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [jumpToMessageId, chat?.jid, messages.length, onConsumeJumpToMessage]);

  function enqueueFiles(
    incoming: FileList | File[],
    forcedKind?: 'image' | 'video' | 'file'
  ): void {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;

    const oversized = arr.filter((f) => f.size > MAX_UPLOAD_BYTES);
    const valid = arr.filter((f) => f.size <= MAX_UPLOAD_BYTES);
    if (oversized.length > 0) {
      setErrorMsg(
        `${oversized.length} file melebihi batas 25MB (${oversized.map((f) => f.name).join(', ')}).`
      );
    }
    if (valid.length === 0) return;

    setPendingFiles((prev) => {
      const remainingSlots = Math.max(0, MAX_PENDING_FILES - prev.length);
      if (remainingSlots === 0) {
        setErrorMsg(`Maksimal ${MAX_PENDING_FILES} lampiran sekaligus.`);
        return prev;
      }
      const slice = valid.slice(0, remainingSlots);
      const added: PendingAttachment[] = slice.map((file, idx) => {
        const mime = file.type.toLowerCase();
        const isImg =
          forcedKind === 'image' ||
          (!forcedKind && mime.startsWith('image/'));
        const isVid =
          forcedKind === 'video' ||
          (!forcedKind && mime.startsWith('video/'));
        const kind: 'image' | 'video' | 'file' = isImg ? 'image' : isVid ? 'video' : 'file';
        return {
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          kind,
          previewUrl: kind === 'image' ? URL.createObjectURL(file) : undefined,
        };
      });
      return [...prev, ...added];
    });
  }

  function removePendingFile(id: string): void {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  // Desktop keyboard shortcuts: Ctrl+F (in-chat search), Escape (cancel edit/reply/search)
  useEffect(() => {
    const onShortcut = (e: globalThis.KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (!chat) return;
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        if (lightboxMedia) {
          resetLightboxTransform();
          setLightboxMedia(null);
          return;
        }
        if (searchOpen) {
          setSearchOpen(false);
          setSearchText('');
          return;
        }
        if (editingMsg) {
          setEditingMsg(null);
          setText('');
          return;
        }
        if (replyTo) {
          setReplyTo(null);
        }
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [chat, lightboxMedia, resetLightboxTransform, searchOpen, editingMsg, replyTo]);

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

  function triggerTypingPresence(nextText: string): void {
    if (!activeDevice || !chat || !canSend) return;
    if (!nextText.trim()) {
      stopTypingPresence(activeDevice.gowaDeviceId, chat.jid);
      return;
    }
    const now = Date.now();
    if (!typingActiveRef.current || now - lastTypingSentRef.current > 4000) {
      typingActiveRef.current = true;
      lastTypingSentRef.current = now;
      void api.sendChatPresence(activeDevice.gowaDeviceId, chat.jid, 'start').catch(() => undefined);
    }
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
    }
    typingStopTimerRef.current = window.setTimeout(() => {
      stopTypingPresence(activeDevice.gowaDeviceId, chat.jid);
    }, 3000);
  }

  function handleDragEnter(e: DragEvent<HTMLElement>): void {
    if (!canSend) return;
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(e: DragEvent<HTMLElement>): void {
    if (!canSend) return;
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(e: DragEvent<HTMLElement>): void {
    if (!canSend) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLElement>): void {
    if (!canSend) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      enqueueFiles(e.dataTransfer.files);
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>): void {
    if (!canSend) return;
    const files: File[] = [];
    if (e.clipboardData?.items) {
      for (const item of Array.from(e.clipboardData.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) {
            const named =
              f.name && f.name !== 'image.png'
                ? f
                : new File([f], `clipboard-${Date.now()}.png`, {
                    type: f.type || 'image/png',
                  });
            files.push(named);
          }
        }
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      enqueueFiles(files);
    }
  }

  async function handleSendText(): Promise<void> {
    if (!activeDevice || !chat || !canSend) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    // Handle Edit Message mode
    if (editingMsg) {
      const targetMsg = editingMsg;
      setSending(true);
      setErrorMsg('');
      try {
        await api.editMessage(activeDevice.gowaDeviceId, targetMsg.id, chat.jid, trimmed);
        setEditingMsg(null);
        setText('');
        saveDraft(activeDevice.gowaDeviceId, chat.jid, '');
        onMessageSent();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal mengedit pesan');
      } finally {
        setSending(false);
      }
      return;
    }

    const currentReply = replyTo;
    const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // Cancel local typing timer without firing extra HTTP stop request (sending message ends typing in WA)
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    typingActiveRef.current = false;

    // Optimistic UI: clear input & render bubble immediately
    setText('');
    saveDraft(activeDevice.gowaDeviceId, chat.jid, '');
    setReplyTo(null);
    setShowEmoji(false);
    setErrorMsg('');

    const queueItem: OutboxItem = {
      id: tempId.replace('optimistic-', 'outbox-'),
      chatJid: chat.jid,
      message: trimmed,
      replyMessageId: currentReply?.id,
      createdAt: new Date().toISOString(),
      status: 'queued',
    };

    // Offline: queue immediately instead of attempting a request that will fail
    if (onEnqueueOutbox && typeof navigator !== 'undefined' && navigator.onLine === false) {
      onEnqueueOutbox(queueItem);
      return;
    }

    onOptimisticMessage?.({
      id: tempId,
      chat_jid: chat.jid,
      sender_jid: activeDevice.phoneJid || 'me',
      content: trimmed,
      timestamp: new Date().toISOString(),
      is_from_me: true,
      quoted_message_id: currentReply?.id,
    });

    try {
      await api.sendMessage(activeDevice.gowaDeviceId, {
        phone: chat.jid,
        message: trimmed,
        reply_message_id: currentReply?.id,
      });
      onMessageSent();
    } catch (err) {
      onOptimisticRevert?.(tempId);
      if (onEnqueueOutbox && isRetryableSendError(err)) {
        onEnqueueOutbox(queueItem);
        return;
      }
      setText((prev) => (prev ? prev : trimmed));
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim pesan');
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'ArrowUp' && !text.trim() && !editingMsg && !replyTo && canSend) {
      const lastOwnText = [...messages]
        .reverse()
        .find((m) => m.is_from_me && !m.media_type && m.content && !m.id.startsWith('optimistic-'));
      if (lastOwnText) {
        e.preventDefault();
        setEditingMsg(lastOwnText);
        setText(lastOwnText.content);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (pendingFiles.length > 0 && !text.trim()) {
        void handleSendPendingFiles();
      } else {
        void handleSendText();
      }
    }
  }

  function handleFileSelected(
    e: ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'video' | 'file'
  ): void {
    const files = e.target.files;
    if (files && files.length > 0) {
      enqueueFiles(files, kind);
    }
    e.target.value = '';
    setShowAttachMenu(false);
  }

  function clearVoiceDraft(): void {
    const existing = voiceDraftRef.current;
    if (existing?.url) {
      URL.revokeObjectURL(existing.url);
    }
    if (voiceDraftAudioRef.current) {
      voiceDraftAudioRef.current.pause();
    }
    setVoiceDraft(null);
    setVoiceDraftPlaying(false);
    setVoiceDraftCurrentTime(0);
  }

  function cleanupRecording(): void {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recordingRafRef.current !== null) {
      window.cancelAnimationFrame(recordingRafRef.current);
      recordingRafRef.current = null;
    }
    if (recordingAudioCtxRef.current) {
      void recordingAudioCtxRef.current.close().catch(() => undefined);
      recordingAudioCtxRef.current = null;
    }
    recordingAnalyserRef.current = null;
    const rec = mediaRecorderRef.current;
    if (rec) {
      try {
        rec.stream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore track stop error
      }
      mediaRecorderRef.current = null;
    }
    audioChunksRef.current = [];
    setIsRecording(false);
    setRecordingPaused(false);
    setRecordingSec(0);
    setRecordingLevels(Array.from({ length: 24 }, () => 0.18));
  }

  async function handleStartRecording(): Promise<void> {
    if (!activeDevice || !chat || !canSend || isRecording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Browser ini tidak mendukung perekaman audio (Voice Note).');
      return;
    }
    clearVoiceDraft();
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const preferredMime = MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
        ? 'audio/ogg;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      mediaRecorderRef.current = recorder;
      recorder.start(200);
      setIsRecording(true);
      setRecordingPaused(false);
      setRecordingSec(0);
      setRecordingLevels(Array.from({ length: 24 }, () => 0.18));

      void api.sendChatPresence(activeDevice.gowaDeviceId, chat.jid, 'start').catch(() => undefined);

      // Live audio waveform analyser (best-effort)
      try {
        const AudioCtxCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtxCtor) {
          const ctx = new AudioCtxCtor();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          recordingAudioCtxRef.current = ctx;
          recordingAnalyserRef.current = analyser;

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          let lastSample = 0;
          const sampleLevel = (ts: number): void => {
            if (!recordingAnalyserRef.current) return;
            if (!recordingPausedRef.current && ts - lastSample >= 85) {
              lastSample = ts;
              recordingAnalyserRef.current.getByteTimeDomainData(dataArray);
              let sumSq = 0;
              for (let i = 0; i < dataArray.length; i += 1) {
                const centered = (dataArray[i]! - 128) / 128;
                sumSq += centered * centered;
              }
              const rms = Math.sqrt(sumSq / dataArray.length);
              const level = Math.max(0.16, Math.min(1, rms * 3.8));
              setRecordingLevels((prev) => [...prev.slice(1), level]);
            }
            recordingRafRef.current = window.requestAnimationFrame(sampleLevel);
          };
          recordingRafRef.current = window.requestAnimationFrame(sampleLevel);
        }
      } catch {
        // Analyser is purely visual; ignore if unsupported
      }

      recordingTimerRef.current = window.setInterval(() => {
        if (!recordingPausedRef.current) {
          setRecordingSec((s) => s + 1);
        }
      }, 1000);
    } catch {
      setErrorMsg('Izin mikrofon ditolak atau mikrofon tidak tersedia.');
    }
  }

  function handleTogglePauseRecording(): void {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    try {
      if (rec.state === 'recording' && typeof rec.pause === 'function') {
        rec.pause();
        setRecordingPaused(true);
      } else if (rec.state === 'paused' && typeof rec.resume === 'function') {
        rec.resume();
        setRecordingPaused(false);
      }
    } catch {
      // ignore unsupported pause/resume
    }
  }

  function handleCancelRecording(): void {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    if (activeDevice && chat && isRecording) {
      void api.sendChatPresence(activeDevice.gowaDeviceId, chat.jid, 'stop').catch(() => undefined);
    }
    cleanupRecording();
  }

  function finalizeRecording(onReady: (rawBlob: Blob, fallbackSec: number) => void): void {
    const rec = mediaRecorderRef.current;
    if (!rec) {
      cleanupRecording();
      return;
    }
    const elapsedSec = recordingSec;
    rec.onstop = () => {
      const mime = rec.mimeType || 'audio/ogg';
      const blob = new Blob(audioChunksRef.current, { type: mime });
      cleanupRecording();
      if (blob.size < 200) return;
      onReady(blob, elapsedSec);
    };
    if (rec.state !== 'inactive') {
      try {
        rec.requestData();
      } catch {
        // ignore
      }
      rec.stop();
    } else {
      cleanupRecording();
    }
  }

  async function sendNormalizedVoiceBlob(
    deviceId: string,
    chatJid: string,
    rawBlob: Blob,
    preNormalized?: { blob: Blob; ext: string }
  ): Promise<void> {
    setSending(true);
    setErrorMsg('');
    const replyMessageId = replyTo?.id;
    try {
      const prepared = preNormalized ?? (await normalizeVoiceNoteBlob(rawBlob));
      await api.sendAudio(
        deviceId,
        chatJid,
        prepared.blob,
        `voice-note-${Date.now()}.${prepared.ext}`,
        undefined,
        { ptt: true, replyMessageId }
      );
      setReplyTo(null);
      clearVoiceDraft();
      onMessageSent();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim pesan suara');
    } finally {
      setSending(false);
      void api.sendChatPresence(deviceId, chatJid, 'stop').catch(() => undefined);
    }
  }

  function handleStopToPreviewRecording(): void {
    if (!activeDevice || !chat) {
      cleanupRecording();
      return;
    }
    const deviceId = activeDevice.gowaDeviceId;
    const chatJid = chat.jid;
    finalizeRecording((rawBlob, elapsedSec) => {
      void api.sendChatPresence(deviceId, chatJid, 'stop').catch(() => undefined);
      void (async () => {
        const normalized = await normalizeVoiceNoteBlob(rawBlob);
        const extracted = await extractWaveformPeaks(normalized.blob, 28);
        const url = URL.createObjectURL(normalized.blob);
        setVoiceDraft({
          blob: normalized.blob,
          ext: normalized.ext,
          url,
          durationSec:
            extracted?.durationSec ?? normalized.durationSec ?? Math.max(1, elapsedSec),
          bars: extracted?.bars ?? fallbackWaveformBars(`draft-${Date.now()}`, 28),
        });
        setVoiceDraftCurrentTime(0);
        setVoiceDraftPlaying(false);
      })();
    });
  }

  function handleSendRecording(): void {
    if (!activeDevice || !chat) {
      cleanupRecording();
      return;
    }
    const deviceId = activeDevice.gowaDeviceId;
    const chatJid = chat.jid;
    finalizeRecording((rawBlob) => {
      void sendNormalizedVoiceBlob(deviceId, chatJid, rawBlob);
    });
  }

  function handleSendVoiceDraft(): void {
    if (!activeDevice || !chat || !voiceDraft || sending) return;
    void sendNormalizedVoiceBlob(activeDevice.gowaDeviceId, chat.jid, voiceDraft.blob, {
      blob: voiceDraft.blob,
      ext: voiceDraft.ext,
    });
  }

  function handleToggleVoiceDraftPlay(): void {
    const audio = voiceDraftAudioRef.current;
    if (!audio) return;
    if (voiceDraftPlaying) {
      audio.pause();
    } else {
      void audio.play().catch(() => setVoiceDraftPlaying(false));
    }
  }

function resolveQuotedMeta(msg: MessageItem): {
  id: string;
  senderJid?: string;
  senderName?: string;
  content?: string;
} | null {
  let ctx: Record<string, unknown> | null = null;
  if (msg.context_metadata) {
    if (typeof msg.context_metadata === 'string') {
      try {
        const parsed: unknown = JSON.parse(msg.context_metadata);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          ctx = parsed as Record<string, unknown>;
        }
      } catch {
        ctx = null;
      }
    } else if (typeof msg.context_metadata === 'object' && !Array.isArray(msg.context_metadata)) {
      ctx = msg.context_metadata;
    }
  }

  const id =
    (typeof msg.quoted_message_id === 'string' && msg.quoted_message_id.trim()) ||
    (typeof ctx?.replied_to_id === 'string' && ctx.replied_to_id.trim()) ||
    (typeof ctx?.quoted_message_id === 'string' && ctx.quoted_message_id.trim()) ||
    (typeof ctx?.stanza_id === 'string' && ctx.stanza_id.trim()) ||
    '';

  if (!id) return null;

  const senderJid =
    (typeof msg.quoted_sender_jid === 'string' && msg.quoted_sender_jid.trim()) ||
    (typeof ctx?.replied_to_sender === 'string' && ctx.replied_to_sender.trim()) ||
    (typeof ctx?.quoted_sender_jid === 'string' && ctx.quoted_sender_jid.trim()) ||
    undefined;
  const senderName =
    (typeof msg.quoted_sender_name === 'string' && msg.quoted_sender_name.trim()) || undefined;
  const content =
    (typeof msg.quoted_content === 'string' && msg.quoted_content.trim()) ||
    (typeof ctx?.quoted_body === 'string' && ctx.quoted_body.trim()) ||
    (typeof ctx?.quoted_content === 'string' && ctx.quoted_content.trim()) ||
    undefined;

  return { id, senderJid, senderName, content };
}

  async function handleSendPendingFiles(): Promise<void> {
    if (!activeDevice || !chat || pendingFiles.length === 0 || sending) return;
    setSending(true);
    setErrorMsg('');
    const currentReplyId = replyTo?.id;
    try {
      const queue = [...pendingFiles];
      for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i]!;
        const itemCaption = i === 0 && caption.trim() ? caption.trim() : undefined;
        const itemReplyId = i === 0 ? currentReplyId : undefined;
        setUploadProgress({
          current: i + 1,
          total: queue.length,
          percent: 0,
          filename: item.file.name,
        });
        const onProgress = (percent: number): void => {
          setUploadProgress({
            current: i + 1,
            total: queue.length,
            percent,
            filename: item.file.name,
          });
        };
        if (item.kind === 'image') {
          await api.sendImage(
            activeDevice.gowaDeviceId,
            chat.jid,
            item.file,
            itemCaption,
            onProgress,
            itemReplyId
          );
        } else if (item.kind === 'video') {
          await api.sendVideo(
            activeDevice.gowaDeviceId,
            chat.jid,
            item.file,
            itemCaption,
            onProgress,
            itemReplyId
          );
        } else {
          await api.sendFile(
            activeDevice.gowaDeviceId,
            chat.jid,
            item.file,
            itemCaption,
            onProgress,
            itemReplyId
          );
        }
      }
      revokeAllPendingFiles(queue);
      setPendingFiles([]);
      setCaption('');
      setReplyTo(null);
      onMessageSent();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim media');
    } finally {
      setSending(false);
      setUploadProgress(null);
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

  async function handleTogglePinMessage(msg: MessageItem): Promise<void> {
    if (!activeDevice || !chat || msg.id.startsWith('optimistic-')) return;
    setPinningMsgId(msg.id);
    setErrorMsg('');
    try {
      if (pinnedMsgIdSet.has(msg.id)) {
        await api.unpinMessage(activeDevice.gowaDeviceId, chat.jid, msg.id);
        setPinnedMessages((prev) => prev.filter((p) => p.messageId !== msg.id));
        setActivePinIndex(0);
      } else {
        const senderName = msg.is_from_me
          ? senderMap[msg.id]?.name || 'Anda'
          : msg.sender_display_name || msg.sender_jid?.replace(/@.+$/, '') || chatTitle;
        const parsedTime = msg.timestamp ? new Date(msg.timestamp) : null;
        const isoTime =
          parsedTime && !Number.isNaN(parsedTime.getTime()) ? parsedTime.toISOString() : null;
        const res = await api.pinMessage(activeDevice.gowaDeviceId, chat.jid, {
          messageId: msg.id,
          senderJid: msg.sender_jid || '',
          senderName,
          content: msg.content || '',
          mediaType: msg.media_type || null,
          filename: msg.filename || null,
          messageTime: isoTime,
        });
        setPinnedMessages((prev) => [
          res.pin,
          ...prev.filter((p) => p.messageId !== res.pin.messageId),
        ]);
        setActivePinIndex(0);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui pin pesan');
    } finally {
      setPinningMsgId(null);
    }
  }

  async function handleUnpinMessageById(messageId: string): Promise<void> {
    if (!activeDevice || !chat) return;
    setPinningMsgId(messageId);
    setErrorMsg('');
    try {
      await api.unpinMessage(activeDevice.gowaDeviceId, chat.jid, messageId);
      setPinnedMessages((prev) => prev.filter((p) => p.messageId !== messageId));
      setActivePinIndex(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal melepas pin pesan');
    } finally {
      setPinningMsgId(null);
    }
  }

  function handleJumpToPinned(pin: PinnedMessageRecord): void {
    const found = jumpToMessage(pin.messageId);
    if (!found) {
      setPinnedDrawerOpen(true);
      setErrorMsg(
        'Pesan tersemat berada di riwayat lebih lama. Klik "Muat pesan lebih lama" atau baca langsung di daftar Pesan Tersemat.'
      );
    } else {
      setPinnedDrawerOpen(false);
    }
  }

  function toggleSelectMsg(msgId: string): void {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) {
        next.delete(msgId);
      } else {
        next.add(msgId);
      }
      return next;
    });
  }

  const selectedMessages = orderedMessages.filter((m) => selectedMsgIds.has(m.id));
  const selectedOwnMessages = selectedMessages.filter((m) => m.is_from_me);

  function handleCopySelected(): void {
    const joined = selectedMessages
      .map((m) => m.content)
      .filter(Boolean)
      .join('\n\n');
    if (joined) {
      void navigator.clipboard?.writeText(joined);
    }
    setSelectMode(false);
    setSelectedMsgIds(new Set());
  }

  async function handleRevokeSelected(): Promise<void> {
    if (!activeDevice || !chat || !canSend || selectedOwnMessages.length === 0) return;
    if (!window.confirm(`Hapus ${selectedOwnMessages.length} pesan Anda untuk semua orang?`)) return;
    try {
      for (const m of selectedOwnMessages) {
        await api.revokeMessage(activeDevice.gowaDeviceId, m.id, chat.jid);
      }
      setSelectMode(false);
      setSelectedMsgIds(new Set());
      onRefreshMessages();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus pesan terpilih');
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
    <section
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex-1 flex flex-col h-full min-w-0 bg-[var(--bg-thread)] relative"
    >
      {/* Drag & Drop Overlay */}
      {isDragging && canSend && (
        <div className="absolute inset-0 z-40 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-2xl border-2 border-dashed border-[var(--primary)] bg-[var(--bg-surface)]/95 px-8 py-7 text-center shadow-2xl max-w-sm">
            <div className="h-12 w-12 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center mx-auto mb-3">
              <Upload className="h-6 w-6" />
            </div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Lepaskan foto atau dokumen di sini
            </div>
            <div className="text-xs text-[var(--text-muted)] mt-1">
              Mendukung beberapa file sekaligus (maks. 25MB per file) untuk dikirim ke {chatTitle}
            </div>
          </div>
        </div>
      )}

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
            <div className="text-[11px] truncate">
              {typingState ? (
                <span className="text-[#10b981] font-medium italic">
                  {typingState === 'recording' ? 'sedang merekam audio...' : 'sedang mengetik...'}
                </span>
              ) : (
                <span className="text-[var(--text-muted)] font-mono">
                  {chat.jid.replace(/@.+$/, '')}
                </span>
              )}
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
            onClick={() => setPinnedDrawerOpen((v) => !v)}
            aria-label="Pesan tersemat"
            title={
              pinnedMessages.length > 0
                ? `Pesan tersemat (${pinnedMessages.length})`
                : 'Belum ada pesan tersemat'
            }
            className={`relative p-2 rounded-md transition cursor-pointer ${
              pinnedDrawerOpen
                ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                : pinnedMessages.length > 0
                  ? 'text-[var(--primary)] hover:bg-[var(--bg-hover)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Pin className="h-4 w-4" />
            {pinnedMessages.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--primary)] text-white text-[10px] font-bold flex items-center justify-center leading-none">
                {pinnedMessages.length}
              </span>
            )}
          </button>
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

      {/* Pinned Messages Sticky Banner */}
      {pinnedMessages.length > 0 && (() => {
        const safeIdx = activePinIndex % pinnedMessages.length;
        const currentPin = pinnedMessages[safeIdx]!;
        const previewText =
          currentPin.content.trim() ||
          (currentPin.mediaType
            ? `[${currentPin.mediaType.toUpperCase()}] ${currentPin.filename || 'Media'}`
            : '(Pesan tanpa teks)');
        return (
          <div className="bg-[var(--bg-surface)] border-b border-[var(--border-default)] shrink-0">
            <div className="px-4 py-2 flex items-center justify-between gap-2 border-l-[3px] border-l-[var(--primary)]">
              <button
                type="button"
                onClick={() => {
                  handleJumpToPinned(currentPin);
                  if (pinnedMessages.length > 1) {
                    setActivePinIndex((i) => (i + 1) % pinnedMessages.length);
                  }
                }}
                className="flex-1 min-w-0 flex items-center gap-2.5 text-left hover:opacity-85 transition cursor-pointer"
                title="Klik untuk melompat ke pesan tersemat"
              >
                <span className="h-7 w-7 rounded-md bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
                  <Pin className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--primary)]">
                    <span>
                      Pesan Tersemat
                      {pinnedMessages.length > 1 ? ` (${safeIdx + 1}/${pinnedMessages.length})` : ''}
                    </span>
                    {currentPin.senderName && (
                      <span className="text-[var(--text-muted)] font-normal truncate">
                        • {currentPin.senderName}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-primary)] truncate">{previewText}</div>
                </div>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setPinnedDrawerOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
                >
                  <span>{pinnedDrawerOpen ? 'Tutup' : `Daftar (${pinnedMessages.length})`}</span>
                  {pinnedDrawerOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pinned Messages Panel / Drawer */}
      {pinnedDrawerOpen && (
        <div className="bg-[var(--bg-surface)] border-b border-[var(--border-default)] shadow-md max-h-[300px] flex flex-col shrink-0 z-20">
          <div className="px-4 py-2 border-b border-[var(--border-default)] flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/60">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Pin className="h-3.5 w-3.5 text-[var(--primary)]" />
              <span>Pesan Tersemat ({pinnedMessages.length})</span>
            </div>
            <div className="flex items-center gap-2">
              {pinnedMessages.length > 1 && (
                <div className="flex items-center bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-md px-2 py-1">
                  <Search className="h-3 w-3 text-[var(--text-muted)] mr-1.5" />
                  <input
                    type="text"
                    value={pinnedSearch}
                    onChange={(e) => setPinnedSearch(e.target.value)}
                    placeholder="Cari di pin..."
                    className="bg-transparent text-xs outline-none w-32 sm:w-44"
                  />
                  {pinnedSearch && (
                    <button
                      type="button"
                      onClick={() => setPinnedSearch('')}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => setPinnedDrawerOpen(false)}
                aria-label="Tutup daftar pesan tersemat"
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto divide-y divide-[var(--border-default)]">
            {filteredPinnedMessages.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                {pinnedMessages.length === 0
                  ? 'Belum ada pesan tersemat di percakapan ini. Klik ikon pin atau klik kanan pada pesan penting untuk menyematkannya.'
                  : 'Tidak ada pesan tersemat yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredPinnedMessages.map((pin) => {
                const body =
                  pin.content.trim() ||
                  (pin.mediaType
                    ? `[${pin.mediaType.toUpperCase()}] ${pin.filename || 'Media'}`
                    : '(Pesan tanpa teks)');
                return (
                  <div
                    key={pin.id}
                    className="px-4 py-2.5 hover:bg-[var(--bg-hover)]/60 transition flex items-start justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => handleJumpToPinned(pin)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] mb-0.5">
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {pin.senderName || 'Pengirim'}
                        </span>
                        {pin.messageTime && (
                          <span className="tabular-nums">
                            • {formatDateDivider(pin.messageTime)} {formatMessageTime(pin.messageTime)}
                          </span>
                        )}
                        {pin.pinnedByUser && (
                          <span className="hidden sm:inline truncate">
                            • Pin oleh {pin.pinnedByUser.name}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-primary)] whitespace-pre-wrap break-words line-clamp-3">
                        {body}
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      {pin.content && (
                        <button
                          type="button"
                          onClick={() => void navigator.clipboard?.writeText(pin.content)}
                          title="Salin teks"
                          className="p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] border border-transparent hover:border-[var(--border-default)] cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={pinningMsgId === pin.messageId}
                        onClick={() => void handleUnpinMessageById(pin.messageId)}
                        title="Lepas pin"
                        className="p-1.5 rounded-md text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                      >
                        <PinOff className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Messages Stream */}
      <div
        ref={streamRef}
        className="flex-1 overflow-y-auto px-4 md:px-8 py-5 relative"
        onScroll={handleStreamScroll}
      >
        <div ref={streamContentRef} className="space-y-2">
        {hasMoreMessages && onLoadOlderMessages && !searchText.trim() && (
          <div className="flex justify-center pb-3">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={onLoadOlderMessages}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)] shadow-xs transition cursor-pointer disabled:opacity-60"
            >
              {loadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{loadingOlder ? 'Memuat pesan lama...' : 'Muat pesan lebih lama'}</span>
            </button>
          </div>
        )}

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
          orderedMessages.map((msg, msgIndex) => {
            const dateKey = new Date(msg.timestamp).toDateString();
            const showDate = dateKey !== lastDateKey;
            lastDateKey = dateKey;

            const isOut = Boolean(msg.is_from_me);
            const prevMsg = msgIndex > 0 ? orderedMessages[msgIndex - 1] : undefined;
            const nextMsg =
              msgIndex < orderedMessages.length - 1 ? orderedMessages[msgIndex + 1] : undefined;
            const currentSenderKey = isOut ? '__me__' : msg.sender_jid || chat.jid;
            const prevSenderKey = prevMsg
              ? prevMsg.is_from_me
                ? '__me__'
                : prevMsg.sender_jid || chat.jid
              : '';
            const nextSenderKey = nextMsg
              ? nextMsg.is_from_me
                ? '__me__'
                : nextMsg.sender_jid || chat.jid
              : '';
            const isSameSenderAsPrev =
              !showDate && Boolean(prevMsg) && prevSenderKey === currentSenderKey;
            const nextDateKey = nextMsg ? new Date(nextMsg.timestamp).toDateString() : '';
            const isSameSenderAsNext =
              Boolean(nextMsg) && nextDateKey === dateKey && nextSenderKey === currentSenderKey;

            const senderLabel = msg.sender_display_name || msg.sender_jid?.replace(/@.+$/, '') || '';
            const agent = senderMap[msg.id];
            const mediaType = (msg.media_type || '').toLowerCase();
            const isCall = isCallMediaType(msg.media_type);
            const hasMedia = !isCall && Boolean(mediaType || msg.url);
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
            const quotedMeta = resolveQuotedMeta(msg);
            const quotedMsg = quotedMeta ? messagesById.get(quotedMeta.id) : undefined;
            const quotedFallbackSender = quotedMeta
              ? quotedMeta.senderName ||
                (quotedMeta.senderJid &&
                activeDevice.phoneJid &&
                quotedMeta.senderJid === activeDevice.phoneJid
                  ? 'Anda'
                  : quotedMeta.senderJid && !quotedMeta.senderJid.endsWith('@lid')
                    ? quotedMeta.senderJid.replace(/@.+$/, '')
                    : 'Membalas pesan')
              : 'Membalas pesan';
            const quotedFallbackContent = quotedMeta?.content || 'Pesan sebelumnya tidak dimuat';
            const isSelected = selectedMsgIds.has(msg.id);
            const isHighlighted = highlightedMsgId === msg.id;
            const isPinnedMsg = pinnedMsgIdSet.has(msg.id);
            const isSticker = Boolean(
              mediaSrc && !mediaType.includes('once') && mediaType === 'sticker'
            );
            const isFullBleedImage = Boolean(
              mediaSrc && !mediaType.includes('once') && mediaType.includes('image') && !isSticker
            );
            const hasCaption = Boolean(!isCall && msg.content && msg.content.trim().length > 0);
            const showGroupSenderName = Boolean(
              !isOut && isGroup && senderLabel && !isSameSenderAsPrev
            );
            const showIncomingAvatar = !isOut && !isSameSenderAsNext;
            const incomingAvatarJid = isGroup ? msg.sender_jid || chat.jid : chat.jid;
            const incomingAvatarName = isGroup
              ? senderLabel || chat.name || chat.jid
              : chat.name || senderLabel || chat.jid;

            const renderMetaFooter = (onMediaOverlay: boolean) => {
              const mutedClass = onMediaOverlay
                ? 'text-white/90'
                : isOut
                  ? 'text-[var(--bubble-out-muted)]'
                  : 'text-[var(--text-muted)]';
              return (
                <>
                  {isPinnedMsg && (
                    <span
                      title="Pesan tersemat"
                      className={`inline-flex items-center ${
                        onMediaOverlay
                          ? 'text-amber-300'
                          : isOut
                            ? 'text-amber-200'
                            : 'text-[var(--primary)]'
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </span>
                  )}
                  {agent && (
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                        onMediaOverlay
                          ? 'bg-white/20 text-white'
                          : isOut
                            ? 'bg-white/15 text-blue-100'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      }`}
                    >
                      {agent.name}
                    </span>
                  )}
                  {(msg.is_edited || msg.edited) && (
                    <span className={`text-[10px] italic ${mutedClass}`}>Diedit</span>
                  )}
                  <span className={`text-[10.5px] tabular-nums leading-none ${mutedClass}`}>
                    {formatMessageTime(msg.timestamp)}
                  </span>
                  {isOut &&
                    (() => {
                      if (msg.id.startsWith('optimistic-')) {
                        return (
                          <Clock
                            className="h-3 w-3 text-orange-200/80 animate-pulse"
                            aria-label="Mengirim"
                          />
                        );
                      }
                      const liveReceipt = receiptMap?.[msg.id];
                      const rawStatus = String(msg.status ?? msg.ack ?? '').toLowerCase();
                      const isRead =
                        liveReceipt === 'read' ||
                        msg.is_read === true ||
                        rawStatus === 'read' ||
                        rawStatus === 'played' ||
                        rawStatus === '3' ||
                        rawStatus === '4';
                      const isDelivered =
                        liveReceipt === 'delivered' ||
                        rawStatus === 'delivered' ||
                        rawStatus === '2';
                      const isSentOnly =
                        liveReceipt === 'sent' || rawStatus === 'sent' || rawStatus === '1';

                      if (isRead) {
                        return (
                          <CheckCheck
                            className="h-3.5 w-3.5 text-sky-400"
                            aria-label="Dibaca"
                          />
                        );
                      }
                      if (isDelivered || !isSentOnly) {
                        return (
                          <CheckCheck
                            className={`h-3.5 w-3.5 ${
                              onMediaOverlay ? 'text-white/90' : 'text-orange-200/85'
                            }`}
                            aria-label="Terkirim"
                          />
                        );
                      }
                      return (
                        <Check
                          className={`h-3.5 w-3.5 ${
                            onMediaOverlay ? 'text-white/90' : 'text-orange-200/85'
                          }`}
                          aria-label="Terkirim ke server"
                        />
                      );
                    })()}
                </>
              );
            };

            return (
              <div key={msg.id} id={`msg-bubble-${msg.id}`}>
                {showDate && (
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 h-px bg-[var(--border-default)]" />
                    <span className="text-[11px] font-medium text-[var(--text-muted)] uppercase tracking-wider">
                      {formatDateDivider(msg.timestamp)}
                    </span>
                    <div className="flex-1 h-px bg-[var(--border-default)]" />
                  </div>
                )}

                <div
                  onClick={() => {
                    if (selectMode) toggleSelectMsg(msg.id);
                  }}
                  className={`flex items-end gap-2 group ${isOut ? 'justify-end' : 'justify-start'} ${
                    isSameSenderAsNext ? 'mb-0.5' : 'mb-2.5'
                  } rounded-xl transition ${
                    selectMode ? 'cursor-pointer px-1.5 py-0.5 hover:bg-[var(--bg-hover)]/50' : ''
                  } ${isSelected ? 'bg-[var(--primary-soft)]/70' : ''} ${
                    isHighlighted ? 'ring-2 ring-[var(--primary)] bg-[var(--primary-soft)]/60 p-1' : ''
                  }`}
                >
                  {selectMode && (
                    <span
                      className={`self-center h-4.5 w-4.5 rounded border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-[var(--primary)] border-[var(--primary)] text-white'
                          : 'border-[var(--border-default)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                    </span>
                  )}

                  {!isOut && (
                    <div className="w-7 shrink-0 flex items-end justify-center">
                      {showIncomingAvatar ? (
                        <Avatar
                          deviceId={activeDevice.gowaDeviceId}
                          jid={incomingAvatarJid}
                          name={incomingAvatarName}
                          size="xs"
                          shape="circle"
                        />
                      ) : (
                        <div className="w-7 h-7" aria-hidden="true" />
                      )}
                    </div>
                  )}

                  <div className="relative max-w-[82%] md:max-w-[68%]">
                    {/* Hover quick actions (Signal-style side bar) */}
                    {!selectMode && !msg.id.startsWith('optimistic-') && (
                      <div
                        className={`opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity absolute top-1/2 -translate-y-1/2 z-10 flex items-center ${
                          isOut ? 'right-full pr-1.5' : 'left-full pl-1.5'
                        }`}
                      >
                        <div className="flex items-center gap-0.5 rounded-full bg-[var(--bg-surface)]/95 backdrop-blur-xs border border-[var(--border-default)] px-1 py-0.5 shadow-sm">
                          {canSend && (
                            <button
                              type="button"
                              onClick={() =>
                                setActiveReactionMsgId(
                                  activeReactionMsgId === msg.id ? null : msg.id
                                )
                              }
                              title="Reaksi"
                              aria-label="Reaksi"
                              className="p-1.5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                            >
                              <Smile className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {hasMedia && downloadSrc && (
                            <a
                              href={downloadSrc}
                              download={msg.filename || true}
                              onClick={(e) => e.stopPropagation()}
                              title="Unduh media"
                              aria-label="Unduh media"
                              className="p-1.5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {canSend && (
                            <>
                              <button
                                type="button"
                                onClick={() => setReplyTo(msg)}
                                title="Balas"
                                aria-label="Balas"
                                className="p-1.5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                              >
                                <Reply className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setForwardMessages([msg])}
                                title="Teruskan"
                                aria-label="Teruskan"
                                className="p-1.5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                              >
                                <Forward className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={pinningMsgId === msg.id}
                            onClick={() => void handleTogglePinMessage(msg)}
                            title={isPinnedMsg ? 'Lepas sematan pesan' : 'Sematkan pesan penting'}
                            aria-label={isPinnedMsg ? 'Lepas sematan pesan' : 'Sematkan pesan penting'}
                            className={`p-1.5 rounded-full hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50 ${
                              isPinnedMsg ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {isPinnedMsg ? (
                              <PinOff className="h-3.5 w-3.5" />
                            ) : (
                              <Pin className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {canSend && isOut && (
                            <button
                              type="button"
                              onClick={() => void handleRevoke(msg.id)}
                              title="Hapus untuk semua"
                              aria-label="Hapus untuk semua"
                              className="p-1.5 rounded-full hover:bg-rose-500/15 text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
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

                    {/* Message Bubble */}
                    {isFullBleedImage ? (
                      <div
                        data-testid="media-image-bubble"
                        onContextMenu={(e) => handleMessageContextMenu(e, msg, downloadSrc)}
                        className={`overflow-hidden rounded-2xl w-[300px] sm:w-[340px] max-w-full text-[13.8px] leading-[1.45] break-words ${
                          isOut
                            ? 'bg-[var(--bubble-out)] text-[var(--bubble-out-fg)] shadow-xs'
                            : 'bg-[var(--bubble-in)] text-[var(--text-primary)] border border-[var(--bubble-in-border)]'
                        }`}
                      >
                        {(showGroupSenderName || quotedMeta) && (
                          <div className="px-3.5 pt-2.5 pb-1.5">
                            {showGroupSenderName && (
                              <div
                                className="text-xs font-semibold mb-1 truncate"
                                style={{ color: getSenderColor(msg.sender_jid || senderLabel) }}
                              >
                                {senderLabel}
                              </div>
                            )}

                            {quotedMeta && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (quotedMsg) jumpToMessage(quotedMsg.id);
                                }}
                                className={`w-full text-left rounded-lg px-2.5 py-1.5 border-l-2 text-xs transition ${
                                  quotedMsg ? 'cursor-pointer' : 'cursor-default opacity-80'
                                } ${
                                  isOut
                                    ? 'bg-black/15 border-orange-300 text-white/90 hover:bg-black/25'
                                    : 'bg-[var(--bg-subtle)] border-[var(--primary)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                                }`}
                              >
                                <div className="font-semibold text-[11px] truncate">
                                  {quotedMsg
                                    ? quotedMsg.is_from_me
                                      ? 'Anda'
                                      : quotedMsg.sender_display_name ||
                                        quotedMsg.sender_jid.replace(/@.+$/, '')
                                    : quotedFallbackSender}
                                </div>
                                <div className="truncate opacity-85">
                                  {quotedMsg
                                    ? quotedMsg.content || quotedMsg.filename || '[Media]'
                                    : quotedFallbackContent}
                                </div>
                              </button>
                            )}
                          </div>
                        )}

                        <div className="relative w-full">
                          <CachedImage
                            cacheKey={buildMediaCacheKey(
                              currentUserId,
                              activeDevice.gowaDeviceId,
                              msg.id
                            )}
                            src={mediaSrc}
                            alt={msg.filename || 'media'}
                            onClick={(e) => {
                              if (selectMode) return;
                              e.stopPropagation();
                              resetLightboxTransform();
                              setLightboxMedia({
                                messageId: msg.id,
                                src: mediaSrc,
                                downloadSrc,
                                filename: msg.filename,
                              });
                            }}
                            skeletonClassName="w-full h-64 bg-black/15 animate-pulse"
                            className="block w-full h-auto max-h-[460px] object-cover cursor-pointer"
                          />
                          {!hasCaption && (
                            <div
                              data-testid="image-overlay-meta"
                              className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 backdrop-blur-xs px-2 py-0.5 text-white select-none"
                            >
                              {renderMetaFooter(true)}
                            </div>
                          )}
                        </div>

                        {hasCaption && (
                          <div className="px-3.5 pt-2 pb-2.5 flex flex-wrap items-end justify-between gap-x-3 gap-y-0.5">
                            <div className="whitespace-pre-wrap min-w-0">
                              {renderWhatsAppText(msg.content, isOut)}
                            </div>
                            <div className="flex items-center justify-end gap-1.5 ml-auto shrink-0 select-none">
                              {renderMetaFooter(false)}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        onContextMenu={(e) => handleMessageContextMenu(e, msg, downloadSrc)}
                        className={`rounded-2xl px-3.5 py-2 text-[13.8px] leading-[1.45] break-words ${
                          isOut
                            ? 'bg-[var(--bubble-out)] text-[var(--bubble-out-fg)] shadow-xs'
                            : 'bg-[var(--bubble-in)] text-[var(--text-primary)] border border-[var(--bubble-in-border)]'
                        }`}
                      >
                        {showGroupSenderName && (
                          <div
                            className="text-xs font-semibold mb-1 truncate"
                            style={{ color: getSenderColor(msg.sender_jid || senderLabel) }}
                          >
                            {senderLabel}
                          </div>
                        )}

                        {/* Quoted Reply Preview */}
                        {quotedMeta && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (quotedMsg) jumpToMessage(quotedMsg.id);
                            }}
                            className={`w-full text-left rounded-lg px-2.5 py-1.5 mb-1.5 border-l-2 text-xs transition ${
                              quotedMsg ? 'cursor-pointer' : 'cursor-default opacity-80'
                            } ${
                              isOut
                                ? 'bg-black/15 border-orange-300 text-white/90 hover:bg-black/25'
                                : 'bg-[var(--bg-subtle)] border-[var(--primary)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                            }`}
                          >
                            <div className="font-semibold text-[11px] truncate">
                              {quotedMsg
                                ? quotedMsg.is_from_me
                                  ? 'Anda'
                                  : quotedMsg.sender_display_name ||
                                    quotedMsg.sender_jid.replace(/@.+$/, '')
                                : quotedFallbackSender}
                            </div>
                            <div className="truncate opacity-85">
                              {quotedMsg
                                ? quotedMsg.content || quotedMsg.filename || '[Media]'
                                : quotedFallbackContent}
                            </div>
                          </button>
                        )}

                        {/* Call Message Card */}
                        {isCall && (() => {
                          const isVideoCall = mediaType.includes('video');
                          const defaultLabel = isOut
                            ? isVideoCall
                              ? 'Panggilan video keluar'
                              : 'Panggilan keluar'
                            : isVideoCall
                              ? 'Panggilan video masuk'
                              : 'Panggilan masuk';
                          const trimmedContent = (msg.content || '').trim();
                          const showSubtitle =
                            trimmedContent.length > 0 &&
                            trimmedContent.toLowerCase() !== defaultLabel.toLowerCase();
                          return (
                            <div
                              data-testid="call-message-card"
                              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl mb-1 border ${
                                isOut
                                  ? 'bg-white/10 border-white/15 text-white'
                                  : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-primary)]'
                              }`}
                            >
                              <div
                                className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                                  isOut
                                    ? 'bg-white/15 text-emerald-200'
                                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {isOut ? (
                                  <PhoneOutgoing className="h-4 w-4" aria-label="Panggilan keluar" />
                                ) : (
                                  <PhoneIncoming className="h-4 w-4" aria-label="Panggilan masuk" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold truncate">{defaultLabel}</div>
                                {showSubtitle && (
                                  <div
                                    className={`text-[11px] truncate ${
                                      isOut
                                        ? 'text-[var(--bubble-out-muted)]'
                                        : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {trimmedContent}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}

                        {/* Media Rendering */}
                        {mediaSrc && mediaType.includes('once') && (
                          <button
                            type="button"
                            onClick={() => {
                              resetLightboxTransform();
                              setLightboxMedia({
                                src: mediaSrc,
                                downloadSrc,
                                filename: msg.filename || 'view-once.jpg',
                              });
                            }}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-xl mb-1.5 text-xs font-medium border transition cursor-pointer ${
                              isOut
                                ? 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                                : 'bg-[var(--accent-soft)] hover:bg-[var(--accent)]/20 border-[var(--accent-border)] text-[var(--accent)]'
                            }`}
                          >
                            <Eye className="h-4 w-4 shrink-0" />
                            <span>Foto Sekali Lihat — Klik untuk membuka</span>
                          </button>
                        )}

                        {isSticker && (
                          <CachedImage
                            cacheKey={buildMediaCacheKey(
                              currentUserId,
                              activeDevice.gowaDeviceId,
                              msg.id
                            )}
                            src={mediaSrc}
                            alt={msg.filename || 'sticker'}
                            onClick={(e) => {
                              if (selectMode) return;
                              e.stopPropagation();
                              resetLightboxTransform();
                              setLightboxMedia({
                                messageId: msg.id,
                                src: mediaSrc,
                                downloadSrc,
                                filename: msg.filename,
                              });
                            }}
                            className="max-h-44 rounded-lg mb-1.5 cursor-pointer object-contain"
                          />
                        )}

                        {mediaSrc && !mediaType.includes('once') && mediaType.includes('video') && (
                          <CachedVideoPlayer
                            cacheKey={buildMediaCacheKey(
                              currentUserId,
                              activeDevice.gowaDeviceId,
                              msg.id
                            )}
                            src={mediaSrc}
                            filename={msg.filename}
                            fileLength={msg.file_length}
                            isOut={isOut}
                          />
                        )}

                        {mediaSrc && !mediaType.includes('once') && mediaType.includes('audio') && (
                          <CachedAudioPlayer
                            cacheKey={buildMediaCacheKey(
                              currentUserId,
                              activeDevice.gowaDeviceId,
                              msg.id
                            )}
                            src={mediaSrc}
                            isOut={isOut}
                          />
                        )}

                        {mediaSrc &&
                          mediaType &&
                          !mediaType.includes('once') &&
                          !mediaType.includes('image') &&
                          mediaType !== 'sticker' &&
                          !mediaType.includes('video') &&
                          !mediaType.includes('audio') &&
                          (isPdfDocument(msg) ? (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`w-[260px] sm:w-[300px] max-w-full rounded-xl overflow-hidden mb-1.5 border ${
                                isOut
                                  ? 'bg-white/10 border-white/15'
                                  : 'bg-[var(--bg-subtle)] border-[var(--border-default)]'
                              }`}
                            >
                              {/* Inline PDF Preview Window */}
                              <div className="relative h-44 sm:h-48 w-full bg-white overflow-hidden group/pdf">
                                <iframe
                                  src={`${mediaSrc}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
                                  title={`Pratinjau ${msg.filename || 'Dokumen.pdf'}`}
                                  loading="lazy"
                                  tabIndex={-1}
                                  className="w-full h-full border-0 pointer-events-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`Buka pratinjau PDF ${msg.filename || 'Dokumen.pdf'}`}
                                  onClick={() =>
                                    setPdfPreview({
                                      src: mediaSrc,
                                      downloadSrc,
                                      filename: msg.filename || 'Dokumen.pdf',
                                      fileLength: msg.file_length,
                                    })
                                  }
                                  className="absolute inset-0 bg-slate-950/0 hover:bg-slate-950/35 transition flex items-center justify-center cursor-pointer"
                                >
                                  <span className="opacity-0 group-hover/pdf:opacity-100 transition inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900/85 text-white text-[11px] font-medium shadow-lg">
                                    <Maximize2 className="h-3.5 w-3.5" />
                                    Buka PDF
                                  </span>
                                </button>
                              </div>

                              {/* PDF Info & Actions Footer */}
                              <div className="flex items-center gap-2 px-2.5 py-2">
                                <FileText
                                  className={`h-4 w-4 shrink-0 ${
                                    isOut ? 'text-rose-200' : 'text-rose-500'
                                  }`}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium truncate">
                                    {msg.filename || 'Dokumen.pdf'}
                                  </div>
                                  <div
                                    className={`text-[10px] tabular-nums ${
                                      isOut
                                        ? 'text-[var(--bubble-out-muted)]'
                                        : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    PDF
                                    {msg.file_length
                                      ? ` · ${formatFileSize(msg.file_length)}`
                                      : ''}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPdfPreview({
                                      src: mediaSrc,
                                      downloadSrc,
                                      filename: msg.filename || 'Dokumen.pdf',
                                      fileLength: msg.file_length,
                                    })
                                  }
                                  title="Buka di viewer"
                                  className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition shrink-0 ${
                                    isOut
                                      ? 'bg-white/15 hover:bg-white/25 text-white'
                                      : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white'
                                  }`}
                                >
                                  Buka
                                </button>
                                <a
                                  href={downloadSrc}
                                  download={msg.filename || 'Dokumen.pdf'}
                                  title="Unduh PDF"
                                  aria-label={`Unduh ${msg.filename || 'Dokumen.pdf'}`}
                                  className={`p-1.5 rounded-md transition shrink-0 ${
                                    isOut
                                      ? 'hover:bg-white/20 text-white/90'
                                      : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
                                  }`}
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                              </div>
                            </div>
                          ) : (
                            <a
                              href={downloadSrc}
                              download={msg.filename || true}
                              onClick={(e) => e.stopPropagation()}
                              className={`flex items-center gap-2.5 p-2.5 rounded-xl mb-1.5 transition border ${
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
                                      isOut
                                        ? 'text-[var(--bubble-out-muted)]'
                                        : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {formatFileSize(msg.file_length)}
                                  </div>
                                ) : null}
                              </div>
                              <Download className="h-4 w-4 shrink-0 opacity-80" />
                            </a>
                          ))}

                        {/* Text Content + Inline Footer */}
                        {hasCaption ? (
                          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-0.5">
                            <div className="whitespace-pre-wrap min-w-0">
                              {renderWhatsAppText(msg.content, isOut)}
                            </div>
                            <div className="flex items-center justify-end gap-1.5 ml-auto shrink-0 select-none">
                              {renderMetaFooter(false)}
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1.5 mt-1 select-none">
                            {renderMetaFooter(false)}
                          </div>
                        )}
                      </div>
                    )}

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
        {chatOutbox.map((item) => (
          <div key={item.id} className="flex justify-end px-1 py-0.5">
            <div className="max-w-[75%] flex flex-col items-end gap-1">
              <div
                className={`rounded-2xl px-3.5 py-2 text-[13.8px] leading-[1.45] break-words whitespace-pre-wrap bg-[var(--bubble-out)] text-[var(--bubble-out-fg)] shadow-xs ${
                  item.status === 'failed' ? 'ring-1 ring-rose-500/70' : 'opacity-90'
                }`}
              >
                {renderWhatsAppText(item.message, true)}
                <div className="flex items-center justify-end gap-1 mt-0.5 text-[10.5px] text-[var(--bubble-out-muted)]">
                  <span className="tabular-nums">{formatMessageTime(item.createdAt)}</span>
                  {item.status === 'queued' ? (
                    <Clock className="h-3 w-3 text-orange-200/80" aria-label="Menunggu koneksi" />
                  ) : (
                    <AlertCircle className="h-3 w-3 text-rose-300" aria-label="Gagal terkirim" />
                  )}
                </div>
              </div>
              {item.status === 'queued' ? (
                <span className="text-[10.5px] text-[var(--text-muted)]">
                  Menunggu koneksi — akan dikirim otomatis
                </span>
              ) : (
                <div className="flex items-center gap-2 text-[10.5px]">
                  <span className="text-rose-600 dark:text-rose-300 truncate max-w-[220px]" title={item.error}>
                    Gagal: {item.error || 'tidak terkirim'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRetryOutbox?.(item.id)}
                    className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Coba lagi
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscardOutbox?.(item.id)}
                    className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Hapus
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Button */}
      {showScrollBottom && (
        <button
          type="button"
          onClick={() => {
            isNearBottomRef.current = true;
            setShowScrollBottom(false);
            bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
          }}
          aria-label="Ke pesan terbaru"
          title="Ke pesan terbaru"
          className="absolute right-6 bottom-28 z-20 h-9 w-9 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--primary)] transition cursor-pointer"
        >
          <ArrowDown className="h-4 w-4" />
        </button>
      )}

      {/* Multi-select Action Bar */}
      {selectMode && (
        <div className="px-4 py-2.5 bg-[var(--bg-surface)] border-t border-[var(--border-default)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectMode(false);
                setSelectedMsgIds(new Set());
              }}
              className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold">
              {selectedMsgIds.size} pesan dipilih
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedMessages.length === 0}
              onClick={handleCopySelected}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--border-default)] text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Salin</span>
            </button>
            {canSend && (
              <button
                type="button"
                disabled={selectedMessages.length === 0}
                onClick={() => setForwardMessages(selectedMessages)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <Forward className="h-3.5 w-3.5" />
                <span>Teruskan</span>
              </button>
            )}
            {canSend && selectedOwnMessages.length > 0 && (
              <button
                type="button"
                onClick={() => void handleRevokeSelected()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-medium cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus ({selectedOwnMessages.length})</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pending Multi-File Queue Bar */}
      {pendingFiles.length > 0 && !selectMode && (
        <div className="mx-4 mb-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3 space-y-2.5 shadow-xs">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {pendingFiles.map((item) => (
              <div
                key={item.id}
                className="relative shrink-0 flex items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] p-1.5 pr-7 max-w-[200px]"
              >
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="h-10 w-10 rounded object-cover shrink-0 border border-[var(--border-default)]"
                  />
                ) : (
                  <div className="h-10 w-10 rounded bg-[var(--accent-soft)] flex items-center justify-center shrink-0">
                    <FileText className="h-4 w-4 text-[var(--accent)]" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-medium truncate">{item.file.name}</div>
                  <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                    {(item.file.size / 1024).toFixed(1)} KB
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removePendingFile(item.id)}
                  aria-label="Hapus lampiran"
                  className="absolute top-1 right-1 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {uploadProgress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                <span className="truncate pr-2">
                  {uploadProgress.percent < 100
                    ? `Mengunggah (${uploadProgress.current}/${uploadProgress.total}): ${uploadProgress.filename}`
                    : `Meneruskan ke WhatsApp (${uploadProgress.current}/${uploadProgress.total})...`}
                </span>
                <span className="font-mono font-semibold tabular-nums shrink-0 text-[var(--primary)]">
                  {uploadProgress.percent}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--primary)] transition-all duration-150"
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSendPendingFiles();
                }
              }}
              placeholder="Tambahkan keterangan (opsional) — tekan Enter untuk kirim..."
              className="flex-1 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
            />
            <button
              type="button"
              onClick={() => {
                revokeAllPendingFiles(pendingFiles);
                setPendingFiles([]);
                setCaption('');
              }}
              className="px-2.5 py-1.5 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-muted)] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => void handleSendPendingFiles()}
              className="px-3.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-medium text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>Kirim ({pendingFiles.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Composer */}
      {!selectMode && (
        canSend ? (
          <div className="px-4 pb-3 pt-2 bg-[var(--bg-surface)] border-t border-[var(--border-default)] relative">
            {showEmoji && (
              <EmojiPicker
                onSelect={(em) => setText((prev) => prev + em)}
                onClose={() => setShowEmoji(false)}
              />
            )}

            {showAttachMenu && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-24 left-12 z-30 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-lg py-1.5 shadow-xl w-44"
              >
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
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full px-3.5 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Film className="h-4 w-4 text-violet-500" />
                  <span>Video</span>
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
              multiple
              className="hidden"
              onChange={(e) => handleFileSelected(e, 'image')}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              multiple
              className="hidden"
              onChange={(e) => handleFileSelected(e, 'video')}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleFileSelected(e, 'file')}
            />

            <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary)]/15 transition overflow-hidden">
              {editingMsg && (
                <div className="px-3 py-2 bg-amber-500/10 border-b border-amber-500/25 flex items-center justify-between gap-3">
                  <div className="border-l-2 border-amber-500 pl-2.5 min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                      <Pencil className="h-3 w-3" />
                      <span>Mengedit pesan</span>
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate">
                      {editingMsg.content}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg(null);
                      setText('');
                    }}
                    className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {replyTo && !editingMsg && (
                <div className="px-3 py-2 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] flex items-center justify-between gap-3">
                  <div className="border-l-2 border-[var(--accent)] pl-2.5 min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-[var(--accent)]">
                      Membalas{' '}
                      {replyTo.is_from_me
                        ? 'Anda'
                        : replyTo.sender_display_name || replyTo.sender_jid}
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

              {mentionCandidates.length > 0 && (
                <div className="border-b border-[var(--border-default)] bg-[var(--bg-surface)] max-h-44 overflow-y-auto">
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] bg-[var(--bg-subtle)]">
                    Sebut anggota grup
                  </div>
                  {mentionCandidates.map((p) => (
                    <button
                      key={p.jid}
                      type="button"
                      onClick={() => handleSelectMention(p)}
                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="font-medium truncate">{p.name}</span>
                      <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                        @{p.jid.replace(/@.+$/, '')}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <textarea
                ref={textareaRef}
                rows={1}
                value={text}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setText(nextVal);
                  triggerTypingPresence(nextVal);
                  if (chat.jid.endsWith('@g.us')) {
                    const match = nextVal.match(/(?:^|\s)@([^\s@]*)$/);
                    setMentionQuery(match ? match[1] ?? '' : null);
                  } else {
                    setMentionQuery(null);
                  }
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder="Tulis pesan, paste gambar (Ctrl+V), atau seret file ke sini... (Enter kirim, Shift+Enter baris baru)"
                className="w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1.5 text-sm outline-none min-h-[42px] max-h-[136px] leading-5 placeholder:text-[var(--text-muted)]"
              />

              <div className="px-2.5 py-1.5 flex items-center justify-between border-t border-[var(--border-default)]/60 bg-[var(--bg-subtle)]/40">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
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
                    onClick={(e) => {
                      e.stopPropagation();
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
                    title={
                      text.trim()
                        ? 'Rapikan pesan dengan AI CLI'
                        : 'Buat draf balasan dengan AI CLI'
                    }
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

                {isRecording ? (
                  <div
                    data-testid="voice-recording-bar"
                    className="flex items-center gap-2 flex-1 justify-end min-w-0"
                  >
                    <button
                      type="button"
                      onClick={handleCancelRecording}
                      title="Hapus rekaman"
                      aria-label="Hapus rekaman"
                      className="p-1.5 rounded-full hover:bg-rose-500/15 text-rose-500 transition cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>

                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-default)] min-w-0 max-w-xs flex-1">
                      <span
                        className={`h-2 w-2 rounded-full bg-rose-500 shrink-0 ${
                          recordingPaused ? 'opacity-40' : 'animate-pulse'
                        }`}
                      />
                      <span className="text-xs font-medium text-rose-500 tabular-nums shrink-0">
                        {formatAudioDuration(recordingSec)}
                      </span>
                      <div
                        className="flex items-center gap-[2px] h-5 flex-1 overflow-hidden"
                        aria-hidden="true"
                      >
                        {recordingLevels.map((lvl, idx) => (
                          <span
                            key={idx}
                            className="w-[3px] rounded-full bg-[var(--primary)]/80 transition-all duration-75"
                            style={{ height: `${Math.round(lvl * 100)}%` }}
                          />
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleTogglePauseRecording}
                      title={recordingPaused ? 'Lanjutkan rekaman' : 'Jeda rekaman'}
                      aria-label={recordingPaused ? 'Lanjutkan rekaman' : 'Jeda rekaman'}
                      className="p-1.5 rounded-full border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] transition cursor-pointer shrink-0"
                    >
                      {recordingPaused ? (
                        <Mic className="h-3.5 w-3.5 text-rose-500" />
                      ) : (
                        <Pause className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleStopToPreviewRecording}
                      title="Berhenti & dengar ulang"
                      aria-label="Berhenti & dengar ulang"
                      className="p-1.5 rounded-full border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] transition cursor-pointer shrink-0"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>

                    <button
                      type="button"
                      disabled={sending}
                      onClick={handleSendRecording}
                      title="Kirim pesan suara"
                      aria-label="Kirim pesan suara"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {sending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span className="hidden sm:inline">Kirim</span>
                    </button>
                  </div>
                ) : voiceDraft ? (
                  <div
                    data-testid="voice-preview-bar"
                    className="flex items-center gap-2 flex-1 justify-end min-w-0"
                  >
                    <audio
                      ref={voiceDraftAudioRef}
                      src={voiceDraft.url}
                      preload="metadata"
                      onTimeUpdate={(e) => setVoiceDraftCurrentTime(e.currentTarget.currentTime)}
                      onPlay={() => setVoiceDraftPlaying(true)}
                      onPause={() => setVoiceDraftPlaying(false)}
                      onEnded={() => {
                        setVoiceDraftPlaying(false);
                        setVoiceDraftCurrentTime(0);
                      }}
                    />

                    <button
                      type="button"
                      disabled={sending}
                      onClick={clearVoiceDraft}
                      title="Hapus pesan suara"
                      aria-label="Hapus pesan suara"
                      className="p-1.5 rounded-full hover:bg-rose-500/15 text-rose-500 transition cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>

                    <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-default)] min-w-0 max-w-xs flex-1">
                      <button
                        type="button"
                        onClick={handleToggleVoiceDraftPlay}
                        aria-label={voiceDraftPlaying ? 'Jeda pratinjau' : 'Putar pratinjau'}
                        className="h-7 w-7 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        {voiceDraftPlaying ? (
                          <Pause className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                        )}
                      </button>

                      <div className="flex items-center gap-[2px] h-5 flex-1 overflow-hidden">
                        {voiceDraft.bars.map((bar, idx) => {
                          const progress =
                            voiceDraft.durationSec > 0
                              ? voiceDraftCurrentTime / voiceDraft.durationSec
                              : 0;
                          const filled = (idx + 0.5) / voiceDraft.bars.length <= progress;
                          return (
                            <span
                              key={idx}
                              className={`flex-1 max-w-[4px] rounded-full transition-colors ${
                                filled ? 'bg-[var(--primary)]' : 'bg-[var(--text-muted)]/35'
                              }`}
                              style={{ height: `${Math.round(bar * 100)}%` }}
                            />
                          );
                        })}
                      </div>

                      <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums shrink-0 pr-1">
                        {formatAudioDuration(
                          voiceDraftPlaying || voiceDraftCurrentTime > 0
                            ? voiceDraftCurrentTime
                            : voiceDraft.durationSec
                        )}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={sending}
                      onClick={handleSendVoiceDraft}
                      title="Kirim pesan suara"
                      aria-label="Kirim pesan suara"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {sending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>Kirim</span>
                    </button>
                  </div>
                ) : !text.trim() && !editingMsg ? (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleStartRecording()}
                    title="Rekam Pesan Suara (Voice Note)"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-hover)] hover:bg-[var(--primary)] hover:text-white text-[var(--text-primary)] text-xs font-medium transition cursor-pointer disabled:opacity-40"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Rekam</span>
                  </button>
                ) : (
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
                    <span>{editingMsg ? 'Simpan Edit' : 'Kirim'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 bg-[var(--bg-surface)] border-t border-[var(--border-default)] text-center text-xs text-[var(--text-muted)]">
            Mode baca saja (Read-only). Hubungi Admin untuk izin mengirim pesan pada perangkat ini.
          </div>
        )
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

          {canSend && (
            <button
              type="button"
              onClick={() => {
                setForwardMessages([msgContextMenu.msg]);
                setMsgContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
            >
              <Forward className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Teruskan pesan</span>
            </button>
          )}

          {!msgContextMenu.msg.id.startsWith('optimistic-') && (
            <button
              type="button"
              onClick={() => {
                const targetMsg = msgContextMenu.msg;
                setMsgContextMenu(null);
                void handleTogglePinMessage(targetMsg);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
            >
              {pinnedMsgIdSet.has(msgContextMenu.msg.id) ? (
                <>
                  <PinOff className="h-3.5 w-3.5 text-rose-500" />
                  <span>Lepas sematan pesan</span>
                </>
              ) : (
                <>
                  <Pin className="h-3.5 w-3.5 text-[var(--primary)]" />
                  <span>Sematkan pesan penting</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSelectMode(true);
              setSelectedMsgIds(new Set([msgContextMenu.msg.id]));
              setMsgContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            <CheckSquare className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>Pilih pesan</span>
          </button>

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
              {!msgContextMenu.msg.media_type && msgContextMenu.msg.content && (
                <button
                  type="button"
                  onClick={() => {
                    const target = msgContextMenu.msg;
                    setEditingMsg(target);
                    setReplyTo(null);
                    setText(target.content);
                    setMsgContextMenu(null);
                    textareaRef.current?.focus();
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5 text-amber-500" />
                  <span>Edit pesan</span>
                </button>
              )}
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

      {/* Forward Message Modal */}
      {forwardMessages && (
        <ForwardMessageModal
          deviceId={activeDevice.gowaDeviceId}
          chats={chats}
          messages={forwardMessages}
          onClose={() => setForwardMessages(null)}
          onForwarded={() => {
            setSelectMode(false);
            setSelectedMsgIds(new Set());
            onMessageSent();
          }}
        />
      )}

      {/* Lightbox with Gallery Navigation & Zoom */}
      {lightboxMedia && (() => {
        const galleryItems = messages
          .filter((m) => {
            const mt = (m.media_type || '').toLowerCase();
            return !mt.includes('once') && (mt.includes('image') || mt === 'sticker');
          })
          .map((m) => {
            const jid = m.chat_jid || chat.jid;
            return {
              messageId: m.id,
              src: buildMessageMediaUrl(activeDevice.gowaDeviceId, m.id, jid, {
                filename: m.filename,
              }),
              downloadSrc: buildMessageMediaUrl(activeDevice.gowaDeviceId, m.id, jid, {
                filename: m.filename,
                download: true,
              }),
              filename: m.filename,
            };
          });
        const currentIdx = lightboxMedia.messageId
          ? galleryItems.findIndex((item) => item.messageId === lightboxMedia.messageId)
          : -1;
        const canPrev = currentIdx > 0;
        const canNext = currentIdx >= 0 && currentIdx < galleryItems.length - 1;

        return (
          <div
            onClick={() => {
              resetLightboxTransform();
              setLightboxMedia(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' && canPrev) {
                e.preventDefault();
                resetLightboxTransform();
                setLightboxMedia(galleryItems[currentIdx - 1]!);
              } else if (e.key === 'ArrowRight' && canNext) {
                e.preventDefault();
                resetLightboxTransform();
                setLightboxMedia(galleryItems[currentIdx + 1]!);
              } else if (e.key === 'Escape') {
                resetLightboxTransform();
                setLightboxMedia(null);
              } else if (e.key === 'r' || e.key === 'R') {
                e.preventDefault();
                rotateLightbox(e.shiftKey ? -90 : 90);
              }
            }}
            tabIndex={0}
            className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col items-center justify-center p-6 pt-16 gap-4 outline-none"
          >
            {/* Top Toolbar */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-4 inset-x-6 z-20 flex items-center justify-between text-white"
            >
              <div className="text-xs font-medium text-white/80 truncate max-w-[45vw]">
                {currentIdx >= 0 && galleryItems.length > 1
                  ? `${currentIdx + 1} / ${galleryItems.length} · `
                  : ''}
                {lightboxMedia.filename || 'Media'}
                {lightboxZoom > 1 ? ' · Seret untuk geser' : ''}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => rotateLightbox(-90)}
                  title="Putar kiri 90° (Shift+R)"
                  aria-label="Putar gambar ke kiri"
                  className="p-2 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => rotateLightbox(90)}
                  title="Putar kanan 90° (R)"
                  aria-label="Putar gambar ke kanan"
                  className="p-2 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={lightboxZoom <= 1}
                  onClick={() => updateLightboxZoom(lightboxZoom - 0.5)}
                  title="Perkecil"
                  aria-label="Perkecil gambar"
                  className="p-2 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white cursor-pointer disabled:cursor-not-allowed"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => resetLightboxTransform()}
                  title="Reset zoom"
                  className="px-2 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white text-xs font-medium tabular-nums cursor-pointer min-w-[3.25rem]"
                >
                  {Math.round(lightboxZoom * 100)}%
                </button>
                <button
                  type="button"
                  disabled={lightboxZoom >= 4}
                  onClick={() => updateLightboxZoom(lightboxZoom + 0.5)}
                  title="Perbesar"
                  aria-label="Perbesar gambar"
                  className="p-2 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white cursor-pointer disabled:cursor-not-allowed"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <a
                  href={lightboxMedia.downloadSrc}
                  download={lightboxMedia.filename || true}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-xs transition"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    resetLightboxTransform();
                    setLightboxMedia(null);
                  }}
                  aria-label="Tutup pratinjau"
                  className="p-2 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {canPrev && (
              <button
                type="button"
                aria-label="Media sebelumnya"
                onClick={(e) => {
                  e.stopPropagation();
                  resetLightboxTransform();
                  setLightboxMedia(galleryItems[currentIdx - 1]!);
                }}
                className="absolute left-4 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer transition"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}

            <div
              ref={lightboxViewportRef}
              onClick={(e) => e.stopPropagation()}
              onWheel={handleLightboxWheel}
              className="w-full h-full flex-1 overflow-hidden flex items-center justify-center touch-none select-none"
            >
              <img
                ref={lightboxImgRef}
                data-testid="lightbox-image"
                src={lightboxMedia.src}
                alt={lightboxMedia.filename || 'preview'}
                draggable={false}
                onPointerDown={handleLightboxPointerDown}
                onPointerMove={handleLightboxPointerMove}
                onPointerUp={handleLightboxPointerEnd}
                onPointerCancel={handleLightboxPointerEnd}
                onClick={() => {
                  if (panMovedRef.current) {
                    panMovedRef.current = false;
                    return;
                  }
                  if (lightboxZoom <= 1) {
                    updateLightboxZoom(2);
                  } else {
                    updateLightboxZoom(1);
                  }
                }}
                style={{
                  transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom}) rotate(${lightboxRotation}deg)`,
                }}
                className={`max-h-[82vh] max-w-[88vw] rounded-lg object-contain select-none ${
                  isPanningLightbox
                    ? 'transition-none cursor-grabbing'
                    : `transition-transform duration-200 ${
                        lightboxZoom > 1 ? 'cursor-grab' : 'cursor-zoom-in'
                      }`
                }`}
              />
            </div>

            {canNext && (
              <button
                type="button"
                aria-label="Media berikutnya"
                onClick={(e) => {
                  e.stopPropagation();
                  resetLightboxTransform();
                  setLightboxMedia(galleryItems[currentIdx + 1]!);
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer transition"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            )}
          </div>
        );
      })()}

      {pdfPreview && (
        <PdfPreviewModal
          src={pdfPreview.src}
          downloadSrc={pdfPreview.downloadSrc}
          filename={pdfPreview.filename}
          fileLength={pdfPreview.fileLength}
          onClose={() => setPdfPreview(null)}
        />
      )}
    </section>
  );
}
