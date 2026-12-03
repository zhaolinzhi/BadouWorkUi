/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * `AiMessageList` —— 列表容器只做两件事：滚动 + 按类型分发。
 */
import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AiMessageList } from '../components/AiMessageList';
import type { AiMessageRenderers } from '../types';

describe('AiMessageList', () => {
  it('按 type 分发到对应的渲染器', () => {
    const renderers: AiMessageRenderers = {
      text: () => <div data-testid='render-text'>文本</div>,
      thinking: () => <div data-testid='render-thinking'>思考</div>,
    };

    render(
      <AiMessageList
        messages={[
          { id: '1', type: 'text', position: 'left' },
          { id: '2', type: 'thinking', position: 'left' },
        ]}
        renderers={renderers}
      />
    );

    expect(screen.getByTestId('render-text').textContent).toBe('文本');
    expect(screen.getByTestId('render-thinking').textContent).toBe('思考');
    expect(screen.getByTestId('ai-message-list-content').children.length).toBe(2);
  });

  it('没注册渲染器的 type 被跳过', () => {
    const renderers: AiMessageRenderers = {
      text: () => <div data-testid='render-text'>文本</div>,
    };

    render(
      <AiMessageList
        messages={[
          { id: '1', type: 'text', position: 'left' },
          { id: '2', type: 'tool_call', position: 'left' },
        ]}
        renderers={renderers}
      />
    );

    expect(screen.getByTestId('render-text')).toBeTruthy();
    // 未注册的 type 不产出任何节点。
    expect(screen.queryByTestId('render-tool_call')).toBeNull();
    expect(screen.getByTestId('ai-message-list-content').children.length).toBe(1);
  });

  it('空数组渲染 emptySlot，且不渲染滚动容器', () => {
    render(<AiMessageList messages={[]} renderers={{}} emptySlot={<div data-testid='empty'>还没有消息</div>} />);

    expect(screen.getByTestId('empty').textContent).toBe('还没有消息');
    expect(screen.queryByTestId('ai-message-list-scroller')).toBeNull();
  });

  it('回到底部按钮走插槽 —— 由调用方渲染', () => {
    const renderScrollButton = vi.fn(({ onClick, visible }) => (
      <button type='button' data-testid='scroll-button' onClick={onClick}>
        {visible ? '回到底部' : ''}
      </button>
    ));

    render(
      <AiMessageList
        messages={[{ id: '1', type: 'text', position: 'left' }]}
        renderers={{ text: () => <div>文本</div> }}
        renderScrollButton={renderScrollButton}
      />
    );

    expect(screen.getByTestId('scroll-button')).toBeTruthy();
    expect(renderScrollButton).toHaveBeenCalledWith(
      expect.objectContaining({ visible: expect.any(Boolean), onClick: expect.any(Function) })
    );
  });
});
