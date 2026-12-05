// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatSidebar } from './ChatSidebar';
import type { ChatItem, UserDevice } from '../types/wa';

const device: UserDevice = { id: 'd-1', gowaDeviceId: 'dev-main', label: 'Main', phoneJid: null, canSend: true };
const chats: ChatItem[] = [
  { jid: '628123@s.whatsapp.net', name: 'Budi', last_message_time: '2026-11-30T09:00:00Z', last_message: 'Halo', is_pinned: true },
  { jid: '120363000@g.us', name: 'Tim Proyek', last_message_time: '2026-11-30T08:00:00Z', is_unread: true, unread_count: 3 },
  { jid: '628999@s.whatsapp.net', name: '', last_message_time: '', archived: true },
];

describe('ChatSidebar', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('renders chats and merges server message search results', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/search/messages')) {
        return new Response(
          JSON.stringify({
            results: [
              { chatJid: '120363000@g.us', chatName: 'Tim Proyek', messageId: 'g-1', content: 'Invoice proyek', timestamp: '2026-11-30T08:30:00Z', senderName: 'Siti', isFromMe: false },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = {
      currentUserId: 'u-1',
      activeDevice: device,
      chats,
      loading: false,
      selectedChatJid: null,
      onSelectChat: () => undefined,
      onCloseChat: () => undefined,
      onUpdateChatPref: () => undefined,
      searchQuery: '',
      onSearchChange: () => undefined,
      onRefresh: () => undefined,
    };
    act(() => root.render(createElement(ChatSidebar, props)));
    expect(container.textContent).toContain('Budi');

    act(() => root.render(createElement(ChatSidebar, { ...props, searchQuery: 'invoice' })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    vi.useRealTimers();
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/search/messages?q=invoice'))).toBe(true);
    expect(container.textContent).toContain('Invoice proyek');

    act(() => root.unmount());
    container.remove();
  });

  it('allows scrolling filter tabs with mouse buttons and wheel when overflowing', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ labels: [], contacts: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const props = {
      currentUserId: 'u-1',
      activeDevice: device,
      chats,
      loading: false,
      selectedChatJid: null,
      onSelectChat: () => undefined,
      onCloseChat: () => undefined,
      onUpdateChatPref: () => undefined,
      searchQuery: '',
      onSearchChange: () => undefined,
      onRefresh: () => undefined,
    };

    act(() => root.render(createElement(ChatSidebar, props)));

    const scrollEl = container.querySelector('[data-testid="chat-filter-tabs-scroll"]') as HTMLDivElement | null;
    expect(scrollEl).not.toBeNull();
    if (!scrollEl) throw new Error('scrollEl not found');

    // Simulate horizontal overflow (clientWidth 180, scrollWidth 420)
    Object.defineProperty(scrollEl, 'clientWidth', { configurable: true, value: 180 });
    Object.defineProperty(scrollEl, 'scrollWidth', { configurable: true, value: 420 });
    let currentScrollLeft = 0;
    Object.defineProperty(scrollEl, 'scrollLeft', {
      configurable: true,
      get: () => currentScrollLeft,
      set: (v: number) => {
        currentScrollLeft = Math.max(0, Math.min(240, v));
      },
    });
    scrollEl.scrollBy = vi.fn((options?: ScrollToOptions | number, y?: number) => {
      const delta = typeof options === 'number' ? options : (options?.left ?? 0);
      void y;
      scrollEl.scrollLeft = currentScrollLeft + delta;
      scrollEl.dispatchEvent(new Event('scroll'));
    }) as HTMLDivElement['scrollBy'];

    // Trigger resize so component detects overflow
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });

    // Right scroll button should appear; left scroll button should be hidden at scrollLeft=0
    expect(container.querySelector('button[aria-label="Geser tab ke kiri"]')).toBeNull();
    const rightBtn = container.querySelector('button[aria-label="Geser tab ke kanan"]') as HTMLButtonElement | null;
    expect(rightBtn).not.toBeNull();

    // Clicking right button scrolls right and reveals left button
    act(() => {
      rightBtn!.click();
    });
    expect(currentScrollLeft).toBeGreaterThan(0);

    const leftBtn = container.querySelector('button[aria-label="Geser tab ke kiri"]') as HTMLButtonElement | null;
    expect(leftBtn).not.toBeNull();

    // Clicking left button scrolls back left
    const afterRight = currentScrollLeft;
    act(() => {
      leftBtn!.click();
    });
    expect(currentScrollLeft).toBeLessThan(afterRight);

    // Mouse wheel deltaY scrolls horizontally and prevents default vertical scroll
    const wheelEvent = new WheelEvent('wheel', { deltaY: 60, cancelable: true });
    act(() => {
      scrollEl!.dispatchEvent(wheelEvent);
    });
    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(currentScrollLeft).toBe(60);

    act(() => root.unmount());
    container.remove();
  });
});
