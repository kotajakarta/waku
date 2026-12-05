import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import {
  Search,
  RefreshCw,
  Users,
  User,
  Radio,
  X,
  Pin,
  PinOff,
  Archive,
  ArchiveRestore,
  Mail,
  MailOpen,
  Copy,
  Menu,
  Check,
  Plus,
  Tag,
  Loader2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { ChatItem, ContactLabelItem, TypingPresenceState, UserDevice } from '../types/wa';
import { api, formatChatTime, formatJidLabel, normalizePhoneNumber } from '../lib/api';
import { searchCachedMessages, type GlobalMessageMatch } from '../lib/chatCache';
import { Avatar } from './Avatar';

type SidebarMessageMatch = GlobalMessageMatch & { chatName?: string };

function mergeMessageMatches(
  primary: SidebarMessageMatch[],
  secondary: SidebarMessageMatch[]
): SidebarMessageMatch[] {
  const byKey = new Map<string, SidebarMessageMatch>();
  for (const m of [...primary, ...secondary]) {
    const key = `${m.chatJid}:${m.messageId}`;
    const existing = byKey.get(key);
    byKey.set(key, existing ? { ...m, ...existing, chatName: existing.chatName || m.chatName } : m);
  }
  return Array.from(byKey.values()).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

type BuiltinFilterTab = 'all' | 'unread' | 'direct' | 'groups' | 'newsletters' | 'archived';
type FilterTab = BuiltinFilterTab | `label:${string}`;

const DEFAULT_BAR_TABS: FilterTab[] = ['all', 'unread', 'groups'];

function loadBarTabs(deviceId: string | undefined): FilterTab[] {
  if (!deviceId) return DEFAULT_BAR_TABS;
  try {
    const raw = window.localStorage.getItem(`waku_chat_bar_tabs_v1:${deviceId}`);
    if (!raw) return DEFAULT_BAR_TABS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_BAR_TABS;
    const valid = parsed.filter(
      (item): item is FilterTab =>
        typeof item === 'string' &&
        (item === 'all' ||
          item === 'unread' ||
          item === 'groups' ||
          item.startsWith('label:'))
    );
    // Ensure required core tabs exist
    for (const core of DEFAULT_BAR_TABS) {
      if (!valid.includes(core)) valid.unshift(core);
    }
    return valid;
  } catch {
    return DEFAULT_BAR_TABS;
  }
}

function saveBarTabs(deviceId: string | undefined, tabs: FilterTab[]): void {
  if (!deviceId) return;
  try {
    window.localStorage.setItem(`waku_chat_bar_tabs_v1:${deviceId}`, JSON.stringify(tabs));
  } catch {
    // ignore storage quota errors
  }
}

interface ChatContextMenuState {
  chat: ChatItem;
  x: number;
  y: number;
}

interface ChatSidebarProps {
  currentUserId: string;
  activeDevice: UserDevice | null;
  chats: ChatItem[];
  loading: boolean;
  selectedChatJid: string | null;
  onSelectChat: (chat: ChatItem) => void;
  onJumpToMessage?: (chat: ChatItem, messageId: string) => void;
  onPrefetchChat?: (chatJid: string) => void;
  onCloseChat: () => void;
  onUpdateChatPref: (
    chatJid: string,
    payload: { isPinned?: boolean; isArchived?: boolean; markedUnread?: boolean; markRead?: boolean }
  ) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onRefresh: () => void;
  labelsRefreshKey?: number;
  onOpenLabels?: () => void;
  typingChats?: Record<string, TypingPresenceState>;
  prefetchProgress?: { done: number; total: number; ready: boolean } | null;
}

export function ChatSidebar({
  currentUserId,
  activeDevice,
  chats,
  loading,
  selectedChatJid,
  onSelectChat,
  onJumpToMessage,
  onPrefetchChat,
  onCloseChat,
  onUpdateChatPref,
  searchQuery,
  onSearchChange,
  onRefresh,
  labelsRefreshKey = 0,
  onOpenLabels,
  typingChats,
  prefetchProgress = null,
}: ChatSidebarProps) {
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [barTabs, setBarTabs] = useState<FilterTab[]>(() =>
    loadBarTabs(activeDevice?.gowaDeviceId)
  );
  const [draggedTab, setDraggedTab] = useState<FilterTab | null>(null);
  const [dragOverTab, setDragOverTab] = useState<FilterTab | null>(null);
  const [crmLabels, setCrmLabels] = useState<ContactLabelItem[]>([]);
  const [draftsByJid, setDraftsByJid] = useState<Record<string, string>>({});
  const [globalMatches, setGlobalMatches] = useState<SidebarMessageMatch[]>([]);
  const [serverSearching, setServerSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Ctrl+K / Cmd+K focuses global chat & message search
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const devId = activeDevice?.gowaDeviceId;
    const q = searchQuery.trim();
    if (!devId || q.length < 2) {
      setGlobalMatches([]);
      return;
    }
    let active = true;
    let cacheResults: SidebarMessageMatch[] = [];
    // 1) Instant results from local IndexedDB cache
    const cacheTimer = window.setTimeout(() => {
      void searchCachedMessages(currentUserId, devId, q, 20).then((res) => {
        if (!active) return;
        cacheResults = res;
        setGlobalMatches((prev) => mergeMessageMatches(res, prev));
      });
    }, 180);
    // 2) Deeper server-side search across recent chats (debounced)
    const serverTimer = window.setTimeout(() => {
      setServerSearching(true);
      api
        .searchMessages(devId, q)
        .then((hits) => {
          if (!active) return;
          const serverMatches: SidebarMessageMatch[] = hits.map((h) => ({
            chatJid: h.chatJid,
            chatName: h.chatName,
            messageId: h.messageId,
            content: h.content,
            timestamp: h.timestamp,
            senderName: h.senderName,
          }));
          setGlobalMatches(mergeMessageMatches(cacheResults, serverMatches));
        })
        .catch(() => {
          // Server search unavailable (offline / rate limited): keep cache results
        })
        .finally(() => {
          if (active) setServerSearching(false);
        });
    }, 400);
    setGlobalMatches([]);
    return () => {
      active = false;
      window.clearTimeout(cacheTimer);
      window.clearTimeout(serverTimer);
      setServerSearching(false);
    };
  }, [currentUserId, activeDevice?.gowaDeviceId, searchQuery]);

  useEffect(() => {
    const devId = activeDevice?.gowaDeviceId;
    if (!devId) {
      setDraftsByJid({});
      return;
    }
    const prefix = `waku_draft:${devId}:`;
    const initial: Record<string, string> = {};
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith(prefix)) {
          const val = window.localStorage.getItem(key);
          if (val && val.trim()) {
            initial[key.slice(prefix.length)] = val.trim();
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    setDraftsByJid(initial);

    const onDraftChanged = (ev: Event): void => {
      const detail = (ev as CustomEvent<{ deviceId: string; chatJid: string; value: string }>).detail;
      if (!detail || detail.deviceId !== devId) return;
      setDraftsByJid((prev) => {
        const trimmed = detail.value.trim();
        if (!trimmed) {
          if (!(detail.chatJid in prev)) return prev;
          const next = { ...prev };
          delete next[detail.chatJid];
          return next;
        }
        return { ...prev, [detail.chatJid]: trimmed };
      });
    };
    window.addEventListener('waku:draft-changed', onDraftChanged);
    return () => window.removeEventListener('waku:draft-changed', onDraftChanged);
  }, [activeDevice?.gowaDeviceId]);
  const [labelMembers, setLabelMembers] = useState<Map<string, Set<string>>>(() => new Map());
  const [showAddLabelMenu, setShowAddLabelMenu] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [canScrollTabsLeft, setCanScrollTabsLeft] = useState(false);
  const [canScrollTabsRight, setCanScrollTabsRight] = useState(false);
  const [contextMenu, setContextMenu] = useState<ChatContextMenuState | null>(null);
  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const addLabelRef = useRef<HTMLDivElement | null>(null);
  const moreFiltersRef = useRef<HTMLDivElement | null>(null);
  const hoverPrefetchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (hoverPrefetchTimerRef.current !== null) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setBarTabs(loadBarTabs(activeDevice?.gowaDeviceId));
    setFilterTab('all');
  }, [activeDevice?.gowaDeviceId]);

  useEffect(() => {
    if (!activeDevice) {
      setCrmLabels([]);
      setLabelMembers(new Map());
      return;
    }
    let cancelled = false;
    Promise.all([
      api.listLabels(activeDevice.gowaDeviceId),
      api.listCrmContacts(activeDevice.gowaDeviceId),
    ])
      .then(([labelsRes, contactsRes]) => {
        if (cancelled) return;
        setCrmLabels(labelsRes.labels ?? []);
        const map = new Map<string, Set<string>>();
        for (const contact of contactsRes.contacts ?? []) {
          const phone = normalizePhoneNumber(contact.jid);
          for (const lbl of contact.labels ?? []) {
            let set = map.get(lbl.id);
            if (!set) {
              set = new Set<string>();
              map.set(lbl.id, set);
            }
            set.add(contact.jid);
            if (phone) set.add(phone);
          }
        }
        setLabelMembers(map);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [activeDevice, labelsRefreshKey]);

  const labelById = useMemo(
    () => new Map(crmLabels.map((l) => [l.id, l])),
    [crmLabels]
  );

  // Visible bar tabs (filter out deleted labels while keeping order)
  const visibleBarTabs = useMemo(
    () =>
      barTabs.filter((t) => {
        if (!t.startsWith('label:')) return true;
        return labelById.has(t.slice(6));
      }),
    [barTabs, labelById]
  );

  useEffect(() => {
    if (filterTab.startsWith('label:') && crmLabels.length > 0 && !labelById.has(filterTab.slice(6))) {
      setFilterTab('all');
    }
  }, [filterTab, crmLabels.length, labelById]);

  useEffect(() => {
    if (!showMoreFilters && !showAddLabelMenu) return;
    const onPointerDown = (e: globalThis.MouseEvent): void => {
      const target = e.target as Node;
      if (showMoreFilters && moreFiltersRef.current && !moreFiltersRef.current.contains(target)) {
        setShowMoreFilters(false);
      }
      if (showAddLabelMenu && addLabelRef.current && !addLabelRef.current.contains(target)) {
        setShowAddLabelMenu(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setShowMoreFilters(false);
        setShowAddLabelMenu(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showMoreFilters, showAddLabelMenu]);

  function handleToggleLabelTab(labelId: string): void {
    const tabId: FilterTab = `label:${labelId}`;
    setBarTabs((prev) => {
      const exists = prev.includes(tabId);
      const next = exists ? prev.filter((t) => t !== tabId) : [...prev, tabId];
      saveBarTabs(activeDevice?.gowaDeviceId, next);
      if (exists && filterTab === tabId) {
        setFilterTab('all');
      } else if (!exists) {
        setFilterTab(tabId);
        window.setTimeout(() => {
          if (tabScrollRef.current) {
            tabScrollRef.current.scrollTo({
              left: tabScrollRef.current.scrollWidth,
              behavior: 'smooth',
            });
          }
        }, 30);
      }
      return next;
    });
  }

  function handleTabDragStart(e: DragEvent<HTMLButtonElement>, tabId: FilterTab): void {
    setDraggedTab(tabId);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', tabId);
    } catch {
      // ignore
    }
  }

  function handleTabDragOver(e: DragEvent<HTMLButtonElement>, targetId: FilterTab): void {
    const el = tabScrollRef.current;
    if (el && el.scrollWidth > el.clientWidth) {
      const rect = el.getBoundingClientRect();
      const edgeThreshold = 28;
      if (e.clientX - rect.left < edgeThreshold) {
        el.scrollLeft -= 12;
      } else if (rect.right - e.clientX < edgeThreshold) {
        el.scrollLeft += 12;
      }
    }
    if (!draggedTab || draggedTab === targetId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverTab !== targetId) {
      setDragOverTab(targetId);
    }
  }

  function handleTabDrop(e: DragEvent<HTMLButtonElement>, targetId: FilterTab): void {
    e.preventDefault();
    const sourceId = draggedTab;
    setDraggedTab(null);
    setDragOverTab(null);
    if (!sourceId || sourceId === targetId) return;

    setBarTabs((prev) => {
      const fromIdx = prev.indexOf(sourceId);
      const toIdx = prev.indexOf(targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      if (!moved) return prev;
      next.splice(toIdx, 0, moved);
      saveBarTabs(activeDevice?.gowaDeviceId, next);
      return next;
    });
  }

  function handleTabDragEnd(): void {
    setDraggedTab(null);
    setDragOverTab(null);
  }

  const updateTabScrollState = useCallback((): void => {
    const el = tabScrollRef.current;
    if (!el) {
      setCanScrollTabsLeft(false);
      setCanScrollTabsRight(false);
      return;
    }
    setCanScrollTabsLeft(el.scrollLeft > 2);
    setCanScrollTabsRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  const scrollTabsBy = useCallback((delta: number): void => {
    const el = tabScrollRef.current;
    if (!el) return;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: delta, behavior: 'smooth' });
    } else {
      el.scrollLeft += delta;
    }
    updateTabScrollState();
  }, [updateTabScrollState]);

  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;

    const onWheel = (e: globalThis.WheelEvent): void => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
        updateTabScrollState();
      }
    };

    updateTabScrollState();
    el.addEventListener('scroll', updateTabScrollState, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', updateTabScrollState);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateTabScrollState);
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', updateTabScrollState);
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', updateTabScrollState);
      observer?.disconnect();
    };
  }, [updateTabScrollState]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = (): void => setContextMenu(null);
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu]);

  const unreadTotal = useMemo(
    () =>
      chats.filter(
        (c) =>
          c.jid !== 'status@broadcast' &&
          !c.archived &&
          (Boolean(c.is_unread) || Boolean(c.marked_unread) || (c.unread_count ?? 0) > 0)
      ).length,
    [chats]
  );

  useEffect(() => {
    updateTabScrollState();
  }, [visibleBarTabs, unreadTotal, updateTabScrollState]);

  const filteredChats = useMemo(() => {
    return chats.filter((chat) => {
      if (chat.jid === 'status@broadcast') return false;
      if (filterTab === 'archived') return Boolean(chat.archived);
      if (chat.archived) return false;
      if (filterTab === 'unread')
        return Boolean(chat.is_unread) || Boolean(chat.marked_unread) || (chat.unread_count ?? 0) > 0;
      if (filterTab === 'groups') return chat.jid.endsWith('@g.us');
      if (filterTab === 'newsletters') return chat.jid.endsWith('@newsletter');
      if (filterTab === 'direct') return chat.jid.endsWith('@s.whatsapp.net');
      if (filterTab.startsWith('label:')) {
        const members = labelMembers.get(filterTab.slice(6));
        if (!members || members.size === 0) return false;
        const phone = normalizePhoneNumber(chat.jid);
        return members.has(chat.jid) || (phone.length > 0 && members.has(phone));
      }
      return true;
    });
  }, [chats, filterTab, labelMembers]);

  function handleChatContextMenu(e: MouseEvent<HTMLButtonElement>, chat: ChatItem): void {
    e.preventDefault();
    const menuWidth = 225;
    const menuHeight = 230;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setContextMenu({ chat, x: Math.max(8, x), y: Math.max(8, y) });
  }

  return (
    <aside className="w-full md:w-[330px] lg:w-[356px] shrink-0 flex flex-col bg-[var(--bg-surface)] border-r border-[var(--border-default)] h-full relative">
      {/* Panel Header */}
      <div className="h-[44px] px-3 flex items-center justify-between border-b border-[var(--border-default)] shrink-0">
        <div className="flex items-center gap-1.5">
          <h2 className="text-[13px] font-semibold tracking-tight">Percakapan</h2>
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] tabular-nums">
            {filteredChats.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          aria-label="Muat ulang daftar percakapan"
          title="Muat ulang"
          className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Startup Prefetch Progress Bar */}
      {prefetchProgress && prefetchProgress.total > 0 && (() => {
        const pct = Math.min(
          100,
          Math.round((prefetchProgress.done / prefetchProgress.total) * 100)
        );
        return (
          <div
            role="status"
            aria-live="polite"
            className="px-3 py-1.5 bg-[var(--bg-subtle)]/80 border-b border-[var(--border-default)] shrink-0 space-y-1"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 min-w-0 font-medium text-[var(--text-secondary)]">
                {prefetchProgress.ready ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 text-[var(--primary)] animate-spin shrink-0" />
                )}
                <span className="truncate">
                  {prefetchProgress.ready
                    ? `Siap digunakan (${prefetchProgress.done}/${prefetchProgress.total})`
                    : `Menyiapkan percakapan... (${prefetchProgress.done}/${prefetchProgress.total})`}
                </span>
              </span>
              <span className="text-[10.5px] font-semibold tabular-nums text-[var(--text-muted)] shrink-0">
                {pct}%
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-[var(--border-default)] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ease-out ${
                  prefetchProgress.ready ? 'bg-emerald-500' : 'bg-[var(--primary)]'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })()}

      {/* Search & Filter Tabs */}
      <div className="px-2.5 py-2 space-y-1.5 border-b border-[var(--border-default)]">
        <div className="relative flex items-center">
          <Search className="h-3.5 w-3.5 absolute left-2.5 text-[var(--text-muted)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Cari kontak, grup, atau pesan... (Ctrl+K)"
            className="w-full rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] pl-8 pr-7 py-1 text-xs outline-none focus:bg-[var(--bg-input)] focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15 transition placeholder:text-[var(--text-muted)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Hapus pencarian"
              className="absolute right-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 flex-nowrap">
          {canScrollTabsLeft && (
            <button
              type="button"
              onClick={() => scrollTabsBy(-140)}
              aria-label="Geser tab ke kiri"
              title="Geser ke kiri"
              className="p-1 rounded-md text-[11px] font-medium transition cursor-pointer inline-flex items-center justify-center border bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-transparent hover:border-[var(--border-default)] hover:text-[var(--text-primary)] shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Scrollable & Reorderable Tabs */}
          <div
            ref={tabScrollRef}
            data-testid="chat-filter-tabs-scroll"
            className="flex-1 min-w-0 flex items-center gap-1 flex-nowrap overflow-x-auto no-scrollbar py-0.5"
          >
            {visibleBarTabs.map((tabId) => {
              const active = filterTab === tabId;
              const isLabelTab = tabId.startsWith('label:');
              const labelObj = isLabelTab ? labelById.get(tabId.slice(6)) : undefined;
              const labelText =
                tabId === 'all'
                  ? 'Semua'
                  : tabId === 'unread'
                    ? 'Unread'
                    : tabId === 'groups'
                      ? 'Grup'
                      : labelObj?.name ?? '';

              if (!labelText) return null;

              const isDragTarget = dragOverTab === tabId && draggedTab !== tabId;

              return (
                <button
                  key={tabId}
                  type="button"
                  draggable
                  onDragStart={(e) => handleTabDragStart(e, tabId)}
                  onDragOver={(e) => handleTabDragOver(e, tabId)}
                  onDrop={(e) => handleTabDrop(e, tabId)}
                  onDragEnd={handleTabDragEnd}
                  onClick={() => {
                    setFilterTab(tabId);
                    setShowMoreFilters(false);
                    setShowAddLabelMenu(false);
                  }}
                  title={
                    isLabelTab
                      ? `Label: ${labelText} (seret untuk geser posisi)`
                      : `${labelText} (seret untuk geser posisi)`
                  }
                  style={
                    isLabelTab && active && labelObj
                      ? { backgroundColor: labelObj.color, borderColor: labelObj.color }
                      : undefined
                  }
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer inline-flex items-center gap-1 border whitespace-nowrap shrink-0 select-none ${
                    active
                      ? isLabelTab
                        ? 'text-white shadow-xs'
                        : 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-transparent hover:border-[var(--border-default)] hover:text-[var(--text-primary)]'
                  } ${draggedTab === tabId ? 'opacity-50' : ''} ${
                    isDragTarget ? 'ring-2 ring-[var(--primary)]/50' : ''
                  }`}
                >
                  {isLabelTab && labelObj && (
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: active ? '#ffffff' : labelObj.color }}
                    />
                  )}
                  <span className="max-w-[92px] truncate">{labelText}</span>
                  {tabId === 'unread' && unreadTotal > 0 && (
                    <span
                      className={`h-3.5 min-w-3.5 px-1 rounded-full text-[10px] font-semibold tabular-nums flex items-center justify-center ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-[#10b981] text-white shadow-[0_0_6px_rgba(16,185,129,0.7)]'
                      }`}
                    >
                      {unreadTotal}
                    </span>
                  )}
                  {isLabelTab && (
                    <span
                      role="button"
                      tabIndex={-1}
                      aria-label={`Hapus tab ${labelText}`}
                      title={`Hapus tab ${labelText}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleLabelTab(tabId.slice(6));
                      }}
                      className={`ml-0.5 rounded-full p-0.5 transition ${
                        active
                          ? 'hover:bg-white/20 text-white/85 hover:text-white'
                          : 'hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <X className="h-2.5 w-2.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {canScrollTabsRight && (
            <button
              type="button"
              onClick={() => scrollTabsBy(140)}
              aria-label="Geser tab ke kanan"
              title="Geser ke kanan"
              className="p-1 rounded-md text-[11px] font-medium transition cursor-pointer inline-flex items-center justify-center border bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-transparent hover:border-[var(--border-default)] hover:text-[var(--text-primary)] shrink-0"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Add Label Tab (+) Button */}
          {activeDevice && (
            <div ref={addLabelRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowAddLabelMenu((v) => !v);
                  setShowMoreFilters(false);
                }}
                aria-label="Tambah tab dari label"
                aria-expanded={showAddLabelMenu}
                title="Tambah tab dari Kontak & Label"
                className={`p-1 rounded-md text-[11px] font-medium transition cursor-pointer inline-flex items-center justify-center border ${
                  showAddLabelMenu
                    ? 'bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary-border)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-transparent hover:border-[var(--border-default)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>

              {showAddLabelMenu && (
                <div className="absolute right-0 mt-1 w-52 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl py-1.5 z-30 text-xs">
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center justify-between">
                    <span className="inline-flex items-center gap-1">
                      <Tag className="h-3 w-3 text-[var(--accent)]" />
                      Tab dari Label
                    </span>
                    <span className="font-normal normal-case text-[10px]">Seret tab u/ geser</span>
                  </div>
                  {crmLabels.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-[var(--text-muted)] space-y-1.5">
                      <p>Belum ada label di Kontak &amp; Label.</p>
                      {onOpenLabels && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddLabelMenu(false);
                            onOpenLabels();
                          }}
                          className="text-[11px] font-medium text-[var(--primary)] hover:underline cursor-pointer"
                        >
                          + Kelola Kontak &amp; Label
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto py-0.5">
                      {crmLabels.map((lbl) => {
                        const tabId: FilterTab = `label:${lbl.id}`;
                        const pinned = barTabs.includes(tabId);
                        return (
                          <button
                            key={lbl.id}
                            type="button"
                            onClick={() => handleToggleLabelTab(lbl.id)}
                            className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                              pinned
                                ? 'bg-[var(--primary-soft)] text-[var(--primary)] font-medium'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: lbl.color }}
                              />
                              <span className="truncate">{lbl.name}</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 shrink-0">
                              {typeof lbl.contactCount === 'number' && (
                                <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                                  {lbl.contactCount}
                                </span>
                              )}
                              {pinned && <Check className="h-3.5 w-3.5" />}
                            </span>
                          </button>
                        );
                      })}
                      {onOpenLabels && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddLabelMenu(false);
                            onOpenLabels();
                          }}
                          className="w-full mt-1 pt-1.5 px-3 pb-1 border-t border-[var(--border-default)] text-left text-[11px] text-[var(--primary)] hover:underline cursor-pointer"
                        >
                          Kelola label di Kontak &amp; Label...
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Overflow 3-bar Filter Menu */}
          <div ref={moreFiltersRef} className="relative shrink-0">
            {(() => {
              const moreOptions = [
                { id: 'direct' as const, label: 'Kontak', Icon: User },
                { id: 'newsletters' as const, label: 'Newsletter', Icon: Radio },
                { id: 'archived' as const, label: 'Arsip', Icon: Archive },
              ];
              const activeMore = moreOptions.find((o) => o.id === filterTab);
              return (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreFilters((v) => !v);
                      setShowAddLabelMenu(false);
                    }}
                    aria-label="Filter lainnya"
                    aria-expanded={showMoreFilters}
                    title="Filter lainnya (Kontak, Newsletter, Arsip)"
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer inline-flex items-center gap-1 border whitespace-nowrap ${
                      activeMore
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-transparent hover:border-[var(--border-default)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Menu className="h-3.5 w-3.5" />
                    {activeMore && <span>{activeMore.label}</span>}
                  </button>

                  {showMoreFilters && (
                    <div className="absolute right-0 mt-1 w-40 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl py-1 z-30 text-xs">
                      {moreOptions.map(({ id, label, Icon }) => {
                        const isSelected = filterTab === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              setFilterTab(id);
                              setShowMoreFilters(false);
                            }}
                            className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                              isSelected
                                ? 'bg-[var(--primary-soft)] text-[var(--primary)] font-medium'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2">
                              <Icon className="h-3.5 w-3.5" />
                              <span>{label}</span>
                            </span>
                            {isSelected && <Check className="h-3.5 w-3.5" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-default)]/60" onScroll={() => setContextMenu(null)}>
        {!activeDevice ? (
          <div className="p-6 text-center text-xs text-[var(--text-muted)]">
            Belum ada perangkat GOWA yang ditugaskan ke akun Anda. Hubungi Admin.
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              {loading ? 'Memuat percakapan...' : 'Tidak ada percakapan ditemukan'}
            </div>
            {!loading && filterTab !== 'all' && (
              <button
                type="button"
                onClick={() => setFilterTab('all')}
                className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
              >
                Tampilkan semua percakapan
              </button>
            )}
          </div>
        ) : (
          filteredChats.map((chat) => {
            const isSelected = selectedChatJid === chat.jid;
            const displayName = formatJidLabel(chat.jid, chat.name);
            const isGroup = chat.jid.endsWith('@g.us');
            const isNewsletter = chat.jid.endsWith('@newsletter');
            const isUnread =
              Boolean(chat.is_unread) || Boolean(chat.marked_unread) || (chat.unread_count ?? 0) > 0;
            const unreadCount = isUnread ? Math.max(chat.unread_count ?? 0, 1) : 0;

            return (
              <button
                key={chat.jid}
                type="button"
                onClick={() => onSelectChat(chat)}
                onMouseEnter={() => {
                  if (!onPrefetchChat) return;
                  if (hoverPrefetchTimerRef.current !== null) {
                    window.clearTimeout(hoverPrefetchTimerRef.current);
                  }
                  hoverPrefetchTimerRef.current = window.setTimeout(() => {
                    hoverPrefetchTimerRef.current = null;
                    onPrefetchChat(chat.jid);
                  }, 150);
                }}
                onMouseLeave={() => {
                  if (hoverPrefetchTimerRef.current !== null) {
                    window.clearTimeout(hoverPrefetchTimerRef.current);
                    hoverPrefetchTimerRef.current = null;
                  }
                }}
                onContextMenu={(e) => handleChatContextMenu(e, chat)}
                className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition cursor-pointer relative ${
                  isSelected
                    ? 'bg-[var(--bg-active)]'
                    : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                {isSelected && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[var(--primary)]" />
                )}

                <div className="relative shrink-0">
                  <Avatar deviceId={activeDevice.gowaDeviceId} jid={chat.jid} name={displayName} size="sm" />
                  {isUnread && (
                    <span
                      title="Pesan belum dibaca"
                      className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-[#10b981] ring-2 ring-[var(--bg-surface)] shadow-[0_0_8px_#10b981] animate-pulse"
                    />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[13.5px] truncate ${
                        isUnread
                          ? 'font-semibold text-[var(--text-primary)]'
                          : 'font-medium text-[var(--text-primary)]'
                      }`}
                    >
                      {displayName}
                    </span>
                    <span
                      className={`text-[11px] shrink-0 tabular-nums ${
                        isUnread ? 'text-[#10b981] font-semibold' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {formatChatTime(chat.last_message_time)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    {typingChats?.[chat.jid] ? (
                      <span className="text-xs truncate font-medium text-[#10b981] italic">
                        {typingChats[chat.jid] === 'recording'
                          ? 'merekam audio...'
                          : 'sedang mengetik...'}
                      </span>
                    ) : draftsByJid[chat.jid] && !isSelected ? (
                      <span className="text-xs truncate">
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                          Draft:{' '}
                        </span>
                        <span className="text-[var(--text-muted)]">{draftsByJid[chat.jid]}</span>
                      </span>
                    ) : (
                      <span
                        className={`text-xs truncate flex items-center gap-1 ${
                          isUnread ? 'text-[var(--text-secondary)] font-medium' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {isGroup && <Users className="h-3 w-3 shrink-0 text-[var(--primary)]" />}
                        {isNewsletter && <Radio className="h-3 w-3 shrink-0 text-[var(--accent)]" />}
                        {chat.last_message ||
                          (isNewsletter ? 'Saluran WhatsApp' : chat.jid.replace(/@.+$/, ''))}
                      </span>
                    )}

                    <div className="flex items-center gap-1.5 shrink-0">
                      {chat.is_pinned && (
                        <Pin
                          className="h-3.5 w-3.5 text-[var(--accent)] rotate-45"
                          aria-label="Disematkan"
                        />
                      )}
                      {isUnread && (
                        <span
                          title="Belum dibaca"
                          className="h-4.5 min-w-4.5 px-1.5 rounded-full bg-[#10b981] text-white text-[10px] font-semibold tabular-nums flex items-center justify-center shadow-[0_0_8px_rgba(16,185,129,0.7)]"
                        >
                          {unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}

        {/* Global Message Search Results */}
        {searchQuery.trim().length >= 2 && (globalMatches.length > 0 || serverSearching) && (
          <div className="border-t border-[var(--border-default)] mt-1">
            <div className="px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
              <span>Pesan yang cocok ({globalMatches.length})</span>
              {serverSearching && (
                <span className="normal-case tracking-normal font-normal">Mencari di semua chat...</span>
              )}
            </div>
            {globalMatches.map((match) => {
              const targetChat = chats.find((c) => c.jid === match.chatJid);
              const title = targetChat
                ? formatJidLabel(targetChat.jid, targetChat.name)
                : match.chatName || match.chatJid.replace(/@.+$/, '');
              return (
                <button
                  key={`${match.chatJid}:${match.messageId}`}
                  type="button"
                  onClick={() => {
                    if (targetChat) {
                      if (onJumpToMessage) {
                        onJumpToMessage(targetChat, match.messageId);
                      } else {
                        onSelectChat(targetChat);
                      }
                    }
                  }}
                  className="w-full px-3.5 py-2.5 text-left border-b border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {title}
                    </span>
                    <span className="text-[10.5px] text-[var(--text-muted)] tabular-nums shrink-0">
                      {formatChatTime(match.timestamp)}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                    <span className="text-[var(--text-muted)]">{match.senderName}: </span>
                    {match.content}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl py-1.5 text-xs select-none"
        >
          <button
            type="button"
            onClick={() => {
              onUpdateChatPref(contextMenu.chat.jid, { isPinned: !contextMenu.chat.is_pinned });
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            {contextMenu.chat.is_pinned ? (
              <>
                <PinOff className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Lepas sematan</span>
              </>
            ) : (
              <>
                <Pin className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Sematkan percakapan</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onUpdateChatPref(contextMenu.chat.jid, { isArchived: !contextMenu.chat.archived });
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            {contextMenu.chat.archived ? (
              <>
                <ArchiveRestore className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Keluarkan dari arsip</span>
              </>
            ) : (
              <>
                <Archive className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Arsipkan percakapan</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              const isUnread =
                Boolean(contextMenu.chat.is_unread) ||
                Boolean(contextMenu.chat.marked_unread) ||
                (contextMenu.chat.unread_count ?? 0) > 0;
              onUpdateChatPref(
                contextMenu.chat.jid,
                isUnread ? { markRead: true, markedUnread: false } : { markedUnread: true }
              );
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            {contextMenu.chat.is_unread ||
            contextMenu.chat.marked_unread ||
            (contextMenu.chat.unread_count ?? 0) > 0 ? (
              <>
                <MailOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Tandai sudah dibaca</span>
              </>
            ) : (
              <>
                <Mail className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Tandai belum dibaca</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(contextMenu.chat.jid.replace(/@.+$/, ''));
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>Salin nomor / ID</span>
          </button>

          {selectedChatJid === contextMenu.chat.jid && (
            <>
              <div className="my-1 border-t border-[var(--border-default)]" />
              <button
                type="button"
                onClick={() => {
                  onCloseChat();
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 transition cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                <span>Tutup percakapan</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
