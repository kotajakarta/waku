import type { ChatItem, MessageItem, SenderAgentMap } from '../types/wa';

const DB_NAME = 'waku_chat_cache_v1';
const DB_VERSION = 1;
const STORE_CHATS = 'chats';
const STORE_MESSAGES = 'messages';

const MAX_MESSAGES_PER_CHAT = 20;
const MAX_PERSISTED_CHATS_PER_DEVICE = 80;

export interface CachedMessageEntry {
  messages: MessageItem[];
  senderMap: SenderAgentMap;
  hasMore: boolean;
}

interface StoredChatsRecord {
  key: string; // `${userId}:${deviceId}`
  userId: string;
  deviceId: string;
  chats: ChatItem[];
  updatedAt: number;
}

interface StoredMessagesRecord {
  key: string; // `${userId}:${deviceId}:${chatJid}`
  scope: string; // `${userId}:${deviceId}`
  chatJid: string;
  messages: MessageItem[];
  senderMap: SenderAgentMap;
  hasMore: boolean;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CHATS)) {
          db.createObjectStore(STORE_CHATS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
          const msgStore = db.createObjectStore(STORE_MESSAGES, { keyPath: 'key' });
          msgStore.createIndex('by_scope', 'scope', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function sliceLatestMessages(
  messages: MessageItem[],
  senderMap: SenderAgentMap
): { messages: MessageItem[]; senderMap: SenderAgentMap } {
  const realMessages = messages.filter((m) => !m.id.startsWith('optimistic-'));
  const sorted = [...realMessages].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
  const sliced = sorted.slice(0, MAX_MESSAGES_PER_CHAT);
  const trimmedSenderMap: SenderAgentMap = {};
  for (const m of sliced) {
    if (senderMap[m.id]) {
      trimmedSenderMap[m.id] = senderMap[m.id]!;
    }
  }
  return { messages: sliced, senderMap: trimmedSenderMap };
}

export async function loadCachedChats(
  userId: string,
  deviceId: string
): Promise<ChatItem[] | null> {
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise<ChatItem[] | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_CHATS, 'readonly');
      const req = tx.objectStore(STORE_CHATS).get(`${userId}:${deviceId}`);
      req.onsuccess = () => {
        const rec = req.result as StoredChatsRecord | undefined;
        resolve(Array.isArray(rec?.chats) ? rec.chats : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedChats(
  userId: string,
  deviceId: string,
  chats: ChatItem[]
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CHATS, 'readwrite');
      const record: StoredChatsRecord = {
        key: `${userId}:${deviceId}`,
        userId,
        deviceId,
        chats: chats.slice(0, 200),
        updatedAt: Date.now(),
      };
      tx.objectStore(STORE_CHATS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadAllCachedMessagesForDevice(
  userId: string,
  deviceId: string
): Promise<Map<string, CachedMessageEntry>> {
  const result = new Map<string, CachedMessageEntry>();
  const db = await openCacheDb();
  if (!db) return result;

  const scope = `${userId}:${deviceId}`;

  return new Promise<Map<string, CachedMessageEntry>>((resolve) => {
    try {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const index = tx.objectStore(STORE_MESSAGES).index('by_scope');
      const req = index.getAll(IDBKeyRange.only(scope));
      req.onsuccess = () => {
        const rows = (req.result as StoredMessagesRecord[] | undefined) ?? [];
        rows.sort((a, b) => a.updatedAt - b.updatedAt);
        for (const row of rows) {
          if (row.chatJid && Array.isArray(row.messages)) {
            result.set(row.chatJid, {
              messages: row.messages,
              senderMap: row.senderMap ?? {},
              hasMore: Boolean(row.hasMore),
            });
          }
        }
        resolve(result);
      };
      req.onerror = () => resolve(result);
    } catch {
      resolve(result);
    }
  });
}

export async function saveCachedMessages(
  userId: string,
  deviceId: string,
  chatJid: string,
  entry: CachedMessageEntry
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  const scope = `${userId}:${deviceId}`;
  const { messages, senderMap } = sliceLatestMessages(entry.messages, entry.senderMap);
  const record: StoredMessagesRecord = {
    key: `${scope}:${chatJid}`,
    scope,
    chatJid,
    messages,
    senderMap,
    hasMore: entry.hasMore || entry.messages.length > messages.length,
    updatedAt: Date.now(),
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_MESSAGES, 'readwrite');
      const store = tx.objectStore(STORE_MESSAGES);
      store.put(record);

      // Trim oldest entries beyond MAX_PERSISTED_CHATS_PER_DEVICE for this device
      const index = store.index('by_scope');
      const getAllReq = index.getAll(IDBKeyRange.only(scope));
      getAllReq.onsuccess = () => {
        const rows = (getAllReq.result as StoredMessagesRecord[] | undefined) ?? [];
        if (rows.length > MAX_PERSISTED_CHATS_PER_DEVICE) {
          rows.sort((a, b) => a.updatedAt - b.updatedAt);
          const toDelete = rows.slice(0, rows.length - MAX_PERSISTED_CHATS_PER_DEVICE);
          for (const old of toDelete) {
            store.delete(old.key);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface GlobalMessageMatch {
  chatJid: string;
  messageId: string;
  content: string;
  timestamp: string;
  senderName: string;
}

export async function searchCachedMessages(
  userId: string,
  deviceId: string,
  query: string,
  limit = 25
): Promise<GlobalMessageMatch[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const db = await openCacheDb();
  if (!db) return [];

  const scope = `${userId}:${deviceId}`;
  return new Promise<GlobalMessageMatch[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const index = tx.objectStore(STORE_MESSAGES).index('by_scope');
      const req = index.getAll(IDBKeyRange.only(scope));
      req.onsuccess = () => {
        const rows = (req.result as StoredMessagesRecord[] | undefined) ?? [];
        const matches: GlobalMessageMatch[] = [];
        for (const row of rows) {
          for (const msg of row.messages ?? []) {
            const hay = `${msg.content || ''} ${msg.filename || ''}`.toLowerCase();
            if (hay.includes(q)) {
              matches.push({
                chatJid: row.chatJid,
                messageId: msg.id,
                content: msg.content || msg.filename || '[Media]',
                timestamp: msg.timestamp,
                senderName: msg.is_from_me
                  ? 'Anda'
                  : msg.sender_display_name || msg.sender_jid.replace(/@.+$/, ''),
              });
            }
          }
        }
        matches.sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );
        resolve(matches.slice(0, limit));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function clearAllChatCache(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_CHATS, STORE_MESSAGES], 'readwrite');
      tx.objectStore(STORE_CHATS).clear();
      tx.objectStore(STORE_MESSAGES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
