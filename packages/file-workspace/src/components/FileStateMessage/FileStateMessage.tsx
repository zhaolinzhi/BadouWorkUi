/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useLabels } from '../../i18n/useLabels';
import type { PreviewStatus } from '../../core/types';
import styles from './FileStateMessage.module.css';

export type FileStateMessageProps = {
  status: Extract<PreviewStatus, 'missing' | 'oversized' | 'unsupported' | 'error'>;
  /** 覆盖默认标题（例如保存冲突时显示「文件已被其他改动更新」） */
  title?: string;
  /** 补充说明（例如超限时的大小与阈值） */
  detail?: string;
  /** 逃生出口（例如「在系统中打开」） */
  action?: React.ReactNode;
};

/**
 * 读不到内容时的三态提示。
 *
 * 刻意不给「空白 + 报错」：用户点了文件却什么也没发生，比报错更难排查。
 */
export const FileStateMessage: React.FC<FileStateMessageProps> = ({ status, title: titleOverride, detail, action }) => {
  const labels = useLabels();
  const title =
    titleOverride ??
    (status === 'missing'
      ? labels.missingFileTitle
      : status === 'oversized'
        ? labels.oversizedTitle
        : status === 'unsupported'
          ? labels.unsupportedTitle
          : labels.loadFailed);
  const fallback =
    status === 'missing'
      ? labels.missingFileDetail
      : status === 'oversized'
        ? labels.oversizedDetail
        : status === 'unsupported'
          ? labels.unsupportedDetail
          : labels.loadFailed;

  return (
    <div className={styles.root} data-testid={`file-state-${status}`}>
      <div className={styles.title}>{title}</div>
      {detail ? <div className={styles.detail}>{detail}</div> : <div className={styles.detail}>{fallback}</div>}
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
};
