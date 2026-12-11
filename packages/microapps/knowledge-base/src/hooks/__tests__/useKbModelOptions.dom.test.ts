/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的模型列表：读主应用 provider 列表 + 同一份过滤规则。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listProviders } = vi.hoisted(() => ({ listProviders: vi.fn() }));

vi.mock('../../utils/ipc', () => ({
  ipcBridge: {
    get mode() {
      return { listProviders: { invoke: listProviders } };
    },
  },
}));

import { useKbModelOptions } from '../useKbModelOptions';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useKbModelOptions', () => {
  it('lists the available models of every provider', async () => {
    listProviders.mockResolvedValue([
      { id: 'p-1', name: '厂商一', models: ['model-a', 'model-b'], model_enabled: {} },
      { id: 'p-2', name: '厂商二', models: ['model-c'], model_enabled: {} },
    ]);
    const { result } = renderHook(() => useKbModelOptions());
    await waitFor(() => expect(result.current.options.length).toBeGreaterThan(0));
    expect(result.current.options.map((o) => o.modelName)).toContain('model-a');
    expect(result.current.options.map((o) => o.modelName)).toContain('model-c');
  });

  it('groups the models by provider — 分组标题与 AI 会话一致', async () => {
    listProviders.mockResolvedValue([
      { id: 'p-1', name: '厂商一', models: ['model-a'], model_enabled: {} },
      { id: 'p-2', name: '厂商二', models: ['model-c'], model_enabled: {} },
    ]);
    const { result } = renderHook(() => useKbModelOptions());
    await waitFor(() => expect(result.current.groups.length).toBeGreaterThan(0));
    expect(result.current.groups.map((g) => g.title)).toEqual(['厂商一', '厂商二']);
    expect(result.current.groups[0].models[0].providerId).toBe('p-1');
  });

  it('gives every option a unique id', async () => {
    listProviders.mockResolvedValue([
      { id: 'p-1', name: '厂商一', models: ['model-a'], model_enabled: {} },
      { id: 'p-2', name: '厂商二', models: ['model-a'], model_enabled: {} },
    ]);
    const { result } = renderHook(() => useKbModelOptions());
    await waitFor(() => expect(result.current.options.length).toBeGreaterThan(0));
    const ids = result.current.options.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('p-1::model-a');
    expect(ids).toContain('p-2::model-a');
  });

  it('drops models that are explicitly disabled', async () => {
    listProviders.mockResolvedValue([
      { id: 'p-1', name: '厂商一', models: ['model-a', 'model-b'], model_enabled: { 'model-b': false } },
    ]);
    const { result } = renderHook(() => useKbModelOptions());
    await waitFor(() => expect(result.current.options.length).toBeGreaterThan(0));
    expect(result.current.options.map((o) => o.modelName)).not.toContain('model-b');
  });

  it('reports an error when the list fails', async () => {
    listProviders.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useKbModelOptions());
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.options).toHaveLength(0);
  });
});
