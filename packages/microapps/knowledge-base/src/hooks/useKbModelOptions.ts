/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的模型列表。
 *
 * 数据源与过滤规则都来自主应用：
 *
 * - 数据源：主应用的 provider 列表（`mode.listProviders` → `GET /api/providers`）；
 * - 可用模型判定：`@common/utils/modelCapabilities` 的 `getAvailableModels`；
 * - 分组与过滤：共享层 `@aionui/ui` 的 `buildAiModelGroups`。
 *
 * 与 AI 会话的模型选择器**共用同一份派生逻辑** —— 两个入口必须看到同一批模型，
 * 否则用户在问知识库里选到的模型，AI 会话里可能没有。
 */

import { getAvailableModels } from '@common/utils/modelCapabilities';
import { buildAiModelGroups, type AiModelGroup, type AiModelOption } from '@aionui/ui';
import { useCallback, useEffect, useState } from 'react';

import { ipcBridge } from '../utils/ipc';

export type UseKbModelOptionsResult = {
  /** 按服务商分组的模型 —— 分组标题与 AI 会话一致。 */
  groups: AiModelGroup[];
  /** 拍平后的模型列表（建会话时取 `providerId` + `modelName`）。 */
  options: AiModelOption[];
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export const useKbModelOptions = (): UseKbModelOptionsResult => {
  const [groups, setGroups] = useState<AiModelGroup[]>([]);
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
        setGroups(buildAiModelGroups(providers, getAvailableModels));
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'failed to load models');
        setGroups([]);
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

  const options = groups.flatMap((group) => group.models);

  return { groups, options, loading, error, reload };
};

export default useKbModelOptions;
