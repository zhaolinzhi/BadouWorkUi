/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的助手选择：自动挑第一个 aionrs 助手。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listAssistants } = vi.hoisted(() => ({ listAssistants: vi.fn() }));

vi.mock('../../utils/ipc', () => ({
  ipcBridge: {
    get assistants() {
      return { list: { invoke: listAssistants } };
    },
  },
}));

import { useKbAssistant } from '../useKbAssistant';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useKbAssistant', () => {
  it('picks the first aionrs assistant', async () => {
    listAssistants.mockResolvedValue([
      { id: 'a-1', name: 'ACP 助手', agent: { type: 'acp' } },
      { id: 'a-2', name: 'BadouWork 管家', agent: { type: 'aionrs' } },
    ]);
    const { result } = renderHook(() => useKbAssistant());
    await waitFor(() => expect(result.current.assistantId).toBe('a-2'));
  });

  it('skips disabled assistants', async () => {
    listAssistants.mockResolvedValue([
      { id: 'a-1', name: '停用的', enabled: false, agent: { type: 'aionrs' } },
      { id: 'a-2', name: '可用的', agent: { type: 'aionrs' } },
    ]);
    const { result } = renderHook(() => useKbAssistant());
    await waitFor(() => expect(result.current.assistantId).toBe('a-2'));
  });

  it('reports an error when there is no aionrs assistant', async () => {
    listAssistants.mockResolvedValue([{ id: 'a-1', name: '只有 ACP', agent: { type: 'acp' } }]);
    const { result } = renderHook(() => useKbAssistant());
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.assistantId).toBeNull();
  });
});
