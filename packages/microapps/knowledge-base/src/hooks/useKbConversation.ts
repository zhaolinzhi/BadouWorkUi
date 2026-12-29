/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的会话 hook —— 与主应用 AI 会话同一套后端。
 *
 * 流程：
 *   1. 建一条 conversation，`extra.selected_session_mcp_servers` 里内联
 *      knowledge-server 的 SSE 快照（后端唯一可靠的 MCP 挂载通道）。
 *   2. 每轮发消息时把 `buildKbTailHint` 的提示附在用户消息正文末尾 ——
 *      告诉模型用 knowledge-server 的 `chat` 工具检索哪个库。
 *   3. 从 `conversation.responseStream` 收增量，交给共享层的 `useAiReply`。
 *
 * 与主应用的差别只有「挂了哪个 MCP」与「提示里带哪个库 id」，
 * 消息列表、停止、重新生成的状态流转全部共用共享层。
 */

import {
  AI_CONVERSATION_SESSION_MODE,
  buildConversationName,
  buildKbTailHint,
  buildKnowledgeServerSnapshot,
  createConversationTransport,
  readHistoryMessages,
  useAiReply,
  type AiReplyError,
  type AiReplyMessage,
  type AiReplyStatus,
} from '@aionui/ui';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { ipcBridge, type KbConversationStreamEvent } from '../utils/ipc';

export type UseKbConversationOptions = {
  /** 知识库 id —— 提示里告诉模型检索哪个库。 */
  kbId: string;
  /** aionrs 助手的 id。 */
  assistantId: string;
  /** 选中的模型。 */
  model?: { id: string; use_model: string };
  /** 语言（给助手用）。 */
  locale?: string;
};

export type UseKbConversationResult = {
  status: AiReplyStatus;
  messages: AiReplyMessage[];
  send: (question: string) => Promise<void>;
  abort: () => void;
  regenerate: () => Promise<void>;
  reset: () => void;
  lastError?: AiReplyError;
};

/** sessionStorage 里存 conversation id 的键前缀。 */
const CONVERSATION_KEY_PREFIX = 'kb-ask:';

const readStoredConversationId = (kbId: string): string | null => {
  try {
    return sessionStorage.getItem(`${CONVERSATION_KEY_PREFIX}${kbId}`);
  } catch {
    return null;
  }
};

const writeStoredConversationId = (kbId: string, conversationId: string): void => {
  try {
    sessionStorage.setItem(`${CONVERSATION_KEY_PREFIX}${kbId}`, conversationId);
  } catch {
    /* sessionStorage 不可用（隐私模式等）—— 只是不能恢复，不影响问答 */
  }
};

const clearStoredConversationId = (kbId: string): void => {
  try {
    sessionStorage.removeItem(`${CONVERSATION_KEY_PREFIX}${kbId}`);
  } catch {
    /* 同上 */
  }
};

export const useKbConversation = ({
  kbId,
  assistantId,
  model,
  locale,
}: UseKbConversationOptions): UseKbConversationResult => {
  /** 当前会话 id —— 没有就现建。 */
  const conversationIdRef = useRef<string | null>(null);
  /** 本轮 threadId —— 同一轮的所有 `chat` 调用共用它。 */
  const threadIdRef = useRef<string>(Math.random().toString(36).substring(2));

  const ensureConversation = useCallback(
    async (question: string): Promise<string> => {
      if (conversationIdRef.current) return conversationIdRef.current;

      // 刷新页面后优先复用上次的会话 —— 后端持久化了消息，不用重新问一遍。
      const stored = readStoredConversationId(kbId);
      if (stored) {
        conversationIdRef.current = stored;
        return stored;
      }

      /*
       * 会话名 = 用户问的那句话 —— 与主应用 AI 会话一致。
       *
       * 之前这里传的是 `kbId`（知识库 id），会话列表里就显示成一串 id；
       * 用户在侧栏完全看不出这条会话问的是什么。
       *
       * 派生规则走共享层（`buildConversationName`）—— 主应用建会话时用
       * 同一份，两边的会话名形态一致。
       *
       * 后端把「首条用户消息原文」当占位名（`name_source` 为空），
       * 之后 agent 生成的标题可以替换它 —— 主应用走的就是这条路。
       */
      const created = await ipcBridge.conversation.create.invoke({
        name: buildConversationName(question),
        ...(model ? { model } : {}),
        assistant: { id: assistantId, ...(locale ? { locale } : {}) },
        extra: {
          selected_session_mcp_servers: [buildKnowledgeServerSnapshot()],
          /*
           * `session_mode: 'yolo'` —— 默认的会话模式会让**每个工具调用**都
           * 进审批门等用户点确认，而这个面板既不订阅确认事件、也没有确认按钮
           * 可点 → 检索工具永久挂起（界面上「正在检索…」一直转圈）。
           * 理由见共享层 `AI_CONVERSATION_SESSION_MODE` 的注释。
           */
          session_mode: AI_CONVERSATION_SESSION_MODE,
        },
      });
      if (!created?.id) {
        throw { code: 'create_failed', message: 'failed to create conversation' };
      }
      conversationIdRef.current = created.id;
      writeStoredConversationId(kbId, created.id);
      return created.id;
    },
    [assistantId, kbId, locale, model]
  );

  const transport = useMemo(() => {
    const api = {
      sendMessage: (params: { conversation_id: string; input: string }) =>
        ipcBridge.conversation.sendMessage.invoke(params),
      stop: (params: { conversation_id: string; turn_id?: string }) => ipcBridge.conversation.stop.invoke(params),
      history: async (params: { conversation_id: string; limit?: number }) =>
        ipcBridge.database.getConversationMessages.invoke(params),
      onStream: (handler: (event: KbConversationStreamEvent) => void) =>
        ipcBridge.conversation.responseStream.on(handler),
    };

    return createConversationTransport({
      api,
      getConversationId: ensureConversation,
      buildInputSuffix: () => buildKbTailHint([kbId], threadIdRef.current),
    });
  }, [ensureConversation, kbId]);

  const session = useAiReply({ transport });

  /*
   * `useAiReply` 每次渲染都返回一个新对象 —— 拿 `session` 当依赖会让下面这个
   * effect 每次渲染都重跑（无限拉历史的死循环）。取其中稳定的回调引用。
   */
  const replaceMessages = session.replaceMessages;
  const sessionReset = session.reset;

  /**
   * 恢复后端持久化的历史 —— 刷新页面后不用重新问一遍。
   *
   * 只在**已有** conversation id 时拉（新建的会话本来就没有历史）。
   * 拉到就 `replaceMessages` 塞回状态机 —— 那是外部写消息列表的唯一入口。
   */
  useEffect(() => {
    let cancelled = false;
    const restore = async (): Promise<void> => {
      const stored = readStoredConversationId(kbId);
      if (!stored) return;
      try {
        const page = await ipcBridge.database.getConversationMessages.invoke({
          conversation_id: stored,
          limit: 100,
        });
        if (cancelled) return;
        const messages = readHistoryMessages(page);
        if (messages.length > 0) replaceMessages(messages);
      } catch (err) {
        // 拉不到历史不算错 —— 用户照样能接着问。
        console.error('[useKbConversation] failed to restore history:', err);
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [kbId, replaceMessages]);

  /** 新会话 —— 丢掉当前 conversation，下次发问时另建一条。 */
  const reset = useCallback(() => {
    clearStoredConversationId(kbId);
    conversationIdRef.current = null;
    threadIdRef.current = Math.random().toString(36).substring(2);
    sessionReset();
  }, [kbId, sessionReset]);

  return {
    status: session.status,
    messages: session.messages,
    send: session.send,
    abort: session.abort,
    regenerate: session.regenerate,
    reset,
    lastError: session.error,
  };
};

export default useKbConversation;
