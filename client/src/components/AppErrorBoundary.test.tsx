// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from './AppErrorBoundary';

function Boom(): never {
  throw new Error('secret internal detail');
}

describe('AppErrorBoundary', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('shows a generic fallback with reload instead of a blank screen', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(createElement(AppErrorBoundary, null, createElement(Boom))));
    spy.mockRestore();

    const text = container.textContent ?? '';
    expect(text).toContain('Terjadi kesalahan');
    expect(text).not.toContain('secret internal detail');
    expect(container.querySelector('button')?.textContent).toContain('Muat ulang');
    act(() => root.unmount());
  });

  it('renders children normally when nothing throws', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(createElement(AppErrorBoundary, null, createElement('p', null, 'aman'))));
    expect(container.textContent).toBe('aman');
    act(() => root.unmount());
  });
});
