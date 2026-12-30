/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isPathInside } from '@/common/utils/fileAssociations';

/**
 * 打开一个文件所需要的全部外部能力。
 *
 * 依赖注入而不是直接调 `ipcBridge` —— 这样这段决策逻辑可以在 node 环境里
 * 直接测，不必拉起 React，也不必 mock 整个 bridge。
 */
export type FileOpenDeps = {
  /** 当前活动会话 id；没有会话时返回 null。 */
  getCurrentConversationId: () => string | null;
  /** 读取会话的工作区目录；读不到返回 null。 */
  getConversationWorkspace: (conversationId: string) => Promise<string | null>;
  /** 以文件所在目录为工作区建一个新会话，返回新会话 id。 */
  createConversation: (filePath: string) => Promise<string>;
  /** 导航到指定会话。 */
  navigateToConversation: (conversationId: string) => void;
  /** 在会话里打开该文件的预览。 */
  openPreview: (filePath: string) => Promise<void>;
  /** 把文件附加到会话的输入框。 */
  attachFileToConversation: (conversationId: string, filePath: string) => void;
  /** 兜底：用系统默认应用打开这个文件。 */
  openWithSystemApp: (filePath: string) => Promise<void>;
  /** 失败提示。 */
  notifyFailure: (filePath: string) => void;
};

export type FileOpenOutcome =
  | { kind: 'reused'; conversationId: string }
  | { kind: 'created'; conversationId: string }
  | { kind: 'failed' };

/**
 * 打开一个被系统交给我们的文件。
 *
 * 决策：
 *  - 当前会话的工作区已经装着这个文件 → 复用当前会话（不制造会话垃圾）
 *  - 否则 → 以文件所在目录为工作区新建会话
 *  - 任何一步失败 → 用系统默认应用打开，**不吞掉这次打开**：用户双击了文件，
 *    就一定要看到文件打开，哪怕是在别的应用里
 */
export const openFileInConversation = async (filePath: string, deps: FileOpenDeps): Promise<FileOpenOutcome> => {
  try {
    const currentConversationId = deps.getCurrentConversationId();
    if (currentConversationId) {
      const workspace = await deps.getConversationWorkspace(currentConversationId);
      if (workspace && isPathInside(filePath, workspace)) {
        await deps.openPreview(filePath);
        deps.attachFileToConversation(currentConversationId, filePath);
        return { kind: 'reused', conversationId: currentConversationId };
      }
    }

    const conversationId = await deps.createConversation(filePath);
    deps.attachFileToConversation(conversationId, filePath);
    deps.navigateToConversation(conversationId);
    await deps.openPreview(filePath);
    return { kind: 'created', conversationId };
  } catch (error) {
    console.error('[fileOpen] failed to open the document:', error);
    deps.notifyFailure(filePath);
    try {
      await deps.openWithSystemApp(filePath);
    } catch (fallbackError) {
      console.error('[fileOpen] the system fallback also failed:', fallbackError);
    }
    return { kind: 'failed' };
  }
};
