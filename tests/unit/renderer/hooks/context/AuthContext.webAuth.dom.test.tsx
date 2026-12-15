import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import React from 'react';

vi.mock('@/renderer/services/account/webAuth', () => ({
  isWebAuthMode: () => true,
}));

vi.mock('@/renderer/services/account/resetAccountState', () => ({
  resetAccountState: vi.fn(async () => {}),
  isAccountStorageKey: () => false,
}));

vi.mock('@/renderer/hooks/mcp/ensureDefaultMcpServers', () => ({
  ensureKnowledgeServerMcp: vi.fn(),
}));

vi.mock('@arco-design/web-react', () => ({
  Message: { warning: vi.fn(), error: vi.fn() },
}));

// The real `ipcBridge` has to stay loadable — AuthContext reads
// `ipcBridge.auth.externalLoginCompleted.on` and `.claimPending.invoke` on
// mount. Both are harmless here: the deep-link emitter just registers a
// listener, and `claimPending.invoke` never settles in the test env.
vi.mock('@/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/common')>();
  return {
    ...actual,
    ipcBridge: {
      ...actual.ipcBridge,
      account: {
        ...actual.ipcBridge.account,
        clearActive: { invoke: vi.fn(async () => {}) },
      },
    },
  };
});

import { AuthProvider, useAuth } from '@/renderer/hooks/context/AuthContext';

const STORAGE_KEY = 'external_auth';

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
  await act(async () => {
    await Promise.resolve();
  });
  expect(holder.api).not.toBeNull();
  return holder;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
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
});
