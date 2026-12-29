/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桌面项目文件树面板 —— 阶段 3c 起改用 `@badouwork/file-workspace` 包的
 * `FileTree` + `FileTreeSearch`，数据面由 `adapters/fileWorkspace` 接上。
 *
 * 替代旧的 `ExplorerPanel` + `SearchPanel`：外层容器（tab 栏、attach 按钮、
 * 重命名 Modal、SCM）仍在 `ExplorerContainer` 里，本组件只负责树与搜索。
 */

import { Button } from '@arco-design/web-react';
import type { FileSearchHit, FileTreeNode, FileTreeRoot, TreeStore, TreeView } from '@badouwork/file-workspace';
import { createTreeStore, FileTree, FileTreeSearch, type FileTreeHandle } from '@badouwork/file-workspace';
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ProjectEntryDto } from '@/common/types/project';
import { getFilesFromDropEvent } from '@/renderer/services/FileService';

import {
  AION_THEME_VARS,
  createAionContextMenuItems,
  createAionLabels,
  createAionStateAdapter,
  createAionTreeSource,
  createSubscriptionRegistry,
  getActiveSubscriptionRegistry,
  setActiveSubscriptionRegistry,
  toAionRoots,
  type AionRootStatus,
  type AionTreeSource,
  type SubscribeResult,
  type SubscriptionPort,
  type SubscriptionRegistry,
} from '../../../adapters/fileWorkspace';
import FileTypeIcon from './fileIcon/FileTypeIcon';
import { keyToRef, parentRel, peKey, type RootRef } from './explorerModel';
import { initExplorerRuntime } from './monitorTransport';
import { entryToRootRef } from './projectRoots';

export type AionExplorerPanelProps = {
  projectId: string;
  entries: ProjectEntryDto[];
  workspacePeId?: string;
  /** 当前活跃会话 id（无则不提供「添加到对话」）。 */
  activeConversationId?: string | null;
  onRemoveRoot?: (peId: string) => void;
  onOpenFile?: (peId: string, relativePath: string) => void;
  onRename?: (peId: string, relativePath: string, name: string) => void;
  onDelete?: (peId: string, relativePath: string, name: string) => void;
  onAddToChat?: (peId: string, relativePath: string, name: string, isFile: boolean) => void;
  onAddToNote?: (peId: string, relativePath: string, name: string, isFile: boolean) => void;
  onRevealInFolder?: (peId: string, relativePath: string) => void;
  onCopyRelativePath?: (peId: string, relativePath: string, name: string) => void;
  onCopyAbsolutePath?: (peId: string, relativePath: string) => void;
  onImportFiles?: (peId: string, relativePath: string, filePaths: string[]) => void;
};

/** 宿主要求的命令式操作（容器在 attach 后把新根选中）。 */
export type AionExplorerPanelHandle = {
  select: (ref: string | null) => void;
  reveal: (ref: string) => Promise<void>;
};

type MonitorLike = {
  request?: (method: string, params: unknown) => Promise<unknown>;
  notify?: (method: string, params: unknown) => void;
};

type TreeRuntime = {
  registry: SubscriptionRegistry;
  source: AionTreeSource;
  store: TreeStore<string>;
};

/** 已加载的树视图里出现过的全部 peKey —— 供 `subtreeRefsOf` 算子树。 */
const collectKnownRefs = (view: TreeView<string>): string[] => {
  const refs = new Set<string>();
  for (const root of view.snapshot.roots) refs.add(root.ref);
  for (const [parent, kids] of view.snapshot.children) {
    refs.add(parent);
    for (const kid of kids) refs.add(kid.ref);
  }
  for (const ref of view.expanded) refs.add(ref);
  return [...refs];
};

const findNode = (view: TreeView<string>, ref: string): FileTreeNode<string> | undefined => {
  const stack = [...view.snapshot.roots];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.ref === ref) return node;
    const kids = view.snapshot.children.get(node.ref);
    if (kids) stack.push(...kids);
  }
  return undefined;
};

const createRuntime = (
  projectId: string,
  packageRoots: FileTreeRoot<string>[],
  rootRefs: RootRef[],
  statuses: AionRootStatus[],
  getRootRefs: () => RootRef[]
): TreeRuntime => {
  const port: SubscriptionPort = {
    subscribe: async (refs) => {
      // 端口就绪（幂等）：init 是运行时副作用，不在 render 期做，推迟到真正要发请求时。
      const monitor = initExplorerRuntime() as unknown as MonitorLike;
      if (typeof monitor?.request !== 'function') return { snapshots: [] };
      const result = (await monitor.request('fs/subscribe', { targets: refs })) as SubscribeResult | undefined;
      return { snapshots: result?.snapshots ?? [] };
    },
    unsubscribe: (refs) => {
      const monitor = initExplorerRuntime() as unknown as MonitorLike;
      if (typeof monitor?.notify === 'function') monitor.notify('fs/unsubscribe', { targets: refs });
    },
  };

  const holder: { store: TreeStore<string> | null } = { store: null };
  const registry = createSubscriptionRegistry(port, {
    onReconnect: () => {
      const store = holder.store;
      if (!store) return;
      for (const ref of store.getView().expanded) void store.reload(ref);
    },
  });
  const source = createAionTreeSource({
    registry,
    roots: statuses,
    knownRefs: () => (holder.store ? collectKnownRefs(holder.store.getView()) : []),
    onSnapshot: (ref) => {
      void holder.store?.reload(ref);
    },
    search: {
      getPeNames: () => Object.fromEntries(getRootRefs().map((r) => [r.pe_id, r.title])),
    },
  });
  const stateAdapter = createAionStateAdapter(projectId, { roots: rootRefs });
  const store = createTreeStore(source, { roots: packageRoots, stateAdapter });
  holder.store = store;
  return { registry, source, store };
};

export const AionExplorerPanel = React.forwardRef<AionExplorerPanelHandle, AionExplorerPanelProps>(
  (
    {
      projectId,
      entries,
      workspacePeId,
      activeConversationId,
      onRemoveRoot,
      onOpenFile,
      onRename,
      onDelete,
      onAddToChat,
      onAddToNote,
      onRevealInFolder,
      onCopyRelativePath,
      onCopyAbsolutePath,
      onImportFiles,
    },
    ref
  ) => {
    const { t } = useTranslation();
    const treeRef = useRef<FileTreeHandle<string>>(null);

    const packageRoots = useMemo(() => toAionRoots(entries, { workspacePeId }), [entries, workspacePeId]);
    const rootRefs = useMemo(() => entries.map(entryToRootRef), [entries]);
    const statuses = useMemo<AionRootStatus[]>(
      () => rootRefs.map((r) => ({ pe_id: r.pe_id, runtimeStatus: r.runtimeStatus })),
      [rootRefs]
    );
    const rootsKey = packageRoots.map((r) => r.ref).join('\u0000');
    const rootRefsRef = useRef(rootRefs);
    rootRefsRef.current = rootRefs;

    const runtime = useMemo(
      () => createRuntime(projectId, packageRoots, rootRefs, statuses, () => rootRefsRef.current),
      // 根的**身份集合**变了才重建（增删根）；只有名字/状态变时走下面的 syncRoots。
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [projectId, rootsKey]
    );

    useEffect(() => {
      setActiveSubscriptionRegistry(runtime.registry);
      void runtime.store.init(packageRoots);
      return () => {
        if (getActiveSubscriptionRegistry() === runtime.registry) setActiveSubscriptionRegistry(null);
        runtime.source.cancelSearch();
        runtime.store.dispose();
      };
      // init 只在 store 换新时跑一次（packageRoots 的变化由下面的 syncRoots 管）。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runtime]);

    const statusesKey = statuses.map((s) => `${s.pe_id}:${s.runtimeStatus ?? ''}`).join('\u0000');
    useEffect(() => {
      runtime.source.setRoots(statuses);
      runtime.store.syncRoots(packageRoots);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runtime, rootsKey, statusesKey]);

    useImperativeHandle(
      ref,
      () => ({
        select: (next) => runtime.store.select(next),
        reveal: (next) => runtime.store.reveal(next),
      }),
      [runtime]
    );

    const labels = useMemo(() => createAionLabels(t as unknown as Parameters<typeof createAionLabels>[0]), [t]);

    const contextMenuItems = useMemo(
      () =>
        createAionContextMenuItems({
          t: (key: string) => t(key),
          activeConversationId,
          onAddToChat,
          onAddToNote,
          onRevealInFolder,
          onCopyRelativePath,
          onCopyAbsolutePath,
          onRename,
          onDelete,
          onRemoveRoot,
        }),
      [
        t,
        activeConversationId,
        onAddToChat,
        onAddToNote,
        onRevealInFolder,
        onCopyRelativePath,
        onCopyAbsolutePath,
        onRename,
        onDelete,
        onRemoveRoot,
      ]
    );

    const fileIconResolver = useCallback(
      (node: FileTreeNode<string>, ctx: { expanded: boolean }) => (
        <FileTypeIcon
          node={{
            name: node.name,
            relativePath: keyToRef(node.ref).relative_path,
            isFile: node.kind === 'file',
          }}
          expanded={ctx.expanded}
        />
      ),
      []
    );

    const handleSelect = useCallback(
      (nodeRef: string, node: FileTreeNode<string>) => {
        if (node.kind !== 'file' || !onOpenFile) return;
        const { pe_id, relative_path } = keyToRef(nodeRef);
        onOpenFile(pe_id, relative_path);
      },
      [onOpenFile]
    );

    // ── 搜索（包的 FileTreeSearch；source.search 自带防抖与 owner 互斥）──────
    const [searchValue, setSearchValue] = useState('');
    const [hits, setHits] = useState<FileSearchHit<string>[]>([]);
    const [searching, setSearching] = useState(false);
    const searchSeq = useRef(0);

    const handleSearch = useCallback(
      (raw: string) => {
        const query = raw.trim();
        const seq = searchSeq.current + 1;
        searchSeq.current = seq;
        if (!query) {
          setHits([]);
          setSearching(false);
          runtime.source.cancelSearch();
          return;
        }
        const search = runtime.source.search;
        if (!search) return;
        setSearching(true);
        void search(
          query,
          rootRefsRef.current.map((r) => peKey(r.pe_id, ''))
        )
          .then((result) => {
            if (seq !== searchSeq.current) return;
            setHits(result ?? []);
          })
          .catch(() => {
            if (seq === searchSeq.current) setHits([]);
          })
          .finally(() => {
            if (seq === searchSeq.current) setSearching(false);
          });
      },
      [runtime]
    );

    const handlePick = useCallback(
      (hit: FileSearchHit<string>) => {
        searchSeq.current += 1;
        runtime.source.cancelSearch();
        setSearchValue('');
        setHits([]);
        setSearching(false);
        void treeRef.current?.reveal(hit.ref).catch(() => {
          // 定位失败不阻断：树停在原处。
        });
      },
      [runtime]
    );

    // ── 拖拽 / 粘贴导入（Electron-only：浏览器里 File.path 为空 → 解析为空）──
    const resolveDroppedFiles = useCallback((e: React.DragEvent): string[] => {
      return getFilesFromDropEvent(e.nativeEvent)
        .map((f) => f.path)
        .filter(Boolean);
    }, []);

    const handleDropFiles = useCallback(
      (targetRef: string, paths: string[]) => {
        if (!onImportFiles || paths.length === 0) return;
        const { pe_id, relative_path } = keyToRef(targetRef);
        const target = findNode(runtime.store.getView(), targetRef);
        const targetRel = target?.kind === 'file' ? parentRel(relative_path) : relative_path;
        onImportFiles(pe_id, targetRel, paths);
      },
      [onImportFiles, runtime]
    );

    const importToWorkspaceRoot = useCallback(
      (paths: string[]) => {
        if (onImportFiles && workspacePeId && paths.length > 0) onImportFiles(workspacePeId, '', paths);
      },
      [onImportFiles, workspacePeId]
    );

    const handleDropFilesAtRoot = useCallback(
      (paths: string[]) => {
        importToWorkspaceRoot(paths);
      },
      [importToWorkspaceRoot]
    );

    const containerProps = onImportFiles
      ? {
          onPaste: (e: React.ClipboardEvent) => {
            const files = e.clipboardData?.files;
            if (!files?.length) return;
            const paths: string[] = [];
            for (let i = 0; i < files.length; i += 1) {
              const p = (files[i] as File & { path?: string }).path;
              if (p) paths.push(p);
            }
            if (paths.length) importToWorkspaceRoot(paths);
          },
        }
      : {};

    const renderHitActions =
      activeConversationId && onAddToChat
        ? (hit: FileSearchHit<string>) => (
            <Button
              type='text'
              size='mini'
              onClick={() => {
                const { pe_id, relative_path } = keyToRef(hit.ref);
                onAddToChat(pe_id, relative_path, hit.name, true);
              }}
            >
              {t('conversation.explorer.contextMenu.addToChat')}
            </Button>
          )
        : undefined;

    return (
      <div className='h-full flex flex-col min-h-0' tabIndex={-1} {...containerProps}>
        <FileTreeSearch
          onSearch={handleSearch}
          searching={searching}
          hits={hits}
          onPick={handlePick}
          renderHitActions={renderHitActions}
          value={searchValue}
          onValueChange={setSearchValue}
        />
        <div className='flex-1 min-h-0 overflow-auto'>
          <FileTree
            ref={treeRef}
            source={runtime.source}
            roots={packageRoots}
            store={runtime.store}
            onSelect={handleSelect}
            contextMenuItems={contextMenuItems}
            fileIconResolver={fileIconResolver}
            resolveDroppedFiles={resolveDroppedFiles}
            onDropFiles={handleDropFiles}
            onDropFilesAtRoot={handleDropFilesAtRoot}
            themeVars={AION_THEME_VARS}
            labels={labels}
          />
        </div>
      </div>
    );
  }
);

AionExplorerPanel.displayName = 'AionExplorerPanel';
