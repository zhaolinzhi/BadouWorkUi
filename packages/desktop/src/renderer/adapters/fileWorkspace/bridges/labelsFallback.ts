/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `FileWorkspaceLabels` 的**中文兜底**（桌面侧的一份副本）。
 *
 * **为什么要副本而不是 `import { zhCNLabels }`**：阶段 3b 的纪律是 adapter 对包
 * **只 type-only import** —— 编译期擦除，不需要在打包器里配 alias 才能通过类型
 * 检查（alias 由 Task 1 加，但运行时的值 import 会把包拉进桌面的模块图）。
 * 兜底文案是**纯数据**，副本的成本是一次人工同步；代价（漂移）由
 * `bridges.test.ts` 的**两条**用例守住：**键集合**与**每个值**都必须与包的
 * `FileWorkspaceLabels` 一致 —— 包的类型或文案一改，用例就红。
 *
 * ⚠️ 这份副本**只在桌面缺对应词条时**才会显示出来（见 `aionLabels.ts` 的逐条
 * 说明）。桌面词条齐全的那些，显示的是桌面的 `t()` 结果，与这里无关。
 *
 * 值的来源：`packages/file-workspace/src/i18n/labels.ts` 的 `zhCNLabels`。
 */

import type { FileWorkspaceLabels } from '@badouwork/file-workspace';

/** 包内自带的中文词条（桌面侧副本，见文件头）。 */
export const fallbackLabels: FileWorkspaceLabels = {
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
