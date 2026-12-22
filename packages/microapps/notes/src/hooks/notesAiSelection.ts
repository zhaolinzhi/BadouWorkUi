/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的**引用提示** —— 选区快照的判据与展示。
 *
 * 提示的**格式定义**（build / parse）在 `notesMcp/notesMcpHint.ts` —— 多段提示
 * 共用一份契约，这里只转出选区段的 build 函数、并包一个只剥选区段的 parse，
 * 避免两处漂移。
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
 */

/**
 * 引用提示契约 —— 从多段提示契约里转出去。
 *
 * 实现只有一份（在 `notesMcp/notesMcpHint.ts`）—— 选区段只是多段提示里的
 * 一段，格式与解析都在那里定义，这里只做转发，避免两处漂移。
 */
import { parseNoteHints } from './notesMcp/notesMcpHint';

export { buildNoteSelectionHint } from './notesMcp/notesMcpHint';

/**
 * 解析一段用户消息 —— 返回「用户原话 + 引用原文」。
 *
 * 委托给多段契约的 `parseNoteHints` —— 它把选区段、上下文段、工具引导段
 * **全部**剥掉（不止选区段）—— 否则新格式的消息在界面上会露出内部提示。
 *
 * 返回值形状不变：只给调用方要的那两个字段。
 */
export const parseNoteSelectionHint = (content: string): { question: string; selection: string | null } => {
  const parsed = parseNoteHints(content);
  return { question: parsed.question, selection: parsed.selection };
};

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
