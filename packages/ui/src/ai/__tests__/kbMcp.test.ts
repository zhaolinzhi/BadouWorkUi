/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { kbIdToMcpServerId, mcpServerIdToKbId } from '../kb/kbMcp';

/*
 * 注意：这两个函数产出的 `kb-<kbId>` 是**前端约定的标记 id**，后端 AionCore
 * 不解析它 —— 后端按 `mcp_servers` 表的真实行 id 查库，`kb-` 前缀查不到
 * 任何行会被静默丢弃。知识库检索实际靠 knowledge-server 的内联 MCP 快照
 * （见 `kbMcpSnapshot.ts`）。
 */

describe('kbToMcpId', () => {
  it('prefixes a plain id', () => {
    expect(kbIdToMcpServerId('abc')).toBe('kb-abc');
  });
  it('round-trips', () => {
    expect(mcpServerIdToKbId(kbIdToMcpServerId('faq-001'))).toBe('faq-001');
  });
  it('accepts already-prefixed ids (idempotent)', () => {
    expect(kbIdToMcpServerId('kb-abc')).toBe('kb-abc');
  });
  it('rejects empty', () => {
    expect(kbIdToMcpServerId('')).toBeNull();
    expect(mcpServerIdToKbId('')).toBeNull();
  });
  it('rejects ids containing whitespace', () => {
    expect(kbIdToMcpServerId('a b')).toBeNull();
    expect(mcpServerIdToKbId('kb-a b')).toBeNull();
  });
  it('rejects ids that do not start with kb- on the reverse path', () => {
    expect(mcpServerIdToKbId('mcp-foo')).toBeNull();
  });
});
