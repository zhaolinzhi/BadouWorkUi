/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 目录数据的来源 —— 观察 Vditor 已渲染的编辑区，产出「目录树 + 当前章节」。
 *
 * 三个必须处理的时序问题
 * ====================
 * 1. **编辑器异步就绪**：Vditor 的 `lute.min.js` 是异步加载的，组件挂载瞬间
 *    `getRoot()` 返回 `null`。所以这里轮询等节点出现，拿到后才挂 `MutationObserver`。
 * 2. **逐键打字**：`MutationObserver` 对每个字符都触发。重算后要做**去重** ——
 *    条目数与每项的 level/text/element 全同就跳过 `setState`。不去重的话 React 会拿
 *    新数组引用重渲染整棵树，箭头跟着抖（用户看着就是「打字时目录在闪」）。
 *    `element` 必须一起比，否则 undo / 外部 setValue 那种整树重建会被漏掉 ——
 *    详见 `isSameOutline` 的说明。
 * 3. **孤儿折叠态**：折叠集合按条目 id 存，标题删掉后那个 id 已不存在。每次重算
 *    后过滤一遍（与 file-workspace「恢复时过滤孤儿展开态」同一思路）。
 * 4. **切编辑模式**：Vditor 的 wysiwyg ↔ sv ↔ ir 切换**不重建节点** ——
 *    `EditMode.ts` 只是把编辑区的父元素 `display` 改成 `none`。根节点还是同一个，
 *    但里面标题的 `getBoundingClientRect()` 全变成 0，于是「当前章节」会错判成
 *    最后一条，目录还显示着用户已经看不见的残留标题。所以每次重算前先看根节点
 *    是否还在渲染，不在就清空目录。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findActiveOutlineIndex, readOutline, type OutlineItem } from './outline';

/** DOM 变化后重算目录的去抖窗口（毫秒）。 */
const RECOMPUTE_DEBOUNCE_MS = 200;

/** 滚动事件算当前章节的去抖窗口（毫秒）—— 比目录重算短，手感要跟上滚动。 */
const SCROLL_DEBOUNCE_MS = 100;

/** 轮询等待编辑区就绪的间隔与上限 —— 编辑器没就绪时不挂 observer。 */
const READY_POLL_INTERVAL_MS = 200;
const READY_POLL_MAX_ATTEMPTS = 50;

/** 折叠集合的 id 拼接分隔符 —— id 形如 `h-3`，不会与之冲突。 */
const ID_SEPARATOR = '\u0001';

/**
 * 空目录的**唯一实例** —— 编辑区被隐藏时反复重算都发同一个引用。
 *
 * `setItems` 拿到同一个引用时 React 会跳过重渲染，与结构去重是同一个道理：
 * 目录本来就是空的，没必要反复通知整棵树。
 */
const EMPTY_OUTLINE: OutlineItem[] = [];

export type UseNoteOutlineParams = {
  /** 拿到编辑区根节点 —— 没就绪时返回 `null`。 */
  getRoot: () => HTMLElement | null;
  /**
   * 受控的「被折叠的条目 id」集合。传了就是受控模式（组件把 state 管起来）；
   * 不传则 hook 内部自己管。
   */
  collapsedIds?: string[];
  /** 受控模式下，折叠集合变化时回调。 */
  onCollapsedIdsChange?: (ids: string[]) => void;
};

export type UseNoteOutlineResult = {
  /** 目录条目（文档顺序）。 */
  items: OutlineItem[];
  /**
   * 「当前章节」的下标。
   *
   * 三种取值：`0..n-1` 是当前章节；`-1` 表示**没有标题可高亮**
   * （文档里一条标题都没有，或编辑器还没读到目录）。
   *
   * 「还没有标题滚进视野」**不是** -1 —— 那返回 **0**（用户在文档开头，
   * 第一条就是当前章节）。判据见 `outline.ts` 的 `findActiveOutlineIndex`。
   */
  activeIndex: number;
  /** 生效中的折叠集合 —— 已清掉孤儿 id。 */
  collapsedIds: string[];
  /** 切换某一条的折叠态。 */
  toggleCollapsed: (id: string) => void;
  /**
   * 目录**已经读到过一次** —— `false` 表示编辑区还没就绪（还在轮询等根节点）。
   *
   * 消费方靠它区分两件在数据上长得一样的事：
   *   - 「目录还没读出来」（`ready=false`）：等一会儿就有了；
   *   - 「读出来了，一条标题都没有」（`ready=true` 且 `items` 为空）：真的没标题。
   *
   * **为什么必须区分**：目录组件是**按形态分别挂载**的（窄条一个实例、面板一个
   * 实例），面板实例每次展开都是**全新挂载** —— 它刚挂载那一刻 `items` 一定是
   * 空的。若把「空的」直接当成「标题被删空」，面板刚展开就会自己收掉，
   * 表现为「点窄条没反应」。
   */
  ready: boolean;
};

/**
 * 两份目录是否相同 —— 层级、文本，**以及元素引用**都要一样。
 *
 * **为什么连 `element` 一起比**：Vditor 有两条路径会**整体重建标题 DOM**
 * （`undo/index.ts` 的 `element.innerHTML = text`、`renderDomByMd.ts` 的
 * `editorElement.innerHTML = ...`，后者是外部 `setValue` 走的路）。整树重建时
 * 新标题的 `level`/`text` 可以与旧的一模一样 —— undo 恰恰是「标题文本完全不变」
 * 的操作。只比结构的话这次重建会被判成「没变」而直接 `return`，`items` 里留下的
 * 是**已脱离文档的旧节点**，此后点目录项 `scrollIntoView()` 作用在游离节点上：
 * 页面不动、标题也不闪，用户只会觉得功能坏了。
 *
 * **为什么不影响「打字不抖」**：逐键打字时 Vditor 只改文本节点内容，标题元素
 * 本身不重建，`element` 引用保持相同 → 去重照旧命中 → 照旧不 `setState`。
 * 而 `element` 引用一旦变了就说明 DOM 真被重建过，那次重建必然伴随 mutation，
 * 重算并重渲染一次是本就该发生的（不是打字那条热路径）。
 */
const isSameOutline = (a: OutlineItem[], b: OutlineItem[]): boolean => {
  if (a.length !== b.length) return false;
  return a.every(
    (item, index) =>
      item.level === b[index]!.level && item.text === b[index]!.text && item.element === b[index]!.element
  );
};

/*
 * 根节点是否还在渲染 —— 切编辑模式时 Vditor 只改 `display`，节点一个都不重建，
 * 所以「还在 DOM 里」不等于「用户看得见」。
 *
 * **为什么必须连祖先一起查**：Vditor 的 `.vditor-reset` 外面套着
 * `div.vditor-wysiwyg`，`EditMode.ts` 隐藏的是**外层那个 div**
 * （`vditor.wysiwyg.element.parentElement.style.display = 'none'`），根节点自己的
 * `display` 仍是 `block`。只查根节点的话这个判据在真实环境里恒为「可见」，
 * 修复等于没做。
 *
 * **为什么不用 `offsetParent`**：`display: none` 时它确实是 `null`，但元素正常时
 * 也可能是 `null`（整条祖先链没有定位元素就没有 offsetParent），拿它当判据会
 * 让目录在正常态被清空。jsdom 无布局引擎、`offsetParent` 恒为 `null`，用它还会
 * 让测试假通过。`getComputedStyle` 读的是级联后的真实值，两边都可靠。
 */
const isHidden = (root: HTMLElement): boolean => {
  const view = root.ownerDocument?.defaultView ?? window;
  let node: HTMLElement | null = root;
  // 祖先链最多几十层；`display` 为 none 的元素不会再有子孙被渲染，命中即返回。
  while (node) {
    if (view.getComputedStyle(node).display === 'none') return true;
    node = node.parentElement;
  }
  return false;
};

export function useNoteOutline(params: UseNoteOutlineParams): UseNoteOutlineResult {
  const { getRoot, collapsedIds, onCollapsedIdsChange } = params;

  const [items, setItems] = useState<OutlineItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [internalCollapsed, setInternalCollapsed] = useState<string[]>([]);
  /*
   * 目录**读到过没有** —— 见 `UseNoteOutlineResult.ready` 的说明。
   *
   * 只有真的挂上编辑区、读到过一次正文才算「读到过」。编辑器没就绪时
   * `getRoot()` 返回 null（还在轮询），那期间 `items` 是空的，但那是
   * 「还没读出来」，不是「没有标题」。
   */
  const [ready, setReady] = useState(false);

  /*
   * `getRoot` 走 ref —— 消费方传的是**内联箭头函数**（`() => editorRef.current?.getRoot()`），
   * 每次渲染都是新引用。若让 `recompute` / effect 直接依赖它，effect 会**每次渲染
   * 都重跑** —— observer 反复断开重连，目录永远在重建。
   * 所以 ref 是唯一入口，依赖数组里不出现 `getRoot`。
   */
  const getRootRef = useRef(getRoot);
  getRootRef.current = getRoot;

  // 当前生效的 items —— 回调里要读最新值，不能闭包住某一次的。
  const itemsRef = useRef<OutlineItem[]>([]);
  itemsRef.current = items;
  // 上一次发出去的目录 —— 结构去重的比较基准。
  const lastEmittedRef = useRef<OutlineItem[]>([]);

  // 受控模式：父级把折叠集合管起来了。
  const isControlled = collapsedIds !== undefined;
  const effectiveCollapsed = collapsedIds ?? internalCollapsed;

  /** 重算目录 —— 结构没变就保持旧引用（避免 React 重渲染整棵树）。 */
  const recompute = useCallback(() => {
    const root = getRootRef.current();
    if (!root) return;
    // 根节点被藏起来（切到了别的编辑模式）—— 目录里没有一条是用户在看的东西，
    // 清空而不是留着上一模式的残留标题。
    if (isHidden(root)) {
      if (lastEmittedRef.current.length === 0) return;
      lastEmittedRef.current = EMPTY_OUTLINE;
      setItems(EMPTY_OUTLINE);
      setActiveIndex(-1);
      return;
    }
    const next = readOutline(root);
    if (isSameOutline(lastEmittedRef.current, next)) return;
    lastEmittedRef.current = next;
    setItems(next);
    // 条目变了，原来的「当前章节」下标已经不可信 —— 立刻按当前滚动位置重算。
    setActiveIndex(findActiveOutlineIndex(root, next));
  }, []);

  /*
   * 等编辑区就绪 → 挂 MutationObserver → 滚动监听。
   *
   * 依赖里只有 `recompute`（稳定的 useCallback）—— effect 只跑一次。
   */
  useEffect(() => {
    let observer: MutationObserver | null = null;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    let scrollDebounce: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let disposed = false;
    let observedRoot: HTMLElement | null = null;

    const readActive = (): void => {
      const root = getRootRef.current();
      if (!root) return;
      setActiveIndex(findActiveOutlineIndex(root, itemsRef.current));
    };

    const handleScroll = (): void => {
      if (scrollDebounce) clearTimeout(scrollDebounce);
      scrollDebounce = setTimeout(readActive, SCROLL_DEBOUNCE_MS);
    };

    const attach = (): boolean => {
      const root = getRootRef.current();
      if (!root || disposed) return false;

      // 首次读到目录。
      const initial = readOutline(root);
      lastEmittedRef.current = initial;
      setItems(initial);
      setActiveIndex(findActiveOutlineIndex(root, initial));
      /*
       * 读到过了 —— `ready` 置真。
       *
       * 判据是「真的挂上了编辑区」，不是「items 非空」：编辑区挂上时正文**已经
       * 渲染完**（Vditor 的 `after` 回调在 `initUI` 之后才触发，而 `getRoot()`
       * 在 `readyRef` 为真之前一律返回 null），所以这一次读到的就是最终目录 ——
       * 空的就是真的没标题。
       */
      setReady(true);

      /*
       * `attributes: true` + 只过滤 `style` —— 编辑模式切换走的是 `display` 内联
       * 样式，不产生 childList 变化；不监听属性的话切走的那一刻不会有任何回调，
       * 目录会一直显示着残留标题。
       */
      observer = new MutationObserver(() => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(recompute, RECOMPUTE_DEBOUNCE_MS);
      });
      observer.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['style'],
      });
      /*
       * 真实的模式切换**不发生在根节点上**：`.vditor-reset` 外面套着
       * `div.vditor-wysiwyg`，`EditMode.ts` 隐藏的是外层 div。MutationObserver 的
       * attributes 监听不沿 subtree 上溯 —— 不盯着父元素，切走时依然一个回调都没有
       * （jsdom 与真实浏览器都是这个行为，已实测确认）。
       */
      const parent = root.parentElement;
      if (parent) observer.observe(parent, { attributes: true, attributeFilter: ['style'] });
      observedRoot = root;
      root.addEventListener('scroll', handleScroll);
      return true;
    };

    // 编辑器异步就绪：轮询等节点出现（lute.min.js 是异步加载的）。
    let attempts = 0;
    if (!attach()) {
      poll = setInterval(() => {
        attempts += 1;
        if (attach() || attempts >= READY_POLL_MAX_ATTEMPTS) {
          if (poll) clearInterval(poll);
          poll = null;
        }
      }, READY_POLL_INTERVAL_MS);
    }

    return () => {
      disposed = true;
      observer?.disconnect();
      observedRoot?.removeEventListener('scroll', handleScroll);
      if (poll) clearInterval(poll);
      if (debounce) clearTimeout(debounce);
      if (scrollDebounce) clearTimeout(scrollDebounce);
    };
  }, [recompute]);

  /*
   * 折叠集合的派生量。
   *
   * 全部**按内容**（id 拼成的 key）派生，而不是按数组引用 —— 消费方传的
   * `collapsedIds` 往往是内联数组，每次渲染都是新引用；按引用派生会让
   * `useMemo` 的依赖每次都变，下面的清理 effect 也会跟着反复触发。
   */
  const collapsedKey = effectiveCollapsed.join(ID_SEPARATOR);
  const liveIds = useMemo(() => new Set(items.map((item) => item.id)), [items]);

  /** 生效中的折叠集合（去掉孤儿）与孤儿集合 —— 内容不变时引用稳定。 */
  const { cleaned, orphanKey } = useMemo(() => {
    const ids = collapsedKey === '' ? [] : collapsedKey.split(ID_SEPARATOR);
    const alive = ids.filter((id) => liveIds.has(id));
    const orphans = ids.filter((id) => !liveIds.has(id));
    return { cleaned: alive, orphanKey: orphans.join(ID_SEPARATOR) };
  }, [collapsedKey, liveIds]);

  const toggleCollapsed = useCallback(
    (id: string) => {
      const current = collapsedKey === '' ? [] : collapsedKey.split(ID_SEPARATOR);
      const next = current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id];
      if (onCollapsedIdsChange) {
        onCollapsedIdsChange(next);
        return;
      }
      setInternalCollapsed(next);
    },
    [collapsedKey, onCollapsedIdsChange]
  );

  /*
   * 清掉孤儿折叠态 —— 条目变化后，已不存在的 id 留在集合里只会让集合无限增长
   * （用户每折叠一次再删掉那个标题，就多留一个死 id）。
   *
   * 用 `orphanKey` 当触发条件：内容没变就不重复通知（父级若传了内联回调，
   * 它的引用每次渲染都变 —— 按引用触发会变成「通知 → setState → 再通知」的环）。
   */
  const notifiedOrphanRef = useRef<string | null>(null);
  useEffect(() => {
    if (orphanKey === '') {
      notifiedOrphanRef.current = null;
      return;
    }
    if (notifiedOrphanRef.current === orphanKey) return;
    notifiedOrphanRef.current = orphanKey;
    if (onCollapsedIdsChange) {
      onCollapsedIdsChange(cleaned);
      return;
    }
    // 受控模式（父级传了 `collapsedIds`）下，内部 state 没人读 —— 不动它，
    // 省掉一次无意义的重渲染。
    if (!isControlled) setInternalCollapsed(cleaned);
  }, [orphanKey, cleaned, onCollapsedIdsChange, isControlled]);

  return { items, activeIndex, collapsedIds: cleaned, toggleCollapsed, ready };
}
