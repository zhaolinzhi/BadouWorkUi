/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的助手选择：自动挑一个 aionrs 助手，并取它的默认模型。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listAssistants, getAssistant } = vi.hoisted(() => ({
  listAssistants: vi.fn(),
  getAssistant: vi.fn(),
}));

vi.mock('../../utils/ipc', () => ({
  ipcBridge: {
    get assistants() {
      return { list: { invoke: listAssistants }, get: { invoke: getAssistant } };
    },
  },
}));

import { useKbAssistant } from '../useKbAssistant';

beforeEach(() => {
  vi.clearAllMocks();
  getAssistant.mockResolvedValue(null);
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

  it('prefers the internal aionrs assistant — 与 AI 会话的默认助手一致', async () => {
    listAssistants.mockResolvedValue([
      { id: 'a-1', name: '生成的助手', source: 'generated', agent: { type: 'aionrs', source: 'extension' } },
      { id: 'a-2', name: 'Badou Cli', agent: { type: 'aionrs', source: 'internal' } },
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

  it('reads the fixed default model from the assistant detail', async () => {
    listAssistants.mockResolvedValue([{ id: 'a-2', name: 'Badou Cli', agent: { type: 'aionrs' } }]);
    getAssistant.mockResolvedValue({ defaults: { model: { mode: 'fixed', value: 'model-a' } } });
    const { result } = renderHook(() => useKbAssistant());
    await waitFor(() => expect(result.current.defaultModelName).toBe('model-a'));
  });

  it('reads the last used model when the default mode is auto', async () => {
    listAssistants.mockResolvedValue([{ id: 'a-2', name: 'Badou Cli', agent: { type: 'aionrs' } }]);
    getAssistant.mockResolvedValue({
      defaults: { model: { mode: 'auto' } },
      preferences: { last_model_id: 'model-b' },
    });
    const { result } = renderHook(() => useKbAssistant());
    await waitFor(() => expect(result.current.defaultModelName).toBe('model-b'));
  });

  it('keeps the assistant when the detail cannot be read', async () => {
    listAssistants.mockResolvedValue([{ id: 'a-2', name: 'Badou Cli', agent: { type: 'aionrs' } }]);
    getAssistant.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useKbAssistant());
    await waitFor(() => expect(result.current.assistantId).toBe('a-2'));
    expect(result.current.defaultModelName).toBeUndefined();
    expect(result.current.error).toBeNull();
  });
});
