/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的模型列表。
 *
 * 数据源改为主应用的 provider 列表（`mode.listProviders`）—— 与 AI 会话页
 * **同一份数据源**、**同一份过滤规则**，用户在两个入口看到的是同一批模型。
 *
 * 过滤规则走 `getAvailableModels`（主应用 `common/utils/modelCapabilities`）。
 * 那个模块对 `@common/config/storage` 是**纯类型 import**（`import type`），
 * 编译后被擦除 —— 运行时不会把 storage 拖进微应用 bundle。
 */

import { getAvailableModels } from '@common/utils/modelCapabilities';
import { useCallback, useEffect, useState } from 'react';

import { ipcBridge } from '../utils/ipc';

/**
 * 模型下拉里的一项。
 *
 * `id` 必须是**全局唯一**的 —— `KnowledgeBaseModelSelect` 拿它当 React key
 * 与选中值。不同 provider 可能有同名模型，所以用 `providerId::model` 组合，
 * 不能直接拿 provider id 或模型名当 id。
 */
export type KbModelOption = {
  /** 唯一键 —— `providerId::model`。 */
  id: string;
  /** provider id —— 建会话时作为 `model.id`。 */
  providerId: string;
  /** 模型名 —— 建会话时作为 `model.use_model`。 */
  useModel: string;
  /** 展示名。 */
  text: string;
};

export type UseKbModelOptionsResult = {
  options: KbModelOption[];
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export const useKbModelOptions = (): UseKbModelOptionsResult => {
  const [options, setOptions] = useState<KbModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      setLoading(true);
      setError(null);
      try {
        const providers = (await ipcBridge.mode.listProviders.invoke()) ?? [];
        if (cancelled) return;
        const list: KbModelOption[] = [];
        for (const provider of providers) {
          for (const model of getAvailableModels(provider)) {
            list.push({
              id: `${provider.id}::${model}`,
              providerId: provider.id,
              useModel: model,
              text: `${provider.name} · ${model}`,
            });
          }
        }
        setOptions(list);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'failed to load models');
        setOptions([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { options, loading, error, reload };
};

export default useKbModelOptions;
