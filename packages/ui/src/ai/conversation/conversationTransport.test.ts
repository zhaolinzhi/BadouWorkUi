/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 会话版传输层 —— 把后端的 WS 帧翻译成统一的增量。
 *
 * 这里验的是「帧 → 增量」的换算：正文、思考、工具执行、错误、结束。
 */
import { describe, expect, it, vi } from 'vitest';

import { createConversationTransport } from './conversationTransport';
import type { AiReplyDelta } from '../types';

/** 收集增量 —— 传输层每吐一个增量就往里塞一个。 */
const collectDeltas = () => {
  const deltas: AiReplyDelta[] = [];
  const handlers = new Set<(event: unknown) => void>();
  const api = {
    sendMessage: vi.fn(async () => ({ msg_id: 'm-1' })),
    stop: vi.fn(async () => undefined),
    history: vi.fn(async () => ({ items: [] })),
    onStream: (handler: (event: unknown) => void) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const emit = (event: Record<string, unknown>) => {
    handlers.forEach((handler) => handler({ conversation_id: 'conv-1', ...event }));
  };
  const transport = createConversationTransport({ api, getConversationId: async () => 'conv-1' });

  /** 起一轮 —— 拿到 run 的 promise（它要等 finish 帧才 resolve）。 */
  const start = (question = '问题') =>
    transport.run({
      question,
      signal: new AbortController().signal,
      onDelta: (delta) => deltas.push(delta),
    });

  /** 等传输层真的订阅上流 —— 订阅发生在 `await getConversationId()` 之后。 */
  const waitSubscribed = async () => {
    // 轮询等待订阅挂上 —— 每次等待之间要真的让出事件循环，await 不能并行。
    // eslint-disable-next-line no-await-in-loop
    for (let i = 0; i < 20 && handlers.size === 0; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(handlers.size).toBeGreaterThan(0);
  };

  return { deltas, emit, start, waitSubscribed };
};

describe('createConversationTransport', () => {
  it('把 content 帧翻成正文增量', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    emit({ type: 'content', data: { content: '你好' } });
    emit({ type: 'finish' });
    await finished;

    expect(deltas).toEqual([{ kind: 'content', text: '你好' }]);
  });

  it('把 thought 帧翻成思考增量 —— 只吐新增的部分', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    // 思考帧给的是整段快照，重复推同一个快照不该重复吐。
    emit({ type: 'thought', data: { description: '先翻文档' } });
    emit({ type: 'thought', data: { description: '先翻文档' } });
    emit({ type: 'thought', data: { description: '先翻文档再总结' } });
    emit({ type: 'finish' });
    await finished;

    expect(deltas).toEqual([
      { kind: 'thinking', text: '先翻文档' },
      { kind: 'thinking', text: '再总结' },
    ]);
  });

  it('把 tool_call 帧翻成工具执行状态 —— 检索期间界面才知道没卡住', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    emit({ type: 'tool_call', data: { name: 'chat', status: 'running' } });
    emit({ type: 'tool_call', data: { name: 'chat', status: 'completed' } });
    emit({ type: 'finish' });
    await finished;

    expect(deltas).toEqual([
      { kind: 'tool', active: true, name: 'chat' },
      { kind: 'tool', active: false, name: 'chat' },
    ]);
  });

  it('工具结束帧没带名字时，名字留空（调用方自己保留先前的）', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    emit({ type: 'tool_call', data: { name: 'chat', status: 'running' } });
    // 后端的 ToolResult 帧不带名字（名字只在开始帧里给一次）。
    emit({ type: 'tool_call', data: { name: '', status: 'completed' } });
    emit({ type: 'finish' });
    await finished;

    expect(deltas).toEqual([
      { kind: 'tool', active: true, name: 'chat' },
      { kind: 'tool', active: false, name: undefined },
    ]);
  });

  it('忽略别的会话的帧', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    emit({ conversation_id: 'conv-other', type: 'content', data: { content: '别的会话' } });
    emit({ type: 'finish' });
    await finished;

    expect(deltas).toEqual([]);
  });
});
