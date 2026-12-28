/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桌面的树右键菜单 → 包的 `FileTreeMenuItem[]`。
 *
 * 这里只做两件事：**把 node 翻译成 handler 的参数** + **决定给哪些项**。
 * 动作本身仍在桌面（`ExplorerContainer.tsx` 的 `handleAddToChat` / `handleRename` /
 * `handleDelete` / `handleRemoveFolder` / `handleRevealInFolder` /
 * `handleCopyRelativePath` / `handleCopyAbsolutePath`），本文件不实现任何动作。
 *
 * 复刻 `ExplorerPanel.tsx:306-333` 的现状：
 * - **顺序**：addToChat → 添加到笔记（占位项）→ revealInFolder → copyRelativePath
 *   → copyAbsolutePath → rename → delete → remove；
 * - **运行时门控**：revealInFolder / copyAbsolutePath 只在 Electron 桌面端给
 *   （WebUI 可能跑在远端，没有本地 shell；绝对路径也绝不能暴露给远端）；
 *   addToChat 只在有活跃会话时给；
 * - **节点形态**：pe 根（`relative_path` 为空）不给 rename / delete，给
 *   「从项目移除」（不可移除时置灰）；非根才给 rename / delete。
 *
 * 「添加到笔记」是 2026-12 加的占位项：桌面那份原本由 `ExplorerContainer` 用
 * `contextMenuItems` 回调自带，这里改成**同一批 items** 里的第二项，动作仍由
 * 桌面给的 `onAddToNote` 触发。与桌面现状一致：pe 根是项目绑定而不是内容，
 * 所以根节点不给这一项。
 */

import type { FileTreeMenuItem, FileTreeNode } from '@badouwork/file-workspace';

import type { I18nKey } from '@/renderer/services/i18n';
import { isElectronDesktop } from '@/renderer/utils/platform';

import { keyToRef } from './peRef';

/**
 * 菜单项的文案 key —— 复用桌面那份的同一批 key（`ExplorerPanel.tsx` 的
 * `t(...)` 调用），所以文案不因换包而变。
 *
 * `satisfies Record<string, I18nKey>` 让写错的 key 在编译期就失败。
 */
const MENU_LABEL_KEYS = {
  addToChat: 'conversation.explorer.contextMenu.addToChat',
  addToNote: 'conversation.explorer.contextMenu.addToNote',
  revealInFolder: 'conversation.workspace.contextMenu.openLocation',
  copyRelativePath: 'conversation.explorer.contextMenu.copyRelativePath',
  copyAbsolutePath: 'conversation.explorer.contextMenu.copyAbsolutePath',
  rename: 'conversation.explorer.contextMenu.rename',
  delete: 'common.delete',
  remove: 'conversation.explorer.removeFolder',
} as const satisfies Record<string, I18nKey>;

/**
 * 桌面交给 adapter 的动作与上下文。
 *
 * 各 handler 的签名与 `ExplorerPanel` 的同名 prop 一致 —— 3c 接线时桌面既有的
 * `handleAddToChat` / `handleRename` / … 可以原样传进来。
 *
 * 缺哪个 handler 就少给哪一项（与桌面的 `onXxx && <Menu.Item>` 同一语义）。
 */
export type AionContextMenuHandlers = {
  /** 文案翻译函数（桌面 i18n）。 */
  t: (key: string) => string;
  /**
   * 当前活跃会话 id —— 没有它就不给「添加到对话」（桌面现状同：
   * `onAddToChat={activeConversationId ? handleAddToChat : undefined}`）。
   */
  activeConversationId?: string | null;
  /** 把节点加入当前会话的输入框。 */
  onAddToChat?: (peId: string, relativePath: string, name: string, isFile: boolean) => void;
  /** 「添加到笔记」占位项的动作（真实语义待定，桌面目前只弹一个提示）。 */
  onAddToNote?: (peId: string, relativePath: string, name: string, isFile: boolean) => void;
  /** 在系统文件管理器里显示节点。 */
  onRevealInFolder?: (peId: string, relativePath: string) => void;
  /** 复制节点相对所属 pe 根的路径。 */
  onCopyRelativePath?: (peId: string, relativePath: string, name: string) => void;
  /** 复制节点的绝对路径（仅桌面端）。 */
  onCopyAbsolutePath?: (peId: string, relativePath: string) => void;
  /** 重命名节点。 */
  onRename?: (peId: string, relativePath: string, name: string) => void;
  /** 删除节点。 */
  onDelete?: (peId: string, relativePath: string, name: string) => void;
  /** 把一个 pe 根从项目里移除。 */
  onRemoveRoot?: (peId: string) => void;
};

/**
 * 造一份给包的 `FileTree` 用的 `contextMenuItems` 回调。
 *
 * 返回的函数按节点求值：包在渲染每个节点时调用它，拿到该节点的菜单项。
 * 节点身份从 `node.ref`（peKey 字符串）还原回 `{ pe_id, relative_path }`，
 * 所以桌面 handler 拿到的参数与桌面上手写的那份完全一致。
 */
export const createAionContextMenuItems = (
  handlers: AionContextMenuHandlers
): ((node: FileTreeNode<string>) => FileTreeMenuItem[]) => {
  const { t, activeConversationId } = handlers;

  return (node: FileTreeNode<string>): FileTreeMenuItem[] => {
    const { pe_id: peId, relative_path: relativePath } = keyToRef(node.ref);
    const name = node.name;
    const isFile = node.kind === 'file';
    // 桌面那边用「是不是 pe 根」区分节点形态（`ExplorerPanel` 的 `isRoot`）；
    // 包给的节点里，pe 根的 relative_path 是空串，非根一定带路径。
    const isRoot = relativePath === '';
    // reveal / 绝对路径只在 Electron 桌面端给：WebUI 可能跑在远端机器上，
    // 既没有本地 shell，也不该把绝对路径交出去。
    const desktopOnly = isElectronDesktop();
    const items: FileTreeMenuItem[] = [];

    const {
      onAddToChat,
      onAddToNote,
      onRevealInFolder,
      onCopyRelativePath,
      onCopyAbsolutePath,
      onRename,
      onDelete,
      onRemoveRoot,
    } = handlers;

    if (activeConversationId && onAddToChat) {
      items.push({
        key: 'addToChat',
        label: t(MENU_LABEL_KEYS.addToChat),
        onSelect: () => onAddToChat(peId, relativePath, name, isFile),
      });
    }

    if (!isRoot && onAddToNote) {
      items.push({
        key: 'addToNote',
        label: t(MENU_LABEL_KEYS.addToNote),
        onSelect: () => onAddToNote(peId, relativePath, name, isFile),
      });
    }

    if (desktopOnly && onRevealInFolder) {
      items.push({
        key: 'revealInFolder',
        label: t(MENU_LABEL_KEYS.revealInFolder),
        onSelect: () => onRevealInFolder(peId, relativePath),
      });
    }

    if (onCopyRelativePath) {
      items.push({
        key: 'copyRelativePath',
        label: t(MENU_LABEL_KEYS.copyRelativePath),
        onSelect: () => onCopyRelativePath(peId, relativePath, name),
      });
    }

    if (desktopOnly && onCopyAbsolutePath) {
      items.push({
        key: 'copyAbsolutePath',
        label: t(MENU_LABEL_KEYS.copyAbsolutePath),
        onSelect: () => onCopyAbsolutePath(peId, relativePath),
      });
    }

    if (!isRoot && onRename) {
      items.push({
        key: 'rename',
        label: t(MENU_LABEL_KEYS.rename),
        onSelect: () => onRename(peId, relativePath, name),
      });
    }

    if (!isRoot && onDelete) {
      items.push({
        key: 'delete',
        label: t(MENU_LABEL_KEYS.delete),
        onSelect: () => onDelete(peId, relativePath, name),
      });
    }

    if (isRoot && onRemoveRoot) {
      items.push({
        key: 'remove',
        label: t(MENU_LABEL_KEYS.remove),
        // 能不能移除由包给的根元数据说了算（`meta.removable`）：桌面那边算的是
        // 「是不是 attached 且不是 workspace 根」，同一个事实的两种表述。
        disabled: !node.meta?.removable,
        onSelect: () => onRemoveRoot(peId),
      });
    }

    return items;
  };
};
