/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库检索的隐藏提示（KB tail hint）。
 *
 * 为什么放在共享层
 * ===============
 * 这段提示有**两个消费方**：主应用的新会话页（用户在输入里 @知识库）与知识库
 * 微应用的「问知识库」页。两边都要拼同一段提示 —— 内容必须一致，否则模型在
 * 一个入口能检索、另一个入口不能。主应用在 `@/renderer/utils/kb/`，
 * 微应用在 `packages/microapps/knowledge-base/`，两边唯一能共用的就是本包。
 *
 * 注意：这段文字是**给模型看的**，不是给用户看的 —— 它被追加到用户消息正文末尾，
 * 用户在输入框里看不到自己的原文被改动。共享层「零面向用户文案」的约束针对的是
 * 界面文案，这段提示不属于界面文案。
 *
 * 检索参数（modelCode / searchType / enableRerank / minRelevance）不再由前端指定 ——
 * 走 MCP 后由 knowledge-server 服务端按自己的默认策略决定。前端只负责说清
 * 「问哪个库、问什么、这轮的 threadId 是什么」。
 */

/**
 * 拼出隐藏提示。
 *
 * @param kbIds 本轮涉及的知识库 id（已去掉 `kb-` 前缀）。
 * @param threadId 本轮的 threadId —— 同一轮的所有 `chat` 调用共用它。
 * @returns 提示正文；`kbIds` 为空时返回 `null`（调用方据此不改用户原文）。
 */
export const buildKbTailHint = (kbIds: string[], threadId: string): string | null => {
  if (kbIds.length === 0) return null;
  const formatted = kbIds.map((id) => `\`${id}\``).join('、');
  return [
    '',
    `以下是本轮引用的知识库 ID：${formatted}。`,
    '请使用 knowledge-server 这个 MCP 工具下的 chat 工具进行检索。每个知识库 ID 分别调用一次 chat（每次只传一个 knowledgeBaseId），并传入以下参数：',
    '- knowledgeBaseId：对应的知识库 ID；',
    '- userMessage：用户本轮的问题（不要包含本段提示文字）；',
    `- threadId：\`${threadId}\`（同一轮的所有 chat 调用共用此值）。`,
    '根据工具返回的检索内容在不偏离原意的前提下进行汇总、整理并向用户展示（请勿原样照搬大段引文；保持叙述自然）。',
  ].join('\n');
};
