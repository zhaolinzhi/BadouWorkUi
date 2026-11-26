/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 模型列表 hook：正常返回、401 触发登出、请求失败、GET 不通回落 POST。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { emitAuthExpired } = vi.hoisted(() => ({ emitAuthExpired: vi.fn() }));

// 保留原模块的其余导出 —— `utils/ipc.ts` 依赖它的 `createIpcResolver`。
vi.mock('@aionui/microapp-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aionui/microapp-shared')>()),
  emitAuthExpired: (reason: string) => emitAuthExpired(reason),
}));

vi.mock('../../AppContext', () => ({
  useAppRuntime: () => ({ token: 'test-token', navigate: vi.fn() }),
}));

const { useKbModelOptions } = await import('../useKbModelOptions');

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('useKbModelOptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('把 {id,text} 数组映射成选项', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse([
          { id: 'qwen-max', text: 'Qwen Max' },
          { id: 'gpt-4o', text: 'GPT-4o' },
        ])
      )
    );

    const { result } = renderHook(() => useKbModelOptions());

    await waitFor(() => expect(result.current.options).toHaveLength(2));
    expect(result.current.options[0]).toEqual({ id: 'qwen-max', text: 'Qwen Max' });
    expect(result.current.options[1]).toEqual({ id: 'gpt-4o', text: 'GPT-4o' });
    expect(result.current.error).toBeNull();
  });

  it('text 缺失时回落成 id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse([{ id: 'only-id' }]))
    );

    const { result } = renderHook(() => useKbModelOptions());

    await waitFor(() => expect(result.current.options).toHaveLength(1));
    expect(result.current.options[0].text).toBe('only-id');
  });

  it('401 触发登出', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'Unauthorized' }, 401))
    );

    const { result } = renderHook(() => useKbModelOptions());

    await waitFor(() => expect(emitAuthExpired).toHaveBeenCalledWith('knowledge-base'));
    expect(result.current.options).toHaveLength(0);
  });

  it('请求失败时给出错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      })
    );

    const { result } = renderHook(() => useKbModelOptions());

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.options).toHaveLength(0);
  });

  it('GET 返回 405 时回落 POST', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      return jsonResponse([{ id: 'from-post', text: 'From POST' }]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useKbModelOptions());

    await waitFor(() => expect(result.current.options).toHaveLength(1));
    expect(result.current.options[0].id).toBe('from-post');
    // 先 GET 再 POST
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('GET');
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('POST');
  });
});
