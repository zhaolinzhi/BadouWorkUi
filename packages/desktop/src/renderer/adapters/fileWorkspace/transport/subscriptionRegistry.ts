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
  /** 桌面侧入口：重连 —— 清空已声明集合并全量重声明。 */
  onReconnect: () => void;
  /** 该目录最近一次拿到的清单（订阅响应或 `fs/snapshot` 通知）；没有则 undefined。 */
  getSnapshot: (ref: PeKey) => Entry[] | undefined;
  /** 测试钩子：当前已向后台声明的目录集合。 */
  getSubscribedForTest: () => PeKey[];
};

export type SubscriptionRegistryOptions = {
  /** 重连后除了重声明订阅，还要做的事（3c 接线时用来触发包侧的 `reload`）。 */
  onReconnect?: () => void;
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
  let reconcileScheduled = false;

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
      port.unsubscribe(toRemove.map(keyToRef));
    }
    if (toAdd.length > 0) {
      port
        .subscribe(toAdd.map(keyToRef))
        .then((result) => {
          // 守卫 ①：在途残留 —— 请求在飞的时候树可能已经收起了，回来时它已不是
          // want，这份快照要丢掉（照 `explorerStore.ts:166-176`）。
          const stillWant = want();
          for (const snap of result.snapshots ?? []) {
            const key = refToKey(snap.target);
            if (!stillWant.has(key)) continue;
            snapshots.set(key, snap.entries);
          }
        })
        .catch((error: unknown) => {
          // 守卫 ②：订阅失败 —— 把刚声明的目录回滚出已声明集合。不回滚会造成
          // 永久假声明：下次的 diff 认为它已经订过了，于是再也不重订，那个目录
          // 永远收不到增量（看起来跟「展开了但内容是旧的」一模一样）。
          // 这里**不**主动重排 —— 对着还没恢复的连接重试只会一直打；重试的触发
          // 点是下一次 reconcile（用户的展开/折叠）或重连。
          console.warn('[file-workspace] subscribe failed; rolling keys back for the next reconcile', error);
          for (const key of toAdd) current.delete(key);
        });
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
    current = new Set<PeKey>();
    options.onReconnect?.();
    scheduleReconcile();
  };

  return {
    watch,
    applyNotification,
    applyDelta,
    applySnapshot,
    onReconnect,
    getSnapshot: (ref: PeKey) => snapshots.get(ref),
    getSubscribedForTest: () => [...current],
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
