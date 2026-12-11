import type {
  AdminUserRecord,
  AiCliConfigRecord,
  AiCliPresetRecord,
  BroadcastBlacklistRecord,
  BroadcastCampaignRecord,
  ChatItem,
  ChatTemplateRecord,
  ContactItem,
  ContactLabelItem,
  ContactSapaan,
  CrmContactRecord,
  CrmDuplicateSummary,
  CrmImportResult,
  DonationPaymentMethod,
  DonationRecordItem,
  DonationStatus,
  FundraisingCategory,
  FundraisingContactLookupItem,
  FundraisingDashboardData,
  FundraisingDonorItem,
  FundraisingProgramItem,
  FundraisingProgramStatus,
  DeviceRecord,
  DeviceStatus,
  GlobalSearchHit,
  GowaServerRecord,
  MessageItem,
  PinnedMessageRecord,
  SenderAgentMap,
  StatusGroupRecord,
  UserProfile,
} from '../types/wa';

const TOKEN_KEY = 'wa_gowa_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

/** Error thrown by API calls; status 0 means the request never reached the server. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError('Tidak dapat terhubung ke server', 0);
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

function uploadFormDataWithProgress<T>(
  path: string,
  form: FormData,
  onProgress?: (percent: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path, true);
    xhr.withCredentials = true;

    const token = getStoredToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    if (onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
    }

    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = xhr.responseText ? (JSON.parse(xhr.responseText) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve(data as T);
      } else {
        const message =
          typeof data.error === 'string' ? data.error : `Request failed (${xhr.status})`;
        reject(new Error(message));
      }
    };

    xhr.onerror = () => reject(new Error('Gagal mengunggah file (kesalahan jaringan)'));
    xhr.onabort = () => reject(new Error('Unggahan dibatalkan'));
    xhr.send(form);
  });
}

export function buildMediaProxyUrl(
  deviceId: string,
  rawUrl: string,
  options: { filename?: string; download?: boolean } = {}
): string {
  const token = getStoredToken() ?? '';
  const qs = new URLSearchParams({ url: rawUrl, token });
  if (options.filename) qs.set('filename', options.filename);
  if (options.download) qs.set('download', '1');
  return `/api/wa/${encodeURIComponent(deviceId)}/media?${qs.toString()}`;
}

export function buildMessageMediaUrl(
  deviceId: string,
  messageId: string,
  chatJid: string,
  options: { filename?: string; download?: boolean } = {}
): string {
  const token = getStoredToken() ?? '';
  const qs = new URLSearchParams({ phone: chatJid, token });
  if (options.filename) qs.set('filename', options.filename);
  if (options.download) qs.set('download', '1');
  return `/api/wa/${encodeURIComponent(deviceId)}/messages/${encodeURIComponent(messageId)}/media?${qs.toString()}`;
}

export const api = {
  async getSetupStatus(): Promise<{ needsSetup: boolean }> {
    return apiFetch('/api/auth/setup-status');
  },

  async initialSetup(payload: {
    name: string;
    username: string;
    email?: string;
    password: string;
    gowa?: {
      name?: string;
      baseUrl: string;
      username?: string;
      password?: string;
      deviceId?: string;
    };
  }): Promise<{ token: string; user: UserProfile }> {
    return apiFetch('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async login(identifier: string, password: string): Promise<{ token: string; user: UserProfile }> {
    return apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
  },

  async me(): Promise<{ user: UserProfile }> {
    return apiFetch('/api/auth/me');
  },

  async logout(): Promise<{ ok: boolean }> {
    return apiFetch('/api/auth/logout', { method: 'POST' });
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
    return apiFetch('/api/auth/password', {
      method: 'PATCH',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  async updateProfile(payload: {
    name: string;
    username: string;
    email: string;
  }): Promise<{ token: string; user: UserProfile }> {
    return apiFetch('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  // Admin
  async listUsers(): Promise<{ users: AdminUserRecord[] }> {
    return apiFetch('/api/admin/users');
  },

  async createUser(payload: {
    username: string;
    email: string;
    name: string;
    password: string;
    role: 'ADMIN' | 'USER';
  }): Promise<{ user: AdminUserRecord }> {
    return apiFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateUser(
    id: string,
    payload: {
      name?: string;
      email?: string;
      role?: 'ADMIN' | 'USER';
      isActive?: boolean;
      password?: string;
    }
  ): Promise<{ user: AdminUserRecord }> {
    return apiFetch(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteUser(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async assignUserDevices(
    userId: string,
    devices: Array<{ deviceId: string; canSend: boolean }>
  ): Promise<{ user: AdminUserRecord }> {
    return apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/devices`, {
      method: 'PUT',
      body: JSON.stringify({ devices }),
    });
  },

  async listDevices(): Promise<{ devices: DeviceRecord[] }> {
    return apiFetch('/api/admin/devices');
  },

  async createDevice(gowaDeviceId: string, label: string): Promise<{ device: DeviceRecord }> {
    return apiFetch('/api/admin/devices', {
      method: 'POST',
      body: JSON.stringify({ gowaDeviceId, label }),
    });
  },

  async deleteDevice(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/admin/devices/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // GOWA Servers (AES-256-GCM encrypted in backend)
  async listGowaServers(): Promise<{ servers: GowaServerRecord[] }> {
    return apiFetch('/api/admin/servers');
  },

  async createGowaServer(payload: {
    name: string;
    baseUrl: string;
    username: string;
    password: string;
    isActive: boolean;
  }): Promise<{ server: GowaServerRecord }> {
    return apiFetch('/api/admin/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateGowaServer(
    id: string,
    payload: {
      name?: string;
      baseUrl?: string;
      username?: string;
      password?: string;
      isActive?: boolean;
    }
  ): Promise<{ server: GowaServerRecord }> {
    return apiFetch(`/api/admin/servers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async activateGowaServer(id: string): Promise<{ server: GowaServerRecord }> {
    return apiFetch(`/api/admin/servers/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
    });
  },

  async testGowaServer(
    id: string
  ): Promise<{ ok: boolean; deviceCount?: number; message?: string }> {
    return apiFetch(`/api/admin/servers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    });
  },

  async deleteGowaServer(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/admin/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // GOWA WhatsApp operations
  async getDeviceStatus(deviceId: string): Promise<{ results: DeviceStatus }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/status`);
  },

  async getStatuses(
    deviceId: string,
    params: { hours?: number; limit?: number } = {}
  ): Promise<{ groups: StatusGroupRecord[]; totalItems: number }> {
    const qs = new URLSearchParams();
    if (params.hours !== undefined) qs.set('hours', String(params.hours));
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/statuses${query ? `?${query}` : ''}`
    );
  },

  async getLoginQr(
    deviceId: string
  ): Promise<{ results: { qr_link?: string; qr_duration?: number; message?: string } }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/login/qr`);
  },

  async logoutDevice(deviceId: string): Promise<{ results: unknown }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/logout`, { method: 'POST' });
  },

  async reconnectDevice(deviceId: string): Promise<{ results: unknown }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/reconnect`, { method: 'POST' });
  },

  async getChats(
    deviceId: string,
    params: { limit?: number; offset?: number; search?: string; archived?: boolean } = {}
  ): Promise<{
    results: { data: ChatItem[]; pagination: { limit: number; offset: number; total: number } };
  }> {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 60));
    qs.set('offset', String(params.offset ?? 0));
    if (params.search) qs.set('search', params.search);
    if (params.archived !== undefined) qs.set('archived', String(params.archived));
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/chats?${qs.toString()}`);
  },

  async getMessages(
    deviceId: string,
    chatJid: string,
    params: { limit?: number; offset?: number; search?: string } = {},
    options: { signal?: AbortSignal } = {}
  ): Promise<{
    results: { data: MessageItem[]; pagination: { limit: number; offset: number; total: number } };
    senderMap: SenderAgentMap;
  }> {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 60));
    qs.set('offset', String(params.offset ?? 0));
    if (params.search) qs.set('search', params.search);
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/chats/${encodeURIComponent(chatJid)}/messages?${qs.toString()}`,
      { signal: options.signal }
    );
  },

  async searchMessages(deviceId: string, q: string): Promise<GlobalSearchHit[]> {
    const qs = new URLSearchParams({ q });
    const data = await apiFetch<{ results?: GlobalSearchHit[] }>(
      `/api/wa/${encodeURIComponent(deviceId)}/search/messages?${qs.toString()}`
    );
    return Array.isArray(data.results) ? data.results : [];
  },

  async sendMessage(
    deviceId: string,
    payload: { phone: string; message: string; reply_message_id?: string }
  ): Promise<{ results: unknown }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/send/message`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async sendImage(
    deviceId: string,
    phone: string,
    file: File,
    caption?: string,
    onProgress?: (percent: number) => void,
    replyMessageId?: string
  ): Promise<{ results: unknown }> {
    const form = new FormData();
    form.append('phone', phone);
    if (caption) form.append('caption', caption);
    if (replyMessageId) form.append('reply_message_id', replyMessageId);
    form.append('image', file);
    return uploadFormDataWithProgress(
      `/api/wa/${encodeURIComponent(deviceId)}/send/image`,
      form,
      onProgress
    );
  },

  async sendFile(
    deviceId: string,
    phone: string,
    file: File,
    caption?: string,
    onProgress?: (percent: number) => void,
    replyMessageId?: string
  ): Promise<{ results: unknown }> {
    const form = new FormData();
    form.append('phone', phone);
    if (caption) form.append('caption', caption);
    if (replyMessageId) form.append('reply_message_id', replyMessageId);
    form.append('file', file);
    return uploadFormDataWithProgress(
      `/api/wa/${encodeURIComponent(deviceId)}/send/file`,
      form,
      onProgress
    );
  },

  async sendVideo(
    deviceId: string,
    phone: string,
    file: File,
    caption?: string,
    onProgress?: (percent: number) => void,
    replyMessageId?: string
  ): Promise<{ results: unknown }> {
    const form = new FormData();
    form.append('phone', phone);
    if (caption) form.append('caption', caption);
    if (replyMessageId) form.append('reply_message_id', replyMessageId);
    form.append('video', file);
    return uploadFormDataWithProgress(
      `/api/wa/${encodeURIComponent(deviceId)}/send/video`,
      form,
      onProgress
    );
  },

  async sendAudio(
    deviceId: string,
    phone: string,
    file: File | Blob,
    filename = 'voice-note.ogg',
    onProgress?: (percent: number) => void,
    options?: { ptt?: boolean; replyMessageId?: string }
  ): Promise<{ results: unknown }> {
    const form = new FormData();
    form.append('phone', phone);
    form.append('ptt', options?.ptt === false ? 'false' : 'true');
    if (options?.replyMessageId) {
      form.append('reply_message_id', options.replyMessageId);
    }
    const cleanType = (file.type || 'audio/ogg').split(';')[0]?.trim() || 'audio/ogg';
    const audioFile =
      file instanceof File ? file : new File([file], filename, { type: cleanType });
    form.append('audio', audioFile);
    return uploadFormDataWithProgress(
      `/api/wa/${encodeURIComponent(deviceId)}/send/audio`,
      form,
      onProgress
    );
  },

  async editMessage(
    deviceId: string,
    messageId: string,
    phone: string,
    message: string
  ): Promise<{ results: unknown }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/messages/${encodeURIComponent(messageId)}/edit`,
      {
        method: 'POST',
        body: JSON.stringify({ phone, message }),
      }
    );
  },

  async getGroupInfo(
    deviceId: string,
    groupJid: string
  ): Promise<{ group: import('../types/wa').GroupInfoRecord }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/groups/${encodeURIComponent(groupJid)}/info`
    );
  },

  async reactMessage(
    deviceId: string,
    messageId: string,
    phone: string,
    emoji: string
  ): Promise<{ results: unknown }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/messages/${encodeURIComponent(messageId)}/react`,
      {
        method: 'POST',
        body: JSON.stringify({ phone, emoji }),
      }
    );
  },

  async revokeMessage(
    deviceId: string,
    messageId: string,
    phone: string
  ): Promise<{ results: unknown }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/messages/${encodeURIComponent(messageId)}/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({ phone }),
      }
    );
  },

  async markMessageRead(
    deviceId: string,
    messageId: string,
    phone: string
  ): Promise<{ results: unknown }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/messages/${encodeURIComponent(messageId)}/read`,
      {
        method: 'POST',
        body: JSON.stringify({ phone }),
      }
    );
  },

  async sendChatPresence(
    deviceId: string,
    phone: string,
    action: 'start' | 'stop'
  ): Promise<{ results: unknown }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/send/presence`, {
      method: 'POST',
      body: JSON.stringify({ phone, action }),
    });
  },

  async getContacts(deviceId: string): Promise<{ results: { data: ContactItem[] } }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/contacts`);
  },

  async saveContact(
    deviceId: string,
    payload: { jid: string; name: string; notes?: string | null }
  ): Promise<{ contact: { id: string; jid: string; name: string; notes: string | null } }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/contacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteSavedContact(deviceId: string, jid: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/contacts/${encodeURIComponent(jid)}`,
      { method: 'DELETE' }
    );
  },

  async getAvatar(deviceId: string, phone: string): Promise<{ results: { url?: string } }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/avatar?phone=${encodeURIComponent(phone)}`
    );
  },

  async updateAvatar(deviceId: string, file: File): Promise<{ results: unknown }> {
    const form = new FormData();
    form.append('avatar', file);
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/avatar`, {
      method: 'POST',
      body: form,
    });
  },

  async updateChatPreferences(
    deviceId: string,
    chatJid: string,
    payload: {
      isPinned?: boolean;
      isArchived?: boolean;
      markedUnread?: boolean;
      markRead?: boolean;
      lastReadAt?: string;
    }
  ): Promise<{
    preference: {
      isPinned: boolean;
      pinnedAt: string | null;
      isArchived: boolean;
      markedUnread: boolean;
    };
  }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/chats/${encodeURIComponent(chatJid)}/preferences`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  async listPinnedMessages(
    deviceId: string,
    chatJid: string
  ): Promise<{ pins: PinnedMessageRecord[] }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/chats/${encodeURIComponent(chatJid)}/pins`
    );
  },

  async pinMessage(
    deviceId: string,
    chatJid: string,
    payload: {
      messageId: string;
      senderJid?: string;
      senderName?: string;
      content?: string;
      mediaType?: string | null;
      filename?: string | null;
      messageTime?: string | null;
      note?: string | null;
    }
  ): Promise<{ pin: PinnedMessageRecord }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/chats/${encodeURIComponent(chatJid)}/pins`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async unpinMessage(
    deviceId: string,
    chatJid: string,
    messageId: string
  ): Promise<{ deleted: boolean }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/chats/${encodeURIComponent(chatJid)}/pins/${encodeURIComponent(messageId)}`,
      {
        method: 'DELETE',
      }
    );
  },

  // CRM Labels & Contacts
  async listLabels(deviceId: string): Promise<{ labels: ContactLabelItem[] }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/labels`);
  },

  async createLabel(
    deviceId: string,
    payload: { name: string; color: string }
  ): Promise<{ label: ContactLabelItem }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/labels`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateLabel(
    deviceId: string,
    labelId: string,
    payload: { name?: string; color?: string }
  ): Promise<{ label: ContactLabelItem }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/labels/${encodeURIComponent(labelId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  async deleteLabel(deviceId: string, labelId: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/labels/${encodeURIComponent(labelId)}`,
      { method: 'DELETE' }
    );
  },

  async addContactsToLabel(
    deviceId: string,
    labelId: string,
    contacts: Array<{ jid: string; name?: string }>
  ): Promise<{ ok: boolean; added: number }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/labels/${encodeURIComponent(labelId)}/contacts`,
      {
        method: 'POST',
        body: JSON.stringify({ contacts }),
      }
    );
  },

  async listCrmContacts(
    deviceId: string,
    params: { labelId?: string; search?: string; onlyDuplicates?: boolean } = {}
  ): Promise<{ contacts: CrmContactRecord[]; duplicateSummary?: CrmDuplicateSummary }> {
    const qs = new URLSearchParams();
    if (params.labelId) qs.set('labelId', params.labelId);
    if (params.search) qs.set('search', params.search);
    if (params.onlyDuplicates) qs.set('onlyDuplicates', 'true');
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/crm/contacts?${qs.toString()}`);
  },

  async exportCrmContactsXlsx(
    deviceId: string,
    params: { labelId?: string; search?: string } = {}
  ): Promise<void> {
    const qs = new URLSearchParams();
    if (params.labelId) qs.set('labelId', params.labelId);
    if (params.search) qs.set('search', params.search);
    const token = getStoredToken();
    const res = await fetch(
      `/api/wa/${encodeURIComponent(deviceId)}/crm/contacts/export?${qs.toString()}`,
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }
    );
    if (!res.ok) {
      throw new Error('Gagal mengekspor kontak ke Excel');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kontak-waku-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async downloadCrmContactsTemplate(deviceId: string): Promise<void> {
    const token = getStoredToken();
    const res = await fetch(
      `/api/wa/${encodeURIComponent(deviceId)}/crm/contacts/import-template`,
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }
    );
    if (!res.ok) {
      throw new Error('Gagal mengunduh template Excel');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-kontak-waku.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async importCrmContactsXlsx(deviceId: string, file: File): Promise<CrmImportResult> {
    const form = new FormData();
    form.append('file', file);
    const token = getStoredToken();
    const res = await fetch(`/api/wa/${encodeURIComponent(deviceId)}/crm/contacts/import`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
    });
    const data = (await res.json().catch(() => ({}))) as CrmImportResult & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Gagal mengimpor kontak dari Excel');
    }
    return data;
  },

  async deduplicateCrmContacts(
    deviceId: string,
    canonicalPhone?: string
  ): Promise<{ ok: boolean; mergedGroups: number; removedCount: number }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/crm/contacts/deduplicate`, {
      method: 'POST',
      body: JSON.stringify(canonicalPhone ? { canonicalPhone } : {}),
    });
  },

  // Fundraising (Cross-device Enterprise Module)
  async getFundraisingDashboard(
    params: { from?: string; to?: string; programId?: string } = {}
  ): Promise<FundraisingDashboardData> {
    const qs = new URLSearchParams();
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.programId) qs.set('programId', params.programId);
    return apiFetch(`/api/fundraising/dashboard?${qs.toString()}`);
  },

  async listFundraisingPrograms(): Promise<{ programs: FundraisingProgramItem[] }> {
    return apiFetch('/api/fundraising/programs');
  },

  async createFundraisingProgram(payload: {
    name: string;
    category: FundraisingCategory;
    description?: string | null;
    targetAmount: number;
    startDate?: string | null;
    endDate?: string | null;
    status: FundraisingProgramStatus;
  }): Promise<{ program: FundraisingProgramItem }> {
    return apiFetch('/api/fundraising/programs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateFundraisingProgram(
    id: string,
    payload: Partial<{
      name: string;
      category: FundraisingCategory;
      description: string | null;
      targetAmount: number;
      startDate: string | null;
      endDate: string | null;
      status: FundraisingProgramStatus;
    }>
  ): Promise<{ program: FundraisingProgramItem }> {
    return apiFetch(`/api/fundraising/programs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteFundraisingProgram(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/fundraising/programs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async listDonations(
    params: {
      search?: string;
      programId?: string;
      status?: string;
      paymentMethod?: string;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<{
    donations: DonationRecordItem[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
    summary: { totalAmountFiltered: number; totalCount: number };
  }> {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.programId) qs.set('programId', params.programId);
    if (params.status) qs.set('status', params.status);
    if (params.paymentMethod) qs.set('paymentMethod', params.paymentMethod);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    return apiFetch(`/api/fundraising/donations?${qs.toString()}`);
  },

  async createDonation(payload: {
    programId?: string | null;
    phone: string;
    donorName: string;
    donorSapaan?: ContactSapaan | null;
    sourceDeviceId?: string | null;
    amount: number;
    donationDate: string;
    paymentMethod: DonationPaymentMethod;
    status: DonationStatus;
    receiptNo?: string | null;
    notes?: string | null;
  }): Promise<{ donation: DonationRecordItem }> {
    return apiFetch('/api/fundraising/donations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateDonation(
    id: string,
    payload: Partial<{
      programId: string | null;
      phone: string;
      donorName: string;
      donorSapaan: ContactSapaan | null;
      amount: number;
      donationDate: string;
      paymentMethod: DonationPaymentMethod;
      status: DonationStatus;
      receiptNo: string | null;
      notes: string | null;
    }>
  ): Promise<{ donation: DonationRecordItem }> {
    return apiFetch(`/api/fundraising/donations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteDonation(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/fundraising/donations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async exportDonationsXlsx(
    params: { programId?: string; status?: string; from?: string; to?: string } = {}
  ): Promise<void> {
    const qs = new URLSearchParams();
    if (params.programId) qs.set('programId', params.programId);
    if (params.status) qs.set('status', params.status);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const token = getStoredToken();
    const res = await fetch(`/api/fundraising/donations/export?${qs.toString()}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) throw new Error('Gagal mengekspor laporan donasi ke Excel');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-donasi-waku-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async listDonors(
    params: { search?: string; retention?: string } = {}
  ): Promise<{ donors: FundraisingDonorItem[] }> {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.retention && params.retention !== 'ALL') qs.set('retention', params.retention);
    return apiFetch(`/api/fundraising/donors?${qs.toString()}`);
  },

  async getDonorDetail(phone: string): Promise<{
    donor: {
      canonicalPhone: string;
      donorName: string;
      donorSapaan: ContactSapaan | null;
      totalAmount: number;
      txCount: number;
    } | null;
    donations: DonationRecordItem[];
  }> {
    return apiFetch(`/api/fundraising/donors/${encodeURIComponent(phone)}`);
  },

  async lookupFundraisingContacts(
    search = ''
  ): Promise<{ contacts: FundraisingContactLookupItem[] }> {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    return apiFetch(`/api/fundraising/contacts-lookup?${qs.toString()}`);
  },

  async assignContactLabels(
    deviceId: string,
    jid: string,
    payload: {
      name?: string;
      sapaan?: ContactSapaan | null;
      namaBc?: string | null;
      notes?: string | null;
      labelIds: string[];
    }
  ): Promise<{ contact: CrmContactRecord }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/contacts/${encodeURIComponent(jid)}/labels`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  // Templates
  async listTemplates(deviceId: string): Promise<{ templates: ChatTemplateRecord[] }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/templates`);
  },

  async createTemplate(
    deviceId: string,
    payload: { title: string; category: string; content: string }
  ): Promise<{ template: ChatTemplateRecord }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/templates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateTemplate(
    deviceId: string,
    templateId: string,
    payload: { title?: string; category?: string; content?: string }
  ): Promise<{ template: ChatTemplateRecord }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/templates/${encodeURIComponent(templateId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  async deleteTemplate(deviceId: string, templateId: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/templates/${encodeURIComponent(templateId)}`,
      { method: 'DELETE' }
    );
  },

  // Broadcast Anti-Ban
  async listBroadcasts(deviceId: string): Promise<{ campaigns: BroadcastCampaignRecord[] }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/broadcasts`);
  },

  async getBroadcastDetail(
    deviceId: string,
    campaignId: string
  ): Promise<{ campaign: BroadcastCampaignRecord }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/broadcasts/${encodeURIComponent(campaignId)}`
    );
  },

  async createBroadcast(
    deviceId: string,
    payload: {
      name: string;
      message: string;
      labelIds: string[];
      manualRecipients: Array<{ jid: string; name: string }>;
      minDelaySec: number;
      maxDelaySec: number;
      batchSize: number;
      batchSizeMax: number;
      batchPauseSec: number;
      batchPauseMaxSec: number;
      useInvisibleChars: boolean;
      useSpintax: boolean;
      appendUniqueSuffix: boolean;
      appendOptOutFooter: boolean;
      validateNumber: boolean;
      simulateTyping: boolean;
      dailyLimit: number;
      enforceQuietHours: boolean;
      activeStartHour: number;
      activeEndHour: number;
      cooldownHours: number;
      shuffleRecipients: boolean;
    }
  ): Promise<{ campaign: BroadcastCampaignRecord }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/broadcasts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listBroadcastBlacklist(
    deviceId: string
  ): Promise<{ blacklist: BroadcastBlacklistRecord[] }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/broadcasts/blacklist`);
  },

  async addBroadcastBlacklist(
    deviceId: string,
    payload: { jid: string; reason?: string | null }
  ): Promise<{ item: BroadcastBlacklistRecord }> {
    return apiFetch(`/api/wa/${encodeURIComponent(deviceId)}/broadcasts/blacklist`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteBroadcastBlacklist(deviceId: string, id: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/broadcasts/blacklist/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  async updateBroadcast(
    deviceId: string,
    campaignId: string,
    payload: { name?: string; message?: string; appendOptOutFooter?: boolean }
  ): Promise<{ campaign: BroadcastCampaignRecord }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/broadcasts/${encodeURIComponent(campaignId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  async controlBroadcast(
    deviceId: string,
    campaignId: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry-failed'
  ): Promise<{ ok: boolean; pendingCount?: number; retriedCount?: number }> {
    return apiFetch(
      `/api/wa/${encodeURIComponent(deviceId)}/broadcasts/${encodeURIComponent(campaignId)}/${action}`,
      { method: 'POST' }
    );
  },

  // AI CLI
  async getAiPresets(): Promise<{ presets: AiCliPresetRecord[] }> {
    return apiFetch('/api/ai/presets');
  },

  async listAiConfigs(): Promise<{ configs: AiCliConfigRecord[] }> {
    return apiFetch('/api/ai/configs');
  },

  async createAiConfig(payload: {
    name: string;
    preset: string;
    connectionType: 'local' | 'ssh';
    command: string;
    args: string[];
    systemPrompt: string;
    useKnowledgeBase: boolean;
    knowledgeBase: string;
    sshHost?: string | null;
    sshPort?: number;
    sshUsername?: string | null;
    sshAuthType?: 'password' | 'private_key';
    sshSecret?: string;
    sshPassphrase?: string;
    timeoutSec: number;
    isActive: boolean;
  }): Promise<{ config: AiCliConfigRecord }> {
    return apiFetch('/api/ai/configs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateAiConfig(
    id: string,
    payload: {
      name?: string;
      preset?: string;
      connectionType?: 'local' | 'ssh';
      command?: string;
      args?: string[];
      systemPrompt?: string;
      useKnowledgeBase?: boolean;
      knowledgeBase?: string;
      sshHost?: string | null;
      sshPort?: number;
      sshUsername?: string | null;
      sshAuthType?: 'password' | 'private_key';
      sshSecret?: string;
      sshPassphrase?: string;
      timeoutSec?: number;
      isActive?: boolean;
    }
  ): Promise<{ config: AiCliConfigRecord }> {
    return apiFetch(`/api/ai/configs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async testAiSsh(id: string): Promise<{ ok: boolean; message: string; binaryPath?: string }> {
    return apiFetch(`/api/ai/configs/${encodeURIComponent(id)}/test-ssh`, {
      method: 'POST',
    });
  },

  async activateAiConfig(id: string): Promise<{ config: AiCliConfigRecord }> {
    return apiFetch(`/api/ai/configs/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
    });
  },

  async deleteAiConfig(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/ai/configs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async generateAi(payload: {
    prompt: string;
    mode: 'reply' | 'rewrite' | 'spintax' | 'custom';
    contextMessages?: Array<{ sender: string; text: string }>;
    configId?: string;
  }): Promise<{ output: string; provider: string }> {
    return apiFetch('/api/ai/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getDbSyncConfig(): Promise<DbSyncConfigResponse> {
    return apiFetch('/api/admin/sync/config');
  },

  async updateDbSyncConfig(payload: {
    enabled?: boolean;
    deviceRole?: 'PRIMARY' | 'SECONDARY';
    remoteUrl?: string;
    clearRemoteUrl?: boolean;
    scheduleMode?: 'manual' | 'interval' | 'daily';
    intervalMinutes?: number;
    dailyTime?: string;
    autoPullOnStartup?: boolean;
  }): Promise<DbSyncConfigResponse> {
    return apiFetch('/api/admin/sync/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async testDbSyncConnection(remoteUrl?: string): Promise<DbSyncTestResult> {
    return apiFetch('/api/admin/sync/test', {
      method: 'POST',
      body: JSON.stringify(remoteUrl ? { remoteUrl } : {}),
    });
  },

  async runDbSyncPush(): Promise<DbSyncRunResult> {
    return apiFetch('/api/admin/sync/push', {
      method: 'POST',
    });
  },

  async runDbSyncPull(): Promise<DbSyncRunResult> {
    return apiFetch('/api/admin/sync/pull', {
      method: 'POST',
    });
  },
};

export interface DbSyncTableState {
  tableName: string;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastPushCount: number;
  lastPullCount: number;
}

export interface DbSyncTableSummary {
  tableName: string;
  upserted: number;
  deleted: number;
}

export interface DbSyncRunResult {
  direction: 'PUSH' | 'PULL';
  startedAt: string;
  finishedAt: string;
  totalUpserted: number;
  totalDeleted: number;
  tables: DbSyncTableSummary[];
}

export interface DbSyncTestResult {
  ok: boolean;
  latencyMs: number;
  schemaReady: boolean;
  error?: string;
}

export interface DbSyncConfigResponse {
  isSqliteMode: boolean;
  enabled: boolean;
  deviceRole: 'PRIMARY' | 'SECONDARY';
  hasRemoteUrl: boolean;
  remoteUrlMasked: string;
  scheduleMode: 'manual' | 'interval' | 'daily';
  intervalMinutes: number;
  dailyTime: string;
  autoPullOnStartup: boolean;
  lastSyncAt: string | null;
  lastSyncDirection: 'PUSH' | 'PULL' | null;
  lastSyncStatus: 'IDLE' | 'RUNNING' | 'SUCCESS' | 'ERROR';
  lastSyncSummary: DbSyncRunResult | null;
  lastSyncError: string | null;
  isRunning: boolean;
  tables: DbSyncTableState[];
}

export function formatChatTime(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) return 'Kemarin';

  return date.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function formatMessageTime(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

export function formatDateDivider(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return 'HARI INI';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return 'KEMARIN';
  }

  return date.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatJidLabel(jid: string, name?: string): string {
  if (name && name.trim().length > 0) return name;
  return jid.replace(/@(s\.whatsapp\.net|g\.us|newsletter|lid|broadcast)$/, '');
}

export function normalizePhoneNumber(jid: string | null | undefined): string {
  if (!jid) return '';
  const local = jid.split('@')[0]?.split(':')[0] ?? '';
  return local.replace(/[^\d]/g, '');
}

export function isSameWhatsAppUser(
  jidA: string | null | undefined,
  jidB: string | null | undefined
): boolean {
  const numA = normalizePhoneNumber(jidA);
  const numB = normalizePhoneNumber(jidB);
  return numA.length > 0 && numA === numB;
}

const SENDER_COLORS = [
  '#53bdeb',
  '#06cf9c',
  '#f15c6d',
  '#ffb74d',
  '#ba68c8',
  '#4dd0e1',
  '#aed581',
  '#ff8a65',
];

export function isCallMediaType(mediaType: string | null | undefined): boolean {
  const normalized = (mediaType || '').trim().toLowerCase();
  return normalized === 'call' || /(^|[_-])call([_-]|$)/.test(normalized);
}

export function getSenderColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return SENDER_COLORS[Math.abs(hash) % SENDER_COLORS.length] ?? '#53bdeb';
}
