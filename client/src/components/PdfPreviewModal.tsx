import { useEffect, useState, type ReactElement } from 'react';
import { Download, ExternalLink, FileText, Loader2, X } from 'lucide-react';

export interface PdfPreviewTarget {
  src: string;
  downloadSrc: string;
  filename?: string;
  fileLength?: number;
}

export function isPdfDocument(msg: {
  media_type?: string | null;
  filename?: string | null;
  url?: string | null;
}): boolean {
  const mt = (msg.media_type ?? '').trim().toLowerCase();
  if (mt.includes('pdf')) return true;
  const filename = (msg.filename ?? '').trim().toLowerCase();
  if (filename.endsWith('.pdf')) return true;
  const rawUrl = (msg.url ?? '').split('?')[0]?.trim().toLowerCase() ?? '';
  if (rawUrl.endsWith('.pdf')) return true;
  return false;
}

export function formatFileSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

interface PdfPreviewModalProps extends PdfPreviewTarget {
  onClose: () => void;
}

export function PdfPreviewModal({
  src,
  downloadSrc,
  filename,
  fileLength,
  onClose,
}: PdfPreviewModalProps): ReactElement {
  const [loaded, setLoaded] = useState(false);
  const displayName = filename?.trim() || 'Dokumen.pdf';
  const sizeLabel = formatFileSize(fileLength);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau PDF ${displayName}`}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[90vh] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate text-[var(--text-primary)]">
                {displayName}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                PDF{sizeLabel ? ` · ${sizeLabel}` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              title="Buka di tab baru"
              className="px-2.5 py-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-xs font-medium inline-flex items-center gap-1.5 transition"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Tab Baru</span>
            </a>
            <a
              href={downloadSrc}
              download={displayName}
              title="Unduh PDF"
              className="px-2.5 py-1.5 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau PDF"
              title="Tutup (Esc)"
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 min-h-0 relative bg-slate-900">
          {!loaded && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs pointer-events-none">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
              <span>Memuat dokumen PDF...</span>
            </div>
          )}
          <iframe
            src={src}
            title={`Pratinjau ${displayName}`}
            onLoad={() => setLoaded(true)}
            className="w-full h-full border-0 relative z-10 bg-transparent"
          />
        </div>
      </div>
    </div>
  );
}
