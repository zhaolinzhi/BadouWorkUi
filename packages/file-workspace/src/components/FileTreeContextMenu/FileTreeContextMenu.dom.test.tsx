import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FileTreeMenuItem } from '../../core/types';
import { FileTreeContextMenu } from './FileTreeContextMenu';

const items = (over: Partial<FileTreeMenuItem> = {}): FileTreeMenuItem[] => [
  { key: 'a', label: '项目 A', onSelect: vi.fn(), ...over },
];

describe('FileTreeContextMenu', () => {
  it('右击触发器弹出菜单并显示菜单项', () => {
    render(
      <FileTreeContextMenu items={items()}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    expect(screen.queryByText('项目 A')).toBeNull();
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    expect(screen.getByText('项目 A')).toBeTruthy();
  });

  /**
   * `trigger='click'`：**点**触发器弹菜单（不是右击）。
   *
   * 浏览器里没有右击语义时用这条路径 —— 桌面的 WebUI 形态是把同一个菜单改由
   * 行尾的「⋯」按钮触发。
   */
  it('trigger=click 时点触发器弹菜单', () => {
    render(
      <FileTreeContextMenu items={items()} trigger='click'>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    expect(screen.queryByText('项目 A')).toBeNull();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByText('项目 A')).toBeTruthy();
  });

  it('trigger=both 时右击与点击都能弹菜单', () => {
    render(
      <FileTreeContextMenu items={items()} trigger='both'>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    expect(screen.getByText('项目 A')).toBeTruthy();
    // 点一下会收起（Arco 的 click 触发是切换），再点又展开
    fireEvent.click(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByText('项目 A')).toBeTruthy();
  });

  it('点击菜单项触发该项的 onSelect，且不冒泡到触发器', () => {
    const onSelect = vi.fn();
    const onClick = vi.fn();
    render(
      <span onClick={onClick}>
        <FileTreeContextMenu items={items({ onSelect })}>
          <span data-testid='trigger'>触发器</span>
        </FileTreeContextMenu>
      </span>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByText('项目 A'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    // 冒泡守卫：菜单项的点击不能冒泡到祖先的 onClick
    expect(onClick).not.toHaveBeenCalled();
  });

  it('重复 key 的项按点击的那一项精确分发', () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <FileTreeContextMenu
        items={[
          { key: 'dup', label: '第一项', onSelect: first },
          { key: 'dup', label: '第二项', onSelect: second },
        ]}
      >
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByText('第二项'));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  /**
   * 钉死「项级与组件级**都**触发」这条语义。
   *
   * 这不是凑覆盖率 —— 它是 Task 2 接线的踩坑点：组件级 `onSelect` 与 `item.onSelect`
   * 语义不同（干活 vs 统一收口）。谁把实现改成「二选一」，或者在 Task 2 里把组件级
   * 回调转发回 `item.onSelect`（项回调跑两遍），这条都会立刻红。
   */
  it('项级与组件级 onSelect 都触发，且各只一次', () => {
    const itemSelect = vi.fn();
    const onSelect = vi.fn();
    render(
      <FileTreeContextMenu items={[{ key: 'a', label: '项目 A', onSelect: itemSelect }]} onSelect={onSelect}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByText('项目 A'));
    expect(itemSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    // 组件级收到的是被点的那一项 + 它的下标
    const [received, index] = onSelect.mock.calls[0]!;
    expect(received.key).toBe('a');
    expect(index).toBe(0);
  });

  it('禁用项不触发 onSelect', () => {
    const onSelect = vi.fn();
    render(
      <FileTreeContextMenu items={items({ disabled: true, onSelect })}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByText('项目 A'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  /**
   * 禁用项的点击**也不能冒泡**到祖先的 onClick。
   *
   * 这是 Arco 的一个坑：它的 `Menu.Item` 在 `disabled` 时**根本不调**
   * `onClickMenuItem`（`menu/item.js` 的 `menuItemClickHandler` 里有
   * `if (!disabled)` 守卫），所以只写在菜单级 handler 里的 `stopPropagation`
   * 对禁用项**一次都不生效**。
   *
   * droplist 是 React portal，事件沿 **React 组件树**冒泡（与 DOM 位置无关），
   * 所以真实浏览器里点灰的菜单项会一路冒到祖先的 onClick（树那一侧就是节点的
   * select 处理器 → 连带选中节点、打开预览）。
   *
   * 守卫因此额外挂在**菜单根节点**上（`<Menu>` 的 `onClick`，冒泡阶段）。
   */
  it('禁用项的点击也不冒泡到祖先的 onClick', () => {
    const onSelect = vi.fn();
    const onClick = vi.fn();
    render(
      <span onClick={onClick}>
        <FileTreeContextMenu items={items({ disabled: true, onSelect })}>
          <span data-testid='trigger'>触发器</span>
        </FileTreeContextMenu>
      </span>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByText('项目 A'));
    expect(onSelect).not.toHaveBeenCalled();
    // 冒泡守卫：禁用项同样不能冒泡到祖先的 onClick
    expect(onClick).not.toHaveBeenCalled();
  });

  it('没有菜单项时不弹出菜单', () => {
    render(
      <FileTreeContextMenu items={[]}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  /**
   * 只验证「内联声明写进了 DOM」，**不**验证「截断真的被压掉了」。
   *
   * 为什么不能用 `getComputedStyle`：Vitest 默认 `css: false`，测试环境里
   * Arco 的样式表**根本没被加载**（`document.styleSheets.length === 0`）。
   * 裸的 `.arco-dropdown-menu` 在 jsdom 里 computed `maxHeight` 是空串而不是
   * `200px` —— 所以无论有没有内联 style，computed 断言都只能拿到内联那一份，
   * 它永远不可能因为「Arco 又加了高度帽」而变红，名不副实。
   *
   * 真实的截断行为（内联 style 特异度 1,0,0,0 压过 Arco 的 0,1,0）**单测覆盖不到，
   * 需浏览器验收**。这里保留用例的价值是：能抓到「有人把内联 style 删了」。
   */
  it('菜单容器写了内联样式压掉 Arco 的高度帽', () => {
    render(
      <FileTreeContextMenu items={items()}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const menu = document.querySelector('.arco-dropdown-menu') as HTMLElement | null;
    expect(menu).not.toBeNull();
    // Arco 默认给 dropdown-menu 200px 高度帽 + overflow:auto（6+ 项会出现滚动条）
    expect(menu!.style.maxHeight).toBe('none');
    expect(menu!.style.overflow).toBe('visible');
  });
});
