/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 主应用的 Markdown 渲染器 —— **薄壳**。
 *
 * 渲染主体在共享层 `@aionui/ui` 的 `AiMarkdown`（主应用与 KB 微应用共用一份）。
 * 这里做三件事：
 *
 * 1. 套上 `ShadowView` —— Shadow DOM 隔离主题变量与自定义 CSS，
 *    它依赖 `ipcBridge` 与 `LayoutContext`，是主应用独有的能力。
 * 2. 注入主应用特有的 slot —— 代码高亮、本地文件链接、本地图片预览、
 *    「优先开应用内浏览器」的外链处理、保留本地路径的 URL 清洗。
 * 3. 做两处主应用特有的文本预处理 —— 去掉 `file://` 前缀、
 *    把 `\[ \]` / `\( \)` LaTeX 分隔符转成 remark-math 认的 `$$` / `$`。
 *
 * 共享层不认识这些能力，所以由这里接上。
 */

import { AiMarkdown } from '@aionui/ui';
import React, { useCallback, useMemo } from 'react';
import { defaultUrlTransform } from 'react-markdown';
import { useTranslation } from 'react-i18next';

import { openExternalUrl } from '@/renderer/utils/platform';
import { parseHttpUrl } from '@/renderer/utils/url';
import { useOptionalPreviewContext } from '@/renderer/pages/conversation/Preview/context/PreviewContext';
import LocalImageView from '@renderer/components/media/LocalImageView';
import { convertLatexDelimiters } from '@renderer/utils/chat/latexDelimiters';
import CodeBlock from './CodeBlock';
import LocalFileLink from './LocalFileLink';
import ShadowView from './ShadowView';
import { createRemarkFilePaths } from './remarkFilePaths';
import { resolveLocalFileLinkPath, resolveLocalFileLinkReference } from './markdownUtils';
import type { LocalFileLinkReference } from './markdownUtils';

type MarkdownViewProps = {
  children: string;
  hiddenCodeCopyButton?: boolean;
  codeStyle?: React.CSSProperties;
  className?: string;
  onRef?: (el?: HTMLDivElement | null) => void;
  onLocalFileLink?: (path: string, reference?: LocalFileLinkReference) => void | Promise<void>;
  /**
   * Workspace root. Bare paths that are not absolute (the `~/…` shorthand an
   * assistant uses) can only be resolved against the workspace.
   */
  workspace?: string;
  /**
   * Files the assistant created in the conversation, keyed by lower-cased base
   * name. A bare file name that matches one of these becomes a link to its
   * true location.
   */
  knownFiles?: Map<string, string>;
  /** Enable raw HTML rendering in markdown content. Use with caution — only for trusted sources. */
  allowHtml?: boolean;
};

const MarkdownView: React.FC<MarkdownViewProps> = React.memo(
  ({
    hiddenCodeCopyButton,
    codeStyle,
    className,
    onRef,
    onLocalFileLink,
    workspace,
    knownFiles,
    allowHtml,
    children: childrenProp,
  }) => {
    const { t } = useTranslation();
    const preview = useOptionalPreviewContext();

    /*
     * 主应用特有的两处文本预处理：
     *
     * - `file://` 前缀 —— 后端返回的本地文件链接带 `file://`，去掉后
     *   才能被 `resolveLocalFileLinkReference` 当成本地路径识别。
     * - LaTeX 分隔符 —— `\[ \]` / `\( \)` 转成 remark-math 认的 `$$` / `$`。
     *
     * 共享层不认这两套约定，所以放在这里做。
     */
    const normalizedChildren = useMemo(() => {
      if (typeof childrenProp !== 'string') return childrenProp;
      return convertLatexDelimiters(childrenProp.replace(/file:\/\//g, ''));
    }, [childrenProp]);

    const handleOpenLink = useCallback(
      (href: string) => {
        // 只有 http(s) 链接进应用内浏览器标签页；其他协议（mailto: 等）走系统处理。
        // 与旧行为保持一致 —— 全进标签页会让 mailto: 之类的链接行为异常。
        const httpUrl = parseHttpUrl(href);
        if (httpUrl && preview) {
          preview.openBrowserTab(httpUrl);
          return;
        }
        void openExternalUrl(href).catch((error: unknown) => {
          console.error(t('messages.openLinkFailed'), error);
        });
      },
      [t, preview]
    );

    const slots = useMemo(
      () => ({
        /*
         * desktop 的 `CodeBlock` 靠 `className="language-xxx"` 取语言、
         * 靠 `children` 拿内容 —— 共享层已经把两者拆开传了，这里接回去。
         *
         * 共享层把结尾换行去掉了，而 `CodeBlock` 用「内容里有没有换行」
         * 区分行内/块级（react-markdown 原始文本以换行结尾）——
         * 不补回去的话，单行代码块会被当成行内代码渲染。
         */
        renderCode: ({ value, language }: { value: string; language: string }) => (
          <CodeBlock
            className={language ? `language-${language}` : undefined}
            codeStyle={codeStyle}
            hiddenCodeCopyButton={hiddenCodeCopyButton}
            onLocalFileLink={onLocalFileLink}
            workspace={workspace}
            knownFiles={knownFiles}
          >
            {/* 共享层把结尾换行去掉了，补回去 —— CodeBlock 靠它区分行内/块级 */}
            {`${value}\n`}
          </CodeBlock>
        ),
        renderLocalFileLink: ({ href, children: linkChildren }: { href: string; children: React.ReactNode }) => {
          const reference = resolveLocalFileLinkReference(href);
          if (!reference) return null;
          return (
            <LocalFileLink reference={reference} onOpen={onLocalFileLink}>
              {linkChildren}
            </LocalFileLink>
          );
        },
        renderImage: ({ src, alt }: { src: string; alt: string }) => <LocalImageView src={src} alt={alt} />,
        onOpenLink: handleOpenLink,
        /*
         * URL 清洗 —— react-markdown 默认的 `defaultUrlTransform` 会把
         * `C:/Users/...` 这种 Windows 本地路径当成「未知协议」清空，
         * 本地文件链接就识别不出来了。这里保留本地路径，其余照默认策略。
         */
        urlTransform: (url: string) => (resolveLocalFileLinkPath(url) ? url : defaultUrlTransform(url)),
      }),
      [codeStyle, handleOpenLink, hiddenCodeCopyButton, onLocalFileLink]
    );

    /*
     * 「正文里的裸文件路径转成链接」—— desktop 特有的能力。
     *
     * 共享层不认这个插件，所以在这里造好、经 `remarkPlugins` 扩展点递给它。
     * workspace 每次渲染都要带上，插件列表用 memo 挡住无谓重建。
     */
    const remarkPlugins = useMemo(() => [createRemarkFilePaths({ workspace, knownFiles })], [workspace, knownFiles]);

    return (
      <div className={`relative w-full ${className ?? ''}`}>
        <ShadowView>
          {/*
           * `markdown-shadow-body` 这个 class **传给 AiMarkdown**（由它的外层 div 承载），
           * 不要在这里再包一层 —— ShadowView 里有 `.markdown-shadow-body>p:first-child`
           * 这类子选择器，多一层 div 会让 `<p>` 变成孙元素、样式失效。
           */}
          <AiMarkdown
            allowHtml={allowHtml}
            className='markdown-shadow-body'
            containerRef={onRef}
            remarkPlugins={remarkPlugins}
            {...slots}
          >
            {normalizedChildren}
          </AiMarkdown>
        </ShadowView>
      </div>
    );
  }
);

MarkdownView.displayName = 'MarkdownView';

export default MarkdownView;
