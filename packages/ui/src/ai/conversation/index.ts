/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 会话相关的共享层出口。
 */

export { buildConversationName, deriveConversationName } from './conversationName';

export { createConversationTransport, readHistoryMessages } from './conversationTransport';
export type {
  ConversationApi,
  ConversationSendResult,
  ConversationStreamEvent,
  ConversationTransportOptions,
} from './conversationTransport';
