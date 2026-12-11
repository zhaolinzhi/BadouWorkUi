/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 知识库相关的共享层出口。
 */
export { kbIdToMcpServerId, mcpServerIdToKbId } from './kbMcp';

export { buildKnowledgeServerSnapshot, KNOWLEDGE_SERVER_MCP_URL } from './kbMcpSnapshot';
export type { AiMcpServerSnapshot } from './kbMcpSnapshot';

export { buildKbTailHint } from './kbPrompt';
