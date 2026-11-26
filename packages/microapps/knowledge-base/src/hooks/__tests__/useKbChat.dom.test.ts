/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库问答流 hook：直连 SSE 的协议行为。
 *
 * 这里 mock 的是 `fetch` —— 微应用直接请求 AIPaaS 的
 * `/project/aiknowledge/aiknowledgebasechat/chatStream`，不走主进程 bridge。
 * mock 返回一个可推流的 `ReadableStream`，测试逐帧往里塞后端格式的 SSE：
 *
 *   - 正文帧：`data: <base64(JSON)>`，JSON 是 `{ done, message: { content } }`
 *   - 思考帧：`event: thinking` + 同样的 data
 *   - 结束帧：`data: Data pushed successfully.`（原样，不编码）
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { emitAuthExpired } = vi.hoisted(() => ({ emitAuthExpired: vi.fn() }));

// 只 mock 用到的那一个导出 —— 不 importOriginal，避免把整个 shared 包
// （含 standalone 样式模块）在 jsdom 里拉起来。
vi.mock('@aionui/microapp-shared', () => ({
  emitAuthExpired: (reason: string) => emitAuthExpired(reason),
}));

// 后端地址是常量 —— 直接 mock 掉，免得把 utils/ipc（依赖 shared 包）拖进 jsdom。
vi.mock('../../utils/api', () => ({
  AIPAAS_BASE_URL: 'https://aipaas.test',
}));

const { useKbChat } = await import('../useKbChat');

// ── SSE 帧构造 ───────────────────────────────────────────────

/** UTF-8 安全的 base64（中文是 3 字节，btoa 不能直接吃）。 */
const toBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** 正文帧。 */
const dataFrame = (payload: { done?: boolean; message?: { content?: string } }): string =>
  `data: ${toBase64(JSON.stringify(payload))}\n\n`;

/** 思考帧 —— 后端用 SSE 的 `event` 字段区分。 */
const thinkingFrame = (content: string): string =>
  `event: thinking\ndata: ${toBase64(JSON.stringify({ done: false, message: { content } }))}\n\n`;

/** 结束帧 —— 原样字符串，不编码。 */
const END_FRAME = 'data: Data pushed successfully.\n\n';

// ── 可推流的响应体 ────────────────────────────────────────────

type StreamHandle = {
  push: (chunk: string) => void;
  close: () => void;
  fail: (error: Error) => void;
};

const createStream = (): { stream: ReadableStream<Uint8Array>; handle: StreamHandle } => {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    stream,
    handle: {
      push: (chunk) => controller.enqueue(encoder.encode(chunk)),
      close: () => controller.close(),
      fail: (error) => controller.error(error),
    },
  };
};

let handle: StreamHandle;
const fetchMock = vi.fn();

/**
 * 每个用例前装一个全新的流。
 *
 * mock 必须认 `AbortSignal` —— hook 的「停止生成」靠 abort 请求，
 * mock 不响应 abort 的话，停止按钮点了也不会停。
 */
const installStream = (): void => {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    const { stream, handle: h } = createStream();
    handle = h;
    init?.signal?.addEventListener('abort', () => {
      h.fail(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  });
};

describe('useKbChat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installStream();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('发送后追加用户消息，正文增量追加到助手消息', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });

    expect(result.current.messages[0]).toEqual({ role: 'user', content: '你好' });
    expect(result.current.status).toBe('streaming');

    await act(async () => {
      handle.push(dataFrame({ done: false, message: { content: '你' } }));
      handle.push(dataFrame({ done: false, message: { content: '好' } }));
    });

    await waitFor(() => expect(result.current.messages[1]?.content).toBe('你好'));
  });

  it('thinking 帧进 thinking 字段，正文照常进 content', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });

    await act(async () => {
      handle.push(thinkingFrame('先查一下文档'));
    });
    await waitFor(() => expect(result.current.messages[1]?.thinking).toBe('先查一下文档'));

    await act(async () => {
      handle.push(dataFrame({ done: false, message: { content: '答案是 A' } }));
    });
    await waitFor(() => expect(result.current.messages[1]?.content).toBe('答案是 A'));
  });

  it('请求带上后端约定的 query 参数与 Accept 头', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok', modelCode: 'deepseek-v4-flash-1' }));

    await act(async () => {
      void result.current.send('今天几号');
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/project/aiknowledge/aiknowledgebasechat/chatStream');
    const params = new URL(url).searchParams;
    expect(params.get('knowledgeBaseId')).toBe('kb-1');
    expect(params.get('userMessage')).toBe('今天几号');
    expect(params.get('modelCode')).toBe('deepseek-v4-flash-1');
    expect(params.get('searchType')).toBe('1');
    expect(params.get('enableRerank')).toBe('0');
    expect(params.get('minRelevance')).toBe('0.5');
    // threadId 是前端随机生成的会话标识
    expect(params.get('threadId')).toMatch(/^[a-z0-9]+$/);
    expect((init.headers as Record<string, string>).Accept).toBe('text/event-stream');
  });

  it('检索方式按传入值发给后端', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok', searchType: '3' }));

    await act(async () => {
      void result.current.send('怎么检索');
    });

    const url = fetchMock.mock.calls[0][0] as unknown as string;
    expect(new URL(url).searchParams.get('searchType')).toBe('3');
  });

  it('结束标记让会话结束', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.push(dataFrame({ done: false, message: { content: '答' } }));
      handle.push(END_FRAME);
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
  });

  it('done:true 的包让会话结束', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.push(dataFrame({ done: true, message: { content: '答' } }));
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
  });

  it('断流且已经收到正文时，标记「连接中断」而不是报错', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.push(dataFrame({ done: false, message: { content: '半句' } }));
    });
    await waitFor(() => expect(result.current.messages[1]?.content).toBe('半句'));

    await act(async () => {
      handle.fail(new Error('network down'));
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(result.current.messages[1]?.interrupted).toBe(true);
    expect(result.current.lastError).toBeUndefined();
  });

  it('断流且还没有内容时，走兜底错误', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });
    await act(async () => {
      handle.fail(new Error('network down'));
    });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.messages[1]?.interrupted).toBeUndefined();
    expect(result.current.lastError?.code).toBe('incomplete');
  });

  it('没有 token 时报错且不发请求', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: null }));

    await act(async () => {
      await result.current.send('你好');
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.status).toBe('error');
  });

  it('401 会通知登出', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 401 }));
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      await result.current.send('你好');
    });

    expect(emitAuthExpired).toHaveBeenCalledWith('knowledge-base');
    expect(result.current.status).toBe('error');
  });

  it('空问题不发请求', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      await result.current.send('   ');
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.messages).toHaveLength(0);
  });

  it('重新生成替换上一轮，而不是追加', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('第一个问题');
    });
    await act(async () => {
      handle.push(dataFrame({ done: false, message: { content: '旧回答' } }));
      handle.push(END_FRAME);
    });
    await waitFor(() => expect(result.current.status).toBe('done'));

    await act(async () => {
      void result.current.regenerate();
    });

    // 替换而不是追加：旧回答被丢掉，重新变成「问题 + 空的回答占位」。
    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0]).toEqual({ role: 'user', content: '第一个问题' });
    expect(result.current.messages[1]).toMatchObject({ role: 'assistant', content: '' });
  });

  it('新会话清空消息并换新的 threadId', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });
    const firstThreadId = new URL(fetchMock.mock.calls[0][0] as unknown as string).searchParams.get('threadId');

    act(() => {
      result.current.reset();
    });

    expect(result.current.messages).toHaveLength(0);
    expect(result.current.status).toBe('idle');

    await act(async () => {
      void result.current.send('再问');
    });
    const secondThreadId = new URL(fetchMock.mock.calls[1][0] as unknown as string).searchParams.get('threadId');
    expect(secondThreadId).not.toBe(firstThreadId);
  });

  it('停止生成会中止请求并落到「已停止」', async () => {
    const { result } = renderHook(() => useKbChat({ kbId: 'kb-1', token: 'tok' }));

    await act(async () => {
      void result.current.send('你好');
    });
    act(() => {
      result.current.abort();
    });

    await waitFor(() => expect(result.current.status).toBe('aborted'));
  });
});
