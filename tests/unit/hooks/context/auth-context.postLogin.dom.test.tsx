import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';

import { createStubResponse } from '../../../stubs/response';

const {
  prepareNewapiCredentials,
  applyNewapiProvider,
  fetchProviders,
  writeProvidersCache,
  ensureKnowledgeServerMcp,
  resetAccountState,
  messageError,
  messageWarning,
  accountSetActive,
  accountGetActive,
} = vi.hoisted(() => ({
  prepareNewapiCredentials: vi.fn(async (): Promise<string | null> => 'sk-key'),
  applyNewapiProvider: vi.fn(async (_key: string, providers: unknown[]) => providers),
  fetchProviders: vi.fn(async () => [] as unknown[]),
  writeProvidersCache: vi.fn(async () => {}),
  ensureKnowledgeServerMcp: vi.fn(),
  resetAccountState: vi.fn(async () => {}),
  messageError: vi.fn(),
  messageWarning: vi.fn(),
  accountSetActive: vi.fn(async () => ({ backendPort: 13400, restarted: false })),
  accountGetActive: vi.fn(async (): Promise<{ userId: string; username: string } | null> => null),
}));

vi.mock('@/renderer/services/newapi', () => ({
  prepareNewapiCredentials,
  applyNewapiProvider,
}));

vi.mock('@/renderer/hooks/agent/useModelProviderList', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/hooks/agent/useModelProviderList')>();
  return { ...actual, fetchProviders, writeProvidersCache };
});

vi.mock('@/renderer/hooks/mcp/ensureDefaultMcpServers', () => ({
  ensureKnowledgeServerMcp,
}));

vi.mock('@/renderer/services/account/resetAccountState', () => ({
  resetAccountState,
  isAccountStorageKey: () => false,
}));

vi.mock('@arco-design/web-react', () => ({
  Message: { warning: messageWarning, error: messageError },
}));

// The account switch runs before the provider is written (the provider goes
// into the backend's database, so the backend must already be pointed at the
// right account).
vi.mock('@/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/common')>();
  return {
    ...actual,
    ipcBridge: {
      ...actual.ipcBridge,
      account: {
        ...actual.ipcBridge.account,
        setActive: { invoke: accountSetActive },
        getActive: { invoke: accountGetActive },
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
  // The api object is replaced on every render, so keep the holder rather than
  // the value — tests read `api.status` after the login resolves.
  const holder: { api: ReturnType<typeof useAuth> | null } = { api: null };
  render(
    <AuthProvider>
      <Probe onReady={(api) => (holder.api = api)} />
    </AuthProvider>
  );
  // 等 refresh() 把 ready 翻起来。refresh() 会先探活一次会话（一个网络往返），
  // 所以要等到探活回来，而不是只冲一个微任务。
  await waitFor(() => expect(holder.api).not.toBeNull());
  return holder;
}

beforeEach(() => {
  localStorage.clear();
  // 探活会让 provider 在启动时发一次请求，测试里必须挡住它 —— 不能让测试
  // 真去请求生产平台。
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => createStubResponse({ status: 200, text: async () => '{"Total":1}' }))
  );
  prepareNewapiCredentials.mockReset();
  prepareNewapiCredentials.mockResolvedValue('sk-key');
  applyNewapiProvider.mockReset();
  applyNewapiProvider.mockImplementation(async (_key, providers) => providers);
  fetchProviders.mockReset();
  fetchProviders.mockResolvedValue([]);
  writeProvidersCache.mockReset();
  ensureKnowledgeServerMcp.mockReset();
  resetAccountState.mockReset();
  messageError.mockReset();
  messageWarning.mockReset();
  accountSetActive.mockReset();
  accountSetActive.mockResolvedValue({ backendPort: 13400, restarted: false });
  accountGetActive.mockReset();
  accountGetActive.mockResolvedValue(null);
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('AuthContext.completeExternalLogin → provider bootstrap', () => {
  it('fetches the NewAPI key before the account switch restarts the backend', async () => {
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(prepareNewapiCredentials).toHaveBeenCalledTimes(1);
    expect(prepareNewapiCredentials).toHaveBeenCalledWith('JWT-XYZ');
    // The key fetch only talks to AIPAAS, so it must not wait for the restart.
    expect(prepareNewapiCredentials.mock.invocationCallOrder[0]).toBeLessThan(
      accountSetActive.mock.invocationCallOrder[0]
    );
  });

  it('writes the provider only after the backend has been switched', async () => {
    accountSetActive.mockResolvedValue({ backendPort: 13400, restarted: true });
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(applyNewapiProvider).toHaveBeenCalledTimes(1);
    expect(applyNewapiProvider.mock.invocationCallOrder[0]).toBeGreaterThan(
      accountSetActive.mock.invocationCallOrder[0]
    );
    // The cache is cleared by the account reset — writing before that would
    // throw the result away.
    expect(applyNewapiProvider.mock.invocationCallOrder[0]).toBeGreaterThan(
      resetAccountState.mock.invocationCallOrder[0]
    );
  });

  it('publishes the merged provider list to the cache', async () => {
    const providerList = [{ id: 'openai', name: 'OpenAI', models: ['gpt-4o'] }];
    fetchProviders.mockResolvedValue(providerList);
    applyNewapiProvider.mockResolvedValue([...providerList, { id: 'newapi-default', name: '默认' }]);
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(writeProvidersCache).toHaveBeenCalledTimes(1);
    expect(writeProvidersCache).toHaveBeenCalledWith([
      { id: 'openai', name: 'OpenAI', models: ['gpt-4o'] },
      { id: 'newapi-default', name: '默认' },
    ]);
  });

  it('publishes the provider list even when the user has no NewAPI key', async () => {
    // The cache is cleared by the account reset and SWR does not re-fetch for
    // a mounted key — without an explicit write the model list stays blank
    // until the user navigates away and back.
    prepareNewapiCredentials.mockResolvedValue(null);
    const providerList = [{ id: 'openai', name: 'OpenAI', models: ['gpt-4o'] }];
    fetchProviders.mockResolvedValue(providerList);
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(applyNewapiProvider).not.toHaveBeenCalled();
    expect(writeProvidersCache).toHaveBeenCalledWith(providerList);
  });

  it('does not write the provider when the account switch failed', async () => {
    // The backend still serves the previous account — writing the provider
    // there would put it in the wrong account's database.
    accountSetActive.mockRejectedValue(new Error('switch failed'));
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(applyNewapiProvider).not.toHaveBeenCalled();
    expect(writeProvidersCache).not.toHaveBeenCalled();
  });

  it('does not report a failed account switch when the key fetch fails', async () => {
    prepareNewapiCredentials.mockRejectedValue(new Error('aipaas down'));
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(messageError).not.toHaveBeenCalled();
    expect(probe.api!.status).toBe('authenticated');
  });

  it('does NOT bootstrap the provider on app restart (refresh path)', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'STORED', userId: 'u-9', username: 'bob' }));
    const probe = await renderProbe();

    expect(probe.api!.status).toBe('authenticated');
    expect(prepareNewapiCredentials).not.toHaveBeenCalled();
    expect(writeProvidersCache).not.toHaveBeenCalled();
    expect(ensureKnowledgeServerMcp).not.toHaveBeenCalled();
  });

  it('ensures the knowledge-base MCP server after login', async () => {
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(ensureKnowledgeServerMcp).toHaveBeenCalledTimes(1);
    expect(ensureKnowledgeServerMcp).toHaveBeenCalledWith();
  });

  it('does not throw when the provider list cannot be fetched', async () => {
    fetchProviders.mockRejectedValue(new Error('backend down'));
    const probe = await renderProbe();

    await act(async () => {
      await probe.api!.completeExternalLogin('JWT-XYZ', { id: 'u-1', username: 'alice' });
    });

    expect(probe.api!.status).toBe('authenticated');
    expect(writeProvidersCache).not.toHaveBeenCalled();
  });
});
