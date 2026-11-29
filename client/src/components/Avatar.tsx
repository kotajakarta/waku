import { useEffect, useState } from 'react';
import { Users, Radio } from 'lucide-react';
import { api, buildMediaProxyUrl, getSenderColor, normalizePhoneNumber } from '../lib/api';

const avatarUrlCache = new Map<string, string>();
const avatarVersionMap = new Map<string, number>();
const avatarListeners = new Set<() => void>();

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
  size?: 'sm' | 'md' | 'lg';
}

export function Avatar({ deviceId, jid, name, size = 'md' }: AvatarProps) {
  const cacheKey = `${deviceId}:${jid}`;
  const [revision, setRevision] = useState(0);
  const [url, setUrl] = useState<string>(() => avatarUrlCache.get(cacheKey) ?? '');
  const [failed, setFailed] = useState(false);

  const isGroup = jid.endsWith('@g.us');
  const isNewsletter = jid.endsWith('@newsletter');
  const sizeClass =
    size === 'sm' ? 'h-9 w-9 text-xs' : size === 'lg' ? 'h-14 w-14 text-base' : 'h-10 w-10 text-sm';

  useEffect(() => {
    const onInvalidate = (): void => {
      setRevision((r) => r + 1);
    };
    avatarListeners.add(onInvalidate);
    return () => {
      avatarListeners.delete(onInvalidate);
    };
  }, []);

  useEffect(() => {
    if (!deviceId || !jid || jid === 'status@broadcast' || isNewsletter) return;
    if (avatarUrlCache.has(cacheKey)) {
      setUrl(avatarUrlCache.get(cacheKey) ?? '');
      return;
    }

    let cancelled = false;
    api
      .getAvatar(deviceId, jid)
      .then((res) => {
        const fetched = res.results?.url ?? '';
        avatarUrlCache.set(cacheKey, fetched);
        if (!cancelled) {
          setUrl(fetched);
          setFailed(false);
        }
      })
      .catch(() => {
        avatarUrlCache.set(cacheKey, '');
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, deviceId, jid, isNewsletter, revision]);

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
        className={`${sizeClass} shrink-0 rounded-lg object-cover bg-[var(--bg-subtle)] border border-[var(--border-default)]`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} shrink-0 rounded-lg flex items-center justify-center font-semibold text-white select-none`}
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
