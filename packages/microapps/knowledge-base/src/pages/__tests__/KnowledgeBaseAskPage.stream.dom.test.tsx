/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」页 ↔ 会话 hook ↔ 后端会话流的**集成**测试。
 *
 * 与 `KnowledgeBaseAskPage.dom.test.tsx` 的区别：那个文件把 `useKbConversation`
 * 整个 mock 掉，只验页面自身的交互；这个文件**不 mock hook**，而是 mock
 * 微应用的 `utils/ipc` —— 假 bridge 回放会话流事件（`content` / `thought` /
 * `error` / `finish`），走真实的传输层与状态机。
 *
 * 覆盖的正是「发送后静默无反应」这条故障路径：流回来后，回答、链接渲染、
 * 思考折叠、断流提示都要能出现在页面上。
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
  useAppRuntime: () => ({ token: 'test-token', navigate: vi.fn(), locale: 'zh-CN' }),
}));

/*
 * 助手与模型 —— 页面要拿到它们才能建会话。
 *
 * 助手走 hook mock（不必造 bridge 命名空间）；模型列表同理，
 * 固定成一项，方便断言建会话时带的 `model`。
 */
vi.mock('../../hooks/useKbAssistant', () => ({
  useKbAssistant: () => ({
    assistantId: 'a-1',
    defaultModelName: undefined,
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock('../../hooks/useKbModelOptions', () => ({
  useKbModelOptions: () => ({
    groups: [
      {
        key: 'p-1',
        title: '厂商一',
        models: [{ id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' }],
      },
    ],
    options: [{ id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' }],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

// 问答流走 bridge（不是 fetch）—— 这里放一个假的会话 bridge，回放流事件。
const { conversationBridge, databaseBridge, calls, stream } = vi.hoisted(() => {
  const recordedCalls: Array<{ method: string; params: unknown }> = [];
  const handlers = new Set<(event: unknown) => void>();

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
      invoke: vi.fn(async (params: unknown) => {
        recordedCalls.push({ method: 'getConversationMessages', params });
        return { items: [] };
      }),
    },
  };

  return {
    conversationBridge: fakeConversationBridge,
    databaseBridge: fakeDatabaseBridge,
    calls: recordedCalls,
    stream: {
      /** 已订阅的流监听器数量 —— 测试据此知道「可以推帧了」。 */
      subscriberCount: () => handlers.size,
      /** 推一帧会话流事件。 */
      emit: (event: unknown) => {
        handlers.forEach((handler) => handler(event));
      },
    },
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
  getShellWindow: () => undefined,
  getBaseUrl: () => '',
}));

const { default: KnowledgeBaseAskPage } = await import('../KnowledgeBaseAskPage');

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

/** 推一帧会话流事件（带 conversation_id —— 传输层按它过滤）。 */
const push = async (event: Record<string, unknown>) => {
  await act(async () => {
    stream.emit({ conversation_id: 'conv-1', ...event });
  });
};

/** 输入问题并回车发送，等流订阅就绪。 */
const ask = async (question: string) => {
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: question } });
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, which: 13 });
  await waitFor(() => expect(screen.getByTestId('kb-ask-thinking')).toBeTruthy());
  // 等传输层订阅上会话流 —— 否则推的帧会被丢掉。
  await waitFor(() => expect(stream.subscriberCount()).toBeGreaterThan(0));
  // 让传输层走到「等待 finish 帧」那一步（await sendMessage 之后的微任务）。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('KnowledgeBaseAskPage ↔ 会话流集成', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    calls.length = 0;
    // 会话 id 存在 sessionStorage 里 —— 不清会让下一个用例复用上一次的会话。
    sessionStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ Total: 1, Rows: [docRow('d1', 'AppIcon.md')] }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('发送后先显示 loading，流回来后渲染成回答', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('这个报告讲了什么');
    // 还没有任何内容 —— 显示「正在生成回答…」
    expect(screen.getByTestId('kb-ask-thinking').textContent).toContain('正在生成回答');

    await push({ type: 'content', data: { content: '这份报告主要包含' } });
    await push({ type: 'content', data: { content: '三部分。' } });

    await waitFor(() => expect(screen.getByText('这份报告主要包含三部分。')).toBeTruthy());
  });

  it('正文是逐字蹦出来的（打字机效果）', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('逐字');
    const full = '这是一段比较长的回答内容，用来验证打字机效果。';
    await push({ type: 'content', data: { content: full } });

    // 一帧推来的是整段，但显示上是一个字一个字冒出来
    // （共享层 AiMessageList/AiMessageText 之后的助手正文容器）。
    const reply = screen.getByTestId('kb-ask-reply');
    expect((reply.textContent ?? '').length).toBeLessThan(full.length);

    // 本轮结束（finish 帧）后一次性给完
    await push({ type: 'finish' });
    await waitFor(() => expect(reply.textContent).toBe(full), { timeout: 15000 });
  });

  it('正文里的链接可点、换行保留', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('有链接吗');
    await push({ type: 'content', data: { content: '见 https://example.com/a\n第二行' } });
    await push({ type: 'finish' });

    await waitFor(() => expect(screen.getByTestId('kb-ask-reply')).toBeTruthy());
    // 正文是逐字蹦出来的 —— 链接要等字蹦到那儿才出现
    const link = await screen.findByRole('link', { name: 'https://example.com/a' }, { timeout: 10000 });
    expect(link.getAttribute('href')).toBe('https://example.com/a');
    expect(link.getAttribute('target')).toBe('_blank');
    // `\n` 被渲染成换行（<br>），不是被吞掉
    await waitFor(() => expect(screen.getByTestId('kb-ask-reply').innerHTML).toContain('<br'));
  });

  it('模型调知识库检索工具时显示「正在检索知识库…」', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('什么是工程改造');
    // 模型先说一句，然后去调检索工具 —— 这段时间既没有新正文也没有思考。
    await push({ type: 'content', data: { content: '我去查一下' } });
    await push({ type: 'tool_call', data: { name: 'chat', status: 'running' } });

    // 没有这个提示，界面看起来就是「卡住了」。
    await waitFor(() => expect(screen.getByTestId('kb-ask-tool-active')).toBeTruthy());
    expect(screen.getByTestId('kb-ask-tool-active').textContent).toContain('正在检索知识库');

    // 工具跑完 → 提示消失，正文继续。
    await push({ type: 'tool_call', data: { name: 'chat', status: 'completed' } });
    await waitFor(() => expect(screen.queryByTestId('kb-ask-tool-active')).toBeNull());
  });

  it('思考过程进折叠面板，正文照常显示', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('先想一下');
    await push({ type: 'thought', data: { description: '先翻一下文档' } });

    await waitFor(() => expect(screen.getByTestId('ai-thinking')).toBeTruthy());
    expect(screen.getByTestId('ai-thinking').textContent).toContain('先翻一下文档');

    await push({ type: 'content', data: { content: '结论是 B' } });
    await waitFor(() => expect(screen.getByText('结论是 B')).toBeTruthy());
  });

  it('断流且已有内容时显示「连接中断」', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('讲一半');
    await push({ type: 'content', data: { content: '讲了一半' } });
    await waitFor(() => expect(screen.getByText('讲了一半')).toBeTruthy());

    await push({ type: 'error', data: { message: 'network down' } });

    // 断流提示由页面自己的渲染器输出（共享层 AiMessageText 不处理 interrupted）。
    await waitFor(() => expect(screen.getByTestId('kb-ask-interrupted')).toBeTruthy());
    expect(screen.getByTestId('kb-ask-interrupted').textContent).toContain('连接中断');
    // 断流不是失败态 —— 不出「重新生成」
    expect(screen.queryByTestId('kb-ask-error')).toBeNull();
  });

  it('断流且没有内容时显示失败态', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('直接断');
    await push({ type: 'error', data: { message: 'network down' } });

    await waitFor(() => expect(screen.getByTestId('kb-ask-error')).toBeTruthy());
  });

  it('结束标记之后不再显示 loading', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    await ask('正常问题');
    await push({ type: 'content', data: { content: '回答' } });
    await push({ type: 'finish' });

    await waitFor(() => expect(screen.getByText('回答')).toBeTruthy());
    expect(screen.queryByTestId('kb-ask-thinking')).toBeNull();
  });

  it('默认选中第一个模型，建会话时带上它', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    // 列表到位后默认选第一项，按钮上显示模型名（与 AI 会话一致）
    await waitFor(() => expect(screen.getByTestId('kb-model-select-label').textContent).toBe('model-a'));

    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '用哪个模型' } });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, which: 13 });

    await waitFor(() => expect(calls.some((call) => call.method === 'create')).toBe(true));
    const create = calls.find((call) => call.method === 'create');
    const params = create!.params as { model?: { id: string; use_model: string } };
    // 模型走建会话的 `model` 字段（provider id + 模型名），不是 URL 上的参数。
    expect(params.model).toEqual({ id: 'p-1', use_model: 'model-a' });
  });
});
