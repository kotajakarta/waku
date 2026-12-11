// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ContactsCrmModal } from './ContactsCrmModal';
import type { ContactLabelItem, CrmContactRecord } from '../types/wa';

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

  it('allows creating a contact with namaBc and quick-editing namaBc inline in the contact list', async () => {
    let contactsState: CrmContactRecord[] = [
      {
        id: 'c-1',
        jid: '628111111111@s.whatsapp.net',
        name: 'Budi - Reseller Bandung',
        sapaan: null,
        namaBc: null,
        notes: 'Order rutin',
        labels: [{ id: 'lbl-1', name: 'Donatur', color: '#10b981' }],
      },
    ];
    const putPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/contacts/') && url.endsWith('/labels') && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          name?: string;
          sapaan?: 'Bapak' | 'Ibu' | null;
          namaBc?: string | null;
          notes?: string | null;
          labelIds: string[];
        };
        putPayloads.push({ url, body });
        const encodedJid = url.split('/contacts/')[1]?.replace(/\/labels$/, '') ?? '';
        const jid = decodeURIComponent(encodedJid);
        const existing = contactsState.find((c) => c.jid === jid);
        if (existing) {
          existing.name = body.name ?? existing.name;
          existing.sapaan = body.sapaan ?? null;
          existing.namaBc = body.namaBc ?? null;
          existing.notes = body.notes ?? null;
        } else {
          contactsState = [
            ...contactsState,
            {
              id: `c-${contactsState.length + 1}`,
              jid,
              name: body.name ?? jid,
              sapaan: body.sapaan ?? null,
              namaBc: body.namaBc ?? null,
              notes: body.notes ?? null,
              labels: [],
            },
          ];
        }
        return new Response(JSON.stringify({ contact: existing ?? contactsState[contactsState.length - 1] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/labels') && method === 'GET') {
        return new Response(
          JSON.stringify({
            labels: [{ id: 'lbl-1', name: 'Donatur', color: '#10b981', contactCount: 1 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/crm/contacts')) {
        return new Response(JSON.stringify({ contacts: contactsState }), {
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

    // Quick-edit existing contact to set namaBc
    const editContactBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit kontak Budi - Reseller Bandung"]'
    );
    expect(editContactBtn).not.toBeNull();

    await act(async () => {
      editContactBtn!.click();
    });

    const editSapaanSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Edit sapaan kontak"]'
    );
    expect(editSapaanSelect).not.toBeNull();

    const editNamaBcInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Edit nama broadcast"]'
    );
    expect(editNamaBcInput).not.toBeNull();

    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      selectSetter?.call(editSapaanSelect, 'Bapak');
      editSapaanSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      nativeSetter?.call(editNamaBcInput, 'Budi Santoso');
      editNamaBcInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const editForm = editNamaBcInput!.closest('form');
    expect(editForm).not.toBeNull();
    await act(async () => {
      editForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(putPayloads).toHaveLength(1);
    expect(putPayloads[0]!.body).toEqual({
      name: 'Budi - Reseller Bandung',
      sapaan: 'Bapak',
      namaBc: 'Budi Santoso',
      notes: 'Order rutin',
      labelIds: ['lbl-1'],
    });
    expect(container.textContent).toContain('BC: Bapak Budi Santoso');
    expect(onContactsChanged).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('displays duplicate badge/banner and triggers deduplication endpoint', async () => {
    let deduplicated = false;
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/crm/contacts/deduplicate') && method === 'POST') {
        deduplicated = true;
        return new Response(JSON.stringify({ ok: true, mergedGroups: 1, removedCount: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/labels') && method === 'GET') {
        return new Response(JSON.stringify({ labels: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/crm/contacts')) {
        return new Response(
          JSON.stringify({
            contacts: deduplicated
              ? [
                  {
                    id: 'c-1',
                    jid: '628111111111@s.whatsapp.net',
                    canonicalPhone: '628111111111',
                    isDuplicate: false,
                    duplicateCount: 1,
                    name: 'Budi',
                    sapaan: 'Bapak',
                    namaBc: 'Budi Santoso',
                    notes: null,
                    labels: [],
                  },
                ]
              : [
                  {
                    id: 'c-1',
                    jid: '628111111111@s.whatsapp.net',
                    canonicalPhone: '628111111111',
                    isDuplicate: true,
                    duplicateCount: 2,
                    name: 'Budi',
                    sapaan: 'Bapak',
                    namaBc: 'Budi Santoso',
                    notes: null,
                    labels: [],
                  },
                  {
                    id: 'c-2',
                    jid: '08111111111@s.whatsapp.net',
                    canonicalPhone: '628111111111',
                    isDuplicate: true,
                    duplicateCount: 2,
                    name: 'Budi Duplikat',
                    sapaan: null,
                    namaBc: null,
                    notes: null,
                    labels: [],
                  },
                ],
            duplicateSummary: deduplicated
              ? { groupCount: 0, extraContactCount: 0 }
              : { groupCount: 1, extraContactCount: 1 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({}), { status: 200 });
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

    expect(container.textContent).toContain('Import XLSX');
    expect(container.textContent).toContain('Export XLSX');
    expect(container.textContent).toContain('Duplikat (x2)');

    const dedupBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Hapus & Gabung Duplikat')
    );
    expect(dedupBtn).not.toBeUndefined();

    await act(async () => {
      dedupBtn!.click();
    });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(deduplicated).toBe(true);
    expect(container.textContent).toContain('1 nomor duplikat dihapus');

    await act(async () => {
      root.unmount();
    });
  });
});
