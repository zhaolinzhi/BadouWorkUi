import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';

import type { IProvider } from '@/common/config/storage';

import { createStubResponse } from '../../../../stubs/response';

const {
  clearActive,
  messageWarning,
  prepareNewapiCredentials,
  applyNewapiProvider,
  fetchProviders,
  writeProvidersCache,
  ensureKnowledgeServerMcp,
} = vi.hoisted(() => ({
  clearActive: vi.fn(async () => {}),
  messageWarning: vi.fn(),
  prepareNewapiCredentials: vi.fn(async (): Promise<string | null> => 'sk-key'),
  // The mocks keep the real signatures: a mock that is looser than the code
  // it stands in for hides signature drift until the source changes.
  applyNewapiProvider: vi.fn(
    async (_key: string, providers: readonly IProvider[]): Promise<IProvider[]> => [...providers]
  ),
  fetchProviders: vi.fn(async (): Promise<IProvider[]> => []),
  writeProvidersCache: vi.fn(async (_providers: IProvider[]): Promise<void> => {}),
  ensureKnowledgeServerMcp: vi.fn(),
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
  ensureKnowledgeServerMcp,
}));

// The post-login bootstrap (default "系统模型" provider) is stubbed out: it
// talks to AIPAAS and to the local backend, neither of which exists here.
vi.mock('@/renderer/services/newapi', () => ({
  prepareNewapiCredentials,
  applyNewapiProvider,
}));

// The provider list module is stubbed with `importOriginal` so the rest of
// its exports (`useProvidersQuery`, `useModelProviderList`, …) stay
// available to every other importer in the graph. Replacing the module
// wholesale would break them silently.
vi.mock('@/renderer/hooks/agent/useModelProviderList', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/hooks/agent/useModelProviderList')>();
  return { ...actual, fetchProviders, writeProvidersCache };
});

vi.mock('@arco-design/web-react', () => ({
  Message: { warning: messageWarning, error: vi.fn() },
}));

// The `t` mock returns the key itself, so the assertions can name the i18n
// key (`common.sessionExpired`) directly — the same key the desktop side
// uses for this toast.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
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

/**
 * Render the provider and wait for it to report `ready`, without relying on
 * testing-library's `waitFor`.
 *
 * `waitFor` polls with a real interval, which vitest's fake timers do not
 * advance — so the suites that drive the 1s sign-out delay with fake timers
 * have to flush the provider's readiness through `act` instead.
 */
async function renderReadyProbe() {
  const holder: { api: ReturnType<typeof useAuth> | null } = { api: null };
  await act(async () => {
    render(
      <AuthProvider>
        <Probe onReady={(api) => (holder.api = api)} />
      </AuthProvider>
    );
  });
  return holder;
}

/** Drive the 1s delay of the scheduled sign-out and flush the async logout. */
async function advancePastLogoutDelay() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  await act(async () => {
    await Promise.resolve();
  });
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
  prepareNewapiCredentials.mockReset();
  prepareNewapiCredentials.mockResolvedValue('sk-key');
  applyNewapiProvider.mockReset();
  applyNewapiProvider.mockImplementation(async (_key, providers) => providers);
  fetchProviders.mockReset();
  fetchProviders.mockResolvedValue([]);
  writeProvidersCache.mockReset();
  ensureKnowledgeServerMcp.mockReset();
  // The sign-out posts to AIPaaS's logout endpoint. Stub it so no request
  // leaves the test process. The stub is a *complete* Response — the
  // session-keep-alive path reads the body and headers, and a bare
  // `{ ok: true }` makes those throw inside their catch blocks.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => createStubResponse())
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

describe('AuthContext —— 网页端 AIPaaS 401 的会话过期处理', () => {
  // The sign-out is scheduled one second after the toast. The desktop suite
  // for this path (`tests/unit/hooks/context/AuthContext.notifyTokenExpired
  // .dom.test.tsx`) drives the delay with fake timers — same approach here.
  //
  // `renderProbe` above relies on testing-library's `waitFor`, which does not
  // play well with vitest's fake timers (they are not detected as jest fake
  // timers, so its polling interval never fires). This describe renders and
  // flushes microtasks through `act` instead.
  beforeEach(() => {
    vi.useFakeTimers();
    messageWarning.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('AIPaaS 401 时提示会话过期，并在 1 秒后登出', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderReadyProbe();
    expect(probe.api!.status).toBe('authenticated');

    act(() => {
      probe.api!.notifyTokenExpired('knowledge-base');
    });

    // Same toast mechanism and i18n key as the desktop side.
    expect(messageWarning).toHaveBeenCalledTimes(1);
    expect(messageWarning).toHaveBeenCalledWith('common.sessionExpired');
    // The sign-out is deliberately delayed so the user gets to read the toast.
    expect(probe.api!.status).toBe('authenticated');

    await advancePastLogoutDelay();

    expect(probe.api!.status).toBe('unauthenticated');
    expect(probe.api!.user).toBeNull();
    // The web sign-out path is the one that clears `external_auth`.
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    // The AIPaaS session was invalidated server-side too.
    expect(fetch).toHaveBeenCalledWith(LOGOUT_ENDPOINT, {
      method: 'POST',
      headers: { token: 'jwt-token' },
      signal: expect.any(AbortSignal),
    });
    // The web sign-out runs the web-specific path: it must not touch the
    // desktop-only Electron account scope.
    expect(clearActive).not.toHaveBeenCalled();
  });

  it('同一个会话里只提示一次、只登出一次', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderReadyProbe();
    expect(probe.api!.status).toBe('authenticated');

    act(() => {
      probe.api!.notifyTokenExpired('knowledge-base');
      probe.api!.notifyTokenExpired('kb-chat');
    });

    expect(messageWarning).toHaveBeenCalledTimes(1);

    await advancePastLogoutDelay();

    expect(probe.api!.status).toBe('unauthenticated');
    // One sign-out: one AIPaaS logout request, not one per duplicate report.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('重新登录成功后重置过期守卫：新会话再次 401 时再次提示并登出', async () => {
    const probe = await renderReadyProbe();
    expect(probe.api!.status).toBe('unauthenticated');

    // web 端的登录成功路径：登录页把 AIPaaS 返回的 token 交给
    // `completeWebLogin`（登录态的写入在 provider 里完成）。
    await act(async () => {
      await probe.api!.completeWebLogin('jwt-token', { id: 'u-1', username: '赵钱' });
    });
    expect(probe.api!.status).toBe('authenticated');

    act(() => {
      probe.api!.notifyTokenExpired('knowledge-base');
    });
    expect(messageWarning).toHaveBeenCalledTimes(1);
    await advancePastLogoutDelay();
    expect(probe.api!.status).toBe('unauthenticated');

    // 重新登录开启的是一个新的会话：过期守卫必须被重置，同一会话里
    // 「只提示一次」的规则不能延续过来。
    await act(async () => {
      await probe.api!.completeWebLogin('new-token', { id: 'u-1', username: '赵钱' });
    });
    expect(probe.api!.status).toBe('authenticated');

    act(() => {
      probe.api!.notifyTokenExpired('knowledge-base');
    });
    expect(messageWarning).toHaveBeenCalledTimes(2);

    // 新会话的过期同样要走到登出。
    await advancePastLogoutDelay();
    expect(probe.api!.status).toBe('unauthenticated');
  });

  it('refresh() 不会重新武装过期守卫', async () => {
    // `refresh()` 只是重读已存的会话，不代表「新会话开始」。它绝不能清掉
    // 过期守卫：守卫清掉之后，同一个失效会话再报一次 401 就会再弹一次
    // 「登录已过期」，而真正该发生的那次登出反而被吞掉了。
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderReadyProbe();

    act(() => {
      probe.api!.notifyTokenExpired('knowledge-base');
    });
    expect(messageWarning).toHaveBeenCalledTimes(1);

    await act(async () => {
      await probe.api!.refresh();
    });

    act(() => {
      probe.api!.notifyTokenExpired('kb-chat');
    });
    // 守卫仍在：同一个会话里只提示一次。
    expect(messageWarning).toHaveBeenCalledTimes(1);
  });

  it('新会话开始时，取消上一个会话排队中的过期登出', async () => {
    // 过期提示后有 1 秒的延迟才登出，好让用户看清提示。用户在这 1 秒里
    // 重新登录成功，那个排队的登出就必须取消——否则它会把刚建立的新会话
    // 又踢回登录页。
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt-token', userId: 'u-1', username: '赵钱' }));
    const probe = await renderReadyProbe();

    act(() => {
      probe.api!.notifyTokenExpired('knowledge-base');
    });
    expect(messageWarning).toHaveBeenCalledTimes(1);

    await act(async () => {
      await probe.api!.completeWebLogin('new-token', { id: 'u-1', username: '赵钱' });
    });
    expect(probe.api!.status).toBe('authenticated');

    await advancePastLogoutDelay();

    // 旧会话排队的登出没有发生：新会话还在，登录态也还在。
    expect(probe.api!.status).toBe('authenticated');
    expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('AuthContext —— 网页端登录后的 post-login bootstrap', () => {
  it('登录成功后写入登录态，并建/发布默认 provider、兜底知识库 MCP server', async () => {
    const providerList: IProvider[] = [
      { id: 'openai', platform: 'openai', name: 'OpenAI', base_url: '', api_key: '', models: ['gpt-4o'] },
    ];
    const mergedList: IProvider[] = [
      ...providerList,
      {
        id: 'newapi-default',
        platform: 'new-api',
        name: '默认',
        base_url: '',
        api_key: '',
        models: ['deepseek-v4-flash'],
      },
    ];
    fetchProviders.mockResolvedValue(providerList);
    applyNewapiProvider.mockResolvedValue(mergedList);

    const probe = await renderReadyProbe();
    expect(probe.api!.status).toBe('unauthenticated');

    await act(async () => {
      await probe.api!.completeWebLogin('jwt-token', { id: 'u-1', username: '赵钱' });
    });

    // 登录态由 provider 统一写入：登录页不再自己写 storage。
    expect(probe.api!.status).toBe('authenticated');
    expect(probe.api!.user).toEqual({ id: 'u-1', username: '赵钱', token: 'jwt-token' });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')).toMatchObject({
      token: 'jwt-token',
      userId: 'u-1',
      username: '赵钱',
    });

    // 「系统模型」：取 NewAPI key → 建/更新 provider → 发布列表。
    expect(prepareNewapiCredentials).toHaveBeenCalledTimes(1);
    expect(prepareNewapiCredentials).toHaveBeenCalledWith('jwt-token');
    expect(applyNewapiProvider).toHaveBeenCalledTimes(1);
    expect(applyNewapiProvider).toHaveBeenCalledWith('sk-key', providerList);
    expect(writeProvidersCache).toHaveBeenCalledTimes(1);
    expect(writeProvidersCache).toHaveBeenCalledWith(mergedList);
    // 知识库 MCP server 也要兜底创建。
    expect(ensureKnowledgeServerMcp).toHaveBeenCalledTimes(1);
  });

  it('bootstrap 失败不阻断登录', async () => {
    // 登录本身已经成功了，provider 建不出来只是「系统模型」暂时没有 ——
    // 不能把用户踢回登录页。
    applyNewapiProvider.mockRejectedValue(new Error('backend down'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const probe = await renderReadyProbe();

    await act(async () => {
      await probe.api!.completeWebLogin('jwt-token', { id: 'u-1', username: '赵钱' });
    });

    expect(probe.api!.status).toBe('authenticated');
    expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy();
    expect(consoleError).toHaveBeenCalled();
  });

  it('会话已不在时不发布 provider 列表', async () => {
    // 用户在 bootstrap 期间登出了：这时把模型列表放回屏幕，等于把已登出
    // 账号的模型又摆回用户面前。
    const providerList: IProvider[] = [
      { id: 'openai', platform: 'openai', name: 'OpenAI', base_url: '', api_key: '', models: ['gpt-4o'] },
    ];
    fetchProviders.mockResolvedValue(providerList);
    prepareNewapiCredentials.mockImplementation(async () => {
      localStorage.removeItem(STORAGE_KEY);
      return 'sk-key';
    });

    const probe = await renderReadyProbe();

    await act(async () => {
      await probe.api!.completeWebLogin('jwt-token', { id: 'u-1', username: '赵钱' });
    });

    expect(writeProvidersCache).not.toHaveBeenCalled();
  });
});
