import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { getCachedMediaBlob, saveCachedMediaBlob } from '../lib/mediaCache';

interface CachedImageProps {
  cacheKey: string;
  src: string;
  alt: string;
  className?: string;
  skeletonClassName?: string;
  onClick?: (e: MouseEvent<HTMLImageElement>) => void;
}

export function CachedImage({
  cacheKey,
  src,
  alt,
  className,
  skeletonClassName,
  onClick,
}: CachedImageProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
      setResolvedSrc(null);
    }

    void (async () => {
      const cached = await getCachedMediaBlob(cacheKey);
      if (!active) return;
      if (cached) {
        const url = URL.createObjectURL(cached);
        objectUrlRef.current = url;
        setResolvedSrc(url);
        return;
      }

      try {
        const res = await fetch(src, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (!active || controller.signal.aborted) return;
        void saveCachedMediaBlob(cacheKey, blob, blob.type);
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        setResolvedSrc(url);
      } catch {
        if (active && !controller.signal.aborted) {
          setResolvedSrc(src);
        }
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [cacheKey, src]);

  if (!resolvedSrc) {
    return (
      <div
        className={
          skeletonClassName ??
          'h-44 w-56 max-w-full rounded-md mb-1.5 bg-black/15 animate-pulse'
        }
      />
    );
  }

  return <img src={resolvedSrc} alt={alt} onClick={onClick} className={className} />;
}
