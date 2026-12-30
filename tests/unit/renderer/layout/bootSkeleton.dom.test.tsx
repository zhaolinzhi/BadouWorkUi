/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The boot skeleton stands in for the whole app while the backend starts.
 *
 * Its job is to make the wait legible: the user must recognise the app's own
 * shape (sider + title bar + content area) rather than stare at a spinner,
 * so that the transition to the real UI reads as "it loaded", not "it
 * restarted".
 */

import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));

import { BootSkeleton } from '@/renderer/components/layout/BackendStartingView';

afterEach(() => {
  cleanup();
});

describe('BootSkeleton', () => {
  it('renders the app shell shape so the wait reads as "loading the app"', () => {
    render(<BootSkeleton />);

    // The three regions of the real shell.
    expect(screen.getByTestId('boot-skeleton-titlebar')).toBeTruthy();
    expect(screen.getByTestId('boot-skeleton-sider')).toBeTruthy();
    expect(screen.getByTestId('boot-skeleton-content')).toBeTruthy();
  });

  it('shows the starting status so the user knows something is happening', () => {
    render(<BootSkeleton />);

    expect(screen.getByTestId('boot-skeleton-status').textContent).toBeTruthy();
  });

  it('exposes no interactive controls — there is nothing to act on yet', () => {
    render(<BootSkeleton />);

    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('is announced as decorative so a screen reader is not read a fake layout', () => {
    render(<BootSkeleton />);

    // The skeleton is a placeholder for content that is not there yet; it must
    // not be announced as if it were the real sider and content.
    expect(screen.getByTestId('boot-skeleton').getAttribute('aria-hidden')).toBe('true');
  });
});
