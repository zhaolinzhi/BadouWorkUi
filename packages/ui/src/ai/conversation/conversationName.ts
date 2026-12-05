/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 会话名（conversation name）的派生 —— 建会话时用。
 *
 * 两个入口建会话时都得给会话起名：主应用的新会话页、知识库微应用的
 * 「问知识库」。起的名字会显示在左侧会话列表里 —— 那里显示一串 id 的话，
 * 用户完全看不出这条会话问的是什么。
 *
 * 规则：**会话名来自用户发送的第一条消息**。
 *
 * - 能派生出合适的标题就用它 —— 取第一行、去掉行首的 markdown 标记、
 *   归一空白、限长（与主应用「自动标题」同一份规则）；
 * - 派不出就用消息本身 —— 那也已经比一串 id 好；
 * - 连消息都没有就不给名字，由后端用它的默认标题。
 *
 * 只放纯函数：不碰 React、不发请求、不读全局状态 —— 共享层因此不必
 * 依赖主应用（见 `@aionui/ui` 的依赖方向约束）。
 */

/** 会话名长度上限 —— 侧栏一行放不下更多。 */
const CONVERSATION_NAME_MAX_LENGTH = 50;

/**
 * 从一段正文派生会话名。
 *
 * 取第一行 → 去掉行首的 markdown 标记（`#`、`-`、`*`、`1.`、`>`）→
 * 归一空白 → 截断。派生不出可用名字时返回 null。
 *
 * 正文里的 `<think>` 块不归这里管 —— 那是主应用渲染层的事；建会话时
 * 拿到的是用户刚敲的原文，不含思考块。
 */
export const deriveConversationName = (content: string): string | null => {
  const firstLine = content
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && line !== '```');

  const normalized = (firstLine ?? '')
    .replace(/^[#>*\-\d.\s]+/u, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CONVERSATION_NAME_MAX_LENGTH);

  return normalized || null;
};

/**
 * 建会话时用的会话名。
 *
 * @param firstMessage 用户发送的第一条消息 —— 会话名的来源。
 * @returns 派生出标题就用标题；派生不出就用消息本身；消息也没有时返回
 *   undefined（建会话时不带 name，由后端用它的默认标题）。
 */
export const buildConversationName = (firstMessage: string | null | undefined): string | undefined => {
  const content = firstMessage ?? '';
  return deriveConversationName(content) ?? (content.trim() || undefined);
};
