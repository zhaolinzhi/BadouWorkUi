/**
 * 「AI 帮写」的会话 hook —— 每条笔记一条 conversation。
 *
 * 锁四件事：
 *   1. 首次发问现建会话（挂上内置笔记 MCP 的快照，让面板里的模型能读到用户自己的笔记）；
 *   2. 会话名来自用户的第一句话（共享层 `buildConversationName`）；
 *   3. 有选区时把选区拼成隐藏提示发给后端，气泡里只有用户问的那句；
 *   4. 切笔记换会话，刷新后能恢复历史。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createConversation = vi.fn();
const sendMessage = vi.fn();
const stopConversation = vi.fn();
const getConversationMessages = vi.fn();
const getNotesMcpSnapshot = vi.fn();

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
    notesMcp: {
      getSessionSnapshot: { invoke: (...args: unknown[]) => getNotesMcpSnapshot(...args) },
    },
  },
}));

import { useNotesAiConversation } from '../useNotesAiConversation';
import { buildNoteHints, buildNoteSelectionHint } from '../notesAiSelection';

/** 把一帧流事件推给所有订阅者。 */
const emit = (event: Record<string, unknown>): void => {
  streamHandlers.forEach((handler) => handler(event));
};

describe('useNotesAiConversation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamHandlers.length = 0;
    sessionStorage.clear();
    createConversation.mockResolvedValue({ id: 'conv-1' });
    sendMessage.mockResolvedValue({ msg_id: 'm-1', turn_id: 't-1' });
    // stop 必须 resolve —— 传输层的 onAbort 里是 `api.stop(...).catch(...)`；
    // 若返回 undefined，`undefined.catch` 会在中止在途的一轮时抛未处理异常。
    stopConversation.mockResolvedValue({});
    getConversationMessages.mockResolvedValue({ items: [] });
    getNotesMcpSnapshot.mockResolvedValue(null);
  });

  it('首次发问现建会话 —— 挂上内置笔记 MCP 快照，会话名是用户问的那句', async () => {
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
     * `extra` 必须存在（后端缺这个键会 400）。拿不到笔记 MCP 快照时没有
     * `selected_session_mcp_servers` —— 内置 server 没注册（例如旧版本的
     * 数据目录）不该让整轮对话建不起来。
     */
    expect(params.extra).not.toHaveProperty('selected_session_mcp_servers');
  });

  it('拿到笔记 MCP 快照时 —— 把它内联进建会话的 extra', async () => {
    const snapshot = {
      id: 'mcp_1',
      name: 'badouwork-notes',
      transport: { type: 'stdio' as const, command: 'node', args: ['/app/builtin-mcp-notes.js'] },
    };
    getNotesMcpSnapshot.mockResolvedValue(snapshot);

    const { result } = renderHook(() =>
      useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0', model: { id: 'p-1', use_model: 'model-a' } })
    );

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(createConversation).toHaveBeenCalledTimes(1);
    });
    const params = createConversation.mock.calls[0][0] as { extra?: { selected_session_mcp_servers?: unknown[] } };
    expect(params.extra?.selected_session_mcp_servers).toEqual([snapshot]);
  });

  it('建会话时带上 session_mode=yolo —— 否则工具调用会卡在审批门上', async () => {
    /*
     * 默认的会话模式（空）会让**每个工具调用**都进审批门：后端发确认请求，
     * 等用户点「允许」。而这个面板既不订阅确认事件、也没有确认按钮可点，
     * 于是笔记工具永久挂起 —— 界面上就是「正在调用工具 notebook_list…」一直
     * 转圈，用户只能干等。
     *
     * `yolo` 让 aionrs 的 `auto_approve` 为真，工具直接放行。
     */
    const { result } = renderHook(() =>
      useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0', model: { id: 'p-1', use_model: 'model-a' } })
    );

    act(() => {
      void result.current.send('帮我润色这段话');
    });

    await waitFor(() => {
      expect(createConversation).toHaveBeenCalledTimes(1);
    });
    const params = createConversation.mock.calls[0][0] as { extra?: { session_mode?: string } };
    expect(params.extra?.session_mode).toBe('yolo');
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

  it('没有选区时不带选区段 —— 但仍带当前笔记上下文', async () => {
    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    act(() => {
      void result.current.send('只问一句');
    });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });
    const params = sendMessage.mock.calls[0][0] as { input: string };
    // 没有选区 → 不带选区段。
    expect(params.input).not.toContain('<note_selection>');
    // 但当前笔记上下文始终在 —— 模型得知道现在是哪一篇（笔记工具按 ID 定位它）。
    expect(params.input).toContain('<note_context>');
    expect(params.input).toContain('note-1');
    expect(params.input).toContain('只问一句');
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

  it('刷新后恢复历史 —— 两段提示（选区 + 当前笔记上下文）都剥干净', async () => {
    sessionStorage.setItem('notes-ai:note-1', 'conv-1');
    // 后端存的是**发出去的完整原文** —— 含给模型看的两段提示。
    const hints =
      buildNoteHints({ context: { id: 'note-1', title: '季度总结' }, selection: { text: '被选中的原文' } }) ?? '';
    getConversationMessages.mockResolvedValue({
      items: [
        { type: 'text', position: 'right', content: { content: `上次问的${hints}` } },
        { type: 'text', position: 'left', content: { content: '上次的回答' } },
      ],
    });

    const { result } = renderHook(() => useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0' }));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    // 两段提示都不能露到用户气泡里 —— 标签与说明文字都不行。
    const restored = result.current.messages[0].content;
    expect(restored).toBe('上次问的');
    expect(restored).not.toContain('note_context');
    expect(restored).not.toContain('note_selection');
    expect(restored).not.toContain('以下是用户当前正在编辑的笔记');
    expect(restored).not.toContain('以下是用户在笔记中选中的内容');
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

  it('模型写了笔记之后 —— 通知页面刷新当前笔记', async () => {
    const onNoteWrite = vi.fn();
    const { result } = renderHook(() =>
      useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0', onNoteWrite })
    );

    act(() => {
      void result.current.send('帮我补写这一节');
    });
    await waitFor(() => expect(sendMessage).toHaveBeenCalled());

    // 模型调了笔记写工具 —— 后端那份笔记已经变了。
    act(() => {
      emit({
        type: 'tool_call',
        conversation_id: 'conv-1',
        data: { name: 'note_update', status: 'running' },
      });
      emit({
        type: 'tool_call',
        conversation_id: 'conv-1',
        data: { name: 'note_update', status: 'completed' },
      });
    });

    expect(onNoteWrite).not.toHaveBeenCalled();

    // 这一轮结束 —— 刷新在这里发生（模型写完了才刷新）。
    act(() => {
      emit({ type: 'finish', conversation_id: 'conv-1' });
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(onNoteWrite).toHaveBeenCalledTimes(1);
  });

  it('只读笔记的工具不触发刷新 —— 没有笔记被改过', async () => {
    const onNoteWrite = vi.fn();
    const { result } = renderHook(() =>
      useNotesAiConversation({ noteId: 'note-1', assistantId: 'aionrs-0', onNoteWrite })
    );

    act(() => {
      void result.current.send('这篇笔记写了什么');
    });
    await waitFor(() => expect(sendMessage).toHaveBeenCalled());

    act(() => {
      emit({
        type: 'tool_call',
        conversation_id: 'conv-1',
        data: { name: 'note_get', status: 'running' },
      });
      emit({
        type: 'tool_call',
        conversation_id: 'conv-1',
        data: { name: 'note_get', status: 'completed' },
      });
      emit({ type: 'finish', conversation_id: 'conv-1' });
    });

    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(onNoteWrite).not.toHaveBeenCalled();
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
});
