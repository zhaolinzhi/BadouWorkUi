/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Markdown 代码块的 Shiki 主题名。
 *
 * 刻意**不**从 `streamdown` 导入 `BundledTheme`：那会让本包多一个第三方类型
 * 依赖，而这里只需要两个固定的主题名。宿主把它喂给自己的高亮管线时，
 * 具体类型由宿主那边的 Shiki 版本决定。
 */
export type MarkdownShikiTheme = 'github-light' | 'github-dark';

/**
 * The [light, dark] Shiki theme pair used for code blocks in markdown preview.
 * This is the seam for custom themes: changing the mapping here is enough.
 */
const MARKDOWN_SHIKI_THEMES: [MarkdownShikiTheme, MarkdownShikiTheme] = ['github-light', 'github-dark'];

/** Returns the [light, dark] Shiki theme pair for markdown code blocks. */
export const getMarkdownShikiThemes = (): [MarkdownShikiTheme, MarkdownShikiTheme] => MARKDOWN_SHIKI_THEMES;

/** Maps the active color scheme to a Mermaid built-in theme name. */
export const getMermaidTheme = (colorScheme: 'light' | 'dark'): 'default' | 'dark' =>
  colorScheme === 'dark' ? 'dark' : 'default';
