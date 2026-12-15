/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The window is now created while the backend is still starting, so the
 * renderer's first config fetch can run before the backend is listening.
 *
 * The theme and the language both resolve their initial value from that
 * fetch. If the first attempt fails and nothing retries, the app is stuck on
 * the fallback theme/language for the whole session — a user who chose a dark
 * theme would get a light one, silently.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configService } from '@/common/config/configService';

function jsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

beforeEach(() => {
  configService.reset();
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  configService.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('configService — the load that ran before the backend was up', () => {
  it('keeps the failed load retryable', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('Failed to fetch'));

    await configService.initialize().catch(() => undefined);

    // The failed attempt must not be cached as the resolved state — a later
    // caller has to be able to try again once the backend is up.
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(jsonResponse({ data: { language: 'zh-CN' } }));

    await configService.initialize();

    expect(configService.get('language')).toBe('zh-CN');
  });

  it('notifies subscribers when the retry succeeds, so the theme and language correct themselves', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('Failed to fetch'));
    await configService.initialize().catch(() => undefined);

    const listener = vi.fn();
    configService.subscribe('language', listener);

    vi.mocked(globalThis.fetch).mockResolvedValueOnce(jsonResponse({ data: { language: 'ja-JP' } }));
    await configService.initialize();

    // Without this the theme/i18n consumers keep the fallback they resolved
    // while the backend was still down.
    expect(listener).toHaveBeenCalledWith('ja-JP');
  });
});
