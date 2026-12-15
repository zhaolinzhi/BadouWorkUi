/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The renderer boots while the backend is still starting, so the very first
 * config fetch can fail. The theme resolves its initial value from that fetch,
 * and it resolves it exactly once at module load — a failure there leaves the
 * app on the light fallback for the whole session, silently overriding the
 * user's chosen theme.
 *
 * These tests pin that the theme follows the persisted value whenever it
 * arrives, however late.
 */

import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configService } from '@/common/config/configService';

// `vi.mock` factories are hoisted above the module body, so the collector has
// to be created with `vi.hoisted` — a module-level const would not be
// initialized yet when the factory runs.
const { appliedThemeIds } = vi.hoisted(() => ({ appliedThemeIds: [] as string[] }));

vi.mock('@/renderer/utils/theme/applyTheme', () => ({
  applyTheme: (theme: { id: string }) => {
    appliedThemeIds.push(theme.id);
  },
  setActiveTheme: vi.fn(),
  seedElectronTheme: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/renderer/utils/theme/systemThemeWatcher', () => ({
  startSystemThemeWatcher: () => () => {},
}));

vi.mock('@/common/theme/resolveTheme', () => ({
  resolveActiveTheme: (activeId: string) => ({ id: activeId, appearance: 'light' }),
}));

vi.mock('@/common/config/configService', () => ({
  configService: {
    get: vi.fn(),
    whenReady: vi.fn(),
    subscribe: vi.fn(),
    set: vi.fn(),
  },
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    theme: {
      changed: { on: () => () => {} },
      setActive: { invoke: vi.fn() },
    },
  },
}));

import useTheme from '@/renderer/hooks/system/useTheme';

beforeEach(() => {
  appliedThemeIds.length = 0;
  vi.mocked(configService.whenReady).mockResolvedValue(undefined);
  vi.mocked(configService.get).mockReturnValue(undefined);
  vi.mocked(configService.subscribe).mockReturnValue(() => {});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useTheme — the theme follows the persisted value whenever it arrives', () => {
  it('re-applies the theme when the persisted theme lands after the first attempt', () => {
    // The first resolve ran while the backend was still down and fell back to
    // the light theme. Once the config lands, the user's choice must win.
    let notify: ((value: unknown) => void) | undefined;
    vi.mocked(configService.subscribe).mockImplementation((_key, callback) => {
      notify = callback as (value: unknown) => void;
      return () => {};
    });

    const Probe: React.FC = () => {
      useTheme();
      return null;
    };
    render(<Probe />);

    vi.mocked(configService.get).mockReturnValue('dark-theme-id');
    notify?.('dark-theme-id');

    expect(appliedThemeIds).toContain('dark-theme-id');
  });

  it('subscribes to the persisted theme so a late arrival is not missed', () => {
    const Probe: React.FC = () => {
      useTheme();
      return null;
    };
    render(<Probe />);

    expect(configService.subscribe).toHaveBeenCalledWith('theme.activeId', expect.any(Function));
  });
});
