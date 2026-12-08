/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  KEEP_ALIVE_INTERVAL_MS,
  startSessionKeepAlive,
  type KeepAliveResult,
} from '@/renderer/services/account/sessionKeepAlive';

const INTERVAL = 1000;

function jsonResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('startSessionKeepAlive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the token on every ping and records the success', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse('{"Total":0,"Rows":[]}'));
    const keepAlive = startSessionKeepAlive({
      getToken: () => 'tok-1',
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 1000,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('listJSON.do');
    expect((init.headers as Record<string, string>).Token).toBe('tok-1');
    expect(keepAlive.getLastResult()?.ok).toBe(true);
    expect(keepAlive.getLastSuccessAt()).toBe(1000);

    keepAlive.stop();
  });

  it('treats a 401 as an expired session and records no success', async () => {
    const fetchImpl = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    const keepAlive = startSessionKeepAlive({
      getToken: () => 'tok-1',
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 2000,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL);

    const result = keepAlive.getLastResult();
    expect(result?.reason).toBe('unauthorized');
    expect(result?.ok).toBe(false);
    expect(keepAlive.getLastSuccessAt()).toBeNull();

    keepAlive.stop();
  });

  it('treats an empty 200 body as a refused session', async () => {
    // AIPaaS answers a stale token with 200 and an empty body, never a 401 —
    // see docs/superpowers/specs/2026-08-25-token-expired-auto-logout-design.md.
    const fetchImpl = vi.fn(async () => new Response('', { status: 200 }));
    const keepAlive = startSessionKeepAlive({
      getToken: () => 'tok-1',
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 3000,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL);

    const result = keepAlive.getLastResult();
    expect(result?.reason).toBe('empty');
    expect(result?.ok).toBe(false);

    keepAlive.stop();
  });

  it('skips the ping when there is no token', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse('{}'));
    const keepAlive = startSessionKeepAlive({
      getToken: () => null,
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL * 3);

    expect(fetchImpl).not.toHaveBeenCalled();

    keepAlive.stop();
  });

  it('stops pinging once stopped', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse('{}'));
    const keepAlive = startSessionKeepAlive({
      getToken: () => 'tok-1',
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    keepAlive.stop();
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not ping before the first interval elapses', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse('{}'));
    const keepAlive = startSessionKeepAlive({
      getToken: () => 'tok-1',
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL - 1);

    expect(fetchImpl).not.toHaveBeenCalled();

    keepAlive.stop();
  });

  it('records a network failure without throwing', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    });
    const keepAlive = startSessionKeepAlive({
      getToken: () => 'tok-1',
      intervalMs: INTERVAL,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 4000,
    });

    await vi.advanceTimersByTimeAsync(INTERVAL);

    const result: KeepAliveResult | null = keepAlive.getLastResult();
    expect(result?.reason).toBe('error');
    expect(result?.ok).toBe(false);

    keepAlive.stop();
  });

  it('defaults to a fifteen minute interval', () => {
    expect(KEEP_ALIVE_INTERVAL_MS).toBe(15 * 60 * 1000);
  });
});
