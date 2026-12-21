import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FilePreviewToolbar } from './FilePreviewToolbar';

const baseProps = {
  // 显式 const：否则对象字面量推断成 string，展开进 JSX 时与 PreviewContentType 不兼容
  contentType: 'markdown' as const,
  viewMode: 'preview' as const,
  onViewModeChange: vi.fn(),
  onSplitScreenToggle: vi.fn(),
  onDownload: vi.fn(),
  onClose: vi.fn(),
};

describe('预览工具栏', () => {
  it('markdown 显示原文与预览两个切换', () => {
    render(<FilePreviewToolbar {...baseProps} />);
    expect(screen.getByText('原文')).toBeTruthy();
    expect(screen.getByText('预览')).toBeTruthy();
  });

  it('点击原文回调 onViewModeChange', () => {
    const onViewModeChange = vi.fn();
    render(<FilePreviewToolbar {...baseProps} onViewModeChange={onViewModeChange} />);
    fireEvent.click(screen.getByText('原文'));
    expect(onViewModeChange).toHaveBeenCalledWith('source');
  });

  it('代码文件不显示原文预览切换', () => {
    render(<FilePreviewToolbar {...baseProps} contentType='code' />);
    expect(screen.queryByText('原文')).toBeNull();
  });

  it('超限状态隐藏内容相关操作但保留下载', () => {
    const onDownload = vi.fn();
    render(<FilePreviewToolbar {...baseProps} hasNoRenderableContent hasFilePath onDownload={onDownload} />);
    expect(screen.queryByText('原文')).toBeNull();
    expect(screen.queryByText('分屏')).toBeNull();
    fireEvent.click(screen.getByText('下载'));
    expect(onDownload).toHaveBeenCalled();
  });

  it('文件不在磁盘上时不显示下载', () => {
    render(<FilePreviewToolbar {...baseProps} onDownload={vi.fn()} />);
    expect(screen.queryByText('下载')).toBeNull();
  });

  it('刷新状态为 hidden 时不渲染刷新按钮', () => {
    render(<FilePreviewToolbar {...baseProps} refreshState='hidden' />);
    expect(screen.queryByText('刷新')).toBeNull();
  });

  it('刷新可点时触发 onRefresh', () => {
    const onRefresh = vi.fn();
    render(<FilePreviewToolbar refreshState='idle' refreshActionable onRefresh={onRefresh} {...baseProps} />);
    fireEvent.click(screen.getByText('刷新'));
    expect(onRefresh).toHaveBeenCalled();
  });
});
