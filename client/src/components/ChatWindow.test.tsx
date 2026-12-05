// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChatWindow } from './ChatWindow';
import type { ChatItem, MessageItem, UserDevice } from '../types/wa';
import type { OutboxItem } from '../lib/outbox';

const device: UserDevice = {
  id: 'd-1',
  gowaDeviceId: 'dev-main',
  label: 'Main',
  phoneJid: '628111@s.whatsapp.net',
  canSend: true,
};

const chat: ChatItem = {
  jid: '628123@s.whatsapp.net',
  name: 'Budi',
  last_message_time: '2026-11-30T09:00:00Z',
};

const messages: MessageItem[] = [
  {
    id: 'm-1',
    chat_jid: chat.jid,
    sender_jid: chat.jid,
    content: 'Halo',
    timestamp: '2026-11-30T09:00:00Z',
    is_from_me: false,
  },
];

function baseProps(
  overrides: Partial<ComponentProps<typeof ChatWindow>> = {}
): ComponentProps<typeof ChatWindow> {
  return {
    currentUserId: 'u-1',
    activeDevice: device,
    chats: [chat],
    chat: null,
    messages: [],
    senderMap: {},
    loading: false,
    showInspector: false,
    onToggleInspector: () => undefined,
    onSaveContact: async () => undefined,
    onOpenTemplates: () => undefined,
    onRefreshMessages: () => undefined,
    onMessageSent: () => undefined,
    onBackMobile: () => undefined,
    ...overrides,
  };
}

describe('ChatWindow', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 }))
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function mount(props: ComponentProps<typeof ChatWindow>): void {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(ChatWindow, props)));
  }

  it('opens a chat after the empty state without crashing (hook order stable)', () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args[0]);
    });
    mount(baseProps());
    expect(container.textContent).not.toBe('');

    act(() => root.render(createElement(ChatWindow, baseProps({ chat, messages }))));
    expect(container.textContent).toContain('Halo');

    // Closing the chat again must also work
    act(() => root.render(createElement(ChatWindow, baseProps())));
    spy.mockRestore();
    expect(errors.filter((e) => String(e).includes('hooks'))).toEqual([]);
  });

  it('renders queued and failed outbox bubbles for the open chat only', () => {
    const outboxItems: OutboxItem[] = [
      { id: 'o-1', chatJid: chat.jid, message: 'antre satu', createdAt: '2026-11-30T09:01:00Z', status: 'queued' },
      { id: 'o-2', chatJid: chat.jid, message: 'gagal dua', createdAt: '2026-11-30T09:02:00Z', status: 'failed', error: 'No send access' },
      { id: 'o-3', chatJid: 'other@s.whatsapp.net', message: 'chat lain', createdAt: '2026-11-30T09:03:00Z', status: 'queued' },
    ];
    mount(baseProps({ chat, messages, outboxItems }));
    const text = container.textContent ?? '';
    expect(text).toContain('antre satu');
    expect(text).toContain('Menunggu koneksi');
    expect(text).toContain('gagal dua');
    expect(text).toContain('Coba lagi');
    expect(text).not.toContain('chat lain');
  });

  it('renders every message kind in a group chat without crashing', () => {
    const group: ChatItem = { jid: '120363000@g.us', name: 'Tim', last_message_time: '2026-11-30T10:00:00Z' };
    const base = { chat_jid: group.jid, sender_jid: '628222@s.whatsapp.net', sender_display_name: 'Siti', is_from_me: false };
    const kinds: MessageItem[] = [
      { ...base, id: 'k-text', content: '*tebal* _miring_ https://example.com', timestamp: '2026-11-30T09:00:00Z' },
      { ...base, id: 'k-img', content: 'caption foto', media_type: 'image', url: 'https://gowa.internal/img.jpg', timestamp: '2026-11-30T09:01:00Z' },
      { ...base, id: 'k-vid', content: '', media_type: 'video', url: 'https://gowa.internal/v.mp4', timestamp: '2026-11-30T09:02:00Z' },
      { ...base, id: 'k-aud', content: '', media_type: 'audio', url: 'https://gowa.internal/a.ogg', timestamp: '2026-11-30T09:03:00Z' },
      { ...base, id: 'k-doc', content: '', media_type: 'document', filename: 'Laporan.pdf', file_length: 2048, url: 'https://gowa.internal/d.pdf', timestamp: '2026-11-30T09:04:00Z' },
      { ...base, id: 'k-stk', content: '', media_type: 'sticker', url: 'https://gowa.internal/s.webp', timestamp: '2026-11-30T09:05:00Z' },
      { ...base, id: 'k-reply', content: 'balas', quoted_message_id: 'k-text', reactions: [{ emoji: '👍', sender_jid: '628111@s.whatsapp.net' }], timestamp: '2026-11-30T09:06:00Z' },
      { ...base, id: 'k-own', content: 'pesan saya', is_from_me: true, ack: 3, is_edited: true, sender_jid: '628111@s.whatsapp.net', timestamp: '2026-11-30T09:07:00Z' },
      { ...base, id: 'k-empty', content: '', timestamp: 'bukan-tanggal' },
    ];
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args[0]);
    });
    mount(baseProps({ chats: [group], chat: group, messages: kinds, typingState: 'typing' }));
    spy.mockRestore();
    const text = container.textContent ?? '';
    expect(text).toContain('caption foto');
    expect(text).toContain('Laporan.pdf');
    expect(text).toContain('pesan saya');
    expect(errors.filter((e) => /Error|Warning: Each child/.test(String(e)))).toEqual([]);
  });

  function makeMessages(jid: string, count: number, prefix: string): MessageItem[] {
    return Array.from({ length: count }, (_, idx) => ({
      id: `${prefix}-${idx + 1}`,
      chat_jid: jid,
      sender_jid: jid,
      content: `Pesan ${prefix} #${idx + 1}`,
      timestamp: new Date(Date.UTC(2026, 10, 30, 8, 0, idx)).toISOString(),
      is_from_me: idx % 2 === 1,
    }));
  }

  function mockScrollMetrics(el: HTMLElement, scrollHeight: number, clientHeight = 600): void {
    Object.defineProperty(el, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeight,
    });
    Object.defineProperty(el, 'clientHeight', {
      configurable: true,
      get: () => clientHeight,
    });
  }

  it('scrolls to the very bottom when switching between two chats with the same message count (cached switch)', () => {
    const chatA: ChatItem = { jid: '628111@s.whatsapp.net', name: 'Andi', last_message_time: '2026-11-30T09:00:00Z' };
    const chatB: ChatItem = { jid: '628222@s.whatsapp.net', name: 'Budi', last_message_time: '2026-11-30T09:05:00Z' };
    const msgsA = makeMessages(chatA.jid, 60, 'a');
    const msgsB = makeMessages(chatB.jid, 60, 'b');

    mount(baseProps({ chats: [chatA, chatB], chat: chatA, messages: msgsA }));
    const streamEl = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    expect(streamEl).toBeTruthy();

    mockScrollMetrics(streamEl, 2000, 600);
    streamEl.scrollTop = 1400;

    // Render 1 of chat switch (mirrors App.tsx: selectedChat changes before effect swaps messages)
    act(() => root.render(createElement(ChatWindow, baseProps({ chats: [chatA, chatB], chat: chatB, messages: msgsA }))));

    // Render 2: App.tsx effect replaces messages with Chat B's 60 cached messages (taller DOM)
    mockScrollMetrics(streamEl, 5200, 600);
    act(() => root.render(createElement(ChatWindow, baseProps({ chats: [chatA, chatB], chat: chatB, messages: msgsB }))));

    expect(streamEl.scrollTop).toBe(5200);
  });

  it('snaps instantly to the bottom once uncached chat messages finish loading', () => {
    const chatA: ChatItem = { jid: '628111@s.whatsapp.net', name: 'Andi', last_message_time: '2026-11-30T09:00:00Z' };
    const chatB: ChatItem = { jid: '628222@s.whatsapp.net', name: 'Budi', last_message_time: '2026-11-30T09:05:00Z' };
    const msgsA = makeMessages(chatA.jid, 60, 'a');
    const msgsB = makeMessages(chatB.jid, 60, 'b');

    mount(baseProps({ chats: [chatA, chatB], chat: chatA, messages: msgsA }));
    const streamEl = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    mockScrollMetrics(streamEl, 2000, 600);
    streamEl.scrollTop = 1400;

    // Switch to uncached chat B: loading=true, messages=[]
    mockScrollMetrics(streamEl, 600, 600);
    act(() =>
      root.render(
        createElement(ChatWindow, baseProps({ chats: [chatA, chatB], chat: chatB, messages: [], loading: true }))
      )
    );
    streamEl.scrollTop = 0;

    // API returns 60 messages for chat B
    mockScrollMetrics(streamEl, 4800, 600);
    act(() =>
      root.render(
        createElement(ChatWindow, baseProps({ chats: [chatA, chatB], chat: chatB, messages: msgsB, loading: false }))
      )
    );

    expect(streamEl.scrollTop).toBe(4800);
  });

  it('keeps scroll pinned to bottom when async media increases content height, unless user scrolled up', () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const chatB: ChatItem = { jid: '628222@s.whatsapp.net', name: 'Budi', last_message_time: '2026-11-30T09:05:00Z' };
    const msgsB = makeMessages(chatB.jid, 30, 'b');

    mount(baseProps({ chats: [chatB], chat: chatB, messages: msgsB }));
    const streamEl = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    mockScrollMetrics(streamEl, 3000, 600);
    streamEl.scrollTop = 3000;

    // Simulate images finishing load and growing scrollHeight from 3000 -> 4200
    mockScrollMetrics(streamEl, 4200, 600);
    act(() => {
      resizeCallback?.([] as ResizeObserverEntry[], {} as ResizeObserver);
    });
    expect(streamEl.scrollTop).toBe(4200);

    // User manually scrolls up to read older messages
    streamEl.scrollTop = 1200;
    act(() => {
      streamEl.dispatchEvent(new Event('scroll'));
    });

    // Another image loads and grows scrollHeight to 4600: must NOT yank user back to bottom
    mockScrollMetrics(streamEl, 4600, 600);
    act(() => {
      resizeCallback?.([] as ResizeObserverEntry[], {} as ResizeObserver);
    });
    expect(streamEl.scrollTop).toBe(1200);
  });

  it('renders incoming call messages with a call icon instead of a document/media download card', () => {
    const callMsg: MessageItem = {
      id: 'call-1',
      chat_jid: chat.jid,
      sender_jid: chat.jid,
      content: 'Incoming call',
      media_type: 'call',
      timestamp: '2026-11-30T09:10:00Z',
      is_from_me: false,
    };
    mount(baseProps({ chat, messages: [callMsg] }));

    const bubble = container.querySelector('#msg-bubble-call-1');
    expect(bubble).not.toBeNull();
    expect(bubble?.querySelector('[data-testid="call-message-card"]')).not.toBeNull();
    expect(bubble?.querySelector('[aria-label="Panggilan masuk"]')).not.toBeNull();
    expect(bubble?.querySelector('a[download]')).toBeNull();
    expect(bubble?.textContent ?? '').not.toContain('Dokumen');
  });

  it('allows panning (dragging) a zoomed image in the lightbox without immediately zooming out', async () => {
    const imgMsg: MessageItem = {
      id: 'img-1',
      chat_jid: chat.jid,
      sender_jid: chat.jid,
      content: '',
      media_type: 'image',
      filename: 'foto.jpg',
      url: 'https://gowa.internal/foto.jpg',
      timestamp: '2026-11-30T09:11:00Z',
      is_from_me: false,
    };
    mount(baseProps({ chat, messages: [imgMsg] }));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const thumb = container.querySelector('img[alt="foto.jpg"]') as HTMLImageElement | null;
    expect(thumb).not.toBeNull();

    act(() => {
      thumb!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const previewImg = container.querySelector(
      '[data-testid="lightbox-image"]'
    ) as HTMLImageElement | null;
    expect(previewImg).not.toBeNull();
    expect(previewImg?.getAttribute('draggable')).toBe('false');

    // Click to zoom in
    act(() => {
      previewImg!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(previewImg!.style.transform).toContain('scale(2)');

    // Drag to pan while zoomed
    act(() => {
      previewImg!.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 200, button: 0 })
      );
      previewImg!.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 280, clientY: 140 })
      );
      previewImg!.dispatchEvent(
        new MouseEvent('pointerup', { bubbles: true, clientX: 280, clientY: 140 })
      );
      // Browser fires click after pointerup; drag must NOT zoom back out
      previewImg!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(previewImg!.style.transform).toMatch(/translate3d\(80px,\s*-60px,\s*0(px)?\)/);
    expect(previewImg!.style.transform).toContain('scale(2)');

    // Clicking without dragging zooms back out and resets pan
    act(() => {
      previewImg!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(previewImg!.style.transform).toMatch(/translate3d\(0(px)?,\s*0(px)?,\s*0(px)?\)/);
    expect(previewImg!.style.transform).toContain('scale(1)');

    // Rotate right (+90deg) and left (-90deg)
    const rotateRightBtn = container.querySelector(
      'button[aria-label="Putar gambar ke kanan"]'
    ) as HTMLButtonElement | null;
    const rotateLeftBtn = container.querySelector(
      'button[aria-label="Putar gambar ke kiri"]'
    ) as HTMLButtonElement | null;
    expect(rotateRightBtn).not.toBeNull();
    expect(rotateLeftBtn).not.toBeNull();

    act(() => {
      rotateRightBtn!.click();
    });
    expect(previewImg!.style.transform).toContain('rotate(90deg)');

    act(() => {
      rotateLeftBtn!.click();
    });
    expect(previewImg!.style.transform).toContain('rotate(0deg)');
  });

  it('renders Signal-style full-bleed image bubbles, quick download action, and grouped sender avatars', () => {
    const group: ChatItem = {
      jid: '120363999@g.us',
      name: 'Grup Desain',
      last_message_time: '2026-11-30T10:05:00Z',
    };
    const groupMessages: MessageItem[] = [
      {
        id: 'sg-1',
        chat_jid: group.jid,
        sender_jid: '628333@s.whatsapp.net',
        sender_display_name: 'Ap Resmiyet',
        content: 'Foto mihrab dengan caption',
        media_type: 'image',
        filename: 'mihrab.jpg',
        url: 'https://gowa.internal/mihrab.jpg',
        timestamp: '2026-11-30T09:00:00Z',
        is_from_me: false,
      },
      {
        id: 'sg-2',
        chat_jid: group.jid,
        sender_jid: '628333@s.whatsapp.net',
        sender_display_name: 'Ap Resmiyet',
        content: '',
        media_type: 'image',
        filename: 'tanpa-caption.jpg',
        url: 'https://gowa.internal/tanpa-caption.jpg',
        timestamp: '2026-11-30T09:01:00Z',
        is_from_me: false,
      },
      {
        id: 'sg-3',
        chat_jid: group.jid,
        sender_jid: '628444@s.whatsapp.net',
        sender_display_name: 'Ahmet Yusuf',
        content: 'Apakah desain ini sudah cukup?',
        timestamp: '2026-11-30T09:02:00Z',
        is_from_me: false,
      },
    ];

    mount(baseProps({ chats: [group], chat: group, messages: groupMessages }));

    const imageBubbles = container.querySelectorAll('[data-testid="media-image-bubble"]');
    expect(imageBubbles.length).toBe(2);

    // Captioned image should not show overlay timestamp pill; uncaptioned image should
    const msg1 = container.querySelector('#msg-bubble-sg-1');
    const msg2 = container.querySelector('#msg-bubble-sg-2');
    const msg3 = container.querySelector('#msg-bubble-sg-3');
    expect(msg1?.querySelector('[data-testid="image-overlay-meta"]')).toBeNull();
    expect(msg2?.querySelector('[data-testid="image-overlay-meta"]')).not.toBeNull();

    // Quick download action is present for media messages and absent for text-only messages
    expect(msg1?.querySelector('a[aria-label="Unduh media"]')).not.toBeNull();
    expect(msg2?.querySelector('a[aria-label="Unduh media"]')).not.toBeNull();
    expect(msg3?.querySelector('a[aria-label="Unduh media"]')).toBeNull();

    // Consecutive messages from the same sender show sender label on first bubble and circle avatar on last bubble
    expect(msg1?.textContent).toContain('Ap Resmiyet');
    expect(msg2?.textContent).not.toContain('Ap Resmiyet');
    expect(msg1?.querySelector('.rounded-full.h-7.w-7')).toBeNull();
    expect(msg2?.querySelector('.rounded-full.h-7.w-7')).not.toBeNull();
    expect(msg3?.querySelector('.rounded-full.h-7.w-7')).not.toBeNull();
  });

  it('renders quoted preview from GOWA context_metadata JSON string and falls back to quoted_sender_name when parent is unloaded', () => {
    const group: ChatItem = {
      jid: '120363999@g.us',
      name: 'Grup Reply',
      last_message_time: '2026-11-30T10:00:00Z',
    };
    const msgs: MessageItem[] = [
      {
        id: 'orig-1',
        chat_jid: group.jid,
        sender_jid: '628222@s.whatsapp.net',
        sender_display_name: 'Siti',
        content: 'Jadwal rapat besok jam 10',
        timestamp: '2026-11-30T09:00:00Z',
        is_from_me: false,
      },
      {
        id: 'reply-with-context',
        chat_jid: group.jid,
        sender_jid: '628111@s.whatsapp.net',
        content: 'Oke siap hadir',
        timestamp: '2026-11-30T09:05:00Z',
        is_from_me: true,
        context_metadata: JSON.stringify({
          replied_to_id: 'orig-1',
          replied_to_sender: '628222@s.whatsapp.net',
        }),
      },
      {
        id: 'reply-unloaded-parent',
        chat_jid: group.jid,
        sender_jid: '628333@s.whatsapp.net',
        sender_display_name: 'Budi',
        content: 'Setuju dengan pesan lama itu',
        timestamp: '2026-11-30T09:06:00Z',
        is_from_me: false,
        quoted_message_id: 'older-not-loaded-99',
        quoted_sender_jid: '628222@s.whatsapp.net',
        quoted_sender_name: 'Siti',
      },
    ];

    mount(baseProps({ chats: [group], chat: group, messages: msgs }));

    const replyBubble = container.querySelector('#msg-bubble-reply-with-context');
    expect(replyBubble?.textContent).toContain('Siti');
    expect(replyBubble?.textContent).toContain('Jadwal rapat besok jam 10');

    const unloadedBubble = container.querySelector('#msg-bubble-reply-unloaded-parent');
    expect(unloadedBubble?.textContent).toContain('Siti');
    expect(unloadedBubble?.textContent).toContain('Pesan sebelumnya tidak dimuat');
  });

  it('renders inline PDF preview and opens popup modal viewer on click while keeping non-PDF docs as download links', () => {
    const msgs: MessageItem[] = [
      {
        id: 'doc-pdf-1',
        chat_jid: chat.jid,
        sender_jid: chat.jid,
        content: 'Silakan dicek laporannya',
        timestamp: '2026-12-05T10:00:00Z',
        is_from_me: false,
        media_type: 'document',
        filename: 'Laporan_Q4.pdf',
        file_length: 153600,
      },
      {
        id: 'doc-word-1',
        chat_jid: chat.jid,
        sender_jid: chat.jid,
        content: '',
        timestamp: '2026-12-05T10:01:00Z',
        is_from_me: false,
        media_type: 'document',
        filename: 'Catatan.docx',
        file_length: 20480,
      },
    ];

    mount(baseProps({ chat, messages: msgs }));

    // PDF bubble has inline iframe preview + download link
    const pdfBubble = container.querySelector('#msg-bubble-doc-pdf-1');
    expect(pdfBubble).not.toBeNull();
    const inlineIframe = pdfBubble!.querySelector<HTMLIFrameElement>('iframe');
    expect(inlineIframe).not.toBeNull();
    expect(inlineIframe!.getAttribute('src')).toContain('#toolbar=0');
    expect(pdfBubble!.querySelector('a[download]')).not.toBeNull();

    // Non-PDF bubble has no iframe, only download link
    const wordBubble = container.querySelector('#msg-bubble-doc-word-1');
    expect(wordBubble).not.toBeNull();
    expect(wordBubble!.querySelector('iframe')).toBeNull();
    expect(wordBubble!.querySelector('a[download]')).not.toBeNull();

    // Clicking the PDF preview button opens the popup modal viewer
    const openBtn = pdfBubble!.querySelector<HTMLButtonElement>(
      'button[aria-label="Buka pratinjau PDF Laporan_Q4.pdf"]'
    );
    expect(openBtn).not.toBeNull();
    act(() => {
      openBtn!.click();
    });

    const dialog = container.querySelector('[role="dialog"][aria-label="Pratinjau PDF Laporan_Q4.pdf"]');
    expect(dialog).not.toBeNull();
    const modalIframe = dialog!.querySelector<HTMLIFrameElement>('iframe');
    expect(modalIframe).not.toBeNull();
    expect(modalIframe!.getAttribute('src')).not.toContain('download=1');
  });
});
