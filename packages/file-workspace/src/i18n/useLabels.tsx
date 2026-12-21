/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useMemo } from 'react';
import { zhCNLabels, type FileWorkspaceLabels } from './labels';

const LabelsContext = createContext<FileWorkspaceLabels>(zhCNLabels);

export const FileWorkspaceLabelsProvider: React.FC<{
  labels?: Partial<FileWorkspaceLabels>;
  children: React.ReactNode;
}> = ({ labels, children }) => {
  const value = useMemo(() => {
    if (!labels) return zhCNLabels;
    // 过滤掉显式的 undefined：`Partial<T>` 允许 `{ key: undefined }`，直接展开会
    // 用 undefined 覆盖掉中文兜底，渲染出 undefined 而不是回落——静默失败。
    const entries = Object.entries(labels).filter(([, v]) => v !== undefined);
    return { ...zhCNLabels, ...Object.fromEntries(entries) };
  }, [labels]);
  return <LabelsContext.Provider value={value}>{children}</LabelsContext.Provider>;
};

// 再导出词条类型：调用方常从 hook 所在模块一并 import 类型。
export type { FileWorkspaceLabels } from './labels';

/** 取当前词条。包外必须由 `FileWorkspaceLabelsProvider` 包裹或有默认值。 */
export const useLabels = (): FileWorkspaceLabels => useContext(LabelsContext);
