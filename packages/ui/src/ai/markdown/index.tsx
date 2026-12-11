/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享层 Markdown 渲染器。
 *
 * 主应用会话消息流与 KB 微应用「问知识库」共用这一份渲染实现 ——
 * 两边的差别只是外观与附加能力（代码高亮 / 本地文件 / Shadow DOM），
 * 那些由调用方通过 slot 注入。
 *
 * 只依赖 react-markdown + remark/rehype 插件 —— 不碰 `@renderer` / `@common`，
 * 所以微应用也能用。
 */
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
// KaTeX 样式 —— 公式要靠它渲染。desktop 的 ShadowView 会扫描 document.styleSheets
// 找到这张表并注入 shadow DOM，所以它必须在**文档级**被加载。
import 'katex/dist/katex.min.css';
import React, { useMemo } from 'react';

import type { AiMarkdownProps } from './types';

export type { AiCodeBlockParams, AiLocalFileLinkParams, AiMarkdownProps, AiMarkdownSlots } from './types';

const REMARK_PLUGINS = [remarkGfm, remarkMath, remarkBreaks];

/** 本地路径（不是 http/https/data）才走 `renderImage` slot。 */
const isLocalFilePath = (src: string): boolean => {
  if (!src) return false;
  if (src.startsWith('http://') || src.startsWith('https://')) return false;
  if (src.startsWith('data:')) return false;
  return true;
};

/**
 * 解码图片 src 里的百分号转义（markdown 里本地路径常被转义成 `%20` 等）。
 *
 * `decodeURIComponent` 遇到孤立 `%`（如 `100%foo.png`）会抛 URIError ——
 * 直接调用会把整条消息流炸掉。解不出来就按原文用。
 */
const decodeSrc = (src: string): string => {
  try {
    return decodeURIComponent(src);
  } catch {
    return src;
  }
};

export const AiMarkdown: React.FC<AiMarkdownProps> = ({
  children,
  className,
  allowHtml,
  remarkPlugins: extraRemarkPlugins,
  containerRef,
  renderCode,
  renderLocalFileLink,
  renderImage,
  onOpenLink,
  urlTransform,
}) => {
  const components = useMemo(
    () => ({
      code: ({ node: _node, ...props }: Record<string, unknown>) => {
        const raw = String(props.children ?? '');
        const value = raw.replace(/\n$/, '');
        /*
         * react-markdown v10 把语言放在 `className="language-xxx"` 上，
         * **没有** `language` prop —— 从 className 里取（与 desktop 的
         * CodeBlock 同一套判据）。
         */
        const codeClassName = typeof props.className === 'string' ? props.className : undefined;
        const language = /language-(\w+)/.exec(codeClassName || '')?.[1] ?? '';
        /*
         * 行内代码：既没有语言标记，也不含换行。
         *
         * 判据要看**原始**文本 —— 围栏代码块（```…```）的原始文本以换行结尾，
         * 行内代码（`…`）没有。拿去掉结尾换行后的 `value` 去判，
         * 单行的围栏代码块会被误判成行内代码。
         */
        const isBlock = Boolean(language) || raw.includes('\n');
        if (!isBlock) {
          return <code {...(props as React.HTMLAttributes<HTMLElement>)}>{value}</code>;
        }
        if (renderCode) {
          return <>{renderCode({ value, language: language.toLowerCase(), inline: false })}</>;
        }
        /*
         * **不要自己再包一层 `<pre>`** —— react-markdown 已经把块级 code
         * 包在 `<pre>` 里了（实测：`code` 组件拿到的是 `<pre>` 的子节点）。
         * 再包一层会得到 `<pre><pre>…</pre></pre>` 的双层嵌套。
         */
        return <code {...(props as React.HTMLAttributes<HTMLElement>)}>{value}</code>;
      },
      a: ({ node: _node, ...rest }: Record<string, unknown>) => {
        const anchorProps = rest as React.AnchorHTMLAttributes<HTMLAnchorElement>;
        const href = typeof anchorProps.href === 'string' ? anchorProps.href : '';
        if (renderLocalFileLink && href) {
          const local = renderLocalFileLink({ href, children: anchorProps.children });
          if (local) return <>{local}</>;
        }
        return (
          <a
            {...anchorProps}
            href={anchorProps.href}
            target='_blank'
            rel='noreferrer'
            onClick={
              onOpenLink
                ? (event: React.MouseEvent<HTMLAnchorElement>) => {
                    event.preventDefault();
                    onOpenLink(href);
                  }
                : undefined
            }
          />
        );
      },
      img: ({ node: _node, ...rest }: Record<string, unknown>) => {
        const imgProps = rest as React.ImgHTMLAttributes<HTMLImageElement>;
        const src = imgProps.src || '';
        if (renderImage && isLocalFilePath(src)) {
          return <>{renderImage({ src: decodeSrc(src), alt: imgProps.alt || '' })}</>;
        }
        return <img {...imgProps} alt={imgProps.alt || ''} />;
      },
      table: ({ node: _node, ...rest }: Record<string, unknown>) => (
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <table
            {...(rest as React.TableHTMLAttributes<HTMLTableElement>)}
            style={{
              ...(rest as { style?: React.CSSProperties }).style,
              borderCollapse: 'collapse',
              border: '1px solid var(--bg-3)',
              minWidth: '100%',
            }}
          />
        </div>
      ),
      td: ({ node: _node, ...rest }: Record<string, unknown>) => (
        <td
          {...(rest as React.TdHTMLAttributes<HTMLTableCellElement>)}
          style={{
            ...(rest as { style?: React.CSSProperties }).style,
            padding: '8px',
            border: '1px solid var(--bg-3)',
            minWidth: '120px',
          }}
        />
      ),
    }),
    [onOpenLink, renderCode, renderImage, renderLocalFileLink]
  );

  const rehypePlugins = useMemo(() => (allowHtml ? [rehypeRaw, rehypeKatex] : [rehypeKatex]), [allowHtml]);

  /*
   * 插件列表 = 内置的三个 + 调用方注入的。
   *
   * 调用方注入的追加在**后面** —— 插件按顺序改写 AST，后面的能看见前面的成果
   * （比如 remarkFilePaths 要在 gfm 解析出文本节点之后才改写它们）。
   */
  const remarkPlugins = useMemo(
    () => (extraRemarkPlugins?.length ? [...REMARK_PLUGINS, ...extraRemarkPlugins] : REMARK_PLUGINS),
    [extraRemarkPlugins]
  );

  return (
    <div className={className} ref={containerRef}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components as never}
        urlTransform={(url) => (urlTransform ? urlTransform(url) : defaultUrlTransform(url))}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
};

export default AiMarkdown;
