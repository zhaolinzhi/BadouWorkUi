/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库 id ↔ MCP server id 的换算。
 *
 * **这个 id 后端不解析** —— 它是前端约定的标记，用来在一段输入里标出
 * 「本轮引用了哪个知识库」。后端 AionCore 的 `mcp_resolve.rs` 按
 * `mcp_servers` 表的**真实行 id** 精确匹配（`WHERE id IN (...)`），
 * 收到 `kb-<kbId>` 查不到任何行，会被静默丢弃。
 *
 * 知识库检索真正靠的是 knowledge-server MCP：会话建立时把它的 SSE 快照
 * 内联进 `extra.selected_session_mcp_servers`（后端唯一可靠的挂载通道），
 * 再由 `buildKbTailHint` 告诉模型用 `chat` 工具检索哪个库。
 *
 * 放在共享层是因为两个消费方都要它：主应用的新会话页（用户在输入里
 * @知识库）与知识库微应用的「问知识库」页。
 */

/** 知识库标记 id 的前缀 —— 前端约定，后端不解析。 */
const KB_MCP_ID_PREFIX = 'kb-';

/** 空白字符 —— id 里出现就说明不是合法 id。 */
const ID_BOUNDARY_RE = /\s/;

const checkId = (raw: string): string | null => {
  if (!raw || ID_BOUNDARY_RE.test(raw)) return null;
  return raw;
};

/**
 * 知识库 id → 带 `kb-` 前缀的标记 id。
 *
 * 已经带 `kb-` 前缀的原样返回（幂等），避免重复拼成 `kb-kb-xxx`。
 *
 * 这个 id 后端不解析 —— 它只用于在前端侧标出「本轮引用了哪个知识库」。
 */
export const kbIdToMcpServerId = (kbId: string): string | null => {
  const checked = checkId(kbId);
  if (!checked) return null;
  return checked.startsWith(KB_MCP_ID_PREFIX) ? checked : `${KB_MCP_ID_PREFIX}${checked}`;
};

/**
 * 带 `kb-` 前缀的标记 id → 知识库 id。
 *
 * 不是 `kb-` 开头的 id 返回 `null`（那是普通的 MCP server id）。
 */
export const mcpServerIdToKbId = (serverId: string): string | null => {
  const checked = checkId(serverId);
  if (!checked) return null;
  if (!checked.startsWith(KB_MCP_ID_PREFIX)) return null;
  return checked.slice(KB_MCP_ID_PREFIX.length);
};
