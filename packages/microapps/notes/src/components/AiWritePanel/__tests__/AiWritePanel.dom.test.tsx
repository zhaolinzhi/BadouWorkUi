/**
 * 「AI 帮写」面板 —— 会话形态。
 *
 * 锁五件事：
 *   1. 头部 + 三个能力 tab（可点，点了把指令填进输入框）；
 *   2. 消息列表用共享层的 `AiMessageList` 渲染（空态有引导文案）；
 *   3. 输入框用共享层的 `AiSendBox`（工具条里是模型选择器）；
 *   4. 有引用选区时显示 chip，点 chip 的 × 移除引用；
 *   5. 「收起」回调 onClose。
 *
 * 另锁发送/消费/提示条的行为路径：
 *   - 发送后输入框清空、引用被消费（onQuoteConsumed）；
 *   - 移除引用后发送不带选区；
 *   - 「新会话」清掉输入框与引用；
 *   - 同一能力 tab 连点不叠加指令；
 *   - error / aborted / 助手缺失三种提示条、生成中的停止键；
 *   - 结果操作只出现在生成完的 AI 回复上，「重新生成」只在最后一条。
 *
 * i18n mock 返回 **key**（不是 defaultValue）—— 断言锁的是「用了哪个词条」。
 */
import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty' as const, init: () => {} },
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (k: string) => k,
  }),
}));

const chatState = {
  status: 'idle' as 'idle' | 'streaming' | 'done' | 'aborted' | 'error',
  messages: [] as Array<{
    role: 'user' | 'assistant';
    content: string;
    thinking?: string;
    /** 工具执行状态 —— 模型调工具时既没正文也没思考。 */
    toolStatus?: 'running' | 'error' | 'canceled';
  }>,
  turnSelections: [] as Array<{ text: string; range: Range | null } | null>,
  lastError: null as { code: string; message: string; detail?: string } | null,
  /** 会话是否已存在 —— 模型在建会话那一刻就定下了，存在后换不掉。 */
  hasConversation: false,
  /** 有没有可重发的最后一问 —— 没有就不显示「重新生成」。 */
  canRegenerate: true,
};

const send = vi.fn();
const regenerate = vi.fn();
const reset = vi.fn();

vi.mock('../../../hooks/useNotesAiConversation', () => ({
  useNotesAiConversation: () => ({
    ...chatState,
    send,
    regenerate,
    reset,
    abort: vi.fn(),
    restoring: false,
  }),
}));

const assistantState = {
  error: null as string | null,
  /** 助手列表还在加载 —— 这段时间不能发问（建会话要带 assistant id）。 */
  loading: false,
};

vi.mock('../../../hooks/useNotesAiAssistant', () => ({
  useNotesAiAssistant: () => ({
    assistantId: 'aionrs-0',
    defaultModelName: 'model-a',
    loading: assistantState.loading,
    error: assistantState.error,
    reload: vi.fn(),
  }),
}));

const modelState = {
  groups: [
    {
      key: 'p-1',
      title: '厂商一',
      models: [{ id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' }],
    },
  ],
  options: [{ id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' }],
  loading: false,
  error: null as string | null,
};

vi.mock('../../../hooks/useNotesAiModelOptions', () => ({
  useNotesAiModelOptions: () => ({
    groups: modelState.groups,
    options: modelState.options,
    loading: modelState.loading,
    error: modelState.error,
    reload: vi.fn(),
  }),
}));

import AiWritePanel from '../index';
import styles from '../AiWriteTurn.module.css';

const renderPanel = (props: Partial<React.ComponentProps<typeof AiWritePanel>> = {}) => {
  const onQuoteConsumed = props.onQuoteConsumed ?? vi.fn();
  const view = render(
    <AiWritePanel
      noteId='note-1'
      locale='zh-CN'
      onClose={vi.fn()}
      editorRef={{ current: null }}
      selection={null}
      onQuoteConsumed={onQuoteConsumed}
      {...props}
    />
  );
  return { onQuoteConsumed, ...view };
};

const typeQuestion = (text: string) => {
  fireEvent.change(screen.getByTestId('ai-send-box-input'), { target: { value: text } });
};

/**
 * 把引用块的「几何」stub 成指定值。
 *
 * jsdom 没有布局 —— `scrollHeight` / `clientHeight` 恒为 0，量不出「装不装得下
 * 三行」。这里只对引用原文那个元素（`notes-ai-quote-text`）改这两个属性，其余元素
 * 不受影响。
 *
 * @param geometry 内容高度（scrollHeight）与三行高度（clientHeight）
 * @returns 还原函数
 */
const isQuoteText = (target: unknown): boolean =>
  target instanceof Element && target.getAttribute('data-testid') === 'notes-ai-quote-text';

const stubQuoteGeometry = (geometry: { scrollHeight: number; clientHeight: number }): (() => void) => {
  const proto = Element.prototype as unknown as Record<string, PropertyDescriptor | undefined>;
  const originalScroll = Object.getOwnPropertyDescriptor(proto, 'scrollHeight');
  const originalClient = Object.getOwnPropertyDescriptor(proto, 'clientHeight');
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      return isQuoteText(this) ? geometry.scrollHeight : ((originalScroll?.get?.call(this) as number) ?? 0);
    },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) {
      return isQuoteText(this) ? geometry.clientHeight : ((originalClient?.get?.call(this) as number) ?? 0);
    },
  });
  return () => {
    if (originalScroll) Object.defineProperty(Element.prototype, 'scrollHeight', originalScroll);
    else delete (Element.prototype as unknown as Record<string, unknown>).scrollHeight;
    if (originalClient) Object.defineProperty(Element.prototype, 'clientHeight', originalClient);
    else delete (Element.prototype as unknown as Record<string, unknown>).clientHeight;
  };
};

describe('AI 帮写面板', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 会话状态是共享的可变对象 —— 每个用例都从空会话开始。
    chatState.status = 'idle';
    chatState.messages = [];
    chatState.turnSelections = [];
    chatState.lastError = null;
    chatState.canRegenerate = true;
    assistantState.error = null;
    assistantState.loading = false;
    modelState.groups = [
      {
        key: 'p-1',
        title: '厂商一',
        models: [{ id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' }],
      },
    ];
    modelState.options = [{ id: 'p-1::model-a', providerId: 'p-1', providerName: '厂商一', modelName: 'model-a' }];
    modelState.loading = false;
    modelState.error = null;
  });

  it('渲染头部与三个能力 tab', () => {
    renderPanel();

    expect(screen.getByRole('heading', { name: 'settings.notesAiWrite' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabPolish' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabSummarize' })).toBeTruthy();
  });

  it('能力 tab 可点 —— 点「扩写」把指令填进输入框', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' }));

    const input = screen.getByTestId('ai-send-box-input') as HTMLTextAreaElement;
    expect(input.value).toContain('settings.notesAiWriteExpandPrompt');
  });

  it('同一能力 tab 连点两次，指令整段替换而不是叠加', () => {
    renderPanel();

    const tab = screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' });
    fireEvent.click(tab);
    fireEvent.click(tab);

    const input = screen.getByTestId('ai-send-box-input') as HTMLTextAreaElement;
    expect(input.value).toBe('settings.notesAiWriteExpandPrompt');
  });

  it('点了能力 tab 后补了自己的要求，再点同一 tab，补充内容不被清掉（走追加）', () => {
    renderPanel();

    const tab = screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' });
    fireEvent.click(tab);
    // 用户在指令后面补了自己的要求。
    typeQuestion('settings.notesAiWriteExpandPrompt\n再加点例子');
    fireEvent.click(tab);

    const input = screen.getByTestId('ai-send-box-input') as HTMLTextAreaElement;
    expect(input.value).toBe('settings.notesAiWriteExpandPrompt\n再加点例子\nsettings.notesAiWriteExpandPrompt');
  });

  it('切换到别的能力 tab 时，输入框里是裸指令就整段替换', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' }));
    fireEvent.click(screen.getByRole('tab', { name: 'settings.notesAiWriteTabSummarize' }));

    const input = screen.getByTestId('ai-send-box-input') as HTMLTextAreaElement;
    expect(input.value).toBe('settings.notesAiWriteSummarizePrompt');
  });

  it('空态显示引导文案', () => {
    renderPanel();

    expect(screen.getByText('settings.notesAiWriteEmptyTitle')).toBeTruthy();
    expect(screen.getByText('settings.notesAiWriteEmptyDescription')).toBeTruthy();
  });

  it('有选区时显示引用 chip，点 × 移除引用', () => {
    renderPanel({ selection: { text: '被选中的原文', range: null } });

    expect(screen.getByTestId('notes-ai-write-quote')).toBeTruthy();
    // chip 要标出「这是什么」—— 不然用户只看到一个框。
    expect(screen.getByText('settings.notesAiWriteQuotedLabel')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-write-quote').textContent).toContain('被选中的原文');
    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWriteQuoteRemove' }));
    expect(screen.queryByTestId('notes-ai-write-quote')).toBeNull();
  });

  it('选区文本为空白时不显示引用 chip', () => {
    renderPanel({ selection: { text: '   ', range: null } });

    expect(screen.queryByTestId('notes-ai-write-quote')).toBeNull();
  });

  it('选区全是换行时不显示引用 chip —— 不给用户一个空框', () => {
    // 选区横跨表格或大段空行时，原始文本里一堆换行；压掉后没有可见内容。
    renderPanel({ selection: { text: '\n\n\n\n  \n', range: null } });

    expect(screen.queryByTestId('notes-ai-write-quote')).toBeNull();
  });

  it('引用 chip 里的文本压掉了冗余空行', () => {
    renderPanel({ selection: { text: '指标\n\n\n\n目标', range: null } });

    expect(screen.getByTestId('notes-ai-write-quote').textContent).toContain('指标\n\n目标');
  });

  it('发问时把选区一起交给会话 hook', async () => {
    renderPanel({ selection: { text: '被选中的原文', range: null } });

    typeQuestion('润色一下');
    fireEvent.click(screen.getByTestId('ai-send-box-send'));

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('润色一下', expect.objectContaining({ text: '被选中的原文' }));
    });
  });

  it('发送后输入框清空，引用被消费', async () => {
    const { onQuoteConsumed } = renderPanel({ selection: { text: '被选中的原文', range: null } });

    typeQuestion('润色一下');
    fireEvent.click(screen.getByTestId('ai-send-box-send'));

    await waitFor(() => {
      expect(send).toHaveBeenCalled();
    });
    const input = screen.getByTestId('ai-send-box-input') as HTMLTextAreaElement;
    expect(input.value).toBe('');
    expect(onQuoteConsumed).toHaveBeenCalledTimes(1);
  });

  it('移除引用后发送，会话 hook 收到 null 而不是选区', async () => {
    renderPanel({ selection: { text: '被选中的原文', range: null } });

    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWriteQuoteRemove' }));
    typeQuestion('就按你自己的想法说');
    fireEvent.click(screen.getByTestId('ai-send-box-send'));

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('就按你自己的想法说', null);
    });
  });

  /**
   * 选中的内容被删掉之后，引用必须跟着消失。
   *
   * 复现路径（用户报告）：选中笔记里的文字 → 删除 → 打开「AI 帮写」→
   * 引用框还在显示**已经被删掉**的那段文字 → 点「替换选中内容」→
   * 替换掉的是残留的别的文字，插入位置也不对。
   *
   * 判据是 isSelectionSnapshotAlive：Range 是快照，删掉之后它**仍然连着文档**
   * （Vditor 只改节点的 data、不换节点），所以「是否脱离文档」判不出来 ——
   * 要靠内容比对。
   */
  it('选中的内容被删掉后，引用 chip 消失 —— 不给用户一个「看着还在」的引用', () => {
    const node = document.createElement('p');
    node.textContent = '被选中的原文';
    document.body.appendChild(node);
    const range = document.createRange();
    range.setStart(node.firstChild as Text, 0);
    range.setEnd(node.firstChild as Text, 6);

    const { unmount } = renderPanel({ selection: { text: '被选中的原文', range } });
    expect(screen.getByTestId('notes-ai-write-quote')).toBeTruthy();

    // 删掉这 6 个字 —— 节点还在，内容已经变了。
    node.firstChild!.textContent = '';
    unmount();

    const rerendered = renderPanel({ selection: { text: '被选中的原文', range } });
    expect(rerendered.queryByTestId('notes-ai-write-quote')).toBeNull();
  });

  it('选中的内容被删掉后，「替换选中内容」按钮禁用 —— 不去替换残留的别的文字', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    const node = document.createElement('p');
    node.textContent = '被选中的原文';
    document.body.appendChild(node);
    const range = document.createRange();
    range.setStart(node.firstChild as Text, 0);
    range.setEnd(node.firstChild as Text, 6);
    chatState.turnSelections = [{ text: '被选中的原文', range }];

    // 先看一眼：内容还在时按钮是可用的。
    const first = renderPanel();
    const button = screen.getByRole('button', { name: 'settings.notesAiWriteReplace' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    first.unmount();

    // 用户把那 6 个字删掉了 —— 节点还在，内容已经变了。
    node.firstChild!.textContent = '';

    renderPanel();
    const disabledButton = screen.getByRole('button', { name: 'settings.notesAiWriteReplace' }) as HTMLButtonElement;
    expect(disabledButton.disabled).toBe(true);
  });

  it('「收起」按钮回调 onClose', () => {
    const onClose = vi.fn();
    renderPanel({ onClose });

    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWriteCollapse' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('有消息时出现「新会话」按钮，点它清掉当前会话、输入框与引用', () => {
    chatState.messages = [{ role: 'user', content: '之前问的' }];
    const { onQuoteConsumed } = renderPanel({ selection: { text: '被选中的原文', range: null } });
    typeQuestion('还没发出去的话');

    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWriteNewSession' }));

    expect(reset).toHaveBeenCalledTimes(1);
    expect(onQuoteConsumed).toHaveBeenCalledTimes(1);
    const input = screen.getByTestId('ai-send-box-input') as HTMLTextAreaElement;
    expect(input.value).toBe('');
    expect(screen.queryByTestId('notes-ai-write-quote')).toBeNull();
  });

  it('没有消息时不出现「新会话」按钮', () => {
    chatState.messages = [];
    renderPanel();

    expect(screen.queryByRole('button', { name: 'settings.notesAiWriteNewSession' })).toBeNull();
  });

  it('生成失败时显示错误提示条', () => {
    chatState.status = 'error';
    chatState.lastError = { code: 'http', message: '500 Internal Server Error' };
    renderPanel();

    expect(screen.getByTestId('notes-ai-write-error')).toBeTruthy();
    // i18n mock 返回 key —— 锁的是「用了哪个词条」。
    expect(screen.getByText('settings.notesAiWriteFailed')).toBeTruthy();
    expect(screen.getByText('500 Internal Server Error')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-write-retry')).toBeTruthy();
  });

  it('生成被中断时显示「已停止生成」提示条', () => {
    chatState.status = 'aborted';
    renderPanel();

    expect(screen.getByTestId('notes-ai-write-stopped')).toBeTruthy();
  });

  it('助手缺失时显示提示条并禁用发送', () => {
    assistantState.error = 'no assistant';
    renderPanel();

    expect(screen.getByTestId('notes-ai-write-assistant-error')).toBeTruthy();
    const sendButton = screen.getByTestId('ai-send-box-send') as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);
  });

  it('流式生成中显示停止键而不是发送键', () => {
    chatState.status = 'streaming';
    renderPanel();

    expect(screen.getByTestId('ai-send-box-stop')).toBeTruthy();
    expect(screen.queryByTestId('ai-send-box-send')).toBeNull();
  });

  it('流式生成中最后一条 AI 回复已有正文时，结果操作隐藏（生成完才出现）', () => {
    chatState.status = 'streaming';
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '正在流式输出的回答' },
    ];
    renderPanel();

    expect(screen.queryByTestId('notes-ai-actions')).toBeNull();
    expect(screen.getByTestId('ai-send-box-stop')).toBeTruthy();
  });

  it('助手还在加载时不能发问 —— 建会话要带 assistant id', () => {
    assistantState.loading = true;
    renderPanel();
    // 先输入内容 —— 否则发送键本来就会因为「问题为空」而禁用，测不到助手加载这道关。
    typeQuestion('你好');

    const sendButton = screen.getByTestId('ai-send-box-send') as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);
  });

  it('助手加载完成后可以发问（对照组）', () => {
    renderPanel();
    typeQuestion('你好');

    const sendButton = screen.getByTestId('ai-send-box-send') as HTMLButtonElement;
    expect(sendButton.disabled).toBe(false);
  });

  it('用户这一轮引用了哪一段 —— 显示在气泡下方的引用块里', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    chatState.turnSelections = [{ text: '让资料沉淀与内容创作形成闭环', range: null }];
    renderPanel();

    const quote = screen.getByTestId('notes-ai-quote');
    expect(quote).toBeTruthy();
    expect(screen.getByTestId('notes-ai-quote-text').textContent).toBe('让资料沉淀与内容创作形成闭环');
    // 标签也在（设计稿的「已引用所选文字」）。
    expect(screen.getByText('settings.notesAiWriteQuotedLabel')).toBeTruthy();
  });

  it('没有引用的轮次不显示引用块', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    chatState.turnSelections = [null];
    renderPanel();

    expect(screen.queryByTestId('notes-ai-quote')).toBeNull();
  });

  it('长引用折叠显示，可以展开', () => {
    /*
     * jsdom 没有布局 —— 引用块「装不装得下三行」量不出来。
     * 这里把几何量 stub 成「内容 200px、三行 60px」，模拟真的溢出。
     */
    const restore = stubQuoteGeometry({ scrollHeight: 200, clientHeight: 60 });
    try {
      const longQuote = '长'.repeat(80);
      chatState.messages = [
        { role: 'user', content: '帮我润色' },
        { role: 'assistant', content: '润色好的内容' },
      ];
      chatState.turnSelections = [{ text: longQuote, range: null }];
      renderPanel();

      const toggle = screen.getByTestId('notes-ai-quote-toggle');
      expect(toggle.textContent).toBe('settings.notesAiWriteQuotedExpand');
      // 折叠态是叠加：基础排版（quoteText）与 clamp 同时在 —— 不是二选一。
      const classes = screen.getByTestId('notes-ai-quote-text').className.split(' ');
      expect(classes).toContain(styles.quoteText);
      expect(classes).toContain(styles.quoteTextClamped);

      fireEvent.click(toggle);
      expect(screen.getByTestId('notes-ai-quote-toggle').textContent).toBe('settings.notesAiWriteQuotedCollapse');
      const expanded = screen.getByTestId('notes-ai-quote-text').className.split(' ');
      expect(expanded).not.toContain(styles.quoteTextClamped);
      expect(expanded).toContain(styles.quoteText);
    } finally {
      restore();
    }
  });

  it('引用没溢出三行时不显示「展开」按钮', () => {
    /*
     * 文字**够长**（按字符数启发式会判「长」），但量出来装得下三行 ——
     * 这时不该给一个点了没反应的「展开」。
     */
    const restore = stubQuoteGeometry({ scrollHeight: 40, clientHeight: 60 });
    try {
      chatState.messages = [
        { role: 'user', content: '帮我润色' },
        { role: 'assistant', content: '润色好的内容' },
      ];
      chatState.turnSelections = [{ text: '长'.repeat(80), range: null }];
      renderPanel();

      expect(screen.getByTestId('notes-ai-quote-text')).toBeTruthy();
      expect(screen.queryByTestId('notes-ai-quote-toggle')).toBeNull();
    } finally {
      restore();
    }
  });

  it('引用块只出现在用户轮次 —— AI 回复轮次里没有', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    chatState.turnSelections = [{ text: '被选中的原文', range: null }];
    renderPanel();

    // 整条消息流只有一个引用块。
    expect(screen.getAllByTestId('notes-ai-quote')).toHaveLength(1);
    // AI 回复那一轮里没有。
    const aiTurn = screen.getByTestId('notes-ai-turn-1');
    expect(aiTurn.querySelector('[data-testid="notes-ai-quote"]')).toBeNull();
  });

  it('「插入下方」永远可用 —— 没有 Range 时退到光标处', async () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    // 历史轮次拿不回 Range（后端不存）—— 不是「没有可插入的位置」，
    // 光标处就是位置。
    chatState.turnSelections = [{ text: '被选中的原文', range: null }];
    renderPanel();

    const insertButton = screen.getByTestId('notes-ai-action-insert') as HTMLButtonElement;
    expect(insertButton.disabled).toBe(false);

    fireEvent.mouseOver(insertButton);
    expect(await screen.findByText('settings.notesAiWriteInsert')).toBeTruthy();
  });

  it('有 Range 时「插入下方」可用', async () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    chatState.turnSelections = [{ text: '被选中的原文', range: document.createRange() }];
    renderPanel();

    const insertButton = screen.getByTestId('notes-ai-action-insert') as HTMLButtonElement;
    expect(insertButton.disabled).toBe(false);

    fireEvent.mouseOver(insertButton);
    expect(await screen.findByText('settings.notesAiWriteInsert')).toBeTruthy();
  });

  it('模型网关出错时说清楚是网关的问题，并展示后端给的 detail', () => {
    // 后端那句 message 是笼统英文，detail 里才有「哪个模型、什么原因」。
    chatState.messages = [{ role: 'user', content: '帮我写报告' }];
    chatState.status = 'error';
    chatState.lastError = {
      code: 'USER_LLM_PROVIDER_GATEWAY_ERROR',
      message: 'The model provider returned a server error',
      detail: 'API error 503: model_not_found — No available channel for model qwen3.8-flash-next',
    };
    renderPanel();

    const error = screen.getByTestId('notes-ai-write-error');
    expect(error.textContent).toContain('settings.notesAiWriteProviderError');
    expect(error.textContent).toContain('model_not_found');
    expect(error.textContent).not.toContain('The model provider returned a server error');
  });

  it('一轮空转（只有思考没正文）要说清楚，并给重试入口', () => {
    // 用户看着「思考完成」分不清是还在想还是没戏了，只能把问题再发一遍。
    chatState.messages = [
      { role: 'user', content: '帮我写一篇报告' },
      { role: 'assistant', content: '', thinking: '让我先看看目录' },
    ];
    chatState.status = 'done';
    renderPanel();

    expect(screen.getByTestId('notes-ai-empty-answer')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-empty-retry')).toBeTruthy();
  });

  it('工具执行中显示提示 —— 否则界面上只剩计时器，像卡死', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '', thinking: '让我先看看目录', toolStatus: 'running' },
    ];
    chatState.status = 'streaming';
    renderPanel();

    expect(screen.getByTestId('notes-ai-tool-active')).toBeTruthy();
    expect(screen.queryByTestId('notes-ai-tool-failed')).toBeNull();
  });

  it('工具失败时明确说失败，不让人干等', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '', toolStatus: 'error' },
    ];
    chatState.status = 'streaming';
    renderPanel();

    expect(screen.getByTestId('notes-ai-tool-failed')).toBeTruthy();
    expect(screen.queryByTestId('notes-ai-tool-active')).toBeNull();
  });

  it('思考块可折叠 —— 点标题切换展开/收起', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容', thinking: '先看看这段文字讲了什么' },
    ];
    renderPanel();

    const toggle = screen.getByTestId('notes-ai-thinking-toggle');
    const body = screen.getByTestId('notes-ai-thinking-body');
    // 思考已结束 → 默认收起。
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.getAttribute('data-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(body.getAttribute('data-expanded')).toBe('true');
  });

  it('思考标题带折叠箭头 —— 否则用户不知道那行字能点', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容', thinking: '先看看这段文字讲了什么' },
    ];
    renderPanel();

    // 箭头是共享层的 `AppIcon`（`right` 图标）—— class 落在它的包裹 span 上。
    const toggle = screen.getByTestId('notes-ai-thinking-toggle');
    const caret = toggle.querySelector('[class*="thinkingCaret"]');
    expect(caret).toBeTruthy();
    // 折叠时朝右；展开后多一个旋转的 class。
    expect(caret?.getAttribute('class')).not.toContain('thinkingCaretExpanded');

    fireEvent.click(toggle);
    const expandedCaret = screen
      .getByTestId('notes-ai-thinking-toggle')
      .querySelector('[class*="thinkingCaretExpanded"]');
    expect(expandedCaret).toBeTruthy();
  });

  it('没有可重发的问题时不显示「重新生成」', () => {
    chatState.canRegenerate = false;
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    renderPanel();

    expect(screen.queryByTestId('notes-ai-action-regenerate')).toBeNull();
    // 其余三个操作照旧。
    expect(screen.getByTestId('notes-ai-action-copy')).toBeTruthy();
  });

  it('结果操作是无障碍名称齐全的图标按钮', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    renderPanel();

    expect(screen.getByRole('button', { name: 'settings.notesAiWriteCopy' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteRegenerate' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteReplace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteInsert' })).toBeTruthy();
  });

  it('会话已存在时模型下拉锁住 —— title 说明原因', () => {
    chatState.hasConversation = true;
    renderPanel();

    const select = screen.getByTestId('notes-ai-model-select') as HTMLButtonElement;
    expect(select.disabled).toBe(true);
    expect(select.getAttribute('title')).toBe('settings.notesAiWriteModelLocked');
  });

  it('锁定时模型下拉根本打不开 —— 不能「看着禁用、其实还能改」', () => {
    chatState.hasConversation = true;
    renderPanel();

    // 触发按钮虽然 disabled，Arco 的 Dropdown 用的**原生**监听器照样能收到
    // 点击 —— 只禁用按钮不够，菜单会弹出来、照样能切换模型。
    fireEvent.click(screen.getByTestId('notes-ai-model-select'));
    expect(screen.queryByTestId('notes-ai-model-option-p-1::model-a')).toBeNull();
  });

  it('会话还不存在时模型可以切换', () => {
    chatState.hasConversation = false;
    renderPanel();

    const select = screen.getByTestId('notes-ai-model-select') as HTMLButtonElement;
    expect(select.disabled).toBe(false);
  });

  it('模型列表加载失败时显示专门的失败文案', () => {
    modelState.groups = [];
    modelState.options = [];
    modelState.error = 'boom';
    renderPanel();

    expect(screen.getByTestId('notes-ai-model-select-label').textContent).toBe('settings.notesAiWriteModelFailed');
  });

  it('生成完的最后一条 AI 回复带四个结果操作（含「重新生成」）', () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '**润色好了**的内容' },
    ];
    renderPanel();

    expect(screen.getByTestId('notes-ai-actions')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-action-copy')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-action-regenerate')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-action-replace')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-action-insert')).toBeTruthy();
  });

  it('不是最后一条的 AI 回复没有「重新生成」，但其余操作仍在', () => {
    chatState.messages = [
      { role: 'user', content: '第一个问题' },
      { role: 'assistant', content: '第一轮回答' },
      { role: 'user', content: '第二个问题' },
    ];
    renderPanel();

    const firstTurn = screen.getByTestId('notes-ai-turn-1');
    expect(firstTurn.querySelector('[data-testid="notes-ai-action-regenerate"]')).toBeNull();
    expect(firstTurn.querySelector('[data-testid="notes-ai-action-copy"]')).toBeTruthy();
    // 最后一条是用户消息 —— 整个会话都没有「重新生成」入口。
    expect(screen.queryByTestId('notes-ai-action-regenerate')).toBeNull();
  });

  it('结果操作按钮悬浮时弹出 Arco Tooltip，且不再带原生 title', async () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    renderPanel();

    const copyButton = screen.getByRole('button', { name: 'settings.notesAiWriteCopy' }) as HTMLButtonElement;
    // 设计稿移除原生 title —— 两套提示同时出现会重复，只用浮层。
    expect(copyButton.hasAttribute('title')).toBe(false);

    fireEvent.mouseOver(copyButton);

    // Arco Tooltip 渲染在 portal 里 —— 面板（含滚动容器）裁不到它。
    expect(await screen.findByText('settings.notesAiWriteCopy')).toBeTruthy();
    expect(document.querySelector('.arco-tooltip')).toBeTruthy();
  });

  it('没有引用选区时「替换选中内容」禁用，悬浮提示为什么不能替换', async () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    // turnSelections 为空 —— 消息没有任何引用选区。
    renderPanel();

    const replaceButton = screen.getByRole('button', { name: 'settings.notesAiWriteReplace' }) as HTMLButtonElement;
    expect(replaceButton.disabled).toBe(true);

    // 禁用按钮要能弹出提示 —— IconButton 的 __BYTE_BUTTON 标记让 Arco 给它
    // 套 span，浮层照常工作；文案必须是「没有可替换的选区」而非「替换选中内容」。
    fireEvent.mouseOver(replaceButton);
    expect(await screen.findByText('settings.notesAiWriteReplaceUnavailable')).toBeTruthy();
  });

  it('有引用选区时「替换选中内容」可用，悬浮提示恢复为操作名', async () => {
    chatState.messages = [
      { role: 'user', content: '帮我润色' },
      { role: 'assistant', content: '润色好的内容' },
    ];
    // Range 必须真的覆盖住那 6 个字 —— 判据是「range 里现在的文本 == 快照文本」。
    const node = document.createElement('p');
    node.textContent = '被选中的原文';
    document.body.appendChild(node);
    const range = document.createRange();
    range.setStart(node.firstChild as Text, 0);
    range.setEnd(node.firstChild as Text, 6);
    chatState.turnSelections = [{ text: '被选中的原文', range }];
    renderPanel();

    const replaceButton = screen.getByRole('button', { name: 'settings.notesAiWriteReplace' }) as HTMLButtonElement;
    expect(replaceButton.disabled).toBe(false);

    fireEvent.mouseOver(replaceButton);
    expect(await screen.findByText('settings.notesAiWriteReplace')).toBeTruthy();
  });

  it('「新会话」按钮悬浮时弹出 Arco Tooltip，且不再带原生 title', async () => {
    chatState.messages = [{ role: 'user', content: '之前问的' }];
    renderPanel();

    const newSessionButton = screen.getByRole('button', {
      name: 'settings.notesAiWriteNewSession',
    }) as HTMLButtonElement;
    expect(newSessionButton.hasAttribute('title')).toBe(false);

    fireEvent.mouseOver(newSessionButton);
    expect(await screen.findByText('settings.notesAiWriteNewSession')).toBeTruthy();
  });
});
