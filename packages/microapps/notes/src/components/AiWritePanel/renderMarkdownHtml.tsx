/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * AI 的 Markdown 输出 → 写回 Vditor 的 HTML。
 *
 * 为什么绕这一圈
 * ==============
 * Vditor 的 `updateValue` / `insertValue` 收的是 **HTML**
 * （`updateValue` 走 `execCommand('insertHTML')`）。直接把 Markdown 塞进去，
 * `**加粗**` 会变成编辑器里的字面量星号。
 *
 * 转换复用共享层的 `AiMarkdown`（react-markdown + remark-gfm）—— 与聊天里
 * 看到的排版完全一致，不另写一套 Markdown 解析。
 *
 * 做法：把 `AiMarkdown` 渲染到一个游离的 DOM 节点上，取它的 innerHTML。
 * 只在用户点「替换 / 插入」时调用一次，代价可以忽略。
 */
import { AiMarkdown } from '@aionui/ui';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

export const renderMarkdownHtml = (markdown: string): string => {
  if (!markdown) return '';
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    // flushSync —— 要同步拿到 innerHTML，不能等 React 的异步提交。
    flushSync(() => {
      root.render(<AiMarkdown>{markdown}</AiMarkdown>);
    });
    return container.innerHTML;
  } finally {
    root.unmount();
    container.remove();
  }
};

export default renderMarkdownHtml;
