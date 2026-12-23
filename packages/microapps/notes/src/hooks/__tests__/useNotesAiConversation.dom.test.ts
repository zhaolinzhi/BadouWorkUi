/**
 * 「AI 帮写」的会话 hook —— 每条笔记一条 conversation。
 *
 * 锁四件事：
 *   1. 首次发问现建会话（灰度开关默认关 —— 不挂 MCP 快照，帮写与改动前一致；
 *      开关开启时建会话挂笔记 MCP 的内联快照）；
 *   2. 会话名来自用户的第一句话（共享层 `buildConversationName`）；
 *   3. 有选区时把选区拼成隐藏提示发给后端，气泡里只有用户问的那句
 *      （MCP 开启时提示还带当前笔记信息与工具引导段）；
 *   4. 切笔记换会话，刷新后能恢复历史。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createConversation = vi.fn();
const sendMessage = vi.fn();
const stopConversation = vi.fn();
const getConversationMessages = vi.fn();

const streamHandlers: Array<(event: unknown) => void> = [];

vi.mock('../../__qiankun__/ipc', () => ({
  ipcBridge: {
    conversation: {
      create: { invoke: (...args: unknown[]) => createConversation(...args) },
      sendMessage: { invoke: (...args: unknown[]) => sendMessage(...args) },
      stop: { invoke: (...args: unknown[]) => stopConversation(...args) },
      responseStream: {
        on: (handler: (event: unknown) => void) => {
          streamHandlers.push(handler);
          return () => {
            const index = streamHandlers.indexOf(handler);
            if (index >= 0) streamHandlers.splice(index, 1);
          };
        },
      },
    },
    database: {
      getConversationMessages: { invoke: (...args: unknown[]) => getConversationMessages(...args) },
    },
  },
}));

import { useNotesAiConversation } from '../useNotesAiConversation';
import { buildNoteSelectionHint } from '../notesAiSelection';
import { buildNoteHintTail, type NoteContextSource } from '../notesMcp/notesMcpHint';

/** 把一帧流事件推给所有订阅者。 */
const emit = (event: Record<string, unknown>): void => {
  streamHandlers.forEach((handler) => handler(event));
};

describe('useNotesAiConversation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamHandlers.length = 0;
    sessionStorage.clear();
    // localStorage 也要清 —— 开关状态会跨用例残留（下一个用例若依赖「默认关闭」就会踩坑）。
    localStorage.clear();
    createConversation.mockResolvedValue({ id: 'conv-1' });
    sendMessage.mockResolvedValue({ msg_id: 'm-1', turn_id: 't-1' });
    // stop 必须 resolve —— 传输层的 onAbort 里是 `api.stop(...).catch(...)`；
    // 若返回 undefined，`undefined.catch` 会在中止在途的一轮时抛未处理异常。
    stopConversation.mockResolvedValue({});
    getConversationMessages.mockResolvedValue({ items: [] });
  });

  it('首次发问现建会话 —— 不挂 MCP 快照，会话名是用户问的那句', async () => {
    const { result } = renderHook(() =>
      useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0', model: { id: 'p-1', use_model: 'model-a' } })
    );

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(createConversation).toHaveBeenCalledTimes(1);
    });
    const params = createConversation.mock.calls[0][0] as Record<string, unknown>;
    expect(params.name).toBe('帮我润色这段话');
    expect(params.assistant).toEqual({ id: 'aionrs-0' });
    expect(params.model).toEqual({ id: 'p-1', use_model: 'model-a' });
    /*
     * `extra` 必须存在（后端缺这个键会 400），但不能带 MCP snapshot ——
     * 帮写是纯 LLM 对话。
     */
    expect(params.extra).toEqual({});
    expect(params.extra).not.toHaveProperty('selected_session_mcp_servers');
  });

  it('后端说会话还在跑（409）—— 换个会话自动重发这一问', async () => {
    // 后端：`409 CONFLICT`（conversation is already running）——
    // 这个会话上一轮卡住了，继续用它只会一直 409。
    sendMessage.mockRejectedValueOnce(
      Object.assign(new Error('Backend POST /api/conversations/conv-1/messages failed (409)'), {
        code: 'CONFLICT',
        status: 409,
      })
    );

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    // 自动恢复：另建一个会话，把这一问重发出去。
    await waitFor(() => {
      expect(createConversation).toHaveBeenCalledTimes(2);
    });
    expect(sendMessage).toHaveBeenCalledTimes(2);
    // 两次发的是同一句 —— 用户不用再打一遍。
    const first = sendMessage.mock.calls[0][0] as { input: string };
    const second = sendMessage.mock.calls[1][0] as { input: string };
    expect(second.input).toBe(first.input);
    // 列表里只留一条问句（失败那条被替换掉了，不是叠着）。
    await waitFor(() => {
      expect(result.current.messages.filter((m) => m.role === 'user')).toHaveLength(1);
    });
  });

  it('有选区时把选区拼成隐藏提示 —— 气泡里仍然只有用户问的那句', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('润色一下', { text: '被选中的原文' });
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const params = sendMessage.mock.calls[0][0] as { input: string };
    expect(params.input).toContain('被选中的原文');
    expect(params.input).toContain('润色一下');

    await waitFor(() => {
      expect(result.current.messages[0]).toMatchObject({ role: 'user', content: '润色一下' });
    });
  });

  it('没有选区时只发用户原文', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('只问一句');
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const params = sendMessage.mock.calls[0][0] as { input: string };
    expect(params.input).toBe('只问一句');
  });

  it('每一轮的选区按轮次记下来 —— 回填时要知道替换哪一段', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('第一轮', { text: '选区一' });
    });
    await waitFor(() => expect(result.current.turnSelections).toHaveLength(1));
    expect(result.current.turnSelections[0]).toEqual({ text: '选区一' });

    act(() => {
      void result.current.send('第二轮', null);
    });
    await waitFor(() => expect(result.current.turnSelections).toHaveLength(2));
    expect(result.current.turnSelections[1]).toBeNull();
  });

  it('切笔记换会话 —— 新笔记另建一条 conversation', async () => {
    const { result, rerender } = renderHook(
      ({ noteId }) => useNotesAiConversation({ noteId, assistantId: 'aionrs-0' }),
      {
        initialProps: { noteId: 'note-1' },
      }
    );

    act(() => {
      void result.current.send('在第一条笔记上问');
    });
    await waitFor(() => expect(createConversation).toHaveBeenCalledTimes(1));

    rerender({ noteId: 'note-2' });
    await waitFor(() => expect(result.current.turnSelections).toHaveLength(0));

    act(() => {
      void result.current.send('在第二条笔记上问');
    });
    await waitFor(() => expect(createConversation).toHaveBeenCalledTimes(2));
  });

  it('刷新后恢复历史 —— 把后端持久化的消息塞回状态机', async () => {
    sessionStorage.setItem('notes-ai:note-1', 'conv-1');
    // 历史项的形状按共享层 `readHistoryMessages`：用户消息是 `position: 'right'`，
    // AI 正文是 `type: 'text'`，正文都在 `content.content` 里（不是裸字符串）。
    getConversationMessages.mockResolvedValue({
      items: [
        { type: 'text', position: 'right', content: { content: '上次问的' } },
        { type: 'text', position: 'left', content: { content: '上次的回答' } },
      ],
    });

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    expect(result.current.messages[1]).toMatchObject({ role: 'assistant', content: '上次的回答' });
  });

  it('刷新后恢复历史 —— 剥掉内部的引用提示，并把引用的原文还原出来', async () => {
    sessionStorage.setItem('notes-ai:note-1', 'conv-1');
    // 后端存的是**发出去的完整原文** —— 含给模型看的 `<note_selection>` 提示段。
    const hint = buildNoteSelectionHint({ text: '被选中的原文' }) ?? '';
    getConversationMessages.mockResolvedValue({
      items: [
        { type: 'text', position: 'right', content: { content: `上次问的${hint}` } },
        { type: 'text', position: 'left', content: { content: '上次的回答' } },
      ],
    });

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    // 用户气泡里不能露出内部提示。
    expect(result.current.messages[0]).toMatchObject({ role: 'user', content: '上次问的' });
    // 但引用的原文要还原出来 —— 历史轮次也能显示「引用了哪一段」。
    expect(result.current.turnSelections[0]).toEqual({ text: '被选中的原文' });
  });

  it('刷新后恢复多轮历史 —— 每一轮的引用按轮次对齐', async () => {
    sessionStorage.setItem('notes-ai:note-1', 'conv-1');
    // 两轮：第一轮没引用，第二轮带了引用提示。
    const hint = buildNoteSelectionHint({ text: '第二轮引用的原文' }) ?? '';
    getConversationMessages.mockResolvedValue({
      items: [
        { type: 'text', position: 'right', content: { content: '第一轮问的' } },
        { type: 'text', position: 'left', content: { content: '第一轮的回答' } },
        { type: 'text', position: 'right', content: { content: `第二轮问的${hint}` } },
        { type: 'text', position: 'left', content: { content: '第二轮的回答' } },
      ],
    });

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(4);
    });
    // 两轮 → 两个选区位，且按轮次对齐（第一轮无引用，第二轮有）。
    expect(result.current.turnSelections).toHaveLength(2);
    expect(result.current.turnSelections[0]).toBeNull();
    expect(result.current.turnSelections[1]).toEqual({ text: '第二轮引用的原文' });
    // 用户气泡里不能露出内部提示。
    expect(result.current.messages[2]).toMatchObject({ role: 'user', content: '第二轮问的' });
  });

  it('刷新后点「重新生成」会重发最后一问 —— 恢复的历史也能重来', async () => {
    sessionStorage.setItem('notes-ai:note-1', 'conv-1');
    getConversationMessages.mockResolvedValue({
      items: [
        { type: 'text', position: 'right', content: { content: '上次问的' } },
        { type: 'text', position: 'left', content: { content: '上次的回答' } },
      ],
    });

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    // 恢复出来的历史也有「最后一问」→ 「重新生成」不是死按钮。
    expect(result.current.canRegenerate).toBe(true);

    // 不 await —— 这一轮要等后端的 finish 帧才结束（测试里不发帧）。
    act(() => {
      void result.current.regenerate();
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const params = sendMessage.mock.calls[0][0] as { input: string };
    expect(params.input).toContain('上次问的');
  });

  it('重新生成会替换最后一轮 —— 单轮会话时旧回答整条消失', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));
    await waitFor(() => {
      expect(result.current.restoring).toBe(false);
    });

    act(() => {
      void result.current.send('第一问');
    });
    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });

    // 重新生成 —— 截断到「最后一条 user 之前」，再重发那一问。
    act(() => {
      void result.current.regenerate();
    });

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    expect(result.current.messages[0]).toMatchObject({ role: 'user', content: '第一问' });
  });

  it('没有可重发的问题时不算「可以重新生成」', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.restoring).toBe(false);
    });
    expect(result.current.canRegenerate).toBe(false);
  });

  it('助手还没加载出来时不发问 —— 不建空助手的会话', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: '' }));

    await waitFor(() => {
      expect(result.current.restoring).toBe(false);
    });

    await act(async () => {
      await result.current.send('你好');
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(createConversation).not.toHaveBeenCalled();
  });

  it('流帧按 conversation 过滤 —— 只收本会话的帧，收到 finish 才算完成', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('帮我写一段');
    });
    // sendMessage 被调说明传输层已订阅流（订阅在发消息之前）—— 之后 emit 才接得住。
    await waitFor(() => expect(sendMessage).toHaveBeenCalled());

    // 别的会话的帧被过滤掉 —— 消息列表不动。
    act(() => {
      emit({ type: 'content', conversation_id: 'conv-other', data: { content: '别人的回复' } });
    });
    expect(result.current.messages[1]).toMatchObject({ role: 'assistant', content: '' });

    // 本会话的帧 —— 增量进到回答气泡。
    act(() => {
      emit({ type: 'content', conversation_id: 'conv-1', data: { content: '回复正文' } });
    });
    expect(result.current.messages[1]).toMatchObject({ role: 'assistant', content: '回复正文' });

    // finish 帧到了才算一轮结束。
    act(() => {
      emit({ type: 'finish', conversation_id: 'conv-1' });
    });
    await waitFor(() => expect(result.current.status).toBe('done'));
  });

  it('MCP 开关关闭时 —— 建会话不挂快照，提示只有选区段', async () => {
    localStorage.setItem('notes-ai-mcp', 'off');

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(createConversation).toHaveBeenCalledTimes(1);
    });
    const params = createConversation.mock.calls[0][0] as Record<string, unknown>;
    expect(params.extra).toEqual({});
    expect(params.extra).not.toHaveProperty('selected_session_mcp_servers');

    // 发出去的消息里只有选区段 —— 上下文段与工具段都不该有。
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const sent = sendMessage.mock.calls[0][0] as { input: string };
    expect(sent.input).toBe('帮我润色这段话');
    expect(sent.input).not.toContain('<note_context>');
    expect(sent.input).not.toContain('<note_mcp>');
  });

  it('MCP 开关开启时 —— 建会话挂内联快照', async () => {
    localStorage.setItem('notes-ai-mcp', 'on');

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(createConversation).toHaveBeenCalledTimes(1);
    });
    const params = createConversation.mock.calls[0][0] as Record<string, unknown>;
    expect(params.extra).toEqual({
      selected_session_mcp_servers: [
        { id: 'notes-server', name: 'notes-server', transport: { type: 'sse', url: expect.any(String) } },
      ],
    });
  });

  it('MCP 开关开启时 —— 每轮提示带上当前笔记信息', async () => {
    localStorage.setItem('notes-ai-mcp', 'on');

    const { result } = renderHook(() =>
      useNotesAiConversation({
        noteId: 'note-1',
        assistantId: 'aionrs-0',
        noteContext: { id: 'note-1', title: '季度总结', notebookName: '工作' },
      })
    );

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const sent = sendMessage.mock.calls[0][0] as { input: string };
    expect(sent.input).toContain('<note_context>');
    expect(sent.input).toContain('note-1');
    expect(sent.input).toContain('季度总结');
    expect(sent.input).toContain('<note_mcp>');
  });

  it('恢复历史时 —— 用户气泡不露出任何内部提示', async () => {
    // 后端持久化的是发出去的完整原文（含隐藏提示）。刷新恢复时必须剥干净。
    getConversationMessages.mockResolvedValue({
      items: [
        {
          type: 'text',
          position: 'right',
          content: {
            content: `帮我润色${
              buildNoteHintTail({
                selection: { text: '被选中的原文' },
                context: { id: 'note-1' },
                tools: { toolNames: ['query_note'] },
              }) ?? ''
            }`,
          },
        },
        { type: 'text', position: 'left', content: { content: '改好了' } },
      ],
    });
    sessionStorage.setItem('notes-ai:note-1', 'conv-existing');

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });

    const userMessage = result.current.messages.find((m) => m.role === 'user');
    expect(userMessage?.content).toBe('帮我润色');
  });

  it('MCP 开关关闭时 —— 提示里只有选区段，没有上下文段与工具段', async () => {
    localStorage.setItem('notes-ai-mcp', 'off');

    const { result } = renderHook(() =>
      useNotesAiConversation({
        noteId: 'note-1',
        assistantId: 'aionrs-0',
        noteContext: { id: 'note-1', title: '季度总结' },
      })
    );

    act(() => {
      void result.current.send('帮我润色这段话', { text: '被选中的原文' });
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const sent = sendMessage.mock.calls[0][0] as { input: string };
    // 有选区 → 有选区段（原文在里头）
    expect(sent.input).toContain('<note_selection>');
    expect(sent.input).toContain('被选中的原文');
    // 但**没有**上下文段与工具段 —— 开关关着时它们一律不拼
    expect(sent.input).not.toContain('<note_context>');
    expect(sent.input).not.toContain('<note_mcp>');
    expect(sent.input).not.toContain('季度总结');
  });

  it('笔记元信息变化时 —— 传输层不被重建，上一轮的取消请求仍然等落地', async () => {
    /*
     * `noteContext` 的身份会随编辑器每次保存而变（notes 数组换新 →
     * activeNote 换新身份 → noteContext 换新身份）。
     *
     * 若把它放进 transport 的 useMemo 依赖，transport 就会每次保存重建一次 ——
     * 闭包里的 `pendingCancel`（「上一轮的取消请求还没落地」）随之丢失，
     * 下一轮会在后端还没停掉上一轮时发出去 → 后端回 409 CONFLICT。
     *
     * 所以这里钉住的是**可观察的后果**：第二轮必须等上一轮的取消落地才发出去。
     */
    let resolveStop: (() => void) | undefined;
    // 开着 MCP —— 上下文段才会被拼进去（顺带验证 ref 同步的是**最新**的值）。
    localStorage.setItem('notes-ai-mcp', 'on');
    stopConversation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStop = () => resolve({});
        })
    );

    const { result, rerender } = renderHook(
      ({ noteContext }: { noteContext: NoteContextSource | null }) =>
        useNotesAiConversation({
          noteId: 'note-1',
          assistantId: 'aionrs-0',
          noteContext,
        }),
      {
        initialProps: { noteContext: { id: 'note-1', title: '旧标题' } as NoteContextSource | null },
      }
    );

    await waitFor(() => {
      expect(result.current.restoring).toBe(false);
    });

    // 第一轮 —— 不发 finish 帧，这一轮一直「在跑」。
    act(() => {
      void result.current.send('第一问');
    });
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(1);
    });

    // 点「停止」—— 取消请求发给后端，但**还没落地**。
    act(() => {
      result.current.abort();
    });
    await waitFor(() => {
      expect(stopConversation).toHaveBeenCalledTimes(1);
    });

    // 笔记内容变了 → noteContext 身份变了（编辑器保存的必然结果）。
    rerender({ noteContext: { id: 'note-1', title: '新标题' } as NoteContextSource | null });

    // 第二轮 —— 必须等上一轮的取消落地才能发出去。
    act(() => {
      void result.current.send('第二问');
    });

    // 取消还没落地 → 第二轮**不该**发出去。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // 取消落地 → 第二轮才发出去。
    await act(async () => {
      resolveStop?.();
    });
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(2);
    });
    // 第二轮带的是**最新**的笔记元信息（ref 同步生效）。
    const second = sendMessage.mock.calls[1][0] as { input: string };
    expect(second.input).toContain('新标题');
  });

  it('复用已有会话时 —— 按存下来的记录恢复 MCP 状态', async () => {
    localStorage.setItem('notes-ai-mcp', 'on');
    // 这个会话建的时候挂了 MCP —— 存下来的是带 mcp 标记的记录。
    sessionStorage.setItem('notes-ai:note-1', JSON.stringify({ id: 'conv-existing', mcp: true }));

    const { result } = renderHook(() =>
      useNotesAiConversation({
        noteId: 'note-1',
        assistantId: 'aionrs-0',
        noteContext: { id: 'note-1', title: '季度总结' },
      })
    );

    // 恢复历史期间不能发问 —— 等它跑完。
    await waitFor(() => {
      expect(result.current.restoring).toBe(false);
    });

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    // 复用了已有会话 —— 不会调 create。
    expect(createConversation).not.toHaveBeenCalled();
    // 但 MCP 状态按记录恢复了 —— 提示里带着上下文段与工具段。
    const sent = sendMessage.mock.calls[0][0] as { input: string };
    expect(sent.input).toContain('<note_context>');
    expect(sent.input).toContain('<note_mcp>');
  });

  it('旧格式的 sessionStorage（纯 id 字符串）也能恢复会话', async () => {
    sessionStorage.setItem('notes-ai:note-1', 'conv-legacy');

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.restoring).toBe(false);
    });

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    // 复用了旧会话 —— 不新建。
    expect(createConversation).not.toHaveBeenCalled();
    // 旧格式没记 MCP 状态 → 按「没挂 MCP」处理，提示里不带上下文段与工具段。
    const sent = sendMessage.mock.calls[0][0] as { input: string };
    expect(sent.input).not.toContain('<note_context>');
    expect(sent.input).not.toContain('<note_mcp>');
  });
});
