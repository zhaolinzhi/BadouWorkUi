/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi, afterEach } from 'vitest';
import { encryptCredentials, loginWithAipaaS, fetchAipaaSUser } from '@/renderer/services/account/aipaasWebAuth';

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  vi.restoreAllMocks();
});

describe('encryptCredentials', () => {
  it('matches the AIPaaS front reference vector', () => {
    // AIPaaS 前端用 CryptoJS AES-128-CBC，key = iv = "izMNRXR9Cx96fTiE"。
    // 凭据整体加密后放在 logon 的 data 查询参数里。
    const cipher = encryptCredentials({ email: 'zhao@example.com', password: 's3cret' });
    expect(cipher).toBe('okadLc3+FRKmrhYGwxiahGtRRgbSbF4l8mYEoYNXDa6IpYXynH1C0Yrf48nILz6dRqD3mRXTSdcyv3q5TQ5pRA==');
  });
});

describe('loginWithAipaaS', () => {
  it('returns the token from the message field on success', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ result: true, message: 'jwt-token' }))
    ) as unknown as typeof fetch;
    const result = await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(result).toEqual({ success: true, token: 'jwt-token' });
  });

  it('sends a POST to the logon endpoint with the encrypted payload in ?data=', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ result: true, message: 'jwt-token' }))
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('?data=');
    expect(init?.method).toBe('POST');
  });

  it('maps a failed login to invalidCredentials', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ result: false, tip: 1, message: '用户名或密码错误' }))
    ) as unknown as typeof fetch;
    const result = await loginWithAipaaS('zhao@example.com', 'wrong');
    expect(result).toEqual({ success: false, reason: 'invalidCredentials' });
  });

  it('maps a non-OK response to serverError', async () => {
    globalThis.fetch = vi.fn(async () => new Response('boom', { status: 500 })) as unknown as typeof fetch;
    const result = await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(result).toEqual({ success: false, reason: 'serverError' });
  });

  it('maps an unparsable response body to serverError', async () => {
    globalThis.fetch = vi.fn(async () => new Response('not-json')) as unknown as typeof fetch;
    const result = await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(result).toEqual({ success: false, reason: 'serverError' });
  });

  it('maps a literal null response body to serverError without throwing', async () => {
    globalThis.fetch = vi.fn(async () => new Response('null')) as unknown as typeof fetch;
    await expect(loginWithAipaaS('zhao@example.com', 's3cret')).resolves.toEqual({
      success: false,
      reason: 'serverError',
    });
  });

  it('maps a network failure to networkError', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const result = await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(result).toEqual({ success: false, reason: 'networkError' });
  });
});

describe('fetchAipaaSUser', () => {
  it('returns the id and the name', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ id: 'u-1', name: '赵钱' }))
    ) as unknown as typeof fetch;
    await expect(fetchAipaaSUser('jwt-token')).resolves.toEqual({ id: 'u-1', username: '赵钱' });
  });

  it('sends the token in the Token header', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'u-1', name: '赵钱' })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await fetchAipaaSUser('jwt-token');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Token: 'jwt-token' });
  });

  it('returns null for a non-OK response', async () => {
    globalThis.fetch = vi.fn(async () => new Response('nope', { status: 401 })) as unknown as typeof fetch;
    await expect(fetchAipaaSUser('jwt-token')).resolves.toBeNull();
  });

  it('returns null when the response is missing an id', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ name: '赵钱' }))) as unknown as typeof fetch;
    await expect(fetchAipaaSUser('jwt-token')).resolves.toBeNull();
  });

  it('returns null when fetch throws', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    await expect(fetchAipaaSUser('jwt-token')).resolves.toBeNull();
  });
});
