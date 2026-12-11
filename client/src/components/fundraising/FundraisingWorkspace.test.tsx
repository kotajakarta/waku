// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { FundraisingWorkspace } from './FundraisingWorkspace';

describe('FundraisingWorkspace Enterprise Panel', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('renders KPI dashboard, switches tabs, and displays programs & donors', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes('/api/fundraising/programs')) {
        return new Response(
          JSON.stringify({
            programs: [
              {
                id: 'prog-1',
                name: 'Wakaf Masjid',
                category: 'Wakaf',
                description: 'Pembangunan tahap 1',
                targetAmount: 100_000_000,
                startDate: null,
                endDate: null,
                status: 'ACTIVE',
                collectedAmount: 45_000_000,
                txCount: 12,
                donorCount: 8,
                progressPercent: 45,
                createdAt: '2026-12-01T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/fundraising/dashboard')) {
        return new Response(
          JSON.stringify({
            kpi: {
              totalAmount: 45_000_000,
              transactionCount: 12,
              uniqueDonors: 8,
              averageDonation: 3_750_000,
              pendingAmount: 1_500_000,
              pendingCount: 2,
              growthPercent: 18.5,
            },
            trend: [
              { period: '2026-12-01', totalAmount: 20_000_000, count: 5 },
              { period: '2026-12-10', totalAmount: 25_000_000, count: 7 },
            ],
            byProgram: [
              {
                programId: 'prog-1',
                name: 'Wakaf Masjid',
                category: 'Wakaf',
                status: 'ACTIVE',
                targetAmount: 100_000_000,
                collectedAmount: 45_000_000,
                progressPercent: 45,
                txCount: 12,
                donorCount: 8,
              },
            ],
            byPaymentMethod: [{ method: 'TRANSFER', totalAmount: 45_000_000, count: 12 }],
            topDonors: [
              {
                canonicalPhone: '628111111111',
                donorName: 'Budi Santoso',
                donorSapaan: 'Bapak',
                totalAmount: 25_000_000,
                txCount: 3,
                lastDonationDate: '2026-12-10T00:00:00Z',
              },
            ],
            recentDonations: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/fundraising/donors')) {
        return new Response(
          JSON.stringify({
            donors: [
              {
                canonicalPhone: '628111111111',
                donorName: 'Budi Santoso',
                donorSapaan: 'Bapak',
                totalAmount: 25_000_000,
                txCount: 3,
                averageAmount: 8_333_333,
                firstDonationDate: '2026-10-01T00:00:00Z',
                lastDonationDate: '2026-12-10T00:00:00Z',
                daysSinceLast: 1,
                retentionStatus: 'RUTIN',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ donations: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }, summary: { totalAmountFiltered: 0, totalCount: 0 } }), {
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
        createElement(FundraisingWorkspace, {
          activeDeviceId: 'dev-main',
          onBackToInbox: vi.fn(),
          onOpenChatWithPhone: vi.fn(),
        })
      );
    });

    expect(container.textContent).toContain('Fundraising & Manajemen Donasi');
    expect(container.textContent).toContain('45.000.000');
    expect(container.textContent).toContain('+18.5%');
    expect(container.textContent).toContain('Wakaf Masjid');
    expect(container.textContent).toContain('Bapak Budi Santoso');

    // Switch to Donatur tab
    const donorTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Donatur'
    );
    expect(donorTab).not.toBeUndefined();
    await act(async () => {
      donorTab!.click();
    });
    expect(container.textContent).toContain('Donatur Rutin');

    // Switch to Program & Campaign tab
    const progTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Program & Campaign'
    );
    expect(progTab).not.toBeUndefined();
    await act(async () => {
      progTab!.click();
    });
    expect(container.textContent).toContain('Tambah Program');
    expect(container.textContent).toContain('Wakaf Masjid');

    await act(async () => {
      root.unmount();
    });
  });
});
