/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 会话版传输层 —— 把「AI 会话」那套后端接口翻译成统一的增量。
 *
 * 「AI 会话」与「问知识库」现在走**同一个后端**：都是一条 conversation，
 * 都用 `conversation.sendMessage` 发问、都从 `conversation.responseStream`
 * 收流。区别只在建会话时挂了哪些 MCP server —— 知识库那条在建会话时内联
 * knowledge-server 的快照（后端唯一可靠的 MCP 挂载通道）。
 *
 * 本文件只做一件事：**把 conversation 的 WS 帧翻译成 {@link AiReplyDelta}**。
 * 消息列表、状态流转、停止、重新生成 —— 那些都在 `useAiReply` 里，与后端无关。
 */

import type { AiHistoryPage, AiReplyMessage, AiReplyTransport, AiToolStatus } from '../types';

/** 发一条消息后后端回的标识 —— 停止生成要用 `turn_id`。 */
export type ConversationSendResult = {
  msg_id: string;
  turn_id?: string;
};

/**
 * conversation 的流事件 —— 只声明本传输层要读的那几个字段。
 *
 * 完整形状见主应用 `packages/desktop/src/common/adapter/ipcBridge.ts` 的
 * `IResponseMessage`（`type` / `data` / `msg_id` / `turn_id` / `conversation_id` …）。
 * 共享层不能 import 主应用的类型（那会形成反向依赖），所以这里重新声明一份
 * 只含所需字段的窄类型。
 */
export type ConversationStreamEvent = {
  type: string;
  data?: unknown;
  msg_id?: string;
  turn_id?: string;
  conversation_id?: string;
};

/** 会话接口 —— 只声明本传输层要用的那几个方法。 */
export type ConversationApi = {
  /**
   * 发一句话。
   *
   * 返回后端分配的消息 id 与本轮 id（`turn_id`）—— 停止生成要用 `turn_id`。
   */
  sendMessage: (params: {
    conversation_id: string;
    input: string;
    files?: unknown[];
  }) => Promise<ConversationSendResult>;
  /** 中止本轮生成。 */
  stop: (params: { conversation_id: string; turn_id?: string }) => Promise<unknown>;
  /**
   * 拉历史消息。
   *
   * 用于「刷新页面后恢复会话」—— 后端持久化了消息，前端不必重新问一遍。
   *
   * 返回**一页**消息（不是数组）—— 与后端 `MessageCursorPage` 对齐。
   */
  history: (params: { conversation_id: string; limit?: number }) => Promise<AiHistoryPage>;
  /**
   * 订阅流事件。
   *
   * 返回退订函数。**所有会话的帧都走这一条流**，用 `conversation_id` 过滤。
   */
  onStream: (handler: (event: ConversationStreamEvent) => void) => () => void;
};

/** 从流事件的 `data` 里取出正文片段。 */
const readContentChunk = (data: unknown): string => {
  if (typeof data === 'string') return data;
  if (typeof data === 'object' && data !== null && 'content' in data) {
    const content = (data as { content?: unknown }).content;
    return typeof content === 'string' ? content : '';
  }
  return '';
};

/**
 * 从流事件的 `data` 里取出思考片段。
 *
 * `thought` 帧带的是**整段快照**（`{ subject, description }`），不是增量 ——
 * 主应用那边也是整体替换（见 `useAionrsMessage` 的 `setThought`）。
 * 所以这里返回快照全文，由调用方做「快照 → 增量」的换算。
 */
const readThinkingSnapshot = (data: unknown): string => {
  if (typeof data === 'object' && data !== null) {
    const description = (data as { description?: unknown }).description;
    if (typeof description === 'string') return description;
    const content = (data as { content?: unknown }).content;
    if (typeof content === 'string') return content;
  }
  return '';
};

/**
 * 从后端的 `error` 帧里读出错误信息。
 *
 * 帧的形状：`{ content: '一句话', error: { message, code, ownership, detail } }`。
 *
 * **`detail` 才是可操作的那部分** —— 比如模型网关挂了时，`message` 只是
 * 「The model provider returned a server error」，而 `detail` 里写着
 * 「API error 503: model_not_found — No available channel for model xxx」。
 * 只取 message，用户看到的是一句没有信息量的英文。
 */
const readStreamError = (data: unknown): { code?: string; message: string; detail?: string } => {
  if (typeof data === 'string') return { message: data };
  if (typeof data !== 'object' || data === null) return { message: 'conversation stream error' };

  const frame = data as {
    message?: unknown;
    content?: unknown;
    error?: unknown;
  };

  // `error` 是对象时，里面才有 code / detail。
  const errorObject =
    typeof frame.error === 'object' && frame.error !== null
      ? (frame.error as { message?: unknown; code?: unknown; detail?: unknown })
      : null;

  const message =
    (typeof frame.message === 'string' && frame.message) ||
    (typeof frame.content === 'string' && frame.content) ||
    (typeof errorObject?.message === 'string' && errorObject.message) ||
    (typeof frame.error === 'string' && frame.error) ||
    'conversation stream error';

  const code = typeof errorObject?.code === 'string' && errorObject.code ? errorObject.code : undefined;
  const detail = typeof errorObject?.detail === 'string' && errorObject.detail ? errorObject.detail : undefined;

  return { code, message, detail };
};

/**
 * 从后端的 `tool_call` 帧里读出工具的执行状态。
 *
 * aionrs 的工具调用走 `tool_call` 帧（`data` 是 `{ name, status }`），
 * `status` 用小写字面量（`running` / `completed` / `error` / `canceled`）。
 *
 * 为什么要单独读它：模型说「我去查一下」之后会调工具（知识库检索、
 * MCP 调用），这段时间**既没有新正文也没有思考** —— 界面上看起来就是
 * 卡住了。有了这个标记才能显示「正在检索…」。
 *
 * 终态（`error` / `canceled`）也要带出来 —— 「工具跑完了」和「工具跑失败」
 * 对用户是两件事，界面得能分开说。
 */
const readToolStatus = (data: unknown): { status: AiToolStatus; name?: string } | null => {
  if (typeof data !== 'object' || data === null) return null;
  const payload = data as { name?: unknown; status?: unknown };
  const name = typeof payload.name === 'string' && payload.name ? payload.name : undefined;
  switch (payload.status) {
    case 'running':
    case 'completed':
    case 'error':
    case 'canceled':
      return { status: payload.status, name };
    default:
      return null;
  }
};

/**
 * 从后端的历史消息里挑出「用户 / AI 正文 / AI 思考」三类。
 *
 * 后端的消息模型比前端渲染需要的多得多（工具调用、权限确认、计划…），
 * 知识库问答只关心这三类 —— 其余的直接跳过。
 *
 * 主应用的消息内容是**对象**（`{content: string}`），不是裸字符串 ——
 * 读错会让整段历史都变成空消息。
 */
export const readHistoryMessages = (page: AiHistoryPage): AiReplyMessage[] => {
  const result: AiReplyMessage[] = [];
  for (const item of page.items ?? []) {
    const raw = item.content as { content?: unknown } | undefined;
    const text = typeof raw?.content === 'string' ? raw.content : '';

    if (item.position === 'right') {
      if (text) result.push({ role: 'user', content: text });
      continue;
    }
    if (item.type === 'thinking') {
      if (!text) continue;
      const last = result[result.length - 1];
      // 思考块属于它后面的那条 AI 消息 —— 归到同一条上。
      if (last && last.role === 'assistant' && !last.content) {
        last.thinking = (last.thinking ?? '') + text;
      } else {
        result.push({ role: 'assistant', content: '', thinking: text });
      }
      continue;
    }
    if (item.type === 'text') {
      if (text) result.push({ role: 'assistant', content: text });
    }
  }
  return result;
};

/** `tips` 帧里带错误标记时（`{ type: 'error', content }`）取文案。 */
/**
 * 从后端的 `tips` 帧里读出「这是一条错误提示」。
 *
 * 带上后端的 `code` —— 前端要靠它挑文案（`kb-chat.error.<code>`）。
 * 丢掉 code 的话，所有错误都只能显示同一句「生成失败」。
 */
const readTipError = (data: unknown): { code?: string; message: string } | null => {
  if (typeof data !== 'object' || data === null) return null;
  const tip = data as { type?: unknown; content?: unknown; code?: unknown };
  if (tip.type !== 'error') return null;
  const message = typeof tip.content === 'string' ? tip.content : 'conversation stream error';
  const code = typeof tip.code === 'string' && tip.code ? tip.code : undefined;
  return { code, message };
};

/**
 * 中止用的错误对象。
 *
 * `name` 必须是 `AbortError` —— 共享状态机靠它把这一轮判成「已中止」，
 * 而不是「失败」。
 */
const createAbortError = (): Error => {
  const error = new Error('conversation aborted');
  error.name = 'AbortError';
  return error;
};

export type ConversationTransportOptions = {
  /** 会话接口。 */
  api: ConversationApi;
  /**
   * 拿到本轮所在的 conversation id。
   *
   * 首次发问时现建一条 —— 建会话是**唯一**能挂 MCP 的时机，所以 MCP 快照
   * 也在这时随 `create` 一起送出去。
   *
   * 参数是**这一轮的用户问题**：现建会话时它要当会话名（与主应用 AI 会话
   * 一致 —— 会话列表里显示的是用户问的那句话，而不是一个 id）。
   */
  getConversationId: (question: string) => Promise<string>;
  /**
   * 拼到用户消息正文后面的隐藏提示（走 user-message 通道）。
   *
   * 用来告诉模型「这轮该用哪个 MCP 工具、传什么参数」。
   */
  buildInputSuffix?: () => string | null;
};

/**
 * 造一个走会话接口的传输层。
 *
 * 与直接连 SSE 的差别全在这一层：发问走 `sendMessage`，收流走 `onStream`，
 * 停止走 `stop`。
 */
export const createConversationTransport = ({
  api,
  getConversationId,
  buildInputSuffix,
}: ConversationTransportOptions): AiReplyTransport => {
  /**
   * 上一轮的「取消」请求 —— 发出去还没落地的那个。
   *
   * 为什么要在下一轮发送前等它：状态机发新问时会先 abort 上一轮，而 abort
   * 里的 `api.stop()` 是**发射后不管**的（不 await）。于是新消息会在后端
   * 还没停掉上一轮时到达 —— 后端认为这个会话还在跑，直接回
   * `409 CONFLICT（conversation is already running）`。
   *
   * （「重新生成」「失败后重试」都会走到这条路径 —— 上一轮刚失败或刚被
   * 中止，正是最容易撞上的时候。）
   */
  let pendingCancel: Promise<unknown> | null = null;

  return {
    run: async ({ question, signal, onDelta }) => {
      const conversationId = await getConversationId(question);

      /*
       * 上一轮的取消还没落地 —— 先等它，否则后端会认为会话还在跑
       * （409 CONFLICT）。等不到（请求本身失败）就当它没发生。
       */
      if (pendingCancel) {
        const cancel = pendingCancel;
        pendingCancel = null;
        await cancel.catch((): unknown => undefined);
      }

      /*
       * 一条订阅管整轮：既读增量，也等 `finish`。
       *
       * 分成两次订阅会漏帧 —— `sendMessage` resolve 到 `finish` 帧到达之间，
       * 中间退订再订阅，这段窗口里的 finish 就丢了，状态机会永远停在 streaming。
       */
      let resolveFinished: (() => void) | null = null;
      let rejectFinished: ((reason: unknown) => void) | null = null;
      const finished = new Promise<void>((resolve, reject) => {
        resolveFinished = resolve;
        rejectFinished = reject;
      });

      /** 本轮的 turn_id —— 停止生成要带上它。 */
      let turnId: string | undefined;
      /** 发消息的 promise —— 中止时可能要等它 resolve 才知道 turn_id。 */
      let sendPromise: Promise<ConversationSendResult> | null = null;
      /** 上一帧的思考快照 —— 用来把「整段替换」换算成「增量追加」。 */
      let lastThinking = '';

      const unsubscribe = api.onStream((event) => {
        if (event.conversation_id !== conversationId) return;

        switch (event.type) {
          case 'content':
          case 'text': {
            const chunk = readContentChunk(event.data);
            if (chunk) onDelta({ kind: 'content', text: chunk });
            break;
          }
          case 'thinking':
          case 'thought': {
            const snapshot = readThinkingSnapshot(event.data);
            if (!snapshot) break;
            /*
             * 思考帧给的是整段快照 —— 只把「比上一帧多出来的部分」当成增量，
             * 否则同一段思考会被反复追加成好几遍。
             */
            const delta = snapshot.startsWith(lastThinking) ? snapshot.slice(lastThinking.length) : snapshot;
            lastThinking = snapshot;
            if (delta) onDelta({ kind: 'thinking', text: delta });
            break;
          }
          case 'error': {
            const error = readStreamError(event.data);
            rejectFinished?.({ code: error.code ?? 'stream_error', message: error.message, detail: error.detail });
            break;
          }
          case 'tool_call': {
            /*
             * 工具调用（知识库检索、MCP 调用…）—— 模型说「我去查一下」之后
             * 就调工具，这段时间既没有新正文也没有思考。界面上没有这个标记
             * 就会看起来「卡住了」。
             */
            const tool = readToolStatus(event.data);
            if (tool) onDelta({ kind: 'tool', status: tool.status, name: tool.name });
            break;
          }
          case 'tips': {
            const tip = readTipError(event.data);
            if (tip) rejectFinished?.({ code: tip.code ?? 'stream_error', message: tip.message });
            break;
          }
          case 'finish': {
            resolveFinished?.();
            break;
          }
          default:
            break;
        }
      });

      /*
       * 中止信号 → 调 stop（后端真的停下来，比只断前端订阅可靠）。
       *
       * 收尾走 reject 而不是 resolve —— 状态机据此把这一轮标成「已中止」。
       * 若走 resolve，界面会显示成「已完成」，与用户点停止的意图不符。
       *
       * 先收尾再停后端：界面要立刻响应用户的点击，不能等后端确认。
       */
      const onAbort = () => {
        rejectFinished?.(createAbortError());
        /*
         * 取消请求记到 `pendingCancel` —— 下一轮发送前会等它落地
         * （否则后端认为会话还在跑，回 409）。
         */
        pendingCancel = (async () => {
          // turn_id 只有 sendMessage 回来才有 —— 中止来得早时要等一下。
          if (!turnId && sendPromise) {
            const sent = await sendPromise.catch((): ConversationSendResult | undefined => undefined);
            turnId = sent?.turn_id;
          }
          if (!turnId) return;
          await api.stop({ conversation_id: conversationId, turn_id: turnId }).catch((): unknown => undefined);
        })();
      };
      signal.addEventListener('abort', onAbort);

      const suffix = buildInputSuffix?.() ?? null;
      const input = suffix ? `${question}${suffix}` : question;

      try {
        sendPromise = api.sendMessage({
          conversation_id: conversationId,
          input,
        });
        const sent = await sendPromise;
        turnId = sent.turn_id;

        /*
         * 真正的「这一轮结束」信号在 WS 的 `finish` 帧上 —— 它与 sendMessage 的
         * resolve 不是同一时刻（resolve 只表示请求被接受）。这里等到 finish 才收尾，
         * 否则 useAiReply 会过早把状态标成 done。
         */
        await finished;
      } finally {
        signal.removeEventListener('abort', onAbort);
        unsubscribe();
      }
    },
  };
};
