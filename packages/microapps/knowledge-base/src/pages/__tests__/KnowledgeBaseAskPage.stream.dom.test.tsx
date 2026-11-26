/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」页 ↔ 问答流 hook ↔ 后端 SSE 的**集成**测试。
 *
 * 与 `KnowledgeBaseAskPage.dom.test.tsx` 的区别：那个文件把 `useKbChat`
 * 整个 mock 掉，只验页面自身的交互；这个文件**不 mock hook**，而是 mock
 * `fetch` —— 模拟后端真实吐的 SSE（base64 编码的 JSON 帧）。
 *
 * 覆盖的正是「发送后静默无反应」这条故障路径：流回来后，回答、链接渲染、
 * 断流提示都要能出现在页面上。
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { emitAuthExpired } = vi.hoisted(() => ({ emitAuthExpired: vi.fn() }));

vi.mock('@aionui/microapp-shared', () => ({
  emitAuthExpired: (reason: string) => emitAuthExpired(reason),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('../../AppContext', () => ({
  useAppRuntime: () => ({ token: 'test-token', navigate: vi.fn() }),
}));

// 问答流现在直连后端（fetch），不经过 bridge —— 但页面里别的组件会 import
// utils/ipc，把它挡在测试环境外，免得拖起 shared 包。
vi.mock('../../utils/ipc', () => ({
  ipcBridge: {},
  getShellWindow: () => undefined,
  getBaseUrl: () => '',
}));

const { default: KnowledgeBaseAskPage } = await import('../KnowledgeBaseAskPage');

// ── SSE 帧构造 ───────────────────────────────────────────────

const toBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const dataFrame = (content: string, done = false): string =>
  `data: ${toBase64(JSON.stringify({ done, message: { content } }))}\n\n`;

const thinkingFrame = (content: string): string =>
  `event: thinking\ndata: ${toBase64(JSON.stringify({ done: false, message: { content } }))}\n\n`;

const END_FRAME = 'data: Data pushed successfully.\n\n';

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

let chatStream: StreamHandle;

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const docRow = (id: string, name: string) => ({
  id,
  name,
  flgType: 'md',
  fileType: '10',
  processedTaskNum: '268',
  updateTime: '2026-11-17 15:09:47.0',
  createTime: '2026-11-17',
});

const runtime = {
  personalItems: [{ id: 'kb-1', name: '产品设计资料', isShared: false, documentCount: 1 }],
  sharedItems: [],
  personalLoading: false,
  personalError: null,
  sharedLoading: false,
  sharedError: null,
  listLoaded: true,
  onRetryLoadPersonal: vi.fn(),
  onRetryLoadShared: vi.fn(),
  onRefresh: vi.fn(),
  onDelete: vi.fn(),
  onOpenEdit: vi.fn(),
  onCreate: vi.fn(),
  onStartChat: vi.fn(),
};

const renderAsk = () =>
  render(
    <MemoryRouter initialEntries={['/kb/kb-1/ask']}>
      <Routes>
        <Route path='/kb/:knowledgeBaseId/ask' element={<KnowledgeBaseAskPage runtime={runtime} />} />
      </Routes>
    </MemoryRouter>
  );

/** 输入问题并回车发送。 */
const ask = async (question: string) => {
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: question } });
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, which: 13 });
  await waitFor(() => expect(screen.getByTestId('kb-ask-thinking')).toBeTruthy());
};

describe('KnowledgeBaseAskPage ↔ 后端 SSE 集成', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        // 问答流：可推流的 SSE 响应。
        if (url.includes('chatStream')) {
          const { stream, handle } = createStream();
          chatStream = handle;
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        // 模型列表接口与文档列表接口分开应答。
        if (url.includes('listAiLlmConfigCode')) {
          return jsonResponse([
            { id: 'model-a', text: '模型 A' },
            { id: 'model-b', text: '模型 B' },
          ]);
        }
        return jsonResponse({ Total: 1, Rows: [docRow('d1', 'AppIcon.md')] });
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('发送后先显示 loading，流回来后渲染成回答', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('这个报告讲了什么');
    // 还没有任何内容 —— 显示「正在生成回答…」
    expect(screen.getByTestId('kb-ask-thinking').textContent).toContain('正在生成回答');

    await act(async () => {
      chatStream.push(dataFrame('这份报告主要包含'));
      chatStream.push(dataFrame('三部分。'));
    });

    await waitFor(() => expect(screen.getByText('这份报告主要包含三部分。')).toBeTruthy());
  });

  it('正文是逐字蹦出来的（打字机效果）', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('逐字');
    const full = '这是一段比较长的回答内容，用来验证打字机效果。';
    await act(async () => {
      chatStream.push(dataFrame(full));
    });

    // 一帧推来的是整段，但显示上是一个字一个字冒出来
    const reply = screen.getByTestId('kb-ask-reply-text');
    expect((reply.textContent ?? '').length).toBeLessThan(full.length);

    // 最后还是完整显示出来
    await waitFor(() => expect(reply.textContent).toBe(full), { timeout: 15000 });
  });

  it('正文里的链接可点、换行保留', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('有链接吗');
    await act(async () => {
      chatStream.push(dataFrame('见 https://example.com/a\n第二行'));
    });

    await waitFor(() => expect(screen.getByTestId('kb-ask-reply-text')).toBeTruthy());
    // 正文是逐字蹦出来的 —— 链接要等字蹦到那儿才出现
    const link = await screen.findByRole('link', { name: 'https://example.com/a' }, { timeout: 10000 });
    expect(link.getAttribute('href')).toBe('https://example.com/a');
    expect(link.getAttribute('target')).toBe('_blank');
    // `\n` 被渲染成换行（<br>），不是被吞掉
    await waitFor(() => expect(screen.getByTestId('kb-ask-reply-text').innerHTML).toContain('<br'));
  });

  it('思考过程进折叠面板，正文照常显示', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('先想一下');
    await act(async () => {
      chatStream.push(thinkingFrame('先翻一下文档'));
    });

    await waitFor(() => expect(screen.getByTestId('kb-thinking')).toBeTruthy());
    expect(screen.getByTestId('kb-thinking').textContent).toContain('先翻一下文档');

    await act(async () => {
      chatStream.push(dataFrame('结论是 B'));
    });
    await waitFor(() => expect(screen.getByText('结论是 B')).toBeTruthy());
  });

  it('断流且已有内容时显示「连接中断」', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('讲一半');
    await act(async () => {
      chatStream.push(dataFrame('讲了一半'));
    });
    await waitFor(() => expect(screen.getByText('讲了一半')).toBeTruthy());

    await act(async () => {
      chatStream.fail(new Error('network down'));
    });

    await waitFor(() => expect(screen.getByTestId('kb-ask-interrupted')).toBeTruthy());
    expect(screen.getByTestId('kb-ask-interrupted').textContent).toContain('连接中断');
    // 断流不是失败态 —— 不出「重新生成」
    expect(screen.queryByTestId('kb-ask-error')).toBeNull();
  });

  it('断流且没有内容时显示失败态', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('直接断');
    await act(async () => {
      chatStream.fail(new Error('network down'));
    });

    await waitFor(() => expect(screen.getByTestId('kb-ask-error')).toBeTruthy());
  });

  it('结束标记之后不再显示 loading', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('正常问题');
    await act(async () => {
      chatStream.push(dataFrame('回答'));
      chatStream.push(END_FRAME);
    });

    await waitFor(() => expect(screen.getByText('回答')).toBeTruthy());
    expect(screen.queryByTestId('kb-ask-thinking')).toBeNull();
  });

  it('检索方式默认是语义检索，换成混合检索后随提问发出', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    // 默认语义检索
    await waitFor(() => expect(screen.getByTestId('kb-search-type-label').textContent).toBe('语义检索'));

    // 打开下拉，选「混合检索」
    fireEvent.click(screen.getByTestId('kb-search-type-select'));
    const option = await screen.findByTestId('kb-search-type-option-3');
    fireEvent.click(option);
    await waitFor(() => expect(screen.getByTestId('kb-search-type-label').textContent).toBe('混合检索'));

    // 提问时 searchType=3
    await ask('用哪种检索');
    const fetchMock = fetch as unknown as { mock: { calls: unknown[][] } };
    const chatCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('chatStream'));
    expect(new URL(String(chatCall?.[0])).searchParams.get('searchType')).toBe('3');
  });

  it('默认选中第一个模型，且选中的模型 code 会随提问发出', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    // 列表到位后默认选第一项，按钮上显示它的展示名
    await waitFor(() => expect(screen.getByTestId('kb-model-select-label').textContent).toBe('模型 A'));

    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '用哪个模型' } });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, which: 13 });

    const fetchMock = fetch as unknown as { mock: { calls: unknown[][] } };
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
    const chatCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('chatStream'));
    expect(new URL(String(chatCall?.[0])).searchParams.get('modelCode')).toBe('model-a');
  });
});
