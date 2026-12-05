export interface GowaClientConfig {
  baseUrl: string;
  username: string;
  password: string;
}

export class GowaApiError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'GowaApiError';
    this.statusCode = statusCode;
  }
}

export interface GowaMediaResult {
  contentType: string;
  buffer: Buffer;
}

export interface GowaDownloadedMedia {
  message_id?: string;
  file_url?: string;
  file_path?: string;
  filename?: string;
  media_type?: string;
}

export interface GowaClient {
  readonly baseUrl: string;
  listDevices(): Promise<unknown>;
  createDevice(deviceId: string): Promise<unknown>;
  deleteDevice(deviceId: string): Promise<unknown>;
  getDeviceStatus(deviceId: string): Promise<unknown>;
  getLoginQr(deviceId: string): Promise<unknown>;
  logoutDevice(deviceId: string): Promise<unknown>;
  reconnectDevice(deviceId: string): Promise<unknown>;
  getChats(
    deviceId: string,
    params: { limit?: number; offset?: number; search?: string; archived?: boolean }
  ): Promise<unknown>;
  getChatMessages(
    deviceId: string,
    chatJid: string,
    params: { limit?: number; offset?: number; search?: string }
  ): Promise<unknown>;
  sendMessage(
    deviceId: string,
    payload: { phone: string; message: string; reply_message_id?: string }
  ): Promise<unknown>;
  sendImage(
    deviceId: string,
    payload: {
      phone: string;
      caption?: string;
      file: Buffer;
      filename: string;
      mimetype: string;
      replyMessageId?: string;
    }
  ): Promise<unknown>;
  sendFile(
    deviceId: string,
    payload: {
      phone: string;
      caption?: string;
      file: Buffer;
      filename: string;
      mimetype: string;
      replyMessageId?: string;
    }
  ): Promise<unknown>;
  sendVideo(
    deviceId: string,
    payload: {
      phone: string;
      caption?: string;
      file: Buffer;
      filename: string;
      mimetype: string;
      replyMessageId?: string;
    }
  ): Promise<unknown>;
  sendAudio(
    deviceId: string,
    payload: {
      phone: string;
      file: Buffer;
      filename: string;
      mimetype: string;
      ptt?: boolean;
      replyMessageId?: string;
    }
  ): Promise<unknown>;
  editMessage(
    deviceId: string,
    messageId: string,
    payload: { phone: string; message: string }
  ): Promise<unknown>;
  getGroupInfo(deviceId: string, groupId: string): Promise<unknown>;
  reactMessage(
    deviceId: string,
    messageId: string,
    payload: { phone: string; emoji: string }
  ): Promise<unknown>;
  revokeMessage(deviceId: string, messageId: string, payload: { phone: string }): Promise<unknown>;
  markMessageRead(
    deviceId: string,
    messageId: string,
    payload: { phone: string }
  ): Promise<unknown>;
  getContacts(deviceId: string): Promise<unknown>;
  getGroups(deviceId: string): Promise<unknown>;
  getNewsletters(deviceId: string): Promise<unknown>;
  getAvatar(deviceId: string, phone: string): Promise<unknown>;
  updateAvatar(
    deviceId: string,
    payload: { file: Buffer; filename: string; mimetype: string }
  ): Promise<unknown>;
  checkUserOnWhatsApp(deviceId: string, phone: string): Promise<{ is_on_whatsapp: boolean }>;
  sendChatPresence(deviceId: string, phone: string, action: 'start' | 'stop'): Promise<unknown>;
  downloadMessageMedia(
    deviceId: string,
    messageId: string,
    phone: string
  ): Promise<GowaDownloadedMedia>;
  fetchMedia(mediaUrl: string): Promise<GowaMediaResult>;
}

export function isAllowedMediaUrl(rawUrl: string, gowaBaseUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const gowaOrigin = new URL(gowaBaseUrl);
    if (parsed.origin === gowaOrigin.origin) {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    return host === 'pps.whatsapp.net' || host.endsWith('.whatsapp.net');
  } catch {
    return false;
  }
}

export function createGowaClient(config: GowaClientConfig): GowaClient {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const authHeader =
    config.username && config.password
      ? `Basic ${Buffer.from(`${config.username}:${config.password}`).toString('base64')}`
      : '';

  const avatarCache = new Map<string, { expiresAt: number; data: unknown }>();
  const mediaDownloadCache = new Map<string, { expiresAt: number; data: GowaDownloadedMedia }>();
  const mediaBufferCache = new Map<string, { expiresAt: number; data: GowaMediaResult }>();
  const MEDIA_CACHE_TTL_MS = 2 * 60 * 1000;
  const MEDIA_CACHE_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
  const MEDIA_CACHE_MAX_SINGLE_BYTES = 30 * 1024 * 1024;
  const MEDIA_CACHE_MAX_ENTRIES = 20;
  let mediaBufferCacheBytes = 0;

  function pruneMediaBufferCache(now: number): void {
    for (const [key, entry] of mediaBufferCache) {
      if (entry.expiresAt <= now) {
        mediaBufferCacheBytes -= entry.data.buffer.length;
        mediaBufferCache.delete(key);
      }
    }
  }

  function setMediaBufferCache(url: string, data: GowaMediaResult): void {
    const size = data.buffer.length;
    if (size === 0 || size > MEDIA_CACHE_MAX_SINGLE_BYTES) return;
    const now = Date.now();
    pruneMediaBufferCache(now);

    const existing = mediaBufferCache.get(url);
    if (existing) {
      mediaBufferCacheBytes -= existing.data.buffer.length;
      mediaBufferCache.delete(url);
    }

    while (
      mediaBufferCache.size >= MEDIA_CACHE_MAX_ENTRIES ||
      mediaBufferCacheBytes + size > MEDIA_CACHE_MAX_TOTAL_BYTES
    ) {
      const oldestKey = mediaBufferCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = mediaBufferCache.get(oldestKey);
      if (oldest) mediaBufferCacheBytes -= oldest.data.buffer.length;
      mediaBufferCache.delete(oldestKey);
    }

    mediaBufferCache.set(url, { expiresAt: now + MEDIA_CACHE_TTL_MS, data });
    mediaBufferCacheBytes += size;
  }

  async function requestJson(
    endpoint: string,
    options: {
      method?: string;
      deviceId?: string;
      body?: unknown;
      formData?: FormData;
      timeoutMs?: number;
    } = {}
  ): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    if (options.deviceId) {
      headers['X-Device-Id'] = options.deviceId;
    }

    let bodyInit: FormData | string | undefined;
    if (options.formData) {
      bodyInit = options.formData;
    } else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyInit = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      const timeoutMs = options.timeoutMs ?? 20_000;
      response = await fetch(`${baseUrl}${endpoint}`, {
        method: options.method ?? 'GET',
        headers,
        body: bodyInit,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new GowaApiError('Failed to reach GOWA server', 502);
    }

    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { message: text };
      }
    }

    if (!response.ok) {
      const errMsg =
        typeof parsed.message === 'string' && parsed.message.length > 0
          ? parsed.message
          : `GOWA upstream error (${response.status})`;
      throw new GowaApiError(errMsg, response.status);
    }

    return 'results' in parsed ? parsed.results : parsed;
  }

  return {
    baseUrl,

    async listDevices(): Promise<unknown> {
      return requestJson('/devices');
    },

    async createDevice(deviceId: string): Promise<unknown> {
      return requestJson('/devices', {
        method: 'POST',
        body: { device_id: deviceId },
      });
    },

    async deleteDevice(deviceId: string): Promise<unknown> {
      return requestJson(`/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
    },

    async getDeviceStatus(deviceId: string): Promise<unknown> {
      return requestJson(`/devices/${encodeURIComponent(deviceId)}/status`, {
        deviceId,
      });
    },

    async getLoginQr(deviceId: string): Promise<unknown> {
      return requestJson('/app/login', { deviceId });
    },

    async logoutDevice(deviceId: string): Promise<unknown> {
      return requestJson('/app/logout', { deviceId });
    },

    async reconnectDevice(deviceId: string): Promise<unknown> {
      return requestJson('/app/reconnect', { deviceId });
    },

    async getChats(deviceId, params): Promise<unknown> {
      const qs = new URLSearchParams();
      qs.set('limit', String(params.limit ?? 50));
      qs.set('offset', String(params.offset ?? 0));
      if (params.search) qs.set('search', params.search);
      if (params.archived !== undefined) qs.set('archived', String(params.archived));
      return requestJson(`/chats?${qs.toString()}`, { deviceId });
    },

    async getChatMessages(deviceId, chatJid, params): Promise<unknown> {
      const qs = new URLSearchParams();
      qs.set('limit', String(params.limit ?? 50));
      qs.set('offset', String(params.offset ?? 0));
      if (params.search) qs.set('search', params.search);
      return requestJson(`/chat/${encodeURIComponent(chatJid)}/messages?${qs.toString()}`, {
        deviceId,
      });
    },

    async sendMessage(deviceId, payload): Promise<unknown> {
      return requestJson('/send/message', {
        method: 'POST',
        deviceId,
        body: payload,
      });
    },

    async sendImage(deviceId, payload): Promise<unknown> {
      const form = new FormData();
      form.append('phone', payload.phone);
      if (payload.caption) form.append('caption', payload.caption);
      if (payload.replyMessageId) form.append('reply_message_id', payload.replyMessageId);
      const blob = new Blob([new Uint8Array(payload.file)], { type: payload.mimetype });
      form.append('image', blob, payload.filename);
      return requestJson('/send/image', {
        method: 'POST',
        deviceId,
        formData: form,
      });
    },

    async sendFile(deviceId, payload): Promise<unknown> {
      const form = new FormData();
      form.append('phone', payload.phone);
      if (payload.caption) form.append('caption', payload.caption);
      if (payload.replyMessageId) form.append('reply_message_id', payload.replyMessageId);
      const blob = new Blob([new Uint8Array(payload.file)], { type: payload.mimetype });
      form.append('file', blob, payload.filename);
      return requestJson('/send/file', {
        method: 'POST',
        deviceId,
        formData: form,
      });
    },

    async sendVideo(deviceId, payload): Promise<unknown> {
      const form = new FormData();
      form.append('phone', payload.phone);
      if (payload.caption) form.append('caption', payload.caption);
      if (payload.replyMessageId) form.append('reply_message_id', payload.replyMessageId);
      const blob = new Blob([new Uint8Array(payload.file)], { type: payload.mimetype });
      form.append('video', blob, payload.filename);
      return requestJson('/send/video', {
        method: 'POST',
        deviceId,
        formData: form,
        timeoutMs: 60_000,
      });
    },

    async sendAudio(deviceId, payload): Promise<unknown> {
      const form = new FormData();
      form.append('phone', payload.phone);
      form.append('ptt', payload.ptt === false ? 'false' : 'true');
      if (payload.replyMessageId) {
        form.append('reply_message_id', payload.replyMessageId);
      }
      const cleanMime = (payload.mimetype || 'audio/ogg').split(';')[0]?.trim() || 'audio/ogg';
      const blob = new Blob([new Uint8Array(payload.file)], { type: cleanMime });
      form.append('audio', blob, payload.filename);
      return requestJson('/send/audio', {
        method: 'POST',
        deviceId,
        formData: form,
        timeoutMs: 30_000,
      });
    },

    async editMessage(deviceId, messageId, payload): Promise<unknown> {
      return requestJson(`/message/${encodeURIComponent(messageId)}/update`, {
        method: 'POST',
        deviceId,
        body: payload,
      });
    },

    async getGroupInfo(deviceId, groupId): Promise<unknown> {
      const qs = new URLSearchParams({ group_id: groupId });
      return requestJson(`/group/info?${qs.toString()}`, { deviceId, timeoutMs: 10_000 });
    },

    async reactMessage(deviceId, messageId, payload): Promise<unknown> {
      return requestJson(`/message/${encodeURIComponent(messageId)}/react`, {
        method: 'POST',
        deviceId,
        body: payload,
      });
    },

    async revokeMessage(deviceId, messageId, payload): Promise<unknown> {
      return requestJson(`/message/${encodeURIComponent(messageId)}/revoke`, {
        method: 'POST',
        deviceId,
        body: payload,
      });
    },

    async markMessageRead(deviceId, messageId, payload): Promise<unknown> {
      return requestJson(`/message/${encodeURIComponent(messageId)}/read`, {
        method: 'POST',
        deviceId,
        body: payload,
        timeoutMs: 3_500,
      });
    },

    async getContacts(deviceId): Promise<unknown> {
      return requestJson('/user/my/contacts', { deviceId, timeoutMs: 10_000 });
    },

    async getGroups(deviceId): Promise<unknown> {
      return requestJson('/user/my/groups', { deviceId, timeoutMs: 10_000 });
    },

    async getNewsletters(deviceId): Promise<unknown> {
      return requestJson('/user/my/newsletters', { deviceId, timeoutMs: 15_000 });
    },

    async getAvatar(deviceId, phone): Promise<unknown> {
      const key = `${deviceId}:${phone}`;
      const cached = avatarCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }
      try {
        const data = await requestJson(`/user/avatar?phone=${encodeURIComponent(phone)}`, {
          deviceId,
          timeoutMs: 5_000,
        });
        avatarCache.set(key, { expiresAt: Date.now() + 10 * 60 * 1000, data });
        return data;
      } catch {
        const fallback = { url: '' };
        avatarCache.set(key, { expiresAt: Date.now() + 2 * 60 * 1000, data: fallback });
        return fallback;
      }
    },

    async updateAvatar(deviceId, payload): Promise<unknown> {
      const form = new FormData();
      const blob = new Blob([new Uint8Array(payload.file)], { type: payload.mimetype });
      form.append('avatar', blob, payload.filename);
      const data = await requestJson('/user/avatar', {
        method: 'POST',
        deviceId,
        formData: form,
      });
      const prefix = `${deviceId}:`;
      for (const key of avatarCache.keys()) {
        if (key.startsWith(prefix)) {
          avatarCache.delete(key);
        }
      }
      return data;
    },

    async checkUserOnWhatsApp(deviceId, phone): Promise<{ is_on_whatsapp: boolean }> {
      const cleaned = phone.replace(/@.+$/, '').replace(/[^\d]/g, '');
      const data = (await requestJson(`/user/check?phone=${encodeURIComponent(cleaned)}`, {
        deviceId,
      })) as { is_on_whatsapp?: boolean };
      return { is_on_whatsapp: Boolean(data?.is_on_whatsapp) };
    },

    async sendChatPresence(deviceId, phone, action): Promise<unknown> {
      return requestJson('/send/chat-presence', {
        method: 'POST',
        deviceId,
        body: { phone, action },
        timeoutMs: 3_000,
      });
    },

    async downloadMessageMedia(deviceId, messageId, phone): Promise<GowaDownloadedMedia> {
      const key = `${deviceId}:${phone}:${messageId}`;
      const cached = mediaDownloadCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }
      const data = (await requestJson(
        `/message/${encodeURIComponent(messageId)}/download?phone=${encodeURIComponent(phone)}`,
        { deviceId, timeoutMs: 60_000 }
      )) as GowaDownloadedMedia;
      if (data && (data.file_url || data.file_path)) {
        mediaDownloadCache.set(key, { expiresAt: Date.now() + 30 * 60 * 1000, data });
      }
      return data;
    },

    async fetchMedia(mediaUrl: string): Promise<GowaMediaResult> {
      const resolvedUrl = mediaUrl.startsWith('/') ? `${baseUrl}${mediaUrl}` : mediaUrl;
      if (!isAllowedMediaUrl(resolvedUrl, baseUrl)) {
        throw new GowaApiError('Media URL host is not allowed', 400);
      }

      const now = Date.now();
      const cached = mediaBufferCache.get(resolvedUrl);
      if (cached && cached.expiresAt > now) {
        return cached.data;
      }
      if (cached) {
        mediaBufferCacheBytes -= cached.data.buffer.length;
        mediaBufferCache.delete(resolvedUrl);
      }

      const headers: Record<string, string> = {};
      if (new URL(resolvedUrl).origin === new URL(baseUrl).origin && authHeader) {
        headers.Authorization = authHeader;
      }

      const res = await fetch(resolvedUrl, { headers });
      if (!res.ok) {
        throw new GowaApiError(`Failed to fetch media (${res.status})`, res.status);
      }
      const contentType = res.headers.get('content-type') || 'application/octet-stream';
      const arrayBuf = await res.arrayBuffer();
      const result: GowaMediaResult = { contentType, buffer: Buffer.from(arrayBuf) };
      setMediaBufferCache(resolvedUrl, result);
      return result;
    },
  };
}
