/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 统一的自动滚动 hook —— 消息列表贴底跟随。
 *
 * 这是 desktop 的 `pages/conversation/Messages/useAutoScroll.ts` 与共享层原有
 * `useAutoScrollToBottom.ts` 的**并集**：
 *
 * - desktop 版的额外能力全部保留 —— sider 动画避让、跳转定位（scrollIntoView）、
 *   滚动按钮的显示/隐藏。
 * - 共享层原版的额外能力也保留 —— 用 MutationObserver 盯 DOM 变化，
 *   打字机逐字冒出来时也能同帧跟随，不出现「字先涨几行、滚动再跳一下」。
 *
 * 消息类型用**窄类型**（{@link AutoScrollMessage}）而不是 chatLib 的 `TMessage` ——
 * 共享层禁止依赖 `@common`。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { UIEvent, WheelEvent } from 'react';

import { isSiderAnimating, onSiderAnimationEnd } from '../siderAnimation';

const PROGRAMMATIC_SCROLL_GUARD_MS = 150;
const AT_BOTTOM_THRESHOLD_PX = 100;
const FOLLOW_BOTTOM_THRESHOLD_PX = 4;

/** 滚动只需要知道消息数量与最后一条的位置 —— 不需要完整消息对象。 */
export type AutoScrollMessage = {
  id?: string;
  position?: string;
};

export type UseAutoScrollOptions = {
  /** 消息列表 —— 只用到长度与最后一条的 `position`。 */
  messages: AutoScrollMessage[];
  /** 渲染出来的条目数（用于判断是否还有内容）。 */
  itemCount: number;
};

export type ScrollElementIntoViewOptions = {
  behavior?: ScrollBehavior;
  block?: ScrollLogicalPosition;
};

export type UseAutoScrollReturn = {
  handleScrollerRef: (ref: HTMLDivElement | null) => void;
  handleContentRef: (ref: HTMLDivElement | null) => void;
  handleScroll: (e: UIEvent<HTMLDivElement>) => void;
  handleWheel: (e: WheelEvent<HTMLDivElement>) => void;
  handlePointerDown: () => void;
  showScrollButton: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  scrollElementIntoView: (element: HTMLElement | null, options?: ScrollElementIntoViewOptions) => void;
  hideScrollButton: () => void;
};

const getBottomGap = (element: HTMLElement): number => {
  return element.scrollHeight - element.clientHeight - element.scrollTop;
};

/** 最后一条用户消息（`position === 'right'`）—— 用来判断「用户刚发了一条」。 */
const findLastUserMessage = (messages: AutoScrollMessage[]): AutoScrollMessage | undefined => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.position === 'right') return messages[i];
  }
  return undefined;
};

/**
 * 贴底自动滚动 —— 主应用会话与 KB 微应用「问知识库」共用这一份。
 *
 * 策略：
 * - 记住用户是不是主动翻到了别处；只有贴着底部时才跟随新内容。
 * - 内容/容器尺寸变化时重新测量并贴底。
 * - 显式的消息跳转走 DOM 原生 `scrollIntoView`。
 */
export function useAutoScroll({ messages, itemCount }: UseAutoScrollOptions): UseAutoScrollReturn {
  const [scrollerEl, setScrollerEl] = useState<HTMLDivElement | null>(null);
  const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);

  const userScrolledRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const previousListLengthRef = useRef(messages.length);
  const previousLastMessageRef = useRef<AutoScrollMessage | undefined>(messages[messages.length - 1]);
  /** 最后一条 user 消息 —— 用户刚发问时它会换人（据此判定「刚发了一条」）。 */
  const previousLastUserRef = useRef<AutoScrollMessage | undefined>(undefined);
  const lastProgrammaticScrollTimeRef = useRef(0);
  const initialScrollDoneRef = useRef(false);
  const pendingAutoFollowFrameRef = useRef<number | null>(null);
  /** Set when a measurement was skipped because the sider was animating. */
  const deferredMeasureRef = useRef(false);
  const userInputActiveRef = useRef(false);

  const markProgrammaticScroll = useCallback(() => {
    lastProgrammaticScrollTimeRef.current = Date.now();
  }, []);

  const updateBottomState = useCallback((element: HTMLDivElement) => {
    const bottomGap = getBottomGap(element);
    const withinButtonThreshold = bottomGap <= AT_BOTTOM_THRESHOLD_PX;
    const pinnedToBottom = bottomGap <= FOLLOW_BOTTOM_THRESHOLD_PX;
    setShowScrollButton(!withinButtonThreshold);

    if (pinnedToBottom) {
      userScrolledRef.current = false;
      userInputActiveRef.current = false;
      lastProgrammaticScrollTimeRef.current = Date.now() - (PROGRAMMATIC_SCROLL_GUARD_MS - 50);
    }

    return pinnedToBottom;
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (itemCount <= 0 || !scrollerEl) return;

      markProgrammaticScroll();
      scrollerEl.scrollTo({
        top: scrollerEl.scrollHeight - scrollerEl.clientHeight,
        behavior,
      });
      userScrolledRef.current = false;
      setShowScrollButton(false);
    },
    [itemCount, markProgrammaticScroll, scrollerEl]
  );

  const scheduleAutoFollow = useCallback(() => {
    if (!scrollerEl || userScrolledRef.current) return;

    if (pendingAutoFollowFrameRef.current !== null) {
      cancelAnimationFrame(pendingAutoFollowFrameRef.current);
    }

    pendingAutoFollowFrameRef.current = requestAnimationFrame(() => {
      pendingAutoFollowFrameRef.current = null;
      if (!scrollerEl || userScrolledRef.current) return;

      // Measuring the gap forces a synchronous layout. While the sider width
      // transition is running, the scroller is resized on every frame, so this
      // read would flush a full-page reflow mid-animation — the very thing the
      // transition is trying to animate. Skip it and re-measure once the
      // transition settles.
      if (isSiderAnimating()) {
        deferredMeasureRef.current = true;
        return;
      }

      const gap = getBottomGap(scrollerEl);
      if (gap > 2) {
        scrollToBottom('auto');
      }
    });
  }, [scrollerEl, scrollToBottom]);

  const handleScrollerRef = useCallback((ref: HTMLDivElement | null) => {
    setScrollerEl(ref);
  }, []);

  const handleContentRef = useCallback((ref: HTMLDivElement | null) => {
    setContentEl(ref);
  }, []);

  const scrollElementIntoView = useCallback(
    (element: HTMLElement | null, options?: ScrollElementIntoViewOptions) => {
      if (!element) return;

      userScrolledRef.current = false;
      setShowScrollButton(false);
      markProgrammaticScroll();
      element.scrollIntoView({
        behavior: options?.behavior ?? 'smooth',
        block: options?.block ?? 'start',
        inline: 'nearest',
      });
    },
    [markProgrammaticScroll]
  );

  const handleScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const target = e.currentTarget;
      const currentScrollTop = target.scrollTop;
      const timeSinceGuard = Date.now() - lastProgrammaticScrollTimeRef.current;
      const delta = currentScrollTop - lastScrollTopRef.current;
      const bottomGap = getBottomGap(target);
      const pinnedToBottom = bottomGap <= FOLLOW_BOTTOM_THRESHOLD_PX;

      if (
        !pinnedToBottom &&
        Math.abs(delta) > 2 &&
        (userInputActiveRef.current || timeSinceGuard >= PROGRAMMATIC_SCROLL_GUARD_MS)
      ) {
        userScrolledRef.current = true;
      }

      if (pinnedToBottom) {
        userInputActiveRef.current = false;
      } else if (Math.abs(delta) > 2) {
        userInputActiveRef.current = false;
      }

      lastScrollTopRef.current = currentScrollTop;
      updateBottomState(target);
    },
    [updateBottomState]
  );

  const handleWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) > 0 || Math.abs(e.deltaX) > 0) {
      userInputActiveRef.current = true;
    }
  }, []);

  const handlePointerDown = useCallback(() => {
    userInputActiveRef.current = true;
  }, []);

  useEffect(() => {
    if (!scrollerEl || !contentEl) return;

    const observer = new ResizeObserver(() => {
      // While the sider width transition is in flight the scroller is resized
      // on every frame. Measuring here would force a synchronous layout in the
      // middle of that transition, so the measurement is deferred to the end of
      // the animation instead.
      if (isSiderAnimating()) {
        deferredMeasureRef.current = true;
        return;
      }
      scheduleAutoFollow();
      updateBottomState(scrollerEl);
    });

    observer.observe(scrollerEl);
    observer.observe(contentEl);

    return () => observer.disconnect();
  }, [contentEl, scheduleAutoFollow, scrollerEl, updateBottomState]);

  /*
   * DOM 一变就跟着滚 —— 打字机每个动画帧都在改文本。
   *
   * 只靠 ResizeObserver 不够：内容高度没变但文本换了行时不会触发，
   * 而用户看到的是「字先冒几行、滚动再跳一下」。
   */
  useEffect(() => {
    if (!scrollerEl || !contentEl) return;
    if (typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(() => {
      if (userScrolledRef.current) return;

      /*
       * 浏览器把 scroll 事件排到下一帧才派发，而 DOM 变更先触发观察者回调 ——
       * 这时「用户翻上去了」这个标记还是旧的，照跟就会把用户刚拖上去的位置
       * 立刻拽回底部（手感是「拽不动」）。用 scrollTop 的落差提前判断。
       *
       * 但 scrollTop 变小有两种可能，不能一律当成「用户上滚」：
       *   a) 用户真的往上滚了 → 该停下，别把他拽回去；
       *   b) **视口上方的内容变矮了**（气泡里的 Markdown 重排、上一条回复
       *      换行变少）→ 浏览器把 scrollTop 夹了回来 —— 此时我们**仍然贴着
       *      底部**（离底距离 ≈ 0）。
       * 只看落差会把 b) 误判成 a) —— 误判一次就再也不跟随了（用户看到消息
       * 越滚越远）。所以先问一句「现在还贴着底部吗」。
       */
      if (scrollerEl.scrollTop < lastScrollTopRef.current - 2) {
        if (getBottomGap(scrollerEl) > FOLLOW_BOTTOM_THRESHOLD_PX) {
          userScrolledRef.current = true;
          return;
        }
      }

      scheduleAutoFollow();
    });

    // characterData: 文本节点内容变了（打字机改的就是它）
    // childList: 子节点增删（换行、markdown 重新解析）
    observer.observe(contentEl, { childList: true, subtree: true, characterData: true });

    return () => observer.disconnect();
  }, [contentEl, scrollerEl, scheduleAutoFollow]);

  // Re-run the measurement that was skipped during the sider transition.
  useEffect(() => {
    if (!scrollerEl) return undefined;
    return onSiderAnimationEnd(() => {
      if (!deferredMeasureRef.current) return;
      deferredMeasureRef.current = false;
      scheduleAutoFollow();
      updateBottomState(scrollerEl);
    });
  }, [scrollerEl, scheduleAutoFollow, updateBottomState]);

  useEffect(() => {
    if (!scrollerEl || initialScrollDoneRef.current || itemCount === 0) return;

    initialScrollDoneRef.current = true;
    requestAnimationFrame(() => {
      scrollToBottom('auto');
      lastScrollTopRef.current = scrollerEl.scrollTop;
    });
  }, [itemCount, scrollerEl, scrollToBottom]);

  useEffect(() => {
    const currentListLength = messages.length;
    const previousLength = previousListLengthRef.current;
    const lastMessage = messages[messages.length - 1];
    const previousLastMessage = previousLastMessageRef.current;
    const isNewMessage = currentListLength > previousLength;
    const isLastMessageUpdated = currentListLength > 0 && lastMessage !== previousLastMessage;

    previousListLengthRef.current = currentListLength;
    previousLastMessageRef.current = lastMessage;

    /*
     * 用户刚发了一条 —— **无条件贴底**，不管他之前翻到了哪。
     *
     * 判据是「最后一条 user 消息换人了」，而不是「最后一条消息是 user 的」：
     * 会话状态机发问时是**一次性追加** user + assistant 占位两条，最后一条
     * 永远是 assistant —— 按旧判据这条路径根本走不到，用户翻上去之后发问，
     * 列表就停在原地（新消息在视口外看不见）。
     */
    const lastUserMessage = findLastUserMessage(messages);
    const hasNewUserMessage = Boolean(lastUserMessage) && lastUserMessage !== previousLastUserRef.current;
    previousLastUserRef.current = lastUserMessage;

    if (hasNewUserMessage) {
      userScrolledRef.current = false;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToBottom('auto');
        });
      });
      return;
    }

    if (!isNewMessage) {
      if (isLastMessageUpdated) {
        scheduleAutoFollow();
      }
      return;
    }

    scheduleAutoFollow();
  }, [messages, scheduleAutoFollow, scrollToBottom]);

  useEffect(() => {
    return () => {
      if (pendingAutoFollowFrameRef.current !== null) {
        cancelAnimationFrame(pendingAutoFollowFrameRef.current);
      }
    };
  }, []);

  const hideScrollButton = useCallback(() => {
    userScrolledRef.current = false;
    setShowScrollButton(false);
  }, []);

  return {
    handleScrollerRef,
    handleContentRef,
    handleScroll,
    handleWheel,
    handlePointerDown,
    showScrollButton,
    scrollToBottom,
    scrollElementIntoView,
    hideScrollButton,
  };
}
