import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { FileStateMessage } from './FileStateMessage';

describe('三态提示', () => {
  it('missing 态显示文件不存在', () => {
    render(<FileStateMessage status='missing' />);
    expect(screen.getByTestId('file-state-missing')).toBeTruthy();
    expect(screen.getByText('文件不存在')).toBeTruthy();
    // 兜底说明也要在：连 detail 都没传时，不能只给一句孤零零的标题
    expect(screen.getByText('文件可能已被移动或删除')).toBeTruthy();
  });

  it('oversized 态显示文件过大', () => {
    render(<FileStateMessage status='oversized' />);
    expect(screen.getByText('文件过大')).toBeTruthy();
  });

  it('unsupported 态显示无法预览', () => {
    render(<FileStateMessage status='unsupported' />);
    expect(screen.getByText('无法预览该格式')).toBeTruthy();
  });

  it('传入 detail 时显示 detail', () => {
    render(<FileStateMessage status='oversized' detail='2.1 MB 超过 1 MB 上限' />);
    expect(screen.getByText('2.1 MB 超过 1 MB 上限')).toBeTruthy();
    // detail 优先：默认兜底文案不能再同时出现
    expect(screen.queryByText('文件超过大小上限，未加载内容')).toBeNull();
  });

  it('传入 title 时覆盖默认标题', () => {
    render(<FileStateMessage status='missing' title='文件已被其他改动更新，保存被拒绝' />);
    // 覆盖标题生效
    expect(screen.getByText('文件已被其他改动更新，保存被拒绝')).toBeTruthy();
    // 默认标题（missing 态的「文件不存在」）被顶掉
    expect(screen.queryByText('文件不存在')).toBeNull();
    // title 只影响标题：兜底说明仍按 status 取
    expect(screen.getByText('文件可能已被移动或删除')).toBeTruthy();
  });
});
