/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { getCodeEditorConfig } from './codeEditorConfig';

/**
 * Build the font/appearance extension from the central code editor config.
 */
export const codeEditorFontTheme = (): Extension => {
  const cfg = getCodeEditorConfig();
  return EditorView.theme({
    '&': { fontSize: cfg.fontSize },
    '.cm-content': { fontFamily: cfg.fontFamily, lineHeight: cfg.lineHeight },
    '.cm-gutters': { fontFamily: cfg.fontFamily },
  });
};

/**
 * Surface colors follow the package's semantic tokens (`var(--fw-bg-*)`),
 * not CodeMirror's built-in light/dark background, so every editor matches the
 * host's theme. Wrap in `Prec.highest(...)` at the call site so it beats the
 * built-in theme background.
 */
export const codeEditorSurfaceTheme = (): Extension =>
  EditorView.theme({
    '&': { backgroundColor: 'var(--fw-bg-1)' },
    '.cm-gutters': { backgroundColor: 'var(--fw-bg-1)', borderRight: '1px solid var(--fw-border)' },
    '.cm-activeLine': { backgroundColor: 'var(--fw-bg-2)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--fw-bg-2)' },
  });

/**
 * Map the active color scheme to the base CodeMirror theme identifier.
 * This is the seam for future custom color schemes; currently maps light/dark
 * to the built-in themes.
 */
export const getCodeEditorBaseTheme = (colorScheme: 'light' | 'dark'): 'light' | 'dark' => colorScheme;
