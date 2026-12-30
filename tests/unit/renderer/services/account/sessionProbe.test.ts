/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { probeSession, SESSION_PROBE_TIMEOUT_MS, SESSION_PROBE_URL } from '@/renderer/services/account/sessionProbe';

const PROBE_TIMEOUT = SESSION_PROBE_TIMEOUT_MS;

function stubResponse(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  } as unknown as Response;
}

describe('probeSession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns valid when the server accepts the token', async () => {
    const fetchImpl = vi.fn(async () => stubResponse(200, '{"Total":0,"Rows":[]}'));
    const verdict = await probeSession('tok-1', { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(verdict).toBe('valid');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SESSION_PROBE_URL);
    expect((init.headers as Record<string, string>).Token).toBe('tok-1');
  });

  it('returns expired only on an explicit refusal', async () => {
    const verdicts = await Promise.all(
      [401, 403].map(async (status) => {
        const fetchImpl = vi.fn(async () => stubResponse(status));
        return probeSession('tok-1', { fetchImpl: fetchImpl as unknown as typeof fetch });
      })
    );
    expect(verdicts).toEqual(['expired', 'expired']);
  });

  it('returns unknown on an unexpected status, so a flaky server never signs the user out', async () => {
    const verdicts = await Promise.all(
      [500, 502, 429].map(async (status) => {
        const fetchImpl = vi.fn(async () => stubResponse(status));
        return probeSession('tok-1', { fetchImpl: fetchImpl as unknown as typeof fetch });
      })
    );
    expect(verdicts).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('treats an empty body as valid, not expired', async () => {
    // 空 body 分不清是「会话失效」还是「查不到数据」（enterprise 上有效 token
    // 也返回 200 + 空 body），所以不能当过期。
    const fetchImpl = vi.fn(async () => stubResponse(200, ''));
    const verdict = await probeSession('tok-1', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(verdict).toBe('valid');
  });

  it('returns unknown when the request fails or times out', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      // 模拟服务端挂着不响应：探针必须自己超时，不能把启动卡死。
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const probe = probeSession('tok-1', { fetchImpl: fetchImpl as unknown as typeof fetch, timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(await probe).toBe('unknown');
  });

  it('does not ask anything without a token', async () => {
    const fetchImpl = vi.fn(async () => stubResponse(200));
    const verdict = await probeSession('', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(verdict).toBe('unknown');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('exposes the default timeout', () => {
    expect(PROBE_TIMEOUT).toBeGreaterThan(0);
  });
});

// 保活（startSessionKeepAlive）已移除：2026-12-23 服务端更新后实测，闲置
// 3 小时 45 分钟零请求的 token 仍被接受——服务端直接校验 JWT，客户端没有
// 可续的东西。详见 sessionProbe.ts 顶部注释。
describe('sessionKeepAlive removal', () => {
  it('no longer exports the keep-alive API', async () => {
    const module = await import('@/renderer/services/account/sessionProbe');
    expect('KEEP_ALIVE_INTERVAL_MS' in module).toBe(false);
    expect('startSessionKeepAlive' in module).toBe(false);
    expect('KEEP_ALIVE_URL' in module).toBe(false);
  });
});
