/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * AI 回复的统一契约。
 *
 * 三个 AI 模块 —— 主应用的新会话、知识库微应用的问知识库、笔记微应用的 AI 帮写 ——
 * 背后的后端协议各不相同（SSE 直连 / WebSocket / REST），但**对界面的承诺是同一件事**：
 * 「给一个问题，逐段吐出正文（可能夹着思考过程），最后要么完成、要么出错、要么被用户中止」。
 *
 * 这份契约把那个承诺抽出来，分成两半：
 *
 * - **传输层**（{@link AiReplyTransport}）：各后端自己实现，负责把字节翻译成增量。
 * - **状态机**（`useAiReply`）：共享层实现，负责消息列表、状态流转、停止与重新生成。
 *
 * 这样换后端只换 transport，不动界面；界面层只认 {@link AiReplyMessage}，
 * 不认任何具体协议。
 */

import type { ReactNode } from 'react';

/** 一轮回复的状态。 */
export type AiReplyStatus = 'idle' | 'streaming' | 'done' | 'aborted' | 'error';

/**
 * 出错信息。
 *
 * `code` 由后端决定（`http` / `network` / `incomplete` / …），界面用它挑文案；
 * `message` 是面向开发者的原始描述。
 */
export type AiReplyError = {
  code: string;
  message: string;
  /**
   * 更具体的原因 —— 后端给的原始细节。
   *
   * 例如模型网关挂了：`message` 是「The model provider returned a server error」，
   * `detail` 才是「API error 503: model_not_found — No available channel for
   * model xxx」—— 后者才是能照着去处理的那句。
   */
  detail?: string;
};

/** 会话里的一条消息。 */
export type AiReplyMessage = {
  role: 'user' | 'assistant';
  /** 正文。 */
  content: string;
  /** 思考过程 —— 只有支持思考的端点才会有。 */
  thinking?: string;
  /** 思考是否仍在进行（结束后为 false，面板据此折叠）。 */
  thinkingActive?: boolean;
  /** 已经收到正文但连接提前断了 —— 界面据此提示「连接中断」而不是报错。 */
  interrupted?: boolean;
  /**
   * 工具（检索、MCP 调用等）的执行状态 —— 界面据此显示「正在检索…」的加载态，
   * 以及工具失败时的提示。
   *
   * 正文与工具执行**会交替**：模型先说一句「我去查一下」，再调工具，
   * 工具跑完才继续说正文。这段时间里既没有新正文也没有思考，只有这个标记
   * —— 没有它界面看起来就是「卡住了」。
   */
  toolStatus?: AiToolStatus;
  /** 正在执行的工具名（如 `chat`）—— 界面据此显示「正在检索…」。 */
  toolName?: string;
};

/** 工具调用的状态 —— 与后端 `tool_call` 帧的 status 同名。 */
export type AiToolStatus = 'running' | 'completed' | 'error' | 'canceled';

/**
 * 传输层吐出的增量。
 *
 * - `content` —— 正文片段；
 * - `thinking` —— 思考片段；
 * - `tool` —— 工具执行状态的变化（开始/结束）。
 */
export type AiReplyDelta =
  | { kind: 'content'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool'; status: AiToolStatus; name?: string };

/**
 * 传输适配器 —— 把某个后端的协议翻译成增量。
 *
 * 实现约定：
 * 1. 增量通过 `onDelta` 回调抛出，可以是任意多次。
 * 2. 流正常结束 → resolve。
 * 3. 流出错 → reject 一个 {@link AiReplyError}（或带 `code`/`message` 的普通对象）。
 * 4. 用户中止 → `signal` 变 aborted，实现方应尽快结束；状态机会据此判定为「已中止」。
 */
export type AiReplyTransport = {
  /**
   * 发问前的准入检查（可选）。
   *
   * 返回错误就**不进入会话** —— 不追加消息、不发请求，直接落到错误态。
   * 用来表达「发问之前就能确定发不出去」的情况：没登录、超配额、库被删了。
   *
   * 不实现它的话，状态机会先追加消息再去跑 transport，于是这类错误也会留下一条
   * 问句 + 一条空的回答。
   */
  canStart?: (question: string) => AiReplyError | undefined;
  run: (params: {
    /** 本轮的问题原文。 */
    question: string;
    /** 中止信号 —— 界面点「停止生成」时置为 aborted。 */
    signal: AbortSignal;
    /** 增量回调。 */
    onDelta: (delta: AiReplyDelta) => void;
  }) => Promise<void>;
  /**
   * 重置会话级状态（如换新的 threadId）。
   *
   * 界面点「新会话」时调用 —— 消息列表清空是状态机的事，但「换一个会话标识」
   * 是后端的事，所以由 transport 自己实现。
   */
  reset?: () => void;
};

/**
 * 后端持久化的一条历史消息。
 *
 * 只声明「问知识库」渲染历史需要的字段 —— 完整形状见主应用
 * `packages/desktop/src/common/chat/chatLib.ts` 的 `TMessage`。
 *
 * 注意 `content` 是**对象**（主应用的 `IMessageText` / `IMessageThinking`
 * 都是 `{content: string, ...}`），不是字符串。
 */
export type AiHistoryMessage = {
  /** 消息类型 —— `text` 是正文，`thinking` 是思考块。 */
  type?: string;
  /** `left` = AI 说的，`right` = 用户说的。 */
  position?: string;
  /** 消息内容 —— `text` / `thinking` 类型下是 `{content: string, ...}`。 */
  content?: { content?: unknown } | unknown;
  /** 消息创建时间（epoch 毫秒）—— 思考块用它当计时起点。 */
  created_at?: number;
};

/**
 * 一页历史消息 —— 与后端 `MessageCursorPage` 对齐。
 *
 * 只声明用得到的字段；`items` 之外的分页游标本次不用。
 */
export type AiHistoryPage = {
  items: AiHistoryMessage[];
};

/**
 * 共享层消息项的最小形状 —— 只覆盖正文与思考。
 *
 * **刻意不认 `chatLib` 的 `TMessage`** —— 那是 `@common` 的东西，共享层禁止依赖它。
 * desktop 侧在适配层把 `TMessage` 映射成这里的形状；chatLib 的依赖就止步于适配层。
 *
 * 参照既有的 {@link AiHistoryMessage}（同样只声明用得到的字段）。
 */
export type AiTextMessage = {
  id?: string;
  msg_id?: string;
  /** `left` = AI 说的，`right` = 用户说的。 */
  position?: 'left' | 'right' | 'center' | 'pop';
  /** 创建时间（epoch 毫秒）—— 时间戳显示用。 */
  created_at?: number;
  content?: {
    /** 正文。 */
    content?: string;
    /** 团队成员消息 —— 由调用方决定是否显示头像。 */
    teammateMessage?: boolean;
    senderName?: string;
    senderAgentType?: string;
    senderConversationId?: string;
  };
};

/** 思考块的最小形状。 */
export type AiThinkingMessage = {
  id?: string;
  msg_id?: string;
  position?: string;
  created_at?: number;
  content?: {
    /** 思考正文。 */
    content?: string;
    /** 标题（如「正在分析…」）。 */
    subject?: string;
    /** 后端给的思考耗时（毫秒）—— 与组件自己数的墙钟秒数不是一回事。 */
    duration?: number;
    status?: 'thinking' | 'done';
  };
};

/**
 * 消息类型 → 渲染器的映射。
 *
 * 共享层的列表容器只做「按 type 找渲染器」这一件事，**不认识任何具体消息语义** ——
 * desktop 传全套（含工具卡 / 权限卡 / plan），KB 只传 `text` + `thinking`，
 * 没传的 type 自动不渲染。
 */
export type AiMessageRenderers = {
  text?: (message: AiTextMessage) => ReactNode;
  thinking?: (message: AiThinkingMessage) => ReactNode;
  /** 其它类型 —— 调用方自定义（desktop 的工具卡、权限卡等）。 */
  [type: string]: ((message: never) => ReactNode) | undefined;
};
