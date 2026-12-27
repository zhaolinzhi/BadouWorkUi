/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 启动时的会话校验。
 *
 * localStorage 里有 token 只说明「曾经登录过」——服务端才有权判断这个会话还在不在。
 * 应用启动时必须问一次：会话没了就直接落到登录页，别先让用户看到首页、再用
 * 「登录已过期，请重新登录」把用户顶回来。
 */
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createStubResponse } from '../../../stubs/response';

const messageWarningMock = vi.fn();

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: { ...actual.Message, warning: messageWarningMock },
  };
});

vi.mock('@/renderer/api', () => ({
  AIPAAS_BASE_URL: 'http://example.test',
}));

// The session probe builds its URL from `@/renderer/api/config` — a different
// module than the one AuthContext imports (`@/renderer/api`). Both have to be
// stubbed, or the probe would address the real platform.
vi.mock('@/renderer/api/config', () => ({
  AIPAAS_BASE_URL: 'http://example.test',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const { AuthProvider, useAuth } = await import('@/renderer/hooks/context/AuthContext');

const STORAGE_KEY = 'external_auth';
const PROBE_URL = 'http://example.test/jdbc/common/basecommonlist/listJSON.do?mdCode=view_knowledge_user';

const Probe: React.FC<{ onReady: (api: ReturnType<typeof useAuth>) => void }> = ({ onReady }) => {
  const api = useAuth();
  React.useEffect(() => {
    onReady(api);
  }, [api, api.ready, api.status, api.user, onReady]);
  return <span data-testid='probe-status'>{api.status}</span>;
};

let captured: ReturnType<typeof useAuth> | undefined;

async function renderProvider() {
  captured = undefined;
  await act(async () => {
    render(
      <AuthProvider>
        <Probe
          onReady={(api) => {
            captured = api;
          }}
        />
      </AuthProvider>
    );
  });
  await waitFor(() => expect(captured).toBeDefined());
  return captured!;
}

beforeEach(() => {
  messageWarningMock.mockReset();
  localStorage.clear();
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AuthContext —— 启动时的会话校验', () => {
  it('没有存过 token 时不请求，直接未登录', async () => {
    const fetchMock = vi.fn(async () => createStubResponse());
    vi.stubGlobal('fetch', fetchMock);

    const api = await renderProvider();

    expect(api.status).toBe('unauthenticated');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('服务端认这个 token 时按已登录进入应用', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'tok-1', userId: 'u1', username: 'alice' }));
    const fetchMock = vi.fn(async () => createStubResponse({ status: 200, text: async () => '{"Total":1}' }));
    vi.stubGlobal('fetch', fetchMock);

    const api = await renderProvider();

    expect(api.status).toBe('authenticated');
    expect(api.user?.username).toBe('alice');
    // 探针带着 token 去问服务端。
    expect(fetchMock).toHaveBeenCalledWith(PROBE_URL, expect.objectContaining({ headers: { Token: 'tok-1' } }));
  });

  it('服务端明确拒绝（401）时直接落到登录页，不弹提示', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'tok-1', userId: 'u1', username: 'alice' }));
    const fetchMock = vi.fn(async () => createStubResponse({ status: 401, ok: false }));
    vi.stubGlobal('fetch', fetchMock);

    const api = await renderProvider();

    expect(api.status).toBe('unauthenticated');
    expect(api.user).toBeNull();
    // 登录页本身就是反馈：不再补一句吓人的提示。
    expect(messageWarningMock).not.toHaveBeenCalled();
    // 凭证不删：探活可能误判（服务端抖一下就回 401），删了就再也回不来。
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
  });

  it('200 但空 body 不算过期 —— 空 body 分不清是失效还是没数据', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'tok-1', userId: 'u1', username: 'alice' }));
    const fetchMock = vi.fn(async () => createStubResponse({ status: 200, text: async () => '' }));
    vi.stubGlobal('fetch', fetchMock);

    const api = await renderProvider();

    expect(api.status).toBe('authenticated');
  });

  it('问不出结论（网络不通）时按已登录处理，不把用户踢出去', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'tok-1', userId: 'u1', username: 'alice' }));
    const fetchMock = vi.fn(async () => {
      throw new Error('network down');
    });
    vi.stubGlobal('fetch', fetchMock);

    const api = await renderProvider();

    expect(api.status).toBe('authenticated');
    expect(messageWarningMock).not.toHaveBeenCalled();
  });
});
