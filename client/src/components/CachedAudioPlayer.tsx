import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Loader2, Pause, Play, Volume2 } from 'lucide-react';
import { getCachedMediaBlob, saveCachedMediaBlob } from '../lib/mediaCache';
import {
  extractWaveformPeaks,
  fallbackWaveformBars,
  formatAudioDuration,
} from '../lib/audioUtils';

interface CachedAudioPlayerProps {
  cacheKey: string;
  src: string;
  isOut: boolean;
}

const PLAYBACK_RATES = [1, 1.5, 2] as const;
const WAVEFORM_BAR_COUNT = 28;

// Keep only one voice note playing at a time across the thread
let activeAudioElement: HTMLAudioElement | null = null;

export function CachedAudioPlayer({ cacheKey, src, isOut }: CachedAudioPlayerProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(0);
  const [error, setError] = useState(false);
  const [waveformBars, setWaveformBars] = useState<number[]>(() =>
    fallbackWaveformBars(cacheKey, WAVEFORM_BAR_COUNT)
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const fallbackBars = useMemo(
    () => fallbackWaveformBars(cacheKey, WAVEFORM_BAR_COUNT),
    [cacheKey]
  );

  useEffect(() => {
    let active = true;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setError(false);
    setWaveformBars(fallbackBars);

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
      void extractWaveformPeaks(blob, WAVEFORM_BAR_COUNT).then((res) => {
        if (!active || !res) return;
        setWaveformBars(res.bars);
        if (res.durationSec && res.durationSec > 0) {
          setDuration((prev) => (prev > 0 && Number.isFinite(prev) ? prev : res.durationSec!));
        }
      });
    });

    return () => {
      active = false;
      if (audioRef.current && activeAudioElement === audioRef.current) {
        activeAudioElement = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [cacheKey, fallbackBars]);

  function pauseOtherPlayers(current: HTMLAudioElement): void {
    if (activeAudioElement && activeAudioElement !== current) {
      activeAudioElement.pause();
    }
    activeAudioElement = current;
  }

  async function ensureLoadedAndPlay(): Promise<void> {
    if (audioRef.current && objectUrl) {
      if (playing) {
        audioRef.current.pause();
      } else {
        pauseOtherPlayers(audioRef.current);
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

      void extractWaveformPeaks(blob, WAVEFORM_BAR_COUNT).then((extracted) => {
        if (!extracted) return;
        setWaveformBars(extracted.bars);
        if (extracted.durationSec && extracted.durationSec > 0) {
          setDuration((prev) =>
            prev > 0 && Number.isFinite(prev) ? prev : extracted.durationSec!
          );
        }
      });

      // Play once audio element mounts with the new URL
      window.setTimeout(() => {
        const el = audioRef.current;
        if (!el) return;
        pauseOtherPlayers(el);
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

  function seekToRatio(ratio: number): void {
    if (!audioRef.current || !duration || !Number.isFinite(duration)) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const nextTime = clamped * duration;
    audioRef.current.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function handleWaveformClick(e: MouseEvent<HTMLDivElement>): void {
    e.stopPropagation();
    if (!duration || !Number.isFinite(duration)) {
      void ensureLoadedAndPlay();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    seekToRatio((e.clientX - rect.left) / rect.width);
  }

  function handleWaveformKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (!duration || !Number.isFinite(duration)) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekToRatio((currentTime + 5) / duration);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekToRatio((currentTime - 5) / duration);
    }
  }

  const rate = PLAYBACK_RATES[rateIndex]!;
  const progress = duration > 0 && Number.isFinite(duration) ? currentTime / duration : 0;

  return (
    <div
      data-testid="voice-note-player"
      onClick={(e) => e.stopPropagation()}
      className={`flex items-center gap-2.5 w-[268px] sm:w-[290px] max-w-full rounded-xl px-2.5 py-2 mb-1 border ${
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
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setDuration(d);
            }
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
            if (audioRef.current && activeAudioElement === audioRef.current) {
              activeAudioElement = null;
            }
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
        <div
          role="slider"
          tabIndex={0}
          aria-label="Posisi audio"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration || 0)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleWaveformClick}
          onKeyDown={handleWaveformKeyDown}
          className="flex items-center gap-[2px] h-7 cursor-pointer select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)] rounded"
        >
          {waveformBars.map((bar, idx) => {
            const barPos = (idx + 0.5) / waveformBars.length;
            const isPlayed = progress > 0 && barPos <= progress;
            return (
              <span
                key={idx}
                className={`flex-1 rounded-full transition-colors ${
                  isPlayed
                    ? isOut
                      ? 'bg-white'
                      : 'bg-[var(--primary)]'
                    : isOut
                      ? 'bg-white/35'
                      : 'bg-[var(--text-muted)]/35'
                }`}
                style={{ height: `${Math.round(bar * 100)}%` }}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[10px] mt-0.5 tabular-nums opacity-80">
          <span className="inline-flex items-center gap-1">
            <Volume2 className="h-3 w-3" />
            {error
              ? 'Gagal memuat'
              : playing || currentTime > 0
                ? formatAudioDuration(currentTime)
                : duration > 0
                  ? formatAudioDuration(duration)
                  : 'Pesan suara'}
          </span>
          {duration > 0 && <span>{formatAudioDuration(duration)}</span>}
        </div>
      </div>

      <button
        type="button"
        onClick={handleCycleRate}
        title="Kecepatan putar"
        className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold tabular-nums shrink-0 cursor-pointer transition ${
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
