import { describe, it, expect } from 'vitest';
import { searchMessagesAcrossChats } from '../services/messageSearch.js';

function msg(
  id: string,
  content: string,
  timestamp: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id,
    content,
    timestamp,
    sender_jid: '628999@s.whatsapp.net',
    is_from_me: false,
    ...extra,
  };
}

describe('searchMessagesAcrossChats', () => {
  it('filters non-matching content case-insensitively even if upstream ignores search', async () => {
    const hits = await searchMessagesAcrossChats({
      chats: [{ jid: 'a@s.whatsapp.net', name: 'Andi' }],
      query: 'InVoice',
      fetchMessages: async () => [
        msg('m1', 'Kirim invoice bulan ini', '2026-11-30T09:00:00Z', {
          sender_display_name: 'Andi',
        }),
        msg('m2', 'Halo apa kabar', '2026-11-30T09:05:00Z'),
        msg('m3', 'INVOICE terlampir', '2026-11-30T09:10:00Z', { is_from_me: true }),
      ],
      concurrency: 6,
      perChat: 5,
      maxResults: 50,
    });

    expect(hits.map((h) => h.messageId)).toEqual(['m3', 'm1']);
    expect(hits[0]).toMatchObject({
      chatJid: 'a@s.whatsapp.net',
      chatName: 'Andi',
      isFromMe: true,
      senderName: 'Anda',
    });
    expect(hits[1].senderName).toBe('Andi');
  });

  it('tolerates a chat whose fetch rejects', async () => {
    const hits = await searchMessagesAcrossChats({
      chats: [
        { jid: 'bad@s.whatsapp.net', name: 'Bad' },
        { jid: 'ok@s.whatsapp.net', name: 'Ok' },
      ],
      query: 'rapat',
      fetchMessages: async (jid) => {
        if (jid.startsWith('bad')) throw new Error('upstream down');
        return [msg('ok1', 'Rapat jam 10', '2026-11-30T08:00:00Z')];
      },
      concurrency: 2,
      perChat: 5,
      maxResults: 50,
    });
    expect(hits.map((h) => h.messageId)).toEqual(['ok1']);
  });

  it('caps per chat and total, sorted newest first', async () => {
    const chats = Array.from({ length: 4 }, (_, i) => ({ jid: `c${i}@g.us`, name: `C${i}` }));
    const hits = await searchMessagesAcrossChats({
      chats,
      query: 'x',
      fetchMessages: async (jid) =>
        Array.from({ length: 10 }, (_, i) =>
          msg(`${jid}-${i}`, `x ${i}`, new Date(Date.UTC(2026, 10, 30, i, Number(jid[1]))).toISOString())
        ),
      concurrency: 6,
      perChat: 3,
      maxResults: 10,
    });
    expect(hits).toHaveLength(10);
    const perChatCounts = new Map<string, number>();
    for (const h of hits) perChatCounts.set(h.chatJid, (perChatCounts.get(h.chatJid) ?? 0) + 1);
    for (const count of perChatCounts.values()) expect(count).toBeLessThanOrEqual(3);
    const times = hits.map((h) => new Date(h.timestamp).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('respects concurrency limit', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const chats = Array.from({ length: 12 }, (_, i) => ({ jid: `c${i}@s.whatsapp.net`, name: '' }));
    await searchMessagesAcrossChats({
      chats,
      query: 'zz',
      fetchMessages: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return [];
      },
      concurrency: 3,
      perChat: 5,
      maxResults: 50,
    });
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it('matches media filename / caption when content is empty', async () => {
    const hits = await searchMessagesAcrossChats({
      chats: [{ jid: 'a@s.whatsapp.net', name: 'A' }],
      query: 'laporan',
      fetchMessages: async () => [
        msg('f1', '', '2026-11-30T09:00:00Z', { filename: 'Laporan-Q4.pdf', media_type: 'document' }),
      ],
      concurrency: 1,
      perChat: 5,
      maxResults: 50,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].content).toBe('Laporan-Q4.pdf');
  });
});
