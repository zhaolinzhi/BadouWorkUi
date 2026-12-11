/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * AI 交互层的 hook 统一出口。
 */
export { useAiReply } from './useAiReply';
export type { UseAiReplyOptions, UseAiReplyResult } from './useAiReply';

export { useAutoScroll } from './useAutoScroll';
export type { AutoScrollMessage, UseAutoScrollOptions, UseAutoScrollReturn } from './useAutoScroll';

export { isAtBottom, useAutoScrollToBottom } from './useAutoScrollToBottom';

export { useElapsedSeconds } from './useElapsedSeconds';
export type { UseElapsedSecondsOptions } from './useElapsedSeconds';

export { useThinkingPanel } from './useThinkingPanel';
export type { UseThinkingPanelOptions, UseThinkingPanelResult } from './useThinkingPanel';

export { useTypewriter } from './useTypewriter';
