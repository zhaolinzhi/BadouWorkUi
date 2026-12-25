/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Dropdown, Menu } from '@arco-design/web-react';
import React, { useCallback, useMemo } from 'react';
import type { FileTreeMenuItem } from '../../core/types';

export type FileTreeContextMenuProps = {
  /** 菜单项。空数组 = 不渲染菜单（也不弹层）。 */
  items: FileTreeMenuItem[];
  /**
   * 菜单项被点击（**观察**回调，可选）。
   *
   * 包按「点的那一项」分发：重复 `key` 也能精确命中 —— 传的是该项本身和它的下标。
   *
   * 它与项自带的 `onSelect` **都会触发**（不是二选一）：项自己的回调负责干活，
   * 这里负责让宿主统一收口（例如统一关菜单 / 统一记账）。
   */
  onSelect?: (item: FileTreeMenuItem, index: number) => void;
  /** 触发器（整行标题）。 */
  children: React.ReactNode;
};

/**
 * 右键菜单容器。
 *
 * 包内**唯一**碰 Arco Menu 的地方 —— 宿主只管给 items，不必碰 Arco。
 *
 * 三件宿主不必操心的事都在这里：
 *
 * 1. **冒泡守卫**。Arco 把 droplist 渲染成 Dropdown 的 React 子节点，而 Dropdown
 *    本身又嵌在树节点的 onClick(select) 元素里 —— 菜单项的点击会沿 React 树
 *    冒泡进节点的 select 处理器（进而打开预览）。所以 `onClickMenuItem` 的第一
 *    件事是 `stopPropagation`。
 *
 *    **守卫必须写在 `onClickMenuItem` 里、不能在 `<Menu>` 外包 wrapper div**：
 *    Arco 只在 `<Menu>` 是 droplist 的**直接**子节点时应用紧凑的 dropdown-menu
 *    样式；包一层 div 就退化成侧栏导航那种 40px 行高的菜单。
 *
 * 2. **紧凑样式**。Arco 默认给 dropdown-menu 加 200px 高度帽 + `overflow:auto`
 *    （菜单项一多就出滚动条）。这里用内联 style 压掉 —— 实测内联 style 能压过
 *    Arco 那条规则（computed 值就是 `none` / `visible`）。不用全局样式表：
 *    弹层挂在 body 下，不在包的 CSS Module 作用域内，module.css 匹配不到。
 *
 * 3. **按点击的那一项分发**。菜单项的 key 用 `custom:<index>:<item.key>` ——
 *    索引定位，宿主给重复 key 也不会串项（只按 key 查会命中第一项）。
 */
export const FileTreeContextMenu: React.FC<FileTreeContextMenuProps> = ({ items, onSelect, children }) => {
  const handleClickMenuItem = useCallback(
    (menuKey: string, event: { stopPropagation?: () => void }) => {
      // 见上文第 1 点：必须在菜单级 handler 里挡，不能包 wrapper div。
      event?.stopPropagation?.();
      const index = Number(menuKey.slice('custom:'.length).split(':', 1)[0]);
      if (!Number.isInteger(index)) return;
      const item = items[index];
      /**
       * `item.disabled` 这道判断是**冗余但无害的防御**：今天「一次点击只回调一次」
       * 主要靠 Arco —— 它的 `Menu.Item` 在 `disabled` 时自己就不调
       * `onClickMenuItem`（`menuItemClickHandler` 里有 `if (!disabled)` 守卫），
       * 而下面的 `<Menu.Item disabled={...}>` 也已经把禁用态传过去了。
       *
       * 留着。Arco 的 `disabled` 语义是实现细节，将来它改了这层，这里就承重了
       * （与 `FileTree.tsx` 里 `dropPropsFor` 的 `stopPropagation` 同款理由）。
       */
      if (!item || item.disabled) return;
      item.onSelect?.();
      onSelect?.(item, index);
    },
    [items, onSelect]
  );

  const droplist = useMemo(
    () => (
      <Menu style={{ maxHeight: 'none', overflow: 'visible' }} onClickMenuItem={handleClickMenuItem}>
        {items.map((item, index) => (
          <Menu.Item key={`custom:${index}:${item.key}`} disabled={item.disabled}>
            {item.label}
          </Menu.Item>
        ))}
      </Menu>
    ),
    [items, handleClickMenuItem]
  );

  // 没有菜单项就不套 Dropdown —— 右击不弹层，也不产生任何多余的 DOM。
  if (items.length === 0) return <>{children}</>;

  return (
    <Dropdown trigger='contextMenu' position='bl' droplist={droplist}>
      {children}
    </Dropdown>
  );
};
