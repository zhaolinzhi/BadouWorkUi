/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享层 Markdown 渲染器：GFM 表格 / 数学公式 / 链接 / 代码块 slot。
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import React from 'react';

import { AiMarkdown } from '../markdown';

describe('AiMarkdown', () => {
  it('renders GFM tables', () => {
    render(<AiMarkdown>{'| a | b |\n| --- | --- |\n| 1 | 2 |'}</AiMarkdown>);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('renders links with target=_blank', () => {
    render(<AiMarkdown>{'[link](https://example.com)'}</AiMarkdown>);
    const anchor = screen.getByRole('link') as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe('https://example.com');
    expect(anchor.getAttribute('target')).toBe('_blank');
  });

  it('routes link clicks to the onOpenLink slot', () => {
    const onOpenLink = vi.fn();
    render(<AiMarkdown onOpenLink={onOpenLink}>{'[link](https://example.com)'}</AiMarkdown>);
    screen.getByRole('link').click();
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com');
  });

  it('delegates code blocks to the renderCode slot', () => {
    const renderCode = vi.fn(({ value }: { value: string }) => <pre data-testid='custom-code'>{value}</pre>);
    render(<AiMarkdown renderCode={renderCode}>{'```js\nconst a = 1;\n```'}</AiMarkdown>);
    expect(screen.getByTestId('custom-code').textContent).toContain('const a = 1;');
  });

  it('reads the code language from the language- class react-markdown provides', () => {
    const renderCode = vi.fn(() => <pre data-testid='custom-code'>x</pre>);
    render(<AiMarkdown renderCode={renderCode}>{'```js\nconst a = 1;\n```'}</AiMarkdown>);
    expect(renderCode).toHaveBeenCalledWith(expect.objectContaining({ language: 'js' }));
  });

  it('treats single-line code without a language as inline', () => {
    const renderCode = vi.fn(() => <pre data-testid='custom-code'>x</pre>);
    const { container } = render(<AiMarkdown renderCode={renderCode}>{'`inline`'}</AiMarkdown>);
    expect(renderCode).not.toHaveBeenCalled();
    expect(container.querySelector('code')?.textContent).toBe('inline');
  });

  it('does not nest pre inside pre — react-markdown already wraps block code', () => {
    const { container } = render(<AiMarkdown>{'```js\nconst a = 1;\n```'}</AiMarkdown>);
    expect(container.querySelectorAll('pre').length).toBe(1);
  });

  it('renders inline code without the renderCode slot', () => {
    render(<AiMarkdown>{'```\nplain\n```'}</AiMarkdown>);
    expect(screen.getByText('plain')).toBeTruthy();
  });

  it('puts the paragraphs as direct children of the classed container — ShadowView relies on it', () => {
    // desktop 的 ShadowView 有 `.markdown-shadow-body>p:first-child` 这类子选择器，
    // 多包一层 div 就会失效（首尾段落的上下边距会不对）。
    const { container } = render(<AiMarkdown className='markdown-shadow-body'>{'第一段\n\n第二段'}</AiMarkdown>);
    const body = container.querySelector('.markdown-shadow-body');
    expect(body).toBeTruthy();
    expect(body!.querySelector(':scope > p')).toBeTruthy();
  });

  it('survives an image src with a stray percent sign — decodeURIComponent would throw', () => {
    const renderImage = vi.fn(({ src }: { src: string }) => <img data-testid='img' src={src} alt='' />);
    expect(() => render(<AiMarkdown renderImage={renderImage}>{'![img](100%foo.png)'}</AiMarkdown>)).not.toThrow();
    expect(renderImage).toHaveBeenCalledWith(expect.objectContaining({ src: '100%foo.png' }));
  });
});
