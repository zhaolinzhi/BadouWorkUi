/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `@aionui/ui` 的 AI 交互层。
 *
 * 三个 AI 模块 —— 主应用的新会话、知识库微应用的问知识库、笔记微应用的 AI 帮写 ——
 * 背后的后端协议各不相同，但**界面要做的事是同一套**：发问 → 流式正文 →
 * 可选的思考过程 → 停止 / 重新生成 / 新会话。
 *
 * 这一层把那套共性收敛掉：
 *
 * - {@link AiReplyTransport} —— 「怎么拿回复」的契约。各后端自己实现传输层，
 *   共享层实现状态机（`useAiReply`），换后端只换传输层。
 * - `useAiReply` —— 一次回复的状态机（消息列表、状态流转、停止、重新生成）。
 * - `useTypewriter` —— 打字机效果。
 * - `useAutoScrollToBottom` —— 贴底自动滚动。
 * - `useThinkingPanel` —— 思考折叠面板的交互（展开/折叠 + 计时 + 跟随滚动）。
 */

export { useAiReply } from './useAiReply';
export type { UseAiReplyOptions, UseAiReplyResult } from './useAiReply';

export { createConversationTransport } from './conversationTransport';
export type {
  ConversationApi,
  ConversationSendResult,
  ConversationStreamEvent,
  ConversationTransportOptions,
} from './conversationTransport';

export { buildKbTailHint } from './kbPrompt';

export { AiMarkdown } from './markdown';
export type { AiCodeBlockParams, AiLocalFileLinkParams, AiMarkdownProps, AiMarkdownSlots } from './markdown';

export { kbIdToMcpServerId, mcpServerIdToKbId } from './kbMcp';

export { buildKnowledgeServerSnapshot, KNOWLEDGE_SERVER_MCP_URL } from './kbMcpSnapshot';
export type { AiMcpServerSnapshot } from './kbMcpSnapshot';

export { readHistoryMessages } from './conversationTransport';
export type { AiHistoryMessage, AiHistoryPage, AiMessageRenderers, AiTextMessage, AiThinkingMessage } from './types';

export { AiThinkingBlock } from './components/AiThinkingBlock';
export type { AiThinkingBlockProps } from './components/AiThinkingBlock';

export { AiMessageBubble } from './components/AiMessageBubble';
export type { AiMessageBubbleProps } from './components/AiMessageBubble';

export { useTypewriter } from './useTypewriter';

export { isAtBottom, useAutoScrollToBottom } from './useAutoScrollToBottom';

export { useAutoScroll } from './useAutoScroll';
export type { AutoScrollMessage, UseAutoScrollOptions, UseAutoScrollReturn } from './useAutoScroll';

export { isSiderAnimating, onSiderAnimationEnd } from './siderAnimation';

export {
  formatCode,
  logicRender,
  resolveLocalFileLinkPath,
  resolveLocalFileLinkReference,
  toLocalFileHref,
} from './markdown/markdownUtils';
export type { LocalFileLinkReference } from './markdown/markdownUtils';

export { useThinkingPanel } from './useThinkingPanel';
export type { UseThinkingPanelOptions, UseThinkingPanelResult } from './useThinkingPanel';

export { useElapsedSeconds } from './useElapsedSeconds';
export type { UseElapsedSecondsOptions } from './useElapsedSeconds';

export type { AiReplyDelta, AiReplyError, AiReplyMessage, AiReplyStatus, AiReplyTransport } from './types';
