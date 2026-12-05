import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X,
  CircleDashed,
  RefreshCw,
  Search,
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Download,
  Image as ImageIcon,
  Film,
  Mic,
  Type,
  Loader2,
} from 'lucide-react';
import { api, buildMessageMediaUrl } from '../lib/api';
import type { ChatItem, StatusGroupRecord, StatusItemRecord } from '../types/wa';
import { Avatar } from './Avatar';
import { CachedImage } from './CachedImage';
import { CachedVideoPlayer } from './CachedVideoPlayer';
import { CachedAudioPlayer } from './CachedAudioPlayer';

interface StatusModalProps {
  deviceId: string;
  onClose: () => void;
  onStartChat: (chat: ChatItem) => void;
}

const TEXT_STATUS_GRADIENTS = [
  'from-emerald-700 via-teal-700 to-cyan-800',
  'from-indigo-700 via-blue-700 to-sky-800',
  'from-rose-700 via-pink-700 to-fuchsia-800',
  'from-amber-700 via-orange-700 to-red-800',
  'from-violet-700 via-purple-700 to-indigo-800',
  'from-slate-700 via-slate-800 to-zinc-900',
];

function pickTextGradient(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return TEXT_STATUS_GRADIENTS[hash % TEXT_STATUS_GRADIENTS.length]!;
}

function formatStatusTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const timeStr = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Hari ini, ${timeStr}`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return `Kemarin, ${timeStr}`;

  return `${d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit' })}, ${timeStr}`;
}

function getViewedStorageKey(deviceId: string): string {
  return `waku_viewed_statuses:${deviceId}`;
}

function loadViewedIds(deviceId: string): Set<string> {
  try {
    const raw = localStorage.getItem(getViewedStorageKey(deviceId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === 'string'));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

function saveViewedIds(deviceId: string, ids: Set<string>): void {
  try {
    const capped = Array.from(ids).slice(-500);
    localStorage.setItem(getViewedStorageKey(deviceId), JSON.stringify(capped));
  } catch {
    // ignore storage errors
  }
}

export function StatusModal({ deviceId, onClose, onStartChat }: StatusModalProps) {
  const [groups, setGroups] = useState<StatusGroupRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hours, setHours] = useState<number>(24);
  const [search, setSearch] = useState('');
  const [activeSenderJid, setActiveSenderJid] = useState<string | null>(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const [viewedIds, setViewedIds] = useState<Set<string>>(() => loadViewedIds(deviceId));

  const fetchStatuses = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getStatuses(deviceId, { hours, limit: 100 });
      setGroups(res.groups ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat status WhatsApp');
    } finally {
      setLoading(false);
    }
  }, [deviceId, hours]);

  useEffect(() => {
    void fetchStatuses();
  }, [fetchStatuses]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) =>
        g.sender_name.toLowerCase().includes(q) ||
        g.sender_jid.toLowerCase().includes(q) ||
        g.items.some((item) => item.content.toLowerCase().includes(q))
    );
  }, [groups, search]);

  const activeGroupIndex = useMemo(
    () => (activeSenderJid ? filteredGroups.findIndex((g) => g.sender_jid === activeSenderJid) : -1),
    [filteredGroups, activeSenderJid]
  );

  const activeGroup: StatusGroupRecord | null =
    activeGroupIndex >= 0 ? (filteredGroups[activeGroupIndex] ?? null) : null;

  const activeItem: StatusItemRecord | null =
    activeGroup && activeGroup.items[slideIndex] ? activeGroup.items[slideIndex]! : null;

  // Mark active slide as viewed
  useEffect(() => {
    if (!activeItem) return;
    setViewedIds((prev) => {
      if (prev.has(activeItem.id)) return prev;
      const next = new Set(prev);
      next.add(activeItem.id);
      saveViewedIds(deviceId, next);
      return next;
    });
  }, [activeItem, deviceId]);

  function openGroup(group: StatusGroupRecord): void {
    const firstUnviewedIdx = group.items.findIndex((i) => !viewedIds.has(i.id));
    setActiveSenderJid(group.sender_jid);
    setSlideIndex(firstUnviewedIdx >= 0 ? firstUnviewedIdx : 0);
  }

  const goNext = useCallback((): void => {
    if (!activeGroup) return;
    if (slideIndex < activeGroup.items.length - 1) {
      setSlideIndex((i) => i + 1);
      return;
    }
    const nextGroup = filteredGroups[activeGroupIndex + 1];
    if (nextGroup) {
      setActiveSenderJid(nextGroup.sender_jid);
      setSlideIndex(0);
    }
  }, [activeGroup, activeGroupIndex, filteredGroups, slideIndex]);

  const goPrev = useCallback((): void => {
    if (!activeGroup) return;
    if (slideIndex > 0) {
      setSlideIndex((i) => i - 1);
      return;
    }
    const prevGroup = filteredGroups[activeGroupIndex - 1];
    if (prevGroup) {
      setActiveSenderJid(prevGroup.sender_jid);
      setSlideIndex(Math.max(0, prevGroup.items.length - 1));
    }
  }, [activeGroup, activeGroupIndex, filteredGroups, slideIndex]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && activeGroup) {
        goNext();
      } else if (e.key === 'ArrowLeft' && activeGroup) {
        goPrev();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGroup, goNext, goPrev, onClose]);

  const canGoPrev = Boolean(activeGroup && (slideIndex > 0 || activeGroupIndex > 0));
  const canGoNext = Boolean(
    activeGroup &&
      (slideIndex < activeGroup.items.length - 1 || activeGroupIndex < filteredGroups.length - 1)
  );

  function renderSlideMedia(item: StatusItemRecord) {
    const mediaType = item.media_type ?? '';
    const mediaUrl = item.has_media
      ? buildMessageMediaUrl(deviceId, item.id, 'status@broadcast', {
          filename: item.filename,
        })
      : '';
    const cacheKey = `status:${deviceId}:${item.id}`;

    if (mediaUrl && (mediaType === 'image' || mediaType === 'sticker')) {
      return (
        <div className="flex items-center justify-center w-full h-full">
          <CachedImage
            cacheKey={cacheKey}
            src={mediaUrl}
            alt={item.content || 'Status gambar'}
            className="max-h-[58vh] max-w-full rounded-lg object-contain shadow-xl"
            skeletonClassName="w-72 h-72 rounded-lg"
          />
        </div>
      );
    }

    if (mediaUrl && mediaType === 'video') {
      return (
        <div className="flex items-center justify-center w-full max-w-lg mx-auto">
          <CachedVideoPlayer
            cacheKey={cacheKey}
            src={mediaUrl}
            filename={item.filename}
            isOut={false}
          />
        </div>
      );
    }

    if (mediaUrl && (mediaType === 'audio' || mediaType === 'ptt')) {
      return (
        <div className="w-full max-w-sm mx-auto rounded-xl bg-white/10 backdrop-blur p-4 border border-white/15">
          <CachedAudioPlayer cacheKey={cacheKey} src={mediaUrl} isOut={false} />
        </div>
      );
    }

    // Text-only status card
    return (
      <div
        className={`w-full max-w-lg min-h-[260px] rounded-2xl bg-gradient-to-br ${pickTextGradient(
          item.id
        )} p-8 flex items-center justify-center text-center shadow-2xl border border-white/10`}
      >
        <p className="text-white text-lg sm:text-xl font-medium leading-relaxed whitespace-pre-wrap break-words">
          {item.content || '(Status tanpa teks)'}
        </p>
      </div>
    );
  }

  function renderMediaBadge(item: StatusItemRecord | undefined) {
    if (!item) return null;
    if (item.media_type === 'image' || item.media_type === 'sticker') {
      return <ImageIcon className="h-3 w-3 shrink-0" />;
    }
    if (item.media_type === 'video') {
      return <Film className="h-3 w-3 shrink-0" />;
    }
    if (item.media_type === 'audio' || item.media_type === 'ptt') {
      return <Mic className="h-3 w-3 shrink-0" />;
    }
    return <Type className="h-3 w-3 shrink-0" />;
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-5xl rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col h-[88vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <CircleDashed className="h-4 w-4 text-emerald-500" />
            <h3 className="text-sm font-semibold">Status WhatsApp</h3>
            <span className="text-[11px] text-[var(--text-muted)]">
              ({groups.length} kontak)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setHours(24)}
                className={`px-2 py-0.5 rounded cursor-pointer transition ${
                  hours === 24
                    ? 'bg-[var(--primary)] text-white font-medium'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                24 Jam
              </button>
              <button
                type="button"
                onClick={() => setHours(168)}
                className={`px-2 py-0.5 rounded cursor-pointer transition ${
                  hours === 168
                    ? 'bg-[var(--primary)] text-white font-medium'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                7 Hari
              </button>
            </div>
            <button
              type="button"
              onClick={() => void fetchStatuses()}
              disabled={loading}
              title="Muat ulang status"
              aria-label="Muat ulang status"
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup Status"
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded-md bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-600 dark:text-rose-400 shrink-0">
            {error}
          </div>
        )}

        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-0 overflow-hidden">
          {/* Left: Status Senders List */}
          <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-[var(--border-default)] flex flex-col min-h-0">
            <div className="p-3 border-b border-[var(--border-default)] shrink-0">
              <div className="relative">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari pengirim status..."
                  className="w-full rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:bg-[var(--bg-input)] focus:border-[var(--primary)]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-default)]/60">
              {loading && groups.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 className="h-5 w-5 animate-spin text-[var(--primary)]" />
                  <span>Memuat status...</span>
                </div>
              ) : filteredGroups.length === 0 ? (
                <div className="py-12 px-4 text-center text-xs text-[var(--text-muted)]">
                  Belum ada status dalam rentang waktu ini.
                </div>
              ) : (
                filteredGroups.map((group) => {
                  const isActive = activeSenderJid === group.sender_jid;
                  const hasUnviewed = group.items.some((item) => !viewedIds.has(item.id));
                  const latestItem = group.items[group.items.length - 1];
                  return (
                    <button
                      key={group.sender_jid}
                      type="button"
                      onClick={() => openGroup(group)}
                      className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition cursor-pointer ${
                        isActive
                          ? 'bg-[var(--primary-soft)]'
                          : 'hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div
                        className={`rounded-full p-0.5 shrink-0 ${
                          hasUnviewed
                            ? 'ring-2 ring-emerald-500'
                            : 'ring-2 ring-[var(--border-default)]'
                        }`}
                      >
                        <Avatar
                          deviceId={deviceId}
                          jid={group.sender_jid}
                          name={group.sender_name}
                          size="sm"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold truncate text-[var(--text-primary)]">
                            {group.sender_name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] tabular-nums shrink-0">
                            {group.items.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                          {renderMediaBadge(latestItem)}
                          <span className="truncate">
                            {formatStatusTime(group.latest_timestamp)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Story Viewer */}
          <div className="md:col-span-8 bg-slate-950 text-white flex flex-col min-h-0 relative select-none">
            {!activeGroup || !activeItem ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-400">
                <CircleDashed className="h-12 w-12 text-emerald-500/50" />
                <div className="text-sm font-medium text-slate-200">
                  Pilih kontak untuk melihat status
                </div>
                <p className="text-xs max-w-xs text-slate-400">
                  Klik salah satu kontak di daftar sebelah kiri. Gunakan tombol panah kiri/kanan pada keyboard untuk berpindah slide.
                </p>
              </div>
            ) : (
              <>
                {/* Segmented Progress Bar */}
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5 shrink-0">
                  {activeGroup.items.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSlideIndex(idx)}
                      aria-label={`Slide ${idx + 1} dari ${activeGroup.items.length}`}
                      className="flex-1 h-1.5 rounded-full overflow-hidden bg-white/20 cursor-pointer"
                    >
                      <div
                        className={`h-full transition-all ${
                          idx <= slideIndex ? 'bg-emerald-400 w-full' : 'w-0'
                        }`}
                      />
                    </button>
                  ))}
                </div>

                {/* Viewer Header */}
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 border-b border-white/10 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      deviceId={deviceId}
                      jid={activeGroup.sender_jid}
                      name={activeGroup.sender_name}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate text-white">
                        {activeGroup.sender_name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {formatStatusTime(activeItem.timestamp)} · {slideIndex + 1}/
                        {activeGroup.items.length}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeItem.has_media && (
                      <a
                        href={buildMessageMediaUrl(deviceId, activeItem.id, 'status@broadcast', {
                          filename: activeItem.filename,
                          download: true,
                        })}
                        download={activeItem.filename || `status-${activeItem.id}`}
                        title="Unduh media status"
                        className="px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white text-xs inline-flex items-center gap-1.5 transition"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Unduh</span>
                      </a>
                    )}
                    {!activeGroup.is_from_me && (
                      <button
                        type="button"
                        onClick={() => {
                          onStartChat({
                            jid: activeGroup.sender_jid,
                            name: activeGroup.sender_name,
                            last_message_time: activeGroup.latest_timestamp || new Date().toISOString(),
                          });
                          onClose();
                        }}
                        className="px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span>Buka Chat</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Slide Stage */}
                <div className="flex-1 min-h-0 flex items-center justify-center p-6 relative overflow-hidden">
                  {canGoPrev && (
                    <button
                      type="button"
                      onClick={goPrev}
                      aria-label="Status sebelumnya"
                      className="absolute left-3 z-10 p-2 rounded-full bg-black/50 hover:bg-black/75 text-white border border-white/15 cursor-pointer transition"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                  )}

                  {renderSlideMedia(activeItem)}

                  {canGoNext && (
                    <button
                      type="button"
                      onClick={goNext}
                      aria-label="Status berikutnya"
                      className="absolute right-3 z-10 p-2 rounded-full bg-black/50 hover:bg-black/75 text-white border border-white/15 cursor-pointer transition"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  )}
                </div>

                {/* Caption footer for media statuses */}
                {activeItem.has_media && activeItem.content && (
                  <div className="px-6 py-3 bg-black/60 border-t border-white/10 text-center text-xs sm:text-sm text-slate-100 whitespace-pre-wrap break-words shrink-0 max-h-28 overflow-y-auto">
                    {activeItem.content}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
