/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 问答流的自动滚动。
 *
 * 规则：**只有滚动条本来就贴着底部时才跟着往下滚**。
 *
 * 用户往上翻看历史时，不该被强行拽回底部 —— 那是聊天窗口最烦人的行为。
 * 所以每次滚动都记一下「离底部还有多远」，内容变高时再看这个标记：
 * 贴着底部 → 滚到底；已经翻上去了 → 什么都不做。
 *
 * 触发时机
 * ========
 * 靠「内容变化」来触发是不够的：后端一帧可能推来十几个字，
 * 而打字机效果是**每个动画帧**都在改 DOM —— 只等消息列表变化，
 * 就会看到「字先冒出来好几行，滚动才突然跳一下」。
 *
 * 所以这里用 MutationObserver 直接盯着滚动容器里的 DOM 变化：
 * 每多蹦一个字就跟着滚一次，滚动与文字生长同帧，不会有「先涨后跳」。
 *
 * 纯 DOM hook —— 不依赖任何后端协议，三个 AI 模块共用。
 */

import type { RefObject } from 'react';
import { useCallback, useLayoutEffect, useRef } from 'react';

/** 算「贴着底部」的容差(px) —— 差几像素也算在底部，否则滚动条会突然不跟。 */
const BOTTOM_THRESHOLD = 40;

/**
 * 判断一个滚动容器是否贴着底部。
 *
 * 单独抽出来是为了能直接测 —— jsdom 没有布局，`scrollHeight`/`clientHeight`
 * 永远是 0，靠真实渲染测不出滚动行为。
 */
export function isAtBottom(
  element: { scrollTop: number; clientHeight: number; scrollHeight: number },
  threshold: number = BOTTOM_THRESHOLD
): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

/**
 * 让滚动容器在「贴着底部」时自动跟随新内容。
 *
 * @param containerRef 滚动容器的 ref
 * @param deps 内容变化的依赖 —— 变了也检查一次要不要滚到底
 * @returns 挂到容器 `onScroll` 上的处理器
 */
export function useAutoScrollToBottom<T extends HTMLElement>(
  containerRef: RefObject<T | null>,
  deps: unknown[]
): () => void {
  /** 当前是否贴着底部。 */
  const atBottomRef = useRef(true);

  /**
   * 我们自己最后一次写进去的 scrollTop。
   *
   * 用来分辨「位置变了」是谁干的：如果当前 scrollTop 比我们上次写的更小，
   * 说明是用户往上拖了 —— 这时候不能把视图拽回底部。
   *
   * 为什么不能只靠 `scroll` 事件：浏览器把 scroll 事件排到下一帧才派发，
   * 而打字机那帧的 DOM 变更先触发观察者回调 —— 回调里 `atBottom` 还是旧的
   * true，于是用户刚拖上去的位置被立刻拽回底部，手感就是「拽不动」。
   */
  const lastAutoScrollTopRef = useRef(0);

  /** 滚动事件：更新「离底部多远」。 */
  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    atBottomRef.current = isAtBottom(el);
  }, [containerRef]);

  /** 把容器滚到底，并记下这次写入的位置。 */
  const scrollToBottom = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastAutoScrollTopRef.current = el.scrollTop;
  }, [containerRef]);

  /*
   * DOM 一变就跟着滚 —— 打字机每个动画帧都在改文本，
   * 不盯着 DOM 就会「字先冒几行、滚动再跳一下」。
   *
   * MutationObserver 的回调在 DOM 变更后、绘制前触发，
   * 所以滚动和文字生长在同一帧里完成，看不到中间态。
   */
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(() => {
      // 用户往上拖了 —— 立刻停手，别把他的滚动拽回去。
      if (el.scrollTop < lastAutoScrollTopRef.current - 2) {
        atBottomRef.current = false;
        return;
      }
      if (!atBottomRef.current) return; // 用户翻上去了 —— 不打扰
      scrollToBottom();
    });
    // characterData: 文本节点内容变了（打字机改的就是它）
    // childList: 子节点增删（换行、markdown 重新解析）
    observer.observe(el, { childList: true, subtree: true, characterData: true });

    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, scrollToBottom]);

  /*
   * 布局阶段（DOM 更新后、绘制前）滚动 —— 不闪。
   *
   * 依赖数组故意只含 `deps`：内容每变一次（多一段消息）就检查一次。
   */
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!atBottomRef.current) return; // 用户翻上去了 —— 不打扰
    scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return handleScroll;
}

export default useAutoScrollToBottom;
