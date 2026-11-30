import { Component, type ErrorInfo, type ReactNode } from 'react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

/**
 * Last-resort guard so a render error shows a recoverable message instead of a
 * blank white window. Error details are kept out of the UI.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Developer console only (no PII: error message + component stack)
    console.error('[WAKU] Render error:', error.message, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[var(--bg-thread,#f5f5f4)] text-center px-6">
        <h1 className="text-base font-semibold text-[var(--text-primary,#1c1917)]">
          Terjadi kesalahan saat menampilkan halaman
        </h1>
        <p className="text-sm text-[var(--text-muted,#78716c)] max-w-sm">
          Data dan pesan Anda aman. Muat ulang aplikasi untuk melanjutkan.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-1 rounded-md bg-[var(--primary,#0f766e)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 cursor-pointer"
        >
          Muat ulang
        </button>
      </div>
    );
  }
}
