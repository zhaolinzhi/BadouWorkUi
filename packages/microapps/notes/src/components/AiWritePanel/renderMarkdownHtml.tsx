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
 * 空白文本节点：一个字都不能留
 * =============================
 * react-markdown 的输出里到处是换行 —— `<div>\n<h1>…</h1>\n<p>…</p>\n</div>`。
 * 那些 `\n` 是**实打实的文本节点**，插进编辑区后会变成匿名的空行盒：
 * 界面上是一大片空行，而且它们不是内容，**编辑器里删不掉**（退格删的是块，
 * 空白还在）。
 *
 * 表格更糟：HTML 规范里「表格内、单元格外的纯空白文本节点会被
 * **foster parenting** 搬到表格外面」—— react-markdown 输出的表格每一行
 * `<tr>` 之间都有换行，插进去就变成表格前后的一串空行。
 *
 * 所以这里**递归**清掉所有纯空白文本节点（`pre` / `code` 里除外 ——
 * 那里的空白是有意义的）。
 */
import { AiMarkdown } from '@aionui/ui';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

/** 空白在里面是有意义的标签 —— 不能动。 */
const PRESERVE_WHITESPACE = new Set(['PRE', 'CODE', 'TEXTAREA']);

/**
 * 递归删掉纯空白的文本节点。
 *
 * 表格里的空白尤其要清 —— 浏览器解析时会把它们「foster parenting」到表格外，
 * 变成一串空行（Vditor 序列化出来就是删不掉的空行）。
 */
const removeBlankTextNodes = (node: Node): void => {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (!(child.textContent ?? '').trim()) node.removeChild(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const element = child as Element;
    if (PRESERVE_WHITESPACE.has(element.tagName)) continue;
    removeBlankTextNodes(element);
  }
};

/**
 * 表格外面那层横向滚动容器要脱掉。
 *
 * 共享层的 `AiMarkdown` 给表格包了一个 `<div style="overflow-x:auto">`（聊天里
 * 横向滚动的表格需要它）。但那层 div 插进 Vditor 就成了**块容器** ——
 * Vditor 只认自己那几种块（段落 / 标题 / 表格 / 代码块…），容器里的表格在
 * **序列化时被整块丢掉**：表格变成几个空段落（删不掉的空行），
 * 内容被关在块容器里（Ctrl+A 也选不全）。
 *
 * 所以这里把「只包了一张表」的 div 换成裸表格。
 */
const unwrapTableWrapper = (element: Element): Element => {
  if (element.tagName !== 'DIV') return element;
  const children = Array.from(element.children);
  if (children.length !== 1 || children[0].tagName !== 'TABLE') return element;
  return children[0];
};

/** 取渲染结果的块级子节点，拼成一段干净的 HTML（不带包裹、不带任何空白文本节点）。 */
const collectBlockHtml = (container: HTMLElement): string => {
  const wrapper = container.firstElementChild;
  if (!wrapper) return '';
  // 复制一份再清理 —— 别改渲染出来的 DOM（虽然它马上要扔，但保持干净）。
  const cleaned = wrapper.cloneNode(true) as HTMLElement;
  removeBlankTextNodes(cleaned);
  const parts: string[] = [];
  for (const node of Array.from(cleaned.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text.trim()) parts.push(text);
      continue;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      parts.push(unwrapTableWrapper(node as Element).outerHTML);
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
