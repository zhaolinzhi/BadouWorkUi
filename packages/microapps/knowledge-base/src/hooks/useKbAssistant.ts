/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的助手来源。
 *
 * 问知识库要建一条 **aionrs** 会话 —— 只有 aionrs 运行时能挂 MCP。
 * 用户不需要多一个助手选择器，这里自动挑一个 aionrs 助手。
 *
 * 挑法与主应用 AI 会话一致（`common` 里的 `pickDefaultAionrsAssistantSelectionKey`）：
 * 优先 Badou Cli（内置 aionrs 运行时），其次生成出来的 aionrs 助手，
 * 再次任意 aionrs 助手 —— 兜底不挑 ACP 助手，那类助手挂不了 MCP。
 */

import {
  pickDefaultAionrsAssistantSelectionKey,
  resolveAssistantDefaultModelId,
} from '@common/types/agent/assistantTypes';
import { useCallback, useEffect, useState } from 'react';

import { ipcBridge } from '../utils/ipc';

export type UseKbAssistantResult = {
  /** 选中的助手 id —— 没有时为 null（页面据此禁用输入框）。 */
  assistantId: string | null;
  /**
   * 助手配置的默认模型（模型名，不带 provider 前缀）。
   *
   * 与 AI 会话同一份规则（`common` 里的 `resolveAssistantDefaultModelId`）：
   * `fixed` 取配置值，`auto` 取上次用的那个。没有就退回模型列表第一项。
   */
  defaultModelName?: string;
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export const useKbAssistant = (): UseKbAssistantResult => {
  const [assistantId, setAssistantId] = useState<string | null>(null);
  const [defaultModelName, setDefaultModelName] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      setLoading(true);
      setError(null);
      try {
        const list = (await ipcBridge.assistants.list.invoke()) ?? [];
        if (cancelled) return;
        const pickedId = pickDefaultAionrsAssistantSelectionKey(list);
        if (!pickedId) {
          setAssistantId(null);
          setDefaultModelName(undefined);
          setError('no aionrs assistant available');
          return;
        }
        setAssistantId(pickedId);

        /*
         * 默认模型记在**详情**里（列表接口不给 `defaults` / `preferences`）。
         * 拿不到详情不算错 —— 没有默认模型就退回模型列表第一项。
         */
        try {
          const detail = await ipcBridge.assistants.get.invoke({ id: pickedId });
          if (cancelled) return;
          setDefaultModelName(resolveAssistantDefaultModelId(detail));
        } catch {
          if (!cancelled) setDefaultModelName(undefined);
        }
      } catch (err) {
        if (cancelled) return;
        setAssistantId(null);
        setDefaultModelName(undefined);
        setError(err instanceof Error ? err.message : 'failed to load assistants');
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

  return { assistantId, defaultModelName, loading, error, reload };
};

export default useKbAssistant;
