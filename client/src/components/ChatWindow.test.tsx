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
});
