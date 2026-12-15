import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';

const { clearActive } = vi.hoisted(() => ({
  clearActive: vi.fn(async () => {}),
}));

vi.mock('@/renderer/services/account/webAuth', () => ({
  isWebAuthMode: () => true,
}));

// `resetAccountState` is mocked out wholesale: it touches the SWR cache, the
// config service and a dozen module-level stores, none of which this file is
// about. `isAccountStorageKey` is NOT re-exported here — the real module's
// version lives in `accountStorageKeys.ts` and says `external_auth` IS account
// data; a stub claiming otherwise would be a false statement about the real
// module.
vi.mock('@/renderer/services/account/resetAccountState', () => ({
  resetAccountState: vi.fn(async () => {}),
}));

vi.mock('@/renderer/hooks/mcp/ensureDefaultMcpServers', () => ({
  ensureKnowledgeServerMcp: vi.fn(),
}));

vi.mock('@arco-design/web-react', () => ({
  Message: { warning: vi.fn(), error: vi.fn() },
}));

// The real `ipcBridge` has to stay loadable — AuthContext reads
// `ipcBridge.auth.externalLoginCompleted.on` on mount, which just registers a
// listener on the in-process event emitter.
//
// `ipcBridge.auth.claimPending.invoke` is never reached in web mode: the
// provider guards it with `if (!isWebAuthMode())`, because the browser has no
// Electron main process to answer it.
//
// `account.clearActive` is overridden with a spy so the web sign-out can be
// checked not to touch the desktop-only path (releasing the account's data
// directory). The real one would never settle here — its provider has no
// listener in the test environment.
vi.mock('@/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/common')>();
  return {
    ...actual,
    ipcBridge: {
      ...actual.ipcBridge,
      account: {
        ...actual.ipcBridge.account,
        clearActive: { invoke: clearActive },
      },
    },
  };
});

import { AuthProvider, useAuth } from '@/renderer/hooks/context/AuthContext';
import { AIPAAS_BASE_URL } from '@/renderer/api';

const STORAGE_KEY = 'external_auth';
const LOGOUT_ENDPOINT = `${AIPAAS_BASE_URL}/system/security/logout/logout`;

function Probe({ onReady }: { onReady: (api: ReturnType<typeof useAuth>) => void }) {
  const api = useAuth();
  React.useEffect(() => {
    if (api.ready) onReady(api);
  }, [api, onReady]);
  return null;
}

async function renderProbe() {
  // The api object is replaced on every render, so keep the holder rather
  // than the value — tests read `api.status` after the state settles.
  const holder: { api: ReturnType<typeof useAuth> | null } = { api: null };
  render(
    <AuthProvider>
      <Probe onReady={(api) => (holder.api = api)} />
    </AuthProvider>
  );
  // refresh() is async — wait for the provider to report `ready` instead of
  // assuming a single microtask tick is enough.
  await waitFor(() => expect(holder.api).not.toBeNull());
  return holder;
}

beforeEach(() => {
  localStorage.clear();
  clearActive.mockClear();
  // The sign-out posts to AIPaaS's logout endpoint. Stub it so no request
  // leaves the test process.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true }) as Response)
  );
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AuthContext —— 网页端登录态', () => {
  it('有 external_auth 时视为已登录', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderProbe();
    expect(probe.api!.status).toBe('authenticated');
    expect(probe.api!.user?.username).toBe('赵钱');
    expect(probe.api!.user?.token).toBe('jwt-token');
  });

  it('没有 external_auth 时视为未登录', async () => {
    const probe = await renderProbe();
    expect(probe.api!.status).toBe('unauthenticated');
    expect(probe.api!.user).toBeNull();
  });

  it('external_auth 残缺时视为未登录', async () => {
    // A hand-written or truncated `external_auth` must not count as a session:
    // `readExternalAuth()` requires all three fields to be non-empty strings.
    // Anything less would bounce the user back to the login page with no way
    // forward — a loop the login page cannot break.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token' }));
    const probe = await renderProbe();
    expect(probe.api!.status).toBe('unauthenticated');
    expect(probe.api!.user).toBeNull();
  });

  it('登出时清掉登录态', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderProbe();
    expect(probe.api!.status).toBe('authenticated');

    await act(async () => {
      await probe.api!.logout();
    });

    expect(probe.api!.status).toBe('unauthenticated');
    expect(probe.api!.user).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('登出时作废 AIPaaS 会话，且不碰桌面专属的账号作用域', async () => {
    // The web build holds an AIPaaS JWT too — a sign-out that only cleared
    // localStorage would leave the server still honouring that token.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.logout();
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(LOGOUT_ENDPOINT, {
      method: 'POST',
      headers: { token: 'jwt-token' },
      // The request is bounded — a hanging logout must not hold the sign-out
      // (and the local identity cleanup behind it) hostage.
      signal: expect.any(AbortSignal),
    });
    // Releasing the account's data directory is desktop-only — the web build
    // has no Electron account scope.
    expect(clearActive).not.toHaveBeenCalled();
  });
});
