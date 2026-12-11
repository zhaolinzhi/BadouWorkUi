/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 一条正文消息的渲染 —— **气泡 + 正文**，外围功能全部走 slot。
 *
 * 参照 desktop 的 `MessageText.tsx`（会话消息流）里「气泡 + 正文」那一段的行为，
 * 但**只搬共享的部分**：
 *
 * - 用户消息（`position === 'right'`）→ 纯文本（保留换行），**不走 Markdown**；
 * - 其余 → 走共享层的 `AiMarkdown`；
 * - 正文为空 / 只有空白 → 不渲染（不产出空 DOM）。
 *
 * **刻意没搬的东西**（desktop 独有，KB 用不上）：
 *
 * - **JSON 折叠**：desktop 用 `CollapsibleContent` 把 JSON 正文折起来。
 *   共享层没有这个组件，正文是合法 JSON 时也**按普通正文渲染**。
 *   阶段三切 desktop 时，desktop 侧可以继续走自己的分支。
 * - **文件标记解析**（`[[AION_FILES]]`）：desktop 在 `MessageText.tsx` 里用模块级
 *   函数 `parseFileMarker` 拆出文件列表。这里**不解析** —— desktop 侧解析后
 *   通过 `files` slot 传进来，共享层只渲染正文。
 * - **复制 / fork / 时间戳**：走 `footer` slot，由调用方渲染。
 */

import React from 'react';
import { defaultUrlTransform } from 'react-markdown';

import { AiMarkdown } from '../markdown';
import type { AiCodeBlockParams, AiLocalFileLinkParams } from '../markdown';
import { resolveLocalFileLinkPath, toLocalFileHref } from '../markdown/markdownUtils';
import type { AiTextMessage } from '../types';

/**
 * 代码块渲染的入参 —— 在共享层的 `AiCodeBlockParams` 上补两个 desktop 关心的字段。
 *
 * 这两个字段是**转发给调用方的代码块实现**的：共享层自己不渲染代码块，
 * 也就没有「复制按钮」可言 —— 那是 desktop 的 `CodeBlock` 才有的东西。
 */
export type AiMessageTextCodeParams = AiCodeBlockParams & {
  /** 代码块容器样式。 */
  codeStyle?: React.CSSProperties;
  /** 是否隐藏复制按钮。 */
  hiddenCodeCopyButton?: boolean;
};

export type AiMessageTextProps = {
  /** 消息 —— 只用 `position` 与 `content.content`。 */
  message: AiTextMessage;
  /** 外层容器的 className。 */
  className?: string;
  /** 气泡（正文容器）的 className。 */
  contentClassName?: string;
  /** 代码块容器样式 —— 转发给 `renderCode`，未注入渲染器时作用于默认代码元素。 */
  codeStyle?: React.CSSProperties;
  /** 隐藏代码块复制按钮 —— 转发给 `renderCode`。 */
  hiddenCodeCopyButton?: boolean;
  /** 代码块渲染 —— 调用方注入自己的实现（语法高亮 / 复制按钮等）。 */
  renderCode?: (params: AiMessageTextCodeParams) => React.ReactNode;
  /** 本地文件链接渲染 —— 调用方注入自己的实现（desktop 传 `LocalFileLink`）。 */
  renderLocalFileLink?: (params: AiLocalFileLinkParams) => React.ReactNode;
  /** 本地文件链接点击 —— 传了就接管本地路径链接的点击行为。 */
  onLocalFileLink?: (path: string) => void;
  /** 顶部徽标 —— desktop 用（cron 徽标），KB 不传。 */
  badge?: React.ReactNode;
  /** 团队成员头像 —— desktop 用，KB 不传。 */
  avatar?: React.ReactNode;
  /** 文件区 —— desktop 用，KB 不传。 */
  files?: React.ReactNode;
  /** 复制行 / fork / 时间戳 —— desktop 用，KB 不传。 */
  footer?: React.ReactNode;
};

export const AiMessageText: React.FC<AiMessageTextProps> = ({
  message,
  className,
  contentClassName,
  codeStyle,
  hiddenCodeCopyButton,
  renderCode,
  renderLocalFileLink,
  onLocalFileLink,
  badge,
  avatar,
  files,
  footer,
}) => {
  const text = typeof message.content?.content === 'string' ? message.content.content : '';

  /*
   * 代码块渲染。
   *
   * - 调用方注入了 `renderCode` → 用它，并把 `codeStyle` / `hiddenCodeCopyButton`
   *   一起传下去（desktop 的 `CodeBlock` 正好吃这两个 props）。
   * - 没注入 → 用共享层的默认代码元素，并把 `codeStyle` 应用上去。
   */
  const codeRenderer = React.useMemo(() => {
    if (renderCode) {
      return (params: AiCodeBlockParams) => renderCode({ ...params, codeStyle, hiddenCodeCopyButton });
    }
    if (!codeStyle) return undefined;
    return ({ value, language }: AiCodeBlockParams) => (
      <code className={language ? `language-${language}` : undefined} style={codeStyle}>
        {value}
      </code>
    );
  }, [codeStyle, hiddenCodeCopyButton, renderCode]);

  /*
   * 本地文件链接。
   *
   * 优先用调用方注入的 `renderLocalFileLink`（desktop 传自己的 `LocalFileLink`）；
   * 没注入但传了 `onLocalFileLink` → 共享层解析出路径并回调；
   * 都没有 → 交回 Markdown 的普通链接处理。
   */
  const localFileLinkRenderer = React.useMemo(() => {
    if (renderLocalFileLink) return renderLocalFileLink;
    if (!onLocalFileLink) return undefined;
    return ({ href, children }: AiLocalFileLinkParams) => {
      const path = resolveLocalFileLinkPath(href);
      if (!path) return null;
      return (
        <a
          href={toLocalFileHref(path)}
          onClick={(event) => {
            event.preventDefault();
            onLocalFileLink(path);
          }}
        >
          {children}
        </a>
      );
    };
  }, [onLocalFileLink, renderLocalFileLink]);

  /*
   * URL 清洗 —— react-markdown 的默认策略把 `C:/Users/...` 这种 Windows
   * 本地路径当成「未知协议」清空，本地文件链接就识别不出来了。
   * 保留能识别成本地路径的 href，其余照默认策略。
   */
  const urlTransform = React.useMemo(
    () => (url: string) => (resolveLocalFileLinkPath(url) ? url : defaultUrlTransform(url)),
    []
  );

  // 空内容不渲染 —— 与 desktop 一致，避免留下一条空消息的占位。
  if (!text.trim()) return null;

  const isUserMessage = message.position === 'right';

  return (
    <div className={className} data-testid='ai-message-text'>
      {badge}
      {avatar}
      {files}
      <div className={contentClassName} data-testid='ai-message-text-content'>
        {isUserMessage ? (
          // 用户消息走纯文本：保留换行，不解析 Markdown。
          <div className='whitespace-pre-wrap [overflow-wrap:anywhere]' data-testid='ai-message-text-plain'>
            {text}
          </div>
        ) : (
          <AiMarkdown renderCode={codeRenderer} renderLocalFileLink={localFileLinkRenderer} urlTransform={urlTransform}>
            {text}
          </AiMarkdown>
        )}
      </div>
      {footer}
    </div>
  );
};

export default AiMessageText;
