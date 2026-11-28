import { useEffect, useState } from 'react';
import { Users, Radio } from 'lucide-react';
import { api, buildMediaProxyUrl, getSenderColor } from '../lib/api';

const avatarUrlCache = new Map<string, string>();

interface AvatarProps {
  deviceId: string;
  jid: string;
  name: string;
  size?: 'sm' | 'md' | 'lg';
}

export function Avatar({ deviceId, jid, name, size = 'md' }: AvatarProps) {
  const cacheKey = `${deviceId}:${jid}`;
  const [url, setUrl] = useState<string>(() => avatarUrlCache.get(cacheKey) ?? '');
  const [failed, setFailed] = useState(false);

  const isGroup = jid.endsWith('@g.us');
  const isNewsletter = jid.endsWith('@newsletter');
  const sizeClass =
    size === 'sm' ? 'h-9 w-9 text-xs' : size === 'lg' ? 'h-14 w-14 text-base' : 'h-10 w-10 text-sm';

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
  }, [cacheKey, deviceId, jid, isNewsletter]);

  const initials = (name || jid)
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  if (url && !failed) {
    return (
      <img
        src={buildMediaProxyUrl(deviceId, url)}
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
