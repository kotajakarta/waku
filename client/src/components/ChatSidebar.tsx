import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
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
} from 'lucide-react';
import type { ChatItem, UserDevice } from '../types/wa';
import { formatChatTime, formatJidLabel } from '../lib/api';
import { Avatar } from './Avatar';

type FilterTab = 'all' | 'unread' | 'direct' | 'groups' | 'newsletters' | 'archived';

interface ChatContextMenuState {
  chat: ChatItem;
  x: number;
  y: number;
}

interface ChatSidebarProps {
  activeDevice: UserDevice | null;
  chats: ChatItem[];
  loading: boolean;
  selectedChatJid: string | null;
  onSelectChat: (chat: ChatItem) => void;
  onCloseChat: () => void;
  onUpdateChatPref: (
    chatJid: string,
    payload: { isPinned?: boolean; isArchived?: boolean; markedUnread?: boolean; markRead?: boolean }
  ) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onRefresh: () => void;
}

export function ChatSidebar({
  activeDevice,
  chats,
  loading,
  selectedChatJid,
  onSelectChat,
  onCloseChat,
  onUpdateChatPref,
  searchQuery,
  onSearchChange,
  onRefresh,
}: ChatSidebarProps) {
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [contextMenu, setContextMenu] = useState<ChatContextMenuState | null>(null);
  const moreFiltersRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showMoreFilters) return;
    const onPointerDown = (e: globalThis.MouseEvent): void => {
      if (moreFiltersRef.current && !moreFiltersRef.current.contains(e.target as Node)) {
        setShowMoreFilters(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') setShowMoreFilters(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showMoreFilters]);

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
      return true;
    });
  }, [chats, filterTab]);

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

      {/* Search & Filter Tabs */}
      <div className="px-2.5 py-2 space-y-1.5 border-b border-[var(--border-default)]">
        <div className="relative flex items-center">
          <Search className="h-3.5 w-3.5 absolute left-2.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Cari kontak, grup, atau nomor..."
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
          {(
            [
              { id: 'all', label: 'Semua' },
              { id: 'unread', label: 'Unread' },
              { id: 'groups', label: 'Grup' },
            ] as const
          ).map((tab) => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilterTab(tab.id);
                  setShowMoreFilters(false);
                }}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer inline-flex items-center gap-1 border whitespace-nowrap ${
                  active
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-transparent hover:border-[var(--border-default)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === 'unread' && unreadTotal > 0 && (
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
              </button>
            );
          })}

          {/* Overflow 3-bar Filter Menu */}
          <div ref={moreFiltersRef} className="relative ml-auto">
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
                    onClick={() => setShowMoreFilters((v) => !v)}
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
                    <span
                      className={`text-xs truncate flex items-center gap-1 ${
                        isUnread ? 'text-[var(--text-secondary)] font-medium' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isGroup && <Users className="h-3 w-3 shrink-0 text-[var(--primary)]" />}
                      {isNewsletter && <Radio className="h-3 w-3 shrink-0 text-[var(--accent)]" />}
                      {chat.last_message || chat.jid.replace(/@.+$/, '')}
                    </span>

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
