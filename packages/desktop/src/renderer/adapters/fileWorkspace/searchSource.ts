/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桌面的**流式**搜索 → 包的**一次性** Promise。
 *
 * 桌面这一侧是「一条 WS 连接同时只跑一个搜索」：`fs/search` 的命中分批推过来
 * （`fs/searchMatch`），终态响应到了才算结束。新的搜索会自动 supersede 旧的，
 * **而且后端对被 supersede 的请求不发终态** —— 桌面的 store 因此用 owner 机制
 * 表达「谁拥有这条流」，被顶掉的那一方靠 owner 变化知道自己出局了
 * （`searchStore.ts:174-193` 的 `if (activeSearchId !== id) return;` 既不 resolve
 * 也不 reject）。
 *
 * 包的契约相反：`source.search` 是**一次性 Promise，必须会 settle**
 * （`packages/file-workspace/README.md` §FileTreeSearch）。两边对不上时，包里的
 * `.finally(() => setSearching(false))` 永远不触发 —— 搜索框**永久停在「搜索中…」**。
 *
 * 所以这一层最要紧的一件事：**保证那个 Promise 一定会落定**。
 *
 * 实现上不做「谁顶掉了谁」的推断 —— 只问一件事：**store 上的流还是不是我们的**
 * （owner 是不是我们 + query 是不是我们这一轮的）。不是就被顶掉了，立刻结账；
 * 是自己就继续收。于是三条落定路径自然浮现：
 *
 * 1. **终态**（正常结束）→ resolve 全部命中；
 * 2. **被 supersede**（@-mention 抢走流 / 被我们自己的下一轮顶掉）→
 *    resolve 已收到的命中（没有就 `[]`）；
 * 3. **出错**（终态是 error）→ reject。
 *
 * 其余行为沿用桌面的：
 *
 * - **防抖**复用桌面搜索面板的常量（`useFileSearch` 的 150ms）—— 包不做节流，
 *   「要不要节流」是宿主的决定（包的 README §FileTreeSearch）；
 * - **命中顺序**交给桌面既有的 `rankSearchHits`（六级评分，`searchModel.ts`）——
 *   与桌面的 @-mention 下拉、搜索面板**完全一致**，不另写一套评分；
 * - **命中行图标**用桌面既有的 `FileTypeIcon`（vscode-icons 图标集是桌面的，
 *   包不认识）；
 * - **命中身份**用 `peKey`（`pe_id` + NUL + 相对路径），与包内的字符串身份
 *   逻辑对齐。
 */

import type { FileSearchHit, FileTreeSource } from '@badouwork/file-workspace';
import { createElement } from 'react';

import FileTypeIcon from '../../pages/conversation/explorer/fileIcon/FileTypeIcon';
import { initExplorerRuntime } from '../../pages/conversation/explorer/monitorTransport';
import {
  type PeNameMap,
  peLabeledPath,
  type SearchHit,
  rankSearchHits,
  searchHitKey,
} from '../../pages/conversation/explorer/search/searchModel';
import {
  cancelSearch,
  getSearchSnapshot,
  PANEL_SEARCH_OWNER,
  startSearch,
  subscribeSearch,
} from '../../pages/conversation/explorer/search/searchStore';
import { FILE_SEARCH_DEBOUNCE_MS } from '../../pages/conversation/explorer/search/useFileSearch';
import { keyToRef, peKey } from './peRef';

export type AionSearchSourceOptions = {
  /**
   * `pe_id` → 文件夹名，用于命中行的次级标签（`PE · 相对路径`）。
   *
   * 多文件夹项目里两个同名文件靠它区分。不给就只有相对路径 —— 次级标签退化成
   * 纯路径，其余行为不变。
   */
  getPeNames?: () => PeNameMap;
  /**
   * 防抖毫秒数（默认复用桌面搜索面板的 150ms）。
   *
   * 包不做节流，节流是宿主的责任；桌面这一侧一直有防抖，去掉它等于每次按键都
   * 打一次 `fs/search`。传 `0` 关闭防抖（立即发起）。
   */
  debounceMs?: number;
};

/**
 * 包契约里的 `source.search`（`NodeRef` = 桌面的 peKey 字符串）+ 一个宿主侧的
 * 取消入口。
 *
 * `search` 的签名直接取自包的 `FileTreeSource<string>['search']` —— 编译期就
 * 保证与包对得上，不靠人记。
 */
export type AionSearchSource = {
  search: NonNullable<FileTreeSource<string>['search']>;
  /**
   * 主动结束当前这一轮（宿主在用户清空搜索框时用）。
   *
   * 包没有「取消搜索」的契约，所以宿主只能自己收尾 —— 但**必须收尾**：不收尾
   * 的话这一轮的 Promise 一直挂着，包里的搜索框就卡在「搜索中…」。
   */
  cancel: () => void;
};

/** 一轮搜索（桌面上的一次 `fs/search`）的进行中状态。 */
type PendingSearch = {
  query: string;
  /** 按**到达顺序**累积的命中（最终顺序由 `rankSearchHits` 决定）。 */
  hits: SearchHit[];
  /** 已见过的命中身份（`pe_id` + NUL + 相对路径）。 */
  seen: Set<string>;
  /** 终态里的 `limit_reached`（命中被后端上限截断）。 */
  limitReached: boolean;
  settled: boolean;
  /** 防抖定时器（还没发起时非 null）。 */
  timer: ReturnType<typeof setTimeout> | null;
  /** 已经把这一轮发到后端了（此前 store 上还是别人的搜索）。 */
  started: boolean;
  /** 正在处理「我们自己发起的那一次 publish」。 */
  firstPublish: boolean;
  resolve: (hits: FileSearchHit<string>[]) => void;
  reject: (error: unknown) => void;
  unsubscribe: () => void;
};

/**
 * 创建桌面的搜索适配器。
 *
 * 桌面这一侧的搜索流是**全局单例**（一条 WS 连接同时只跑一个搜索），所以同一
 * 时刻只应存在一个适配器实例；多开一个不会多出一条流，只会和已有的那轮互相
 * 顶掉。
 *
 * **owner 的前提**：这一层用 `PANEL_SEARCH_OWNER`（面板这条皮肤）而不是
 * `mention` —— 两条皮肤共享一条流，谁先发起谁拥有。桌面自己的搜索面板用的也是
 * `PANEL_SEARCH_OWNER`，所以 3c 换挂时**桌面那个搜索面板要一起退役**（换成包的
 * `FileTreeSearch`），否则两边会互相顶掉对方的搜索。
 */
export const createAionSearchSource = (options: AionSearchSourceOptions = {}): AionSearchSource => {
  /** 当前这一轮（同一时刻最多一个）。 */
  let pending: PendingSearch | null = null;

  const debounceMs = options.debounceMs ?? FILE_SEARCH_DEBOUNCE_MS;
  const peNames = (): PeNameMap => options.getPeNames?.() ?? {};

  /** 桌面的命中 → 包的命中（顺序由 `rankSearchHits` 决定）。 */
  const toPackageHits = (state: PendingSearch): FileSearchHit<string>[] =>
    rankSearchHits(state.hits, state.query).map((hit) => ({
      ref: peKey(hit.pe_id, hit.relative_path),
      name: hit.name,
      detail: peLabeledPath(hit.pe_id, hit.relative_path, peNames()),
      icon: createElement(FileTypeIcon, {
        node: { name: hit.name, relativePath: hit.relative_path, isFile: true },
      }),
      limitReached: state.limitReached,
    }));

  /** 落定一次（并退订、撤定时器）—— 只有第一次生效。 */
  const settle = (state: PendingSearch, action: () => void): void => {
    if (state.settled) return;
    state.settled = true;
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    state.unsubscribe();
    if (pending === state) pending = null;
    action();
  };

  const search: AionSearchSource['search'] = (query, roots) =>
    new Promise<FileSearchHit<string>[]>((resolve, reject) => {
      // 上一轮被这一轮顶掉：后端不会给上一轮发终态，必须在这里落定，否则上一轮
      // 的 Promise 永远挂着（包的搜索框会卡在「搜索中…」）。用空数组而不是旧命中
      // —— 旧命中属于上一个 query，摆在新的 query 底下是错的。
      if (pending) {
        const previous = pending;
        settle(previous, () => previous.resolve([]));
      }

      const state: PendingSearch = {
        query,
        hits: [],
        seen: new Set<string>(),
        limitReached: false,
        settled: false,
        timer: null,
        started: false,
        firstPublish: false,
        resolve,
        reject,
        unsubscribe: () => {},
      };
      pending = state;

      // 先订阅再发起：`startSearch` 会同步 publish 一次，订阅晚了会漏掉。
      state.unsubscribe = subscribeSearch(() => {
        if (state.settled) return;
        const view = getSearchSnapshot();

        if (state.firstPublish) {
          // 我们自己发起的那一次 publish —— 这一轮现在归我们了。
          // 端口没接上之类的启动失败（`startSearch` 提前返回，没改 owner）也是
          // 从这里看出来的。
          state.firstPublish = false;
          if (view.status === 'error') {
            settle(state, () => state.reject(new Error(view.error ?? 'search failed')));
          }
          return;
        }

        if (!state.started) {
          // 还没发起（防抖窗口里）—— store 上还是别人的搜索，与我们无关。
          return;
        }

        // store 上的流不再 ours（owner 变成了别人，或 query 换了）→ 我们被
        // supersede，这一轮永远等不到终态 → 立刻落定。
        const ours = view.owner === PANEL_SEARCH_OWNER && view.query === state.query;
        if (!ours) {
          settle(state, () => state.resolve(toPackageHits(state)));
          return;
        }

        // 累积到达的命中（按首次到达的顺序；最终顺序交给 rankSearchHits）。
        for (const hit of view.hits) {
          const key = searchHitKey(hit);
          if (state.seen.has(key)) continue;
          state.seen.add(key);
          state.hits.push(hit);
        }

        if (view.status === 'done') {
          state.limitReached = view.limitReached;
          settle(state, () => state.resolve(toPackageHits(state)));
        } else if (view.status === 'error') {
          settle(state, () => state.reject(new Error(view.error ?? 'search failed')));
        }
      });

      state.timer = setTimeout(() => {
        state.timer = null;
        if (state.settled) return;
        try {
          // 端口就绪（幂等）：Explorer 面板没挂载时搜索也要能用。
          initExplorerRuntime();
          state.started = true;
          state.firstPublish = true;
          // 用面板的 owner（不抢 @-mention 的所有权）：两条皮肤共享一条流，谁先
          // 发起谁拥有。
          startSearch(
            PANEL_SEARCH_OWNER,
            roots.map((ref) => keyToRef(ref)),
            query
          );
          state.firstPublish = false;
        } catch (error) {
          settle(state, () => state.reject(error));
        }
      }, debounceMs);
    });

  const cancel = (): void => {
    if (!pending) return;
    const state = pending;
    const started = state.started;
    // 先落定（包那边不能一直等）。
    settle(state, () => state.resolve([]));
    // 只在真的向后端发起过时才撤流：防抖窗口里还没 `startSearch`，此刻 owner
    // 名下的流可能属于别人（旧 SearchPanel / 另一棵树），不能替它取消。
    if (started) cancelSearch(PANEL_SEARCH_OWNER);
  };

  return { search, cancel };
};
