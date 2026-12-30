/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 包的 `FileTreeStateAdapter<string>` —— 展开态 / 选中态的持久化通道。
 *
 * **沿用桌面既有的存储形状**（`explorerStore.ts:73-133`）：key 是
 * `explorer-ui:<projectId>`，记录是 `{ expanded: PeKey[], selected?: PeKey }`。
 * 这样桌面自己那棵树（改挂后退役的 `explorerStore`）与包渲染的树读写同一条
 * 记录 —— 换实现不换数据。
 *
 * **`NodeRef` 就是 peKey 字符串**（`pe_id\0relative_path`）。这一条是包侧字符串
 * 逻辑生效的前提（见 `peRef.ts` 的说明）。
 *
 * **孤儿过滤在 adapter 做，不靠包**：包的 `filterOrphanedRefs` 只按相对路径推断
 * 父子，判不出**跨 pe** 的孤儿 —— pe 被移除或换掉之后，旧记录里的键不该复活成
 * 一条指向已不存在目录的订阅。做法与桌面一致（`explorerStore.ts:317-321`）：
 * 只留 `pe_id` 属于当前 roots 的键。
 *
 * `peKey` / `keyToRef` 直接从 `explorerModel` import，不经 `peRef.ts` —— 桌面既有
 * 实现是唯一事实来源，adapter 不复制粘贴身份规则（`peRef.ts` 的注释同此意）。
 */

import type { FileTreeStateAdapter } from '@badouwork/file-workspace';

import type { RootRef } from '../../../pages/conversation/explorer/explorerModel';
import { keyToRef, peKey } from '../../../pages/conversation/explorer/explorerModel';

/** 桌面既有的 localStorage key 形状（`explorerStore.ts:75`）。 */
const uiStorageKey = (projectId: string): string => `explorer-ui:${projectId}`;

/** 桌面既有的记录形状（`explorerStore.ts:55-58`）。 */
type PersistedUi = {
  expanded: string[];
  selected?: string;
};

const getLocalStorage = (): Storage | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};

/**
 * 键的 `pe_id` 是否属于当前 roots。
 *
 * 只比 `pe_id`，不比路径：pe 还在、里面的目录被删了 —— 那种「父路径已不存在」
 * 的孤儿由包侧的 `filterOrphanedRefs` 管（它按相对路径判父子）。这一层只管
 * 「整个 pe 都没了」。
 */
const belongsToRoots = (key: string, validPeIds: ReadonlySet<string>): boolean => validPeIds.has(keyToRef(key).pe_id);

export type AionStateAdapterOptions = {
  /**
   * 当前项目的 pe 根。`load()` 拿它做**孤儿过滤**（滤掉 pe 已不在树上的键）
   * 与**根默认展开**（没存过时把所有根并进展开集）。
   *
   * 收在闭包里而不是每次 load 传参：包调 `load()` 时不给任何参数，宿主只能
   * 从闭包拿。3c 接线时「一个项目一个 store 实例」的用法与此天然对齐
   * （包的 `FileTreeStateAdapter` 文档也这么要求）。
   */
  roots: readonly RootRef[];
};

/**
 * 读回桌面持久化的树状态。
 *
 * @param projectId 项目 id（决定读哪条记录）
 * @param opts      当前 pe 根（孤儿过滤 + 根默认展开的依据）
 */
export const createAionStateAdapter = (
  projectId: string,
  opts: AionStateAdapterOptions
): FileTreeStateAdapter<string> => {
  const rootPeIds = new Set(opts.roots.map((root) => root.pe_id));

  return {
    /**
     * 读回状态。
     *
     * **永不返回 null**。桌面那边对应的是 `loadUi` + `openProject` 两步
     * （`explorerStore.ts:85-96` 与 `:317-321`）：读到的记录先按 `pe_id` 过滤掉
     * 孤儿，**过滤后为空就退回「展开所有根」**（判据是过滤后的集合，与桌面
     * `ui.expanded.length > 0 ? ... : roots.map(...)` 一致）。这个「默认展开」是
     * 首屏体验的关键：否则用户看到的是一棵全收起的空壳，得手动点开才知道
     * 项目里有什么。
     *
     * 把两步合到一处（而不是「没存过 → null，让包自己展开」）有两个理由：
     * - 桌面的判据本来就是**合并后**的：存过但展开集为空（合法的「全部折叠」）
     *   在桌面那边也会退回展开所有根。分开实现就会让「全折叠」在桌面存得下、
     *   在包这边存不下，两边的记录语义对不上。
     * - 包侧 `FileTree` 只在**自建 store** 的路径上 init 之后自动展开根
     *   （`FileTree.tsx:343`）；宿主注入外部 store 的路径（3c 要走的那条）
     *   没有那次自动展开 —— 默认展开得由 adapter 兜住。
     */
    load: () => {
      const ls = getLocalStorage();
      const defaultExpanded = [...rootPeIds].map((peId) => peKey(peId, ''));

      if (!ls) {
        // 存储不可用（隐私模式等）—— 按「没存过」处理，不是把异常抛给包。
        return { expanded: defaultExpanded, selected: null };
      }

      let raw: string | null = null;
      try {
        raw = ls.getItem(uiStorageKey(projectId));
      } catch {
        return { expanded: defaultExpanded, selected: null };
      }
      if (!raw) {
        // 没存过。
        return { expanded: defaultExpanded, selected: null };
      }

      let parsed: Partial<PersistedUi>;
      try {
        parsed = JSON.parse(raw) as Partial<PersistedUi>;
      } catch {
        // 记录损坏：兜空、不崩。桌面 `loadUi` 同样吞掉解析异常（`:94`），
        // 结果等同于「展开集为空」→ 默认展开所有根。
        return { expanded: defaultExpanded, selected: null };
      }

      const storedExpanded = Array.isArray(parsed.expanded) ? parsed.expanded : [];
      // 孤儿过滤：只留 pe 还在树上的键（`explorerStore.ts:320`）。
      const expanded = storedExpanded.filter((key) => belongsToRoots(key, rootPeIds));

      const selected =
        typeof parsed.selected === 'string' && belongsToRoots(parsed.selected, rootPeIds) ? parsed.selected : null;

      // 过滤后为空 → 退回默认展开所有根。
      // 与桌面 `openProject`（`explorerStore.ts:318-320`）**有意不同**：桌面先判空
      // 再过滤，存的全是孤儿 pe 时结果是「全部收起」；这里先过滤再判空，结果是
      // 「默认展开所有根」。孤儿是根被移除/换掉留下的脏记录，按「没存过」处理更
      // 符合用户预期（否则一次换根就把展开态抹成全收起）。
      const restored = expanded.length > 0 ? expanded : defaultExpanded;

      return { expanded: restored, selected };
    },

    /**
     * 写回状态。
     *
     * **不做空写守卫**（桌面 `persistUi({ guardEmptyOverwrite })` 那一层）。
     * 桌面靠**调用点**区分两件事：用户真的全部折叠（该存空）与切项目时内存态
     * 瞬时为空的竞态（不该存空，否则一次切换就永久抹掉已存的展开态，实测 LS
     * 4 → 0）。adapter 只有「有人要存」这一个信号，拿不到调用点，无法区分。
     *
     * 本轮选择放弃守卫，理由：那个竞态窗口的前提是「切项目时内存里的 expanded
     * 还空着，而 projectId 已指向新项目」。包侧 `FileTree` 的恢复语义是
     * **只在第一次 `init` 时恢复**（`treeStore.ts` 的 `stateRestored`），且恢复
     * 期间 `persistSuppressed` 压掉了写盘 —— 新 store 在拿到旧数据之前根本不会
     * 写。窗口因此被关掉了大半。
     *
     * 代价明确记在这里：若将来出现「不重建 store 就换作用域」的用法，用户合法的
     * collapse-all 与竞态空写就分不开了 —— 那时要么给 `save` 加一个宿主侧的
     * 调用点标记，要么把守卫做成无条件的（代价是 collapse-all 存不下去）。
     *
     * 顺带说明：因为 `load()` 对「展开集为空」也退回默认展开，collapse-all
     * 实际上**存得下、读不回来** —— 读回来的是「展开所有根」。这与桌面今天
     * 的行为完全一致（桌面的判据同样是 `ui.expanded.length > 0`），不是本轮
     * 引入的偏差。
     */
    save: (state) => {
      const ls = getLocalStorage();
      if (!ls) return;
      const data: PersistedUi = { expanded: [...state.expanded] };
      if (state.selected) data.selected = state.selected;
      try {
        ls.setItem(uiStorageKey(projectId), JSON.stringify(data));
      } catch {
        // 配额满 / 存储不可用 —— 非致命，与桌面 `persistUi` 同口径。
      }
    },
  };
};
