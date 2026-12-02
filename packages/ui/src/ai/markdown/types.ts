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
import type React from 'react';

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
};
