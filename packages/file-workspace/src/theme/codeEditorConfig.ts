/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 集中的代码编辑器配置（字体 / 字号 / 缩进 / 换行）。
 * 与 codeEditorTheme.ts 拆开是历史结构：桌面端原本就是两个文件，原样搬进包内。
 */
export type CodeEditorConfig = {
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  tabSize: number;
  wrap: boolean;
};

export const DEFAULT_CODE_EDITOR_CONFIG: CodeEditorConfig = {
  fontFamily: 'var(--fw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
  fontSize: 'var(--fw-code-font-size, 13px)',
  lineHeight: '1.5',
  tabSize: 2,
  wrap: true,
};

/** 取当前代码编辑器配置。 */
export const getCodeEditorConfig = (): CodeEditorConfig => DEFAULT_CODE_EDITOR_CONFIG;
