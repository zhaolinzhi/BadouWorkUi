import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { enLabels, zhCNLabels } from './labels';
import { FileWorkspaceLabelsProvider, useLabels } from './useLabels';

const Probe: React.FC = () => {
  const labels = useLabels();
  return <span data-testid='text'>{labels.searchPlaceholder}</span>;
};

describe('词条注入', () => {
  it('默认使用中文词条', () => {
    render(
      <FileWorkspaceLabelsProvider>
        <Probe />
      </FileWorkspaceLabelsProvider>
    );
    expect(screen.getByTestId('text').textContent).toBe('按文件名搜索');
  });

  it('labels 覆盖单个词条', () => {
    render(
      <FileWorkspaceLabelsProvider labels={{ searchPlaceholder: 'find a file' }}>
        <Probe />
      </FileWorkspaceLabelsProvider>
    );
    expect(screen.getByTestId('text').textContent).toBe('find a file');
  });

  it('默认词条齐全，含断线提示', () => {
    expect(zhCNLabels.connectionLost).toBe('已断开，正在重连');
    expect(zhCNLabels.unsavedChanges).toBe('有未保存的修改');
    // 逐键比较而不只是比长度：长度相等也可能出现「zh 少一个键、en 多一个键」，
    // 那样缺的那个键在英文界面会直接显示 undefined。
    expect(Object.keys(zhCNLabels).toSorted()).toEqual(Object.keys(enLabels).toSorted());
    // 词条总数锁定为计划定义的 27 个，防止后续任务引用到不存在的键。
    expect(Object.keys(zhCNLabels)).toHaveLength(27);
  });
});
