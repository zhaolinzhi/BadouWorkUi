/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享层消息气泡：用户消息 / AI 正文 / 思考块 / 打字机。
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import React from 'react';

import { AiMessageBubble } from '../components/AiMessageBubble';

describe('AiMessageBubble', () => {
  it('renders the user message verbatim', () => {
    render(
      <AiMessageBubble role='user' content='我的问题' thinkingActiveLabel='思考中' thinkingDoneLabel='思考完成' />
    );
    expect(screen.getByTestId('ai-bubble-user').textContent).toContain('我的问题');
  });

  it('renders the assistant content through the markdown renderer', () => {
    render(
      <AiMessageBubble role='assistant' content='**粗体**' thinkingActiveLabel='思考中' thinkingDoneLabel='思考完成' />
    );
    expect(screen.getByTestId('ai-bubble-assistant').querySelector('strong')).toBeTruthy();
  });

  it('renders the thinking block when thinking text is present', () => {
    render(
      <AiMessageBubble
        role='assistant'
        content='回答'
        thinking='思考过程'
        thinkingActive={false}
        thinkingActiveLabel='思考中'
        thinkingDoneLabel='思考完成'
      />
    );
    expect(screen.getByTestId('ai-thinking')).toBeTruthy();
  });

  it('does not render the thinking block when there is no thinking text', () => {
    render(
      <AiMessageBubble role='assistant' content='回答' thinkingActiveLabel='思考中' thinkingDoneLabel='思考完成' />
    );
    expect(screen.queryByTestId('ai-thinking')).toBeNull();
  });

  it('marks an interrupted message', () => {
    render(
      <AiMessageBubble
        role='assistant'
        content='半截'
        interrupted
        interruptedLabel='连接中断'
        thinkingActiveLabel='思考中'
        thinkingDoneLabel='思考完成'
      />
    );
    expect(screen.getByTestId('ai-bubble-interrupted')).toBeTruthy();
  });

  it('renders the full text immediately when not streaming', () => {
    render(
      <AiMessageBubble
        role='assistant'
        content='完整回答'
        streaming={false}
        thinkingActiveLabel='思考中'
        thinkingDoneLabel='思考完成'
      />
    );
    expect(screen.getByTestId('ai-bubble-assistant').textContent).toContain('完整回答');
  });
});
