/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」页面：左侧资料列表 + 右侧问答区。
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { shellNavigate, send, reset, chatState, assistantState } = vi.hoisted(() => ({
  shellNavigate: vi.fn(),
  send: vi.fn(),
  reset: vi.fn(),
  // 助手状态 —— 默认模型可变的用例需要改它。
  assistantState: { defaultModelName: undefined as string | undefined },
  // 可变的问答状态 —— 失败态用例需要把 status 切成 'error'。
  chatState: {
    status: 'idle' as 'idle' | 'streaming' | 'done' | 'aborted' | 'error',
    messages: [] as Array<{ role: 'user' | 'assistant'; content: string }>,
    lastError: undefined as undefined | { code: string; message: string },
  },
}));

beforeEach(() => {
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

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('@icon-park/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@icon-park/react')>()),
  MoreOne: () => null,
}));

vi.mock('../../AppContext', () => ({
  useAppRuntime: () => ({ token: 'test-token', navigate: shellNavigate, locale: 'zh-CN' }),
}));

vi.mock('../../hooks/useKbConversation', () => ({
  useKbConversation: () => ({
    ...chatState,
    send,
    regenerate: vi.fn(),
    abort: vi.fn(),
    reset,
  }),
}));

vi.mock('../../hooks/useKbAssistant', () => ({
  useKbAssistant: () => ({
    assistantId: 'a-1',
    defaultModelName: assistantState.defaultModelName,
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
        models: [
          { id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' },
          { id: 'p-1::model-b', providerId: 'p-1', providerName: '厂商一', modelName: 'model-b' },
        ],
      },
    ],
    options: [
      { id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' },
      { id: 'p-1::model-b', providerId: 'p-1', providerName: '厂商一', modelName: 'model-b' },
    ],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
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
  personalItems: [{ id: 'kb-1', name: '产品设计资料', isShared: false, documentCount: 3 }],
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
        <Route path='/' element={<div data-testid='kb-home'>首页</div>} />
        <Route path='/kb/:knowledgeBaseId' element={<div data-testid='kb-detail'>详情</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('KnowledgeBaseAskPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 把问答状态复位成空会话，避免失败态用例污染其它用例。
    chatState.status = 'idle';
    chatState.messages = [];
    chatState.lastError = undefined;
    assistantState.defaultModelName = undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ Total: 1, Rows: [docRow('d1', 'AppIcon.md')] }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('左栏渲染库名、副标题与资料列表', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());
    expect(screen.getByTestId('kb-ask-title').textContent).toBe('产品设计资料');
    expect(screen.getByTestId('kb-ask-subtitle').textContent).toBe('个人知识库 · 仅自己可见');
    expect(screen.getByTestId('kb-document-d1').textContent).toContain('AppIcon.md');
  });

  it('空态展示「问知识库」标题，且没有对话时顶栏不显示标题区', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());
    expect(screen.getByTestId('kb-ask-empty-title').textContent).toBe('问知识库');
    expect(screen.queryByTestId('kb-ask-heading')).toBeNull();
  });

  it('「← 知识库」回到知识库首页', async () => {
    renderAsk();
    fireEvent.click(screen.getByTestId('kb-ask-back'));
    await waitFor(() => expect(screen.getByTestId('kb-home')).toBeTruthy());
  });

  it('「收起问答」回到该库的详情页', async () => {
    renderAsk();
    fireEvent.click(screen.getByTestId('kb-ask-collapse'));
    await waitFor(() => expect(screen.getByTestId('kb-detail')).toBeTruthy());
  });

  it('「新会话」调 reset', async () => {
    renderAsk();
    fireEvent.click(screen.getByTestId('kb-ask-new-session'));
    expect(reset).toHaveBeenCalled();
  });

  it('输入问题并发送', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());
    // 用 role 找 textarea —— Arco 的 TextArea 不保证把 data-testid 落在
    // <textarea> 上（可能落在外层包装上，change 事件就触发不了）。
    // 左栏的搜索框此时是收起的，页面上只有这一个 textbox。
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '这个报告讲了什么' } });
    // 共享层 AiSendBox 的发送键 testid。
    fireEvent.click(screen.getByTestId('ai-send-box-send'));
    expect(send).toHaveBeenCalledWith('这个报告讲了什么');
  });

  it('回车发送，Shift+回车换行（不发送）', async () => {
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '这个报告讲了什么' } });

    // 直接回车 → 发送
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, which: 13 });
    expect(send).toHaveBeenCalledWith('这个报告讲了什么');

    // Shift+回车 → 换行，不发送（send 不再被调用）
    fireEvent.change(box, { target: { value: '第二行' } });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, which: 13, shiftKey: true });
    expect(send).toHaveBeenCalledTimes(1); // 还是只发了那一次
  });

  it('默认选中助手配置的默认模型 —— 与 AI 会话一致', async () => {
    // model-b 不是列表第一项 —— 选中它才说明走的是「助手配置的默认模型」。
    assistantState.defaultModelName = 'model-b';
    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-model-select-label').textContent).toBe('model-b'));
  });

  it('失败态渲染 lastError.message，让 standalone mock 数据能被一眼识别', async () => {
    const mockMessage = '独立运行模式（standalone mock）没有真实问答后端，这是模拟数据';
    chatState.status = 'error';
    chatState.lastError = { code: 'standalone_mock', message: mockMessage };

    renderAsk();
    await waitFor(() => expect(screen.getByTestId('kb-document-d1')).toBeTruthy());

    expect(screen.getByTestId('kb-ask-error')).toBeTruthy();
    // t() 的 mock 会让 defaultValue（即 lastError.message）原样返回。
    expect(screen.getByTestId('kb-ask-error').textContent).toContain(mockMessage);
    expect(screen.getByTestId('kb-ask-retry')).toBeTruthy();
  });
});
