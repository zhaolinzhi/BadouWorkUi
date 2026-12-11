/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的会话消息 → 共享层 `AiMessageList` 的消息形状。
 *
 * 共享层的列表容器**只按 `type` 分发**，不认任何消息语义 —— 两端各自把
 * 自己的模型转成它能认的形状。这里是 KB 侧的转法：
 *
 * - `AiReplyMessage`（role + content + thinking）→ 一条 `type: 'text'` 的消息；
 * - `role` 映射成 `position`（用户 `right` / 助手 `left`）——
 *   `AiMessageText` 据此决定走「纯文本气泡」还是「Markdown 正文」；
 * - 思考过程**不是**独立消息（desktop 才是），它跟正文同属一条，
 *   所以作为附加字段挂在消息上，由渲染器一并输出。
 *
 * 消息里另外带上了渲染需要的几个状态位（是否最后一条、是否流式中、
 * 是否断流）—— 渲染器是纯函数，拿不到 hook 里的状态。
 */

import type { AiReplyMessage, AiTextMessage } from '@aionui/ui';

export type KbAskListMessage = AiTextMessage & {
  /** 列表容器的分发类型 —— KB 只有「正文 + 思考」这一种。 */
  type: 'text';
  /** 该消息在会话中的序号 —— 渲染器用它拼 turn 的 testid。 */
  index: number;
  /** 会话角色。 */
  role: 'user' | 'assistant';
  /** 正文原文（未经打字机裁剪）。 */
  rawContent: string;
  /** 思考过程 —— 与正文同属一条消息。 */
  thinking?: string;
  /** 思考是否仍在进行。 */
  thinkingActive?: boolean;
  /** 已收到正文但连接提前断了。 */
  interrupted?: boolean;
  /** 是否是正在流式生成的最后一条消息（打字机只在生成中工作）。 */
  streaming: boolean;
  /** 正在生成、但一个字都还没收到 —— 显示「正在生成回答…」。 */
  loading: boolean;
  /** 工具（知识库检索）正在执行 —— 显示「正在检索知识库…」。 */
  toolActive: boolean;
  /** 工具以失败告终（error / canceled）—— 显示「检索失败」。 */
  toolFailed: boolean;
};

/**
 * 把会话消息转成列表容器认得的形状。
 *
 * @param messages 会话消息（`useKbConversation` 的返回值）
 * @param isStreaming 当前是否正在生成
 */
export const toKbAskListMessages = (messages: AiReplyMessage[], isStreaming: boolean): KbAskListMessage[] =>
  messages.map((message, index) => {
    const isLast = index === messages.length - 1;
    return {
      id: `kb-ask-${index}`,
      type: 'text',
      position: message.role === 'user' ? 'right' : 'left',
      index,
      role: message.role,
      rawContent: message.content,
      content: { content: message.content },
      thinking: message.thinking,
      thinkingActive: message.thinkingActive,
      interrupted: message.interrupted,
      streaming: isStreaming && isLast,
      loading: isStreaming && isLast && !message.content && !message.thinking,
      toolActive: isStreaming && isLast && message.toolStatus === 'running',
      toolFailed: isStreaming && isLast && (message.toolStatus === 'error' || message.toolStatus === 'canceled'),
    };
  });
