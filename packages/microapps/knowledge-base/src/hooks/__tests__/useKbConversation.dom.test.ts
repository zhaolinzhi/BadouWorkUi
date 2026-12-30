/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的会话 hook：建会话 → 发消息 → 收流 → 拉历史。
 *
 * 这里 mock 的是微应用的 `utils/ipc` —— 假 bridge 记录调用并回放流事件。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { conversationBridge, databaseBridge, calls, stream } = vi.hoisted(() => {
  const recordedCalls: Array<{ method: string; params: unknown }> = [];
  const handlers = new Set<(event: unknown) => void>();

  /**
   * 假流 —— `autoFinish` 控制 sendMessage 之后要不要补一帧 `finish`。
   *
   * 传输层是等到 `finish` 帧才收尾的（`sendMessage` 的 resolve 只表示请求被
   * 接受），不补这一帧的话，一轮问答会永远挂在「生成中」。
   * 想观察生成中的状态时把它关掉。
   */
  const fakeStream = {
    autoFinish: true,
    emit: (event: unknown) => {
      for (const handler of handlers) handler(event);
    },
  };

  const fakeConversationBridge = {
    create: {
      invoke: vi.fn(async (params: unknown) => {
        recordedCalls.push({ method: 'create', params });
        return { id: 'conv-1' };
      }),
    },
    sendMessage: {
      invoke: vi.fn(async (params: unknown) => {
        recordedCalls.push({ method: 'sendMessage', params });
        if (fakeStream.autoFinish) {
          setTimeout(() => fakeStream.emit({ type: 'finish', conversation_id: 'conv-1' }), 0);
        }
        return { msg_id: 'msg-1', turn_id: 'turn-1' };
      }),
    },
    stop: {
      invoke: vi.fn(async (params: unknown) => {
        recordedCalls.push({ method: 'stop', params });
        return {};
      }),
    },
    responseStream: {
      on: (handler: (event: unknown) => void) => {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
    },
  };
  const fakeDatabaseBridge = {
    getConversationMessages: {
      invoke: vi.fn(async (params: unknown): Promise<{ items: unknown[] }> => {
        recordedCalls.push({ method: 'getConversationMessages', params });
        return { items: [] };
      }),
    },
  };
  return {
    conversationBridge: fakeConversationBridge,
    databaseBridge: fakeDatabaseBridge,
    calls: recordedCalls,
    stream: fakeStream,
  };
});

vi.mock('../../utils/ipc', () => ({
  ipcBridge: {
    get conversation() {
      return conversationBridge;
    },
    get database() {
      return databaseBridge;
    },
  },
}));

import { useKbConversation } from '../useKbConversation';

beforeEach(() => {
  calls.length = 0;
  stream.autoFinish = true;
  vi.clearAllMocks();
  // 会话 id 存在 sessionStorage 里（刷新页面后复用）—— 用例之间要隔开，
  // 否则后一个用例会复用前一个建好的会话，不再走 create。
  sessionStorage.clear();
});

describe('useKbConversation', () => {
  it('creates a conversation with the knowledge-server MCP snapshot inlined', async () => {
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await act(async () => {
      await result.current.send('问题');
    });
    const create = calls.find((c) => c.method === 'create');
    expect(create).toBeTruthy();
    const params = create!.params as { extra?: { selected_session_mcp_servers?: unknown[] } };
    expect(params.extra?.selected_session_mcp_servers).toHaveLength(1);
    expect((params.extra!.selected_session_mcp_servers![0] as { name: string }).name).toBe('knowledge-server');
  });

  it('creates a conversation with session_mode=yolo — 否则检索工具会卡在审批门上', async () => {
    /*
     * 默认的会话模式（空）会让**每个工具调用**都进审批门：后端发确认请求，
     * 等用户点「允许」。而这个面板既不订阅确认事件、也没有确认按钮可点，
     * 于是 knowledge-server 的检索工具永久挂起 —— 界面上「正在检索…」一直
     * 转圈。
     *
     * `yolo` 让 aionrs 的 `auto_approve` 为真，工具直接放行。
     */
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await act(async () => {
      await result.current.send('问题');
    });
    const create = calls.find((c) => c.method === 'create');
    const params = create!.params as { extra?: { session_mode?: string } };
    expect(params.extra?.session_mode).toBe('yolo');
  });

  it('names the conversation after the first question — 会话列表里不显示知识库 id', async () => {
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await act(async () => {
      await result.current.send('这个报告讲了什么');
    });
    const create = calls.find((c) => c.method === 'create');
    const params = create!.params as { name?: string };
    expect(params.name).toBe('这个报告讲了什么');
  });

  it('appends the kb tail hint to the user message', async () => {
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await act(async () => {
      await result.current.send('问题');
    });
    const send = calls.find((c) => c.method === 'sendMessage');
    const params = send!.params as { input: string };
    expect(params.input).toContain('问题');
    expect(params.input).toContain('kb-1');
  });

  it('streams content deltas into the message list', async () => {
    // 不补 finish 帧 —— 这一轮就停在「生成中」，用来观察流式状态。
    stream.autoFinish = false;
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await act(async () => {
      void result.current.send('问题');
    });
    await waitFor(() => expect(result.current.status).toBe('streaming'));

    act(() => {
      stream.emit({ type: 'content', conversation_id: 'conv-1', data: { content: '回答' } });
    });
    await waitFor(() => expect(result.current.messages[1]?.content).toBe('回答'));
  });

  it('exposes a reset that drops the conversation id', async () => {
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    act(() => {
      result.current.reset();
    });
    expect(result.current.messages).toHaveLength(0);
  });

  it('restores persisted history on mount', async () => {
    sessionStorage.setItem('kb-ask:kb-1', 'conv-existing');
    databaseBridge.getConversationMessages.invoke.mockResolvedValue({
      items: [
        { type: 'text', position: 'right', content: { content: '历史问题' } },
        { type: 'text', position: 'left', content: { content: '历史回答' } },
      ],
    });
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(result.current.messages[0].content).toBe('历史问题');
    expect(result.current.messages[1].content).toBe('历史回答');
    sessionStorage.removeItem('kb-ask:kb-1');
  });

  /**
   * 回归测试：恢复历史的 effect 不能依赖 `session` 对象 ——
   * `useAiReply` 每次渲染都返回一个新对象，拿它当依赖会让这个 effect
   * 每次渲染都重跑，变成无限拉历史的死循环。
   */
  it('fetches history only once on mount', async () => {
    sessionStorage.setItem('kb-ask:kb-1', 'conv-existing');
    databaseBridge.getConversationMessages.invoke.mockResolvedValue({
      items: [{ type: 'text', position: 'left', content: { content: '历史回答' } }],
    });
    const { result } = renderHook(() =>
      useKbConversation({ kbId: 'kb-1', assistantId: 'a-1', model: { id: 'p-1', use_model: 'm-1' } })
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(databaseBridge.getConversationMessages.invoke).toHaveBeenCalledTimes(1);
    sessionStorage.removeItem('kb-ask:kb-1');
  });
});
