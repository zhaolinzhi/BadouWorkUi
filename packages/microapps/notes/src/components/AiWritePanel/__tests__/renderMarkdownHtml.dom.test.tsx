/**
 * AI 的 Markdown 输出 → 写回 Vditor 的 HTML。
 *
 * 为什么要转：Vditor 的 `updateValue` / `insertValue` 收的是 **HTML**，
 * 直接塞 Markdown 会把 `**加粗**` 当字面量插进 WYSIWYG。
 */
import { describe, expect, it } from 'vitest';

import { renderMarkdownHtml } from '../renderMarkdownHtml';

describe('renderMarkdownHtml', () => {
  it('把 Markdown 渲染成 HTML', () => {
    const html = renderMarkdownHtml('**加粗**与普通文字');
    expect(html).toContain('<strong>');
    expect(html).toContain('加粗');
  });

  it('段落变成 p 标签', () => {
    const html = renderMarkdownHtml('第一段\n\n第二段');
    expect(html).toContain('<p>');
  });

  it('空字符串不炸', () => {
    expect(() => renderMarkdownHtml('')).not.toThrow();
  });

  it('不带 div 包裹 —— 包裹层会让 Vditor 多出一层块容器间距', () => {
    const html = renderMarkdownHtml('# 标题\n\n正文');
    expect(html.startsWith('<h1')).toBe(true);
    expect(html).not.toContain('<div');
  });

  it('块之间没有空白文本节点 —— 插进编辑器会变成删不掉的空行', () => {
    // react-markdown 的输出是 `<div>\n<h1>…</h1>\n<p>…</p>\n</div>` ——
    // 那些换行是实打实的文本节点，插进 Vditor 就是匿名的空行盒。
    const html = renderMarkdownHtml('# 标题\n\n正文\n\n- 列表项');
    const container = document.createElement('div');
    container.innerHTML = html;
    const blankTextNodes = [...container.childNodes].filter(
      (node) => node.nodeType === Node.TEXT_NODE && !(node.textContent ?? '').trim()
    );
    expect(blankTextNodes).toHaveLength(0);
  });

  it('块级内容一个不少', () => {
    const html = renderMarkdownHtml('# 标题\n\n正文\n\n- 列表项');
    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('<p>正文</p>');
    expect(html).toContain('<li>列表项</li>');
  });
});
