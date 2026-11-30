import { useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play, Volume2 } from 'lucide-react';
import { getCachedMediaBlob, saveCachedMediaBlob } from '../lib/mediaCache';

interface CachedAudioPlayerProps {
  cacheKey: string;
  src: string;
  isOut: boolean;
}

const PLAYBACK_RATES = [1, 1.5, 2] as const;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function CachedAudioPlayer({ cacheKey, src, isOut }: CachedAudioPlayerProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(0);
  const [error, setError] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setError(false);

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
      setObjectUrl(null);
    }

    void getCachedMediaBlob(cacheKey).then((blob) => {
      if (!active || !blob) return;
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setObjectUrl(url);
    });

    return () => {
      active = false;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [cacheKey]);

  async function ensureLoadedAndPlay(): Promise<void> {
    if (audioRef.current && objectUrl) {
      if (playing) {
        audioRef.current.pause();
      } else {
        audioRef.current.playbackRate = PLAYBACK_RATES[rateIndex]!;
        await audioRef.current.play().catch(() => setError(true));
      }
      return;
    }

    if (loading) return;
    setLoading(true);
    setError(false);
    try {
      const res = await fetch(src, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      void saveCachedMediaBlob(cacheKey, blob, blob.type);
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setObjectUrl(url);

      // Play once audio element mounts with the new URL
      window.setTimeout(() => {
        const el = audioRef.current;
        if (!el) return;
        el.playbackRate = PLAYBACK_RATES[rateIndex]!;
        void el.play().catch(() => setError(true));
      }, 30);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  function handleCycleRate(): void {
    const nextIdx = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_RATES[nextIdx]!;
    }
  }

  function handleSeek(nextVal: number): void {
    if (!audioRef.current || !duration) return;
    audioRef.current.currentTime = nextVal;
    setCurrentTime(nextVal);
  }

  const rate = PLAYBACK_RATES[rateIndex]!;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`flex items-center gap-2.5 w-64 max-w-full rounded-md px-2.5 py-2 mb-1.5 border ${
        isOut
          ? 'bg-black/15 border-white/15 text-white'
          : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-primary)]'
      }`}
    >
      {objectUrl && (
        <audio
          ref={audioRef}
          src={objectUrl}
          preload="metadata"
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
        />
      )}

      <button
        type="button"
        disabled={loading}
        onClick={() => void ensureLoadedAndPlay()}
        aria-label={playing ? 'Jeda audio' : 'Putar audio'}
        className={`h-9 w-9 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
          isOut
            ? 'bg-white/20 hover:bg-white/30 text-white'
            : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white'
        }`}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="h-4 w-4 fill-current ml-0.5" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.1}
          value={duration ? currentTime : 0}
          disabled={!duration}
          onChange={(e) => handleSeek(Number(e.target.value))}
          aria-label="Posisi audio"
          className="w-full h-1.5 accent-[var(--primary)] cursor-pointer disabled:opacity-50"
        />
        <div className="flex items-center justify-between text-[10px] mt-0.5 tabular-nums opacity-80">
          <span className="inline-flex items-center gap-1">
            <Volume2 className="h-3 w-3" />
            {error
              ? 'Gagal memuat'
              : playing || currentTime > 0
                ? formatAudioTime(currentTime)
                : duration > 0
                  ? formatAudioTime(duration)
                  : 'Pesan suara'}
          </span>
          {duration > 0 && <span>{formatAudioTime(duration)}</span>}
        </div>
      </div>

      <button
        type="button"
        onClick={handleCycleRate}
        title="Kecepatan putar"
        className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold tabular-nums shrink-0 cursor-pointer transition ${
          isOut
            ? 'bg-white/15 hover:bg-white/25 text-white'
            : 'bg-[var(--bg-hover)] hover:bg-[var(--primary-soft)] text-[var(--text-secondary)]'
        }`}
      >
        {rate}x
      </button>
    </div>
  );
}
