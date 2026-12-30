/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import './tokens.css';

/** 主题变量名 → 值。宿主传入的键会覆盖包内默认值。 */
export type FileWorkspaceTheme = Record<string, string>;

export const defaultTheme: FileWorkspaceTheme = {};

/**
 * 把主题变量写成行内 style。
 *
 * 用行内 style 而不是给宿主一个包裹元素：这样宿主可以把变量挂在自己的
 * 任意祖先上，包内组件自己不再重复挂一遍。
 */
export const themeToStyle = (theme?: FileWorkspaceTheme): Record<string, string> => {
  if (!theme) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(theme)) {
    if (!key.startsWith('--')) continue;
    out[key] = value;
  }
  return out;
};
