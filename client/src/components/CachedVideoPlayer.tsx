import { useEffect, useRef, useState } from 'react';
import { Film, Loader2, Play, RotateCcw } from 'lucide-react';
import {
  formatMediaBytes,
  getCachedMediaBlob,
  MAX_SINGLE_MEDIA_BYTES,
  saveCachedMediaBlob,
} from '../lib/mediaCache';

interface CachedVideoPlayerProps {
  cacheKey: string;
  src: string;
  filename?: string | null;
  fileLength?: number | null;
  isOut: boolean;
}

export function CachedVideoPlayer({
  cacheKey,
  src,
  filename,
  fileLength,
  isOut,
}: CachedVideoPlayerProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [streamDirect, setStreamDirect] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [checkingCache, setCheckingCache] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    setCheckingCache(true);
    setStreamDirect(false);
    setAutoPlay(false);
    setError(null);
    setLoading(false);

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
      setObjectUrl(null);
    }

    void getCachedMediaBlob(cacheKey)
      .then((blob) => {
        if (!active) return;
        if (blob) {
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          setObjectUrl(url);
        }
      })
      .finally(() => {
        if (active) setCheckingCache(false);
      });

    return () => {
      active = false;
      abortRef.current?.abort();
      abortRef.current = null;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [cacheKey]);

  async function handleLoadAndPlay(): Promise<void> {
    if (loading) return;
    setError(null);

    // Very large videos stream directly from server disk cache without filling IndexedDB
    if (typeof fileLength === 'number' && fileLength > MAX_SINGLE_MEDIA_BYTES) {
      setAutoPlay(true);
      setStreamDirect(true);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    try {
      const res = await fetch(src, {
        credentials: 'include',
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const contentLengthHeader = res.headers.get('content-length');
      const declaredSize = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
      if (Number.isFinite(declaredSize) && declaredSize > MAX_SINGLE_MEDIA_BYTES) {
        controller.abort();
        setAutoPlay(true);
        setStreamDirect(true);
        return;
      }

      const blob = await res.blob();
      if (controller.signal.aborted) return;

      if (blob.size <= MAX_SINGLE_MEDIA_BYTES) {
        void saveCachedMediaBlob(cacheKey, blob, blob.type);
      }

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setAutoPlay(true);
      setObjectUrl(url);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Gagal memuat video');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoading(false);
    }
  }

  const videoSrc = objectUrl ?? (streamDirect ? src : null);

  if (videoSrc) {
    return (
      <video
        src={videoSrc}
        controls
        autoPlay={autoPlay}
        preload="metadata"
        playsInline
        onClick={(e) => e.stopPropagation()}
        className="max-h-72 w-full rounded-md mb-1.5 bg-black"
      />
    );
  }

  const sizeLabel =
    typeof fileLength === 'number' && fileLength > 0 ? formatMediaBytes(fileLength) : null;

  return (
    <button
      type="button"
      disabled={checkingCache || loading}
      onClick={(e) => {
        e.stopPropagation();
        void handleLoadAndPlay();
      }}
      className={`group relative w-64 max-w-full rounded-md mb-1.5 px-3.5 py-4 border flex items-center gap-3 text-left transition cursor-pointer disabled:cursor-wait ${
        isOut
          ? 'bg-black/30 hover:bg-black/40 border-white/15 text-white'
          : 'bg-slate-900/90 hover:bg-slate-900 border-[var(--border-default)] text-white'
      }`}
    >
      <div className="h-11 w-11 rounded-full bg-white/15 group-hover:bg-white/25 flex items-center justify-center shrink-0 transition">
        {loading || checkingCache ? (
          <Loader2 className="h-5 w-5 animate-spin text-white" />
        ) : error ? (
          <RotateCcw className="h-5 w-5 text-amber-300" />
        ) : (
          <Play className="h-5 w-5 text-white fill-white ml-0.5" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs font-medium truncate">
          <Film className="h-3.5 w-3.5 shrink-0 text-white/75" />
          <span className="truncate">{filename || 'Video'}</span>
        </div>
        <div className="text-[11px] text-white/75 mt-0.5">
          {loading
            ? 'Memuat video...'
            : error
              ? 'Gagal memuat — klik untuk coba lagi'
              : sizeLabel
                ? `Klik untuk putar · ${sizeLabel}`
                : 'Klik untuk putar'}
        </div>
      </div>
    </button>
  );
}
