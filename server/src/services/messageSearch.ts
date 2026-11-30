export interface GlobalSearchHit {
  chatJid: string;
  chatName: string;
  messageId: string;
  content: string;
  timestamp: string;
  senderName: string;
  isFromMe: boolean;
}

export interface SearchMessagesOptions {
  chats: Array<{ jid: string; name: string }>;
  query: string;
  fetchMessages: (jid: string) => Promise<Array<Record<string, unknown>>>;
  concurrency: number;
  perChat: number;
  maxResults: number;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toHit(
  chat: { jid: string; name: string },
  raw: Record<string, unknown>,
  q: string
): GlobalSearchHit | null {
  const id = str(raw.id);
  if (!id) return null;
  const content = str(raw.content);
  const filename = str(raw.filename);
  const haystack = `${content} ${filename}`.toLowerCase();
  if (!haystack.includes(q)) return null;

  const isFromMe = raw.is_from_me === true;
  const senderJid = str(raw.sender_jid);
  const senderName = isFromMe
    ? 'Anda'
    : str(raw.sender_display_name) || senderJid.replace(/@.+$/, '');

  return {
    chatJid: chat.jid,
    chatName: chat.name,
    messageId: id,
    content: content || filename,
    timestamp: str(raw.timestamp),
    senderName,
    isFromMe,
  };
}

/**
 * Searches message text across many chats by fanning out per-chat lookups with
 * bounded concurrency. Results are re-filtered locally so correctness does not
 * depend on the upstream honouring its `search` parameter.
 */
export async function searchMessagesAcrossChats(
  opts: SearchMessagesOptions
): Promise<GlobalSearchHit[]> {
  const q = opts.query.trim().toLowerCase();
  if (!q) return [];

  const hits: GlobalSearchHit[] = [];
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < opts.chats.length) {
      const chat = opts.chats[cursor];
      cursor += 1;
      if (!chat) break;
      let rows: Array<Record<string, unknown>>;
      try {
        rows = await opts.fetchMessages(chat.jid);
      } catch {
        continue;
      }
      const chatHits: GlobalSearchHit[] = [];
      for (const raw of rows) {
        const hit = toHit(chat, raw, q);
        if (hit) chatHits.push(hit);
      }
      chatHits.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
      hits.push(...chatHits.slice(0, opts.perChat));
    }
  }

  const workerCount = Math.max(1, Math.min(opts.concurrency, opts.chats.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  hits.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  return hits.slice(0, opts.maxResults);
}
