/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」的助手来源。
 *
 * 问知识库要建一条 **aionrs** 会话 —— 只有 aionrs 运行时能挂 MCP。
 * 用户不需要多一个助手选择器，这里自动挑列表里第一个可用的 aionrs 助手。
 */

import { useCallback, useEffect, useState } from 'react';

import { ipcBridge } from '../utils/ipc';

export type UseKbAssistantResult = {
  /** 选中的助手 id —— 没有时为 null（页面据此禁用输入框）。 */
  assistantId: string | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export const useKbAssistant = (): UseKbAssistantResult => {
  const [assistantId, setAssistantId] = useState<string | null>(null);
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
        const picked = list.find((item) => item.enabled !== false && item.agent?.type === 'aionrs');
        if (!picked) {
          setAssistantId(null);
          setError('no aionrs assistant available');
          return;
        }
        setAssistantId(picked.id);
      } catch (err) {
        if (cancelled) return;
        setAssistantId(null);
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

  return { assistantId, loading, error, reload };
};

export default useKbAssistant;
