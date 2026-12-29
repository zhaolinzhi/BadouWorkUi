/**
 * @vitest-environment node
 *
 * 笔记 MCP 快照 bridge 的**形状契约**。
 *
 * 笔记微应用通过共享层的 `createIpcResolver` 取这个 bridge，它的 guard 要求
 * `getSessionSnapshot.invoke` 是函数 —— 与 `common/adapter/ipcBridge.ts` 里
 * 其他入口一样的 `{ provider, invoke }` 形状。
 *
 * 这条契约以前是断的：shell 侧把 `getSessionSnapshot` 写成裸 async 函数，
 * guard 校验失败 → resolver 抛错 → 微应用把它当成「这次没有笔记工具」吞掉 →
 * **一次 HTTP 请求都没发出** → 会话建出来时没挂笔记 MCP → 帮写面板里的模型
 * 只好拿通用文件工具去翻工作目录（于是「读到了别的笔记」）。
 *
 * 这里把 guard 的判据原样搬过来当断言，形状再变回裸函数就会红。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

type HttpCall = {
  method: string;
  path: string;
};

const httpBridgeMocks = vi.hoisted(() => {
  const state = {
    calls: [] as HttpCall[],
    /** `/api/mcp/servers` 的返回体 —— 每个用例自己摆。 */
    servers: [] as unknown[],
    /** 非 null 时，`/api/mcp/servers` 直接抛这个错。 */
    serversError: null as Error | null,
  };

  const provider =
    (method: string) =>
    <Data, Params = undefined>(path: string | ((params: Params) => string)) => ({
      provider: vi.fn(),
      invoke: vi.fn(async (params?: Params) => {
        const resolvedPath = typeof path === 'function' ? path(params as Params) : path;
        state.calls.push({ method, path: resolvedPath });
        if (resolvedPath === '/api/mcp/servers') {
          if (state.serversError) throw state.serversError;
          return state.servers as Data;
        }
        return {} as Data;
      }),
    });

  return {
    state,
    httpGet: provider('GET'),
    httpPost: provider('POST'),
    httpPut: provider('PUT'),
    httpPatch: provider('PATCH'),
    httpDelete: provider('DELETE'),
    httpPutFormData: vi.fn(() => ({ provider: vi.fn(), invoke: vi.fn(async () => ({}) as never) })),
    httpGetBlob: vi.fn(() => ({ provider: vi.fn(), invoke: vi.fn(async () => new Blob([]) as never) })),
    httpRequest: vi.fn(),
    stubProvider: vi.fn((name: string, defaultValue: unknown) => ({
      provider: vi.fn(),
      invoke: vi.fn(async () => defaultValue),
    })),
    withResponseMap: vi.fn(
      (
        inner: { provider: unknown; invoke: (params?: unknown) => Promise<unknown> },
        map: (raw: unknown) => unknown
      ) => ({
        provider: inner.provider,
        invoke: vi.fn(async (params?: unknown) => map(await inner.invoke(params))),
      })
    ),
    wsEmitter: vi.fn(() => ({ on: vi.fn(() => vi.fn()), emit: vi.fn() })),
    wsMappedEmitter: vi.fn(() => ({ on: vi.fn(() => vi.fn()), emit: vi.fn() })),
    stubEmitter: vi.fn(() => ({ on: vi.fn(() => vi.fn()), emit: vi.fn() })),
  };
});

vi.mock('@/common/adapter/httpBridge', () => httpBridgeMocks);

vi.mock('@/common/platform/bridge', () => ({
  bridge: {
    buildProvider: vi.fn(() => ({ provider: vi.fn(), invoke: vi.fn() })),
    buildEmitter: vi.fn(() => ({ on: vi.fn(() => vi.fn()), emit: vi.fn() })),
  },
}));

/**
 * 笔记微应用 `packages/microapps/notes/src/__qiankun__/ipc.ts` 里
 * `looksLikeNotesMcpBridge` 的原样镜像 —— 那边判定失败就等于没有笔记工具。
 */
const looksLikeNotesMcpBridge = (bridge: unknown): boolean => {
  if (typeof bridge !== 'object' || bridge === null) return false;
  return typeof (bridge as { getSessionSnapshot?: { invoke?: unknown } }).getSessionSnapshot?.invoke === 'function';
};

/** 后端 `SessionMcpTransport` 的 stdio 变体（serde tag = "type"）。 */
const NOTES_SERVER_ROW = {
  id: 'mcp_notes_1',
  name: 'badouwork-notes',
  enabled: true,
  builtin: true,
  transport: { type: 'stdio', command: 'node', args: ['/app/builtin-mcp-notes.js'] },
};

describe('ipcBridge notesMcp adapter', () => {
  beforeEach(() => {
    httpBridgeMocks.state.calls.length = 0;
    httpBridgeMocks.state.servers = [];
    httpBridgeMocks.state.serversError = null;
  });

  it('遵循 provider 约定 —— 微应用的 resolver guard 能认出来', async () => {
    const { notesMcp } = await import('@/common/adapter/ipcBridge');

    // guard 认不出来 = 微应用会静默退化成「没有笔记工具」，会话里就不会挂 MCP。
    expect(looksLikeNotesMcpBridge(notesMcp)).toBe(true);
  });

  it('取快照时列出 MCP server，并挑出内置笔记 server 的那一行', async () => {
    httpBridgeMocks.state.servers = [{ id: 'mcp_other', name: 'knowledge-server' }, NOTES_SERVER_ROW];

    const { notesMcp } = await import('@/common/adapter/ipcBridge');
    const snapshot = await notesMcp.getSessionSnapshot.invoke();

    expect(httpBridgeMocks.state.calls).toContainEqual({ method: 'GET', path: '/api/mcp/servers' });
    expect(snapshot).toEqual({
      id: 'mcp_notes_1',
      name: 'badouwork-notes',
      transport: { type: 'stdio', command: 'node', args: ['/app/builtin-mcp-notes.js'] },
    });
  });

  it('快照的 transport 能被后端反序列化（type + command + args）', async () => {
    httpBridgeMocks.state.servers = [NOTES_SERVER_ROW];

    const { notesMcp } = await import('@/common/adapter/ipcBridge');
    const snapshot = await notesMcp.getSessionSnapshot.invoke();
    if (!snapshot) throw new Error('expected a notes MCP snapshot');

    // 后端 `SessionMcpTransport` 是 `#[serde(tag = "type")]` 的 enum：
    // stdio 变体要 command，args/env 可省。少一个字段就是 400。
    expect(snapshot.transport).toMatchObject({ type: 'stdio', command: 'node' });
    expect(Array.isArray((snapshot.transport as { args?: unknown }).args)).toBe(true);
  });

  it('server 名字大小写不同也能认出来', async () => {
    httpBridgeMocks.state.servers = [{ ...NOTES_SERVER_ROW, name: 'BadouWork-Notes' }];

    const { notesMcp } = await import('@/common/adapter/ipcBridge');
    const snapshot = await notesMcp.getSessionSnapshot.invoke();

    expect(snapshot?.name).toBe('BadouWork-Notes');
  });

  it('没有笔记 server 时返回 null —— 不是抛错', async () => {
    httpBridgeMocks.state.servers = [{ id: 'mcp_other', name: 'knowledge-server' }];

    const { notesMcp } = await import('@/common/adapter/ipcBridge');

    await expect(notesMcp.getSessionSnapshot.invoke()).resolves.toBeNull();
  });

  it('列出 server 失败时返回 null —— 建会话不该因为这一次查询失败而失败', async () => {
    httpBridgeMocks.state.serversError = new Error('backend down');

    const { notesMcp } = await import('@/common/adapter/ipcBridge');

    await expect(notesMcp.getSessionSnapshot.invoke()).resolves.toBeNull();
  });
});
