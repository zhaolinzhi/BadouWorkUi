/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库 ↔ MCP server id 的换算。
 *
 * 知识库在 MCP 侧不是真实的 server，而是**虚拟 id** `kb-<kbId>`：
 * 后端（aioncore）认得这个前缀，会据此起 knowledge-server 并把它绑到
 * 指定的库上。前端只负责拼/拆这个 id。
 *
 * 放在共享层是因为两个消费方都要它：主应用的新会话页（用户在输入里
 * @知识库）与知识库微应用的「问知识库」页（显式挂 `kb-<kbId>`）。
 */

/** 知识库虚拟 MCP server id 的前缀。 */
const KB_MCP_ID_PREFIX = 'kb-';

/** 空白字符 —— id 里出现就说明不是合法 id。 */
const ID_BOUNDARY_RE = /\s/;

const checkId = (raw: string): string | null => {
  if (!raw || ID_BOUNDARY_RE.test(raw)) return null;
  return raw;
};

/**
 * 知识库 id → MCP server id。
 *
 * 已经带 `kb-` 前缀的原样返回（幂等），避免重复拼成 `kb-kb-xxx`。
 */
export const kbIdToMcpServerId = (kbId: string): string | null => {
  const checked = checkId(kbId);
  if (!checked) return null;
  return checked.startsWith(KB_MCP_ID_PREFIX) ? checked : `${KB_MCP_ID_PREFIX}${checked}`;
};

/**
 * MCP server id → 知识库 id。
 *
 * 不是 `kb-` 开头的 id 返回 `null`（那是普通的 MCP server）。
 */
export const mcpServerIdToKbId = (serverId: string): string | null => {
  const checked = checkId(serverId);
  if (!checked) return null;
  if (!checked.startsWith(KB_MCP_ID_PREFIX)) return null;
  return checked.slice(KB_MCP_ID_PREFIX.length);
};
