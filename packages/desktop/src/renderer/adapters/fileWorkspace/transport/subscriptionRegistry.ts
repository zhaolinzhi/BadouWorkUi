/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 订阅聚合器 —— 站在「包的单目录 watch」与「桌面的批量 fs/subscribe」中间。
 *
 * 桌面后端只有批量订阅（`fs/subscribe { targets }`，`explorer/monitorTransport.ts:172-180`），
 * 包那边是**一个目录一个订阅**（`FileTreeSource.watch`，包的 `core/ports.ts:48`）。
 * 本模块把那多次调用收敛成一次请求，并把桌面的订阅语义补齐：
 *
 * 1. **微任务合并** —— 同一 tick 里的多次订阅/退订合并成一次批量请求
 *    （照 `explorerStore.ts:197-204` 的 `scheduleReconcile`）。
 * 2. **祖先可见性（want 语义）** —— 一个目录值得订阅 ⟺ 它自己展开 **且** 全部祖先
 *    也展开。包的 `collapse` 只退订被折叠的那一个，桌面要求连后代一起退
 *    （3a-5c 的决定：这一层由宿主承担，不改包的语义）。
 * 3. **三条防陈旧守卫** —— 照 `explorerStore.ts:160-220`：订阅响应回来时二次过滤
 *    「它还是不是 want」；订阅失败把目录回滚出已声明集合（不留永久假声明）；
 *    通知侧再过滤一次。
 * 4. **重连** —— `onReconnect` 清空已声明集合并全量重声明（桌面的
 *    `explorerStore.ts:370-373`）。本模块**不改** `monitorTransport.ts`：3c 接线时把
 *    `MonitorClient` 的 `onReconnect` 指到这里即可。
 *
 * **形状边界**：本模块只讲桌面协议（`DirRef` / `Change` / `Entry`），不碰包的
 * `FileTreeDelta` —— 翻译是 `translateDelta` 的事，由 source 层（`aionTreeSource`）
 * 在两侧接上。
 *
 * **两侧的接口**：
 * - 包侧：`watch(ref, handlers)` —— 一次订一个目录，返回解订函数。
 * - 桌面侧：`applyNotification(method, params)` 与 `onReconnect()` —— 与
 *   `explorerStore` 的 `applyMonitorNotification` / `onReconnect` 同款，供
 *   `monitorTransport` 那条通知线转进来。
 */

import type { Change, DirRef, Entry, PeKey } from '../../../pages/conversation/explorer/explorerModel';
import { deriveWant, keyToRef, reconcileDiff, refToKey } from '../../../pages/conversation/explorer/explorerModel';

/** `fs/subscribe` 的响应：每个被订目录的当前清单。 */
export type SubscribeResult = {
  snapshots: Array<{ target: DirRef; entries: Entry[] }>;
};

/**
 * 传输端口 —— 与 `explorerStore` 的 `MonitorPort` **同形**（批量订阅面），
 * 所以 `monitorTransport` 里现成的那个端口对象可以直接喂进来。
 */
export type SubscriptionPort = {
  subscribe: (refs: DirRef[]) => Promise<SubscribeResult>;
  unsubscribe: (refs: DirRef[]) => void;
};

/**
 * 订阅方的回调（桌面协议形状）。
 *
 * `onSnapshot` 只在收到 `fs/snapshot` **通知**（内核溢出后的重扫）时触发；
 * 订阅响应里带的初始清单不进这里（它落到 registry 的快照缓存，由 source 层的
 * `listChildren` 取用）。
 */
export type SubscriptionHandlers = {
  onDelta?: (target: DirRef, changes: Change[]) => void;
  onSnapshot?: (target: DirRef, entries: Entry[]) => void;
  /** 连接级信号（与订阅的是哪个目录无关）：断线 / 恢复。 */
  onStatus?: (status: 'connected' | 'disconnected') => void;
};

export type SubscriptionRegistry = {
  /**
   * 订阅一个目录（包的 `watch` 语义：展开时订、折叠时退）。
   * 返回解订函数 —— 调用它等于「这个目录不再展开了」。
   */
  watch: (ref: PeKey, handlers: SubscriptionHandlers) => () => void;
  /** 桌面侧入口：路由一条通知（`fs/delta` / `fs/snapshot`）。 */
  applyNotification: (method: string, params: unknown) => void;
  /** 桌面侧入口：路由一条 `fs/delta`。 */
  applyDelta: (target: DirRef, changes: Change[]) => void;
  /** 桌面侧入口：路由一条 `fs/snapshot`。 */
  applySnapshot: (target: DirRef, entries: Entry[]) => void;
  /** 桌面侧入口：重连 —— 清空已声明集合与快照缓存，全量重声明。 */
  onReconnect: () => void;
  /** 桌面侧入口：连接状态变化（断线 / 恢复），转发给所有现役订阅方。 */
  notifyConnectionStatus: (status: 'connected' | 'disconnected') => void;
  /** 该目录最近一次拿到的清单（订阅响应或 `fs/snapshot` 通知）；没有则 undefined。 */
  getSnapshot: (ref: PeKey) => Entry[] | undefined;
  /**
   * 这个目录**现在**在不在 want 里（自己展开 **且** 全部祖先也展开）。
   *
   * 给宿主判断「我刚订阅的它，会不会被在途守卫①丢掉」用：不在 want 里的目录，
   * 订阅响应回来时那份快照会被整批丢弃，缓存里永远不会有它 —— 宿主于是得自己
   * 发一次请求。注意**不能**用「祖先的快照在不在」倒推：没订过祖先与祖先被折叠
   * 这两种情况的表象一样，答案却相反（前者不该补请求，后者该）。
   */
  isWanted: (ref: PeKey) => boolean;
  /**
   * 等这个目录的清单**落进缓存或确定拿不到**为止。
   *
   * 给宿主的 `listChildren` 用：包的时序是「先 `watch`、后 `listChildren`」，而
   * `watch` 只保证**请求发出**这一件事 —— 响应要过一整个网络往返。宿主若不等就
   * 取数，拿到的是上一次（或空）的清单，表现为「展开一个目录先看到旧的、再跳成
   * 新的」。等的是**这次订阅的响应**，不是固定的延迟：等不到（失败 / 后端没回）
   * 也会落定，所以不会挂住。
   *
   * 没有进行中的订阅、或缓存已经有了 → 立即落定。
   */
  settle: (ref: PeKey) => Promise<void>;
  /**
   * 直接取一个目录的当前清单（**绕开** want 与在途守卫）。
   *
   * 给宿主的「这个目录要看，但注册器不会替我要」的场合用 —— 典型是**祖先被折叠**
   * 的目录：它不在 want 里，走 `watch` + `settle` 那条路的响应会被守卫①整批丢掉，
   * 宿主于是拿不到清单。这里绕开 want 直接问一次，结果**不进**快照缓存（它不属于
   * 任何订阅），也不留订阅残留。
   *
   * 失败时**返回空数组**而不是抛错：调用方要的是「这个目录现在有什么」，问不到与
   * 「它是空的」在 UI 上本来就无法区分，抛错只会让包把一个健康的树染成错误占位。
   */
  fetchListing: (ref: PeKey) => Promise<Entry[]>;
  /** 测试钩子：当前已向后台声明的目录集合。 */
  getSubscribedForTest: () => PeKey[];
};

export type SubscriptionRegistryOptions = {
  /** 重连后除了重声明订阅，还要做的事（3c 接线时用来触发包侧的 `reload`）。 */
  onReconnect?: () => void;
};

/**
 * 把桌面的增量应用到一份清单上 —— 口径与 `explorerModel.applyDelta` 保持一致
 * （added / removed / renamed / modified；未知 op 跳过，报警由 `translateDelta` 负责）。
 *
 * 为什么必须维护快照缓存：宿主（包）会在 `reveal` / 重新展开时再调 `listChildren`，
 * 快路径若返回的还是订阅那一刻的旧清单，就会把已经通过 delta 加进来的节点抹掉、
 * 把已删除的节点复活。
 */
const applyChangesToEntries = (entries: readonly Entry[], changes: readonly Change[]): Entry[] => {
  let next = entries.slice();
  for (const change of changes) {
    switch (change.op) {
      case 'added': {
        const entry: Entry = { name: change.name, kind: change.kind };
        if (change.excluded) entry.excluded = true;
        next = next.filter((e) => e.name !== change.name);
        next.push(entry);
        break;
      }
      case 'removed':
        next = next.filter((e) => e.name !== change.name);
        break;
      case 'renamed': {
        const hasFrom = next.some((e) => e.name === change.from);
        if (hasFrom) {
          const renamed: Entry[] = [];
          for (const entry of next) {
            if (entry.name === change.from) {
              renamed.push({ ...entry, name: change.to });
            } else if (entry.name !== change.to) {
              renamed.push(entry);
            }
          }
          next = renamed;
        }
        break;
      }
      case 'modified':
        break;
      default:
        // 未知 op：translateDelta 已经报过警，这里只是不改清单。
        break;
    }
  }
  return next;
};

/**
 * 造一个订阅聚合器。
 *
 * `port` 是桌面的传输端口（`subscribe` / `unsubscribe`），与 `explorerStore` 的
 * `MonitorPort` 同形 —— 同一个 WS 连接上挂三条线，聚合器只负责「单目录订阅 →
 * 批量请求」这一段，连接本身仍由 `MonitorClient` 持有。
 */
export const createSubscriptionRegistry = (
  port: SubscriptionPort,
  options: SubscriptionRegistryOptions = {}
): SubscriptionRegistry => {
  /** 目录 → 订阅它的回调集合（一个目录可能有多路订阅方）。 */
  const watchers = new Map<PeKey, Set<SubscriptionHandlers>>();
  /** 目录 → 最近一次清单。 */
  const snapshots = new Map<PeKey, Entry[]>();
  /** 已向后台声明过的目录集合（= 桌面的 `current`）。 */
  let current = new Set<PeKey>();
  /** 目录 → 覆盖它的在途订阅请求（`settle` 的依据；响应落定后移除）。 */
  const inFlight = new Map<PeKey, Promise<void>>();
  let reconcileScheduled = false;
  /** 请求代次：重连时递增，旧连接上发出的请求结果/失败回滚一律作废。 */
  let generation = 0;
  let connectionStatus: 'connected' | 'disconnected' = 'connected';

  const notifyWatchersStatus = (status: 'connected' | 'disconnected'): void => {
    for (const subs of watchers.values()) {
      for (const handlers of subs) handlers.onStatus?.(status);
    }
  };

  /**
   * 想订阅的集合：自己展开 **且** 全部祖先也展开。
   *
   * 直接用桌面的 `deriveWant` —— 它就是 `explorerStore` 的那份语义（按
   * `ancestorRels` 逐级检查祖先是否展开）。`watchers` 的键即「包那边正在展开的
   * 目录」：包的 `collapse` 只退订被折叠的那一个，后代仍留在键集合里，于是后代
   * 会因为祖先不再展开而自然掉出 want —— 桌面要的正是这个语义。
   */
  const want = (): Set<PeKey> => deriveWant(new Set(watchers.keys()));

  const runReconcile = (): void => {
    const desired = want();
    const { toAdd, toRemove } = reconcileDiff(desired, current);
    current = desired;
    if (toRemove.length > 0) {
      // 退订的目录不再收到推送 —— 它的清单缓存立刻失效。折叠期间的变更不会补推，
      // 重新展开时必须等新订阅的响应，而不是命中折叠前的旧快照。
      for (const key of toRemove) snapshots.delete(key);
      port.unsubscribe(toRemove.map(keyToRef));
    }
    if (toAdd.length > 0) {
      // 这次请求覆盖到的目录 → 同一个 promise。`settle` 靠它知道「这个目录的
      // 清单什么时候落定」（失败也落定 —— 不能挂住宿主的取数）。
      const gen = generation;
      let request: Promise<SubscribeResult>;
      try {
        request = port.subscribe(toAdd.map(keyToRef));
      } catch (error) {
        request = Promise.reject(error);
      }
      const settled = new Promise<void>((resolve) => {
        request
          .then((result) => {
            // 旧连接上发出的请求，回来时连接已经换过一条 —— 结果作废。
            if (gen !== generation) return;
            // 守卫 ①：在途残留 —— 请求在飞的时候树可能已经收起了，回来时它已不是
            // want，这份快照要丢掉（照 `explorerStore.ts:166-176`）。
            const stillWant = want();
            for (const snap of result.snapshots ?? []) {
              const key = refToKey(snap.target);
              if (!stillWant.has(key)) continue;
              // 这次请求已经被同一目录的更新请求取代（快速折叠再展开）→ 旧响应不写缓存。
              if (inFlight.get(key) !== settled) continue;
              snapshots.set(key, snap.entries);
            }
          })
          .catch((error: unknown) => {
            if (gen !== generation) return;
            // 守卫 ②：订阅失败 —— 把刚声明的目录回滚出已声明集合。不回滚会造成
            // 永久假声明：下次的 diff 认为它已经订过了，于是再也不重订，那个目录
            // 永远收不到增量（看起来跟「展开了但内容是旧的」一模一样）。
            // 这里**不**主动重排 —— 对着还没恢复的连接重试只会一直打；重试的触发
            // 点是下一次 reconcile（用户的展开/折叠）或重连。
            console.warn('[file-workspace] subscribe failed; rolling keys back for the next reconcile', error);
            for (const key of toAdd) current.delete(key);
          })
          .then(() => {
            // 只删自己这一次的条目：快速折叠再展开时，新请求的条目会覆盖进
            // `inFlight`，旧请求落定时不能把新请求的条目顺手删掉。
            for (const key of toAdd) {
              if (inFlight.get(key) === settled) inFlight.delete(key);
            }
            resolve();
          });
      });
      for (const key of toAdd) inFlight.set(key, settled);
    }
  };

  /** 在微任务尾部 reconcile，把这一 tick 的变化合并成一次批量请求。 */
  const scheduleReconcile = (): void => {
    if (reconcileScheduled) return;
    reconcileScheduled = true;
    queueMicrotask(() => {
      reconcileScheduled = false;
      runReconcile();
    });
  };

  const watch = (ref: PeKey, handlers: SubscriptionHandlers): (() => void) => {
    let set = watchers.get(ref);
    if (!set) {
      set = new Set<SubscriptionHandlers>();
      watchers.set(ref, set);
    }
    set.add(handlers);
    if (connectionStatus === 'disconnected') handlers.onStatus?.('disconnected');
    scheduleReconcile();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      const subs = watchers.get(ref);
      if (!subs) return;
      subs.delete(handlers);
      // 最后一路订阅方退了，这个目录才算「不再展开」——祖先可见性据此重算。
      if (subs.size === 0) watchers.delete(ref);
      scheduleReconcile();
    };
  };

  const applyDelta = (target: DirRef, changes: Change[]): void => {
    const key = refToKey(target);
    // 守卫 ③：通知侧再过滤一次 —— 退订在途时后端可能还会推最后一条，落掉。
    if (!want().has(key)) return;
    // 先更新快照缓存再通知：订阅方在回调里同步触发重新取数时，快路径拿到的
    // 必须是已经包含这条增量之后的清单。
    const cached = snapshots.get(key);
    if (cached) snapshots.set(key, applyChangesToEntries(cached, changes));
    const subs = watchers.get(key);
    if (!subs) return;
    for (const handlers of subs) handlers.onDelta?.(target, changes);
  };

  const applySnapshot = (target: DirRef, entries: Entry[]): void => {
    const key = refToKey(target);
    if (!want().has(key)) return;
    snapshots.set(key, entries);
    const subs = watchers.get(key);
    if (!subs) return;
    for (const handlers of subs) handlers.onSnapshot?.(target, entries);
  };

  const applyNotification = (method: string, params: unknown): void => {
    if (method === 'fs/delta') {
      const p = params as { target?: DirRef; changes?: Change[] };
      if (!p?.target) return;
      applyDelta(p.target, p.changes ?? []);
      return;
    }
    if (method === 'fs/snapshot') {
      const p = params as { target?: DirRef; entries?: Entry[] };
      if (!p?.target) return;
      applySnapshot(p.target, p.entries ?? []);
    }
  };

  const onReconnect = (): void => {
    // 桌面的语义：连接换了一条，之前声明过的订阅全没了 —— 清空已声明集合，
    // 让下一次 reconcile 把「当前想订阅的」全量重新声明一遍。
    generation += 1;
    current = new Set<PeKey>();
    // 旧连接上的订阅全失效，缓存里的清单也可能已经过时 —— 清空缓存，让重新
    // 声明后的响应把新清单写回来（宿主 reload 的取数会等它）。
    snapshots.clear();
    // 顺序要紧：先排 reconcile，再通知宿主。宿主可能在回调里调 `reload` →
    // `listChildren` → `settle`；`settle` 只等一拍微任务，若 reconcile 排在它
    // 后面，`inFlight` 里还没有这次请求，取数会落空。
    scheduleReconcile();
    options.onReconnect?.();
    if (connectionStatus !== 'connected') {
      connectionStatus = 'connected';
      notifyWatchersStatus('connected');
    }
  };

  const notifyConnectionStatus = (status: 'connected' | 'disconnected'): void => {
    connectionStatus = status;
    notifyWatchersStatus(status);
  };

  return {
    watch,
    applyNotification,
    applyDelta,
    applySnapshot,
    onReconnect,
    notifyConnectionStatus,
    getSnapshot: (ref: PeKey) => snapshots.get(ref),
    isWanted: (ref: PeKey) => want().has(ref),
    settle: async (ref: PeKey) => {
      // 缓存已有 → 不用等（`listChildren` 的快路径本来就不调这里）。
      if (snapshots.has(ref)) return;
      // 在途的请求可能还要等一次 reconcile 才发出，所以先等一拍微任务再看。
      await Promise.resolve();
      // 等的是「这个目录最新的那次请求」：若在等的时候被新请求取代（快速折叠
      // 再展开），继续等新的那个；请求落定（成功写入 / 失败回滚）后退出。
      while (!snapshots.has(ref)) {
        const pending = inFlight.get(ref);
        if (!pending) break;
        // 必须串行等：先等旧请求落定，再看有没有被新请求取代。
        // eslint-disable-next-line no-await-in-loop
        await pending;
      }
    },
    getSubscribedForTest: () => [...current],
    fetchListing: async (ref: PeKey) => {
      try {
        const result = await port.subscribe([keyToRef(ref)]);
        const snap = (result.snapshots ?? []).find((s) => refToKey(s.target) === ref);
        // 结果**不进** snapshots：它不属于任何订阅，写进缓存会让下一次 reconcile
        // 把「这个目录已经订过了」当成事实（而它并没有）。
        const entries = snap?.entries ?? [];
        // `fs/subscribe` 在后台是会持续推送的声明，不是一次性请求 —— 取完得退掉，
        // 否则这个目录在后端留着一份没人收的订阅。若在飞期间它已被正常订上
        // （want / current），那份订阅归 reconcile 管，不能在这里退。
        if (!want().has(ref) && !current.has(ref)) port.unsubscribe([keyToRef(ref)]);
        return entries;
      } catch (error) {
        console.warn('[file-workspace] fetchListing failed', error);
        return [];
      }
    },
  };
};

// ── 模块级桥：通知分发是模块级单例，它够不到实例 ─────────────────────────────

/**
 * 当前挂载的注册器（至多一个）。
 *
 * **为什么需要这一层**：桌面的通知分发（`monitorTransport.ts` 的
 * `dispatchMonitorNotification`）是**模块级单例** —— 它拿不到某个实例。
 * `explorerStore` 对这一点的解法是把自己的状态做成模块级单例、并把
 * `applyMonitorNotification` 导出成模块级函数；这里照抄那个形状：注册器本身
 * 仍是**实例**（便于测试与多棵树并存），但对外暴露一个模块级的当前实例，
 * 让通知线能把它转进来。
 *
 * 3c 接线时：`initExplorerRuntime` 里造出注册器并
 * `setActiveSubscriptionRegistry(registry)`，通知线在
 * `dispatchMonitorNotification` 里多调一次
 * `applyActiveSubscriptionNotification(method, params)`。
 */
let active: SubscriptionRegistry | null = null;

/** 把注册器挂到模块级的通知线上（传 `null` 摘下来）。 */
export const setActiveSubscriptionRegistry = (registry: SubscriptionRegistry | null): void => {
  active = registry;
};

/** 当前挂载的注册器（宿主卸载时据此判断要不要摘掉）。 */
export const getActiveSubscriptionRegistry = (): SubscriptionRegistry | null => active;

/**
 * 把一条 `fs` 通知转给当前注册器 —— 通知线（模块级单例）用这个入口。
 *
 * 与 `applyMonitorNotification` 同款：未知 method 静默忽略。
 */
export const applyActiveSubscriptionNotification = (method: string, params: unknown): void => {
  active?.applyNotification(method, params);
};

/** 重连时通知当前注册器清空已声明集合并全量重声明。 */
export const notifyActiveSubscriptionReconnect = (): void => {
  active?.onReconnect();
};

/**
 * 摘掉当前注册器（切项目 / 登出 / 重置运行时）。
 *
 * 3c 接线时与 `resetExplorerRuntime` 在同一处调用：否则旧注册器留在通知线上，
 * 后续的 `fs/delta` 会继续被转给一个已经没人管的实例。
 */
export const resetActiveSubscriptionRegistry = (): void => {
  active = null;
};
