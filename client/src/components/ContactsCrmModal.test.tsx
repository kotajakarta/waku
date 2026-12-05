// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ContactsCrmModal } from './ContactsCrmModal';
import type { ContactLabelItem } from '../types/wa';

describe('ContactsCrmModal label editing', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('edits label name and color inline and notifies parent on save', async () => {
    let labelsState: ContactLabelItem[] = [
      { id: 'lbl-1', name: 'Donatur', color: '#10b981', contactCount: 2 },
    ];
    let lastPatchBody: { name?: string; color?: string } | null = null;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/labels/lbl-1') && method === 'PATCH') {
        lastPatchBody = JSON.parse(String(init?.body ?? '{}')) as { name?: string; color?: string };
        labelsState = labelsState.map((l) =>
          l.id === 'lbl-1'
            ? {
                ...l,
                name: lastPatchBody?.name ?? l.name,
                color: lastPatchBody?.color ?? l.color,
              }
            : l
        );
        return new Response(JSON.stringify({ label: labelsState[0] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/labels') && method === 'GET') {
        return new Response(JSON.stringify({ labels: labelsState }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/crm/contacts')) {
        return new Response(JSON.stringify({ contacts: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onContactsChanged = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ContactsCrmModal, {
          deviceId: 'dev-main',
          onClose: vi.fn(),
          onStartChat: vi.fn(),
          onContactsChanged,
        })
      );
    });

    // Click edit button for "Donatur"
    const editBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Edit label Donatur"]');
    expect(editBtn).not.toBeNull();

    await act(async () => {
      editBtn!.click();
    });

    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="Edit nama label"]');
    expect(nameInput).not.toBeNull();
    expect(nameInput!.value).toBe('Donatur');

    // Change name and pick color #7c3aed
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      nativeSetter?.call(nameInput, 'Donatur Tetap');
      nameInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const purpleBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Pilih warna edit #7c3aed"]'
    );
    expect(purpleBtn).not.toBeNull();
    await act(async () => {
      purpleBtn!.click();
    });

    // Submit form
    const form = nameInput!.closest('form');
    expect(form).not.toBeNull();
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(lastPatchBody).toEqual({ name: 'Donatur Tetap', color: '#7c3aed' });
    expect(onContactsChanged).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Donatur Tetap');
    expect(container.textContent).toContain('Label berhasil diperbarui.');

    await act(async () => {
      root.unmount();
    });
  });

  it('cancels editing without calling PATCH', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/labels')) {
        return new Response(
          JSON.stringify({
            labels: [{ id: 'lbl-1', name: 'Donatur', color: '#10b981', contactCount: 0 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ contacts: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ContactsCrmModal, {
          deviceId: 'dev-main',
          onClose: vi.fn(),
          onStartChat: vi.fn(),
          onContactsChanged: vi.fn(),
        })
      );
    });

    const editBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Edit label Donatur"]');
    await act(async () => {
      editBtn!.click();
    });

    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Batal'
    );
    expect(cancelBtn).not.toBeUndefined();

    await act(async () => {
      cancelBtn!.click();
    });

    expect(container.querySelector('input[aria-label="Edit nama label"]')).toBeNull();
    const patchCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH');
    expect(patchCalls).toHaveLength(0);

    await act(async () => {
      root.unmount();
    });
  });
});
