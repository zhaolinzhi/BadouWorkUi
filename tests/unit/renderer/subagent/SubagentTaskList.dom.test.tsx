/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; running?: number; total?: number; completed?: number }) => {
      let text = options?.defaultValue ?? key;
      if (options?.running !== undefined) text = text.replaceAll('{{running}}', String(options.running));
      if (options?.total !== undefined) text = text.replaceAll('{{total}}', String(options.total));
      if (options?.completed !== undefined) text = text.replaceAll('{{completed}}', String(options.completed));
      return text;
    },
  }),
}));

vi.mock('@arco-design/web-react', () => ({
  Popover: ({ children, content }: { children?: React.ReactNode; content?: React.ReactNode }) => (
    <>
      {children}
      <div data-testid='popover-content'>{content}</div>
    </>
  ),
  Tag: ({ children, color }: { children?: React.ReactNode; color?: string }) => (
    <span data-testid='status-tag' data-color={color}>
      {children}
    </span>
  ),
  Progress: ({ percent }: { percent?: number }) => <div data-testid='progress' data-percent={String(percent)} />,
}));

vi.mock('@icon-park/react', () => ({
  ListView: () => <span data-testid='list-view-icon' />,
}));

import SubagentTaskList from '@/renderer/components/agent/subagent/SubagentTaskList';

const tasks = [
  { id: 't1', title: '分析现有模块结构', status: 'in_progress' as const, owner: undefined },
  { id: 't2', title: '补充单元测试', status: 'pending' as const, owner: undefined },
  { id: 't3', title: '重构数据层', status: 'completed' as const, owner: undefined },
];

const longDetail =
  '请派一个子任务去 /tmp/demo.txt 写入一行文字 ok，写完之后用 Read 工具再读一遍确认文件内容确实只有一行 ok，最后把校验结果转述给我';

describe('SubagentTaskList', () => {
  it('shows the completion summary (completed / total)', () => {
    render(<SubagentTaskList tasks={tasks} runningCount={1} totalCount={3} />);
    const summary = screen.getByTestId('subagent-task-list-summary');
    // 1 of 3 tasks is completed — the pill must say so, not "0/3".
    expect(summary.textContent).toContain('Completed 1 / 3');
    expect(summary.textContent).toContain('1 running');
  });

  it('shows the full count once every task is done', () => {
    const done = tasks.map((task) => ({ ...task, status: 'completed' as const }));
    render(<SubagentTaskList tasks={done} runningCount={0} totalCount={3} />);
    const text = screen.getByTestId('subagent-task-list-summary').textContent ?? '';
    expect(text).toContain('Completed 3 / 3');
    // Nothing is running → no meaningless "(0 running)" tail.
    expect(text).not.toContain('running');
  });

  it('renders every task title', () => {
    render(<SubagentTaskList tasks={tasks} runningCount={1} totalCount={3} />);
    expect(screen.getByText('分析现有模块结构')).toBeTruthy();
    expect(screen.getByText('补充单元测试')).toBeTruthy();
    expect(screen.getByText('重构数据层')).toBeTruthy();
  });

  it('maps every status to its tag color', () => {
    render(<SubagentTaskList tasks={tasks} runningCount={1} totalCount={3} />);
    const colors = screen.getAllByTestId('status-tag').map((tag) => tag.getAttribute('data-color'));
    expect(colors).toEqual(['arcoblue', 'gray', 'green']);
  });

  it('renders nothing when there are no tasks', () => {
    const { container } = render(<SubagentTaskList tasks={[]} runningCount={0} totalCount={0} />);
    expect(container.innerHTML).toBe('');
  });

  it('keeps long tasks to a short title until the row is expanded', () => {
    const longTask = {
      id: 't4',
      title: '请派一个子任务去 /tmp/demo.txt 写入…',
      detail: longDetail,
      status: 'running' as const,
    };
    render(<SubagentTaskList tasks={[longTask]} runningCount={1} totalCount={1} />);

    // Collapsed: only the short title is visible, not the full instruction.
    expect(screen.queryByText(longDetail)).toBeNull();
    expect(screen.getByTestId('subagent-task-row-t4')).toBeTruthy();
    expect(screen.queryByTestId('subagent-task-detail-t4')).toBeNull();

    // Click the row → the full detail appears.
    fireEvent.click(screen.getByTestId('subagent-task-row-t4'));
    expect(screen.getByTestId('subagent-task-detail-t4').textContent).toBe(longDetail);

    // Click again → collapses back.
    fireEvent.click(screen.getByTestId('subagent-task-row-t4'));
    expect(screen.queryByTestId('subagent-task-detail-t4')).toBeNull();
  });

  it('does not render an expandable detail for short tasks', () => {
    render(<SubagentTaskList tasks={tasks} runningCount={1} totalCount={3} />);
    expect(screen.queryByTestId('subagent-task-row-t1').getAttribute('aria-expanded')).toBeNull();
    fireEvent.click(screen.getByTestId('subagent-task-row-t1'));
    expect(screen.queryByTestId('subagent-task-detail-t1')).toBeNull();
  });
});
