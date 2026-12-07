/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; running?: number; total?: number }) => {
      let text = options?.defaultValue ?? key;
      if (options?.running !== undefined) text = text.replaceAll('{{running}}', String(options.running));
      if (options?.total !== undefined) text = text.replaceAll('{{total}}', String(options.total));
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
  Progress: ({ percent }: { percent?: number }) => (
    <div data-testid='progress' data-percent={String(percent)} />
  ),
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

describe('SubagentTaskList', () => {
  it('shows the processing summary', () => {
    render(<SubagentTaskList tasks={tasks} runningCount={1} totalCount={3} />);
    const summary = screen.getByTestId('subagent-task-list-summary');
    expect(summary.textContent).toContain('1');
    expect(summary.textContent).toContain('3');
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
});
