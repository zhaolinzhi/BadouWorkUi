/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 会话名的派生 —— AI 会话与「问知识库」共用这一份。
 */
import { describe, expect, it } from 'vitest';

import { buildConversationName, deriveConversationName } from './conversationName';

describe('deriveConversationName', () => {
  it('takes the first line of the content', () => {
    expect(deriveConversationName('First line\nSecond line')).toBe('First line');
  });

  it('strips heading markdown', () => {
    expect(deriveConversationName('## Heading')).toBe('Heading');
    expect(deriveConversationName('# Title')).toBe('Title');
  });

  it('strips list markers', () => {
    expect(deriveConversationName('* List item')).toBe('List item');
    expect(deriveConversationName('- Dash item')).toBe('Dash item');
    expect(deriveConversationName('1. Numbered item')).toBe('Numbered item');
  });

  it('strips blockquote markers', () => {
    expect(deriveConversationName('> Quote')).toBe('Quote');
  });

  it('truncates to 50 characters', () => {
    expect(deriveConversationName('a'.repeat(100))).toHaveLength(50);
  });

  it('normalizes multiple spaces', () => {
    expect(deriveConversationName('Text   with    spaces')).toBe('Text with spaces');
  });

  it('skips empty lines and code fence markers', () => {
    expect(deriveConversationName('```\n\nFirst line\nSecond line')).toBe('First line');
  });

  it('handles CRLF line endings', () => {
    expect(deriveConversationName('First line\r\nSecond line')).toBe('First line');
  });

  it('returns null when there is nothing usable', () => {
    expect(deriveConversationName('')).toBeNull();
    expect(deriveConversationName('   ')).toBeNull();
    expect(deriveConversationName('```\n\n')).toBeNull();
    expect(deriveConversationName('##')).toBeNull();
  });
});

describe('buildConversationName', () => {
  it('derives the title from the first user message', () => {
    expect(buildConversationName('## 帮我总结这份文档')).toBe('帮我总结这份文档');
  });

  it('falls back to the message itself when no title can be derived', () => {
    // 派生不出标题（内容只有 markdown 标记）—— 用消息本身，也比一串 id 好。
    expect(buildConversationName('##')).toBe('##');
  });

  it('returns undefined when there is no message at all', () => {
    expect(buildConversationName('')).toBeUndefined();
    expect(buildConversationName('   ')).toBeUndefined();
    expect(buildConversationName(undefined)).toBeUndefined();
    expect(buildConversationName(null)).toBeUndefined();
  });
});
