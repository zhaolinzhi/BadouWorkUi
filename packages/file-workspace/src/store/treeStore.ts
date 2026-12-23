/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeSource } from '../core/ports';
import type { FileSearchHit, FileTreeNode, FileTreeRoot } from '../core/types';
import { applyDelta, withChildren, withError, type TreeSnapshot } from './treeModel';

export type TreeView<NodeRef> = {
  snapshot: TreeSnapshot<NodeRef>;
  expanded: Set<NodeRef>;
  selected: NodeRef | null;
  hits: FileSearchHit<NodeRef>[];
  searching: boolean;
  /** 增量推送通道的状态。断线时树保留已加载内容，只提示。 */
  connection: 'connected' | 'disconnected';
};

export type TreeStore<NodeRef> = {
  getView(): TreeView<NodeRef>;
  subscribe(listener: () => void): () => void;
  /** 初始化根节点 */
  init(roots: FileTreeRoot<NodeRef>[]): Promise<void>;
  /** 展开一个目录（懒加载） */
  expand(ref: NodeRef): Promise<void>;
  collapse(ref: NodeRef): void;
  select(ref: NodeRef | null): void;
  /** 搜索 */
  search(query: string): Promise<void>;
  /** 定位到某个节点：展开祖先链并选中 */
  reveal(ref: NodeRef): Promise<void>;
  /** 断开增量订阅（组件卸载时调用） */
  dispose(): void;
};

export const createTreeStore = <NodeRef>(
  source: FileTreeSource<NodeRef>,
  options: {
    roots: FileTreeRoot<NodeRef>[];
    /**
     * 节点身份 → 字符串 id。目前根节点显示名由宿主直接给（`FileTreeRoot.name`），
     * store 内部不再用它命名根；保留此选项是为了让 store 与组件层的身份口径一致。
     */
    idOf?: (ref: NodeRef) => string;
  } = { roots: [] }
): TreeStore<NodeRef> => {
  let view: TreeView<NodeRef> = {
    snapshot: { roots: [], children: new Map(), errors: new Map() },
    expanded: new Set(),
    selected: null,
    hits: [],
    searching: false,
    connection: 'connected',
  };
  const listeners = new Set<() => void>();
  const unsubscribes: Array<() => void> = [];
  const emit = () => listeners.forEach((l) => l());
  const setView = (next: Partial<TreeView<NodeRef>>) => {
    view = { ...view, ...next };
    emit();
  };

  const loadChildren = async (ref: NodeRef): Promise<void> => {
    try {
      const children = await source.listChildren(ref);
      setView({ snapshot: withChildren(view.snapshot, ref, children) });
    } catch (error) {
      // 局部失败：只把这个目录标成错误，其余树照常。
      setView({
        snapshot: withError(view.snapshot, ref, error instanceof Error ? error.message : String(error)),
      });
    }
  };

  const expand = async (ref: NodeRef): Promise<void> => {
    const expanded = new Set(view.expanded);
    expanded.add(ref);
    setView({ expanded });
    // 已加载过的目录不再重复请求。
    if (view.snapshot.children.has(ref)) return;
    await loadChildren(ref);
  };

  return {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async init(roots) {
      const rootNodes: FileTreeNode<NodeRef>[] = [];
      // 先在局部快照里把 roots 与它们的子节点都攒齐，最后一次性写进视图。
      //
      // 为什么不分两步写：如果先写 children 再写 roots，中间态就是「子节点已经
      // 进了 children、roots 还是空的」——collectRefs 是从 roots 深度优先遍历的，
      // 那种状态下它收集不到任何节点。反过来先写 roots 再写 children 也不行：
      // 消费方（Arco 的 Tree）第一次看到根节点时它还没有 children，会把根节点
      // 渲染成收起的，此后子节点到达也不会自动展开。一次性落快照两种问题都没有。
      let snapshot = view.snapshot;
      for (const root of roots) {
        const ref = root.ref;
        try {
          const children = await source.listChildren(ref);
          snapshot = withChildren(snapshot, ref, children);
        } catch (error) {
          // 局部失败：只把这个根标成错误，其余根照常挂上。
          snapshot = withError(snapshot, ref, error instanceof Error ? error.message : String(error));
        }
        rootNodes.push({
          ref,
          name: root.name,
          kind: 'dir',
          // 加载失败的那个根没有子节点可言，保持「未取回」；失败详情由 errors 表达。
          childrenLoaded: !snapshot.errors.has(ref),
          meta: root.meta,
        });
      }
      setView({ snapshot: { ...snapshot, roots: rootNodes } });
      // 订阅放在快照写完之后：增量是相对当前快照算的，先订阅再写快照会把
      // 这期间到达的增量算在旧快照上，白白丢掉。
      if (source.watch) {
        for (const root of roots) {
          // 断线不清空树：只改状态，由 UI 提示「已断开，正在重连」。
          const stop = source.watch(root.ref, {
            onDelta: (delta) => setView({ snapshot: applyDelta(view.snapshot, delta) }),
            onStatus: (status) => setView({ connection: status }),
          });
          unsubscribes.push(stop);
        }
      }
    },
    expand,
    collapse(ref) {
      const expanded = new Set(view.expanded);
      expanded.delete(ref);
      setView({ expanded });
    },
    select(ref) {
      setView({ selected: ref });
    },
    async search(query) {
      if (!source.search) {
        setView({ hits: [], searching: false });
        return;
      }
      setView({ searching: true });
      const hits = await source.search(
        query,
        options.roots.map((root) => root.ref)
      );
      setView({ hits, searching: false });
    },
    async reveal(ref) {
      // 宿主给出祖先链（根在前），包内据此逐级展开，再选中目标节点。
      // `NodeRef` 对包内不透明，层级关系只能由宿主提供。
      const ancestors = await source.reveal(ref);
      for (const ancestor of ancestors) {
        await expand(ancestor);
      }
      setView({ selected: ref });
    },
    dispose() {
      unsubscribes.splice(0).forEach((stop) => stop());
    },
  };
};
