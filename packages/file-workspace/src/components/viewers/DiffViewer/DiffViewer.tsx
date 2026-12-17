/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { html } from 'diff2html';
import 'diff2html/bundles/css/diff2html.min.css';
import React, { useMemo } from 'react';
import type { FileViewerProps } from '../../../core/ports';
import styles from './DiffViewer.module.css';

/**
 * Diff 预览。`content` 是 unified diff 文本，用 diff2html 渲染。
 *
 * 桌面端实现里的原文/预览切换、side-by-side 开关、下载按钮、选区工具条
 * 都不在包内——那些是宿主工具栏（Task 11+）的能力。
 */
export const DiffViewer: React.FC<FileViewerProps> = ({ content, colorScheme = 'light' }) => {
  const diffHtml = useMemo(
    () =>
      html(content, {
        outputFormat: 'line-by-line',
        drawFileList: false,
        matching: 'lines',
        matchWordsThreshold: 0,
        maxLineLengthHighlight: 20,
        matchingMaxComparisons: 3,
        diffStyle: 'word',
        renderNothingWhenEmpty: false,
      }),
    [content]
  );

  return (
    // diff2html 自带的配色**只认 `.d2h-dark-color-scheme` / `.d2h-light-color-scheme`
    // 类名**，不认别的属性。少了它 `colorScheme` 就是个摆设，深色下仍是一身浅底。
    // 类名来自 diff2html 自身，不引入色值。
    <div
      className={`${styles.root} ${colorScheme === 'dark' ? 'd2h-dark-color-scheme' : 'd2h-light-color-scheme'}`}
      dangerouslySetInnerHTML={{ __html: diffHtml }}
    />
  );
};
