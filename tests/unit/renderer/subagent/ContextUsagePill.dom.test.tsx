/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; used?: string; limit?: string }) => {
      let text = options?.defaultValue ?? key;
      if (options?.used !== undefined) text = text.replaceAll('{{used}}', options.used);
      if (options?.limit !== undefined) text = text.replaceAll('{{limit}}', options.limit);
      return text;
    },
  }),
}));

vi.mock('@arco-design/web-react', () => ({
  Popover: ({ children, content }: { children?: React.ReactNode; content?: React.ReactNode }) => (
    <>
      {children}
      <div data-testid='popover-content'>{content}</div>
    </>
  ),
}));

vi.mock('@/renderer/hooks/context/ContextUsageContext', () => ({
  useContextUsage: () => mockUsage,
}));

import ContextUsagePill from '@/renderer/components/agent/ContextUsagePill';

let mockUsage: { tokenUsage: { total_tokens: number } | null; context_limit: number };

describe('ContextUsagePill', () => {
  it('shows the spinner while no usage has arrived', () => {
    mockUsage = { tokenUsage: null, context_limit: 0 };
    render(<ContextUsagePill />);
    expect(screen.getByTestId('context-usage-pill-loading')).toBeTruthy();
  });

  it('shows used over limit when the window size is known', () => {
    mockUsage = { tokenUsage: { total_tokens: 12_600 }, context_limit: 262_144 };
    render(<ContextUsagePill />);
    expect(screen.getByTestId('context-usage-pill').textContent).toContain('12.6K');
    expect(screen.getByTestId('context-usage-pill').textContent).toContain('262.1K');
  });

  it('shows only the used count when the window size is unknown', () => {
    mockUsage = { tokenUsage: { total_tokens: 12_600 }, context_limit: 0 };
    render(<ContextUsagePill />);
    const pill = screen.getByTestId('context-usage-pill');
    expect(pill.textContent).toContain('12.6K');
    expect(pill.textContent).not.toContain('/');
  });
});
