/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * `AiMessageText` —— 用户消息走纯文本，AI 消息走 Markdown，空内容不渲染。
 */
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AiMessageText } from '../components/AiMessageText';
import type { AiTextMessage } from '../types';

const message = (position: 'left' | 'right', content: string): AiTextMessage => ({
  id: 'm1',
  position,
  content: { content },
});

describe('AiMessageText', () => {
  it('用户消息（position = right）走纯文本 —— 不产出 Markdown 段落', () => {
    const { container } = render(<AiMessageText message={message('right', '你好 **世界**')} />);

    expect(screen.getByTestId('ai-message-text-plain').textContent).toBe('你好 **世界**');
    // 纯文本里没有 `<p>` —— Markdown 没被解析。
    expect(container.querySelector('p')).toBeNull();
  });

  it('AI 消息走 Markdown —— 产出段落且解析行内标记', () => {
    const { container } = render(<AiMessageText message={message('left', '这是**加粗**的正文')} />);

    expect(container.querySelector('p')).not.toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('加粗');
  });

  it('空内容返回 null —— 不渲染任何节点', () => {
    const { container } = render(<AiMessageText message={message('left', '   ')} />);

    expect(container.innerHTML).toBe('');
  });

  it('没有 content 的消息同样不渲染', () => {
    const { container } = render(<AiMessageText message={{ id: 'm2', position: 'left' }} />);

    expect(container.innerHTML).toBe('');
  });

  it('本地文件链接被接管 —— 点击回调拿到路径', () => {
    const onLocalFileLink = vi.fn();
    const { container } = render(
      <AiMessageText message={message('left', '看 [这个文件](/Users/me/a.md) 吧')} onLocalFileLink={onLocalFileLink} />
    );

    const link = container.querySelector('a');
    expect(link?.textContent).toBe('这个文件');

    fireEvent.click(link as HTMLAnchorElement);

    expect(onLocalFileLink).toHaveBeenCalledWith('/Users/me/a.md');
  });

  it('普通外链不被接管', () => {
    const onLocalFileLink = vi.fn();
    const { container } = render(
      <AiMessageText message={message('left', '[站点](https://example.com)')} onLocalFileLink={onLocalFileLink} />
    );

    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com');

    fireEvent.click(link as HTMLAnchorElement);

    expect(onLocalFileLink).not.toHaveBeenCalled();
  });
});
