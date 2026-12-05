// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StatusModal } from './StatusModal';

describe('StatusModal', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('lists status senders, navigates slides, and opens sender chat', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/statuses')) {
        return new Response(
          JSON.stringify({
            totalItems: 2,
            groups: [
              {
                sender_jid: '628111111111@s.whatsapp.net',
                sender_name: 'Pak Ahmad',
                latest_timestamp: new Date().toISOString(),
                is_from_me: false,
                items: [
                  {
                    id: 'st-1',
                    sender_jid: '628111111111@s.whatsapp.net',
                    sender_name: 'Pak Ahmad',
                    content: 'Assalamualaikum pagi',
                    timestamp: new Date(Date.now() - 3600_000).toISOString(),
                    is_from_me: false,
                    has_media: false,
                  },
                  {
                    id: 'st-2',
                    sender_jid: '628111111111@s.whatsapp.net',
                    sender_name: 'Pak Ahmad',
                    content: 'Semangat beraktivitas',
                    timestamp: new Date().toISOString(),
                    is_from_me: false,
                    has_media: false,
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onStartChat = vi.fn();
    const onClose = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(StatusModal, {
          deviceId: 'dev-main',
          onClose,
          onStartChat,
        })
      );
    });

    expect(container.textContent).toContain('Pak Ahmad');

    // Click Pak Ahmad to open story viewer
    const senderBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Pak Ahmad')
    );
    expect(senderBtn).not.toBeUndefined();

    await act(async () => {
      senderBtn!.click();
    });

    expect(container.textContent).toContain('Assalamualaikum pagi');
    expect(container.textContent).toContain('1/2');

    // Click next slide
    const nextBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Status berikutnya"]');
    expect(nextBtn).not.toBeNull();
    await act(async () => {
      nextBtn!.click();
    });

    expect(container.textContent).toContain('Semangat beraktivitas');
    expect(container.textContent).toContain('2/2');

    // Click Buka Chat
    const chatBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Buka Chat')
    );
    expect(chatBtn).not.toBeUndefined();
    await act(async () => {
      chatBtn!.click();
    });

    expect(onStartChat).toHaveBeenCalledTimes(1);
    expect(onStartChat.mock.calls[0]?.[0]?.jid).toBe('628111111111@s.whatsapp.net');
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});
