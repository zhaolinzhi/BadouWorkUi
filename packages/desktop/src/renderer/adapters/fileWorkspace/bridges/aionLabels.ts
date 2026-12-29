/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桌面的 i18n → 包的 `FileWorkspaceLabels`。
 *
 * **为什么是工厂函数而不是一个常量对象**：包的词条要随桌面语言切换（桌面用
 * `useTranslation()`，切语言会重渲染），而常量对象只会在模块求值时算一次 ——
 * 切到英文后词条还停在中文。传 `t` 进来、每次渲染重建，语言切换才是活的。
 * 桌面的调用点本就在 React 组件里（3c 的 `ExplorerContainer`），拿得到 `t`。
 *
 * **产出的是完整对象**（`FileWorkspaceLabels`，不是 `Partial`）：包的
 * `FileWorkspaceLabelsProvider` 接受 `Partial` 并逐键合并，但那会把「桌面无对应
 * 词条」的判断藏进合并语义里。这里逐条写明「映射到桌面的哪个 key」或「为什么
 * 保留包的默认值」，读者一眼能看出哪些词还没接上。
 *
 * **没有对应词条时传 `defaultValue`**：`t(key, { defaultValue })` 在 key 缺失时
 * 返回 defaultValue，而不是 i18next 的「回显 key 本身」。所以这里把包的中文词条
 * 逐键传成 defaultValue（副本见 `labelsFallback.ts`）—— 缺一条就退回一句中文，
 * 而不是把 `conversation.explorer.foo` 这串 key 显示给用户。
 *
 * ⚠️ **桌面侧有几条 key 目前在词条表里不存在**（`preview.refresh.*` /
 * `preview.oversized.*` / `preview.unsupported.*` / `preview.saveConflict` 在
 * `PreviewToolbar.tsx`、`PreviewPanel.tsx` 里被 `t()` 调用，但
 * `locales/` 下的 `preview.json` 没有它们，`i18n-keys.d.ts` 也没有）—— 桌面那几处今天
 * 就会显示成 key 本身。桥这里**不引用那些 key**（引用了 `t()` 的强类型也会拦），
 * 一律保留包的默认值，并在下面逐条注明。
 */

import type { TFunction } from 'i18next';

import type { FileWorkspaceLabels } from '@badouwork/file-workspace';

import { fallbackLabels } from './labelsFallback';

/**
 * 把桌面的 i18n 翻成包的词条。
 *
 * @param t `useTranslation()` 的 `t`。桌面切语言时会重渲染，词条随之更新。
 */
export const createAionLabels = (t: TFunction): FileWorkspaceLabels => ({
  // ── 搜索（桌面 explorer 搜索面板的同一批词条）─────────────────────────────
  searchPlaceholder: t('conversation.explorer.search.placeholder', {
    defaultValue: fallbackLabels.searchPlaceholder,
  }),
  searchEmpty: t('conversation.explorer.search.empty', { defaultValue: fallbackLabels.searchEmpty }),
  searchSearching: t('conversation.explorer.search.searching', {
    defaultValue: fallbackLabels.searchSearching,
  }),
  // `{{count}}` 由**包**在渲染时替换（`FileTreeSearch.tsx:160` 的
  // `.replace('{{count}}', ...)`），所以这里原样取桌面词条 —— 桌面的
  // `limitReached` 也带 `{{count}}`，占位符对得上。**不能在这里自己插值**：
  // 插完包再 replace 就找不到了。
  searchLimitReached: t('conversation.explorer.search.limitReached', {
    defaultValue: fallbackLabels.searchLimitReached,
  }),

  // ── 标签页 / 面板 ────────────────────────────────────────────────────────
  noTabs: t('preview.noTabs', { defaultValue: fallbackLabels.noTabs }),
  // 桌面关闭按钮的 tooltip 用的是 `common.close`（「关闭」），与包的默认值同义。
  closeTab: t('common.close', { defaultValue: fallbackLabels.closeTab }),
  collapsePanel: t('preview.collapsePanel', { defaultValue: fallbackLabels.collapsePanel }),
  source: t('preview.source', { defaultValue: fallbackLabels.source }),
  preview: t('preview.preview', { defaultValue: fallbackLabels.preview }),
  save: t('common.save', { defaultValue: fallbackLabels.save }),
  unsavedChanges: t('preview.unsavedChangesTitle', {
    defaultValue: fallbackLabels.unsavedChanges,
  }),
  // 桌面的「开启分屏」比包的「分屏」更明确，取桌面的。
  openSplitScreen: t('preview.openSplitScreen', { defaultValue: fallbackLabels.openSplitScreen }),
  closeSplitScreen: t('preview.closeSplitScreen', { defaultValue: fallbackLabels.closeSplitScreen }),
  download: t('common.download', { defaultValue: fallbackLabels.download }),

  // ── 刷新（桌面 PreviewToolbar 用 `preview.refresh.*`，但那些 key 在词条表
  //    里不存在 —— 见文件头。所以这里退到 `common.refresh`，并保留包的
  //    「有更新 / 暂不支持刷新」两条，桌面无对应。）───────────────────────────
  refresh: t('common.refresh', { defaultValue: fallbackLabels.refresh }),
  refreshHasUpdate: fallbackLabels.refreshHasUpdate,
  refreshUnavailable: fallbackLabels.refreshUnavailable,

  // ── 保存 ────────────────────────────────────────────────────────────────
  saveFailed: t('common.saveFailed', { defaultValue: fallbackLabels.saveFailed }),
  // 桌面 `PreviewPanel.tsx` 用的 `preview.saveConflict` 同样不在词条表里，
  // 且它那句还带了「你的改动仍在，未保存」这一层信息 —— 语义比包的默认值
  // 更丰富。保留包的默认值，等桌面把那条词条补回来再映射。
  saveConflict: fallbackLabels.saveConflict,

  // ── 异常占位（文件不存在 / 过大 / 不支持 / 加载失败）─────────────────────
  missingFileTitle: t('preview.missingFile.title', {
    defaultValue: fallbackLabels.missingFileTitle,
  }),
  // 桌面的 `missingFile` 只有 title，没有 detail 那一句。
  missingFileDetail: fallbackLabels.missingFileDetail,
  // `preview.oversized.*` / `preview.unsupported.*` 不在词条表里（见文件头）。
  oversizedTitle: fallbackLabels.oversizedTitle,
  oversizedDetail: fallbackLabels.oversizedDetail,
  unsupportedTitle: fallbackLabels.unsupportedTitle,
  unsupportedDetail: fallbackLabels.unsupportedDetail,
  loadFailed: fallbackLabels.loadFailed,
  retry: t('common.retry', { defaultValue: fallbackLabels.retry }),

  // ── 连接 ────────────────────────────────────────────────────────────────
  // 桌面没有「文件树数据通道断开」这个概念的词条（`mcp.status.disconnected`
  // 说的是 MCP 连接，语义不同，不能借）。保留包的默认值。
  connectionLost: fallbackLabels.connectionLost,
});
