import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Inbox,
  Smartphone,
  Shield,
  Sun,
  Moon,
  LogOut,
  Plus,
  Loader2,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Wifi,
  WifiOff,
  Users,
  Settings,
  Server,
  Megaphone,
  FileText,
  Terminal,
  ArrowUpCircle,
  Bell,
  BellOff,
  CheckCircle2,
  RotateCcw,
  X,
  AlertCircle,
  Database,
  CircleDashed,
  HeartHandshake,
} from 'lucide-react';
import { api, formatJidLabel, getStoredToken, setStoredToken } from './lib/api';
import {
  clearAllChatCache,
  loadAllCachedMessagesForDevice,
  loadCachedChats,
  saveCachedChats,
  saveCachedMessages,
} from './lib/chatCache';
import { clearAllMediaCache } from './lib/mediaCache';
import { flushOutbox, loadOutbox, outboxKey, saveOutbox, type OutboxItem } from './lib/outbox';
import {
  isNotificationSoundEnabled,
  playNotificationSound,
  requestDesktopNotificationPermission,
  setNotificationSoundEnabled,
  showDesktopNotification,
} from './lib/notifications';
import type {
  ChatItem,
  ContactSapaan,
  DeviceStatus,
  MessageItem,
  SenderAgentMap,
  TypingPresenceState,
  UserDevice,
  UserProfile,
} from './types/wa';
import { LoginPage } from './components/LoginPage';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatWindow } from './components/ChatWindow';
import { ContactInspector } from './components/ContactInspector';
import { DeviceModal } from './components/DeviceModal';
import { AdminUsersModal } from './components/AdminUsersModal';
import { NewChatModal } from './components/NewChatModal';
import { ProfileModal } from './components/ProfileModal';
import { invalidateAvatarCache } from './components/Avatar';
import { GowaServersModal } from './components/GowaServersModal';
import { DbSyncModal } from './components/DbSyncModal';
import { ContactsCrmModal } from './components/ContactsCrmModal';
import { FundraisingWorkspace } from './components/fundraising/FundraisingWorkspace';
import { StatusModal } from './components/StatusModal';
import { TemplatesModal } from './components/TemplatesModal';
import { BroadcastModal } from './components/BroadcastModal';
import { AiCliModal } from './components/AiCliModal';
import {
  UpdateModal,
  type DesktopUpdateInfo,
  type DesktopUpdateProgress,
} from './components/UpdateModal';

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [showInspector, setShowInspector] = useState(true);

  const [activeDevice, setActiveDevice] = useState<UserDevice | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus | null>(null);
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedChat, setSelectedChat] = useState<ChatItem | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [senderMap, setSenderMap] = useState<SenderAgentMap>({});
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [prefetchProgress, setPrefetchProgress] = useState<{
    done: number;
    total: number;
    ready: boolean;
  } | null>(null);
  const [notifSound, setNotifSound] = useState<boolean>(() => isNotificationSoundEnabled());

  const [showDeviceModal, setShowDeviceModal] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showServersModal, setShowServersModal] = useState(false);
  const [showDbSyncModal, setShowDbSyncModal] = useState(false);
  const [showCrmModal, setShowCrmModal] = useState(false);
  const [activeView, setActiveView] = useState<'inbox' | 'fundraising'>('inbox');
  const [fundraisingPrefill, setFundraisingPrefill] = useState<{
    name: string;
    sapaan?: ContactSapaan | null;
    phone: string;
  } | null>(null);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [labelsRefreshKey, setLabelsRefreshKey] = useState(0);
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [updateToastDismissed, setUpdateToastDismissed] = useState(false);
  const [externalDraft, setExternalDraft] = useState('');
  const isDesktopApp = Boolean(typeof window !== 'undefined' && window.wakuApp);

  const prevChatTimesRef = useRef<Map<string, string>>(new Map());
  const chatsRef = useRef<ChatItem[]>([]);
  const selectedChatJidRef = useRef<string | null>(null);
  const activeDeviceIdRef = useRef<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const lastReadMessageIdRef = useRef<Map<string, string>>(new Map());
  const recentlySentAtRef = useRef<Map<string, number>>(new Map());
  const recentlyReadAtRef = useRef<Map<string, { at: number; lastMsgTime: string }>>(new Map());
  const messagesCacheRef = useRef<
    Map<string, { messages: MessageItem[]; senderMap: SenderAgentMap; hasMore: boolean }>
  >(new Map());
  const prefetchedInSessionRef = useRef<Set<string>>(new Set());
  const prefetchInFlightRef = useRef<Set<string>>(new Set());
  const startupPrefetchDoneForRef = useRef<string | null>(null);
  const messagesAbortRef = useRef<AbortController | null>(null);
  const fetchChatsAndStatusRef = useRef<(silent?: boolean) => Promise<void>>(async () => undefined);
  const fetchMessagesRef = useRef<(silent?: boolean) => Promise<void>>(async () => undefined);
  chatsRef.current = chats;
  const [connectionState, setConnectionState] = useState<'connected' | 'reconnecting' | 'offline'>(
    () => (typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connected')
  );
  const [typingChats, setTypingChats] = useState<Record<string, TypingPresenceState>>({});
  const [receiptMap, setReceiptMap] = useState<Record<string, 'sent' | 'delivered' | 'read'>>({});
  const [pendingJumpMessageId, setPendingJumpMessageId] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const outboxRef = useRef<OutboxItem[]>([]);
  const outboxFlushingRef = useRef(false);
  const typingTimersRef = useRef<Map<string, number>>(new Map());

  selectedChatJidRef.current = selectedChat?.jid ?? null;
  activeDeviceIdRef.current = activeDevice?.gowaDeviceId ?? null;
  userIdRef.current = user?.id ?? null;

  useEffect(() => {
    if (user) {
      requestDesktopNotificationPermission();
    }
  }, [user]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const loadSession = useCallback(async (): Promise<void> => {
    try {
      const res = await api.me();
      setUser(res.user);
      setActiveDevice((prev) => {
        if (prev && res.user.devices.some((d) => d.gowaDeviceId === prev.gowaDeviceId)) {
          return res.user.devices.find((d) => d.gowaDeviceId === prev.gowaDeviceId) ?? null;
        }
        return res.user.devices[0] ?? null;
      });
    } catch {
      setUser(null);
      setActiveDevice(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    const bridge = window.wakuApp;
    if (!user || !bridge) return;

    let unsub: (() => void) | undefined;
    if (typeof bridge.onUpdateProgress === 'function') {
      unsub = bridge.onUpdateProgress((p) => {
        setUpdateProgress(p);
        if (p.stage === 'ready' || p.stage === 'error') {
          setUpdateToastDismissed(false);
        }
      });
    }

    if (typeof bridge.getUpdateStatus === 'function') {
      void bridge
        .getUpdateStatus()
        .then((status) => {
          if (status && status.stage !== 'idle') {
            setUpdateProgress(status);
          }
        })
        .catch(() => undefined);
    }

    const timer = window.setTimeout(() => {
      void bridge
        .checkForUpdates()
        .then((res) => {
          if (res?.ok) setUpdateInfo(res);
        })
        .catch(() => undefined);
    }, 6000);

    return () => {
      window.clearTimeout(timer);
      if (unsub) unsub();
    };
  }, [user]);

  const handleStartUpdateDownload = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    const bridge = window.wakuApp;
    if (!bridge) return { ok: false, error: 'Desktop updater tidak tersedia.' };
    setUpdateToastDismissed(false);
    return bridge.downloadUpdate();
  }, []);

  const handleApplyUpdate = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const bridge = window.wakuApp;
    if (!bridge) return { ok: false, error: 'Desktop updater tidak tersedia.' };
    return bridge.applyUpdate();
  }, []);

  const fetchChatsAndStatus = useCallback(
    async (silent = false): Promise<void> => {
      if (!activeDevice) {
        setChats([]);
        setDeviceStatus(null);
        return;
      }
      if (!silent) setChatsLoading(true);
      try {
        const [chatsRes, statusRes] = await Promise.all([
          api.getChats(activeDevice.gowaDeviceId, {
            limit: 80,
            search: searchQuery.trim() || undefined,
          }),
          api.getDeviceStatus(activeDevice.gowaDeviceId).catch(() => null),
        ]);
        const incomingChats = chatsRes.results?.data ?? [];
        const prevMap = prevChatTimesRef.current;
        const hadBaseline = prevMap.size > 0;
        const newlyUnreadJids: string[] = [];
        const autoMarkReadChats: Array<{ jid: string; lastMsgTime: string }> = [];
        const notifyChats: ChatItem[] = [];

        const mergedChats = incomingChats.map((chat) => {
          const prevTime = prevMap.get(chat.jid);
          const sentRecently =
            Date.now() - (recentlySentAtRef.current.get(chat.jid) ?? 0) < 10_000;
          const recentRead = recentlyReadAtRef.current.get(chat.jid);
          const readRecently = Boolean(
            recentRead &&
              Date.now() - recentRead.at < 8_000 &&
              (!recentRead.lastMsgTime || recentRead.lastMsgTime === chat.last_message_time)
          );
          const isOpenActiveChat = selectedChatJidRef.current === chat.jid && !document.hidden;
          const hasArrivedNew =
            hadBaseline &&
            !sentRecently &&
            prevTime !== undefined &&
            chat.last_message_time !== prevTime &&
            (selectedChatJidRef.current !== chat.jid || document.hidden);
          prevMap.set(chat.jid, chat.last_message_time);

          if (isOpenActiveChat && (chat.is_unread || chat.marked_unread || (chat.unread_count ?? 0) > 0)) {
            autoMarkReadChats.push({ jid: chat.jid, lastMsgTime: chat.last_message_time });
            recentlyReadAtRef.current.set(chat.jid, {
              at: Date.now(),
              lastMsgTime: chat.last_message_time,
            });
            return {
              ...chat,
              is_unread: false,
              marked_unread: false,
              unread_count: 0,
            };
          }

          if (readRecently) {
            return {
              ...chat,
              is_unread: false,
              marked_unread: false,
              unread_count: 0,
            };
          }

          if (hasArrivedNew) {
            if (!chat.archived && chat.jid !== 'status@broadcast') {
              notifyChats.push(chat);
            }
            if (selectedChatJidRef.current !== chat.jid) {
              newlyUnreadJids.push(chat.jid);
              return {
                ...chat,
                is_unread: true,
                marked_unread: true,
                unread_count: Math.max(chat.unread_count ?? 0, 1),
              };
            }
          }
          return chat;
        });

        setChats(mergedChats);
        if (userIdRef.current && !searchQuery.trim()) {
          void saveCachedChats(userIdRef.current, activeDevice.gowaDeviceId, mergedChats);
        }
        if (statusRes) setDeviceStatus(statusRes.results);

        if (notifyChats.length > 0) {
          playNotificationSound();
          const first = notifyChats[0]!;
          if (document.hidden || selectedChatJidRef.current !== first.jid) {
            showDesktopNotification(
              formatJidLabel(first.jid, first.name),
              first.last_message || 'Pesan baru masuk',
              () => setSelectedChat(first)
            );
          }
        }

        for (const item of autoMarkReadChats) {
          const parsedMs = item.lastMsgTime ? new Date(item.lastMsgTime).getTime() : NaN;
          void api
            .updateChatPreferences(activeDevice.gowaDeviceId, item.jid, {
              markRead: true,
              markedUnread: false,
              ...(Number.isFinite(parsedMs) ? { lastReadAt: new Date(parsedMs).toISOString() } : {}),
            })
            .catch(() => undefined);
        }

        for (const jid of newlyUnreadJids) {
          void api
            .updateChatPreferences(activeDevice.gowaDeviceId, jid, { markedUnread: true })
            .catch(() => undefined);
        }
      } catch {
        // Keep previous state on transient network glitch
      } finally {
        if (!silent) setChatsLoading(false);
      }
    },
    [activeDevice, searchQuery]
  );

  const PAGE_SIZE = 60;
  const PREFETCH_LIMIT = 15;
  const MAX_CACHED_CHATS = 80;

  const updateMessagesCache = useCallback(
    (
      deviceId: string,
      chatJid: string,
      entry: { messages: MessageItem[]; senderMap: SenderAgentMap; hasMore: boolean },
      persist = true
    ): void => {
      const key = `${deviceId}:${chatJid}`;
      const cache = messagesCacheRef.current;
      if (cache.has(key)) {
        cache.delete(key);
      }
      cache.set(key, entry);
      if (cache.size > MAX_CACHED_CHATS) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) cache.delete(oldestKey);
      }
      if (persist && userIdRef.current) {
        void saveCachedMessages(userIdRef.current, deviceId, chatJid, entry);
      }
    },
    []
  );

  const prefetchChatMessages = useCallback(
    async (chatJid: string): Promise<void> => {
      const devId = activeDeviceIdRef.current;
      if (!devId || !chatJid || chatJid === 'status@broadcast') return;
      const cacheKey = `${devId}:${chatJid}`;
      if (
        prefetchedInSessionRef.current.has(cacheKey) ||
        prefetchInFlightRef.current.has(cacheKey)
      ) {
        return;
      }

      prefetchInFlightRef.current.add(cacheKey);
      try {
        const res = await api.getMessages(devId, chatJid, {
          limit: PREFETCH_LIMIT,
          offset: 0,
        });
        if (activeDeviceIdRef.current !== devId) return;

        const incoming = res.results?.data ?? [];
        const total = res.results?.pagination?.total ?? incoming.length;
        const incomingSenderMap = res.senderMap ?? {};
        const hasMore = total > incoming.length;

        const existing = messagesCacheRef.current.get(cacheKey);
        // Do not downgrade a full 60-message cache already loaded in this session
        if (!existing || existing.messages.length <= PREFETCH_LIMIT) {
          updateMessagesCache(devId, chatJid, {
            messages: incoming,
            senderMap: incomingSenderMap,
            hasMore,
          });
        }
        prefetchedInSessionRef.current.add(cacheKey);

        // If the user opened this chat while prefetch was in flight and it has no messages yet, show immediately
        if (selectedChatJidRef.current === chatJid) {
          setMessages((prev) => (prev.length === 0 ? incoming : prev));
          setSenderMap((prev) =>
            Object.keys(prev).length === 0 ? incomingSenderMap : prev
          );
          setHasMoreMessages((prev) => prev || hasMore);
          setMessagesLoading(false);
        }
      } catch {
        // Ignore transient prefetch errors
      } finally {
        prefetchInFlightRef.current.delete(cacheKey);
      }
    },
    [updateMessagesCache]
  );

  const fetchMessages = useCallback(
    async (silent = false): Promise<void> => {
      const reqDeviceId = activeDevice?.gowaDeviceId ?? null;
      const reqJid = selectedChat?.jid ?? null;
      if (!reqDeviceId || !reqJid) {
        messagesAbortRef.current?.abort();
        messagesAbortRef.current = null;
        setMessages([]);
        setSenderMap({});
        setHasMoreMessages(false);
        setMessagesLoading(false);
        return;
      }

      const cacheKey = `${reqDeviceId}:${reqJid}`;
      const hasCached = messagesCacheRef.current.has(cacheKey);
      let controller: AbortController | null = null;

      if (!silent) {
        messagesAbortRef.current?.abort();
        controller = new AbortController();
        messagesAbortRef.current = controller;
        if (!hasCached) {
          setMessagesLoading(true);
        }
      }

      try {
        const res = await api.getMessages(
          reqDeviceId,
          reqJid,
          {
            limit: PAGE_SIZE,
            offset: 0,
          },
          { signal: controller?.signal }
        );

        // Ignore stale response if user already switched chat or device
        if (activeDeviceIdRef.current !== reqDeviceId || selectedChatJidRef.current !== reqJid) {
          return;
        }

        const incoming = res.results?.data ?? [];
        const total = res.results?.pagination?.total ?? incoming.length;
        const incomingSenderMap = res.senderMap ?? {};

        let nextMessages: MessageItem[] = incoming;
        let nextSenderMap: SenderAgentMap = incomingSenderMap;
        let nextHasMore = total > incoming.length;

        setMessages((prev) => {
          if (!silent) {
            nextMessages = incoming;
            return incoming;
          }
          // Preserve older paginated messages while merging fresh head page & clearing resolved optimistic bubbles
          const byId = new Map<string, MessageItem>();
          for (const m of prev) {
            if (!m.id.startsWith('optimistic-')) {
              byId.set(m.id, m);
            }
          }
          for (const m of incoming) byId.set(m.id, m);
          nextMessages = Array.from(byId.values());
          return nextMessages;
        });
        setSenderMap((prev) => {
          nextSenderMap = silent ? { ...prev, ...incomingSenderMap } : incomingSenderMap;
          return nextSenderMap;
        });
        setHasMoreMessages((prev) => {
          nextHasMore = silent ? prev || total > incoming.length : total > incoming.length;
          return nextHasMore;
        });

        updateMessagesCache(reqDeviceId, reqJid, {
          messages: nextMessages,
          senderMap: nextSenderMap,
          hasMore: nextHasMore,
        });
        prefetchedInSessionRef.current.add(cacheKey);

        // Auto mark latest incoming message as read on WhatsApp
        const latestIncoming = [...incoming]
          .filter((m) => !m.is_from_me)
          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
        if (latestIncoming && !document.hidden) {
          const readKey = `${reqDeviceId}:${reqJid}`;
          if (lastReadMessageIdRef.current.get(readKey) !== latestIncoming.id) {
            lastReadMessageIdRef.current.set(readKey, latestIncoming.id);
            void api
              .markMessageRead(reqDeviceId, latestIncoming.id, reqJid)
              .catch(() => undefined);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Keep previous messages on transient glitch
      } finally {
        if (
          !silent &&
          activeDeviceIdRef.current === reqDeviceId &&
          selectedChatJidRef.current === reqJid
        ) {
          setMessagesLoading(false);
        }
      }
    },
    [activeDevice?.gowaDeviceId, selectedChat?.jid, updateMessagesCache]
  );

  const handleLoadOlderMessages = useCallback(async (): Promise<void> => {
    const reqDeviceId = activeDevice?.gowaDeviceId ?? null;
    const reqJid = selectedChat?.jid ?? null;
    if (!reqDeviceId || !reqJid || loadingOlder || !hasMoreMessages) return;
    setLoadingOlder(true);
    try {
      const offset = messages.length;
      const res = await api.getMessages(reqDeviceId, reqJid, {
        limit: PAGE_SIZE,
        offset,
      });
      if (activeDeviceIdRef.current !== reqDeviceId || selectedChatJidRef.current !== reqJid) {
        return;
      }
      const older = res.results?.data ?? [];
      const total = res.results?.pagination?.total ?? 0;
      const nextHasMore = older.length >= PAGE_SIZE && offset + older.length < total;
      let mergedMessages: MessageItem[] = [];
      let mergedSenderMap: SenderAgentMap = {};
      setMessages((prev) => {
        const byId = new Map<string, MessageItem>();
        for (const m of older) byId.set(m.id, m);
        for (const m of prev) byId.set(m.id, m);
        mergedMessages = Array.from(byId.values());
        return mergedMessages;
      });
      setSenderMap((prev) => {
        mergedSenderMap = { ...(res.senderMap ?? {}), ...prev };
        return mergedSenderMap;
      });
      setHasMoreMessages(nextHasMore);
      updateMessagesCache(reqDeviceId, reqJid, {
        messages: mergedMessages,
        senderMap: mergedSenderMap,
        hasMore: nextHasMore,
      });
    } catch {
      // ignore transient error
    } finally {
      if (activeDeviceIdRef.current === reqDeviceId && selectedChatJidRef.current === reqJid) {
        setLoadingOlder(false);
      }
    }
  }, [
    activeDevice?.gowaDeviceId,
    selectedChat?.jid,
    loadingOlder,
    hasMoreMessages,
    messages.length,
    updateMessagesCache,
  ]);

  fetchChatsAndStatusRef.current = fetchChatsAndStatus;
  fetchMessagesRef.current = fetchMessages;

  useEffect(() => {
    void fetchChatsAndStatus(false);
  }, [fetchChatsAndStatus]);

  // Hydrate persistent IndexedDB cache (chats + last 20 messages per contact) for instant startup
  useEffect(() => {
    const uid = user?.id;
    const devId = activeDevice?.gowaDeviceId;
    if (!uid || !devId) return;

    let cancelled = false;
    void (async () => {
      const [cachedChats, cachedMsgMap] = await Promise.all([
        loadCachedChats(uid, devId),
        loadAllCachedMessagesForDevice(uid, devId),
      ]);
      if (cancelled || activeDeviceIdRef.current !== devId || userIdRef.current !== uid) {
        return;
      }

      if (cachedChats && cachedChats.length > 0) {
        setChats((prev) => (prev.length === 0 ? cachedChats : prev));
        setChatsLoading(false);
      }

      for (const [jid, entry] of cachedMsgMap.entries()) {
        const key = `${devId}:${jid}`;
        if (!messagesCacheRef.current.has(key)) {
          updateMessagesCache(devId, jid, entry, false);
        }
      }

      const activeJid = selectedChatJidRef.current;
      if (activeJid) {
        const activeEntry = messagesCacheRef.current.get(`${devId}:${activeJid}`);
        if (activeEntry && activeEntry.messages.length > 0) {
          setMessages((prev) => (prev.length === 0 ? activeEntry.messages : prev));
          setSenderMap((prev) =>
            Object.keys(prev).length === 0 ? activeEntry.senderMap : prev
          );
          setHasMoreMessages((prev) => prev || activeEntry.hasMore);
          setMessagesLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, activeDevice?.gowaDeviceId, updateMessagesCache]);

  // Background prefetch top 12 contacts (pinned & most recent) on startup with concurrency 2
  const hasChats = chats.length > 0;
  useEffect(() => {
    const uid = user?.id;
    const devId = activeDevice?.gowaDeviceId;
    if (!uid || !devId || !hasChats) return;

    const scope = `${uid}:${devId}`;
    if (startupPrefetchDoneForRef.current === scope) return;
    startupPrefetchDoneForRef.current = scope;

    const targets = chatsRef.current
      .filter((c) => !c.archived && c.jid !== 'status@broadcast')
      .slice(0, 12)
      .map((c) => c.jid);
    if (targets.length === 0) return;

    let cancelled = false;
    let cursor = 0;
    let completed = 0;
    let hideTimer: number | null = null;
    const total = targets.length;

    setPrefetchProgress({ done: 0, total, ready: false });

    const runWorker = async (): Promise<void> => {
      while (!cancelled && cursor < total) {
        const jid = targets[cursor++]!;
        if (activeDeviceIdRef.current !== devId) return;
        await prefetchChatMessages(jid);
        if (cancelled) return;
        completed += 1;
        setPrefetchProgress({ done: completed, total, ready: completed >= total });
        if (!cancelled && cursor < total) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        }
      }
    };

    const startTimer = window.setTimeout(() => {
      if (cancelled) return;
      void Promise.all([runWorker(), runWorker()]).then(() => {
        if (cancelled) return;
        setPrefetchProgress({ done: total, total, ready: true });
        hideTimer = window.setTimeout(() => {
          if (!cancelled) setPrefetchProgress(null);
        }, 1800);
      });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (hideTimer !== null) window.clearTimeout(hideTimer);
      if (completed < total && startupPrefetchDoneForRef.current === scope) {
        startupPrefetchDoneForRef.current = null;
      }
      setPrefetchProgress(null);
    };
  }, [user?.id, activeDevice?.gowaDeviceId, hasChats, prefetchChatMessages]);

  // Immediately clear or restore cached messages when switching chat so stale contact's messages never flash
  useEffect(() => {
    const devId = activeDevice?.gowaDeviceId ?? null;
    const jid = selectedChat?.jid ?? null;
    messagesAbortRef.current?.abort();
    messagesAbortRef.current = null;
    setLoadingOlder(false);

    if (!devId || !jid) {
      setMessages([]);
      setSenderMap({});
      setHasMoreMessages(false);
      setMessagesLoading(false);
      return;
    }

    const cached = messagesCacheRef.current.get(`${devId}:${jid}`);
    if (cached) {
      setMessages(cached.messages);
      setSenderMap(cached.senderMap);
      setHasMoreMessages(cached.hasMore);
      setMessagesLoading(false);
    } else {
      setMessages([]);
      setSenderMap({});
      setHasMoreMessages(false);
      setMessagesLoading(true);
    }

    void fetchMessages(false);
  }, [activeDevice?.gowaDeviceId, selectedChat?.jid, fetchMessages]);

  // Monitor browser online/offline state
  useEffect(() => {
    const onOnline = () => setConnectionState((prev) => (prev === 'offline' ? 'reconnecting' : prev));
    const onOffline = () => setConnectionState('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Offline send queue (outbox): persisted per user + device, flushed when connectivity returns
  const outboxStorageKey =
    user && activeDevice ? outboxKey(user.id, activeDevice.gowaDeviceId) : null;

  const commitOutbox = useCallback(
    (storageKey: string, next: OutboxItem[]): void => {
      saveOutbox(window.localStorage, storageKey, next);
      if (storageKey !== outboxStorageKey) return;
      outboxRef.current = next;
      setOutbox(next);
    },
    [outboxStorageKey]
  );

  const flushOutboxNow = useCallback(async (): Promise<void> => {
    const storageKey = outboxStorageKey;
    const deviceId = activeDevice?.gowaDeviceId;
    if (!storageKey || !deviceId || outboxFlushingRef.current) return;
    const snapshot = outboxRef.current;
    if (!snapshot.some((item) => item.status === 'queued')) return;

    outboxFlushingRef.current = true;
    let sentAny = false;
    try {
      const remaining = await flushOutbox(snapshot, async (item) => {
        await api.sendMessage(deviceId, {
          phone: item.chatJid,
          message: item.message,
          reply_message_id: item.replyMessageId,
        });
        recentlySentAtRef.current.set(item.chatJid, Date.now());
        sentAny = true;
      });
      // Keep items enqueued during the flush; drop items discarded during the flush
      const latest = storageKey === outboxStorageKey ? outboxRef.current : snapshot;
      const latestIds = new Set(latest.map((item) => item.id));
      const snapshotIds = new Set(snapshot.map((item) => item.id));
      const added = latest.filter((item) => !snapshotIds.has(item.id));
      commitOutbox(storageKey, [
        ...remaining.filter((item) => latestIds.has(item.id)),
        ...added,
      ]);
    } finally {
      outboxFlushingRef.current = false;
    }
    if (sentAny) {
      void fetchMessagesRef.current(true);
      void fetchChatsAndStatusRef.current(true);
    }
  }, [outboxStorageKey, activeDevice?.gowaDeviceId, commitOutbox]);

  const flushOutboxRef = useRef(flushOutboxNow);
  flushOutboxRef.current = flushOutboxNow;

  const handleEnqueueOutbox = useCallback(
    (item: OutboxItem): void => {
      if (!outboxStorageKey) return;
      commitOutbox(outboxStorageKey, [...outboxRef.current, item]);
    },
    [outboxStorageKey, commitOutbox]
  );

  const handleRetryOutbox = useCallback(
    (id: string): void => {
      if (!outboxStorageKey) return;
      commitOutbox(
        outboxStorageKey,
        outboxRef.current.map((item) => {
          if (item.id !== id) return item;
          const { error: _previousError, ...rest } = item;
          return { ...rest, status: 'queued' };
        })
      );
      void flushOutboxRef.current();
    },
    [outboxStorageKey, commitOutbox]
  );

  const handleDiscardOutbox = useCallback(
    (id: string): void => {
      if (!outboxStorageKey) return;
      commitOutbox(
        outboxStorageKey,
        outboxRef.current.filter((item) => item.id !== id)
      );
    },
    [outboxStorageKey, commitOutbox]
  );

  // Load persisted outbox when user/device changes, then try to flush it
  useEffect(() => {
    const loaded = outboxStorageKey ? loadOutbox(window.localStorage, outboxStorageKey) : [];
    outboxRef.current = loaded;
    setOutbox(loaded);
    if (loaded.length > 0) void flushOutboxRef.current();
  }, [outboxStorageKey]);

  // Flush when realtime connection is (re)established or the browser comes back online
  useEffect(() => {
    if (connectionState === 'connected') void flushOutboxRef.current();
  }, [connectionState]);

  useEffect(() => {
    const onOnline = (): void => {
      void flushOutboxRef.current();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  // Periodic retry while queued items remain (covers server-side outages without offline events)
  const hasQueuedOutbox = outbox.some((item) => item.status === 'queued');
  useEffect(() => {
    if (!hasQueuedOutbox) return;
    const timer = window.setInterval(() => {
      void flushOutboxRef.current();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [hasQueuedOutbox]);

  // Alt+ArrowUp / Alt+ArrowDown to switch between active chats like WhatsApp Desktop
  useEffect(() => {
    const onSwitchChat = (e: globalThis.KeyboardEvent): void => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const visibleChats = chats.filter((c) => !c.archived && c.jid !== 'status@broadcast');
      if (visibleChats.length === 0) return;
      e.preventDefault();
      const idx = visibleChats.findIndex((c) => c.jid === selectedChat?.jid);
      const nextIdx =
        e.key === 'ArrowDown'
          ? idx < 0
            ? 0
            : (idx + 1) % visibleChats.length
          : idx <= 0
            ? visibleChats.length - 1
            : idx - 1;
      const target = visibleChats[nextIdx];
      if (target) {
        setSelectedChat(target);
      }
    };
    window.addEventListener('keydown', onSwitchChat);
    return () => window.removeEventListener('keydown', onSwitchChat);
  }, [chats, selectedChat?.jid]);

  // SSE real-time subscription + smart polling fallback (persistent across chat switches)
  useEffect(() => {
    if (!activeDevice || !user) return;
    const token = getStoredToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const es = new EventSource(
      `/api/wa/${encodeURIComponent(activeDevice.gowaDeviceId)}/events${qs}`
    );

    es.onopen = () => {
      setConnectionState('connected');
    };

    es.onerror = () => {
      setConnectionState(navigator.onLine ? 'reconnecting' : 'offline');
    };

    let sseDebounceTimer: number | null = null;
    es.addEventListener('chat_update', (ev) => {
      setConnectionState('connected');
      // Parse presence (typing/recording) & receipt (delivered/read) events immediately
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as {
          event?: string;
          payload?: Record<string, unknown>;
        };
        const eventName = String(parsed.event ?? '').toLowerCase();
        const payload = (parsed.payload ?? {}) as Record<string, unknown>;

        if (eventName.includes('presence') || eventName.includes('typing')) {
          const jid = String(payload.chat_id ?? payload.chat_jid ?? payload.from ?? payload.jid ?? '');
          const stateRaw = String(payload.state ?? payload.media ?? payload.action ?? '').toLowerCase();
          if (jid) {
            const existing = typingTimersRef.current.get(jid);
            if (existing) window.clearTimeout(existing);
            if (stateRaw === 'paused' || stateRaw === 'stop' || stateRaw === 'unavailable') {
              typingTimersRef.current.delete(jid);
              setTypingChats((prev) => {
                if (!(jid in prev)) return prev;
                const next = { ...prev };
                delete next[jid];
                return next;
              });
            } else if (stateRaw === 'composing' || stateRaw === 'recording' || stateRaw === 'start') {
              const mode: TypingPresenceState = stateRaw === 'recording' ? 'recording' : 'typing';
              setTypingChats((prev) => ({ ...prev, [jid]: mode }));
              const timer = window.setTimeout(() => {
                typingTimersRef.current.delete(jid);
                setTypingChats((prev) => {
                  if (!(jid in prev)) return prev;
                  const next = { ...prev };
                  delete next[jid];
                  return next;
                });
              }, 8000);
              typingTimersRef.current.set(jid, timer);
            }
          }
          return;
        }

        if (eventName.includes('ack') || eventName.includes('receipt')) {
          const receiptRaw = String(
            payload.receipt_type ?? payload.type ?? payload.status ?? payload.ack ?? ''
          ).toLowerCase();
          const mapped: 'sent' | 'delivered' | 'read' | null =
            receiptRaw === 'read' || receiptRaw === 'played' || receiptRaw === '3' || receiptRaw === '4'
              ? 'read'
              : receiptRaw === 'delivered' || receiptRaw === 'delivery' || receiptRaw === '2'
                ? 'delivered'
                : receiptRaw === 'sent' || receiptRaw === '1'
                  ? 'sent'
                  : null;
          const ids: string[] = [];
          if (Array.isArray(payload.ids)) {
            for (const item of payload.ids) {
              if (typeof item === 'string') ids.push(item);
            }
          }
          if (typeof payload.message_id === 'string') ids.push(payload.message_id);
          if (typeof payload.id === 'string') ids.push(payload.id);

          if (mapped && ids.length > 0) {
            setReceiptMap((prev) => {
              const next = { ...prev };
              for (const id of ids) {
                if (next[id] !== 'read') next[id] = mapped;
              }
              return next;
            });
          }
        }
      } catch {
        // Non-JSON payload; proceed with refresh
      }

      if (sseDebounceTimer !== null) return;
      sseDebounceTimer = window.setTimeout(() => {
        sseDebounceTimer = null;
        void fetchChatsAndStatusRef.current(true);
        if (selectedChatJidRef.current) {
          void fetchMessagesRef.current(true);
        }
      }, 350);
    });

    es.addEventListener('avatar_update', () => {
      invalidateAvatarCache(activeDevice.gowaDeviceId);
    });

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchChatsAndStatusRef.current(true);
        if (selectedChatJidRef.current) {
          void fetchMessagesRef.current(true);
        }
      }
    }, 5000);

    return () => {
      if (sseDebounceTimer !== null) window.clearTimeout(sseDebounceTimer);
      for (const timer of typingTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      typingTimersRef.current.clear();
      es.close();
      window.clearInterval(interval);
    };
  }, [activeDevice?.gowaDeviceId, user?.id]);

  async function handleUpdateChatPref(
    chatJid: string,
    payload: {
      isPinned?: boolean;
      isArchived?: boolean;
      markedUnread?: boolean;
      markRead?: boolean;
      lastReadAt?: string;
    }
  ): Promise<void> {
    if (!activeDevice) return;

    const targetChat = chats.find((c) => c.jid === chatJid);
    const requestPayload = { ...payload };
    if (payload.markRead || payload.markedUnread === false) {
      const candidateTime = payload.lastReadAt ?? targetChat?.last_message_time ?? '';
      const parsedMs = candidateTime ? new Date(candidateTime).getTime() : NaN;
      if (Number.isFinite(parsedMs)) {
        requestPayload.lastReadAt = new Date(parsedMs).toISOString();
      }
      recentlyReadAtRef.current.set(chatJid, {
        at: Date.now(),
        lastMsgTime: targetChat?.last_message_time ?? '',
      });
    } else if (payload.markedUnread === true) {
      recentlyReadAtRef.current.delete(chatJid);
    }

    setChats((prev) => {
      const updated = prev.map((c) => {
        if (c.jid !== chatJid) return c;
        const nextPinned = payload.isPinned !== undefined ? payload.isPinned : Boolean(c.is_pinned);
        const nextArchived = payload.isArchived !== undefined ? payload.isArchived : Boolean(c.archived);
        const nextMarkedUnread = payload.markRead
          ? false
          : payload.markedUnread !== undefined
            ? payload.markedUnread
            : Boolean(c.marked_unread);
        const nextIsUnread = payload.markRead
          ? false
          : payload.markedUnread !== undefined
            ? payload.markedUnread
            : Boolean(c.is_unread);
        return {
          ...c,
          is_pinned: nextPinned,
          pinned_at:
            payload.isPinned !== undefined
              ? payload.isPinned
                ? new Date().toISOString()
                : null
              : c.pinned_at,
          archived: nextArchived,
          marked_unread: nextMarkedUnread,
          is_unread: nextIsUnread,
          unread_count:
            payload.markRead || payload.markedUnread === false
              ? 0
              : payload.markedUnread
                ? Math.max(c.unread_count ?? 0, 1)
                : c.unread_count,
        };
      });
      return updated.sort((a, b) => {
        if (Boolean(a.is_pinned) !== Boolean(b.is_pinned)) return a.is_pinned ? -1 : 1;
        if (a.is_pinned && b.is_pinned) {
          const tA = a.pinned_at ? new Date(a.pinned_at).getTime() : 0;
          const tB = b.pinned_at ? new Date(b.pinned_at).getTime() : 0;
          if (tA !== tB) return tB - tA;
        }
        return new Date(b.last_message_time).getTime() - new Date(a.last_message_time).getTime();
      });
    });

    try {
      await api.updateChatPreferences(activeDevice.gowaDeviceId, chatJid, requestPayload);
    } catch {
      void fetchChatsAndStatus(true);
    }
  }

  async function handleSaveContact(
    jid: string,
    name: string,
    notes?: string | null
  ): Promise<void> {
    if (!activeDevice) return;
    await api.saveContact(activeDevice.gowaDeviceId, { jid, name, notes });
    setChats((prev) =>
      prev.map((c) =>
        c.jid === jid
          ? { ...c, name, is_saved_contact: true, contact_notes: notes ?? null }
          : c
      )
    );
    setSelectedChat((prev) =>
      prev && prev.jid === jid
        ? { ...prev, name, is_saved_contact: true, contact_notes: notes ?? null }
        : prev
    );
  }

  async function handleLogout(): Promise<void> {
    await api.logout().catch(() => undefined);
    messagesAbortRef.current?.abort();
    messagesAbortRef.current = null;
    messagesCacheRef.current.clear();
    prefetchedInSessionRef.current.clear();
    prefetchInFlightRef.current.clear();
    startupPrefetchDoneForRef.current = null;
    setPrefetchProgress(null);
    void clearAllChatCache();
    void clearAllMediaCache();
    setStoredToken(null);
    setUser(null);
    setActiveDevice(null);
    setSelectedChat(null);
    setChats([]);
    setMessages([]);
  }

  if (booting) {
    return (
      <div className="h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-secondary)] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--primary)]" />
        <span className="text-sm font-medium">Memuat WAKU...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onSuccess={(loggedInUser) => {
          setUser(loggedInUser);
          setActiveDevice(loggedInUser.devices[0] ?? null);
        }}
      />
    );
  }

  const unreadCountTotal = chats.filter(
    (c) =>
      c.jid !== 'status@broadcast' &&
      !c.archived &&
      (Boolean(c.is_unread) || Boolean(c.marked_unread) || (c.unread_count ?? 0) > 0)
  ).length;

  const isConnected = Boolean(deviceStatus?.is_connected && deviceStatus?.is_logged_in);
  const liveSelectedChat = selectedChat
    ? chats.find((c) => c.jid === selectedChat.jid) ?? selectedChat
    : null;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Enterprise Global Topbar (52px) */}
      <header className="h-[52px] shrink-0 px-3 sm:px-4 bg-[var(--bg-surface)] border-b border-[var(--border-default)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[var(--accent)] text-white flex items-center justify-center shadow-xs shrink-0">
              <Layers className="h-4 w-4" />
            </div>
            <div className="hidden sm:block leading-tight">
              <div className="text-sm font-semibold tracking-tight">WAKU</div>
              <div className="text-[11px] text-[var(--text-muted)]">Enterprise Inbox</div>
            </div>
          </div>

          <div className="h-5 w-px bg-[var(--border-default)] hidden sm:block" />

          {/* Device Switcher & Status Pill */}
          {activeDevice ? (
            <div className="flex items-center gap-2 min-w-0">
              {user.devices.length > 1 ? (
                <select
                  value={activeDevice.gowaDeviceId}
                  onChange={(e) => {
                    const found = user.devices.find((d) => d.gowaDeviceId === e.target.value);
                    if (found) {
                      setActiveDevice(found);
                      setSelectedChat(null);
                      prevChatTimesRef.current.clear();
                    }
                  }}
                  className="rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] px-2.5 py-1 text-xs font-medium outline-none focus:border-[var(--primary)] max-w-[160px] truncate"
                >
                  {user.devices.map((d) => (
                    <option key={d.id} value={d.gowaDeviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] truncate max-w-[140px]">
                  {activeDevice.label}
                </span>
              )}

              <button
                type="button"
                onClick={() => setShowDeviceModal(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                  isConnected
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                }`}
              >
                {isConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                <span className="hidden md:inline">{isConnected ? 'Terhubung' : 'Offline'}</span>
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {activeDevice && (
            <button
              type="button"
              onClick={() => setShowNewChatModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition cursor-pointer shadow-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Chat Baru</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !notifSound;
              setNotifSound(next);
              setNotificationSoundEnabled(next);
              if (next) requestDesktopNotificationPermission();
            }}
            aria-label={notifSound ? 'Matikan suara notifikasi' : 'Aktifkan suara notifikasi'}
            title={notifSound ? 'Notifikasi suara aktif' : 'Notifikasi suara nonaktif'}
            className="p-2 rounded-md border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            {notifSound ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4 text-[var(--text-muted)]" />}
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
            title={darkMode ? 'Mode Terang' : 'Mode Gelap'}
            className="p-2 rounded-md border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            title="Pengaturan Akun & Sandi"
            className="flex items-center gap-2 pl-2 border-l border-[var(--border-default)] hover:opacity-85 transition cursor-pointer text-left"
          >
            <div className="h-7 w-7 rounded-md bg-[var(--primary)] text-white font-semibold text-xs flex items-center justify-center select-none">
              {user.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="hidden md:block leading-tight">
              <div className="text-xs font-medium max-w-[110px] truncate">{user.name}</div>
              <div className="text-[10px] text-[var(--text-muted)] uppercase">{user.role}</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            aria-label="Keluar"
            title="Keluar"
            className="p-2 rounded-md text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-500 transition cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Enterprise Shell */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Collapsible Left Navigation Sidebar */}
        <nav
          className={`hidden md:flex shrink-0 flex-col justify-between bg-[var(--bg-surface)] border-r border-[var(--border-default)] py-3 transition-all duration-150 ${
            navCollapsed ? 'w-[58px] px-2' : 'w-[208px] px-3'
          }`}
        >
          <div className="space-y-4">
            <div className="space-y-1">
              {!navCollapsed && (
                <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  Workspace
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveView('inbox');
                  setSelectedChat(null);
                }}
                title="Kotak Masuk"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium transition cursor-pointer ${
                  activeView === 'inbox'
                    ? 'bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                } ${navCollapsed ? 'justify-center' : 'justify-between'}`}
              >
                <span className="flex items-center gap-2.5">
                  <Inbox className="h-4 w-4 shrink-0" />
                  {!navCollapsed && <span>Kotak Masuk</span>}
                </span>
                {!navCollapsed && unreadCountTotal > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#10b981] text-white text-[10px] font-semibold tabular-nums shadow-[0_0_6px_rgba(16,185,129,0.7)]">
                    {unreadCountTotal}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveView('fundraising')}
                title="Fundraising & Donasi"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium transition cursor-pointer ${
                  activeView === 'fundraising'
                    ? 'bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary-border)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                } ${navCollapsed ? 'justify-center' : ''}`}
              >
                <HeartHandshake className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                {!navCollapsed && <span>Fundraising</span>}
              </button>

              {activeDevice && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowStatusModal(true)}
                    title="Status WhatsApp"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <CircleDashed className="h-4 w-4 shrink-0 text-emerald-500" />
                    {!navCollapsed && <span>Status</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCrmModal(true)}
                    title="Kontak & Label"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <Users className="h-4 w-4 shrink-0" />
                    {!navCollapsed && <span>Kontak & Label</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowBroadcastModal(true)}
                    title="Broadcast Anti-Banned"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <Megaphone className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    {!navCollapsed && <span>Broadcast</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowTemplatesModal(true)}
                    title="Template Chat"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <FileText className="h-4 w-4 shrink-0" />
                    {!navCollapsed && <span>Template Chat</span>}
                  </button>
                </>
              )}
            </div>

            <div className="space-y-1">
              {!navCollapsed && (
                <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  Operasional
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowAiModal(true)}
                title="AI Terminal (CLI)"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                  navCollapsed ? 'justify-center' : ''
                }`}
              >
                <Terminal className="h-4 w-4 shrink-0 text-[var(--primary)]" />
                {!navCollapsed && <span>AI Terminal</span>}
              </button>
              <button
                type="button"
                onClick={() => setShowDeviceModal(true)}
                title="Perangkat GOWA"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                  navCollapsed ? 'justify-center' : ''
                }`}
              >
                <Smartphone className="h-4 w-4 shrink-0" />
                {!navCollapsed && <span>Perangkat & QR</span>}
              </button>

              {user.role === 'ADMIN' && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowServersModal(true)}
                    title="Server GOWA"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <Server className="h-4 w-4 shrink-0" />
                    {!navCollapsed && <span>Server GOWA</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowDbSyncModal(true)}
                    title="Sync Database"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <Database className="h-4 w-4 shrink-0" />
                    {!navCollapsed && <span>Sync Database</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowAdminModal(true)}
                    title="Tim & Hak Akses"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                      navCollapsed ? 'justify-center' : ''
                    }`}
                  >
                    <Shield className="h-4 w-4 shrink-0" />
                    {!navCollapsed && <span>Tim & Hak Akses</span>}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowProfileModal(true)}
                title="Pengaturan Akun"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
                  navCollapsed ? 'justify-center' : ''
                }`}
              >
                <Settings className="h-4 w-4 shrink-0" />
                {!navCollapsed && <span>Pengaturan Akun</span>}
              </button>

              {isDesktopApp && (
                <button
                  type="button"
                  onClick={() => setShowUpdateModal(true)}
                  title="Update Aplikasi"
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition cursor-pointer ${
                    updateProgress?.stage === 'ready'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20'
                      : updateInfo?.hasUpdate || updateProgress?.stage === 'downloading'
                        ? 'bg-orange-500/10 text-[var(--primary)] hover:bg-orange-500/15'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  } ${navCollapsed ? 'justify-center' : ''}`}
                >
                  <span className="flex items-center gap-2.5">
                    {updateProgress?.stage === 'downloading' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="h-4 w-4 shrink-0" />
                    )}
                    {!navCollapsed && <span>Update Aplikasi</span>}
                  </span>
                  {!navCollapsed && updateProgress?.stage === 'downloading' && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--primary)] text-white text-[10px] font-semibold tabular-nums">
                      {updateProgress.percent}%
                    </span>
                  )}
                  {!navCollapsed && updateProgress?.stage === 'ready' && (
                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-semibold">
                      Siap
                    </span>
                  )}
                  {!navCollapsed &&
                    updateProgress?.stage !== 'downloading' &&
                    updateProgress?.stage !== 'ready' &&
                    updateInfo?.hasUpdate && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--primary)] text-white text-[10px] font-semibold">
                        Baru
                      </span>
                    )}
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setNavCollapsed((c) => !c)}
            title={navCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
            className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer ${
              navCollapsed ? 'justify-center' : ''
            }`}
          >
            {navCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <>
                <PanelLeftClose className="h-4 w-4" />
                <span>Ciutkan menu</span>
              </>
            )}
          </button>
        </nav>

        {/* Main Workspace: Fundraising OR Inbox Conversation List + Thread + Inspector */}
        {activeView === 'fundraising' ? (
          <FundraisingWorkspace
            activeDeviceId={activeDevice?.gowaDeviceId ?? null}
            initialPrefill={fundraisingPrefill}
            onClearPrefill={() => setFundraisingPrefill(null)}
            onBackToInbox={() => setActiveView('inbox')}
            onOpenChatWithPhone={(phone, name) => {
              const jid = `${phone.replace(/[^\d]/g, '')}@s.whatsapp.net`;
              setActiveView('inbox');
              setSelectedChat({
                jid,
                name,
                last_message_time: new Date().toISOString(),
              });
            }}
          />
        ) : (
        <div className="flex-1 flex min-w-0 h-full">
          <div className={`${liveSelectedChat ? 'hidden md:flex' : 'flex'} w-full md:w-auto h-full`}>
            <ChatSidebar
              currentUserId={user.id}
              activeDevice={activeDevice}
              chats={chats}
              loading={chatsLoading}
              selectedChatJid={liveSelectedChat?.jid ?? null}
              onSelectChat={(chat) => {
                setPendingJumpMessageId(null);
                setSelectedChat(chat);
                void handleUpdateChatPref(chat.jid, { markRead: true, markedUnread: false });
              }}
              onJumpToMessage={(chat, messageId) => {
                setSelectedChat(chat);
                setPendingJumpMessageId(messageId);
                void handleUpdateChatPref(chat.jid, { markRead: true, markedUnread: false });
              }}
              onPrefetchChat={(jid) => void prefetchChatMessages(jid)}
              onCloseChat={() => setSelectedChat(null)}
              onUpdateChatPref={(jid, payload) => void handleUpdateChatPref(jid, payload)}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onRefresh={() => {
                void fetchChatsAndStatus(false);
                setLabelsRefreshKey((k) => k + 1);
              }}
              labelsRefreshKey={labelsRefreshKey}
              onOpenLabels={() => setShowCrmModal(true)}
              typingChats={typingChats}
              prefetchProgress={prefetchProgress}
            />
          </div>

          <div className={`${liveSelectedChat ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 h-full flex-col`}>
            {connectionState !== 'connected' && (
              <div
                className={`px-3.5 py-1.5 text-xs font-medium flex items-center justify-center gap-2 border-b ${
                  connectionState === 'offline'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/25'
                }`}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span>
                  {connectionState === 'offline'
                    ? 'Koneksi internet terputus — menunggu jaringan kembali...'
                    : 'Menghubungkan ulang ke server realtime...'}
                </span>
              </div>
            )}
            <div className="flex-1 flex min-w-0 min-h-0">
            <ChatWindow
              currentUserId={user.id}
              activeDevice={activeDevice}
              chats={chats}
              chat={liveSelectedChat}
              messages={messages}
              senderMap={senderMap}
              loading={messagesLoading}
              hasMoreMessages={hasMoreMessages}
              loadingOlder={loadingOlder}
              onLoadOlderMessages={() => void handleLoadOlderMessages()}
              showInspector={showInspector}
              onToggleInspector={() => setShowInspector((v) => !v)}
              onSaveContact={handleSaveContact}
              onOpenTemplates={() => setShowTemplatesModal(true)}
              typingState={liveSelectedChat ? typingChats[liveSelectedChat.jid] : undefined}
              receiptMap={receiptMap}
              jumpToMessageId={pendingJumpMessageId}
              onConsumeJumpToMessage={() => setPendingJumpMessageId(null)}
              externalDraft={externalDraft}
              onConsumeExternalDraft={() => setExternalDraft('')}
              onRefreshMessages={() => void fetchMessages(false)}
              onOptimisticMessage={(tempMsg) => {
                recentlySentAtRef.current.set(tempMsg.chat_jid, Date.now());
                if (selectedChatJidRef.current === tempMsg.chat_jid) {
                  setMessages((prev) => [...prev, tempMsg]);
                }
              }}
              onOptimisticRevert={(tempId) => {
                setMessages((prev) => prev.filter((m) => m.id !== tempId));
              }}
              outboxItems={outbox}
              onEnqueueOutbox={handleEnqueueOutbox}
              onRetryOutbox={handleRetryOutbox}
              onDiscardOutbox={handleDiscardOutbox}
              onMessageSent={() => {
                if (selectedChat) {
                  recentlySentAtRef.current.set(selectedChat.jid, Date.now());
                }
                void fetchMessages(true);
                void fetchChatsAndStatus(true);
              }}
              onBackMobile={() => setSelectedChat(null)}
            />

            {showInspector && activeDevice && liveSelectedChat && (
              <ContactInspector
                activeDevice={activeDevice}
                chat={liveSelectedChat}
                messages={messages}
                senderMap={senderMap}
                onClose={() => setShowInspector(false)}
                onSaveContact={handleSaveContact}
                onUpdateChatPref={(jid, payload) => void handleUpdateChatPref(jid, payload)}
              />
            )}
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Modals */}
      {showDeviceModal && (
        <DeviceModal
          device={activeDevice}
          isAdmin={user.role === 'ADMIN'}
          onClose={() => setShowDeviceModal(false)}
          onDevicesChanged={() => void loadSession()}
        />
      )}

      {showAdminModal && user.role === 'ADMIN' && (
        <AdminUsersModal
          currentUserId={user.id}
          onClose={() => setShowAdminModal(false)}
          onChanged={() => void loadSession()}
        />
      )}

      {showNewChatModal && activeDevice && (
        <NewChatModal
          deviceId={activeDevice.gowaDeviceId}
          onClose={() => setShowNewChatModal(false)}
          onStartChat={(chat) => setSelectedChat(chat)}
        />
      )}

      {showProfileModal && (
        <ProfileModal
          user={user}
          activeDevice={activeDevice}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updatedUser) => setUser(updatedUser)}
        />
      )}

      {showServersModal && user.role === 'ADMIN' && (
        <GowaServersModal
          onClose={() => setShowServersModal(false)}
          onChanged={() => {
            void loadSession();
            void fetchChatsAndStatus(false);
          }}
        />
      )}

      {showDbSyncModal && user.role === 'ADMIN' && (
        <DbSyncModal
          onClose={() => setShowDbSyncModal(false)}
          onDataPulled={() => {
            void loadSession();
            void fetchChatsAndStatus(false);
          }}
        />
      )}

      {showStatusModal && activeDevice && (
        <StatusModal
          deviceId={activeDevice.gowaDeviceId}
          onClose={() => setShowStatusModal(false)}
          onStartChat={(chat) => setSelectedChat(chat)}
        />
      )}

      {showCrmModal && activeDevice && (
        <ContactsCrmModal
          deviceId={activeDevice.gowaDeviceId}
          onClose={() => {
            setShowCrmModal(false);
            setLabelsRefreshKey((k) => k + 1);
          }}
          onStartChat={(chat) => {
            setActiveView('inbox');
            setSelectedChat(chat);
          }}
          onRecordDonation={(contact) => {
            setFundraisingPrefill(contact);
            setActiveView('fundraising');
          }}
          onContactsChanged={() => {
            void fetchChatsAndStatus(true);
            setLabelsRefreshKey((k) => k + 1);
          }}
        />
      )}

      {showTemplatesModal && activeDevice && (
        <TemplatesModal
          deviceId={activeDevice.gowaDeviceId}
          onClose={() => setShowTemplatesModal(false)}
          onUseTemplate={liveSelectedChat ? (content) => setExternalDraft(content) : undefined}
        />
      )}

      {showBroadcastModal && activeDevice && (
        <BroadcastModal
          deviceId={activeDevice.gowaDeviceId}
          canSend={activeDevice.canSend}
          onClose={() => setShowBroadcastModal(false)}
        />
      )}

      {showAiModal && (
        <AiCliModal isAdmin={user.role === 'ADMIN'} onClose={() => setShowAiModal(false)} />
      )}

      {showUpdateModal && isDesktopApp && (
        <UpdateModal
          initialInfo={updateInfo}
          progress={updateProgress}
          onUpdateInfo={(info) => setUpdateInfo(info)}
          onStartDownload={handleStartUpdateDownload}
          onApplyUpdate={handleApplyUpdate}
          onClose={() => setShowUpdateModal(false)}
        />
      )}

      {/* Non-blocking Background Update Indicator & Ready-to-Restart Notification */}
      {isDesktopApp && updateProgress?.stage === 'downloading' && !showUpdateModal && (
        <button
          type="button"
          onClick={() => setShowUpdateModal(true)}
          className="fixed bottom-4 right-4 z-40 w-72 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-lg p-3 text-left hover:border-[var(--primary)] transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-medium">
            <span className="flex items-center gap-1.5 text-[var(--text-primary)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--primary)] shrink-0" />
              <span>
                Mengunduh v{updateProgress.version || updateInfo?.latestVersion || 'baru'}...
              </span>
            </span>
            <span className="font-semibold tabular-nums text-[var(--primary)]">
              {updateProgress.percent}%
            </span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
            <div
              className="h-full bg-[var(--primary)] transition-all duration-200"
              style={{ width: `${updateProgress.percent}%` }}
            />
          </div>
        </button>
      )}

      {isDesktopApp &&
        updateProgress?.stage === 'ready' &&
        !updateToastDismissed &&
        !showUpdateModal && (
          <div className="fixed bottom-4 right-4 z-40 w-80 rounded-xl border border-emerald-500/35 bg-[var(--bg-surface)] shadow-xl p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Update v{updateProgress.version || updateInfo?.latestVersion} Selesai Diunduh
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                    File terverifikasi SHA-256. Restart aplikasi sekarang untuk memasang update.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUpdateToastDismissed(true)}
                className="p-1 rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
                title="Tutup notifikasi"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUpdateToastDismissed(true)}
                className="px-2.5 py-1.5 rounded-md border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Nanti
              </button>
              <button
                type="button"
                onClick={() => void handleApplyUpdate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restart untuk Update</span>
              </button>
            </div>
          </div>
        )}

      {isDesktopApp &&
        updateProgress?.stage === 'error' &&
        !updateToastDismissed &&
        !showUpdateModal && (
          <div className="fixed bottom-4 right-4 z-40 w-80 rounded-xl border border-rose-500/35 bg-[var(--bg-surface)] shadow-xl p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                    Unduhan Update Gagal
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {updateProgress.error || 'Terjadi kesalahan saat mengunduh update.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUpdateToastDismissed(true)}
                className="p-1 rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowUpdateModal(true)}
                className="px-2.5 py-1 rounded-md bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-medium cursor-pointer"
              >
                Buka Detail Update
              </button>
            </div>
          </div>
        )}

      {isDesktopApp &&
        (updateProgress?.stage === 'syncing_vault' || updateProgress?.stage === 'restarting') &&
        !showUpdateModal && (
          <div className="fixed bottom-4 right-4 z-50 w-80 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-xl p-3.5 flex items-center gap-2.5 text-xs">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--primary)] shrink-0" />
            <span>
              {updateProgress.stage === 'syncing_vault'
                ? 'Menyimpan & mengenkripsi database sebelum restart...'
                : 'Memasang versi baru & membuka ulang WAKU...'}
            </span>
          </div>
        )}
    </div>
  );
}

export default App;
