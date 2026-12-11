/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 删除知识库（知识库首页卡片「更多 → 删除」）。
 *
 * 接口：`POST {AIPAAS_BASE_URL}/project/aiknowledge/aiknowledgebasedelete/delete.do`
 *   - `mdCode` —— 固定 `ai_knowledge_user`
 *   - `ids`    —— 要删的知识库 id（可多个，用逗号分隔）
 *
 * 响应体不参与判断 —— 后端只关心「请求成功」。
 */

import { AIPAAS_BASE_URL } from '../utils/api';
import { emitAuthExpired } from '@aionui/microapp-shared';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppRuntime } from '../AppContext';

const DELETE_URL = `${AIPAAS_BASE_URL}/project/aiknowledge/aiknowledgebasedelete/delete.do`;

/** 接口要求的固定 mdCode。 */
const DELETE_MD_CODE = 'ai_knowledge_user';

export type UseKnowledgeBaseDeleteResult = {
  /** 删除知识库。返回 true = 删除成功。 */
  remove: (knowledgeBaseId: string) => Promise<boolean>;
  /** 删除中。 */
  deleting: boolean;
  /** 最近一次失败的原因（成功时为 null）。 */
  error: string | null;
};

/**
 * 删除知识库。
 */
export const useKnowledgeBaseDelete = (): UseKnowledgeBaseDeleteResult => {
  const { token } = useAppRuntime();
  const { t } = useTranslation();

  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = useCallback(
    async (knowledgeBaseId: string): Promise<boolean> => {
      setError(null);

      if (!token) {
        setError(t('common.failed', { defaultValue: 'Failed' }));
        return false;
      }
      if (!knowledgeBaseId) {
        setError(t('settings.knowledgeBaseDeleteFailed', { defaultValue: '删除失败，请稍后重试' }));
        return false;
      }

      setDeleting(true);
      try {
        const body = new URLSearchParams({
          mdCode: DELETE_MD_CODE,
          ids: knowledgeBaseId,
        }).toString();

        const response = await fetch(DELETE_URL, {
          method: 'POST',
          headers: {
            Token: token,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          credentials: 'include',
          body,
        });

        if (response.status === 401) {
          emitAuthExpired('knowledge-base');
          return false;
        }
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        await response.text();
        return true;
      } catch (err) {
        console.error('[useKnowledgeBaseDelete] failed to delete knowledge base:', err);
        setError(err instanceof Error ? err.message : 'unknown error');
        return false;
      } finally {
        setDeleting(false);
      }
    },
    [t, token]
  );

  return { remove, deleting, error };
};
