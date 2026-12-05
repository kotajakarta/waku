import { useEffect, useRef, useState } from 'react';
import { Users, Radio } from 'lucide-react';
import { api, buildMediaProxyUrl, getSenderColor, normalizePhoneNumber } from '../lib/api';

const avatarUrlCache = new Map<string, string>();
const avatarVersionMap = new Map<string, number>();
const avatarListeners = new Set<() => void>();
const avatarInFlight = new Map<string, Promise<string>>();

const MAX_CONCURRENT_AVATARS = 2;
let activeAvatarRequests = 0;
const avatarQueue: Array<() => void> = [];

function drainAvatarQueue(): void {
  while (activeAvatarRequests < MAX_CONCURRENT_AVATARS && avatarQueue.length > 0) {
    const next = avatarQueue.shift();
    if (next) next();
  }
}

function enqueueAvatarFetch(deviceId: string, jid: string, cacheKey: string): Promise<string> {
  if (avatarUrlCache.has(cacheKey)) {
    return Promise.resolve(avatarUrlCache.get(cacheKey) ?? '');
  }
  const existing = avatarInFlight.get(cacheKey);
  if (existing) return existing;

  const promise = new Promise<string>((resolve) => {
    const run = (): void => {
      activeAvatarRequests += 1;
      api
        .getAvatar(deviceId, jid)
        .then((res) => {
          const fetched = res.results?.url ?? '';
          avatarUrlCache.set(cacheKey, fetched);
          resolve(fetched);
        })
        .catch(() => {
          avatarUrlCache.set(cacheKey, '');
          resolve('');
        })
        .finally(() => {
          activeAvatarRequests = Math.max(0, activeAvatarRequests - 1);
          avatarInFlight.delete(cacheKey);
          drainAvatarQueue();
        });
    };

    avatarQueue.push(run);
    drainAvatarQueue();
  });

  avatarInFlight.set(cacheKey, promise);
  return promise;
}

export function invalidateAvatarCache(deviceId: string, jid?: string): void {
  const targetNum = jid ? normalizePhoneNumber(jid) : '';
  const prefix = `${deviceId}:`;
  const stamp = Date.now();

  for (const key of Array.from(avatarUrlCache.keys())) {
    if (!key.startsWith(prefix)) continue;
    if (!targetNum) {
      avatarUrlCache.delete(key);
      avatarVersionMap.set(key, stamp);
    } else {
      const keyJid = key.slice(prefix.length);
      if (normalizePhoneNumber(keyJid) === targetNum) {
        avatarUrlCache.delete(key);
        avatarVersionMap.set(key, stamp);
      }
    }
  }

  if (jid) {
    avatarVersionMap.set(`${deviceId}:${jid}`, stamp);
  } else {
    avatarVersionMap.set(`${deviceId}:*`, stamp);
  }

  for (const listener of avatarListeners) {
    listener();
  }
}

interface AvatarProps {
  deviceId: string;
  jid: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  shape?: 'rounded' | 'circle';
}

export function Avatar({ deviceId, jid, name, size = 'md', shape = 'rounded' }: AvatarProps) {
  const cacheKey = `${deviceId}:${jid}`;
  const [revision, setRevision] = useState(0);
  const [url, setUrl] = useState<string>(() => avatarUrlCache.get(cacheKey) ?? '');
  const [failed, setFailed] = useState(false);
  const [inView, setInView] = useState<boolean>(() => avatarUrlCache.has(cacheKey));
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isGroup = jid.endsWith('@g.us');
  const isNewsletter = jid.endsWith('@newsletter');
  const sizeClass =
    size === 'xs'
      ? 'h-7 w-7 text-[11px]'
      : size === 'sm'
        ? 'h-9 w-9 text-xs'
        : size === 'lg'
          ? 'h-14 w-14 text-base'
          : 'h-10 w-10 text-sm';
  const shapeClass = shape === 'circle' ? 'rounded-full' : 'rounded-lg';

  useEffect(() => {
    const onInvalidate = (): void => {
      setRevision((r) => r + 1);
    };
    avatarListeners.add(onInvalidate);
    return () => {
      avatarListeners.delete(onInvalidate);
    };
  }, []);

  // Reset displayed avatar immediately when switching contact/JID
  useEffect(() => {
    const cached = avatarUrlCache.get(cacheKey);
    setUrl(cached ?? '');
    setFailed(false);
    if (cached !== undefined) {
      setInView(true);
    }
  }, [cacheKey]);

  // Only trigger avatar fetch when Avatar enters or approaches the viewport
  useEffect(() => {
    if (inView) return;
    if (avatarUrlCache.has(cacheKey)) {
      setInView(true);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cacheKey, inView]);

  useEffect(() => {
    if (!inView || !deviceId || !jid || jid === 'status@broadcast' || isNewsletter) return;
    if (avatarUrlCache.has(cacheKey)) {
      setUrl(avatarUrlCache.get(cacheKey) ?? '');
      return;
    }

    let cancelled = false;
    void enqueueAvatarFetch(deviceId, jid, cacheKey).then((fetched) => {
      if (!cancelled) {
        setUrl(fetched);
        setFailed(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [inView, cacheKey, deviceId, jid, isNewsletter, revision]);

  const initials = (name || jid)
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  if (url && !failed) {
    const version = avatarVersionMap.get(cacheKey) ?? avatarVersionMap.get(`${deviceId}:*`) ?? 0;
    const baseProxyUrl = buildMediaProxyUrl(deviceId, url);
    const imgSrc = version > 0 ? `${baseProxyUrl}&_v=${version}` : baseProxyUrl;
    return (
      <img
        src={imgSrc}
        alt={name}
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${sizeClass} shrink-0 ${shapeClass} object-cover bg-[var(--bg-subtle)] border border-[var(--border-default)]`}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className={`${sizeClass} shrink-0 ${shapeClass} flex items-center justify-center font-semibold text-white select-none`}
      style={{
        backgroundColor: isGroup ? '#1d4ed8' : isNewsletter ? '#ea580c' : getSenderColor(jid),
      }}
    >
      {isGroup ? (
        <Users className="h-4 w-4" />
      ) : isNewsletter ? (
        <Radio className="h-4 w-4" />
      ) : (
        initials || '?'
      )}
    </div>
  );
}
