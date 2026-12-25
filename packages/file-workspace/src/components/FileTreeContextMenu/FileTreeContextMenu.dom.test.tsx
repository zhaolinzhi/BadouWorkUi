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

  it('没有菜单项时不弹出菜单', () => {
    render(
      <FileTreeContextMenu items={[]}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('菜单不被 200px 高度帽截断（紧凑样式）', () => {
    render(
      <FileTreeContextMenu items={items()}>
        <span data-testid='trigger'>触发器</span>
      </FileTreeContextMenu>
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const menu = document.querySelector('.arco-dropdown-menu') as HTMLElement | null;
    expect(menu).not.toBeNull();
    // Arco 默认给 dropdown-menu 200px 高度帽 + overflow:auto（6+ 项会出现滚动条）
    expect(getComputedStyle(menu!).maxHeight).toBe('none');
    expect(getComputedStyle(menu!).overflow).toBe('visible');
  });
});
