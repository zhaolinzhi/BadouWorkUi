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
 * 当前笔记上下文段的定界符。
 *
 * **当前笔记上下文为什么必须有**：内置笔记 MCP（`badouwork-notes`）的 `note_get`
 * / `note_read` 要 `note_id`，`note_move` 要 `note_id` + `notebook_id` ——
 * 模型得先知道当前是哪一篇，才能拿工具去读/改它。而 MCP 工具是**通用**的
 * （能操作用户所有笔记），不知道用户此刻正对着哪一篇 —— 前端知道，所以由前端
 * 告诉它。
 *
 * 没有它，模型只能靠 `note_search` 猜：搜关键词、拿一堆候选、再反问用户「是哪
 * 一篇」—— 明明当前笔记的 id 就在手边。
 *
 * 定界符同样**包含标签之外的说明文字** —— 只按标签剥会剥不干净。
 */
const CONTEXT_PREFIX = '\n以下是用户当前正在编辑的笔记（笔记工具按 ID 定位它）：\n<note_context>\n';
const CONTEXT_SUFFIX = '\n</note_context>\n';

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

/** 当前笔记的元信息 —— 只有 id 与标题，正文由笔记工具按需取。 */
export type NoteContext = {
  /** 笔记 id —— 笔记工具的 `note_id` 就是它。 */
  id: string;
  /** 笔记标题 —— 让模型知道自己在处理什么。 */
  title?: string;
};

/**
 * 拼出当前笔记的上下文提示（给模型看）。
 *
 * 没有 id 时返回 `null` —— 调用方据此不拼这一段。
 */
export const buildNoteContextHint = (context: NoteContext | null | undefined): string | null => {
  const id = context?.id?.trim();
  if (!id) return null;
  const lines = [`- 笔记 ID：${id}`];
  const title = context?.title?.trim();
  if (title) lines.push(`- 标题：${title}`);
  return `${CONTEXT_PREFIX}${lines.join('\n')}${CONTEXT_SUFFIX}`;
};

/**
 * 剥掉一个提示段（连同定界符里的说明文字）。
 *
 * 前缀用 **`lastIndexOf`** 定位：提示总是追加在末尾，用户自己的问题里恰好写了
 * 整段前缀时（`indexOf` 会切在用户那句上，把问题切碎、把提示留在正文里），
 * 从**最后**一处开始剥才对。
 *
 * @returns 剥干净的正文与段内容；没有这一段时 `body` 为 `null`。
 */
const stripHintSegment = (content: string, prefix: string, suffix: string): { rest: string; body: string | null } => {
  const prefixIndex = content.lastIndexOf(prefix);
  if (prefixIndex === -1) return { rest: content, body: null };
  const bodyStart = prefixIndex + prefix.length;
  const suffixIndex = content.indexOf(suffix, bodyStart);
  const body = (suffixIndex === -1 ? content.slice(bodyStart) : content.slice(bodyStart, suffixIndex)).trim();
  // 整段（含前后说明文字）都要摘掉 —— 只摘标签会留下半句说明。
  const rest =
    suffixIndex === -1
      ? content.slice(0, prefixIndex)
      : content.slice(0, prefixIndex) + content.slice(suffixIndex + suffix.length);
  return { rest: rest.trim(), body: body || null };
};

/**
 * 拼出这一轮的**全部**隐藏提示（追加到用户消息正文末尾）。
 *
 * 顺序固定：**当前笔记上下文 → 选区**。选区段的结语（「请基于这段选中的内容
 * 完成任务…」）是收尾，放在后面读起来才顺。
 *
 * 两段都拼不出来时返回 `null` —— 调用方据此不改用户原文。
 */
export const buildNoteHints = (parts: {
  selection?: { text: string } | null;
  context?: NoteContext | null;
}): string | null => {
  const segments = [buildNoteContextHint(parts.context), buildNoteSelectionHint(parts.selection)].filter(
    (segment): segment is string => segment !== null
  );
  if (segments.length === 0) return null;
  return segments.join('');
};

/**
 * 从一段（可能带隐藏提示的）用户消息里拆出「问题」与「引用的原文」。
 *
 * - 没带提示 → 原样返回，引用为 `null`；
 * - 带了提示 → 整段剥掉（**界面上不能露出它**）。
 *
 * **剥两段**（选区 + 当前笔记上下文），逐段从后往前剥 —— 提示总是追加在末尾，
 * 后面的段先剥，前面的段才不会被误当成正文留下。
 *
 * **向后兼容**：旧消息只有选区段（没有上下文段）—— 上下文段剥不到时原样跳过，
 * 选区段照常剥出来。
 */
export const parseNoteSelectionHint = (content: string): { question: string; selection: string | null } => {
  const context = stripHintSegment(content, CONTEXT_PREFIX, CONTEXT_SUFFIX);
  const selection = stripHintSegment(context.rest, HINT_PREFIX, HINT_SUFFIX);
  // 两段都没剥到时 —— 原样返回（trim 掉首尾空白，与旧行为一致）。
  return { question: selection.rest.trim(), selection: selection.body };
};
