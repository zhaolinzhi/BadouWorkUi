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
    t: (key: string, options?: { defaultValue?: string; count?: number }) => {
      let text = options?.defaultValue ?? key;
      if (options?.count !== undefined) text = text.replaceAll('{{count}}', String(options.count));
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
    <span data-testid='state-tag' data-color={color}>
      {children}
    </span>
  ),
}));

vi.mock('@icon-park/react', () => ({
  Robot: () => <span data-testid='robot-icon' />,
}));

import SubagentActiveIndicator from '@/renderer/components/agent/subagent/SubagentActiveIndicator';

const agents = [
  { slotId: 'a', name: 'Researcher', taskTitle: '分析现有模块结构', state: 'running' as const },
  { slotId: 'b', name: 'Tester', taskTitle: '编写回归测试', state: 'queued' as const },
];

describe('SubagentActiveIndicator', () => {
  it('shows the active count', () => {
    render(<SubagentActiveIndicator agents={agents} activeCount={1} />);
    expect(screen.getByTestId('subagent-active-summary').textContent).toContain('1');
  });

  it('renders every agent name and its current task', () => {
    render(<SubagentActiveIndicator agents={agents} activeCount={1} />);
    expect(screen.getByText('Researcher')).toBeTruthy();
    expect(screen.getByText('分析现有模块结构')).toBeTruthy();
    expect(screen.getByText('Tester')).toBeTruthy();
    expect(screen.getByText('编写回归测试')).toBeTruthy();
  });

  it('maps every run state to its tag color', () => {
    render(<SubagentActiveIndicator agents={agents} activeCount={1} />);
    const colors = screen.getAllByTestId('state-tag').map((tag) => tag.getAttribute('data-color'));
    expect(colors).toEqual(['green', 'gray']);
  });

  it('shows zero and an empty state when there are no active agents', () => {
    render(<SubagentActiveIndicator agents={[]} activeCount={0} />);
    expect(screen.getByTestId('subagent-active-summary').textContent).toContain('0');
    expect(screen.getByTestId('popover-content').textContent).toContain('No active subagents');
  });
});
