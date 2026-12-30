/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 转写引擎设置面板：引擎切换、模型列表、下载动作、整理开关。
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LocalAsrModel } from '@common/types/localAsr';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) => (typeof opts?.defaultValue === 'string' ? opts.defaultValue : k),
  }),
}));

import EngineSettingsSection from '../EngineSettingsSection';

const model = (overrides: Partial<LocalAsrModel> = {}): LocalAsrModel => ({
  model_id: 'paraformer-zh-small-2024-03-09',
  display_name: 'Paraformer 中文',
  description: '普通话 + 英文',
  tier: 'default',
  size_bytes: 77_920_048,
  installed: true,
  requires: [],
  ...overrides,
});

const renderPanel = (props: Partial<React.ComponentProps<typeof EngineSettingsSection>> = {}) => {
  const handlers = {
    onEngineChange: vi.fn(),
    onModelSelect: vi.fn(),
    onPolishEnabledChange: vi.fn(),
    onDownloadModel: vi.fn(),
    onDownloadRuntime: vi.fn(),
  };
  render(
    <EngineSettingsSection
      engine='local'
      models={[model()]}
      runtimeInstalled
      runtimeDownloading={false}
      selectedModelId='paraformer-zh-small-2024-03-09'
      polishEnabled
      progress={{}}
      {...handlers}
      {...props}
    />
  );
  return handlers;
};

describe('EngineSettingsSection', () => {
  it('shows the local model list with its size and ready state', () => {
    renderPanel();
    expect(screen.getByText('Paraformer 中文')).toBeTruthy();
    expect(screen.getByText('已就绪')).toBeTruthy();
    expect(screen.getByText('74 MB')).toBeTruthy();
  });

  it('offers a download button for models that are not installed', () => {
    const onDownloadModel = vi.fn();
    renderPanel({
      models: [model({ installed: false, size_bytes: 165_800_000 })],
      selectedModelId: '',
      onDownloadModel,
    });
    const button = screen.getByTestId('asr-download-button-paraformer-zh-small-2024-03-09');
    expect(button).toBeTruthy();
    expect(screen.getByText('158 MB')).toBeTruthy();
  });

  it('reports engine changes', async () => {
    const onEngineChange = vi.fn();
    renderPanel({ onEngineChange });
    // 点 label 文本所在的 Radio —— Arco 的 Radio 把点击转成 onChange。
    await userEvent.click(screen.getByRole('radio', { name: /远程接口/ }));
    expect(onEngineChange).toHaveBeenCalledWith('remote');
  });

  it('hides the model panel when the remote engine is selected', () => {
    renderPanel({ engine: 'remote' });
    expect(screen.queryByText('Paraformer 中文')).toBeNull();
  });

  it('offers runtime installation when the runtime is missing', () => {
    const onDownloadRuntime = vi.fn();
    renderPanel({ runtimeInstalled: false, onDownloadRuntime });
    expect(screen.getByText('安装')).toBeTruthy();
  });

  it('shows download progress while a model is downloading', () => {
    renderPanel({
      models: [model({ installed: false })],
      selectedModelId: '',
      progress: {
        'paraformer-zh-small-2024-03-09': {
          task_id: 'task_1',
          file_name: 'paraformer-zh-small-2024-03-09',
          downloaded_bytes: 50,
          total_bytes: 100,
          status: 'downloading',
        },
      },
    });
    expect(screen.getByTestId('asr-download-paraformer-zh-small-2024-03-09')).toBeTruthy();
  });

  it('toggles the polish option', async () => {
    const onPolishEnabledChange = vi.fn();
    renderPanel({ onPolishEnabledChange });
    await userEvent.click(screen.getByRole('checkbox', { name: /整理为标准中文/ }));
    expect(onPolishEnabledChange).toHaveBeenCalledWith(false);
  });
});
