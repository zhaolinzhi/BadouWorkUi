/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库检索提示的**桌面侧转发口**。
 *
 * 实现已经收敛到共享层 `packages/ui/src/ai/kb/kbPrompt.ts` —— 主应用的新会话页
 * 与知识库微应用的「问知识库」页必须用同一段提示，否则模型在一个入口能检索、
 * 另一个入口不能。本文件只做再导出，保留 `@/renderer/utils/kb/injectKbPrompt`
 * 这个 import 路径的稳定性。
 */

export { buildKbTailHint } from '@aionui/ui';

/** 旧别名，保留给早期的一次性调用方 —— 新代码直接用 `buildKbTailHint`。 */
export { buildKbTailHint as buildKbSystemPrompt } from '@aionui/ui';
