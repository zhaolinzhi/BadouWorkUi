/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useRef } from 'react';
import { emitter } from '@/renderer/utils/emitter';
import { localSelectionItems } from '@/renderer/utils/file/fileSelection';
import { getContentTypeByExtension, isTextFile } from '@renderer/pages/conversation/Preview/fileUtils';
import { resolveLocaleKey } from '@/common/utils';
import { useCurrentConversation } from '@renderer/pages/conversation/explorer/currentConversationStore';
import { usePreviewLauncher } from '@renderer/hooks/file/usePreviewLauncher';
import { writeConversationSendBoxFiles } from '@renderer/hooks/chat/useSendBoxDraft';
import { createConversationForFile } from './createConversationForFile';
import { openFileInConversation } from './openFileInConversation';

/**
 * 系统把文档交给 BadouWork 时的处理入口。
 *
 * 挂在 Layout（app 根）上：这里既在 HashRouter 里（能导航），也在 PreviewProvider
 * 之下（能开预览）。
 *
 * 两条来路：
 *  - `fileOpen.received` —— 应用已经跑着时系统发的事件
 *  - `fileOpen.claimPending` —— 应用冷启动时文件先到、渲染进程后到
 */
export const useFileOpenHandler = (): void => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const currentConversationId = useCurrentConversation();
  const { launchPreview } = usePreviewLauncher();

  /** 已经处理过的路径 —— 事件与 pending 可能送来同一个文件。 */
  const handledPathsRef = useRef<Set<string>>(new Set());
  const currentConversationIdRef = useRef<string | null>(currentConversationId);
  currentConversationIdRef.current = currentConversationId;

  const handlePath = useCallback(
    async (rawPath: string) => {
      if (!rawPath) return;
      if (handledPathsRef.current.has(rawPath)) return;
      handledPathsRef.current.add(rawPath);

      const locale = resolveLocaleKey(i18n.language);

      await openFileInConversation(rawPath, {
        getCurrentConversationId: () => currentConversationIdRef.current,
        getConversationWorkspace: async (conversationId: string) => {
          try {
            const conversation = await ipcBridge.conversation.get.invoke({ id: conversationId });
            const workspace = conversation?.extra?.workspace;
            return typeof workspace === 'string' && workspace ? workspace : null;
          } catch {
            return null;
          }
        },
        createConversation: async (filePath: string) => {
          const created = await createConversationForFile(filePath, locale);
          // 输入框还没挂载 —— 先把文件写进草稿，它挂载时会读到。
          writeConversationSendBoxFiles(created.conversationId, created.agentType, localSelectionItems([filePath]));
          return created.conversationId;
        },
        navigateToConversation: (conversationId: string) => {
          navigate(`/conversation/${conversationId}`);
        },
        openPreview: async (filePath: string) => {
          await launchPreview({
            originalPath: filePath,
            file_name: filePath.split(/[\\/]/).pop(),
            contentType: getContentTypeByExtension(filePath),
            // 文本类（markdown / html / code / csv）可以编辑并保存，其余只读
            editable: isTextFile(filePath),
          });
        },
        attachFileToConversation: (conversationId: string, filePath: string) => {
          // 会话已经挂载时事件能收到；新建会话走的是草稿写入（见上）。
          // 用 append 变体：它按路径去重合并，不会把用户已经选好的文件顶掉。
          // 三个平台各发一次 —— 只有 id 匹配的那个输入框会收。
          const items = localSelectionItems([filePath]);
          emitter.emit('aionrs.selected.file.append', items, conversationId);
          emitter.emit('acp.selected.file.append', items, conversationId);
          emitter.emit('codex.selected.file.append', items, conversationId);
        },
        openWithSystemApp: async (filePath: string) => {
          await ipcBridge.shell.openFile.invoke(filePath);
        },
        notifyFailure: () => {
          Message.error(t('fileOpen.openFailed'));
        },
      });
    },
    [i18n.language, launchPreview, navigate, t]
  );

  useEffect(() => {
    const dispose = ipcBridge.fileOpen.received.on((payload) => {
      void handlePath(payload.path);
    });

    // 冷启动时文件先到、这里后到 —— 把待处理的取回来。
    void ipcBridge.fileOpen.claimPending
      .invoke()
      .then((paths) => {
        for (const path of paths ?? []) void handlePath(path);
      })
      .catch((error) => {
        console.warn('[fileOpen] failed to claim pending documents:', error);
      });

    return dispose;
  }, [handlePath]);
};
