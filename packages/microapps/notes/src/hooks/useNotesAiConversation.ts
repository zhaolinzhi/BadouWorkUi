/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的会话 hook —— 与主应用 AI 会话、问知识库同一套后端。
 *
 * 流程：
 *   1. 每条笔记一条 conversation（sessionStorage 按 noteId 存），首次发问时现建；
 *      **建会话时挂上内置笔记 MCP 的快照** —— 帮写面板里的模型也要能读到用户
 *      自己的笔记（这不是检索知识库，是读用户本人的笔记）。
 *   2. 每轮发消息时把「引用选区」拼成隐藏提示附在用户消息末尾（气泡里只显示
 *      用户问的那句）。
 *   3. 从 `conversation.responseStream` 收增量，交给共享层的 `useAiReply`。
 *
 * 消息列表、停止、重新生成的状态流转全部走共享层 —— 与另外两个入口一致。
 */

import {
  AI_CONVERSATION_SESSION_MODE,
  buildConversationName,
  createConversationTransport,
  readHistoryMessages,
  useAiReply,
  type AiReplyError,
  type AiReplyMessage,
  type AiReplyStatus,
} from '@aionui/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ipcBridge, type NotesConversationStreamEvent, type NotesMcpSnapshot } from '../__qiankun__/ipc';
import { buildNoteHints, parseNoteSelectionHint, type NotesAiTurnSelection } from './notesAiSelection';
import { notesAiTurnCount } from './notesAiTurns';

/**
 * 轮次契约的公开出口 —— 实现只有一份（`notesAiTurns.ts`），这里转出去，
 * 调用方不必知道它住在哪个文件。
 */
export { notesAiTurnCount, notesAiTurnIndex } from './notesAiTurns';

/**
 * 提示契约的公开出口 —— 实现只有一份（`notesAiSelection.ts`），这里转出去，
 * 调用方不必知道它住在哪个文件。
 */
export { buildNoteHints, buildNoteSelectionHint, parseNoteSelectionHint } from './notesAiSelection';
export type { NoteContext, NotesAiTurnSelection } from './notesAiSelection';

export type UseNotesAiConversationOptions = {
  /** 笔记 id —— 每条笔记一条会话。 */
  noteId: string;
  /** aionrs 助手的 id。 */
  assistantId: string;
  /** 选中的模型。 */
  model?: { id: string; use_model: string };
  /** 语言（给助手用）。 */
  locale?: string;
  /**
   * 当前笔记的标题 —— 给模型看的上下文提示里用。
   *
   * **只有标题，没有正文**：正文由内置笔记 MCP 的 `note_get` / `note_read` 按需取。
   */
  noteTitle?: string;
  /**
   * 这一轮里模型**改过笔记**时回调 —— 页面据此重新拉取当前笔记。
   *
   * 为什么需要：模型是用内置笔记 MCP 改的后端那份笔记，而编辑器里显示的是
   * 打开笔记时拉下来的那一份。两份会分叉 —— 模型说「已更新」，用户眼前的
   * 正文却没变；更糟的是用户接着编辑保存，会把模型的修改覆盖掉。
   *
   * 只在**写**工具用过之后才回调 —— 只读不改时刷新没有意义。
   */
  onNoteWrite?: () => void;
};

export type UseNotesAiConversationResult = {
  status: AiReplyStatus;
  messages: AiReplyMessage[];
  /**
   * 每一轮引用的选区 —— 与消息列表里的轮次一一对应。
   *
   * `text` 一定有（恢复历史时从后端存的原文里剥出来）；`range` 只有会话内
   * 才有（后端不存 Range），界面据此禁用「替换选中内容」这类回填操作。
   */
  turnSelections: Array<NotesAiTurnSelection | null>;
  /** 历史恢复是否还在进行 —— 恢复期间不能发问（否则会被恢复覆盖）。 */
  restoring: boolean;
  /**
   * 会话是否**已经存在**（本地有 conversation id，或后端有历史）。
   *
   * 模型在建会话那一刻就定下了 —— 会话存在之后换模型是不生效的（发消息的
   * 接口不带模型）。界面据此锁住模型选择器。
   *
   * 判据不能用「消息列表非空」：刷新页面后历史还在拉，那段时间消息列表是空的，
   * 但会话明明已经存在 —— 用消息判据会露出一个「能改模型」的窗口，而改了也没用。
   */
  hasConversation: boolean;
  /**
   * 发问 —— 选区跟着这一轮记下来。
   *
   * 返回的 Promise 要等这一轮的 `finish` 帧到了才 resolve（传输层里是
   * `await finished`），不是「请求已发出」就回来 —— 面板别拿它当「已送达」。
   */
  send: (question: string, selection?: NotesAiTurnSelection | null) => Promise<void>;
  abort: () => void;
  /**
   * 重新生成最后一轮 —— 重发**最后一问**（沿用那一轮的选区）。
   *
   * 共享层的 `regenerate` 依赖它内部的 `lastQuestionRef`，而那个 ref 只在
   * 发送时赋值 —— 刷新后历史是恢复出来的，ref 仍是空的，点「重新生成」会是
   * 死按钮。所以这里自己记住最后一问，自己实现重发。
   */
  regenerate: () => Promise<void>;
  /** 有没有可重发的最后一问 —— 没有就别显示「重新生成」。 */
  canRegenerate: boolean;
  reset: () => void;
  lastError?: AiReplyError;
};

/** sessionStorage 里存 conversation id 的键前缀。 */
const CONVERSATION_KEY_PREFIX = 'notes-ai:';

/**
 * 会**改**笔记的 MCP 工具 —— 只有它们用过之后才需要刷新编辑器。
 *
 * `note_get` / `note_read` / `note_search` / `notebook_list` 只读不改，
 * 刷新没有意义（还会白白打断用户正在编辑的内容）。
 */
const NOTE_WRITE_TOOLS = new Set(['note_update', 'note_create', 'note_move']);

const readStoredConversationId = (noteId: string): string | null => {
  try {
    return sessionStorage.getItem(`${CONVERSATION_KEY_PREFIX}${noteId}`);
  } catch {
    return null;
  }
};

const writeStoredConversationId = (noteId: string, conversationId: string): void => {
  try {
    sessionStorage.setItem(`${CONVERSATION_KEY_PREFIX}${noteId}`, conversationId);
  } catch {
    /* sessionStorage 不可用（隐私模式等）—— 只是不能恢复，不影响问答 */
  }
};

const clearStoredConversationId = (noteId: string): void => {
  try {
    sessionStorage.removeItem(`${CONVERSATION_KEY_PREFIX}${noteId}`);
  } catch {
    /* 同上 */
  }
};

/**
 * 取内置笔记 MCP 的内联快照。
 *
 * 拿不到就当「这次没有笔记工具」—— 帮写是纯 LLM 对话，挂了笔记工具是加分项，
 * 不是前提。建会话不能因为这一次查询失败而失败。
 *
 * No snapshot means "no note tools this time" — the panel still works.
 */
const loadNotesMcpSnapshot = async (): Promise<NotesMcpSnapshot | null> => {
  try {
    return await ipcBridge.notesMcp.getSessionSnapshot.invoke();
  } catch (error) {
    console.error('[NotesAI] Failed to resolve the notes MCP snapshot:', error);
    return null;
  }
};

/**
 * 「AI 帮写」的会话 hook。
 *
 * **引用选区的形状**统一为 {@link NotesAiTurnSelection}（`{ text, range? }`）：
 * 会话内由面板传 `{ text, range }`，恢复历史时从后端存的原文里剥出 `{ text }`
 * —— 后端不存 Range，历史轮次的回填操作因此不可用（界面据此禁用）。
 */
export const useNotesAiConversation = ({
  noteId,
  assistantId,
  model,
  locale,
  noteTitle,
  onNoteWrite,
}: UseNotesAiConversationOptions): UseNotesAiConversationResult => {
  /** 当前会话 id —— 没有就现建。 */
  const conversationIdRef = useRef<string | null>(null);
  /**
   * 这一轮里模型是否**改过**笔记 —— 传输层看到写工具时置位。
   *
   * 用 ref 而不是 state：它只在传输层的回调里写、在传输层结束时读，
   * 不参与渲染。
   */
  const noteWrittenRef = useRef(false);
  /**
   * `onNoteWrite` 的最新引用 —— 传输层在 `useMemo` 里被捕获，用 ref 兜住
   * 「回调变了但传输层没重建」的情况。
   */
  const onNoteWriteRef = useRef(onNoteWrite);
  onNoteWriteRef.current = onNoteWrite;
  /** 本轮要发给模型的选区 —— 发问时写入，传输层拼提示时读。 */
  const pendingSelectionRef = useRef<NotesAiTurnSelection | null>(null);
  /** 每一轮的选区 —— 与消息列表的轮次对齐（回填编辑器时要用）。 */
  const [turnSelections, setTurnSelections] = useState<Array<NotesAiTurnSelection | null>>([]);
  const turnSelectionsRef = useRef<Array<NotesAiTurnSelection | null>>([]);
  const [restoring, setRestoring] = useState(true);
  const restoringRef = useRef(true);
  /**
   * 最后一问 —— 自己记，不依赖共享层内部的 `lastQuestionRef`（那个 ref 只在
   * 发送时赋值，恢复历史不碰它 → 刷新后「重新生成」会是死按钮）。
   */
  const lastQuestionRef = useRef<string | null>(null);
  /** 有没有可重发的最后一问 —— 面板据此决定要不要显示「重新生成」。 */
  const [canRegenerate, setCanRegenerate] = useState(false);
  /** 最新消息列表 —— 「重新生成」要按它截断。 */
  const messagesRef = useRef<AiReplyMessage[]>([]);

  const setTurnSelectionsBoth = useCallback((next: Array<NotesAiTurnSelection | null>) => {
    turnSelectionsRef.current = next;
    setTurnSelections(next);
  }, []);

  /** 会话是否已存在 —— 模型选择器据此锁定。 */
  const [hasConversation, setHasConversation] = useState(false);
  /** 恢复中标记 —— state 与 ref 双写（send/regenerate 的守卫读 ref）。 */
  const setRestoringBoth = useCallback((next: boolean) => {
    restoringRef.current = next;
    setRestoring(next);
  }, []);

  const ensureConversation = useCallback(
    async (question: string): Promise<string> => {
      if (conversationIdRef.current) return conversationIdRef.current;

      // 刷新页面后优先复用上次的会话 —— 后端持久化了消息，不用重新问一遍。
      const stored = readStoredConversationId(noteId);
      if (stored) {
        conversationIdRef.current = stored;
        setHasConversation(true);
        return stored;
      }

      /*
       * 会话名 = 用户问的那句话 —— 与主应用 AI 会话、问知识库一致
       * （共享层 `buildConversationName`）。
       */
      /*
       * 挂上内置笔记 MCP：帮写面板里的模型同样需要能读到用户自己的笔记
       * （「我之前写的那个方案呢」这类问题）。
       *
       * builtin MCP 行不会走后端按库解析的那条路，只能在建会话时内联快照 ——
       * 快照由 shell 侧解析好（脚本绝对路径是机器相关的），这里只负责带上它。
       *
       * Attach the built-in notes MCP: the model in this panel needs the user's
       * own notes too. A builtin MCP row never reaches the agent through the
       * repo-backed resolver, so it can only be attached by inlining a session
       * snapshot at creation time — the shell resolves the row (its script
       * path is machine-specific) and hands the finished snapshot over.
       */
      const notesSnapshot = await loadNotesMcpSnapshot();
      const created = await ipcBridge.conversation.create.invoke({
        name: buildConversationName(question),
        ...(model ? { model } : {}),
        assistant: { id: assistantId, ...(locale ? { locale } : {}) },
        /*
         * `extra` 必带（可以为空）—— 后端要求建会话请求体里有这个键，
         * 缺了会 400（"Invalid JSON request body"）。
         *
         * `session_mode: 'yolo'` —— 帮写只有内置笔记 MCP 那几个工具，
         * 但默认的会话模式会让**每个工具调用**都进审批门等用户点确认，
         * 而这个面板既不订阅确认事件、也没有确认按钮可点 → 工具调用永久
         * 挂起（界面上就是「正在调用工具 X…」一直转圈）。理由见共享层
         * `AI_CONVERSATION_SESSION_MODE` 的注释。
         */
        extra: {
          ...(notesSnapshot ? { selected_session_mcp_servers: [notesSnapshot] } : {}),
          session_mode: AI_CONVERSATION_SESSION_MODE,
        },
      });
      if (!created?.id) {
        throw { code: 'create_failed', message: 'failed to create conversation' };
      }
      conversationIdRef.current = created.id;
      writeStoredConversationId(noteId, created.id);
      setHasConversation(true);
      return created.id;
    },
    [assistantId, locale, model, noteId]
  );

  const transport = useMemo(() => {
    const api = {
      sendMessage: (params: { conversation_id: string; input: string }) =>
        ipcBridge.conversation.sendMessage.invoke(params),
      stop: (params: { conversation_id: string; turn_id?: string }) => ipcBridge.conversation.stop.invoke(params),
      history: async (params: { conversation_id: string; limit?: number }) =>
        ipcBridge.database.getConversationMessages.invoke(params),
      onStream: (handler: (event: NotesConversationStreamEvent) => void) =>
        ipcBridge.conversation.responseStream.on(handler),
    };

    const base = createConversationTransport({
      api,
      getConversationId: ensureConversation,
      /*
       * 隐藏提示 —— 当前笔记上下文 + 选区。
       *
       * 上下文段告诉模型「当前是哪一篇」（笔记工具按 ID 定位它），选区段告诉它
       * 「要处理哪一段」。两段都剥得掉 —— 恢复历史时用户气泡只显示他自己问的话。
       */
      buildInputSuffix: () =>
        buildNoteHints({
          selection: pendingSelectionRef.current,
          context: { id: noteId, title: noteTitle },
        }),
    });

    /*
     * 包一层：记下这一轮模型有没有**改过**笔记，一轮结束时通知页面刷新。
     *
     * 刷新的时机是「这一轮跑完」而不是「工具调用完成」—— 工具返回时模型
     * 可能还要接着调别的工具，提前刷新会拿到半成品。
     */
    return {
      ...base,
      run: async (params) => {
        noteWrittenRef.current = false;
        try {
          await base.run({
            ...params,
            onDelta: (delta) => {
              if (delta.kind === 'tool' && delta.name && NOTE_WRITE_TOOLS.has(delta.name)) {
                noteWrittenRef.current = true;
              }
              params.onDelta(delta);
            },
          });
        } finally {
          // 中止也要通知 —— 模型可能已经写完了，用户该看到。
          if (noteWrittenRef.current) {
            onNoteWriteRef.current?.();
          }
        }
      },
    };
  }, [ensureConversation, noteId, noteTitle]);

  const session = useAiReply({ transport });

  /*
   * `useAiReply` 每次渲染都返回一个新对象 —— 拿 `session` 当依赖会让下面这些
   * effect 每次渲染都重跑（无限拉历史的死循环）。取其中稳定的回调引用。
   */
  const replaceMessages = session.replaceMessages;
  const sessionReset = session.reset;
  const sessionSend = session.send;
  /** 上一轮的错误 —— 409 恢复与「重试时要不要换会话」都看它。 */
  const lastError = session.error;

  /**
   * 最新消息列表 —— 「重新生成」要按它算截断点。
   *
   * 在 **effect** 里同步（不在 render 期间写 ref）：render 期间写 ref 是副作用，
   * 严格模式下会被挑出来。代价是比渲染晚一帧 —— 但「重新生成」是用户点击
   * 触发的，那时消息列表早已稳定（按钮出现在回答之后），不存在读到过期
   * 列表的窗口。
   */
  useEffect(() => {
    messagesRef.current = session.messages;
  }, [session.messages]);

  /**
   * 换笔记 —— 换会话、清轮次、并作废旧笔记的会话状态。
   *
   * 光清 `conversationIdRef` 不够：共享层 `useAiReply` 还攥着旧笔记的
   * `messages` / `lastQuestionRef` / 在途的一轮。这里调 `sessionReset()`
   * （中止在途轮、作废过期帧、清 `lastQuestionRef`、清消息列表）——
   * 否则新笔记点「重新生成」会把旧笔记的问题发进新会话。挂载时多跑一次
   * reset 无副作用。
   */
  useEffect(() => {
    conversationIdRef.current = null;
    pendingSelectionRef.current = null;
    lastQuestionRef.current = null;
    setCanRegenerate(false);
    setTurnSelectionsBoth([]);
    // 这条笔记有没有现成的会话 —— 决定了模型能不能换。
    setHasConversation(Boolean(readStoredConversationId(noteId)));
    sessionReset();
  }, [noteId, sessionReset, setTurnSelectionsBoth]);

  /**
   * 放弃当前会话 —— 下次发问时另建一个。
   *
   * 只清「后端那个会话」，**不动界面上的消息**（历史留在面板里，用户还能看）。
   * 用在：后端说这个会话还在跑（409 CONFLICT）—— 那个会话多半卡死了，
   * 继续用它只会一直 409。
   */
  const forgetConversation = useCallback(() => {
    clearStoredConversationId(noteId);
    conversationIdRef.current = null;
  }, [noteId]);

  /**
   * 恢复后端持久化的历史 —— 刷新页面后不用重新问一遍。
   *
   * 只在**已有** conversation id 时拉（新建的会话本来就没有历史）。
   * 恢复期间不能发问：恢复会整体替换消息列表，在途的一轮会被冲掉。
   */
  useEffect(() => {
    let cancelled = false;
    setRestoringBoth(true);
    const restore = async (): Promise<void> => {
      const stored = readStoredConversationId(noteId);
      if (!stored) {
        if (!cancelled) setRestoringBoth(false);
        return;
      }
      try {
        const page = await ipcBridge.database.getConversationMessages.invoke({
          conversation_id: stored,
          limit: 100,
        });
        if (cancelled) return;
        const messages = readHistoryMessages(page);
        if (messages.length > 0) {
          /*
           * 后端持久化的是**发出去的完整原文** —— 里面夹着给模型看的隐藏提示
           * （`<note_selection>…</note_selection>`）。直接显示会把内部提示露到
           * 界面上，所以这里剥掉它；同时那段提示里正好带着这一轮引用的原文，
           * 剥出来就得到「这一轮引用了哪一段」（刷新后也能显示）。
           *
           * 注意：**重新生成**重发的是剥掉提示后的问题，引用原文由传输层重新
           * 拼上（见下面的 `pendingSelectionRef`）—— 模型看到的上下文与原来一致。
           */
          const restoredSelections: Array<NotesAiTurnSelection | null> = [];
          const restored: AiReplyMessage[] = [];
          for (const message of messages) {
            if (message.role !== 'user') {
              restored.push(message);
              continue;
            }
            const { question, selection } = parseNoteSelectionHint(message.content);
            restoredSelections.push(selection ? { text: selection } : null);
            restored.push({ ...message, content: question });
          }
          replaceMessages(restored);
          /*
           * 每一轮补一个选区位 —— 轮次数 = user 消息数（`notesAiTurnCount` ——
           * 与适配层同一份实现，见上面的契约说明）。后端可能只持久化了半截轮，
           * 所以按 user 消息数补位，而不是按消息总数。
           */
          setTurnSelectionsBoth(
            Array.from({ length: notesAiTurnCount(restored) }, (_, index) => restoredSelections[index] ?? null)
          );
          /*
           * 记住最后一问 —— 共享层的 `lastQuestionRef` 只在发送时赋值，恢复历史
           * 不碰它。没有这一步，刷新后点「重新生成」是死按钮。
           *
           * 存的是**剥掉提示后的问题** —— 引用原文在「重新生成」时由传输层重新
           * 拼上去（那一轮的选区位里有它）。
           */
          const lastUser = restored.toReversed().find((m) => m.role === 'user');
          lastQuestionRef.current = lastUser?.content ?? null;
          setCanRegenerate(Boolean(lastQuestionRef.current));
        }
      } catch (err) {
        // 拉不到历史不算错 —— 用户照样能接着问。
        console.error('[useNotesAiConversation] failed to restore history:', err);
      } finally {
        if (!cancelled) setRestoringBoth(false);
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [noteId, replaceMessages, setTurnSelectionsBoth, setRestoringBoth]);

  /**
   * 发问 —— 选区跟着这一轮记下来。
   *
   * 返回的 Promise 要等这一轮的 `finish` 帧到了才 resolve（传输层里是
   * `await finished`），不是「请求已发出」就回来 —— 面板跟进完成时别只看它。
   */
  const send = useCallback(
    async (question: string, selection?: NotesAiTurnSelection | null) => {
      // 空白问题直接 return —— 与共享层 `useAiReply` 的准入条件对齐，
      // 否则选区会先推进 turnSelections 而消息轮次没变，回填错位。
      if (!question.trim()) return;
      // 恢复历史还在进行 —— 发出去会被 restore 的 replaceMessages 冲掉。
      if (restoringRef.current) return;
      /*
       * 助手还没加载出来 —— 绝不能建会话。建出来的会话会带着空的 assistant id，
       * 后端拿不到助手，这条会话就废了。面板那边也拦了一道（发送键禁用），
       * 这里再挡一道 —— 任何入口都建不出空助手的会话。
       */
      if (!assistantId) return;
      const snapshot = selection ?? null;
      pendingSelectionRef.current = snapshot;
      setTurnSelectionsBoth([...turnSelectionsRef.current, snapshot]);
      // 记住最后一问 —— 「重新生成」要靠它重发。
      lastQuestionRef.current = question.trim();
      setCanRegenerate(true);
      await sessionSend(question);
    },
    [assistantId, sessionSend, setTurnSelectionsBoth]
  );

  /**
   * 重新生成 —— 自己实现，不依赖共享层的 `regenerate`。
   *
   * 共享层那份靠它内部的 `lastQuestionRef`，而那个 ref 只在发送时赋值；
   * 刷新后历史是恢复出来的 → ref 为空 → 点「重新生成」直接 return（死按钮）。
   *
   * 这里自己记着最后一问（`lastQuestionRef`），重发时：
   *   1. 把消息截到最后一条 user 之前（删掉上一轮的回答）；
   *   2. `turnSelections` 同步截断到保留的轮数；
   *   3. 当轮的选区沿用（模型看到的上下文要一致）；
   *   4. 重新发问。
   *
   * **语义：重新生成 = 替换最后一轮** —— 与共享层同语义（不是保留旧消息再发）。
   * 所以单轮会话重新生成时，界面上旧的那一轮会整条消失（后端那条还在，
   * 刷新后又出现）。这是有意接受的：新一轮就该是上一轮的位置，不留两条
   * 并排的答案让人分不清哪条是新的。
   */
  /**
   * 重发最后一问 —— 去掉失败的那一轮，原样再发一次。
   *
   * `dropConversation` = 顺带**放弃当前会话**：后端说「这个会话还在跑」
   * （409 CONFLICT）时，会话多半是卡死的（上一轮失败或页面刷新留下的）——
   * 放弃它，下一轮另建一个会话，这问就能正常发出去。
   */
  const resendLastQuestion = useCallback(
    async ({ dropConversation }: { dropConversation: boolean }) => {
      // 恢复期间不重发 —— 等消息列表稳定了再说。
      if (restoringRef.current) return;
      const question = lastQuestionRef.current;
      if (!question) return;
      const current = messagesRef.current;
      const lastUserIndex = current.map((m) => m.role).lastIndexOf('user');
      if (lastUserIndex === -1) return;
      const kept = current.slice(0, lastUserIndex);
      // 保留的轮数 = 保留消息里的 user 消息数（轮次 = user 消息数）。
      const keptTurns = kept.filter((m) => m.role === 'user').length;
      // 当轮的选区 —— 重新生成沿用同一轮的引用。
      const selection = turnSelectionsRef.current[turnSelectionsRef.current.length - 1] ?? null;
      if (dropConversation) forgetConversation();
      replaceMessages(kept);
      setTurnSelectionsBoth(turnSelectionsRef.current.slice(0, keptTurns));
      pendingSelectionRef.current = selection;
      lastQuestionRef.current = question;
      await sessionSend(question);
      setTurnSelectionsBoth([...turnSelectionsRef.current, selection]);
    },
    [forgetConversation, replaceMessages, sessionSend, setTurnSelectionsBoth]
  );

  const regenerate = useCallback(async () => {
    await resendLastQuestion({ dropConversation: lastError?.code === 'CONFLICT' });
  }, [lastError?.code, resendLastQuestion]);

  /**
   * 409 CONFLICT 的自动恢复。
   *
   * 后端说「conversation ... is already running」—— 这个会话上一轮还在跑
   * （失败后没释放，或页面刷新时留在后端）。用户点「重试」只会再撞一次同样的
   * 409，白白多出一条问句。
   *
   * 所以：**放弃这个卡住的会话 → 另建一个 → 把这一问自动重发**。
   * 只自动恢复一次 —— 反复 409 说明是后端的问题，再重试没有意义。
   */
  const conflictRecoveredRef = useRef(false);
  useEffect(() => {
    if (lastError?.code !== 'CONFLICT') return;
    if (conflictRecoveredRef.current) return;
    conflictRecoveredRef.current = true;
    void resendLastQuestion({ dropConversation: true });
  }, [lastError?.code, resendLastQuestion]);

  /** 新会话 —— 丢掉当前 conversation，下次发问时另建。 */
  const reset = useCallback(() => {
    clearStoredConversationId(noteId);
    conversationIdRef.current = null;
    // 新会话还没建 —— 模型这时可以换（下一个会话用新模型）。
    setHasConversation(false);
    pendingSelectionRef.current = null;
    lastQuestionRef.current = null;
    setCanRegenerate(false);
    setTurnSelectionsBoth([]);
    sessionReset();
  }, [noteId, sessionReset, setTurnSelectionsBoth]);

  return {
    status: session.status,
    messages: session.messages,
    turnSelections,
    restoring,
    hasConversation,
    send,
    abort: session.abort,
    regenerate,
    canRegenerate,
    reset,
    lastError,
  };
};

export default useNotesAiConversation;
