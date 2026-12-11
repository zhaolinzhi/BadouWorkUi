/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的助手来源 —— 自动挑一个 aionrs 助手 + 取它的默认模型。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listAssistants, getAssistant } = vi.hoisted(() => ({
  listAssistants: vi.fn(),
  getAssistant: vi.fn(),
}));

vi.mock('../../__qiankun__/ipc', () => ({
  ipcBridge: {
    assistants: {
      list: { invoke: (...args: unknown[]) => listAssistants(...args) },
      get: { invoke: (...args: unknown[]) => getAssistant(...args) },
    },
  },
}));

import { useNotesAiAssistant } from '../useNotesAiAssistant';

describe('useNotesAiAssistant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('挑内置 aionrs 助手（Badou Cli），并取它的固定默认模型', async () => {
    listAssistants.mockResolvedValue([
      { id: 'acp-1', name: 'ACP 助手', agent: { type: 'acp' } },
      { id: 'aionrs-1', name: '普通 aionrs', agent: { type: 'aionrs', source: 'generated' } },
      { id: 'aionrs-0', name: 'Badou Cli', agent: { type: 'aionrs', source: 'internal' } },
    ]);
    getAssistant.mockResolvedValue({ defaults: { model: { mode: 'fixed', value: 'model-x' } } });

    const { result } = renderHook(() => useNotesAiAssistant());

    await waitFor(() => {
      expect(result.current.assistantId).toBe('aionrs-0');
    });
    await waitFor(() => {
      expect(result.current.defaultModelName).toBe('model-x');
    });
    expect(result.current.error).toBeNull();
  });

  it('auto 模式取「上次用的」模型', async () => {
    listAssistants.mockResolvedValue([
      { id: 'aionrs-0', name: 'Badou Cli', agent: { type: 'aionrs', source: 'internal' } },
    ]);
    getAssistant.mockResolvedValue({
      defaults: { model: { mode: 'auto' } },
      preferences: { last_model_id: 'model-y' },
    });

    const { result } = renderHook(() => useNotesAiAssistant());

    await waitFor(() => {
      expect(result.current.defaultModelName).toBe('model-y');
    });
  });

  it('详情拉取失败时保留助手，默认模型置空且不报错', async () => {
    listAssistants.mockResolvedValue([
      { id: 'aionrs-0', name: 'Badou Cli', agent: { type: 'aionrs', source: 'internal' } },
    ]);
    getAssistant.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useNotesAiAssistant());

    await waitFor(() => {
      expect(result.current.assistantId).toBe('aionrs-0');
    });
    expect(result.current.defaultModelName).toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it('一个 aionrs 助手都没有时报错（面板据此禁用发送）', async () => {
    listAssistants.mockResolvedValue([{ id: 'acp-1', name: 'ACP 助手', agent: { type: 'acp' } }]);

    const { result } = renderHook(() => useNotesAiAssistant());

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });
    expect(result.current.assistantId).toBeNull();
  });

  it('reload 会重新拉一次列表', async () => {
    listAssistants.mockResolvedValue([
      { id: 'aionrs-0', name: 'Badou Cli', agent: { type: 'aionrs', source: 'internal' } },
    ]);
    getAssistant.mockResolvedValue(null);

    const { result } = renderHook(() => useNotesAiAssistant());
    await waitFor(() => expect(result.current.assistantId).toBe('aionrs-0'));

    act(() => {
      result.current.reload();
    });

    await waitFor(() => {
      expect(listAssistants).toHaveBeenCalledTimes(2);
    });
  });
});
