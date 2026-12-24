/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeSource, FileTreeStateAdapter } from '../core/ports';
import type { FileSearchHit, FileTreeNode, FileTreeDelta, FileTreeRoot } from '../core/types';
import {
  applyDelta,
  collectSubtreeRefs,
  migrateSubtreeRefs,
  withChildren,
  withError,
  type TreeSnapshot,
} from './treeModel';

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
  options: { roots: FileTreeRoot<NodeRef>[]; stateAdapter?: FileTreeStateAdapter<NodeRef> } = { roots: [] }
): TreeStore<NodeRef> => {
  let view: TreeView<NodeRef> = {
    snapshot: { roots: [], children: new Map(), errors: new Map(), modified: new Set() },
    expanded: new Set(),
    selected: null,
    hits: [],
    searching: false,
    connection: 'connected',
  };
  const listeners = new Set<() => void>();
  // 目录 → 解订函数。订阅随「展开」建立、随「折叠」解除，见 expand/collapse。
  const watched = new Map<NodeRef, () => void>();
  const emit = () => listeners.forEach((l) => l());

  /**
   * 是否已经恢复过一次持久化状态。
   *
   * **只在第一次 `init` 时恢复**：store 活过组件时（宿主注入外部 store），
   * 组件 remount 会再调一次 `init`——那时活着的展开态必须压过磁盘上的旧
   * 状态，否则「切会话不闪」就白做了。
   */
  let stateRestored = false;
  /**
   * 恢复历史状态期间抑制落盘。
   *
   * 恢复是「读」，不是「改」：刚读出来的东西原样写回去没有意义，还可能
   * 把宿主的记录改形（比如把「没存过」写成一个空记录）。
   */
  let persistSuppressed = false;

  /**
   * 把展开态与选中态交给宿主的持久化通道。
   *
   * 通道是宿主代码（localStorage / 服务端），可能抛错（配额满、隐私模式、
   * 序列化失败）。抛错只记一条 warn：持久化是锦上添花，它坏掉不该让整棵
   * 树不可用。
   */
  const persist = (expanded: Set<NodeRef>, selected: NodeRef | null): void => {
    if (persistSuppressed) return;
    const adapter = options.stateAdapter;
    if (!adapter) return;
    try {
      adapter.save({ expanded: [...expanded], selected });
    } catch (error) {
      console.warn('[file-workspace] 保存树状态失败，已忽略', error);
    }
  };

  /**
   * 读回宿主持久化的状态。读不到（没存过 / 通道抛错）都按「没有历史状态」
   * 处理——树照常可用，只是展开态从头开始。
   */
  const readPersisted = (): { expanded?: NodeRef[]; selected?: NodeRef | null } | null => {
    const adapter = options.stateAdapter;
    if (!adapter) return null;
    try {
      return adapter.load();
    } catch (error) {
      console.warn('[file-workspace] 读取树状态失败，按无历史状态继续', error);
      return null;
    }
  };

  /**
   * 从持久化记录里滤掉「父不在记录里」的展开态。
   *
   * **为什么需要**：`collapse(ref)` 只删 `ref` 自己、不递归子树（既有语义，
   * 与桌面折叠时连子目录订阅一起撤掉的做法不同，见 README）。所以
   * 「展开 a → 展开 a/b → 折叠 a」之后，记录里留下的是 `['a/b']` —— 一条
   * 「父不在、子在」的**孤儿**。
   *
   * 内存态时代这条孤儿无害（重启即消失）。持久化让它跨会话存活：恢复时若
   * 照单全收，包会去展开一个**父目录收起**的目录，并订阅它 —— 用户在树上
   * 看不见它，后端却在为它持续推送增量。静默的订阅泄漏。
   *
   * **只对路径型 ref 生效**：层级关系只有宿主知道，包内无从凭空推断。字符串
   * ref 按 `/` 分段推断即可；**对象型 ref 一律原样保留**（猜不出分隔符，
   * 误滤比漏滤更糟）。
   */
  const filterOrphanedRefs = (refs: Set<NodeRef>): Set<NodeRef> => {
    const keep = new Set<NodeRef>();
    // 「父在不在记录里」要拿**记录里的 ref 本身**去比，不是拿「ref 的父路径」
    // 去比 —— 后者恰好是恒真的（父路径总等于某个 ref 的前缀）。也不拿
    // `string` 去 `Set<NodeRef>.has()`（泛型下那是个不成立的断言）。
    const liveStrings = new Set<string>();
    refs.forEach((ref) => {
      if (typeof ref === 'string') liveStrings.add(ref);
    });
    refs.forEach((ref) => {
      if (typeof ref !== 'string') {
        // 对象型 ref：猜不出分隔符，一律保留（误滤比漏滤更糟）。
        keep.add(ref);
        return;
      }
      const cut = ref.lastIndexOf('/');
      if (cut <= 0) {
        // 顶层（没有 `/`，或以 `/` 开头）：它的父是根，根由宿主的 `roots` 管、
        // 不在展开记录里 —— 一律保留。
        keep.add(ref);
        return;
      }
      // 父在记录里 → 保留；父不在 → 孤儿，滤掉。
      if (liveStrings.has(ref.slice(0, cut))) keep.add(ref);
    });
    return keep;
  };

  const setView = (next: Partial<TreeView<NodeRef>>) => {
    // 合并出下一份 view 再落盘：存的是**变更之后**的值（刚展开的目录要在
    // 存下来的状态里），不是调用 setView 之前的旧快照。
    const merged: TreeView<NodeRef> = { ...view, ...next };
    view = merged;
    emit();
    if (next.expanded !== undefined || next.selected !== undefined) {
      persist(merged.expanded, merged.selected);
    }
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

  /**
   * 订阅一个目录。已订阅则不重复订阅。
   *
   * 抽成函数而不是散在两处：改名后要**按新身份重新订阅**，那一步必须用与
   * 首次订阅完全相同的 handler 形状，否则两条订阅的回调行为会分叉。
   *
   * **不变量**：`watched` 的键恒等于「当前展开着的目录」——`subscribe` 只在
   * `expand` 里调，`unsubscribe` 只在 `collapse` / remove 的级联清理里调。
   * 所以「折叠着的目录不会被重新订阅」是结构性保证，不靠额外的判断。
   */
  const subscribe = (ref: NodeRef): void => {
    if (!source.watch || watched.has(ref)) return;
    const stop = source.watch(ref, {
      onDelta: (delta) => handleDelta(delta),
      onStatus: (status) => setView({ connection: status }),
    });
    watched.set(ref, stop);
  };

  /** 退订一个目录。没订过则什么都不做。 */
  const unsubscribe = (ref: NodeRef): void => {
    const stop = watched.get(ref);
    if (!stop) return;
    stop();
    watched.delete(ref);
  };

  const handleDelta = (delta: FileTreeDelta<NodeRef>): void => {
    if (delta.type === 'remove') {
      // 级联清理：删掉一个目录时，它子树里已加载的记录与展开态都得一起清掉，
      // 否则树里留下指向已不存在节点的悬空数据。
      //
      // applyDelta 负责 children 记录（快照状态）；这里补它管不到的两件事：
      // view 状态里的展开态与选中态，以及已失效目录的订阅——目录都没了，
      // 再订着只是泄漏。
      //
      // `collectSubtreeRefs` 沿**已加载的**路径走：中间某个目录自己没加载过时，
      // 遍历到不了更深处已加载的数据，那些记录会残留。级联的边界是「已加载的
      // 那部分子树」。
      const doomed = collectSubtreeRefs(view.snapshot, delta.ref);
      const expanded = new Set(view.expanded);
      doomed.forEach((ref) => {
        expanded.delete(ref);
        unsubscribe(ref);
      });
      setView({
        snapshot: applyDelta(view.snapshot, delta),
        expanded,
        // 选中项若在被删的子树里，它已经不存在了：选中态指向悬空 ref 会让
        // 预览面板去读一个已删的文件。
        selected: view.selected !== null && doomed.has(view.selected) ? null : view.selected,
      });
      return;
    }
    if (delta.type === 'rename') {
      // 父目录没加载 → 这个节点当前不在可见的树里，整条增量无处可落
      // （与 `add` 同一个契约）。这里必须**整条忽略**：只做身份迁移不做改名，
      // 会留下「名字没改、身份变了」的半迁移状态。
      const siblings = view.snapshot.children.get(delta.parent);
      if (!siblings) return;
      // 父目录已加载 ≠ 节点在父的列表里。列表里没有该节点时改名无处可落，
      // 却仍做身份迁移就会留下一条没人引用的孤儿记录（旧键的数据在视图里
      // 消失、新键下没有任何节点指向它）。
      if (!siblings.some((node) => node.ref === delta.ref)) return;
      // 改名的两件事要分两步：先改**名字**（节点在父目录的 children 列表里，
      // 改完要按新名字重排），再改**身份**（ref 与子树的前缀）。
      //
      // 顺序不能反：applyDelta 是按旧 ref 在父的列表里找节点并改名的，
      // 身份先迁走的话它就找不到那个节点了。
      const renamed = applyDelta(view.snapshot, delta);
      // 身份迁移需要宿主的规则：包内无法从 `name` 反推新 ref，也无法判断
      // 哪些 ref 属于该子树（与 `reveal` 同一个约束）。
      const rename = source.renameRef?.(delta.ref, delta.newRef);
      if (!rename) {
        // 宿主没给迁移规则：只改名，子树保持旧前缀（已知降级，见 FileTreeSource.renameRef）。
        setView({ snapshot: renamed });
        return;
      }
      const migrated = migrateSubtreeRefs(renamed, view.expanded, delta.ref, delta.newRef, rename);
      // 目录订阅要**真正切到新身份**：只把本地表的键换掉是不够的——
      // 按路径订阅的后端（桌面就是 `fs/subscribe { targets }`）在目录改名后
      // 旧路径的订阅已经失效，不重新订阅的话改名后的子树收不到增量，树会陈旧。
      //
      // 子树内每个已订阅目录都要「退订旧的 + 按新 ref 重新订阅」。折叠着的
      // 目录本来就没订阅，不该因为改名被订上——重订的范围由展开态决定。
      const resubcribe: NodeRef[] = [];
      watched.forEach((_stop, ref) => {
        const next = migrated.mapRef(ref);
        if (next === ref) return; // 不在改名的子树里，订阅不动
        unsubscribe(ref);
        resubcribe.push(next);
      });
      setView({
        snapshot: migrated.snapshot,
        expanded: migrated.expanded,
        // 选中项若在改名的子树里，它的新身份也要跟上，否则选中态指向已不存在的节点。
        selected: view.selected === null ? null : migrated.mapRef(view.selected),
      });
      resubcribe.forEach((ref) => subscribe(ref));
      return;
    }
    setView({ snapshot: applyDelta(view.snapshot, delta) });
  };

  const expand = async (ref: NodeRef): Promise<void> => {
    const expanded = new Set(view.expanded);
    expanded.add(ref);
    setView({ expanded });
    // 订阅这个目录（还没订阅过才订）。折叠时会退订。
    //
    // 顺序：**先订阅、后加载**。包能保证的只有「订阅先于 listChildren 请求
    // 发出」这一条 —— 订阅建立之后到达的增量都能通过推送送到包。反过来
    // （先加载、后订阅）会确定地丢一段：订阅建立之前的变更既没被推送送到，
    // 也不确定在不在服务端快照里。
    //
    // **不要以为窗口内的增量会被应用**：订阅建立与 listChildren 返回之间
    // 到达的增量**送到了包**，但此刻该目录的 children 还没加载、落点还不
    // 存在，`applyDelta` 的 add/rename 分支会忽略它们（随后 listChildren
    // 的结果整体覆盖该目录）；remove 分支则仍会执行级联清理。真正兜底的
    // 是「订阅先于请求发出」这个时序，不是「applyDelta 应用了它」。
    subscribe(ref);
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
      // 这里**不订阅**：订阅是「展开」的属性，由 expand 统一处理（根默认展开，
      // 消费方在 init 之后就会对根调 expand，订阅随那一刻建立）。

      // 恢复宿主持久化的展开态/选中态。
      //
      // **只在第一次 init 时恢复**：store 活过组件时（宿主注入外部 store），
      // 组件 remount 会再调一次 init —— 那时活着的状态必须压过磁盘上的旧
      // 快照，否则「切会话不闪」就白做了。
      if (stateRestored) return;
      stateRestored = true;
      const persisted = readPersisted();
      if (!persisted) return;

      // 恢复期间的写盘是「把刚读出来的东西原样写回去」，没有意义，还可能把
      // 宿主的记录改形（比如把「没存过」写成一条空记录）。压掉它。
      persistSuppressed = true;
      try {
        const restored = filterOrphanedRefs(new Set<NodeRef>(persisted.expanded ?? []));
        setView({ expanded: restored, selected: persisted.selected ?? null });
        // 恢复出来的展开目录要把子节点取回来：子节点是懒加载的，不取回来的话
        // 它在树上是个「展开着却空着」的目录。
        //
        // **串行展开**（而不是 `Promise.all`）：串行的顺序是「订 a → 加载 a →
        // 订 a/b → 加载 a/b」，与用户手动逐个点开目录完全一致；并行会把所有
        // 订阅一次性打完再去加载，子目录抢在父目录加载完成之前就被订上。
        // 代价是恢复期间首屏稍慢——展开态已经先落盘了，树会立刻按上次的样子
        // 渲染，只是子节点逐个补齐。
        for (const ref of restored) {
          await expand(ref);
        }
      } finally {
        persistSuppressed = false;
      }
    },
    expand,
    collapse(ref) {
      const expanded = new Set(view.expanded);
      expanded.delete(ref);
      setView({ expanded });
      unsubscribe(ref);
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
      watched.forEach((stop) => stop());
      watched.clear();
    },
  };
};
