import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { zhCNLabels } from '../../i18n/labels';
import { FilePreviewTabs } from './FilePreviewTabs';

const tabs = [
  { id: 'a', title: 'a.md' },
  { id: 'b', title: 'b.md', isDirty: true },
];

describe('tab 栏', () => {
  it('渲染所有 tab', () => {
    render(<FilePreviewTabs tabs={tabs} activeTabId='a' onSwitchTab={vi.fn()} onCloseTab={vi.fn()} />);
    expect(screen.getByText('a.md')).toBeTruthy();
    expect(screen.getByText('b.md')).toBeTruthy();
  });

  it('没有 tab 时显示空态', () => {
    render(<FilePreviewTabs tabs={[]} activeTabId={null} onSwitchTab={vi.fn()} onCloseTab={vi.fn()} />);
    expect(screen.getByText('没有打开的文件')).toBeTruthy();
  });

  it('点击 tab 触发切换', () => {
    const onSwitchTab = vi.fn();
    render(<FilePreviewTabs tabs={tabs} activeTabId='a' onSwitchTab={onSwitchTab} onCloseTab={vi.fn()} />);
    fireEvent.click(screen.getByText('b.md'));
    expect(onSwitchTab).toHaveBeenCalledWith('b');
  });

  it('dirty tab 显示未保存标记', () => {
    const { container } = render(
      <FilePreviewTabs tabs={tabs} activeTabId='a' onSwitchTab={vi.fn()} onCloseTab={vi.fn()} />
    );
    const dirty = container.querySelector<HTMLElement>('[data-dirty="true"]');
    expect(dirty).toBeTruthy();
    // title 必须是 unsavedChanges（「有未保存的修改」），
    // 不是语义不同的 saveConflict（「文件已被其他改动更新，保存被拒绝」）。
    expect(dirty?.getAttribute('title')).toBe(zhCNLabels.unsavedChanges);
    expect(zhCNLabels.unsavedChanges).not.toBe(zhCNLabels.saveConflict);
  });

  it('点击关闭按钮关闭对应 tab 且不触发切换（阻止冒泡）', () => {
    const onSwitchTab = vi.fn();
    const onCloseTab = vi.fn();
    const { container } = render(
      <FilePreviewTabs tabs={tabs} activeTabId='a' onSwitchTab={onSwitchTab} onCloseTab={onCloseTab} />
    );
    // 每个 tab 都有关闭按钮，getByTitle 会命中多个；按 DOM 顺序取第二个 tab（b）的那个。
    const closeButtons = container.querySelectorAll<HTMLElement>(`[title="${zhCNLabels.closeTab}"]`);
    expect(closeButtons.length).toBe(2);
    fireEvent.click(closeButtons[1]);
    expect(onCloseTab).toHaveBeenCalledWith('b');
    // 关闭按钮的 onClick 必须 stopPropagation，否则关闭会同时触发切换。
    expect(onSwitchTab).not.toHaveBeenCalled();
  });

  it('中键点击关闭对应 tab 且不触发切换', () => {
    const onSwitchTab = vi.fn();
    const onCloseTab = vi.fn();
    render(<FilePreviewTabs tabs={tabs} activeTabId='a' onSwitchTab={onSwitchTab} onCloseTab={onCloseTab} />);
    // React 的 onAuxClick 监听原生 `auxclick`，而 testing-library 没有 auxClick helper
    // （`fireEvent.click(el, { button: 1 })` 派发的仍是 click，onAuxClick 收不到）。
    // button: 1 = 中键。preventDefault 只该作用在这个 tab 上（中键默认触发自动滚动）。
    fireEvent(screen.getByText('b.md'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onCloseTab).toHaveBeenCalledWith('b');
    expect(onSwitchTab).not.toHaveBeenCalled();
  });

  it('右键 tab 回调 onContextMenu 并带上 tabId', () => {
    const onContextMenu = vi.fn();
    render(
      <FilePreviewTabs
        tabs={tabs}
        activeTabId='a'
        onSwitchTab={vi.fn()}
        onCloseTab={vi.fn()}
        onContextMenu={onContextMenu}
      />
    );
    fireEvent.contextMenu(screen.getByText('a.md'));
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(onContextMenu).toHaveBeenCalledWith(expect.anything(), 'a');
  });
});
