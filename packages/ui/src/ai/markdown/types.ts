/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享层 Markdown 渲染器的类型。
 *
 * 设计要点：desktop 侧独有的能力（本地文件链接、本地图片预览、代码高亮、
 * Mermaid 图表、Shadow DOM 主题隔离）**不写死在这里**，而是留成 slot 由
 * 调用方注入 —— 主应用注入自己的实现，KB 微应用不注入就自动降级。
 */
import type { Options } from 'react-markdown';
import type React from 'react';

/**
 * remark 插件列表的类型 —— 从 react-markdown 的 `Options` 里取，
 * 不直接依赖 `unified`（它只是 react-markdown 的传递依赖，不是我们的直接依赖）。
 */
type PluggableList = NonNullable<Options['remarkPlugins']>;

/** 代码块渲染的入参。 */
export type AiCodeBlockParams = {
  /** 代码正文。 */
  value: string;
  /** 语言标识（小写，如 `js`）。行内代码时为空。 */
  language: string;
  /** 是否是行内代码。 */
  inline: boolean;
};

/** 本地文件链接的渲染入参。 */
export type AiLocalFileLinkParams = {
  /** 链接原始 href。 */
  href: string;
  /** 链接文字。 */
  children: React.ReactNode;
};

/**
 * 共享层 Markdown 渲染器支持的扩展点。
 *
 * 全部可选 —— 不传就用内置的降级实现。
 */
export type AiMarkdownSlots = {
  /**
   * 代码块渲染。
   *
   * desktop 传自己的 `CodeBlock`（语法高亮 + 折叠 + Mermaid），
   * KB 微应用不传 —— 降级成普通 `<pre><code>`。
   */
  renderCode?: (params: AiCodeBlockParams) => React.ReactNode;
  /**
   * 本地文件链接渲染。
   *
   * desktop 传 `LocalFileLink`；不传则当普通外链处理。
   */
  renderLocalFileLink?: (params: AiLocalFileLinkParams) => React.ReactNode;
  /**
   * 图片渲染。
   *
   * desktop 传 `LocalImageView`；不传则渲染普通 `<img>`。
   */
  renderImage?: (params: { src: string; alt: string }) => React.ReactNode;
  /**
   * 外链点击处理。
   *
   * desktop 传「优先开应用内浏览器预览、否则开系统浏览器」；
   * 不传则用浏览器默认行为（`target=_blank`）。
   */
  onOpenLink?: (href: string) => void;
  /**
   * URL 安全清洗。
   *
   * 默认用 react-markdown 的 `defaultUrlTransform`（只放行 http/https/mailto 等）。
   *
   * desktop 要**保留本地文件路径**（`C:/Users/...`）—— 默认策略会把 `C:` 当成
   * 未知协议清空 href，本地文件链接就识别不出来了，所以那里传自己的实现。
   */
  urlTransform?: (url: string) => string;
};

export type AiMarkdownProps = AiMarkdownSlots & {
  /** Markdown 原文。 */
  children: string;
  /** 外层 className。 */
  className?: string;
  /** 是否渲染原始 HTML（仅可信来源用）。 */
  allowHtml?: boolean;
  /**
   * 额外的 remark 插件 —— 追加在内置插件（gfm / math / breaks）之后。
   *
   * 共享层不认具体是哪个插件：desktop 侧的「正文里的裸文件路径转成链接」
   * （`remarkFilePaths`）是**主应用特有**的能力，共享层不该认识它 ——
   * 由调用方在这里注入，共享层只负责按顺序挂上。
   *
   * 插件必须是 **attacher**（返回 transformer 的函数）—— unified 会调用
   * attacher 并用它返回的 transformer；直接把 transformer 传进来会让
   * unified 用 processor 去调用它。
   */
  remarkPlugins?: PluggableList;
  /**
   * 外层容器的 ref —— 调用方要测量 / 聚焦那个 div 时用。
   *
   * 共享层的 `AiMarkdown` 自己渲染外层 div，调用方拿不到它 ——
   * 这个 prop 把那个 div 递出去（desktop 的 `markdown-shadow-body` 靠它定位）。
   */
  containerRef?: React.Ref<HTMLDivElement>;
};
