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
/**
 * 把选区原文里的冗余空白压掉 —— **只用于显示**（发给模型的仍是原文）。
 *
 * 为什么需要：选区可能横跨一整块表格或大段空行，`range.toString()` 会带回
 * 一堆换行与缩进。引用框用 `white-space: pre-wrap` 渲染、又有 `max-height`
 * 裁切，于是那些空白行把正文顶出可视区 —— 看起来就是一个**空框**。
 *
 * 压完还为空 → 说明这段选区其实没有可见内容，不该显示引用框。
 */
export const collapseSelectionWhitespace = (text: string): string =>
  text
    .replace(/\r\n/g, '\n')
    // 行尾空白
    .replace(/[ \t]+\n/g, '\n')
    // 连续空行 → 最多留一个空行
    .replace(/\n{3,}/g, '\n\n')
    // 连续空格 / 制表符
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

export type NotesAiTurnSelection = {
  text: string;
  range?: Range | null;
};

/**
 * 选区快照**是否还指向它当初引用的那段内容**。
 *
 * 为什么需要这个判据
 * ==================
 * Range 是 clone 出来的**快照**，不会跟着 DOM 走。用户划选一段文字后把它删掉，
 * 这个快照**仍然指着那个节点** —— 于是：
 *
 * - 界面上的引用框还显示着**已经被删掉**的文字；
 * - 「替换选中内容」拿着这个快照去回填，替换掉的是**残留的别的文字**，
 *   插入位置也不是用户以为的那个。
 *
 * 判据不能只看「节点还在不在」
 * ============================
 * 真机量测（Playwright 驱动真实 Vditor）：删除后 selectionchange 上报空选区的
 * 那一刻，`range.startContainer.isConnected` **仍然是 true** —— Vditor 常常只改
 * 文本节点的 data、不换节点，所以「节点是否脱离文档」判不出来。
 *
 * 真正可靠的判据是**内容比对**：`range.toString()` 现在的内容是否还等于当初
 * 引用时的文本。内容没动（用户只是点了别处、光标折叠）→ 仍然有效 ✓；
 * 内容被删或被改 → 失效 ✗。
 *
 * 节点整个被移除的情况另算 —— 那时 `toString()` 拿到的还是旧内容，
 * 要靠 `isConnected` 兜住。
 */
export const isSelectionSnapshotAlive = (
  selection: { text: string; range?: Range | null } | null | undefined
): boolean => {
  const text = selection?.text;
  if (!text) return false;
  const range = selection?.range;
  /*
   * 没有 Range —— **不是失效**，是「拿不回位置」。
   *
   * 恢复的历史轮次就是这样：后端不存 Range，引用原文还在（从后端存的原文里
   * 剥出来的），只是没法回填。引用框该照常显示，只是「替换选中内容」不可用。
   */
  if (!range) return true;
  // 节点已经被移除 —— 快照悬空。
  if (!range.startContainer.isConnected || !range.endContainer.isConnected) return false;
  // 内容比对 —— 节点还在，但里面已经不是当初引用的那段了。
  return range.toString() === text;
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
