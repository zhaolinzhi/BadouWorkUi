/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * AI 交互层的组件统一出口。
 */
export { default as AiMessageBubble } from './AiMessageBubble';
export type { AiMessageBubbleProps } from './AiMessageBubble';

export { default as AiMessageList } from './AiMessageList';
export type { AiMessageListProps, AiMessageListScrollButtonParams } from './AiMessageList';

export { default as AiMessageText } from './AiMessageText';
export type { AiMessageTextCodeParams, AiMessageTextProps } from './AiMessageText';

export { default as AiSendBox } from './AiSendBox';
export type { AiSendBoxNewlineKey, AiSendBoxProps } from './AiSendBox';

export { default as AiThinkingBlock } from './AiThinkingBlock';
export type { AiThinkingBlockProps } from './AiThinkingBlock';
