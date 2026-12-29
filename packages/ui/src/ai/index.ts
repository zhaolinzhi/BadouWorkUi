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
 *
 * 目录分三块：`components/`（渲染）、`hooks/`（行为）、`markdown/`（Markdown 渲染），
 * 根目录只放跨块的契约与工具。
 */

export { buildConversationName, deriveConversationName } from './conversation';
export { createConversationTransport } from './conversation';
export { AI_CONVERSATION_SESSION_MODE } from './conversation/sessionMode';
export type {
  ConversationApi,
  ConversationSendResult,
  ConversationStreamEvent,
  ConversationTransportOptions,
} from './conversation';

export { readHistoryMessages } from './conversation';
export type { AiHistoryMessage, AiHistoryPage, AiMessageRenderers, AiTextMessage, AiThinkingMessage } from './types';

export { AiMarkdown } from './markdown';
export type { AiCodeBlockParams, AiLocalFileLinkParams, AiMarkdownProps, AiMarkdownSlots } from './markdown';

export {
  formatCode,
  logicRender,
  resolveLocalFileLinkPath,
  resolveLocalFileLinkReference,
  toLocalFileHref,
} from './markdown/markdownUtils';
export type { LocalFileLinkReference } from './markdown/markdownUtils';

export {
  buildKnowledgeServerSnapshot,
  buildKbTailHint,
  kbIdToMcpServerId,
  KNOWLEDGE_SERVER_MCP_URL,
  mcpServerIdToKbId,
} from './kb';
export type { AiMcpServerSnapshot } from './kb';

export { isSiderAnimating, onSiderAnimationEnd } from './siderAnimation';

export {
  AI_MODEL_OPTION_ID_SEPARATOR,
  buildAiModelGroups,
  buildAiModelOptionId,
  findAiModelOptionByModelName,
  flattenAiModelGroups,
} from './modelOptions';
export type { AiModelAvailabilityProvider, AiModelGroup, AiModelOption, AiModelProvider } from './modelOptions';

export {
  isAtBottom,
  useAiReply,
  useAutoScroll,
  useAutoScrollToBottom,
  useElapsedSeconds,
  useThinkingPanel,
  useTypewriter,
} from './hooks';
export type {
  AutoScrollMessage,
  UseAiReplyOptions,
  UseAiReplyResult,
  UseAutoScrollOptions,
  UseAutoScrollReturn,
  UseElapsedSecondsOptions,
  UseThinkingPanelOptions,
  UseThinkingPanelResult,
} from './hooks';

export { AiMessageBubble, AiMessageList, AiMessageText, AiSendBox, AiThinkingBlock } from './components';
export type {
  AiMessageBubbleProps,
  AiMessageListProps,
  AiMessageListScrollButtonParams,
  AiMessageTextCodeParams,
  AiMessageTextProps,
  AiSendBoxNewlineKey,
  AiSendBoxProps,
  AiThinkingBlockProps,
} from './components';

export type { AiReplyDelta, AiReplyError, AiReplyMessage, AiReplyStatus, AiReplyTransport } from './types';
