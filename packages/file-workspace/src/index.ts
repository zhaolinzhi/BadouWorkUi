/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export const PACKAGE_NAME = '@badouwork/file-workspace';

export { FileWorkspace } from './components/FileWorkspace/FileWorkspace';
export type { FileWorkspaceProps } from './components/FileWorkspace/FileWorkspace';
export { FileTree } from './components/FileTree/FileTree';
export type { FileTreeProps, FileTreeHandle } from './components/FileTree/FileTree';
export { FileTreeSearch } from './components/FileTreeSearch/FileTreeSearch';
export type { FileTreeSearchProps } from './components/FileTreeSearch/FileTreeSearch';
export { FilePreviewPanel } from './components/FilePreviewPanel/FilePreviewPanel';
export type { FilePreviewPanelProps } from './components/FilePreviewPanel/FilePreviewPanel';
export { FilePreviewTabs } from './components/FilePreviewTabs/FilePreviewTabs';
export type { FilePreviewTabItem, FilePreviewTabsProps } from './components/FilePreviewTabs/FilePreviewTabs';
export { FilePreviewToolbar } from './components/FilePreviewToolbar/FilePreviewToolbar';
export type { FilePreviewToolbarProps } from './components/FilePreviewToolbar/FilePreviewToolbar';
export { FileStateMessage } from './components/FileStateMessage/FileStateMessage';
export type { FileStateMessageProps } from './components/FileStateMessage/FileStateMessage';
export { FileTreeContextMenu } from './components/FileTreeContextMenu/FileTreeContextMenu';
export type { FileTreeContextMenuProps } from './components/FileTreeContextMenu/FileTreeContextMenu';
export { CodeViewer, DiffViewer, ImageViewer, MarkdownViewer } from './components/viewers';

export { FileWorkspaceLabelsProvider, useLabels } from './i18n/useLabels';
export { zhCNLabels, enLabels } from './i18n/labels';
export type { FileWorkspaceLabels } from './i18n/labels';

export { defaultTheme, themeToStyle } from './theme';
export type { FileWorkspaceTheme } from './theme';

export { createTreeStore } from './store/treeStore';
export { createPreviewStore } from './store/previewStore';
export { isDirty } from './store/previewModel';
export type { TreeStore, TreeView } from './store/treeStore';
export type { PreviewStore, PreviewStoreState } from './store/previewStore';
export type { PreviewTabModel } from './store/previewModel';

export { createMemorySource, createMemoryDeltaSource } from './testing/createMemorySource';
export type { MemorySourceOptions, MemoryTree, MemoryDeltaSource } from './testing/createMemorySource';

export type {
  FileTreeSource,
  FilePreviewAdapter,
  FileViewerProps,
  FileViewerRegistry,
  FileTreeWatchHandlers,
  FileTreeStateAdapter,
} from './core/ports';
export type {
  FileTreeNode,
  FileTreeRoot,
  FileTreeRootMeta,
  FileTreeDelta,
  FileTreeMenuItem,
  FileSearchHit,
  PreviewContentType,
  PreviewMetadata,
  PreviewStatus,
  SaveOutcome,
} from './core/types';
