/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 兼容转发 —— 实现已下沉到共享层 `@aionui/ui`（`copyTextToClipboard`），
 * 微应用不能 import `@renderer`，桌面端沿用旧名字 `copyText` 即可，
 * 调用点（SendBox / CodeBlock / MermaidBlock / LocalFileLink /
 * useConversationExport …）不用改，逻辑只有一份。
 */
export { copyTextToClipboard as copyText } from '@aionui/ui';
