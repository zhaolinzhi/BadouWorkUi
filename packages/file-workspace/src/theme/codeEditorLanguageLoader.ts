/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { LanguageDescription, type LanguageSupport } from '@codemirror/language';
import { languages } from '@codemirror/language-data';

/** 大文件阈值：超过则关闭语法高亮保响应性。与桌面端 Preview 的常量同值。 */
export const LARGE_TEXT_VIEWER_THRESHOLD = 30_000;

/**
 * Resolve a CodeMirror language description by an explicit language name first,
 * then by file extension as a fallback. Returns null when nothing matches so
 * callers can fall back to plain text.
 */
export const matchLanguageDescription = (languageName?: string, fileName?: string): LanguageDescription | null => {
  if (languageName) {
    const byName = LanguageDescription.matchLanguageName(languages, languageName, true);
    if (byName) return byName;
  }
  if (fileName) {
    const byFile = LanguageDescription.matchFilename(languages, fileName);
    if (byFile) return byFile;
  }
  return null;
};

/**
 * Lazily load the {@link LanguageSupport} for the matched language. The dynamic
 * import is wrapped so it never throws: any load failure (or no match) resolves
 * to null, letting the editor degrade gracefully to plain text.
 */
export const loadLanguageSupport = async (
  languageName?: string,
  fileName?: string
): Promise<LanguageSupport | null> => {
  const desc = matchLanguageDescription(languageName, fileName);
  if (!desc) return null;
  try {
    return await desc.load();
  } catch {
    return null;
  }
};

/**
 * Large-file guard for syntax highlighting. When content exceeds the threshold
 * we disable highlighting to keep the editor responsive. This only turns off
 * highlighting — content is never truncated.
 */
export const shouldDisableHighlighting = (length: number): boolean => length > LARGE_TEXT_VIEWER_THRESHOLD;
