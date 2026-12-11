/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库 id ↔ MCP server id 换算的**桌面侧转发口**。
 *
 * 实现收敛在共享层 `packages/ui/src/ai/kb/kbMcp.ts`（主应用与知识库微应用都要用）。
 *
 * 注意：产出的 `kb-<kbId>` 是**前端约定的标记 id**，后端 AionCore 不解析它 ——
 * 后端按 `mcp_servers` 表的真实行 id 查库，`kb-` 前缀查不到行会被静默丢弃。
 */

export { kbIdToMcpServerId, mcpServerIdToKbId } from '@aionui/ui';
