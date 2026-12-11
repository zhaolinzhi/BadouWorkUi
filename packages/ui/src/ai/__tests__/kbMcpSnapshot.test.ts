/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * knowledge-server 的内联 MCP 快照 —— 后端唯一可靠的挂载通道。
 */
import { describe, expect, it } from 'vitest';

import { KNOWLEDGE_SERVER_MCP_URL, buildKnowledgeServerSnapshot } from '../kb/kbMcpSnapshot';

describe('buildKnowledgeServerSnapshot', () => {
  it('targets the knowledge-server SSE endpoint', () => {
    expect(KNOWLEDGE_SERVER_MCP_URL).toBe('https://devops.badousoft.com/mcp-client/mcp/knowledge-server/sse');
  });

  it('names the server knowledge-server — the backend injects MCP by name', () => {
    const snapshot = buildKnowledgeServerSnapshot();
    expect(snapshot.name).toBe('knowledge-server');
  });

  it('uses the sse transport with the endpoint url', () => {
    const snapshot = buildKnowledgeServerSnapshot();
    expect(snapshot.transport).toEqual({
      type: 'sse',
      url: 'https://devops.badousoft.com/mcp-client/mcp/knowledge-server/sse',
    });
  });

  it('is a stable object so repeated calls do not churn the conversation payload', () => {
    expect(buildKnowledgeServerSnapshot()).toBe(buildKnowledgeServerSnapshot());
  });
});
