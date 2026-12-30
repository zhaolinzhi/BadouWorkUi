/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Dropdown, Menu } from '@arco-design/web-react';
import type { DropdownProps } from '@arco-design/web-react';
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
  /**
   * 触发方式。
   *
   * - `contextMenu`（默认）：右击触发。桌面 / WebUI 通用。
   * - `click`：点触发器触发。**浏览器里没有右击语义时**用（桌面的 WebUI 形态
   *   是行尾的「⋯」按钮）。
   * - `both`：两者都触发。
   *
   * 注意：`click` 形态下**触发器就是 `children`**。若 `children` 是整行标题，
   * 「点标题弹菜单」会与「点标题选中 / 展开节点」冲突 —— 所以 `FileTree` **不**
   * 给整行接点击触发，宿主要接就把它套在行尾的按钮上。
   */
  trigger?: 'contextMenu' | 'click' | 'both';
};

/**
 * 右键菜单容器。
 *
 * 包内**唯一**碰 Arco Menu 的地方 —— 宿主只管给 items，不必碰 Arco。
 *
 * 三件宿主不必操心的事都在这里：
 *
 * 1. **冒泡守卫**。Arco 把 droplist 渲染成 Dropdown 的 React 子节点（portal），
 *    而 Dropdown 本身又嵌在树节点的 onClick(select) 元素里 —— 菜单项的点击会
 *    沿 **React 组件树**冒泡进节点的 select 处理器（进而打开预览）。
 *    portal 挂在哪里不影响这件事：React 的事件按组件树冒泡，不按 DOM 位置。
 *
 *    守卫**分两层**，缺一不可：
 *
 *    - `<Menu>` 根 div 的 `onClick`：**兜底**。Arco 的 `Menu.Item` 在 `disabled`
 *      时**根本不调** `onClickMenuItem`（`menu/item.js` 的 `menuItemClickHandler`
 *      里有 `if (!disabled)` 守卫），所以只写在菜单级 handler 里的
 *      `stopPropagation` 对禁用项**一次都不生效** —— 点灰的菜单项照样会冒泡
 *      进 select 处理器（选中节点、打开预览）。菜单根 div 的 `onClick` 是
 *      **冒泡阶段**的 handler，禁用项的点击照样会走到它。
 *    - `onClickMenuItem` 的第一行：**就近拦截**。它跑在菜单项自己的 onClick
 *      里，早于根 div 的 handler。
 *
 *    两层都用**冒泡阶段**（不是 `onClickCapture`）：捕获阶段就
 *    `stopPropagation` 会把菜单项自己的 onClick 一起挡掉，启用项就点不动了。
 *
 *    **守卫不能靠「在 `<Menu>` 外包 wrapper div」实现**：Arco 的 Dropdown 只在
 *    `<Menu>` 是 droplist 的**直接**子节点时才 clone 它并换上紧凑的
 *    `arco-dropdown-menu` 前缀；包一层 div 后 Menu 仍是 `arco-menu` 前缀，
 *    菜单项退化成侧栏导航那种 40px 行高。守卫写在 `<Menu>` **自己的** DOM
 *    根节点上（Arco 把 `MenuProps` 里没消费掉的 props 透传到根 div，
 *    `onClick` 是 `MenuProps` 的公开 prop），既不套 div，也不改样式。
 *
 * 2. **紧凑样式**。Arco 默认给 dropdown-menu 加 200px 高度帽 + `overflow:auto`
 *    （菜单项一多就出滚动条）。这里用内联 style 压掉 —— 实测内联 style 能压过
 *    Arco 那条规则（computed 值就是 `none` / `visible`）。不用全局样式表：
 *    弹层挂在 body 下，不在包的 CSS Module 作用域内，module.css 匹配不到。
 *
 * 3. **按点击的那一项分发**。菜单项的 key 用 `custom:<index>:<item.key>` ——
 *    索引定位，宿主给重复 key 也不会串项（只按 key 查会命中第一项）。
 */
export const FileTreeContextMenu: React.FC<FileTreeContextMenuProps> = ({
  items,
  onSelect,
  children,
  trigger = 'contextMenu',
}) => {
  const handleClickMenuItem = useCallback(
    (menuKey: string, event: { stopPropagation?: () => void }) => {
      // 见上文第 1 点：菜单级 handler 里就近拦截（禁用项走不到这里）。
      event?.stopPropagation?.();
      const index = Number(menuKey.slice('custom:'.length).split(':', 1)[0]);
      if (!Number.isInteger(index)) return;
      const item = items[index];
      /**
       * `item.disabled` 这道判断是**防御**：Arco 的 `Menu.Item` 在 `disabled` 时
       * 根本不调 `onClickMenuItem`（`menu/item.js` 的 `menuItemClickHandler` 里有
       * `if (!disabled)` 守卫），所以正常路径下这里压根看不到禁用项。
       *
       * 留着是防「Arco 改了 disabled 语义」：那时禁用项会被分发到这里，这道判断
       * 就是唯一拦住「禁用项也跑业务回调」的东西。
       */
      if (!item || item.disabled) return;
      item.onSelect?.();
      onSelect?.(item, index);
    },
    [items, onSelect]
  );

  /**
   * 菜单根 div 上的冒泡守卫（**兜底层**）。
   *
   * 为什么必须有这一层：Arco 的 `Menu.Item` 在 `disabled` 时**根本不调**
   * `onClickMenuItem`，所以 `handleClickMenuItem` 里的 `stopPropagation` 对禁用项
   * 一次都不生效。而 droplist 是 portal，事件沿 React 组件树冒泡 —— 点灰的
   * 菜单项照样会冒进树节点的 select 处理器（选中节点、连带打开预览）。
   *
   * 为什么写在 `<Menu>` 上而不是包一层 wrapper div：Arco 的 Dropdown 只在
   * `<Menu>` 是 droplist 的**直接**子节点时才 clone 它并换上紧凑的
   * `arco-dropdown-menu` 前缀；包一层 div 菜单项就退化成 40px 行高的侧栏菜单。
   *
   * Arco 把 `MenuProps` 里没消费掉的 props 透传到菜单根 div（`onClick` 是
   * `MenuProps` 的公开 prop，来自 `HTMLAttributes<HTMLDivElement>`），所以挂在
   * `<Menu>` 上的 `onClick` 落在那个根 div 上 —— 既不套 div，也不动样式。
   *
   * 必须是**冒泡阶段**：捕获阶段就 `stopPropagation` 会把菜单项自己的 onClick
   * 一起挡掉，启用项就点不动了。这里是冒泡到根 div 时才拦，此时菜单项的
   * onClick 已经跑过了。
   */
  const handleMenuRootClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
  }, []);

  const droplist = useMemo(
    () => (
      <Menu
        style={{ maxHeight: 'none', overflow: 'visible' }}
        onClickMenuItem={handleClickMenuItem}
        onClick={handleMenuRootClick}
      >
        {items.map((item, index) => (
          <Menu.Item key={`custom:${index}:${item.key}`} disabled={item.disabled}>
            {item.label}
          </Menu.Item>
        ))}
      </Menu>
    ),
    [items, handleClickMenuItem, handleMenuRootClick]
  );

  /**
   * 触发方式 → Arco `Dropdown` 的 `trigger`。
   *
   * Arco 的 `trigger` 接受**数组**（`'hover' | 'click' | 'focus' | 'contextMenu'`
   * 的联合），所以「右击 + 点击」是 `['contextMenu', 'click']` 一个值。
   */
  const dropdownTrigger = useMemo<DropdownProps['trigger']>(() => {
    if (trigger === 'click') return ['click'];
    if (trigger === 'both') return ['contextMenu', 'click'];
    return ['contextMenu'];
  }, [trigger]);

  // 没有菜单项就不套 Dropdown —— 右击不弹层，也不产生任何多余的 DOM。
  if (items.length === 0) return <>{children}</>;

  return (
    <Dropdown trigger={dropdownTrigger} position='bl' droplist={droplist}>
      {children}
    </Dropdown>
  );
};
