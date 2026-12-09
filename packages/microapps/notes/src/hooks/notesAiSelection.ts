/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的**引用提示契约** —— 隐藏提示的格式与解析。
 *
 * 隐藏提示
 * ========
 * 发问时，选区原文会作为一段**给模型看的**提示追加到用户消息正文末尾
 * （`<note_selection>…</note_selection>`）。用户气泡里显示的仍然是他自己
 * 问的那句话 —— 提示不该出现在界面上。
 *
 * 为什么要能解析回来
 * ==================
 * 后端持久化的是**发出去的完整原文**（含提示段）。刷新页面恢复历史时，
 * 共享层的 `readHistoryMessages` 原样把它读回来 —— 于是：
 *
 * 1. 用户气泡会露出内部提示（界面 bug）；
 * 2. 但那段提示里**正好带着这一轮引用的原文** —— 解析回来就能让历史轮次
 *    也显示「引用了哪一段」，不必依赖会话内存里的快照。
 *
 * 所以 build 与 parse 放在同一个模块：**格式只有这一处定义**，两边不会漂移
 * （提示格式一改，解析就失效）。
 */

/**
 * 隐藏提示的前缀与后缀。
 *
 * **build 与 parse 共用同一份定义** —— 提示格式一改，解析跟着变，两边不可能
 * 漂移（提示是发给模型的原文，解析要能把它原样剥回来）。
 */
const HINT_PREFIX = '\n以下是用户在笔记中选中的内容（本次任务的处理对象）：\n<note_selection>\n';
const HINT_SUFFIX = '\n</note_selection>\n请基于这段选中的内容完成任务；用户的问题与选区无关时，以用户的问题为准。';

/**
 * 一轮的引用。
 *
 * - `text` —— 被引用的原文，**一定有**（恢复历史时从后端存的原文里剥出来）；
 * - `range` —— 当轮的 DOM Range，**只有会话内才有**：后端不存 Range，
 *   刷新后拿不回原来的选区，于是「替换选中内容」这类回填操作对历史轮次
 *   不可用（界面据此禁用）。
 */
export type NotesAiTurnSelection = {
  text: string;
  range?: Range | null;
};

/**
 * 拼出引用选区的隐藏提示（给模型看）。
 *
 * 选区为空时返回 `null` —— 调用方据此不改用户原文。
 */
export const buildNoteSelectionHint = (selection: { text: string } | null | undefined): string | null => {
  const text = selection?.text?.trim();
  if (!text) return null;
  return `${HINT_PREFIX}${text}${HINT_SUFFIX}`;
};

/**
 * 从一段（可能带隐藏提示的）用户消息里拆出「问题」与「引用的原文」。
 *
 * - 没带提示 → 原样返回，引用为 `null`；
 * - 带了提示 → 整段剥掉（**界面上不能露出它**），并把里面的原文取出来。
 *
 * 前缀用 **`lastIndexOf`** 定位：提示**总是追加在末尾**，用户自己的问题里
 * 恰好写了整段前缀时（`indexOf` 会切在用户那句上，把问题切碎、把提示留在
 * 正文里），从**最后**一处开始剥才对。
 */
export const parseNoteSelectionHint = (content: string): { question: string; selection: string | null } => {
  const prefixIndex = content.lastIndexOf(HINT_PREFIX);
  if (prefixIndex === -1) return { question: content.trim(), selection: null };
  const bodyStart = prefixIndex + HINT_PREFIX.length;
  const suffixIndex = content.indexOf(HINT_SUFFIX, bodyStart);
  const selection = (suffixIndex === -1 ? content.slice(bodyStart) : content.slice(bodyStart, suffixIndex)).trim();
  const question = content.slice(0, prefixIndex).trim();
  return { question, selection: selection || null };
};
