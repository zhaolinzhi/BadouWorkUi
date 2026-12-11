/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 回复状态机（`useAiReply`）的行为。
 *
 * 测的是**状态机与传输层之间的契约**，不是某个后端的协议 ——
 * 协议各有各的测试（知识库的 SSE 解析在自己的用例里）。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { AiReplyDelta, AiReplyTransport } from '../types';
import { useAiReply } from '../hooks/useAiReply';

/** 可控的传输层：测试自己决定什么时候吐什么增量、什么时候结束。 */
type TransportHandle = {
  emit: (delta: AiReplyDelta) => void;
  finish: () => void;
  fail: (error: unknown) => void;
  questions: string[];
  aborted: boolean;
  resetCount: number;
};

const createTransport = (): { transport: AiReplyTransport; handle: TransportHandle } => {
  const handle: TransportHandle = {
    emit: () => undefined,
    finish: () => undefined,
    fail: () => undefined,
    questions: [],
    aborted: false,
    resetCount: 0,
  };

  const transport: AiReplyTransport = {
    run: async ({ question, signal, onDelta }) => {
      handle.questions.push(question);
      await new Promise<void>((resolve, reject) => {
        handle.emit = (delta) => onDelta(delta);
        handle.finish = resolve;
        handle.fail = reject;
        signal.addEventListener('abort', () => {
          handle.aborted = true;
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    },
    reset: () => {
      handle.resetCount += 1;
    },
  };

  return { transport, handle };
};

describe('useAiReply', () => {
  it('发问后先追加 user 消息与空的 assistant 占位', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });

    expect(result.current.status).toBe('streaming');
    expect(result.current.messages[0]).toEqual({ role: 'user', content: '你好' });
    expect(result.current.messages[1]).toEqual({ role: 'assistant', content: '' });
    expect(handle.questions).toEqual(['你好']);
  });

  it('正文增量追加到 assistant 消息，思考增量进 thinking 字段', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });

    await act(async () => {
      handle.emit({ kind: 'thinking', text: '先查文档' });
    });
    await waitFor(() => expect(result.current.messages[1]?.thinking).toBe('先查文档'));
    expect(result.current.messages[1]?.thinkingActive).toBe(true);

    await act(async () => {
      handle.emit({ kind: 'content', text: '答案是 A' });
    });
    await waitFor(() => expect(result.current.messages[1]?.content).toBe('答案是 A'));
  });

  it('正文一开始，思考就告一段落（两段不同时增长）', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.emit({ kind: 'thinking', text: '想' });
    });
    await act(async () => {
      handle.emit({ kind: 'content', text: '答' });
    });

    await waitFor(() => expect(result.current.messages[1]?.thinkingActive).toBe(false));
  });

  it('工具执行增量打到 assistant 消息上，正文来了就清掉', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });

    await act(async () => {
      handle.emit({ kind: 'tool', status: 'running', name: 'chat' });
    });
    await waitFor(() => expect(result.current.messages[1]?.toolStatus).toBe('running'));
    expect(result.current.messages[1]?.toolName).toBe('chat');

    await act(async () => {
      handle.emit({ kind: 'tool', status: 'completed', name: '' });
    });
    await waitFor(() => expect(result.current.messages[1]?.toolStatus).toBe('completed'));
    // 结束帧不带名字 —— 先前的名字不被空串覆盖。
    expect(result.current.messages[1]?.toolName).toBe('chat');

    // 正文继续 —— 工具标记彻底清掉。
    await act(async () => {
      handle.emit({ kind: 'content', text: '查到了' });
    });
    await waitFor(() => expect(result.current.messages[1]?.content).toBe('查到了'));
    expect(result.current.messages[1]?.toolStatus).toBeUndefined();
  });

  it('流正常结束 → done', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.finish();
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
  });

  it('一个字都没收到就出错 → error，并带出 transport 的错误码', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.fail({ code: 'incomplete', message: 'stream ended early' });
    });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error?.code).toBe('incomplete');
    expect(result.current.messages[1]?.interrupted).toBeUndefined();
  });

  it('已经收到正文再断流 → 不报错，标记「连接中断」', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.emit({ kind: 'content', text: '半句' });
    });
    await waitFor(() => expect(result.current.messages[1]?.content).toBe('半句'));

    await act(async () => {
      handle.fail({ code: 'incomplete', message: 'stream ended early' });
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(result.current.messages[1]?.interrupted).toBe(true);
    expect(result.current.error).toBeUndefined();
  });

  it('用户中止 → aborted（不是错误）', async () => {
    const { transport } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    act(() => {
      result.current.abort();
    });

    await waitFor(() => expect(result.current.status).toBe('aborted'));
    expect(result.current.error).toBeUndefined();
  });

  it('重新生成替换上一轮，而不是追加', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('第一个问题');
    });
    await act(async () => {
      handle.emit({ kind: 'content', text: '旧回答' });
      handle.finish();
    });
    await waitFor(() => expect(result.current.status).toBe('done'));

    await act(async () => {
      void result.current.regenerate();
    });

    // 替换而不是追加：旧回答被丢掉，重新变成「问题 + 空的回答占位」。
    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0]).toEqual({ role: 'user', content: '第一个问题' });
    expect(result.current.messages[1]).toEqual({ role: 'assistant', content: '' });
    expect(handle.questions).toEqual(['第一个问题', '第一个问题']);
  });

  it('新会话清空消息，并让 transport 换新的会话标识', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    act(() => {
      result.current.reset();
    });

    expect(result.current.messages).toHaveLength(0);
    expect(result.current.status).toBe('idle');
    expect(handle.resetCount).toBe(1);
  });

  it('空问题不发请求', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      await result.current.send('   ');
    });
    expect(handle.questions).toHaveLength(0);
    expect(result.current.messages).toHaveLength(0);
  });

  it('发问前的准入检查拦下时，不追加消息也不发请求', async () => {
    const { transport, handle } = createTransport();
    const blockedTransport: AiReplyTransport = {
      ...transport,
      canStart: () => ({ code: 'no_token', message: 'Please sign in first' }),
    };
    const { result } = renderHook(() => useAiReply({ transport: blockedTransport }));

    await act(async () => {
      void result.current.send('你好');
    });

    expect(handle.questions).toHaveLength(0);
    expect(result.current.messages).toHaveLength(0);
    expect(result.current.status).toBe('error');
    expect(result.current.error?.code).toBe('no_token');
  });

  it('传输层抛出的非约定错误也会被归一化成带 code 的错误', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.fail(new Error('boom'));
    });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error?.code).toBe('unknown');
    expect(result.current.error?.message).toBe('boom');
  });

  it('replaces the message list with replaceMessages', () => {
    const { transport } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));
    act(() => {
      result.current.replaceMessages([
        { role: 'user', content: '历史问题' },
        { role: 'assistant', content: '历史回答' },
      ]);
    });
    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0].content).toBe('历史问题');
    expect(result.current.messages[1].content).toBe('历史回答');
  });

  it('新会话后，在途的那一轮回来也不会把状态改成 done', async () => {
    const { transport, handle } = createTransport();
    const { result } = renderHook(() => useAiReply({ transport }));

    await act(async () => {
      void result.current.send('你好');
    });
    act(() => {
      result.current.reset();
    });

    // 旧的一轮迟到地推来一段正文 —— 不该复活已清空的会话。
    await act(async () => {
      handle.emit({ kind: 'content', text: '迟到的内容' });
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.messages).toHaveLength(0);
  });
});
