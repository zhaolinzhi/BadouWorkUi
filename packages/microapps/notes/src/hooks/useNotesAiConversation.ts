/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的会话 hook —— 与主应用 AI 会话、问知识库同一套后端。
 *
 * 流程：
 *   1. 每条笔记一条 conversation（sessionStorage 按 noteId 存），首次发问时现建；
 *      **建会话不挂任何 MCP 快照** —— 帮写是纯 LLM 对话，不需要检索知识库。
 *   2. 每轮发消息时把「引用选区」拼成隐藏提示附在用户消息末尾（气泡里只显示
 *      用户问的那句）。
 *   3. 从 `conversation.responseStream` 收增量，交给共享层的 `useAiReply`。
 *
 * 消息列表、停止、重新生成的状态流转全部走共享层 —— 与另外两个入口一致。
 */

import {
  buildConversationName,
  createConversationTransport,
  readHistoryMessages,
  useAiReply,
  type AiReplyError,
  type AiReplyMessage,
  type AiReplyStatus,
} from '@aionui/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ipcBridge, type NotesConversationStreamEvent } from '../__qiankun__/ipc';

/**
 * 选区载荷 —— 面板传自己的类型，hook 只要求它带 `text`（拼提示用）。
 *
 * 面板传的是 `{ text, range }`：`range` 只有面板自己用得到（回填编辑器），
 * hook 不解释它，只是原样存下来、按轮次对齐返回。
 */
export type NotesAiSelectionLike = { text: string };

export type UseNotesAiConversationOptions = {
  /** 笔记 id —— 每条笔记一条会话。 */
  noteId: string;
  /** aionrs 助手的 id。 */
  assistantId: string;
  /** 选中的模型。 */
  model?: { id: string; use_model: string };
  /** 语言（给助手用）。 */
  locale?: string;
};

export type UseNotesAiConversationResult<TSelection extends NotesAiSelectionLike> = {
  status: AiReplyStatus;
  messages: AiReplyMessage[];
  /** 每一轮发问时用的选区 —— 与消息列表里的轮次一一对应。 */
  turnSelections: Array<TSelection | null>;
  /** 历史恢复是否还在进行 —— 恢复期间不能发问（否则会被恢复覆盖）。 */
  restoring: boolean;
  /**
   * 发问 —— 选区跟着这一轮记下来。
   *
   * 返回的 Promise 要等这一轮的 `finish` 帧到了才 resolve（传输层里是
   * `await finished`），不是「请求已发出」就回来 —— 面板别拿它当「已送达」。
   */
  send: (question: string, selection?: TSelection | null) => Promise<void>;
  abort: () => void;
  regenerate: () => Promise<void>;
  reset: () => void;
  lastError?: AiReplyError;
};

/** sessionStorage 里存 conversation id 的键前缀。 */
const CONVERSATION_KEY_PREFIX = 'notes-ai:';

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
 * 拼出「引用选区」的隐藏提示。
 *
 * 给模型看的，不是给用户看的 —— 它被追加到用户消息正文末尾，气泡里显示的
 * 仍是用户原话（与问知识库的 `buildKbTailHint` 同一套路）。
 *
 * 选区为空时返回 `null` —— 调用方据此不改用户原文。
 */
export const buildNoteSelectionHint = (selection: { text: string } | null | undefined): string | null => {
  const text = selection?.text?.trim();
  if (!text) return null;
  return [
    '',
    '以下是用户在笔记中选中的内容（本次任务的处理对象）：',
    '<note_selection>',
    text,
    '</note_selection>',
    '请基于这段选中的内容完成任务；用户的问题与选区无关时，以用户的问题为准。',
  ].join('\n');
};

export const useNotesAiConversation = <TSelection extends NotesAiSelectionLike>({
  noteId,
  assistantId,
  model,
  locale,
}: UseNotesAiConversationOptions): UseNotesAiConversationResult<TSelection> => {
  /** 当前会话 id —— 没有就现建。 */
  const conversationIdRef = useRef<string | null>(null);
  /** 本轮要发给模型的选区 —— 发问时写入，传输层拼提示时读。 */
  const pendingSelectionRef = useRef<TSelection | null>(null);
  /** 每一轮的选区 —— 与消息列表的轮次对齐（回填编辑器时要用）。 */
  const [turnSelections, setTurnSelections] = useState<Array<TSelection | null>>([]);
  const turnSelectionsRef = useRef<Array<TSelection | null>>([]);
  const [restoring, setRestoring] = useState(true);
  const restoringRef = useRef(true);

  const setTurnSelectionsBoth = useCallback((next: Array<TSelection | null>) => {
    turnSelectionsRef.current = next;
    setTurnSelections(next);
  }, []);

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
        return stored;
      }

      /*
       * 会话名 = 用户问的那句话 —— 与主应用 AI 会话、问知识库一致
       * （共享层 `buildConversationName`）。
       */
      const created = await ipcBridge.conversation.create.invoke({
        name: buildConversationName(question),
        ...(model ? { model } : {}),
        assistant: { id: assistantId, ...(locale ? { locale } : {}) },
      });
      if (!created?.id) {
        throw { code: 'create_failed', message: 'failed to create conversation' };
      }
      conversationIdRef.current = created.id;
      writeStoredConversationId(noteId, created.id);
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

    return createConversationTransport({
      api,
      getConversationId: ensureConversation,
      buildInputSuffix: () => buildNoteSelectionHint(pendingSelectionRef.current),
    });
  }, [ensureConversation]);

  const session = useAiReply({ transport });

  /*
   * `useAiReply` 每次渲染都返回一个新对象 —— 拿 `session` 当依赖会让下面这些
   * effect 每次渲染都重跑（无限拉历史的死循环）。取其中稳定的回调引用。
   */
  const replaceMessages = session.replaceMessages;
  const sessionReset = session.reset;
  const sessionSend = session.send;
  const sessionRegenerate = session.regenerate;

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
    setTurnSelectionsBoth([]);
    sessionReset();
  }, [noteId, sessionReset, setTurnSelectionsBoth]);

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
          replaceMessages(messages);
          // 历史里的轮次没有选区快照 —— 按 user 消息条数补等长空位（后端可能
          // 只持久化了半截轮），轮次才对得上。
          setTurnSelectionsBoth(Array.from({ length: messages.filter((m) => m.role === 'user').length }, () => null));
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
    async (question: string, selection?: TSelection | null) => {
      // 空白问题直接 return —— 与共享层 `useAiReply` 的准入条件对齐，
      // 否则选区会先推进 turnSelections 而消息轮次没变，回填错位。
      if (!question.trim()) return;
      // 恢复历史还在进行 —— 发出去会被 restore 的 replaceMessages 冲掉。
      if (restoringRef.current) return;
      const snapshot = selection ?? null;
      pendingSelectionRef.current = snapshot;
      setTurnSelectionsBoth([...turnSelectionsRef.current, snapshot]);
      await sessionSend(question);
    },
    [sessionSend, setTurnSelectionsBoth]
  );

  /** 重新生成 —— 复用上一轮的选区（模型看到的上下文要一致）。 */
  const regenerate = useCallback(async () => {
    // 恢复期间不重发 —— 等消息列表稳定了再说。
    if (restoringRef.current) return;
    const last = turnSelectionsRef.current[turnSelectionsRef.current.length - 1] ?? null;
    pendingSelectionRef.current = last;
    await sessionRegenerate();
  }, [sessionRegenerate]);

  /** 新会话 —— 丢掉当前 conversation，下次发问时另建。 */
  const reset = useCallback(() => {
    clearStoredConversationId(noteId);
    conversationIdRef.current = null;
    pendingSelectionRef.current = null;
    setTurnSelectionsBoth([]);
    sessionReset();
  }, [noteId, sessionReset, setTurnSelectionsBoth]);

  return {
    status: session.status,
    messages: session.messages,
    turnSelections,
    restoring,
    send,
    abort: session.abort,
    regenerate,
    reset,
    lastError: session.error,
  };
};

export default useNotesAiConversation;
