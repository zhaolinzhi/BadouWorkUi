/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import 'katex/dist/katex.min.css';
import React, { useMemo } from 'react';
import Markdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { FileViewerProps } from '../../../core/ports';
import { convertLatexDelimiters } from '../../../utils/latexDelimiters';
import styles from './MarkdownViewer.module.css';

export type MarkdownViewerProps = FileViewerProps;

/**
 * 判断一个 src 是否是可直接加载的 URL（无需宿主解析）。
 */
const isDirectUrl = (value?: string): boolean => {
  if (!value) return false;
  return /^(https?:|data:|blob:|file:)/i.test(value);
};

const stripLocalFileScheme = (markdown: string): string => markdown.replace(/file:\/\//gi, '');

/**
 * Markdown 预览（纯展示）。
 *
 * - `content` 是 markdown 文本
 * - 图片/链接的相对地址经 `resolveAssetUrl` 交给宿主解析；不传或解析失败则原样使用
 * - 配色读 `colorScheme`（不读 `theme`——组合件上的 `theme` 是 CSS 变量表，同名会混）
 *
 * 桌面端实现里的这些能力**刻意不在包内**，由宿主在把内容交给 viewer 前处理，
 * 或由宿主注入的 viewer / 工具栏承担：
 * - 读文件（宿主 IPC 读取 → data URL）
 * - 相对路径拼接（基准目录拼接 / project 兄弟节点解析）
 * - 分屏原文编辑（MarkdownEditor）
 * - 选区工具条、滚动同步、本地文件链接跳转
 */
export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({ content, resolveAssetUrl, colorScheme = 'light' }) => {
  // LaTeX 分隔符转换：`\[..\]` / `\(..)` → `$$..$$` / `$..$`，remark-math 才认。
  const source = useMemo(() => convertLatexDelimiters(stripLocalFileScheme(content)), [content]);

  const remarkPlugins = useMemo(() => [remarkGfm, remarkMath, remarkBreaks], []);
  const rehypePlugins = useMemo(() => [rehypeRaw, rehypeKatex], []);

  const components = useMemo(
    () => ({
      img: ({ src, alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => {
        const raw = typeof src === 'string' ? src : undefined;
        // 已是可直接加载的 URL 时不劳驾宿主；相对地址才交给 resolveAssetUrl。
        const resolved = raw && !isDirectUrl(raw) && resolveAssetUrl ? resolveAssetUrl(raw) : raw;
        return <img {...props} src={resolved} alt={alt} referrerPolicy='no-referrer' />;
      },
      a: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a {...props} href={href} target='_blank' rel='noreferrer'>
          {children}
        </a>
      ),
    }),
    [resolveAssetUrl]
  );

  return (
    <div className={styles.root} data-color-scheme={colorScheme}>
      <Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {source}
      </Markdown>
    </div>
  );
};

/**
 * markdown 代码块的默认 [light, dark] Shiki 主题配对（`theme/markdownTheme.ts`）。
 * 包内 markdown 渲染不做代码高亮，这个配对留给宿主：宿主要让代码块高亮时
 * 把它喂给自己的高亮管线。
 */
export { getMarkdownShikiThemes } from '../../../theme/markdownTheme';
