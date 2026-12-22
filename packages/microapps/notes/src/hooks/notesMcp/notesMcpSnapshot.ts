/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 笔记 MCP 的**内联 MCP 快照**。
 *
 * 笔记 MCP 与知识库 MCP 同构：**就是一个远端 SSE 链接**。前端不跑本地
 * server、不做进程管理 —— 只在建会话时把这份快照挂上去。
 *
 * 为什么必须内联
 * ===============
 * 后端只有两条挂 MCP 的通道：`selected_mcp_server_ids`（按 `mcp_servers`
 * 表真实行 id 查库）与 `selected_session_mcp_servers`（内联快照，不查库）。
 * 走内联这条：不依赖用户库里有没有那条 MCP 行。
 *
 * 且 **`SendMessageRequest` 没有 `selected_mcp_server_ids` 字段** ——
 * 发消息时挂 MCP 是无效的，只能在建会话时挂。
 *
 * 形状对齐后端 `SessionMcpServer` 的 serde：`{id, name, transport}`。
 */

import type { AiMcpServerSnapshot } from '@aionui/ui';

/**
 * 笔记 MCP 的 SSE 端点。
 *
 * **MCP 服务就绪后改这一行**（连带下面 `SNAPSHOT` 里的 `name` / `id`，
 * 若后端那边有别的约定）。
 *
 * 现在是占位值 —— 灰度开关默认关闭，这个占位 URL 不会被真的请求到。
 */
export const NOTES_SERVER_MCP_URL = 'https://devops.badousoft.com/mcp-client/mcp/notes-server/sse';

/**
 * 内联 MCP 快照 —— 与后端 `SessionMcpServer` 的 serde 形状对齐。
 *
 * `name` 必须是 `notes-server` —— 后端按 name 注入 MCP 配置，
 * 工具引导提示也指名这个工具。
 */
const SNAPSHOT: AiMcpServerSnapshot = {
  id: 'notes-server',
  name: 'notes-server',
  transport: { type: 'sse', url: NOTES_SERVER_MCP_URL },
};

/**
 * 造笔记 MCP 的内联快照。
 *
 * 返回**同一个对象** —— 每次建会话都造一个新对象会让 conversation payload
 * 每次都变（无谓的 diff 与快照抖动）。
 */
export const buildNotesServerSnapshot = (): AiMcpServerSnapshot => SNAPSHOT;
