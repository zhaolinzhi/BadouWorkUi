/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useLabels } from '../../i18n/useLabels';
import type { PreviewContentType } from '../../core/types';
import styles from './FilePreviewToolbar.module.css';

export type FilePreviewToolbarProps = {
  contentType: PreviewContentType;
  viewMode: 'source' | 'preview';
  onViewModeChange: (mode: 'source' | 'preview') => void;
  /** 分屏开关；不传则不渲染分屏按钮 */
  onSplitScreenToggle?: () => void;
  isSplitScreenEnabled?: boolean;
  /** 内容不可操作（超限/不支持）时隐藏内容相关按钮 */
  hasNoRenderableContent?: boolean;
  /** 文件在磁盘上时才给下载 */
  hasFilePath?: boolean;
  onDownload?: () => void;
  /** 刷新按钮状态：'hidden' 不渲染 */
  refreshState?: 'hidden' | 'idle' | 'updated' | 'disabled' | 'idle-no-signal';
  refreshActionable?: boolean;
  onRefresh?: () => void;
  onClose?: () => void;
  /** 宿主注入的额外内容 */
  leftExtra?: React.ReactNode;
  rightExtra?: React.ReactNode;
};

/**
 * 预览工具栏。
 *
 * 「原文/预览」只对有源码视图的类型有意义（markdown / html / diff）；
 * 内容读不到时（超限、不支持）把内容相关操作全隐藏，但下载与「在系统中打开」
 * 照旧——那是用户唯一的出路。
 */
export const FilePreviewToolbar: React.FC<FilePreviewToolbarProps> = ({
  contentType,
  viewMode,
  onViewModeChange,
  onSplitScreenToggle,
  isSplitScreenEnabled = false,
  hasNoRenderableContent = false,
  hasFilePath = false,
  onDownload,
  refreshState,
  refreshActionable = false,
  onRefresh,
  onClose,
  leftExtra,
  rightExtra,
}) => {
  const labels = useLabels();
  const showViewSwitch =
    (contentType === 'markdown' || contentType === 'html' || contentType === 'diff') && !hasNoRenderableContent;
  const showSplit = showViewSwitch && contentType !== 'diff' && Boolean(onSplitScreenToggle);
  const showDownload = hasFilePath && Boolean(onDownload);
  const showRefresh = refreshState !== undefined && refreshState !== 'hidden';

  const refreshTitle =
    refreshState === 'updated'
      ? labels.refreshHasUpdate
      : refreshState === 'disabled'
        ? labels.refreshUnavailable
        : labels.refresh;

  return (
    <div className={styles.root}>
      <div className={styles.left}>
        {showViewSwitch && (
          <>
            <div
              className={styles.switch}
              data-active={viewMode === 'source'}
              onClick={() => onViewModeChange('source')}
            >
              {labels.source}
            </div>
            <div
              className={styles.switch}
              data-active={viewMode === 'preview'}
              onClick={() => onViewModeChange('preview')}
            >
              {labels.preview}
            </div>
          </>
        )}
        {showSplit && (
          <div
            className={styles.action}
            data-active={isSplitScreenEnabled}
            onClick={() => onSplitScreenToggle?.()}
            title={isSplitScreenEnabled ? labels.closeSplitScreen : labels.openSplitScreen}
          >
            <svg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
              <rect x='3' y='3' width='18' height='18' rx='2' />
              <line x1='12' y1='3' x2='12' y2='21' />
            </svg>
          </div>
        )}
        {leftExtra}
      </div>
      <div className={styles.right}>
        {showRefresh && (
          <div
            data-testid='file-preview-refresh'
            data-refresh-state={refreshState}
            className={styles.action}
            data-disabled={!refreshActionable}
            onClick={refreshActionable ? onRefresh : undefined}
            title={refreshTitle}
          >
            <svg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
              <path d='M21 12a9 9 0 1 1-3-6.7' />
              <polyline points='21 3 21 9 15 9' />
            </svg>
            <span>{labels.refresh}</span>
          </div>
        )}
        {rightExtra}
        {showDownload && (
          <div className={styles.action} onClick={() => onDownload?.()} title={labels.download}>
            <svg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
              <path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' />
              <polyline points='7 10 12 15 17 10' />
              <line x1='12' y1='15' x2='12' y2='3' />
            </svg>
            <span>{labels.download}</span>
          </div>
        )}
        {onClose && (
          <div className={styles.action} onClick={onClose} title={labels.collapsePanel}>
            <svg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
              <polyline points='9 18 15 12 9 6' />
            </svg>
          </div>
        )}
      </div>
    </div>
  );
};
