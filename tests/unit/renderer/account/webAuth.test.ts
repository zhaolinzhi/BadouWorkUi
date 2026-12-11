/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchWebAuthStatus,
  fetchWebAuthUser,
  loginWithPassword,
  logoutWebSession,
} from '@/renderer/services/account/webAuth';
import { __resetBackendPortForTests } from '@/common/adapter/httpBridge';

const fetchMock = vi.fn();

const originalFetch = globalThis.fetch;

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  __resetBackendPortForTests();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

/** Build a fake Response object. */
const jsonResponse = (status: number, body: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  }) as Response;

describe('fetchWebAuthStatus', () => {
  it('maps the backend status shape to the view model', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { is_authenticated: true, needs_setup: false }));
    const status = await fetchWebAuthStatus();
    expect(status.isAuthenticated).toBe(true);
    expect(status.needsSetup).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/auth/status'), expect.anything());
  });

  it('handles the data-wrapped variant and defaults to unauthenticated', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true, data: { is_authenticated: false } }));
    const status = await fetchWebAuthStatus();
    expect(status.isAuthenticated).toBe(false);
    expect(status.needsSetup).toBe(false);
  });
});

describe('fetchWebAuthUser', () => {
  it('returns the user when the session is valid', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { success: true, data: { id: 'system_default_user', username: 'admin' } })
    );
    const user = await fetchWebAuthUser();
    expect(user).toEqual({ id: 'system_default_user', username: 'admin' });
  });

  it('returns null when the backend rejects the request', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { success: false }));
    expect(await fetchWebAuthUser()).toBeNull();
  });

  it('returns null when the payload has no user', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true, data: null }));
    expect(await fetchWebAuthUser()).toBeNull();
  });
});

describe('loginWithPassword', () => {
  it('returns the token and user on a successful login', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { success: true, user: { id: 'u1', username: 'admin' }, token: 'jwt' })
    );
    const result = await loginWithPassword('admin', 'pw', true);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.token).toBe('jwt');
      expect(result.user).toEqual({ id: 'u1', username: 'admin' });
    }
    const [, options] = fetchMock.mock.calls[0];
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body as string)).toEqual({ username: 'admin', password: 'pw', remember: true });
  });

  it('maps 401 to invalidCredentials', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { success: false, code: 'UNAUTHORIZED' }));
    const result = await loginWithPassword('admin', 'wrong', false);
    expect(result.success === false && result.reason === 'invalidCredentials').toBe(true);
  });

  it('maps 429 to tooManyAttempts', async () => {
    fetchMock.mockResolvedValue(jsonResponse(429, {}));
    const result = await loginWithPassword('admin', 'pw', false);
    expect(result.success === false && result.reason === 'tooManyAttempts').toBe(true);
  });

  it('maps a non-2xx response to serverError', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, {}));
    const result = await loginWithPassword('admin', 'pw', false);
    expect(result.success === false && result.reason === 'serverError').toBe(true);
  });

  it('returns networkError when the request cannot be sent', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const result = await loginWithPassword('admin', 'pw', false);
    expect(result.success === false && result.reason === 'networkError').toBe(true);
  });
});

describe('logoutWebSession', () => {
  it('POSTs /logout', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true }));
    await logoutWebSession();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain('/logout');
    expect(options.method).toBe('POST');
  });

  it('swallows a failed logout', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(logoutWebSession()).resolves.toBeUndefined();
  });
});
