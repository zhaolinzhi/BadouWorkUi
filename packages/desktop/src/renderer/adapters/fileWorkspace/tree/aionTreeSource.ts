/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桌面的数据面 → 包的 `FileTreeSource<string>`。**这一层是把前面几块拼起来的地方。**
 *
 * 包的 `watch` / `listChildren` 是**一个目录一个**调用（`core/ports.ts:36-48`），
 * 桌面后端只有**批量**订阅（`fs/subscribe { targets }`）。把两者接起来的三件事：
 *
 * 1. **订阅聚合**委托给 `createSubscriptionRegistry`（微任务合并 + 祖先可见性 +
 *    三条防陈旧守卫）。本层只负责「registry 的桌面形状 → 包的形状」。
 * 2. **增量翻译**委托给 `translateDelta`：registry 给的是桌面的 `Change[]`，包要的
 *    是 `FileTreeDelta[]` —— 接线点就在下面 `watch` 里那一次转换。
 * 3. **一次展开只有一次往返**：包的时序是「先 `watch`、后 `listChildren`」
 *    （`treeStore.ts:547-556`），所以 `watch` 那次订阅的响应回来之后，紧随其后的
 *    `listChildren` 直接吃 registry 的快照缓存，**不再发第二次请求**。
 *
 * ## `listChildren` 的两条路
 *
 * - **快路径**：缓存里已经有这个目录的清单（`watch` 的订阅响应先到）→ 直接投影，
 *   零额外往返。用户点开一个目录走的就是这条。
 * - **慢路径**：缓存里还没有 → 分两种：
 *   - 目录**在 want 里**（`watch` 刚订上，响应在路上）→ 等这次订阅的响应落定
 *     （`registry.settle`），再取。
 *   - 目录**不在 want 里**（祖先被折叠，注册器会把响应丢掉）→ 直接取一次清单
 *     （`registry.fetchListing`，不进缓存、不留订阅）。
 *
 * 慢路径要等的是**这次订阅的 promise**，不是固定延迟：真实网络往返比一个宏任务
 * 长得多，等不及就会把上一次（或空）的清单当成新的渲染出去 —— 表现为「展开一个
 * 目录先看到旧内容、再跳成新内容」。等不到（订阅失败 / 后端没回这个目录）也会
 * 落定，所以不会挂住包的取数。
 *
 * 什么时候会走慢路径：**折叠状态被持久化后重开项目**（恢复出来的目录被展开，
 * 而祖先的订阅还没建立）。这是「首屏多几次往返」的代价，不是每次展开都付。
 *
 * ## `unavailable` 的根返回 `[]`，不发请求
 *
 * 包的契约（`FileTreeRootMeta.unavailable` 的 JSDoc）：`init` 会对每个根无条件调
 * 一次 `listChildren`，而 `renderTitle` 的错误分支是提前 return 的 —— 两者互斥。
 * 抛错会让「置灰 + 状态图标」一起丢掉，换成一个红色错误占位。
 */

import type { FileSearchHit, FileTreeDelta, FileTreeSource, FileTreeNode } from '@badouwork/file-workspace';

import type { DirRef, Entry, PeKey, RootRuntimeStatus } from '../../../pages/conversation/explorer/explorerModel';
import {
  ancestorRels,
  isDescendantOrSelf,
  joinRel,
  keyToRef,
  migrateKey,
  peKey,
} from '../../../pages/conversation/explorer/explorerModel';
import { createAionSearchSource, type AionSearchSourceOptions } from '../searchSource';
import type {
  SubscriptionPort,
  SubscriptionRegistry,
  SubscriptionRegistryOptions,
} from '../transport/subscriptionRegistry';
import { createSubscriptionRegistry } from '../transport/subscriptionRegistry';
import { translateDelta } from '../transport/translateDelta';

export { peKey } from '../peRef';

/** 一个 pe 根在数据源这一侧已知的信息。 */
export type AionRootStatus = {
  pe_id: string;
  /** 不可达。显式给则以此为准；没给时按 `runtimeStatus !== 'available'` 推导。 */
  unavailable?: boolean;
  /** 显示名（本层不用它 —— 显示名由 `aionTreeRoots` 负责）。 */
  title?: string;
  /** 可达状态；`unavailable` 没给时用它推导「不是 available 即不可达」。 */
  runtimeStatus?: RootRuntimeStatus;
};

/** 桌面口径：不是 `available` 即不可达（`ExplorerPanel.tsx:198`）。 */
const isUnavailableRoot = (root: AionRootStatus): boolean =>
  root.unavailable ?? (root.runtimeStatus !== undefined && root.runtimeStatus !== 'available');

export type AionTreeSourceOptions = {
  /**
   * 订阅聚合器。**不给就自己造一个**（用 {@link AionTreeSourceOptions#port}）。
   *
   * 3c 接线时由外面造好传进来：通知线与重连都是模块级的，注册器必须是接线那一侧
   * 持有的同一个实例（否则 `applyNotification` 转进来的东西这棵树收不到）。
   */
  registry?: SubscriptionRegistry;
  /** 桌面的传输端口（与 `explorerStore` 的 `MonitorPort` 同形）。自造 registry 时用。 */
  port?: SubscriptionPort;
  /** 自造 registry 时的额外选项。 */
  registryOptions?: SubscriptionRegistryOptions;
  /** 当前树的那些根（含不可达状态）。用于「不可达的根不发请求」。可用 `setRoots` 更新。 */
  roots?: readonly AionRootStatus[];
  /**
   * 收到 `fs/snapshot`（内核溢出后的重扫）时回调 —— 宿主据此对对应目录调
   * 包 store 的 `reload(ref)`。包的 `watch` 契约里没有 snapshot 信号，这一层
   * 只能把它转给宿主（缓存已由 registry 更新，reload 会直接读到新清单）。
   */
  onSnapshot?: (ref: PeKey) => void;
  /**
   * 当前已知的全部身份（peKey），供 `subtreeRefsOf` 取子树。
   *
   * **不给就只返回自身** —— 层级关系只有数据源的全量索引说得上，本层不猜路径。
   * 桌面的事实缓存是**稀疏**的（只存已订阅目录的那一层，`explorerModel.ts` 的
   * `FactCache`），从它算不出完整子树；要给就得给一份真正的全量索引。
   */
  knownRefs?: () => readonly PeKey[];
  /** 搜索源的选项（防抖毫秒数、pe 显示名映射）。 */
  search?: AionSearchSourceOptions;
};

/** 桌面条目 → 包的节点。 */
const toTreeNode = (dir: DirRef, entry: Entry): FileTreeNode<string> => {
  // 桌面按 `isLeaf = !isDir` 投影，symlink 与文件同组 —— 与 `translateDelta` 同一
  // 口径。两边必须一致，否则同一个节点在「列表」与「增量」里长得不一样。
  const isDir = entry.kind === 'dir';
  const node: FileTreeNode<string> = {
    ref: peKey(dir.pe_id, joinRel(dir.relative_path, entry.name)),
    name: entry.name,
    kind: isDir ? 'dir' : 'file',
    // `childrenLoaded` 说的是「这个节点的子节点**是否已取回**」：文件没有子节点
    // 可言 → true；目录的子节点这次没取 → false。
    childrenLoaded: !isDir,
  };
  if (entry.excluded) node.excluded = true;
  return node;
};

/** 把桌面清单投影成包节点。 */
const project = (dir: DirRef, entries: readonly Entry[]): FileTreeNode<string>[] =>
  entries.map((entry) => toTreeNode(dir, entry));

/**
 * 祖先链，**根在前**、不含自身 —— 与桌面 `explorerStore.ts:349-361` 的 reveal 展开
 * 的是同一条链。顺序要紧：包的 `reveal` 按数组顺序逐个 `expand`
 * （`treeStore.ts:765`），叶子在前会让子目录在父目录展开之前就展开。
 * `ancestorRels` 给的是**由深到浅**（近父 → 根），所以要反过来。
 */
const reveal = async (ref: PeKey): Promise<PeKey[]> => {
  const { pe_id, relative_path } = keyToRef(ref);
  return ancestorRels(relative_path)
    .toReversed()
    .map((rel) => peKey(pe_id, rel));
};

/**
 * 改名后的身份迁移器：直接复用桌面的 `migrateKey` —— 它的前缀判断带 `/` 边界，
 * 子树外原样返回（包的契约要求）。
 */
const renameRef = (oldRef: PeKey, newRef: PeKey): ((ref: PeKey) => PeKey) => {
  return (ref: PeKey): PeKey => migrateKey(ref, oldRef, newRef);
};

/**
 * 造桌面的树数据源。
 *
 * @param opts 端口 / 注册器 / 根状态 / 子树索引（见 {@link AionTreeSourceOptions}）
 */
export const createAionTreeSource = (opts: AionTreeSourceOptions = {}): AionTreeSource => {
  if (!opts.registry && !opts.port) {
    throw new Error('[file-workspace] aionTreeSource 需要 registry 或 port');
  }
  const registry = opts.registry ?? createSubscriptionRegistry(opts.port!, opts.registryOptions);

  let unavailablePes = new Set((opts.roots ?? []).filter(isUnavailableRoot).map((root) => root.pe_id));

  /** 更新根的状态（attach / detach / 后端报告可达状态变化后调用）。 */
  const setRoots = (roots: readonly AionRootStatus[]): void => {
    unavailablePes = new Set(roots.filter(isUnavailableRoot).map((root) => root.pe_id));
  };

  /**
   * 慢路径：取一个**缓存里还没有**的目录的清单。
   *
   * 两条子路，区别只在「注册器会不会替我要」：
   *
   * - **目录在 want 里**（`watch` 刚把它订上，响应在路上）→ `registry.settle` 等
   *   这次订阅的响应落定。等的不是固定延迟 —— 真实网络往返比一个宏任务长得多，
   *   等不及就会把上一次（或空）的清单当成新的渲染出去。
   * - **目录不在 want 里**（祖先被折叠）→ 注册器会把这次的响应**整批丢掉**
   *   （守卫①），等下去也等不到。改用 `fetchListing` 直接问一次：不进缓存、
   *   不留订阅残留。
   */
  const fetchUncached = async (ref: PeKey): Promise<FileTreeNode<string>[] | null> => {
    if (registry.isWanted(ref)) {
      await registry.settle(ref);
      const settled = registry.getSnapshot(ref);
      return settled ? project(keyToRef(ref), settled) : null;
    }
    const entries = await registry.fetchListing(ref);
    return project(keyToRef(ref), entries);
  };

  const listChildren = async (ref: PeKey): Promise<FileTreeNode<string>[]> => {
    const dir = keyToRef(ref);

    // 不可达的根：空数组，**不请求**（见文件头的契约说明）。
    if (unavailablePes.has(dir.pe_id)) return [];

    // 快路径：watch 已经替我们要回来了 —— 一次展开只有一次往返。
    const cached = registry.getSnapshot(ref);
    if (cached) return project(dir, cached);

    const uncached = await fetchUncached(ref);
    if (uncached) return uncached;

    // 等过了还是没取到（订阅失败 / 端口没接上 / 后端没回这个目录）。**返回空数组而
    // 不是抛错**：抛错会让包把这个目录标成错误占位并挂上「重试」，而空目录与取数失败
    // 在包这边本来就分不开。空数组至少不会把一个健康的树染成红色。
    console.warn(`[file-workspace] 取不到 "${dir.relative_path || dir.pe_id}" 的清单，按空目录渲染`);
    return [];
  };

  const watch = (
    ref: PeKey,
    handlers: {
      onDelta: (delta: FileTreeDelta<string>) => void;
      onStatus?: (status: 'connected' | 'disconnected') => void;
    }
  ) =>
    registry.watch(ref, {
      onDelta: (target: DirRef, changes) => {
        // 接线点：registry 给的是桌面形状，包要包的形状。
        for (const delta of translateDelta(target, changes)) handlers.onDelta(delta);
      },
      onSnapshot: () => opts.onSnapshot?.(ref),
      onStatus: handlers.onStatus,
    });

  const searchSource = createAionSearchSource(opts.search);

  const subtreeRefsOf = (ref: PeKey): PeKey[] => {
    // 复用桌面的 `isDescendantOrSelf`（`explorerModel.ts:228`）—— 它按 `pe_id` 相同
    // 且相对路径以 `from + '/'` 开头判定（根覆盖整个 pe）。**边界必须卡在分隔符
    // 上**，否则 `peA\0abc` 会被算成 `peA\0ab` 的子树 —— 而包**不校验**宿主返回
    // 值（「你列什么，包就清什么」），多列一个兄弟，那个健康的目录会从树上被抹掉。
    const out: PeKey[] = [ref];
    for (const candidate of opts.knownRefs?.() ?? []) {
      if (candidate === ref) continue; // 自身已在首位，不重复列
      if (isDescendantOrSelf(candidate, ref)) out.push(candidate);
    }
    return out;
  };

  return {
    listChildren,
    watch,
    reveal,
    search: (query: string, roots: PeKey[]): Promise<FileSearchHit<string>[]> => searchSource.search(query, roots),
    renameRef,
    subtreeRefsOf,
    /** 桌面通知线的入口（`applyActiveSubscriptionNotification` 同款）。 */
    applyNotification: (method: string, params: unknown): void => registry.applyNotification(method, params),
    /** 重连入口（`notifyActiveSubscriptionReconnect` 同款）。 */
    notifyReconnect: (): void => registry.onReconnect(),
    /** 更新根的可达状态（attach / detach / 状态变化后调用）。 */
    setRoots,
    /** 连接状态变化（断线 / 恢复）→ 转发给包（`onStatus` 回调）。 */
    notifyConnectionStatus: (status: 'connected' | 'disconnected'): void => registry.notifyConnectionStatus(status),
    /** 主动结束当前这一轮搜索（宿主清空搜索框时用）。 */
    cancelSearch: searchSource.cancel,
  };
};

/**
 * 本层的数据源 = 包契约的六件事 + 宿主侧入口。
 *
 * 多出来的入口是**桌面的接线需要、包不知道**的东西：通知分发与重连都是模块级
 * 单例，得有人把它们转到注册器上；根的可达状态会变；连接状态没有包的原生
 * 契约；搜索的取消包也没有契约（宿主自己收尾）。
 */
export type AionTreeSource = FileTreeSource<string> & {
  /** 桌面通知线的入口 —— 3c 在 `dispatchMonitorNotification` 里多调一次。 */
  applyNotification: (method: string, params: unknown) => void;
  /** 重连入口 —— 3c 在 `realtime.reconnected` 上调。 */
  notifyReconnect: () => void;
  /** 更新根的可达状态（attach / detach / 状态变化后调用）。 */
  setRoots: (roots: readonly AionRootStatus[]) => void;
  /** 连接状态（断线 / 恢复）→ 转发给包内订阅方的 `onStatus`。 */
  notifyConnectionStatus: (status: 'connected' | 'disconnected') => void;
  /** 结束当前这一轮搜索（包没有取消搜索的契约，宿主自己收尾）。 */
  cancelSearch: () => void;
};
