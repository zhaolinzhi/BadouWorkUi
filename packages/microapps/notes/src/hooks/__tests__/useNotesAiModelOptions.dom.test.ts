/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的模型列表 —— provider 列表 → 共享层 `buildAiModelGroups`。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listProviders } = vi.hoisted(() => ({ listProviders: vi.fn() }));

vi.mock('../../__qiankun__/ipc', () => ({
  ipcBridge: {
    mode: {
      listProviders: { invoke: (...args: unknown[]) => listProviders(...args) },
    },
  },
}));

import { useNotesAiModelOptions } from '../useNotesAiModelOptions';

describe('useNotesAiModelOptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('按服务商分组返回模型', async () => {
    listProviders.mockResolvedValue([{ id: 'p-1', name: '厂商一', models: ['model-a', 'model-b'] }]);

    const { result } = renderHook(() => useNotesAiModelOptions());

    await waitFor(() => {
      expect(result.current.groups.length).toBeGreaterThan(0);
    });
    expect(result.current.options.map((option) => option.id)).toContain('p-1::model-a');
  });

  it('provider 列表拉取失败时给出错误，列表为空', async () => {
    listProviders.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useNotesAiModelOptions());

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });
    expect(result.current.groups).toEqual([]);
  });
});
