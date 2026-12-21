/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useLabels } from '../../i18n/useLabels';
import styles from './FilePreviewTabs.module.css';

/**
 * 单个 tab 的最大宽度。
 *
 * 标题可以任意长（"某某官网 - 首页 - 欢迎光临……"），不设上限时一个 tab 就
 * 撑满整条 tab 栏，用户完全看不出还有别的 tab。
 */
const MAX_TAB_WIDTH_PX = 180;

export type FilePreviewTabItem = {
  id: string;
  title: string;
  /** 有未保存的修改 */
  isDirty?: boolean;
};

export type FilePreviewTabsProps = {
  tabs: FilePreviewTabItem[];
  activeTabId: string | null;
  onSwitchTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onContextMenu?: (e: React.MouseEvent, tabId: string) => void;
  onClosePanel?: () => void;
};

export const FilePreviewTabs: React.FC<FilePreviewTabsProps> = ({
  tabs,
  activeTabId,
  onSwitchTab,
  onCloseTab,
  onContextMenu,
  onClosePanel,
}) => {
  const labels = useLabels();

  return (
    <div className={styles.root}>
      <div className={styles.scroll}>
        {tabs.length === 0 ? (
          <div className={styles.empty}>{labels.noTabs}</div>
        ) : (
          tabs.map((tab) => (
            <div
              key={tab.id}
              className={styles.tab}
              data-active={tab.id === activeTabId}
              style={{ maxWidth: `${MAX_TAB_WIDTH_PX}px` }}
              onClick={() => onSwitchTab(tab.id)}
              onContextMenu={(e) => onContextMenu?.(e, tab.id)}
              onAuxClick={(e) => {
                // 中键关闭。中键在浏览器里默认触发自动滚动，preventDefault 只作用
                // 在这个 tab 上——全局拦截会破坏页面其它地方的正常中键行为。
                if (e.button !== 1) return;
                e.preventDefault();
                e.stopPropagation();
                onCloseTab(tab.id);
              }}
            >
              <span className={styles.title} title={tab.title}>
                {tab.title}
              </span>
              {tab.isDirty && <span className={styles.dirty} data-dirty='true' title={labels.unsavedChanges} />}
              <span
                className={styles.close}
                title={labels.closeTab}
                onClick={(e) => {
                  // 阻止冒泡，否则关闭会同时触发切换。
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
              >
                <svg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
                  <line x1='18' y1='6' x2='6' y2='18' />
                  <line x1='6' y1='6' x2='18' y2='18' />
                </svg>
              </span>
            </div>
          ))
        )}
      </div>
      {onClosePanel && (
        <div className={styles.collapse} title={labels.collapsePanel} onClick={onClosePanel}>
          <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
            <polyline points='9 18 15 12 9 6' />
          </svg>
        </div>
      )}
    </div>
  );
};
