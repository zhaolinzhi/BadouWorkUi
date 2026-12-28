/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeSource, FileTreeWatchHandlers } from '../core/ports';
import type { FileSearchHit, FileTreeDelta, FileTreeNode } from '../core/types';

export type MemoryTree = {
  /**
   * 路径 → 条目。路径用 `/` 分隔，根为 `''`。
   *
   * `content` 目前**无人消费**——树数据源只关心结构。它是给预览侧的
   * `FilePreviewAdapter` fake 预留的位置，别误以为传了 content 就能预览。
   */
  [path: string]: { kind: 'dir' | 'file'; content?: string; excluded?: boolean };
};

export type MemorySourceOptions = {
  tree: MemoryTree;
  /** 目录列取失败的路径——用于测试局部失败不影响其余节点 */
  failPaths?: string[];
  /**
   * 搜索延迟（毫秒）。**当前无消费方**——留着是为了让调用方能模拟「搜索中」
   * 的加载态；范例代码里给出这个旋钮是有意的，不代表已有测试依赖它。
   */
  searchDelayMs?: number;
};

/**
 * 内存数据源。既是测试夹具，也是 README 里的上手范例。
 *
 * 路径用 `/` 分隔，根为 `''`。
 */
export const createMemorySource = (options: MemorySourceOptions): FileTreeSource<string> => {
  const { tree, failPaths = [], searchDelayMs = 0 } = options;

  /**
   * 取某个目录的直接子节点。
   *
   * 做法是遍历整棵树、用路径前缀匹配找出所有落在该目录下的条目，再取它们的
   * 第一段路径作为子节点名（`Set` 去重）。目录与文件的区分靠两种信号：
   * 显式的 `kind: 'dir'` 条目，或某个路径以它为前缀（隐式目录）。
   */
  const childrenOf = (path: string): FileTreeNode<string>[] => {
    const prefix = path === '' ? '' : `${path}/`;
    const names = new Set<string>();
    for (const key of Object.keys(tree)) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (!rest) continue;
      const [name] = rest.split('/');
      names.add(name);
    }
    return [...names].toSorted().map((name) => {
      const childPath = `${prefix}${name}`;
      const isDir = tree[childPath]?.kind === 'dir' || Object.keys(tree).some((k) => k.startsWith(`${childPath}/`));
      // 把夹具声明的 `excluded` 原样带出来，好让消费方测试这条透传路径。
      return {
        ref: childPath,
        name,
        kind: isDir ? 'dir' : 'file',
        childrenLoaded: true,
        ...(tree[childPath]?.excluded === undefined ? {} : { excluded: tree[childPath]?.excluded }),
      };
    });
  };

  return {
    async listChildren(ref) {
      if (failPaths.includes(ref)) throw new Error(`EACCES: ${ref}`);
      return childrenOf(ref);
    },
    async reveal(ref) {
      // 内存树本身就是全量可见的，没有祖先链需要展开。
      void ref;
      return [];
    },
    async search(query) {
      // 注意：这里的实现**忽略 `roots`**，查的是整棵树。真实宿主应当按
      // `roots` 限定搜索范围；内存 fake 为了简单起见不区分。
      if (searchDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, searchDelayMs));
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const hits: FileSearchHit<string>[] = [];
      for (const [path, value] of Object.entries(tree)) {
        if (value.kind !== 'file') continue;
        const name = path.split('/').pop() ?? path;
        if (!name.toLowerCase().includes(q)) continue;
        hits.push({ ref: path, name, detail: path });
      }
      return hits;
    },
  };
};

/**
 * 对象型 ref 的身份。**故意用对象** —— `String(ref)` 对它是 `"[object Object]"，
 * 正是桌面的 `ChatFileRef` 会踩的坑。字符串路径的 fake 掩盖了这个缺陷。
 */
export type ObjectRef = { path: string };

/**
 * 对象型 ref 的内存数据源。返回的 ref 是 `{ path }` 对象，宿主必须自己提供
 * `idOf` 才能得到稳定 id。
 */
export const createObjectRefSource = (options: MemorySourceOptions): FileTreeSource<ObjectRef> => {
  const base = createMemorySource(options);
  const toRef = (path: string): ObjectRef => ({ path });
  return {
    async listChildren(ref) {
      const nodes = await base.listChildren(ref.path);
      return nodes.map((node) => ({ ...node, ref: toRef(node.ref) }));
    },
    async reveal(ref) {
      // 内存树全量可见，没有祖先链需要展开。
      void ref;
      return [];
    },
    async search(query) {
      // `?? []` 的右值在 strictNullChecks 关闭时没有上下文类型 → 隐式 any[]。
      // 显式标注一份，宿主（桌面）的 tsconfig 用的是宽松模式，别把类型检查带崩。
      const hits = await (base.search?.(query, []) ?? ([] as FileSearchHit<string>[]));
      return hits.map((hit) => ({ ...hit, ref: toRef(hit.ref) }));
    },
  };
};

/**
 * 带增量推送的内存数据源。
 *
 * 显式重声明 `watch` 为**必选**：`FileTreeSource` 上它是可选的（宿主可以不实现，
 * 不实现时树退化为手动刷新），但这份 fake 的 `watch` 恒存在。不覆盖的话消费方
 * 每次调用都得先 `?.` 或非空断言，作为范例代码不该有这个门槛。
 */
export type MemoryDeltaSource = FileTreeSource<string> & {
  watch(ref: string, handlers: FileTreeWatchHandlers<string>): () => void;
  /** 推送一条增量给所有 watcher */
  push(delta: FileTreeDelta<string>): void;
  /** 模拟连接断开 / 恢复 */
  setStatus(status: 'connected' | 'disconnected'): void;
};

/** 带增量推送的内存数据源。 */
export const createMemoryDeltaSource = (options: MemorySourceOptions): MemoryDeltaSource => {
  const base = createMemorySource(options);
  const watchers = new Set<(delta: FileTreeDelta<string>) => void>();
  const statuses = new Set<(status: 'connected' | 'disconnected') => void>();
  return {
    ...base,
    watch(_ref: string, handlers: FileTreeWatchHandlers<string>) {
      watchers.add(handlers.onDelta);
      if (handlers.onStatus) statuses.add(handlers.onStatus);
      return () => {
        watchers.delete(handlers.onDelta);
        if (handlers.onStatus) statuses.delete(handlers.onStatus);
      };
    },
    push(delta) {
      watchers.forEach((w) => w(delta));
    },
    /** 模拟连接断开 / 恢复 */
    setStatus(status: 'connected' | 'disconnected') {
      statuses.forEach((s) => s(status));
    },
  };
};
