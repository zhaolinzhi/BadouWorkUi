import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FileSearchHit } from '../../core/types';
import { FileTreeSearch } from './FileTreeSearch';

describe('文件树搜索框', () => {
  it('渲染搜索框，占位文案走默认词条', () => {
    render(<FileTreeSearch onSearch={() => {}} />);
    expect(screen.getByPlaceholderText('按文件名搜索')).toBeTruthy();
  });

  it('输入时回调 onSearch 并带上当前输入', () => {
    const onSearch = vi.fn();
    render(<FileTreeSearch onSearch={onSearch} />);
    const input = screen.getByPlaceholderText('按文件名搜索');
    fireEvent.change(input, { target: { value: 'read' } });
    expect(onSearch).toHaveBeenCalledWith('read');
    // 受控输入：输入框的值跟着组件里的 value 状态走
    expect(screen.getByDisplayValue('read')).toBeTruthy();
  });

  it('有命中时渲染命中列表，detail 只在该字段存在时出现', () => {
    const hits: FileSearchHit<string>[] = [
      { ref: 'a/README.md', name: 'README.md', detail: 'a/README.md' },
      { ref: 'b/README.md', name: 'README.md' },
    ];
    render(<FileTreeSearch onSearch={() => {}} hits={hits} />);
    const list = screen.getByTestId('file-search-hits');
    expect(list.querySelectorAll('li')).toHaveLength(2);
    // textContent 不含 CSS gap 产生的空白，两个 span 直接相连
    expect(list.querySelectorAll('li')[0].textContent).toBe('README.mda/README.md');
    expect(list.querySelectorAll('li')[1].textContent).toBe('README.md');
  });

  it('点中命中项时回调 onPick 并带上该命中', () => {
    const onPick = vi.fn();
    const hit: FileSearchHit<string> = { ref: 'a/README.md', name: 'README.md' };
    render(<FileTreeSearch onSearch={() => {}} hits={[hit]} onPick={onPick} />);
    fireEvent.click(screen.getByTestId('file-search-hit-a/README.md'));
    expect(onPick).toHaveBeenCalledWith(hit);
  });

  it('搜索中显示搜索中提示', () => {
    render(<FileTreeSearch onSearch={() => {}} searching />);
    expect(screen.getByText('搜索中…')).toBeTruthy();
  });
});
