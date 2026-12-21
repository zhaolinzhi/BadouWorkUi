/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import type { FileViewerProps } from '../../../core/ports';
import styles from './ImageViewer.module.css';

/**
 * 图片预览。输入是已解析好的 URL（data URL 或 http URL）——读文件是宿主的活。
 *
 * props 是 `FileViewerProps` 的子集，可直接放进 `FileViewerRegistry`。
 */
export const ImageViewer: React.FC<FileViewerProps> = ({ content, fileName }) => {
  if (!content) return null;
  return <img className={styles.image} src={content} alt={fileName ?? ''} />;
};
