/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库问答的模型列表。
 *
 * 接口：`{AIPAAS_BASE_URL}/project/llm/config/aillmconfiglist/listAiLlmConfigCode`
 *   - 鉴权：`Token` 头（与知识库其它接口一致）
 *   - 响应：数组 `[{ id, text }]` —— `id` 是模型 code，`text` 是展示名
 *
 * 方法说明
 * ========
 * 这是只读列表接口，但 AIPaaS 这套接口 GET / POST 都有过（读列表用 GET、
 * 动数据的用 POST）。仓库里没有这个接口的先例，接口本身在未鉴权时对 GET 和
 * POST 都返回 401（鉴权在方法路由之前），所以没法靠探测区分。
 *
 * 这里先试 GET，收到 405（方法不允许）再回落 POST，并记住哪个能用 ——
 * 猜错方法的话，下拉会是空的，功能等于没做。
 */

import { emitAuthExpired } from '@aionui/microapp-shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppRuntime } from '../AppContext';
import { AIPAAS_BASE_URL } from '../utils/api';

/** 模型下拉里的一项。 */
export type KbModelOption = {
  /** 模型 code —— 发给后端时用它。 */
  id: string;
  /** 展示名。 */
  text: string;
};

const MODEL_OPTIONS_URL = `${AIPAAS_BASE_URL}/project/llm/config/aillmconfiglist/listAiLlmConfigCode`;

/** 响应可能是数组本身，也可能裹在 `{ data: [...] }` 里 —— 两种都认。 */
const toOptions = (payload: unknown): KbModelOption[] => {
  const raw = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown } | null)?.data)
      ? ((payload as { data: unknown[] }).data as unknown[])
      : [];
  return raw
    .map((item) => {
      const entry = item as { id?: unknown; text?: unknown };
      const id = typeof entry?.id === 'string' ? entry.id : '';
      const text = typeof entry?.text === 'string' ? entry.text : '';
      return { id, text: text || id };
    })
    .filter((option) => option.id !== '');
};

export type UseKbModelOptionsResult = {
  options: KbModelOption[];
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export const useKbModelOptions = (): UseKbModelOptionsResult => {
  const { token } = useAppRuntime();
  const [options, setOptions] = useState<KbModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 记住上次用通的方法 —— 换个页面回来就不用再猜一遍。 */
  const methodRef = useRef<'GET' | 'POST'>('GET');
  /** 请求序号：晚到的旧响应直接丢掉。 */
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    const authToken = token;
    if (!authToken) return;
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);

    const request = async (method: 'GET' | 'POST'): Promise<Response> =>
      fetch(MODEL_OPTIONS_URL, {
        method,
        headers: { Token: authToken },
        credentials: 'include',
      });

    try {
      let response = await request(methodRef.current);
      // 方法不对（405）就换一种再试 —— 见文件头的说明。
      if (response.status === 405) {
        methodRef.current = methodRef.current === 'GET' ? 'POST' : 'GET';
        response = await request(methodRef.current);
      }
      if (seq !== seqRef.current) return;

      if (response.status === 401) {
        emitAuthExpired('knowledge-base');
        return;
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      if (seq !== seqRef.current) return;
      if (text.trim() === '') {
        setOptions([]);
        return;
      }
      setOptions(toOptions(JSON.parse(text)));
    } catch (err) {
      if (seq !== seqRef.current) return;
      console.error('[useKbModelOptions] failed to load model options:', err);
      setError(err instanceof Error ? err.message : 'unknown error');
      setOptions([]);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return { options, loading, error, reload: () => void load() };
};
