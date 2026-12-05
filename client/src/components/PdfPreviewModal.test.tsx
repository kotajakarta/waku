// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { PdfPreviewModal, isPdfDocument, formatFileSize } from './PdfPreviewModal';

describe('isPdfDocument', () => {
  it('detects PDF from filename, media_type, or url and rejects non-PDF documents', () => {
    expect(isPdfDocument({ media_type: 'document', filename: 'Invoice_2026.PDF' })).toBe(true);
    expect(isPdfDocument({ media_type: 'application/pdf', filename: 'berkas' })).toBe(true);
    expect(isPdfDocument({ media_type: 'document', url: 'https://cdn.local/files/doc.pdf?token=1' })).toBe(true);
    expect(isPdfDocument({ media_type: 'document', filename: 'laporan.docx' })).toBe(false);
    expect(isPdfDocument({ media_type: 'image', filename: 'foto.jpg' })).toBe(false);
  });

  it('formats file size in KB and MB', () => {
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(formatFileSize(undefined)).toBe('');
  });
});

describe('PdfPreviewModal', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('renders PDF iframe, download link, and closes on close button or Escape key', async () => {
    const onClose = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(PdfPreviewModal, {
          src: '/api/wa/dev-1/messages/m1/media?phone=628111&token=abc&filename=Laporan.pdf',
          downloadSrc: '/api/wa/dev-1/messages/m1/media?phone=628111&token=abc&filename=Laporan.pdf&download=1',
          filename: 'Laporan.pdf',
          fileLength: 204800,
          onClose,
        })
      );
    });

    expect(container.textContent).toContain('Laporan.pdf');
    expect(container.textContent).toContain('200.0 KB');

    const iframe = container.querySelector<HTMLIFrameElement>('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe!.getAttribute('src')).toBe(
      '/api/wa/dev-1/messages/m1/media?phone=628111&token=abc&filename=Laporan.pdf'
    );

    const downloadLink = container.querySelector<HTMLAnchorElement>('a[download]');
    expect(downloadLink).not.toBeNull();
    expect(downloadLink!.getAttribute('href')).toContain('download=1');

    // Escape closes modal
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Close button closes modal
    const closeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Tutup pratinjau PDF"]');
    expect(closeBtn).not.toBeNull();
    await act(async () => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    await act(async () => {
      root.unmount();
    });
  });
});
