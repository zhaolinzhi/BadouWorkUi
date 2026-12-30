/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 包内全部面向用户的文案。
 *
 * 与 `@aionui/ui` 的「零文案」约定不同：这是一个**要发到 npm 的独立包**，
 * 消费者不一定有 i18n 体系，因此包自带中英词条，宿主可用 `labels` prop 覆盖。
 */
export type FileWorkspaceLabels = {
  searchPlaceholder: string;
  searchEmpty: string;
  searchSearching: string;
  /**
   * 命中被宿主上限截断时的提示。词条是纯数据（`Partial<FileWorkspaceLabels>`
   * 要能整键覆盖），不能是函数——所以条数用 `{{count}}` 占位，由**包**在渲染时
   * 替换成实际命中条数。
   *
   * **宿主覆盖这个词条时必须保留 `{{count}}`**：漏了不会报错，只会静默显示成
   * 一句没有数字的话。
   */
  searchLimitReached: string;
  noTabs: string;
  closeTab: string;
  collapsePanel: string;
  source: string;
  preview: string;
  save: string;
  unsavedChanges: string;
  openSplitScreen: string;
  closeSplitScreen: string;
  download: string;
  refresh: string;
  refreshHasUpdate: string;
  refreshUnavailable: string;
  saveFailed: string;
  saveConflict: string;
  missingFileTitle: string;
  missingFileDetail: string;
  oversizedTitle: string;
  oversizedDetail: string;
  unsupportedTitle: string;
  unsupportedDetail: string;
  loadFailed: string;
  retry: string;
  connectionLost: string;
};

export const zhCNLabels: FileWorkspaceLabels = {
  searchPlaceholder: '按文件名搜索',
  searchEmpty: '没有匹配的文件',
  searchSearching: '搜索中…',
  searchLimitReached: '搜索结果过多，仅显示前 {{count}} 项',
  noTabs: '没有打开的文件',
  closeTab: '关闭',
  collapsePanel: '收起面板',
  source: '原文',
  preview: '预览',
  save: '保存',
  unsavedChanges: '有未保存的修改',
  openSplitScreen: '分屏',
  closeSplitScreen: '关闭分屏',
  download: '下载',
  refresh: '刷新',
  refreshHasUpdate: '文件有更新',
  refreshUnavailable: '暂不支持刷新',
  saveFailed: '保存失败',
  saveConflict: '文件已被其他改动更新，保存被拒绝',
  missingFileTitle: '文件不存在',
  missingFileDetail: '文件可能已被移动或删除',
  oversizedTitle: '文件过大',
  oversizedDetail: '文件超过大小上限，未加载内容',
  unsupportedTitle: '无法预览该格式',
  unsupportedDetail: '当前格式不支持预览',
  loadFailed: '加载失败',
  retry: '重试',
  connectionLost: '已断开，正在重连',
};

export const enLabels: FileWorkspaceLabels = {
  searchPlaceholder: 'Search by file name',
  searchEmpty: 'No matching files',
  searchSearching: 'Searching…',
  searchLimitReached: 'Too many results — showing the first {{count}}',
  noTabs: 'No file open',
  closeTab: 'Close',
  collapsePanel: 'Collapse panel',
  source: 'Source',
  preview: 'Preview',
  save: 'Save',
  unsavedChanges: 'Unsaved changes',
  openSplitScreen: 'Split',
  closeSplitScreen: 'Close split',
  download: 'Download',
  refresh: 'Refresh',
  refreshHasUpdate: 'File has updates',
  refreshUnavailable: 'Refresh unavailable',
  saveFailed: 'Save failed',
  saveConflict: 'The file changed elsewhere; the save was refused',
  missingFileTitle: 'File not found',
  missingFileDetail: 'The file may have been moved or deleted',
  oversizedTitle: 'File too large',
  oversizedDetail: 'The file exceeds the size limit and was not loaded',
  unsupportedTitle: 'Cannot preview this format',
  unsupportedDetail: 'This format is not supported for preview',
  loadFailed: 'Failed to load',
  retry: 'Retry',
  connectionLost: 'Disconnected, reconnecting…',
};
