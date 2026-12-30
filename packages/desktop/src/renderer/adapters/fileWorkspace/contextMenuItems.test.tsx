/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桌面的树右键菜单 → 包的 `FileTreeMenuItem[]`。
 *
 * 这里钉住三件事：**顺序**、**运行时门控**、**节点形态**（pe 根 vs 非根），
 * 再加一件：**onSelect 触发的 handler 拿到的参数**必须与桌面上手写的那份一致。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileTreeNode } from '@badouwork/file-workspace';

import { createAionContextMenuItems, type AionContextMenuHandlers } from './contextMenuItems';
import { peKey } from './peRef';

/** 运行时门控的开关：`isElectronDesktop()` 在用例里被它驱动。 */
const runtime = vi.hoisted(() => ({ desktop: true }));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => runtime.desktop,
}));

/** 桌面上那 8 项可能的顺序（`ExplorerPanel.tsx:306-333`）。 */
const CANONICAL_ORDER = [
  'addToChat',
  'addToNote',
  'revealInFolder',
  'copyRelativePath',
  'copyAbsolutePath',
  'rename',
  'delete',
  'remove',
] as const;

const fileNode = (over: Partial<FileTreeNode<string>> = {}): FileTreeNode<string> => ({
  ref: peKey('peA', 'src/app.ts'),
  name: 'app.ts',
  kind: 'file',
  ...over,
});

/** pe 根：relative_path 为空，且带根元数据（`removable` 由桌面算好）。 */
const rootNode = (removable: boolean): FileTreeNode<string> => ({
  ref: peKey('peA', ''),
  name: 'projectA',
  kind: 'dir',
  meta: { removable },
});

const createHandlers = (over: Partial<AionContextMenuHandlers> = {}): AionContextMenuHandlers => ({
  // 文案直接回显 key —— 这样用例断言的是「用了哪条 i18n key」。
  t: (key: string) => key,
  activeConversationId: 'conv-1',
  onAddToChat: vi.fn(),
  onAddToNote: vi.fn(),
  onRevealInFolder: vi.fn(),
  onCopyRelativePath: vi.fn(),
  onCopyAbsolutePath: vi.fn(),
  onRename: vi.fn(),
  onDelete: vi.fn(),
  onRemoveRoot: vi.fn(),
  ...over,
});

const keysOf = (items: { key: string }[]): string[] => items.map((item) => item.key);

describe('createAionContextMenuItems', () => {
  beforeEach(() => {
    runtime.desktop = true;
  });

  describe('顺序', () => {
    it('非根节点：按桌面的顺序给出各项', () => {
      const items = createAionContextMenuItems(createHandlers())(fileNode());

      expect(keysOf(items)).toEqual([
        'addToChat',
        'addToNote',
        'revealInFolder',
        'copyRelativePath',
        'copyAbsolutePath',
        'rename',
        'delete',
      ]);
    });

    it('pe 根：没有 rename/delete，改为「从项目移除」', () => {
      const items = createAionContextMenuItems(createHandlers())(rootNode(true));

      expect(keysOf(items)).toEqual(['addToChat', 'revealInFolder', 'copyRelativePath', 'copyAbsolutePath', 'remove']);
    });

    it('8 项的规范顺序在两种节点形态下都成立', () => {
      const build = createAionContextMenuItems(createHandlers());

      const all = [...keysOf(build(fileNode())), ...keysOf(build(rootNode(true)))];
      const rank = (key: string): number => CANONICAL_ORDER.indexOf(key as never);
      expect([...new Set(all)].toSorted((a, b) => rank(a) - rank(b))).toEqual([...CANONICAL_ORDER]);
    });

    it('文案用的是桌面那一批 i18n key', () => {
      const items = createAionContextMenuItems(createHandlers())(fileNode());

      expect(items.map((item) => item.label)).toEqual([
        'conversation.explorer.contextMenu.addToChat',
        'conversation.explorer.contextMenu.addToNote',
        'conversation.workspace.contextMenu.openLocation',
        'conversation.explorer.contextMenu.copyRelativePath',
        'conversation.explorer.contextMenu.copyAbsolutePath',
        'conversation.explorer.contextMenu.rename',
        'common.delete',
      ]);
    });
  });

  describe('运行时门控', () => {
    it('非 Electron 桌面端：不给 revealInFolder 与 copyAbsolutePath', () => {
      runtime.desktop = false;

      const items = createAionContextMenuItems(createHandlers())(fileNode());

      expect(keysOf(items)).not.toContain('revealInFolder');
      expect(keysOf(items)).not.toContain('copyAbsolutePath');
      expect(keysOf(items)).toEqual(['addToChat', 'addToNote', 'copyRelativePath', 'rename', 'delete']);
    });

    it('没有活跃会话：不给 addToChat', () => {
      const items = createAionContextMenuItems(createHandlers({ activeConversationId: null }))(fileNode());

      expect(keysOf(items)).not.toContain('addToChat');
    });

    it('没有活跃会话：其余各项照给', () => {
      const items = createAionContextMenuItems(createHandlers({ activeConversationId: null }))(fileNode());

      expect(keysOf(items)).toEqual([
        'addToNote',
        'revealInFolder',
        'copyRelativePath',
        'copyAbsolutePath',
        'rename',
        'delete',
      ]);
    });
  });

  describe('节点形态', () => {
    it('pe 根：给「从项目移除」且 removable 时可点', () => {
      const items = createAionContextMenuItems(createHandlers())(rootNode(true));

      const remove = items.find((item) => item.key === 'remove');
      expect(remove).toBeDefined();
      expect(remove?.disabled).toBe(false);
    });

    it('pe 根：不可移除时「从项目移除」置灰', () => {
      const items = createAionContextMenuItems(createHandlers())(rootNode(false));

      expect(items.find((item) => item.key === 'remove')?.disabled).toBe(true);
    });

    it('非根节点：给 rename / delete，不给「从项目移除」', () => {
      const items = createAionContextMenuItems(createHandlers())(fileNode());

      expect(keysOf(items)).toContain('rename');
      expect(keysOf(items)).toContain('delete');
      expect(keysOf(items)).not.toContain('remove');
    });
  });

  describe('onSelect 的参数', () => {
    it('把 node 还原成 pe_id / relative_path 再交给 handler', () => {
      const handlers = createHandlers();
      const items = createAionContextMenuItems(handlers)(fileNode());

      items.find((item) => item.key === 'addToChat')?.onSelect?.();

      expect(handlers.onAddToChat).toHaveBeenCalledWith('peA', 'src/app.ts', 'app.ts', true);
    });

    it('rename / delete 带上 name', () => {
      const handlers = createHandlers();
      const items = createAionContextMenuItems(handlers)(fileNode());

      items.find((item) => item.key === 'rename')?.onSelect?.();
      items.find((item) => item.key === 'delete')?.onSelect?.();

      expect(handlers.onRename).toHaveBeenCalledWith('peA', 'src/app.ts', 'app.ts');
      expect(handlers.onDelete).toHaveBeenCalledWith('peA', 'src/app.ts', 'app.ts');
    });

    it('目录节点：isFile 为 false', () => {
      const handlers = createHandlers();
      const items = createAionContextMenuItems(handlers)(fileNode({ kind: 'dir', name: 'lib' }));

      items.find((item) => item.key === 'addToChat')?.onSelect?.();

      expect(handlers.onAddToChat).toHaveBeenCalledWith('peA', 'src/app.ts', 'lib', false);
    });

    it('「从项目移除」只带 pe_id', () => {
      const handlers = createHandlers();
      const items = createAionContextMenuItems(handlers)(rootNode(true));

      items.find((item) => item.key === 'remove')?.onSelect?.();

      expect(handlers.onRemoveRoot).toHaveBeenCalledWith('peA');
    });

    it('复制相对路径带 name，reveal / 复制绝对路径不带', () => {
      const handlers = createHandlers();
      const items = createAionContextMenuItems(handlers)(fileNode());

      items.find((item) => item.key === 'copyRelativePath')?.onSelect?.();
      items.find((item) => item.key === 'revealInFolder')?.onSelect?.();
      items.find((item) => item.key === 'copyAbsolutePath')?.onSelect?.();

      expect(handlers.onCopyRelativePath).toHaveBeenCalledWith('peA', 'src/app.ts', 'app.ts');
      expect(handlers.onRevealInFolder).toHaveBeenCalledWith('peA', 'src/app.ts');
      expect(handlers.onCopyAbsolutePath).toHaveBeenCalledWith('peA', 'src/app.ts');
    });
  });

  describe('缺 handler', () => {
    it('没有给 handler 的项一律不给', () => {
      const items = createAionContextMenuItems(
        createHandlers({ onAddToNote: undefined, onCopyAbsolutePath: undefined, onDelete: undefined })
      )(fileNode());

      expect(keysOf(items)).toEqual(['addToChat', 'revealInFolder', 'copyRelativePath', 'rename']);
    });
  });
});
