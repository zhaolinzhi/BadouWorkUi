import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { CodeViewer, DiffViewer, ImageViewer, MarkdownViewer } from './index';

describe('内置 viewer', () => {
  it('MarkdownViewer 渲染 markdown 内容', () => {
    render(<MarkdownViewer content={'# 标题'} />);
    expect(screen.getByText('标题')).toBeTruthy();
  });

  it('MarkdownViewer 用 resolveAssetUrl 解析相对图片', () => {
    const { container } = render(
      <MarkdownViewer content={'![a](img/x.png)'} resolveAssetUrl={(s) => `https://cdn/${s}`} />
    );
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://cdn/img/x.png');
  });

  it('CodeViewer 是只读时渲染内容', () => {
    const { container } = render(<CodeViewer content={'const a = 1;'} readOnly />);
    expect(container.textContent).toContain('const a = 1;');
  });

  it('DiffViewer 渲染差异行', () => {
    // 需要真实的 unified diff 头：`--- a` / `+++ b` 会被 diff2html 解析成
    // **重命名**头（文件名 a → b），既不渲染 `-old`/`+new` 也不报错，只会显示
    // "File without changes"。路径 + `@@` hunk 头齐了才会出行。
    const { container } = render(<DiffViewer content={'--- a/f.txt\n+++ b/f.txt\n@@ -1 +1 @@\n-old\n+new'} />);
    expect(container.textContent).toContain('old');
    expect(container.textContent).toContain('new');
  });

  it('ImageViewer 渲染图片', () => {
    const { container } = render(<ImageViewer content={'data:image/png;base64,iVBORw0KGgo='} />);
    expect(container.querySelector('img')).toBeTruthy();
  });
});
