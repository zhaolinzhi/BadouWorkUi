/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的**多段隐藏提示契约** —— 组装与解析。
 *
 * 隐藏提示是什么
 * ==============
 * 发问时，提示作为一段**给模型看的**内容追加到用户消息正文末尾。用户气泡里
 * 显示的仍然是他自己问的那句话 —— 提示不该出现在界面上。
 *
 * 为什么必须能解析回来
 * ====================
 * 后端持久化的是**发出去的完整原文**（含提示）。刷新页面恢复历史时，若剥不
 * 干净，用户气泡会露出内部标记（界面 bug）。
 *
 * 三段提示
 * ========
 * | 标签               | 内容                           | 何时有       |
 * | ------------------ | ------------------------------ | ------------ |
 * | `note_selection`   | 用户选中的原文                 | 用户划了选区 |
 * | `note_context`     | 当前笔记的 id / title / 笔记本 | MCP 开启     |
 * | `note_mcp`         | 可用工具名与用法               | MCP 开启     |
 *
 * 定界符的形状
 * ============
 * 每段由**一对定界符**圈住，**定界符包含标签之外的说明文字**：
 *
 * ```
 * <前缀说明文字>
 * <标签>
 * 正文
 * </标签>
 * <后缀说明文字>
 * ```
 *
 * 这个形状不是审美选择 —— **只按标签剥会剥不干净**：标签前面那句「以下是用户在
 * 笔记中选中的内容（本次任务的处理对象）：」会留在用户气泡里。定界符必须把
 * 说明文字一起圈进去。
 *
 * 现有的选区段就是这个形态（`notesAiSelection.ts` 改造前的样子），沿用同一套
 * 做法，三段的定界符就都有同一种形状。
 *
 * 格式只有这一处定义
 * ==================
 * build 与 parse 在同一个文件里 —— 提示格式一改，解析跟着变，两边不可能漂移。
 *
 * **选区段的格式逐字锁死**：线上已有会话的历史消息里就是它（见
 * `NOTE_SELECTION_PREFIX` / `NOTE_SELECTION_SUFFIX`），改了就不兼容。
 */

/** 一轮引用 —— 选区原文。 */
export type NoteSelectionSource = { text: string };

/** 当前笔记的元信息 —— **不含正文**。 */
export type NoteContextSource = {
  /** 笔记 id —— MCP 工具按它定位笔记。 */
  id: string;
  /** 笔记标题。 */
  title?: string;
  /** 所属笔记本名。 */
  notebookName?: string;
};

/** 工具引导 —— 工具名清单。 */
export type NoteToolsSource = {
  /** 可用工具名 —— 空则这段不拼。 */
  toolNames: string[];
};

/** 一轮要拼的提示段。 */
export type NoteHintParts = {
  selection?: NoteSelectionSource | null;
  context?: NoteContextSource | null;
  tools?: NoteToolsSource | null;
};

/** 解析回来的结果。 */
export type ParsedNoteHints = {
  /** 用户原话（剥掉全部提示段之后）。 */
  question: string;
  /** 选区原文。 */
  selection: string | null;
  /** 上下文段原文。 */
  context: string | null;
  /** 工具引导段原文。 */
  tools: string | null;
};

/*
 * 选区段 —— **逐字锁死**，线上已有会话的历史消息就是这个格式。
 * 改动会让老会话恢复时露出提示。
 */
const NOTE_SELECTION_PREFIX = '\n以下是用户在笔记中选中的内容（本次任务的处理对象）：\n<note_selection>\n';
const NOTE_SELECTION_SUFFIX =
  '\n</note_selection>\n请基于这段选中的内容完成任务；用户的问题与选区无关时，以用户的问题为准。';

/** 上下文段。 */
const NOTE_CONTEXT_PREFIX = '\n以下是用户当前正在编辑的笔记信息（用于定位本轮处理对象）：\n<note_context>\n';
const NOTE_CONTEXT_SUFFIX = '\n</note_context>\n';

/** 工具引导段。 */
const NOTE_MCP_PREFIX = '\n以下是本轮可用的笔记工具说明：\n<note_mcp>\n';
const NOTE_MCP_SUFFIX = '\n</note_mcp>\n';

/**
 * 剥掉某个定界符圈住的**整段**（含说明文字），并把这一段从正文里摘掉。
 *
 * 返回剥干净的正文（`rest`）与段内容（`body`）—— 逐段剥时要用 `rest` 接着
 * 剥下一段，否则下一段会连着上一段一起留在正文里。
 *
 * 用 **`lastIndexOf(prefix)`** 定位：提示**总是追加在末尾**，用户自己的问题里
 * 恰好写了整段前缀时（`indexOf` 会切在用户那句上，把问题切碎、把提示留在
 * 正文里），从**最后**一处开始剥才对。
 */
const stripSegmentFrom = (content: string, prefix: string, suffix: string): { rest: string; body: string | null } => {
  const prefixIndex = content.lastIndexOf(prefix);
  if (prefixIndex === -1) return { rest: content, body: null };
  const bodyStart = prefixIndex + prefix.length;
  const suffixIndex = content.indexOf(suffix, bodyStart);
  const body = (suffixIndex === -1 ? content.slice(bodyStart) : content.slice(bodyStart, suffixIndex)).trim();
  // 整段（含前缀说明与后缀说明）都要摘掉 —— 只摘标签会留下半句说明文字。
  const rest =
    suffixIndex === -1
      ? content.slice(0, prefixIndex)
      : content.slice(0, prefixIndex) + content.slice(suffixIndex + suffix.length);
  return { rest, body: body || null };
};

/**
 * 拼出选区段。
 *
 * 选区为空时返回 `null` —— 调用方据此不改用户原文。
 */
export const buildNoteSelectionHint = (selection: NoteSelectionSource | null | undefined): string | null => {
  const text = selection?.text?.trim();
  if (!text) return null;
  return `${NOTE_SELECTION_PREFIX}${text}${NOTE_SELECTION_SUFFIX}`;
};

/**
 * 拼出当前笔记的上下文段。
 *
 * **只给元信息**（id / title / 笔记本名）—— **不给正文**：正文靠 MCP 工具按需
 * 查，长笔记整篇塞进每轮上下文既费 token 又与工具能力重复。
 */
export const buildNoteContextHint = (context: NoteContextSource | null | undefined): string | null => {
  if (!context?.id) return null;
  const lines = [`- 笔记 ID：${context.id}`];
  if (context.title?.trim()) lines.push(`- 标题：${context.title.trim()}`);
  if (context.notebookName?.trim()) lines.push(`- 所属笔记本：${context.notebookName.trim()}`);
  return `${NOTE_CONTEXT_PREFIX}${lines.join('\n')}${NOTE_CONTEXT_SUFFIX}`;
};

/**
 * 拼出工具用法引导段。
 *
 * 工具名清单为空时返回 `null`。
 */
export const buildNoteToolsHint = (tools: NoteToolsSource | null | undefined): string | null => {
  const names = tools?.toolNames?.filter((name) => name.trim()) ?? [];
  if (names.length === 0) return null;
  const lines = [
    '你可以使用 notes-server 这个 MCP 工具提供的笔记工具来查询笔记信息。',
    `可用工具：${names.map((name) => `\`${name}\``).join('、')}。`,
  ];
  return `${NOTE_MCP_PREFIX}${lines.join('\n')}${NOTE_MCP_SUFFIX}`;
};

/**
 * 把各段拼成**一整段**隐藏提示（追加到用户消息正文末尾）。
 *
 * 顺序固定：选区 → 上下文 → 工具引导。
 *
 * 一段都拼不出来时返回 `null` —— 调用方据此不改用户原文。
 */
export const buildNoteHintTail = (parts: NoteHintParts): string | null => {
  const segments = [
    buildNoteSelectionHint(parts.selection),
    buildNoteContextHint(parts.context),
    buildNoteToolsHint(parts.tools),
  ].filter((segment): segment is string => segment !== null);
  if (segments.length === 0) return null;
  return segments.join('');
};

/**
 * 从一段（可能带提示的）用户消息里剥出全部提示段。
 *
 * 逐段剥（从后往前）—— 剥完一段用 `rest` 接着剥下一段。
 *
 * - 没带提示 → 原样返回，各段为 `null`；
 * - 带提示 → 全部剥掉，**界面上不能露出它**。
 */
export const parseNoteHints = (content: string): ParsedNoteHints => {
  const tools = stripSegmentFrom(content, NOTE_MCP_PREFIX, NOTE_MCP_SUFFIX);
  const context = stripSegmentFrom(tools.rest, NOTE_CONTEXT_PREFIX, NOTE_CONTEXT_SUFFIX);
  const selection = stripSegmentFrom(context.rest, NOTE_SELECTION_PREFIX, NOTE_SELECTION_SUFFIX);
  return {
    question: selection.rest.trim(),
    selection: selection.body,
    context: context.body,
    tools: tools.body,
  };
};
