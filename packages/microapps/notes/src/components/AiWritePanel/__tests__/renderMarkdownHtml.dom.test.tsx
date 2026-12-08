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
});
