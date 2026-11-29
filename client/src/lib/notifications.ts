const SOUND_PREF_KEY = 'waku_notif_sound';

export function isNotificationSoundEnabled(): boolean {
  try {
    const saved = localStorage.getItem(SOUND_PREF_KEY);
    return saved === null ? true : saved === '1';
  } catch {
    return true;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage quota errors
  }
}

export function playNotificationSound(): void {
  if (!isNotificationSoundEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.23);
    osc.onended = () => {
      void ctx.close().catch(() => undefined);
    };
  } catch {
    // autoplay may be blocked before first user interaction
  }
}

interface WakuDesktopNotificationBridge {
  showNotification?: (payload: {
    title: string;
    body: string;
    tag?: string;
  }) => Promise<{ shown: boolean }>;
  onNotificationClicked?: (callback: (payload: { tag?: string }) => void) => () => void;
}

const notificationClickHandlers = new Map<string, () => void>();
let desktopClickListenerBound = false;
let notifSeq = 0;

function getDesktopBridge(): WakuDesktopNotificationBridge | undefined {
  return (window as unknown as { wakuApp?: WakuDesktopNotificationBridge }).wakuApp;
}

function ensureDesktopClickListener(): void {
  if (desktopClickListenerBound) return;
  const bridge = getDesktopBridge();
  if (!bridge?.onNotificationClicked) return;
  desktopClickListenerBound = true;
  bridge.onNotificationClicked((payload) => {
    const tag = payload?.tag;
    if (!tag) return;
    const handler = notificationClickHandlers.get(tag);
    if (handler) {
      notificationClickHandlers.delete(tag);
      handler();
    }
  });
}

export function requestDesktopNotificationPermission(): void {
  if (getDesktopBridge()?.showNotification) return;
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => undefined);
  }
}

export function showDesktopNotification(
  title: string,
  body: string,
  onClick?: () => void
): void {
  const safeBody = body.slice(0, 140);
  const bridge = getDesktopBridge();
  if (bridge?.showNotification) {
    ensureDesktopClickListener();
    const tag = onClick ? `notif-${++notifSeq}` : undefined;
    if (tag && onClick) {
      notificationClickHandlers.set(tag, onClick);
      if (notificationClickHandlers.size > 30) {
        const oldest = notificationClickHandlers.keys().next().value;
        if (oldest) notificationClickHandlers.delete(oldest);
      }
    }
    void bridge.showNotification({ title, body: safeBody, tag }).catch(() => undefined);
    return;
  }

  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  try {
    const notif = new Notification(title, {
      body: safeBody,
      icon: '/waku.ico',
      badge: '/waku.ico',
      silent: true,
    });
    if (onClick) {
      notif.onclick = () => {
        window.focus();
        onClick();
        notif.close();
      };
    }
  } catch {
    // ignore OS notification errors
  }
}
