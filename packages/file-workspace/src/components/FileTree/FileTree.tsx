/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Tree } from '@arco-design/web-react';
import type { TreeProps } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useLabels } from '../../i18n/useLabels';
import type { FileTreeSource } from '../../core/ports';
import { createTreeStore } from '../../store/treeStore';
import type { FileTreeNode, FileTreeRoot } from '../../core/types';
import styles from './FileTree.module.css';

export type FileTreeProps<NodeRef = unknown> = {
  source: FileTreeSource<NodeRef>;
  /** 根节点。`name` 是显示名；`meta` 携带宿主元数据（置灰、状态图标等）。 */
  roots: FileTreeRoot<NodeRef>[];
  selected?: NodeRef | null;
  onSelect?: (ref: NodeRef, node: FileTreeNode<NodeRef>) => void;
  /** 右键菜单插槽：宿主决定每个节点能做什么 */
  renderContextMenu?: (node: FileTreeNode<NodeRef>) => React.ReactNode;
  /** 文件类型图标解析器 */
  fileIconResolver?: (node: FileTreeNode<NodeRef>) => React.ReactNode;
  /**
   * 节点身份 → 字符串 id。
   *
   * 默认 `String(ref)`，**对对象型 ref 是错的**（`[object Object]`）——所有节点
   * 会拿到同一个 id，树无法区分节点、预览 tab 坍缩成一个。宿主用对象型身份
   * 时必须传自己的 id 函数。
   */
  idOf?: (ref: NodeRef) => string;
  className?: string;
};

export const FileTree = <NodeRef,>({
  source,
  roots,
  selected,
  onSelect,
  renderContextMenu,
  fileIconResolver,
  idOf: idOfProp,
  className,
}: FileTreeProps<NodeRef>) => {
  const labels = useLabels();

  /**
   * 宿主注入的 id 函数，对外**身份必须稳定**。
   *
   * 它会进 `useMemo` / `useEffect` 的依赖：宿主若每次渲染传一个新箭头函数，
   * store 就会反复重建（树被反复重载、预览 tab 全丢）。所以用 ref 兜住
   * 「最新的值」，对外只暴露一个恒定的函数。
   */
  const idOfPropRef = useRef(idOfProp);
  idOfPropRef.current = idOfProp;
  const idOf = useCallback((ref: NodeRef) => (idOfPropRef.current ? idOfPropRef.current(ref) : String(ref)), []);

  // roots 常常是调用方每次渲染新建的数组字面量，直接进依赖会让 store 每次
  // 重建 → 无限重渲。用一个稳定的字符串键代替它。
  const rootsKey = roots.map((r) => idOf(r.ref)).join('\u0000');
  const store = useMemo(() => createTreeStore(source, { roots, idOf }), [source, rootsKey]);
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);

  const rootsRef = useRef(roots);
  rootsRef.current = roots;

  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    const run = async () => {
      await store.init(rootsRef.current);
      if (disposed) return;
      // init 只负责把根的子节点取回来，不标记「展开」。根默认展开，否则首屏是一棵
      // 收起的空壳，用户得手动点开才看得到内容。加载失败的根不展开——它显示错误
      // 占位，等用户点「重试」。
      const expandable = rootsRef.current.filter((root) => !store.getView().snapshot.errors.has(root.ref));
      await Promise.all(expandable.map((root) => store.expand(root.ref)));
    };
    void run();
    return () => {
      disposed = true;
      store.dispose();
    };
  }, [store]);

  /** key → 节点，供 Arco 的事件回调反查。 */
  const keyToNode = useMemo(() => {
    const map = new Map<string, FileTreeNode<NodeRef>>();
    const walk = (nodes: FileTreeNode<NodeRef>[]) => {
      nodes.forEach((node) => {
        map.set(idOf(node.ref), node);
        const kids = view.snapshot.children.get(node.ref);
        if (kids) walk(kids);
      });
    };
    walk(view.snapshot.roots);
    return map;
  }, [view.snapshot]);

  const treeData = useMemo(() => {
    const build = (nodes: FileTreeNode<NodeRef>[]): TreeProps['treeData'] =>
      nodes.map((node) => {
        const item: Record<string, unknown> = {
          key: idOf(node.ref),
          title: node.name,
          isLeaf: node.kind === 'file',
        };
        if (node.kind === 'dir') {
          const loaded = view.snapshot.children.get(node.ref);
          // 未加载的目录**不挂 children**：Arco 看到非叶节点又没有 children，
          // 只有配了 loadMore 才会显示可展开的箭头。
          if (loaded) item.children = build(loaded);
        }
        return item as never;
      });
    return build(view.snapshot.roots);
  }, [view.snapshot]);

  const renderTitle = (node: { dataRef?: { key?: string; title?: string }; title?: string }) => {
    const key = String(node.dataRef?.key ?? node.title ?? '');
    const fileNode = keyToNode.get(key);
    const ref = fileNode?.ref;
    const error = ref !== undefined ? view.snapshot.errors.get(ref) : undefined;
    const meta = fileNode?.meta;

    if (error) {
      return (
        <span className={styles.error} data-tree-key={key} data-testid={`tree-error-${key}`}>
          <span className={styles.errorText}>{error}</span>
          <Button
            type='text'
            size='mini'
            className={styles.retry}
            onClick={(e) => {
              e.stopPropagation();
              if (ref !== undefined) void store.expand(ref);
            }}
          >
            {labels.retry}
          </Button>
        </span>
      );
    }

    return (
      <span
        className={[styles.title, meta?.unavailable ? styles.unavailable : ''].filter(Boolean).join(' ')}
        data-tree-key={key}
        data-unavailable={meta?.unavailable || undefined}
      >
        {fileIconResolver && fileNode ? fileIconResolver(fileNode) : null}
        <span className={styles.name}>{String(node.title ?? '')}</span>
        {meta?.statusIcon}
        {renderContextMenu && fileNode ? renderContextMenu(fileNode) : null}
      </span>
    );
  };

  const handleSelect: TreeProps['onSelect'] = (selectedKeys) => {
    const key = selectedKeys.length > 0 ? String(selectedKeys[0]) : null;
    if (!key) return;
    const node = keyToNode.get(key);
    if (!node) return;
    store.select(node.ref);
    onSelect?.(node.ref, node);
  };

  const handleExpand: TreeProps['onExpand'] = (_expandedKeys, extra) => {
    const key = extra?.node?.props?.dataRef?.key;
    if (key === undefined) return;
    const node = keyToNode.get(String(key));
    if (!node) return;
    if (!extra?.expanded) {
      store.collapse(node.ref);
      return;
    }
    // 展开一个还没加载的目录时，Arco 会先调 loadMore —— 那里已经调过 store.expand。
    // 这里再调一次会把加载失败的目录重复请求一遍，所以只在子节点已就位时补一刀。
    if (view.snapshot.children.has(node.ref)) void store.expand(node.ref);
  };

  /**
   * 展开状态由 store 持有：断线重连、增量推送后树的状态不会跑偏。
   *
   * 加载失败的目录不进展开列表：它显示错误占位，展开箭头留着让用户重试，
   * 而不是留一个「展开着但空空如也」的节点。
   */
  const expandedKeys = useMemo(
    () => [...view.expanded].filter((ref) => !view.snapshot.errors.has(ref)).map((ref) => idOf(ref)),
    [view.expanded, view.snapshot]
  );

  /**
   * 当前选中项：宿主给了非空 `selected` 就以宿主为准，否则以 store 里记录的为准
   * （用户刚点过的那个）。Arco 的选中态是受控的，所以这里必须始终给出值。
   */
  const activeRef = selected ?? view.selected;
  const selectedKeys = useMemo(() => (activeRef === null ? [] : [idOf(activeRef)]), [activeRef]);

  // 选中项滚动进视口。树本身不滚动，是外层容器滚的。
  useEffect(() => {
    if (activeRef === null) return;
    const root = rootRef.current;
    if (!root) return;
    const key = idOf(activeRef);
    const items = root.querySelectorAll<HTMLElement>('[data-tree-key]');
    const target = Array.from(items).find((el) => el.dataset.treeKey === key);
    target?.scrollIntoView({ block: 'nearest' });
  }, [activeRef, idOf]);

  return (
    <div ref={rootRef} className={[styles.root, className].filter(Boolean).join(' ')} data-testid='file-tree'>
      {view.connection === 'disconnected' && (
        <div className={styles.banner} data-testid='tree-connection-banner'>
          {labels.connectionLost}
        </div>
      )}
      <Tree
        className={styles.tree}
        // 关掉 Arco 的展开动画：带动画时子节点走 AnimationNode 里的 VirtualList，
        // 那一层靠量高度决定渲染几行，在没有布局的环境（jsdom）里要等两秒才出
        // 子节点，测试极不稳定。关掉后子节点随展开态直接渲染。
        animation={false}
        treeData={treeData}
        expandedKeys={expandedKeys}
        selectedKeys={selectedKeys}
        // 点击目录标题即展开：目录未加载时 Arco 会先调 loadMore 拉子节点。
        actionOnClick={['select', 'expand']}
        loadMore={(node) => {
          const key = node.props?.dataRef?.key;
          const target = key === undefined ? undefined : keyToNode.get(String(key));
          if (!target) return Promise.resolve();
          return store.expand(target.ref);
        }}
        onSelect={handleSelect}
        onExpand={handleExpand}
        renderTitle={renderTitle as never}
      />
    </div>
  );
};
