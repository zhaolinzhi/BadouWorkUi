/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * knowledge-server 的**内联 MCP 快照**。
 *
 * 为什么必须内联
 * ===============
 * 后端只有两条挂 MCP 的通道：
 *
 * 1. `selected_mcp_server_ids` —— 按 `mcp_servers` 表的**真实行 id** 查库
 *    （`mcp_resolve.rs` 的 `list_by_ids_any`）。要求库里真有这么一条记录。
 * 2. `selected_session_mcp_servers` —— **内联快照** `{id, name, transport}`，
 *    直接转成 MCP 配置注入 session，**不查库**。
 *
 * 「问知识库」走第 2 条：不依赖用户是否已登录过、库里有没有那条 MCP 行。
 *
 * 注意 `SendMessageRequest`（后端）**没有** `selected_mcp_server_ids` 字段 ——
 * 发消息时挂 MCP 是无效的，只能在建会话时挂。
 */

/** knowledge-server 的 SSE 端点。 */
export const KNOWLEDGE_SERVER_MCP_URL = 'https://devops.badousoft.com/mcp-client/mcp/knowledge-server/sse';

/** 内联 MCP 快照 —— 与后端 `SessionMcpServer` 的 serde 形状对齐。 */
export type AiMcpServerSnapshot = {
  id: string;
  name: string;
  transport: {
    type: 'sse' | 'http' | 'streamable_http';
    url: string;
    headers?: Record<string, string>;
  };
};

/**
 * 造 knowledge-server 的内联快照。
 *
 * `name` 必须是 `knowledge-server` —— 后端按 name 注入 MCP 配置，
 * `buildKbTailHint` 的提示也指名这个工具。
 *
 * 返回**同一个对象** —— 每次建会话都造一个新对象会让 conversation payload
 * 每次都变（无谓的 diff 与快照抖动）。
 */
const SNAPSHOT: AiMcpServerSnapshot = {
  id: 'knowledge-server',
  name: 'knowledge-server',
  transport: { type: 'sse', url: KNOWLEDGE_SERVER_MCP_URL },
};

export const buildKnowledgeServerSnapshot = (): AiMcpServerSnapshot => SNAPSHOT;
