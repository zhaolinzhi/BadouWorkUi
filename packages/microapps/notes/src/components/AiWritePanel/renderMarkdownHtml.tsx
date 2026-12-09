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
 * 做法：把 `AiMarkdown` 渲染到一个游离的 DOM 节点上，取它的内容。
 * 只在用户点「替换 / 插入」时调用一次，代价可以忽略。
 *
 * **取的是「子节点」而不是 innerHTML** —— 有两个坑：
 *
 * 1. `AiMarkdown` 的根节点是一个 `<div>` 包裹。带它插入，Vditor 会把这个 div
 *    当成「块容器」，块与块之间多出一层间距。
 * 2. 更要命的是 **块级元素之间的换行文本节点**：react-markdown 的输出是
 *    `<div>\n<h1>…</h1>\n<p>…</p>\n</div>`，那些 `\n` 是实打实的文本节点 ——
 *    插进编辑区后变成**匿名的空行盒**，界面上就是一大片空行。
 *    它们不是内容（编辑器里删不到），用户看着就是「插入进来一堆空行删不掉」。
 *
 * 所以这里只取**块级子节点**，并丢掉块之间的纯空白文本节点。
 */
import { AiMarkdown } from '@aionui/ui';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

/** 取渲染结果的块级子节点，拼成一段干净的 HTML（不带包裹、不带块间空白）。 */
const collectBlockHtml = (container: HTMLElement): string => {
  const wrapper = container.firstElementChild;
  if (!wrapper) return '';
  const parts: string[] = [];
  for (const node of Array.from(wrapper.childNodes)) {
    // 纯空白的文本节点 —— 插进编辑器就是空行，丢掉。
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text.trim()) parts.push(text);
      continue;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      parts.push((node as Element).outerHTML);
    }
  }
  return parts.join('');
};

export const renderMarkdownHtml = (markdown: string): string => {
  if (!markdown) return '';
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    // flushSync —— 要同步拿到内容，不能等 React 的异步提交。
    flushSync(() => {
      root.render(<AiMarkdown>{markdown}</AiMarkdown>);
    });
    return collectBlockHtml(container);
  } finally {
    root.unmount();
    container.remove();
  }
};

export default renderMarkdownHtml;
