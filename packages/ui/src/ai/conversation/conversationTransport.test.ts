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

import { createConversationTransport, type ConversationStreamEvent } from './conversationTransport';
import type { AiReplyDelta } from '../types';

/** 收集增量 —— 传输层每吐一个增量就往里塞一个。 */
const collectDeltas = () => {
  const deltas: AiReplyDelta[] = [];
  const handlers = new Set<(event: ConversationStreamEvent) => void>();
  const api = {
    sendMessage: vi.fn(async () => ({ msg_id: 'm-1' })),
    stop: vi.fn(async () => undefined),
    history: vi.fn(async () => ({ items: [] })),
    onStream: (handler: (event: ConversationStreamEvent) => void) => {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
  };
  const emit = (event: Record<string, unknown>) => {
    handlers.forEach((handler) => handler({ conversation_id: 'conv-1', ...event } as ConversationStreamEvent));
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
      { kind: 'tool', status: 'running', name: 'chat' },
      { kind: 'tool', status: 'completed', name: 'chat' },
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
      { kind: 'tool', status: 'running', name: 'chat' },
      { kind: 'tool', status: 'completed', name: undefined },
    ]);
  });

  it('tool_call 带 error 终态 —— 检索失败界面据此显示「没查到」', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    emit({ type: 'tool_call', data: { name: 'chat', status: 'running' } });
    emit({ type: 'tool_call', data: { name: 'chat', status: 'error' } });
    emit({ type: 'finish' });
    await finished;

    expect(deltas).toEqual([
      { kind: 'tool', status: 'running', name: 'chat' },
      { kind: 'tool', status: 'error', name: 'chat' },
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

  it('tips 带 error 终态时整轮失败 —— code 透传给调用方（MCP 不可达）', async () => {
    const { deltas, emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    // 后端在会话首帧就广播「MCP 连不上」—— 传输层要把 code 原样带出来，
    // 界面据此翻译成「知识库检索服务不可用」。
    emit({
      type: 'tips',
      data: { type: 'error', content: 'MCP unavailable', code: 'mcp_unavailable' },
    });
    await expect(finished).rejects.toMatchObject({ code: 'mcp_unavailable' });
    expect(deltas).toEqual([]);
  });

  it('error 帧带出 code 与 detail —— detail 才是能照着处理的原因', async () => {
    // 后端模型网关挂掉时的帧：
    //   message = 「The model provider returned a server error」（笼统英文）
    //   error.detail = 「API error 503: model_not_found — No available channel for model xxx」
    // 只取 message，用户看到的是一句没有信息量的英文。
    const { emit, start, waitSubscribed } = collectDeltas();
    const finished = start();
    await waitSubscribed();

    emit({
      type: 'error',
      data: {
        content: 'The model provider returned a server error',
        error: {
          message: 'The model provider returned a server error',
          code: 'USER_LLM_PROVIDER_GATEWAY_ERROR',
          detail: 'API error 503: model_not_found — No available channel for model qwen3.8-flash-next',
        },
      },
    });

    await expect(finished).rejects.toMatchObject({
      code: 'USER_LLM_PROVIDER_GATEWAY_ERROR',
      message: 'The model provider returned a server error',
      detail: 'API error 503: model_not_found — No available channel for model qwen3.8-flash-next',
    });
  });

  it('新一轮发送前，先等上一轮的取消落地 —— 否则后端会回 409', async () => {
    // 状态机发新问时会先 abort 上一轮；取消请求是「发射后不管」的。
    // 不等它落地就发新消息，后端认为会话还在跑 → 409 CONFLICT。
    const handlers = new Set<(event: ConversationStreamEvent) => void>();
    const order: string[] = [];
    let stopResolved = false;

    const api = {
      sendMessage: vi.fn(async () => {
        order.push('send');
        return { msg_id: 'm-1', turn_id: 'turn-1' };
      }),
      stop: vi.fn(async () => {
        order.push('stop-start');
        // 取消要过一会儿才落地 —— 这正是竞态的窗口。
        await new Promise((resolve) => setTimeout(resolve, 20));
        stopResolved = true;
        order.push('stop-done');
      }),
      history: vi.fn(async () => ({ items: [] })),
      onStream: (handler: (event: ConversationStreamEvent) => void) => {
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
    };

    const transport = createConversationTransport({ api, getConversationId: async () => 'conv-1' });
    const controller = new AbortController();

    // 第一轮 —— 中止它。
    const first = transport.run({
      question: '第一问',
      signal: controller.signal,
      onDelta: () => undefined,
    });
    for (let i = 0; i < 20 && handlers.size === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });

    // 第二轮 —— 必须等 stop 落地之后才发。
    const second = transport.run({
      question: '第二问',
      signal: new AbortController().signal,
      onDelta: () => undefined,
    });
    for (let i = 0; i < 20 && handlers.size === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    handlers.forEach((handler) => handler({ conversation_id: 'conv-1', type: 'finish' } as ConversationStreamEvent));
    await second;

    expect(stopResolved).toBe(true);
    // 第二轮的 send 必须排在取消落地之后（第一轮的 send 当然在前面）。
    expect(order.indexOf('stop-done')).toBeLessThan(order.lastIndexOf('send'));
  });
});
