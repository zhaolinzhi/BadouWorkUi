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

  it('命中超出上限时列表下方给出提示，数字来自命中条数', () => {
    const hits: FileSearchHit<string>[] = [
      { ref: 'a.ts', name: 'a.ts', limitReached: true },
      { ref: 'b.ts', name: 'b.ts', limitReached: true },
    ];
    render(<FileTreeSearch onSearch={() => {}} hits={hits} />);
    expect(screen.getByText('搜索结果过多，仅显示前 2 项')).toBeTruthy();
  });

  it('宿主可以用 renderHitActions 往命中行加动作，且动作不会连带触发 onPick', () => {
    const hit: FileSearchHit<string> = { ref: 'a.ts', name: 'a.ts' };
    const onPick = vi.fn();
    render(
      <FileTreeSearch
        onSearch={() => {}}
        hits={[hit]}
        onPick={onPick}
        renderHitActions={(h) => (
          <button type='button' data-testid={`action-${h.name}`} onClick={() => {}}>
            加入聊天
          </button>
        )}
      />
    );
    // 插槽渲染在命中行**内部**。
    const row = screen.getByTestId('file-search-hit-a.ts');
    expect(row.querySelector('[data-testid="action-a.ts"]')).toBeTruthy();

    // 宿主的动作与「定位到树」是互斥语义：点动作不能顺带把 onPick 触发一遍。
    fireEvent.click(screen.getByTestId('action-a.ts'));
    expect(onPick).not.toHaveBeenCalled();

    // 而点命中行的文字处仍然照常 onPick（插槽没有把整行吞掉）。
    fireEvent.click(screen.getByText('a.ts'));
    expect(onPick).toHaveBeenCalledWith(hit);
  });

  it('命中行渲染宿主的 icon', () => {
    render(
      <FileTreeSearch
        onSearch={() => {}}
        hits={[{ ref: 'a.ts', name: 'a.ts', icon: <span data-testid='hit-icon'>I</span> }]}
      />
    );
    expect(screen.getByTestId('hit-icon')).toBeTruthy();
  });

  it('受控 value 时输入由宿主决定', () => {
    const onValueChange = vi.fn();
    render(<FileTreeSearch onSearch={() => {}} value='host query' onValueChange={onValueChange} />);
    const input = screen.getByPlaceholderText('按文件名搜索') as HTMLInputElement;
    expect(input.value).toBe('host query');
  });

  it('没有 limitReached 时不显示上限提示', () => {
    render(<FileTreeSearch onSearch={() => {}} hits={[{ ref: 'a.ts', name: 'a.ts' }]} />);
    expect(screen.queryByText(/搜索结果过多/)).toBeNull();
  });
});
