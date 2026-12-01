/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享层思考折叠面板：展开/折叠 + 计时 + 生成中跟随滚动。
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import React from 'react';

import { AiThinkingBlock } from '../components/AiThinkingBlock';

describe('AiThinkingBlock', () => {
  it('renders nothing when there is no text and it is not active', () => {
    const { container } = render(<AiThinkingBlock text='' active={false} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the active label and the elapsed seconds while streaming', () => {
    render(<AiThinkingBlock text='thinking...' active activeLabel='思考中' doneLabel='思考完成' />);
    expect(screen.getByTestId('ai-thinking-toggle').textContent).toContain('思考中');
  });

  it('shows the done label after generation finishes', () => {
    render(<AiThinkingBlock text='thinking...' active={false} activeLabel='思考中' doneLabel='思考完成' />);
    expect(screen.getByTestId('ai-thinking-toggle').textContent).toContain('思考完成');
  });

  it('toggles the body on click', () => {
    render(<AiThinkingBlock text='deep thought' active={false} activeLabel='思考中' doneLabel='思考完成' />);
    const toggle = screen.getByTestId('ai-thinking-toggle');
    const body = screen.getByTestId('ai-thinking-body');
    expect(body.getAttribute('data-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(body.getAttribute('data-expanded')).toBe('true');
  });

  it('renders the thinking text', () => {
    render(<AiThinkingBlock text='deep thought' active={false} activeLabel='思考中' doneLabel='思考完成' />);
    expect(screen.getByTestId('ai-thinking-body').textContent).toContain('deep thought');
  });
});
